"""Shared pytest fixtures for Distrilab full-stack integration tests."""
from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

os.environ["APP_ENV"] = "test"
os.environ["BNA_SYNC_ENABLED"] = "false"
os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-distrilab-automated-suite-64-bytes-minimum-ok"
os.environ["INITIAL_ADMIN_EMAIL"] = "admin@distrilab.com.ar"
os.environ["INITIAL_ADMIN_PASSWORD"] = "TestAdmin2026!"
os.environ["WHATSAPP_VERIFY_TOKEN"] = "test-verify-token-dl"
os.environ["WHATSAPP_APP_SECRET"] = "test-app-secret-dl"
os.environ["WHATSAPP_API_ENABLED"] = "false"

from app.config import get_settings

get_settings.cache_clear()

from app.database import Base, get_db
from app.main import app
from app.security import rate_limiter
from app.services.seed import run_initial_seed


@pytest.fixture()
def db_session(tmp_path: Path):
    db_file = tmp_path / "test_distrilab.db"
    engine = create_engine(f"sqlite:///{db_file}", connect_args={"check_same_thread": False}, future=True)
    Base.metadata.create_all(bind=engine)
    TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    db = TestingSessionLocal()
    run_initial_seed(db, try_live_rate=False)
    rate_limiter.reset()
    try:
        yield db
    finally:
        db.close()
        engine.dispose()


@pytest.fixture()
def client(db_session, tmp_path: Path, monkeypatch):
    monkeypatch.setenv("UPLOAD_DIR", str(tmp_path / "uploads"))
    get_settings.cache_clear()

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture()
def admin_headers(client: TestClient) -> dict[str, str]:
    resp = client.post(
        "/api/auth/login",
        json={"email": "admin@distrilab.com.ar", "password": "TestAdmin2026!"},
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}
