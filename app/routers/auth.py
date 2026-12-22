"""Admin authentication endpoints with bcrypt + HTTP-only cookie & Bearer JWT."""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.database import get_db
from app.models import User
from app.schemas import ChangePasswordRequest, LoginRequest
from app.security import (
    create_access_token,
    get_client_ip,
    get_current_user,
    hash_password,
    log_audit,
    rate_limiter,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def serialize_user(u: User) -> dict:
    return {
        "id": u.id,
        "email": u.email,
        "full_name": u.full_name,
        "role": u.role.code if u.role else "",
        "role_name": u.role.name if u.role else "",
        "permissions": u.role.permissions if u.role else [],
        "is_active": u.is_active,
        "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None,
        "created_at": u.created_at.isoformat(),
    }


@router.post("/login")
def login(body: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = get_client_ip(request)
    rate_limiter.check(f"login:{ip}", max_requests=10, window_seconds=60)

    email = str(body.email).lower().strip()
    user = db.query(User).options(joinedload(User.role)).filter(User.email == email).first()
    if not user or not verify_password(body.password, user.password_hash):
        log_audit(
            db,
            action="auth.login_failed",
            entity_type="user",
            entity_id=email,
            details={"email": email},
            request=request,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciales inválidas.",
        )

    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Usuario desactivado.")

    user.last_login_at = datetime.now(timezone.utc)
    token, expires = create_access_token(user)
    log_audit(db, action="auth.login", entity_type="user", entity_id=str(user.id), user=user, request=request)
    db.commit()

    settings = get_settings()
    response.set_cookie(
        key="distrilab_token",
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.app_env == "production",
        max_age=settings.jwt_access_token_expire_minutes * 60,
        path="/",
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_at": expires.isoformat(),
        "user": serialize_user(user),
    }


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie("distrilab_token", path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return serialize_user(user)


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="La contraseña actual no es correcta.")
    user.password_hash = hash_password(body.new_password)
    log_audit(db, action="auth.password_changed", entity_type="user", entity_id=str(user.id), user=user, request=request)
    db.commit()
    return {"ok": True, "message": "Contraseña actualizada correctamente."}
