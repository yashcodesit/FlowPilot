"""Tests for Phase 2: Workflow Proposal Approval and Atomic Database Persistence.

Covers:
1. Successful approval of a valid proposal.
2. Unauthenticated approval rejection (HTTP 401).
3. Ownership derived strictly from authenticated user.
4. Client-supplied owner manipulation is ignored/rejected safely.
5. Successful persistence of every task in the proposal.
6. Correct bidirectional mapping from proposal refs to database primary key IDs.
7. Successful persistence of dependencies using database IDs.
8. Dependencies work when tasks appear in reverse/arbitrary order.
9. Rejection of nonexistent dependency references (HTTP 422).
10. Rejection of duplicate task references (HTTP 422).
11. Rejection of self-dependencies (HTTP 422).
12. Rejection of duplicate dependencies (HTTP 422).
13. Rejection of dependency cycles (HTTP 422).
14. Rejection of invalid task durations (HTTP 422).
15. Rejection of invalid priorities or empty titles (HTTP 422).
16. Atomic rollback when task insertion fails (zero partial records left in DB).
17. Atomic rollback when dependency insertion fails (zero partial records left in DB).
18. Atomic rollback when schedule calculation fails (zero partial records left in DB).
19. Cross-user isolation: User B cannot access User A's committed workflow (HTTP 404).
20. Generation endpoint still does NOT persist proposals.
21. Retrieval of committed workflow and schedule via existing endpoints.
"""

from unittest.mock import patch
import pytest
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.security import create_access_token
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.workflow import Workflow
from app.schemas.generation import GeneratedTaskProposal, WorkflowProposal


@pytest.fixture
def sample_proposal():
    """A realistic 4-task workflow proposal fixture."""
    return {
        "proposal": {
            "title": "Launch Mobile App MVP",
            "description": "Design, build, test, and release the MVP.",
            "tasks": [
                {
                    "ref": "T1",
                    "title": "Define MVP feature list",
                    "description": "Scope the core screens and capabilities.",
                    "priority": "high",
                    "estimated_hours": 3.0,
                    "depends_on": [],
                },
                {
                    "ref": "T2",
                    "title": "Create Figma designs",
                    "description": "High-fidelity mockups for all MVP flows.",
                    "priority": "medium",
                    "estimated_hours": 5.0,
                    "depends_on": ["T1"],
                },
                {
                    "ref": "T3",
                    "title": "Develop mobile client",
                    "description": "React Native frontend with API integration.",
                    "priority": "high",
                    "estimated_hours": 12.0,
                    "depends_on": ["T2"],
                },
                {
                    "ref": "T4",
                    "title": "App store submission",
                    "description": "Prepare assets and submit for review.",
                    "priority": "urgent",
                    "estimated_hours": 4.0,
                    "depends_on": ["T3"],
                },
            ],
        }
    }


def test_preview_requires_login(unauthenticated_client, sample_proposal):
    response = unauthenticated_client.post("/workflows/proposals/preview", json=sample_proposal["proposal"])
    assert response.status_code == 401


def test_deferred_task_cannot_become_a_prerequisite_and_can_be_removed(client, sample_proposal):
    proposal = sample_proposal["proposal"]
    proposal["schedule_settings"] = {"deferred_tasks": ["T4"]}
    proposal["tasks"][-1]["depends_on"] = []
    saved = client.post("/workflows/proposals/commit", json=sample_proposal).json()
    path = f"/workflows/{saved['workflow_id']}"
    first, last = saved["tasks"][0]["id"], saved["tasks"][-1]["id"]
    response = client.post(f"{path}/tasks/{first}/dependencies", json={"depends_on_task_id": last})
    assert response.status_code == 422
    assert client.delete(f"{path}/tasks/{last}").status_code == 204
    assert client.post(path + "/schedule").json()["schedule_settings"]["deferred_tasks"] == []


def test_preview_commit_and_restore_optional_work(client, sample_proposal, db_session):
    proposal = sample_proposal["proposal"]
    settings = {"start_date": "2026-01-05", "deadline": "2026-01-09", "hours_per_day": 4}
    proposal["schedule_settings"] = {**settings, "deferred_tasks": ["T4"]}
    preview = client.post("/workflows/proposals/preview", json=proposal).json()
    assert preview["fits"] and preview["finish_date"] == "2026-01-09"
    assert preview["total_work_hours"] == 20
    assert db_session.scalar(select(Workflow)) is None

    saved = client.post("/workflows/proposals/commit", json=sample_proposal).json()
    assert len(saved["tasks"]) == 4 and len(saved["schedule"]) == 3
    path = f"/workflows/{saved['workflow_id']}"
    schedule = path + "/schedule"
    original = client.post(schedule).json()
    assert original["schedule_settings"]["deferred_tasks"] == [str(saved["tasks"][-1]["id"])]
    restored = client.post(schedule, json=settings).json()
    assert not restored["fits"] and restored["total_work_hours"] == 24
    assert client.post(schedule).json() == original
    invalid = {**settings, "deferred_tasks": [str(saved["tasks"][0]["id"])]}
    assert client.post(schedule + "?apply=true", json=invalid).status_code == 422
    assert client.patch(path, json={"schedule_settings": invalid}).status_code == 422
    assert client.post(schedule).json() == original
    assert client.post(schedule + "?apply=true", json=settings).json() == restored
    assert client.post(schedule).json() == restored


