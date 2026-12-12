from __future__ import annotations

import uuid
from collections import Counter
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from apps.api.deps import get_runtime, require, tenant_tx
from backend.actions.models import ActionIntent, ActionProposal
from backend.cases.models import Case, CaseStatus
from backend.domain.money import Money, MoneyError
from backend.identity.actor import Actor
from backend.identity.roles import Capability
from backend.intake import service as intake_service
from backend.intake.models import CollectedStatus
from backend.modules.invoices import service as invoices
from backend.modules.invoices.models import BeneficiaryVersion, Invoice, Vendor
from backend.modules.invoices.quality import QualityTier, assess_invoice_quality
from backend.persistence import idempotency
from backend.policies import service as policies
from backend.runtime import Runtime

router = APIRouter(prefix="/v1", tags=["invoices"])


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VendorIn(Strict):
    name: str = Field(min_length=2, max_length=200)
    tax_id: str | None = Field(default=None, max_length=30)


class BeneficiaryIn(Strict):
    account_holder: str = Field(min_length=2, max_length=200)
    account_number: str = Field(min_length=6, max_length=30)
    ifsc: str = Field(min_length=11, max_length=11)
    auto_verify: bool = True


class VerificationIn(Strict):
    decision: str = Field(pattern="^(VERIFIED|REJECTED)$")
    note: str = Field(min_length=3, max_length=1000)


class LineIn(Strict):
    description: str = ""
    quantity: str
    unit_price: str
    tax_rate: str = "0"
    hsn_sac: str | None = Field(default=None, max_length=20)


class InvoiceFields(Strict):
    invoice_number: str | None = Field(default=None, max_length=100)
    invoice_date: str | None = None
    due_date: str | None = None
    currency: str | None = None
    subtotal: str | None = None
    tax: str | None = None
    total: str | None = None
    cgst: str | None = None
    sgst: str | None = None
    igst: str | None = None
    supplier_gstin: str | None = Field(default=None, max_length=30)
    buyer_gstin: str | None = Field(default=None, max_length=30)
    place_of_supply: str | None = Field(default=None, max_length=60)
    po_number: str | None = None


class InvoiceIn(Strict):
    vendor_id: uuid.UUID
    document_version_id: uuid.UUID | None = None
    fields: InvoiceFields = InvoiceFields()
    lines: list[LineIn] = Field(default_factory=list, max_length=500)
    extract: bool = False
    auto_evaluate: bool = False


class AssessPreviewIn(Strict):
    fields: InvoiceFields = InvoiceFields()
    lines: list[LineIn] = Field(default_factory=list, max_length=500)
    has_document: bool = False
    beneficiary_verified: bool = True


class CorrectionIn(Strict):
    expected_revision: int
    fields: InvoiceFields = InvoiceFields()
    lines: list[LineIn] | None = None
    verify: list[str] = Field(default_factory=list)
    reason: str = Field(min_length=3, max_length=1000)


class EvaluationIn(Strict):
    expected_revision: int


class PaymentHistoryRecord(Strict):
    vendor_id: uuid.UUID
    invoice_number: str
    amount: str
    currency: str
    paid_on: date
    external_reference: str = Field(min_length=1, max_length=200)


class PaymentHistoryIn(Strict):
    records: list[PaymentHistoryRecord] = Field(max_length=5000)


def _vendor_out(v: Vendor, ben: BeneficiaryVersion | None) -> dict[str, Any]:
    return {
        "id": str(v.id),
        "name": v.name,
        "tax_id": v.tax_id,
        "status": v.status,
        "beneficiary": _ben_out(ben) if ben else None,
    }


def _ben_out(b: BeneficiaryVersion) -> dict[str, Any]:
    return {
        "id": str(b.id),
        "revision": b.revision,
        "account_holder": b.account_holder,
        "account_masked": "•••• " + b.account_last4,
        "ifsc": b.ifsc,
        "verification_status": b.verification_status,
        "created_by": b.created_by,
        "verified_by": b.verified_by,
    }


def _set_fields(fields: InvoiceFields) -> invoices.FieldInput:
    return invoices.FieldInput(values=fields.model_dump(exclude_unset=True), lines=None)


