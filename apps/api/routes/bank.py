"""Bank portal: the simulated bank's own screen, separate from the FinGuard dashboard.

FinGuard sends each approved, policy-authorised payment to the bank layer
(``backend/adapters/payments/simulator.py``). A bank officer opens ``/bank``,
signs in with the bank access key and approves or rejects each payment. The
decision travels back to FinGuard exactly like a real bank's would: as a signed
webhook through ``/v1/webhooks/simulator``. FinGuard then updates the bill and
pushes a live event to the dashboard.
"""

from __future__ import annotations

import hmac
import uuid
from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, Header
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from apps.api.deps import get_runtime
from apps.api.routes.actions import receive_webhook
from apps.api.routes.bank_page import BANK_PAGE_HTML
from backend.actions.models import ActionIntent, ActionProposal
from backend.adapters.payments.simulator import SimulatedTransfer, encode_event
from backend.domain.money import Money
from backend.errors import Conflict, NotFound, Unauthenticated
from backend.identity.models import Organization
from backend.intake.events import emit_event
from backend.intake.models import CollectedInvoice
from backend.modules.invoices import service as invoices
from backend.modules.invoices.models import BeneficiaryVersion, Invoice, Vendor
from backend.runtime import Runtime

router = APIRouter(tags=["bank"])

WAITING = "ACCEPTED"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DecisionIn(Strict):
    decision: str = Field(pattern="^(APPROVE|REJECT)$")


def _require_bank(rt: Runtime, key: str | None) -> None:
    # The bank layer is a simulator; like the other simulator controls it exists
    # only in development and test deployments.
    if rt.settings.env not in ("development", "test"):
        raise NotFound("Not found")
    if not key or not hmac.compare_digest(key, rt.settings.bank_portal_key):
        raise Unauthenticated("Bank access key is missing or wrong", code="BANK_KEY_INVALID")


def _format(amount_minor: int, currency: str) -> str:
    try:
        return Money(amount_minor, currency).format()
    except Exception:  # unknown currency: show the raw amount
        return f"{currency} {amount_minor / 100:.2f}"


def _payment_details(rt: Runtime, org_id: uuid.UUID, keys: list[str]) -> dict[str, dict]:
    """Who pays whom, for each transfer, read inside the paying company's tenant."""
    out: dict[str, dict] = {}
    with rt.db.tenant(org_id) as tx:
        org = tx.find(Organization, org_id)
        intents = tx.scalars(
            tx.select(ActionIntent).where(ActionIntent.provider_idempotency_key.in_(keys))
        )
        for intent in intents:
            detail: dict[str, Any] = {
                "payer": org.name if org else "Unknown company",
                "intent_id": str(intent.id),
                "case_id": str(intent.case_id),
            }
            invoice = tx.first(tx.select(Invoice).where(Invoice.case_id == intent.case_id))
            if invoice is not None:
                version = invoices.current_version(tx, invoice)
                vendor = tx.find(Vendor, invoice.vendor_id)
                detail["invoice_number"] = version.number_raw
                detail["payee"] = vendor.name if vendor else None
            proposal = tx.find(ActionProposal, intent.proposal_id)
            ben_ref = (
                ((proposal.canonical_payload or {}).get("beneficiary") or {}) if proposal else {}
            )
            ben_id = ben_ref.get("beneficiary_version_id")
            ben = tx.find(BeneficiaryVersion, uuid.UUID(str(ben_id))) if ben_id else None
            if ben is not None:
                detail["account_holder"] = ben.account_holder
                detail["account_masked"] = f"•••• {ben.account_last4}"
                detail["ifsc"] = ben.ifsc
            out[intent.provider_idempotency_key] = detail
    return out


