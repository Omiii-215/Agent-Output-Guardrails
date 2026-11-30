"""Invoice quality, specificity scoring, missing-details analysis and segregation.

Produces a deterministic 0–100 score across five weighted dimensions:
  1. Core Identity & Dates          (25 pts)
  2. Financial & Tax Breakdown      (25 pts)
  3. Line-Item Specificity & Detail (20 pts)
  4. GST & Taxation Compliance      (20 pts)
  5. Evidence, Payee & Integrity    (10 pts)

Segregates every invoice into one of four tiers:
  - EXCELLENT (Tier A · Auto-Ready)
  - GOOD      (Tier B · Standard Quality)
  - FAIR      (Tier C · Needs Enrichment)
  - POOR      (Tier D · Low Quality / Quarantined)
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any

from .gst import verify_gst_and_tax

_GENERIC_DESCRIPTIONS = frozenset(
    {
        "item",
        "items",
        "goods",
        "misc",
        "miscellaneous",
        "service",
        "services",
        "charge",
        "charges",
        "fee",
        "fees",
        "product",
        "products",
        "other",
        "general",
        "na",
        "n/a",
        "tbd",
        "invoice",
        "payment",
    }
)


class QualityTier:
    EXCELLENT = "EXCELLENT"
    GOOD = "GOOD"
    FAIR = "FAIR"
    POOR = "POOR"


_TIER_META: dict[str, tuple[str, str]] = {
    QualityTier.EXCELLENT: ("Tier A · Excellent", "AUTO_READY"),
    QualityTier.GOOD: ("Tier B · Good", "STANDARD"),
    QualityTier.FAIR: ("Tier C · Fair", "NEEDS_ENRICHMENT"),
    QualityTier.POOR: ("Tier D · Poor", "QUARANTINED_LOW_QUALITY"),
}


def _missing(
    field: str,
    category: str,
    severity: str,
    message: str,
    points_lost: int,
) -> dict[str, Any]:
    return {
        "field": field,
        "category": category,
        "severity": severity,
        "message": message,
        "points_lost": points_lost,
    }


def _parse_date(value: date | str | None) -> date | None:
    if isinstance(value, date):
        return value
    if isinstance(value, str) and value.strip():
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            return None
    return None


def _is_specific_description(text: str) -> bool:
    cleaned = re.sub(r"[^a-z0-9 ]", " ", text.lower()).strip()
    words = cleaned.split()
    if len(cleaned) < 6 or not words:
        return False
    if cleaned in _GENERIC_DESCRIPTIONS:
        return False
    return not (len(words) == 1 and words[0] in _GENERIC_DESCRIPTIONS)


def assess_invoice_quality(
    *,
    invoice_number: str | None = None,
    invoice_date: date | str | None = None,
    due_date: date | str | None = None,
    currency: str | None = None,
    subtotal_minor: int | None = None,
    tax_minor: int | None = None,
    total_minor: int | None = None,
    cgst_minor: int | None = None,
    sgst_minor: int | None = None,
    igst_minor: int | None = None,
    po_number: str | None = None,
    supplier_gstin: str | None = None,
    buyer_gstin: str | None = None,
    place_of_supply: str | None = None,
    lines: list[dict[str, Any]] | None = None,
    has_document: bool = False,
    beneficiary_status: str | None = None,
    injection_flags: list[str] | None = None,
    extraction_warnings: list[str] | None = None,
    gst_report: dict[str, Any] | None = None,
    rounding: str = "HALF_UP",
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compute both the quality/specificity assessment and the GST/tax report.

    Returns ``(quality_report, gst_report)``.
    """
    lines = lines or []
    injection_flags = injection_flags or []
    extraction_warnings = extraction_warnings or []

    if gst_report is None:
        gst_report = verify_gst_and_tax(
            currency=currency,
            supplier_gstin=supplier_gstin,
            buyer_gstin=buyer_gstin,
            place_of_supply=place_of_supply,
            subtotal_minor=subtotal_minor,
            tax_minor=tax_minor,
            total_minor=total_minor,
            cgst_minor=cgst_minor,
            sgst_minor=sgst_minor,
            igst_minor=igst_minor,
            lines=lines,
            rounding=rounding,
        )

    is_india_gst = (currency or "INR").upper() == "INR"
    missing_details: list[dict[str, Any]] = []
    critical_missing = False

    # ── 1. Core Identity & Dates (25 pts) ─────────────────────────────────
    d1 = 0
    if invoice_number and invoice_number.strip():
        d1 += 6
    else:
        critical_missing = True
        missing_details.append(
            _missing(
                "invoice_number",
                "CORE",
                "CRITICAL",
                "Invoice number is missing — cannot track duplicates or audit lineage.",
                6,
            )
        )

    inv_dt = _parse_date(invoice_date)
    due_dt = _parse_date(due_date)
    if inv_dt is not None:
        d1 += 5
    else:
        missing_details.append(
            _missing(
                "invoice_date",
                "CORE",
                "HIGH",
                (
                    "Invoice issue date is missing — tax period and duplicate window "
                    "cannot be verified."
                ),
                5,
            )
        )

    if due_dt is not None:
        if inv_dt is not None and due_dt < inv_dt:
            d1 += 1
            missing_details.append(
                _missing(
                    "due_date",
                    "CORE",
                    "MEDIUM",
                    "Due date precedes the invoice issue date.",
                    4,
                )
            )
        else:
            d1 += 5
    else:
        missing_details.append(
            _missing(
                "due_date",
                "CORE",
                "MEDIUM",
                "Payment due date is missing — payment terms and aging cannot be scheduled.",
                5,
            )
        )

    if currency and currency.strip():
        d1 += 4
    else:
        critical_missing = True
        missing_details.append(
            _missing(
                "currency",
                "CORE",
                "CRITICAL",
                "Currency code is missing.",
                4,
            )
        )

    if po_number and po_number.strip():
        d1 += 5
    else:
        missing_details.append(
            _missing(
                "po_number",
                "CORE",
                "MEDIUM",
                (
                    "Purchase order (PO) reference is missing — "
                    "three-way matching context unavailable."
                ),
                5,
            )
        )

    # ── 2. Financial & Tax Breakdown (25 pts) ─────────────────────────────
    d2 = 0
    if total_minor is not None and total_minor > 0:
        d2 += 8
    else:
        critical_missing = True
        missing_details.append(
            _missing(
                "total",
                "FINANCIAL",
                "CRITICAL",
                "Invoice grand total is missing or non-positive.",
                8,
            )
        )

    if subtotal_minor is not None:
        d2 += 6
    else:
        missing_details.append(
            _missing(
                "subtotal",
                "FINANCIAL",
                "MEDIUM",
                "Pre-tax subtotal is not stated explicitly on the invoice.",
                6,
            )
        )

    if tax_minor is not None:
        d2 += 6
    else:
        missing_details.append(
            _missing(
                "tax",
                "FINANCIAL",
                "MEDIUM",
                "Total tax amount is not stated explicitly on the invoice.",
                6,
            )
        )

    has_tax_split = any(v is not None for v in (cgst_minor, sgst_minor, igst_minor))
    if has_tax_split or (not is_india_gst and tax_minor is not None):
        d2 += 5
    elif lines and any(str(line.get("tax_rate", "0")) not in ("0", "0.0", "") for line in lines):
        d2 += 2
        if is_india_gst:
            missing_details.append(
                _missing(
                    "gst_component_split",
                    "FINANCIAL",
                    "LOW",
                    "Explicit CGST/SGST or IGST tax breakup is missing (only line tax % provided).",
                    3,
                )
            )
    else:
        missing_details.append(
            _missing(
                "gst_component_split",
                "FINANCIAL",
                "MEDIUM",
                "No CGST/SGST/IGST or itemized tax rate breakdown provided.",
                5,
            )
        )

    # ── 3. Line-Item Specificity & Context Richness (20 pts) ──────────────
    d3 = 0
    specific_ratio = 0.0
    hsn_ratio = 0.0
    if lines:
        d3 += 5
        specific_lines = 0
        vague_indices: list[int] = []
        hsn_present = 0
        for idx, line in enumerate(lines, start=1):
            desc = str(line.get("description") or "").strip()
            if _is_specific_description(desc):
                specific_lines += 1
            else:
                vague_indices.append(idx)
            if str(line.get("hsn_sac") or "").strip():
                hsn_present += 1

        specific_ratio = specific_lines / len(lines)
        desc_pts = round(10 * specific_ratio)
        d3 += desc_pts
        if vague_indices:
            missing_details.append(
                _missing(
                    "lines.description",
                    "SPECIFICITY",
                    "MEDIUM",
                    (
                        f"Line item(s) {', '.join(str(i) for i in vague_indices)} have missing or "
                        "generic descriptions; add specific item/service details."
                    ),
                    10 - desc_pts,
                )
            )

        hsn_ratio = hsn_present / len(lines)
        if is_india_gst:
            hsn_pts = round(5 * hsn_ratio)
            d3 += hsn_pts
            if hsn_present < len(lines):
                missing_details.append(
                    _missing(
                        "lines.hsn_sac",
                        "SPECIFICITY",
                        "LOW",
                        (
                            f"{len(lines) - hsn_present} of {len(lines)} line item(s) "
                            "lack HSN/SAC classification codes."
                        ),
                        5 - hsn_pts,
                    )
                )
        else:
            d3 += 5
    else:
        missing_details.append(
            _missing(
                "lines",
                "SPECIFICITY",
                "HIGH",
                (
                    "No itemized line items provided — cannot verify unit prices, "
                    "quantities, or tax calculation."
                ),
                20,
            )
        )

    # ── 4. GST & Taxation Compliance (20 pts) ─────────────────────────────
    d4 = 0
    gst_checks = {c["code"]: c for c in gst_report.get("checks", [])}

    # 4a. Supplier GSTIN / Tax ID (8 pts)
    if is_india_gst:
        sup_chk = gst_checks.get("SUPPLIER_GSTIN")
        if sup_chk and sup_chk["status"] == "PASS":
            d4 += 8
        elif sup_chk and sup_chk["status"] == "WARN":
            d4 += 4
            missing_details.append(
                _missing("supplier_gstin", "GST_TAX", "LOW", sup_chk["detail"], 4)
            )
        else:
            missing_details.append(
                _missing(
                    "supplier_gstin",
                    "GST_TAX",
                    "CRITICAL",
                    sup_chk["detail"] if sup_chk else "Supplier GSTIN is missing or invalid.",
                    8,
                )
            )
    else:
        if supplier_gstin:
            d4 += 8
        else:
            d4 += 5
            missing_details.append(
                _missing(
                    "supplier_tax_id",
                    "GST_TAX",
                    "LOW",
                    "Vendor tax/VAT registration ID is missing.",
                    3,
                )
            )

    # 4b. Buyer GSTIN / Place of supply context (4 pts)
    if is_india_gst:
        buyer_chk = gst_checks.get("BUYER_GSTIN")
        split_chk = gst_checks.get("GST_COMPONENT_SPLIT")
        if split_chk and split_chk["status"] == "FAIL":
            missing_details.append(
                _missing("gst_split", "GST_TAX", "CRITICAL", split_chk["detail"], 4)
            )
        elif buyer_chk and buyer_chk["status"] == "FAIL":
            missing_details.append(
                _missing("buyer_gstin", "GST_TAX", "HIGH", buyer_chk["detail"], 4)
            )
        elif (buyer_gstin or place_of_supply) and (not split_chk or split_chk["status"] == "PASS"):
            d4 += 4
        elif buyer_gstin or place_of_supply:
            d4 += 2
            missing_details.append(
                _missing(
                    "gst_component_split",
                    "GST_TAX",
                    "LOW",
                    "Place of supply is given, but CGST/SGST/IGST split amounts are missing.",
                    2,
                )
            )
        else:
            d4 += 1
            missing_details.append(
                _missing(
                    "place_of_supply",
                    "GST_TAX",
                    "LOW",
                    (
                        "Buyer GSTIN / place of supply is missing — intra-state vs inter-state "
                        "GST routing cannot be cross-checked."
                    ),
                    3,
                )
            )
    else:
        d4 += 4

    # 4c. Tax slab & tax arithmetic accuracy (8 pts)
    slab_chk = gst_checks.get("TAX_SLAB_VALID")
    math_failed = any(
        c["code"]
        in (
            "LINE_TAX_MATH",
            "SUBTOTAL_RECONCILED",
            "TAX_RECONCILED",
            "TOTAL_WITH_TAX",
            "SUBTOTAL_PLUS_TAX",
        )
        and c["status"] == "FAIL"
        for c in gst_report.get("checks", [])
    )
    if slab_chk and slab_chk["status"] == "PASS" and not math_failed:
        d4 += 8
    elif math_failed:
        missing_details.append(
            _missing(
                "tax_arithmetic",
                "GST_TAX",
                "CRITICAL",
                "Tax or total arithmetic does not reconcile with line items.",
                8,
            )
        )
    elif slab_chk and slab_chk["status"] == "FAIL":
        d4 += 2
        missing_details.append(_missing("tax_slab", "GST_TAX", "CRITICAL", slab_chk["detail"], 6))
    else:
        d4 += 3
        missing_details.append(
            _missing(
                "tax_verification",
                "GST_TAX",
                "MEDIUM",
                "Insufficient line-item detail to fully verify tax calculation.",
                5,
            )
        )

    # ── 5. Evidence, Payee & Integrity (10 pts) ───────────────────────────
    d5 = 0
    if has_document:
        d5 += 4
    else:
        missing_details.append(
            _missing(
                "source_document",
                "EVIDENCE",
                "LOW",
                "No source PDF/document attached for evidence citation.",
                4,
            )
        )

    if beneficiary_status == "VERIFIED":
        d5 += 4
    else:
        missing_details.append(
            _missing(
                "beneficiary",
                "EVIDENCE",
                "HIGH",
                f"Vendor bank/payee details are {beneficiary_status or 'MISSING'}.",
                4,
            )
        )

    if not injection_flags and not extraction_warnings:
        d5 += 2
    else:
        if injection_flags:
            missing_details.append(
                _missing(
                    "prompt_injection",
                    "EVIDENCE",
                    "CRITICAL",
                    (
                        "Embedded untrusted instruction(s) detected in document: "
                        f"{', '.join(injection_flags[:2])}."
                    ),
                    2,
                )
            )
        elif extraction_warnings:
            d5 += 1
            missing_details.append(
                _missing(
                    "extraction_warnings",
                    "EVIDENCE",
                    "LOW",
                    f"Extraction reported {len(extraction_warnings)} warning(s).",
                    1,
                )
            )

    score = max(0, min(100, d1 + d2 + d3 + d4 + d5))
    gst_status = gst_report["status"]

    # Determine segregation tier
    if critical_missing or gst_status == "FAILED" or bool(injection_flags) or score < 45:
        tier = QualityTier.POOR
    elif score >= 85 and gst_status == "VERIFIED":
        tier = QualityTier.EXCELLENT
    elif score >= 65:
        tier = QualityTier.GOOD
    else:
        tier = QualityTier.FAIR

    tier_label, bucket = _TIER_META[tier]

    # Specificity level based on richness of context
    spec_signals = sum(
        [
            bool(lines),
            specific_ratio >= 0.8 if lines else False,
            bool(po_number),
            subtotal_minor is not None and tax_minor is not None,
            (hsn_ratio >= 0.5 if (lines and is_india_gst) else bool(due_dt)),
            bool(buyer_gstin or place_of_supply) if is_india_gst else bool(has_document),
        ]
    )
    if spec_signals >= 5:
        specificity = "HIGH"
    elif spec_signals >= 3:
        specificity = "MEDIUM"
    else:
        specificity = "LOW"

    dimensions = [
        {
            "key": "core_identity",
            "label": "Core Identity & Dates",
            "earned": d1,
            "max": 25,
            "pct": round(d1 * 100 / 25),
        },
        {
            "key": "financial_breakdown",
            "label": "Financial & Tax Breakdown",
            "earned": d2,
            "max": 25,
            "pct": round(d2 * 100 / 25),
        },
        {
            "key": "line_specificity",
            "label": "Line-Item Specificity",
            "earned": d3,
            "max": 20,
            "pct": round(d3 * 100 / 20),
        },
        {
            "key": "gst_compliance",
            "label": "GST & Taxation Verification",
            "earned": d4,
            "max": 20,
            "pct": round(d4 * 100 / 20),
        },
        {
            "key": "evidence_trust",
            "label": "Evidence, Payee & Integrity",
            "earned": d5,
            "max": 10,
            "pct": round(d5 * 100 / 10),
        },
    ]

    # Sort missing details by severity
    sev_order = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
    missing_details.sort(key=lambda m: (sev_order.get(m["severity"], 9), -m["points_lost"]))

    if not missing_details:
        summary = f"Score {score}/100 ({tier_label}). Complete context and GST/tax checks verified."
    else:
        top = ", ".join(m["field"] for m in missing_details[:3])
        extra = f" (+{len(missing_details) - 3} more)" if len(missing_details) > 3 else ""
        summary = f"Score {score}/100 ({tier_label}). {len(missing_details)} gap(s): {top}{extra}."

    quality_report = {
        "score": score,
        "tier": tier,
        "tier_label": tier_label,
        "segregation_bucket": bucket,
        "specificity_level": specificity,
        "gst_status": gst_status,
        "dimensions": dimensions,
        "missing_details": missing_details,
        "missing_count": len(missing_details),
        "summary": summary,
    }
    return quality_report, gst_report
