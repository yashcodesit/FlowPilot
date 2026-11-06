import logging
import time
from fastapi import Request, Response
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.core.config import (
    RATE_LIMIT_ENABLED,
    RATE_LIMIT_STORAGE_URL,
)

logger = logging.getLogger(__name__)


def get_client_ip(request: Request) -> str:
    """
    Extract client IP address for rate-limiting.
    Inspects X-Forwarded-For header for trusted reverse-proxy environments,
    falling back to standard client socket host or 127.0.0.1.
    """
    forwarded = request.headers.get("X-Forwarded-For")
    if forwarded:
        client_ip = forwarded.split(",")[0].strip()
        if client_ip:
            return client_ip

    return get_remote_address(request)


# Initialize SlowAPI Limiter
# Storage is memory:// for local dev, or redis://... for multi-instance production.
# in_memory_fallback_enabled=True ensures the API continues operating safely even
# if external storage (e.g. Redis) becomes temporarily unreachable.
limiter = Limiter(
    key_func=get_client_ip,
    default_limits=[],
    storage_uri=RATE_LIMIT_STORAGE_URL,
    enabled=RATE_LIMIT_ENABLED,
    headers_enabled=False,
    retry_after="delta-seconds",
    in_memory_fallback_enabled=True,
    swallow_errors=True,
)


def rate_limit_exceeded_handler(request: Request, exc: RateLimitExceeded) -> Response:
    """
    FastAPI exception handler for RateLimitExceeded (HTTP 429 Too Many Requests).
    Injects a suitable Retry-After header containing remaining seconds until window reset.
    Logs security event without exposing credentials, tokens, or request bodies.
    """
    retry_after = "60"
    try:
        if hasattr(request.state, "view_rate_limit") and hasattr(request.app.state, "limiter"):
            view_rate_limit = request.state.view_rate_limit
            window_stats = request.app.state.limiter.limiter.get_window_stats(
                view_rate_limit[0], *view_rate_limit[1]
            )
            reset_in = max(1, int(1 + window_stats[0] - time.time()))
            retry_after = str(reset_in)
    except Exception:
        pass

    logger.warning(
        "Rate limit exceeded on %s '%s' from IP '%s'. Limit: %s. Retry-After: %s",
        request.method,
        request.url.path,
        get_client_ip(request),
        exc.detail,
        retry_after,
    )

    return JSONResponse(
        status_code=429,
        content={"detail": f"Rate limit exceeded: {exc.detail}"},
        headers={"Retry-After": retry_after},
    )