def _money_out(minor: int | None, currency: str | None) -> dict[str, str] | None:
    if minor is None or not currency:
        return None
    m = Money(minor, currency)
    return {**m.to_api(), "formatted": m.format()}


def _minor_opt(raw: str | None, currency: str | None) -> int | None:
    if raw in (None, "") or not currency:
        return None
    try:
        return Money.from_major(raw, currency).minor
    except MoneyError:
        return None


def _derive_stage(
    case: Case,
    evaluation_outcome: str | None,
    proposal_state: str | None,
    intent_state: str | None,
) -> tuple[str, str]:
    """Map underlying case/eval/proposal/intent states into a clear lifecycle stage."""
    if case.status == CaseStatus.CLOSED:
        return "CLOSED", "Closed"
    if intent_state == "SETTLED" or case.status == CaseStatus.RESOLVED:
        return "SETTLED", "Approved & Paid by Bank"
    if intent_state == "FAILED":
        return "PAYMENT_FAILED", "Rejected by Bank"
    if intent_state == "REVERSED":
        return "PAYMENT_REVERSED", "Reversed by Bank"
    if intent_state in ("CREATED", "RESERVED", "SUBMITTING", "ACCEPTED", "UNKNOWN"):
        labels = {
            "CREATED": "Queued for Bank",
            "RESERVED": "Budget Reserved · Queued for Bank",
            "SUBMITTING": "Sending to Bank",
            "ACCEPTED": "Waiting for Bank Approval",
            "UNKNOWN": "Checking Bank Status",
        }
        return "PAYMENT_PROCESSING", labels[intent_state]
    if proposal_state == "AUTO_APPROVED" or case.status == CaseStatus.READY_FOR_ACTION:
        return "AUTO_APPROVED", "Auto-Approved · Ready for Bank"
    if proposal_state == "BLOCKED" or evaluation_outcome == "BLOCK":
        return "BLOCKED", "Blocked by Verification"
    if case.status == CaseStatus.EXTRACTING:
        return "EXTRACTING", "Extracting Invoice Data"
    if case.status == CaseStatus.NEEDS_INFORMATION:
        return "NEEDS_INFORMATION", "Missing Required Details"
    if case.status in (CaseStatus.READY_TO_EVALUATE, CaseStatus.EVALUATING):
        return "VERIFYING", "Pending / Running Verification"
    if evaluation_outcome in ("REVIEW", "INDETERMINATE"):
        return "NEEDS_REVIEW", "Flagged for Correction / Review"
    if evaluation_outcome == "PASS":
        return "AUTO_APPROVED", "Verified & Ready"
    return "VERIFYING", case.status.replace("_", " ").title()


