"""Reading invoice details from the text of real-world PDF layouts.

Each sample is the text the PDF reader returns for a common invoice layout:
an Indian GST tax invoice with a bordered item table, a US-style invoice, a
payment receipt and an inter-state IGST invoice. Item tables have no pipes, so
rows must be read column by column and checked against their own amounts.
"""

from __future__ import annotations

import pytest

from backend.intake.extractor import _extract_fields_from_text

GST_TABLE = """Narmada Precision Tools Pvt Ltd
Plot 14, MIDC Bhosari, Pune, Maharashtra 411026
GSTIN: 27AABCS1429B1ZU   PAN: AABCS1429B
TAX INVOICE
Invoice No.: NPT/24-25/0412 Invoice Date: 12-Dec-2026
Buyer: Acme Distributors Pvt Ltd
Buyer GSTIN: 27AAACA1234E1ZC
Place of Supply: 27-Maharashtra
PO No.: PO-2026-1188
Due Date: 11-Jan-2027
# Description HSN Qty Rate Amount
1 Carbide end mills 10mm 820730 20 850.00 17,000.00
2 Tool holder BT40 846693 4 2,000.00 8,000.00
Taxable Value ₹ 25,000.00
CGST @ 9% ₹ 2,250.00
SGST @ 9% ₹ 2,250.00
Grand Total ₹ 29,500.00
Amount in words: Rupees Twenty Nine Thousand Five Hundred Only
Bank details: HDFC Bank, Bhosari Branch · A/c No.: 50200012345678 · IFSC: HDFC0001234
"""

US_STYLE = """Brightline Oﬃce Supply LLC
48 Market St, Portland, OR 97204
INVOICE #1047
Date: Nov 16, 2026
Due Date: Dec 16, 2026
Bill To: Harbor Lane Supply Co., 220 Pier Avenue, Seattle WA
Item Qty Unit Price Amount
Ergonomic oﬃce chair 6 $249.00 $1,494.00
Standing desk frame 3 $410.00 $1,230.00
Subtotal: $2,724.00
Sales Tax (8%): $217.92
Total Due: $2,941.92
Pay by ACH · Account Number: 004417889201 · Routing 121000248
"""

RECEIPT = """Kaveri Express Logistics Pvt Ltd
GSTIN 29AACCK7712M1ZP
Payment Receipt
Receipt #: KEL-RC-88213
Date: 10 December 2026
Received from Acme Distributors for freight Mumbai to Bengaluru (2 trips).
Service SAC Qty Rate Amount
Road freight FTL 20ft 996511 2 6,500.00 13,000.00
IGST @ 12%: ₹1,560.00
Amount paid: ₹14,560.00
"""

IGST_BLOCKS = """Apex Precision Components Pvt Ltd
Ambattur Industrial Estate, Chennai 600058
Supplier GSTIN: 33AADCA5521K1Z2
Invoice Number: APC/2026/0931
Invoice Date: 2026-12-05
Payment Due: 2027-01-04
Bill To: Acme Distributors Pvt Ltd (GSTIN 27AAACA1234E1ZC)
Description HSN Qty Unit Price IGST % Total
Hydraulic cylinder seals 401693 100 120.00 18% 14,160.00
Precision bushings 848210 50 90.00 18% 5,310.00
Subtotal: 16,500.00
IGST 18%: 2,970.00
Total Amount (INR): 19,470.00
Bank Name: ICICI Bank
Account No: 000405012345
IFSC Code: ICIC0000004
"""


