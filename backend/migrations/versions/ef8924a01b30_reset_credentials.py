"""Allow expiring reset links and session revocation."""
from alembic import op
import sqlalchemy as sa

revision = "ef8924a01b30"
down_revision = "aa5e818d0ac4"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("session_version", sa.Integer(), server_default="0", nullable=False))
    op.add_column("users", sa.Column("reset_digest", sa.String(64)))
    op.add_column("users", sa.Column("reset_expires", sa.Integer()))
    op.create_index("ix_users_reset_digest", "users", ["reset_digest"], unique=True)


def downgrade():
    op.drop_index("ix_users_reset_digest", table_name="users")
    for name in ("reset_expires", "reset_digest", "session_version"):
        op.drop_column("users", name)
