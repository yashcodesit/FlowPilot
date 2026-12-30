from collections import defaultdict
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.config import RATE_LIMIT_COMMIT
from app.core.rate_limiter import limiter
from app.db.session import get_db
from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.services.daily_plan import daily_tasks
from app.models.user import User
from app.models.workflow import Workflow
from app.schemas.proposal import (
    WorkflowProposalCommitRequest,
    WorkflowProposalCommitResponse,
)
from app.schemas.workflow import WorkflowCreate, WorkflowResponse, WorkflowSummaryPage, WorkflowUpdate
from app.services.proposal_committer import (
    ProposalCommitError,
    commit_workflow_proposal,
)
from app.services.proposal_validator import ProposalValidationError

router = APIRouter(prefix="/workflows", tags=["Workflows"])


@router.post(
    "/proposals/commit",
    response_model=WorkflowProposalCommitResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Approve and commit workflow proposal",
    description=(
        "Validate and atomically persist an AI-generated workflow proposal to the database. "
        "Creates the workflow, all tasks, and dependencies in a single transaction. "
        "Ownership is derived from the authenticated user and cannot be spoofed."
    ),
)
@limiter.limit(RATE_LIMIT_COMMIT)
def commit_proposal(
    request: Request,
    commit_request: WorkflowProposalCommitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkflowProposalCommitResponse:
    try:
        return commit_workflow_proposal(db=db, proposal=commit_request.proposal, user=current_user)
    except ProposalValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except ProposalCommitError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc


@router.post(
    "",
    response_model=WorkflowResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create workflow",
    description="Create a new workflow owned by the authenticated user.",
)
def create_workflow(
    workflow_data: WorkflowCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if workflow_data.schedule_settings.deferred_tasks:
        raise HTTPException(status_code=422, detail="New workflows have no tasks to set aside.")
    try:
        workflow = Workflow(
            title=workflow_data.title.strip(),
            schedule_settings=workflow_data.schedule_settings.model_dump(mode="json"),
            description=workflow_data.description,
            user_id=current_user.id,
        )

        if not workflow.title:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Workflow title cannot be empty.",
            )

        db.add(workflow)
        db.commit()
        db.refresh(workflow)

        return workflow

    except HTTPException:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not create workflow.",
        ) from exc


@router.get(
    "",
    response_model=list[WorkflowResponse],
    summary="List workflows",
    description="List all workflows owned by the authenticated user with optional pagination.",
)
def list_workflows(
    limit: int = Query(default=50, ge=1, le=100, description="Maximum number of workflows to return (1-100)"),
    offset: int = Query(default=0, ge=0, description="Number of workflows to skip"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    statement = (
        select(Workflow)
        .where(Workflow.user_id == current_user.id)
        .order_by(Workflow.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return db.scalars(statement).all()


@router.get("/daily")
def daily_dashboard(
    day: date,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned = (Workflow.user_id == current_user.id) & Workflow.status.in_(["active", "draft"])
    workflows = db.scalars(select(Workflow).where(owned)).all()
    grouped = defaultdict(list)
    for task in db.scalars(select(Task).join(Workflow).where(owned).order_by(Task.id)):
        grouped[task.workflow_id].append(task)
    prerequisites = defaultdict(list)
    for edge in db.scalars(select(TaskDependency).join(
        Task, Task.id == TaskDependency.task_id
    ).join(Workflow).where(owned)):
        prerequisites[edge.task_id].append(edge.depends_on_task_id)
    items = []
    unavailable = 0
    for workflow in workflows:
        try:
            items.extend(daily_tasks(workflow, grouped[workflow.id], prerequisites, day))
        except ValueError:
            unavailable += 1
    items.sort(key=lambda item: (item["due"], item["task_id"]))
    return {"items": items, "unavailable": unavailable}


@router.get("/summary", response_model=WorkflowSummaryPage)
def workflow_summary(
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    owned = Workflow.user_id == current_user.id
    total = db.scalar(select(func.count(Workflow.id)).where(owned))
    page = select(Workflow).where(owned).order_by(
        Workflow.created_at.desc(), Workflow.id.desc()
    ).limit(limit).offset(offset).subquery()
    rows = db.execute(
        select(page, func.count(Task.id).label("task_count"),
               func.count(Task.id).filter(Task.status == "completed").label("completed_task_count"))
        .outerjoin(Task, Task.workflow_id == page.c.id)
        .group_by(*page.c)
        .order_by(page.c.created_at.desc(), page.c.id.desc())
    ).mappings().all()
    return {"total": total, "items": rows}


@router.get(
    "/{workflow_id}",
    response_model=WorkflowResponse,
    summary="Get workflow details",
    description="Retrieve details of a specific workflow owned by the authenticated user.",
)
def get_workflow(
    workflow_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = db.get(Workflow, workflow_id)
    if workflow is None or workflow.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow not found.",
        )
    return workflow


@router.patch(
    "/{workflow_id}",
    response_model=WorkflowResponse,
    summary="Update workflow",
    description="Partially update a workflow owned by the authenticated user.",
)
def update_workflow(
    workflow_id: int,
    workflow_data: WorkflowUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = db.get(Workflow, workflow_id)
    if workflow is None or workflow.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow not found.",
        )

    update_fields = workflow_data.model_dump(exclude_unset=True)

    if "schedule_settings" in update_fields:
        deferred = (workflow.schedule_settings or {}).get("deferred_tasks", [])
        requested = workflow_data.schedule_settings
        if deferred != (requested.deferred_tasks if requested else []):
            raise HTTPException(status_code=422, detail="Use the schedule endpoint to change optional tasks.")
    if workflow_data.schedule_settings is not None:
        update_fields["schedule_settings"] = {
            **(workflow.schedule_settings or {}), **workflow_data.schedule_settings.model_dump(mode="json")
        }

    if not update_fields:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No fields provided for update.",
        )

    for field, value in update_fields.items():
        setattr(workflow, field, value)

    try:
        db.commit()
        db.refresh(workflow)
        return workflow
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not update workflow.",
        ) from exc


@router.delete(
    "/{workflow_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete workflow",
    description=(
        "Permanently delete a workflow and all associated tasks and dependencies. "
        "This action is irreversible. Ownership is enforced."
    ),
)
def delete_workflow(
    workflow_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    workflow = db.get(Workflow, workflow_id)
    if workflow is None or workflow.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workflow not found.",
        )

    try:
        db.delete(workflow)
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not delete workflow.",
        ) from exc
