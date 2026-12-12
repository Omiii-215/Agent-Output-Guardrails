"""The separate bank portal approves or rejects payments FinGuard sent, and FinGuard follows."""

from backend.worker import run_once
from tests.support import auto_approved_proposal, case_detail, create_intent, intent_state

BANK = {"X-Bank-Key": "dev-bank-portal-key"}


def _sent_to_bank(world, runtime, **invoice_kwargs):
    detail, proposal = auto_approved_proposal(world, runtime, **invoice_kwargs)
    intent = create_intent(world, proposal)
    run_once(runtime)
    assert intent_state(world, intent)["execution"]["state"] == "ACCEPTED"
    return detail, intent


def _bank_row(world, intent):
    client = world.api.client
    body = client.get("/v1/bank/transfers", headers=BANK).json()
    ref = intent_state(world, intent)["provider"]["reference"]
    return next(i for i in body["items"] if i["bank_reference"] == ref), body


def test_bank_portal_needs_the_bank_key_and_serves_its_own_page(world):
    client = world.api.client
    assert client.get("/v1/bank/transfers").status_code == 401
    assert client.get("/v1/bank/transfers", headers={"X-Bank-Key": "wrong"}).status_code == 401
    # A FinGuard user is not a bank officer.
    assert world.acme_as("manager").get("/v1/bank/transfers").status_code == 401
    page = client.get("/bank")
    assert page.status_code == 200
    assert "Sandbox Settlement Bank" in page.text


def test_bank_approval_marks_the_bill_paid_in_finguard(world, runtime):
    detail, intent = _sent_to_bank(world, runtime)
    row, body = _bank_row(world, intent)
    assert row["state"] == "ACCEPTED"
    assert body["summary"]["waiting"] == 1
    assert row["payer"] and row["payee"] == detail["vendor"]["name"]
    assert row["invoice_number"] == detail["invoice"]["number"]
    assert row["account_masked"].startswith("\u2022\u2022\u2022\u2022 ") and row["ifsc"]
    assert "account_number" not in row

    decided = world.api.client.post(
        f"/v1/bank/transfers/{row['id']}/decision", json={"decision": "APPROVE"}, headers=BANK
    )
    assert decided.status_code == 200, decided.text
    assert decided.json()["state"] == "SETTLED"

    # FinGuard already shows the bank's answer: no separate worker run needed.
    assert intent_state(world, intent)["execution"]["state"] == "SETTLED"
    assert case_detail(world, detail["case"]["id"])["case"]["status"] == "RESOLVED"
    board = world.acme_as("auditor").get("/v1/invoices/status").json()
    item = next(i for i in board["items"] if i["invoice_number"] == detail["invoice"]["number"])
    assert item["stage"] == "SETTLED"

    # A payment is decided once.
    again = world.api.client.post(
        f"/v1/bank/transfers/{row['id']}/decision", json={"decision": "REJECT"}, headers=BANK
    )
    assert again.status_code == 409


def test_bank_rejection_reaches_finguard(world, runtime):
    detail, intent = _sent_to_bank(world, runtime)
    row, _ = _bank_row(world, intent)
    decided = world.api.client.post(
        f"/v1/bank/transfers/{row['id']}/decision", json={"decision": "REJECT"}, headers=BANK
    )
    assert decided.status_code == 200, decided.text
    assert intent_state(world, intent)["execution"]["state"] == "FAILED"
    board = world.acme_as("operator").get("/v1/invoices/status").json()
    item = next(i for i in board["items"] if i["invoice_number"] == detail["invoice"]["number"])
    assert item["stage"] == "PAYMENT_FAILED"
