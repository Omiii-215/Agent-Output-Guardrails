"""Automated invoice collection into the physically separated intake database.

Supports:
- Watch-folder polling (`WATCH_FOLDER`) for `.json`, `.pdf`, and `.txt` invoices
- Simulated external vendor-portal / ERP feed (`VENDOR_PORTAL`) with new
  invoices and automatic updates to previously collected invoices
- Direct API / webhook ingestion (`API_WEBHOOK`)

Every collected or updated invoice is deduplicated by `(organization_id,
source_id, external_id)` and hashed (`content_hash`) so modifications to an
existing invoice automatically update the separated database (`update_count++`,
status=`UPDATED`) and refresh preliminary quality & GST pre-screening.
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

from backend.adapters.ocr.text import extract_text
from backend.ai import gateway
from backend.domain.canonical import canonical_json
from backend.domain.clock import ensure_aware, utcnow
from backend.domain.money import Money, MoneyError
from backend.modules.invoices.quality import assess_invoice_quality

from .models import CollectedInvoice, CollectedStatus, IntakeCollectionRun, IntakeSource

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake")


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
    data: dict[str, Any], *, has_document: bool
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
        canonical_data, has_document=raw_document_bytes is not None
    )
    now = utcnow()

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
                return existing, "skipped"
            for key, value in canonical_data.items():
                setattr(existing, key, value)
            existing.content_hash = content_hash
            existing.update_count += 1
            existing.status = CollectedStatus.UPDATED
            existing.raw_payload = canonical_data
            if raw_document_bytes is not None:
                existing.raw_document_bytes = raw_document_bytes
                existing.raw_filename = raw_filename
                existing.raw_media_type = raw_media_type
            existing.preliminary_quality_score = quality_report["score"]
            existing.preliminary_quality_tier = quality_report["tier"]
            existing.preliminary_gst_status = gst_report["status"]
            existing.preliminary_missing_count = quality_report["missing_count"]
            existing.preliminary_quality_report = quality_report
            existing.preliminary_gst_report = gst_report
            existing.last_error = None
            existing.updated_at = now
            session.flush()
            return existing, "updated"

        record = CollectedInvoice(
            organization_id=organization_id,
            source_id=source_id,
            external_id=external_id,
            content_hash=content_hash,
            update_count=0,
            status=CollectedStatus.COLLECTED,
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
        return record, "created"


def _extract_document_payload(
    rt: Runtime, raw_bytes: bytes, media_type: str, filename: str
) -> dict[str, Any]:
    """Parse a PDF or plain-text invoice dropped into a watch folder."""
    text = extract_text(raw_bytes, media_type)
    data: dict[str, Any] = {"vendor_name": Path(filename).stem, "currency": "INR", "lines": []}
    if text.status == "OK" and text.pages:
        first_line = next(
            (ln.strip() for ln in text.pages[0].text.splitlines() if ln.strip()),
            Path(filename).stem,
        )
        if first_line and not first_line.upper().startswith("TAX INVOICE"):
            data["vendor_name"] = first_line[:200]
        outcome = gateway.extract_invoice(
            rt.models,
            [(p.page, p.text) for p in text.pages],
            max_chars=rt.settings.model_max_input_chars,
        )
        for f in outcome.fields:
            if f.name == "supplier_gstin":
                data["vendor_gstin"] = f.value
            elif f.name == "vendor_name":
                data["vendor_name"] = f.value
            else:
                data[f.name] = f.value
        data["lines"] = [
            {
                "description": ln.description,
                "quantity": ln.quantity,
                "unit_price": ln.unit_price,
                "tax_rate": ln.tax_rate,
                **({"hsn_sac": ln.hsn_sac} if ln.hsn_sac else {}),
            }
            for ln in outcome.lines
        ]
    return data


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
                _, action = upsert_collected_invoice(
                    rt,
                    organization_id=source.organization_id,
                    source_id=source.id,
                    external_id=ext_id,
                    data=item,
                    raw_filename=path.name,
                    raw_media_type="application/json",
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
            payload = _extract_document_payload(rt, raw_bytes, media, path.name)
            ext_id = str(payload.get("invoice_number") or path.name)
            _, action = upsert_collected_invoice(
                rt,
                organization_id=source.organization_id,
                source_id=source.id,
                external_id=ext_id,
                data=payload,
                raw_document_bytes=raw_bytes,
                raw_filename=path.name,
                raw_media_type=media,
            )
            if action == "created":
                new_count += 1
            elif action == "updated":
                updated_count += 1
            else:
                skipped_count += 1
    return new_count, updated_count, skipped_count


# Realistic vendor-portal sync feed showcasing varied quality tiers, GST checks, and auto-updates.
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
        "vendor_gstin": "24AABCG9981M1Z9",  # Intentional bad GSTIN checksum (should be 0)
        "vendor_account_number": "804400556677",
        "vendor_ifsc": "UTIB0000123",
        "buyer_gstin": "27AAACA1234E1ZC",
        "place_of_supply": "27-Maharashtra",
        "invoice_number": "WIS/2026/0903",
        "invoice_date": "2026-11-26",
        "currency": "INR",
        "subtotal": "10000.00",
        "cgst": "900.00",  # Wrong! Inter-state 24 -> 27 must use IGST, not CGST/SGST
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

# Wave 2 demonstrates automatic updates in the separated DB: DPC/2026/0904 arrives enriched
# with due date, PO, buyer GSTIN, HSN code, and CGST/SGST split, plus a brand-new invoice!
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
    # Check whether Wave 1 has already been collected; if so, pull Wave 2 (including an update!).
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
        _, action = upsert_collected_invoice(
            rt,
            organization_id=source.organization_id,
            source_id=source.id,
            external_id=item["external_id"],
            data=item,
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
        elif source_type in ("VENDOR_PORTAL", "EMAIL_INBOX", "ERP_FEED"):
            new_count, updated_count, skipped_count = _collect_vendor_portal(rt, source)
        else:
            # API_WEBHOOK is push-based; manual sync is a clean no-op check
            pass
    except Exception as exc:
        log.exception("intake collection failed for source %s", source_id)
        status = "FAILED"
        error_message = str(exc)[:1000]

    finished = utcnow()
    with rt.intake_db.session() as session:
        src = session.get(IntakeSource, source_id)
        if src is not None:
            src.last_collected_at = finished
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
            if src.source_type == "API_WEBHOOK":
                continue
            # Auto-poll watch folders continuously, and portal/email feeds when configured
            if src.source_type != "WATCH_FOLDER" and not src.config.get("auto_poll", False):
                continue
            if src.last_collected_at is None or (
                ensure_aware(src.last_collected_at) + timedelta(seconds=src.poll_interval_seconds)
                <= now
            ):
                due.append((src.organization_id, src.id))

    collected = 0
    for org_id, source_id in due:
        run = run_source_collection(rt, org_id, source_id, trigger="AUTO_WORKER")
        collected += run.new_count + run.updated_count
    return collected
