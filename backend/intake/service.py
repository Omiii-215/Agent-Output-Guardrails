"""Intake service: manage live connectors, inspect collected records, allow & process into core DB.

Collected invoices stay isolated inside ``runtime.intake_db`` until explicitly
allowed (`allow_and_process` / `allow_batch`) or auto-approved by an explicitly
enabled live connector. Once allowed, the service:
  1. Ensures vendor & bank details exist in the core database
  2. Stores and scans the source document in the evidence store
  3. Creates (or updates as a new immutable version) the Case & Invoice
  4. Runs full Quality Scoring, GST/Taxation Verification, and Policy Evaluation
  5. Automatically drives eligible PASS invoices through Proposal -> Preflight ->
     AUTO_APPROVED -> Intent -> Spend Reservation -> Simulated Execution
  6. Syncs the final verification & processing state back to the separated intake DB
"""

from __future__ import annotations

import hashlib
import logging
import re
import threading
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from backend.actions.models import ActionIntent, ActionProposal
from backend.cases import service as cases
from backend.cases.models import Case, CaseStatus
from backend.domain.clock import utcnow
from backend.errors import Conflict, InvalidInput, NotFound
from backend.evidence import service as evidence_service
from backend.evidence.models import DocumentStatus
from backend.fixtures.pdf import invoice_pdf
from backend.identity.actor import Actor
from backend.identity.roles import Capability
from backend.modules.invoices import service as invoices
from backend.modules.invoices.models import BeneficiaryVersion, Invoice, Vendor
from backend.persistence import jobs
from backend.policies import service as policies
from backend.telemetry import audit

from .collector import WEBHOOK_SOURCE_TYPES, run_source_collection, upsert_collected_invoice
from .demo_mailbox import (
    DEMO_EMAIL_SCENARIOS,
    provision_ethereal_mailbox,
    provision_mailtm_mailbox,
    send_demo_invoice_email,
)
from .events import emit_event
from .extractor import extract_live_invoice
from .gmail import (
    DEFAULT_GMAIL_QUERY,
    _maybe_auto_approve_source_record,
    decrypt_source_credentials,
    encrypt_source_credentials,
    parse_mime_message,
    test_gmail_api_connection,
    test_gmail_imap_connection,
)
from .models import (
    CollectedInvoice,
    CollectedStatus,
    IntakeCollectionRun,
    IntakeSource,
)
from .webhooks import (
    decrypt_webhook_secret,
    generate_webhook_secret,
    generate_webhook_token,
)

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake")
_SERVERLESS_SEED_LOCK = threading.Lock()

SUPPORTED_SOURCE_TYPES = frozenset(
    {
        "WATCH_FOLDER",
        "VENDOR_PORTAL",
        "EMAIL_INBOX",
        "DEMO_MAILBOX",
        "PUBLIC_MAILBOX",
        "GMAIL_IMAP",
        "GMAIL_API",
        "API_WEBHOOK",
        "STRIPE_WEBHOOK",
        "RAZORPAY_WEBHOOK",
        "EMAIL_WEBHOOK",
        "ERP_WEBHOOK",
        "SLACK_WEBHOOK",
        "ERP_FEED",
    }
)


def _ensure_webhook_credentials(rt: Runtime, src: IntakeSource) -> None:
    if src.source_type in WEBHOOK_SOURCE_TYPES:
        if not src.webhook_token:
            src.webhook_token = generate_webhook_token()
        if not src.webhook_secret_enc:
            src.webhook_secret_enc = rt.cipher.encrypt(generate_webhook_secret())


def ensure_default_sources(
    rt: Runtime, organization_id: uuid.UUID, slug: str
) -> list[IntakeSource]:
    """Create default automated collection sources in the separated intake DB if missing."""
    defaults = [
        (
            "Watch Folder (Local Inbox)",
            "WATCH_FOLDER",
            "watch_folder",
            {"folder": str(rt.settings.intake_watch_root / slug), "auto_poll": True},
            15,
        ),
        (
            "Vendor Portal Auto-Feed",
            "VENDOR_PORTAL",
            "demo_feed",
            {"auto_poll": False, "feed": "synthetic-gst-vendors"},
            60,
        ),
        (
            "ERP / Email API Webhook",
            "API_WEBHOOK",
            "custom_webhook",
            {"endpoint": "/v1/intake/collect", "require_signature": False},
            60,
        ),
    ]
    out: list[IntakeSource] = []
    with rt.intake_db.session() as session:
        for name, stype, provider, cfg, interval in defaults:
            existing = session.scalars(
                select(IntakeSource).where(
                    IntakeSource.organization_id == organization_id,
                    IntakeSource.name == name,
                )
            ).first()
            if existing is None:
                existing = IntakeSource(
                    organization_id=organization_id,
                    name=name,
                    source_type=stype,
                    provider=provider,
                    config=cfg,
                    enabled=True,
                    poll_interval_seconds=interval,
                    created_by="system:onboarding",
                )
                _ensure_webhook_credentials(rt, existing)
                session.add(existing)
                session.flush()
            else:
                _ensure_webhook_credentials(rt, existing)
                if not existing.provider:
                    existing.provider = provider
                session.flush()
            out.append(existing)
    return out


def ensure_serverless_seeded(rt: Runtime, organization_id: uuid.UUID) -> None:
    """Populate default intake sources on ephemeral serverless cold starts."""
    if not rt.settings.serverless_db:
        return
    with _SERVERLESS_SEED_LOCK:
        if list_sources(rt, organization_id):
            return
        sources = ensure_default_sources(rt, organization_id, str(organization_id)[:8])
        for src in sources:
            if src.source_type == "VENDOR_PORTAL":
                try:
                    run_source_collection(rt, organization_id, src.id, trigger="AUTO_WORKER")
                except Exception:
                    log.exception("serverless cold-start vendor portal seed failed")


def _require_approval_rights_for_auto_approve(actor: Actor, auto_approve: bool | None) -> None:
    """Letting the system approve bills on its own is an approval decision: managers only."""
    if auto_approve:
        actor.require(Capability.INTAKE_ALLOW)


