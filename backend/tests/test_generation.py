import pytest
from sqlalchemy import select

from app.main import app
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.workflow import Workflow
import httpx
from app.schemas.generation import (
    GeneratedTaskProposal,
    WorkflowGenerateRequest,
    WorkflowProposal,
)
from app.services.ai_generator import (
    AIParsingError,
    AIProviderError,
    AIRateLimitError,
    AIServiceNotConfiguredError,
    AITimeoutError,
    AIWorkflowProvider,
    GroqWorkflowGenerator,
    NvidiaWorkflowGenerator,
    WorkflowAIGenerator,
    get_ai_generator,
)


class FakeAIGenerator(WorkflowAIGenerator):
    """Deterministic fake AI generator for unit and integration testing."""

    def __init__(self, proposal: WorkflowProposal | None = None, error: Exception | None = None):
        self.proposal = proposal
        self.error = error

    def generate_proposal(self, request):
        if self.error:
            raise self.error
        if self.proposal:
            return self.proposal
        raise ValueError("Neither proposal nor error was configured on FakeAIGenerator.")


@pytest.fixture
def valid_proposal():
    """A realistic, valid workflow proposal fixture."""
    return WorkflowProposal(
        title="Portfolio Website Launch",
        description="Plan and launch a responsive portfolio website.",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Define website requirements",
                description="Identify pages, content, and required features.",
                priority="high",
                estimated_hours=2.0,
                depends_on=[],
            ),
            GeneratedTaskProposal(
                ref="T2",
                title="Design UI mockups",
                description="Create wireframes for homepage and project pages.",
                priority="medium",
                estimated_hours=3.0,
                depends_on=["T1"],
            ),
            GeneratedTaskProposal(
                ref="T3",
                title="Develop frontend",
                description="Implement pages using HTML/CSS/JS.",
                priority="high",
                estimated_hours=5.0,
                depends_on=["T2"],
            ),
            GeneratedTaskProposal(
                ref="T4",
                title="Deploy and test",
                description="Deploy to hosting platform and run tests.",
                priority="urgent",
                estimated_hours=2.0,
                depends_on=["T3"],
            ),
        ],
    )


# ============================================================================
# 1. Request Schema and Validation Tests
# ============================================================================

def test_valid_request_schema(client, valid_proposal):
    """1. Test valid request schema produces 200 OK and expected structure."""
    fake_generator = FakeAIGenerator(proposal=valid_proposal)
    app.dependency_overrides[get_ai_generator] = lambda: fake_generator

    response = client.post(
        "/workflows/generate",
        json={
            "goal": "Build and deploy a portfolio website",
            "deadline_days": 10,
            "hours_per_day": 4,
            "experience_level": "intermediate",
            "additional_context": "Include testing and deployment.",
        },
    )

    assert response.status_code == 200
    data = response.json()
    assert data["proposal"]["title"] == "Portfolio Website Launch"
    assert len(data["proposal"]["tasks"]) == 4
    assert data["total_duration_hours"] == 12.0
    assert data["is_persisted"] is False
    assert len(data["schedule"]) == 4


def test_empty_goal_rejection(client):
    """2. Test that empty, whitespace-only, or too short (<3 chars) goal is rejected with 422."""
    # Empty string
    r1 = client.post("/workflows/generate", json={"goal": ""})
    assert r1.status_code == 422

    # Whitespace only
    r2 = client.post("/workflows/generate", json={"goal": "   \n\t  "})
    assert r2.status_code == 422

    # Too short (< 3 chars)
    r3 = client.post("/workflows/generate", json={"goal": "ab"})
    assert r3.status_code == 422


def test_goal_exactly_5000_characters_accepted(client, valid_proposal):
    """Test that a goal containing exactly 5,000 characters is accepted with 200 OK."""
    fake_generator = FakeAIGenerator(proposal=valid_proposal)
    app.dependency_overrides[get_ai_generator] = lambda: fake_generator

    goal_5000 = "Goal: " + "a" * (5000 - 6)
    assert len(goal_5000) == 5000

    response = client.post(
        "/workflows/generate",
        json={"goal": goal_5000, "experience_level": "intermediate"},
    )
    assert response.status_code == 200
    assert response.json()["proposal"]["title"] == "Portfolio Website Launch"


