import pytest
from fastapi.testclient import TestClient

from app.core.config import get_cors_origins
from app.main import app


def test_cors_permitted_origin_get(client):
    """Permitted frontend origin receives Access-Control-Allow-Origin and credentials headers."""
    response = client.get(
        "/health",
        headers={"Origin": "http://localhost:5173"},
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert response.headers.get("access-control-allow-credentials") == "true"


def test_cors_preflight_options_permitted(client):
    """Preflight OPTIONS request from permitted origin succeeds with allowed methods and headers."""
    response = client.options(
        "/auth/login",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert "POST" in response.headers.get("access-control-allow-methods", "")
    assert response.headers.get("access-control-allow-credentials") == "true"


def test_cors_rejected_origin_get(client):
    """Rejected origin does not receive Access-Control-Allow-Origin header."""
    response = client.get(
        "/health",
        headers={"Origin": "https://malicious-site.example.com"},
    )
    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_cors_preflight_options_rejected(client):
    """Preflight OPTIONS request from rejected origin fails without allow-origin header."""
    response = client.options(
        "/auth/login",
        headers={
            "Origin": "https://malicious-site.example.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    # Browsers interpret lack of access-control-allow-origin or HTTP 400 as preflight rejection
    assert "access-control-allow-origin" not in response.headers


def test_cors_exposed_headers(client):
    """Exposed headers include Retry-After so frontend can access rate limit feedback."""
    response = client.get(
        "/health",
        headers={"Origin": "http://localhost:5173"},
    )
    exposed = response.headers.get("access-control-expose-headers", "")
    assert "retry-after" in exposed.lower()


def test_cors_no_wildcard_with_credentials():
    """Verify that wildcard origin '*' is never configured alongside allow_credentials=True."""
    origins = get_cors_origins()
    assert "*" not in origins, "Wildcard '*' must never be combined with credentialed requests."


@pytest.mark.parametrize("origin", [
    "*", "https://*.example.com", "file://host", "https://", "https://example.com/path",
    "https://name@example.com", "https://example.com?x", "http://localhost:70000",
    "http://[::1]bad", "https://256.0.0.1", "http://bad host", "https://good.test,",
])
def test_invalid_cors_configuration(monkeypatch, origin):
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", origin)
    with pytest.raises(RuntimeError, match="CORS_ALLOWED_ORIGINS"):
        get_cors_origins()


def test_valid_cors_configuration(monkeypatch):
    origins = ["https://app.example.test", "http://[::1]:5173"]
    monkeypatch.setenv("CORS_ALLOWED_ORIGINS", ", ".join(origins))
    assert get_cors_origins() == origins


@pytest.mark.parametrize("name", ["GROQ_BASE_URL", "NVIDIA_BASE_URL"])
def test_production_rejects_http_provider_at_startup(monkeypatch, name):
    monkeypatch.setattr("app.core.config.ENVIRONMENT", "production")
    monkeypatch.setenv(name, "http://provider.test/v1")
    with pytest.raises(RuntimeError, match=name), TestClient(app):
        pass
    monkeypatch.setenv(name, "https://provider.test/v1")
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200


def test_production_rejects_explicit_http_provider_override(monkeypatch):
    from app.services.ai_generator import GroqWorkflowGenerator

    monkeypatch.setattr("app.core.config.ENVIRONMENT", "production")
    with pytest.raises(RuntimeError, match="provider URL"):
        GroqWorkflowGenerator(base_url="http://provider.test")
