"""Keep conclusive e-invoice status for each scanned Graph file version."""

import sqlalchemy as sa
from alembic import op

revision = "20261221_0138"
down_revision = "20261220_0137"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "project_pdf_invoice_status",
        sa.Column("version_key", sa.String(64), primary_key=True),
        sa.Column("is_einvoice", sa.Boolean, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("project_pdf_invoice_status")
