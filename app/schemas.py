"""Pydantic v2 request and response validation schemas."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator


# ==============================================================================
# AUTH & USERS
# ==============================================================================

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=4, max_length=128)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=4, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class UserCreateRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=160)
    password: str = Field(min_length=8, max_length=128)
    role_code: str = Field(min_length=2, max_length=40)
    is_active: bool = True


class UserUpdateRequest(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    role_code: Optional[str] = Field(default=None, min_length=2, max_length=40)
    is_active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=8, max_length=128)


# ==============================================================================
# CATALOG: CATEGORIES, PRODUCTS, VARIANTS
# ==============================================================================

class CategoryCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str = ""
    sort_order: int = 0
    is_active: bool = True


class CategoryUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    description: Optional[str] = None
    sort_order: Optional[int] = None
    is_active: Optional[bool] = None


class VariantInput(BaseModel):
    id: Optional[int] = None
    label: str = Field(min_length=1, max_length=160)
    sku: str = Field(default="", max_length=80)
    price_usd: Decimal = Field(gt=0)
    stock_status: Optional[Literal["ok", "confirm", "out"]] = None
    stock_qty: Optional[int] = Field(default=None, ge=0)
    sort_order: int = 0
    is_active: bool = True


class ProductCreate(BaseModel):
    sku: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=2, max_length=300)
    category_id: int
    subcategory: str = Field(default="", max_length=160)
    description: str = ""
    image_url: str = Field(default="", max_length=500)
    iva_rate: Decimal = Field(default=Decimal("21"))
    stock_status: Literal["ok", "confirm", "out"] = "ok"
    stock_qty: Optional[int] = Field(default=None, ge=0)
    lead_time: str = Field(default="24–48 h hábiles", max_length=120)
    is_controlled: bool = False
    controlled_notes: str = ""
    is_offer: bool = False
    offer_compare_usd: Optional[Decimal] = Field(default=None, ge=0)
    is_new: bool = False
    is_active: bool = True
    variants: list[VariantInput] = Field(min_length=1)

    @field_validator("iva_rate")
    @classmethod
    def check_iva_rate(cls, v: Decimal) -> Decimal:
        if v not in (Decimal("0"), Decimal("10.5"), Decimal("21")):
            raise ValueError("Alícuota de IVA inválida. Valores permitidos: 21, 10.5 o 0.")
        return v


class ProductUpdate(BaseModel):
    sku: Optional[str] = Field(default=None, min_length=1, max_length=80)
    name: Optional[str] = Field(default=None, min_length=2, max_length=300)
    category_id: Optional[int] = None
    subcategory: Optional[str] = Field(default=None, max_length=160)
    description: Optional[str] = None
    image_url: Optional[str] = Field(default=None, max_length=500)
    iva_rate: Optional[Decimal] = None
    stock_status: Optional[Literal["ok", "confirm", "out"]] = None
    stock_qty: Optional[int] = Field(default=None, ge=0)
    lead_time: Optional[str] = Field(default=None, max_length=120)
    is_controlled: Optional[bool] = None
    controlled_notes: Optional[str] = None
    is_offer: Optional[bool] = None
    offer_compare_usd: Optional[Decimal] = Field(default=None, ge=0)
    is_new: Optional[bool] = None
    is_active: Optional[bool] = None
    variants: Optional[list[VariantInput]] = None

    @field_validator("iva_rate")
    @classmethod
    def check_iva_rate(cls, v: Optional[Decimal]) -> Optional[Decimal]:
        if v is not None and v not in (Decimal("0"), Decimal("10.5"), Decimal("21")):
            raise ValueError("Alícuota de IVA inválida. Valores permitidos: 21, 10.5 o 0.")
        return v


# ==============================================================================
# CART, PRICING, BUDGETS & ORDERS
# ==============================================================================

class CartItemInput(BaseModel):
    product_id: int
    variant_id: Optional[int] = None
    quantity: int = Field(ge=1, le=100000)


class PricingRequest(BaseModel):
    items: list[CartItemInput] = Field(min_length=1)


class CustomerDataInput(BaseModel):
    customer_type: Literal["empresa", "publico", "particular"] = "empresa"
    full_name: str = Field(default="", max_length=180)
    email: str = Field(default="", max_length=180)
    phone: str = Field(default="", max_length=60)
    organization: str = Field(default="", max_length=220)
    institution_type: str = Field(default="", max_length=80)
    cuit_dni: str = Field(default="", max_length=30)
    iva_condition: str = Field(default="Responsable inscripto", max_length=60)
    fiscal_address: str = Field(default="", max_length=255)
    bill_other_entity: bool = False
    bill_entity_name: str = Field(default="", max_length=220)
    bill_entity_cuit: str = Field(default="", max_length=30)
    city: str = Field(default="", max_length=120)
    province: str = Field(default="", max_length=120)
    postal_code: str = Field(default="", max_length=20)
    delivery_address: str = Field(default="", max_length=255)
    expediente_oc: str = Field(default="", max_length=140)

    @field_validator("email")
    @classmethod
    def check_optional_email(cls, v: str) -> str:
        val = (v or "").strip()
        if not val:
            return ""
        if "@" not in val or "." not in val.split("@")[-1] or " " in val:
            raise ValueError("Formato de correo electrónico inválido.")
        return val.lower()


class BudgetCreateRequest(BaseModel):
    items: list[CartItemInput] = Field(min_length=1)
    customer: Optional[CustomerDataInput] = None
    delivery_mode: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=2000)
    missing_products_note: str = Field(default="", max_length=2000)


class OrderCreateRequest(BaseModel):
    items: list[CartItemInput] = Field(min_length=1)
    customer: CustomerDataInput = Field(default_factory=CustomerDataInput)
    delivery_mode: str = Field(default="Envío a domicilio", max_length=120)
    notes: str = Field(default="", max_length=2000)
    missing_products_note: str = Field(default="", max_length=2000)
    idempotency_key: Optional[str] = Field(default=None, max_length=120)
    honeypot: str = Field(default="", max_length=200)


class OrderUpdateAdminRequest(BaseModel):
    status: Optional[Literal["Recibido", "Confirmado", "Facturado", "Pagado", "Despachado", "Cancelado"]] = None
    controlled_status: Optional[
        Literal[
            "No aplica",
            "Pendiente documentación",
            "En revisión",
            "Aprobada",
            "Rechazada",
            "Parcial (comunes avanzan)",
        ]
    ] = None
    common_items_can_proceed: Optional[bool] = None
    shipping_cost_ars: Optional[Decimal] = Field(default=None, ge=0)
    invoice_number: Optional[str] = Field(default=None, max_length=80)
    payment_method: Optional[str] = Field(default=None, max_length=60)
    tracking_number: Optional[str] = Field(default=None, max_length=120)
    internal_notes: Optional[str] = Field(default=None, max_length=4000)
    history_note: Optional[str] = Field(default=None, max_length=1000)
    history_is_internal: bool = True


class OrderItemUpdateAdminRequest(BaseModel):
    confirmed_quantity: Optional[int] = Field(default=None, ge=0)
    item_status: Optional[
        Literal[
            "OK",
            "A confirmar",
            "Faltante",
            "Requiere habilitación",
            "Habilitación aprobada",
            "Habilitación rechazada",
        ]
    ] = None


class ControlledDocumentReviewRequest(BaseModel):
    status: Literal["En revisión", "Aprobada", "Rechazada"]
    review_notes: str = Field(default="", max_length=1000)


# ==============================================================================
# QUOTES, REGRET, COMMERCIAL CONFIG & EXCHANGE RATES
# ==============================================================================

class VolumeQuoteCreateRequest(BaseModel):
    quote_type: Literal["volumen", "distribuidor", "consulta"] = "volumen"
    product_id: Optional[int] = None
    variant_id: Optional[int] = None
    product_name_free: str = Field(default="", max_length=300)
    quantity: int = Field(default=0, ge=0, le=1000000)
    contact_name: str = Field(default="", max_length=160)
    contact_info: str = Field(min_length=3, max_length=180)
    organization: str = Field(default="", max_length=220)
    cuit: str = Field(default="", max_length=30)
    notes: str = Field(default="", max_length=2000)


class VolumeQuoteReplyRequest(BaseModel):
    status: Literal["Pendiente", "En gestión", "Respondida", "Cerrada"] = "Respondida"
    admin_response: str = Field(min_length=2, max_length=4000)


class RegretCreateRequest(BaseModel):
    order_number: str = Field(min_length=2, max_length=60)
    email: EmailStr
    reason: str = Field(default="", max_length=2000)


class ManualRateRequest(BaseModel):
    rate_ars: Decimal = Field(gt=0, le=1000000)
    notes: str = Field(default="", max_length=500)


class CommercialConfigUpdateRequest(BaseModel):
    business_name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    business_subtitle: Optional[str] = Field(default=None, max_length=255)
    business_cuit: Optional[str] = Field(default=None, max_length=40)
    business_address: Optional[str] = Field(default=None, max_length=255)
    business_hours: Optional[str] = Field(default=None, max_length=160)
    business_email: Optional[EmailStr] = None
    whatsapp_number: Optional[str] = Field(default=None, max_length=40)
    whatsapp_display: Optional[str] = Field(default=None, max_length=60)
    free_shipping_min_usd: Optional[Decimal] = Field(default=None, ge=0)
    free_shipping_zones: Optional[list[str]] = None
    free_shipping_exclusions: Optional[str] = None
    shipping_rules_text: Optional[str] = None
    volume_discount_min_usd: Optional[Decimal] = Field(default=None, ge=0)
    volume_discount_pct: Optional[Decimal] = Field(default=None, ge=0, le=100)
    budget_validity_days: Optional[int] = Field(default=None, ge=1, le=365)
    budget_conditions: Optional[str] = None
    ars_reference_note: Optional[str] = None
    payment_instructions: Optional[str] = None
    controlled_policy_text: Optional[str] = None
