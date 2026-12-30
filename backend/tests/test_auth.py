"""Tests for Phase 1 Authentication and Authorization.

Covers:
1. Successful registration.
2. Duplicate email registration (HTTP 409).
3. Invalid registration inputs (short password, invalid email).
4. Successful login (returns JWT token and bearer type).
5. Incorrect password (HTTP 401 with generic error).
6. Missing authentication token on protected routes (HTTP 401).
7. Invalid token (HTTP 401).
8. Expired token (HTTP 401).
9. Access to a workflow owned by the authenticated user.
10. Attempted access to another user's workflow (HTTP 404 - IDOR prevention).
11. Attempted modification of another user's workflow (HTTP 404).
12. Task access across user boundaries (HTTP 404).
13. Dependency operations across user boundaries (HTTP 404).
14. Workflow listing returns only the authenticated user's records.
15. Scheduling on another user's workflow is rejected (HTTP 404).
16. AI generation requires authentication.
17. No password hashes appear in any API response.
18. Legacy unowned workflow cannot be accessed by arbitrary authenticated users.
"""

from datetime import timedelta
import pytest
from app.core.security import create_access_token
from app.models.task import Task
from app.models.workflow import Workflow


def test_registration_success(unauthenticated_client):
    """1. Successful user registration returns 201 and user info without password hash."""
    payload = {
        "email": "NewUser@Example.COM",
        "password": "SecurePassword123!",
    }
    response = unauthenticated_client.post("/auth/register", json=payload)
    assert response.status_code == 201
    data = response.json()
    assert data["email"] == "newuser@example.com"
    assert "id" in data
    assert data["is_active"] is True
    assert "created_at" in data
    assert "password" not in data
    assert "hashed_password" not in data


def test_registration_duplicate_email(unauthenticated_client, sample_user):
    """2. Duplicate email registration is rejected with HTTP 409 Conflict."""
    payload = {
        "email": sample_user.email.upper(),  # test case insensitivity
        "password": "AnotherPassword123!",
    }
    response = unauthenticated_client.post("/auth/register", json=payload)
    assert response.status_code == 409
    assert response.json()["detail"] == "A user with this email address is already registered."


def test_registration_invalid_inputs(unauthenticated_client):
    """3. Invalid registration inputs fail with 422 Unprocessable Content."""
    # Password too short (< 8 chars)
    res_short_pw = unauthenticated_client.post(
        "/auth/register",
        json={"email": "short@example.com", "password": "short"},
    )
    assert res_short_pw.status_code == 422

    # Invalid email format
    res_bad_email = unauthenticated_client.post(
        "/auth/register",
        json={"email": "not-an-email", "password": "SecurePassword123!"},
    )
    assert res_bad_email.status_code == 422

    # Empty payload
    res_empty = unauthenticated_client.post("/auth/register", json={})
    assert res_empty.status_code == 422


def test_login_success(unauthenticated_client, sample_user):
    """4. Successful login returns access token and bearer type."""
    payload = {
        "email": sample_user.email,
        "password": "password123",
    }
    response = unauthenticated_client.post("/auth/login", json=payload)
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert len(data["access_token"]) > 20
    assert set(data["user"]) == {"id", "email", "is_active", "created_at"}
    assert data["user"]["id"] == sample_user.id


def test_login_incorrect_password(unauthenticated_client, sample_user):
    """5. Incorrect password returns 401 with generic error (no account enumeration)."""
    payload = {
        "email": sample_user.email,
        "password": "WrongPassword999!",
    }
    response = unauthenticated_client.post("/auth/login", json=payload)
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid email or password."


def test_login_nonexistent_email(unauthenticated_client):
    """5b. Nonexistent email returns identical 401 error (prevents user enumeration)."""
    payload = {
        "email": "nobody@example.com",
        "password": "SomePassword123!",
    }
    response = unauthenticated_client.post("/auth/login", json=payload)
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid email or password."


def test_missing_authentication_token(unauthenticated_client):
    """6. Protected endpoints reject requests with missing token (HTTP 401)."""
    routes = [
        ("GET", "/workflows"),
        ("POST", "/workflows"),
        ("GET", "/auth/me"),
        ("POST", "/workflows/generate"),
    ]
    for method, path in routes:
        if method == "GET":
            res = unauthenticated_client.get(path)
        else:
            res = unauthenticated_client.post(path, json={})
        assert res.status_code == 401, f"Expected 401 for {method} {path}, got {res.status_code}"


def test_invalid_token(unauthenticated_client):
    """7. Requests with an invalid token are rejected with HTTP 401."""
    headers = {"Authorization": "Bearer not-a-valid-jwt-token"}
    response = unauthenticated_client.get("/workflows", headers=headers)
    assert response.status_code == 401
    assert response.json()["detail"] == "Could not validate credentials."