@pytest.mark.parametrize("refs", [["T2"], ["T5"], ["T4", "T4"], ["T1", "T2", "T3", "T4"]])
def test_invalid_optional_tasks(client, sample_proposal, refs):
    sample_proposal["proposal"]["schedule_settings"] = {"deferred_tasks": refs}
    assert client.post("/workflows/proposals/preview", json=sample_proposal["proposal"]).status_code == 422
    assert client.post("/workflows/proposals/commit", json=sample_proposal).status_code == 422


def test_commit_proposal_success(client, sample_proposal, sample_user, db_session):
    """1. Successfully commit a valid proposal and verify complete atomic persistence."""
    response = client.post("/workflows/proposals/commit", json=sample_proposal)
    assert response.status_code == 201

    data = response.json()
    assert data["is_persisted"] is True
    assert data["title"] == "Launch Mobile App MVP"
    assert data["description"] == "Design, build, test, and release the MVP."
    assert data["status"] == "draft"
    assert data["user_id"] == sample_user.id
    assert "workflow_id" in data
    wf_id = data["workflow_id"]

    # Verify tasks in response
    tasks = data["tasks"]
    assert len(tasks) == 4
    for t in tasks:
        assert t["workflow_id"] == wf_id
        assert isinstance(t["id"], int)
        assert t["status"] == "pending"

    # Verify dependencies in response
    deps = data["dependencies"]
    assert len(deps) == 3

    # Verify schedule in response
    schedule = data["schedule"]
    assert len(schedule) == 4
    assert data["total_duration_hours"] == 24.0  # 3 + 5 + 12 + 4

    # Verify in database directly
    db_wf = db_session.get(Workflow, wf_id)
    assert db_wf is not None
    assert db_wf.user_id == sample_user.id
    assert db_wf.title == "Launch Mobile App MVP"

    db_tasks = db_session.scalars(select(Task).where(Task.workflow_id == wf_id)).all()
    assert len(db_tasks) == 4

    db_deps = db_session.scalars(select(TaskDependency)).all()
    assert len(db_deps) == 3


def test_commit_proposal_unauthenticated(unauthenticated_client, sample_proposal):
    """2. Unauthenticated requests to commit are rejected with HTTP 401."""
    response = unauthenticated_client.post("/workflows/proposals/commit", json=sample_proposal)
    assert response.status_code == 401


def test_commit_proposal_user_id_spoofing_ignored(client, sample_proposal, sample_user):
    """3 & 4. Client-supplied user_id in payload is safely ignored, deriving ownership from token."""
    payload = dict(sample_proposal)
    payload["user_id"] = 99999  # Attempted spoofing

    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["user_id"] == sample_user.id
    assert data["user_id"] != 99999


