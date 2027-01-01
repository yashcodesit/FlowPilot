import os
import re
from ipaddress import IPv4Address
from urllib.parse import urlsplit
from app.core.environment import load_environment

load_environment()

# Environment
ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development").lower()

# JWT Authentication
DEFAULT_JWT_ALGORITHM = "HS256"
DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES = 60

JWT_ALGORITHM: str = os.getenv("JWT_ALGORITHM", DEFAULT_JWT_ALGORITHM)
ACCESS_TOKEN_EXPIRE_MINUTES: int = int(
    os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", str(DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES))
)


def get_jwt_secret_key() -> str:
    """Retrieve the JWT secret key from the environment. Fail safely if missing."""
    key = os.getenv("JWT_SECRET_KEY")
    if not key or not key.strip():
        raise RuntimeError(
            "Authentication is not configured. Missing JWT_SECRET_KEY environment variable. "
            "Please configure JWT_SECRET_KEY in your .env file."
        )
    key = key.strip()
    if key == 'your_jwt_secret_key_here_change_for_production':
        raise RuntimeError("Replace the JWT_SECRET_KEY template placeholder.")
    if JWT_ALGORITHM == "HS256" and len(key.encode("utf-8")) < 32:
        raise RuntimeError("HS256 requires a JWT_SECRET_KEY of at least 32 bytes.")
    return key


# CORS Configuration
CORS_ALLOWED_ORIGINS_RAW: str = os.getenv("CORS_ALLOWED_ORIGINS", "")


def validate_http_url(value: str, setting: str, *, origin: bool = False) -> None:
    try:
        url = urlsplit(value)
        host = url.hostname or ""
        if ":" in host and not re.fullmatch(r"\[[0-9A-Fa-f:.]+\](?::[0-9]+)?", url.netloc):
            raise ValueError
        if ":" not in host:  # urlsplit validates bracketed IPv6 literals.
            labels = host.rstrip(".").encode("idna").decode("ascii").split(".")
            if labels[-1].isdigit():
                IPv4Address(host)
            if not all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", x) for x in labels):
                raise ValueError
        if (url.scheme not in (("http", "https") if origin else ("https",))
                or url.username is not None or url.password is not None
                or not url.netloc or url.netloc.endswith(":") or url.port == 0
                or any(c.isspace() or ord(c) < 32 for c in value)
                or any(c in value for c in ("*", "\\", "#", "?"))
                or (origin and url.path)):
            raise ValueError
    except (ValueError, UnicodeError):
        raise RuntimeError(f"Invalid URL in {setting}.") from None


def validate_provider_url(value: str, setting: str) -> None:
    if ENVIRONMENT == "production":
        validate_http_url(value, setting)


def validate_provider_urls() -> None:
    for name, default in (("GROQ_BASE_URL", GROQ_BASE_URL), ("NVIDIA_BASE_URL", NVIDIA_BASE_URL)):
        validate_provider_url(os.getenv(name, default), name)


def get_cors_origins() -> list[str]:
    """
    Parse allowed CORS origins.
    In production, cross-origin access is denied by default unless explicitly configured.
    In development, standard local development server ports are permitted for convenience.
    Wildcard origins are never permitted with credentials.
    """
    raw = os.getenv("CORS_ALLOWED_ORIGINS", "").strip()
    if raw:
        origins = [origin.strip() for origin in raw.split(",")]
        for origin in origins:
            validate_http_url(origin, "CORS_ALLOWED_ORIGINS", origin=True)
        return origins

    if ENVIRONMENT == "production":
        # Deny all cross-origin requests by default in production
        return []

    # Safe defaults for local development
    return [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]


# Rate Limiting Configuration
RATE_LIMIT_ENABLED: bool = os.getenv("RATE_LIMIT_ENABLED", "true").lower() in ("true", "1", "yes")
RATE_LIMIT_STORAGE_URL: str = os.getenv("RATE_LIMIT_STORAGE_URL", "memory://")
RATE_LIMIT_LOGIN: str = os.getenv("RATE_LIMIT_LOGIN", "5/minute")
RATE_LIMIT_REGISTER: str = os.getenv("RATE_LIMIT_REGISTER", "3/minute")
RATE_LIMIT_GENERATE: str = os.getenv("RATE_LIMIT_GENERATE", "10/minute")
RATE_LIMIT_COMMIT: str = os.getenv("RATE_LIMIT_COMMIT", "15/minute")

# Request Size and Resource Limits
MAX_REQUEST_BODY_SIZE_BYTES: int = int(
    os.getenv("MAX_REQUEST_BODY_SIZE_BYTES", str(1024 * 1024))  # 1 MB default
)
MAX_TASKS_PER_WORKFLOW: int = int(os.getenv("MAX_TASKS_PER_WORKFLOW", "100"))
MAX_DEPENDENCIES_PER_TASK: int = int(os.getenv("MAX_DEPENDENCIES_PER_TASK", "50"))

# AI Service Configuration
AI_PROVIDER: str = os.getenv("AI_PROVIDER", "groq").lower().strip()

# Groq AI Configuration (Primary Provider)
GROQ_API_KEY: str | None = os.getenv("GROQ_API_KEY")
GROQ_BASE_URL: str = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1")
GROQ_MODEL: str = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
GROQ_TIMEOUT_SECONDS: float = float(os.getenv("GROQ_TIMEOUT_SECONDS", "60.0"))
GROQ_MAX_RETRIES: int = int(os.getenv("GROQ_MAX_RETRIES", "2"))
GROQ_MAX_TOKENS: int = int(os.getenv("GROQ_MAX_TOKENS", "4096"))

# NVIDIA AI Configuration (Secondary / Fallback Provider)
NVIDIA_API_KEY: str | None = os.getenv("NVIDIA_API_KEY")
NVIDIA_BASE_URL: str = os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
NVIDIA_MODEL: str = os.getenv("NVIDIA_MODEL", "minimaxai/minimax-m3.1-flash")
NVIDIA_TIMEOUT_SECONDS: float = float(os.getenv("NVIDIA_TIMEOUT_SECONDS", "180.0"))
NVIDIA_MAX_RETRIES: int = int(os.getenv("NVIDIA_MAX_RETRIES", "2"))
NVIDIA_MAX_TOKENS: int = int(os.getenv("NVIDIA_MAX_TOKENS", "2500"))
