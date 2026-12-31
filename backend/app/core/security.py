from datetime import datetime, timedelta, timezone

import jwt
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    JWT_ALGORITHM,
    get_jwt_secret_key,
)

# Initialize standard Argon2id password hasher
_password_hasher = PasswordHash((Argon2Hasher(),))


def get_password_hash(password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    return _password_hasher.verify(plain_password, hashed_password)


def create_access_token(
    subject: str | int | dict | None = None,
    expires_delta: timedelta | None = None,
    data: dict | None = None,
) -> str:
    """Generate a signed JWT access token for a given user subject or data payload."""
    secret_key = get_jwt_secret_key()
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)

    payload: dict = {}
    if isinstance(subject, dict):
        payload.update(subject)
        subject = payload.get("sub")
    if data:
        payload.update(data)
    if subject is not None:
        payload["sub"] = str(subject)
    elif "sub" in payload:
        payload["sub"] = str(payload["sub"])

    payload.setdefault("iat", now)
    payload["exp"] = expire
    return jwt.encode(payload, secret_key, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict:
    """
    Decode and verify the signature and expiration of a JWT access token.
    Raises ExpiredSignatureError if expired, or InvalidTokenError if invalid.
    """
    secret_key = get_jwt_secret_key()
    verification_key = secret_key
    if JWT_ALGORITHM in {"RS256", "RS384", "RS512"}:
        key = jwt.get_algorithm_by_name(JWT_ALGORITHM).prepare_key(secret_key)
        verification_key = key.public_key() if isinstance(key, RSAPrivateKey) else key
    return jwt.decode(token, verification_key, algorithms=[JWT_ALGORITHM], options={"require": ["sub", "exp"]})
