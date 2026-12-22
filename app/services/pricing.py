"""Authoritative backend commercial calculation engine.

Handles USD pricing, BNA vendedor exchange rate, mixed IVA rates (21%, 10.5%, 0%),
volume discounts, free shipping thresholds, and consistent HALF_UP rounding.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Iterable, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session, joinedload

from app.models import CommercialConfig, ExchangeRate, Product, ProductVariant

TWO_PLACES = Decimal("0.01")
HUNDRED = Decimal("100")


def r2(value: Decimal | float | int | str) -> Decimal:
    return Decimal(str(value)).quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def fmt_iva_key(rate: Decimal) -> str:
    norm = rate.normalize()
    s = format(norm, "f")
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s


@dataclass
class PricedLine:
    product_id: int
    variant_id: int
    sku: str
    product_name: str
    variant_label: str
    image_url: str
    quantity: int
    list_unit_usd: Decimal
    unit_usd: Decimal
    iva_rate: Decimal
    subtotal_usd: Decimal
    iva_usd: Decimal
    total_usd: Decimal
    is_controlled: bool
    stock_status: str
    lead_time: str
    volume_applied: bool


@dataclass
class PricingResult:
    lines: list[PricedLine]
    subtotal_list_usd: Decimal
    volume_discount_applied: bool
    volume_discount_min_usd: Decimal
    volume_discount_pct: Decimal
    volume_discount_usd: Decimal
    volume_discount_missing_usd: Decimal
    net_usd: Decimal
    iva_breakdown: dict[str, dict[str, str]]
    iva_total_usd: Decimal
    total_usd: Decimal
    exchange_rate_ars: Decimal
    exchange_rate_date: datetime
    exchange_rate_source: str
    total_ars_ref: Decimal
    free_shipping_min_usd: Decimal
    free_shipping_qualified: bool
    free_shipping_missing_usd: Decimal
    has_controlled_items: bool
    has_common_items: bool
    controlled_lines: list[PricedLine] = field(default_factory=list)
    common_lines: list[PricedLine] = field(default_factory=list)


def get_active_config(db: Session) -> CommercialConfig:
    cfg = db.query(CommercialConfig).filter(CommercialConfig.id == 1).first()
    if not cfg:
        cfg = CommercialConfig(id=1)
        db.add(cfg)
        db.flush()
    return cfg


def get_active_exchange_rate(db: Session) -> ExchangeRate:
    rate = (
        db.query(ExchangeRate)
        .filter(ExchangeRate.is_active.is_(True), ExchangeRate.sync_status == "ok")
        .order_by(ExchangeRate.fetched_at.desc(), ExchangeRate.id.desc())
        .first()
    )
    if not rate:
        raise HTTPException(
            status_code=503,
            detail="No hay una cotización del dólar activa configurada. Definí una tasa desde el panel administrativo.",
        )
    return rate


def calculate_cart_pricing(
    db: Session,
    items: Iterable[dict],
    *,
    allow_out_of_stock: bool = False,
    cfg: Optional[CommercialConfig] = None,
    exchange_rate: Optional[ExchangeRate] = None,
) -> PricingResult:
    """Compute authoritative pricing directly from PostgreSQL catalog rows."""
    item_list = list(items)
    if not item_list:
        raise HTTPException(status_code=400, detail="El carrito no contiene productos.")

    cfg = cfg or get_active_config(db)
    rate_row = exchange_rate or get_active_exchange_rate(db)

    # Merge duplicate (product_id, variant_id) entries cleanly
    merged: list[tuple[int, Optional[int], int]] = []
    index_map: dict[tuple[int, Optional[int]], int] = {}
    for raw in item_list:
        pid = int(raw["product_id"])
        vid = int(raw["variant_id"]) if raw.get("variant_id") is not None else None
        qty = int(raw["quantity"])
        if qty <= 0 or qty > 100000:
            raise HTTPException(status_code=400, detail=f"Cantidad inválida ({qty}) para producto {pid}.")
        key = (pid, vid)
        if key in index_map:
            idx = index_map[key]
            merged[idx] = (pid, vid, merged[idx][2] + qty)
        else:
            index_map[key] = len(merged)
            merged.append((pid, vid, qty))

    product_ids = list({pid for pid, _, _ in merged})
    products = (
        db.query(Product)
        .options(joinedload(Product.variants))
        .filter(Product.id.in_(product_ids), Product.is_active.is_(True))
        .all()
    )
    prod_map = {p.id: p for p in products}

    resolved: list[tuple[Product, ProductVariant, int]] = []
    subtotal_list_usd = Decimal("0.00")

    for pid, vid, qty in merged:
        product = prod_map.get(pid)
        if not product:
            raise HTTPException(status_code=404, detail=f"Producto #{pid} no encontrado o inactivo.")

        active_variants = [v for v in product.variants if v.is_active]
        if not active_variants:
            raise HTTPException(status_code=400, detail=f"El producto '{product.name}' no tiene presentaciones activas.")

        variant = None
        if vid is not None:
            variant = next((v for v in active_variants if v.id == vid), None)
            if not variant:
                raise HTTPException(
                    status_code=404,
                    detail=f"Presentación #{vid} no encontrada para '{product.name}'.",
                )
        else:
            variant = active_variants[0]

        eff_stock = variant.stock_status or product.stock_status
        if eff_stock == "out" and not allow_out_of_stock:
            raise HTTPException(
                status_code=400,
                detail=f"El producto '{product.name}' ({variant.label}) figura sin stock. Podés consultar reposición.",
            )

        eff_qty = variant.stock_qty if variant.stock_qty is not None else product.stock_qty
        if eff_qty is not None and not allow_out_of_stock and qty > eff_qty:
            raise HTTPException(
                status_code=400,
                detail=f"Stock insuficiente para '{product.name}' ({variant.label}): disponible {eff_qty}, solicitado {qty}.",
            )

        list_unit = r2(variant.price_usd)
        subtotal_list_usd = r2(subtotal_list_usd + r2(list_unit * qty))
        resolved.append((product, variant, qty))

    vol_min = r2(cfg.volume_discount_min_usd)
    vol_pct = r2(cfg.volume_discount_pct)
    volume_applied = vol_pct > Decimal("0.00") and subtotal_list_usd >= vol_min
    discount_factor = (HUNDRED - vol_pct) / HUNDRED if volume_applied else Decimal("1")

    lines: list[PricedLine] = []
    net_by_iva: dict[Decimal, Decimal] = {}
    net_usd = Decimal("0.00")

    for product, variant, qty in resolved:
        list_unit = r2(variant.price_usd)
        unit_usd = r2(list_unit * discount_factor) if volume_applied else list_unit
        iva_rate = r2(product.iva_rate)
        line_net = r2(unit_usd * qty)
        line_iva = r2(line_net * iva_rate / HUNDRED)
        line_total = r2(line_net + line_iva)

        net_usd = r2(net_usd + line_net)
        net_by_iva[iva_rate] = r2(net_by_iva.get(iva_rate, Decimal("0.00")) + line_net)

        eff_stock = variant.stock_status or product.stock_status
        lines.append(
            PricedLine(
                product_id=product.id,
                variant_id=variant.id,
                sku=variant.sku or product.sku,
                product_name=product.name,
                variant_label=variant.label,
                image_url=product.image_url,
                quantity=qty,
                list_unit_usd=list_unit,
                unit_usd=unit_usd,
                iva_rate=iva_rate,
                subtotal_usd=line_net,
                iva_usd=line_iva,
                total_usd=line_total,
                is_controlled=bool(product.is_controlled),
                stock_status=eff_stock,
                lead_time=product.lead_time,
                volume_applied=volume_applied,
            )
        )

    # Calculate IVA per tax rate on grouped net subtotals (exact Argentine invoicing practice)
    iva_breakdown: dict[str, dict[str, str]] = {}
    iva_total_usd = Decimal("0.00")
    for rate_dec in sorted(net_by_iva.keys(), reverse=True):
        rate_net = r2(net_by_iva[rate_dec])
        rate_iva = r2(rate_net * rate_dec / HUNDRED)
        iva_total_usd = r2(iva_total_usd + rate_iva)
        iva_breakdown[fmt_iva_key(rate_dec)] = {
            "rate": fmt_iva_key(rate_dec),
            "net_usd": f"{rate_net:.2f}",
            "iva_usd": f"{rate_iva:.2f}",
        }

    total_usd = r2(net_usd + iva_total_usd)
    volume_discount_usd = r2(subtotal_list_usd - net_usd) if volume_applied else Decimal("0.00")
    volume_missing = max(Decimal("0.00"), r2(vol_min - subtotal_list_usd))

    rate_val = Decimal(str(rate_row.rate_ars))
    total_ars_ref = r2(total_usd * rate_val)

    free_min = r2(cfg.free_shipping_min_usd)
    free_qualified = net_usd >= free_min
    free_missing = max(Decimal("0.00"), r2(free_min - net_usd))

    controlled_lines = [l for l in lines if l.is_controlled]
    common_lines = [l for l in lines if not l.is_controlled]

    rate_date = rate_row.fetched_at
    if rate_date.tzinfo is None:
        rate_date = rate_date.replace(tzinfo=timezone.utc)

    return PricingResult(
        lines=lines,
        subtotal_list_usd=subtotal_list_usd,
        volume_discount_applied=volume_applied,
        volume_discount_min_usd=vol_min,
        volume_discount_pct=vol_pct if volume_applied else Decimal("0.00"),
        volume_discount_usd=volume_discount_usd,
        volume_discount_missing_usd=volume_missing,
        net_usd=net_usd,
        iva_breakdown=iva_breakdown,
        iva_total_usd=iva_total_usd,
        total_usd=total_usd,
        exchange_rate_ars=rate_val,
        exchange_rate_date=rate_date,
        exchange_rate_source=rate_row.source,
        total_ars_ref=total_ars_ref,
        free_shipping_min_usd=free_min,
        free_shipping_qualified=free_qualified,
        free_shipping_missing_usd=free_missing,
        has_controlled_items=bool(controlled_lines),
        has_common_items=bool(common_lines),
        controlled_lines=controlled_lines,
        common_lines=common_lines,
    )


def format_ars(amount: Decimal | float) -> str:
    val = int(Decimal(str(amount)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return "$ " + f"{val:,}".replace(",", ".")


def format_usd(amount: Decimal | float) -> str:
    val = r2(amount)
    s = f"{val:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"US$ {s}"


def format_num_ar(amount: Decimal | float, decimals: int = 2) -> str:
    q = Decimal("1") if decimals == 0 else Decimal("1." + "0" * decimals)
    val = Decimal(str(amount)).quantize(q, rounding=ROUND_HALF_UP)
    s = f"{val:,.{decimals}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return s
