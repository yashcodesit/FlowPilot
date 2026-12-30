"""Store an optional completion criterion for each task."""

from alembic import op
import sqlalchemy as sa

revision = "aa5e818d0ac4"
down_revision = "02a64e819b31"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("done_when", sa.String(500), nullable=True))


def downgrade() -> None:
    op.drop_column("tasks", "done_when")
