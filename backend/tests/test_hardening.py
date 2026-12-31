from sqlalchemy import event
from sqlalchemy.dialects import postgresql
import pytest
from fastapi.testclient import TestClient

from app.core.config import (
    MAX_DEPENDENCIES_PER_TASK,
    MAX_REQUEST_BODY_SIZE_BYTES,
    MAX_TASKS_PER_WORKFLOW,
)
from app.main import app
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.workflow import Workflow
from app.schemas.generation import GeneratedTaskProposal, WorkflowProposal
from app.services.proposal_validator import ProposalValidationError, validate_proposal


def test_oversized_request_body_rejected_413(client):
    """Enforces HTTP 413 Payload Too Large when request body exceeds MAX_REQUEST_BODY_SIZE_BYTES."""
    # Send a request with Content-Length larger than limit
    oversized_data = {"data": "x" * (MAX_REQUEST_BODY_SIZE_BYTES + 1024)}
    response = client.post("/auth/login", json=oversized_data)
    assert response.status_code == 413
    assert "Request body too large" in response.json()["detail"]


def test_streaming_oversized_body_rejected_413(client):
    """Streaming payload exceeding maximum size limit is interrupted and rejected with HTTP 413."""
    chunk = b"a" * (MAX_REQUEST_BODY_SIZE_BYTES + 2048)
    response = client.post(
        "/auth/login",
        content=chunk,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert "Request body too large" in response.json()["detail"]


def test_proposal_validation_excessive_dependencies_per_task():
    """Proposal with more than 30 dependencies on a single task is rejected."""
    bad_task = GeneratedTaskProposal(
        ref="T1",
        title="Task with excessive dependencies",
        estimated_hours=1.0,
        depends_on=[f"DEP_{i}" for i in range(31)],
    )
    proposal = WorkflowProposal(
        title="Excessive Dependencies",
        tasks=[bad_task],
    )
    with pytest.raises(ProposalValidationError, match="too many dependencies"):
        validate_proposal(proposal)


def test_proposal_validation_excessive_total_dependencies():
    """Proposal with more than 200 total dependencies is rejected."""
    # Create 30 tasks with a dense graph exceeding 200 dependencies
    tasks = []
    for i in range(1, 31):
        ref = f"T{i}"
        # Depend on up to 10 previous tasks
        deps = [f"T{j}" for j in range(max(1, i - 10), i)]
        tasks.append(
            GeneratedTaskProposal(
                ref=ref,
                title=f"Task {i}",
                estimated_hours=1.0,
                depends_on=deps,
            )
        )
    # Sum of deps: sum(min(i-1, 10)) for i=1..30 = 0+1+2+3+4+5+6+7+8+9+10*20 = 245 > 200
    proposal = WorkflowProposal(
        title="Dense DAG",
        tasks=tasks,
    )
    with pytest.raises(ProposalValidationError, match="too many total dependencies"):
        validate_proposal(proposal)


def test_workflow_task_count_limit_enforced(client, sample_workflow, db_session):
    """Enforce MAX_TASKS_PER_WORKFLOW limit when creating tasks."""
    # Insert up to limit
    tasks = [
        Task(
            workflow_id=sample_workflow.id,
            title=f"Task {i}",
            priority="medium",
            status="pending",
            estimated_hours=1.0,
        )
        for i in range(MAX_TASKS_PER_WORKFLOW)
    ]
    db_session.add_all(tasks)
    db_session.commit()

    # Attempting to add one more task must be rejected with 400
    response = client.post(
        f"/workflows/{sample_workflow.id}/tasks",
        json={"title": "Overflow Task"},
    )
    assert response.status_code == 400
    assert "maximum allowed limit" in response.json()["detail"]


def test_dependency_count_limit_per_task_enforced(client, sample_workflow, db_session):
    """Enforce MAX_DEPENDENCIES_PER_TASK limit when creating dependencies."""
    # Create main task and prerequisite tasks
    main_task = Task(workflow_id=sample_workflow.id, title="Main Task")
    prereqs = [
        Task(workflow_id=sample_workflow.id, title=f"Prereq {i}")
        for i in range(MAX_DEPENDENCIES_PER_TASK + 1)
    ]
    db_session.add(main_task)
    db_session.add_all(prereqs)
    db_session.commit()

    # Insert dependencies up to limit
    deps = [
        TaskDependency(task_id=main_task.id, depends_on_task_id=prereqs[i].id)
        for i in range(MAX_DEPENDENCIES_PER_TASK)
    ]
    db_session.add_all(deps)
    db_session.commit()

    # Attempt to create one more dependency
    response = client.post(
        f"/workflows/{sample_workflow.id}/tasks/{main_task.id}/dependencies",
        json={"depends_on_task_id": prereqs[MAX_DEPENDENCIES_PER_TASK].id},
    )
    assert response.status_code == 400
    assert "maximum allowed limit" in response.json()["detail"]


def test_workflow_list_pagination(client, db_session, sample_user):
    """Test pagination parameters (limit and offset) on GET /workflows."""
    # Create 5 workflows
    for i in range(5):
        w = Workflow(title=f"Workflow {i}", user_id=sample_user.id)
        db_session.add(w)
    db_session.commit()

    # Test limit
    r_limit = client.get("/workflows?limit=2&offset=0")
    assert r_limit.status_code == 200
    data_limit = r_limit.json()
    assert len(data_limit) == 2

    # Test offset
    r_offset = client.get("/workflows?limit=2&offset=2")
    assert r_offset.status_code == 200
    data_offset = r_offset.json()
    assert len(data_offset) == 2
    # Ensure items are distinct
    assert data_limit[0]["id"] != data_offset[0]["id"]


def test_task_list_pagination(client, sample_workflow, db_session):
    """Test pagination parameters on GET /workflows/{id}/tasks."""
    for i in range(5):
        t = Task(workflow_id=sample_workflow.id, title=f"Task {i}")
        db_session.add(t)
    db_session.commit()

    r = client.get(f"/workflows/{sample_workflow.id}/tasks?limit=3&offset=0")
    assert r.status_code == 200
    assert len(r.json()) == 3


def test_dependency_list_pagination(client, sample_workflow, db_session):
    """Test pagination parameters on GET /workflows/{id}/tasks/{id}/dependencies."""
    target_task = Task(workflow_id=sample_workflow.id, title="Target Task")
    db_session.add(target_task)
    db_session.commit()

    for i in range(4):
        p = Task(workflow_id=sample_workflow.id, title=f"P {i}")
        db_session.add(p)
        db_session.flush()
        dep = TaskDependency(task_id=target_task.id, depends_on_task_id=p.id)
        db_session.add(dep)
    db_session.commit()

    r = client.get(f"/workflows/{sample_workflow.id}/tasks/{target_task.id}/dependencies?limit=2&offset=0")
    assert r.status_code == 200
    assert len(r.json()) == 2


def test_password_hash_never_returned(client, sample_user):
    """Verify password hashes are never present in user responses."""
    resp = client.get("/auth/me")
    assert resp.status_code == 200
    data = resp.json()
    assert "password" not in data
    assert "hashed_password" not in data


def test_unhandled_exception_does_not_leak_internals(caplog):
    """Verify unhandled exceptions return a clean generic 500 error without leaking tracebacks."""
    # Register a temporary crash route on the app to test the unhandled exception handler
    @app.get("/test-unhandled-crash-route")
    def crash_endpoint():
        raise RuntimeError("Secret DB internal path: /var/secrets/database.key")

    with TestClient(app, raise_server_exceptions=False) as no_raise_client:
        response = no_raise_client.get("/test-unhandled-crash-route")
        assert response.status_code == 500
        body = response.json()
        assert body == {"detail": "An internal server error occurred."}
        assert "/var/secrets" not in str(response.content)
        assert "/var/secrets" not in caplog.text
        assert "RuntimeError" in caplog.text


@pytest.mark.parametrize("operation", ["task", "dependency"])
def test_create_locks_owned_workflow_before_checking_limits(
    operation, client, db_session, sample_workflow, sample_task
):
    workflow_id = sample_workflow.id
    task_url = f"/workflows/{workflow_id}/tasks"
    if operation == "task":
        url, payload = task_url, {"title": "Another task"}
    else:
        other = client.post(task_url, json={"title": "Prerequisite"}).json()
        url = f"{task_url}/{sample_task.id}/dependencies"
        payload = {"depends_on_task_id": other["id"]}

    statements = []
    def record_query(state):
        if state.is_select and not state.is_column_load:
            statements.append(str(state.statement.compile(dialect=postgresql.dialect())))

    event.listen(db_session, "do_orm_execute", record_query)
    try:
        assert client.post(url, json=payload).status_code == 201
    finally:
        event.remove(db_session, "do_orm_execute", record_query)
    assert "workflows.user_id =" in statements[0]
    assert statements[0].endswith("FOR UPDATE")
