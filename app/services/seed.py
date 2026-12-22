"""Safe, idempotent initial database seeding (roles, admin user, commercial config, 46 products)."""
from __future__ import annotations

import json
import logging
import re
from decimal import Decimal
from pathlib import Path

from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Category,
    CommercialConfig,
    ExchangeRate,
    Product,
    ProductImage,
    ProductVariant,
    Role,
    User,
)
from app.security import hash_password
from app.services.exchange_rate import fetch_live_bna_sell_rate
from app.services.sequences import ensure_sequences

logger = logging.getLogger("distrilab.seed")

ROLE_DEFINITIONS = [
    {
        "code": "superadmin",
        "name": "Super Administrador",
        "description": "Acceso total al sistema, usuarios, roles y configuración crítica.",
        "permissions": ["*"],
    },
    {
        "code": "admin",
        "name": "Administrador Comercial",
        "description": "Gestión de catálogo, precios, dólar, pedidos, cotizaciones y configuración comercial.",
        "permissions": [
            "dashboard:read",
            "products:read",
            "products:write",
            "orders:read",
            "orders:write",
            "quotes:read",
            "quotes:write",
            "config:read",
            "config:write",
            "whatsapp:read",
            "whatsapp:write",
            "audit:read",
            "users:read",
        ],
    },
    {
        "code": "ventas",
        "name": "Ventas / Atención",
        "description": "Revisión de pedidos, presupuestos, documentación controlada y cotizaciones por volumen.",
        "permissions": [
            "dashboard:read",
            "products:read",
            "orders:read",
            "orders:write",
            "quotes:read",
            "quotes:write",
            "whatsapp:read",
            "config:read",
        ],
    },
    {
        "code": "deposito",
        "name": "Depósito / Logística",
        "description": "Consulta de pedidos, actualización de despacho y stock.",
        "permissions": [
            "dashboard:read",
            "products:read",
            "products:write",
            "orders:read",
            "orders:write",
        ],
    },
]

CATEGORY_ORDER = [
    "MATERIAL DE VIDRIO",
    "MATERIAL PLÁSTICO",
    "QUÍMICA",
    "MEDIOS DE CULTIVO",
]


def _slugify(text: str) -> str:
    s = text.lower().strip()
    replacements = {"á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ñ": "n", "ü": "u"}
    for a, b in replacements.items():
        s = s.replace(a, b)
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or "categoria"


def seed_roles(db: Session) -> dict[str, Role]:
    role_map: dict[str, Role] = {}
    for rdef in ROLE_DEFINITIONS:
        row = db.query(Role).filter(Role.code == rdef["code"]).first()
        if not row:
            row = Role(**rdef)
            db.add(row)
            db.flush()
        else:
            row.permissions = rdef["permissions"]
            row.name = rdef["name"]
            row.description = rdef["description"]
        role_map[rdef["code"]] = row
    return role_map


def seed_initial_admin(db: Session, role_map: dict[str, Role]) -> User | None:
    if db.query(User).count() > 0:
        return None
    settings = get_settings()
    admin = User(
        email=settings.initial_admin_email.lower().strip(),
        full_name=settings.initial_admin_name,
        password_hash=hash_password(settings.initial_admin_password),
        role_id=role_map["superadmin"].id,
        is_active=True,
    )
    db.add(admin)
    db.flush()
    logger.info("Initial admin user created: %s", admin.email)
    return admin


def seed_commercial_config(db: Session) -> CommercialConfig:
    cfg = db.query(CommercialConfig).filter(CommercialConfig.id == 1).first()
    if not cfg:
        settings = get_settings()
        cfg = CommercialConfig(
            id=1,
            whatsapp_number=settings.whatsapp_public_number,
        )
        db.add(cfg)
        db.flush()
    return cfg


