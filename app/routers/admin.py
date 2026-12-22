"""Protected administrative API endpoints with RBAC and audit logging."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from sqlalchemy import String, cast, func, or_
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.database import get_db
from app.models import (
    AuditLog,
    Budget,
    Category,
    ControlledDocument,
    ExchangeRate,
    Order,
    OrderItem,
    OrderStatusHistory,
    Product,
    ProductImage,
    ProductVariant,
    RegretRequest,
    Role,
    User,
    VolumeQuote,
    WhatsAppEvent,
)
from app.routers.auth import serialize_user
from app.routers.catalog import serialize_product, serialize_public_config
from app.routers.orders import serialize_order
from app.schemas import (
    CategoryCreate,
    CategoryUpdate,
    CommercialConfigUpdateRequest,
    ControlledDocumentReviewRequest,
    ManualRateRequest,
    OrderItemUpdateAdminRequest,
    OrderUpdateAdminRequest,
    ProductCreate,
    ProductUpdate,
    UserCreateRequest,
    UserUpdateRequest,
    VolumeQuoteReplyRequest,
)
from app.security import hash_password, log_audit, require_permission, validate_upload
from app.services.exchange_rate import set_manual_rate, sync_bna_rate
from app.services.pricing import get_active_config, get_active_exchange_rate
from app.services.whatsapp import build_auto_reply_text, dispatch_whatsapp_event, retry_whatsapp_event

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _slugify(text: str) -> str:
    s = text.lower().strip()
    for a, b in {"á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ñ": "n", "ü": "u"}.items():
        s = s.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "categoria"


# ==============================================================================
# DASHBOARD
# ==============================================================================

@router.get("/dashboard")
def admin_dashboard(
    user: User = Depends(require_permission("dashboard:read")),
    db: Session = Depends(get_db),
):
    status_counts = dict(db.query(Order.status, func.count(Order.id)).group_by(Order.status).all())
    total_orders = sum(status_counts.values())
    controlled_pending = (
        db.query(Order)
        .filter(
            Order.has_controlled_items.is_(True),
            Order.controlled_status.in_(["Pendiente documentación", "En revisión", "Parcial (comunes avanzan)"]),
            Order.status != "Cancelado",
        )
        .count()
    )
    pending_quotes = db.query(VolumeQuote).filter(VolumeQuote.status == "Pendiente").count()
    pending_regrets = db.query(RegretRequest).filter(RegretRequest.status != "Resuelta").count()

    active_products = db.query(Product).filter(Product.is_active.is_(True)).count()
    out_of_stock = db.query(Product).filter(Product.is_active.is_(True), Product.stock_status == "out").count()
    controlled_products = db.query(Product).filter(Product.is_active.is_(True), Product.is_controlled.is_(True)).count()
    budgets_count = db.query(Budget).count()

    recent_orders = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .order_by(Order.created_at.desc())
        .limit(10)
        .all()
    )

    cfg = get_active_config(db)
    rate = get_active_exchange_rate(db)
    settings = get_settings()

    return {
        "kpis": {
            "orders_total": total_orders,
            "orders_recibido": status_counts.get("Recibido", 0),
            "orders_confirmado": status_counts.get("Confirmado", 0),
            "orders_facturado": status_counts.get("Facturado", 0),
            "orders_pagado": status_counts.get("Pagado", 0),
            "orders_despachado": status_counts.get("Despachado", 0),
            "orders_cancelado": status_counts.get("Cancelado", 0),
            "controlled_pending": controlled_pending,
            "pending_quotes": pending_quotes,
            "pending_regrets": pending_regrets,
            "active_products": active_products,
            "out_of_stock_products": out_of_stock,
            "controlled_products": controlled_products,
            "budgets_issued": budgets_count,
        },
        "exchange_rate": {
            "rate_ars": float(rate.rate_ars),
            "source": rate.source,
            "mode": rate.mode,
            "fetched_at": rate.fetched_at.isoformat(),
        },
        "whatsapp_api": {
            "configured": settings.whatsapp_credentials_configured,
            "public_number": cfg.whatsapp_number,
            "pending_events": db.query(WhatsAppEvent).filter(WhatsAppEvent.status == "pending_credentials").count(),
            "failed_events": db.query(WhatsAppEvent).filter(WhatsAppEvent.status == "failed").count(),
        },
        "recent_orders": [serialize_order(o, include_internal=True) for o in recent_orders],
    }


# ==============================================================================
# CATEGORIES CRUD
# ==============================================================================

@router.get("/categories")
def admin_list_categories(
    user: User = Depends(require_permission("products:read")),
    db: Session = Depends(get_db),
):
    cats = db.query(Category).order_by(Category.sort_order.asc(), Category.name.asc()).all()
    counts = dict(db.query(Product.category_id, func.count(Product.id)).group_by(Product.category_id).all())
    return [
        {
            "id": c.id,
            "name": c.name,
            "slug": c.slug,
            "description": c.description,
            "sort_order": c.sort_order,
            "is_active": c.is_active,
            "product_count": counts.get(c.id, 0),
        }
        for c in cats
    ]


@router.post("/categories", status_code=201)
def admin_create_category(
    body: CategoryCreate,
    request: Request,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    name = body.name.strip()
    if db.query(Category).filter(func.upper(Category.name) == name.upper()).first():
        raise HTTPException(status_code=409, detail="Ya existe una categoría con ese nombre.")
    slug = _slugify(name)
    if db.query(Category).filter(Category.slug == slug).first():
        slug = f"{slug}-{uuid.uuid4().hex[:4]}"
    cat = Category(
        name=name,
        slug=slug,
        description=body.description,
        sort_order=body.sort_order,
        is_active=body.is_active,
    )
    db.add(cat)
    db.flush()
    log_audit(db, action="category.create", entity_type="category", entity_id=str(cat.id), user=user, details={"name": name}, request=request)
    db.commit()
    db.refresh(cat)
    return {"id": cat.id, "name": cat.name, "slug": cat.slug, "description": cat.description, "sort_order": cat.sort_order, "is_active": cat.is_active}


@router.put("/categories/{cat_id}")
def admin_update_category(
    cat_id: int,
    body: CategoryUpdate,
    request: Request,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    cat = db.query(Category).filter(Category.id == cat_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Categoría no encontrada.")
    data = body.model_dump(exclude_unset=True)
    if "name" in data and data["name"]:
        cat.name = data["name"].strip()
        cat.slug = _slugify(cat.name)
    if "description" in data:
        cat.description = data["description"]
    if "sort_order" in data:
        cat.sort_order = data["sort_order"]
    if "is_active" in data:
        cat.is_active = data["is_active"]
    log_audit(db, action="category.update", entity_type="category", entity_id=str(cat.id), user=user, details=data, request=request)
    db.commit()
    db.refresh(cat)
    return {"id": cat.id, "name": cat.name, "slug": cat.slug, "description": cat.description, "sort_order": cat.sort_order, "is_active": cat.is_active}


@router.delete("/categories/{cat_id}")
def admin_delete_category(
    cat_id: int,
    request: Request,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    cat = db.query(Category).filter(Category.id == cat_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Categoría no encontrada.")
    prod_count = db.query(Product).filter(Product.category_id == cat_id).count()
    if prod_count > 0:
        raise HTTPException(status_code=409, detail=f"No se puede eliminar: tiene {prod_count} productos asociados. Desactivala o reasignalos primero.")
    db.delete(cat)
    log_audit(db, action="category.delete", entity_type="category", entity_id=str(cat_id), user=user, details={"name": cat.name}, request=request)
    db.commit()
    return {"ok": True}


# ==============================================================================
# PRODUCTS CRUD & IMAGE UPLOAD
# ==============================================================================

@router.get("/products")
def admin_list_products(
    q: Optional[str] = None,
    category_id: Optional[int] = None,
    stock_status: Optional[str] = None,
    is_controlled: Optional[bool] = None,
    is_active: Optional[bool] = None,
    user: User = Depends(require_permission("products:read")),
    db: Session = Depends(get_db),
):
    query = db.query(Product).options(joinedload(Product.category), joinedload(Product.variants), joinedload(Product.images))
    if category_id is not None:
        query = query.filter(Product.category_id == category_id)
    if stock_status:
        query = query.filter(Product.stock_status == stock_status)
    if is_controlled is not None:
        query = query.filter(Product.is_controlled.is_(is_controlled))
    if is_active is not None:
        query = query.filter(Product.is_active.is_(is_active))
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(or_(Product.name.ilike(like), Product.sku.ilike(like), Product.subcategory.ilike(like)))
    prods = query.order_by(Product.id.desc()).all()
    return [serialize_product(p) for p in prods]


@router.post("/products", status_code=201)
def admin_create_product(
    body: ProductCreate,
    request: Request,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    if not db.query(Category).filter(Category.id == body.category_id).first():
        raise HTTPException(status_code=404, detail="Categoría inexistente.")
    if db.query(Product).filter(Product.sku == body.sku.strip()).first():
        raise HTTPException(status_code=409, detail="Ya existe un producto con ese código SKU.")

    p = Product(
        sku=body.sku.strip(),
        name=body.name.strip(),
        category_id=body.category_id,
        subcategory=body.subcategory.strip(),
        description=body.description,
        image_url=body.image_url.strip(),
        iva_rate=body.iva_rate,
        stock_status=body.stock_status,
        stock_qty=body.stock_qty,
        lead_time=body.lead_time.strip(),
        is_controlled=body.is_controlled,
        controlled_notes=body.controlled_notes,
        is_offer=body.is_offer,
        offer_compare_usd=body.offer_compare_usd,
        is_new=body.is_new,
        is_active=body.is_active,
    )
    db.add(p)
    db.flush()

    if p.image_url:
        db.add(ProductImage(product_id=p.id, url=p.image_url, alt_text=p.name, is_primary=True, sort_order=0))

    for idx, v in enumerate(body.variants):
        db.add(
            ProductVariant(
                product_id=p.id,
                label=v.label.strip(),
                sku=(v.sku or p.sku).strip(),
                price_usd=v.price_usd,
                stock_status=v.stock_status,
                stock_qty=v.stock_qty,
                sort_order=v.sort_order if v.sort_order else idx,
                is_active=v.is_active,
            )
        )

    log_audit(db, action="product.create", entity_type="product", entity_id=str(p.id), user=user, details={"sku": p.sku, "name": p.name}, request=request)
    db.commit()
    p = db.query(Product).options(joinedload(Product.category), joinedload(Product.variants), joinedload(Product.images)).filter(Product.id == p.id).first()
    return serialize_product(p)


@router.put("/products/{product_id}")
def admin_update_product(
    product_id: int,
    body: ProductUpdate,
    request: Request,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    p = db.query(Product).options(joinedload(Product.variants), joinedload(Product.images)).filter(Product.id == product_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado.")

    data = body.model_dump(exclude_unset=True)
    variants_data = data.pop("variants", None)

    if "sku" in data and data["sku"]:
        dup = db.query(Product).filter(Product.sku == data["sku"].strip(), Product.id != product_id).first()
        if dup:
            raise HTTPException(status_code=409, detail="Otro producto ya utiliza ese código SKU.")
        data["sku"] = data["sku"].strip()
    if "category_id" in data:
        if not db.query(Category).filter(Category.id == data["category_id"]).first():
            raise HTTPException(status_code=404, detail="Categoría inexistente.")

    for field, val in data.items():
        setattr(p, field, val)

    if "image_url" in data and data["image_url"]:
        primary = next((img for img in p.images if img.is_primary), None)
        if primary:
            primary.url = data["image_url"]
        else:
            db.add(ProductImage(product_id=p.id, url=data["image_url"], alt_text=p.name, is_primary=True, sort_order=0))

    if variants_data is not None:
        if len(variants_data) == 0:
            raise HTTPException(status_code=400, detail="El producto debe tener al menos una presentación.")
        existing_map = {v.id: v for v in p.variants}
        kept_ids: set[int] = set()
        for idx, vd in enumerate(variants_data):
            vid = vd.get("id")
            if vid and vid in existing_map:
                v = existing_map[vid]
                v.label = vd["label"].strip()
                v.sku = (vd.get("sku") or p.sku).strip()
                v.price_usd = Decimal(str(vd["price_usd"]))
                v.stock_status = vd.get("stock_status")
                v.stock_qty = vd.get("stock_qty")
                v.sort_order = vd.get("sort_order", idx)
                v.is_active = vd.get("is_active", True)
                kept_ids.add(vid)
            else:
                new_v = ProductVariant(
                    product_id=p.id,
                    label=vd["label"].strip(),
                    sku=(vd.get("sku") or p.sku).strip(),
                    price_usd=Decimal(str(vd["price_usd"])),
                    stock_status=vd.get("stock_status"),
                    stock_qty=vd.get("stock_qty"),
                    sort_order=vd.get("sort_order", idx),
                    is_active=vd.get("is_active", True),
                )
                db.add(new_v)
        for old_id, old_v in existing_map.items():
            if old_id not in kept_ids:
                old_v.is_active = False

    log_audit(
        db,
        action="product.update",
        entity_type="product",
        entity_id=str(p.id),
        user=user,
        details={"sku": p.sku, "updated_fields": list(data.keys()), "variants_updated": variants_data is not None},
        request=request,
    )
    db.commit()
    p = db.query(Product).options(joinedload(Product.category), joinedload(Product.variants), joinedload(Product.images)).filter(Product.id == product_id).first()
    return serialize_product(p)


@router.delete("/products/{product_id}")
def admin_delete_product(
    product_id: int,
    hard: bool = Query(default=False),
    request: Request = None,
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    p = db.query(Product).filter(Product.id == product_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado.")
    if hard:
        sku = p.sku
        db.delete(p)
        log_audit(db, action="product.delete_hard", entity_type="product", entity_id=str(product_id), user=user, details={"sku": sku}, request=request)
    else:
        p.is_active = False
        log_audit(db, action="product.deactivate", entity_type="product", entity_id=str(product_id), user=user, details={"sku": p.sku}, request=request)
    db.commit()
    return {"ok": True, "hard_deleted": hard}


@router.post("/products/{product_id}/upload-image")
async def admin_upload_product_image(
    product_id: int,
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(require_permission("products:write")),
    db: Session = Depends(get_db),
):
    p = db.query(Product).filter(Product.id == product_id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Producto no encontrado.")
    content = await file.read()
    ext = validate_upload(file.filename or "imagen.png", file.content_type or "", content)
    if ext == ".pdf":
        raise HTTPException(status_code=400, detail="Las imágenes de producto deben ser PNG, JPG o WEBP.")
    settings = get_settings()
    img_dir = settings.upload_path / "products"
    img_dir.mkdir(parents=True, exist_ok=True)
    fname = f"prod_{p.id}_{uuid.uuid4().hex[:10]}{ext}"
    (img_dir / fname).write_bytes(content)
    url = f"/uploads/products/{fname}"
    p.image_url = url
    db.add(ProductImage(product_id=p.id, url=url, alt_text=p.name, is_primary=True, sort_order=0))
    log_audit(db, action="product.upload_image", entity_type="product", entity_id=str(p.id), user=user, details={"url": url}, request=request)
    db.commit()
    return {"url": url}


# ==============================================================================
# COMMERCIAL CONFIG & EXCHANGE RATES
# ==============================================================================

@router.get("/config")
def admin_get_config(
    user: User = Depends(require_permission("config:read")),
    db: Session = Depends(get_db),
):
    cfg = get_active_config(db)
    rate = get_active_exchange_rate(db)
    return serialize_public_config(cfg, rate)


@router.put("/config")
def admin_update_config(
    body: CommercialConfigUpdateRequest,
    request: Request,
    user: User = Depends(require_permission("config:write")),
    db: Session = Depends(get_db),
):
    cfg = get_active_config(db)
    data = body.model_dump(exclude_unset=True)
    for field, val in data.items():
        setattr(cfg, field, val)
    cfg.updated_by_id = user.id
    log_audit(db, action="config.update", entity_type="commercial_config", entity_id="1", user=user, details={"fields": list(data.keys())}, request=request)
    db.commit()
    db.refresh(cfg)
    rate = get_active_exchange_rate(db)
    return serialize_public_config(cfg, rate)


@router.get("/exchange-rates")
def admin_list_exchange_rates(
    limit: int = Query(default=30, ge=1, le=200),
    user: User = Depends(require_permission("config:read")),
    db: Session = Depends(get_db),
):
    rows = db.query(ExchangeRate).order_by(ExchangeRate.fetched_at.desc(), ExchangeRate.id.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "rate_ars": float(r.rate_ars),
            "source": r.source,
            "mode": r.mode,
            "is_active": r.is_active,
            "sync_status": r.sync_status,
            "notes": r.notes,
            "error_message": r.error_message,
            "fetched_at": r.fetched_at.isoformat(),
        }
        for r in rows
    ]


@router.post("/exchange-rates/sync")
def admin_sync_bna(
    request: Request,
    user: User = Depends(require_permission("config:write")),
    db: Session = Depends(get_db),
):
    ok, row, err = sync_bna_rate(db, actor=user)
    log_audit(
        db,
        action="exchange_rate.sync_bna",
        entity_type="exchange_rate",
        entity_id=str(row.id) if row else None,
        user=user,
        details={"ok": ok, "rate_ars": float(row.rate_ars) if row else None, "error": err},
        request=request,
    )
    db.commit()
    return {
        "ok": ok,
        "error": err,
        "active_rate": {
            "id": row.id,
            "rate_ars": float(row.rate_ars),
            "source": row.source,
            "mode": row.mode,
            "fetched_at": row.fetched_at.isoformat(),
        }
        if row
        else None,
    }


@router.post("/exchange-rates/manual")
def admin_set_manual_rate(
    body: ManualRateRequest,
    request: Request,
    user: User = Depends(require_permission("config:write")),
    db: Session = Depends(get_db),
):
    row = set_manual_rate(db, rate_ars=body.rate_ars, actor=user, notes=body.notes)
    log_audit(
        db,
        action="exchange_rate.manual",
        entity_type="exchange_rate",
        entity_id=str(row.id),
        user=user,
        details={"rate_ars": float(row.rate_ars), "notes": body.notes},
        request=request,
    )
    db.commit()
    return {
        "id": row.id,
        "rate_ars": float(row.rate_ars),
        "source": row.source,
        "mode": row.mode,
        "fetched_at": row.fetched_at.isoformat(),
    }


# ==============================================================================
# ORDERS & CONTROLLED PRODUCTS MANAGEMENT
# ==============================================================================

@router.get("/orders")
def admin_list_orders(
    q: Optional[str] = None,
    status: Optional[str] = None,
    controlled_only: Optional[bool] = None,
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(require_permission("orders:read")),
    db: Session = Depends(get_db),
):
    query = db.query(Order).options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
    if status and status != "Todos":
        query = query.filter(Order.status == status)
    if controlled_only:
        query = query.filter(Order.has_controlled_items.is_(True))
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Order.number.ilike(like),
                Order.budget_number.ilike(like),
                Order.delivery_city.ilike(like),
                Order.customer_notes.ilike(like),
                cast(Order.customer_snapshot, String).ilike(like),
            )
        )
    orders = query.order_by(Order.created_at.desc()).limit(limit).all()
    return [serialize_order(o, include_internal=True) for o in orders]


@router.get("/orders/{number}")
def admin_get_order(
    number: str,
    user: User = Depends(require_permission("orders:read")),
    db: Session = Depends(get_db),
):
    ref = number.strip().upper()
    o = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .filter((Order.number == ref) | (Order.budget_number == ref))
        .first()
    )
    if not o:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")
    events = db.query(WhatsAppEvent).filter(WhatsAppEvent.order_id == o.id).order_by(WhatsAppEvent.created_at.desc()).all()
    data = serialize_order(o, include_internal=True)
    data["whatsapp_events"] = [
        {
            "id": ev.id,
            "direction": ev.direction,
            "event_type": ev.event_type,
            "message_type": ev.message_type,
            "phone_number": ev.phone_number,
            "message_text": ev.message_text,
            "status": ev.status,
            "attempts": ev.attempts,
            "last_error": ev.last_error,
            "created_at": ev.created_at.isoformat(),
        }
        for ev in events
    ]
    return data


@router.patch("/orders/{number}")
def admin_update_order(
    number: str,
    body: OrderUpdateAdminRequest,
    request: Request,
    user: User = Depends(require_permission("orders:write")),
    db: Session = Depends(get_db),
):
    ref = number.strip().upper()
    o = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .filter((Order.number == ref) | (Order.budget_number == ref))
        .first()
    )
    if not o:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")

    data = body.model_dump(exclude_unset=True)
    history_note = data.pop("history_note", None)
    history_is_internal = data.pop("history_is_internal", True)

    old_status = o.status
    old_ctrl = o.controlled_status

    for field, val in data.items():
        setattr(o, field, val)

    changes: list[str] = []
    if "status" in data and data["status"] != old_status:
        changes.append(f"Estado: {old_status} → {data['status']}")
    if "controlled_status" in data and data["controlled_status"] != old_ctrl:
        changes.append(f"Controlados SEDRONAR/RENPRE: {old_ctrl} → {data['controlled_status']}")
    if "invoice_number" in data and data["invoice_number"]:
        changes.append(f"Factura: {data['invoice_number']}")
    if "tracking_number" in data and data["tracking_number"]:
        changes.append(f"Seguimiento: {data['tracking_number']}")
    if history_note:
        changes.append(history_note)

    if changes:
        db.add(
            OrderStatusHistory(
                order_id=o.id,
                from_status=old_status,
                to_status=o.status,
                actor_name=user.full_name,
                actor_user_id=user.id,
                note=" · ".join(changes),
                is_internal=history_is_internal and ("status" not in data),
            )
        )

    log_audit(
        db,
        action="order.update",
        entity_type="order",
        entity_id=o.number,
        user=user,
        details={"old_status": old_status, "new_status": o.status, "fields": list(data.keys())},
        request=request,
    )
    db.commit()
    o = (
        db.query(Order)
        .options(joinedload(Order.items), joinedload(Order.history), joinedload(Order.documents))
        .filter(Order.id == o.id)
        .first()
    )
    return serialize_order(o, include_internal=True)


@router.patch("/orders/{number}/items/{item_id}")
def admin_update_order_item(
    number: str,
    item_id: int,
    body: OrderItemUpdateAdminRequest,
    request: Request,
    user: User = Depends(require_permission("orders:write")),
    db: Session = Depends(get_db),
):
    ref = number.strip().upper()
    o = db.query(Order).options(joinedload(Order.items)).filter((Order.number == ref) | (Order.budget_number == ref)).first()
    if not o:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")
    item = next((i for i in o.items if i.id == item_id), None)
    if not item:
        raise HTTPException(status_code=404, detail="Artículo del pedido no encontrado.")

    changes = []
    if body.confirmed_quantity is not None:
        changes.append(f"Cantidad confirmada {item.confirmed_quantity} → {body.confirmed_quantity}")
        item.confirmed_quantity = body.confirmed_quantity
    if body.item_status is not None:
        changes.append(f"Estado ítem {item.item_status} → {body.item_status}")
        item.item_status = body.item_status
        if body.item_status == "Faltante":
            item.confirmed_quantity = 0

    # Auto-derive overall controlled_status when controlled items are reviewed
    if o.has_controlled_items:
        ctl_items = [i for i in o.items if i.is_controlled]
        if all(i.item_status == "Habilitación aprobada" for i in ctl_items):
            o.controlled_status = "Aprobada"
        elif all(i.item_status == "Habilitación rechazada" for i in ctl_items):
            o.controlled_status = "Rechazada"

    if changes:
        db.add(
            OrderStatusHistory(
                order_id=o.id,
                from_status=o.status,
                to_status=o.status,
                actor_name=user.full_name,
                actor_user_id=user.id,
                note=f"{item.product_name[:48]}: " + "; ".join(changes),
                is_internal=False,
            )
        )

    log_audit(db, action="order_item.update", entity_type="order_item", entity_id=str(item.id), user=user, details={"order": o.number, "changes": changes}, request=request)
    db.commit()
    return {"ok": True, "item_id": item.id, "confirmed_quantity": item.confirmed_quantity, "item_status": item.item_status, "order_controlled_status": o.controlled_status}


@router.patch("/documents/{doc_id}")
def admin_review_controlled_document(
    doc_id: int,
    body: ControlledDocumentReviewRequest,
    request: Request,
    user: User = Depends(require_permission("orders:write")),
    db: Session = Depends(get_db),
):
    doc = db.query(ControlledDocument).options(joinedload(ControlledDocument.order).joinedload(Order.items)).filter(ControlledDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Documento no encontrado.")

    doc.status = body.status
    doc.review_notes = body.review_notes
    doc.reviewed_by_id = user.id
    doc.reviewed_at = datetime.now(timezone.utc)

    order = doc.order
    if order and order.has_controlled_items:
        if body.status == "Aprobada":
            order.controlled_status = "Aprobada"
            for it in order.items:
                if it.is_controlled:
                    it.item_status = "Habilitación aprobada"
        elif body.status == "Rechazada":
            order.controlled_status = "Rechazada"
            for it in order.items:
                if it.is_controlled:
                    it.item_status = "Habilitación rechazada"
        else:
            order.controlled_status = "En revisión"

        db.add(
            OrderStatusHistory(
                order_id=order.id,
                from_status=order.status,
                to_status=order.status,
                actor_name=user.full_name,
                actor_user_id=user.id,
                note=f"Documentación SEDRONAR/RENPRE ({doc.file_name}): {body.status}. {body.review_notes}".strip(),
                is_internal=False,
            )
        )

    log_audit(db, action="controlled_doc.review", entity_type="controlled_document", entity_id=str(doc.id), user=user, details={"status": body.status}, request=request)
    db.commit()
    return {"id": doc.id, "status": doc.status, "review_notes": doc.review_notes, "order_controlled_status": order.controlled_status if order else None}


@router.post("/orders/{number}/whatsapp-auto-reply")
def admin_trigger_order_whatsapp_reply(
    number: str,
    request: Request,
    user: User = Depends(require_permission("orders:write")),
    db: Session = Depends(get_db),
):
    ref = number.strip().upper()
    o = db.query(Order).options(joinedload(Order.items)).filter((Order.number == ref) | (Order.budget_number == ref)).first()
    if not o:
        raise HTTPException(status_code=404, detail="Pedido no encontrado.")
    reply_type, reply_text = build_auto_reply_text(o)
    phone = (o.customer_snapshot or {}).get("phone", "")
    ev, is_dup = dispatch_whatsapp_event(
        db,
        idempotency_key=f"auto_reply:{o.number}:{reply_type}",
        direction="outbound",
        event_type=f"auto_reply_{reply_type}",
        message_type=reply_type,
        phone_number=phone,
        message_text=reply_text,
        order=o,
    )
    log_audit(db, action="whatsapp.auto_reply_dispatch", entity_type="order", entity_id=o.number, user=user, details={"status": ev.status, "duplicate": is_dup}, request=request)
    db.commit()
    return {
        "event_id": ev.id,
        "duplicate": is_dup,
        "message_type": ev.message_type,
        "status": ev.status,
        "message_text": ev.message_text,
        "last_error": ev.last_error,
    }


# ==============================================================================
# VOLUME QUOTES & REGRET REQUESTS
# ==============================================================================

@router.get("/quotes")
def admin_list_quotes(
    status: Optional[str] = None,
    user: User = Depends(require_permission("quotes:read")),
    db: Session = Depends(get_db),
):
    query = db.query(VolumeQuote)
    if status and status != "Todos":
        query = query.filter(VolumeQuote.status == status)
    rows = query.order_by(VolumeQuote.created_at.desc()).limit(200).all()
    prod_ids = [r.product_id for r in rows if r.product_id]
    prods = {p.id: p for p in db.query(Product).filter(Product.id.in_(prod_ids)).all()} if prod_ids else {}
    return [
        {
            "id": r.id,
            "number": r.number,
            "quote_type": r.quote_type,
            "product_id": r.product_id,
            "product_name": prods[r.product_id].name if r.product_id in prods else r.product_name_free,
            "quantity": r.quantity,
            "contact_name": r.contact_name,
            "contact_info": r.contact_info,
            "organization": r.organization,
            "cuit": r.cuit,
            "notes": r.notes,
            "status": r.status,
            "admin_response": r.admin_response,
            "responded_at": r.responded_at.isoformat() if r.responded_at else None,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.patch("/quotes/{quote_id}")
def admin_reply_quote(
    quote_id: int,
    body: VolumeQuoteReplyRequest,
    request: Request,
    user: User = Depends(require_permission("quotes:write")),
    db: Session = Depends(get_db),
):
    q = db.query(VolumeQuote).filter(VolumeQuote.id == quote_id).first()
    if not q:
        raise HTTPException(status_code=404, detail="Solicitud de cotización no encontrada.")
    q.status = body.status
    q.admin_response = body.admin_response
    q.responded_by_id = user.id
    q.responded_at = datetime.now(timezone.utc)
    log_audit(db, action="quote.reply", entity_type="volume_quote", entity_id=q.number, user=user, details={"status": q.status}, request=request)
    db.commit()
    return {"id": q.id, "number": q.number, "status": q.status, "admin_response": q.admin_response}


@router.get("/regret-requests")
def admin_list_regrets(
    user: User = Depends(require_permission("orders:read")),
    db: Session = Depends(get_db),
):
    rows = db.query(RegretRequest).order_by(RegretRequest.created_at.desc()).limit(100).all()
    return [
        {
            "id": r.id,
            "code": r.code,
            "order_number": r.order_number,
            "email": r.email,
            "reason": r.reason,
            "status": r.status,
            "admin_notes": r.admin_notes,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


# ==============================================================================
# WHATSAPP EVENTS LOG & RETRY
# ==============================================================================

@router.get("/whatsapp/events")
def admin_list_whatsapp_events(
    limit: int = Query(default=100, ge=1, le=300),
    user: User = Depends(require_permission("whatsapp:read")),
    db: Session = Depends(get_db),
):
    rows = db.query(WhatsAppEvent).order_by(WhatsAppEvent.created_at.desc()).limit(limit).all()
    settings = get_settings()
    return {
        "configured": settings.whatsapp_credentials_configured,
        "events": [
            {
                "id": e.id,
                "idempotency_key": e.idempotency_key,
                "direction": e.direction,
                "event_type": e.event_type,
                "order_number": e.order_number,
                "budget_number": e.budget_number,
                "phone_number": e.phone_number,
                "message_type": e.message_type,
                "message_text": e.message_text,
                "status": e.status,
                "attempts": e.attempts,
                "last_error": e.last_error,
                "created_at": e.created_at.isoformat(),
            }
            for e in rows
        ],
    }


@router.post("/whatsapp/events/{event_id}/retry")
def admin_retry_whatsapp_event(
    event_id: int,
    request: Request,
    user: User = Depends(require_permission("whatsapp:write")),
    db: Session = Depends(get_db),
):
    ev = db.query(WhatsAppEvent).filter(WhatsAppEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Evento de WhatsApp no encontrado.")
    retry_whatsapp_event(db, ev)
    log_audit(db, action="whatsapp.retry", entity_type="whatsapp_event", entity_id=str(ev.id), user=user, details={"status": ev.status}, request=request)
    db.commit()
    return {"id": ev.id, "status": ev.status, "attempts": ev.attempts, "last_error": ev.last_error}


# ==============================================================================
# USERS, ROLES & AUDIT LOGS
# ==============================================================================

@router.get("/roles")
def admin_list_roles(
    user: User = Depends(require_permission("users:read")),
    db: Session = Depends(get_db),
):
    roles = db.query(Role).order_by(Role.id.asc()).all()
    return [{"id": r.id, "code": r.code, "name": r.name, "description": r.description, "permissions": r.permissions} for r in roles]


@router.get("/users")
def admin_list_users(
    user: User = Depends(require_permission("users:read")),
    db: Session = Depends(get_db),
):
    users = db.query(User).options(joinedload(User.role)).order_by(User.id.asc()).all()
    return [serialize_user(u) for u in users]


@router.post("/users", status_code=201)
def admin_create_user(
    body: UserCreateRequest,
    request: Request,
    user: User = Depends(require_permission("users:write")),
    db: Session = Depends(get_db),
):
    email = str(body.email).lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="Ya existe un usuario con ese correo.")
    role = db.query(Role).filter(Role.code == body.role_code.strip()).first()
    if not role:
        raise HTTPException(status_code=404, detail="Rol inexistente.")
    new_user = User(
        email=email,
        full_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role_id=role.id,
        is_active=body.is_active,
    )
    db.add(new_user)
    db.flush()
    log_audit(db, action="user.create", entity_type="user", entity_id=str(new_user.id), user=user, details={"email": email, "role": role.code}, request=request)
    db.commit()
    new_user = db.query(User).options(joinedload(User.role)).filter(User.id == new_user.id).first()
    return serialize_user(new_user)


@router.patch("/users/{target_user_id}")
def admin_update_user(
    target_user_id: int,
    body: UserUpdateRequest,
    request: Request,
    user: User = Depends(require_permission("users:write")),
    db: Session = Depends(get_db),
):
    target = db.query(User).options(joinedload(User.role)).filter(User.id == target_user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    if target.id == user.id and body.is_active is False:
        raise HTTPException(status_code=400, detail="No podés desactivar tu propia cuenta activa.")

    changes = []
    if body.full_name is not None:
        target.full_name = body.full_name.strip()
        changes.append("full_name")
    if body.role_code is not None:
        role = db.query(Role).filter(Role.code == body.role_code.strip()).first()
        if not role:
            raise HTTPException(status_code=404, detail="Rol inexistente.")
        target.role_id = role.id
        changes.append(f"role:{role.code}")
    if body.is_active is not None:
        target.is_active = body.is_active
        changes.append(f"is_active:{body.is_active}")
    if body.password is not None:
        target.password_hash = hash_password(body.password)
        changes.append("password_reset")

    log_audit(db, action="user.update", entity_type="user", entity_id=str(target.id), user=user, details={"changes": changes}, request=request)
    db.commit()
    target = db.query(User).options(joinedload(User.role)).filter(User.id == target.id).first()
    return serialize_user(target)


@router.get("/audit-logs")
def admin_audit_logs(
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(require_permission("audit:read")),
    db: Session = Depends(get_db),
):
    logs = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(limit).all()
    return [
        {
            "id": l.id,
            "user_email": l.user_email,
            "action": l.action,
            "entity_type": l.entity_type,
            "entity_id": l.entity_id,
            "details": l.details,
            "ip_address": l.ip_address,
            "created_at": l.created_at.isoformat(),
        }
        for l in logs
    ]