def test_expired_token(unauthenticated_client, sample_user):
    """8. Expired tokens are rejected with HTTP 401."""
    expired_token = create_access_token(
        subject=str(sample_user.id),
        expires_delta=timedelta(minutes=-10),
    )
    headers = {"Authorization": f"Bearer {expired_token}"}
    response = unauthenticated_client.get("/workflows", headers=headers)
    assert response.status_code == 401
    assert response.json()["detail"] == "Token has expired."


def test_get_current_user_me(client, sample_user):
    """Verify /auth/me returns the current authenticated user's profile."""
    response = client.get("/auth/me")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == sample_user.id
    assert data["email"] == sample_user.email
    assert "hashed_password" not in data


def test_access_own_workflow(client, sample_workflow):
    """9. Authenticated user can access their own workflow."""
    response = client.get(f"/workflows/{sample_workflow.id}")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == sample_workflow.id
    assert data["title"] == sample_workflow.title
    assert data["user_id"] == sample_workflow.user_id


def test_attempted_access_to_other_users_workflow(
    unauthenticated_client, other_user, sample_workflow
):
    """10. Attempted access to another user's workflow returns 404 (IDOR prevention)."""
    # Authenticate as other_user
    other_token = create_access_token({"sub": str(other_user.id)})
    headers = {"Authorization": f"Bearer {other_token}"}

    # other_user tries to get sample_workflow (owned by sample_user)
    response = unauthenticated_client.get(
        f"/workflows/{sample_workflow.id}",
        headers=headers,
    )
    assert response.status_code == 404
    assert response.json()["detail"] == "Workflow not found."


def test_attempted_modification_of_other_users_workflow(
    unauthenticated_client, other_user, sample_workflow
):
    """11. Attempted modification of another user's workflow returns 404."""
    other_token = create_access_token({"sub": str(other_user.id)})
    headers = {"Authorization": f"Bearer {other_token}"}

    # Attempt to add task to sample_workflow
    task_res = unauthenticated_client.post(
        f"/workflows/{sample_workflow.id}/tasks",
        headers=headers,
        json={"title": "Hacked Task", "priority": "high", "estimated_hours": 1.0},
    )
    assert task_res.status_code == 404
    assert task_res.json()["detail"] == "Workflow not found."


def test_task_access_across_user_boundaries(
    unauthenticated_client, other_user, sample_workflow, sample_task
):
    """12. All task endpoints block cross-user operations with 404."""
    other_token = create_access_token({"sub": str(other_user.id)})
    headers = {"Authorization": f"Bearer {other_token}"}

    # List tasks in another user's workflow
    res_list = unauthenticated_client.get(
        f"/workflows/{sample_workflow.id}/tasks",
        headers=headers,
    )
    assert res_list.status_code == 404

    # Get specific task
    res_get = unauthenticated_client.get(
        f"/workflows/{sample_workflow.id}/tasks/{sample_task.id}",
        headers=headers,
    )
    assert res_get.status_code == 404

    # Update task status
    res_status = unauthenticated_client.patch(
        f"/workflows/{sample_workflow.id}/tasks/{sample_task.id}/status",
        headers=headers,
        json={"status": "completed"},
    )
    assert res_status.status_code == 404

    # Update task details
    res_update = unauthenticated_client.patch(
        f"/workflows/{sample_workflow.id}/tasks/{sample_task.id}",
        headers=headers,
        json={"title": "Unauthorized Update"},
    )
    assert res_update.status_code == 404


def test_dependency_operations_across_user_boundaries(
    unauthenticated_client, other_user, sample_workflow, sample_task, db_session
):
    """13. Dependency operations across user boundaries are blocked with 404."""
    other_token = create_access_token({"sub": str(other_user.id)})
    headers = {"Authorization": f"Bearer {other_token}"}

    second_task = Task(
        workflow_id=sample_workflow.id,
        title="Second Task",
        priority="low",
        status="pending",
        estimated_hours=2.0,
    )
    db_session.add(second_task)
    db_session.commit()
    db_session.refresh(second_task)

    # Attempt to create dependency on sample_user's workflow
    dep_res = unauthenticated_client.post(
        f"/workflows/{sample_workflow.id}/dependencies",
        headers=headers,
        json={"task_id": second_task.id, "depends_on_task_id": sample_task.id},
    )
    assert dep_res.status_code == 404

    # Attempt to list dependencies
    list_res = unauthenticated_client.get(
        f"/workflows/{sample_workflow.id}/dependencies",
        headers=headers,
    )
    assert list_res.status_code == 404


