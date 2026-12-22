"""Health check endpoint for Railway and operational monitoring."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import check_db_health, get_db
from app.models import ExchangeRate, Product

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check(db: Session = Depends(get_db)):
    settings = get_settings()
    ok, err = check_db_health(db)
    if not ok:
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "database": "error",
                "detail": err,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        )
    product_count = db.query(Product).filter(Product.is_active.is_(True)).count()
    active_rate = (
        db.query(ExchangeRate)
        .filter(ExchangeRate.is_active.is_(True), ExchangeRate.sync_status == "ok")
        .order_by(ExchangeRate.fetched_at.desc())
        .first()
    )
    return {
        "status": "ok",
        "service": "distrilab",
        "version": settings.app_version,
        "env": settings.app_env,
        "database": "connected",
        "active_products": product_count,
        "exchange_rate_ars": float(active_rate.rate_ars) if active_rate else None,
        "whatsapp_api_configured": settings.whatsapp_credentials_configured,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
