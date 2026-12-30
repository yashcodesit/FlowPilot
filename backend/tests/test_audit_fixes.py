import math
import pytest
from sqlalchemy.exc import OperationalError

from app.main import app
from app.db.session import get_db
from app.models.workflow import Workflow
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.schemas.generation import GeneratedTaskProposal, WorkflowProposal
from app.services.ai_generator import extract_json_content
from app.services.proposal_validator import ProposalValidationError, validate_proposal
from app.schemas.scheduling import ScheduleSettings
from app.services.scheduler import calculate_schedule


# ============================================================================
# 1. Workflow API Tests
# ============================================================================

def test_get_workflow_by_id_success(client, sample_workflow):
    """Retrieve details of an existing workflow by its ID."""
    response = client.get(f"/workflows/{sample_workflow.id}")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == sample_workflow.id
    assert data["title"] == sample_workflow.title
    assert data["description"] == sample_workflow.description
    assert data["status"] == sample_workflow.status


def test_get_workflow_by_id_not_found(client):
    """Return 404 Not Found when retrieving a nonexistent workflow ID."""
    response = client.get("/workflows/999999")
    assert response.status_code == 404
    assert response.json()["detail"] == "Workflow not found."


@pytest.mark.parametrize("field", ["title", "status"])
@pytest.mark.parametrize("value", [None, 2, False, {}, []])
def test_patch_workflow_requires_strings(client, sample_workflow, field, value):
    url = f"/workflows/{sample_workflow.id}"
    original = client.get(url).json()
    assert client.patch(url, json={field: value}).status_code == 422
    assert client.get(url).json() == original


def test_patch_workflow_accepts_omitted_fields_and_nullable_description(client, sample_workflow):
    response = client.patch(f"/workflows/{sample_workflow.id}", json={"description": None})
    assert response.status_code == 200
    assert response.json()["description"] is None


def test_create_workflow_rejects_whitespace_title(client):
    """Reject whitespace-only workflow titles at the schema validation boundary."""
    response = client.post("/workflows", json={"title": "   \n\t  "})
    assert response.status_code == 422


# ============================================================================
# 2. Task Validation Tests
# ============================================================================

def test_task_create_rejects_excessive_duration(client, sample_workflow):
    """Reject excessively large estimated_hours exceeding 10,000 hours."""
    response = client.post(
        f"/workflows/{sample_workflow.id}/tasks",
        json={"title": "Oversized Task", "estimated_hours": 15000.0},
    )
    assert response.status_code == 422


# ============================================================================
# 3. Scheduler & Proposal Validator Robustness
# ============================================================================

def test_scheduler_parallel_dag_from_specification():
    """
    Verify scheduling for reference DAG from audit specification:
    Task A: 2h, no dependencies.
    Task B: 3h, no dependencies.
    Task C: 4h, depends on A.
    Task D: 1h, depends on B and C.
    Expected earliest schedule:
      A: 0-2
      B: 0-3
      C: 2-6
      D: 6-7
    Total elapsed duration: 7h.
    """
    tasks = [
        {"id": 1, "title": "Task A", "estimated_hours": 2.0, "depends_on": []},
        {"id": 2, "title": "Task B", "estimated_hours": 3.0, "depends_on": []},
        {"id": 3, "title": "Task C", "estimated_hours": 4.0, "depends_on": [1]},
        {"id": 4, "title": "Task D", "estimated_hours": 1.0, "depends_on": [2, 3]},
    ]
    result = calculate_schedule(tasks, ScheduleSettings(team_size=2))
    schedule = {item["task_id"]: item for item in result["schedule"]}

    assert schedule[1]["earliest_start_hour"] == 0.0
    assert schedule[1]["earliest_finish_hour"] == 2.0

    assert schedule[2]["earliest_start_hour"] == 0.0
    assert schedule[2]["earliest_finish_hour"] == 3.0

    assert schedule[3]["earliest_start_hour"] == 2.0
    assert schedule[3]["earliest_finish_hour"] == 6.0

    assert schedule[4]["earliest_start_hour"] == 6.0
    assert schedule[4]["earliest_finish_hour"] == 7.0

    assert result["total_duration_hours"] == 7.0


def test_scheduler_disconnected_subgraphs():
    """Verify schedule calculation with disconnected parallel task graphs."""
    tasks = [
        {"id": 1, "title": "Graph 1 Task A", "estimated_hours": 4.0, "depends_on": []},
        {"id": 2, "title": "Graph 1 Task B", "estimated_hours": 6.0, "depends_on": [1]},
        {"id": 3, "title": "Graph 2 Task X", "estimated_hours": 3.0, "depends_on": []},
        {"id": 4, "title": "Graph 2 Task Y", "estimated_hours": 2.0, "depends_on": [3]},
    ]
    result = calculate_schedule(tasks, ScheduleSettings(team_size=2))
    assert result["total_duration_hours"] == 10.0  # Max of (4+6=10) and (3+2=5)


def test_scheduler_rejects_nan_duration():
    """Reject NaN duration to prevent silent schedule corruption."""
    tasks = [
        {"id": 1, "title": "Task A", "estimated_hours": float("nan"), "depends_on": []}
    ]
    with pytest.raises(ValueError, match="non-negative"):
        calculate_schedule(tasks)


