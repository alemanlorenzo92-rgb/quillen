"""Authentication, bcrypt hashing, JWT tokens, RBAC, rate limiting, and audit helpers."""
from __future__ import annotations

import logging
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Optional

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.database import get_db
from app.models import AuditLog, User

logger = logging.getLogger("distrilab.security")

bearer_scheme = HTTPBearer(auto_error=False)

ALLOWED_UPLOAD_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp"}
ALLOWED_UPLOAD_MIMES = {
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
}


def hash_password(plain_password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user: User) -> tuple[str, datetime]:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=settings.jwt_access_token_expire_minutes)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role.code if user.role else "ventas",
        "iat": int(now.timestamp()),
        "exp": int(expires.timestamp()),
    }
    token = jwt.encode(payload, settings.effective_jwt_secret, algorithm=settings.jwt_algorithm)
    return token, expires


def decode_access_token(token: str) -> dict[str, Any]:
    settings = get_settings()
    try:
        return jwt.decode(token, settings.effective_jwt_secret, algorithms=[settings.jwt_algorithm])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Sesión expirada. Volvé a iniciar sesión.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token de autenticación inválido.")


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def get_current_user(
    request: Request,
    creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    token: Optional[str] = None
    if creds and creds.credentials:
        token = creds.credentials
    else:
        token = request.cookies.get("distrilab_token")

    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Autenticación requerida.")

    payload = decode_access_token(token)
    user_id = int(payload["sub"])
    user = db.query(User).options(joinedload(User.role)).filter(User.id == user_id).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Usuario inactivo o inexistente.")
    return user


def require_permission(permission: str) -> Callable:
    def dependency(user: User = Depends(get_current_user)) -> User:
        perms = set(user.role.permissions or []) if user.role else set()
        if "*" in perms or permission in perms:
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Permiso insuficiente: se requiere '{permission}'.",
        )

    return dependency


def log_audit(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    user: Optional[User] = None,
    details: Optional[dict[str, Any]] = None,
    request: Optional[Request] = None,
) -> AuditLog:
    entry = AuditLog(
        user_id=user.id if user else None,
        user_email=user.email if user else "system",
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details=details or {},
        ip_address=get_client_ip(request) if request else None,
    )
    db.add(entry)
    return entry


MAGIC_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    ".pdf": (b"%PDF-",),
    ".png": (b"\x89PNG\r\n\x1a\n",),
    ".jpg": (b"\xff\xd8\xff",),
    ".jpeg": (b"\xff\xd8\xff",),
    ".webp": (b"RIFF",),
}


def validate_upload(filename: str, content_type: str, content: bytes | int) -> str:
    """Validate upload size, sanitized extension, MIME type, and actual magic bytes."""
    settings = get_settings()
    max_bytes = settings.max_upload_size_mb * 1024 * 1024
    raw_bytes = content if isinstance(content, (bytes, bytearray)) else None
    size_bytes = len(raw_bytes) if raw_bytes is not None else int(content)

    if size_bytes <= 0:
        raise HTTPException(status_code=400, detail="El archivo está vacío.")
    if size_bytes > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"El archivo supera el máximo permitido ({settings.max_upload_size_mb} MB).",
        )
    safe_name = Path(filename or "").name
    ext = Path(safe_name).suffix.lower()
    if ext not in ALLOWED_UPLOAD_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Extensión no permitida ({ext}). Permitidas: {', '.join(sorted(ALLOWED_UPLOAD_EXTENSIONS))}.",
        )
    if content_type and content_type.lower() not in ALLOWED_UPLOAD_MIMES:
        raise HTTPException(status_code=400, detail=f"Tipo de archivo no permitido ({content_type}).")

    if raw_bytes is not None:
        sigs = MAGIC_SIGNATURES.get(ext, ())
        if sigs and not any(raw_bytes.startswith(sig) for sig in sigs):
            raise HTTPException(
                status_code=400,
                detail="El contenido real del archivo no coincide con el formato declarado.",
            )
        if ext == ".webp" and raw_bytes[8:12] != b"WEBP":
            raise HTTPException(status_code=400, detail="Archivo WEBP inválido.")
    return ext


class InMemoryRateLimiter:
    """Sliding-window rate limiter per IP + bucket for sensitive endpoints."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        bucket = self._hits[key]
        cutoff = now - window_seconds
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Demasiadas solicitudes. Esperá unos segundos e intentá nuevamente.",
            )
        bucket.append(now)

    def reset(self) -> None:
        self._hits.clear()


rate_limiter = InMemoryRateLimiter()
