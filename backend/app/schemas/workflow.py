from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

WorkflowStatus = Literal["draft", "active", "completed", "archived"]


class WorkflowCreate(BaseModel):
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
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    status: WorkflowStatus | None = None

    @field_validator("title", mode="before")
    @classmethod
    def validate_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Workflow title cannot be empty or whitespace-only.")
        return cleaned


class WorkflowResponse(BaseModel):
    id: int
    user_id: int | None = None
    title: str
    description: str | None
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
