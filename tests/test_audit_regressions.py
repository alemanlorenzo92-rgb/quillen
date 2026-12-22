"""Regression tests for every bug detected during the Distrilab v2.0 comprehensive audit."""
from __future__ import annotations

import jwt
from fastapi.testclient import TestClient

from app.config import get_settings
from app.security import rate_limiter


def test_aud_cat_01_search_matches_variant_sku_and_label(client: TestClient):
    # Probeta 1000 mL variant SKU is 20020020000 (product SKU is 20020010000)
    res = client.get("/api/catalog", params={"q": "20020020000"})
    assert res.status_code == 200
    assert res.json()["total"] == 1
    assert "Probeta" in res.json()["products"][0]["name"]


def test_aud_cart_01_enforces_numeric_stock_qty(client: TestClient, admin_headers: dict[str, str]):
    cat = client.get("/api/catalog").json()["products"]
    p0 = cat[0]
    r_upd = client.put(f"/api/admin/products/{p0['id']}", headers=admin_headers, json={"stock_qty": 3})
    assert r_upd.status_code == 200

    r_over = client.post(
        "/api/pricing/calculate",
        json={"items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 10}]},
    )
    assert r_over.status_code == 400
    assert "Stock insuficiente" in r_over.json()["detail"]

    r_ok = client.post(
        "/api/pricing/calculate",
        json={"items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 3}]},
    )
    assert r_ok.status_code == 200


def test_aud_adm_01_order_search_finds_by_customer_org_and_cuit(client: TestClient, admin_headers: dict[str, str]):
    cat = client.get("/api/catalog").json()["products"]
    p0 = next(p for p in cat if p["stock_status"] == "ok")
    client.post(
        "/api/orders",
        json={
            "items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 2}],
            "customer": {
                "full_name": "Bioq. Laura Ferreyra",
                "organization": "Hospital San Antonio de Padua",
                "cuit_dni": "30-99925343-8",
                "email": "laura@hospital.gob.ar",
            },
        },
    )
    by_org = client.get("/api/admin/orders", headers=admin_headers, params={"q": "San Antonio"}).json()
    by_cuit = client.get("/api/admin/orders", headers=admin_headers, params={"q": "30-99925343-8"}).json()
    assert len(by_org) == 1
    assert len(by_cuit) == 1


def test_aud_sec_01_upload_rejects_spoofed_magic_bytes_and_path_traversal(client: TestClient):
    cat = client.get("/api/catalog").json()["products"]
    p0 = next(p for p in cat if p["stock_status"] == "ok")
    ord_num = client.post(
        "/api/orders",
        json={"items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 1}]},
    ).json()["number"]

    spoof = client.post(
        f"/api/orders/{ord_num}/documents",
        files={"file": ("../../evil.pdf", b"<html><script>alert(1)</script></html>", "application/pdf")},
    )
    assert spoof.status_code == 400
    assert "no coincide" in spoof.json()["detail"].lower()

    real_pdf = client.post(
        f"/api/orders/{ord_num}/documents",
        files={"file": ("constancia.pdf", b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "application/pdf")},
    )
    assert real_pdf.status_code == 201


def test_aud_sec_02_webhook_blocked_in_production_without_app_secret(client: TestClient, monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("WHATSAPP_APP_SECRET", "")
    get_settings.cache_clear()
    try:
        r = client.post("/api/webhooks/whatsapp", json={"entry": []})
        assert r.status_code == 503
    finally:
        monkeypatch.setenv("APP_ENV", "test")
        monkeypatch.setenv("WHATSAPP_APP_SECRET", "test-app-secret-dl")
        get_settings.cache_clear()


def test_aud_sec_03_jwt_alg_none_and_tampered_rejected(client: TestClient):
    bad_none = jwt.encode({"sub": "1", "role": "superadmin"}, "", algorithm="none")
    assert client.get("/api/admin/dashboard", headers={"Authorization": f"Bearer {bad_none}"}).status_code == 401
    assert client.get("/api/admin/dashboard", headers={"Authorization": "Bearer invalid.jwt.token"}).status_code == 401


def test_aud_sec_04_public_order_and_budget_get_masks_pii(client: TestClient, admin_headers: dict[str, str]):
    cat = client.get("/api/catalog").json()["products"]
    p0 = next(p for p in cat if p["stock_status"] == "ok")
    created = client.post(
        "/api/orders",
        json={
            "items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 1}],
            "customer": {
                "full_name": "Diego Paredes",
                "email": "diego@biocordoba.com.ar",
                "phone": "+54 9 351 600-1122",
                "cuit_dni": "30-71655432-9",
            },
        },
    ).json()
    # Creation response returns full data to caller
    assert created["customer_snapshot"]["email"] == "diego@biocordoba.com.ar"

    # Unauthenticated GET masks sensitive PII
    pub_order = client.get(f"/api/orders/{created['number']}").json()
    assert pub_order["customer_snapshot"]["email"] == "[protegido]"
    assert pub_order["customer_snapshot"]["phone"] == "[protegido]"
    assert pub_order["customer_snapshot"]["cuit_dni"] == "[protegido]"

    pub_budget = client.get(f"/api/budgets/{created['budget_number']}").json()
    assert pub_budget["customer_snapshot"]["email"] == "[protegido]"

    # Admin endpoint retains full unmasked PII
    adm_order = client.get(f"/api/admin/orders/{created['number']}", headers=admin_headers).json()
    assert adm_order["customer_snapshot"]["email"] == "diego@biocordoba.com.ar"


def test_aud_val_01_and_03_invalid_email_and_zero_price_rejected(client: TestClient, admin_headers: dict[str, str]):
    cat = client.get("/api/catalog").json()["products"]
    p0 = next(p for p in cat if p["stock_status"] == "ok")
    r_mail = client.post(
        "/api/orders",
        json={
            "items": [{"product_id": p0["id"], "variant_id": p0["variants"][0]["id"], "quantity": 1}],
            "customer": {"full_name": "Test", "email": "not-an-email"},
        },
    )
    assert r_mail.status_code == 422

    r_zero = client.post(
        "/api/admin/products",
        headers=admin_headers,
        json={
            "sku": "ZERO-999",
            "name": "Zero Price Test",
            "category_id": 1,
            "iva_rate": 21,
            "variants": [{"label": "u", "price_usd": 0}],
        },
    )
    assert r_zero.status_code == 422


def test_aud_sec_05_login_rate_limiting(client: TestClient):
    rate_limiter.reset()
    statuses = [
        client.post("/api/auth/login", json={"email": "nope@x.com", "password": "wrongpassword"}).status_code
        for _ in range(12)
    ]
    assert statuses[:10] == [401] * 10
    assert statuses[10] == 429
    rate_limiter.reset()
