"""Real Gmail & IMAP email invoice collector (Gmail IMAP + App Password & Gmail REST API OAuth2).

Connects to live mailboxes, parses real MIME emails + PDF/text/JSON attachments,
runs citation-grounded live extraction, links revised/reply invoice emails to
existing records for automatic live updates, and emits real-time dashboard events.
"""

from __future__ import annotations

import base64
import contextlib
import email
import hashlib
import imaplib
import json
import logging
import re
import time
import urllib.parse
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from email import policy
from email.header import decode_header
from typing import TYPE_CHECKING, Any

import httpx

from .events import emit_event
from .extractor import extract_live_invoice

if TYPE_CHECKING:
    from backend.runtime import Runtime

    from .models import IntakeSource

log = logging.getLogger("finguard.intake.gmail")

GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1"
GOOGLE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token"
GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly"

DEFAULT_GMAIL_QUERY = (
    "has:attachment OR subject:(invoice OR bill OR receipt OR GST OR payment OR statement)"
)
_INVOICE_HINT_RE = re.compile(
    r"\b(invoice|tax\s+invoice|bill\s+no|gstin|cgst|sgst|igst|amount\s+due|grand\s+total|purchase\s+order|po\s*#)\b",
    re.I,
)
_PDF_MIME_TYPES = frozenset(
    {
        "application/pdf",
        "application/x-pdf",
        "application/acrobat",
        "application/vnd.pdf",
        "text/pdf",
    }
)
_SUPPORTED_ATTACH_TYPES = {
    "application/pdf",
    "text/plain",
    "text/csv",
    "application/json",
}
_SUPPORTED_EXTS = {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".json": "application/json",
}


@dataclass
class EmailAttachment:
    filename: str
    media_type: str
    data: bytes


@dataclass
class ParsedEmail:
    message_id: str
    thread_id: str | None
    subject: str
    sender: str
    received_at: str | None
    text_body: str
    html_body: str
    attachments: list[EmailAttachment] = field(default_factory=list)


def _decode_mime_header(value: str | None) -> str:
    if not value:
        return ""
    parts: list[str] = []
    for chunk, charset in decode_header(value):
        if isinstance(chunk, bytes):
            parts.append(chunk.decode(charset or "utf-8", errors="replace"))
        else:
            parts.append(str(chunk))
    return "".join(parts).strip()


def _looks_like_pdf_bytes(data: bytes | None) -> bool:
    if not data or len(data) < 5:
        return False
    return data[:16].lstrip().startswith(b"%PDF-")


def _attachment_media_type(
    filename: str | None, content_type: str | None, data: bytes | None = None
) -> str | None:
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if ct in _PDF_MIME_TYPES:
        return "application/pdf"
    if ct in _SUPPORTED_ATTACH_TYPES:
        return ct
    if filename:
        low = filename.strip().strip('"').lower()
        for ext, mime in _SUPPORTED_EXTS.items():
            if low.endswith(ext):
                return mime
    if _looks_like_pdf_bytes(data):
        return "application/pdf"
    return None


