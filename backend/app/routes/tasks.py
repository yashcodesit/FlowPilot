from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_user_workflow
from app.core.config import MAX_TASKS_PER_WORKFLOW
from app.db.session import get_db
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.services.daily_plan import record_progress
from app.schemas.task import (
    TaskCreate,
    TaskResponse,
    TaskStatusUpdate,
    TaskUpdate,
    TaskWithDependencies,
)

router = APIRouter(
    prefix="/workflows/{workflow_id}/tasks",
    tags=["Tasks"],
)


@router.post(
    "",
    response_model=TaskResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create task",
    description="Create a new task within a workflow owned by the authenticated user.",
)
def create_task(
    workflow_id: int,
    task_data: TaskCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user, for_update=True)

    current_count = db.scalar(
        select(func.count(Task.id)).where(Task.workflow_id == workflow.id)
    ) or 0
    if current_count >= MAX_TASKS_PER_WORKFLOW:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Workflow has reached the maximum allowed limit of {MAX_TASKS_PER_WORKFLOW} tasks.",
        )

    task = Task(
        workflow_id=workflow.id,
        title=task_data.title,
        description=task_data.description,
        done_when=task_data.done_when,
        priority=task_data.priority,
        estimated_hours=task_data.estimated_hours,
    )

    try:
        db.add(task)
        db.commit()
        db.refresh(task)
        return task
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not create task.",
        ) from exc


@router.get(
    "",
    response_model=list[TaskResponse],
    summary="List tasks",
    description="List all tasks belonging to a workflow owned by the authenticated user with optional pagination.",
)
def list_tasks(
    workflow_id: int,
    limit: int = Query(default=100, ge=1, le=200, description="Maximum number of tasks to return (1-200)"),
    offset: int = Query(default=0, ge=0, description="Number of tasks to skip"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user)

    statement = (
        select(Task)
        .where(Task.workflow_id == workflow.id)
        .order_by(Task.created_at.asc())
        .limit(limit)
        .offset(offset)
    )

    return db.scalars(statement).all()


@router.get("/with-dependencies", response_model=list[TaskWithDependencies])
def list_tasks_with_dependencies(
    workflow_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user)
    tasks = db.scalars(select(Task).where(Task.workflow_id == workflow.id)
                       .order_by(Task.created_at, Task.id)).all()
    edges = db.execute(
        select(TaskDependency.task_id, TaskDependency.depends_on_task_id)
        .join(Task, Task.id == TaskDependency.task_id)
        .where(Task.workflow_id == workflow.id)
        .order_by(TaskDependency.id)
    )
    prerequisites = {}
    for task_id, prerequisite in edges:
        prerequisites.setdefault(task_id, []).append(prerequisite)
    return [dict(TaskResponse.model_validate(task).model_dump(),
                 depends_on=prerequisites.get(task.id, [])) for task in tasks]


@router.get(
    "/{task_id}",
    response_model=TaskResponse,
    summary="Get task details",
    description="Retrieve details of a specific task within a workflow owned by the authenticated user.",
)
def get_task(
    workflow_id: int,
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user)

    task = db.get(Task, task_id)

    if task is None or task.workflow_id != workflow.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found in this workflow.",
        )

    return task


@router.patch(
    "/{task_id}",
    response_model=TaskResponse,
    summary="Update task",
    description="Partially update fields of an existing task within a workflow owned by the authenticated user.",
)
def update_task(
    workflow_id: int,
    task_id: int,
    task_data: TaskUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user, for_update=True)

    task = db.get(Task, task_id)

    if task is None or task.workflow_id != workflow.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found in this workflow.",
        )

    update_fields = task_data.model_dump(exclude_unset=True)
    if "status" in update_fields:
        record_progress(workflow, task, update_fields.pop("status"))

    for field, value in update_fields.items():
        setattr(task, field, value)

    try:
        db.commit()
        db.refresh(task)
        return task
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not update task.",
        ) from exc


@router.patch(
    "/{task_id}/status",
    response_model=TaskResponse,
    summary="Update task status",
    description="Update the status of an existing task within a workflow owned by the authenticated user.",
)
def update_task_status(
    workflow_id: int,
    task_id: int,
    status_data: TaskStatusUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user, for_update=True)

    task = db.get(Task, task_id)

    if task is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found.",
        )

    if task.workflow_id != workflow.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found in this workflow.",
        )

    record_progress(workflow, task, status_data.status, status_data.day)

    try:
        db.commit()
        db.refresh(task)
        return task
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not update task status.",
        ) from exc


@router.delete(
    "/{task_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete task",
    description="Permanently delete a task from a workflow owned by the authenticated user.",
)
def delete_task(
    workflow_id: int,
    task_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = get_user_workflow(db, workflow_id, current_user, for_update=True)

    task = db.get(Task, task_id)

    if task is None or task.workflow_id != workflow.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Task not found in this workflow.",
        )

    try:
        settings = workflow.schedule_settings or {}
        deferred = settings.get("deferred_tasks", [])
        if deferred:
            remaining = [ref for ref in deferred if ref != str(task_id)]
            count = db.scalar(select(func.count()).select_from(Task).where(Task.workflow_id == workflow.id))
            workflow.schedule_settings = {
                **settings, "deferred_tasks": remaining if count - 1 > len(remaining) else [],
            }
        db.delete(task)
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not delete task.",
        ) from exc