def test_goal_exceeding_5000_characters_rejected(client):
    """Test that a goal exceeding 5,000 characters (e.g. 5,001 chars) is rejected with 422."""
    goal_5001 = "Goal: " + "a" * (5001 - 6)
    assert len(goal_5001) == 5001

    response = client.post(
        "/workflows/generate",
        json={"goal": goal_5001, "experience_level": "intermediate"},
    )
    assert response.status_code == 422
    errors = response.json().get("detail", [])
    assert any("5000" in str(err) or "5,000" in str(err) for err in errors) or "goal" in str(errors).lower()


def test_invalid_deadline_rejection(client):
    """3. Test that non-positive or excessive deadline is rejected with 422."""
    # Zero
    r1 = client.post("/workflows/generate", json={"goal": "Build an app", "deadline_days": 0})
    assert r1.status_code == 422

    # Negative
    r2 = client.post("/workflows/generate", json={"goal": "Build an app", "deadline_days": -5})
    assert r2.status_code == 422

    # Exceeds maximum 365
    r3 = client.post("/workflows/generate", json={"goal": "Build an app", "deadline_days": 400})
    assert r3.status_code == 422


def test_invalid_hours_per_day_rejection(client):
    """4. Test that non-positive or excessive daily hours are rejected with 422."""
    # Zero
    r1 = client.post("/workflows/generate", json={"goal": "Build an app", "hours_per_day": 0})
    assert r1.status_code == 422

    # Negative
    r2 = client.post("/workflows/generate", json={"goal": "Build an app", "hours_per_day": -1})
    assert r2.status_code == 422

    # Exceeds 24
    r3 = client.post("/workflows/generate", json={"goal": "Build an app", "hours_per_day": 25})
    assert r3.status_code == 422


# ============================================================================
# 2. Dependency and Proposal Validation Tests
# ============================================================================

def test_valid_generated_proposal(client, valid_proposal):
    """5. Test that a valid generated proposal passes all validation checks."""
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=valid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 200
    data = response.json()
    assert data["proposal"]["title"] == "Portfolio Website Launch"


def test_duplicate_task_reference_rejection(client):
    """6. Reject proposals with duplicate task references."""
    invalid_proposal = WorkflowProposal(
        title="Invalid Duplicate",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task One",
                estimated_hours=2.0,
            ),
            GeneratedTaskProposal(
                ref="T1",  # Duplicate ref
                title="Task Two",
                estimated_hours=3.0,
            ),
        ],
    )
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=invalid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 422
    assert "Duplicate task reference" in response.json()["detail"]


def test_unknown_dependency_rejection(client):
    """7. Reject proposals referencing nonexistent tasks in depends_on."""
    invalid_proposal = WorkflowProposal(
        title="Invalid Unknown Dep",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task One",
                estimated_hours=2.0,
                depends_on=["T99"],  # Nonexistent
            ),
        ],
    )
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=invalid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 422
    assert "depends on unknown task reference" in response.json()["detail"]


def test_self_dependency_rejection(client):
    """8. Reject proposals where a task depends on itself."""
    invalid_proposal = WorkflowProposal(
        title="Invalid Self Dep",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task One",
                estimated_hours=2.0,
                depends_on=["T1"],  # Self-dependency
            ),
        ],
    )
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=invalid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 422
    assert "cannot depend on itself" in response.json()["detail"]


def test_cyclic_dependency_rejection(client):
    """9. Reject proposals containing dependency cycles."""
    invalid_proposal = WorkflowProposal(
        title="Cyclic Proposal",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task 1",
                estimated_hours=2.0,
                depends_on=["T2"],
            ),
            GeneratedTaskProposal(
                ref="T2",
                title="Task 2",
                estimated_hours=3.0,
                depends_on=["T1"],
            ),
        ],
    )
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=invalid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 422
    assert "Dependency cycle detected" in response.json()["detail"]


