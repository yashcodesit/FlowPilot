import math
from datetime import date, timedelta
from decimal import Decimal
from heapq import heapify, heappop, heappush

import networkx as nx


from app.schemas.scheduling import ScheduleSettings


class ScheduleRangeError(ValueError):
    """The requested schedule extends beyond the calendar's supported range."""


def work_date(settings: ScheduleSettings, index: int) -> date:
    # Workday offsets repeat every seven days, including when day zero is a weekend.
    offsets = [i for i in range(7) if (settings.start_date.weekday() + i) % 7 in settings.working_days]
    weeks, day = divmod(index, len(offsets))
    try:
        return settings.start_date + timedelta(days=weeks * 7 + offsets[day])
    except OverflowError as exc:
        raise ScheduleRangeError("Schedule exceeds the supported calendar range.") from exc


def calculate_schedule(tasks: list[dict], settings: ScheduleSettings | None = None) -> dict:
    """
    Calculate an earliest-start schedule for a workflow.

    Each task must contain:
        id: int
        title: str
        estimated_hours: float

    Optional:
        depends_on: list[int]

    Dependencies refer to prerequisite task IDs.
    """

    settings = settings or ScheduleSettings()
    deferred = set(settings.deferred_tasks)
    if deferred:
        tasks = [task for task in tasks if str(task.get("ref", task["id"])) not in deferred]
        if not tasks:
            raise ValueError("Keep at least one task in the schedule.")
    task_by_id = {task["id"]: task for task in tasks}

    if len(task_by_id) != len(tasks):
        raise ValueError("Task IDs must be unique.")

    graph = nx.DiGraph()
    graph.add_nodes_from(task_by_id)

    for task in tasks:
        duration = task.get("estimated_hours")

        if (
            duration is None
            or not isinstance(duration, (int, float))
            or not math.isfinite(duration)
            or duration < 0
        ):
            raise ValueError(
                f"Task {task['id']} must have a non-negative duration."
            )

        for prerequisite_id in task.get("depends_on", []):
            if prerequisite_id not in task_by_id:
                raise ValueError(
                    f"Task {task['id']} depends on unknown task "
                    f"{prerequisite_id}."
                )

            if prerequisite_id == task["id"]:
                raise ValueError(
                    f"Task {task['id']} cannot depend on itself."
                )

            # The prerequisite must execute before this task.
            graph.add_edge(prerequisite_id, task["id"])

    if not nx.is_directed_acyclic_graph(graph):
        raise ValueError(
            "Cannot schedule this workflow because its dependencies "
            "contain a cycle."
        )

    # Decimal hours keep fractional estimates on the correct side of midnight.
    hours = {key: Decimal(str(task["estimated_hours"])) for key, task in task_by_id.items()}
    daily = Decimal(str(settings.hours_per_day))
    order = list(nx.topological_sort(graph))
    remaining = {}
    for key in reversed(order):
        remaining[key] = hours[key] + max((remaining[n] for n in graph.successors(key)), default=0)

    # Release successors only when all prerequisites finish. At a simultaneous
    # completion, release every worker before choosing the longest ready chain.
    incoming = dict(graph.in_degree())
    ready = [(-remaining[key], key) for key in order if incoming[key] == 0]
    heapify(ready)
    free = list(range(1, min(settings.team_size, len(tasks)) + 1))
    running = []
    previous = {}
    constrained = graph.copy()
    allocations = {}
    now = Decimal(0)
    while ready or running:
        while free and ready:
            _, key = heappop(ready)
            worker = heappop(free)
            if worker in previous:
                constrained.add_edge(previous[worker], key)
            previous[worker] = key
            end = now + hours[key]
            allocations[key] = (worker, now, end)
            heappush(running, (end, worker, key))

        now = running[0][0]
        while running and running[0][0] == now:
            _, worker, key = heappop(running)
            heappush(free, worker)
            for child in graph.successors(key):
                incoming[child] -= 1
                if incoming[child] == 0:
                    heappush(ready, (-remaining[child], child))

    # Worker handoffs constrain slack too, but are not user-defined prerequisites.
    latest = {}
    for key in reversed(allocations):
        latest[key] = min((latest[n] for n in constrained.successors(key)), default=now) - hours[key]

    schedule = []
    for key, (worker, start, end) in allocations.items():
        slack = latest[key] - start
        first = math.floor(start / daily)
        last = max(first, math.ceil(end / daily) - 1)
        schedule.append({
            "task_id": key,
            "title": task_by_id[key]["title"],
            "depends_on": list(graph.predecessors(key)),
            "estimated_hours": float(hours[key]),
            "earliest_start_hour": float(start),
            "earliest_finish_hour": float(end),
            "worker": worker,
            "start_date": work_date(settings, first),
            "finish_date": work_date(settings, last),
            "slack_hours": float(slack),
            "is_critical": slack == 0,
        })

    days = math.ceil(now / daily)
    finish = work_date(settings, days - 1) if days else None
    fits = None if settings.deadline is None else (finish is None or finish <= settings.deadline)
    warning = None
    if fits is False:
        warning = (
            f"Estimated schedule exceeds available planning time. "
            f"Expected finish {finish}, deadline {settings.deadline}."
        )
    return {
        "schedule": schedule,
        "schedule_settings": settings,
        "total_duration_hours": float(now),
        "total_work_hours": float(sum(hours.values())),
        "working_days_required": days,
        "finish_date": finish,
        "fits": fits,
        "deadline_warning": warning,
    }
