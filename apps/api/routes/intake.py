"""API routes for the physically separated automated invoice intake database & live integrations."""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import RedirectResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from apps.api.deps import get_runtime, require
from backend.domain.clock import utcnow
from backend.errors import InvalidInput
from backend.identity.actor import Actor
from backend.identity.roles import Capability
from backend.intake import events as intake_events
from backend.intake import gmail as gmail_connector
from backend.intake import service as intake
from backend.intake import webhooks as webhook_connector
from backend.intake.models import CollectedStatus, IntakeSource
from backend.runtime import Runtime

router = APIRouter(prefix="/v1/intake", tags=["intake"])
webhook_router = APIRouter(prefix="/v1/webhooks", tags=["webhooks"])

_SOURCE_TYPE_PATTERN = (
    "^(WATCH_FOLDER|VENDOR_PORTAL|EMAIL_INBOX|DEMO_MAILBOX|PUBLIC_MAILBOX|"
    "GMAIL_IMAP|GMAIL_API|API_WEBHOOK|STRIPE_WEBHOOK|RAZORPAY_WEBHOOK|"
    "EMAIL_WEBHOOK|ERP_WEBHOOK|SLACK_WEBHOOK|ERP_FEED)$"
)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceCreateIn(Strict):
    name: str = Field(min_length=2, max_length=200)
    source_type: str = Field(pattern=_SOURCE_TYPE_PATTERN)
    provider: str | None = Field(default=None, max_length=60)
    config: dict[str, Any] = Field(default_factory=dict)
    credentials: dict[str, Any] | None = None
    auto_approve: bool = False
    poll_interval_seconds: int = Field(default=30, ge=5, le=3600)
    webhook_secret: str | None = Field(default=None, max_length=200)


class SourceUpdateIn(Strict):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    config: dict[str, Any] | None = None
    credentials: dict[str, Any] | None = None
    enabled: bool | None = None
    auto_approve: bool | None = None
    poll_interval_seconds: int | None = Field(default=None, ge=5, le=3600)


class ConnectionTestIn(Strict):
    source_type: str = Field(pattern="^(GMAIL_IMAP|GMAIL_API|EMAIL_INBOX)$")
    config: dict[str, Any] = Field(default_factory=dict)
    credentials: dict[str, Any] = Field(default_factory=dict)


class TestWebhookFireIn(Strict):
    payload: dict[str, Any] | None = None
    raw_text: str | None = None
    content_type: str = Field(default="application/json", max_length=100)
    sign: bool = True


class IntakeLineIn(Strict):
    description: str = ""
    quantity: str
    unit_price: str
    tax_rate: str = "0"
    hsn_sac: str | None = None


class CollectInvoiceIn(Strict):
    external_id: str = Field(min_length=1, max_length=200)
    source_id: uuid.UUID | None = None
    vendor_name: str = Field(min_length=2, max_length=200)
    vendor_gstin: str | None = Field(default=None, max_length=30)
    vendor_account_number: str | None = Field(default=None, max_length=50)
    vendor_ifsc: str | None = Field(default=None, max_length=20)
    invoice_number: str | None = Field(default=None, max_length=100)
    invoice_date: str | None = None
    due_date: str | None = None
    currency: str = Field(default="INR", min_length=3, max_length=3)
    subtotal: str | None = None
    tax: str | None = None
    total: str | None = None
    cgst: str | None = None
    sgst: str | None = None
    igst: str | None = None
    buyer_gstin: str | None = Field(default=None, max_length=30)
    place_of_supply: str | None = Field(default=None, max_length=60)
    po_number: str | None = Field(default=None, max_length=100)
    lines: list[IntakeLineIn] = Field(default_factory=list, max_length=500)


class AllowIn(Strict):
    note: str | None = Field(default=None, max_length=1000)


class AllowBatchIn(Strict):
    record_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=1000)


