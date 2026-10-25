from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.models.workflow import Workflow
from app.schemas.proposal import (
    WorkflowProposalCommitRequest,
    WorkflowProposalCommitResponse,
)
from app.schemas.workflow import WorkflowCreate, WorkflowResponse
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
def commit_proposal(
    request: WorkflowProposalCommitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> WorkflowProposalCommitResponse:
    try:
        return commit_workflow_proposal(db=db, proposal=request.proposal, user=current_user)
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
    try:
        workflow = Workflow(
            title=workflow_data.title.strip(),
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
    description="List all workflows owned by the authenticated user.",
)
def list_workflows(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    statement = (
        select(Workflow)
        .where(Workflow.user_id == current_user.id)
        .order_by(Workflow.created_at.desc())
    )
    return db.scalars(statement).all()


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