def _collect_mime_parts(
    msg: email.message.Message,
    text_parts: list[str],
    html_parts: list[str],
    attachments: list[EmailAttachment],
    seen_hashes: set[str],
    depth: int = 0,
) -> None:
    if depth > 4:
        return
    if not msg.is_multipart():
        payload = msg.get_payload(decode=True) or b""
        ctype = (msg.get_content_type() or "text/plain").lower()
        filename = _decode_mime_header(msg.get_filename())
        media = _attachment_media_type(filename, ctype, payload)
        if media == "application/pdf" or (filename and media):
            digest = hashlib.sha256(payload).hexdigest()
            if payload and digest not in seen_hashes:
                seen_hashes.add(digest)
                attachments.append(
                    EmailAttachment(
                        filename=filename or f"invoice-{len(attachments) + 1}.pdf",
                        media_type=media,
                        data=payload,
                    )
                )
            return
        charset = msg.get_content_charset() or "utf-8"
        decoded = payload.decode(charset, errors="replace")
        if ctype == "text/html":
            html_parts.append(decoded)
        else:
            text_parts.append(decoded)
        return

    for part in msg.walk():
        if part.is_multipart():
            continue
        disp = str(part.get_content_disposition() or "").lower()
        filename = _decode_mime_header(part.get_filename())
        ctype = (part.get_content_type() or "").lower()
        payload = part.get_payload(decode=True)
        if not payload:
            continue

        # Recursively unpack forwarded .eml attachments so nested PDFs are never missed
        if ctype == "message/rfc822" or (filename and filename.lower().endswith(".eml")):
            nested = email.message_from_bytes(payload, policy=policy.default)
            _collect_mime_parts(
                nested, text_parts, html_parts, attachments, seen_hashes, depth=depth + 1
            )
            continue

        is_pdf_part = (
            ctype in _PDF_MIME_TYPES
            or (filename and filename.strip().lower().endswith(".pdf"))
            or _looks_like_pdf_bytes(payload)
        )
        if is_pdf_part or disp == "attachment" or filename:
            media = _attachment_media_type(filename, ctype, payload)
            if media:
                digest = hashlib.sha256(payload).hexdigest()
                if digest not in seen_hashes:
                    seen_hashes.add(digest)
                    ext = "pdf" if media == "application/pdf" else media.split("/")[-1]
                    attachments.append(
                        EmailAttachment(
                            filename=filename or f"attachment-{len(attachments) + 1}.{ext}",
                            media_type=media,
                            data=payload,
                        )
                    )
            continue

        charset = part.get_content_charset() or "utf-8"
        decoded = payload.decode(charset, errors="replace")
        if ctype == "text/plain":
            text_parts.append(decoded)
        elif ctype == "text/html":
            html_parts.append(decoded)


def parse_mime_message(
    raw_bytes: bytes, *, fallback_id: str = "", thread_id: str | None = None
) -> ParsedEmail:
    """Parse raw RFC822 MIME email bytes into subject, sender, bodies, and invoice attachments."""
    msg = email.message_from_bytes(raw_bytes, policy=policy.default)
    subject = _decode_mime_header(msg.get("Subject"))
    sender = _decode_mime_header(msg.get("From"))
    message_id = (
        msg.get("Message-ID") or fallback_id or hashlib.sha256(raw_bytes).hexdigest()[:24]
    ).strip()
    in_reply_to = (msg.get("In-Reply-To") or "").strip()
    references = (msg.get("References") or "").strip()
    resolved_thread = (
        thread_id or (references.split()[0] if references else None) or in_reply_to or None
    )
    received_at = msg.get("Date")

    text_parts: list[str] = []
    html_parts: list[str] = []
    attachments: list[EmailAttachment] = []
    _collect_mime_parts(msg, text_parts, html_parts, attachments, set())

    return ParsedEmail(
        message_id=message_id,
        thread_id=resolved_thread,
        subject=subject,
        sender=sender,
        received_at=received_at,
        text_body="\n".join(text_parts).strip(),
        html_body="\n".join(html_parts).strip(),
        attachments=attachments,
    )


def derive_email_external_id(
    parsed: ParsedEmail, extracted_data: dict[str, Any], attachment_name: str | None = None
) -> str:
    """Stable key linking revised invoice emails or thread replies to the same invoice record."""
    inv_no = str(extracted_data.get("invoice_number") or "").strip()
    if inv_no:
        norm = re.sub(r"[^A-Z0-9]+", "-", inv_no.upper()).strip("-")
        if norm:
            return f"EMAIL-INV:{norm}"[:190]
    suffix = f":{re.sub(r'[^A-Za-z0-9._-]+', '', attachment_name)[:40]}" if attachment_name else ""
    if parsed.thread_id:
        th_hash = hashlib.sha256(parsed.thread_id.encode("utf-8")).hexdigest()[:16]
        return f"EMAIL-THREAD:{th_hash}{suffix}"[:190]
    msg_hash = hashlib.sha256(parsed.message_id.encode("utf-8")).hexdigest()[:16]
    return f"EMAIL-MSG:{msg_hash}{suffix}"[:190]


def decrypt_source_credentials(rt: Runtime, source: IntakeSource) -> dict[str, Any]:
    if not source.credentials_enc:
        return {}
    try:
        raw = rt.cipher.decrypt(source.credentials_enc)
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def encrypt_source_credentials(rt: Runtime, creds: dict[str, Any]) -> str:
    return rt.cipher.encrypt(json.dumps(creds))