def seed_exchange_rate(db: Session, *, try_live: bool = True) -> ExchangeRate:
    existing = db.query(ExchangeRate).filter(ExchangeRate.is_active.is_(True), ExchangeRate.sync_status == "ok").first()
    if existing:
        return existing

    rate_val = Decimal("1475.00")
    source = "Banco Nación · billete vendedor (valor inicial de referencia)"
    mode = "auto"
    if try_live:
        try:
            rate_val, source = fetch_live_bna_sell_rate(timeout=6.0)
        except Exception as exc:
            logger.warning("Live BNA fetch skipped during seed, using fallback reference rate: %s", exc)

    row = ExchangeRate(
        currency="USD",
        rate_ars=rate_val,
        source=source,
        mode=mode,
        is_active=True,
        notes="Cotización inicial del sistema",
        sync_status="ok",
    )
    db.add(row)
    db.flush()
    return row


def seed_initial_catalog(db: Session, catalog_path: Path | None = None) -> dict[str, int]:
    """Idempotently import the 46 prototype products & 58 variants from initial_catalog.json."""
    path = catalog_path or (Path(__file__).resolve().parents[2] / "data" / "initial_catalog.json")
    if not path.exists():
        logger.warning("Catalog JSON not found at %s", path)
        return {"categories_created": 0, "products_created": 0, "variants_created": 0}

    raw_items = json.loads(path.read_text(encoding="utf-8"))
    cats_created = 0
    prods_created = 0
    vars_created = 0

    cat_map: dict[str, Category] = {c.name: c for c in db.query(Category).all()}

    for idx, cname in enumerate(CATEGORY_ORDER):
        if cname not in cat_map:
            cat = Category(name=cname, slug=_slugify(cname), sort_order=idx + 1, is_active=True)
            db.add(cat)
            db.flush()
            cat_map[cname] = cat
            cats_created += 1

    for item in raw_items:
        cname = item["cat"].strip()
        if cname not in cat_map:
            cat = Category(name=cname, slug=_slugify(cname), sort_order=len(cat_map) + 1, is_active=True)
            db.add(cat)
            db.flush()
            cat_map[cname] = cat
            cats_created += 1

        ext_id = str(item["id"])
        sku = item["sku"].strip()
        existing = (
            db.query(Product)
            .filter((Product.external_id == ext_id) | (Product.sku == sku))
            .first()
        )
        if existing:
            continue

        product = Product(
            external_id=ext_id,
            sku=sku,
            name=item["name"].strip(),
            category_id=cat_map[cname].id,
            subcategory=(item.get("sub") or "").strip(),
            description="",
            image_url=(item.get("img") or "").strip(),
            iva_rate=Decimal(str(item["iva"])),
            stock_status=item.get("stock", "ok"),
            lead_time=(item.get("lead") or "24–48 h hábiles").strip(),
            is_controlled=bool(item.get("controlled", False)),
            is_offer=bool(item.get("offer", False)),
            is_new=bool(item.get("new", False)),
            is_active=True,
        )
        db.add(product)
        db.flush()
        prods_created += 1

        if product.image_url:
            db.add(
                ProductImage(
                    product_id=product.id,
                    url=product.image_url,
                    alt_text=product.name,
                    is_primary=True,
                    sort_order=0,
                )
            )

        for v_idx, v in enumerate(item.get("variants") or []):
            variant = ProductVariant(
                product_id=product.id,
                external_id=str(v.get("id") or ""),
                label=v["label"].strip(),
                sku=(v.get("sku") or sku).strip(),
                price_usd=Decimal(str(v["usd"])),
                sort_order=v_idx,
                is_active=True,
            )
            db.add(variant)
            vars_created += 1

    db.flush()
    return {
        "categories_created": cats_created,
        "products_created": prods_created,
        "variants_created": vars_created,
    }


def run_initial_seed(db: Session, *, try_live_rate: bool = True) -> dict[str, object]:
    role_map = seed_roles(db)
    admin = seed_initial_admin(db, role_map)
    ensure_sequences(db)
    seed_commercial_config(db)
    rate = seed_exchange_rate(db, try_live=try_live_rate)
    catalog_stats = seed_initial_catalog(db)
    db.commit()
    return {
        "admin_created": admin.email if admin else None,
        "active_rate_ars": float(rate.rate_ars),
        **catalog_stats,
    }