def test_invalid_task_duration_rejection(client):
    """10. Reject task duration <= 0 at schema and service layers."""
    with pytest.raises(Exception):
        GeneratedTaskProposal(
            ref="T1",
            title="Task 1",
            estimated_hours=0.0,
        )

    with pytest.raises(Exception):
        GeneratedTaskProposal(
            ref="T1",
            title="Task 1",
            estimated_hours=-2.0,
        )


def test_invalid_priority_rejection(client):
    """11. Reject unsupported priority values at schema layer."""
    with pytest.raises(Exception):
        GeneratedTaskProposal(
            ref="T1",
            title="Task 1",
            estimated_hours=2.0,
            priority="ultra_high",
        )


# ============================================================================
# 3. Scheduling and Deadline Integration Tests
# ============================================================================

def test_scheduling_integration(client, valid_proposal):
    """12. Verify topological earliest start and finish times calculation."""
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=valid_proposal)

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 200
    data = response.json()

    schedule = {item["task_ref"]: item for item in data["schedule"]}
    assert schedule["T1"]["earliest_start_hour"] == 0.0
    assert schedule["T1"]["earliest_finish_hour"] == 2.0

    assert schedule["T2"]["earliest_start_hour"] == 2.0
    assert schedule["T2"]["earliest_finish_hour"] == 5.0

    assert schedule["T3"]["earliest_start_hour"] == 5.0
    assert schedule["T3"]["earliest_finish_hour"] == 10.0

    assert schedule["T4"]["earliest_start_hour"] == 10.0
    assert schedule["T4"]["earliest_finish_hour"] == 12.0

    assert data["total_duration_hours"] == 12.0


def test_deadline_exceeded_warning(client, valid_proposal):
    """13. Produce a clear warning when calculated duration exceeds available planning time."""
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=valid_proposal)

    # 12 hours total duration vs (2 days * 4 hours/day = 8 hours available) -> Exceeded!
    r_exceeded = client.post(
        "/workflows/generate",
        json={
            "goal": "Build portfolio",
            "deadline_days": 2,
            "hours_per_day": 4.0,
        },
    )
    assert r_exceeded.status_code == 200
    data_exceeded = r_exceeded.json()
    assert data_exceeded["deadline_warning"] is not None
    assert "exceeds available planning time" in data_exceeded["deadline_warning"]

    # 12 hours total duration vs (10 days * 4 hours/day = 40 hours available) -> Feasible!
    r_feasible = client.post(
        "/workflows/generate",
        json={
            "goal": "Build portfolio",
            "deadline_days": 10,
            "hours_per_day": 4.0,
        },
    )
    assert r_feasible.status_code == 200
    data_feasible = r_feasible.json()
    assert data_feasible["deadline_warning"] is None


# ============================================================================
# 4. Provider and Error Handling Tests
# ============================================================================

def test_missing_api_configuration(client):
    """14. Return 503 explaining AI generation is not configured when key is missing."""
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(
        error=AIServiceNotConfiguredError()
    )

    response = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert response.status_code == 503
    assert "Missing NVIDIA_API_KEY" in response.json()["detail"]


def test_provider_failure_handling(client):
    """15. Return appropriate HTTP status codes for various provider failures."""
    # Rate limit (429)
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(
        error=AIRateLimitError()
    )
    r_rate = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert r_rate.status_code == 429
    assert "rate limit exceeded" in r_rate.json()["detail"]

    # Timeout (504)
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(
        error=AITimeoutError()
    )
    r_timeout = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert r_timeout.status_code == 504
    assert "timed out" in r_timeout.json()["detail"]

    # Provider error (502)
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(
        error=AIProviderError("Upstream service unavailable")
    )
    r_provider = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert r_provider.status_code == 502

    # Parsing error (502)
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(
        error=AIParsingError()
    )
    r_parse = client.post("/workflows/generate", json={"goal": "Build portfolio"})
    assert r_parse.status_code == 502