def test_workflow_listing_isolation(
    unauthenticated_client, sample_user, other_user, sample_workflow, db_session
):
    """14. Workflow listing returns only the authenticated user's records."""
    # Create workflow for other_user
    other_wf = Workflow(
        title="Other User Workflow",
        description="Private to other user",
        status="active",
        user_id=other_user.id,
    )
    # Also create a legacy workflow with no owner (user_id=None)
    legacy_wf = Workflow(
        title="Legacy Unowned Workflow",
        status="active",
        user_id=None,
    )
    db_session.add_all([other_wf, legacy_wf])
    db_session.commit()

    # Query as sample_user
    sample_token = create_access_token({"sub": str(sample_user.id)})
    res_sample = unauthenticated_client.get(
        "/workflows",
        headers={"Authorization": f"Bearer {sample_token}"},
    )
    assert res_sample.status_code == 200
    sample_items = res_sample.json()
    sample_ids = [w["id"] for w in sample_items]
    assert sample_workflow.id in sample_ids
    assert other_wf.id not in sample_ids
    assert legacy_wf.id not in sample_ids

    # Query as other_user
    other_token = create_access_token({"sub": str(other_user.id)})
    res_other = unauthenticated_client.get(
        "/workflows",
        headers={"Authorization": f"Bearer {other_token}"},
    )
    assert res_other.status_code == 200
    other_items = res_other.json()
    other_ids = [w["id"] for w in other_items]
    assert other_wf.id in other_ids
    assert sample_workflow.id not in other_ids
    assert legacy_wf.id not in other_ids


def test_scheduling_across_user_boundaries(
    unauthenticated_client, other_user, sample_workflow
):
    """15. Scheduling on another user's workflow is rejected with 404."""
    other_token = create_access_token({"sub": str(other_user.id)})
    headers = {"Authorization": f"Bearer {other_token}"}

    response = unauthenticated_client.post(
        f"/workflows/{sample_workflow.id}/schedule",
        headers=headers,
    )
    assert response.status_code == 404
    assert response.json()["detail"] == "Workflow not found."


def test_ai_generation_requires_auth(unauthenticated_client):
    """16. AI generation endpoint rejects unauthenticated callers."""
    response = unauthenticated_client.post(
        "/workflows/generate",
        json={"prompt": "Build an e-commerce platform"},
    )
    assert response.status_code == 401


def test_no_password_hashes_leaked(client, unauthenticated_client):
    """17. Verify password hashes never appear in any response payload."""
    # 1. Register endpoint
    reg_res = unauthenticated_client.post(
        "/auth/register",
        json={"email": "leaktest@example.com", "password": "SafePassword123!"},
    )
    assert "hashed_password" not in reg_res.text
    assert "argon2" not in reg_res.text

    # 2. Login endpoint
    login_res = unauthenticated_client.post(
        "/auth/login",
        json={"email": "leaktest@example.com", "password": "SafePassword123!"},
    )
    assert "hashed_password" not in login_res.text
    assert "argon2" not in login_res.text

    # 3. Auth me endpoint
    me_res = client.get("/auth/me")
    assert "hashed_password" not in me_res.text
    assert "argon2" not in me_res.text

    # 4. Workflows endpoint
    wf_res = client.get("/workflows")
    assert "hashed_password" not in wf_res.text
    assert "argon2" not in wf_res.text


def test_legacy_unowned_workflow_access(client, db_session):
    """18. Legacy workflows (user_id=None) cannot be accessed by arbitrary authenticated users."""
    legacy_wf = Workflow(
        title="Pre-auth legacy workflow",
        status="draft",
        user_id=None,
    )
    db_session.add(legacy_wf)
    db_session.commit()
    db_session.refresh(legacy_wf)

    # An authenticated user should receive 404 (safe rejection without inventing ownership)
    res = client.get(f"/workflows/{legacy_wf.id}")
    assert res.status_code == 404
    assert res.json()["detail"] == "Workflow not found."


def test_registration_validation_omits_submitted_input(unauthenticated_client):
    for body in ({"email": "user@example.com", "password": "marker"}, [{"password": "marker"}]):
        response = unauthenticated_client.post("/auth/register", json=body)
        assert response.status_code == 422
        assert "marker" not in response.text
        errors = response.json()["detail"]
        assert errors and all(set(error) == {"loc", "msg", "type"} for error in errors)


def test_delete_own_account(unauthenticated_client, db_session, sample_user, other_user, sample_workflow, sample_task):
    from app.models.task_dependency import TaskDependency
    from app.models.user import User

    client = unauthenticated_client
    headers = {"Authorization": f"Bearer {create_access_token(subject=sample_user.id)}"}
    second = Task(workflow_id=sample_workflow.id, title="Follow up")
    unrelated = Workflow(user_id=other_user.id, title="Keep this")
    db_session.add_all([second, unrelated])
    db_session.flush()
    db_session.add(TaskDependency(task_id=second.id, depends_on_task_id=sample_task.id))
    db_session.commit()
    body = {"password": "password123"}
    assert client.request("DELETE", "/auth/me", json=body).status_code == 401
    assert client.request("DELETE", "/auth/me", headers=headers, json={"password": "wrong"}).status_code == 403
    assert client.get("/auth/me", headers=headers).status_code == 200
    assert client.request("DELETE", "/auth/me", headers=headers, json=body).status_code == 204
    assert client.get("/auth/me", headers=headers).status_code == 401
    assert db_session.query(User).one().id == other_user.id
    assert db_session.query(Workflow).one().id == unrelated.id
    assert db_session.query(Task).count() == 0
    assert db_session.query(TaskDependency).count() == 0
