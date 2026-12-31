from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.core.auth import get_current_user
from app.core.config import RATE_LIMIT_GENERATE
from app.core.rate_limiter import limiter
from app.models.user import User
from app.schemas.generation import (
    ScheduledTaskItem,
    WorkflowProposal,
    WorkflowChatRequest,
    WorkflowChatResponse,
    WorkflowGenerateRequest,
    WorkflowGenerationResponse,
)
from app.schemas.scheduling import ScheduleSettings
from app.services.ai_generator import (
    AIServiceError,
    AIWorkflowProvider,
    get_ai_generator,
)
from app.services.proposal_validator import ProposalValidationError, validate_proposal
from app.services.scheduler import calculate_schedule

router = APIRouter(
    prefix="/workflows",
    tags=["AI Workflow Generation"],
)


@router.post(
    "/generate",
    response_model=WorkflowGenerationResponse,
    status_code=status.HTTP_200_OK,
    summary="Generate a workflow proposal with AI",
    description=(
        "Converts a user's natural-language goal and planning constraints into a structured, "
        "dependency-aware workflow proposal with an estimated earliest-start schedule. "
        "This endpoint generates a proposal for user review and does NOT persist it to the database."
    ),
)
@limiter.limit(RATE_LIMIT_GENERATE)
def generate_workflow(
    request: Request,
    payload: WorkflowGenerateRequest,
    ai_generator: AIWorkflowProvider = Depends(get_ai_generator),
    current_user: User = Depends(get_current_user),
) -> WorkflowGenerationResponse:
    # 1. Generate structured proposal via AI service
    try:
        raw_proposal = ai_generator.generate_proposal(payload)
    except AIServiceError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail=exc.message,
        ) from exc

    raw_proposal.schedule_settings = ScheduleSettings.model_validate(payload.model_dump(exclude={"deferred_tasks"}))
    return preview_proposal(raw_proposal)


@router.post("/proposals/preview", dependencies=[Depends(get_current_user)])
def preview_proposal(raw_proposal: WorkflowProposal) -> WorkflowGenerationResponse:
    # 2. Validate structural and relational integrity of proposal
    try:
        validated_proposal = validate_proposal(raw_proposal)
    except ProposalValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    # 3. Prepare input for topological scheduling engine
    ref_to_id = {task.ref: idx + 1 for idx, task in enumerate(validated_proposal.tasks)}
    id_to_ref = {idx + 1: task.ref for idx, task in enumerate(validated_proposal.tasks)}

    scheduler_input = [
        {
            "id": ref_to_id[t.ref],
            "ref": t.ref,
            "title": t.title,
            "estimated_hours": t.estimated_hours,
            "depends_on": [ref_to_id[dep] for dep in t.depends_on],
        }
        for t in validated_proposal.tasks
    ]

    try:
        settings = validated_proposal.schedule_settings
        schedule_result = calculate_schedule(scheduler_input, settings)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Scheduling error: {str(exc)}",
        ) from exc

    # 4. Map schedule items back to task references
    scheduled_items: list[ScheduledTaskItem] = []
    for item in schedule_result.pop("schedule"):
        tid = item.pop("task_id")
        ref = id_to_ref[tid]
        scheduled_items.append(
            ScheduledTaskItem(
                task_ref=ref,
                temporary_id=tid,
                depends_on=[id_to_ref[pid] for pid in item.pop("depends_on")],
                **item,
            )
        )

    return WorkflowGenerationResponse(
        proposal=validated_proposal,
        schedule=scheduled_items,
        **schedule_result,
        is_persisted=False,
    )


@router.post("/sample", response_model=WorkflowGenerationResponse)
@limiter.limit("30/minute")
def preview_sample(request: Request, proposal: WorkflowProposal):
    """Stateless guest scheduling. No database or provider access."""
    if len(proposal.tasks) > 6:
        raise HTTPException(422, "Sample plans support up to six tasks.")
    return preview_proposal(proposal)


@router.post("/chat", response_model=WorkflowChatResponse)
@limiter.limit(RATE_LIMIT_GENERATE)
def chat_about_workflow(
    request: Request,
    payload: WorkflowChatRequest,
    ai_generator: AIWorkflowProvider = Depends(get_ai_generator),
    current_user: User = Depends(get_current_user),
) -> WorkflowChatResponse:
    try:
        return WorkflowChatResponse(answer=ai_generator.answer_question(payload))
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail="The planning assistant is unavailable. Try again.") from exc
