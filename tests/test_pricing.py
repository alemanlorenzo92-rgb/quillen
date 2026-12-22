"""Tests for the commercial pricing engine (USD, BNA rate, mixed IVA 21%/10.5%, volume discount, free shipping)."""
from __future__ import annotations

from fastapi.testclient import TestClient


def test_mixed_iva_21_and_105_in_same_cart(client: TestClient):
    cat = client.get("/api/catalog").json()["products"]
    p21 = next(p for p in cat if p["iva_rate"] == 21.0 and p["stock_status"] == "ok")
    p105 = next(p for p in cat if p["iva_rate"] == 10.5 and p["stock_status"] == "ok")

    resp = client.post(
        "/api/pricing/calculate",
        json={
            "items": [
                {"product_id": p21["id"], "variant_id": p21["variants"][0]["id"], "quantity": 2},
                {"product_id": p105["id"], "variant_id": p105["variants"][0]["id"], "quantity": 1},
            ]
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "21" in data["iva_breakdown"]
    assert "10.5" in data["iva_breakdown"]
    expected_net = round(p21["variants"][0]["price_usd"] * 2 + p105["variants"][0]["price_usd"], 2)
    assert data["net_usd"] == expected_net
    expected_iva21 = round(p21["variants"][0]["price_usd"] * 2 * 0.21, 2)
    expected_iva105 = round(p105["variants"][0]["price_usd"] * 0.105, 2)
    assert data["iva_total_usd"] == round(expected_iva21 + expected_iva105, 2)
    assert data["total_usd"] == round(expected_net + expected_iva21 + expected_iva105, 2)
    assert data["total_ars_ref"] == round(data["total_usd"] * data["exchange_rate_ars"], 2)


def test_volume_discount_and_free_shipping_thresholds(client: TestClient):
    cat = client.get("/api/catalog").json()["products"]
    # Agar Bacteriologico is US$ 424.32 (IVA 10.5%) -> qty 1 triggers free shipping (>=300), qty 2 (>=600) triggers 10% volume discount
    agar = next(p for p in cat if "Agar Bacteriologico" in p["name"])

    r1 = client.post(
        "/api/pricing/calculate",
        json={"items": [{"product_id": agar["id"], "variant_id": agar["variants"][0]["id"], "quantity": 1}]},
    ).json()
    assert r1["free_shipping_qualified"] is True
    assert r1["free_shipping_missing_usd"] == 0.0
    assert r1["volume_discount_applied"] is False
    assert r1["volume_discount_missing_usd"] > 0

    r2 = client.post(
        "/api/pricing/calculate",
        json={"items": [{"product_id": agar["id"], "variant_id": agar["variants"][0]["id"], "quantity": 2}]},
    ).json()
    assert r2["volume_discount_applied"] is True
    assert r2["volume_discount_pct"] == 10.0
    assert r2["volume_discount_usd"] > 0
    assert r2["net_usd"] < r2["subtotal_list_usd"]


def test_out_of_stock_product_rejected_in_cart_pricing(client: TestClient):
    cat = client.get("/api/catalog").json()["products"]
    out_prod = next(p for p in cat if p["stock_status"] == "out")
    resp = client.post(
        "/api/pricing/calculate",
        json={"items": [{"product_id": out_prod["id"], "variant_id": out_prod["variants"][0]["id"], "quantity": 1}]},
    )
    assert resp.status_code == 400
    assert "sin stock" in resp.json()["detail"].lower()