def _read(text: str) -> tuple[dict, list]:
    fields, lines, _ = _extract_fields_from_text(text, source_label="pdf_attachment")
    return fields, lines


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            GST_TABLE,
            {
                "vendor_name": "Narmada Precision Tools Pvt Ltd",
                "invoice_number": "NPT/24-25/0412",
                "invoice_date": "2026-12-12",
                "due_date": "2027-01-11",
                "po_number": "PO-2026-1188",
                "vendor_gstin": "27AABCS1429B1ZU",
                "buyer_gstin": "27AAACA1234E1ZC",
                "currency": "INR",
                "total": "29500.00",
                "vendor_account_number": "50200012345678",
                "vendor_ifsc": "HDFC0001234",
            },
        ),
        (
            US_STYLE,
            {
                "vendor_name": "Brightline Office Supply LLC",
                "invoice_number": "1047",
                "invoice_date": "2026-11-16",
                "due_date": "2026-12-16",
                "currency": "USD",
                "total": "2941.92",
                "vendor_account_number": "004417889201",
            },
        ),
        (
            RECEIPT,
            {
                "vendor_name": "Kaveri Express Logistics Pvt Ltd",
                "invoice_number": "KEL-RC-88213",
                "invoice_date": "2026-12-10",
                "currency": "INR",
                "total": "14560.00",
            },
        ),
        (
            IGST_BLOCKS,
            {
                "invoice_number": "APC/2026/0931",
                "due_date": "2027-01-04",
                "vendor_gstin": "33AADCA5521K1Z2",
                "buyer_gstin": "27AAACA1234E1ZC",
                "total": "19470.00",
                "vendor_ifsc": "ICIC0000004",
                "vendor_account_number": "000405012345",
            },
        ),
    ],
    ids=["gst-table", "us-style", "receipt", "igst-blocks"],
)
def test_fields_from_common_invoice_layouts(text, expected):
    fields, _ = _read(text)
    for name, value in expected.items():
        got = fields.get(name)
        if name == "total":
            got = f"{float(got):.2f}" if got else got
        assert got == value, f"{name}: got {got!r}"


def test_item_rows_are_read_from_tables_without_pipes():
    _, lines = _read(GST_TABLE)
    assert [(ln["description"], ln["quantity"], ln["unit_price"]) for ln in lines] == [
        ("Carbide end mills 10mm", "20", "850.00"),
        ("Tool holder BT40", "4", "2000.00"),
    ]
    assert [ln["hsn_sac"] for ln in lines] == ["820730", "846693"]
    # No per-row tax column: CGST 9% + SGST 9% applies to every row.
    assert {ln["tax_rate"] for ln in lines} == {"0.18"}


def test_row_tax_column_and_document_tax_rate():
    _, igst = _read(IGST_BLOCKS)
    assert [ln["tax_rate"] for ln in igst] == ["0.18", "0.18"]
    _, us = _read(US_STYLE)
    assert [ln["description"] for ln in us] == ["Ergonomic office chair", "Standing desk frame"]
    assert {ln["tax_rate"] for ln in us} == {"0.08"}
    _, receipt = _read(RECEIPT)
    assert receipt == [
        {
            "description": "Road freight FTL 20ft",
            "quantity": "2",
            "unit_price": "6500.00",
            "tax_rate": "0.12",
            "hsn_sac": "996511",
        }
    ]


def test_rows_whose_numbers_do_not_add_up_are_ignored():
    text = (
        "Item Qty Unit Price Amount\n"
        "Phone +91 98200 12345 12 100.00 999.00\n"
        "Widget 2 50.00 100.00\n"
        "Total: 100.00\n"
    )
    _, lines = _read(text)
    assert [ln["description"] for ln in lines] == ["Widget"]


def test_numbers_outside_an_item_table_are_never_rows():
    text = "Acme Corp\nInvoice No: A-1\nOrder 12 300.00 3,600.00\nTotal: 3,600.00\n"
    _, lines = _read(text)
    assert lines == []


def test_bank_details_view_masks_the_account_and_fingerprints_changes():
    from types import SimpleNamespace

    from backend.intake.service import _bank_details_view

    first = _bank_details_view(
        SimpleNamespace(vendor_account_number="5020 0012 345678", vendor_ifsc="hdfc0001234")
    )
    assert first["vendor_account_masked"] == "•••• 5678"
    assert first["vendor_bank_name"] == "HDFC Bank"
    assert "50200012345678" not in str(first)
    same = _bank_details_view(
        SimpleNamespace(vendor_account_number="50200012345678", vendor_ifsc="HDFC0001234")
    )
    changed = _bank_details_view(
        SimpleNamespace(vendor_account_number="50200099998888", vendor_ifsc="HDFC0001234")
    )
    assert first["vendor_account_ref"] == same["vendor_account_ref"]
    assert first["vendor_account_ref"] != changed["vendor_account_ref"]
    empty = _bank_details_view(SimpleNamespace(vendor_account_number=None, vendor_ifsc=None))
    assert empty == {
        "vendor_account_masked": None,
        "vendor_bank_name": None,
        "vendor_account_ref": None,
    }
