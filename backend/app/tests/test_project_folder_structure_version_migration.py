import importlib.util
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
import sqlalchemy as sa


MIGRATION_PATH = (
    Path(__file__).parents[2]
    / "alembic"
    / "versions"
    / "20261214_0135_project_folder_structure_version.py"
)
SPEC = importlib.util.spec_from_file_location("project_folder_structure_0135", MIGRATION_PATH)
assert SPEC is not None and SPEC.loader is not None
MIGRATION = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MIGRATION)


def test_project_folder_structure_migration_keeps_existing_sites_on_version_one(monkeypatch):
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    metadata = sa.MetaData()
    sa.Table(
        "sites",
        metadata,
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
    )
    metadata.create_all(engine)

    with engine.begin() as connection:
        connection.execute(sa.text("INSERT INTO sites (id, name) VALUES (1, 'Altprojekt')"))
        operations = Operations(MigrationContext.configure(connection))
        monkeypatch.setattr(MIGRATION, "op", operations)

        MIGRATION.upgrade()

        assert connection.execute(
            sa.text(
                "SELECT project_folder_structure_version FROM sites WHERE id = 1"
            )
        ).scalar_one() == 1
        connection.execute(sa.text("INSERT INTO sites (id, name) VALUES (2, 'Direktimport')"))
        assert connection.execute(
            sa.text(
                "SELECT project_folder_structure_version FROM sites WHERE id = 2"
            )
        ).scalar_one() == 1
        column = next(
            item
            for item in sa.inspect(connection).get_columns("sites")
            if item["name"] == "project_folder_structure_version"
        )
        assert column["nullable"] is False

        MIGRATION.downgrade()
        assert "project_folder_structure_version" not in {
            item["name"] for item in sa.inspect(connection).get_columns("sites")
        }
