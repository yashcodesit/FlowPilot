"""Persist the calendar and team capacity for saved workflows."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "02a64e819b31"
down_revision = "f9fa332f8f66"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("workflows", sa.Column(
        "schedule_settings", sa.JSON().with_variant(JSONB(), "postgresql"), nullable=True
    ))


def downgrade() -> None:
    op.drop_column("workflows", "schedule_settings")
