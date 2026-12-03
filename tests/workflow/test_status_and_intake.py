"""End-to-end tests for universal invoice status visibility and the separated intake DB pipeline."""

from __future__ import annotations

import json
from pathlib import Path

from backend.fixtures.pdf import invoice_pdf
from backend.intake import collector
from backend.intake import service as intake_service
from backend.worker import run_once
from tests.support import (
    VALID_BUYER_GSTIN,
    VALID_SUPPLIER_GSTIN,
    case_detail,
    make_invoice,
    make_vendor,
)


def test_invoice_status_visible_to_all_roles_and_tenant_isolated(world, runtime):
    """Operators, users, managers, admins, auditors, authors & publishers see live statuses."""
    vendor_id, _ = make_vendor(world)
    make_invoice(world, vendor_id, number="VIS-2026-01")

    for persona in ("operator", "manager", "user", "admin", "auditor", "author", "publisher"):
        resp = world.acme_as(persona).get("/v1/invoices/status")
        assert resp.status_code == 200, (persona, resp.text)
        body = resp.json()
        assert body["summary"]["total"] == 1
        assert body["items"][0]["invoice_number"] == "VIS-2026-01"
        assert "quality_score" in body["items"][0]
        assert "gst_status" in body["items"][0]

        q_resp = world.acme_as(persona).get("/v1/invoices/quality-segregation")
        assert q_resp.status_code == 200, (persona, q_resp.text)
        assert q_resp.json()["total"] == 1

    # Strict multi-tenant isolation: Globex users & managers see zero Acme invoices.
    for persona in ("operator", "manager", "user"):
        globex = world.globex_as(persona).get("/v1/invoices/status").json()
        assert globex["summary"]["total"] == 0
        assert globex["items"] == []