class DemoMailboxSetupIn(Strict):
    mode: str = Field(default="ethereal", pattern="^(ethereal|public)$")
    auto_approve: bool = False
    recreate: bool = False


class SendDemoEmailIn(Strict):
    scenario: str = Field(
        default="v1_incomplete",
        pattern="^(v1_incomplete|v2_revised|clean_interstate|bad_gst_and_injection|custom)$",
    )
    custom_subject: str | None = Field(default=None, max_length=240)
    custom_sender: str | None = Field(default=None, max_length=200)
    custom_body: str | None = Field(default=None, max_length=12000)
    sync_immediately: bool = False


class RejectIn(Strict):
    reason: str = Field(min_length=3, max_length=1000)


def _db_label(url: str) -> str:
    if url.startswith("sqlite:///"):
        return url.removeprefix("sqlite:///")
    if "://" in url:
        return url.split("://", 1)[0] + "://[separated-intake-db]"
    return "separated-intake-db"


def _public_base_url(request: Request, rt: Runtime) -> str:
    if rt.settings.public_api_url:
        return rt.settings.public_api_url.rstrip("/")
    return str(request.base_url).rstrip("/")


def _llm_engine_label(rt: Runtime, organization_id: uuid.UUID | None = None) -> str:
    if rt.settings.model_provider == "bedrock" and rt.settings.bedrock_model_id:
        return f"Bedrock ({rt.settings.bedrock_model_id}) + Citation Parser"
    return "Built-in Citation Parser"