def get_seen_message_ids(source: IntakeSource, key: str = "seen_uids") -> set[str]:
    raw = (source.config or {}).get(key)
    if not isinstance(raw, list):
        return set()
    return {str(item) for item in raw if item is not None}


def record_seen_message_ids(
    rt: Runtime, source_id: uuid.UUID, new_ids: list[str], key: str = "seen_uids"
) -> None:
    """Persist processed message UIDs/IDs in source.config so each email is ingested once."""
    if not new_ids:
        return
    from .models import IntakeSource as _IntakeSource

    with rt.intake_db.session() as session:
        src = session.get(_IntakeSource, source_id)
        if src is None:
            return
        cfg = dict(src.config or {})
        existing = [str(x) for x in (cfg.get(key) or []) if x is not None]
        seen_set = set(existing)
        for item in new_ids:
            s_item = str(item)
            if s_item not in seen_set:
                existing.append(s_item)
                seen_set.add(s_item)
        cfg[key] = existing[-500:]
        src.config = cfg
        session.flush()


def _looks_like_invoice(
    parsed: ParsedEmail,
    extracted: dict[str, Any],
    has_attachment: bool,
    attachment: EmailAttachment | None = None,
) -> bool:
    if attachment is not None and attachment.media_type == "application/pdf":
        return True
    if extracted.get("invoice_number") and (
        extracted.get("total") or extracted.get("vendor_gstin")
    ):
        return True
    if extracted.get("total") and (
        extracted.get("vendor_gstin") or extracted.get("lines") or has_attachment
    ):
        return True
    combined = f"{parsed.subject}\n{parsed.text_body[:2000]}"
    if has_attachment and _INVOICE_HINT_RE.search(combined):
        return True
    return bool(extracted.get("invoice_number") and _INVOICE_HINT_RE.search(combined))


def _ingest_parsed_email(
    rt: Runtime,
    source: IntakeSource,
    parsed: ParsedEmail,
    *,
    channel: str,
    strict_filter: bool = True,
) -> tuple[int, int, int]:
    """Extract and upsert invoice(s) from one parsed email into the separated intake DB."""
    from .collector import upsert_collected_invoice

    new_count = updated_count = skipped_count = 0
    attachments = parsed.attachments or [None]

    for att in attachments:
        pkg = extract_live_invoice(
            rt,
            channel=channel,
            organization_id=source.organization_id,
            raw_bytes=att.data if att else None,
            media_type=att.media_type if att else None,
            filename=att.filename if att else None,
            email_subject=parsed.subject,
            email_from=parsed.sender,
            email_text=parsed.text_body,
            email_html=parsed.html_body,
        )
        if strict_filter and not _looks_like_invoice(
            parsed, pkg.data, att is not None, attachment=att
        ):
            skipped_count += 1
            continue

        ext_id = derive_email_external_id(
            parsed, pkg.data, attachment_name=att.filename if att else None
        )
        metadata = {
            "channel": channel,
            "from": parsed.sender,
            "subject": parsed.subject,
            "message_id": parsed.message_id,
            "thread_id": parsed.thread_id,
            "received_at": parsed.received_at,
            "attachment_name": att.filename if att else None,
            "attachment_type": att.media_type if att else None,
        }
        record, action = upsert_collected_invoice(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            external_id=ext_id,
            data=pkg.data,
            raw_document_bytes=pkg.raw_document_bytes,
            raw_filename=pkg.raw_filename,
            raw_media_type=pkg.raw_media_type,
            source_channel=channel,
            source_metadata=metadata,
            extraction_trace=pkg.trace,
            injection_flags=pkg.injection_flags,
        )
        if action == "created":
            new_count += 1
        elif action == "updated":
            updated_count += 1
        else:
            skipped_count += 1

        if action in ("created", "updated"):
            _maybe_auto_approve_source_record(rt, source, record, pkg.injection_flags)

    return new_count, updated_count, skipped_count