def create_source(
    rt: Runtime,
    actor: Actor,
    *,
    name: str,
    source_type: str,
    config: dict[str, Any] | None = None,
    credentials: dict[str, Any] | None = None,
    provider: str | None = None,
    auto_approve: bool = False,
    poll_interval_seconds: int = 30,
    webhook_secret: str | None = None,
) -> tuple[IntakeSource, str | None]:
    """Create a live Gmail, Webhook, Watch Folder, or feed source.

    Returns ``(source, plain_secret)``.
    """
    actor.require(Capability.INTAKE_MANAGE)
    _require_approval_rights_for_auto_approve(actor, auto_approve)
    if source_type not in SUPPORTED_SOURCE_TYPES:
        raise InvalidInput("Unsupported intake source_type", code="INVALID_SOURCE_TYPE")

    plain_secret: str | None = None
    with rt.intake_db.session() as session:
        dup = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == actor.organization_id,
                IntakeSource.name == name,
            )
        ).first()
        if dup is not None:
            raise Conflict("An intake source with this name already exists", code="SOURCE_EXISTS")

        clean_cfg = dict(config or {})
        creds_enc: str | None = None
        if credentials:
            creds_enc = encrypt_source_credentials(rt, credentials)
            if credentials.get("email") and not clean_cfg.get("email"):
                clean_cfg["email"] = str(credentials["email"]).strip()

        token: str | None = None
        secret_enc: str | None = None
        if source_type in WEBHOOK_SOURCE_TYPES:
            token = generate_webhook_token()
            plain_secret = (webhook_secret or "").strip() or generate_webhook_secret()
            secret_enc = rt.cipher.encrypt(plain_secret)

        src = IntakeSource(
            organization_id=actor.organization_id,
            name=name,
            source_type=source_type,
            provider=provider or source_type.lower(),
            config=clean_cfg,
            webhook_token=token,
            webhook_secret_enc=secret_enc,
            credentials_enc=creds_enc,
            auto_approve=auto_approve,
            enabled=True,
            poll_interval_seconds=poll_interval_seconds,
            created_by=actor.subject,
        )
        session.add(src)
        session.flush()
        return src, plain_secret


def update_source(
    rt: Runtime,
    actor: Actor,
    source_id: uuid.UUID,
    *,
    name: str | None = None,
    config: dict[str, Any] | None = None,
    credentials: dict[str, Any] | None = None,
    enabled: bool | None = None,
    auto_approve: bool | None = None,
    poll_interval_seconds: int | None = None,
) -> IntakeSource:
    actor.require(Capability.INTAKE_MANAGE)
    _require_approval_rights_for_auto_approve(actor, auto_approve)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Intake source not found", code="NOT_FOUND")
        if name is not None:
            src.name = name
        if config is not None:
            merged = dict(src.config or {})
            merged.update(config)
            src.config = merged
        if credentials is not None:
            existing_creds = decrypt_source_credentials(rt, src)
            existing_creds.update({k: v for k, v in credentials.items() if v not in (None, "")})
            src.credentials_enc = encrypt_source_credentials(rt, existing_creds)
            if existing_creds.get("email"):
                merged = dict(src.config or {})
                merged["email"] = str(existing_creds["email"]).strip()
                src.config = merged
        if enabled is not None:
            src.enabled = enabled
        if auto_approve is not None:
            src.auto_approve = auto_approve
        if poll_interval_seconds is not None:
            src.poll_interval_seconds = poll_interval_seconds
        src.updated_at = utcnow()
        session.flush()
        return src


def delete_source(rt: Runtime, actor: Actor, source_id: uuid.UUID) -> None:
    actor.require(Capability.INTAKE_MANAGE)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Intake source not found", code="NOT_FOUND")
        session.delete(src)
        session.flush()


def rotate_webhook_secret(
    rt: Runtime, actor: Actor, source_id: uuid.UUID
) -> tuple[IntakeSource, str]:
    actor.require(Capability.INTAKE_MANAGE)
    new_secret = generate_webhook_secret()
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Intake source not found", code="NOT_FOUND")
        if src.source_type not in WEBHOOK_SOURCE_TYPES:
            raise InvalidInput("Only webhook sources have signing secrets", code="NOT_A_WEBHOOK")
        if not src.webhook_token:
            src.webhook_token = generate_webhook_token()
        src.webhook_secret_enc = rt.cipher.encrypt(new_secret)
        src.updated_at = utcnow()
        session.flush()
        return src, new_secret


def reveal_webhook_secret(
    rt: Runtime, actor: Actor, source_id: uuid.UUID
) -> tuple[IntakeSource, str]:
    actor.require(Capability.INTAKE_MANAGE)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Intake source not found", code="NOT_FOUND")
        if src.source_type not in WEBHOOK_SOURCE_TYPES:
            raise InvalidInput("Only webhook sources have signing secrets", code="NOT_A_WEBHOOK")
        _ensure_webhook_credentials(rt, src)
        session.flush()
        secret = decrypt_webhook_secret(rt, src) or ""
        return src, secret


