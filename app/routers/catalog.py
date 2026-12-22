"""Public catalog, categories, public commercial config, and authoritative pricing calculation."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Category, CommercialConfig, ExchangeRate, Product, ProductVariant
from app.schemas import PricingRequest
from app.services.pricing import (
    calculate_cart_pricing,
    get_active_config,
    get_active_exchange_rate,
    r2,
)

router = APIRouter(prefix="/api", tags=["catalog"])


def serialize_product(p: Product) -> dict:
    variants = [v for v in p.variants if v.is_active]
    return {
        "id": p.id,
        "external_id": p.external_id,
        "sku": p.sku,
        "name": p.name,
        "category_id": p.category_id,
        "category": p.category.name if p.category else "",
        "category_slug": p.category.slug if p.category else "",
        "subcategory": p.subcategory,
        "description": p.description,
        "image_url": p.image_url,
        "images": [
            {"id": img.id, "url": img.url, "alt_text": img.alt_text, "is_primary": img.is_primary}
            for img in p.images
        ],
        "iva_rate": float(p.iva_rate),
        "stock_status": p.stock_status,
        "stock_qty": p.stock_qty,
        "lead_time": p.lead_time,
        "is_controlled": p.is_controlled,
        "controlled_notes": p.controlled_notes,
        "is_offer": p.is_offer,
        "offer_compare_usd": float(p.offer_compare_usd) if p.offer_compare_usd is not None else None,
        "is_new": p.is_new,
        "is_active": p.is_active,
        "variants": [
            {
                "id": v.id,
                "label": v.label,
                "sku": v.sku or p.sku,
                "price_usd": float(r2(v.price_usd)),
                "stock_status": v.stock_status or p.stock_status,
                "stock_qty": v.stock_qty,
                "sort_order": v.sort_order,
                "is_active": v.is_active,
            }
            for v in variants
        ],
    }


def serialize_public_config(cfg: CommercialConfig, rate: ExchangeRate) -> dict:
    return {
        "business_name": cfg.business_name,
        "business_subtitle": cfg.business_subtitle,
        "business_cuit": cfg.business_cuit,
        "business_address": cfg.business_address,
        "business_hours": cfg.business_hours,
        "business_email": cfg.business_email,
        "whatsapp_number": cfg.whatsapp_number,
        "whatsapp_display": cfg.whatsapp_display,
        "free_shipping_min_usd": float(r2(cfg.free_shipping_min_usd)),
        "free_shipping_zones": cfg.free_shipping_zones or [],
        "free_shipping_exclusions": cfg.free_shipping_exclusions,
        "shipping_rules_text": cfg.shipping_rules_text,
        "volume_discount_min_usd": float(r2(cfg.volume_discount_min_usd)),
        "volume_discount_pct": float(r2(cfg.volume_discount_pct)),
        "budget_validity_days": cfg.budget_validity_days,
        "budget_conditions": cfg.budget_conditions,
        "ars_reference_note": cfg.ars_reference_note,
        "payment_instructions": cfg.payment_instructions,
        "controlled_policy_text": cfg.controlled_policy_text,
        "exchange_rate": {
            "rate_ars": float(rate.rate_ars),
            "source": rate.source,
            "mode": rate.mode,
            "fetched_at": rate.fetched_at.isoformat(),
        },
    }


@router.get("/config/public")
def get_public_config(db: Session = Depends(get_db)):
    cfg = get_active_config(db)
    rate = get_active_exchange_rate(db)
    return serialize_public_config(cfg, rate)


@router.get("/categories")
def list_public_categories(db: Session = Depends(get_db)):
    cats = (
        db.query(Category)
        .filter(Category.is_active.is_(True))
        .order_by(Category.sort_order.asc(), Category.name.asc())
        .all()
    )
    counts = dict(
        db.query(Product.category_id, func.count(Product.id))
        .filter(Product.is_active.is_(True))
        .group_by(Product.category_id)
        .all()
    )
    return [
        {
            "id": c.id,
            "name": c.name,
            "slug": c.slug,
            "description": c.description,
            "sort_order": c.sort_order,
            "product_count": counts.get(c.id, 0),
        }
        for c in cats
    ]


@router.get("/catalog")
def list_public_catalog(
    q: Optional[str] = Query(default=None, max_length=120),
    category_id: Optional[int] = None,
    category: Optional[str] = None,
    subcategory: Optional[str] = None,
    special: Optional[str] = Query(default=None, pattern="^(new|offer|controlled)$"),
    stock_status: Optional[str] = Query(default=None, pattern="^(ok|confirm|out)$"),
    db: Session = Depends(get_db),
):
    query = (
        db.query(Product)
        .options(joinedload(Product.category), joinedload(Product.variants), joinedload(Product.images))
        .filter(Product.is_active.is_(True))
    )
    if category_id is not None:
        query = query.filter(Product.category_id == category_id)
    if category:
        query = query.join(Category).filter(func.upper(Category.name) == category.strip().upper())
    if subcategory:
        query = query.filter(Product.subcategory == subcategory.strip())
    if special == "new":
        query = query.filter(Product.is_new.is_(True))
    elif special == "offer":
        query = query.filter(Product.is_offer.is_(True))
    elif special == "controlled":
        query = query.filter(Product.is_controlled.is_(True))
    if stock_status:
        query = query.filter(Product.stock_status == stock_status)
    if q and q.strip():
        tokens = [t.strip() for t in q.strip().split() if t.strip()]
        for tok in tokens:
            like = f"%{tok}%"
            query = query.filter(
                or_(
                    Product.name.ilike(like),
                    Product.sku.ilike(like),
                    Product.subcategory.ilike(like),
                    Product.description.ilike(like),
                    Product.variants.any(
                        or_(
                            ProductVariant.sku.ilike(like),
                            ProductVariant.label.ilike(like),
                        )
                    ),
                )
            )

    products = query.order_by(Product.is_new.desc(), Product.id.asc()).all()
    cfg = get_active_config(db)
    rate = get_active_exchange_rate(db)
    return {
        "total": len(products),
        "products": [serialize_product(p) for p in products],
        "config": serialize_public_config(cfg, rate),
    }


@router.get("/products/{product_id}")
def get_public_product(product_id: int, db: Session = Depends(get_db)):
    p = (
        db.query(Product)
        .options(joinedload(Product.category), joinedload(Product.variants), joinedload(Product.images))
        .filter(Product.id == product_id, Product.is_active.is_(True))
        .first()
    )
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado.")
    return serialize_product(p)


@router.post("/pricing/calculate")
def calculate_pricing_endpoint(body: PricingRequest, db: Session = Depends(get_db)):
    res = calculate_cart_pricing(
        db,
        [it.model_dump() for it in body.items],
    )
    return {
        "lines": [
            {
                "product_id": l.product_id,
                "variant_id": l.variant_id,
                "sku": l.sku,
                "product_name": l.product_name,
                "variant_label": l.variant_label,
                "image_url": l.image_url,
                "quantity": l.quantity,
                "list_unit_usd": float(l.list_unit_usd),
                "unit_usd": float(l.unit_usd),
                "iva_rate": float(l.iva_rate),
                "subtotal_usd": float(l.subtotal_usd),
                "iva_usd": float(l.iva_usd),
                "total_usd": float(l.total_usd),
                "is_controlled": l.is_controlled,
                "stock_status": l.stock_status,
                "lead_time": l.lead_time,
                "volume_applied": l.volume_applied,
            }
            for l in res.lines
        ],
        "subtotal_list_usd": float(res.subtotal_list_usd),
        "volume_discount_applied": res.volume_discount_applied,
        "volume_discount_min_usd": float(res.volume_discount_min_usd),
        "volume_discount_pct": float(res.volume_discount_pct),
        "volume_discount_usd": float(res.volume_discount_usd),
        "volume_discount_missing_usd": float(res.volume_discount_missing_usd),
        "net_usd": float(res.net_usd),
        "iva_breakdown": res.iva_breakdown,
        "iva_total_usd": float(res.iva_total_usd),
        "total_usd": float(res.total_usd),
        "exchange_rate_ars": float(res.exchange_rate_ars),
        "exchange_rate_date": res.exchange_rate_date.isoformat(),
        "exchange_rate_source": res.exchange_rate_source,
        "total_ars_ref": float(res.total_ars_ref),
        "free_shipping_min_usd": float(res.free_shipping_min_usd),
        "free_shipping_qualified": res.free_shipping_qualified,
        "free_shipping_missing_usd": float(res.free_shipping_missing_usd),
        "has_controlled_items": res.has_controlled_items,
        "has_common_items": res.has_common_items,
    }
