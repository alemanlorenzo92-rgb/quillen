"""Tests for WhatsApp orders, mixed controlled SEDRONAR/RENPRE separation, idempotency, quotes & regret."""
from __future__ import annotations

from fastapi.testclient import TestClient


def test_mixed_order_controlled_and_common_separation_and_idempotency(
    client: TestClient, admin_headers: dict[str, str]
):
    cat = client.get("/api/catalog").json()["products"]
    common_p = next(p for p in cat if not p["is_controlled"] and p["stock_status"] == "ok")
    confirm_p = next(p for p in cat if not p["is_controlled"] and p["stock_status"] == "confirm")
    ctrl_p = next(p for p in cat if p["is_controlled"] and p["stock_status"] == "ok")

    payload = {
        "items": [
            {"product_id": common_p["id"], "variant_id": common_p["variants"][0]["id"], "quantity": 3},
            {"product_id": confirm_p["id"], "variant_id": confirm_p["variants"][0]["id"], "quantity": 1},
            {"product_id": ctrl_p["id"], "variant_id": ctrl_p["variants"][0]["id"], "quantity": 2},
        ],
        "customer": {
            "customer_type": "publico",
            "full_name": "Mariela Sosa",
            "email": "compras@hospitalrio4.gob.ar",
            "phone": "+54 9 358 412-3344",
            "organization": "Hospital Regional San Antonio de Padua",
            "cuit_dni": "30-99925343-8",
            "city": "Río Cuarto",
            "province": "Córdoba",
            "postal_code": "5800",
            "expediente_oc": "Exp. 0425-118/26",
        },
        "delivery_mode": "Envío a domicilio",
        "notes": "Entregar en laboratorio central",
        "idempotency_key": "idem-mixed-001",
    }

    r1 = client.post("/api/orders", json=payload)
    assert r1.status_code == 201
    o1 = r1.json()
    assert o1["number"] == "DL-000001"
    assert o1["budget_number"] == "P-000001"
    assert o1["has_controlled_items"] is True
    assert o1["has_common_items"] is True
    assert o1["common_items_can_proceed"] is True
    assert o1["controlled_status"] == "Parcial (comunes avanzan)"
    assert "Productos comunes:" in o1["whatsapp_message"]
    assert "Productos que requieren habilitación:" in o1["whatsapp_message"]
    assert "SEDRONAR/RENPRE" in o1["whatsapp_message"]
    assert "pueden avanzar con los productos comunes" in o1["whatsapp_message"]
    assert o1["budget_number"] in o1["whatsapp_message"]
    assert o1["whatsapp_url"].startswith("https://wa.me/")

    # Duplicate submit with same idempotency_key must NOT create a duplicate order
    r2 = client.post("/api/orders", json=payload)
    assert r2.status_code == 201
    assert r2.json()["number"] == o1["number"]

    # Budget PDF matches stored order
    budget = client.get(f"/api/budgets/{o1['budget_number']}").json()
    assert budget["total_usd"] == o1["total_usd"]
    assert budget["exchange_rate_ars"] == o1["exchange_rate_ars"]
    assert budget["iva_total_usd"] == o1["iva_total_usd"]

    # Upload SEDRONAR PDF document for the order
    up = client.post(
        f"/api/orders/{o1['number']}/documents",
        data={"document_type": "Inscripción SEDRONAR / RENPRE"},
        files={"file": ("constancia-sedronar.pdf", b"%PDF-1.4 fake pdf content", "application/pdf")},
    )
    assert up.status_code == 201
    doc_id = up.json()["id"]

    # Reject disallowed executable file extension
    bad_up = client.post(
        f"/api/orders/{o1['number']}/documents",
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
    )
    assert bad_up.status_code == 400

    # Admin approves the SEDRONAR document
    rev = client.patch(
        f"/api/admin/documents/{doc_id}",
        headers=admin_headers,
        json={"status": "Aprobada", "review_notes": "Constancia vigente verificada"},
    )
    assert rev.status_code == 200
    assert rev.json()["order_controlled_status"] == "Aprobada"


def test_volume_quote_and_regret_request_persistence(client: TestClient, admin_headers: dict[str, str]):
    q_resp = client.post(
        "/api/quotes",
        json={
            "quote_type": "volumen",
            "product_name_free": "Tips amarillos 200 uL",
            "quantity": 250,
            "contact_name": "Diego Paredes",
            "contact_info": "compras@biocordoba.com.ar",
            "organization": "Laboratorio Biocórdoba SRL",
            "notes": "Compra anual",
        },
    )
    assert q_resp.status_code == 201
    assert q_resp.json()["number"] == "CV-0001"
    qid = q_resp.json()["id"]

    rep = client.patch(
        f"/api/admin/quotes/{qid}",
        headers=admin_headers,
        json={"status": "Respondida", "admin_response": "US$ 5,80 + IVA por bolsa x 1000"},
    )
    assert rep.status_code == 200
    assert rep.json()["status"] == "Respondida"

    reg = client.post(
        "/api/regret",
        json={"order_number": "DL-000001", "email": "cliente@laboratorio.com", "reason": "Cambio de especificación"},
    )
    assert reg.status_code == 201
    assert reg.json()["code"].startswith("AR-")
