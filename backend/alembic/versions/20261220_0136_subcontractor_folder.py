"""Extend the 13-folder project structure without replacing existing bindings."""

import sqlalchemy as sa
from alembic import op

revision = "20261220_0136"
down_revision = "20261214_0135"
branch_labels = None
depends_on = None


def _number_folders(first: int) -> None:
    for number, key in enumerate(("lagerbestellungen", "fotos", "mails"), first):
        op.execute(sa.text("""
            UPDATE project_folders SET sort_order = :number
            WHERE folder_key = :key AND sort_order <> :number
              AND site_id IN (SELECT id FROM sites WHERE project_folder_structure_version = 2)
        """).bindparams(number=number, key=key))


def upgrade() -> None:
    _number_folders(12)
    op.execute("""
        INSERT INTO project_folders (site_id, folder_key, name, sort_order, is_active)
        SELECT id, 'nachunternehmer', 'Nachunternehmer', 11, TRUE
        FROM sites WHERE project_folder_structure_version = 2
        ON CONFLICT (site_id, folder_key) DO UPDATE SET sort_order = 11, is_active = TRUE
    """)


def downgrade() -> None:
    # Keep any stored SharePoint ID and individual grants for a future upgrade.
    op.execute("""
        UPDATE project_folders SET is_active = FALSE
        WHERE folder_key = 'nachunternehmer'
          AND site_id IN (SELECT id FROM sites WHERE project_folder_structure_version = 2)
    """)
    _number_folders(11)