def test_separated_intake_db_collect_update_allow_and_process(world, runtime):
    """Invoices collect & update in a separate DB, stay isolated until allowed, then process."""
    # Confirm physical separation between core DB and intake DB
    assert runtime.intake_db.url != runtime.db.url

    intake_service.ensure_default_sources(runtime, world.acme, "acme")
    op = world.acme_as("operator")
    mgr = world.acme_as("manager")
    usr = world.acme_as("user")

    # 1. Watch folder collects a JSON invoice and a PDF invoice automatically into separated DB
    watch_dir = Path(runtime.settings.intake_watch_root) / "acme"
    watch_dir.mkdir(parents=True, exist_ok=True)
    json_path = watch_dir / "inv-watch-1.json"
    json_path.write_text(
        json.dumps(
            {
                "external_id": "EXT-WATCH-1",
                "vendor_name": "Shree Ganesh Metals Pvt Ltd",
                "vendor_gstin": VALID_SUPPLIER_GSTIN,
                "vendor_account_number": "501100223344",
                "vendor_ifsc": "HDFC0001234",
                "buyer_gstin": VALID_BUYER_GSTIN,
                "place_of_supply": "27-Maharashtra",
                "invoice_number": "SGM/WATCH/001",
                "invoice_date": "2026-11-20",
                "currency": "INR",
                "total": "5900.00",
                "lines": [
                    {
                        "description": "Misc",
                        "quantity": "10",
                        "unit_price": "500.00",
                        "tax_rate": "0.18",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (watch_dir / "inv-watch-2.pdf").write_bytes(
        invoice_pdf(
            vendor="Kaveri Logistics",
            number="KL/WATCH/002",
            date="2026-11-21",
            due_date="2026-12-21",
            supplier_gstin="29AAACK2810D1Z0",
            buyer_gstin=VALID_BUYER_GSTIN,
            place_of_supply="27-Maharashtra",
            po="PO-W-2",
            lines=[("Inter-state container freight", "996511", "1", "10000.00", "12")],
            subtotal="10000.00",
            igst="1200.00",
            tax="1200.00",
            total="11200.00",
        )
    )
    collector.collect_due_sources(runtime)

    # Core DB must STILL have zero cases because nothing was allowed yet!
    assert op.get("/v1/cases").json()["items"] == []

    # Separated intake DB has both collected invoices; visible on universal status board too
    overview = usr.get("/v1/intake/overview").json()
    assert overview["database"]["separated"] is True
    assert overview["summary"]["pending_allowance"] == 2
    status_view = usr.get("/v1/invoices/status").json()
    assert status_view["summary"]["pending_intake_count"] == 2

    # 2. Modifying the watch-folder file automatically UPDATES the record in the separated DB!
    rec_before = next(i for i in overview["items"] if i["external_id"] == "EXT-WATCH-1")
    score_before = rec_before["preliminary_quality_score"]
    json_path.write_text(
        json.dumps(
            {
                "external_id": "EXT-WATCH-1",
                "vendor_name": "Shree Ganesh Metals Pvt Ltd",
                "vendor_gstin": VALID_SUPPLIER_GSTIN,
                "vendor_account_number": "501100223344",
                "vendor_ifsc": "HDFC0001234",
                "buyer_gstin": VALID_BUYER_GSTIN,
                "place_of_supply": "27-Maharashtra",
                "invoice_number": "SGM/WATCH/001",
                "invoice_date": "2026-11-20",
                "due_date": "2026-12-20",
                "po_number": "PO-WATCH-1",
                "currency": "INR",
                "subtotal": "5000.00",
                "cgst": "450.00",
                "sgst": "450.00",
                "igst": "0.00",
                "tax": "900.00",
                "total": "5900.00",
                "lines": [
                    {
                        "description": "Galvanized MS mounting brackets 4m",
                        "hsn_sac": "730890",
                        "quantity": "10",
                        "unit_price": "500.00",
                        "tax_rate": "0.18",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    watch_src = next(s for s in overview["sources"] if s["source_type"] == "WATCH_FOLDER")
    sync_run = op.post(f"/v1/intake/sources/{watch_src['id']}/sync").json()
    assert sync_run["updated_count"] == 1
    assert sync_run["skipped_count"] == 1

    rec_after = op.get(f"/v1/intake/invoices/{rec_before['id']}").json()
    assert rec_after["status"] == "UPDATED"
    assert rec_after["update_count"] == 1
    assert rec_after["preliminary_quality_score"] > score_before
    assert rec_after["preliminary_quality_tier"] == "EXCELLENT"
    assert rec_after["preliminary_gst_status"] == "VERIFIED"

    # Standard user cannot allow; Manager or Operator can!
    assert usr.post(f"/v1/intake/invoices/{rec_after['id']}/allow", json={}).status_code == 403

    # 3. Allow the updated invoice -> enters core DB, runs Quality + GST + Policy + Auto-Payment!
    allowed = mgr.post(
        f"/v1/intake/invoices/{rec_after['id']}/allow",
        json={"note": "Approved for automated verification"},
    )
    assert allowed.status_code == 200, allowed.text
    res = allowed.json()
    assert res["intake"]["status"] == "VERIFIED_PROCESSED"
    assert res["processing"]["evaluation_outcome"] == "PASS"
    assert res["processing"]["quality_tier"] == "EXCELLENT"
    assert res["processing"]["gst_status"] == "VERIFIED"
    assert res["processing"]["intent_state"] == "ACCEPTED"

    # Case now exists in core DB and is tracked on the status board as "At Bank · Processing"
    detail = case_detail(world, res["processing"]["case_id"], persona="user")
    assert detail["invoice"]["intake_record_id"] == rec_after["id"]
    intent = detail["intents"][0]
    assert intent["execution"]["state"] == "ACCEPTED"

    processing_board = usr.get("/v1/invoices/status").json()
    assert processing_board["summary"]["in_bank_processing_count"] == 1
    assert processing_board["summary"]["bank_settled_count"] == 0
    proc_item = next(
        i for i in processing_board["items"] if i["invoice_number"] == "SGM/WATCH/001"
    )
    assert proc_item["stage"] == "PAYMENT_PROCESSING"
    assert proc_item["payment_state"] == "ACCEPTED"
    assert proc_item["intent_id"] == intent["id"]
    assert proc_item["provider_reference"] == intent["provider"]["reference"]
    assert proc_item["provider_reference"] is not None

    # Filtering by stage=PAYMENT_PROCESSING and searching by bank reference both locate it
    by_stage = usr.get("/v1/invoices/status?stage=PAYMENT_PROCESSING").json()
    assert [i["invoice_number"] for i in by_stage["items"]] == ["SGM/WATCH/001"]
    by_ref = usr.get(f"/v1/invoices/status?search={proc_item['provider_reference']}").json()
    assert [i["invoice_number"] for i in by_ref["items"]] == ["SGM/WATCH/001"]

    # Bank confirms settlement -> moves from "At Bank · Processing" to "Paid & Confirmed by Bank"
    adv = op.post(f"/v1/simulator/intents/{intent['id']}/advance", json={"state": "SETTLED"})
    assert adv.status_code == 200, adv.text
    run_once(runtime)
    settled_board = usr.get("/v1/invoices/status").json()
    assert settled_board["summary"]["in_bank_processing_count"] == 0
    assert settled_board["summary"]["bank_settled_count"] == 1
    settled_item = next(
        i for i in settled_board["items"] if i["invoice_number"] == "SGM/WATCH/001"
    )
    assert settled_item["stage"] == "SETTLED"
    assert settled_item["payment_state"] == "SETTLED"

    # 4. Rejecting the second invoice keeps it out of the core DB
    rec_pdf = next(i for i in overview["items"] if i["invoice_number"] == "KL/WATCH/002")
    rej = mgr.post(
        f"/v1/intake/invoices/{rec_pdf['id']}/reject",
        json={"reason": "Out of budget period"},
    )
    assert rej.status_code == 200 and rej.json()["status"] == "REJECTED"
    assert len(op.get("/v1/cases").json()["items"]) == 1

    # 5. Live preview endpoint works for any user
    preview = usr.post(
        "/v1/invoices/assess-preview",
        json={
            "fields": {
                "invoice_number": "PREV-1",
                "currency": "INR",
                "total": "1180.00",
                "supplier_gstin": "27AABCS1429B1Z9",  # invalid checksum
            },
            "lines": [
                {
                    "description": "Misc",
                    "quantity": "1",
                    "unit_price": "1000.00",
                    "tax_rate": "0.18",
                }
            ],
        },
    )
    assert preview.status_code == 200
    assert preview.json()["gst"]["status"] == "FAILED"
    assert preview.json()["quality"]["tier"] == "POOR"
