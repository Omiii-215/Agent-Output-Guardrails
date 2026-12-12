"""Engine and session management for the physically separated intake database."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from backend.persistence.database import make_engine

from .models import IntakeBase


def _ensure_schema_upgrades(engine: Engine) -> None:
    """Idempotently add newly introduced columns to existing intake SQLite/Postgres databases."""
    dialect = engine.dialect.name
    json_type = "JSONB" if dialect == "postgresql" else "JSON"
    bool_default = "FALSE" if dialect == "postgresql" else "0"

    upgrades: dict[str, list[tuple[str, str]]] = {
        "intake_source": [
            ("provider", "VARCHAR(60)"),
            ("webhook_token", "VARCHAR(80)"),
            ("webhook_secret_enc", "TEXT"),
            ("credentials_enc", "TEXT"),
            ("auto_approve", f"BOOLEAN NOT NULL DEFAULT {bool_default}"),
            ("last_error", "TEXT"),
        ],
        "collected_invoice": [
            ("source_channel", "VARCHAR(40)"),
            ("source_metadata", f"{json_type} NOT NULL DEFAULT '{{}}'"),
            ("extraction_trace", f"{json_type} NOT NULL DEFAULT '{{}}'"),
        ],
    }

    with engine.begin() as conn:
        inspector = inspect(conn)
        existing_tables = set(inspector.get_table_names())
        for table, columns in upgrades.items():
            if table not in existing_tables:
                continue
            existing_cols = {c["name"] for c in inspector.get_columns(table)}
            for col_name, col_ddl in columns:
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_ddl}"))
        if "intake_source" in existing_tables:
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_intake_intake_source_webhook_token "
                    "ON intake_source (webhook_token)"
                )
            )


class IntakeDatabase:
    """Dedicated database instance isolated from the core FinGuard ledger database."""

    def __init__(self, url: str, **engine_kwargs: Any):
        self.url = url
        self.engine = make_engine(url, **engine_kwargs)
        self._sessions = sessionmaker(self.engine, expire_on_commit=False)
        IntakeBase.metadata.create_all(self.engine)
        _ensure_schema_upgrades(self.engine)

    @contextmanager
    def session(self) -> Iterator[Session]:
        with self._sessions() as session, session.begin():
            yield session

    def dispose(self) -> None:
        self.engine.dispose()
