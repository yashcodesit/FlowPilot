import logging
import time
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import get_cors_origins, get_jwt_secret_key, validate_provider_urls
from app.core.middleware import RequestSizeLimitMiddleware
from app.core.rate_limiter import limiter, rate_limit_exceeded_handler
from app.db.session import get_db
from app.routes.auth import router as auth_router
from app.routes.recovery import router as recovery_router
from app.routes.dependencies import router as dependencies_router
from app.routes.generation import router as generation_router
from app.routes.scheduling import router as scheduling_router
from app.routes.tasks import router as tasks_router
from app.routes.workflows import router as workflows_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    get_jwt_secret_key()
    validate_provider_urls()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="FlowPilot API",
    description="AI-powered workflow planning and management",
    version="0.1.0",
)

# Attach rate limiter instance to application state
app.state.limiter = limiter

# Rate limiting exception handler
app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)

class SafeErrorMiddleware:
    """Handle failures before the ASGI server can log raw exception details."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        started = False

        async def track(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                if message["status"] >= 500:
                    scope["app"].state.last_failure = time.monotonic()
            await send(message)

        try:
            await self.app(scope, receive, track)
        except Exception as exc:
            scope["app"].state.last_failure = time.monotonic()
            response = await unhandled_exception_handler(Request(scope), exc)
            if started:
                raise RuntimeError("Response interrupted.") from None
            await response(scope, receive, send)


app.add_middleware(SafeErrorMiddleware)

# CORS Configuration
# Uses explicit environment-driven allowlist, never wildcards with credentials
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"],
)

# Request payload size limit middleware (enforces HTTP 413)
app.add_middleware(RequestSizeLimitMiddleware)


@app.exception_handler(RequestValidationError)
async def request_validation_handler(request: Request, exc: RequestValidationError):
    errors = [
        {"loc": err["loc"], "type": err["type"], "msg": f"Invalid value for {err['loc'][-1]}."}
        for err in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": errors})


# Standard HTTP exception handler preserving status codes and details
@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        headers=exc.headers,
    )


# Global unhandled exception handler to prevent leaking sensitive server internals
@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.error(
        "Unhandled internal exception on %s %s: %s",
        request.method,
        getattr(request.scope.get("route"), "path", "unknown"),
        type(exc).__name__,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal server error occurred."},
    )


# Include API routers
app.include_router(auth_router)
app.include_router(recovery_router)
app.include_router(workflows_router)
app.include_router(tasks_router)
app.include_router(dependencies_router)
app.include_router(scheduling_router)
app.include_router(generation_router)


@app.get("/")
def root():
    return {
        "message": "Welcome to FlowPilot API",
        "status": "running",
    }


@app.get("/health")
def health_check():
    failure = getattr(app.state, "last_failure", None)
    return {
        "status": "healthy",
        "service": "FlowPilot API",
        "recent_failure": failure is not None and time.monotonic() - failure < 7200,
    }


@app.get("/health/db")
def database_health_check(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {
            "status": "healthy",
            "database": "connected",
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        ) from exc
