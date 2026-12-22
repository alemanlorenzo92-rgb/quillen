"""Public order creation (persisted BEFORE WhatsApp), document upload, volume quotes & regret."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.database import get_db
from app.models import (
    ControlledDocument,
    Customer,
    Order,
    OrderItem,
    OrderStatusHistory,
    RegretRequest,
    VolumeQuote,
)
from app.routers.budgets import create_budget_record
from app.schemas import OrderCreateRequest, RegretCreateRequest, VolumeQuoteCreateRequest
from app.security import get_client_ip, rate_limiter, validate_upload
from app.services.pricing import get_active_config
from app.services.sequences import next_document_number
from app.services.whatsapp import (
    build_auto_reply_text,
    build_order_whatsapp_message,
    build_team_alert_text,
    build_wa_me_url,
    dispatch_whatsapp_event,
)

router = APIRouter(prefix="/api", tags=["orders"])


def _mask_customer_pii(snapshot: dict | None) -> dict:
    if not snapshot:
        return {}
    safe = dict(snapshot)
    for sensitive in ("email", "phone", "cuit_dni", "fiscal_address", "delivery_address", "bill_entity_cuit"):
        if safe.get(sensitive):
            safe[sensitive] = "[protegido]"
    return safe


def serialize_order(o: Order, *, include_internal: bool = False, mask_pii: bool = False) -> dict:
    reply_type, reply_preview = build_auto_reply_text(o)
    data = {
        "id": o.id,
        "number": o.number,
        "budget_id": o.budget_id,
        "budget_number": o.budget_number,
        "pdf_url": f"/api/budgets/{o.budget_number}/pdf",
        "status": o.status,
        "controlled_status": o.controlled_status,
        "customer_snapshot": _mask_customer_pii(o.customer_snapshot) if mask_pii else o.customer_snapshot,
        "delivery_mode": o.delivery_mode,
        "delivery_address": o.delivery_address,
        "delivery_city": o.delivery_city,
        "delivery_province": o.delivery_province,
        "delivery_postal_code": o.delivery_postal_code,
        "shipping_cost_ars": float(o.shipping_cost_ars) if o.shipping_cost_ars is not None else None,
        "free_shipping_qualified": o.free_shipping_qualified,
        "subtotal_list_usd": float(o.subtotal_list_usd),
        "volume_discount_applied": o.volume_discount_applied,
        "volume_discount_pct": float(o.volume_discount_pct),
        "volume_discount_usd": float(o.volume_discount_usd),
        "net_usd": float(o.net_usd),
        "iva_breakdown": o.iva_breakdown,
        "iva_total_usd": float(o.iva_total_usd),
        "total_usd": float(o.total_usd),
        "total_ars_ref": float(o.total_ars_ref),
        "exchange_rate_ars": float(o.exchange_rate_ars),
        "exchange_rate_date": o.exchange_rate_date.isoformat(),
        "exchange_rate_source": o.exchange_rate_source,
        "has_controlled_items": o.has_controlled_items,
        "has_common_items": o.has_common_items,
        "common_items_can_proceed": o.common_items_can_proceed,
        "whatsapp_message": o.whatsapp_message,
        "whatsapp_url": o.whatsapp_url,
        "auto_reply_type": reply_type,
        "auto_reply_preview": reply_preview,
        "invoice_number": o.invoice_number,
        "payment_method": o.payment_method,
        "tracking_number": o.tracking_number,
        "customer_notes": o.customer_notes,
        "missing_products_note": o.missing_products_note,
        "created_at": o.created_at.isoformat(),
        "updated_at": o.updated_at.isoformat(),
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "variant_id": it.variant_id,
                "sku": it.sku,
                "product_name": it.product_name,
                "variant_label": it.variant_label,
                "quantity": it.quantity,
                "confirmed_quantity": it.confirmed_quantity,
                "list_unit_usd": float(it.list_unit_usd),
                "unit_usd": float(it.unit_usd),
                "iva_rate": float(it.iva_rate),
                "subtotal_usd": float(it.subtotal_usd),
                "iva_usd": float(it.iva_usd),
                "total_usd": float(it.total_usd),
                "is_controlled": it.is_controlled,
                "item_status": it.item_status,
                "stock_status_snapshot": it.stock_status_snapshot,
            }
            for it in o.items
        ],
        "documents": [
            {
                "id": doc.id,
                "document_type": doc.document_type,
                "file_name": doc.file_name,
                "mime_type": doc.mime_type,
                "file_size": doc.file_size,
                "status": doc.status,
                "review_notes": doc.review_notes,
                "uploaded_at": doc.uploaded_at.isoformat(),
                "reviewed_at": doc.reviewed_at.isoformat() if doc.reviewed_at else None,
            }
            for doc in o.documents
        ],
        "history": [
            {
                "id": h.id,
                "from_status": h.from_status,
                "to_status": h.to_status,
                "actor_name": h.actor_name,
                "note": h.note,
                "is_internal": h.is_internal,
                "created_at": h.created_at.isoformat(),
            }
            for h in o.history
            if include_internal or not h.is_internal
        ],
    }
    if include_internal:
        data["internal_notes"] = o.internal_notes
    return data


@router.post("/orders", status_code=201)
def create_order(body: OrderCreateRequest, request: Request, db: Session = Depends(get_db)):
    rate_limiter.check(f"order:{get_client_ip(request)}", max_requests=20, window_seconds=60)

    # Anti-spam honeypot check
    if body.honeypot and body.honeypot.strip():
        raise HTTPException(status_code=400, detail="Solicitud rechazada.")

    # Idempotency check (prevents duplicate orders on double-click / retries)
    if body.idempotency_key:
        existing = (
            db.query(Order)
            .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
            .filter(Order.idempotency_key == body.idempotency_key.strip())
            .first()
        )
        if existing:
            return serialize_order(existing)

    cfg = get_active_config(db)
    cust_dict = body.customer.model_dump()

    # Persist customer record if any identifying info was provided
    customer_row = None
    if any(cust_dict.get(k) for k in ("full_name", "email", "organization", "cuit_dni", "phone")):
        customer_row = Customer(**cust_dict)
        db.add(customer_row)
        db.flush()

    # 1. Create immutable Budget first so Order and PDF match 100%
    budget, pricing = create_budget_record(
        db,
        items_payload=[it.model_dump() for it in body.items],
        customer_data=cust_dict,
        delivery_mode=body.delivery_mode,
        notes=body.notes,
        missing_products_note=body.missing_products_note,
        customer_row=customer_row,
    )

    # 2. Create Order persisted in PostgreSQL BEFORE returning WhatsApp link
    order_number = next_document_number(db, "order")
    if pricing.has_controlled_items and pricing.has_common_items:
        controlled_status = "Parcial (comunes avanzan)"
    elif pricing.has_controlled_items:
        controlled_status = "Pendiente documentación"
    else:
        controlled_status = "No aplica"

    order = Order(
        number=order_number,
        budget_id=budget.id,
        budget_number=budget.number,
        customer_id=customer_row.id if customer_row else None,
        customer_snapshot=cust_dict,
        status="Recibido",
        controlled_status=controlled_status,
        delivery_mode=body.delivery_mode or "A convenir",
        delivery_address=cust_dict.get("delivery_address") or cust_dict.get("fiscal_address") or "",
        delivery_city=cust_dict.get("city") or "",
        delivery_province=cust_dict.get("province") or "",
        delivery_postal_code=cust_dict.get("postal_code") or "",
        free_shipping_qualified=pricing.free_shipping_qualified,
        subtotal_list_usd=pricing.subtotal_list_usd,
        volume_discount_applied=pricing.volume_discount_applied,
        volume_discount_pct=pricing.volume_discount_pct,
        volume_discount_usd=pricing.volume_discount_usd,
        net_usd=pricing.net_usd,
        iva_breakdown=pricing.iva_breakdown,
        iva_total_usd=pricing.iva_total_usd,
        total_usd=pricing.total_usd,
        total_ars_ref=pricing.total_ars_ref,
        exchange_rate_ars=pricing.exchange_rate_ars,
        exchange_rate_date=pricing.exchange_rate_date,
        exchange_rate_source=pricing.exchange_rate_source,
        has_controlled_items=pricing.has_controlled_items,
        has_common_items=pricing.has_common_items,
        common_items_can_proceed=True,
        customer_notes=body.notes,
        missing_products_note=body.missing_products_note,
        idempotency_key=body.idempotency_key.strip() if body.idempotency_key else None,
    )
    db.add(order)
    db.flush()

    for l in pricing.lines:
        item_st = (
            "Requiere habilitación"
            if l.is_controlled
            else ("A confirmar" if l.stock_status == "confirm" else "OK")
        )
        db.add(
            OrderItem(
                order_id=order.id,
                product_id=l.product_id,
                variant_id=l.variant_id,
                sku=l.sku,
                product_name=l.product_name,
                variant_label=l.variant_label,
                quantity=l.quantity,
                confirmed_quantity=l.quantity,
                list_unit_usd=l.list_unit_usd,
                unit_usd=l.unit_usd,
                iva_rate=l.iva_rate,
                subtotal_usd=l.subtotal_usd,
                iva_usd=l.iva_usd,
                total_usd=l.total_usd,
                is_controlled=l.is_controlled,
                item_status=item_st,
                stock_status_snapshot=l.stock_status,
            )
        )
    db.flush()
    db.refresh(order)

    # Build authoritative WhatsApp message and click-to-chat URL
    order.whatsapp_message = build_order_whatsapp_message(order, cfg)
    order.whatsapp_url = build_wa_me_url(cfg.whatsapp_number, order.whatsapp_message)

    # Initial status history
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=None,
            to_status="Recibido",
            actor_name=cust_dict.get("full_name") or "Cliente web",
            note=f"Pedido registrado desde la web con presupuesto {budget.number}.",
            is_internal=False,
        )
    )
    if pricing.has_controlled_items:
        db.add(
            OrderStatusHistory(
                order_id=order.id,
                from_status="Recibido",
                to_status="Recibido",
                actor_name="Sistema",
                note=(
                    "Incluye productos controlados SEDRONAR/RENPRE: requiere validación de constancia. "
                    + ("Los productos comunes pueden avanzar de forma independiente." if pricing.has_common_items else "")
                ).strip(),
                is_internal=False,
            )
        )

    # Queue team notification event via WhatsApp Business API pipeline (deduplicated)
    settings = get_settings()
    team_phone = settings.whatsapp_team_notify_phone or cfg.whatsapp_number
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
    order = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .filter(Order.id == order.id)
        .first()
    )
    return serialize_order(order)


@router.get("/orders/{number}")
def get_order_public(number: str, db: Session = Depends(get_db)):
    ref = number.strip().upper()
    o = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .filter((Order.number == ref) | (Order.budget_number == ref))
        .first()
    )
    if not o:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")
    return serialize_order(o, include_internal=False, mask_pii=True)


@router.post("/orders/{number}/documents", status_code=201)
async def upload_controlled_document(
    number: str,
    request: Request,
    document_type: str = Form("Inscripción SEDRONAR / RENPRE"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    rate_limiter.check(f"doc_upload:{get_client_ip(request)}", max_requests=15, window_seconds=60)
    ref = number.strip().upper()
    order = db.query(Order).filter((Order.number == ref) | (Order.budget_number == ref)).first()
    if not order:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")

    content = await file.read()
    ext = validate_upload(file.filename or "documento.pdf", file.content_type or "", content)

    settings = get_settings()
    docs_dir = settings.upload_path / "controlled_docs"
    docs_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{order.number}_{uuid.uuid4().hex[:12]}{ext}"
    stored_path = docs_dir / stored_name
    stored_path.write_bytes(content)

    doc = ControlledDocument(
        order_id=order.id,
        document_type=document_type[:120],
        file_name=(file.filename or stored_name)[:255],
        stored_path=str(stored_path),
        mime_type=(file.content_type or "application/octet-stream")[:120],
        file_size=len(content),
        status="En revisión",
    )
    db.add(doc)
    if order.has_controlled_items and order.controlled_status in ("Pendiente documentación", "Parcial (comunes avanzan)"):
        order.controlled_status = "En revisión"

    db.add(
        OrderStatusHistory(
            order_id=order.id,
            from_status=order.status,
            to_status=order.status,
            actor_name="Cliente",
            note=f"Documentación adjuntada: {doc.document_type} ({doc.file_name}).",
            is_internal=False,
        )
    )
    db.commit()
    db.refresh(doc)
    return {
        "id": doc.id,
        "order_number": order.number,
        "document_type": doc.document_type,
        "file_name": doc.file_name,
        "status": doc.status,
        "uploaded_at": doc.uploaded_at.isoformat(),
    }


@router.post("/quotes", status_code=201)
def create_volume_quote(body: VolumeQuoteCreateRequest, request: Request, db: Session = Depends(get_db)):
    rate_limiter.check(f"quote:{get_client_ip(request)}", max_requests=20, window_seconds=60)
    num = next_document_number(db, "volume_quote")
    q = VolumeQuote(
        number=num,
        quote_type=body.quote_type,
        product_id=body.product_id,
        variant_id=body.variant_id,
        product_name_free=body.product_name_free,
        quantity=body.quantity,
        contact_name=body.contact_name,
        contact_info=body.contact_info,
        organization=body.organization,
        cuit=body.cuit,
        notes=body.notes,
        status="Pendiente",
    )
    db.add(q)
    db.commit()
    db.refresh(q)
    return {
        "id": q.id,
        "number": q.number,
        "quote_type": q.quote_type,
        "status": q.status,
        "created_at": q.created_at.isoformat(),
    }


@router.post("/regret", status_code=201)
def create_regret_request(body: RegretCreateRequest, request: Request, db: Session = Depends(get_db)):
    rate_limiter.check(f"regret:{get_client_ip(request)}", max_requests=10, window_seconds=60)
    code = next_document_number(db, "regret")
    req = RegretRequest(
        code=code,
        order_number=body.order_number.strip().upper(),
        email=str(body.email).lower().strip(),
        reason=body.reason,
        status="Recibida",
    )
    db.add(req)
    db.commit()
    db.refresh(req)
    return {
        "id": req.id,
        "code": req.code,
        "order_number": req.order_number,
        "email": req.email,
        "status": req.status,
        "created_at": req.created_at.isoformat(),
    }