def test_source_connection(
    rt: Runtime,
    actor: Actor,
    source_id: uuid.UUID,
) -> dict[str, Any]:
    """Run a live diagnostic connection check on a Gmail, IMAP, Webhook, or Folder source."""
    actor.require(Capability.INTAKE_MANAGE)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Intake source not found", code="NOT_FOUND")

    if src.source_type in ("GMAIL_IMAP", "EMAIL_INBOX", "DEMO_MAILBOX"):
        creds = decrypt_source_credentials(rt, src)
        email_addr = (creds.get("email") or src.config.get("email") or "").strip()
        app_password = (creds.get("app_password") or creds.get("password") or "").strip()
        if not email_addr or not app_password:
            raise InvalidInput("Email address and password are required to test IMAP.")
        return test_gmail_imap_connection(
            email_address=email_addr,
            app_password=app_password,
            imap_host=str(src.config.get("imap_host") or "imap.gmail.com"),
            imap_port=int(src.config.get("imap_port") or 993),
            mailbox=str(src.config.get("mailbox") or "INBOX"),
            search_query=str(src.config.get("search_query") or DEFAULT_GMAIL_QUERY),
            since_days=int(src.config.get("since_days") or 30),
        )
    if src.source_type == "PUBLIC_MAILBOX":
        return {
            "ok": True,
            "provider": "PUBLIC_MAILBOX",
            "account": src.config.get("email"),
        }
    if src.source_type == "GMAIL_API":
        creds = decrypt_source_credentials(rt, src)
        return test_gmail_api_connection(
            rt,
            creds=creds,
            search_query=str(src.config.get("search_query") or DEFAULT_GMAIL_QUERY),
        )
    if src.source_type in WEBHOOK_SOURCE_TYPES:
        return {
            "ok": True,
            "provider": src.source_type,
            "webhook_path": f"/v1/webhooks/intake/{src.webhook_token}",
            "signature_required": bool(src.config.get("require_signature", False)),
            "auto_approve": src.auto_approve,
        }
    if src.source_type == "WATCH_FOLDER":
        folder = Path(
            src.config.get("folder") or (rt.settings.intake_watch_root / str(src.organization_id))
        )
        folder.mkdir(parents=True, exist_ok=True)
        files = [p.name for p in folder.iterdir() if p.is_file() and not p.name.startswith(".")]
        return {
            "ok": True,
            "provider": "WATCH_FOLDER",
            "folder": str(folder),
            "file_count": len(files),
        }
    return {"ok": True, "provider": src.source_type}


def list_demo_scenarios() -> list[dict[str, str]]:
    return [
        {
            "key": k,
            "label": v["label"],
            "description": v["description"],
            "subject": v["subject"],
            "sender": v["sender"],
            "has_pdf": "yes" if v.get("pdf") else "no",
        }
        for k, v in DEMO_EMAIL_SCENARIOS.items()
    ]


def setup_demo_mailbox(
    rt: Runtime,
    actor: Actor,
    *,
    mode: str = "ethereal",
    auto_approve: bool = False,
    recreate: bool = False,
) -> IntakeSource:
    """Provision a real live demo email inbox (Ethereal SMTP+IMAP or Mail.tm public address)."""
    actor.require(Capability.INTAKE_MANAGE)
    _require_approval_rights_for_auto_approve(actor, auto_approve)
    if mode not in ("ethereal", "public"):
        raise InvalidInput("mode must be 'ethereal' or 'public'", code="INVALID_MODE")

    target_type = "DEMO_MAILBOX" if mode == "ethereal" else "PUBLIC_MAILBOX"
    default_name = (
        "Live Demo Inbox (Auto-Fetch)"
        if mode == "ethereal"
        else "Public Receiving Email (Send from Gmail)"
    )

    with rt.intake_db.session() as session:
        existing = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == actor.organization_id,
                IntakeSource.source_type == target_type,
            )
        ).first()
        if existing is not None and not recreate:
            existing.enabled = True
            existing.auto_approve = auto_approve
            existing.poll_interval_seconds = 4
            cfg = dict(existing.config or {})
            cfg["auto_poll"] = True
            existing.config = cfg
            existing.updated_at = utcnow()
            session.flush()
            return existing

    if mode == "ethereal":
        acct = provision_ethereal_mailbox()
        config = {
            "email": acct["email"],
            "imap_host": acct["imap_host"],
            "imap_port": acct["imap_port"],
            "smtp_host": acct["smtp_host"],
            "smtp_port": acct["smtp_port"],
            "mailbox": "INBOX",
            "webmail_url": acct["webmail_url"],
            "auto_poll": True,
        }
        creds = {"email": acct["email"], "password": acct["password"]}
        provider = "ethereal_demo"
    else:
        acct = provision_mailtm_mailbox()
        config = {
            "email": acct["email"],
            "webmail_url": acct["webmail_url"],
            "auto_poll": True,
        }
        creds = {
            "email": acct["email"],
            "password": acct["password"],
            "token": acct["token"],
        }
        provider = "mailtm_public"

    enc = encrypt_source_credentials(rt, creds)
    now = utcnow()
    with rt.intake_db.session() as session:
        existing = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == actor.organization_id,
                IntakeSource.source_type == target_type,
            )
        ).first()
        if existing is not None:
            existing.config = config
            existing.credentials_enc = enc
            existing.provider = provider
            existing.auto_approve = auto_approve
            existing.enabled = True
            existing.poll_interval_seconds = 4
            existing.last_error = None
            existing.updated_at = now
            session.flush()
            src = existing
        else:
            src = IntakeSource(
                organization_id=actor.organization_id,
                name=default_name,
                source_type=target_type,
                provider=provider,
                config=config,
                credentials_enc=enc,
                auto_approve=auto_approve,
                enabled=True,
                poll_interval_seconds=4,
                created_by=actor.subject,
            )
            session.add(src)
            session.flush()

    emit_event(
        rt,
        organization_id=actor.organization_id,
        source_id=src.id,
        event_type="DEMO_MAILBOX_READY",
        channel=target_type,
        title=f"Live email ready: {config['email']}",
        summary="Auto-fetching new invoice emails every 4 seconds automatically.",
        payload={"email": config["email"], "mode": mode, "webmail_url": config["webmail_url"]},
    )
    return src


def send_demo_email(
    rt: Runtime,
    actor: Actor,
    source_id: uuid.UUID,
    *,
    scenario: str = "v1_incomplete",
    custom_subject: str | None = None,
    custom_sender: str | None = None,
    custom_body: str | None = None,
    sync_immediately: bool = False,
) -> dict[str, Any]:
    """Send a real MIME invoice email over SMTP to the configured demo mailbox."""
    actor.require(Capability.INTAKE_MANAGE)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == actor.organization_id,
            )
        ).first()
        if src is None:
            raise NotFound("Demo mailbox not found", code="NOT_FOUND")
        if src.source_type != "DEMO_MAILBOX":
            raise InvalidInput(
                "Built-in SMTP sender works with the Ethereal Demo Mailbox. "
                "For a Public Inbox, send directly from Gmail or any email app.",
                code="NOT_A_DEMO_MAILBOX",
            )

    sent = send_demo_invoice_email(
        rt,
        src,
        scenario=scenario,
        custom_subject=custom_subject,
        custom_sender=custom_sender,
        custom_body=custom_body,
    )
    sync_result = None
    if sync_immediately:
        run = run_source_collection(rt, actor.organization_id, src.id, trigger="AUTO_WORKER")
        sync_result = run_view(run)
    return {**sent, "sync": sync_result}