def _maybe_auto_approve_source_record(
    rt: Runtime, source: IntakeSource, record: Any, injection_flags: list[str]
) -> None:
    """When a connector has auto_approve enabled, promote clean Grade A/B invoices automatically."""
    if not getattr(source, "auto_approve", False):
        return
    if injection_flags:
        return
    if record.preliminary_gst_status == "FAILED":
        return
    if record.preliminary_quality_tier not in ("EXCELLENT", "GOOD"):
        return
    from backend.identity.actor import Actor
    from backend.identity.roles import ROLE_CAPABILITIES, Capability, Role

    from .service import allow_and_process

    auto_actor = Actor(
        actor_type="service",
        subject=f"connector:{source.source_type.lower()}",
        display_name=f"Auto-Intake ({source.name})",
        organization_id=source.organization_id,
        principal_id=source.id,
        roles=("finance_operator",),
        # Approves only clean Grade A/B bills, and only on sources a manager set to auto-approve.
        capabilities=ROLE_CAPABILITIES[Role.FINANCE_OPERATOR] | {Capability.INTAKE_ALLOW},
        authorization_revision=1,
    )
    try:
        res = allow_and_process(
            rt,
            auto_actor,
            record.id,
            note=(
                f"Auto-approved by live connector '{source.name}' "
                f"(Grade {record.preliminary_quality_tier})"
            ),
        )
        emit_event(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            record_id=record.id,
            event_type="INVOICE_AUTO_APPROVED",
            channel=record.source_channel or source.source_type,
            title=f"Auto-approved {record.invoice_number or record.external_id}",
            summary=(
                f"{record.vendor_name} · Score {res['processing']['quality_score']}/100 · "
                f"Tax {res['processing']['gst_status']} · Stage {res['processing']['case_status']}"
            ),
            payload={
                "invoice_number": record.invoice_number or record.external_id,
                "vendor_name": record.vendor_name,
                "total": record.total,
                "currency": record.currency,
                "processing": res["processing"],
            },
        )
    except Exception as exc:
        log.warning("auto-approve skipped for collected invoice %s: %s", record.id, exc)


# ── Gmail IMAP / Generic IMAP Connector ──────────────────────────────────────


def _open_imap(host: str, port: int, email_addr: str, app_password: str) -> imaplib.IMAP4_SSL:
    clean_pw = app_password.replace(" ", "").strip()
    conn = imaplib.IMAP4_SSL(host, port, timeout=15)
    conn.login(email_addr.strip(), clean_pw)
    return conn


def _search_imap_uids(
    conn: imaplib.IMAP4_SSL,
    *,
    host: str,
    search_query: str,
    since_days: int,
) -> list[bytes]:
    is_gmail = "gmail" in host.lower()
    if is_gmail and search_query.strip():
        try:
            q = search_query.replace('"', "")
            typ, data = conn.uid("SEARCH", None, "X-GM-RAW", f'"{q}"')
            if typ == "OK" and data and data[0]:
                return data[0].split()
        except Exception:
            pass
    since_str = (datetime.now(UTC) - timedelta(days=max(1, since_days))).strftime("%d-%b-%Y")
    typ, data = conn.uid("SEARCH", None, f"(SINCE {since_str})")
    if typ == "OK" and data and data[0]:
        return data[0].split()
    typ, data = conn.uid("SEARCH", None, "ALL")
    return data[0].split() if (typ == "OK" and data and data[0]) else []


def test_gmail_imap_connection(
    *,
    email_address: str,
    app_password: str,
    imap_host: str = "imap.gmail.com",
    imap_port: int = 993,
    mailbox: str = "INBOX",
    search_query: str = DEFAULT_GMAIL_QUERY,
    since_days: int = 30,
) -> dict[str, Any]:
    """Perform a live IMAP SSL handshake, authenticate, and inspect matching messages."""
    t0 = time.perf_counter()
    conn = _open_imap(imap_host, imap_port, email_address, app_password)
    try:
        typ, count_data = conn.select(mailbox, readonly=True)
        if typ != "OK":
            raise RuntimeError(f"Could not open mailbox '{mailbox}'")
        total_messages = int((count_data[0] or b"0").decode("ascii", errors="ignore") or 0)
        uids = _search_imap_uids(
            conn, host=imap_host, search_query=search_query, since_days=since_days
        )
        return {
            "ok": True,
            "provider": "GMAIL_IMAP" if "gmail" in imap_host.lower() else "IMAP",
            "account": email_address,
            "host": f"{imap_host}:{imap_port}",
            "mailbox": mailbox,
            "total_messages": total_messages,
            "matching_messages": len(uids),
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
        }
    finally:
        with contextlib.suppress(Exception):
            conn.logout()