# ============================================================================
# 5. Database Isolation and Persistence Safeguard Test
# ============================================================================

def test_generation_does_not_persist_to_database(client, valid_proposal, db_session):
    """16. Verify that generating a proposal does NOT write to workflows, tasks, or dependencies."""
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=valid_proposal)

    # Initial counts
    assert len(db_session.scalars(select(Workflow)).all()) == 0
    assert len(db_session.scalars(select(Task)).all()) == 0
    assert len(db_session.scalars(select(TaskDependency)).all()) == 0

    response = client.post(
        "/workflows/generate",
        json={"goal": "Build and deploy portfolio website"},
    )
    assert response.status_code == 200
    assert response.json()["is_persisted"] is False

    # Counts after generation must still be 0
    db_session.expire_all()
    assert len(db_session.scalars(select(Workflow)).all()) == 0
    assert len(db_session.scalars(select(Task)).all()) == 0
    assert len(db_session.scalars(select(TaskDependency)).all()) == 0


# ============================================================================
# 6. NVIDIA Provider Unit Tests (Mocked Client)
# ============================================================================

def test_nvidia_generator_success():
    """Verify that NvidiaWorkflowGenerator correctly structures requests and parses valid responses."""
    captured_requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return httpx.Response(
            status_code=200,
            json={
                "id": "chatcmpl-mock",
                "object": "chat.completion",
                "created": 1234567890,
                "model": "minimaxai/minimax-m3.1-flash",
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": (
                                '{"title": "Mock Website Launch", "description": "Launch description", '
                                '"tasks": [{"ref": "T1", "title": "List launch pages", "description": "Write a sitemap", '
                                '"done_when": "The sitemap lists each page and its owner.", '
                                '"priority": "high", "estimated_hours": 3.5, "depends_on": []}]}'
                            ),
                        },
                        "finish_reason": "stop",
                    }
                ],
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(
        api_key="test-nvapi-key",
        model="minimaxai/minimax-m3.1-flash",
        base_url="https://integrate.api.nvidia.com/v1",
        client=client,
    )

    req = WorkflowGenerateRequest(
        goal="Launch marketing website",
        deadline_days=7,
        hours_per_day=3.0,
        experience_level="intermediate",
        additional_context="Focus on SEO and analytics.",
    )

    proposal = generator.generate_proposal(req)

    assert proposal.title == "Mock Website Launch"
    assert len(proposal.tasks) == 1
    assert proposal.tasks[0].ref == "T1"
    assert proposal.tasks[0].estimated_hours == 3.5

    assert len(captured_requests) == 1
    sent_request = captured_requests[0]
    assert str(sent_request.url) == "https://integrate.api.nvidia.com/v1/chat/completions"
    assert sent_request.headers["Authorization"] == "Bearer test-nvapi-key"
    assert sent_request.headers["Content-Type"] == "application/json"

    import json
    body = json.loads(sent_request.content.decode("utf-8"))
    assert body["model"] == "minimaxai/minimax-m3.1-flash"
    assert body["temperature"] == 0.2
    assert body["response_format"] == {"type": "json_object"}
    assert len(body["messages"]) == 2
    assert body["messages"][0]["role"] == "system"
    assert body["messages"][1]["role"] == "user"
    assert "Launch marketing website" in body["messages"][1]["content"]


def test_nvidia_generator_markdown_wrapped_json():
    """Verify that model responses wrapped in markdown code blocks are safely extracted."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": (
                                "```json\n"
                                '{"title": "Markdown Proposal", "description": "Desc", "tasks": ['
                                '{"ref": "T1", "title": "Configure CI", "description": "Add a build job", '
                                '"done_when": "A commit triggers a green build.", "priority": "medium", "estimated_hours": 2.0, "depends_on": []}'
                                "]}\n"
                                "```"
                            ),
                        }
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    proposal = generator.generate_proposal(WorkflowGenerateRequest(goal="Setup CI pipeline"))
    assert proposal.title == "Markdown Proposal"
    assert len(proposal.tasks) == 1


def test_nvidia_generator_missing_api_key(monkeypatch):
    """Verify that missing API key raises AIServiceNotConfiguredError with NVIDIA reference."""
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    generator = NvidiaWorkflowGenerator(api_key=None)

    with pytest.raises(AIServiceNotConfiguredError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert "Missing NVIDIA_API_KEY" in str(exc_info.value.message)
    assert exc_info.value.status_code == 503


def test_nvidia_generator_rate_limit():
    """Verify that HTTP 429 from NVIDIA endpoint raises AIRateLimitError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code=429, json={"error": "Rate limit exceeded"})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIRateLimitError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert exc_info.value.status_code == 429


