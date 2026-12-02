import pytest
from fastapi.testclient import TestClient

from app.core.rate_limiter import limiter
from app.db.session import get_db
from app.main import app
from app.schemas.generation import WorkflowProposal, GeneratedTaskProposal
from app.services.ai_generator import WorkflowAIGenerator, get_ai_generator


class MockAIGenerator(WorkflowAIGenerator):
    def __init__(self, proposal: WorkflowProposal):
        self._proposal = proposal

    def generate_proposal(self, request):
        return self._proposal


@pytest.fixture
def rate_limiting_client(db_session, sample_user):
    """Client with rate limiting enabled, specifically for rate limit verification."""
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    limiter.enabled = True
    limiter.reset()

    with TestClient(app) as test_client:
        yield test_client

    limiter.reset()
    limiter.enabled = False
    app.dependency_overrides.clear()


def test_login_rate_limiting_exceeded(rate_limiting_client, sample_user):
    """POST /auth/login returns 429 Too Many Requests when rate limit is exceeded."""
    login_payload = {
        "email": sample_user.email,
        "password": "password123",
    }

    # Execute requests up to the configured limit (RATE_LIMIT_LOGIN = 5/minute)
    for _ in range(5):
        resp = rate_limiting_client.post("/auth/login", json=login_payload)
        assert resp.status_code == 200, f"Expected 200 within limit, got {resp.status_code}"

    # The 6th request must be rate limited
    blocked_resp = rate_limiting_client.post(
        "/auth/login", json=login_payload, headers={"X-Forwarded-For": "192.0.2.8"}
    )
    assert blocked_resp.status_code == 429
    assert "Rate limit exceeded" in blocked_resp.json()["detail"]
    assert "Retry-After" in blocked_resp.headers
    assert int(blocked_resp.headers["Retry-After"]) >= 1


def test_register_rate_limiting_exceeded(rate_limiting_client):
    """POST /auth/register returns 429 Too Many Requests when rate limit is exceeded."""
    # RATE_LIMIT_REGISTER is 3/minute
    for i in range(3):
        resp = rate_limiting_client.post(
            "/auth/register",
            json={
                "email": f"newuser{i}@example.com",
                "password": "SecurePassword123!",
            },
        )
        assert resp.status_code == 201

    # 4th request must be rate limited
    blocked_resp = rate_limiting_client.post(
        "/auth/register",
        json={
            "email": "overflowuser@example.com",
            "password": "SecurePassword123!",
        },
    )
    assert blocked_resp.status_code == 429
    assert "Rate limit exceeded" in blocked_resp.json()["detail"]
    assert "Retry-After" in blocked_resp.headers
    assert int(blocked_resp.headers["Retry-After"]) >= 1


def test_workflow_generate_rate_limiting_exceeded(rate_limiting_client, sample_user):
    """POST /workflows/generate returns 429 Too Many Requests when rate limit is exceeded."""
    # Obtain auth token
    login_resp = rate_limiting_client.post(
        "/auth/login",
        json={"email": sample_user.email, "password": "password123"},
    )
    token = login_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Mock AI generator
    mock_prop = WorkflowProposal(
        title="Test Proposal",
        description="A generated test workflow",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task 1",
                estimated_hours=2.0,
                depends_on=[],
            )
        ],
    )
    app.dependency_overrides[get_ai_generator] = lambda: MockAIGenerator(mock_prop)

    generate_payload = {
        "goal": "Build an e-commerce website",
        "deadline_days": 10,
        "hours_per_day": 4.0,
        "experience_level": "intermediate",
    }

    # RATE_LIMIT_GENERATE is 10/minute
    for _ in range(10):
        resp = rate_limiting_client.post(
            "/workflows/generate",
            json=generate_payload,
            headers=headers,
        )
        assert resp.status_code == 200

    # 11th request must be rate limited
    blocked_resp = rate_limiting_client.post(
        "/workflows/generate",
        json=generate_payload,
        headers=headers,
    )
    assert blocked_resp.status_code == 429
    assert "Rate limit exceeded" in blocked_resp.json()["detail"]
    assert "Retry-After" in blocked_resp.headers


def test_proposal_commit_rate_limiting_exceeded(rate_limiting_client, sample_user):
    """POST /workflows/proposals/commit returns 429 when rate limit is exceeded."""
    login_resp = rate_limiting_client.post(
        "/auth/login",
        json={"email": sample_user.email, "password": "password123"},
    )
    token = login_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    commit_payload = {
        "proposal": {
            "title": "Commit Proposal Test",
            "description": "Commit proposal rate limit test",
            "tasks": [
                {
                    "ref": "T1",
                    "title": "Task 1",
                    "estimated_hours": 2.0,
                    "depends_on": [],
                }
            ],
        }
    }

    # RATE_LIMIT_COMMIT is 15/minute
    for _ in range(15):
        resp = rate_limiting_client.post(
            "/workflows/proposals/commit",
            json=commit_payload,
            headers=headers,
        )
        assert resp.status_code == 201

    # 16th request must be rate limited
    blocked_resp = rate_limiting_client.post(
        "/workflows/proposals/commit",
        json=commit_payload,
        headers=headers,
    )
    assert blocked_resp.status_code == 429
    assert "Rate limit exceeded" in blocked_resp.json()["detail"]
    assert "Retry-After" in blocked_resp.headers


def test_rate_limit_reset_allows_requests(rate_limiting_client, sample_user):
    """Verifies that resetting the limiter allows subsequent requests to succeed."""
    login_payload = {
        "email": sample_user.email,
        "password": "password123",
    }

    # Hit the limit
    for _ in range(5):
        rate_limiting_client.post("/auth/login", json=login_payload)

    blocked = rate_limiting_client.post("/auth/login", json=login_payload)
    assert blocked.status_code == 429

    # Reset limiter storage
    limiter.reset()

    # Now request should succeed again
    retry = rate_limiting_client.post("/auth/login", json=login_payload)
    assert retry.status_code == 200
