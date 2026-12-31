import hashlib
import logging
import os
import secrets
import time

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import RATE_LIMIT_LOGIN, validate_http_url
from app.core.rate_limiter import limiter
from app.core.security import get_password_hash
from app.db.session import get_db
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)


class RecoveryRequest(BaseModel):
    email: EmailStr


class ResetRequest(BaseModel):
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")
    password: str = Field(min_length=8, max_length=128, pattern=r"\S")


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def send_link(email: str, link: str):
    response = httpx.post(
        "https://api.resend.com/emails",
        headers={"Authorization": "Bearer " + os.environ["RESEND_API_KEY"]},
        json={"from": os.environ["RESET_FROM_EMAIL"], "to": [email],
              "subject": "Reset your FlowPilot password",
              "text": f"Use this link within 15 minutes to choose a new password.\n\n{link}\n\n"
                      "If you did not request a reset, ignore this message."},
        timeout=12,
    )
    response.raise_for_status()


def deliver_reset(bind, email: str, origin: str):
    # Separate session so account lookup and mail delivery run after the generic response.
    try:
        with Session(bind) as db:
            user = db.scalar(select(User).where(User.email == email, User.is_active.is_(True)).with_for_update())
            now = int(time.time())
            if user is None or (user.reset_expires or 0) > now + 840:
                return
            token = secrets.token_urlsafe(32)
            user.reset_digest = digest(token)
            user.reset_expires = now + 900
            db.commit()
        send_link(email, f"{origin}/reset-password#{token}")
    except Exception as exc:
        logger.error("Password reset delivery failed (%s)", type(exc).__name__)


@router.post("/forgot-password", status_code=202)
@limiter.limit(RATE_LIMIT_LOGIN)
def forgot_password(request: Request, payload: RecoveryRequest, background: BackgroundTasks,
                    db: Session = Depends(get_db)):
    origin = os.getenv("FRONTEND_ORIGIN", "").strip()
    try:
        validate_http_url(origin, "FRONTEND_ORIGIN", origin=True)
        if not origin.startswith("https://") or not all(os.getenv(k, "").strip() for k in
                                                        ("RESEND_API_KEY", "RESET_FROM_EMAIL")):
            raise RuntimeError
    except RuntimeError:
        raise HTTPException(503, "Password recovery is unavailable.") from None
    background.add_task(deliver_reset, db.get_bind(), payload.email.lower(), origin)
    return {"message": "If the account is active, a reset link will arrive shortly."}


@router.post("/reset-password", status_code=204)
@limiter.limit(RATE_LIMIT_LOGIN)
def reset_password(request: Request, payload: ResetRequest, db: Session = Depends(get_db)) -> None:
    user = db.scalar(select(User).where(
        User.reset_digest == digest(payload.token), User.is_active.is_(True)
    ).with_for_update())
    if user is None or (user.reset_expires or 0) <= int(time.time()):
        raise HTTPException(400, "This link is invalid or expired. Request a new one.")
    user.hashed_password = get_password_hash(payload.password)
    user.session_version += 1
    user.reset_digest = user.reset_expires = None
    db.commit()
