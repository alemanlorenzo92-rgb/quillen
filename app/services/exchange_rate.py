"""Daily BNA USD billete vendedor exchange-rate synchronizer with authorized manual fallback."""
from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

import httpx
from sqlalchemy.orm import Session

from app.models import ExchangeRate, User

logger = logging.getLogger("distrilab.exchange_rate")

BNA_URL = "https://www.bna.com.ar/Personas"
DOLARAPI_OFICIAL_URL = "https://dolarapi.com/v1/dolares/oficial"


def _parse_ar_decimal(raw: str) -> Decimal:
    cleaned = raw.strip().replace(".", "").replace(",", ".")
    return Decimal(cleaned)


def fetch_live_bna_sell_rate(timeout: float = 10.0) -> tuple[Decimal, str]:
    """Fetch live USD billete vendedor rate from Banco Nación Argentina, falling back to DolarAPI oficial."""
    errors: list[str] = []

    # 1. Try Banco Nación Argentina directly
    try:
        with httpx.Client(timeout=timeout, follow_redirects=True, headers={"User-Agent": "Distrilab/2.0"}) as client:
            resp = client.get(BNA_URL)
            resp.raise_for_status()
            html = resp.text
            # Match the Billetes table row for Dolar U.S.A (Compra / Venta)
            match = re.search(
                r"Dolar\s+U\.S\.A.*?<td[^>]*>\s*([0-9.,]+)\s*</td>\s*<td[^>]*>\s*([0-9.,]+)\s*</td>",
                html,
                re.IGNORECASE | re.DOTALL,
            )
            if match:
                venta = _parse_ar_decimal(match.group(2))
                if venta > Decimal("100"):
                    return venta, "Banco Nación · billete vendedor (bna.com.ar)"
            errors.append("BNA HTML pattern not found")
    except Exception as exc:
        errors.append(f"BNA direct error: {exc}")

    # 2. Fallback to DolarAPI Oficial (tracks BNA oficial vendedor)
    try:
        with httpx.Client(timeout=timeout, follow_redirects=True, headers={"User-Agent": "Distrilab/2.0"}) as client:
            resp = client.get(DOLARAPI_OFICIAL_URL)
            resp.raise_for_status()
            data = resp.json()
            venta = Decimal(str(data["venta"]))
            if venta > Decimal("100"):
                return venta, "Banco Nación · billete vendedor (oficial)"
            errors.append("DolarAPI venta invalid")
    except Exception as exc:
        errors.append(f"DolarAPI error: {exc}")

    raise RuntimeError("No se pudo obtener la cotización BNA: " + " | ".join(errors))


def sync_bna_rate(db: Session, *, actor: Optional[User] = None) -> tuple[bool, ExchangeRate | None, str | None]:
    """Fetch live BNA rate and store it as the active rate.

    On failure, keeps the last valid active rate intact and records a failure entry
    for operational visibility.
    """
    now = datetime.now(timezone.utc)
    try:
        rate_val, source = fetch_live_bna_sell_rate()
        db.query(ExchangeRate).filter(ExchangeRate.is_active.is_(True)).update({"is_active": False})
        row = ExchangeRate(
            currency="USD",
            rate_ars=rate_val,
            source=source,
            mode="auto",
            is_active=True,
            fetched_at=now,
            authorized_by_id=actor.id if actor else None,
            notes="Actualización automática BNA",
            sync_status="ok",
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        logger.info("BNA USD rate synced: %s (%s)", rate_val, source)
        return True, row, None
    except Exception as exc:
        err_msg = str(exc)
        logger.warning("BNA sync failed: %s", err_msg)
        current = (
            db.query(ExchangeRate)
            .filter(ExchangeRate.is_active.is_(True), ExchangeRate.sync_status == "ok")
            .order_by(ExchangeRate.fetched_at.desc())
            .first()
        )
        # Log failed attempt without deactivating the active rate
        fail_row = ExchangeRate(
            currency="USD",
            rate_ars=current.rate_ars if current else Decimal("1475.00"),
            source="Banco Nación (fallo de sincronización)",
            mode="auto",
            is_active=False,
            fetched_at=now,
            authorized_by_id=actor.id if actor else None,
            notes="Se mantiene vigente la última cotización válida.",
            sync_status="failed",
            error_message=err_msg[:500],
        )
        db.add(fail_row)
        db.commit()
        return False, current, err_msg


def set_manual_rate(
    db: Session,
    *,
    rate_ars: Decimal,
    actor: User,
    notes: str = "",
) -> ExchangeRate:
    now = datetime.now(timezone.utc)
    db.query(ExchangeRate).filter(ExchangeRate.is_active.is_(True)).update({"is_active": False})
    row = ExchangeRate(
        currency="USD",
        rate_ars=rate_ars,
        source=f"Tasa manual autorizada ({actor.full_name})",
        mode="manual",
        is_active=True,
        fetched_at=now,
        authorized_by_id=actor.id,
        notes=notes or "Carga manual autorizada desde panel administrativo",
        sync_status="ok",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row