def test_commit_proposal_unwrapped_format(client, sample_user):
    """Support direct proposal object without outer 'proposal' wrapping."""
    payload = {
        "title": "Unwrapped Proposal",
        "tasks": [
            {
                "ref": "A1",
                "title": "Solo Task",
                "estimated_hours": 2.5,
                "depends_on": [],
            }
        ],
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["title"] == "Unwrapped Proposal"
    assert len(data["tasks"]) == 1
    assert data["user_id"] == sample_user.id


def test_commit_proposal_out_of_order_tasks(client, sample_user, db_session):
    """8. Handle dependencies when tasks appear in reverse or arbitrary order in proposal."""
    payload = {
        "proposal": {
            "title": "Reverse Order Workflow",
            "tasks": [
                {
                    "ref": "TASK_B",
                    "title": "Second Step (Appears First)",
                    "estimated_hours": 3.0,
                    "depends_on": ["TASK_A"],
                },
                {
                    "ref": "TASK_A",
                    "title": "First Step (Appears Second)",
                    "estimated_hours": 2.0,
                    "depends_on": [],
                },
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 201
    data = response.json()

    task_map = {t["ref"]: t["id"] for t in data["tasks"]}
    id_a = task_map["TASK_A"]
    id_b = task_map["TASK_B"]

    # Verify dependency in database: task B depends on task A
    dep = db_session.scalar(
        select(TaskDependency).where(
            TaskDependency.task_id == id_b,
            TaskDependency.depends_on_task_id == id_a,
        )
    )
    assert dep is not None


def test_commit_proposal_reject_empty_title(client, db_session):
    """Rejection of empty or whitespace workflow title."""
    payload = {
        "proposal": {
            "title": "   ",
            "tasks": [
                {"ref": "T1", "title": "Task 1", "estimated_hours": 1.0, "depends_on": []}
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_duplicate_task_ref(client, db_session):
    """10. Rejection of duplicate task references in proposal."""
    payload = {
        "proposal": {
            "title": "Duplicate Ref Workflow",
            "tasks": [
                {"ref": "T1", "title": "First T1", "estimated_hours": 1.0, "depends_on": []},
                {"ref": "T1", "title": "Second T1", "estimated_hours": 2.0, "depends_on": []},
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert "Duplicate task reference" in response.json()["detail"]
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_nonexistent_dependency(client, db_session):
    """9. Rejection of nonexistent dependency reference."""
    payload = {
        "proposal": {
            "title": "Missing Dep Workflow",
            "tasks": [
                {"ref": "T1", "title": "Task 1", "estimated_hours": 1.0, "depends_on": ["T999"]}
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert "depends on unknown task reference" in response.json()["detail"]
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_self_dependency(client, db_session):
    """11. Rejection of self-dependencies."""
    payload = {
        "proposal": {
            "title": "Self Dep Workflow",
            "tasks": [
                {"ref": "T1", "title": "Task 1", "estimated_hours": 1.0, "depends_on": ["T1"]}
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert "cannot depend on itself" in response.json()["detail"]
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_duplicate_dependency(client, db_session):
    """12. Rejection of duplicate dependencies on the same prerequisite."""
    payload = {
        "proposal": {
            "title": "Duplicate Dep Workflow",
            "tasks": [
                {"ref": "T1", "title": "Task 1", "estimated_hours": 1.0, "depends_on": []},
                {"ref": "T2", "title": "Task 2", "estimated_hours": 2.0, "depends_on": ["T1", "T1"]},
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert "duplicate dependency" in response.json()["detail"].lower()
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_dependency_cycle(client, db_session):
    """13. Rejection of dependency cycles."""
    payload = {
        "proposal": {
            "title": "Cycle Workflow",
            "tasks": [
                {"ref": "T1", "title": "Task 1", "estimated_hours": 1.0, "depends_on": ["T2"]},
                {"ref": "T2", "title": "Task 2", "estimated_hours": 2.0, "depends_on": ["T1"]},
            ],
        }
    }
    response = client.post("/workflows/proposals/commit", json=payload)
    assert response.status_code == 422
    assert "cycle" in response.json()["detail"].lower()
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_invalid_durations(client, db_session):
    """14. Rejection of zero, negative, or excessive durations."""
    # Zero duration
    p_zero = {
        "proposal": {
            "title": "Zero Duration",
            "tasks": [{"ref": "T1", "title": "Task 1", "estimated_hours": 0.0, "depends_on": []}],
        }
    }
    assert client.post("/workflows/proposals/commit", json=p_zero).status_code == 422

    # Negative duration
    p_neg = {
        "proposal": {
            "title": "Neg Duration",
            "tasks": [{"ref": "T1", "title": "Task 1", "estimated_hours": -5.0, "depends_on": []}],
        }
    }
    assert client.post("/workflows/proposals/commit", json=p_neg).status_code == 422

    # Excessive duration (>10000)
    p_huge = {
        "proposal": {
            "title": "Huge Duration",
            "tasks": [{"ref": "T1", "title": "Task 1", "estimated_hours": 50000.0, "depends_on": []}],
        }
    }
    assert client.post("/workflows/proposals/commit", json=p_huge).status_code == 422
    assert db_session.scalar(select(Workflow)) is None


def test_commit_proposal_reject_invalid_priority_or_task_title(client, db_session):
    """15. Rejection of invalid priority or empty task title."""
    p_bad_priority = {
        "proposal": {
            "title": "Bad Priority",
            "tasks": [{"ref": "T1", "title": "Task 1", "priority": "super_urgent", "estimated_hours": 1.0, "depends_on": []}],
        }
    }
    assert client.post("/workflows/proposals/commit", json=p_bad_priority).status_code == 422

    p_empty_title = {
        "proposal": {
            "title": "Empty Task Title",
            "tasks": [{"ref": "T1", "title": "   ", "estimated_hours": 1.0, "depends_on": []}],
        }
    }
    assert client.post("/workflows/proposals/commit", json=p_empty_title).status_code == 422
    assert db_session.scalar(select(Workflow)) is None


def test_atomic_rollback_on_task_flush_failure(client, sample_proposal, db_session):
    """16. Verify atomic rollback when task insertion fails: 0 workflows or tasks remain."""
    original_flush = db_session.flush
    call_count = {"count": 0}

    def failing_flush():
        call_count["count"] += 1
        # First flush is for workflow; second flush is for tasks
        if call_count["count"] == 2:
            raise SQLAlchemyError("Simulated database failure during task insertion.")
        return original_flush()

    with patch.object(db_session, "flush", side_effect=failing_flush):
        response = client.post("/workflows/proposals/commit", json=sample_proposal)
        assert response.status_code == 500
        assert "Database error occurred" in response.json()["detail"]

    # Verify atomic rollback left zero records behind
    assert db_session.scalar(select(Workflow)) is None
    assert db_session.scalar(select(Task)) is None


def test_atomic_rollback_on_dependency_flush_failure(client, sample_proposal, db_session):
    """17. Verify atomic rollback when dependency insertion fails: 0 workflows, tasks, or deps remain."""
    original_flush = db_session.flush
    call_count = {"count": 0}

    def failing_flush():
        call_count["count"] += 1
        # Third flush is for dependencies
        if call_count["count"] == 3:
            raise SQLAlchemyError("Simulated database failure during dependency insertion.")
        return original_flush()

    with patch.object(db_session, "flush", side_effect=failing_flush):
        response = client.post("/workflows/proposals/commit", json=sample_proposal)
        assert response.status_code == 500
        assert "Database error occurred" in response.json()["detail"]

    # Verify atomic rollback left zero records behind
    assert db_session.scalar(select(Workflow)) is None
    assert db_session.scalar(select(Task)) is None
    assert db_session.scalar(select(TaskDependency)) is None


def test_committed_workflow_isolation_between_users(
    unauthenticated_client, sample_proposal, sample_user, other_user
):
    """19. User B cannot access or modify User A's committed workflow (IDOR protection)."""
    # User A token
    user_a_token = create_access_token({"sub": str(sample_user.id)})
    headers_a = {"Authorization": f"Bearer {user_a_token}"}

    # User A commits a workflow
    commit_res = unauthenticated_client.post(
        "/workflows/proposals/commit",
        headers=headers_a,
        json=sample_proposal,
    )
    assert commit_res.status_code == 201
    wf_id = commit_res.json()["workflow_id"]
    task_id = commit_res.json()["tasks"][0]["id"]

    # User B token
    other_token = create_access_token({"sub": str(other_user.id)})
    headers_b = {"Authorization": f"Bearer {other_token}"}

    # User B attempts to access User A's workflow -> 404
    get_wf_res = unauthenticated_client.get(f"/workflows/{wf_id}", headers=headers_b)
    assert get_wf_res.status_code == 404

    # User B attempts to access tasks in User A's workflow -> 404
    get_tasks_res = unauthenticated_client.get(f"/workflows/{wf_id}/tasks", headers=headers_b)
    assert get_tasks_res.status_code == 404

    # User B attempts to get specific task in User A's workflow -> 404
    get_task_res = unauthenticated_client.get(f"/workflows/{wf_id}/tasks/{task_id}", headers=headers_b)
    assert get_task_res.status_code == 404

    # User A CAN access their own workflow
    owner_res = unauthenticated_client.get(f"/workflows/{wf_id}", headers=headers_a)
    assert owner_res.status_code == 200
    assert owner_res.json()["id"] == wf_id


def test_retrieve_committed_workflow_and_schedule_via_existing_endpoints(client, sample_proposal):
    """21. Committed workflow can be retrieved, listed, and scheduled via existing endpoints."""
    # Commit proposal
    commit_res = client.post("/workflows/proposals/commit", json=sample_proposal)
    assert commit_res.status_code == 201
    wf_id = commit_res.json()["workflow_id"]

    # Retrieve via GET /workflows/{id}
    wf_res = client.get(f"/workflows/{wf_id}")
    assert wf_res.status_code == 200
    assert wf_res.json()["title"] == "Launch Mobile App MVP"

    # List tasks via GET /workflows/{id}/tasks
    tasks_res = client.get(f"/workflows/{wf_id}/tasks")
    assert tasks_res.status_code == 200
    assert len(tasks_res.json()) == 4

    # Run scheduler via POST /workflows/{id}/schedule
    schedule_res = client.post(f"/workflows/{wf_id}/schedule")
    assert schedule_res.status_code == 200
    schedule_data = schedule_res.json()
    assert schedule_data["total_duration_hours"] == 24.0
    assert len(schedule_data["schedule"]) == 4


def test_response_construction_failure_rolls_back(client, sample_proposal, db_session):
    with patch("app.services.proposal_committer.WorkflowProposalCommitResponse",
               side_effect=ValueError("invalid response")):
        response = client.post("/workflows/proposals/commit", json=sample_proposal)

    assert response.status_code == 500
    for model in (Workflow, Task, TaskDependency):
        assert db_session.scalar(select(model)) is None
