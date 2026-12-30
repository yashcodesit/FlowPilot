from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

TaskPriority = Literal["low", "medium", "high", "urgent"]
TaskStatus = Literal["pending", "in_progress", "completed", "blocked", "late"]


class TaskCreate(BaseModel):
    done_when: str | None = Field(default=None, max_length=500, pattern=r"\S")
    title: str = Field(min_length=1, max_length=200)
    description: str | None = None
    priority: TaskPriority = "medium"
    estimated_hours: float | None = Field(default=None, gt=0, le=10000)

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Task title cannot be empty or whitespace.")
        return cleaned


class TaskStatusUpdate(BaseModel):
    status: TaskStatus
    day: date | None = None


class TaskUpdate(BaseModel):
    done_when: str | None = Field(default=None, max_length=500, pattern=r"\S")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    priority: TaskPriority | None = None
    estimated_hours: float | None = Field(default=None, gt=0, le=10000)
    status: TaskStatus | None = None

    @field_validator("title", "priority", "status", mode="before")
    @classmethod
    def reject_null_on_non_nullable(cls, v: Any, info) -> Any:
        if v is None:
            raise ValueError(f"{info.field_name} cannot be null.")
        if info.field_name == "title":
            if not isinstance(v, str) or not v.strip():
                raise ValueError("Task title cannot be empty or whitespace.")
            return v.strip()
        return v


class TaskResponse(BaseModel):
    done_when: str | None = None
    id: int
    workflow_id: int
    title: str
    description: str | None
    status: str
    priority: str
    estimated_hours: float | None
    due_at: datetime | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TaskWithDependencies(TaskResponse):
    depends_on: list[int]
