import logging
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.task import Task
from app.models.task_dependency import TaskDependency
from app.models.user import User
from app.models.workflow import Workflow
from app.schemas.generation import WorkflowProposal
from app.schemas.proposal import (
    CommittedDependencyResponse,
    CommittedScheduledTaskItem,
    CommittedTaskResponse,
    WorkflowProposalCommitResponse,
)
from app.services.proposal_validator import ProposalValidationError, validate_proposal
from app.services.scheduler import calculate_schedule

logger = logging.getLogger(__name__)


class ProposalCommitError(Exception):
    """Raised when committing a workflow proposal to the database fails."""
    pass


def commit_workflow_proposal(
    db: Session,
    proposal: WorkflowProposal,
    user: User,
) -> WorkflowProposalCommitResponse:
    """
    Validate and atomically persist a workflow proposal to the database.

    Guarantees:
    1. Validates proposal structure, positive durations, unique references, and DAG acyclicity.
    2. Performs all inserts (Workflow, Tasks, TaskDependencies) within a single database transaction.
    3. Accurately maps proposal temporary references (e.g. 'T1') to database primary key IDs.
    4. Handles dependencies irrespective of the order tasks appear in the proposal.
    5. Recalculates the execution schedule using verified database IDs.
    6. Ensures strict all-or-nothing atomicity: rolls back immediately on any error,
       leaving no orphaned or partially persisted records.
    7. Derives ownership strictly from the authenticated user.
    """
    # 1. Validate proposal integrity before any database interaction
    validated_proposal = validate_proposal(proposal)

    try:
        # 2. Create Workflow owned by authenticated user
        workflow = Workflow(
            title=validated_proposal.title.strip(),
            description=validated_proposal.description,
            user_id=user.id,
            status="draft",
        )
        db.add(workflow)
        db.flush()  # Assigns workflow.id in the transaction

        # 3. Create Tasks and track temporary reference mapping
        ref_to_task: dict[str, Task] = {}
        for task_prop in validated_proposal.tasks:
            task = Task(
                workflow_id=workflow.id,
                title=task_prop.title.strip(),
                description=task_prop.description,
                priority=task_prop.priority,
                status="pending",
                estimated_hours=task_prop.estimated_hours,
            )
            db.add(task)
            ref_to_task[task_prop.ref] = task

        # Flush tasks to obtain primary keys for all tasks regardless of order
        db.flush()

        # Map proposal references to assigned database IDs
        ref_to_db_id = {ref: task.id for ref, task in ref_to_task.items()}
        db_id_to_ref = {task.id: ref for ref, task in ref_to_task.items()}

        # 4. Create Task Dependencies
        persisted_deps: list[TaskDependency] = []
        task_prereq_ids: dict[int, list[int]] = {task.id: [] for task in ref_to_task.values()}

        for task_prop in validated_proposal.tasks:
            task_db_id = ref_to_db_id[task_prop.ref]
            for prereq_ref in task_prop.depends_on:
                prereq_db_id = ref_to_db_id[prereq_ref]
                dep = TaskDependency(
                    task_id=task_db_id,
                    depends_on_task_id=prereq_db_id,
                )
                db.add(dep)
                persisted_deps.append(dep)
                task_prereq_ids[task_db_id].append(prereq_db_id)

        # Flush dependencies to ensure valid database IDs
        db.flush()

        # 5. Recalculate schedule using actual database IDs
        scheduler_input = [
            {
                "id": task.id,
                "title": task.title,
                "estimated_hours": task.estimated_hours,
                "depends_on": task_prereq_ids[task.id],
            }
            for task in ref_to_task.values()
        ]
        schedule_result = calculate_schedule(scheduler_input)

        # 6. Commit transaction atomically
        db.commit()

        # Refresh instances to populate any server-generated defaults
        db.refresh(workflow)
        for task in ref_to_task.values():
            db.refresh(task)
        for dep in persisted_deps:
            db.refresh(dep)

        # 7. Construct response
        committed_tasks = [
            CommittedTaskResponse(
                id=task.id,
                workflow_id=task.workflow_id,
                ref=db_id_to_ref[task.id],
                title=task.title,
                description=task.description,
                status=task.status,
                priority=task.priority,
                estimated_hours=task.estimated_hours,
                depends_on=task_prereq_ids[task.id],
                created_at=task.created_at,
            )
            for task in ref_to_task.values()
        ]

        committed_deps = [
            CommittedDependencyResponse(
                id=dep.id,
                task_id=dep.task_id,
                depends_on_task_id=dep.depends_on_task_id,
            )
            for dep in persisted_deps
        ]

        committed_schedule = [
            CommittedScheduledTaskItem(
                task_id=item["task_id"],
                task_ref=db_id_to_ref[item["task_id"]],
                title=item["title"],
                estimated_hours=item["estimated_hours"],
                depends_on=item["depends_on"],
                earliest_start_hour=item["earliest_start_hour"],
                earliest_finish_hour=item["earliest_finish_hour"],
            )
            for item in schedule_result["schedule"]
        ]

        return WorkflowProposalCommitResponse(
            workflow_id=workflow.id,
            title=workflow.title,
            description=workflow.description,
            status=workflow.status,
            user_id=workflow.user_id,
            created_at=workflow.created_at,
            tasks=committed_tasks,
            dependencies=committed_deps,
            schedule=committed_schedule,
            total_duration_hours=schedule_result["total_duration_hours"],
            is_persisted=True,
        )

    except ProposalValidationError:
        db.rollback()
        raise
    except SQLAlchemyError as exc:
        db.rollback()
        logger.error("Database error during workflow proposal commit: %s", type(exc).__name__)
        raise ProposalCommitError("Database error occurred while persisting the workflow proposal.") from exc
    except Exception as exc:
        db.rollback()
        logger.error("Unexpected error during workflow proposal commit: %s", type(exc).__name__)
        raise ProposalCommitError("An unexpected error occurred while persisting the workflow proposal.") from exc
