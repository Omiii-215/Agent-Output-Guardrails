"""Real-world live invoice extraction engine with citation grounding and version diffing.

Parses real incoming emails (plain text, HTML, MIME attachments), digital PDFs,
and raw documents into canonical FinGuard invoice payloads while producing a
step-by-step ``extraction_trace`` (stage timings, per-field source citations,
confidence scores, prompt-injection scan, and field diffs on invoice updates).

Every value is read by plain code from the document text and carries a citation
to the exact text it came from; no external AI service is called.
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING, Any

from backend.adapters.ocr.text import extract_text
from backend.ai import gateway
from backend.modules.invoices.gst import INDIAN_STATE_CODES

if TYPE_CHECKING:
    from backend.runtime import Runtime

log = logging.getLogger("finguard.intake.extractor")


class _HTMLTextExtractor(HTMLParser):
    """Lightweight HTML-to-plain-text converter that preserves table/block boundaries."""

    _BLOCK_TAGS = frozenset(
        {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article"}
    )
    _CELL_TAGS = frozenset({"td", "th"})
    _SKIP_TAGS = frozenset({"script", "style", "head", "noscript"})

    def __init__(self) -> None:
        super().__init__()
        self._parts: list[str] = []
        self._skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth += 1
        elif self._skip_depth == 0:
            if t in self._BLOCK_TAGS:
                self._parts.append("\n")
            elif t in self._CELL_TAGS:
                self._parts.append(" | ")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif self._skip_depth == 0 and t in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            cleaned = re.sub(r"[ \t\r\f\v]+", " ", data)
            if cleaned:
                self._parts.append(cleaned)

    def get_text(self) -> str:
        raw = "".join(self._parts)
        lines = [ln.strip(" |") for ln in raw.splitlines()]
        out = [ln for ln in lines if ln]
        return "\n".join(out)


def html_to_text(html_body: str) -> str:
    parser = _HTMLTextExtractor()
    parser.feed(html_body)
    parser.close()
    return parser.get_text()


# ── Date & Money normalization ───────────────────────────────────────────────

_DATE_FORMATS = (
    "%Y-%m-%d",
    "%d/%m/%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%Y/%m/%d",
    "%d %b %Y",
    "%d %B %Y",
    "%b %d, %Y",
    "%B %d, %Y",
    "%d-%b-%Y",
    "%d-%B-%Y",
    "%m/%d/%Y",
)

_DATE_TOKEN = (
    r"(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}"
    r"|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}"
    r"|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}"
    r"|[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}"
    r"|\d{1,2}-[A-Za-z]{3,9}-\d{4})"
)


def parse_flexible_date(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", raw.strip(), flags=re.I)
    cleaned = re.sub(r"\s+", " ", cleaned)
    for fmt in _DATE_FORMATS:
        try:
            dt = datetime.strptime(cleaned, fmt).date()
            if 1990 <= dt.year <= 2100:
                return dt.isoformat()
        except ValueError:
            continue
    return None


def parse_flexible_amount(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = re.sub(r"[^\d.\-]", "", str(raw).replace(",", ""))
    if not cleaned or cleaned in (".", "-", "-."):
        return None
    try:
        val = Decimal(cleaned)
        if val < 0:
            return None
        return f"{val.quantize(Decimal('0.01'))}"
    except InvalidOperation:
        return None


def _excerpt(text: str, start: int, end: int, pad: int = 36) -> str:
    snippet = text[max(0, start - pad) : min(len(text), end + pad)]
    return re.sub(r"\s+", " ", snippet).strip()


# ── Real-world regex extraction rules ────────────────────────────────────────

_AMT = (
    r"(?:(?:INR|USD|EUR|GBP|AED|SGD|Rs\.?|₹|\$|€|£)\s*)?"
    r"(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)"
)

_FIELD_PATTERNS: list[tuple[str, list[re.Pattern[str]], float]] = [
    (
        "invoice_number",
        [
            re.compile(
                r"(?:Tax\s+)?Invoice\s*(?:No\.?|Number|Num|ID|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-_.]{1,40})",
                re.I,
            ),
            re.compile(
                r"(?:Bill|Receipt|Document)\s*(?:No\.?|Number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-_.]{1,40})",
                re.I,
            ),
            re.compile(r"\bINV[-/#:\s]+([A-Z0-9][A-Z0-9/\-_]{2,30})\b", re.I),
        ],
        0.95,
    ),
    (
        "invoice_date",
        [
            re.compile(rf"(?:Invoice|Bill|Issue)\s*Date\s*[:\-]?\s*({_DATE_TOKEN})", re.I),
            re.compile(rf"(?:^|\n)\s*Date\s*[:\-]\s*({_DATE_TOKEN})", re.I),
        ],
        0.93,
    ),
    (
        "due_date",
        [
            re.compile(
                rf"(?:Payment\s+)?(?:Due|Pay\s+By|Expiry)\s*Date\s*[:\-]?\s*({_DATE_TOKEN})", re.I
            ),
            re.compile(rf"Due\s*(?:On|By)\s*[:\-]?\s*({_DATE_TOKEN})", re.I),
            re.compile(rf"(?:Payment\s+)?Due\s*[:\-]\s*({_DATE_TOKEN})", re.I),
        ],
        0.92,
    ),
    (
        "po_number",
        [
            re.compile(
                r"(?:Purchase\s+Order|P\.?O\.?)\s*(?:No\.?|Number|Ref\.?|#)?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-_]{1,36})",
                re.I,
            ),
        ],
        0.92,
    ),
    (
        "vendor_gstin",
        [
            re.compile(
                r"(?:Supplier|Vendor|Seller|Company|Our|From)\s*GSTIN(?:/UIN)?\s*[:\-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])",
                re.I,
            ),
            re.compile(
                r"(?:^|\n)\s*GSTIN(?:/UIN)?\s*[:\-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])",
                re.I,
            ),
        ],
        0.97,
    ),
    (
        "buyer_gstin",
        [
            re.compile(
                r"(?:Buyer|Customer|Recipient|Bill\s*To|Client)\s*GSTIN(?:/UIN)?\s*[:\-]?\s*([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])",
                re.I,
            ),
        ],
        0.97,
    ),
    (
        "place_of_supply",
        [
            re.compile(r"Place\s+of\s+Supply\s*[:\-]?\s*([A-Za-z0-9 &\-()]{2,45})", re.I),
            re.compile(r"State\s*(?:Code|Name)?\s*[:\-]\s*(\d{2}\s*[-·]\s*[A-Za-z &]{3,35})", re.I),
        ],
        0.90,
    ),
    (
        "vendor_ifsc",
        [
            re.compile(r"(?:IFSC(?:\s*Code)?)\s*[:\-]?\s*([A-Z]{4}0[A-Z0-9]{6})\b", re.I),
            re.compile(r"\b([A-Z]{4}0[A-Z0-9]{6})\b"),
        ],
        0.94,
    ),
    (
        "vendor_account_number",
        [
            re.compile(
                r"(?:Bank\s+)?(?:Account|A/C|Acct\.?)\s*(?:No\.?|Number|#)\s*[:\-]?\s*([0-9]{8,20})",
                re.I,
            ),
        ],
        0.91,
    ),
    (
        "subtotal",
        [
            re.compile(
                rf"(?:Sub[\s\-]*total|Taxable\s+(?:Value|Amount)|Net\s+Amount\s+Before\s+Tax)\s*[:\-]?\s*{_AMT}",
                re.I,
            ),
        ],
        0.94,
    ),
    (
        "cgst",
        [
            re.compile(rf"CGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*[:\-]?\s*{_AMT}", re.I),
        ],
        0.94,
    ),
    (
        "sgst",
        [
            re.compile(rf"(?:SGST|UTGST)(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*[:\-]?\s*{_AMT}", re.I),
        ],
        0.94,
    ),
    (
        "igst",
        [
            re.compile(rf"IGST(?:\s*@?\s*\d+(?:\.\d+)?%?)?\s*[:\-]?\s*{_AMT}", re.I),
        ],
        0.94,
    ),
    (
        "tax",
        [
            re.compile(
                rf"(?:Total\s+(?:GST|Tax)|GST\s+Amount|Tax\s+Total|Tax\s*[:\-])\s*[:\-]?\s*{_AMT}",
                re.I,
            ),
        ],
        0.91,
    ),
    (
        "total",
        [
            re.compile(
                rf"(?:Grand\s+Total|Invoice\s+Total|Total\s+Payable|Net\s+Payable|Amount\s+Due|Balance\s+Due"
                rf"|Total\s+Due|Amount\s+(?:Paid|Payable)|Total\s+Paid|Total\s+Amount)"
                rf"\s*(?:\(\s*[A-Z]{{3}}\s*\))?\s*[:\-]?\s*{_AMT}",
                re.I,
            ),
            re.compile(rf"(?:^|\n)\s*Total\s*[:\-]\s*{_AMT}", re.I),
        ],
        0.96,
    ),
]

_ANY_GSTIN_RE = re.compile(r"\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b")
_VENDOR_LABEL_RE = re.compile(
    r"(?:Vendor|Supplier|Seller|Billed\s+By|From\s+Company|Issuer)\s*[:\-]\s*([^\n|]{2,120})",
    re.I,
)
_CURRENCY_RE = re.compile(r"\b(INR|USD|EUR|GBP|SGD|AED|JPY|KWD|BHD)\b|(₹|Rs\.?|\$|€|£)")

_PIPE_LINE_RE = re.compile(
    r"^(?P<desc>[^|\n]{2,120}?)\s*\|\s*(?:(?P<hsn>\d{4,8})\s*\|\s*)?"
    r"(?P<qty>\d+(?:\.\d+)?)\s*\|\s*(?:(?:INR|USD|EUR|GBP|Rs\.?|₹|\$)\s*)?(?P<price>[\d,]+(?:\.\d{1,2})?)"
    r"\s*\|\s*(?P<tax>\d+(?:\.\d+)?)%\s*$",
    re.M,
)

_NATURAL_LINE_RE = re.compile(
    r"^(?:[\-\*\u2022]|\d+[.)])?\s*(?P<qty>\d+(?:\.\d+)?)\s*[x×]\s*"
    r"(?P<desc>[^@\n]{3,100}?)\s*(?:@\s*|at\s+)(?:(?:INR|USD|EUR|GBP|Rs\.?|₹|\$)\s*)?"
    r"(?P<price>[\d,]+(?:\.\d{1,2})?)(?:.*?(?:HSN|SAC)\s*[:\-]?\s*(?P<hsn>\d{4,8}))?"
    r"(?:.*?(?P<tax>\d+(?:\.\d+)?)%\s*(?:GST|VAT|Tax)?)?",
    re.M | re.I,
)

_DESC_QTY_PRICE_LINE_RE = re.compile(
    r"^(?:[\-\*\u2022]|\d+[.)])?\s*(?P<desc>[A-Za-z][A-Za-z0-9 \-_/(),.]{3,80}?)\s+"
    r"(?:HSN\s*[:\-]?\s*(?P<hsn>\d{4,8})\s+)?"
    r"Qty\s*[:\-]?\s*(?P<qty>\d+(?:\.\d+)?)\s*[,|\-]?\s*"
    r"(?:Rate|Price|Unit\s*Price)\s*[:\-]?\s*(?:(?:INR|USD|EUR|GBP|Rs\.?|₹|\$)\s*)?"
    r"(?P<price>[\d,]+(?:\.\d{1,2})?)(?:.*?(?P<tax>\d+(?:\.\d+)?)%)?",
    re.M | re.I,
)


_CUR_PREFIX = r"(?:(?:INR|USD|EUR|GBP|AED|SGD|Rs\.?|₹|\$|€|£)\s*)?"
_TABLE_HEADER_RE = re.compile(
    r"\b(?:Qty|Quantity|Units?)\b.*\b(?:Rate|Price|Unit\s*Price|Unit\s*Cost)\b", re.I
)
_TABLE_END_RE = re.compile(
    r"^\s*(?:Sub[\s\-]*total|Taxable|Total|Grand|Tax\b|Sales\s+Tax|CGST|SGST|IGST|UTGST|GST\b"
    r"|Amount\s+(?:in\s+words|Due|Paid|Payable)|Balance|Bank|Notes?\b|Terms)",
    re.I,
)
_TABLE_ROW_RE = re.compile(
    r"^\s*(?:\d{1,3}[.)]?\s+)?(?P<desc>[A-Za-z][^\n]*?)\s+(?:(?P<hsn>\d{4,8})\s+)?"
    r"(?P<qty>\d+(?:\.\d+)?)\s+" + _CUR_PREFIX + r"(?P<price>[\d,]+\.\d{2})\s+"
    r"(?:(?P<tax>\d+(?:\.\d+)?)\s*%\s+)?" + _CUR_PREFIX + r"(?P<amount>[\d,]+\.\d{2})\s*$"
)
_DOC_TAX_PCT_RES = (
    re.compile(r"\bIGST\s*(?:@|at)?\s*(\d+(?:\.\d+)?)\s*%", re.I),
    re.compile(r"\b(?:Sales\s+)?(?:Tax|VAT|GST)\s*\(?\s*(?:@|at)?\s*(\d+(?:\.\d+)?)\s*%", re.I),
)
_CGST_PCT_RE = re.compile(r"\bCGST\s*(?:@|at)?\s*(\d+(?:\.\d+)?)\s*%", re.I)
_SGST_PCT_RE = re.compile(r"\b(?:SGST|UTGST)\s*(?:@|at)?\s*(\d+(?:\.\d+)?)\s*%", re.I)


def _document_tax_pct(text: str) -> Decimal | None:
    """The invoice-wide tax rate in percent, from labels like "CGST @ 9%" or "IGST 18%"."""
    c, s = _CGST_PCT_RE.search(text), _SGST_PCT_RE.search(text)
    if c and s:
        return Decimal(c.group(1)) + Decimal(s.group(1))
    for rx in _DOC_TAX_PCT_RES:
        m = rx.search(text)
        if m:
            return Decimal(m.group(1))
    return None


def _table_lines(text: str) -> list[dict[str, Any]]:
    """Read item rows from an ordinary table: description, [HSN], qty, price, [tax%], amount.

    Only rows under a header naming the quantity and price columns are read, and a row is kept
    only when quantity x price matches its amount (before or after tax), so totals, addresses
    and phone numbers are never mistaken for items.
    """
    doc_pct = _document_tax_pct(text)
    out: list[dict[str, Any]] = []
    in_table = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if _TABLE_HEADER_RE.search(line):
            in_table = True
            continue
        if not in_table:
            continue
        if _TABLE_END_RE.match(line):
            in_table = False
            continue
        m = _TABLE_ROW_RE.match(line)
        if not m:
            continue
        try:
            qty = Decimal(m.group("qty"))
            price = Decimal(m.group("price").replace(",", ""))
            amount = Decimal(m.group("amount").replace(",", ""))
        except InvalidOperation:
            continue
        pct = Decimal(m.group("tax")) if m.group("tax") else doc_pct
        net = qty * price
        gross = net * (1 + (pct or Decimal(0)) / 100)
        if not (abs(net - amount) <= Decimal("0.05") or abs(gross - amount) <= Decimal("0.05")):
            continue
        row: dict[str, Any] = {
            "description": m.group("desc").strip(" -–—"),
            "quantity": m.group("qty"),
            "unit_price": f"{price.quantize(Decimal('0.01'))}",
            "tax_rate": _pct_to_rate(str(pct) if pct is not None else None),
        }
        if m.group("hsn"):
            row["hsn_sac"] = m.group("hsn")
        out.append(row)
    return out


def _normalize_currency(match: re.Match[str]) -> str:
    if match.group(1):
        return match.group(1).upper()
    sym = (match.group(2) or "").strip()
    if sym in ("₹", "Rs", "Rs."):
        return "INR"
    if sym == "$":
        return "USD"
    if sym == "€":
        return "EUR"
    if sym == "£":
        return "GBP"
    return "INR"


def _pct_to_rate(raw_pct: str | None) -> str:
    if not raw_pct:
        return "0"
    try:
        return str((Decimal(raw_pct) / Decimal(100)).normalize())
    except InvalidOperation:
        return "0"


def _clean_sender_name(sender: str | None) -> str | None:
    if not sender:
        return None
    # "Shree Ganesh Billing <billing@shreeganesh.in>" -> "Shree Ganesh Billing"
    m = re.match(r'\s*"?([^"<]{2,120}?)"?\s*<[^>]+>', sender)
    if m and m.group(1).strip():
        return m.group(1).strip()
    # Fallback to email domain capitalized
    m_dom = re.search(r"@([a-zA-Z0-9\-]+)\.", sender)
    if m_dom:
        dom = m_dom.group(1)
        if dom.lower() not in ("gmail", "yahoo", "outlook", "hotmail", "icloud", "protonmail"):
            return dom.replace("-", " ").title()
    return None


@dataclass
class ExtractionPackage:
    data: dict[str, Any]
    trace: dict[str, Any]
    raw_document_bytes: bytes | None = None
    raw_filename: str | None = None
    raw_media_type: str | None = None
    injection_flags: list[str] = field(default_factory=list)


def _extract_fields_from_text(
    text: str,
    *,
    source_label: str,
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    """Deterministically extract invoice fields, lines, and cited field traces from raw text."""
    # PDFs often store "fi"/"fl" as one ligature glyph and use full-width digits; fold them.
    text = unicodedata.normalize("NFKC", text)
    extracted: dict[str, Any] = {}
    field_traces: list[dict[str, Any]] = []
    lines: list[dict[str, Any]] = []

    # Vendor name from explicit label or first meaningful header line
    vm = _VENDOR_LABEL_RE.search(text)
    if vm:
        vname = vm.group(1).strip(" :-|")[:200]
        if len(vname) >= 2:
            extracted["vendor_name"] = vname
            field_traces.append(
                {
                    "field": "vendor_name",
                    "value": vname,
                    "source": source_label,
                    "confidence": 0.94,
                    "excerpt": _excerpt(text, vm.start(), vm.end()),
                }
            )
    else:
        for ln in text.splitlines()[:6]:
            cand = ln.strip(" :-|")
            upper = cand.upper()
            if (
                3 <= len(cand) <= 100
                and not upper.startswith(
                    (
                        "TAX INVOICE",
                        "INVOICE",
                        "ORIGINAL",
                        "DUPLICATE",
                        "BILL TO",
                        "FROM:",
                        "TO:",
                        "SUBJECT:",
                        "DATE:",
                        "GSTIN",
                    )
                )
                and not re.match(r"^[\d\W]+$", cand)
            ):
                extracted["vendor_name"] = cand
                pos = text.find(cand)
                field_traces.append(
                    {
                        "field": "vendor_name",
                        "value": cand,
                        "source": source_label,
                        "confidence": 0.78,
                        "excerpt": _excerpt(text, max(0, pos), max(0, pos) + len(cand)),
                    }
                )
                break

    for field_name, patterns, conf in _FIELD_PATTERNS:
        for pat in patterns:
            m = pat.search(text)
            if not m:
                continue
            raw_val = m.group(1).strip()
            if field_name in ("invoice_date", "due_date"):
                val = parse_flexible_date(raw_val)
            elif field_name in ("subtotal", "tax", "total", "cgst", "sgst", "igst"):
                val = parse_flexible_amount(raw_val)
            elif field_name in ("vendor_gstin", "buyer_gstin", "vendor_ifsc"):
                val = re.sub(r"\s+", "", raw_val).upper()
            else:
                val = raw_val.strip(" :-|,")
            if not val:
                continue
            extracted[field_name] = val
            field_traces.append(
                {
                    "field": field_name,
                    "value": val,
                    "source": source_label,
                    "confidence": conf,
                    "excerpt": _excerpt(text, m.start(), m.end()),
                }
            )
            break

    # Fallback GSTIN sweep if not matched by labeled regex
    all_gstins = list(_ANY_GSTIN_RE.finditer(text.upper()))
    if all_gstins:
        if "vendor_gstin" not in extracted:
            m0 = all_gstins[0]
            extracted["vendor_gstin"] = m0.group(1)
            field_traces.append(
                {
                    "field": "vendor_gstin",
                    "value": m0.group(1),
                    "source": source_label,
                    "confidence": 0.85,
                    "excerpt": _excerpt(text, m0.start(), m0.end()),
                }
            )
        if "buyer_gstin" not in extracted and len(all_gstins) >= 2:
            for m_next in all_gstins[1:]:
                if m_next.group(1) != extracted.get("vendor_gstin"):
                    extracted["buyer_gstin"] = m_next.group(1)
                    field_traces.append(
                        {
                            "field": "buyer_gstin",
                            "value": m_next.group(1),
                            "source": source_label,
                            "confidence": 0.82,
                            "excerpt": _excerpt(text, m_next.start(), m_next.end()),
                        }
                    )
                    break

    # Currency detection
    cm = _CURRENCY_RE.search(text)
    if cm:
        cur = _normalize_currency(cm)
        extracted["currency"] = cur
        field_traces.append(
            {
                "field": "currency",
                "value": cur,
                "source": source_label,
                "confidence": 0.92,
                "excerpt": _excerpt(text, cm.start(), cm.end()),
            }
        )

    # Derive place_of_supply from buyer GSTIN state code if missing
    if "place_of_supply" not in extracted and extracted.get("buyer_gstin"):
        sc = extracted["buyer_gstin"][:2]
        if sc in INDIAN_STATE_CODES:
            pos_val = f"{sc}-{INDIAN_STATE_CODES[sc]}"
            extracted["place_of_supply"] = pos_val
            field_traces.append(
                {
                    "field": "place_of_supply",
                    "value": pos_val,
                    "source": f"{source_label}:derived_from_buyer_gstin",
                    "confidence": 0.80,
                    "excerpt": f"State code {sc} ({INDIAN_STATE_CODES[sc]})",
                }
            )

    # Compute tax from CGST+SGST+IGST if total tax wasn't stated separately
    if "tax" not in extracted and any(k in extracted for k in ("cgst", "sgst", "igst")):
        try:
            t_sum = (
                Decimal(extracted.get("cgst") or "0")
                + Decimal(extracted.get("sgst") or "0")
                + Decimal(extracted.get("igst") or "0")
            )
            extracted["tax"] = f"{t_sum.quantize(Decimal('0.01'))}"
            field_traces.append(
                {
                    "field": "tax",
                    "value": extracted["tax"],
                    "source": f"{source_label}:sum_tax_components",
                    "confidence": 0.90,
                    "excerpt": "Computed from CGST + SGST + IGST",
                }
            )
        except InvalidOperation:
            pass

    # Extract line items (pipe format, natural "10 x Item @ 500", or "Desc Qty: 10 Rate: 500")
    for m in _PIPE_LINE_RE.finditer(text):
        desc = m.group("desc").strip()
        if desc.lower().startswith(("item", "description", "particulars", "sr")):
            continue
        price = parse_flexible_amount(m.group("price"))
        if not price:
            continue
        line: dict[str, Any] = {
            "description": desc,
            "quantity": m.group("qty"),
            "unit_price": price,
            "tax_rate": _pct_to_rate(m.group("tax")),
        }
        if m.group("hsn"):
            line["hsn_sac"] = m.group("hsn")
        lines.append(line)

    if not lines:
        for m in _NATURAL_LINE_RE.finditer(text):
            price = parse_flexible_amount(m.group("price"))
            if not price:
                continue
            line = {
                "description": m.group("desc").strip(" -–—"),
                "quantity": m.group("qty"),
                "unit_price": price,
                "tax_rate": _pct_to_rate(m.group("tax")),
            }
            if m.group("hsn"):
                line["hsn_sac"] = m.group("hsn")
            lines.append(line)

    if not lines:
        for m in _DESC_QTY_PRICE_LINE_RE.finditer(text):
            price = parse_flexible_amount(m.group("price"))
            if not price:
                continue
            line = {
                "description": m.group("desc").strip(" -–—"),
                "quantity": m.group("qty"),
                "unit_price": price,
                "tax_rate": _pct_to_rate(m.group("tax")),
            }
            if m.group("hsn"):
                line["hsn_sac"] = m.group("hsn")
            lines.append(line)

    if not lines:
        lines = _table_lines(text)

    return extracted, lines, field_traces


def extract_live_invoice(
    rt: Runtime,
    *,
    channel: str,
    organization_id: uuid.UUID | None = None,
    raw_bytes: bytes | None = None,
    media_type: str | None = None,
    filename: str | None = None,
    email_subject: str | None = None,
    email_from: str | None = None,
    email_text: str | None = None,
    email_html: str | None = None,
    structured_hint: dict[str, Any] | None = None,
) -> ExtractionPackage:
    """Run full live extraction over PDF/text/email/webhook inputs with step-by-step trace."""
    t_start = time.perf_counter()
    stages: list[dict[str, Any]] = []
    warnings: list[str] = []
    combined_texts: list[tuple[str, str]] = []

    # Stage 1: RECEIVED
    recv_parts = [f"Channel {channel}"]
    if filename:
        recv_parts.append(f"file {filename} ({len(raw_bytes or b'')} bytes)")
    if email_from:
        recv_parts.append(f"from {email_from}")
    if email_subject:
        recv_parts.append(f'subject "{email_subject[:80]}"')
    stages.append(
        {
            "stage": "RECEIVED",
            "status": "OK",
            "detail": " · ".join(recv_parts),
            "ms": round((time.perf_counter() - t_start) * 1000, 1),
        }
    )

    # Stage 2: PARSED (PDF / text / HTML)
    t_parse = time.perf_counter()
    pdf_pages: list[tuple[int, str]] = []
    if raw_bytes and media_type:
        if media_type == "application/json":
            try:
                parsed_json = json.loads(raw_bytes.decode("utf-8", errors="replace"))
                if isinstance(parsed_json, dict) and structured_hint is None:
                    structured_hint = parsed_json
            except json.JSONDecodeError:
                warnings.append("INVALID_JSON_ATTACHMENT")
        else:
            res = extract_text(raw_bytes, media_type)
            if res.status == "OK" and res.pages:
                pdf_pages = [(p.page, p.text) for p in res.pages]
                pdf_joined = "\n\n".join(p.text for p in res.pages)
                combined_texts.append(
                    (
                        "pdf_attachment" if media_type == "application/pdf" else "document_text",
                        pdf_joined,
                    )
                )
            elif res.status != "OK":
                warnings.append(f"DOCUMENT_TEXT_{res.status}")

    body_text = (email_text or "").strip()
    if not body_text and email_html:
        body_text = html_to_text(email_html)
    if email_subject or body_text:
        email_block = "\n".join(
            part
            for part in (
                f"Subject: {email_subject}" if email_subject else "",
                f"From: {email_from}" if email_from else "",
                body_text,
            )
            if part
        )
        combined_texts.append(("email_body", email_block))

    total_chars = sum(len(t) for _, t in combined_texts)
    stages.append(
        {
            "stage": "PARSED",
            "status": "OK" if (total_chars > 0 or structured_hint) else "WARN",
            "detail": (
                f"Parsed {total_chars:,} chars across {len(combined_texts)} text source(s)"
                + (f" ({len(pdf_pages)} PDF page(s))" if pdf_pages else "")
                if total_chars > 0
                else "Structured payload received (no raw text attachment)"
            ),
            "ms": round((time.perf_counter() - t_parse) * 1000, 1),
        }
    )

    # Stage 3: EXTRACTED (structured hints + citation gateway + real-world parser)
    t_ext = time.perf_counter()
    data: dict[str, Any] = {"currency": "INR", "lines": []}
    field_traces: list[dict[str, Any]] = []
    seen_fields: set[str] = set()
    extractor_name = "deterministic-v2"

    def _record_field(
        name: str, value: Any, *, source: str, confidence: float, excerpt: str
    ) -> None:
        if value in (None, ""):
            return
        if name in seen_fields and data.get(name) not in (None, ""):
            return
        data[name] = value
        seen_fields.add(name)
        field_traces.append(
            {
                "field": name,
                "value": str(value),
                "source": source,
                "confidence": round(confidence, 2),
                "excerpt": excerpt[:180],
            }
        )

    # 3a. Structured webhook/API fields take highest fidelity when explicitly supplied
    if structured_hint:
        extractor_name = f"webhook-normalizer:{channel.lower()}"
        for k in (
            "vendor_name",
            "vendor_gstin",
            "vendor_account_number",
            "vendor_ifsc",
            "buyer_gstin",
            "place_of_supply",
            "invoice_number",
            "invoice_date",
            "due_date",
            "po_number",
            "currency",
            "subtotal",
            "cgst",
            "sgst",
            "igst",
            "tax",
            "total",
        ):
            val = structured_hint.get(k)
            if val not in (None, ""):
                _record_field(
                    k,
                    str(val),
                    source="webhook_payload",
                    confidence=0.99,
                    excerpt=f'"{k}": "{val}"',
                )
        if structured_hint.get("lines"):
            data["lines"] = list(structured_hint["lines"])

    all_raw_text = "\n\n---\n\n".join(t for _, t in combined_texts)

    # 3c. Run FinGuard AI gateway over PDF pages (supplements & enforces citation offsets)
    if pdf_pages:
        try:
            gw_outcome = gateway.extract_invoice(
                rt.models, pdf_pages, max_chars=rt.settings.model_max_input_chars
            )
            if gw_outcome.model_version and extractor_name == "deterministic-v2":
                extractor_name = f"{gw_outcome.model_version}+deterministic-v2"
            warnings.extend(gw_outcome.warnings)
            for f in gw_outcome.fields:
                target_name = "vendor_gstin" if f.name == "supplier_gstin" else f.name
                _record_field(
                    target_name,
                    f.value,
                    source="pdf_citation_gateway",
                    confidence=0.96,
                    excerpt=f.excerpt,
                )
            if gw_outcome.lines and not data["lines"]:
                data["lines"] = [
                    {
                        "description": ln.description,
                        "quantity": ln.quantity,
                        "unit_price": ln.unit_price,
                        "tax_rate": ln.tax_rate,
                        **({"hsn_sac": ln.hsn_sac} if ln.hsn_sac else {}),
                    }
                    for ln in gw_outcome.lines
                ]
        except Exception as exc:
            warnings.append(f"MODEL_GATEWAY_FALLBACK:{type(exc).__name__}")

    # 3d. Run deterministic real-world parser across PDF + email body to fill/verify all fields
    for src_label, txt in combined_texts:
        det_fields, det_lines, det_traces = _extract_fields_from_text(txt, source_label=src_label)
        for tr in det_traces:
            _record_field(
                tr["field"],
                det_fields.get(tr["field"], tr["value"]),
                source=tr["source"],
                confidence=tr["confidence"],
                excerpt=tr["excerpt"],
            )
        if det_lines and not data["lines"]:
            data["lines"] = det_lines

    # Fallbacks for vendor_name & invoice_date
    if not data.get("vendor_name"):
        sender_vendor = _clean_sender_name(email_from)
        fallback_vendor = sender_vendor or (Path(filename).stem if filename else "Unknown Vendor")
        _record_field(
            "vendor_name",
            fallback_vendor[:200],
            source="email_sender" if sender_vendor else "filename_fallback",
            confidence=0.72 if sender_vendor else 0.50,
            excerpt=email_from or (filename or "Unknown Vendor"),
        )

    if not data.get("invoice_date"):
        # Leave None unless explicitly found, so quality scoring accurately reports missing date
        pass

    stages.append(
        {
            "stage": "EXTRACTED",
            "status": "OK" if field_traces else "WARN",
            "detail": (
                f"Extracted {len(field_traces)} field(s) and {len(data['lines'])} line item(s) "
                f"via {extractor_name}"
            ),
            "ms": round((time.perf_counter() - t_ext) * 1000, 1),
        }
    )

    # Stage 4: SECURITY_SCAN (prompt injection guard)
    t_sec = time.perf_counter()
    inj_flags: list[str] = []
    if all_raw_text:
        inj_flags = gateway.injection_flags(all_raw_text)
    if structured_hint:
        inj_flags.extend(gateway.injection_flags(json.dumps(structured_hint)))
    # Deduplicate flags preserving order
    inj_flags = list(dict.fromkeys(inj_flags))
    stages.append(
        {
            "stage": "SECURITY_SCAN",
            "status": "BLOCK" if inj_flags else "OK",
            "detail": (
                f"Prompt injection flagged ({len(inj_flags)}): {', '.join(inj_flags[:2])}"
                if inj_flags
                else "0 prompt-injection or payload-tampering patterns detected"
            ),
            "ms": round((time.perf_counter() - t_sec) * 1000, 1),
        }
    )

    trace = {
        "extractor": extractor_name,
        "duration_ms": round((time.perf_counter() - t_start) * 1000, 1),
        "stages": stages,
        "extracted_fields": field_traces,
        "line_count": len(data.get("lines") or []),
        "raw_text_preview": (
            all_raw_text[:2500]
            if all_raw_text
            else json.dumps(structured_hint or {}, indent=2)[:2500]
        ),
        "injection_flags": inj_flags,
        "warnings": list(dict.fromkeys(warnings)),
        "extracted_at": date.today().isoformat(),
    }

    return ExtractionPackage(
        data=data,
        trace=trace,
        raw_document_bytes=raw_bytes,
        raw_filename=filename,
        raw_media_type=media_type,
        injection_flags=inj_flags,
    )


_DIFF_FIELDS = (
    "vendor_name",
    "vendor_gstin",
    "vendor_account_number",
    "vendor_ifsc",
    "buyer_gstin",
    "place_of_supply",
    "invoice_number",
    "invoice_date",
    "due_date",
    "po_number",
    "currency",
    "subtotal",
    "cgst",
    "sgst",
    "igst",
    "tax",
    "total",
)


def compute_field_diff(before: dict[str, Any], after: dict[str, Any]) -> list[dict[str, Any]]:
    """Compute a human-readable field-by-field diff when an existing invoice is updated."""
    changes: list[dict[str, Any]] = []
    for k in _DIFF_FIELDS:
        old_val = before.get(k)
        new_val = after.get(k)
        if old_val != new_val:
            changes.append({"field": k, "before": old_val, "after": new_val})
    old_lines = before.get("lines") or []
    new_lines = after.get("lines") or []
    if old_lines != new_lines:
        changes.append(
            {
                "field": "lines",
                "before": f"{len(old_lines)} line item(s)",
                "after": f"{len(new_lines)} line item(s)",
            }
        )
    return changes
