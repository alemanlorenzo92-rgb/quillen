"""Complete relational PostgreSQL schema for Distrilab."""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


# ==============================================================================
# 1. ROLES & ADMIN USERS & AUDIT LOGS
# ==============================================================================

class Role(Base):
    __tablename__ = "roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    permissions: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    users: Mapped[list["User"]] = relationship("User", back_populates="role")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    email: Mapped[str] = mapped_column(String(180), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id", ondelete="RESTRICT"), nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    role: Mapped["Role"] = relationship("Role", back_populates="users")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    user_email: Mapped[str] = mapped_column(String(180), default="system", nullable=False)
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    entity_id: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


# ==============================================================================
# 2. CATALOG: CATEGORIES, PRODUCTS, VARIANTS, IMAGES
# ==============================================================================

class Category(Base):
    __tablename__ = "categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    slug: Mapped[str] = mapped_column(String(140), unique=True, nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    products: Mapped[list["Product"]] = relationship("Product", back_populates="category")


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("iva_rate IN (0, 10.5, 21)", name="ck_product_iva_rate"),
        CheckConstraint("stock_status IN ('ok', 'confirm', 'out')", name="ck_product_stock_status"),
        Index("ix_products_active_flags", "is_active", "is_new", "is_offer", "is_controlled"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    external_id: Mapped[Optional[str]] = mapped_column(String(40), unique=True, nullable=True, index=True)
    sku: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(300), nullable=False, index=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False, index=True)
    subcategory: Mapped[str] = mapped_column(String(160), default="", nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    image_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("21.00"), nullable=False)
    stock_status: Mapped[str] = mapped_column(String(20), default="ok", nullable=False, index=True)
    stock_qty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    lead_time: Mapped[str] = mapped_column(String(120), default="24–48 h hábiles", nullable=False)
    is_controlled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    controlled_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_offer: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    offer_compare_usd: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    is_new: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    category: Mapped["Category"] = relationship("Category", back_populates="products")
    variants: Mapped[list["ProductVariant"]] = relationship(
        "ProductVariant",
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductVariant.sort_order, ProductVariant.id",
    )
    images: Mapped[list["ProductImage"]] = relationship(
        "ProductImage",
        back_populates="product",
        cascade="all, delete-orphan",
        order_by="ProductImage.sort_order, ProductImage.id",
    )


