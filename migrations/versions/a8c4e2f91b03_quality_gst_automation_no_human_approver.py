"""quality gst automation and remove human approvers

Revision ID: a8c4e2f91b03
Revises: dd17c76c84af
Create Date: 2026-11-30 21:42:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

import backend.persistence.base

revision: str = "a8c4e2f91b03"
down_revision: str | None = "dd17c76c84af"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_JSON = sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql")


def upgrade() -> None:
    op.add_column("invoice", sa.Column("intake_record_id", sa.Uuid(), nullable=True))

    op.add_column("invoice_version", sa.Column("cgst_minor", sa.BigInteger(), nullable=True))
    op.add_column("invoice_version", sa.Column("sgst_minor", sa.BigInteger(), nullable=True))
    op.add_column("invoice_version", sa.Column("igst_minor", sa.BigInteger(), nullable=True))
    op.add_column(
        "invoice_version", sa.Column("supplier_gstin", sa.String(length=30), nullable=True)
    )
    op.add_column("invoice_version", sa.Column("buyer_gstin", sa.String(length=30), nullable=True))
    op.add_column(
        "invoice_version", sa.Column("place_of_supply", sa.String(length=60), nullable=True)
    )
    op.add_column("invoice_version", sa.Column("quality_score", sa.Integer(), nullable=True))
    op.add_column("invoice_version", sa.Column("quality_tier", sa.String(length=20), nullable=True))
    op.add_column("invoice_version", sa.Column("gst_status", sa.String(length=20), nullable=True))
    op.add_column(
        "invoice_version",
        sa.Column("quality_report", _JSON, nullable=False, server_default=sa.text("'{}'")),
    )
    op.add_column(
        "invoice_version",
        sa.Column("gst_report", _JSON, nullable=False, server_default=sa.text("'{}'")),
    )

    op.add_column("action_proposal", sa.Column("preflight_evaluation_id", sa.Uuid(), nullable=True))
    op.add_column(
        "action_proposal",
        sa.Column(
            "auto_authorized_at", backend.persistence.base.UTCDateTime(timezone=True), nullable=True
        ),
    )

    bind = op.get_bind()
    fk_names = [
        fk["name"]
        for fk in sa.inspect(bind).get_foreign_keys("action_intent")
        if fk.get("name") and "approval_request_id" in (fk.get("constrained_columns") or [])
    ]
    with op.batch_alter_table("action_intent") as batch_op:
        for fk_name in fk_names:
            batch_op.drop_constraint(fk_name, type_="foreignkey")
        batch_op.drop_column("approval_request_id")
        batch_op.add_column(sa.Column("preflight_evaluation_id", sa.Uuid(), nullable=True))
        batch_op.add_column(
            sa.Column(
                "authorization_mode",
                sa.String(length=30),
                nullable=False,
                server_default=sa.text("'AUTOMATED_POLICY'"),
            )
        )

    op.drop_index(op.f("ix_approval_decision_request_id"), table_name="approval_decision")
    op.drop_table("approval_decision")
    op.drop_index(op.f("ix_approval_request_proposal_id"), table_name="approval_request")
    op.drop_table("approval_request")


def downgrade() -> None:
    raise NotImplementedError("Downgrade from automated authorization is not supported")