def _transfer_views(rt: Runtime, limit: int = 200) -> list[dict]:
    with rt.db.system() as session:
        rows = [
            {
                "id": str(t.id),
                "organization_id": t.organization_id,
                "idempotency_key": t.idempotency_key,
                "amount_minor": t.amount_minor,
                "currency": t.currency,
                "state": t.state,
                "bank_reference": t.reference,
                "received_at": t.created_at.isoformat(),
            }
            for t in session.scalars(
                select(SimulatedTransfer).order_by(SimulatedTransfer.created_at.desc()).limit(limit)
            )
        ]
    keys_by_org: dict[uuid.UUID, list[str]] = defaultdict(list)
    for row in rows:
        keys_by_org[row["organization_id"]].append(row["idempotency_key"])
    details: dict[str, dict] = {}
    for org_id, keys in keys_by_org.items():
        details.update(_payment_details(rt, org_id, keys))
    views = []
    for row in rows:
        org_id = row.pop("organization_id")
        key = row.pop("idempotency_key")
        views.append(
            {
                **row,
                "organization_id": str(org_id),
                "amount": _format(row["amount_minor"], row["currency"]),
                **details.get(key, {}),
            }
        )
    return views


@router.get("/bank", response_class=HTMLResponse, include_in_schema=False)
def bank_portal_page() -> HTMLResponse:
    return HTMLResponse(BANK_PAGE_HTML)


@router.get("/v1/bank/transfers")
def list_bank_transfers(
    rt: Runtime = Depends(get_runtime),
    x_bank_key: str | None = Header(default=None),
):
    """Every payment FinGuard has sent to the bank, newest first."""
    _require_bank(rt, x_bank_key)
    items = _transfer_views(rt)
    return {
        "items": items,
        "summary": {
            "waiting": sum(1 for i in items if i["state"] == WAITING),
            "approved": sum(1 for i in items if i["state"] == "SETTLED"),
            "rejected": sum(1 for i in items if i["state"] in ("FAILED", "REVERSED")),
        },
    }


@router.post("/v1/bank/transfers/{transfer_id}/decision")
def decide_bank_transfer(
    transfer_id: uuid.UUID,
    body: DecisionIn,
    rt: Runtime = Depends(get_runtime),
    x_bank_key: str | None = Header(default=None),
):
    """The bank approves (settles) or rejects a payment and tells FinGuard by signed webhook."""
    _require_bank(rt, x_bank_key)
    with rt.db.system() as session:
        transfer = session.get(SimulatedTransfer, transfer_id)
        if transfer is None:
            raise NotFound("Payment not found", code="NOT_FOUND")
        if transfer.state != WAITING:
            raise Conflict("This payment was already decided", code="ALREADY_DECIDED")
        org_id, key, reference = (
            transfer.organization_id,
            transfer.idempotency_key,
            transfer.reference,
        )

    state = "SETTLED" if body.decision == "APPROVE" else "FAILED"
    event = rt.payments.advance(org_id, key, state)
    raw = encode_event(event)
    delivery = receive_webhook(rt, raw, rt.payments.sign(raw))

    # Process the webhook now so FinGuard shows the result straight away.
    from backend.worker import run_once

    run_once(rt, max_jobs=20)

    detail = _payment_details(rt, org_id, [key]).get(key, {})
    _notify_dashboard(rt, org_id, detail, approved=state == "SETTLED", reference=reference)
    return {"state": state, "bank_reference": reference, "webhook": delivery["status"], **detail}


def _notify_dashboard(
    rt: Runtime, org_id: uuid.UUID, detail: dict, *, approved: bool, reference: str
) -> None:
    """Live event on the FinGuard dashboard for the paying company."""
    record_id = source_id = None
    case_id = detail.get("case_id")
    if case_id:
        with rt.intake_db.session() as session:
            rec = session.scalars(
                select(CollectedInvoice).where(
                    CollectedInvoice.organization_id == org_id,
                    CollectedInvoice.main_case_id == uuid.UUID(case_id),
                )
            ).first()
            if rec is not None:
                record_id, source_id = rec.id, rec.source_id
    bill = detail.get("invoice_number") or reference
    emit_event(
        rt,
        organization_id=org_id,
        source_id=source_id,
        record_id=record_id,
        event_type="BANK_APPROVED" if approved else "BANK_REJECTED",
        channel="BANK",
        title=f"{'Approved' if approved else 'Rejected'} by bank: {bill}",
        summary=f"{detail.get('payee') or 'Vendor'} · bank ref {reference}",
        payload={"bank_reference": reference, "case_id": case_id, "approved": approved},
    )
