"""Full end-to-end journey test:
Cliente -> Catálogo -> Carrito -> Presupuesto PDF -> Pedido -> WhatsApp -> Panel -> Revisión -> Facturación -> Pago -> Despacho.
"""
from __future__ import annotations

from fastapi.testclient import TestClient


def test_complete_end_to_end_lifecycle(client: TestClient, admin_headers: dict[str, str]):
    # 1. Health check
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["database"] == "connected"
    assert health.json()["active_products"] == 46

    # 2. Client browses catalog and builds mixed cart (21% + 10.5% + controlled)
    prods = client.get("/api/catalog").json()["products"]
    tips = next(p for p in prods if "Tips amarillos sin corona" in p["name"])
    agar = next(p for p in prods if "Agar Bacteriologico" in p["name"])
    aceto = next(p for p in prods if "Acetonitrilo HPLC" in p["name"])

    cart = [
        {"product_id": tips["id"], "variant_id": tips["variants"][0]["id"], "quantity": 10},
        {"product_id": agar["id"], "variant_id": agar["variants"][0]["id"], "quantity": 1},
        {"product_id": aceto["id"], "variant_id": aceto["variants"][0]["id"], "quantity": 2},
    ]

    # 3. Authoritative pricing check (volume discount + free shipping + mixed IVA)
    pricing = client.post("/api/pricing/calculate", json={"items": cart}).json()
    assert pricing["volume_discount_applied"] is True
    assert pricing["free_shipping_qualified"] is True
    assert pricing["has_controlled_items"] is True
    assert "21" in pricing["iva_breakdown"] and "10.5" in pricing["iva_breakdown"]

    # 4. Client submits order (persisted BEFORE WhatsApp)
    order_resp = client.post(
        "/api/orders",
        json={
            "items": cart,
            "customer": {
                "customer_type": "publico",
                "full_name": "Dra. Lucía Ferrero",
                "email": "compras@unrc.edu.ar",
                "phone": "+54 9 358 455-7788",
                "organization": "UNRC · Facultad de Agronomía",
                "cuit_dni": "30-58676219-9",
                "iva_condition": "Exento",
                "city": "Río Cuarto",
                "province": "Córdoba",
                "postal_code": "5800",
                "expediente_oc": "OC-2026-0891",
            },
            "delivery_mode": "Retiro en Río Cuarto",
            "notes": "Retira mensajería de facultad",
            "idempotency_key": "e2e-lifecycle-001",
        },
    )
    assert order_resp.status_code == 201
    order = order_resp.json()
    order_num = order["number"]
    budget_num = order["budget_number"]
    assert order["status"] == "Recibido"
    assert order["total_usd"] == pricing["total_usd"]

    # 5. Download formal PDF and verify valid binary PDF
    pdf = client.get(f"/api/budgets/{budget_num}/pdf")
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF-")

    # 6. Admin reviews order in panel -> approves controlled item -> Confirmado -> Facturado -> Pagado -> Despachado
    detail = client.get(f"/api/admin/orders/{order_num}", headers=admin_headers).json()
    ctrl_item = next(i for i in detail["items"] if i["is_controlled"])

    assert client.patch(
        f"/api/admin/orders/{order_num}/items/{ctrl_item['id']}",
        headers=admin_headers,
        json={"item_status": "Habilitación aprobada", "confirmed_quantity": 2},
    ).status_code == 200

    # Confirmado
    r_conf = client.patch(
        f"/api/admin/orders/{order_num}",
        headers=admin_headers,
        json={"status": "Confirmado", "history_note": "Stock y habilitación SEDRONAR confirmados"},
    )
    assert r_conf.status_code == 200
    assert r_conf.json()["status"] == "Confirmado"
    assert r_conf.json()["controlled_status"] == "Aprobada"

    # Facturado
    r_inv = client.patch(
        f"/api/admin/orders/{order_num}",
        headers=admin_headers,
        json={"status": "Facturado", "invoice_number": "B-0003-00001501", "payment_method": "Transferencia"},
    )
    assert r_inv.status_code == 200
    assert r_inv.json()["status"] == "Facturado"
    assert r_inv.json()["invoice_number"] == "B-0003-00001501"

    # Pagado
    r_paid = client.patch(
        f"/api/admin/orders/{order_num}",
        headers=admin_headers,
        json={"status": "Pagado", "history_note": "Transferencia acreditada"},
    )
    assert r_paid.status_code == 200
    assert r_paid.json()["status"] == "Pagado"

    # Despachado
    r_disp = client.patch(
        f"/api/admin/orders/{order_num}",
        headers=admin_headers,
        json={"status": "Despachado", "tracking_number": "Retiro confirmado remito #442"},
    )
    assert r_disp.status_code == 200
    final_order = r_disp.json()
    assert final_order["status"] == "Despachado"
    assert final_order["tracking_number"] == "Retiro confirmado remito #442"
    assert len(final_order["history"]) >= 5

    # Dashboard reflects completed lifecycle
    dash = client.get("/api/admin/dashboard", headers=admin_headers).json()
    assert dash["kpis"]["orders_despachado"] == 1
    assert dash["kpis"]["budgets_issued"] >= 1
