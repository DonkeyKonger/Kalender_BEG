"""Track mobile note recipients separately from internal office sharing."""

import sqlalchemy as sa
from alembic import op

revision = "20261220_0137"
down_revision = "20261220_0136"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mobile_note_deliveries",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "note_id",
            sa.Integer,
            sa.ForeignKey("dashboard_notes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("note_id", "user_id", name="uq_mobile_note_recipient"),
    )
    op.create_index("ix_mobile_note_inbox", "mobile_note_deliveries", ["user_id", "read_at"])


def downgrade() -> None:
    op.drop_table("mobile_note_deliveries")
