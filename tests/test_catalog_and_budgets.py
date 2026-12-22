"""Tests for seeded 46-product catalog, search, sequential budgets, real PDF generation, and immutability."""
from __future__ import annotations

from fastapi.testclient import TestClient


def test_initial_catalog_46_products_and_search(client: TestClient):
    root = client.get("/")
    assert root.status_code == 200
    assert "text/html" in root.headers["content-type"]
    assert "Distrilab" in root.text

    resp = client.get("/api/catalog")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 46
    assert sum(len(p["variants"]) for p in data["products"]) == 58

    # Search by SKU
    by_sku = client.get("/api/catalog?q=10050030000").json()
    assert by_sku["total"] == 1
    assert "Tips amarillos sin corona" in by_sku["products"][0]["name"]

    # Filter controlled products
    ctrl = client.get("/api/catalog?special=controlled").json()
    assert ctrl["total"] == 4


def test_budget_sequential_numbering_pdf_and_immutability_after_rate_change(
    client: TestClient, admin_headers: dict[str, str]
):
    cat = client.get("/api/catalog").json()["products"]
    p1 = next(p for p in cat if p["sku"] == "20020010000")

    b1 = client.post(
        "/api/budgets",
        json={
            "items": [{"product_id": p1["id"], "variant_id": p1["variants"][0]["id"], "quantity": 5}],
            "customer": {
                "customer_type": "publico",
                "full_name": "Mariela Sosa",
                "organization": "Hospital Regional San Antonio de Padua",
                "cuit_dni": "30-99925343-8",
                "expediente_oc": "Exp. 0425-118/26",
            },
            "delivery_mode": "Envío a domicilio",
        },
    )
    assert b1.status_code == 201
    budget1 = b1.json()
    assert budget1["number"] == "P-000001"
    orig_rate = budget1["exchange_rate_ars"]
    orig_ars = budget1["total_ars_ref"]
    orig_total_usd = budget1["total_usd"]

    # Second budget increments sequentially with no duplicates
    b2 = client.post(
        "/api/budgets",
        json={"items": [{"product_id": p1["id"], "variant_id": p1["variants"][0]["id"], "quantity": 1}]},
    )
    assert b2.status_code == 201
    assert b2.json()["number"] == "P-000002"

    # Download real binary PDF
    pdf_resp = client.get(f"/api/budgets/{budget1['number']}/pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    assert pdf_resp.content.startswith(b"%PDF-")
    assert len(pdf_resp.content) > 1500

    # Admin changes USD exchange rate AND product price afterwards
    r_rate = client.post(
        "/api/admin/exchange-rates/manual",
        headers=admin_headers,
        json={"rate_ars": 2500.0, "notes": "Test cambio posterior"},
    )
    assert r_rate.status_code == 200

    r_prod = client.put(
        f"/api/admin/products/{p1['id']}",
        headers=admin_headers,
        json={
            "variants": [
                {"id": p1["variants"][0]["id"], "label": p1["variants"][0]["label"], "sku": p1["variants"][0]["sku"], "price_usd": 999.0}
            ]
        },
    )
    assert r_prod.status_code == 200

    # Verify previously issued budget is 100% UNCHANGED!
    fetched = client.get(f"/api/budgets/{budget1['number']}").json()
    assert fetched["exchange_rate_ars"] == orig_rate
    assert fetched["total_ars_ref"] == orig_ars
    assert fetched["total_usd"] == orig_total_usd
