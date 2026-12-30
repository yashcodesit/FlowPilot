from datetime import date

import pytest

from app.schemas.scheduling import ScheduleSettings
from app.services.scheduler import calculate_schedule


def test_schedule_with_dependencies_and_parallel_tasks():
    tasks = [
        {
            "id": 1,
            "title": "Design database",
            "estimated_hours": 2,
            "depends_on": [],
        },
        {
            "id": 2,
            "title": "Build backend",
            "estimated_hours": 5,
            "depends_on": [1],
        },
        {
            "id": 3,
            "title": "Build frontend",
            "estimated_hours": 6,
            "depends_on": [1],
        },
        {
            "id": 4,
            "title": "Integrate application",
            "estimated_hours": 3,
            "depends_on": [2, 3],
        },
    ]

    result = calculate_schedule(tasks, ScheduleSettings(team_size=2))

    schedule = {
        item["task_id"]: item
        for item in result["schedule"]
    }

    assert schedule[1]["earliest_start_hour"] == 0
    assert schedule[1]["earliest_finish_hour"] == 2

    assert schedule[2]["earliest_start_hour"] == 2
    assert schedule[2]["earliest_finish_hour"] == 7

    assert schedule[3]["earliest_start_hour"] == 2
    assert schedule[3]["earliest_finish_hour"] == 8

    assert schedule[4]["earliest_start_hour"] == 8
    assert schedule[4]["earliest_finish_hour"] == 11

    assert result["total_duration_hours"] == 11


def test_scheduler_rejects_cycles():
    tasks = [
        {
            "id": 1,
            "title": "Task A",
            "estimated_hours": 2,
            "depends_on": [2],
        },
        {
            "id": 2,
            "title": "Task B",
            "estimated_hours": 3,
            "depends_on": [1],
        },
    ]

    with pytest.raises(ValueError, match="cycle"):
        calculate_schedule(tasks)


def test_scheduler_rejects_unknown_dependency():
    tasks = [
        {
            "id": 1,
            "title": "Task A",
            "estimated_hours": 2,
            "depends_on": [99],
        }
    ]

    with pytest.raises(ValueError, match="unknown task"):
        calculate_schedule(tasks)

def task(key, hours, *prerequisites):
    return {"id": key, "title": str(key), "estimated_hours": hours, "depends_on": list(prerequisites)}


def test_one_worker_needs_22_days_for_43_hours():
    settings = ScheduleSettings(
        team_size=1, hours_per_day=2, working_days=list(range(7)),
        start_date=date(2026, 6, 1), deadline=date(2026, 6, 14),
    )
    result = calculate_schedule([task(1, 15), task(2, 14), task(3, 14)], settings)
    assert result["working_days_required"] == 22
    assert result["finish_date"] == date(2026, 6, 22)
    assert result["total_work_hours"] == result["total_duration_hours"] == 43
    assert result["fits"] is False
    assert [row["earliest_start_hour"] for row in result["schedule"]] == [0, 15, 29]
    assert all(row["is_critical"] and row["worker"] == 1 for row in result["schedule"])


def test_longest_chain_wins_and_slack_includes_worker_order():
    # The short first task unlocks a chain longer than either standalone job.
    result = calculate_schedule(
        [task(1, 3), task(2, 2), task(3, 1), task(4, 6, 3)],
        ScheduleSettings(team_size=2),
    )
    rows = {row["task_id"]: row for row in result["schedule"]}
    assert rows[3]["earliest_start_hour"] == rows[1]["earliest_start_hour"] == 0
    assert rows[4]["earliest_start_hour"] == 1
    assert rows[2]["earliest_start_hour"] == 3
    assert rows[1]["worker"] == rows[2]["worker"] != rows[3]["worker"]
    assert rows[1]["slack_hours"] == rows[2]["slack_hours"] == 2
    assert {key for key, row in rows.items() if row["is_critical"]} == {3, 4}
    assert result["fits"] is None


def test_skips_nonworking_days_and_finishes_on_inclusive_deadline():
    settings = ScheduleSettings(
        hours_per_day=2, working_days=[0, 2, 4],
        start_date=date(2026, 6, 6), deadline=date(2026, 6, 12),
    )
    result = calculate_schedule([task(1, 4), task(2, 2, 1)], settings)
    first, second = result["schedule"]
    assert first["start_date"] == date(2026, 6, 8)
    assert first["finish_date"] == date(2026, 6, 10)
    assert second["start_date"] == second["finish_date"] == settings.deadline
    assert result["fits"] is True


def test_fractional_estimates_fit_exactly():
    result = calculate_schedule([task(1, 0.1), task(2, 0.2)], ScheduleSettings(hours_per_day=0.3))
    assert result["working_days_required"] == 1
    assert result["total_duration_hours"] == 0.3


@pytest.mark.parametrize("invalid", [
    {"team_size": 0}, {"hours_per_day": 0}, {"working_days": []},
    {"working_days": [7]}, {"working_days": [0, 0]},
    {"start_date": "2026-06-03", "deadline": "2026-06-02"},
])
def test_reject_invalid_calendar(invalid):
    with pytest.raises(ValueError):
        ScheduleSettings(**invalid)


def test_schedule_legacy_workflow_and_preview(client, sample_workflow, sample_task):
    url = f"/workflows/{sample_workflow.id}/schedule"
    saved = client.post(url).json()
    assert saved["schedule_settings"]["start_date"] == sample_workflow.created_at.date().isoformat()
    preview = client.post(url, json={"start_date": "2026-06-01", "hours_per_day": 1})
    assert preview.json()["working_days_required"] == 4
    assert client.post(url).json() == saved


def test_schedule_migration_round_trip():
    from importlib import import_module

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import create_engine, inspect

    migration = import_module("migrations.versions.02a64e819b31_workflow_schedule_settings")
    with create_engine("sqlite:///:memory:").begin() as connection:
        connection.exec_driver_sql("CREATE TABLE workflows (id INTEGER PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO workflows VALUES (42)")
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.exec_driver_sql("SELECT id, schedule_settings FROM workflows").one() == (42, None)
            migration.downgrade()
        assert [c["name"] for c in inspect(connection).get_columns("workflows")] == ["id"]
        assert connection.exec_driver_sql("SELECT id FROM workflows").scalar_one() == 42
