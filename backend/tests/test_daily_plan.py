from app.models.workflow import Workflow
from app.models.task import Task


def project(client, title="Release"):
    data = client.post("/workflows/proposals/commit", json={"proposal": {
        "title": title,
        "schedule_settings": {"start_date": "2026-01-05", "hours_per_day": 2, "deadline": "2026-01-06"},
        "tasks": [
            {"ref": "A", "title": "Draft", "estimated_hours": 2},
            {"ref": "B", "title": "Publish", "estimated_hours": 2, "depends_on": ["A"]},
        ],
    }}).json()
    return f"/workflows/{data['workflow_id']}", data["tasks"][0]["id"], data["tasks"][1]["id"]


def test_progress_replans_and_preserves_estimates(client):
    path, first, last = project(client)
    def mark(key, status, day="2026-01-05"):
        response = client.patch(f"{path}/tasks/{key}/status", json={"status": status, "day": day})
        assert response.status_code == 200
        return client.post(path + "/schedule").json()

    assert client.post(path + "/schedule").json()["fits"]
    late = mark(first, "late")
    assert late["finish_date"] == "2026-01-07" and not late["fits"]
    assert late["schedule"][1]["start_date"] == "2026-01-07"
    assert mark(first, "late") == late
    assert client.get(f"{path}/tasks/{first}").json()["estimated_hours"] == 2
    blocked = mark(first, "blocked")
    assert blocked["paused_task_ids"] == [first, last]
    assert blocked["finish_date"] is None and blocked["fits"] is None
    assert mark(first, "pending")["finish_date"] == "2026-01-06"
    done = mark(first, "completed", "2026-01-09")
    assert done["total_work_hours"] == 2
    assert done["schedule"][0]["start_date"] == "2026-01-09"
    assert mark(last, "completed", "2026-01-09")["schedule"] == []


def test_blockers_leave_independent_work_available(client):
    path, first, last = project(client)
    client.post(path + "/tasks", json={"title": "Independent", "estimated_hours": 2})
    client.patch(f"{path}/tasks/{first}/status", json={"status": "blocked", "day": "2026-01-05"})
    plan = client.post(path + "/schedule").json()
    assert [row["title"] for row in plan["schedule"]] == ["Independent"]
    assert plan["paused_task_ids"] == [first, last]
    assert client.get("/workflows/daily?day=2026-01-05").json()["items"][0]["title"] == "Independent"


def test_daily_across_projects_is_private_and_keeps_overdue_work(client, db_session, other_user):
    path, first, last = project(client)
    other, a, b = project(client, "Second")
    private = Workflow(title="Private", user_id=other_user.id, schedule_settings={"start_date": "2026-01-06"})
    db_session.add(private)
    db_session.flush()
    db_session.add(Task(workflow_id=private.id, title="Private", estimated_hours=1))
    db_session.commit()
    client.patch(f"{other}/tasks/{a}/status", json={"status": "completed", "day": "2026-01-06"})
    client.patch(f"{path}/tasks/{first}/status", json={"status": "late", "day": "2026-01-06"})
    items = client.get("/workflows/daily?day=2026-01-06").json()["items"]
    assert [(row["task_id"], row["overdue"]) for row in items] == [(first, True), (b, False)]
    assert client.get("/workflows/daily?day=2026-01-04").json()["items"] == []
    client.patch(other, json={"status": "archived"})
    assert [row["task_id"] for row in client.get("/workflows/daily?day=2026-01-06").json()["items"]] == [first]


def test_daily_excludes_deferred_tasks(client):
    path, first, last = project(client)
    client.post(path + "/schedule?apply=true", json={"start_date": "2026-01-05", "deferred_tasks": [str(last)]})
    items = client.get("/workflows/daily?day=2026-01-07").json()["items"]
    assert [row["task_id"] for row in items] == [first]


def test_completed_task_without_hours_does_not_hide_todays_work(client):
    path, first, last = project(client)
    client.patch(f"{path}/tasks/{first}", json={"estimated_hours": None})
    client.patch(f"{path}/tasks/{first}/status", json={"status": "completed", "day": "2026-01-06"})
    daily = client.get("/workflows/daily?day=2026-01-06").json()
    assert daily["unavailable"] == 0
    assert [item["task_id"] for item in daily["items"]] == [last]
