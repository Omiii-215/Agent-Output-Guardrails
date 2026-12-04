"""Intake service: manage sources, inspect collected records, allow & process into core DB.

Collected invoices stay isolated inside ``runtime.intake_db`` until explicitly
allowed (`allow_and_process` / `allow_batch`). Once allowed, the service:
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
import threading
import uuid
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

from .collector import run_source_collection, upsert_collected_invoice
from .models import CollectedInvoice, CollectedStatus, IntakeCollectionRun, IntakeSource

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake")
_SERVERLESS_SEED_LOCK = threading.Lock()


def ensure_default_sources(
    rt: Runtime, organization_id: uuid.UUID, slug: str
) -> list[IntakeSource]:
    """Create default automated collection sources in the separated intake DB if missing."""
    defaults = [
        (
            "Watch Folder (Local Inbox)",
            "WATCH_FOLDER",
            {"folder": str(rt.settings.intake_watch_root / slug), "auto_poll": True},
            15,
        ),
        (
            "Vendor Portal Auto-Feed",
            "VENDOR_PORTAL",
            {"auto_poll": False, "feed": "synthetic-gst-vendors"},
            60,
        ),
        (
            "ERP / Email API Webhook",
            "API_WEBHOOK",
            {"endpoint": "/v1/intake/collect"},
            60,
        ),
    ]
    out: list[IntakeSource] = []
    with rt.intake_db.session() as session:
        for name, stype, cfg, interval in defaults:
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
                    config=cfg,
                    enabled=True,
                    poll_interval_seconds=interval,
                    created_by="system:onboarding",
                )
                session.add(existing)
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


def create_source(
    rt: Runtime,
    actor: Actor,
    *,
    name: str,
    source_type: str,
    config: dict[str, Any] | None = None,
    poll_interval_seconds: int = 30,
) -> IntakeSource:
    actor.require(Capability.INTAKE_MANAGE)
    if source_type not in (
        "WATCH_FOLDER",
        "VENDOR_PORTAL",
        "EMAIL_INBOX",
        "API_WEBHOOK",
        "ERP_FEED",
    ):
        raise InvalidInput("Unsupported intake source_type", code="INVALID_SOURCE_TYPE")
    with rt.intake_db.session() as session:
        dup = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == actor.organization_id,
                IntakeSource.name == name,
            )
        ).first()
        if dup is not None:
            raise Conflict("An intake source with this name already exists", code="SOURCE_EXISTS")
        src = IntakeSource(
            organization_id=actor.organization_id,
            name=name,
            source_type=source_type,
            config=dict(config or {}),
            enabled=True,
            poll_interval_seconds=poll_interval_seconds,
            created_by=actor.subject,
        )
        session.add(src)
        session.flush()
        return src


def list_sources(rt: Runtime, organization_id: uuid.UUID) -> list[IntakeSource]:
    with rt.intake_db.session() as session:
        return list(
            session.scalars(
                select(IntakeSource)
                .where(IntakeSource.organization_id == organization_id)
                .order_by(IntakeSource.created_at)
            ).all()
        )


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
                    config={"endpoint": "/v1/intake/collect"},
                    enabled=True,
                    created_by=actor.subject,
                )
                session.add(src)
                session.flush()
        resolved_source_id = src.id

    record, action = upsert_collected_invoice(
        rt,
        organization_id=actor.organization_id,
        source_id=resolved_source_id,
        external_id=external_id,
        data=data,
        raw_document_bytes=raw_document_bytes,
        raw_filename=raw_filename,
        raw_media_type=raw_media_type,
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
        return rec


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
                        # Elevate temporary vendor_write check via system actor if caller is manager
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
                        # Invalid bank details: leave unverified so deterministic rules block safely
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

        # Immediately drain queued verification & automated authorization/execution jobs
        from backend.worker import run_once

        run_once(rt, max_jobs=30)

        # Inspect resulting state from main DB to sync back to separated intake DB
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


def source_view(src: IntakeSource) -> dict[str, Any]:
    return {
        "id": str(src.id),
        "name": src.name,
        "source_type": src.source_type,
        "config": src.config,
        "enabled": src.enabled,
        "poll_interval_seconds": src.poll_interval_seconds,
        "last_collected_at": src.last_collected_at.isoformat() if src.last_collected_at else None,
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


def record_view(rec: CollectedInvoice) -> dict[str, Any]:
    return {
        "id": str(rec.id),
        "source_id": str(rec.source_id),
        "external_id": rec.external_id,
        "content_hash": rec.content_hash,
        "update_count": rec.update_count,
        "status": rec.status,
        "vendor_name": rec.vendor_name,
        "vendor_gstin": rec.vendor_gstin,
        "vendor_ifsc": rec.vendor_ifsc,
        "has_bank_account": bool(rec.vendor_account_number and rec.vendor_ifsc),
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