def upload_live_document(
    rt: Runtime,
    actor: Actor,
    *,
    filename: str,
    media_type: str,
    raw_bytes: bytes,
    external_id: str | None = None,
    auto_approve: bool = False,
) -> dict[str, Any]:
    """Ingest a real uploaded PDF, TXT, JSON, or EML file through the live extraction pipeline."""
    actor.require(Capability.INTAKE_MANAGE)
    _require_approval_rights_for_auto_approve(actor, auto_approve)
    with rt.intake_db.session() as session:
        src = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == actor.organization_id,
                IntakeSource.source_type == "API_WEBHOOK",
            )
        ).first()
        if src is None:
            src = IntakeSource(
                organization_id=actor.organization_id,
                name="ERP / Email API Webhook",
                source_type="API_WEBHOOK",
                provider="custom_webhook",
                config={"endpoint": "/v1/intake/collect"},
                enabled=True,
                created_by=actor.subject,
            )
            _ensure_webhook_credentials(rt, src)
            session.add(src)
            session.flush()
        resolved_source = src

    low = filename.lower()
    if low.endswith(".eml") or media_type == "message/rfc822":
        parsed = parse_mime_message(raw_bytes, fallback_id=filename)
        atts = parsed.attachments or [None]
        packages: list[tuple[Any, dict[str, Any], str, str]] = []
        for att in atts:
            pkg_i = extract_live_invoice(
                rt,
                channel="DIRECT_UPLOAD",
                organization_id=actor.organization_id,
                raw_bytes=att.data if att else None,
                media_type=att.media_type if att else None,
                filename=att.filename if att else filename,
                email_subject=parsed.subject,
                email_from=parsed.sender,
                email_text=parsed.text_body,
                email_html=parsed.html_body,
            )
            meta_i = {
                "filename": att.filename if att else filename,
                "eml_filename": filename,
                "from": parsed.sender,
                "subject": parsed.subject,
            }
            packages.append(
                (
                    pkg_i,
                    meta_i,
                    att.filename if att else filename,
                    att.media_type if att else media_type,
                )
            )
    else:
        is_pdf_bytes = raw_bytes[:16].lstrip().startswith(b"%PDF-")
        resolved_media = (
            "application/pdf"
            if (low.endswith(".pdf") or is_pdf_bytes)
            else "application/json"
            if low.endswith(".json")
            else "text/plain"
            if low.endswith((".txt", ".csv"))
            else media_type or "application/pdf"
        )
        pkg_single = extract_live_invoice(
            rt,
            channel="DIRECT_UPLOAD",
            organization_id=actor.organization_id,
            raw_bytes=raw_bytes,
            media_type=resolved_media,
            filename=filename,
        )
        src_meta_single = {
            "filename": filename,
            "media_type": resolved_media,
            "uploaded_by": actor.subject,
        }
        packages = [(pkg_single, src_meta_single, filename, resolved_media)]

    last_record = None
    last_action = "skipped"
    ingested_records: list[dict[str, Any]] = []
    for idx, (pkg, src_meta, fname_i, mtype_i) in enumerate(packages):
        inv_norm = re.sub(
            r"[^A-Z0-9]+", "-", str(pkg.data.get("invoice_number") or "").upper()
        ).strip("-")
        if external_id and external_id.strip() and len(packages) == 1:
            ext_id = external_id.strip()
        elif inv_norm:
            ext_id = f"UPLOAD-INV:{inv_norm}"
        else:
            suffix = f"-{idx + 1}" if len(packages) > 1 else ""
            ext_id = f"UPLOAD:{Path(fname_i).stem[:70]}{suffix}"

        record, action = upsert_collected_invoice(
            rt,
            organization_id=actor.organization_id,
            source_id=resolved_source.id,
            external_id=ext_id,
            data=pkg.data,
            raw_document_bytes=pkg.raw_document_bytes,
            raw_filename=pkg.raw_filename or fname_i,
            raw_media_type=pkg.raw_media_type or mtype_i,
            source_channel="DIRECT_UPLOAD",
            source_metadata=src_meta,
            extraction_trace=pkg.trace,
            injection_flags=pkg.injection_flags,
        )

        if auto_approve and action in ("created", "updated"):
            resolved_source.auto_approve = True
            _maybe_auto_approve_source_record(rt, resolved_source, record, pkg.injection_flags)

        last_record = record
        last_action = action
        ingested_records.append(record_view(record))

    assert last_record is not None
    record = last_record
    action = last_action

    with rt.intake_db.session() as session:
        fresh = session.get(CollectedInvoice, record.id) or record
        return {"action": action, "record": record_view(fresh), "records": ingested_records}


def list_sources(rt: Runtime, organization_id: uuid.UUID) -> list[IntakeSource]:
    with rt.intake_db.session() as session:
        rows = list(
            session.scalars(
                select(IntakeSource)
                .where(IntakeSource.organization_id == organization_id)
                .order_by(IntakeSource.created_at)
            ).all()
        )
        changed = False
        for src in rows:
            if src.source_type in WEBHOOK_SOURCE_TYPES and (
                not src.webhook_token or not src.webhook_secret_enc
            ):
                _ensure_webhook_credentials(rt, src)
                changed = True
        if changed:
            session.flush()
        return rows


def list_runs(
    rt: Runtime, organization_id: uuid.UUID, limit: int = 30
) -> list[IntakeCollectionRun]:
    with rt.intake_db.session() as session:
        return list(
            session.scalars(
                select(IntakeCollectionRun)
                .where(IntakeCollectionRun.organization_id == organization_id)
                .order_by(IntakeCollectionRun.started_at.desc())
                .limit(limit)
            ).all()
        )