@router.get("/overview")
def intake_overview(
    request: Request,
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    intake.ensure_serverless_seeded(rt, actor.organization_id)
    base_url = _public_base_url(request, rt)
    sources = intake.list_sources(rt, actor.organization_id)
    records = intake.list_collected(rt, actor.organization_id, limit=200)
    runs = intake.list_runs(rt, actor.organization_id, limit=20)
    events = intake_events.list_events(rt, actor.organization_id, limit=40)
    by_status: dict[str, int] = {}
    for rec in records:
        by_status[rec.status] = by_status.get(rec.status, 0) + 1
    pending = sum(by_status.get(s, 0) for s in (CollectedStatus.COLLECTED, CollectedStatus.UPDATED))
    live_records = [r for r in records if (r.source_channel or "DIRECT_API") != "DEMO_FEED"]
    email_types = ("DEMO_MAILBOX", "PUBLIC_MAILBOX", "GMAIL_IMAP", "GMAIL_API", "EMAIL_INBOX")
    return {
        "database": {
            "separated": True,
            "location": _db_label(rt.intake_db.url),
            "main_database": _db_label(rt.db.url),
        },
        "capabilities": {
            "google_oauth_configured": bool(
                rt.settings.google_oauth_client_id and rt.settings.google_oauth_client_secret
            ),
            "extraction_engine": _llm_engine_label(rt, actor.organization_id),
            "public_api_url": base_url,
            "auto_poll_enabled": bool(
                rt.settings.auto_poll_enabled and not rt.settings.serverless_db
            ),
            "auto_poll_seconds": rt.settings.intake_poll_seconds,
        },
        "demo_scenarios": intake.list_demo_scenarios(),
        "summary": {
            "total": len(records),
            "live_total": len(live_records),
            "pending_allowance": pending,
            "verified_processed": by_status.get(CollectedStatus.VERIFIED_PROCESSED, 0),
            "rejected": by_status.get(CollectedStatus.REJECTED, 0),
            "failed": by_status.get(CollectedStatus.FAILED, 0),
            "updated_records": sum(1 for r in records if r.update_count > 0),
            "by_status": by_status,
            "active_sources": sum(1 for s in sources if s.enabled),
            "gmail_connected": any(
                s.source_type in email_types and s.enabled and bool(s.credentials_enc)
                for s in sources
            ),
            "webhook_sources": sum(1 for s in sources if s.webhook_token and s.enabled),
        },
        "sources": [intake.source_view(s, public_api_url=base_url) for s in sources],
        "recent_runs": [intake.run_view(r) for r in runs],
        "recent_events": events,
        "items": [intake.record_view(r) for r in records],
    }


@router.get("/live-feed")
def intake_live_feed(
    request: Request,
    since: datetime | None = None,
    limit: int = Query(default=30, ge=1, le=100),
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    """Real-time feed of live extractions, email syncs, webhook hits, and updated invoices."""
    base_url = _public_base_url(request, rt)
    sources = intake.list_sources(rt, actor.organization_id)
    events = intake_events.list_events(rt, actor.organization_id, since=since, limit=limit)
    records = intake.list_collected(rt, actor.organization_id, limit=25)
    email_types = ("DEMO_MAILBOX", "PUBLIC_MAILBOX", "GMAIL_IMAP", "GMAIL_API", "EMAIL_INBOX")
    return {
        "server_time": utcnow().isoformat(),
        "extraction_engine": _llm_engine_label(rt, actor.organization_id),
        "auto_poll_enabled": bool(rt.settings.auto_poll_enabled and not rt.settings.serverless_db),
        "auto_poll_seconds": rt.settings.intake_poll_seconds,
        "gmail_connected": any(
            s.source_type in email_types and s.enabled and bool(s.credentials_enc) for s in sources
        ),
        "webhook_count": sum(1 for s in sources if s.webhook_token and s.enabled),
        "sources": [intake.source_view(s, public_api_url=base_url) for s in sources],
        "events": events,
        "latest_records": [intake.record_view(r) for r in records],
    }


@router.get("/stream")
async def intake_event_stream(
    request: Request,
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    """Server-Sent Events (SSE) stream pushing live extraction and webhook events as they happen."""
    loop = asyncio.get_running_loop()
    queue = intake_events.hub.subscribe(actor.organization_id, loop)

    async def generate():
        try:
            hello = json.dumps({"status": "connected", "server_time": utcnow().isoformat()})
            yield f"event: connected\ndata: {hello}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"event: intake_event\ndata: {json.dumps(ev)}\n\n"
                except TimeoutError:
                    yield f": heartbeat {utcnow().isoformat()}\n\n"
        finally:
            intake_events.hub.unsubscribe(actor.organization_id, queue)

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/sources")
def list_sources(
    request: Request,
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    base_url = _public_base_url(request, rt)
    return [
        intake.source_view(s, public_api_url=base_url)
        for s in intake.list_sources(rt, actor.organization_id)
    ]


@router.post("/sources", status_code=201)
def create_source(
    request: Request,
    body: SourceCreateIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    base_url = _public_base_url(request, rt)
    src, plain_secret = intake.create_source(
        rt,
        actor,
        name=body.name,
        source_type=body.source_type,
        provider=body.provider,
        config=body.config,
        credentials=body.credentials,
        auto_approve=body.auto_approve,
        poll_interval_seconds=body.poll_interval_seconds,
        webhook_secret=body.webhook_secret,
    )
    out = intake.source_view(src, public_api_url=base_url)
    if plain_secret:
        out["webhook_secret"] = plain_secret
    return out


@router.patch("/sources/{source_id}")
def update_source(
    request: Request,
    source_id: uuid.UUID,
    body: SourceUpdateIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    base_url = _public_base_url(request, rt)
    src = intake.update_source(
        rt,
        actor,
        source_id,
        name=body.name,
        config=body.config,
        credentials=body.credentials,
        enabled=body.enabled,
        auto_approve=body.auto_approve,
        poll_interval_seconds=body.poll_interval_seconds,
    )
    return intake.source_view(src, public_api_url=base_url)


@router.delete("/sources/{source_id}")
def delete_source(
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    intake.delete_source(rt, actor, source_id)
    return {"deleted": True, "id": str(source_id)}


@router.post("/sources/{source_id}/sync")
def sync_source(
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    run = intake.sync_source(rt, actor, source_id)
    return intake.run_view(run)


@router.post("/sources/sync-all")
def sync_all_live_sources(
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Trigger immediate live sync across all enabled Gmail, IMAP, and Watch Folder connectors."""
    sources = intake.list_sources(rt, actor.organization_id)
    results: list[dict[str, Any]] = []
    for src in sources:
        if not src.enabled:
            continue
        if src.source_type in (
            "DEMO_MAILBOX",
            "PUBLIC_MAILBOX",
            "GMAIL_IMAP",
            "GMAIL_API",
            "EMAIL_INBOX",
        ):
            if not src.credentials_enc:
                continue
            run = intake.sync_source(rt, actor, src.id)
            results.append(
                {"source_id": str(src.id), "name": src.name, "run": intake.run_view(run)}
            )
        elif src.source_type == "WATCH_FOLDER":
            run = intake.sync_source(rt, actor, src.id)
            results.append(
                {"source_id": str(src.id), "name": src.name, "run": intake.run_view(run)}
            )
    return {
        "synced_sources": len(results),
        "total_new": sum(r["run"]["new_count"] for r in results),
        "total_updated": sum(r["run"]["updated_count"] for r in results),
        "results": results,
    }


@router.get("/demo-mailbox/scenarios")
def get_demo_mailbox_scenarios(
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
):
    _ = actor
    return intake.list_demo_scenarios()


@router.post("/demo-mailbox/setup", status_code=201)
def setup_demo_mailbox(
    request: Request,
    body: DemoMailboxSetupIn = DemoMailboxSetupIn(),
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Provision a real live demo email inbox with 4-second automatic invoice fetching."""
    base_url = _public_base_url(request, rt)
    try:
        src = intake.setup_demo_mailbox(
            rt,
            actor,
            mode=body.mode,
            auto_approve=body.auto_approve,
            recreate=body.recreate,
        )
    except InvalidInput:
        raise
    except Exception as exc:
        raise InvalidInput(
            f"Could not provision demo mailbox: {exc}", code="DEMO_MAILBOX_ERROR"
        ) from None
    return intake.source_view(src, public_api_url=base_url)


@router.post("/demo-mailbox/{source_id}/send")
def send_to_demo_mailbox(
    source_id: uuid.UUID,
    body: SendDemoEmailIn = SendDemoEmailIn(),
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Send a real MIME invoice email (+ PDF) over SMTP to the demo mailbox."""
    try:
        return intake.send_demo_email(
            rt,
            actor,
            source_id,
            scenario=body.scenario,
            custom_subject=body.custom_subject,
            custom_sender=body.custom_sender,
            custom_body=body.custom_body,
            sync_immediately=body.sync_immediately,
        )
    except InvalidInput:
        raise
    except Exception as exc:
        raise InvalidInput(f"Failed to send email: {exc}", code="DEMO_EMAIL_SEND_FAILED") from None


@router.post("/sources/{source_id}/test")
def test_existing_source(
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    try:
        return intake.test_source_connection(rt, actor, source_id)
    except InvalidInput:
        raise
    except Exception as exc:
        raise InvalidInput(
            f"Connection test failed: {exc}", code="CONNECTION_TEST_FAILED"
        ) from None


@router.post("/test-connection")
def test_connection_preflight(
    body: ConnectionTestIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Test live Gmail IMAP or Gmail REST API credentials before creating a connector."""
    _ = actor
    try:
        if body.source_type in ("GMAIL_IMAP", "EMAIL_INBOX"):
            email_addr = str(
                body.credentials.get("email") or body.config.get("email") or ""
            ).strip()
            app_pw = str(
                body.credentials.get("app_password") or body.credentials.get("password") or ""
            ).strip()
            if not email_addr or not app_pw:
                raise InvalidInput("Both email and app_password are required.")
            return gmail_connector.test_gmail_imap_connection(
                email_address=email_addr,
                app_password=app_pw,
                imap_host=str(body.config.get("imap_host") or "imap.gmail.com"),
                imap_port=int(body.config.get("imap_port") or 993),
                mailbox=str(body.config.get("mailbox") or "INBOX"),
                search_query=str(
                    body.config.get("search_query") or gmail_connector.DEFAULT_GMAIL_QUERY
                ),
                since_days=int(body.config.get("since_days") or 30),
            )
        return gmail_connector.test_gmail_api_connection(
            rt,
            creds=body.credentials,
            search_query=str(
                body.config.get("search_query") or gmail_connector.DEFAULT_GMAIL_QUERY
            ),
        )
    except InvalidInput:
        raise
    except Exception as exc:
        raise InvalidInput(
            f"Live connection failed: {exc}", code="CONNECTION_TEST_FAILED"
        ) from None


@router.get("/sources/{source_id}/secret")
def get_webhook_secret(
    request: Request,
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    base_url = _public_base_url(request, rt)
    src, secret = intake.reveal_webhook_secret(rt, actor, source_id)
    webhook_url = f"{base_url}/v1/webhooks/intake/{src.webhook_token}"
    return {
        "source_id": str(src.id),
        "webhook_token": src.webhook_token,
        "webhook_url": webhook_url,
        "webhook_secret": secret,
        "signature_header": "X-FinGuard-Signature",
        "secret_header": "X-Webhook-Secret",
    }


@router.post("/sources/{source_id}/rotate-secret")
def rotate_secret(
    request: Request,
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    base_url = _public_base_url(request, rt)
    src, secret = intake.rotate_webhook_secret(rt, actor, source_id)
    out = intake.source_view(src, public_api_url=base_url)
    out["webhook_secret"] = secret
    return out


@router.post("/sources/{source_id}/test-webhook")
def fire_signed_test_webhook(
    source_id: uuid.UUID,
    body: TestWebhookFireIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Deliver a real HMAC-signed webhook payload via the public webhook path."""
    src, secret = intake.reveal_webhook_secret(rt, actor, source_id)
    if not src.webhook_token:
        raise InvalidInput("This source does not have a webhook endpoint", code="NOT_A_WEBHOOK")

    if body.payload is not None:
        raw_body = json.dumps(body.payload).encode("utf-8")
        ct = "application/json"
    elif body.raw_text is not None:
        raw_body = body.raw_text.encode("utf-8")
        ct = body.content_type or "text/plain"
    else:
        raise InvalidInput("Provide either payload (JSON) or raw_text.", code="INVALID_INPUT")

    headers: dict[str, str] = {"content-type": ct}
    if body.sign and secret:
        headers["x-finguard-signature"] = webhook_connector.sign_webhook_payload(secret, raw_body)

    return webhook_connector.receive_intake_webhook(
        rt,
        webhook_token=src.webhook_token,
        raw_body=raw_body,
        content_type=ct,
        headers=headers,
    )


@router.post("/upload", status_code=201)
async def upload_live_invoice_file(
    file: UploadFile = File(...),
    external_id: str | None = Form(default=None),
    auto_approve: bool = Form(default=False),
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Upload a real PDF, TXT, JSON, or EML invoice file directly into live extraction."""
    raw = await file.read()
    if not raw:
        raise InvalidInput("Uploaded file is empty", code="EMPTY_FILE")
    if len(raw) > rt.settings.max_upload_bytes:
        raise InvalidInput("Uploaded file exceeds size limit", code="FILE_TOO_LARGE")
    return intake.upload_live_document(
        rt,
        actor,
        filename=file.filename or "invoice.pdf",
        media_type=file.content_type or "application/pdf",
        raw_bytes=raw,
        external_id=external_id,
        auto_approve=auto_approve,
    )


@router.get("/gmail/oauth/start")
def start_gmail_oauth(
    request: Request,
    source_name: str = Query(default="Gmail Live Inbox", min_length=2, max_length=150),
    return_url: str | None = None,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    """Return a Google OAuth2 authorization URL when Google OAuth client env vars are configured."""
    if not rt.settings.google_oauth_client_id or not rt.settings.google_oauth_client_secret:
        raise InvalidInput(
            "Google OAuth client is not configured on this server. Set FINGUARD_GOOGLE_CLIENT_ID "
            "and FINGUARD_GOOGLE_OAUTH_CLIENT_SECRET, or connect via Gmail IMAP App Password.",
            code="GOOGLE_OAUTH_NOT_CONFIGURED",
        )
    redirect_uri = (
        rt.settings.google_oauth_redirect_uri
        or f"{_public_base_url(request, rt)}/v1/intake/gmail/oauth/callback"
    )
    state_payload = json.dumps(
        {
            "org": str(actor.organization_id),
            "sub": actor.subject,
            "name": source_name,
            "return_url": return_url
            or f"{rt.settings.web_origin.split(',')[0].strip()}/integrations",
        }
    )
    signed_state = rt.cipher.encrypt(state_payload)
    auth_url = gmail_connector.build_google_oauth_url(
        client_id=rt.settings.google_oauth_client_id,
        redirect_uri=redirect_uri,
        state=signed_state,
    )
    return {"auth_url": auth_url, "redirect_uri": redirect_uri}


@router.get("/gmail/oauth/callback")
def gmail_oauth_callback(
    request: Request,
    code: str,
    state: str,
    rt: Runtime = Depends(get_runtime),
):
    """Exchange Google OAuth2 code, store encrypted token, and run initial live Gmail sync."""
    if not rt.settings.google_oauth_client_id or not rt.settings.google_oauth_client_secret:
        raise InvalidInput(
            "Google OAuth client is not configured.", code="GOOGLE_OAUTH_NOT_CONFIGURED"
        )
    try:
        st = json.loads(rt.cipher.decrypt(state))
        org_id = uuid.UUID(st["org"])
        subject = str(st["sub"])
        source_name = str(st.get("name") or "Gmail Live Inbox")
        return_url = str(st.get("return_url") or "/integrations")
    except Exception:
        raise InvalidInput("Invalid or expired OAuth state", code="INVALID_OAUTH_STATE") from None

    redirect_uri = (
        rt.settings.google_oauth_redirect_uri
        or f"{_public_base_url(request, rt)}/v1/intake/gmail/oauth/callback"
    )
    tokens = gmail_connector.exchange_google_oauth_code(
        client_id=rt.settings.google_oauth_client_id,
        client_secret=rt.settings.google_oauth_client_secret,
        redirect_uri=redirect_uri,
        code=code,
    )
    creds = {
        "access_token": tokens.get("access_token"),
        "refresh_token": tokens.get("refresh_token"),
        "client_id": rt.settings.google_oauth_client_id,
        "client_secret": rt.settings.google_oauth_client_secret,
    }
    profile = gmail_connector.test_gmail_api_connection(rt, creds=creds)
    email_addr = profile.get("account") or "Gmail Account"

    from sqlalchemy import select

    with rt.intake_db.session() as session:
        existing = session.scalars(
            select(IntakeSource).where(
                IntakeSource.organization_id == org_id,
                IntakeSource.name == source_name,
            )
        ).first()
        enc = gmail_connector.encrypt_source_credentials(rt, creds)
        if existing is not None:
            existing.source_type = "GMAIL_API"
            existing.provider = "gmail_api"
            existing.credentials_enc = enc
            cfg = dict(existing.config or {})
            cfg.update({"email": email_addr, "auto_poll": True})
            existing.config = cfg
            existing.enabled = True
            existing.last_error = None
            existing.updated_at = utcnow()
            src_id = existing.id
        else:
            src = IntakeSource(
                organization_id=org_id,
                name=source_name,
                source_type="GMAIL_API",
                provider="gmail_api",
                config={
                    "email": email_addr,
                    "search_query": gmail_connector.DEFAULT_GMAIL_QUERY,
                    "auto_poll": True,
                },
                credentials_enc=enc,
                enabled=True,
                poll_interval_seconds=30,
                created_by=subject,
            )
            session.add(src)
            session.flush()
            src_id = src.id

    from backend.intake.collector import run_source_collection

    run_source_collection(rt, org_id, src_id, trigger="OAUTH_CONNECT")
    sep = "&" if "?" in return_url else "?"
    return RedirectResponse(url=f"{return_url}{sep}gmail=connected")


@router.post("/collect", status_code=201)
def collect_invoice(
    body: CollectInvoiceIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    data = body.model_dump(exclude={"external_id", "source_id"})
    record, action = intake.collect_via_api(
        rt,
        actor,
        external_id=body.external_id,
        source_id=body.source_id,
        data=data,
    )
    return {"action": action, "record": intake.record_view(record)}


@router.get("/invoices")
def list_collected_invoices(
    status: str | None = None,
    quality_tier: str | None = None,
    gst_status: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    rows = intake.list_collected(
        rt,
        actor.organization_id,
        status=status,
        quality_tier=quality_tier,
        gst_status=gst_status,
        limit=limit,
    )
    return [intake.record_view(r) for r in rows]


@router.get("/invoices/{record_id}")
def get_collected_invoice(
    record_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.record_view(intake.get_collected(rt, actor.organization_id, record_id))


@router.post("/invoices/{record_id}/allow")
def allow_collected_invoice(
    record_id: uuid.UUID,
    body: AllowIn = AllowIn(),
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.allow_and_process(rt, actor, record_id, note=body.note)


@router.post("/invoices/allow-batch")
def allow_collected_batch(
    body: AllowBatchIn,
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.allow_batch(rt, actor, body.record_ids, note=body.note)


@router.post("/invoices/{record_id}/reject")
def reject_collected_invoice(
    record_id: uuid.UUID,
    body: RejectIn,
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.record_view(intake.reject_collected(rt, actor, record_id, reason=body.reason))


# ── Public Multi-Provider Inbound Webhook Endpoint ───────────────────────────


@webhook_router.post("/intake/{webhook_token}")
async def receive_public_intake_webhook(
    webhook_token: str,
    request: Request,
    rt: Runtime = Depends(get_runtime),
):
    """Receive signed external webhooks (Stripe, Razorpay, email, Zoho, Slack, Gmail, PDF)."""
    content_type = request.headers.get("content-type", "")
    headers = dict(request.headers)
    ct_lower = content_type.split(";", 1)[0].strip().lower()

    if ct_lower == "multipart/form-data":
        form = await request.form()
        form_fields: dict[str, str] = {}
        uploaded_files: list[tuple[str, str, bytes]] = []
        for k, v in form.multi_items():
            if hasattr(v, "read"):
                data = await v.read()
                uploaded_files.append(
                    (
                        getattr(v, "filename", None) or "attachment.pdf",
                        getattr(v, "content_type", None) or "application/pdf",
                        data,
                    )
                )
            else:
                form_fields[k] = str(v)
        raw_body = json.dumps(form_fields, sort_keys=True).encode("utf-8")
        return webhook_connector.receive_intake_webhook(
            rt,
            webhook_token=webhook_token,
            raw_body=raw_body,
            content_type=content_type,
            headers=headers,
            form_fields=form_fields,
            uploaded_files=uploaded_files,
        )

    raw_body = await request.body()
    return webhook_connector.receive_intake_webhook(
        rt,
        webhook_token=webhook_token,
        raw_body=raw_body,
        content_type=content_type,
        headers=headers,
    )
