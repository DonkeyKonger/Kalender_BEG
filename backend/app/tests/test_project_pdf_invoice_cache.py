import json
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import Session

from app.models.enums import UserRole
from app.models.project_folder import ProjectPdfInvoiceStatus
from app.services.project_pdf_invoice_cache import (
    attach_invoice_statuses,
    get_or_scan_invoice,
    invoice_version_key,
)
from app.tests.test_pdf_invoice import PDF_URL, example
from app.tests.test_project_pdf_routes import blank_pdf, route_client
from app.tests.test_project_pdf_storage import PdfGraph, service

ROOT = PDF_URL.split("/items/")[0]
STATUS = PDF_URL + "/invoice-status"


class InvoiceGraph(PdfGraph):
    def __init__(self):
        super().__init__()
        self.content = example()

    def get(self, path):
        if "/children?" in path:
            assert "eTag" in path.split("$select=")[1].split(",")
            self.gets.append(path)
            return {
                "value": [
                    {**self.items["pdf-1"], "eTag": self.etag},
                    {**self.items["text-1"], "eTag": self.etag},
                    {**self.items["nested-1"], "eTag": self.etag},
                ]
            }
        return super().get(path)

    def get_content(self, path):
        self.contents.append(path)
        content = blank_pdf(1) if "/versions/" in path else self.content
        return content, "application/pdf"


@pytest.mark.parametrize("folder", ["/children", "/items/nested-1/children"])
def test_folder_lists_reuse_only_definitive_results_for_exact_version(monkeypatch, folder):
    graph = InvoiceGraph()
    client, *_ = route_client(monkeypatch, UserRole.MONTEUR, [], service(graph))

    def listed():
        response = client.get(ROOT + folder)
        assert response.status_code == 200
        pdf, text_file, directory = response.json()["items"]
        assert text_file["invoice_version"] is directory["invoice_version"] is None
        return pdf

    initial = listed()
    assert initial["is_einvoice"] is None and initial["invoice_version"]
    assert graph.contents == []
    params = {"version": initial["invoice_version"]}
    assert client.get(STATUS, params=params).json() == {"is_einvoice": True}
    reads = graph.metadata_reads
    assert listed()["is_einvoice"] is True
    assert graph.metadata_reads == reads and len(graph.contents) == 1

    # Same ID, name, size and timestamps. Only Graph's eTag changed.
    graph.etag = '"new"'
    graph.content = blank_pdf(1)
    changed = listed()
    assert changed["invoice_version"] != initial["invoice_version"]
    assert changed["is_einvoice"] is None
    assert client.get(STATUS, params=params).status_code == 409
    assert len(graph.contents) == 1
    assert client.get(STATUS).json() == {"is_einvoice": False}
    assert listed()["is_einvoice"] is False
    assert client.get(STATUS).json() == {"is_einvoice": False}
    assert len(graph.contents) == 2


def test_inconclusive_results_can_be_retried(monkeypatch):
    graph = InvoiceGraph()
    client, *_ = route_client(monkeypatch, UserRole.MONTEUR, [], service(graph))
    content = graph.content
    graph.content = b"%PDF-corrupt"
    assert client.get(STATUS).json() == {"is_einvoice": None}
    assert client.get(ROOT + "/children").json()["items"][0]["is_einvoice"] is None
    graph.content = content
    assert client.get(STATUS).json() == {"is_einvoice": True}
    assert len(graph.contents) == 2


def test_viewer_indexes_current_pdf_but_never_a_historical_version(monkeypatch):
    graph = InvoiceGraph()
    client, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], service(graph), stub_split=False
    )
    for url, expected, stored in [
        (PDF_URL + "/versions/1.0", False, None),
        (PDF_URL, True, True),
        (PDF_URL + "/versions/1.0", False, True),
    ]:
        header, _ = client.get(url).content.split(b"\n", 1)
        assert json.loads(header)["is_einvoice"] is expected
        assert client.get(ROOT + "/children").json()["items"][0]["is_einvoice"] is stored
    assert client.get(STATUS).json() == {"is_einvoice": True}
    assert len(graph.contents) == 3


def test_changed_during_download_does_not_leave_a_stale_shield(monkeypatch):
    graph = InvoiceGraph()
    client, *_ = route_client(monkeypatch, UserRole.MONTEUR, [], service(graph))
    original = graph.etag
    graph.race_on_read = True
    assert client.get(STATUS).status_code == 409
    assert client.get(ROOT + "/children").json()["items"][0]["is_einvoice"] is None
    graph.etag = original
    assert client.get(ROOT + "/children").json()["items"][0]["is_einvoice"] is None


def test_concurrent_scan_can_commit_same_version_without_breaking_response():
    engine = create_engine("sqlite://")
    ProjectPdfInvoiceStatus.__table__.create(engine)
    version = invoice_version_key("drive", "id", "v1")

    def concurrent_scan():
        with Session(engine) as other:
            assert get_or_scan_invoice(other, version, example) is True
        return example()

    with Session(engine) as db:
        assert get_or_scan_invoice(db, version, concurrent_scan) is True
        assert db.get(ProjectPdfInvoiceStatus, version).is_einvoice is True
    engine.dispose()


def test_migration_persists_across_reopen_and_batches_only_matching_items(tmp_path, monkeypatch):
    path = (
        Path(__file__).parents[2] / "alembic/versions/20261221_0138_project_pdf_invoice_status.py"
    )
    spec = spec_from_file_location("invoice_migration", path)
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)
    url = f"sqlite:///{tmp_path / 'test.db'}"
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE existing_data (value INTEGER)"))
        conn.execute(text("INSERT INTO existing_data VALUES (42)"))
        monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(conn)))
        migration.upgrade()

    version = invoice_version_key("drive", "id", "v1")
    with Session(engine) as db:
        assert get_or_scan_invoice(db, version, example) is True
    engine.dispose()

    engine = create_engine(url)
    statements = []
    event.listen(engine, "before_cursor_execute", lambda *args: statements.append(args[2]))
    with Session(engine) as db:
        items = [
            {"invoice_version": version},
            {"invoice_version": invoice_version_key("other", "id", "v1")},
        ]
        items.extend(
            {"invoice_version": invoice_version_key("drive", str(i), "v1")} for i in range(100)
        )
        attach_invoice_statuses(db, items)
        assert len(statements) == 1
        assert items[0]["is_einvoice"] is True
        assert all("is_einvoice" not in other for other in items[1:])
        assert get_or_scan_invoice(db, version, lambda: pytest.fail("unexpected download")) is True
    with engine.begin() as conn:
        monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(conn)))
        migration.downgrade()
        assert "project_pdf_invoice_status" not in inspect(conn).get_table_names()
        assert conn.scalar(text("SELECT value FROM existing_data")) == 42
    engine.dispose()