def list_collected(
    rt: Runtime,
    organization_id: uuid.UUID,
    *,
    status: str | None = None,
    quality_tier: str | None = None,
    gst_status: str | None = None,
    limit: int = 200,
) -> list[CollectedInvoice]:
    with rt.intake_db.session() as session:
        stmt = select(CollectedInvoice).where(CollectedInvoice.organization_id == organization_id)
        if status:
            stmt = stmt.where(CollectedInvoice.status == status)
        if quality_tier:
            stmt = stmt.where(CollectedInvoice.preliminary_quality_tier == quality_tier)
        if gst_status:
            stmt = stmt.where(CollectedInvoice.preliminary_gst_status == gst_status)
        stmt = stmt.order_by(CollectedInvoice.updated_at.desc()).limit(limit)
        return list(session.scalars(stmt).all())


def get_collected(
    rt: Runtime, organization_id: uuid.UUID, record_id: uuid.UUID
) -> CollectedInvoice:
    with rt.intake_db.session() as session:
        rec = session.scalars(
            select(CollectedInvoice).where(
                CollectedInvoice.id == record_id,
                CollectedInvoice.organization_id == organization_id,
            )
        ).first()
        if rec is None:
            raise NotFound("Collected invoice not found", code="NOT_FOUND")
        return rec


def collect_via_api(
    rt: Runtime,
    actor: Actor,
    *,
    external_id: str,
    data: dict[str, Any],
    source_id: uuid.UUID | None = None,
    raw_document_bytes: bytes | None = None,
    raw_filename: str | None = None,
    raw_media_type: str | None = None,
) -> tuple[CollectedInvoice, str]:
    actor.require(Capability.INTAKE_MANAGE)
    with rt.intake_db.session() as session:
        if source_id is not None:
            src = session.scalars(
                select(IntakeSource).where(
                    IntakeSource.id == source_id,
                    IntakeSource.organization_id == actor.organization_id,
                )
            ).first()
            if src is None:
                raise NotFound("Intake source not found", code="NOT_FOUND")
        else:
            src = session.scalars(
                select(IntakeSource).where(
                    IntakeSource.organization_id == actor.organization_id,
                    IntakeSource.source_type == "API_WEBHOOK",
                )
            ).first()
            if src is None:
                src = IntakeSource(
                    organization_id=actor.organization_id,
                    name="ERP / Email API Webhook",
                    source_type="API_WEBHOOK",
                    provider="custom_webhook",
                    config={"endpoint": "/v1/intake/collect"},
                    enabled=True,
                    created_by=actor.subject,
                )
                _ensure_webhook_credentials(rt, src)
                session.add(src)
                session.flush()
        resolved_source_id = src.id
        resolved_source_type = src.source_type

    pkg = extract_live_invoice(
        rt,
        channel=resolved_source_type,
        organization_id=actor.organization_id,
        raw_bytes=raw_document_bytes,
        media_type=raw_media_type,
        filename=raw_filename,
        structured_hint=data,
    )
    record, action = upsert_collected_invoice(
        rt,
        organization_id=actor.organization_id,
        source_id=resolved_source_id,
        external_id=external_id,
        data=pkg.data,
        raw_document_bytes=raw_document_bytes,
        raw_filename=raw_filename,
        raw_media_type=raw_media_type,
        source_channel=resolved_source_type,
        source_metadata={"pushed_by": actor.subject},
        extraction_trace=pkg.trace,
        injection_flags=pkg.injection_flags,
    )
    now = utcnow()
    with rt.intake_db.session() as session:
        src = session.get(IntakeSource, resolved_source_id)
        if src is not None:
            src.last_collected_at = now
            if action == "created":
                src.collected_count += 1
            src.updated_at = now
        session.add(
            IntakeCollectionRun(
                organization_id=actor.organization_id,
                source_id=resolved_source_id,
                trigger="WEBHOOK",
                status="COMPLETED",
                new_count=1 if action == "created" else 0,
                updated_count=1 if action == "updated" else 0,
                skipped_count=1 if action == "skipped" else 0,
                started_at=now,
                finished_at=now,
            )
        )
    return record, action


def sync_source(rt: Runtime, actor: Actor, source_id: uuid.UUID) -> IntakeCollectionRun:
    actor.require(Capability.INTAKE_MANAGE)
    return run_source_collection(rt, actor.organization_id, source_id, trigger="MANUAL_SYNC")


def reject_collected(
    rt: Runtime, actor: Actor, record_id: uuid.UUID, *, reason: str
) -> CollectedInvoice:
    actor.require(Capability.INTAKE_ALLOW)
    now = utcnow()
    with rt.intake_db.session() as session:
        rec = session.scalars(
            select(CollectedInvoice).where(
                CollectedInvoice.id == record_id,
                CollectedInvoice.organization_id == actor.organization_id,
            )
        ).first()
        if rec is None:
            raise NotFound("Collected invoice not found", code="NOT_FOUND")
        if rec.status == CollectedStatus.VERIFIED_PROCESSED:
            raise Conflict(
                "Invoice was already allowed and processed into the main database",
                code="ALREADY_PROCESSED",
            )
        rec.status = CollectedStatus.REJECTED
        rec.rejected_by = actor.subject
        rec.rejected_at = now
        rec.rejection_reason = reason
        rec.updated_at = now
        session.flush()
        out = rec
    emit_event(
        rt,
        organization_id=actor.organization_id,
        source_id=out.source_id,
        record_id=out.id,
        event_type="INVOICE_REJECTED",
        channel=out.source_channel or "DIRECT_API",
        title=f"Rejected {out.invoice_number or out.external_id}",
        summary=f"Rejected by {actor.subject}: {reason}",
        payload={"invoice_number": out.invoice_number or out.external_id, "reason": reason},
    )
    return out


