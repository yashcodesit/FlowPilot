from datetime import timedelta
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.scheduling import ScheduleSettings, ScheduleSummary, TaskTiming
from app.schemas.task import TaskPriority

ExperienceLevel = Literal["beginner", "intermediate", "advanced"]


class WorkflowGenerateRequest(ScheduleSettings):
    audience: str | None = Field(default=None, max_length=250)
    success_criteria: str | None = Field(default=None, max_length=250)
    starting_point: str | None = Field(default=None, max_length=250)
    goal: str = Field(
        min_length=3,
        max_length=5000,
        description="The primary objective or outcome to achieve.",
        examples=["Build and deploy a portfolio website"],
    )
    deadline_days: int | None = Field(
        default=None,
        gt=0,
        le=365,
        description="Optional deadline in calendar days from now (1 to 365 days).",
        examples=[10],
    )
    @field_validator("hours_per_day", mode="before")
    @classmethod
    def default_daily_hours(cls, value):
        # Existing clients send null when the daily-hours field is cleared.
        return 8 if value is None else value

    @model_validator(mode="after")
    def resolve_relative_deadline(self):
        if self.deadline_days is not None:
            if self.deadline is not None:
                raise ValueError("Supply either deadline or deadline_days.")
            try:
                self.deadline = self.start_date + timedelta(days=self.deadline_days - 1)
            except OverflowError as exc:
                raise ValueError("Deadline is outside the supported calendar.") from exc
        return self

    experience_level: ExperienceLevel = Field(
        default="intermediate",
        description="User's familiarity with the subject: beginner, intermediate, or advanced.",
    )
    additional_context: str | None = Field(
        default=None,
        max_length=2000,
        description="Optional instructions, constraints, or preferences.",
        examples=["Include frontend development, testing, and deployment."],
    )

    @field_validator("goal")
    @classmethod
    def validate_goal(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Goal cannot be empty or whitespace-only.")
        if len(cleaned) < 3:
            raise ValueError("Goal must be at least 3 characters long.")
        if len(cleaned) > 5000:
            raise ValueError("Goal cannot exceed 5,000 characters.")
        return cleaned


class GeneratedTaskProposal(BaseModel):
    done_when: str | None = Field(default=None, max_length=500, pattern=r"\S")
    ref: str = Field(
        min_length=1,
        max_length=20,
        description="Temporary unique task reference ID (e.g., T1, T2).",
        examples=["T1"],
    )
    title: str = Field(
        min_length=1,
        max_length=200,
        description="Short, actionable title for the task.",
        examples=["Define website requirements"],
    )
    description: str | None = Field(
        default=None,
        max_length=1000,
        description="Detailed description of what needs to be done.",
        examples=["Identify pages, content, and required features."],
    )
    priority: TaskPriority = Field(
        default="medium",
        description="Task priority: low, medium, high, or urgent.",
    )
    estimated_hours: float = Field(
        gt=0,
        le=10000,
        description="Estimated duration in hours (must be positive).",
        examples=[2.0],
    )
    depends_on: list[str] = Field(
        default_factory=list,
        description="List of prerequisite task references that must complete before this task.",
        examples=[[]],
    )

    @model_validator(mode="before")
    @classmethod
    def normalize_keys(cls, data: Any) -> Any:
        if isinstance(data, dict):
            normalized = {}
            for k, v in data.items():
                if isinstance(k, str):
                    clean_k = k.strip()
                    while clean_k.endswith(":"):
                        clean_k = clean_k[:-1].strip()
                    normalized[clean_k] = v
                else:
                    normalized[k] = v
            return normalized
        return data

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty or whitespace-only.")
        return cleaned


class WorkflowProposal(BaseModel):
    schedule_settings: ScheduleSettings = Field(default_factory=ScheduleSettings)
    title: str = Field(
        min_length=1,
        max_length=200,
        description="Generated title for the proposed workflow.",
        examples=["Portfolio Website Launch"],
    )
    description: str | None = Field(
        default=None,
        max_length=1000,
        description="High-level overview of the proposed workflow.",
        examples=["Plan and launch a responsive portfolio website."],
    )
    tasks: list[GeneratedTaskProposal] = Field(
        min_length=1,
        max_length=30,
        description="List of generated tasks with references and dependencies.",
    )

    @model_validator(mode="before")
    @classmethod
    def normalize_keys(cls, data: Any) -> Any:
        if isinstance(data, dict):
            normalized = {}
            for k, v in data.items():
                if isinstance(k, str):
                    clean_k = k.strip()
                    while clean_k.endswith(":"):
                        clean_k = clean_k[:-1].strip()
                    normalized[clean_k] = v
                else:
                    normalized[k] = v
            return normalized
        return data

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Workflow title cannot be empty or whitespace-only.")
        return cleaned


class ProviderTask(GeneratedTaskProposal):
    """AI output is stricter than editable drafts and legacy tasks."""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    description: str = Field(min_length=8, max_length=1000)
    done_when: str = Field(min_length=8, max_length=500)
    estimated_hours: float = Field(ge=0.1, le=10000)
    depends_on: list[str] = Field(max_length=30)
    priority: TaskPriority

    @model_validator(mode="after")
    def check_action(self):
        title = self.title.casefold().strip(" .")
        criterion = self.done_when.casefold().strip(" .")
        if len(title) < 4 or title in {"planning", "research", "implementation", "testing", "do work"}:
            raise ValueError("Specify a concrete task.")
        if criterion in {title, "task complete", "task completed", "task is done", "task is complete",
                         "completed", "work is done", "when done", "done when done"}:
            raise ValueError("Specify an observable completion check.")
        return self


class ProviderPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=1000)
    tasks: list[ProviderTask] = Field(min_length=1, max_length=30)


class ScheduledTaskItem(TaskTiming):
    task_ref: str
    temporary_id: int
    title: str
    estimated_hours: float
    depends_on: list[str]
    earliest_start_hour: float
    earliest_finish_hour: float


class WorkflowGenerationResponse(ScheduleSummary):
    proposal: WorkflowProposal
    schedule: list[ScheduledTaskItem]
    is_persisted: bool = Field(
        default=False,
        description="Indicates that this proposal is for review only and has not been saved to the database.",
    )
    planning_assumptions: list[str] = Field(
        default_factory=lambda: [
            "Proposal is generated for review and has NOT been saved to the database.",
            "Team members share the same working days and daily hours.",
            "Each task uses one person. Independent tasks may overlap when workers are available.",
        ]
    )

    model_config = ConfigDict(from_attributes=True)


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class WorkflowChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=1000, pattern=r"\S")
    context: str = Field(max_length=32000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=8)


class WorkflowChatResponse(BaseModel):
    answer: str