def _collect_status_items(
    rt: Runtime,
    actor: Actor,
    *,
    include_intake: bool = True,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    intake_rows = []
    if include_intake:
        intake_service.ensure_serverless_seeded(rt, actor.organization_id)
        intake_rows = intake_service.list_collected(rt, actor.organization_id, limit=200)
    intake_by_id = {rec.id: rec for rec in intake_rows}

    with tenant_tx(rt.db, actor) as tx:
        inv_rows = list(tx.scalars(tx.select(Invoice).order_by(Invoice.created_at.desc())))
        for inv in inv_rows:
            case = tx.find(Case, inv.case_id)
            if case is None:
                continue
            ver = invoices.current_version(tx, inv)
            vendor = tx.get(Vendor, inv.vendor_id)
            quality_report, gst_report = invoices._score_version(tx, inv, vendor, ver)
            ev = policies.latest_evaluation(tx, case.id, "DOCUMENT")
            proposal = tx.first(
                tx.select(ActionProposal)
                .where(ActionProposal.case_id == case.id)
                .order_by(ActionProposal.created_at.desc())
            )
            intent = tx.first(
                tx.select(ActionIntent)
                .where(ActionIntent.case_id == case.id)
                .order_by(ActionIntent.created_at.desc())
            )
            stage, stage_label = _derive_stage(
                case,
                ev.outcome if ev else case.outcome,
                proposal.state if proposal else None,
                intent.state if intent else None,
            )
            linked_intake = intake_by_id.get(inv.intake_record_id) if inv.intake_record_id else None
            src_channel = (
                (linked_intake.source_channel or "DIRECT_API")
                if linked_intake is not None
                else ("MANUAL_ENTRY" if ver.source == "MANUAL" else "PDF_EXTRACT")
            )
            is_live_item = src_channel != "DEMO_FEED" and (
                linked_intake is not None or ver.source == "EXTRACTED"
            )
            items.append(
                {
                    "origin": "MAIN_DB",
                    "invoice_id": str(inv.id),
                    "case_id": str(case.id),
                    "intake_id": str(inv.intake_record_id) if inv.intake_record_id else None,
                    "invoice_number": ver.number_raw or "—",
                    "vendor_name": vendor.name,
                    "vendor_gstin": ver.supplier_gstin or vendor.tax_id,
                    "invoice_date": ver.invoice_date.isoformat() if ver.invoice_date else None,
                    "due_date": ver.due_date.isoformat() if ver.due_date else None,
                    "currency": ver.currency,
                    "amount": _money_out(ver.total_minor, ver.currency),
                    "stage": stage,
                    "stage_label": stage_label,
                    "case_status": case.status,
                    "evaluation_outcome": ev.outcome if ev else case.outcome,
                    "proposal_state": proposal.state if proposal else None,
                    "payment_state": intent.state if intent else None,
                    "intent_id": str(intent.id) if intent else None,
                    "provider_reference": intent.provider_reference if intent else None,
                    "payment_reason": (
                        intent.state_reason
                        if intent
                        else (proposal.state_reason if proposal else None)
                    ),
                    "automation_mode": "AUTOMATED_POLICY",
                    "quality_score": quality_report["score"],
                    "quality_tier": quality_report["tier"],
                    "quality_tier_label": quality_report["tier_label"],
                    "segregation_bucket": quality_report["segregation_bucket"],
                    "specificity_level": quality_report["specificity_level"],
                    "missing_count": quality_report["missing_count"],
                    "missing_details": quality_report["missing_details"],
                    "quality_report": quality_report,
                    "gst_status": gst_report["status"],
                    "gst_regime": gst_report["regime"],
                    "gst_issues": gst_report["issues"],
                    "gst_report": gst_report,
                    "source": ver.source,
                    "source_channel": src_channel,
                    "is_live": is_live_item,
                    "source_metadata": (linked_intake.source_metadata if linked_intake else {}),
                    "extraction_trace": (linked_intake.extraction_trace if linked_intake else {}),
                    "version": ver.version,
                    "created_by": case.created_by,
                    "updated_at": case.updated_at.isoformat(),
                }
            )

    if include_intake:
        for rec in intake_rows:
            if rec.status == CollectedStatus.VERIFIED_PROCESSED and rec.main_invoice_id:
                continue  # Already represented by its live main-DB record
            stage_map = {
                CollectedStatus.COLLECTED: (
                    "COLLECTED_AWAITING_ALLOWANCE",
                    "Collected · Awaiting Allowance",
                ),
                CollectedStatus.UPDATED: (
                    "UPDATED_AWAITING_ALLOWANCE",
                    f"Updated (x{rec.update_count}) · Awaiting Allowance",
                ),
                CollectedStatus.ALLOWED: ("VERIFYING", "Allowed · Queued for Verification"),
                CollectedStatus.PROCESSING: ("VERIFYING", "Processing into Core Verification"),
                CollectedStatus.REJECTED: ("REJECTED_AT_INTAKE", "Rejected at Intake Gate"),
                CollectedStatus.FAILED: ("BLOCKED", "Intake Processing Failed"),
            }
            stage, stage_label = stage_map.get(
                rec.status, ("COLLECTED_AWAITING_ALLOWANCE", rec.status)
            )
            q_rep = rec.preliminary_quality_report or {}
            g_rep = rec.preliminary_gst_report or {}
            minor = _minor_opt(rec.total, rec.currency)
            src_channel = rec.source_channel or "DIRECT_API"
            items.append(
                {
                    "origin": "SEPARATED_INTAKE_DB",
                    "invoice_id": None,
                    "case_id": str(rec.main_case_id) if rec.main_case_id else None,
                    "intake_id": str(rec.id),
                    "invoice_number": rec.invoice_number or rec.external_id,
                    "vendor_name": rec.vendor_name,
                    "vendor_gstin": rec.vendor_gstin,
                    "invoice_date": rec.invoice_date,
                    "due_date": rec.due_date,
                    "currency": rec.currency,
                    "amount": _money_out(minor, rec.currency) if minor is not None else None,
                    "stage": stage,
                    "stage_label": stage_label,
                    "case_status": rec.status,
                    "evaluation_outcome": None,
                    "proposal_state": None,
                    "payment_state": None,
                    "intent_id": None,
                    "provider_reference": None,
                    "payment_reason": None,
                    "automation_mode": "AWAITING_ALLOWANCE",
                    "quality_score": rec.preliminary_quality_score or q_rep.get("score") or 0,
                    "quality_tier": rec.preliminary_quality_tier
                    or q_rep.get("tier")
                    or QualityTier.POOR,
                    "quality_tier_label": q_rep.get("tier_label")
                    or rec.preliminary_quality_tier
                    or "Tier D · Poor",
                    "segregation_bucket": q_rep.get("segregation_bucket") or "NEEDS_ENRICHMENT",
                    "specificity_level": q_rep.get("specificity_level") or "LOW",
                    "missing_count": rec.preliminary_missing_count,
                    "missing_details": q_rep.get("missing_details") or [],
                    "quality_report": q_rep,
                    "gst_status": rec.preliminary_gst_status or g_rep.get("status") or "INCOMPLETE",
                    "gst_regime": g_rep.get("regime") or "INDIA_GST",
                    "gst_issues": g_rep.get("issues") or [],
                    "gst_report": g_rep,
                    "source": "AUTO_COLLECTED",
                    "source_channel": src_channel,
                    "is_live": src_channel != "DEMO_FEED",
                    "source_metadata": rec.source_metadata or {},
                    "extraction_trace": rec.extraction_trace or {},
                    "version": rec.update_count + 1,
                    "created_by": "system:intake-collector",
                    "updated_at": rec.updated_at.isoformat(),
                }
            )

    items.sort(key=lambda x: x["updated_at"], reverse=True)
    return items


def _sum_minor_by_currency(rows: list[dict[str, Any]]) -> tuple[int, str]:
    cur_totals: dict[str, int] = {}
    for row in rows:
        amt = row.get("amount")
        if not amt or not amt.get("amount_minor"):
            continue
        cur = str(amt.get("currency") or row.get("currency") or "INR").upper()
        try:
            cur_totals[cur] = cur_totals.get(cur, 0) + int(amt["amount_minor"])
        except (ValueError, TypeError):
            continue
    if not cur_totals:
        return 0, "INR"
    if "INR" in cur_totals:
        return cur_totals["INR"], "INR"
    primary = max(cur_totals.items(), key=lambda kv: kv[1])[0]
    return cur_totals[primary], primary


@router.get("/invoices/status")
def list_invoice_statuses(
    stage: str | None = None,
    quality_tier: str | None = None,
    gst_status: str | None = None,
    search: str | None = None,
    include_intake: bool = True,
    live_only: bool = False,
    actor: Actor = Depends(require(Capability.INVOICE_STATUS_READ)),
    rt: Runtime = Depends(get_runtime),
):
    """Universal invoice status board visible to operators, users, managers, admins and auditors."""
    raw_items = _collect_status_items(rt, actor, include_intake=include_intake)
    all_items = [i for i in raw_items if i.get("is_live")] if live_only else raw_items

    by_stage: dict[str, int] = {}
    by_channel: dict[str, int] = {}
    by_tier: dict[str, int] = {
        QualityTier.EXCELLENT: 0,
        QualityTier.GOOD: 0,
        QualityTier.FAIR: 0,
        QualityTier.POOR: 0,
    }
    by_gst: dict[str, int] = {}
    for item in all_items:
        by_stage[item["stage"]] = by_stage.get(item["stage"], 0) + 1
        ch = item.get("source_channel") or "MANUAL_ENTRY"
        by_channel[ch] = by_channel.get(ch, 0) + 1
        t = item["quality_tier"]
        by_tier[t] = by_tier.get(t, 0) + 1
        g = item["gst_status"]
        by_gst[g] = by_gst.get(g, 0) + 1

    filtered = all_items
    if stage:
        if stage == "NEEDS_ATTENTION":
            attn = {
                "BLOCKED",
                "NEEDS_REVIEW",
                "NEEDS_INFORMATION",
                "PAYMENT_FAILED",
                "PAYMENT_REVERSED",
            }
            filtered = [i for i in filtered if i["stage"] in attn]
        elif stage == "PENDING_INBOX":
            filtered = [
                i
                for i in filtered
                if i["stage"] in {"COLLECTED_AWAITING_ALLOWANCE", "UPDATED_AWAITING_ALLOWANCE"}
            ]
        elif stage == "BANK_REJECTED":
            filtered = [i for i in filtered if i["stage"] in {"PAYMENT_FAILED", "PAYMENT_REVERSED"}]
        else:
            filtered = [i for i in filtered if i["stage"] == stage]
    if quality_tier:
        filtered = [i for i in filtered if i["quality_tier"] == quality_tier]
    if gst_status:
        filtered = [i for i in filtered if i["gst_status"] == gst_status]
    if search:
        q = search.strip().lower()
        filtered = [
            i
            for i in filtered
            if q in (i["invoice_number"] or "").lower()
            or q in (i["vendor_name"] or "").lower()
            or q in (i["vendor_gstin"] or "").lower()
            or q in (i["provider_reference"] or "").lower()
            or q in (i.get("source_channel") or "").lower()
        ]

    segregated: dict[str, list[dict[str, Any]]] = {
        QualityTier.EXCELLENT: [],
        QualityTier.GOOD: [],
        QualityTier.FAIR: [],
        QualityTier.POOR: [],
    }
    for item in filtered:
        segregated.setdefault(item["quality_tier"], []).append(item)

    avg_score = (
        round(sum(i["quality_score"] for i in all_items) / len(all_items), 1) if all_items else 0.0
    )

    total_minor, primary_cur = _sum_minor_by_currency(all_items)
    settled_minor, _ = _sum_minor_by_currency([i for i in all_items if i["stage"] == "SETTLED"])
    in_flight_minor, _ = _sum_minor_by_currency(
        [i for i in all_items if i["stage"] in ("AUTO_APPROVED", "PAYMENT_PROCESSING")]
    )
    blocked_minor, _ = _sum_minor_by_currency(
        [
            i
            for i in all_items
            if i["stage"]
            in (
                "BLOCKED",
                "NEEDS_REVIEW",
                "NEEDS_INFORMATION",
                "PAYMENT_FAILED",
                "PAYMENT_REVERSED",
                "REJECTED_AT_INTAKE",
            )
        ]
    )
    inbox_minor, _ = _sum_minor_by_currency(
        [
            i
            for i in all_items
            if i["stage"] in ("COLLECTED_AWAITING_ALLOWANCE", "UPDATED_AWAITING_ALLOWANCE")
        ]
    )

    return {
        "viewer": {
            "subject": actor.subject,
            "roles": list(actor.roles),
            "visibility": "ORGANIZATION_WIDE",
        },
        "summary": {
            "total": len(all_items),
            "all_total": len(raw_items),
            "live_channel_count": sum(1 for i in raw_items if i.get("is_live")),
            "updated_invoice_count": sum(1 for i in all_items if (i.get("version") or 1) > 1),
            "average_quality_score": avg_score,
            "by_stage": by_stage,
            "by_channel": by_channel,
            "by_quality_tier": by_tier,
            "by_gst_status": by_gst,
            "primary_currency": primary_cur,
            "total_value": _money_out(total_minor, primary_cur),
            "settled_value": _money_out(settled_minor, primary_cur),
            "in_flight_value": _money_out(in_flight_minor, primary_cur),
            "blocked_risk_value": _money_out(blocked_minor, primary_cur),
            "pending_inbox_value": _money_out(inbox_minor, primary_cur),
            "pending_intake_count": by_stage.get("COLLECTED_AWAITING_ALLOWANCE", 0)
            + by_stage.get("UPDATED_AWAITING_ALLOWANCE", 0),
            "auto_approved_count": by_stage.get("AUTO_APPROVED", 0),
            "in_bank_processing_count": by_stage.get("PAYMENT_PROCESSING", 0),
            "bank_settled_count": by_stage.get("SETTLED", 0),
            "bank_failed_count": by_stage.get("PAYMENT_FAILED", 0)
            + by_stage.get("PAYMENT_REVERSED", 0),
            "auto_approved_or_settled_count": by_stage.get("AUTO_APPROVED", 0)
            + by_stage.get("PAYMENT_PROCESSING", 0)
            + by_stage.get("SETTLED", 0),
            "blocked_or_review_count": by_stage.get("BLOCKED", 0)
            + by_stage.get("NEEDS_REVIEW", 0)
            + by_stage.get("NEEDS_INFORMATION", 0)
            + by_stage.get("PAYMENT_FAILED", 0)
            + by_stage.get("PAYMENT_REVERSED", 0),
        },
        "segregated": segregated,
        "items": filtered,
    }


@router.get("/invoices/quality-segregation")
def quality_segregation_report(
    include_intake: bool = True,
    actor: Actor = Depends(require(Capability.INVOICE_STATUS_READ)),
    rt: Runtime = Depends(get_runtime),
):
    """Quality & specificity segregation summary with missing-field analytics and GST status."""
    items = _collect_status_items(rt, actor, include_intake=include_intake)
    missing_counter: Counter[str] = Counter()
    gst_issue_counter: Counter[str] = Counter()
    buckets: dict[str, list[dict[str, Any]]] = {
        QualityTier.EXCELLENT: [],
        QualityTier.GOOD: [],
        QualityTier.FAIR: [],
        QualityTier.POOR: [],
    }
    for item in items:
        buckets.setdefault(item["quality_tier"], []).append(item)
        for m in item.get("missing_details") or []:
            missing_counter[m["field"]] += 1
        for issue in item.get("gst_issues") or []:
            gst_issue_counter[issue] += 1

    tier_stats = []
    for tier in (QualityTier.EXCELLENT, QualityTier.GOOD, QualityTier.FAIR, QualityTier.POOR):
        group = buckets[tier]
        avg = round(sum(x["quality_score"] for x in group) / len(group), 1) if group else 0.0
        tier_stats.append(
            {
                "tier": tier,
                "count": len(group),
                "average_score": avg,
                "gst_verified_count": sum(1 for x in group if x["gst_status"] == "VERIFIED"),
                "gst_failed_count": sum(1 for x in group if x["gst_status"] == "FAILED"),
                "invoices": group,
            }
        )

    return {
        "total": len(items),
        "average_score": (
            round(sum(x["quality_score"] for x in items) / len(items), 1) if items else 0.0
        ),
        "top_missing_fields": [
            {"field": f, "count": c} for f, c in missing_counter.most_common(10)
        ],
        "top_gst_issues": [
            {"issue": issue, "count": c} for issue, c in gst_issue_counter.most_common(10)
        ],
        "tiers": tier_stats,
    }


@router.post("/invoices/assess-preview")
def assess_invoice_preview(
    body: AssessPreviewIn,
    actor: Actor = Depends(require(Capability.INVOICE_STATUS_READ)),
):
    """Run live quality scoring and GST/taxation verification on a draft invoice payload."""
    _ = actor
    f = body.fields
    currency = (f.currency or "INR").upper()
    quality_report, gst_report = assess_invoice_quality(
        invoice_number=f.invoice_number,
        invoice_date=f.invoice_date,
        due_date=f.due_date,
        currency=currency,
        subtotal_minor=_minor_opt(f.subtotal, currency),
        tax_minor=_minor_opt(f.tax, currency),
        total_minor=_minor_opt(f.total, currency),
        cgst_minor=_minor_opt(f.cgst, currency),
        sgst_minor=_minor_opt(f.sgst, currency),
        igst_minor=_minor_opt(f.igst, currency),
        po_number=f.po_number,
        supplier_gstin=f.supplier_gstin,
        buyer_gstin=f.buyer_gstin,
        place_of_supply=f.place_of_supply,
        lines=[line.model_dump() for line in body.lines],
        has_document=body.has_document,
        beneficiary_status="VERIFIED" if body.beneficiary_verified else "UNVERIFIED",
    )
    return {"quality": quality_report, "gst": gst_report}


@router.get("/vendors")
def list_vendors(
    actor: Actor = Depends(require(Capability.CASE_READ)), rt: Runtime = Depends(get_runtime)
):
    with tenant_tx(rt.db, actor) as tx:
        out = []
        for v in tx.scalars(tx.select(Vendor).order_by(Vendor.name)):
            ben = (
                tx.find(BeneficiaryVersion, v.current_beneficiary_id)
                if v.current_beneficiary_id
                else None
            )
            out.append(_vendor_out(v, ben))
        return out


@router.post("/vendors", status_code=201)
def create_vendor(
    body: VendorIn,
    actor: Actor = Depends(require(Capability.VENDOR_WRITE)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        return _vendor_out(
            invoices.create_vendor(tx, actor, name=body.name, tax_id=body.tax_id), None
        )


@router.post("/vendors/{vendor_id}/beneficiaries", status_code=201)
def add_beneficiary(
    vendor_id: uuid.UUID,
    body: BeneficiaryIn,
    actor: Actor = Depends(require(Capability.VENDOR_WRITE)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        return _ben_out(
            invoices.add_beneficiary(
                tx,
                actor,
                rt.cipher,
                vendor_id,
                account_holder=body.account_holder,
                account_number=body.account_number,
                ifsc=body.ifsc,
                auto_verify=body.auto_verify,
            )
        )


@router.post("/beneficiaries/{beneficiary_id}/verification")
def verify_beneficiary(
    beneficiary_id: uuid.UUID,
    body: VerificationIn,
    actor: Actor = Depends(require(Capability.BENEFICIARY_VERIFY)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        return _ben_out(
            invoices.verify_beneficiary(
                tx, actor, beneficiary_id, decision=body.decision, note=body.note
            )
        )


@router.post("/payment-history", status_code=201)
def import_payment_history(
    body: PaymentHistoryIn,
    actor: Actor = Depends(require(Capability.RECON_IMPORT)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        return invoices.import_payment_history(tx, actor, [r.model_dump() for r in body.records])


@router.post("/invoices", status_code=201)
def create_invoice(
    body: InvoiceIn,
    actor: Actor = Depends(require(Capability.CASE_WRITE)),
    rt: Runtime = Depends(get_runtime),
    idempotency_key: str | None = Header(default=None),
):
    def operation(tx):
        fields = _set_fields(body.fields)
        fields.lines = [line.model_dump() for line in body.lines]
        case, invoice = invoices.create_invoice(
            tx,
            actor,
            vendor_id=body.vendor_id,
            document_version_id=body.document_version_id,
            fields=fields,
            extract=body.extract,
            auto_evaluate=body.auto_evaluate,
        )
        ver = invoices.current_version(tx, invoice)
        return 201, {
            "case_id": str(case.id),
            "invoice_id": str(invoice.id),
            "status": case.status,
            "revision": case.revision,
            "quality_score": ver.quality_score,
            "quality_tier": ver.quality_tier,
            "gst_status": ver.gst_status,
        }

    result = idempotency.run(
        rt.db,
        actor,
        route="POST /v1/invoices",
        key=idempotency_key,
        body=body.model_dump(mode="json"),
        operation=operation,
    )
    return JSONResponse(status_code=result.status, content=result.body)


@router.patch("/invoices/{invoice_id}")
def correct_invoice(
    invoice_id: uuid.UUID,
    body: CorrectionIn,
    actor: Actor = Depends(require(Capability.CASE_WRITE)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        fields = _set_fields(body.fields)
        if body.lines is not None:
            fields.lines = [line.model_dump() for line in body.lines]
        version = invoices.correct_invoice(
            tx,
            actor,
            invoice_id,
            expected_revision=body.expected_revision,
            fields=fields,
            verify=body.verify,
            reason=body.reason,
        )
        return {
            "invoice_id": str(invoice_id),
            "version": version.version,
            "quality_score": version.quality_score,
            "quality_tier": version.quality_tier,
            "gst_status": version.gst_status,
        }


@router.post("/cases/{case_id}/evaluations", status_code=202)
def request_evaluation(
    case_id: uuid.UUID,
    body: EvaluationIn,
    actor: Actor = Depends(require(Capability.EVALUATION_RUN)),
    rt: Runtime = Depends(get_runtime),
):
    with tenant_tx(rt.db, actor) as tx:
        job = invoices.request_evaluation(tx, actor, case_id, body.expected_revision)
        return {"job_id": str(job.id), "state": job.state}