def _synthesize_pdf(rec: CollectedInvoice) -> bytes:
    pdf_lines: list[tuple[str, ...]] = []
    for ln in rec.lines or []:
        tax_pct = (
            str(round(float(ln.get("tax_rate", 0) or 0) * 100, 2)).rstrip("0").rstrip(".") or "0"
        )
        if ln.get("hsn_sac"):
            pdf_lines.append(
                (
                    str(ln.get("description") or "Item"),
                    str(ln["hsn_sac"]),
                    str(ln.get("quantity") or "1"),
                    str(ln.get("unit_price") or "0.00"),
                    tax_pct,
                )
            )
        else:
            pdf_lines.append(
                (
                    str(ln.get("description") or "Item"),
                    str(ln.get("quantity") or "1"),
                    str(ln.get("unit_price") or "0.00"),
                    tax_pct,
                )
            )
    return invoice_pdf(
        vendor=rec.vendor_name,
        number=rec.invoice_number or rec.external_id,
        date=rec.invoice_date or utcnow().date().isoformat(),
        due_date=rec.due_date,
        supplier_gstin=rec.vendor_gstin,
        buyer_gstin=rec.buyer_gstin,
        place_of_supply=rec.place_of_supply,
        po=rec.po_number,
        lines=pdf_lines or [("Invoice amount", "1", rec.total or "0.00", "0")],
        subtotal=rec.subtotal,
        tax=rec.tax,
        cgst=rec.cgst,
        sgst=rec.sgst,
        igst=rec.igst,
        total=rec.total or "0.00",
        currency=rec.currency or "INR",
    )


def _store_document(rt: Runtime, tx, actor: Actor, rec: CollectedInvoice) -> uuid.UUID:
    raw = rec.raw_document_bytes or _synthesize_pdf(rec)
    media = (
        rec.raw_media_type
        if rec.raw_document_bytes and rec.raw_media_type in rt.settings.allowed_media_types
        else "application/pdf"
    )
    filename = (
        rec.raw_filename or f"{(rec.invoice_number or rec.external_id).replace('/', '-')}.pdf"
    )
    sha = "sha256:" + hashlib.sha256(raw).hexdigest()
    upload_actor = (
        actor if Capability.DOCUMENT_UPLOAD in actor.capabilities else _intake_system_actor(actor)
    )
    doc, token, _ = evidence_service.create_upload(
        tx,
        upload_actor,
        rt.settings,
        rt.grants,
        filename=filename[:255],
        media_type=media,
        size=len(raw),
        declared_sha256=sha,
    )
    evidence_service.receive_bytes(rt.objects, rt.grants, token, raw)
    verified = evidence_service.complete_upload(tx, upload_actor, rt.objects, rt.scanner, doc.id)
    if verified.status != DocumentStatus.CLEAN:
        raise Conflict(
            f"Collected document failed verification: {verified.rejection_reason}",
            code="DOCUMENT_REJECTED",
        )
    return verified.id


def _record_fields(rec: CollectedInvoice) -> invoices.FieldInput:
    values: dict[str, Any] = {}
    for field_name, attr in (
        ("invoice_number", "invoice_number"),
        ("invoice_date", "invoice_date"),
        ("due_date", "due_date"),
        ("currency", "currency"),
        ("subtotal", "subtotal"),
        ("tax", "tax"),
        ("total", "total"),
        ("cgst", "cgst"),
        ("sgst", "sgst"),
        ("igst", "igst"),
        ("supplier_gstin", "vendor_gstin"),
        ("buyer_gstin", "buyer_gstin"),
        ("place_of_supply", "place_of_supply"),
        ("po_number", "po_number"),
    ):
        val = getattr(rec, attr, None)
        if val not in (None, ""):
            values[field_name] = val
    return invoices.FieldInput(values=values, lines=list(rec.lines or []))