def collect_gmail_imap(rt: Runtime, source: IntakeSource) -> tuple[int, int, int]:
    """Pull real invoice emails & attachments from Gmail/IMAP into the separated intake DB."""
    creds = decrypt_source_credentials(rt, source)
    email_addr = (creds.get("email") or source.config.get("email") or "").strip()
    app_password = (creds.get("app_password") or creds.get("password") or "").strip()
    if not email_addr or not app_password:
        raise ValueError(
            "Gmail/IMAP credentials are not configured. "
            "Add your Gmail address and Google App Password."
        )

    imap_host = str(source.config.get("imap_host") or "imap.gmail.com")
    imap_port = int(source.config.get("imap_port") or 993)
    mailbox = str(source.config.get("mailbox") or "INBOX")
    search_query = str(source.config.get("search_query") or DEFAULT_GMAIL_QUERY)
    max_messages = max(1, min(50, int(source.config.get("max_messages") or 15)))
    since_days = max(1, min(365, int(source.config.get("since_days") or 30)))
    strict_filter = bool(source.config.get("strict_invoice_filter", True))
    channel = "GMAIL_IMAP" if "gmail" in imap_host.lower() else "EMAIL_INBOX"

    conn = _open_imap(imap_host, imap_port, email_addr, app_password)
    seen_uids = get_seen_message_ids(source, "seen_uids")
    processed_uids: list[str] = []
    new_count = updated_count = skipped_count = 0
    try:
        typ, _ = conn.select(mailbox, readonly=True)
        if typ != "OK":
            raise RuntimeError(f"Unable to select mailbox '{mailbox}'")
        uids = _search_imap_uids(
            conn, host=imap_host, search_query=search_query, since_days=since_days
        )
        # Process oldest-to-newest so v1 always precedes revised v2 emails
        for uid in uids[-max_messages:]:
            uid_str = uid.decode("ascii", errors="ignore")
            if uid_str in seen_uids:
                continue
            try:
                fetch_items = "(X-GM-THRID RFC822)" if "gmail" in imap_host.lower() else "(RFC822)"
                typ, msg_data = conn.uid("FETCH", uid, fetch_items)
                if typ != "OK" or not msg_data:
                    continue
                raw_bytes: bytes | None = None
                thread_id: str | None = None
                for item in msg_data:
                    if isinstance(item, tuple) and len(item) >= 2:
                        meta_header = item[0].decode("utf-8", errors="ignore")
                        m_th = re.search(r"X-GM-THRID\s+(\d+)", meta_header)
                        if m_th:
                            thread_id = f"gm-thrid:{m_th.group(1)}"
                        if isinstance(item[1], (bytes, bytearray)):
                            raw_bytes = bytes(item[1])
                if not raw_bytes:
                    continue
                parsed = parse_mime_message(
                    raw_bytes,
                    fallback_id=f"imap-uid:{uid_str}",
                    thread_id=thread_id,
                )
                n, u, s = _ingest_parsed_email(
                    rt, source, parsed, channel=channel, strict_filter=strict_filter
                )
                new_count += n
                updated_count += u
                skipped_count += s
                processed_uids.append(uid_str)
            except Exception:
                log.exception("failed to ingest imap uid=%s for source %s", uid_str, source.id)
    finally:
        with contextlib.suppress(Exception):
            conn.logout()
        if processed_uids:
            record_seen_message_ids(rt, source.id, processed_uids, key="seen_uids")

    if new_count > 0 or updated_count > 0:
        emit_event(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            event_type="GMAIL_SYNCED",
            channel=channel,
            title=f"Gmail IMAP sync finished ({email_addr})",
            summary=(
                f"{new_count} new, {updated_count} updated, {skipped_count} skipped from {mailbox}"
            ),
            payload={
                "account": email_addr,
                "mailbox": mailbox,
                "new_count": new_count,
                "updated_count": updated_count,
                "skipped_count": skipped_count,
            },
        )
    return new_count, updated_count, skipped_count


# ── Gmail REST API (OAuth2) Connector ────────────────────────────────────────


