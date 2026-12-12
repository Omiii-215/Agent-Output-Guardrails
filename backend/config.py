"""Runtime configuration.

Values come from environment variables prefixed ``FINGUARD_``. The development
identity stub is only permitted in ``development`` and ``test`` environments;
any other environment refuses to start with it enabled (see ADR README).
"""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

Environment = Literal["development", "test", "staging", "production"]

_STUB_ALLOWED: frozenset[str] = frozenset({"development", "test"})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FINGUARD_", env_file=".env", extra="ignore")

    env: Environment = "development"
    database_url: str = "sqlite:///var/finguard.sqlite3"
    # Physically separated database for automatically collected & updated invoices
    # before they are allowed into the core financial verification database.
    intake_database_url: str = "sqlite:///var/finguard_intake.sqlite3"
    intake_watch_root: Path = Path("var/inbox")
    intake_poll_seconds: int = Field(default=4, ge=1, le=3600)
    auto_poll_enabled: bool = True
    # Owner credentials for migrations/seeding; the runtime URL must not own tables.
    database_admin_url: str | None = None
    object_store_path: Path = Path("var/objects")
    # "database" keeps uploaded documents in PostgreSQL, for hosts without a shared disk.
    object_store: Literal["local", "database"] = "local"
    # Serverless hosts: one connection per request and no server-side prepared
    # statements, so a transaction-pooling proxy (for example Neon's) works.
    serverless_db: bool = False

    # Identity
    dev_identity_enabled: bool = True
    oidc_issuer: str | None = None
    oidc_audience: str | None = None

    # Uploads and object grants
    object_grant_secret: str = "dev-object-grant-secret"
    object_grant_ttl_seconds: int = Field(default=300, gt=0, le=3600)
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, gt=0)
    allowed_media_types: tuple[str, ...] = (
        "application/pdf",
        "text/csv",
        "text/plain",
        "image/png",
        "image/jpeg",
    )

    # AI and providers
    model_provider: Literal["fake", "bedrock"] = "fake"
    bedrock_model_id: str | None = None
    bedrock_guardrail_id: str | None = None
    bedrock_guardrail_version: str | None = None
    bedrock_region: str = "ap-south-1"
    model_timeout_seconds: float = 30.0
    model_max_input_chars: int = 40_000

    # Optional Google OAuth2 client for 1-click Gmail API connection in the dashboard
    google_oauth_client_id: str | None = None
    google_oauth_client_secret: str | None = None
    google_oauth_redirect_uri: str | None = None
    public_api_url: str | None = None

    # Field-level encryption for restricted data (beneficiary account numbers).
    field_encryption_key: str = "dev-field-key-0123456789abcdef0123456789abcdef"

    # Payment simulator / webhooks
    simulator_webhook_secret: str = "dev-simulator-secret"
    # Access key for the separate bank portal (/bank) where the simulated bank
    # approves or rejects payments FinGuard sent it.
    bank_portal_key: str = "dev-bank-portal-key"

    # Jobs
    job_lease_seconds: int = 60
    job_max_attempts: int = 5
    # Process queued jobs at the end of each API request instead of in a
    # separate worker. For hosts that cannot run a long-lived worker process.
    inline_jobs: bool = False
    inline_jobs_max: int = Field(default=50, gt=0)

    # CORS for the web app
    web_origin: str = "http://localhost:3000"

    @model_validator(mode="after")
    def _guard_dev_identity(self) -> Settings:
        if self.dev_identity_enabled and self.env not in _STUB_ALLOWED:
            raise ValueError(
                "The development identity stub cannot be enabled in "
                f"'{self.env}'. Configure OIDC instead."
            )
        if self.env in ("staging", "production"):
            for name in (
                "simulator_webhook_secret",
                "object_grant_secret",
                "field_encryption_key",
                "bank_portal_key",
            ):
                if getattr(self, name).startswith("dev-"):
                    raise ValueError(f"Set FINGUARD_{name.upper()} outside development.")
        # Serverless hosts (e.g. Vercel) mount the code directory read-only;
        # fall back to writable /tmp when no external intake DB URL is set.
        if (self.serverless_db or os.environ.get("VERCEL")) and (
            self.intake_database_url == "sqlite:///var/finguard_intake.sqlite3"
        ):
            self.intake_database_url = "sqlite:////tmp/finguard_intake.sqlite3"
        if (self.serverless_db or os.environ.get("VERCEL")) and (
            self.intake_watch_root == Path("var/inbox")
        ):
            self.intake_watch_root = Path("/tmp/finguard_inbox")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