def allow_and_process(
    rt: Runtime,
    actor: Actor,
    record_id: uuid.UUID,
    *,
    note: str | None = None,
) -> dict[str, Any]:
    """Allow a collected invoice from the separated DB into verification & automated processing."""
    actor.require(Capability.INTAKE_ALLOW)
    now = utcnow()
    with rt.intake_db.session() as session:
        rec = session.scalars(
            select(CollectedInvoice).where(
                CollectedInvoice.id == record_id,
                CollectedInvoice.organization_id == actor.organization_id,
            )
        ).first()
        if rec is None:
            raise NotFound("Collected invoice not found", code="NOT_FOUND")
        if rec.status == CollectedStatus.PROCESSING:
            raise Conflict("Invoice is already being processed", code="ALREADY_PROCESSING")
        if rec.status == CollectedStatus.VERIFIED_PROCESSED:
            raise Conflict(
                "Invoice was already verified and processed (update it in intake to re-run)",
                code="ALREADY_PROCESSED",
            )
        rec.status = CollectedStatus.PROCESSING
        rec.allowed_by = actor.subject
        rec.allowed_at = now
        rec.allowance_note = note or "Allowed for automated verification and processing"
        rec.last_error = None
        rec.updated_at = now
        session.flush()
        snapshot_rec = rec

    try:
        case_id: uuid.UUID
        invoice_id: uuid.UUID
        with rt.db.tenant(actor.organization_id, subject=actor.subject, actor=actor) as tx:
            norm = invoices.normalize_vendor_name(snapshot_rec.vendor_name)
            vendor = tx.first(tx.select(Vendor).where(Vendor.normalized_name == norm))
            if vendor is None:
                vendor = tx.add(
                    Vendor(
                        name=snapshot_rec.vendor_name,
                        normalized_name=norm,
                        tax_id=snapshot_rec.vendor_gstin,
                        created_by=actor.subject,
                    )
                )
                tx.flush()
                audit.record(tx, "vendor.created", object_type="vendor", object_id=vendor.id)
            elif snapshot_rec.vendor_gstin and vendor.tax_id != snapshot_rec.vendor_gstin:
                vendor.tax_id = snapshot_rec.vendor_gstin

            if snapshot_rec.vendor_account_number and snapshot_rec.vendor_ifsc:
                current_ben = (
                    tx.find(BeneficiaryVersion, vendor.current_beneficiary_id)
                    if vendor.current_beneficiary_id
                    else None
                )
                acct_clean = snapshot_rec.vendor_account_number.replace(" ", "").upper()
                fp = rt.cipher.fingerprint(acct_clean)
                if current_ben is None or current_ben.account_fingerprint != fp:
                    try:
                        ben_actor = (
                            actor
                            if Capability.VENDOR_WRITE in actor.capabilities
                            else _intake_system_actor(actor)
                        )
                        invoices.add_beneficiary(
                            tx,
                            ben_actor,
                            rt.cipher,
                            vendor.id,
                            account_holder=vendor.name,
                            account_number=acct_clean,
                            ifsc=snapshot_rec.vendor_ifsc,
                            auto_verify=True,
                        )
                    except InvalidInput:
                        pass

            fields = _record_fields(snapshot_rec)
            write_actor = (
                actor
                if Capability.CASE_WRITE in actor.capabilities
                else _intake_system_actor(actor)
            )

            existing_invoice = (
                tx.find(Invoice, snapshot_rec.main_invoice_id)
                if snapshot_rec.main_invoice_id
                else None
            )
            existing_case = tx.find(Case, existing_invoice.case_id) if existing_invoice else None

            if (
                existing_invoice is not None
                and existing_case is not None
                and existing_case.status not in cases.TERMINAL
                and existing_case.status not in (CaseStatus.ACTION_PENDING, CaseStatus.EVALUATING)
            ):
                invoices.correct_invoice(
                    tx,
                    write_actor,
                    existing_invoice.id,
                    expected_revision=existing_case.revision,
                    fields=fields,
                    verify=list(fields.values.keys()),
                    reason=(
                        f"Updated from separated intake DB (update #{snapshot_rec.update_count})"
                    ),
                )
                existing_case = cases.get_for_update(tx, existing_case.id)
                if existing_case.status == CaseStatus.READY_TO_EVALUATE:
                    cases.transition(tx, existing_case, CaseStatus.EVALUATING)
                    jobs.enqueue(
                        tx,
                        invoices.EVALUATE_JOB,
                        object_ref=existing_case.id,
                        dedupe_key=f"{existing_case.id}:{existing_case.revision}",
                    )
                case_id, invoice_id = existing_case.id, existing_invoice.id
            else:
                doc_id = _store_document(rt, tx, actor, snapshot_rec)
                case, invoice = invoices.create_invoice(
                    tx,
                    write_actor,
                    vendor_id=vendor.id,
                    document_version_id=doc_id,
                    fields=fields,
                    extract=False,
                    intake_record_id=snapshot_rec.id,
                    source="INTAKE",
                    auto_evaluate=True,
                )
                case_id, invoice_id = case.id, invoice.id

            audit.record(
                tx,
                "intake.allowed",
                object_type="case",
                object_id=case_id,
                reason=note or "Allowed from separated intake database",
                data={
                    "intake_record_id": snapshot_rec.id,
                    "external_id": snapshot_rec.external_id,
                    "update_count": snapshot_rec.update_count,
                },
            )

        from backend.worker import run_once

        run_once(rt, max_jobs=30)

        with rt.db.tenant(actor.organization_id) as tx:
            case = tx.get(Case, case_id)
            inv = tx.get(Invoice, invoice_id)
            ver = invoices.current_version(tx, inv)
            ev = policies.latest_evaluation(tx, case.id, "DOCUMENT")
            proposal = tx.first(
                tx.select(ActionProposal)
                .where(ActionProposal.case_id == case.id)
                .order_by(ActionProposal.created_at.desc())
            )
            intent = tx.first(
                tx.select(ActionIntent)
                .where(ActionIntent.case_id == case.id)
                .order_by(ActionIntent.created_at.desc())
            )
            summary_parts = [case.status]
            if ev is not None:
                summary_parts.append(f"EVAL:{ev.outcome}")
            if proposal is not None:
                summary_parts.append(f"PROPOSAL:{proposal.state}")
            if intent is not None:
                summary_parts.append(f"PAYMENT:{intent.state}")
            processing_status = " · ".join(summary_parts)
            result_meta = {
                "case_id": str(case.id),
                "invoice_id": str(inv.id),
                "case_status": case.status,
                "evaluation_outcome": ev.outcome if ev else None,
                "quality_score": ver.quality_score,
                "quality_tier": ver.quality_tier,
                "gst_status": ver.gst_status,
                "proposal_state": proposal.state if proposal else None,
                "intent_state": intent.state if intent else None,
            }

        with rt.intake_db.session() as session:
            rec = session.get(CollectedInvoice, record_id)
            assert rec is not None
            rec.status = CollectedStatus.VERIFIED_PROCESSED
            rec.main_case_id = case_id
            rec.main_invoice_id = invoice_id
            rec.main_processing_status = processing_status[:120]
            rec.preliminary_quality_score = result_meta["quality_score"]
            rec.preliminary_quality_tier = result_meta["quality_tier"]
            rec.preliminary_gst_status = result_meta["gst_status"]
            rec.updated_at = utcnow()
            session.flush()
            updated_rec = rec

        if actor.actor_type != "service":
            emit_event(
                rt,
                organization_id=actor.organization_id,
                source_id=updated_rec.source_id,
                record_id=updated_rec.id,
                event_type="INVOICE_ALLOWED",
                channel=updated_rec.source_channel or "DIRECT_API",
                title=(
                    f"Promoted {updated_rec.invoice_number or updated_rec.external_id} "
                    "into Main Books"
                ),
                summary=(
                    f"{updated_rec.vendor_name} · Score {result_meta['quality_score']}/100 · "
                    f"Eval {result_meta['evaluation_outcome'] or result_meta['case_status']}"
                ),
                payload={
                    "invoice_number": updated_rec.invoice_number or updated_rec.external_id,
                    "vendor_name": updated_rec.vendor_name,
                    "processing": result_meta,
                },
            )

        return {"intake": record_view(updated_rec), "processing": result_meta}
    except Exception as exc:
        with rt.intake_db.session() as session:
            rec = session.get(CollectedInvoice, record_id)
            if rec is not None:
                rec.status = CollectedStatus.FAILED
                rec.last_error = str(exc)[:2000]
                rec.updated_at = utcnow()
        raise


def allow_batch(
    rt: Runtime, actor: Actor, record_ids: list[uuid.UUID], *, note: str | None = None
) -> dict[str, Any]:
    actor.require(Capability.INTAKE_ALLOW)
    processed: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    for rid in record_ids:
        try:
            processed.append(allow_and_process(rt, actor, rid, note=note))
        except Exception as exc:
            errors.append({"id": str(rid), "error": str(exc)})
    return {"processed": processed, "errors": errors}


