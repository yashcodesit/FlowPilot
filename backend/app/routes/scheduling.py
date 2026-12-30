from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.db.session import get_db
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.models.workflow import Workflow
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
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = db.get(Workflow, workflow_id)

    if workflow is None or workflow.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow not found.",
        )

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
        result = calculate_schedule(scheduler_input, settings)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    return {
        "workflow_id": workflow.id,
        "workflow_title": workflow.title,
        **result,
    }