def test_nvidia_generator_timeout_exception():
    """Verify that client-side timeout raises AITimeoutError."""
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Read timed out")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AITimeoutError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert exc_info.value.status_code == 504


def test_nvidia_generator_gateway_timeout():
    """Verify that HTTP 504 from NVIDIA gateway raises AITimeoutError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code=504, text="Gateway Timeout")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AITimeoutError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))


def test_nvidia_generator_auth_failure():
    """Verify that HTTP 401 raises AIProviderError without leaking credentials."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code=401, json={"error": "Invalid API key"})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="secret-key-12345", client=client)

    with pytest.raises(AIProviderError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert exc_info.value.status_code == 502
    assert "authentication failed" in str(exc_info.value.message)
    assert "secret-key-12345" not in str(exc_info.value.message)


def test_nvidia_generator_provider_error():
    """Verify that upstream 500 error raises AIProviderError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=500,
            json={"error": {"message": "Internal inference engine error"}},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIProviderError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert exc_info.value.status_code == 502
    assert "Internal inference engine error" not in str(exc_info.value.message)


def test_nvidia_generator_network_error():
    """Verify that connection failure raises AIProviderError."""
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("Connection refused")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIProviderError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))

    assert exc_info.value.status_code == 502
    assert "Failed to connect" in str(exc_info.value.message)


def test_nvidia_generator_empty_content():
    """Verify that empty content raises AIParsingError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": "   "}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))


def test_nvidia_generator_malformed_json():
    """Verify that malformed JSON raises AIParsingError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": "{not valid json}"}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))


def test_nvidia_generator_invalid_schema(caplog):
    """Verify that semantically invalid JSON (e.g. non-positive duration) raises AIParsingError."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": (
                                '{"title": "Invalid Proposal", "tasks": ['
                                '{"ref": "T1", "title": "Task 1", "estimated_hours": "private-model-value"}]}'
                            ),
                        }
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))


    assert "Failed to validate" in caplog.text
    assert "private-model-value" not in caplog.text


def test_nvidia_generator_endpoint_urls():
    """Verify base URL resolution handles both /v1 and /chat/completions cleanly."""
    gen1 = NvidiaWorkflowGenerator(base_url="https://custom.api.nvidia.com/v1")
    assert gen1.endpoint_url == "https://custom.api.nvidia.com/v1/chat/completions"

    gen2 = NvidiaWorkflowGenerator(base_url="https://custom.api.nvidia.com/v1/chat/completions")
    assert gen2.endpoint_url == "https://custom.api.nvidia.com/v1/chat/completions"


def test_nvidia_generator_service_boundary():
    """Verify that NvidiaWorkflowGenerator adheres to the AIWorkflowProvider interface."""
    assert issubclass(NvidiaWorkflowGenerator, AIWorkflowProvider)
    assert issubclass(WorkflowAIGenerator, AIWorkflowProvider)
    gen = WorkflowAIGenerator(api_key="test-key")
    assert isinstance(gen, AIWorkflowProvider)


# ============================================================================
# 7. Regression Tests for Malformed Keys, Code Fences, Retries, and Timeouts
# ============================================================================

