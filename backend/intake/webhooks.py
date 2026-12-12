"""Live multi-provider inbound webhook receiver for real-time invoice ingestion.

Supports real signed HTTP webhooks at ``POST /v1/webhooks/intake/{webhook_token}`` from:
- Stripe Billing (``invoice.created``, ``invoice.updated``, ``invoice.finalized``, ``invoice.paid``)
- Razorpay Invoices (``invoice.issued``, ``invoice.paid``, ``invoice.partially_paid``)
- Inbound Email Webhooks (SendGrid Inbound Parse, Mailgun Routes, Postmark Inbound, Resend)
- Zoho Books / QuickBooks / Tally / Custom ERP JSON webhooks
- Slack Events API / Slash commands (including automatic ``url_verification`` challenge)
- Google Cloud Pub/Sub push notifications for Gmail live inbox sync
- Raw PDF / Plain Text / RFC822 ``.eml`` / multipart file uploads
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from backend.domain.clock import utcnow
from backend.errors import InvalidInput, NotFound, Unauthenticated

from .events import emit_event
from .extractor import extract_live_invoice
from .gmail import _maybe_auto_approve_source_record, parse_mime_message
from .models import IntakeCollectionRun, IntakeSource

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake.webhooks")

MAX_INBOUND_WEBHOOK_BYTES = 12 * 1024 * 1024  # 12 MB (supports real PDF attachments)


def generate_webhook_token() -> str:
    return "whk_" + secrets.token_urlsafe(24)


def generate_webhook_secret() -> str:
    return "whsec_" + secrets.token_hex(24)


def sign_webhook_payload(secret: str, raw_body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()


def decrypt_webhook_secret(rt: Runtime, source: IntakeSource) -> str | None:
    if not source.webhook_secret_enc:
        return None
    try:
        return rt.cipher.decrypt(source.webhook_secret_enc)
    except Exception:
        return None


def verify_inbound_signature(
    secret: str | None,
    raw_body: bytes,
    headers: dict[str, str],
    *,
    require_signature: bool = False,
) -> tuple[bool, str]:
    """Verify HMAC-SHA256 or shared-secret headers across Stripe, Razorpay, and FinGuard."""
    hdrs = {k.lower(): v for k, v in headers.items()}
    if not secret:
        return True, "no_secret_configured"

    # 1. FinGuard / GitHub / Generic HMAC-SHA256
    fg_sig = hdrs.get("x-finguard-signature") or hdrs.get("x-hub-signature-256")
    if fg_sig:
        candidate = fg_sig.strip()
        if candidate.lower().startswith("sha256="):
            candidate = candidate[7:]
        expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        if hmac.compare_digest(candidate.lower(), expected.lower()):
            return True, "hmac_sha256_verified"
        return False, "invalid_hmac_signature"

    # 2. Razorpay official HMAC-SHA256
    rzp_sig = hdrs.get("x-razorpay-signature")
    if rzp_sig:
        expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        if hmac.compare_digest(rzp_sig.strip().lower(), expected.lower()):
            return True, "razorpay_hmac_verified"
        return False, "invalid_razorpay_signature"

    # 3. Stripe official Stripe-Signature: t=<ts>,v1=<hex>
    stripe_sig = hdrs.get("stripe-signature")
    if stripe_sig:
        parts: dict[str, list[str]] = {}
        for piece in stripe_sig.split(","):
            if "=" in piece:
                k, v = piece.split("=", 1)
                parts.setdefault(k.strip(), []).append(v.strip())
        ts = (parts.get("t") or [""])[0]
        v1_sigs = parts.get("v1") or []
        if ts and v1_sigs:
            signed_payload = f"{ts}.".encode() + raw_body
            expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
            if any(hmac.compare_digest(sig.lower(), expected.lower()) for sig in v1_sigs):
                return True, "stripe_signature_verified"
        return False, "invalid_stripe_signature"

    # 4. Shared secret header (Zapier / Make / n8n / Postmark / Resend)
    direct = hdrs.get("x-webhook-secret")
    if not direct and (hdrs.get("authorization") or "").lower().startswith("bearer "):
        direct = hdrs["authorization"][7:].strip()
    if direct:
        if hmac.compare_digest(direct.strip(), secret):
            return True, "shared_secret_verified"
        return False, "invalid_shared_secret"

    if require_signature:
        return False, "missing_signature_header"
    return True, "token_authenticated"


def _unix_to_iso_date(ts: Any) -> str | None:
    if ts in (None, ""):
        return None
    if isinstance(ts, str) and re.match(r"^\d{4}-\d{2}-\d{2}", ts.strip()):
        return ts.strip()[:10]
    try:
        return datetime.fromtimestamp(int(ts), tz=UTC).date().isoformat()
    except (ValueError, TypeError, OSError):
        return None


def _minor_to_major_str(val: Any, currency: str = "INR") -> str | None:
    if val in (None, ""):
        return None
    try:
        exp = 0 if currency.upper() in ("JPY",) else 2
        d = Decimal(str(val)) / (Decimal(10) ** exp)
        return f"{d.quantize(Decimal('0.01'))}"
    except InvalidOperation:
        return None


def _safe_major_str(val: Any) -> str | None:
    if val in (None, ""):
        return None
    try:
        d = Decimal(str(val).replace(",", "").strip())
        return f"{d.quantize(Decimal('0.01'))}"
    except InvalidOperation:
        return None


# ── Provider Normalizers ─────────────────────────────────────────────────────


def _normalize_stripe_event(payload: dict[str, Any]) -> tuple[str, dict[str, Any], dict[str, Any]]:
    event_type = str(payload.get("type") or "invoice.updated")
    obj = (payload.get("data") or {}).get("object") or {}
    currency = str(obj.get("currency") or "USD").upper()
    inv_id = str(obj.get("id") or payload.get("id") or "stripe-inv")
    inv_num = str(obj.get("number") or inv_id)
    vendor = str(
        obj.get("account_name")
        or (obj.get("metadata") or {}).get("vendor_name")
        or obj.get("customer_name")
        or "Stripe Merchant"
    )
    meta = obj.get("metadata") or {}
    lines_raw = (obj.get("lines") or {}).get("data") or []
    lines: list[dict[str, Any]] = []
    for ln in lines_raw:
        qty = str(ln.get("quantity") or 1)
        unit_minor = (ln.get("price") or {}).get("unit_amount")
        if unit_minor is None:
            unit_minor = ln.get("amount") or 0
        unit_major = _minor_to_major_str(unit_minor, currency) or "0.00"
        tax_pct = Decimal("0")
        tax_rates = ln.get("tax_rates") or []
        if tax_rates and tax_rates[0].get("percentage") is not None:
            try:
                tax_pct = Decimal(str(tax_rates[0]["percentage"])) / Decimal(100)
            except InvalidOperation:
                tax_pct = Decimal("0")
        line_out: dict[str, Any] = {
            "description": str(ln.get("description") or "Stripe line item"),
            "quantity": qty,
            "unit_price": unit_major,
            "tax_rate": str(tax_pct.normalize()),
        }
        if (ln.get("metadata") or {}).get("hsn_sac"):
            line_out["hsn_sac"] = str(ln["metadata"]["hsn_sac"])
        lines.append(line_out)

    subtotal = _minor_to_major_str(obj.get("subtotal"), currency)
    tax = _minor_to_major_str(obj.get("tax"), currency)
    total = _minor_to_major_str(obj.get("total") or obj.get("amount_due"), currency)
    data: dict[str, Any] = {
        "vendor_name": vendor,
        "vendor_gstin": meta.get("vendor_gstin") or meta.get("supplier_gstin"),
        "vendor_account_number": meta.get("vendor_account_number"),
        "vendor_ifsc": meta.get("vendor_ifsc"),
        "buyer_gstin": meta.get("buyer_gstin"),
        "place_of_supply": meta.get("place_of_supply"),
        "invoice_number": inv_num,
        "invoice_date": _unix_to_iso_date(obj.get("created")),
        "due_date": _unix_to_iso_date(obj.get("due_date")),
        "po_number": meta.get("po_number"),
        "currency": currency,
        "subtotal": subtotal,
        "tax": tax,
        "cgst": meta.get("cgst"),
        "sgst": meta.get("sgst"),
        "igst": meta.get("igst"),
        "total": total,
        "lines": lines,
    }
    ext_id = f"STRIPE:{inv_id}"
    src_meta = {
        "webhook_provider": "stripe",
        "event_type": event_type,
        "stripe_invoice_id": inv_id,
        "stripe_status": obj.get("status"),
        "hosted_invoice_url": obj.get("hosted_invoice_url"),
    }
    return ext_id, data, src_meta


def _normalize_razorpay_event(
    payload: dict[str, Any],
) -> tuple[str, dict[str, Any], dict[str, Any]]:
    event_type = str(payload.get("event") or "invoice.issued")
    entity = ((payload.get("payload") or {}).get("invoice") or {}).get("entity") or {}
    currency = str(entity.get("currency") or "INR").upper()
    inv_id = str(entity.get("id") or "rzp-inv")
    notes = entity.get("notes") or {}
    cust = entity.get("customer_details") or {}
    vendor = str(
        notes.get("vendor_name")
        or entity.get("merchant_name")
        or cust.get("name")
        or "Razorpay Vendor"
    )
    lines: list[dict[str, Any]] = []
    for ln in entity.get("line_items") or []:
        qty = str(ln.get("quantity") or 1)
        unit_major = (
            _minor_to_major_str(ln.get("unit_amount") or ln.get("amount"), currency) or "0.00"
        )
        rate_raw = ln.get("tax_rate")
        rate_str = "0"
        if rate_raw not in (None, ""):
            try:
                d = Decimal(str(rate_raw))
                rate_str = str((d / Decimal(100) if d > 1 else d).normalize())
            except InvalidOperation:
                rate_str = "0"
        line_out: dict[str, Any] = {
            "description": str(ln.get("name") or ln.get("description") or "Razorpay item"),
            "quantity": qty,
            "unit_price": unit_major,
            "tax_rate": rate_str,
        }
        if ln.get("hsn_code") or ln.get("sac_code"):
            line_out["hsn_sac"] = str(ln.get("hsn_code") or ln.get("sac_code"))
        lines.append(line_out)

    subtotal = _minor_to_major_str(
        entity.get("taxable_amount") or entity.get("gross_amount"), currency
    )
    tax = _minor_to_major_str(entity.get("tax_amount"), currency)
    total = _minor_to_major_str(entity.get("amount"), currency)
    data: dict[str, Any] = {
        "vendor_name": vendor,
        "vendor_gstin": notes.get("vendor_gstin") or entity.get("gstin"),
        "vendor_account_number": notes.get("vendor_account_number"),
        "vendor_ifsc": notes.get("vendor_ifsc"),
        "buyer_gstin": notes.get("buyer_gstin") or cust.get("gstin"),
        "place_of_supply": notes.get("place_of_supply"),
        "invoice_number": str(entity.get("invoice_number") or inv_id),
        "invoice_date": _unix_to_iso_date(entity.get("date") or entity.get("issued_at")),
        "due_date": _unix_to_iso_date(entity.get("expire_by")),
        "po_number": notes.get("po_number"),
        "currency": currency,
        "subtotal": subtotal,
        "cgst": _safe_major_str(notes.get("cgst")),
        "sgst": _safe_major_str(notes.get("sgst")),
        "igst": _safe_major_str(notes.get("igst")),
        "tax": tax,
        "total": total,
        "lines": lines,
    }
    ext_id = f"RAZORPAY:{inv_id}"
    src_meta = {
        "webhook_provider": "razorpay",
        "event_type": event_type,
        "razorpay_invoice_id": inv_id,
        "razorpay_status": entity.get("status"),
    }
    return ext_id, data, src_meta


def _normalize_generic_or_erp_json(
    payload: dict[str, Any],
) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """Normalize Zoho Books, QuickBooks, Tally, Zapier/n8n, or native FinGuard webhook JSON."""
    obj = payload.get("invoice") if isinstance(payload.get("invoice"), dict) else payload
    if isinstance(payload.get("bill"), dict):
        obj = payload["bill"]

    vendor_name = (
        obj.get("vendor_name")
        or obj.get("supplier_name")
        or obj.get("seller_name")
        or (obj.get("vendor") or {}).get("name")
        if isinstance(obj.get("vendor"), dict)
        else obj.get("vendor_name")
        or obj.get("supplier_name")
        or obj.get("seller_name")
        or obj.get("customer_name")
        or obj.get("from_name")
    )
    inv_no = (
        obj.get("invoice_number")
        or obj.get("bill_number")
        or obj.get("number")
        or obj.get("doc_number")
    )
    ext_id = str(
        payload.get("external_id")
        or obj.get("external_id")
        or obj.get("invoice_id")
        or obj.get("bill_id")
        or inv_no
        or (
            "WEBHOOK-"
            + hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:12]
        )
    )

    raw_lines = obj.get("lines") or obj.get("line_items") or obj.get("items") or []
    lines: list[dict[str, Any]] = []
    if isinstance(raw_lines, list):
        for ln in raw_lines:
            if not isinstance(ln, dict):
                continue
            rate = ln.get("tax_rate")
            if rate is None and ln.get("tax_percentage") is not None:
                try:
                    rate = str((Decimal(str(ln["tax_percentage"])) / Decimal(100)).normalize())
                except InvalidOperation:
                    rate = "0"
            elif rate is not None:
                try:
                    d = Decimal(str(rate))
                    rate = str((d / Decimal(100) if d > 1 else d).normalize())
                except InvalidOperation:
                    rate = "0"
            else:
                rate = "0"
            item: dict[str, Any] = {
                "description": str(ln.get("description") or ln.get("name") or "Item"),
                "quantity": str(ln.get("quantity") or ln.get("qty") or "1"),
                "unit_price": _safe_major_str(
                    ln.get("unit_price") or ln.get("rate") or ln.get("price")
                )
                or "0.00",
                "tax_rate": rate,
            }
            hsn = ln.get("hsn_sac") or ln.get("hsn_or_sac") or ln.get("hsn") or ln.get("sac")
            if hsn:
                item["hsn_sac"] = str(hsn)
            lines.append(item)

    data: dict[str, Any] = {
        "vendor_name": vendor_name,
        "vendor_gstin": obj.get("vendor_gstin")
        or obj.get("supplier_gstin")
        or obj.get("gst_no")
        or obj.get("gstin"),
        "vendor_account_number": obj.get("vendor_account_number") or obj.get("bank_account"),
        "vendor_ifsc": obj.get("vendor_ifsc") or obj.get("ifsc"),
        "buyer_gstin": obj.get("buyer_gstin") or obj.get("customer_gstin"),
        "place_of_supply": obj.get("place_of_supply"),
        "invoice_number": inv_no,
        "invoice_date": _unix_to_iso_date(obj.get("invoice_date") or obj.get("date")),
        "due_date": _unix_to_iso_date(obj.get("due_date")),
        "po_number": obj.get("po_number")
        or obj.get("reference_number")
        or obj.get("purchase_order"),
        "currency": str(obj.get("currency") or obj.get("currency_code") or "INR").upper()[:3],
        "subtotal": _safe_major_str(obj.get("subtotal") or obj.get("sub_total")),
        "cgst": _safe_major_str(obj.get("cgst")),
        "sgst": _safe_major_str(obj.get("sgst")),
        "igst": _safe_major_str(obj.get("igst")),
        "tax": _safe_major_str(obj.get("tax") or obj.get("tax_total")),
        "total": _safe_major_str(obj.get("total") or obj.get("grand_total") or obj.get("amount")),
        "lines": lines,
    }
    src_meta = {
        "webhook_provider": str(
            payload.get("provider") or ("zoho" if "invoice_id" in obj else "custom_webhook")
        ),
        "event_type": str(payload.get("event") or payload.get("event_type") or "invoice.pushed"),
    }
    return ext_id, data, src_meta


def receive_intake_webhook(
    rt: Runtime,
    *,
    webhook_token: str,
    raw_body: bytes,
    content_type: str,
    headers: dict[str, str],
    form_fields: dict[str, str] | None = None,
    uploaded_files: list[tuple[str, str, bytes]] | None = None,
) -> dict[str, Any]:
    """Authenticate, parse, extract, upsert, and broadcast a live inbound webhook delivery."""
    from .collector import run_source_collection, upsert_collected_invoice

    if len(raw_body) > MAX_INBOUND_WEBHOOK_BYTES:
        raise InvalidInput("Webhook payload exceeds 12 MB limit", code="PAYLOAD_TOO_LARGE")

    with rt.intake_db.session() as session:
        source = session.scalars(
            select(IntakeSource).where(IntakeSource.webhook_token == webhook_token)
        ).first()
        if source is None:
            raise NotFound("Unknown webhook endpoint token", code="WEBHOOK_NOT_FOUND")
        if not source.enabled:
            raise InvalidInput("This webhook connector is disabled", code="WEBHOOK_DISABLED")

    secret = decrypt_webhook_secret(rt, source)
    require_sig = bool(source.config.get("require_signature", False))

    # Allow Slack URL verification challenge even before custom signature checks if JSON
    ct_lower = (content_type or "").split(";", 1)[0].strip().lower()
    parsed_json: dict[str, Any] | None = None
    if ct_lower == "application/json" or (not ct_lower and raw_body.lstrip().startswith(b"{")):
        try:
            maybe = json.loads(raw_body.decode("utf-8", errors="replace"))
            if isinstance(maybe, dict):
                parsed_json = maybe
        except json.JSONDecodeError:
            parsed_json = None

    if (
        parsed_json
        and parsed_json.get("type") == "url_verification"
        and parsed_json.get("challenge")
    ):
        return {"challenge": parsed_json["challenge"]}

    sig_ok, sig_mode = verify_inbound_signature(
        secret, raw_body, headers, require_signature=require_sig
    )
    if not sig_ok:
        emit_event(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            event_type="WEBHOOK_SIGNATURE_FAILED",
            channel=source.source_type,
            title=f"Blocked unsigned/invalid webhook on {source.name}",
            summary=f"Verification failed: {sig_mode}",
            payload={"reason": sig_mode},
        )
        raise Unauthenticated(f"Invalid webhook signature ({sig_mode})", code="INVALID_SIGNATURE")

    # Handle Gmail Pub/Sub Push Notification -> triggers live Gmail API sync!
    if (
        parsed_json
        and isinstance(parsed_json.get("message"), dict)
        and parsed_json["message"].get("data")
    ):
        try:
            decoded_pubsub = json.loads(
                base64.b64decode(parsed_json["message"]["data"]).decode("utf-8", errors="replace")
            )
            if isinstance(decoded_pubsub, dict) and decoded_pubsub.get("emailAddress"):
                linked_gmail_id = source.config.get("linked_gmail_source_id")
                target_src: IntakeSource | None = None
                with rt.intake_db.session() as session:
                    if linked_gmail_id:
                        target_src = session.get(IntakeSource, linked_gmail_id)
                    if target_src is None:
                        target_src = session.scalars(
                            select(IntakeSource).where(
                                IntakeSource.organization_id == source.organization_id,
                                IntakeSource.source_type.in_(("GMAIL_API", "GMAIL_IMAP")),
                                IntakeSource.enabled.is_(True),
                            )
                        ).first()
                if target_src is not None:
                    run = run_source_collection(
                        rt, source.organization_id, target_src.id, trigger="GMAIL_PUBSUB"
                    )
                    return {
                        "status": "gmail_synced",
                        "email_address": decoded_pubsub.get("emailAddress"),
                        "history_id": decoded_pubsub.get("historyId"),
                        "new_count": run.new_count,
                        "updated_count": run.updated_count,
                    }
        except Exception:
            pass

    now = utcnow()
    channel = source.source_type
    ext_id: str
    structured_hint: dict[str, Any] | None = None
    raw_doc_bytes: bytes | None = None
    raw_doc_filename: str | None = None
    raw_doc_media: str | None = None
    email_subject: str | None = None
    email_from: str | None = None
    email_text: str | None = None
    email_html: str | None = None
    src_meta: dict[str, Any] = {
        "signature_status": sig_mode,
        "content_type": ct_lower or "application/json",
    }

    # Branch 1: Multipart inbound email (SendGrid / Mailgun) OR direct multipart PDF/file upload
    if form_fields is not None or uploaded_files:
        fields = form_fields or {}
        email_from = fields.get("from") or fields.get("sender") or fields.get("From")
        email_subject = fields.get("subject") or fields.get("Subject")
        email_text = fields.get("text") or fields.get("body-plain") or fields.get("TextBody")
        email_html = fields.get("html") or fields.get("body-html") or fields.get("HtmlBody")
        if fields.get("external_id"):
            src_meta["external_id_hint"] = fields["external_id"]
        if uploaded_files:
            fname, fmime, fbytes = uploaded_files[0]
            raw_doc_filename = fname
            raw_doc_media = fmime or (
                "application/pdf" if fname.lower().endswith(".pdf") else "text/plain"
            )
            raw_doc_bytes = fbytes
        if email_from or email_subject:
            channel = "EMAIL_WEBHOOK"
            src_meta.update(
                {"webhook_provider": "inbound_email", "from": email_from, "subject": email_subject}
            )
        else:
            src_meta["webhook_provider"] = "multipart_upload"
        pkg = extract_live_invoice(
            rt,
            channel=channel,
            organization_id=source.organization_id,
            raw_bytes=raw_doc_bytes,
            media_type=raw_doc_media,
            filename=raw_doc_filename,
            email_subject=email_subject,
            email_from=email_from,
            email_text=email_text,
            email_html=email_html,
        )
        inv_norm = re.sub(
            r"[^A-Z0-9]+", "-", str(pkg.data.get("invoice_number") or "").upper()
        ).strip("-")
        ext_id = (
            fields.get("external_id")
            or (f"WEBHOOK-INV:{inv_norm}" if inv_norm else None)
            or f"WEBHOOK-FILE:{hashlib.sha256(raw_doc_bytes or raw_body).hexdigest()[:16]}"
        )

    # Branch 2: Raw RFC822 .eml email body
    elif ct_lower == "message/rfc822":
        parsed_eml = parse_mime_message(raw_body)
        att = parsed_eml.attachments[0] if parsed_eml.attachments else None
        channel = "EMAIL_WEBHOOK"
        src_meta.update(
            {
                "webhook_provider": "raw_rfc822",
                "from": parsed_eml.sender,
                "subject": parsed_eml.subject,
            }
        )
        pkg = extract_live_invoice(
            rt,
            channel=channel,
            organization_id=source.organization_id,
            raw_bytes=att.data if att else None,
            media_type=att.media_type if att else None,
            filename=att.filename if att else None,
            email_subject=parsed_eml.subject,
            email_from=parsed_eml.sender,
            email_text=parsed_eml.text_body,
            email_html=parsed_eml.html_body,
        )
        inv_norm = re.sub(
            r"[^A-Z0-9]+", "-", str(pkg.data.get("invoice_number") or "").upper()
        ).strip("-")
        ext_id = (
            f"EMAIL-INV:{inv_norm}"
            if inv_norm
            else f"EMAIL-MSG:{hashlib.sha256(raw_body).hexdigest()[:16]}"
        )

    # Branch 3: Raw PDF or Plain Text webhook body
    elif ct_lower in ("application/pdf", "text/plain", "text/csv"):
        raw_doc_bytes = raw_body
        raw_doc_media = ct_lower
        raw_doc_filename = headers.get("x-filename") or (
            "webhook-invoice.pdf" if ct_lower == "application/pdf" else "webhook-invoice.txt"
        )
        src_meta["webhook_provider"] = "raw_document_webhook"
        pkg = extract_live_invoice(
            rt,
            channel=channel,
            organization_id=source.organization_id,
            raw_bytes=raw_doc_bytes,
            media_type=raw_doc_media,
            filename=raw_doc_filename,
        )
        inv_norm = re.sub(
            r"[^A-Z0-9]+", "-", str(pkg.data.get("invoice_number") or "").upper()
        ).strip("-")
        ext_id = headers.get("x-external-id") or (
            f"WEBHOOK-INV:{inv_norm}"
            if inv_norm
            else f"WEBHOOK-DOC:{hashlib.sha256(raw_body).hexdigest()[:16]}"
        )

    # Branch 4: Structured JSON webhooks (Stripe, Razorpay, Email JSON, Slack, Zoho/ERP/Custom)
    elif parsed_json is not None:
        # 4a. Stripe
        if str(parsed_json.get("object")) == "event" and str(
            parsed_json.get("type", "")
        ).startswith("invoice."):
            channel = "STRIPE_WEBHOOK"
            ext_id, structured_hint, pmeta = _normalize_stripe_event(parsed_json)
            src_meta.update(pmeta)
        # 4b. Razorpay
        elif str(parsed_json.get("event", "")).startswith("invoice.") and isinstance(
            parsed_json.get("payload"), dict
        ):
            channel = "RAZORPAY_WEBHOOK"
            ext_id, structured_hint, pmeta = _normalize_razorpay_event(parsed_json)
            src_meta.update(pmeta)
        # 4c. Postmark / Resend / JSON Inbound Email webhook
        elif any(
            k in parsed_json
            for k in ("TextBody", "HtmlBody", "FromFull", "email_text", "email_html")
        ) or ("subject" in parsed_json and ("text" in parsed_json or "html" in parsed_json)):
            channel = "EMAIL_WEBHOOK"
            email_from = (
                (parsed_json.get("FromFull") or {}).get("Email")
                or parsed_json.get("From")
                or parsed_json.get("from")
                or ""
            )
            email_subject = parsed_json.get("Subject") or parsed_json.get("subject") or ""
            email_text = (
                parsed_json.get("TextBody")
                or parsed_json.get("email_text")
                or parsed_json.get("text")
                or ""
            )
            email_html = (
                parsed_json.get("HtmlBody")
                or parsed_json.get("email_html")
                or parsed_json.get("html")
                or ""
            )
            atts = parsed_json.get("Attachments") or parsed_json.get("attachments") or []
            if isinstance(atts, list) and atts:
                first_att = atts[0]
                if isinstance(first_att, dict) and (
                    first_att.get("Content") or first_att.get("content")
                ):
                    try:
                        raw_doc_bytes = base64.b64decode(
                            first_att.get("Content") or first_att.get("content")
                        )
                        raw_doc_filename = (
                            first_att.get("Name")
                            or first_att.get("filename")
                            or "email-attachment.pdf"
                        )
                        raw_doc_media = (
                            first_att.get("ContentType")
                            or first_att.get("content_type")
                            or "application/pdf"
                        )
                    except Exception:
                        pass
            src_meta.update(
                {
                    "webhook_provider": "postmark_or_email_json",
                    "from": email_from,
                    "subject": email_subject,
                }
            )
            ext_id = str(parsed_json.get("external_id") or "")
        # 4d. Slack Events API message
        elif parsed_json.get("type") == "event_callback" and isinstance(
            parsed_json.get("event"), dict
        ):
            channel = "SLACK_WEBHOOK"
            ev = parsed_json["event"]
            email_text = str(ev.get("text") or "")
            email_from = str(ev.get("user") or "slack-user")
            email_subject = f"Slack channel {ev.get('channel', '')}"
            src_meta.update({"webhook_provider": "slack", "event_type": ev.get("type")})
            ext_id = str(parsed_json.get("event_id") or "")
        # 4e. Zoho / QuickBooks / Tally / Custom ERP / Native JSON
        else:
            ext_id, structured_hint, pmeta = _normalize_generic_or_erp_json(parsed_json)
            src_meta.update(pmeta)
            # Optional base64 PDF attached inside JSON payload
            if parsed_json.get("document_base64"):
                try:
                    raw_doc_bytes = base64.b64decode(parsed_json["document_base64"])
                    raw_doc_filename = str(parsed_json.get("filename") or "webhook-invoice.pdf")
                    raw_doc_media = str(parsed_json.get("media_type") or "application/pdf")
                except Exception:
                    pass
            if parsed_json.get("raw_text"):
                email_text = str(parsed_json["raw_text"])

        pkg = extract_live_invoice(
            rt,
            channel=channel,
            organization_id=source.organization_id,
            raw_bytes=raw_doc_bytes,
            media_type=raw_doc_media,
            filename=raw_doc_filename,
            email_subject=email_subject,
            email_from=email_from,
            email_text=email_text,
            email_html=email_html,
            structured_hint=structured_hint,
        )
        if not ext_id:
            inv_norm = re.sub(
                r"[^A-Z0-9]+", "-", str(pkg.data.get("invoice_number") or "").upper()
            ).strip("-")
            ext_id = (
                f"WEBHOOK-INV:{inv_norm}"
                if inv_norm
                else f"WEBHOOK-{hashlib.sha256(raw_body).hexdigest()[:14]}"
            )
    else:
        raise InvalidInput(
            "Unsupported webhook payload. Send JSON, multipart form/file, PDF, "
            "plain text, or RFC822 email.",
            code="UNSUPPORTED_WEBHOOK_PAYLOAD",
        )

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
        source_metadata=src_meta,
        extraction_trace=pkg.trace,
        injection_flags=pkg.injection_flags,
    )

    with rt.intake_db.session() as session:
        src = session.get(IntakeSource, source.id)
        if src is not None:
            src.last_collected_at = now
            src.last_error = None
            if action == "created":
                src.collected_count += 1
            src.updated_at = now
        session.add(
            IntakeCollectionRun(
                organization_id=source.organization_id,
                source_id=source.id,
                trigger="WEBHOOK",
                status="COMPLETED",
                new_count=1 if action == "created" else 0,
                updated_count=1 if action == "updated" else 0,
                skipped_count=1 if action == "skipped" else 0,
                started_at=now,
                finished_at=now,
            )
        )

    if action in ("created", "updated"):
        _maybe_auto_approve_source_record(rt, source, record, pkg.injection_flags)

    from .service import record_view

    # Re-read record in case auto_approve transitioned it to VERIFIED_PROCESSED
    with rt.intake_db.session() as session:
        fresh = session.get(type(record), record.id) or record
        view = record_view(fresh)

    return {
        "status": "accepted",
        "action": action,
        "channel": channel,
        "signature_status": sig_mode,
        "record": view,
    }
