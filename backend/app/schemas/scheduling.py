from datetime import date, datetime, timezone
from typing import Annotated

from pydantic import BaseModel, Field, field_validator, model_validator


def today_utc() -> date:
    return datetime.now(timezone.utc).date()


class ScheduleSettings(BaseModel):
    deferred_tasks: list[str] = Field(default_factory=list, description="Task refs in drafts or string IDs after saving.")
    team_size: int = Field(default=1, ge=1, strict=True)
    hours_per_day: float = Field(default=8, gt=0, le=24, strict=True)
    working_days: list[Annotated[int, Field(strict=True, ge=0, le=6)]] = Field(
        default_factory=lambda: list(range(5)), min_length=1, max_length=7,
        description="Weekdays shared by the team, Monday=0 through Sunday=6.",
    )
    start_date: date = Field(default_factory=today_utc)
    deadline: date | None = Field(default=None, description="Inclusive calendar deadline.")

    @field_validator("deferred_tasks")
    @classmethod
    def unique_tasks(cls, refs: list[str]) -> list[str]:
        if len(set(refs)) != len(refs):
            raise ValueError("Select each task only once.")
        return refs

    @field_validator("working_days")
    @classmethod
    def unique_days(cls, days: list[int]) -> list[int]:
        if len(set(days)) != len(days):
            raise ValueError("Working days must be unique.")
        return sorted(days)

    @model_validator(mode="after")
    def check_dates(self):
        if self.deadline and self.deadline < self.start_date:
            raise ValueError("Deadline must be on or after the start date.")
        return self


class TaskTiming(BaseModel):
    worker: int
    start_date: date
    finish_date: date
    slack_hours: float = Field(description="Delay possible without moving the planned finish, keeping worker order fixed.")
    is_critical: bool


class ScheduleSummary(BaseModel):
    schedule_settings: ScheduleSettings
    total_duration_hours: float
    total_work_hours: float
    working_days_required: int
    finish_date: date | None
    fits: bool | None
    deadline_warning: str | None