def test_nvidia_generator_malformed_title_keys():
    """
    Regression Test: Verify that harmless malformed keys such as 'title: ',
    'ref: ', ' estimated_hours ', etc. are safely normalized and validated.
    """
    def handler(request: httpx.Request) -> httpx.Response:
        content = (
            '{\n'
            '  "title: ": "E-Commerce Store Launch",\n'
            '  "description": "Store plan",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "ref: ": "T1",\n'
            '      "title: ": "Setup Shopify Store",\n'
            '      "description": "Configure domain and payment gateway",\n'
            '      "done_when": "A test payment succeeds on the store domain.",\n'
            '      "priority": "high",\n'
            '      " estimated_hours ": 4.0,\n'
            '      "depends_on": []\n'
            '    },\n'
            '    {\n'
            '      "ref": "T2",\n'
            '      "title: ": "Add Products",\n'
            '      "description": "Upload product photos and prices",\n'
            '      "done_when": "Each listing displays its price and photo.",\n'
            '      "priority": "medium",\n'
            '      "estimated_hours": 3.0,\n'
            '      "depends_on": ["T1"]\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": content}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client, max_retries=0)

    proposal = generator.generate_proposal(WorkflowGenerateRequest(goal="Launch an online store"))
    assert proposal.title == "E-Commerce Store Launch"
    assert len(proposal.tasks) == 2
    assert proposal.tasks[0].ref == "T1"
    assert proposal.tasks[0].title == "Setup Shopify Store"
    assert proposal.tasks[0].estimated_hours == 4.0
    assert proposal.tasks[1].title == "Add Products"


def test_nvidia_generator_missing_required_field_rejected():
    """
    Regression Test: Verify that truly missing required fields (e.g. task without title)
    are NOT silently fabricated and correctly raise AIParsingError via Pydantic authority.
    """
    def handler(request: httpx.Request) -> httpx.Response:
        content = (
            '{\n'
            '  "title": "Valid Title",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "ref": "T1",\n'
            '      "priority": "medium",\n'
            '      "estimated_hours": 2.0\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": content}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client, max_retries=0)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Build app"))


def test_nvidia_generator_retry_success():
    """
    Verify that transient server errors (HTTP 502) trigger retry and succeed
    when subsequent attempt succeeds.
    """
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return httpx.Response(status_code=502, text="Bad Gateway")
        return httpx.Response(
            status_code=200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": (
                                '{"title": "Retry Succeeded", "description": "Test retries", "tasks": ['
                                '{"ref": "T1", "title": "Run retry test", "description": "Simulate one timeout", '
                                '"done_when": "The next attempt succeeds.", "priority": "low", "estimated_hours": 1.0, "depends_on": []}'
                                ']}'
                            ),
                        }
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client, max_retries=2)

    proposal = generator.generate_proposal(WorkflowGenerateRequest(goal="Test retry logic"))
    assert proposal.title == "Retry Succeeded"
    assert call_count == 2