def build_google_oauth_url(*, client_id: str, redirect_uri: str, state: str) -> str:
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": GMAIL_READONLY_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{GOOGLE_OAUTH_AUTH_URL}?{urllib.parse.urlencode(params)}"


def exchange_google_oauth_code(
    *, client_id: str, client_secret: str, redirect_uri: str, code: str
) -> dict[str, Any]:
    resp = httpx.post(
        GOOGLE_OAUTH_TOKEN_URL,
        data={
            "code": code,
            "client_id": client_id,
            "client_secret": client_secret,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        },
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()


def _resolve_gmail_api_token(rt: Runtime, creds: dict[str, Any]) -> str:
    refresh_token = (creds.get("refresh_token") or "").strip()
    client_id = (creds.get("client_id") or rt.settings.google_oauth_client_id or "").strip()
    client_secret = (
        creds.get("client_secret") or rt.settings.google_oauth_client_secret or ""
    ).strip()
    access_token = (creds.get("access_token") or "").strip()

    if refresh_token and client_id and client_secret:
        resp = httpx.post(
            GOOGLE_OAUTH_TOKEN_URL,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
            timeout=15.0,
        )
        if resp.status_code == 200 and resp.json().get("access_token"):
            return str(resp.json()["access_token"])
        if not access_token:
            raise RuntimeError(
                f"Gmail OAuth token refresh failed ({resp.status_code}): {resp.text[:200]}"
            )

    if not access_token:
        raise ValueError(
            "Gmail API credentials missing: supply an OAuth2 access_token or "
            "refresh_token + client_id + client_secret."
        )
    return access_token


def _b64url_decode(raw: str) -> bytes:
    padded = raw + "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def _extract_gmail_api_parts(
    client: httpx.Client,
    message_id: str,
    payload: dict[str, Any],
    text_parts: list[str],
    html_parts: list[str],
    attachments: list[EmailAttachment],
) -> None:
    mime_type = (payload.get("mimeType") or "").lower()
    filename = payload.get("filename") or ""
    body = payload.get("body") or {}

    if filename or mime_type in _PDF_MIME_TYPES or body.get("attachmentId"):
        raw_data: bytes | None = None
        if body.get("data"):
            raw_data = _b64url_decode(body["data"])
        elif body.get("attachmentId"):
            att_resp = client.get(
                f"{GMAIL_API_BASE}/users/me/messages/{message_id}/attachments/{body['attachmentId']}"
            )
            if att_resp.status_code == 200 and att_resp.json().get("data"):
                raw_data = _b64url_decode(att_resp.json()["data"])
        media = _attachment_media_type(filename, mime_type, raw_data)
        if raw_data and media:
            ext = "pdf" if media == "application/pdf" else media.split("/")[-1]
            attachments.append(
                EmailAttachment(
                    filename=filename or f"attachment-{len(attachments) + 1}.{ext}",
                    media_type=media,
                    data=raw_data,
                )
            )
    elif body.get("data"):
        decoded = _b64url_decode(body["data"]).decode("utf-8", errors="replace")
        if mime_type == "text/plain":
            text_parts.append(decoded)
        elif mime_type == "text/html":
            html_parts.append(decoded)

    for child in payload.get("parts") or []:
        _extract_gmail_api_parts(client, message_id, child, text_parts, html_parts, attachments)


def test_gmail_api_connection(
    rt: Runtime,
    *,
    creds: dict[str, Any],
    search_query: str = DEFAULT_GMAIL_QUERY,
) -> dict[str, Any]:
    """Verify live Gmail REST API token, fetch profile info, and count matching messages."""
    t0 = time.perf_counter()
    token = _resolve_gmail_api_token(rt, creds)
    with httpx.Client(headers={"Authorization": f"Bearer {token}"}, timeout=15.0) as client:
        prof = client.get(f"{GMAIL_API_BASE}/users/me/profile")
        if prof.status_code != 200:
            raise RuntimeError(f"Gmail API error ({prof.status_code}): {prof.text[:240]}")
        pdata = prof.json()
        lst = client.get(
            f"{GMAIL_API_BASE}/users/me/messages",
            params={"q": search_query, "maxResults": 20},
        )
        matching = len(lst.json().get("messages") or []) if lst.status_code == 200 else 0
    return {
        "ok": True,
        "provider": "GMAIL_API",
        "account": pdata.get("emailAddress"),
        "total_messages": pdata.get("messagesTotal", 0),
        "matching_messages": matching,
        "history_id": pdata.get("historyId"),
        "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
    }


