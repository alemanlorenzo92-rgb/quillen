"""WhatsApp order message builder + Meta WhatsApp Business Cloud API integration.

Follows Pages 8-9 of the official Distrilab commercial proposal:
- Exact order WhatsApp message templates (normal vs SEDRONAR/RENPRE split)
- Strictly the two agreed automated responses via Meta WhatsApp Business Cloud API
- Zero fabricated credentials; safe queuing and idempotency protection
"""
from __future__ import annotations

import hashlib
import hmac
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from urllib.parse import quote

import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import CommercialConfig, Order, WhatsAppEvent
from app.services.pricing import format_ars, format_num_ar, format_usd

logger = logging.getLogger("distrilab.whatsapp")

ORDER_REF_PATTERN = re.compile(r"\b(DL-\d{4,10}|P-\d{4,10})\b", re.IGNORECASE)


def normalize_phone(phone: str) -> str:
    return re.sub(r"\D+", "", phone or "")


def build_order_whatsapp_message(order: Order, cfg: CommercialConfig) -> str:
    """Build the exact structured WhatsApp order message per Proposal Page 8."""
    cust = order.customer_snapshot or {}
    common = [i for i in order.items if not i.is_controlled]
    controlled = [i for i in order.items if i.is_controlled]

    def fmt_item(it) -> str:
        return (
            f"• {it.quantity} × {it.product_name} — {it.variant_label} "
            f"(cód. {it.sku}) · {format_usd(it.unit_usd)} + IVA c/u"
        )

    lines: list[str] = []
    if controlled:
        lines.append(
            "Hola Distrilab, quiero hacer este pedido. Incluye productos que requieren habilitación (SEDRONAR/RENPRE)."
        )
        lines.append("")
        if common:
            lines.append("Productos comunes:")
            lines.extend(fmt_item(i) for i in common)
            lines.append("")
        lines.append("Productos que requieren habilitación:")
        lines.extend(fmt_item(i) for i in controlled)
    else:
        lines.append("Hola Distrilab, quiero hacer este pedido:")
        lines.append("")
        lines.extend(fmt_item(i) for i in order.items)

    lines.append("")
    vol_suffix = (
        f" (precio por volumen −{format_num_ar(order.volume_discount_pct, 0)}%)"
        if order.volume_discount_applied
        else ""
    )
    lines.append(f"Subtotal: {format_usd(order.net_usd)} + IVA{vol_suffix}")
    for rate_key, info in sorted((order.iva_breakdown or {}).items(), key=lambda x: float(x[0]), reverse=True):
        lines.append(f"IVA {str(rate_key).replace('.', ',')}%: {format_usd(info['iva_usd'])}")
    lines.append(
        f"Total con IVA: {format_usd(order.total_usd)} "
        f"(≈ {format_ars(order.total_ars_ref)} al dólar BNA $ {format_num_ar(order.exchange_rate_ars)})"
    )
    lines.append(
        f"Envío: {'sin cargo (supera el mínimo)' if order.free_shipping_qualified else 'a cotizar'}"
    )
    lines.append(f"Presupuesto N.º {order.budget_number}")

    loc_str = ", ".join(
        p for p in [
            order.delivery_city,
            order.delivery_province,
            f"({order.delivery_postal_code})" if order.delivery_postal_code else "",
        ] if p
    ).replace(", (", " (")

    details = [
        ("Nombre", cust.get("full_name")),
        ("Institución / razón social", cust.get("organization")),
        ("CUIT", cust.get("cuit_dni")),
        ("Localidad y CP", loc_str),
        ("Entrega", order.delivery_mode),
        ("Expediente / OC", cust.get("expediente_oc")),
        ("Notas", order.customer_notes),
        ("Productos que no encontré", order.missing_products_note),
    ]
    non_empty = [(k, v) for k, v in details if v]
    if non_empty:
        lines.append("")
        for k, v in non_empty:
            lines.append(f"{k}: {v}")

    lines.append("")
    if controlled:
        extra = " Mientras tanto, pueden avanzar con los productos comunes." if common else ""
        lines.append(f"Les mando por este chat la constancia de inscripción vigente (SEDRONAR/RENPRE).{extra}")
    else:
        lines.append("¿Me confirman stock, importe final y envío? Gracias.")

    return "\n".join(lines)


def build_wa_me_url(phone: str, message: str) -> str:
    clean = normalize_phone(phone) or "5493584867666"
    return f"https://wa.me/{clean}?text={quote(message)}"


