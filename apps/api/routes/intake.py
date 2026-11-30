"""API routes for the physically separated automated invoice intake database."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from apps.api.deps import get_runtime, require
from backend.identity.actor import Actor
from backend.identity.roles import Capability
from backend.intake import service as intake
from backend.intake.models import CollectedStatus
from backend.runtime import Runtime

router = APIRouter(prefix="/v1/intake", tags=["intake"])


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SourceCreateIn(Strict):
    name: str = Field(min_length=2, max_length=200)
    source_type: str = Field(
        pattern="^(WATCH_FOLDER|VENDOR_PORTAL|EMAIL_INBOX|API_WEBHOOK|ERP_FEED)$"
    )
    config: dict[str, Any] = Field(default_factory=dict)
    poll_interval_seconds: int = Field(default=30, ge=5, le=3600)


class IntakeLineIn(Strict):
    description: str = ""
    quantity: str
    unit_price: str
    tax_rate: str = "0"
    hsn_sac: str | None = None


class CollectInvoiceIn(Strict):
    external_id: str = Field(min_length=1, max_length=200)
    source_id: uuid.UUID | None = None
    vendor_name: str = Field(min_length=2, max_length=200)
    vendor_gstin: str | None = Field(default=None, max_length=30)
    vendor_account_number: str | None = Field(default=None, max_length=50)
    vendor_ifsc: str | None = Field(default=None, max_length=20)
    invoice_number: str | None = Field(default=None, max_length=100)
    invoice_date: str | None = None
    due_date: str | None = None
    currency: str = Field(default="INR", min_length=3, max_length=3)
    subtotal: str | None = None
    tax: str | None = None
    total: str | None = None
    cgst: str | None = None
    sgst: str | None = None
    igst: str | None = None
    buyer_gstin: str | None = Field(default=None, max_length=30)
    place_of_supply: str | None = Field(default=None, max_length=60)
    po_number: str | None = Field(default=None, max_length=100)
    lines: list[IntakeLineIn] = Field(default_factory=list, max_length=500)


class AllowIn(Strict):
    note: str | None = Field(default=None, max_length=1000)


class AllowBatchIn(Strict):
    record_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    note: str | None = Field(default=None, max_length=1000)


class RejectIn(Strict):
    reason: str = Field(min_length=3, max_length=1000)


def _db_label(url: str) -> str:
    if url.startswith("sqlite:///"):
        return url.removeprefix("sqlite:///")
    if "://" in url:
        return url.split("://", 1)[0] + "://[separated-intake-db]"
    return "separated-intake-db"


@router.get("/overview")
def intake_overview(
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    intake.ensure_serverless_seeded(rt, actor.organization_id)
    sources = intake.list_sources(rt, actor.organization_id)
    records = intake.list_collected(rt, actor.organization_id, limit=200)
    runs = intake.list_runs(rt, actor.organization_id, limit=20)
    by_status: dict[str, int] = {}
    for rec in records:
        by_status[rec.status] = by_status.get(rec.status, 0) + 1
    pending = sum(by_status.get(s, 0) for s in (CollectedStatus.COLLECTED, CollectedStatus.UPDATED))
    return {
        "database": {
            "separated": True,
            "location": _db_label(rt.intake_db.url),
            "main_database": _db_label(rt.db.url),
        },
        "summary": {
            "total": len(records),
            "pending_allowance": pending,
            "verified_processed": by_status.get(CollectedStatus.VERIFIED_PROCESSED, 0),
            "rejected": by_status.get(CollectedStatus.REJECTED, 0),
            "failed": by_status.get(CollectedStatus.FAILED, 0),
            "updated_records": sum(1 for r in records if r.update_count > 0),
            "by_status": by_status,
        },
        "sources": [intake.source_view(s) for s in sources],
        "recent_runs": [intake.run_view(r) for r in runs],
        "items": [intake.record_view(r) for r in records],
    }


@router.get("/sources")
def list_sources(
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    return [intake.source_view(s) for s in intake.list_sources(rt, actor.organization_id)]


@router.post("/sources", status_code=201)
def create_source(
    body: SourceCreateIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    src = intake.create_source(
        rt,
        actor,
        name=body.name,
        source_type=body.source_type,
        config=body.config,
        poll_interval_seconds=body.poll_interval_seconds,
    )
    return intake.source_view(src)


@router.post("/sources/{source_id}/sync")
def sync_source(
    source_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    run = intake.sync_source(rt, actor, source_id)
    return intake.run_view(run)


@router.post("/collect", status_code=201)
def collect_invoice(
    body: CollectInvoiceIn,
    actor: Actor = Depends(require(Capability.INTAKE_MANAGE)),
    rt: Runtime = Depends(get_runtime),
):
    data = body.model_dump(exclude={"external_id", "source_id"})
    record, action = intake.collect_via_api(
        rt,
        actor,
        external_id=body.external_id,
        source_id=body.source_id,
        data=data,
    )
    return {"action": action, "record": intake.record_view(record)}


@router.get("/invoices")
def list_collected_invoices(
    status: str | None = None,
    quality_tier: str | None = None,
    gst_status: str | None = None,
    limit: int = Query(default=200, ge=1, le=500),
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    rows = intake.list_collected(
        rt,
        actor.organization_id,
        status=status,
        quality_tier=quality_tier,
        gst_status=gst_status,
        limit=limit,
    )
    return [intake.record_view(r) for r in rows]


@router.get("/invoices/{record_id}")
def get_collected_invoice(
    record_id: uuid.UUID,
    actor: Actor = Depends(require(Capability.INTAKE_READ)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.record_view(intake.get_collected(rt, actor.organization_id, record_id))


@router.post("/invoices/{record_id}/allow")
def allow_collected_invoice(
    record_id: uuid.UUID,
    body: AllowIn = AllowIn(),
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.allow_and_process(rt, actor, record_id, note=body.note)


@router.post("/invoices/allow-batch")
def allow_collected_batch(
    body: AllowBatchIn,
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.allow_batch(rt, actor, body.record_ids, note=body.note)


@router.post("/invoices/{record_id}/reject")
def reject_collected_invoice(
    record_id: uuid.UUID,
    body: RejectIn,
    actor: Actor = Depends(require(Capability.INTAKE_ALLOW)),
    rt: Runtime = Depends(get_runtime),
):
    return intake.record_view(intake.reject_collected(rt, actor, record_id, reason=body.reason))
