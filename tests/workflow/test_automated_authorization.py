"""Tests confirming human approvers are removed and replaced by reliable automated authorization."""

from __future__ import annotations

from backend.actions.templates import PAYMENT_PREFLIGHT
from backend.worker import run_once
from tests.support import (
    auto_approved_proposal,
    case_detail,
    make_invoice,
    make_vendor,
    propose,
    reviewed_case,
    run_jobs,
)


def test_human_approval_endpoints_are_completely_removed(world):
    op = world.acme_as("operator")
    assert op.get("/v1/approval-requests").status_code == 404
    assert (
        op.post(
            "/v1/approval-requests", json={"proposal_id": "00000000-0000-0000-0000-000000000000"}
        ).status_code
        == 404
    )


def test_end_to_end_full_automation_without_any_human_approver(world, runtime):
    """Submitting a clean invoice with auto_evaluate drives it automatically to ACCEPTED payout."""
    vendor_id, _ = make_vendor(world)
    created = world.acme_as("operator").post(
        "/v1/invoices",
        json={
            "vendor_id": vendor_id,
            "auto_evaluate": True,
            "fields": {
                "invoice_number": "AUTO-2026-001",
                "invoice_date": "2026-10-01",
                "due_date": "2026-10-31",
                "currency": "INR",
                "subtotal": "5000.00",
                "cgst": "450.00",
                "sgst": "450.00",
                "tax": "900.00",
                "total": "5900.00",
                "supplier_gstin": "27AABCS1429B1ZU",
                "buyer_gstin": "27AAACA1234E1ZC",
                "po_number": "PO-AUTO-1",
            },
            "lines": [
                {
                    "description": "Stainless steel industrial bolts",
                    "hsn_sac": "731815",
                    "quantity": "10",
                    "unit_price": "500.00",
                    "tax_rate": "0.18",
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    case_id = created.json()["case_id"]

    # One worker drain evaluates -> proposes -> preflights -> AUTO_APPROVED -> reserves -> ACCEPTED.
    run_once(runtime)
    detail = case_detail(world, case_id)
    assert detail["evaluation"]["outcome"] == "PASS"
    assert detail["quality"]["tier"] in ("EXCELLENT", "GOOD")
    assert detail["gst"]["status"] == "VERIFIED"
    assert len(detail["proposals"]) == 1
    assert detail["proposals"][0]["state"] == "INTENT_CREATED"
    assert detail["proposals"][0]["auto_authorized_at"] is not None
    assert len(detail["intents"]) == 1
    assert detail["intents"][0]["execution"]["state"] == "ACCEPTED"
    assert detail["intents"][0]["authorization"]["mode"] == "AUTOMATED_POLICY"
    assert detail["case"]["status"] == "ACTION_PENDING"


def test_gst_failure_blocks_automated_payment(world, runtime):
    """Invalid GSTIN checksum or wrong tax split blocks automatic payment authorization."""
    vendor_id, _ = make_vendor(world, name="Bad GST Vendor", tax_id="27AABCS1429B1Z9")
    created = make_invoice(
        world,
        vendor_id,
        number="BAD-GST-1",
        supplier_gstin="27AABCS1429B1Z9",
        subtotal="5000.00",
        tax="900.00",
        total="5900.00",
    )
    world.acme_as("operator").post(
        f"/v1/cases/{created['case_id']}/evaluations",
        json={"expected_revision": created["revision"]},
    )
    run_once(runtime)
    detail = case_detail(world, created["case_id"])
    assert detail["evaluation"]["outcome"] == "BLOCK"
    assert detail["gst"]["status"] == "FAILED"
    assert detail["proposals"] == []
    assert detail["intents"] == []


def test_automation_cap_blocks_excessive_single_payment(world, runtime):
    """Policy automation.max_auto_amount_minor reliably caps automated payout amounts."""
    author, publisher = world.acme_as("author"), world.acme_as("publisher")
    doc = {
        **PAYMENT_PREFLIGHT,
        "automation": {
            "enabled": True,
            "auto_propose_on_pass": False,
            "auto_execute_on_preflight_pass": True,
            "max_auto_amount_minor": 500_000,  # INR 5,000.00 cap
        },
    }
    pid = author.post("/v1/policies", json={"document": doc}).json()["id"]
    author.post(f"/v1/policies/{pid}/validate")
    assert (
        publisher.post(f"/v1/policies/{pid}/publish", json={"reason": "Set cap"}).status_code == 201
    )
    run_once(runtime)

    detail = reviewed_case(world, runtime)  # INR 5,900.00 > 5,000.00 cap
    proposal = propose(world, runtime, detail)
    assert proposal["state"] == "BLOCKED"
    assert "cap" in (proposal["state_reason"] or "").lower()


def test_new_payment_policy_invalidates_auto_approved_proposal(world, runtime):
    detail, proposal = auto_approved_proposal(world, runtime)
    author, publisher = world.acme_as("author"), world.acme_as("publisher")
    doc = {
        **PAYMENT_PREFLIGHT,
        "spend_limits": [{"currency": "INR", "window": "DAY", "limit_minor": 100_000_000}],
    }
    doc["scenarios"] = [s for s in doc["scenarios"] if s["name"] != "over limit blocks"]
    pid = author.post("/v1/policies", json={"document": doc}).json()["id"]
    author.post(f"/v1/policies/{pid}/validate")
    assert (
        publisher.post(f"/v1/policies/{pid}/publish", json={"reason": "Tighten limit"}).status_code
        == 201
    )
    run_jobs(runtime, "event:actions-policy-rollout")

    refreshed = world.acme_as("operator").get(f"/v1/action-proposals/{proposal['id']}").json()
    assert refreshed["state"] == "STALE"
    assert case_detail(world, detail["case"]["id"])["case"]["status"] == "IN_REVIEW"
