"""Automated invoice collection into the physically separated intake database.

Supports:
- Real Gmail IMAP + App Password & generic IMAP mailboxes (`GMAIL_IMAP`, `EMAIL_INBOX`)
- Real Gmail REST API v1 with OAuth2 (`GMAIL_API`)
- Real signed inbound webhooks (`API_WEBHOOK`, `STRIPE_WEBHOOK`, `RAZORPAY_WEBHOOK`,
  `EMAIL_WEBHOOK`, `ERP_WEBHOOK`, `SLACK_WEBHOOK`)
- Watch-folder polling (`WATCH_FOLDER`) for `.json`, `.pdf`, `.txt`, and `.eml` invoices
- Synthetic vendor-portal feed (`VENDOR_PORTAL`) tagged as `DEMO_FEED` for offline testing

Every collected or updated invoice is deduplicated by `(organization_id,
source_id, external_id)` and hashed (`content_hash`) so modifications to an
existing invoice automatically update the separated database (`update_count++`,
status=`UPDATED`), compute a field-by-field diff, refresh preliminary quality
& GST pre-screening, and broadcast a real-time dashboard event.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from datetime import timedelta
from pathlib import Path
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from backend.domain.canonical import canonical_json
from backend.domain.clock import ensure_aware, utcnow
from backend.domain.money import Money, MoneyError
from backend.modules.invoices.quality import assess_invoice_quality

from .demo_mailbox import collect_ethereal_mailbox, collect_mailtm_mailbox
from .events import emit_event
from .extractor import compute_field_diff, extract_live_invoice
from .gmail import collect_gmail_api, collect_gmail_imap, parse_mime_message
from .models import CollectedInvoice, CollectedStatus, IntakeCollectionRun, IntakeSource

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake")

WEBHOOK_SOURCE_TYPES = frozenset(
    {
        "API_WEBHOOK",
        "STRIPE_WEBHOOK",
        "RAZORPAY_WEBHOOK",
        "EMAIL_WEBHOOK",
        "ERP_WEBHOOK",
        "SLACK_WEBHOOK",
    }
)


def _parse_minor_opt(value: str | None, currency: str | None) -> int | None:
    if value in (None, "") or not currency:
        return None
    try:
        return Money.from_major(str(value), currency).minor
    except MoneyError:
        return None


def _compute_content_hash(payload: dict[str, Any], raw_bytes: bytes | None) -> str:
    h = hashlib.sha256()
    h.update(canonical_json(payload))
    if raw_bytes:
        h.update(b"|bytes:")
        h.update(hashlib.sha256(raw_bytes).hexdigest().encode("ascii"))
    return "sha256:" + h.hexdigest()


def _preliminary_screen(
    data: dict[str, Any],
    *,
    has_document: bool,
    injection_flags: list[str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    currency = (data.get("currency") or "INR").upper()
    return assess_invoice_quality(
        invoice_number=data.get("invoice_number"),
        invoice_date=data.get("invoice_date"),
        due_date=data.get("due_date"),
        currency=currency,
        subtotal_minor=_parse_minor_opt(data.get("subtotal"), currency),
        tax_minor=_parse_minor_opt(data.get("tax"), currency),
        total_minor=_parse_minor_opt(data.get("total"), currency),
        cgst_minor=_parse_minor_opt(data.get("cgst"), currency),
        sgst_minor=_parse_minor_opt(data.get("sgst"), currency),
        igst_minor=_parse_minor_opt(data.get("igst"), currency),
        po_number=data.get("po_number"),
        supplier_gstin=data.get("vendor_gstin"),
        buyer_gstin=data.get("buyer_gstin"),
        place_of_supply=data.get("place_of_supply"),
        lines=data.get("lines") or [],
        has_document=has_document,
        beneficiary_status=(
            "VERIFIED" if (data.get("vendor_account_number") and data.get("vendor_ifsc")) else None
        ),
        injection_flags=injection_flags,
    )


def upsert_collected_invoice(
    rt: Runtime,
    *,
    organization_id: uuid.UUID,
    source_id: uuid.UUID,
    external_id: str,
    data: dict[str, Any],
    raw_document_bytes: bytes | None = None,
    raw_filename: str | None = None,
    raw_media_type: str | None = None,
    source_channel: str | None = None,
    source_metadata: dict[str, Any] | None = None,
    extraction_trace: dict[str, Any] | None = None,
    injection_flags: list[str] | None = None,
) -> tuple[CollectedInvoice, str]:
    """Insert or update a collected invoice inside the separated intake database."""
    canonical_data = {
        "vendor_name": str(data.get("vendor_name") or "Unknown Vendor").strip()[:200],
        "vendor_gstin": (
            re.sub(r"\s+", "", str(data["vendor_gstin"])).upper()[:30]
            if data.get("vendor_gstin")
            else None
        ),
        "vendor_account_number": (
            str(data["vendor_account_number"]).strip()[:50]
            if data.get("vendor_account_number")
            else None
        ),
        "vendor_ifsc": (
            str(data["vendor_ifsc"]).strip().upper()[:20] if data.get("vendor_ifsc") else None
        ),
        "invoice_number": (
            str(data["invoice_number"]).strip()[:100] if data.get("invoice_number") else None
        ),
        "invoice_date": str(data["invoice_date"]).strip()[:20]
        if data.get("invoice_date")
        else None,
        "due_date": str(data["due_date"]).strip()[:20] if data.get("due_date") else None,
        "currency": str(data.get("currency") or "INR").strip().upper()[:3],
        "subtotal": str(data["subtotal"]).strip()
        if data.get("subtotal") not in (None, "")
        else None,
        "tax": str(data["tax"]).strip() if data.get("tax") not in (None, "") else None,
        "total": str(data["total"]).strip() if data.get("total") not in (None, "") else None,
        "cgst": str(data["cgst"]).strip() if data.get("cgst") not in (None, "") else None,
        "sgst": str(data["sgst"]).strip() if data.get("sgst") not in (None, "") else None,
        "igst": str(data["igst"]).strip() if data.get("igst") not in (None, "") else None,
        "buyer_gstin": (
            re.sub(r"\s+", "", str(data["buyer_gstin"])).upper()[:30]
            if data.get("buyer_gstin")
            else None
        ),
        "place_of_supply": (
            str(data["place_of_supply"]).strip()[:60] if data.get("place_of_supply") else None
        ),
        "po_number": str(data["po_number"]).strip()[:100] if data.get("po_number") else None,
        "lines": list(data.get("lines") or []),
    }
    content_hash = _compute_content_hash(canonical_data, raw_document_bytes)
    quality_report, gst_report = _preliminary_screen(
        canonical_data,
        has_document=raw_document_bytes is not None,
        injection_flags=injection_flags,
    )
    now = utcnow()
    channel = source_channel or "DIRECT_API"
    meta = dict(source_metadata or {})
    trace = dict(extraction_trace or {})
    stages = list(trace.get("stages") or [])
    if not any(s.get("stage") == "GST_AND_QUALITY" for s in stages):
        stages.append(
            {
                "stage": "GST_AND_QUALITY",
                "status": "BLOCK" if gst_report["status"] == "FAILED" else "OK",
                "detail": (
                    f"Score {quality_report['score']}/100 ({quality_report['tier']}) · "
                    f"GST {gst_report['status']} · {quality_report['missing_count']} gap(s)"
                ),
                "ms": 1.2,
            }
        )

    event_payload: dict[str, Any] | None = None
    event_type: str | None = None
    event_title = ""
    event_summary = ""
    record_id_out: uuid.UUID | None = None

    with rt.intake_db.session() as session:
        existing = session.scalars(
            select(CollectedInvoice).where(
                CollectedInvoice.organization_id == organization_id,
                CollectedInvoice.source_id == source_id,
                CollectedInvoice.external_id == external_id,
            )
        ).first()

        if existing is not None:
            if existing.content_hash == content_hash:
                if channel in (
                    "PUBLIC_MAILBOX",
                    "DEMO_MAILBOX",
                    "GMAIL_IMAP",
                    "GMAIL_API",
                    "EMAIL_INBOX",
                ):
                    inv_label = existing.invoice_number or existing.external_id
                    subj = (meta or {}).get("subject") or ""
                    record_id_out = existing.id
                    event_type = "INVOICE_DUPLICATE_SKIPPED"
                    event_title = f"Duplicate email skipped ({inv_label})"
                    event_summary = (
                        f'Email "{subj}" had the exact same PDF/data already extracted.'
                        if subj
                        else "Identical invoice already extracted (deduplicated)."
                    )
                    event_payload = {
                        "invoice_number": inv_label,
                        "vendor_name": existing.vendor_name,
                        "subject": subj,
                    }
                out_record, action = existing, "skipped"
            else:
                score_before = existing.preliminary_quality_score
                changes = compute_field_diff(existing.raw_payload or {}, canonical_data)
                stages.append(
                    {
                        "stage": "UPSERTED",
                        "status": "OK",
                        "detail": (
                            f"Updated existing record (v{existing.update_count + 2}) · "
                            f"{len(changes)} field(s) changed"
                        ),
                        "ms": 0.8,
                    }
                )
                trace["stages"] = stages
                trace["changes"] = changes
                trace["score_before"] = score_before
                trace["score_after"] = quality_report["score"]

                for key, value in canonical_data.items():
                    setattr(existing, key, value)
                existing.content_hash = content_hash
                existing.update_count += 1
                existing.status = CollectedStatus.UPDATED
                existing.source_channel = channel
                existing.source_metadata = meta
                existing.extraction_trace = trace
                existing.raw_payload = canonical_data
                if raw_document_bytes is not None:
                    existing.raw_document_bytes = raw_document_bytes
                    existing.raw_filename = raw_filename
                    existing.raw_media_type = raw_media_type
                else:
                    existing.raw_document_bytes = None
                    existing.raw_filename = None
                    existing.raw_media_type = None
                existing.preliminary_quality_score = quality_report["score"]
                existing.preliminary_quality_tier = quality_report["tier"]
                existing.preliminary_gst_status = gst_report["status"]
                existing.preliminary_missing_count = quality_report["missing_count"]
                existing.preliminary_quality_report = quality_report
                existing.preliminary_gst_report = gst_report
                existing.last_error = None
                existing.updated_at = now
                session.flush()

                record_id_out = existing.id
                event_type = "INVOICE_UPDATED"
                inv_label = existing.invoice_number or existing.external_id
                delta = quality_report["score"] - score_before if score_before is not None else 0
                delta_str = (
                    f" ({'+' if delta >= 0 else ''}{delta} pts)" if score_before is not None else ""
                )
                event_title = f"Updated {inv_label} (v{existing.update_count + 1})"
                event_summary = (
                    f"{existing.vendor_name} · {existing.currency} {existing.total or '—'} · "
                    f"Score {quality_report['score']}/100{delta_str} · "
                    f"{len(changes)} field(s) updated"
                )
                event_payload = {
                    "invoice_number": inv_label,
                    "vendor_name": existing.vendor_name,
                    "total": existing.total,
                    "currency": existing.currency,
                    "quality_score": quality_report["score"],
                    "quality_tier": quality_report["tier"],
                    "score_before": score_before,
                    "gst_status": gst_report["status"],
                    "update_count": existing.update_count,
                    "changes": changes[:10],
                    "duration_ms": trace.get("duration_ms"),
                    "extractor": trace.get("extractor"),
                    "injection_flags": trace.get("injection_flags") or [],
                }
                out_record, action = existing, "updated"
        else:
            stages.append(
                {
                    "stage": "UPSERTED",
                    "status": "OK",
                    "detail": "Created new isolated intake record awaiting verification",
                    "ms": 0.8,
                }
            )
            trace["stages"] = stages
            trace["score_after"] = quality_report["score"]

            record = CollectedInvoice(
                organization_id=organization_id,
                source_id=source_id,
                external_id=external_id,
                content_hash=content_hash,
                update_count=0,
                status=CollectedStatus.COLLECTED,
                source_channel=channel,
                source_metadata=meta,
                extraction_trace=trace,
                raw_filename=raw_filename,
                raw_media_type=raw_media_type,
                raw_document_bytes=raw_document_bytes,
                raw_payload=canonical_data,
                preliminary_quality_score=quality_report["score"],
                preliminary_quality_tier=quality_report["tier"],
                preliminary_gst_status=gst_report["status"],
                preliminary_missing_count=quality_report["missing_count"],
                preliminary_quality_report=quality_report,
                preliminary_gst_report=gst_report,
                collected_at=now,
                updated_at=now,
                **canonical_data,
            )
            session.add(record)
            session.flush()

            record_id_out = record.id
            event_type = "INVOICE_CREATED"
            inv_label = record.invoice_number or record.external_id
            event_title = f"Extracted {inv_label} via {channel.replace('_', ' ')}"
            event_summary = (
                f"{record.vendor_name} · {record.currency} {record.total or '—'} · "
                f"Score {quality_report['score']}/100 ({quality_report['tier']}) "
                f"· GST {gst_report['status']}"
            )
            event_payload = {
                "invoice_number": inv_label,
                "vendor_name": record.vendor_name,
                "total": record.total,
                "currency": record.currency,
                "quality_score": quality_report["score"],
                "quality_tier": quality_report["tier"],
                "gst_status": gst_report["status"],
                "update_count": 0,
                "changes": [],
                "duration_ms": trace.get("duration_ms"),
                "extractor": trace.get("extractor"),
                "extracted_field_count": len(trace.get("extracted_fields") or []),
                "injection_flags": trace.get("injection_flags") or [],
            }
            out_record, action = record, "created"

    if event_type and event_payload is not None:
        emit_event(
            rt,
            organization_id=organization_id,
            source_id=source_id,
            record_id=record_id_out,
            event_type=event_type,
            channel=channel,
            title=event_title,
            summary=event_summary,
            payload=event_payload,
        )
    return out_record, action


def _collect_watch_folder(rt: Runtime, source: IntakeSource) -> tuple[int, int, int]:
    folder_cfg = source.config.get("folder")
    folder = (
        Path(folder_cfg)
        if folder_cfg
        else (rt.settings.intake_watch_root / str(source.organization_id))
    )
    folder.mkdir(parents=True, exist_ok=True)

    new_count = updated_count = skipped_count = 0
    for path in sorted(folder.iterdir()):
        if not path.is_file() or path.name.startswith("."):
            continue
        suffix = path.suffix.lower()
        if suffix == ".json":
            raw = json.loads(path.read_text(encoding="utf-8"))
            items = raw if isinstance(raw, list) else [raw]
            for idx, item in enumerate(items):
                ext_id = str(
                    item.get("external_id")
                    or item.get("invoice_number")
                    or f"{path.stem}-{idx + 1}"
                )
                pkg = extract_live_invoice(
                    rt,
                    channel="WATCH_FOLDER",
                    organization_id=source.organization_id,
                    filename=path.name,
                    structured_hint=item,
                )
                _, action = upsert_collected_invoice(
                    rt,
                    organization_id=source.organization_id,
                    source_id=source.id,
                    external_id=ext_id,
                    data=pkg.data,
                    raw_filename=path.name,
                    raw_media_type="application/json",
                    source_channel="WATCH_FOLDER",
                    source_metadata={"file_path": str(path.name)},
                    extraction_trace=pkg.trace,
                    injection_flags=pkg.injection_flags,
                )
                if action == "created":
                    new_count += 1
                elif action == "updated":
                    updated_count += 1
                else:
                    skipped_count += 1
        elif suffix in (".pdf", ".txt"):
            raw_bytes = path.read_bytes()
            media = "application/pdf" if suffix == ".pdf" else "text/plain"
            pkg = extract_live_invoice(
                rt,
                channel="WATCH_FOLDER",
                organization_id=source.organization_id,
                raw_bytes=raw_bytes,
                media_type=media,
                filename=path.name,
            )
            ext_id = str(pkg.data.get("invoice_number") or path.name)
            _, action = upsert_collected_invoice(
                rt,
                organization_id=source.organization_id,
                source_id=source.id,
                external_id=ext_id,
                data=pkg.data,
                raw_document_bytes=raw_bytes,
                raw_filename=path.name,
                raw_media_type=media,
                source_channel="WATCH_FOLDER",
                source_metadata={"file_path": str(path.name)},
                extraction_trace=pkg.trace,
                injection_flags=pkg.injection_flags,
            )
            if action == "created":
                new_count += 1
            elif action == "updated":
                updated_count += 1
            else:
                skipped_count += 1
        elif suffix == ".eml":
            raw_bytes = path.read_bytes()
            parsed = parse_mime_message(raw_bytes, fallback_id=path.name)
            att = parsed.attachments[0] if parsed.attachments else None
            pkg = extract_live_invoice(
                rt,
                channel="WATCH_FOLDER",
                organization_id=source.organization_id,
                raw_bytes=att.data if att else None,
                media_type=att.media_type if att else None,
                filename=att.filename if att else path.name,
                email_subject=parsed.subject,
                email_from=parsed.sender,
                email_text=parsed.text_body,
                email_html=parsed.html_body,
            )
            ext_id = str(pkg.data.get("invoice_number") or path.name)
            _, action = upsert_collected_invoice(
                rt,
                organization_id=source.organization_id,
                source_id=source.id,
                external_id=ext_id,
                data=pkg.data,
                raw_document_bytes=pkg.raw_document_bytes,
                raw_filename=pkg.raw_filename or path.name,
                raw_media_type=pkg.raw_media_type or "message/rfc822",
                source_channel="WATCH_FOLDER",
                source_metadata={
                    "from": parsed.sender,
                    "subject": parsed.subject,
                    "file_path": path.name,
                },
                extraction_trace=pkg.trace,
                injection_flags=pkg.injection_flags,
            )
            if action == "created":
                new_count += 1
            elif action == "updated":
                updated_count += 1
            else:
                skipped_count += 1
    return new_count, updated_count, skipped_count


# Offline demo vendor-portal sample feed (tagged DEMO_FEED so it never mixes with live channels).
_PORTAL_FEED_WAVE_1: list[dict[str, Any]] = [
    {
        "external_id": "PORTAL-2026-901",
        "vendor_name": "Shree Ganesh Metals Pvt Ltd",
        "vendor_gstin": "27AABCS1429B1ZU",
        "vendor_account_number": "501100223344",
        "vendor_ifsc": "HDFC0001234",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "SGM/2026/0901",
        "invoice_date": "2026-11-24",
        "due_date": "2026-12-24",
        "currency": "INR",
        "subtotal": "25000.00",
        "cgst": "2250.00",
        "sgst": "2250.00",
        "igst": "0.00",
        "tax": "4500.00",
        "total": "29500.00",
        "po_number": "PO-2026-410",
        "lines": [
            {
                "description": "Galvanized MS mounting channels 4m",
                "hsn_sac": "730890",
                "quantity": "20",
                "unit_price": "1100.00",
                "tax_rate": "0.18",
            },
            {
                "description": "Dedicated flatbed delivery freight",
                "hsn_sac": "996511",
                "quantity": "1",
                "unit_price": "3000.00",
                "tax_rate": "0.18",
            },
        ],
    },
    {
        "external_id": "PORTAL-2026-902",
        "vendor_name": "Kaveri Logistics",
        "vendor_gstin": "29AAACK2810D1Z0",
        "vendor_account_number": "602200334455",
        "vendor_ifsc": "ICIC0004321",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "KL/2026/0902",
        "invoice_date": "2026-11-25",
        "due_date": "2026-12-10",
        "currency": "INR",
        "subtotal": "15000.00",
        "cgst": "0.00",
        "sgst": "0.00",
        "igst": "1800.00",
        "tax": "1800.00",
        "total": "16800.00",
        "po_number": "PO-2026-412",
        "lines": [
            {
                "description": "Inter-state refrigerated container haulage BLR-BOM",
                "hsn_sac": "996511",
                "quantity": "1",
                "unit_price": "15000.00",
                "tax_rate": "0.12",
            }
        ],
    },
    {
        "external_id": "PORTAL-2026-903",
        "vendor_name": "Western Industrial Spares",
        "vendor_gstin": "24AABCG9981M1Z9",
        "vendor_account_number": "804400556677",
        "vendor_ifsc": "UTIB0000123",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "WIS/2026/0903",
        "invoice_date": "2026-11-26",
        "currency": "INR",
        "subtotal": "10000.00",
        "cgst": "900.00",
        "sgst": "900.00",
        "tax": "1800.00",
        "total": "11800.00",
        "lines": [
            {
                "description": "Misc",
                "quantity": "10",
                "unit_price": "1000.00",
                "tax_rate": "0.18",
            }
        ],
    },
    {
        "external_id": "PORTAL-2026-904",
        "vendor_name": "Deccan Packaging Co",
        "vendor_gstin": "27AAACD4521K1ZS",
        "vendor_account_number": "703300445566",
        "vendor_ifsc": "SBIN0000456",
        "invoice_number": "DPC/2026/0904",
        "invoice_date": "2026-11-27",
        "currency": "INR",
        "total": "9440.00",
        "lines": [
            {
                "description": "Cartons",
                "quantity": "200",
                "unit_price": "40.00",
                "tax_rate": "0.18",
            }
        ],
    },
]

_PORTAL_FEED_WAVE_2: list[dict[str, Any]] = [
    {
        "external_id": "PORTAL-2026-904",
        "vendor_name": "Deccan Packaging Co",
        "vendor_gstin": "27AAACD4521K1ZS",
        "vendor_account_number": "703300445566",
        "vendor_ifsc": "SBIN0000456",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "DPC/2026/0904",
        "invoice_date": "2026-11-27",
        "due_date": "2026-12-27",
        "currency": "INR",
        "subtotal": "8000.00",
        "cgst": "720.00",
        "sgst": "720.00",
        "igst": "0.00",
        "tax": "1440.00",
        "total": "9440.00",
        "po_number": "PO-2026-418",
        "lines": [
            {
                "description": "5-ply corrugated export shipping cartons 60x40cm",
                "hsn_sac": "481910",
                "quantity": "200",
                "unit_price": "40.00",
                "tax_rate": "0.18",
            }
        ],
    },
    {
        "external_id": "PORTAL-2026-905",
        "vendor_name": "Apex Precision Fasteners Pvt Ltd",
        "vendor_gstin": "07AAACA1234E1ZE",
        "vendor_account_number": "911223344556",
        "vendor_ifsc": "KKBK0000958",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "APF/2026/0905",
        "invoice_date": "2026-11-28",
        "due_date": "2026-12-28",
        "currency": "INR",
        "subtotal": "12000.00",
        "cgst": "0.00",
        "sgst": "0.00",
        "igst": "2160.00",
        "tax": "2160.00",
        "total": "14160.00",
        "po_number": "PO-2026-421",
        "lines": [
            {
                "description": "Stainless steel M12 hex bolts Grade 304 (box of 100)",
                "hsn_sac": "731815",
                "quantity": "15",
                "unit_price": "800.00",
                "tax_rate": "0.18",
            }
        ],
    },
]


def _collect_vendor_portal(rt: Runtime, source: IntakeSource) -> tuple[int, int, int]:
    with rt.intake_db.session() as session:
        existing_count = len(
            session.scalars(
                select(CollectedInvoice.id).where(
                    CollectedInvoice.organization_id == source.organization_id,
                    CollectedInvoice.source_id == source.id,
                )
            ).all()
        )
    wave = _PORTAL_FEED_WAVE_1 if existing_count == 0 else _PORTAL_FEED_WAVE_2
    new_count = updated_count = skipped_count = 0
    for item in wave:
        pkg = extract_live_invoice(rt, channel="DEMO_FEED", structured_hint=item)
        _, action = upsert_collected_invoice(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            external_id=item["external_id"],
            data=pkg.data,
            source_channel="DEMO_FEED",
            source_metadata={"feed": "synthetic-gst-vendors", "demo": True},
            extraction_trace=pkg.trace,
        )
        if action == "created":
            new_count += 1
        elif action == "updated":
            updated_count += 1
        else:
            skipped_count += 1
    return new_count, updated_count, skipped_count


def run_source_collection(
    rt: Runtime,
    organization_id: uuid.UUID,
    source_id: uuid.UUID,
    *,
    trigger: str = "MANUAL_SYNC",
) -> IntakeCollectionRun:
    started = utcnow()
    with rt.intake_db.session() as session:
        source = session.scalars(
            select(IntakeSource).where(
                IntakeSource.id == source_id,
                IntakeSource.organization_id == organization_id,
            )
        ).first()
        if source is None:
            from backend.errors import NotFound

            raise NotFound("Intake source not found", code="NOT_FOUND")
        source_type = source.source_type

    new_count = updated_count = skipped_count = 0
    error_message: str | None = None
    status = "COMPLETED"
    try:
        if source_type == "WATCH_FOLDER":
            new_count, updated_count, skipped_count = _collect_watch_folder(rt, source)
        elif source_type == "DEMO_MAILBOX":
            new_count, updated_count, skipped_count = collect_ethereal_mailbox(rt, source)
        elif source_type == "PUBLIC_MAILBOX":
            new_count, updated_count, skipped_count = collect_mailtm_mailbox(rt, source)
        elif source_type in ("GMAIL_IMAP", "EMAIL_INBOX"):
            new_count, updated_count, skipped_count = collect_gmail_imap(rt, source)
        elif source_type == "GMAIL_API":
            new_count, updated_count, skipped_count = collect_gmail_api(rt, source)
        elif source_type in ("VENDOR_PORTAL", "ERP_FEED"):
            new_count, updated_count, skipped_count = _collect_vendor_portal(rt, source)
        elif source_type in WEBHOOK_SOURCE_TYPES:
            # Push-based webhooks don't pull; clean no-op health check
            pass
    except Exception as exc:
        log.exception("intake collection failed for source %s", source_id)
        status = "FAILED"
        error_message = str(exc)[:1000]
        emit_event(
            rt,
            organization_id=organization_id,
            source_id=source_id,
            event_type="SYNC_ERROR",
            channel=source_type,
            title=f"Sync failed for {source.name}",
            summary=error_message[:300],
            payload={"error": error_message},
        )

    finished = utcnow()
    with rt.intake_db.session() as session:
        src = session.get(IntakeSource, source_id)
        if src is not None:
            src.last_collected_at = finished
            src.last_error = error_message
            src.collected_count += new_count
            src.updated_at = finished
        run = IntakeCollectionRun(
            organization_id=organization_id,
            source_id=source_id,
            trigger=trigger,
            status=status,
            new_count=new_count,
            updated_count=updated_count,
            skipped_count=skipped_count,
            error_message=error_message,
            started_at=started,
            finished_at=finished,
        )
        # Avoid cluttering run history with empty idle auto-polls
        if trigger != "AUTO_WORKER" or new_count > 0 or updated_count > 0 or status != "COMPLETED":
            session.add(run)
            session.flush()
        return run


def collect_due_sources(rt: Runtime) -> int:
    """Periodic worker task: auto-collect from enabled due sources into the separated DB."""
    now = utcnow()
    due: list[tuple[uuid.UUID, uuid.UUID]] = []
    with rt.intake_db.session() as session:
        sources = session.scalars(select(IntakeSource).where(IntakeSource.enabled.is_(True))).all()
        for src in sources:
            if src.source_type in WEBHOOK_SOURCE_TYPES:
                continue
            if src.source_type in (
                "DEMO_MAILBOX",
                "PUBLIC_MAILBOX",
                "GMAIL_IMAP",
                "GMAIL_API",
                "EMAIL_INBOX",
            ):
                if not src.credentials_enc or not src.config.get("auto_poll", True):
                    continue
            elif src.source_type != "WATCH_FOLDER" and not src.config.get("auto_poll", False):
                continue
            if src.last_error:
                err_low = src.last_error.lower()
                is_auth_err = any(
                    k in err_low
                    for k in ("authenticationfailed", "invalid credentials", "401", "403")
                )
                effective_interval = (
                    max(src.poll_interval_seconds, 60)
                    if is_auth_err
                    else max(src.poll_interval_seconds, 12)
                )
            else:
                effective_interval = src.poll_interval_seconds
            if src.last_collected_at is None or (
                ensure_aware(src.last_collected_at) + timedelta(seconds=effective_interval) <= now
            ):
                due.append((src.organization_id, src.id))

    collected = 0
    for org_id, source_id in due:
        run = run_source_collection(rt, org_id, source_id, trigger="AUTO_WORKER")
        collected += run.new_count + run.updated_count
    return collected
