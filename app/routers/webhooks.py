"""Meta WhatsApp Business Cloud API webhook verification and inbound event processing."""
from __future__ import annotations

import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.services.whatsapp import process_inbound_meta_webhook, verify_meta_signature

logger = logging.getLogger("distrilab.webhooks")

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])


@router.get("/whatsapp")
def verify_whatsapp_webhook(
    hub_mode: str = Query(default="", alias="hub.mode"),
    hub_verify_token: str = Query(default="", alias="hub.verify_token"),
    hub_challenge: str = Query(default="", alias="hub.challenge"),
):
    settings = get_settings()
    if not settings.whatsapp_verify_token:
        raise HTTPException(
            status_code=503,
            detail="WHATSAPP_VERIFY_TOKEN no configurado todavía (pendiente de credenciales de Meta).",
        )
    if hub_mode == "subscribe" and hub_verify_token == settings.whatsapp_verify_token:
        return PlainTextResponse(content=hub_challenge, status_code=200)
    raise HTTPException(status_code=403, detail="Token de verificación de webhook inválido.")


@router.post("/whatsapp")
async def receive_whatsapp_webhook(request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    if settings.app_env == "production" and not settings.whatsapp_app_secret:
        raise HTTPException(
            status_code=503,
            detail="Webhook de WhatsApp Business API deshabilitado hasta configurar WHATSAPP_APP_SECRET.",
        )

    raw_body = await request.body()
    sig = request.headers.get("X-Hub-Signature-256")
    if not verify_meta_signature(raw_body, sig):
        logger.warning("Rejected Meta webhook with invalid X-Hub-Signature-256")
        raise HTTPException(status_code=403, detail="Firma de webhook Meta inválida.")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Payload JSON inválido.")

    result = process_inbound_meta_webhook(db, payload)
    return {"ok": True, **result}
