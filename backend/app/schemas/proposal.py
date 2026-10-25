from datetime import datetime
from typing import Any
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.generation import WorkflowProposal


class WorkflowProposalCommitRequest(BaseModel):
    proposal: WorkflowProposal

    @model_validator(mode="before")
    @classmethod
    def allow_unwrapped_proposal(cls, data: Any) -> Any:
        if isinstance(data, dict):
            if "proposal" in data and isinstance(data["proposal"], (dict, WorkflowProposal)):
                return data
            if "tasks" in data:
                return {"proposal": data}
        return data


class CommittedTaskResponse(BaseModel):
    id: int = Field(description="Database primary key of the task.")
    workflow_id: int = Field(description="Foreign key ID of the parent workflow.")
    ref: str = Field(description="Original temporary proposal reference identifier (e.g., T1).")
    title: str = Field(description="Task title.")
    description: str | None = Field(default=None, description="Task description.")
    status: str = Field(default="pending", description="Task execution status.")
    priority: str = Field(default="medium", description="Task priority.")
    estimated_hours: float | None = Field(default=None, description="Estimated duration in hours.")
    depends_on: list[int] = Field(
        default_factory=list,
        description="List of database IDs of prerequisite tasks that must complete before this task.",
    )
    created_at: datetime = Field(description="Creation timestamp.")

    model_config = ConfigDict(from_attributes=True)


class CommittedDependencyResponse(BaseModel):
    id: int = Field(description="Database primary key of the dependency relation.")
    task_id: int = Field(description="Database ID of the dependent task.")
    depends_on_task_id: int = Field(description="Database ID of the prerequisite task.")

    model_config = ConfigDict(from_attributes=True)


class CommittedScheduledTaskItem(BaseModel):
    task_id: int = Field(description="Database primary key of the task.")
    task_ref: str = Field(description="Proposal task reference (e.g., T1).")
    title: str = Field(description="Task title.")
    estimated_hours: float = Field(description="Estimated task duration in hours.")
    depends_on: list[int] = Field(
        default_factory=list,
        description="Database IDs of prerequisite tasks.",
    )
    earliest_start_hour: float = Field(description="Earliest possible start time in cumulative hours.")
    earliest_finish_hour: float = Field(description="Earliest possible finish time in cumulative hours.")


class WorkflowProposalCommitResponse(BaseModel):
    workflow_id: int = Field(description="Database primary key of the newly created workflow.")
    title: str = Field(description="Workflow title.")
    description: str | None = Field(default=None, description="Workflow description.")
    status: str = Field(default="draft", description="Workflow status.")
    user_id: int = Field(description="Owner user ID derived from the authenticated identity.")
    created_at: datetime = Field(description="Workflow creation timestamp.")
    tasks: list[CommittedTaskResponse] = Field(description="List of persisted tasks with database IDs.")
    dependencies: list[CommittedDependencyResponse] = Field(
        description="List of persisted dependencies with database IDs."
    )
    schedule: list[CommittedScheduledTaskItem] = Field(
        description="Recalculated topological schedule using database task IDs."
    )
    total_duration_hours: float = Field(
        description="Total duration in hours along the critical path of the workflow schedule."
    )
    is_persisted: bool = Field(
        default=True,
        description="True indicating that this workflow and its tasks are permanently committed to the database.",
    )

    model_config = ConfigDict(from_attributes=True)
