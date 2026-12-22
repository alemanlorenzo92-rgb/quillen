"""Main FastAPI application for Distrilab production system."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.database import SessionLocal
from app.routers import admin, auth, budgets, catalog, health, orders, webhooks
from app.services.exchange_rate import sync_bna_rate
from app.services.seed import run_initial_seed

settings = get_settings()

logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("distrilab.main")


async def _bna_daily_sync_loop() -> None:
    interval_sec = max(3600, settings.bna_sync_interval_hours * 3600)
    while True:
        await asyncio.sleep(interval_sec)
        try:
            db = SessionLocal()
            try:
                sync_bna_rate(db)
            finally:
                db.close()
        except Exception:
            logger.exception("Scheduled BNA exchange rate sync encountered an unexpected error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Safe idempotent initial seed on startup (never overwrites existing data)
    if settings.app_env != "test":
        try:
            db = SessionLocal()
            try:
                stats = run_initial_seed(db, try_live_rate=settings.bna_sync_enabled)
                logger.info("Startup seed verified: %s", stats)
            finally:
                db.close()
        except Exception:
            logger.exception("Startup seed check failed (ensure Alembic migrations ran)")

    sync_task = None
    if settings.bna_sync_enabled and settings.app_env != "test":
        sync_task = asyncio.create_task(_bna_daily_sync_loop())

    yield

    if sync_task:
        sync_task.cancel()
        try:
            await sync_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Distrilab API & Plataforma Comercial",
    version=settings.app_version,
    docs_url="/api/docs" if settings.app_env != "production" else None,
    redoc_url=None,
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)


# Security response headers middleware
@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if settings.app_env == "production":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


# Centralized validation & error handling (never leak secrets or internal tracebacks)
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    fields = []
    for err in exc.errors():
        loc = ".".join(str(x) for x in err.get("loc", []) if x != "body")
        fields.append(f"{loc}: {err.get('msg')}" if loc else str(err.get("msg")))
    return JSONResponse(
        status_code=422,
        content={"detail": "Datos inválidos: " + "; ".join(fields)},
    )


@app.exception_handler(Exception)
async def generic_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "Ocurrió un error interno del servidor. Intentá nuevamente."},
    )


# Register API routers
app.include_router(health.router)
app.include_router(catalog.router)
app.include_router(budgets.router)
app.include_router(orders.router)
app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(webhooks.router)

# Static frontend & uploaded product images
BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
UPLOAD_DIR = settings.upload_path
(UPLOAD_DIR / "products").mkdir(parents=True, exist_ok=True)

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

app.mount("/uploads/products", StaticFiles(directory=str(UPLOAD_DIR / "products")), name="product_uploads")


@app.get("/", include_in_schema=False)
def serve_spa_root():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        return JSONResponse({"status": "ok", "message": "Distrilab API running"})
    return FileResponse(str(index_path))


@app.get("/logo.png", include_in_schema=False)
def serve_logo_compat():
    logo_path = STATIC_DIR / "logo.png"
    return FileResponse(str(logo_path), media_type="image/png")
