from importlib import import_module

import pytest
import httpx
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, select

from app.core.rate_limiter import limiter
from app.core.security import create_access_token
from app.models.workflow import Workflow
from app.routes import recovery


def test_failed_delivery_sets_temporary_health_signal(unauthenticated_client, links, sample_user, monkeypatch):
    from app.main import app
    import time

    monkeypatch.setattr(app.state, "last_failure", None, raising=False)
    def unavailable(*args):
        raise RuntimeError("private details")

    monkeypatch.setattr(recovery, "send_link", unavailable)
    client = unauthenticated_client
    assert client.post("/auth/forgot-password", json={"email": sample_user.email}).status_code == 202
    result = client.get("/health")
    assert result.json()["recent_failure"] is True
    assert "private details" not in result.text
    app.state.last_failure = time.monotonic() - 7201
    assert client.get("/health").json()["recent_failure"] is False


@pytest.mark.parametrize("provider", ["BREVO_API_KEY", "RESEND_API_KEY"])
def test_reset_provider(monkeypatch, unauthenticated_client, sample_user, provider):
    monkeypatch.setenv("FRONTEND_ORIGIN", "https://app.example.com")
    monkeypatch.setenv("RESET_FROM_EMAIL", "sender@example.com")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    calls = []

    def post(url, **kwargs):
        calls.append((url, kwargs["headers"], kwargs["json"]))
        return httpx.Response(201, request=httpx.Request("POST", url))

    monkeypatch.setattr(recovery.httpx, "post", post)
    body = {"email": sample_user.email}
    assert unauthenticated_client.post("/auth/forgot-password", json=body).status_code == 503
    monkeypatch.setenv(provider, "fixture")
    assert unauthenticated_client.post("/auth/forgot-password", json=body).status_code == 202
    [(url, headers, payload)] = calls
    if provider == "BREVO_API_KEY":
        assert url == "https://api.brevo.com/v3/smtp/email"
        assert headers == {"api-key": "fixture"}
        assert payload["sender"]["email"] == "sender@example.com"
        assert payload["to"] == [body]
        message = payload["textContent"]
    else:
        assert url == "https://api.resend.com/emails"
        assert headers == {"Authorization": "Bearer fixture"}
        assert payload["to"] == [sample_user.email]
        message = payload["text"]
    assert "https://app.example.com/reset-password#" in message


@pytest.fixture
def links(monkeypatch):
    monkeypatch.setenv("FRONTEND_ORIGIN", "https://app.example.com")
    monkeypatch.setenv("RESET_FROM_EMAIL", "sender@example.com")
    monkeypatch.setenv("RESEND_API_KEY", "fixture")
    messages = []
    monkeypatch.setattr(recovery, "send_link", lambda address, link: messages.append(link))
    return messages


def test_recovery_single_use_and_revocation(unauthenticated_client, sample_user, links, db_session):
    client = unauthenticated_client
    headers = {"Authorization": "Bearer " + create_access_token(sample_user.id)}
    assert client.get("/auth/me", headers=headers).status_code == 200
    missing = client.post("/auth/forgot-password", json={"email": "missing@example.com"})
    assert not links
    for _ in range(2):
        sent = client.post("/auth/forgot-password", json={"email": sample_user.email.upper()})
        assert sent.status_code == missing.status_code == 202
        assert sent.json() == missing.json()
    assert len(links) == 1
    origin, token = links[0].split("#")
    assert origin == "https://app.example.com/reset-password"
    db_session.refresh(sample_user)
    assert sample_user.reset_digest != token
    assert client.post("/auth/reset-password", json={"token": token, "password": "short"}).status_code == 422
    payload = {"token": token, "password": "changed-phrase"}
    assert client.post("/auth/reset-password", json=payload).status_code == 204
    assert client.post("/auth/reset-password", json=payload).status_code == 400
    assert client.get("/auth/me", headers=headers).status_code == 401
    login = client.post("/auth/login", json={"email": sample_user.email, "password": payload["password"]})
    assert login.status_code == 200
    headers = {"Authorization": "Bearer " + login.json()["access_token"]}
    assert client.get("/auth/me", headers=headers).status_code == 200


def test_expiry_and_rate_limit(unauthenticated_client, sample_user, links, db_session):
    client = unauthenticated_client
    limiter.enabled = True
    for _ in range(5):
        assert client.post("/auth/forgot-password", json={"email": sample_user.email}).status_code == 202
    assert client.post("/auth/forgot-password", json={"email": sample_user.email}).status_code == 429
    sample_user.reset_expires = 1
    db_session.commit()
    payload = {"token": links[0].split("#")[1], "password": "changed-phrase"}
    assert client.post("/auth/reset-password", json=payload).status_code == 400


def test_recovery_fails_closed(unauthenticated_client, links, monkeypatch, sample_user):
    monkeypatch.setenv("FRONTEND_ORIGIN", "http://example.com")
    assert unauthenticated_client.post("/auth/forgot-password", json={"email": sample_user.email}).status_code == 503
    assert not links


def test_anonymous_sample_does_not_save(unauthenticated_client, db_session):
    data = {"title": "Launch", "tasks": [{"title": "Publish", "ref": "A", "estimated_hours": 4}],
            "schedule_settings": {"hours_per_day": 2}}
    result = unauthenticated_client.post("/workflows/sample", json=data)
    assert result.json()["working_days_required"] == 2
    assert not result.json()["is_persisted"]
    assert db_session.scalar(select(Workflow)) is None
    data["tasks"] *= 7
    assert unauthenticated_client.post("/workflows/sample", json=data).status_code == 422


def test_chat_throttled(client, monkeypatch):
    from app.services.ai_generator import PlanGenerator
    monkeypatch.setattr(PlanGenerator, "answer_question", lambda self, request: "Start here.")
    limiter.enabled = True
    for _ in range(10):
        assert client.post("/workflows/chat", json={"question": "Next?", "context": ""}).status_code == 200
    assert client.post("/workflows/chat", json={"question": "Next?", "context": ""}).status_code == 429


def test_recovery_migration():
    migration = import_module("migrations.versions.ef8924a01b30_reset_credentials")
    with create_engine("sqlite:///:memory:").begin() as connection:
        connection.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO users VALUES (42)")
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.exec_driver_sql("SELECT id, session_version, reset_digest FROM users").one() == (42, 0, None)
            migration.downgrade()
        assert connection.exec_driver_sql("SELECT * FROM users").one() == (42,)
