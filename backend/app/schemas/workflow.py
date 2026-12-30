from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

from app.schemas.scheduling import ScheduleSettings

WorkflowStatus = Literal["draft", "active", "completed", "archived"]


class WorkflowCreate(BaseModel):
    schedule_settings: ScheduleSettings = Field(default_factory=ScheduleSettings)
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Workflow title cannot be empty or whitespace-only.")
        return cleaned


class WorkflowUpdate(BaseModel):
    """Partial update schema for workflow. All fields optional."""
    schedule_settings: ScheduleSettings | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    status: WorkflowStatus | None = None

    @field_validator("title", "status", mode="before")
    @classmethod
    def validate_string(cls, v: object, info: ValidationInfo) -> str:
        if not isinstance(v, str):
            raise ValueError("A string is required.")
        if info.field_name == "title":
            v = v.strip()
            if not v:
                raise ValueError("Workflow title cannot be empty or whitespace-only.")
        return v


class WorkflowResponse(BaseModel):
    schedule_settings: ScheduleSettings | None = None
    id: int
    user_id: int | None = None
    title: str
    description: str | None
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WorkflowSummary(WorkflowResponse):
    task_count: int
    completed_task_count: int


class WorkflowSummaryPage(BaseModel):
    total: int
    items: list[WorkflowSummary]
