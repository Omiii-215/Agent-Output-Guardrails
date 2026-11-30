"""Deterministic GST and taxation verification for invoices.

Supports:
- Indian GST (INR): 15-character GSTIN syntax, official State/UT codes,
  embedded PAN structure, official GSTN Luhn mod-36 check digit, GST slab
  rate validation, line-level taxable/tax/total arithmetic, intra-state
  CGST+SGST vs inter-state IGST place-of-supply verification, and HSN/SAC
  code validation.
- International taxation (non-INR): line tax math, subtotal + tax = total
  reconciliation, and tax rate sanity bounds.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from backend.domain.money import Money, MoneyError, line_amount, to_decimal

_GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
_GSTIN_RE = re.compile(r"^([0-9]{2})([A-Z]{5}[0-9]{4}[A-Z])([1-9A-Z])Z([0-9A-Z])$")
_HSN_SAC_RE = re.compile(r"^\d{4}(\d{2})?(\d{2})?$")

# Valid 4th-letter PAN holder types per Income Tax Dept specification.
_PAN_ENTITY_TYPES: dict[str, str] = {
    "C": "Company",
    "P": "Individual",
    "H": "HUF",
    "F": "Firm / LLP",
    "A": "AOP",
    "T": "Trust",
    "B": "BOI",
    "L": "Local Authority",
    "J": "Artificial Juridical Person",
    "G": "Government",
}

# Official Indian GST State / Union Territory codes.
INDIAN_STATE_CODES: dict[str, str] = {
    "01": "Jammu & Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "25": "Daman & Diu",
    "26": "Dadra & Nagar Haveli and Daman & Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (Old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman & Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}

_STATE_NAME_TO_CODE: dict[str, str] = {
    name.lower(): code for code, name in INDIAN_STATE_CODES.items()
}

# Standard Indian GST slabs as decimal fractions.
INDIAN_GST_SLABS: frozenset[Decimal] = frozenset(
    {
        Decimal("0"),
        Decimal("0.0025"),
        Decimal("0.03"),
        Decimal("0.05"),
        Decimal("0.12"),
        Decimal("0.18"),
        Decimal("0.28"),
    }
)


def compute_gstin_checksum(prefix14: str) -> str:
    """Compute the 15th check character for a 14-char GSTIN prefix (GSTN mod-36)."""
    prefix = prefix14.strip().upper()
    if len(prefix) != 14 or any(c not in _GSTIN_CHARS for c in prefix):
        raise ValueError("GSTIN prefix must be 14 alphanumeric characters")
    total = 0
    for idx, ch in enumerate(prefix):
        factor = 1 if idx % 2 == 0 else 2
        product = _GSTIN_CHARS.index(ch) * factor
        total += (product // 36) + (product % 36)
    return _GSTIN_CHARS[(36 - (total % 36)) % 36]


@dataclass(frozen=True)
class GstinValidation:
    valid: bool
    normalized: str | None
    state_code: str | None = None
    state_name: str | None = None
    pan: str | None = None
    entity_type: str | None = None
    issues: tuple[str, ...] = ()


def validate_gstin(raw: str | None) -> GstinValidation:
    """Validate an Indian 15-character GSTIN (syntax, state code, PAN, mod-36 checksum)."""
    if not raw or not raw.strip():
        return GstinValidation(valid=False, normalized=None, issues=("GSTIN is missing",))
    normalized = re.sub(r"\s+", "", raw).upper()
    m = _GSTIN_RE.match(normalized)
    if not m:
        return GstinValidation(
            valid=False,
            normalized=normalized,
            issues=(
                "GSTIN must be 15 characters: 2-digit state code + 10-char PAN + "
                "entity digit + 'Z' + checksum",
            ),
        )
    state_code, pan, _entity_num, actual_check = m.groups()
    issues: list[str] = []
    state_name = INDIAN_STATE_CODES.get(state_code)
    if state_name is None:
        issues.append(f"State code '{state_code}' is not a valid Indian GST state/UT code")
    entity_type = _PAN_ENTITY_TYPES.get(pan[3])
    if entity_type is None:
        issues.append(f"Embedded PAN entity code '{pan[3]}' is not a recognized PAN holder type")
    expected_check = compute_gstin_checksum(normalized[:14])
    if actual_check != expected_check:
        issues.append(
            f"GSTIN checksum digit '{actual_check}' is invalid (expected '{expected_check}')"
        )
    return GstinValidation(
        valid=not issues,
        normalized=normalized,
        state_code=state_code,
        state_name=state_name,
        pan=pan,
        entity_type=entity_type,
        issues=tuple(issues),
    )


def resolve_state_code(raw: str | None) -> str | None:
    if not raw or not raw.strip():
        return None
    cleaned = raw.strip()
    if len(cleaned) == 2 and cleaned in INDIAN_STATE_CODES:
        return cleaned
    # Accept forms like "27-Maharashtra" or "Maharashtra (27)"
    digits = re.search(r"\b(\d{2})\b", cleaned)
    if digits and digits.group(1) in INDIAN_STATE_CODES:
        return digits.group(1)
    lowered = cleaned.lower()
    if lowered in _STATE_NAME_TO_CODE:
        return _STATE_NAME_TO_CODE[lowered]
    for name, code in _STATE_NAME_TO_CODE.items():
        if lowered in name or name in lowered:
            return code
    return None


def _normalize_tax_rate(raw: Any) -> Decimal:
    rate = to_decimal(raw if raw not in (None, "") else "0")
    # Guard against users entering 18 instead of 0.18 if ever passed raw,
    # though FinGuard stores fractions (0.18). Values > 1 are treated as percentages
    # only if flagged; keep exact decimal here so invalid values like 18 are caught.
    return rate.normalize()


def _check(
    code: str,
    label: str,
    status: str,
    detail: str,
    *,
    observed: dict[str, Any] | None = None,
    expected: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "code": code,
        "label": label,
        "status": status,
        "detail": detail,
        "observed": observed or {},
        "expected": expected or {},
    }


def verify_gst_and_tax(
    *,
    currency: str | None,
    supplier_gstin: str | None = None,
    buyer_gstin: str | None = None,
    place_of_supply: str | None = None,
    subtotal_minor: int | None = None,
    tax_minor: int | None = None,
    total_minor: int | None = None,
    cgst_minor: int | None = None,
    sgst_minor: int | None = None,
    igst_minor: int | None = None,
    lines: list[dict[str, Any]] | None = None,
    rounding: str = "HALF_UP",
    tolerance_minor: int = 1,
) -> dict[str, Any]:
    """Run deterministic GST & taxation checks and return a structured report."""
    lines = lines or []
    is_india_gst = (currency or "INR").upper() == "INR"
    regime = "INDIA_GST" if is_india_gst else "INTERNATIONAL_TAX"
    checks: list[dict[str, Any]] = []
    issues: list[str] = []

    computed_subtotal: int | None = None
    computed_tax: int | None = None
    computed_total: int | None = None
    has_positive_tax = False

    # 1. Compute line-level taxable value, tax and total.
    if lines and currency:
        try:
            sub_m = Money.zero(currency)
            tot_m = Money.zero(currency)
            invalid_slabs: list[str] = []
            hsn_missing = 0
            hsn_invalid: list[str] = []

            for idx, line in enumerate(lines, start=1):
                qty = line.get("quantity", "0")
                price = line.get("unit_price", "0")
                rate_raw = line.get("tax_rate", "0")
                rate = _normalize_tax_rate(rate_raw)
                if rate > 0:
                    has_positive_tax = True

                line_sub = line_amount(qty, price, currency, tax_rate=None, rounding=rounding)
                line_tot = line_amount(qty, price, currency, tax_rate=rate, rounding=rounding)
                sub_m = sub_m + line_sub
                tot_m = tot_m + line_tot

                if is_india_gst:
                    if rate not in INDIAN_GST_SLABS:
                        pct = (rate * Decimal(100)).normalize()
                        invalid_slabs.append(f"Line {idx}: {pct}%")
                else:
                    if rate < Decimal("0") or rate > Decimal("0.35"):
                        pct = (rate * Decimal(100)).normalize()
                        invalid_slabs.append(f"Line {idx}: {pct}%")

                hsn = str(line.get("hsn_sac") or "").strip()
                if is_india_gst:
                    if not hsn:
                        hsn_missing += 1
                    elif not _HSN_SAC_RE.match(hsn):
                        hsn_invalid.append(f"Line {idx}: '{hsn}'")

            computed_subtotal = sub_m.minor
            computed_total = tot_m.minor
            computed_tax = tot_m.minor - sub_m.minor
            if computed_tax > 0:
                has_positive_tax = True

            # Tax slab check
            if invalid_slabs:
                msg = (
                    "Non-standard GST slab rate(s): " + ", ".join(invalid_slabs)
                    if is_india_gst
                    else "Out-of-range tax rate(s): " + ", ".join(invalid_slabs)
                )
                checks.append(
                    _check(
                        "TAX_SLAB_VALID",
                        "GST / tax slab rates",
                        "FAIL",
                        msg,
                        observed={"invalid_lines": invalid_slabs},
                        expected={
                            "valid_slabs_pct": (
                                ["0%", "0.25%", "3%", "5%", "12%", "18%", "28%"]
                                if is_india_gst
                                else ["0% to 35%"]
                            )
                        },
                    )
                )
                issues.append(msg)
            else:
                checks.append(
                    _check(
                        "TAX_SLAB_VALID",
                        "GST / tax slab rates",
                        "PASS",
                        (
                            "All line tax rates match official Indian GST slabs."
                            if is_india_gst
                            else "All line tax rates are within valid bounds."
                        ),
                    )
                )

            # HSN/SAC check for India GST
            if is_india_gst:
                if hsn_invalid:
                    msg = "Invalid HSN/SAC code format on " + ", ".join(hsn_invalid)
                    checks.append(_check("HSN_SAC_FORMAT", "HSN / SAC classification", "FAIL", msg))
                    issues.append(msg)
                elif hsn_missing > 0:
                    checks.append(
                        _check(
                            "HSN_SAC_FORMAT",
                            "HSN / SAC classification",
                            "WARN",
                            (
                                f"{hsn_missing} of {len(lines)} line item(s) missing "
                                "4/6/8-digit HSN/SAC code."
                            ),
                        )
                    )
                else:
                    checks.append(
                        _check(
                            "HSN_SAC_FORMAT",
                            "HSN / SAC classification",
                            "PASS",
                            "All line items include valid HSN/SAC codes.",
                        )
                    )
        except (MoneyError, KeyError, ValueError) as exc:
            msg = f"Unable to compute line tax arithmetic: {exc}"
            checks.append(_check("LINE_TAX_MATH", "Line-item tax arithmetic", "FAIL", msg))
            issues.append(msg)
    else:
        checks.append(
            _check(
                "LINE_TAX_MATH",
                "Line-item tax arithmetic",
                "WARN",
                "Line items or currency missing; line-level tax calculation skipped.",
            )
        )

    if tax_minor and tax_minor > 0:
        has_positive_tax = True
    if any((x or 0) > 0 for x in (cgst_minor, sgst_minor, igst_minor)):
        has_positive_tax = True

    # 2. Supplier GSTIN check (India GST)
    sup_val = validate_gstin(supplier_gstin) if supplier_gstin else None
    buyer_val = validate_gstin(buyer_gstin) if buyer_gstin else None
    if is_india_gst:
        if not supplier_gstin:
            if has_positive_tax:
                msg = "Supplier GSTIN is missing on an INR invoice charging GST."
                checks.append(_check("SUPPLIER_GSTIN", "Supplier GSTIN verification", "FAIL", msg))
                issues.append(msg)
            else:
                checks.append(
                    _check(
                        "SUPPLIER_GSTIN",
                        "Supplier GSTIN verification",
                        "WARN",
                        "Supplier GSTIN not provided (0% / exempt supply).",
                    )
                )
        elif sup_val and not sup_val.valid:
            msg = f"Supplier GSTIN '{supplier_gstin}' invalid: " + "; ".join(sup_val.issues)
            checks.append(
                _check(
                    "SUPPLIER_GSTIN",
                    "Supplier GSTIN verification",
                    "FAIL",
                    msg,
                    observed={"supplier_gstin": supplier_gstin, "issues": list(sup_val.issues)},
                )
            )
            issues.append(msg)
        elif sup_val:
            checks.append(
                _check(
                    "SUPPLIER_GSTIN",
                    "Supplier GSTIN verification",
                    "PASS",
                    (
                        f"Valid GSTIN ({sup_val.state_code} · {sup_val.state_name}, "
                        f"{sup_val.entity_type}, checksum verified)."
                    ),
                    observed={
                        "gstin": sup_val.normalized,
                        "state_code": sup_val.state_code,
                        "state_name": sup_val.state_name,
                        "pan": sup_val.pan,
                    },
                )
            )

        # Buyer GSTIN check if provided
        if buyer_gstin:
            if buyer_val and not buyer_val.valid:
                msg = f"Buyer GSTIN '{buyer_gstin}' invalid: " + "; ".join(buyer_val.issues)
                checks.append(_check("BUYER_GSTIN", "Buyer GSTIN verification", "FAIL", msg))
                issues.append(msg)
            elif buyer_val:
                checks.append(
                    _check(
                        "BUYER_GSTIN",
                        "Buyer GSTIN verification",
                        "PASS",
                        (
                            f"Valid Buyer GSTIN ({buyer_val.state_code} · "
                            f"{buyer_val.state_name}, checksum verified)."
                        ),
                    )
                )

    # 3. Subtotal + Tax = Total & line reconciliation
    if computed_subtotal is not None and computed_tax is not None and computed_total is not None:
        math_ok = True
        if subtotal_minor is not None and abs(subtotal_minor - computed_subtotal) > tolerance_minor:
            math_ok = False
            msg = (
                f"Stated subtotal ({subtotal_minor}) does not match computed line subtotal "
                f"({computed_subtotal})."
            )
            checks.append(
                _check(
                    "SUBTOTAL_RECONCILED",
                    "Taxable subtotal reconciliation",
                    "FAIL",
                    msg,
                    observed={"stated_subtotal_minor": subtotal_minor},
                    expected={"computed_subtotal_minor": computed_subtotal},
                )
            )
            issues.append(msg)
        if tax_minor is not None and abs(tax_minor - computed_tax) > tolerance_minor:
            math_ok = False
            msg = f"Stated tax ({tax_minor}) does not match computed line tax ({computed_tax})."
            checks.append(
                _check(
                    "TAX_RECONCILED",
                    "Tax amount reconciliation",
                    "FAIL",
                    msg,
                    observed={"stated_tax_minor": tax_minor},
                    expected={"computed_tax_minor": computed_tax},
                )
            )
            issues.append(msg)
        if total_minor is not None and abs(total_minor - computed_total) > tolerance_minor:
            math_ok = False
            msg = (
                f"Stated grand total ({total_minor}) does not match computed taxable + tax "
                f"({computed_total})."
            )
            checks.append(
                _check(
                    "TOTAL_WITH_TAX",
                    "Grand total with tax",
                    "FAIL",
                    msg,
                    observed={"stated_total_minor": total_minor},
                    expected={"computed_total_minor": computed_total},
                )
            )
            issues.append(msg)
        if math_ok:
            checks.append(
                _check(
                    "TAX_ARITHMETIC",
                    "Tax & grand total arithmetic",
                    "PASS",
                    "Taxable subtotal, tax total, and grand total reconcile accurately.",
                    observed={
                        "computed_subtotal_minor": computed_subtotal,
                        "computed_tax_minor": computed_tax,
                        "computed_total_minor": computed_total,
                    },
                )
            )

    if subtotal_minor is not None and tax_minor is not None and total_minor is not None:
        if abs((subtotal_minor + tax_minor) - total_minor) > tolerance_minor:
            msg = (
                f"Subtotal ({subtotal_minor}) + Tax ({tax_minor}) != Stated Total ({total_minor})."
            )
            checks.append(_check("SUBTOTAL_PLUS_TAX", "Subtotal + Tax = Total", "FAIL", msg))
            issues.append(msg)
        else:
            checks.append(
                _check(
                    "SUBTOTAL_PLUS_TAX",
                    "Subtotal + Tax = Total",
                    "PASS",
                    "Stated subtotal plus stated tax equals stated grand total.",
                )
            )

    # 4. CGST / SGST vs IGST & Place of Supply verification (India GST)
    supplier_state = sup_val.state_code if sup_val and sup_val.valid else None
    buyer_state = resolve_state_code(place_of_supply) or (
        buyer_val.state_code if buyer_val and buyer_val.valid else None
    )
    supply_type = "UNKNOWN"
    if supplier_state and buyer_state:
        supply_type = "INTRA_STATE" if supplier_state == buyer_state else "INTER_STATE"

    if is_india_gst:
        has_split = any(v is not None for v in (cgst_minor, sgst_minor, igst_minor))
        expected_tax = computed_tax if computed_tax is not None else tax_minor
        if has_split:
            cgst = cgst_minor or 0
            sgst = sgst_minor or 0
            igst = igst_minor or 0
            split_issues: list[str] = []

            if igst > 0 and (cgst > 0 or sgst > 0):
                split_issues.append("Both IGST and CGST/SGST cannot be charged on the same invoice")
            if (cgst > 0 or sgst > 0) and abs(cgst - sgst) > 1:
                split_issues.append(
                    f"CGST ({cgst}) and SGST ({sgst}) must be equal for intra-state GST"
                )
            if supply_type == "INTRA_STATE" and igst > 0:
                split_issues.append(
                    f"Intra-state supply ({supplier_state} -> {buyer_state}) "
                    "must use CGST+SGST, not IGST"
                )
            if supply_type == "INTER_STATE" and (cgst > 0 or sgst > 0):
                split_issues.append(
                    f"Inter-state supply ({supplier_state} -> {buyer_state}) "
                    "must use IGST, not CGST/SGST"
                )
            if (
                expected_tax is not None
                and abs((cgst + sgst + igst) - expected_tax) > tolerance_minor
            ):
                split_issues.append(
                    f"CGST+SGST+IGST ({cgst + sgst + igst}) does not match "
                    f"expected tax ({expected_tax})"
                )

            if split_issues:
                msg = "; ".join(split_issues)
                checks.append(
                    _check(
                        "GST_COMPONENT_SPLIT",
                        "CGST / SGST / IGST component split",
                        "FAIL",
                        msg,
                        observed={
                            "cgst_minor": cgst,
                            "sgst_minor": sgst,
                            "igst_minor": igst,
                            "supply_type": supply_type,
                        },
                        expected={"expected_tax_minor": expected_tax},
                    )
                )
                issues.extend(split_issues)
            else:
                mode_str = "IGST (inter-state)" if igst > 0 else "CGST + SGST (intra-state)"
                checks.append(
                    _check(
                        "GST_COMPONENT_SPLIT",
                        "CGST / SGST / IGST component split",
                        "PASS",
                        f"Tax component split verified as {mode_str}.",
                        observed={
                            "cgst_minor": cgst,
                            "sgst_minor": sgst,
                            "igst_minor": igst,
                            "supply_type": supply_type,
                        },
                    )
                )
        elif has_positive_tax:
            checks.append(
                _check(
                    "GST_COMPONENT_SPLIT",
                    "CGST / SGST / IGST component split",
                    "WARN",
                    "Explicit CGST/SGST or IGST breakup not provided on the invoice.",
                )
            )

    # Determine overall GST status
    statuses = {c["status"] for c in checks}
    if "FAIL" in statuses:
        overall = "FAILED"
    elif not lines and total_minor is None:
        overall = "INCOMPLETE"
    elif "WARN" in statuses:
        overall = "WARNING"
    else:
        overall = "VERIFIED"

    return {
        "status": overall,
        "regime": regime,
        "supplier_gstin": sup_val.normalized if sup_val else supplier_gstin,
        "supplier_gstin_valid": bool(sup_val and sup_val.valid) if supplier_gstin else None,
        "supplier_state": (
            f"{sup_val.state_code} · {sup_val.state_name}"
            if sup_val and sup_val.state_code and sup_val.state_name
            else None
        ),
        "buyer_gstin": buyer_val.normalized if buyer_val else buyer_gstin,
        "buyer_state": (
            f"{buyer_state} · {INDIAN_STATE_CODES.get(buyer_state, '')}" if buyer_state else None
        ),
        "supply_type": supply_type,
        "computed_subtotal_minor": computed_subtotal,
        "computed_tax_minor": computed_tax,
        "computed_total_minor": computed_total,
        "stated_subtotal_minor": subtotal_minor,
        "stated_tax_minor": tax_minor,
        "stated_total_minor": total_minor,
        "cgst_minor": cgst_minor,
        "sgst_minor": sgst_minor,
        "igst_minor": igst_minor,
        "checks": checks,
        "issues": issues,
    }