def _intake_system_actor(caller: Actor) -> Actor:
    from backend.identity.roles import ROLE_CAPABILITIES, Role

    return Actor(
        actor_type="human",
        subject=caller.subject,
        display_name=caller.display_name,
        organization_id=caller.organization_id,
        principal_id=caller.principal_id,
        roles=caller.roles,
        capabilities=caller.capabilities | ROLE_CAPABILITIES[Role.FINANCE_OPERATOR],
        authorization_revision=caller.authorization_revision,
    )


def source_view(src: IntakeSource, *, public_api_url: str | None = None) -> dict[str, Any]:
    webhook_path = f"/v1/webhooks/intake/{src.webhook_token}" if src.webhook_token else None
    webhook_url = (
        f"{public_api_url.rstrip('/')}{webhook_path}"
        if (webhook_path and public_api_url)
        else webhook_path
    )
    is_live = src.source_type != "VENDOR_PORTAL"
    return {
        "id": str(src.id),
        "name": src.name,
        "source_type": src.source_type,
        "provider": src.provider or src.source_type.lower(),
        "config": src.config or {},
        "webhook_token": src.webhook_token,
        "webhook_path": webhook_path,
        "webhook_url": webhook_url,
        "has_webhook_secret": bool(src.webhook_secret_enc),
        "has_credentials": bool(src.credentials_enc),
        "auto_approve": bool(src.auto_approve),
        "is_live": is_live,
        "enabled": src.enabled,
        "poll_interval_seconds": src.poll_interval_seconds,
        "last_collected_at": src.last_collected_at.isoformat() if src.last_collected_at else None,
        "last_error": src.last_error,
        "collected_count": src.collected_count,
        "created_at": src.created_at.isoformat(),
    }


def run_view(run: IntakeCollectionRun) -> dict[str, Any]:
    return {
        "id": str(run.id),
        "source_id": str(run.source_id),
        "trigger": run.trigger,
        "status": run.status,
        "new_count": run.new_count,
        "updated_count": run.updated_count,
        "skipped_count": run.skipped_count,
        "error_message": run.error_message,
        "started_at": run.started_at.isoformat(),
        "finished_at": run.finished_at.isoformat() if run.finished_at else None,
    }


_IFSC_BANKS = {
    "HDFC": "HDFC Bank",
    "ICIC": "ICICI Bank",
    "SBIN": "State Bank of India",
    "UTIB": "Axis Bank",
    "KKBK": "Kotak Mahindra Bank",
    "PUNB": "Punjab National Bank",
    "BARB": "Bank of Baroda",
    "CNRB": "Canara Bank",
    "UBIN": "Union Bank of India",
    "IDIB": "Indian Bank",
    "YESB": "Yes Bank",
    "INDB": "IndusInd Bank",
    "IDFB": "IDFC First Bank",
    "FDRL": "Federal Bank",
}


def _bank_details_view(rec: CollectedInvoice) -> dict[str, Any]:
    """Bank details safe to show on screen: never the full account number.

    ``vendor_account_ref`` is a short fingerprint of account + IFSC, so the
    dashboard can spot a vendor whose bank account changed between bills.
    """
    account = re.sub(r"[\s-]", "", rec.vendor_account_number or "").upper()
    ifsc = (rec.vendor_ifsc or "").strip().upper()
    ref = hashlib.sha256(f"{account}|{ifsc}".encode()).hexdigest()[:12] if account or ifsc else None
    return {
        "vendor_account_masked": f"•••• {account[-4:]}" if account else None,
        "vendor_bank_name": _IFSC_BANKS.get(ifsc[:4]) if ifsc else None,
        "vendor_account_ref": ref,
    }


def record_view(rec: CollectedInvoice) -> dict[str, Any]:
    channel = rec.source_channel or "DIRECT_API"
    return {
        "id": str(rec.id),
        "source_id": str(rec.source_id),
        "external_id": rec.external_id,
        "content_hash": rec.content_hash,
        "update_count": rec.update_count,
        "status": rec.status,
        "source_channel": channel,
        "is_live": channel != "DEMO_FEED",
        "source_metadata": rec.source_metadata or {},
        "extraction_trace": rec.extraction_trace or {},
        "vendor_name": rec.vendor_name,
        "vendor_gstin": rec.vendor_gstin,
        "vendor_ifsc": rec.vendor_ifsc,
        "has_bank_account": bool(rec.vendor_account_number and rec.vendor_ifsc),
        **_bank_details_view(rec),
        "invoice_number": rec.invoice_number,
        "invoice_date": rec.invoice_date,
        "due_date": rec.due_date,
        "currency": rec.currency,
        "subtotal": rec.subtotal,
        "tax": rec.tax,
        "total": rec.total,
        "cgst": rec.cgst,
        "sgst": rec.sgst,
        "igst": rec.igst,
        "buyer_gstin": rec.buyer_gstin,
        "place_of_supply": rec.place_of_supply,
        "po_number": rec.po_number,
        "lines": rec.lines,
        "raw_filename": rec.raw_filename,
        "preliminary_quality_score": rec.preliminary_quality_score,
        "preliminary_quality_tier": rec.preliminary_quality_tier,
        "preliminary_gst_status": rec.preliminary_gst_status,
        "preliminary_missing_count": rec.preliminary_missing_count,
        "preliminary_quality_report": rec.preliminary_quality_report,
        "preliminary_gst_report": rec.preliminary_gst_report,
        "allowed_by": rec.allowed_by,
        "allowed_at": rec.allowed_at.isoformat() if rec.allowed_at else None,
        "allowance_note": rec.allowance_note,
        "rejected_by": rec.rejected_by,
        "rejected_at": rec.rejected_at.isoformat() if rec.rejected_at else None,
        "rejection_reason": rec.rejection_reason,
        "main_case_id": str(rec.main_case_id) if rec.main_case_id else None,
        "main_invoice_id": str(rec.main_invoice_id) if rec.main_invoice_id else None,
        "main_processing_status": rec.main_processing_status,
        "last_error": rec.last_error,
        "collected_at": rec.collected_at.isoformat(),
        "updated_at": rec.updated_at.isoformat(),
    }
