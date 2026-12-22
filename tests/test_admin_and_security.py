"""Tests for admin authentication, RBAC permissions, CRUD, SQLi safety, and audit trail."""
from __future__ import annotations

from fastapi.testclient import TestClient


def test_admin_routes_require_authentication(client: TestClient):
    for path in ("/api/admin/dashboard", "/api/admin/orders", "/api/admin/products", "/api/admin/users", "/api/admin/config"):
        r = client.get(path)
        assert r.status_code == 401, f"Expected 401 on {path}, got {r.status_code}"


def test_rbac_ventas_cannot_create_users_or_edit_config(client: TestClient, admin_headers: dict[str, str]):
    # Superadmin creates a 'ventas' user
    u_resp = client.post(
        "/api/admin/users",
        headers=admin_headers,
        json={
            "email": "ventas@distrilab.com.ar",
            "full_name": "Agustín Ventas",
            "password": "VentasPassword123!",
            "role_code": "ventas",
        },
    )
    assert u_resp.status_code == 201

    login = client.post(
        "/api/auth/login",
        json={"email": "ventas@distrilab.com.ar", "password": "VentasPassword123!"},
    )
    assert login.status_code == 200
    v_headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    # Ventas CAN read orders and dashboard
    assert client.get("/api/admin/dashboard", headers=v_headers).status_code == 200
    assert client.get("/api/admin/orders", headers=v_headers).status_code == 200

    # Ventas CANNOT create users or mutate commercial config
    assert client.post(
        "/api/admin/users",
        headers=v_headers,
        json={"email": "hacker@x.com", "full_name": "No", "password": "Password123!", "role_code": "superadmin"},
    ).status_code == 403
    assert client.put("/api/admin/config", headers=v_headers, json={"free_shipping_min_usd": 1}).status_code == 403


def test_full_product_category_crud_and_audit_log(client: TestClient, admin_headers: dict[str, str]):
    # Create category
    c_resp = client.post(
        "/api/admin/categories",
        headers=admin_headers,
        json={"name": "EQUIPAMIENTO", "description": "Equipos de laboratorio", "sort_order": 5},
    )
    assert c_resp.status_code == 201
    cat_id = c_resp.json()["id"]

    # Create product with 2 variants
    p_resp = client.post(
        "/api/admin/products",
        headers=admin_headers,
        json={
            "sku": "90010010000",
            "name": "Micropipeta monocanal volumen variable",
            "category_id": cat_id,
            "subcategory": "Pipetas",
            "iva_rate": 10.5,
            "stock_status": "ok",
            "is_controlled": False,
            "is_new": True,
            "variants": [
                {"label": "10–100 uL", "sku": "90010010001", "price_usd": 120.50},
                {"label": "100–1000 uL", "sku": "90010010002", "price_usd": 135.00},
            ],
        },
    )
    assert p_resp.status_code == 201
    pid = p_resp.json()["id"]
    assert len(p_resp.json()["variants"]) == 2

    # Upload product image
    img_resp = client.post(
        f"/api/admin/products/{pid}/upload-image",
        headers=admin_headers,
        files={"file": ("pipeta.png", b"\x89PNG\r\n\x1a\nfake", "image/png")},
    )
    assert img_resp.status_code == 200
    assert img_resp.json()["url"].startswith("/uploads/products/")

    # Deactivate product
    del_resp = client.delete(f"/api/admin/products/{pid}", headers=admin_headers)
    assert del_resp.status_code == 200

    # Verify audit trail logged actions
    logs = client.get("/api/admin/audit-logs", headers=admin_headers).json()
    actions = {l["action"] for l in logs}
    assert "category.create" in actions
    assert "product.create" in actions
    assert "product.deactivate" in actions


def test_sql_injection_probe_is_safely_parameterized(client: TestClient):
    r = client.get("/api/catalog", params={"q": "'; DROP TABLE products; --"})
    assert r.status_code == 200
    assert r.json()["total"] == 0
    # Verify products table still intact with all 46 products
    assert client.get("/api/catalog").json()["total"] == 46