class ProductVariant(Base):
    __tablename__ = "product_variants"
    __table_args__ = (
        CheckConstraint("price_usd >= 0", name="ck_variant_price_nonneg"),
        Index("ix_variant_product_active", "product_id", "is_active"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    external_id: Mapped[Optional[str]] = mapped_column(String(40), nullable=True, index=True)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    sku: Mapped[str] = mapped_column(String(80), default="", nullable=False, index=True)
    price_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    stock_status: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    stock_qty: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    product: Mapped["Product"] = relationship("Product", back_populates="variants")


class ProductImage(Base):
    __tablename__ = "product_images"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    alt_text: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    product: Mapped["Product"] = relationship("Product", back_populates="images")


# ==============================================================================
# 3. COMMERCIAL CONFIG & DAILY EXCHANGE RATES
# ==============================================================================

class CommercialConfig(Base):
    __tablename__ = "commercial_config"
    __table_args__ = (
        CheckConstraint("free_shipping_min_usd >= 0", name="ck_cfg_free_ship_nonneg"),
        CheckConstraint("volume_discount_min_usd >= 0", name="ck_cfg_vol_min_nonneg"),
        CheckConstraint("volume_discount_pct >= 0 AND volume_discount_pct <= 100", name="ck_cfg_vol_pct_range"),
        CheckConstraint("budget_validity_days >= 1", name="ck_cfg_budget_days_pos"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    business_name: Mapped[str] = mapped_column(String(160), default="Distrilab", nullable=False)
    business_subtitle: Mapped[str] = mapped_column(
        String(255),
        default="Insumos y reactivos para laboratorios, hospitales, universidades e industria",
        nullable=False,
    )
    business_cuit: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    business_address: Mapped[str] = mapped_column(String(255), default="Río Cuarto, Córdoba, Argentina", nullable=False)
    business_hours: Mapped[str] = mapped_column(String(160), default="Lunes a viernes, de 8 a 17 h", nullable=False)
    business_email: Mapped[str] = mapped_column(String(180), default="infodistrilabinsumos@gmail.com", nullable=False)
    whatsapp_number: Mapped[str] = mapped_column(String(40), default="5493584867666", nullable=False)
    whatsapp_display: Mapped[str] = mapped_column(String(60), default="+54 9 358 486-7666", nullable=False)

    free_shipping_min_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("300.00"), nullable=False)
    free_shipping_zones: Mapped[list[str]] = mapped_column(
        JSON,
        default=lambda: ["Río Cuarto y zona", "Córdoba capital e interior", "Todo el país (Andreani / transporte habitual)"],
        nullable=False,
    )
    free_shipping_exclusions: Mapped[str] = mapped_column(
        Text,
        default="Productos con requerimientos especiales de transporte, cadena de frío o sustancias peligrosas pueden tener condiciones de flete específicas a confirmar por el equipo.",
        nullable=False,
    )
    shipping_rules_text: Mapped[str] = mapped_column(
        Text,
        default="Envío sin cargo en pedidos desde el umbral vigente sin IVA. Por debajo de ese monto, el flete se cotiza aparte en pesos argentinos.",
        nullable=False,
    )

    volume_discount_min_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("600.00"), nullable=False)
    volume_discount_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("10.00"), nullable=False)

    budget_validity_days: Mapped[int] = mapped_column(Integer, default=15, nullable=False)
    budget_conditions: Mapped[str] = mapped_column(
        Text,
        default="Precios en USD + IVA sujetos a disponibilidad de stock. Condiciones de pago: transferencia bancaria o Mercado Pago contra factura A o B. Los productos controlados (SEDRONAR/RENPRE) requieren constancia de inscripción vigente antes de su facturación y despacho.",
        nullable=False,
    )
    ars_reference_note: Mapped[str] = mapped_column(
        Text,
        default="El importe en pesos es una referencia al dólar Banco Nación billete vendedor del día. El importe definitivo se confirma al revisar el pedido y se fija en la factura.",
        nullable=False,
    )
    payment_instructions: Mapped[str] = mapped_column(
        Text,
        default="El pago se realiza por transferencia bancaria o Mercado Pago una vez confirmada la disponibilidad y emitida la factura A o B.",
        nullable=False,
    )
    controlled_policy_text: Mapped[str] = mapped_column(
        Text,
        default="Los productos alcanzados por SEDRONAR/RENPRE requieren presentación y validación de constancia de inscripción vigente. Los productos comunes del mismo pedido pueden avanzar de forma independiente.",
        nullable=False,
    )

    updated_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ExchangeRate(Base):
    __tablename__ = "exchange_rates"
    __table_args__ = (
        CheckConstraint("rate_ars > 0", name="ck_exchange_rate_pos"),
        CheckConstraint("mode IN ('auto', 'manual')", name="ck_exchange_rate_mode"),
        Index("ix_exchange_rates_active_fetched", "is_active", "fetched_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    currency: Mapped[str] = mapped_column(String(10), default="USD", nullable=False)
    rate_ars: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    source: Mapped[str] = mapped_column(String(180), nullable=False)
    mode: Mapped[str] = mapped_column(String(20), default="auto", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    authorized_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sync_status: Mapped[str] = mapped_column(String(30), default="ok", nullable=False)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


# ==============================================================================
# 4. CUSTOMERS, SEQUENCES, BUDGETS (IMMUTABLE SNAPSHOTS), ORDERS
# ==============================================================================

class Customer(Base):
    __tablename__ = "customers"
    __table_args__ = (
        CheckConstraint("customer_type IN ('empresa', 'publico', 'particular')", name="ck_customer_type"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    customer_type: Mapped[str] = mapped_column(String(20), default="empresa", nullable=False)
    full_name: Mapped[str] = mapped_column(String(180), default="", nullable=False)
    email: Mapped[str] = mapped_column(String(180), default="", nullable=False, index=True)
    phone: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    organization: Mapped[str] = mapped_column(String(220), default="", nullable=False, index=True)
    institution_type: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    cuit_dni: Mapped[str] = mapped_column(String(30), default="", nullable=False, index=True)
    iva_condition: Mapped[str] = mapped_column(String(60), default="Responsable inscripto", nullable=False)
    fiscal_address: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    bill_other_entity: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    bill_entity_name: Mapped[str] = mapped_column(String(220), default="", nullable=False)
    bill_entity_cuit: Mapped[str] = mapped_column(String(30), default="", nullable=False)
    city: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    province: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    postal_code: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    delivery_address: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    expediente_oc: Mapped[str] = mapped_column(String(140), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class DocumentSequence(Base):
    __tablename__ = "document_sequences"

    code: Mapped[str] = mapped_column(String(40), primary_key=True)
    prefix: Mapped[str] = mapped_column(String(16), nullable=False)
    pad_length: Mapped[int] = mapped_column(Integer, default=6, nullable=False)
    last_number: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class Budget(Base):
    __tablename__ = "budgets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    customer_id: Mapped[Optional[int]] = mapped_column(ForeignKey("customers.id", ondelete="SET NULL"), nullable=True, index=True)
    customer_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    valid_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    # Immutable commercial snapshot
    exchange_rate_ars: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    exchange_rate_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    exchange_rate_source: Mapped[str] = mapped_column(String(180), nullable=False)

    subtotal_list_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    volume_discount_applied: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    volume_discount_min_usd_snapshot: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    volume_discount_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0.00"), nullable=False)
    volume_discount_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), nullable=False)
    net_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_breakdown: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    iva_total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_ars_ref: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)

    free_shipping_qualified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    free_shipping_min_usd_snapshot: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    business_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    conditions_snapshot: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ars_note_snapshot: Mapped[str] = mapped_column(Text, default="", nullable=False)

    has_controlled_items: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    delivery_mode: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    missing_products_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    items: Mapped[list["BudgetItem"]] = relationship(
        "BudgetItem", back_populates="budget", cascade="all, delete-orphan", order_by="BudgetItem.id"
    )
    order: Mapped[Optional["Order"]] = relationship("Order", back_populates="budget", uselist=False)


class BudgetItem(Base):
    __tablename__ = "budget_items"
    __table_args__ = (CheckConstraint("quantity > 0", name="ck_budget_item_qty_pos"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    budget_id: Mapped[int] = mapped_column(ForeignKey("budgets.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id: Mapped[Optional[int]] = mapped_column(ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    variant_id: Mapped[Optional[int]] = mapped_column(ForeignKey("product_variants.id", ondelete="SET NULL"), nullable=True)

    sku: Mapped[str] = mapped_column(String(80), nullable=False)
    product_name: Mapped[str] = mapped_column(String(300), nullable=False)
    variant_label: Mapped[str] = mapped_column(String(160), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)

    list_unit_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    unit_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    subtotal_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)

    is_controlled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    stock_status_snapshot: Mapped[str] = mapped_column(String(20), default="ok", nullable=False)
    lead_time_snapshot: Mapped[str] = mapped_column(String(120), default="", nullable=False)

    budget: Mapped["Budget"] = relationship("Budget", back_populates="items")


ORDER_STATUSES = ("Recibido", "Confirmado", "Facturado", "Pagado", "Despachado", "Cancelado")
CONTROLLED_STATUSES = (
    "No aplica",
    "Pendiente documentación",
    "En revisión",
    "Aprobada",
    "Rechazada",
    "Parcial (comunes avanzan)",
)
ORDER_ITEM_STATUSES = (
    "OK",
    "A confirmar",
    "Faltante",
    "Requiere habilitación",
    "Habilitación aprobada",
    "Habilitación rechazada",
)


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(
            "status IN ('Recibido','Confirmado','Facturado','Pagado','Despachado','Cancelado')",
            name="ck_order_status",
        ),
        CheckConstraint(
            "controlled_status IN ('No aplica','Pendiente documentación','En revisión','Aprobada','Rechazada','Parcial (comunes avanzan)')",
            name="ck_order_controlled_status",
        ),
        Index("ix_orders_status_created", "status", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    budget_id: Mapped[Optional[int]] = mapped_column(ForeignKey("budgets.id", ondelete="SET NULL"), unique=True, nullable=True)
    budget_number: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    customer_id: Mapped[Optional[int]] = mapped_column(ForeignKey("customers.id", ondelete="SET NULL"), nullable=True, index=True)
    customer_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)

    status: Mapped[str] = mapped_column(String(30), default="Recibido", nullable=False, index=True)
    controlled_status: Mapped[str] = mapped_column(String(40), default="No aplica", nullable=False, index=True)

    delivery_mode: Mapped[str] = mapped_column(String(120), default="A convenir", nullable=False)
    delivery_address: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    delivery_city: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    delivery_province: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    delivery_postal_code: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    shipping_cost_ars: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    free_shipping_qualified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    subtotal_list_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    volume_discount_applied: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    volume_discount_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0.00"), nullable=False)
    volume_discount_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0.00"), nullable=False)
    net_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_breakdown: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    iva_total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_ars_ref: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)

    exchange_rate_ars: Mapped[Decimal] = mapped_column(Numeric(12, 4), nullable=False)
    exchange_rate_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    exchange_rate_source: Mapped[str] = mapped_column(String(180), nullable=False)

    has_controlled_items: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    has_common_items: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    common_items_can_proceed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    whatsapp_message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    whatsapp_url: Mapped[str] = mapped_column(Text, default="", nullable=False)

    invoice_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    payment_method: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    tracking_number: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    customer_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    missing_products_note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    internal_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)

    idempotency_key: Mapped[Optional[str]] = mapped_column(String(120), unique=True, nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    budget: Mapped[Optional["Budget"]] = relationship("Budget", back_populates="order")
    items: Mapped[list["OrderItem"]] = relationship(
        "OrderItem", back_populates="order", cascade="all, delete-orphan", order_by="OrderItem.id"
    )
    history: Mapped[list["OrderStatusHistory"]] = relationship(
        "OrderStatusHistory", back_populates="order", cascade="all, delete-orphan", order_by="OrderStatusHistory.created_at.desc()"
    )
    documents: Mapped[list["ControlledDocument"]] = relationship(
        "ControlledDocument", back_populates="order", cascade="all, delete-orphan", order_by="ControlledDocument.uploaded_at.desc()"
    )


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_order_item_qty_pos"),
        CheckConstraint("confirmed_quantity >= 0", name="ck_order_item_confirmed_nonneg"),
        CheckConstraint(
            "item_status IN ('OK','A confirmar','Faltante','Requiere habilitación','Habilitación aprobada','Habilitación rechazada')",
            name="ck_order_item_status",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id: Mapped[Optional[int]] = mapped_column(ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    variant_id: Mapped[Optional[int]] = mapped_column(ForeignKey("product_variants.id", ondelete="SET NULL"), nullable=True)

    sku: Mapped[str] = mapped_column(String(80), nullable=False)
    product_name: Mapped[str] = mapped_column(String(300), nullable=False)
    variant_label: Mapped[str] = mapped_column(String(160), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    confirmed_quantity: Mapped[int] = mapped_column(Integer, nullable=False)

    list_unit_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    unit_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    subtotal_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    iva_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    total_usd: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)

    is_controlled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    item_status: Mapped[str] = mapped_column(String(40), default="OK", nullable=False)
    stock_status_snapshot: Mapped[str] = mapped_column(String(20), default="ok", nullable=False)

    order: Mapped["Order"] = relationship("Order", back_populates="items")


class OrderStatusHistory(Base):
    __tablename__ = "order_status_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    from_status: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    to_status: Mapped[str] = mapped_column(String(40), nullable=False)
    actor_name: Mapped[str] = mapped_column(String(140), default="Sistema", nullable=False)
    actor_user_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    note: Mapped[str] = mapped_column(Text, default="", nullable=False)
    is_internal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)

    order: Mapped["Order"] = relationship("Order", back_populates="history")


class ControlledDocument(Base):
    __tablename__ = "controlled_documents"
    __table_args__ = (
        CheckConstraint("status IN ('Pendiente','En revisión','Aprobada','Rechazada')", name="ck_ctrl_doc_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    document_type: Mapped[str] = mapped_column(String(120), default="Inscripción SEDRONAR / RENPRE", nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_path: Mapped[str] = mapped_column(String(500), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(120), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="En revisión", nullable=False, index=True)
    reviewed_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    review_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    order: Mapped["Order"] = relationship("Order", back_populates="documents")


# ==============================================================================
# 5. VOLUME QUOTES, REGRET REQUESTS, WHATSAPP BUSINESS API EVENTS
# ==============================================================================

class VolumeQuote(Base):
    __tablename__ = "volume_quotes"
    __table_args__ = (
        CheckConstraint("quote_type IN ('volumen','distribuidor','consulta')", name="ck_vq_type"),
        CheckConstraint("status IN ('Pendiente','En gestión','Respondida','Cerrada')", name="ck_vq_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    number: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    quote_type: Mapped[str] = mapped_column(String(30), default="volumen", nullable=False, index=True)
    product_id: Mapped[Optional[int]] = mapped_column(ForeignKey("products.id", ondelete="SET NULL"), nullable=True)
    variant_id: Mapped[Optional[int]] = mapped_column(ForeignKey("product_variants.id", ondelete="SET NULL"), nullable=True)
    product_name_free: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    contact_name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    contact_info: Mapped[str] = mapped_column(String(180), nullable=False)
    organization: Mapped[str] = mapped_column(String(220), default="", nullable=False)
    cuit: Mapped[str] = mapped_column(String(30), default="", nullable=False)
    notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="Pendiente", nullable=False, index=True)
    admin_response: Mapped[str] = mapped_column(Text, default="", nullable=False)
    responded_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    responded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class RegretRequest(Base):
    __tablename__ = "regret_requests"
    __table_args__ = (
        CheckConstraint("status IN ('Recibida','En gestión','Resuelta')", name="ck_regret_status"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    order_number: Mapped[str] = mapped_column(String(60), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(180), nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="Recibida", nullable=False)
    admin_notes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class WhatsAppEvent(Base):
    __tablename__ = "whatsapp_events"
    __table_args__ = (
        CheckConstraint("direction IN ('inbound','outbound','team_notify')", name="ck_wa_direction"),
        CheckConstraint(
            "message_type IN ('normal','controlled','team_alert','inbound_raw')",
            name="ck_wa_msg_type",
        ),
        CheckConstraint(
            "status IN ('queued','sent','delivered','failed','pending_credentials','received','duplicate_ignored')",
            name="ck_wa_status",
        ),
        UniqueConstraint("idempotency_key", name="uq_wa_idempotency_key"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    idempotency_key: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    direction: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(60), nullable=False)
    order_id: Mapped[Optional[int]] = mapped_column(ForeignKey("orders.id", ondelete="SET NULL"), nullable=True, index=True)
    order_number: Mapped[Optional[str]] = mapped_column(String(40), nullable=True, index=True)
    budget_number: Mapped[Optional[str]] = mapped_column(String(40), nullable=True, index=True)
    phone_number: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    message_type: Mapped[str] = mapped_column(String(30), default="normal", nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    message_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    meta_message_id: Mapped[Optional[str]] = mapped_column(String(160), unique=True, nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(30), default="queued", nullable=False, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    next_retry_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
