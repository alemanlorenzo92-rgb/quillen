"""Application configuration loaded from environment variables."""
from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_version: str = "2.0.0"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/distrilab"

    jwt_secret_key: str = ""
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 480

    cors_origins: str = "https://quillen-production.up.railway.app,http://localhost:8000,http://127.0.0.1:8000"

    initial_admin_email: str = "admin@distrilab.com.ar"
    initial_admin_name: str = "Administrador Distrilab"
    initial_admin_password: str = "Distrilab2026!"

    upload_dir: str = "uploads"
    max_upload_size_mb: int = 10

    bna_sync_enabled: bool = True
    bna_sync_interval_hours: int = 12

    # Meta WhatsApp Business Cloud API (configured when Distrilab provides credentials)
    whatsapp_api_enabled: bool = False
    whatsapp_api_version: str = "v21.0"
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: str = ""
    whatsapp_verify_token: str = ""
    whatsapp_app_secret: str = ""
    whatsapp_team_notify_phone: str = ""
    whatsapp_public_number: str = "5493584867666"

    @property
    def sqlalchemy_database_url(self) -> str:
        url = self.database_url.strip()
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg://", 1)
        if url.startswith("postgresql://") and "+psycopg" not in url:
            return url.replace("postgresql://", "postgresql+psycopg://", 1)
        return url

    @property
    def effective_jwt_secret(self) -> str:
        if self.jwt_secret_key and len(self.jwt_secret_key) >= 32:
            return self.jwt_secret_key
        # Deterministic fallback only for local/test runs if env var missing;
        # in production Railway should set JWT_SECRET_KEY.
        if not hasattr(self, "_ephemeral_secret"):
            object.__setattr__(self, "_ephemeral_secret", secrets.token_urlsafe(48))
        return getattr(self, "_ephemeral_secret")

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def upload_path(self) -> Path:
        p = Path(self.upload_dir)
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def whatsapp_credentials_configured(self) -> bool:
        return bool(
            self.whatsapp_api_enabled
            and self.whatsapp_phone_number_id.strip()
            and self.whatsapp_access_token.strip()
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
