from collections import defaultdict, deque
from datetime import date
from decimal import Decimal

from app.schemas.scheduling import ScheduleSettings, today_utc
from app.services.scheduler import calculate_schedule


def record_progress(workflow, task, status, day=None):
    if task.status == status:
        return
    stored = workflow.schedule_settings or {"start_date": workflow.created_at.date().isoformat()}
    workflow.schedule_settings = {**stored, "_replanned_on": (day or today_utc()).isoformat()}
    task.status = status


def saved_plan(workflow, tasks, prerequisites, settings=None):
    """Replan remaining work from the last progress update, never from page load."""
    stored = workflow.schedule_settings or {"start_date": workflow.created_at.date()}
    settings = settings or ScheduleSettings.model_validate(stored)
    deferred = set(settings.deferred_tasks)
    active = {t.id: t for t in tasks if str(t.id) not in deferred}
    if deferred and (not active or len(tasks) - len(active) != len(deferred)):
        raise ValueError("Choose valid optional tasks and keep at least one scheduled task.")
    added = deferred.difference(stored.get("deferred_tasks", []))
    if any(str(t.id) in added and t.status == "completed" for t in tasks):
        raise ValueError("Completed work cannot be set aside.")

    children = defaultdict(list)
    for key in active:
        for parent in prerequisites[key]:
            if parent not in active:
                raise ValueError("A scheduled task still needs one of the selected tasks.")
            children[parent].append(key)

    done = {key for key, task in active.items() if task.status == "completed"}
    paused = {key for key, task in active.items() if task.status == "blocked"}
    queue = deque(paused)
    while queue:
        for child in children[queue.popleft()]:
            if child not in done and child not in paused:
                paused.add(child)
                queue.append(child)

    start = settings.start_date
    if "_replanned_on" in stored:
        start = max(start, date.fromisoformat(stored["_replanned_on"]))
    remaining = []
    for key, task in active.items():
        if key in done or key in paused:
            continue
        hours = task.estimated_hours
        if hours is not None and task.status == "late":
            hours = float(Decimal(str(hours)) + Decimal(str(settings.hours_per_day)))
        remaining.append({
            "id": key, "title": task.title, "estimated_hours": hours,
            "depends_on": [p for p in prerequisites[key] if p not in done],
        })
    calendar = settings.model_copy(update={"start_date": start, "deferred_tasks": []})
    result = calculate_schedule(remaining, calendar)
    result.update(schedule_settings=settings, paused_task_ids=sorted(paused), remaining_start=start)
    if paused:
        result.update(fits=None, finish_date=None, deadline_warning="Resolve blockers to estimate the finish.")
    return result


def daily_tasks(workflow, tasks, prerequisites, today: date):
    plan = saved_plan(workflow, tasks, prerequisites)
    calendar = plan["schedule_settings"]
    rows = {row["task_id"]: row for row in plan["schedule"]}
    # Preserve missed commitments even when a later update shifts remaining work.
    original = {}
    if (calendar.start_date < today and all(t.estimated_hours is not None for t in tasks)
            and ("_replanned_on" in (workflow.schedule_settings or {}) or plan["paused_task_ids"])):
        baseline = calculate_schedule([
            {"id": t.id, "title": t.title, "estimated_hours": t.estimated_hours,
             "depends_on": prerequisites[t.id]} for t in tasks
        ], calendar)
        original = {row["task_id"]: row["finish_date"] for row in baseline["schedule"]}

    for task in tasks:
        if task.status == "completed" or str(task.id) in calendar.deferred_tasks:
            continue
        row = rows.get(task.id)
        due = original.get(task.id)
        if row and (due is None or due >= today):
            due = row["finish_date"]
        if task.due_at:
            due = task.due_at.date()
        overdue = due is not None and due < today
        if not overdue and not (row and today.weekday() in calendar.working_days
                                and row["start_date"] <= today <= row["finish_date"]):
            continue
        yield {
            "workflow_id": workflow.id, "workflow_title": workflow.title,
            "task_id": task.id, "title": task.title, "due": due, "overdue": overdue,
            "paused": task.id in plan["paused_task_ids"],
        }