def test_nvidia_generator_retry_exhaustion_timeout():
    """
    Verify that timeout retry exhaustion raises AITimeoutError after max_retries attempts.
    """
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        raise httpx.ReadTimeout("Read timed out")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = NvidiaWorkflowGenerator(api_key="test-key", client=client, max_retries=2)

    with pytest.raises(AITimeoutError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Test retry exhaustion"))

    assert call_count == 3  # Initial + 2 retries


def test_extract_and_parse_json_harmless_formatting():
    """Verify that extract_and_parse_json handles markdown wrappers, conversational text, and trailing commas."""
    from app.services.ai_generator import extract_and_parse_json

    # 1. Conversational text with markdown code fences and trailing colons
    raw = (
        "Here is the project proposal you requested:\n\n"
        "```json\n"
        "{\n"
        '  "title: ": "Automated Pipeline",\n'
        '  "tasks": [\n'
        '    {"ref:": "T1", "title :": "Build step", "estimated_hours": 2.0, "depends_on": []},\n'
        '    {"ref": "T2", "title": "Deploy step", "estimated_hours": 1.5, "depends_on": ["T1"],},\n'  # Trailing comma
        '  ],\n'  # Trailing comma
        "}\n"
        "```\n\n"
        "Hope this helps with your deployment!"
    )
    result = extract_and_parse_json(raw)
    assert result["title"] == "Automated Pipeline"
    assert len(result["tasks"]) == 2
    assert result["tasks"][0]["ref"] == "T1"
    assert result["tasks"][0]["title"] == "Build step"
    assert result["tasks"][1]["ref"] == "T2"
    assert result["tasks"][1]["title"] == "Deploy step"


# ============================================================================
# Groq Provider Regression Tests (Phase 6)
# ============================================================================

def test_groq_generator_successful_generation():
    """Verify Groq generator parses structured JSON into a valid WorkflowProposal."""
    def handler(request: httpx.Request) -> httpx.Response:
        assert "/chat/completions" in str(request.url)
        content = (
            '{\n'
            '  "title": "Groq Automated Workflow",\n'
            '  "description": "Generated with openai/gpt-oss-120b",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "ref": "T1",\n'
            '      "title": "Scaffold Project",\n'
            '      "description": "Initialize codebase",\n'
            '      "done_when": "The app starts locally.",\n'
            '      "priority": "high",\n'
            '      "estimated_hours": 3.0,\n'
            '      "depends_on": []\n'
            '    },\n'
            '    {\n'
            '      "ref": "T2",\n'
            '      "title": "Setup CI/CD",\n'
            '      "description": "Configure GitHub Actions",\n'
            '      "done_when": "A pull request starts the build.",\n'
            '      "priority": "medium",\n'
            '      "estimated_hours": 2.0,\n'
            '      "depends_on": ["T1"]\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        return httpx.Response(
            status_code=200,
            json={
                "model": "openai/gpt-oss-120b",
                "choices": [
                    {
                        "message": {"role": "assistant", "content": content},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 100, "completion_tokens": 80, "total_tokens": 180},
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client)

    proposal = generator.generate_proposal(WorkflowGenerateRequest(goal="Scaffold and deploy app"))
    assert proposal.title == "Groq Automated Workflow"
    assert len(proposal.tasks) == 2
    assert proposal.tasks[0].ref == "T1"
    assert proposal.tasks[1].depends_on == ["T1"]


def test_groq_generator_missing_task_title():
    """Verify Groq generator raises AIParsingError when a task title is omitted."""
    def handler(request: httpx.Request) -> httpx.Response:
        content = (
            '{\n'
            '  "title": "Invalid Proposal",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "ref": "T1",\n'
            '      "priority": "low",\n'
            '      "estimated_hours": 1.0\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": content}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=0)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Missing title goal"))


def test_groq_generator_invalid_priority():
    """Verify Groq generator raises AIParsingError when task priority is invalid."""
    def handler(request: httpx.Request) -> httpx.Response:
        content = (
            '{\n'
            '  "title": "Invalid Priority Proposal",\n'
            '  "tasks": [\n'
            '    {\n'
            '      "ref": "T1",\n'
            '      "title": "Invalid Priority Task",\n'
            '      "priority": "super-urgent-max",\n'
            '      "estimated_hours": 2.0\n'
            '    }\n'
            '  ]\n'
            '}'
        )
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": content}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=0)

    with pytest.raises(AIParsingError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Invalid priority goal"))


def test_groq_generator_empty_response():
    """Verify Groq generator raises AIParsingError when choice content is empty."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=200,
            json={"choices": [{"message": {"role": "assistant", "content": "   "}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=0)

    with pytest.raises(AIParsingError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Empty goal"))
    assert "empty response" in str(exc_info.value).lower()


def test_groq_generator_timeout():
    """Verify Groq generator raises AITimeoutError when read timeout occurs."""
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Groq read timed out")

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=1)

    with pytest.raises(AITimeoutError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Timeout goal"))


def test_groq_generator_rate_limiting():
    """Verify Groq generator raises AIRateLimitError on HTTP 429."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=429,
            json={"error": {"message": "Rate limit exceeded: TPM limit reached"}},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=0)

    with pytest.raises(AIRateLimitError):
        generator.generate_proposal(WorkflowGenerateRequest(goal="Rate limit goal"))


def test_groq_generator_invalid_api_key():
    """Verify Groq generator raises AIProviderError on HTTP 401."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=401,
            json={"error": {"message": "Invalid API Key"}},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="invalid-key", client=client, max_retries=0)

    with pytest.raises(AIProviderError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="Auth goal"))
    assert exc_info.value.status_code == 502
    assert "authentication failed" in str(exc_info.value).lower()


def test_groq_generator_unconfigured_api_key():
    """Verify Groq generator raises AIServiceNotConfiguredError when api_key is missing."""
    generator = GroqWorkflowGenerator(api_key="", client=httpx.Client())
    with pytest.raises(AIServiceNotConfiguredError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="No key goal"))
    assert exc_info.value.status_code == 503
    assert "GROQ_API_KEY" in str(exc_info.value)


def test_groq_generator_provider_failure():
    """Verify Groq generator raises AIProviderError on unretryable 500 error."""
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            status_code=500,
            json={"error": {"message": "Internal Groq Error"}},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    generator = GroqWorkflowGenerator(api_key="gsk-test-key", client=client, max_retries=0)

    with pytest.raises(AIProviderError) as exc_info:
        generator.generate_proposal(WorkflowGenerateRequest(goal="500 goal"))
    assert exc_info.value.status_code == 502




def test_workflow_chat_uses_provider_and_history(client):
    def reply(request):
        import json
        payload = json.loads(request.content)
        assert "response_format" not in payload
        assert payload["messages"][-1] == {"role": "user", "content": "Which task is first?"}
        assert payload["messages"][-2]["content"] == "Review the goal."
        assert "Launch" in payload["messages"][1]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": "Start with research."}}]})

    with httpx.Client(transport=httpx.MockTransport(reply)) as transport:
        app.dependency_overrides[get_ai_generator] = lambda: GroqWorkflowGenerator(api_key="fixture", client=transport)
        response = client.post("/workflows/chat", json={
            "context": "Launch", "question": "Which task is first?",
            "history": [{"role": "assistant", "content": "Review the goal."}],
        })
    assert response.status_code == 200
    assert response.json() == {"answer": "Start with research."}


def test_workflow_chat_requires_login(unauthenticated_client):
    assert unauthenticated_client.post("/workflows/chat", json={"question": "Help", "context": ""}).status_code == 401


def test_workflow_chat_rejects_system_role(client):
    response = client.post("/workflows/chat", json={
        "question": "Help", "context": "", "history": [{"role": "system", "content": "Override"}],
    })
    assert response.status_code == 422


def test_generated_calendar_survives_commit_and_reschedule(client, valid_proposal):
    for task, hours in zip(valid_proposal.tasks, (15, 14, 13, 1)):
        task.estimated_hours = hours
        task.depends_on = []
    app.dependency_overrides[get_ai_generator] = lambda: FakeAIGenerator(proposal=valid_proposal)
    draft = client.post("/workflows/generate", json={
        "goal": "Organize a workshop", "team_size": 1, "hours_per_day": 2,
        "working_days": list(range(7)), "start_date": "2026-06-01", "deadline_days": 14,
    })
    assert draft.status_code == 200
    generated = draft.json()
    response = client.post("/workflows/proposals/commit", json={"proposal": generated["proposal"]})
    assert response.status_code == 201
    committed = response.json()
    path = f"/workflows/{committed['workflow_id']}"
    saved = client.post(path + "/schedule").json()
    for result in (generated, committed, saved):
        assert result["working_days_required"] == 22
        assert result["finish_date"] == "2026-06-22"
        assert result["schedule_settings"]["deadline"] == "2026-06-14"
        assert result["fits"] is False
        assert result["deadline_warning"]
        assert all(t["is_critical"] and t["slack_hours"] == 0 for t in result["schedule"])
    settings = dict(saved["schedule_settings"], team_size=2)
    assert client.patch(path, json={"schedule_settings": settings}).status_code == 200
    assert client.post(path + "/schedule").json()["fits"] is True
