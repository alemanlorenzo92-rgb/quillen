"""Tests for Meta WhatsApp Business Cloud API webhooks, auto-replies, HMAC signature & deduplication."""
from __future__ import annotations

import hashlib
import hmac
import json

from fastapi.testclient import TestClient


def _sign(body: bytes, secret: str = "test-app-secret-dl") -> str:
    return "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def test_meta_webhook_verification_and_signature_rejection(client: TestClient):
    ok = client.get(
        "/api/webhooks/whatsapp",
        params={"hub.mode": "subscribe", "hub.verify_token": "test-verify-token-dl", "hub.challenge": "123456"},
    )
    assert ok.status_code == 200
    assert ok.text == "123456"

    bad = client.get(
        "/api/webhooks/whatsapp",
        params={"hub.mode": "subscribe", "hub.verify_token": "wrong-token", "hub.challenge": "123456"},
    )
    assert bad.status_code == 403

    # Invalid HMAC signature on POST rejected
    bad_post = client.post(
        "/api/webhooks/whatsapp",
        content=b"{}",
        headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=deadbeef"},
    )
    assert bad_post.status_code == 403


def test_webhook_triggers_exact_two_auto_replies_and_deduplicates(client: TestClient, admin_headers: dict[str, str]):
    cat = client.get("/api/catalog").json()["products"]
    normal_p = next(p for p in cat if not p["is_controlled"] and p["stock_status"] == "ok")
    ctrl_p = next(p for p in cat if p["is_controlled"] and p["stock_status"] == "ok")

    # 1. Create a normal order
    o_norm = client.post(
        "/api/orders",
        json={
            "items": [{"product_id": normal_p["id"], "variant_id": normal_p["variants"][0]["id"], "quantity": 2}],
            "customer": {"full_name": "Diego Paredes", "phone": "5493516001122"},
            "delivery_mode": "Mi transporte habitual",
        },
    ).json()

    # 2. Create a controlled order
    o_ctrl = client.post(
        "/api/orders",
        json={
            "items": [{"product_id": ctrl_p["id"], "variant_id": ctrl_p["variants"][0]["id"], "quantity": 1}],
            "customer": {"full_name": "Mariela Sosa", "phone": "5493584123344"},
            "delivery_mode": "Envío a domicilio",
        },
    ).json()

    # Send inbound Meta webhook for normal order
    wh_norm = {
        "entry": [
            {
                "changes": [
                    {
                        "value": {
                            "messages": [
                                {
                                    "id": "wamid.NORMAL001",
                                    "from": "5493516001122",
                                    "text": {"body": f"Hola Distrilab, Presupuesto N.º {o_norm['budget_number']}"},
                                }
                            ]
                        }
                    }
                ]
            }
        ]
    }
    raw1 = json.dumps(wh_norm).encode("utf-8")
    res1 = client.post("/api/webhooks/whatsapp", content=raw1, headers={"Content-Type": "application/json", "X-Hub-Signature-256": _sign(raw1)})
    assert res1.status_code == 200
    assert res1.json()["processed"] == 1
    assert res1.json()["auto_replies"] == 1

    # Re-sending identical Meta message ID must be deduplicated
    res1_dup = client.post("/api/webhooks/whatsapp", content=raw1, headers={"Content-Type": "application/json", "X-Hub-Signature-256": _sign(raw1)})
    assert res1_dup.status_code == 200
    assert res1_dup.json()["duplicates"] == 1
    assert res1_dup.json()["auto_replies"] == 0

    # Send inbound Meta webhook for controlled order
    wh_ctrl = {
        "entry": [
            {
                "changes": [
                    {
                        "value": {
                            "messages": [
                                {
                                    "id": "wamid.CTRL001",
                                    "from": "5493584123344",
                                    "text": {"body": f"Hola Distrilab, Presupuesto N.º {o_ctrl['budget_number']}"},
                                }
                            ]
                        }
                    }
                ]
            }
        ]
    }
    raw2 = json.dumps(wh_ctrl).encode("utf-8")
    res2 = client.post("/api/webhooks/whatsapp", content=raw2, headers={"Content-Type": "application/json", "X-Hub-Signature-256": _sign(raw2)})
    assert res2.status_code == 200
    assert res2.json()["auto_replies"] == 1

    # Verify events in admin log: normal & controlled auto-replies queued in pending_credentials (no fake Meta token)
    ev_resp = client.get("/api/admin/whatsapp/events", headers=admin_headers).json()
    assert ev_resp["configured"] is False
    outbound = [e for e in ev_resp["events"] if e["direction"] == "outbound"]
    types = {e["message_type"] for e in outbound}
    assert "normal" in types
    assert "controlled" in types
    assert all(e["status"] == "pending_credentials" for e in outbound)