def build_auto_reply_text(order: Order) -> tuple[str, str]:
    """Return (message_type, message_text) matching the two agreed responses (Proposal Page 9)."""
    cust = order.customer_snapshot or {}
    first_name = (cust.get("full_name") or "").strip().split(" ")[0]
    greeting = f"Hola {first_name}," if first_name else "Hola,"
    ref = order.budget_number or order.number

    if order.has_controlled_items:
        ctl_items = [i for i in order.items if i.is_controlled]
        ctl_lines = "\n".join(f"• {i.quantity} × {i.product_name}" for i in ctl_items)
        common_note = (
            "\n\nMientras validamos la constancia, podemos avanzar con los productos comunes de tu pedido."
            if order.has_common_items
            else ""
        )
        text = (
            f"{greeting} recibimos tu pedido {ref}.\n\n"
            f"Incluye productos que requieren habilitación SEDRONAR/RENPRE:\n"
            f"{ctl_lines}\n\n"
            f"Para continuar, envianos por este chat la constancia de inscripción vigente. "
            f"Apenas la validemos, seguimos con la venta.{common_note}"
        )
        return "controlled", text

    delivery_suffix = f" ({order.delivery_mode})" if order.delivery_mode else ""
    text = (
        f"{greeting} gracias por tu pedido {ref}.\n\n"
        f"Recibimos tu solicitud. Total: {format_usd(order.net_usd)} + IVA "
        f"({format_usd(order.total_usd)} con IVA).\n"
        f"Confirmamos stock y te enviamos la factura y los datos de pago (transferencia o Mercado Pago). "
        f"Con el pago acreditado despachamos{delivery_suffix}.\n\n"
        f"¿Confirmamos?"
    )
    return "normal", text


def build_team_alert_text(order: Order) -> str:
    cust = order.customer_snapshot or {}
    who = cust.get("organization") or cust.get("full_name") or "Cliente web"
    tag = " [CONTROLADOS SEDRONAR/RENPRE]" if order.has_controlled_items else ""
    return (
        f"Nuevo pedido Distrilab {order.number} / {order.budget_number}{tag}\n"
        f"Cliente: {who}\n"
        f"Productos: {len(order.items)} · Total: {format_usd(order.total_usd)} (≈ {format_ars(order.total_ars_ref)})\n"
        f"Entrega: {order.delivery_mode}"
    )


def verify_meta_signature(raw_body: bytes, signature_header: Optional[str]) -> bool:
    settings = get_settings()
    if not settings.whatsapp_app_secret:
        return True
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = hmac.new(
        settings.whatsapp_app_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    received = signature_header.split("=", 1)[1].strip()
    return hmac.compare_digest(expected, received)


def _send_via_meta_cloud_api(to_phone: str, message_text: str) -> tuple[bool, Optional[str], Optional[str]]:
    settings = get_settings()
    if not settings.whatsapp_credentials_configured:
        return False, None, "Credenciales de WhatsApp Business API (Meta) pendientes de configuración."

    url = f"https://graph.facebook.com/{settings.whatsapp_api_version}/{settings.whatsapp_phone_number_id}/messages"
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": normalize_phone(to_phone),
        "type": "text",
        "text": {"preview_url": False, "body": message_text},
    }
    headers = {
        "Authorization": f"Bearer {settings.whatsapp_access_token}",
        "Content-Type": "application/json",
    }
    try:
        with httpx.Client(timeout=12.0) as client:
            resp = client.post(url, json=payload, headers=headers)
            data = resp.json() if resp.content else {}
            if 200 <= resp.status_code < 300:
                msg_id = None
                msgs = data.get("messages") or []
                if msgs and isinstance(msgs, list):
                    msg_id = msgs[0].get("id")
                return True, msg_id, None
            err = data.get("error", {}).get("message") or f"HTTP {resp.status_code}"
            return False, None, err
    except Exception as exc:
        return False, None, str(exc)


def dispatch_whatsapp_event(
    db: Session,
    *,
    idempotency_key: str,
    direction: str,
    event_type: str,
    message_type: str,
    phone_number: str,
    message_text: str,
    order: Optional[Order] = None,
    payload: Optional[dict[str, Any]] = None,
) -> tuple[WhatsAppEvent, bool]:
    existing = db.query(WhatsAppEvent).filter(WhatsAppEvent.idempotency_key == idempotency_key).first()
    if existing:
        return existing, True

    settings = get_settings()
    clean_phone = normalize_phone(phone_number)
    event = WhatsAppEvent(
        idempotency_key=idempotency_key,
        direction=direction,
        event_type=event_type,
        order_id=order.id if order else None,
        order_number=order.number if order else None,
        budget_number=order.budget_number if order else None,
        phone_number=clean_phone,
        message_type=message_type,
        payload=payload or {},
        message_text=message_text,
        status="queued",
        attempts=0,
    )
    db.add(event)
    db.flush()

    if not settings.whatsapp_credentials_configured:
        event.status = "pending_credentials"
        event.last_error = "Integración preparada: pendiente configurar WHATSAPP_PHONE_NUMBER_ID y WHATSAPP_ACCESS_TOKEN de Meta."
        db.flush()
        return event, False

    if not clean_phone:
        event.status = "failed"
        event.last_error = "Número de teléfono destinatario vacío o inválido."
        db.flush()
        return event, False

    event.attempts += 1
    ok, meta_id, err = _send_via_meta_cloud_api(clean_phone, message_text)
    if ok:
        event.status = "sent"
        event.meta_message_id = meta_id
        event.last_error = None
        event.next_retry_at = None
    else:
        event.status = "failed"
        event.last_error = (err or "Error desconocido")[:500]
        event.next_retry_at = datetime.now(timezone.utc) + timedelta(minutes=2 * event.attempts)
    db.flush()
    return event, False