def test_scheduler_rejects_inf_duration():
    """Reject Infinite duration to prevent silent schedule corruption."""
    tasks = [
        {"id": 1, "title": "Task A", "estimated_hours": float("inf"), "depends_on": []}
    ]
    with pytest.raises(ValueError, match="non-negative"):
        calculate_schedule(tasks)


def test_proposal_validator_rejects_nan_and_inf():
    """Validate that proposal schemas and validator reject non-finite task durations."""
    with pytest.raises(Exception):
        GeneratedTaskProposal(
            ref="T1",
            title="Task with NaN",
            estimated_hours=float("nan"),
        )

    with pytest.raises(Exception):
        GeneratedTaskProposal(
            ref="T1",
            title="Task with Inf",
            estimated_hours=float("inf"),
        )

    # Test defensive validator check if duration is manipulated post-instantiation
    proposal = WorkflowProposal(
        title="Valid Title",
        tasks=[
            GeneratedTaskProposal(
                ref="T1",
                title="Task",
                estimated_hours=2.0,
            )
        ],
    )
    proposal.tasks[0].estimated_hours = float("nan")
    with pytest.raises(ProposalValidationError, match="positive estimated duration"):
        validate_proposal(proposal)

    proposal.tasks[0].estimated_hours = float("inf")
    with pytest.raises(ProposalValidationError, match="positive estimated duration"):
        validate_proposal(proposal)


# ============================================================================
# 4. AI Generator JSON Extraction Tests
# ============================================================================

def test_extract_json_with_surrounding_conversational_text():
    """Extract JSON correctly when LLM includes conversational preamble and closing remarks."""
    raw = (
        "Certainly! Here is the workflow plan for your review:\n\n"
        "```json\n"
        '{"title": "Website Plan", "description": "Overview", "tasks": []}\n'
        "```\n\n"
        "Let me know if you would like me to adjust any task durations!"
    )
    extracted = extract_json_content(raw)
    assert extracted == '{"title": "Website Plan", "description": "Overview", "tasks": []}'


def test_extract_json_without_markdown_fences():
    """Extract raw JSON substring when markdown code fences are missing."""
    raw = 'Here is the raw data: {"title": "Raw JSON", "tasks": []} Thanks.'
    extracted = extract_json_content(raw)
    assert extracted == '{"title": "Raw JSON", "tasks": []}'


# ============================================================================
# 5. Dependency & Health Check Error Handling
# ============================================================================

def test_database_health_check_failure_returns_503(client):
    """Return HTTP 503 Service Unavailable when database connection is down."""
    class BrokenSession:
        def execute(self, statement):
            raise OperationalError("Connection refused", params=None, orig=Exception("DB down"))

    app.dependency_overrides[get_db] = lambda: BrokenSession()
    try:
        response = client.get("/health/db")
        assert response.status_code == 503
        assert "Database service unavailable" in response.json()["detail"]
    finally:
        app.dependency_overrides.clear()


def test_duplicate_dependency_conflict_handling(client, sample_workflow, db_session):
    """Return 409 Conflict when attempting to create a duplicate dependency."""
    t1 = Task(workflow_id=sample_workflow.id, title="Task 1", estimated_hours=2.0)
    t2 = Task(workflow_id=sample_workflow.id, title="Task 2", estimated_hours=3.0)
    db_session.add_all([t1, t2])
    db_session.commit()
    db_session.refresh(t1)
    db_session.refresh(t2)

    # First dependency creation succeeds (201)
    r1 = client.post(
        f"/workflows/{sample_workflow.id}/tasks/{t2.id}/dependencies",
        json={"depends_on_task_id": t1.id},
    )
    assert r1.status_code == 201

    # Second duplicate creation returns 409 Conflict
    r2 = client.post(
        f"/workflows/{sample_workflow.id}/tasks/{t2.id}/dependencies",
        json={"depends_on_task_id": t1.id},
    )
    assert r2.status_code == 409
    assert "already exists" in r2.json()["detail"]


def test_workflow_summary_counts_and_pages_owned_workflows(client, db_session, sample_task, other_user):
    first = sample_task.workflow_id
    sample_task.status = "completed"
    db_session.add(Task(title="Pending", workflow_id=first))
    db_session.add(Workflow(title="Private", user_id=other_user.id))
    db_session.commit()
    second = client.post("/workflows", json={"title": "Empty"}).json()["id"]
    pages = [client.get("/workflows/summary", params={"limit": 1, "offset": n}).json() for n in range(3)]
    assert all(page["total"] == 2 for page in pages)
    assert pages[2]["items"] == []
    summaries = [page["items"][0] for page in pages[:2]]
    assert [(w["id"], w["task_count"], w["completed_task_count"]) for w in summaries] == [
        (second, 0, 0), (first, 2, 1)
    ]


def test_bulk_tasks_include_owned_edges(client, db_session, sample_task, other_user):
    url = f"/workflows/{sample_task.workflow_id}/tasks"
    task_id = client.post(url, json={"title": "Dependent"}).json()["id"]
    assert client.post(f"{url}/{task_id}/dependencies", json={"depends_on_task_id": sample_task.id}).status_code == 201
    foreign = Workflow(title="Private", user_id=other_user.id)
    db_session.add(foreign)
    db_session.commit()
    assert client.get(f"/workflows/{foreign.id}/tasks/with-dependencies").status_code == 404
    response = client.get(f"{url}/with-dependencies")
    assert response.status_code == 200
    assert {t["id"]: t["depends_on"] for t in response.json()} == {sample_task.id: [], task_id: [sample_task.id]}
