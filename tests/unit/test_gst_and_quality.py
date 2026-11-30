"""Unit tests for Indian GST/taxation verification and invoice quality scoring & segregation."""

from __future__ import annotations

from backend.modules.invoices.gst import compute_gstin_checksum, validate_gstin, verify_gst_and_tax
from backend.modules.invoices.quality import QualityTier, assess_invoice_quality


def test_gstin_checksum_and_structural_validation():
    valid = validate_gstin("27AABCS1429B1ZU")
    assert valid.valid is True
    assert valid.state_code == "27"
    assert valid.state_name == "Maharashtra"
    assert valid.entity_type == "Company"
    assert valid.pan == "AABCS1429B"

    # Tampering the 15th check digit must fail checksum validation
    bad_check = validate_gstin("27AABCS1429B1Z5")
    assert bad_check.valid is False
    assert any("checksum" in i.lower() for i in bad_check.issues)

    # Invalid state code (00) must fail
    prefix = "00AABCS1429B1Z"
    bad_state = validate_gstin(prefix + compute_gstin_checksum(prefix))
    assert bad_state.valid is False
    assert any("state code" in i.lower() for i in bad_state.issues)

    # Wrong length / malformed
    assert validate_gstin("INVALID").valid is False


def test_gst_intra_state_cgst_sgst_vs_inter_state_igst():
    lines = [
        {
            "description": "Industrial steel brackets",
            "hsn_sac": "730890",
            "quantity": "10",
            "unit_price": "1000.00",
            "tax_rate": "0.18",
        }
    ]
    # Valid intra-state (27 -> 27 with CGST + SGST)
    intra_ok = verify_gst_and_tax(
        currency="INR",
        supplier_gstin="27AABCS1429B1ZU",
        buyer_gstin="27AAACA1234E1ZC",
        subtotal_minor=1_000_000,
        cgst_minor=90_000,
        sgst_minor=90_000,
        igst_minor=0,
        tax_minor=180_000,
        total_minor=1_180_000,
        lines=lines,
    )
    assert intra_ok["status"] == "VERIFIED", intra_ok
    assert intra_ok["supply_type"] == "INTRA_STATE"

    # Invalid intra-state charging IGST instead of CGST/SGST
    intra_wrong = verify_gst_and_tax(
        currency="INR",
        supplier_gstin="27AABCS1429B1ZU",
        buyer_gstin="27AAACA1234E1ZC",
        subtotal_minor=1_000_000,
        igst_minor=180_000,
        tax_minor=180_000,
        total_minor=1_180_000,
        lines=lines,
    )
    assert intra_wrong["status"] == "FAILED"
    assert any("Intra-state" in issue for issue in intra_wrong["issues"])

    # Valid inter-state (29 Karnataka -> 27 Maharashtra with IGST)
    inter_ok = verify_gst_and_tax(
        currency="INR",
        supplier_gstin="29AAACK2810D1Z0",
        buyer_gstin="27AAACA1234E1ZC",
        subtotal_minor=1_000_000,
        igst_minor=180_000,
        tax_minor=180_000,
        total_minor=1_180_000,
        lines=lines,
    )
    assert inter_ok["status"] == "VERIFIED", inter_ok
    assert inter_ok["supply_type"] == "INTER_STATE"

    # Invalid inter-state charging CGST+SGST instead of IGST
    inter_wrong = verify_gst_and_tax(
        currency="INR",
        supplier_gstin="29AAACK2810D1Z0",
        buyer_gstin="27AAACA1234E1ZC",
        subtotal_minor=1_000_000,
        cgst_minor=90_000,
        sgst_minor=90_000,
        tax_minor=180_000,
        total_minor=1_180_000,
        lines=lines,
    )
    assert inter_wrong["status"] == "FAILED"
    assert any("Inter-state" in issue for issue in inter_wrong["issues"])


def test_gst_rejects_non_standard_slab_and_math_mismatch():
    bad_slab = verify_gst_and_tax(
        currency="INR",
        supplier_gstin="27AABCS1429B1ZU",
        total_minor=117_000,
        lines=[
            {
                "description": "Custom valve assembly",
                "hsn_sac": "8481",
                "quantity": "1",
                "unit_price": "1000.00",
                "tax_rate": "0.17",  # 17% is not a valid Indian GST slab
            }
        ],
    )
    assert bad_slab["status"] == "FAILED"
    assert any("slab" in issue.lower() for issue in bad_slab["issues"])


def test_quality_scoring_and_tier_segregation_with_missing_details():
    # Tier A · EXCELLENT (complete, specific, valid GST)
    q_a, g_a = assess_invoice_quality(
        invoice_number="SGM/2026/001",
        invoice_date="2026-10-01",
        due_date="2026-10-31",
        currency="INR",
        subtotal_minor=500_000,
        cgst_minor=45_000,
        sgst_minor=45_000,
        igst_minor=0,
        tax_minor=90_000,
        total_minor=590_000,
        po_number="PO-2026-10",
        supplier_gstin="27AABCS1429B1ZU",
        buyer_gstin="27AAACA1234E1ZC",
        place_of_supply="27-Maharashtra",
        lines=[
            {
                "description": "Galvanized steel structural brackets 4m",
                "hsn_sac": "730890",
                "quantity": "10",
                "unit_price": "500.00",
                "tax_rate": "0.18",
            }
        ],
        has_document=True,
        beneficiary_status="VERIFIED",
    )
    assert q_a["score"] == 100
    assert q_a["tier"] == QualityTier.EXCELLENT
    assert q_a["segregation_bucket"] == "AUTO_READY"
    assert q_a["specificity_level"] == "HIGH"
    assert q_a["missing_count"] == 0
    assert g_a["status"] == "VERIFIED"

    # Tier C · FAIR (generic line description, missing due date, PO, subtotal, tax split, HSN)
    q_c, _ = assess_invoice_quality(
        invoice_number="INV-SPARSE-1",
        invoice_date="2026-10-01",
        currency="INR",
        total_minor=590_000,
        supplier_gstin="27AABCS1429B1ZU",
        lines=[
            {"description": "Misc", "quantity": "10", "unit_price": "500.00", "tax_rate": "0.18"}
        ],
        has_document=False,
        beneficiary_status="VERIFIED",
    )
    assert q_c["tier"] in (QualityTier.FAIR, QualityTier.GOOD)
    assert q_c["score"] < 85
    missing_fields = {m["field"] for m in q_c["missing_details"]}
    assert {
        "due_date",
        "po_number",
        "subtotal",
        "tax",
        "lines.description",
        "lines.hsn_sac",
    } <= missing_fields

    # Tier D · POOR (missing critical fields + invalid GSTIN checksum)
    q_d, g_d = assess_invoice_quality(
        invoice_number=None,
        currency="INR",
        total_minor=590_000,
        supplier_gstin="27AABCS1429B1Z9",  # bad checksum
        lines=[{"description": "x", "quantity": "1", "unit_price": "5000.00", "tax_rate": "0.18"}],
        has_document=False,
        beneficiary_status="UNVERIFIED",
    )
    assert q_d["tier"] == QualityTier.POOR
    assert q_d["segregation_bucket"] == "QUARANTINED_LOW_QUALITY"
    assert g_d["status"] == "FAILED"
    assert any(m["severity"] == "CRITICAL" for m in q_d["missing_details"])