def collect_gmail_api(rt: Runtime, source: IntakeSource) -> tuple[int, int, int]:
    """Pull real invoice emails & PDF attachments via the Gmail REST API v1."""
    creds = decrypt_source_credentials(rt, source)
    token = _resolve_gmail_api_token(rt, creds)
    search_query = str(source.config.get("search_query") or DEFAULT_GMAIL_QUERY)
    max_messages = max(1, min(50, int(source.config.get("max_messages") or 15)))
    strict_filter = bool(source.config.get("strict_invoice_filter", True))

    seen_ids = get_seen_message_ids(source, "seen_message_ids")
    processed_ids: list[str] = []
    new_count = updated_count = skipped_count = 0
    account_email = str(source.config.get("email") or "Gmail OAuth Account")

    with httpx.Client(headers={"Authorization": f"Bearer {token}"}, timeout=20.0) as client:
        prof = client.get(f"{GMAIL_API_BASE}/users/me/profile")
        if prof.status_code == 200 and prof.json().get("emailAddress"):
            account_email = prof.json()["emailAddress"]
        elif prof.status_code in (401, 403):
            raise RuntimeError(
                f"Gmail API authentication failed ({prof.status_code}): {prof.text[:240]}"
            )

        list_resp = client.get(
            f"{GMAIL_API_BASE}/users/me/messages",
            params={"q": search_query, "maxResults": max_messages},
        )
        if list_resp.status_code != 200:
            raise RuntimeError(
                f"Gmail message listing failed ({list_resp.status_code}): {list_resp.text[:240]}"
            )
        messages = list_resp.json().get("messages") or []

        # Process oldest-to-newest so v1 always precedes revised v2 replies
        try:
            for meta in reversed(messages):
                mid = str(meta["id"])
                if mid in seen_ids:
                    continue
                try:
                    msg_resp = client.get(
                        f"{GMAIL_API_BASE}/users/me/messages/{mid}", params={"format": "full"}
                    )
                    if msg_resp.status_code != 200:
                        continue
                    mjson = msg_resp.json()
                    payload = mjson.get("payload") or {}
                    hdrs = {
                        (h.get("name") or "").lower(): h.get("value") or ""
                        for h in (payload.get("headers") or [])
                    }
                    text_parts: list[str] = []
                    html_parts: list[str] = []
                    attachments: list[EmailAttachment] = []
                    _extract_gmail_api_parts(
                        client, mid, payload, text_parts, html_parts, attachments
                    )

                    parsed = ParsedEmail(
                        message_id=hdrs.get("message-id") or f"gmail-api:{mid}",
                        thread_id=f"gmail-thread:{mjson.get('threadId')}"
                        if mjson.get("threadId")
                        else None,
                        subject=hdrs.get("subject", ""),
                        sender=hdrs.get("from", ""),
                        received_at=hdrs.get("date"),
                        text_body="\n".join(text_parts).strip(),
                        html_body="\n".join(html_parts).strip(),
                        attachments=attachments,
                    )
                    n, u, s = _ingest_parsed_email(
                        rt, source, parsed, channel="GMAIL_API", strict_filter=strict_filter
                    )
                    new_count += n
                    updated_count += u
                    skipped_count += s
                    processed_ids.append(mid)
                except Exception:
                    log.exception("failed to ingest gmail api msg=%s for source %s", mid, source.id)
        finally:
            if processed_ids:
                record_seen_message_ids(rt, source.id, processed_ids, key="seen_message_ids")

    if new_count > 0 or updated_count > 0:
        emit_event(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            event_type="GMAIL_SYNCED",
            channel="GMAIL_API",
            title=f"Gmail API sync finished ({account_email})",
            summary=f"{new_count} new, {updated_count} updated, {skipped_count} skipped",
            payload={
                "account": account_email,
                "new_count": new_count,
                "updated_count": updated_count,
                "skipped_count": skipped_count,
            },
        )
    return new_count, updated_count, skipped_count
