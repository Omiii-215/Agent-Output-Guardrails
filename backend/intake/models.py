"""SQLAlchemy models for the physically separated invoice intake database.

Collected invoices are ingested, deduplicated, updated and pre-screened here in
complete isolation from the core financial database. Only once explicitly
allowed does an invoice enter the main database for full policy verification
and automated downstream processing.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Index,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from backend.domain.clock import utcnow
from backend.persistence.base import UTCDateTime

INTAKE_NAMING = {
    "ix": "ix_intake_%(column_0_label)s",
    "uq": "uq_intake_%(table_name)s_%(column_0_N_name)s",
    "pk": "pk_intake_%(table_name)s",
}

_JSON_TYPE = JSON().with_variant(JSONB(), "postgresql")


class IntakeBase(DeclarativeBase):
    metadata = MetaData(naming_convention=INTAKE_NAMING)
    type_annotation_map = {
        dict[str, Any]: _JSON_TYPE,
        list[Any]: _JSON_TYPE,
        datetime: UTCDateTime(timezone=True),
        uuid.UUID: Uuid,
    }


class CollectedStatus:
    COLLECTED = "COLLECTED"
    UPDATED = "UPDATED"
    ALLOWED = "ALLOWED"
    PROCESSING = "PROCESSING"
    VERIFIED_PROCESSED = "VERIFIED_PROCESSED"
    REJECTED = "REJECTED"
    FAILED = "FAILED"


class IntakeSource(IntakeBase):
    """Automated collection source (watch folder, vendor portal, email inbox, API webhook)."""

    __tablename__ = "intake_source"
    __table_args__ = (UniqueConstraint("organization_id", "name"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(index=True)
    name: Mapped[str] = mapped_column(String(200))
    source_type: Mapped[str] = mapped_column(
        String(40)
    )  # WATCH_FOLDER|VENDOR_PORTAL|EMAIL_INBOX|API_WEBHOOK
    config: Mapped[dict[str, Any]] = mapped_column(default=dict)
    enabled: Mapped[bool] = mapped_column(default=True)
    poll_interval_seconds: Mapped[int] = mapped_column(Integer, default=30)
    last_collected_at: Mapped[datetime | None] = mapped_column(default=None)
    collected_count: Mapped[int] = mapped_column(Integer, default=0)
    created_by: Mapped[str] = mapped_column(String(200), default="system:collector")
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow)


class CollectedInvoice(IntakeBase):
    """An invoice automatically collected and updated inside the separated intake database."""

    __tablename__ = "collected_invoice"
    __table_args__ = (
        UniqueConstraint("organization_id", "source_id", "external_id"),
        Index("ix_collected_org_status", "organization_id", "status", "updated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(index=True)
    source_id: Mapped[uuid.UUID] = mapped_column(index=True)
    external_id: Mapped[str] = mapped_column(String(200))
    content_hash: Mapped[str] = mapped_column(String(80))
    update_count: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(30), default=CollectedStatus.COLLECTED)

    # Collected invoice attributes
    vendor_name: Mapped[str] = mapped_column(String(200))
    vendor_gstin: Mapped[str | None] = mapped_column(String(30), default=None)
    vendor_account_number: Mapped[str | None] = mapped_column(String(50), default=None)
    vendor_ifsc: Mapped[str | None] = mapped_column(String(20), default=None)
    invoice_number: Mapped[str | None] = mapped_column(String(100), default=None)
    invoice_date: Mapped[str | None] = mapped_column(String(20), default=None)
    due_date: Mapped[str | None] = mapped_column(String(20), default=None)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    subtotal: Mapped[str | None] = mapped_column(String(40), default=None)
    tax: Mapped[str | None] = mapped_column(String(40), default=None)
    total: Mapped[str | None] = mapped_column(String(40), default=None)
    cgst: Mapped[str | None] = mapped_column(String(40), default=None)
    sgst: Mapped[str | None] = mapped_column(String(40), default=None)
    igst: Mapped[str | None] = mapped_column(String(40), default=None)
    buyer_gstin: Mapped[str | None] = mapped_column(String(30), default=None)
    place_of_supply: Mapped[str | None] = mapped_column(String(60), default=None)
    po_number: Mapped[str | None] = mapped_column(String(100), default=None)
    lines: Mapped[list[Any]] = mapped_column(default=list)
    raw_filename: Mapped[str | None] = mapped_column(String(300), default=None)
    raw_media_type: Mapped[str | None] = mapped_column(String(100), default=None)
    raw_document_bytes: Mapped[bytes | None] = mapped_column(LargeBinary, default=None)
    raw_payload: Mapped[dict[str, Any]] = mapped_column(default=dict)

    # Preliminary quality & GST preview computed right inside the intake DB
    preliminary_quality_score: Mapped[int | None] = mapped_column(Integer, default=None)
    preliminary_quality_tier: Mapped[str | None] = mapped_column(String(20), default=None)
    preliminary_gst_status: Mapped[str | None] = mapped_column(String(20), default=None)
    preliminary_missing_count: Mapped[int] = mapped_column(Integer, default=0)
    preliminary_quality_report: Mapped[dict[str, Any]] = mapped_column(default=dict)
    preliminary_gst_report: Mapped[dict[str, Any]] = mapped_column(default=dict)

    # Allowance gate & linkage to core FinGuard DB
    allowed_by: Mapped[str | None] = mapped_column(String(200), default=None)
    allowed_at: Mapped[datetime | None] = mapped_column(default=None)
    allowance_note: Mapped[str | None] = mapped_column(String(1000), default=None)
    rejected_by: Mapped[str | None] = mapped_column(String(200), default=None)
    rejected_at: Mapped[datetime | None] = mapped_column(default=None)
    rejection_reason: Mapped[str | None] = mapped_column(String(1000), default=None)
    main_case_id: Mapped[uuid.UUID | None] = mapped_column(default=None)
    main_invoice_id: Mapped[uuid.UUID | None] = mapped_column(default=None)
    main_processing_status: Mapped[str | None] = mapped_column(String(120), default=None)
    last_error: Mapped[str | None] = mapped_column(Text, default=None)

    collected_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow)


class IntakeCollectionRun(IntakeBase):
    """Audit log of every automated or manual invoice collection cycle in the separated DB."""

    __tablename__ = "intake_collection_run"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(index=True)
    source_id: Mapped[uuid.UUID] = mapped_column(index=True)
    trigger: Mapped[str] = mapped_column(String(30))  # AUTO_WORKER|MANUAL_SYNC|WEBHOOK|WATCH_FOLDER
    status: Mapped[str] = mapped_column(String(20), default="COMPLETED")
    new_count: Mapped[int] = mapped_column(Integer, default=0)
    updated_count: Mapped[int] = mapped_column(Integer, default=0)
    skipped_count: Mapped[int] = mapped_column(Integer, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, default=None)
    started_at: Mapped[datetime] = mapped_column(default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(default=None)