def retry_whatsapp_event(db: Session, event: WhatsAppEvent) -> WhatsAppEvent:
    if event.status in ("sent", "delivered", "duplicate_ignored"):
        return event
    settings = get_settings()
    if not settings.whatsapp_credentials_configured:
        event.status = "pending_credentials"
        event.last_error = "Credenciales de Meta WhatsApp Business API aún no configuradas."
        db.flush()
        return event

    event.attempts += 1
    ok, meta_id, err = _send_via_meta_cloud_api(event.phone_number, event.message_text)
    if ok:
        event.status = "sent"
        event.meta_message_id = meta_id
        event.last_error = None
        event.next_retry_at = None
    else:
        event.status = "failed"
        event.last_error = (err or "Error en reintento")[:500]
        event.next_retry_at = datetime.now(timezone.utc) + timedelta(minutes=min(60, 2 ** event.attempts))
    db.flush()
    return event


def process_inbound_meta_webhook(db: Session, webhook_payload: dict[str, Any]) -> dict[str, Any]:
    processed = 0
    duplicates = 0
    auto_replies = 0
    unmatched = 0

    for entry in webhook_payload.get("entry") or []:
        for change in entry.get("changes") or []:
            value = change.get("value") or {}
            messages = value.get("messages") or []
            for msg in messages:
                meta_msg_id = msg.get("id") or ""
                sender = normalize_phone(msg.get("from") or "")
                text_body = ((msg.get("text") or {}).get("body") or "").strip()

                inbound_key = (
                    f"inbound:{meta_msg_id}"
                    if meta_msg_id
                    else f"inbound:{sender}:{hashlib.sha256(text_body.encode()).hexdigest()[:16]}"
                )
                if db.query(WhatsAppEvent).filter(WhatsAppEvent.idempotency_key == inbound_key).first():
                    duplicates += 1
                    continue
                if meta_msg_id and db.query(WhatsAppEvent).filter(WhatsAppEvent.meta_message_id == meta_msg_id).first():
                    duplicates += 1
                    continue

                match = ORDER_REF_PATTERN.search(text_body)
                order: Optional[Order] = None
                if match:
                    ref = match.group(1).upper()
                    order = (
                        db.query(Order)
                        .filter((Order.number == ref) | (Order.budget_number == ref))
                        .first()
                    )

                inbound_event = WhatsAppEvent(
                    idempotency_key=inbound_key,
                    direction="inbound",
                    event_type="webhook_message_received",
                    order_id=order.id if order else None,
                    order_number=order.number if order else None,
                    budget_number=order.budget_number if order else None,
                    phone_number=sender,
                    message_type="inbound_raw",
                    payload=msg,
                    message_text=text_body,
                    meta_message_id=meta_msg_id or None,
                    status="received",
                    attempts=1,
                )
                db.add(inbound_event)
                db.flush()
                processed += 1

                if not order:
                    unmatched += 1
                    continue

                reply_type, reply_text = build_auto_reply_text(order)
                reply_key = f"auto_reply:{order.number}:{reply_type}"
                _, is_dup = dispatch_whatsapp_event(
                    db,
                    idempotency_key=reply_key,
                    direction="outbound",
                    event_type=f"auto_reply_{reply_type}",
                    message_type=reply_type,
                    phone_number=sender or (order.customer_snapshot or {}).get("phone", ""),
                    message_text=reply_text,
                    order=order,
                    payload={"trigger_meta_message_id": meta_msg_id},
                )
                if not is_dup:
                    auto_replies += 1

                settings = get_settings()
                team_phone = settings.whatsapp_team_notify_phone or settings.whatsapp_public_number
                dispatch_whatsapp_event(
                    db,
                    idempotency_key=f"team_alert:{order.number}",
                    direction="team_notify",
                    event_type="team_order_notification",
                    message_type="team_alert",
                    phone_number=team_phone,
                    message_text=build_team_alert_text(order),
                    order=order,
                )

    db.commit()
    return {
        "processed": processed,
        "duplicates": duplicates,
        "auto_replies": auto_replies,
        "unmatched": unmatched,
    }
