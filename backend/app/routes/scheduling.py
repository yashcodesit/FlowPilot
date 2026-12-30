from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_user_workflow
from app.db.session import get_db
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.schemas.scheduling import ScheduleSettings
from app.services.scheduler import calculate_schedule

router = APIRouter(
    prefix="/workflows",
    tags=["Scheduling"],
)


@router.post(
    "/{workflow_id}/schedule",
    summary="Schedule workflow",
    description="Calculate an earliest-start schedule for a workflow owned by the authenticated user.",
)
def schedule_workflow(
    workflow_id: int,
    settings: ScheduleSettings | None = None,
    apply: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user, for_update=apply)

    tasks = db.scalars(
        select(Task)
        .where(Task.workflow_id == workflow.id)
        .order_by(Task.id)
    ).all()

    task_ids = [task.id for task in tasks]

    dependencies = []

    if task_ids:
        dependencies = db.scalars(
            select(TaskDependency).where(
                TaskDependency.task_id.in_(task_ids)
            )
        ).all()

    prerequisites_by_task = {
        task.id: [] for task in tasks
    }

    for dependency in dependencies:
        prerequisites_by_task[dependency.task_id].append(
            dependency.depends_on_task_id
        )

    scheduler_input = [
        {
            "id": task.id,
            "title": task.title,
            "estimated_hours": task.estimated_hours,
            "depends_on": prerequisites_by_task[task.id],
        }
        for task in tasks
    ]

    try:
        if settings is None:
            settings = ScheduleSettings.model_validate(
                workflow.schedule_settings or {"start_date": workflow.created_at.date()}
            )
        deferred = set(settings.deferred_tasks)
        if not deferred.issubset(map(str, task_ids)):
            raise ValueError("Only tasks in this workflow can be set aside.")
        added = deferred.difference((workflow.schedule_settings or {}).get("deferred_tasks", []))
        if any(str(task.id) in added and task.status == "completed" for task in tasks):
            raise ValueError("Completed work cannot be set aside.")
        if deferred and any(
            str(task.id) not in deferred and deferred.intersection(map(str, prerequisites_by_task[task.id]))
            for task in tasks
        ):
            raise ValueError("A scheduled task still needs one of the selected tasks.")
        result = calculate_schedule(scheduler_input, settings)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    title = workflow.title
    if apply:
        workflow.schedule_settings = settings.model_dump(mode="json")
        db.commit()

    return {
        "workflow_id": workflow_id,
        "workflow_title": title,
        **result,
    }
