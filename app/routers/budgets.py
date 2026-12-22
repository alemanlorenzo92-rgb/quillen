"""Immutable formal budgets (Presupuestos) and real PDF generation endpoints."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Budget, BudgetItem, Customer
from app.schemas import BudgetCreateRequest
from app.security import get_client_ip, rate_limiter
from app.services.pdf_generator import generate_budget_pdf
from app.services.pricing import calculate_cart_pricing, get_active_config
from app.services.sequences import next_document_number

router = APIRouter(prefix="/api/budgets", tags=["budgets"])


def _mask_budget_pii(snapshot: dict | None) -> dict:
    if not snapshot:
        return {}
    safe = dict(snapshot)
    for sensitive in ("email", "phone", "cuit_dni", "fiscal_address", "delivery_address", "bill_entity_cuit"):
        if safe.get(sensitive):
            safe[sensitive] = "[protegido]"
    return safe


def serialize_budget(b: Budget, *, mask_pii: bool = False) -> dict:
    return {
        "id": b.id,
        "number": b.number,
        "issued_at": b.issued_at.isoformat(),
        "valid_until": b.valid_until.isoformat(),
        "customer_snapshot": _mask_budget_pii(b.customer_snapshot) if mask_pii else b.customer_snapshot,
        "exchange_rate_ars": float(b.exchange_rate_ars),
        "exchange_rate_date": b.exchange_rate_date.isoformat(),
        "exchange_rate_source": b.exchange_rate_source,
        "subtotal_list_usd": float(b.subtotal_list_usd),
        "volume_discount_applied": b.volume_discount_applied,
        "volume_discount_min_usd_snapshot": float(b.volume_discount_min_usd_snapshot),
        "volume_discount_pct": float(b.volume_discount_pct),
        "volume_discount_usd": float(b.volume_discount_usd),
        "net_usd": float(b.net_usd),
        "iva_breakdown": b.iva_breakdown,
        "iva_total_usd": float(b.iva_total_usd),
        "total_usd": float(b.total_usd),
        "total_ars_ref": float(b.total_ars_ref),
        "free_shipping_qualified": b.free_shipping_qualified,
        "free_shipping_min_usd_snapshot": float(b.free_shipping_min_usd_snapshot),
        "conditions_snapshot": b.conditions_snapshot,
        "ars_note_snapshot": b.ars_note_snapshot,
        "business_snapshot": b.business_snapshot,
        "has_controlled_items": b.has_controlled_items,
        "delivery_mode": b.delivery_mode,
        "notes": b.notes,
        "missing_products_note": b.missing_products_note,
        "pdf_url": f"/api/budgets/{b.number}/pdf",
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "variant_id": it.variant_id,
                "sku": it.sku,
                "product_name": it.product_name,
                "variant_label": it.variant_label,
                "quantity": it.quantity,
                "list_unit_usd": float(it.list_unit_usd),
                "unit_usd": float(it.unit_usd),
                "iva_rate": float(it.iva_rate),
                "subtotal_usd": float(it.subtotal_usd),
                "iva_usd": float(it.iva_usd),
                "total_usd": float(it.total_usd),
                "is_controlled": it.is_controlled,
                "stock_status_snapshot": it.stock_status_snapshot,
                "lead_time_snapshot": it.lead_time_snapshot,
            }
            for it in b.items
        ],
    }


def create_budget_record(
    db: Session,
    *,
    items_payload: list[dict],
    customer_data: dict | None,
    delivery_mode: str,
    notes: str,
    missing_products_note: str,
    customer_row: Customer | None = None,
) -> tuple[Budget, object]:
    cfg = get_active_config(db)
    pricing = calculate_cart_pricing(db, items_payload, cfg=cfg)
    number = next_document_number(db, "budget")
    now = datetime.now(timezone.utc)
    valid_until = now + timedelta(days=int(cfg.budget_validity_days or 15))

    business_snapshot = {
        "business_name": cfg.business_name,
        "business_subtitle": cfg.business_subtitle,
        "business_cuit": cfg.business_cuit,
        "business_address": cfg.business_address,
        "business_hours": cfg.business_hours,
        "business_email": cfg.business_email,
        "whatsapp_number": cfg.whatsapp_number,
        "whatsapp_display": cfg.whatsapp_display,
    }

    budget = Budget(
        number=number,
        customer_id=customer_row.id if customer_row else None,
        customer_snapshot=customer_data or {},
        issued_at=now,
        valid_until=valid_until,
        exchange_rate_ars=pricing.exchange_rate_ars,
        exchange_rate_date=pricing.exchange_rate_date,
        exchange_rate_source=pricing.exchange_rate_source,
        subtotal_list_usd=pricing.subtotal_list_usd,
        volume_discount_applied=pricing.volume_discount_applied,
        volume_discount_min_usd_snapshot=pricing.volume_discount_min_usd,
        volume_discount_pct=pricing.volume_discount_pct,
        volume_discount_usd=pricing.volume_discount_usd,
        net_usd=pricing.net_usd,
        iva_breakdown=pricing.iva_breakdown,
        iva_total_usd=pricing.iva_total_usd,
        total_usd=pricing.total_usd,
        total_ars_ref=pricing.total_ars_ref,
        free_shipping_qualified=pricing.free_shipping_qualified,
        free_shipping_min_usd_snapshot=pricing.free_shipping_min_usd,
        business_snapshot=business_snapshot,
        conditions_snapshot=cfg.budget_conditions,
        ars_note_snapshot=cfg.ars_reference_note,
        has_controlled_items=pricing.has_controlled_items,
        delivery_mode=delivery_mode,
        notes=notes,
        missing_products_note=missing_products_note,
    )
    db.add(budget)
    db.flush()

    for l in pricing.lines:
        db.add(
            BudgetItem(
                budget_id=budget.id,
                product_id=l.product_id,
                variant_id=l.variant_id,
                sku=l.sku,
                product_name=l.product_name,
                variant_label=l.variant_label,
                quantity=l.quantity,
                list_unit_usd=l.list_unit_usd,
                unit_usd=l.unit_usd,
                iva_rate=l.iva_rate,
                subtotal_usd=l.subtotal_usd,
                iva_usd=l.iva_usd,
                total_usd=l.total_usd,
                is_controlled=l.is_controlled,
                stock_status_snapshot=l.stock_status,
                lead_time_snapshot=l.lead_time,
            )
        )
    db.flush()
    db.refresh(budget)
    return budget, pricing


@router.post("", status_code=201)
def create_budget(body: BudgetCreateRequest, request: Request, db: Session = Depends(get_db)):
    rate_limiter.check(f"budget:{get_client_ip(request)}", max_requests=30, window_seconds=60)
    customer_dict = body.customer.model_dump() if body.customer else {}
    budget, _ = create_budget_record(
        db,
        items_payload=[it.model_dump() for it in body.items],
        customer_data=customer_dict,
        delivery_mode=body.delivery_mode,
        notes=body.notes,
        missing_products_note=body.missing_products_note,
    )
    db.commit()
    budget = db.query(Budget).options(joinedload(Budget.items)).filter(Budget.id == budget.id).first()
    return serialize_budget(budget)


@router.get("/{number}")
def get_budget(number: str, db: Session = Depends(get_db)):
    b = (
        db.query(Budget)
        .options(joinedload(Budget.items))
        .filter(Budget.number == number.strip().upper())
        .first()
    )
    if not b:
        raise HTTPException(status_code=404, detail="Presupuesto no encontrado.")
    return serialize_budget(b, mask_pii=True)


@router.get("/{number}/pdf")
def download_budget_pdf(number: str, db: Session = Depends(get_db)):
    b = (
        db.query(Budget)
        .options(joinedload(Budget.items))
        .filter(Budget.number == number.strip().upper())
        .first()
    )
    if not b:
        raise HTTPException(status_code=404, detail="Presupuesto no encontrado.")
    pdf_bytes = generate_budget_pdf(b)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="Presupuesto-{b.number}-Distrilab.pdf"',
            "Cache-Control": "no-store",
        },
    )
