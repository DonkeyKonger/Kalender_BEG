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


def test_subcontractor_migration_is_scoped_repeatable_and_keeps_links(monkeypatch):
    from app.models import Base, ProjectFolder, Site

    path = MIGRATION_PATH.with_name("20261220_0136_subcontractor_folder.py")
    spec = importlib.util.spec_from_file_location("project_folder_0136", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    engine = sa.create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(conn)))
        conn.execute(Site.__table__.insert(), [
            {"id": 1, "name": "Alt", "project_folder_structure_version": 1},
            {"id": 2, "name": "Bestand", "project_folder_structure_version": 2},
        ])
        conn.execute(ProjectFolder.__table__.insert(), [
            {"site_id": site_id, "sort_order": number, "name": name, "folder_key": name.lower(),
             "external_item_id": f"{site_id}-{name}", "monteur_visibility_override": False}
            for site_id, first in [(1, 13), (2, 11)]
            for number, name in enumerate(("Lagerbestellungen", "Fotos", "Mails"), first)
        ])

        def rows(site_id):
            return conn.execute(sa.select(
                ProjectFolder.sort_order, ProjectFolder.folder_key, ProjectFolder.id,
                ProjectFolder.external_item_id, ProjectFolder.monteur_visibility_override,
            ).where(ProjectFolder.site_id == site_id, ProjectFolder.is_active).order_by(ProjectFolder.sort_order)).all()

        legacy, before = rows(1), rows(2)
        migration.upgrade()
        after = rows(2)
        assert rows(1) == legacy
        assert after[0][:2] == (11, "nachunternehmer")
        assert after[0][3:] == (None, None)
        assert after[1:] == [(row[0] + 1, *row[1:]) for row in before]
        migration.upgrade()
        assert rows(2) == after
        migration.downgrade()
        assert rows(2) == before
        migration.upgrade()
        assert rows(1) == legacy and rows(2) == after
