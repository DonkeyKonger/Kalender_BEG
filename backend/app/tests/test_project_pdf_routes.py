from io import BytesIO
import inspect
import json
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_app_user
from app.api.routes import sites
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.project_folder import ProjectPdfInvoiceStatus


PDF_APPEND_URL = "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf/append"
PDF_PRINT_URL = "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf/print"


def test_pdf_append_route_runs_sync_work_in_fastapi_threadpool():
    assert not inspect.iscoroutinefunction(sites.append_project_folder_pdfs)


def append_metadata(**overrides):
    value = {
        "etag": '"current"',
        "annotations": [{"kind": "line"}],
        "flatten": False,
        "page_counts": [3, 1],
    }
    value.update(overrides)
    return value


def append_parts(
    metadata=None,
    attachments=None,
    *,
    metadata_name="metadata.json",
    metadata_type="application/json",
    metadata_bytes=None,
):
    raw_metadata = metadata_bytes
    if raw_metadata is None:
        raw_metadata = json.dumps(metadata or append_metadata()).encode("utf-8")
    parts = [("metadata", (metadata_name, raw_metadata, metadata_type))]
    uploads = (
        [("Anhang.pdf", b"%PDF-attachment", "application/pdf")]
        if attachments is None
        else attachments
    )
    for filename, content, content_type in uploads:
        parts.append(("files", (filename, content, content_type)))
    return parts


def print_metadata(**overrides):
    value = {
        "etag": '"current"',
        "annotations": [],
        "flatten": False,
    }
    value.update(overrides)
    return value


def printable_annotation(**overrides):
    value = {
        "page": 1,
        "kind": "line",
        "color": "#008844",
        "strokeWidth": 2.0,
        "points": [{"x": 10.0, "y": 20.0}, {"x": 80.0, "y": 100.0}],
    }
    value.update(overrides)
    return value


def blank_pdf(page_count):
    output = BytesIO()
    writer = PdfWriter()
    for _ in range(page_count):
        writer.add_blank_page(width=200, height=300)
    writer.write(output)
    return output.getvalue()


class RouteStorage:
    def __init__(self, content=b"%PDF-annotated"):
        self.content = content
        self.calls = []

    def read_pdf_from_folder(self, **kwargs):
        self.calls.append(("read", kwargs))
        content = b"%PDF-historical" if kwargs.get("version_id") else self.content
        return {"content": content, "etag": '"current"', "filename": "Plan.pdf"}

    def save_pdf_to_folder(self, **kwargs):
        self.calls.append(("save", kwargs))
        item_id = "copy-1" if kwargs["flatten"] else kwargs["item_id"]
        return {
            "etag": '"saved"',
            "item": {
                "id": item_id,
                "name": "Plan_Sicherheitskopie.pdf" if kwargs["flatten"] else "Plan.pdf",
            },
        }

    def list_pdf_versions(self, **kwargs):
        self.calls.append(("versions", kwargs))
        return [{"id": "2.0", "modified": None, "author": "Büro", "current": True}]

    def restore_pdf_version(self, **kwargs):
        self.calls.append(("restore", kwargs))
        return {"etag": '"restored"', "item": {"id": kwargs["item_id"], "name": "Plan.pdf"}}


def route_client(monkeypatch, role, permissions, storage=None, *, stub_split=True):
    storage = storage or RouteStorage()
    folder_calls = []
    commits = []
    invalidations = []

    class Folders:
        def __init__(self, db):
            pass

        def get_project_folder_for_site_by_key(self, site_id, folder_key, user):
            folder_calls.append((site_id, folder_key, user.role))
            return SimpleNamespace(
                external_drive_id="drive-1", external_item_id="folder-1",
                folder_key=folder_key, name="Dokumentation",
            )

    def make_storage(db=None):
        storage.db = db
        return storage

    monkeypatch.setattr(sites, "ProjectFolderService", Folders)
    monkeypatch.setattr(sites, "ProjectStorageService", make_storage)
    monkeypatch.setattr(sites, "invalidate_site_counts", lambda db, site_id: invalidations.append(site_id))
    if stub_split:
        monkeypatch.setattr(
            sites,
            "split_pdf",
            lambda data: (b"%PDF-base", [{"source": data.decode("ascii")}]),
        )
    app = FastAPI()
    app.include_router(sites.router)
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    ProjectPdfInvoiceStatus.__table__.create(engine)

    def test_db():
        with Session(engine) as db:
            event.listen(db, "after_commit", lambda session: commits.append(True))
            yield db

    app.dependency_overrides[get_db] = test_db
    app.dependency_overrides[get_current_app_user] = lambda: SimpleNamespace(
        role=role, office_page_permissions=permissions
    )
    return TestClient(app), storage, folder_calls, commits, invalidations


@pytest.mark.parametrize(
    "role,permissions,expected",
    [
        (UserRole.ADMIN, [], 200),
        (UserRole.PROJECT_MANAGER, [], 200),
        (UserRole.OFFICE, ["sites"], 200),
        (UserRole.OFFICE, ["calendar"], 403),
        (UserRole.MONTEUR, ["sites"], 403),
    ],
)
def test_pdf_viewer_route_requires_office_site_write_access(
    monkeypatch, role, permissions, expected
):
    client, storage, folder_calls, _commits, _invalidations = route_client(
        monkeypatch, role, permissions
    )
    response = client.get("/sites/7/documents/folders/dokumentation/items/pdf-1/pdf")
    assert response.status_code == expected
    if expected == 200:
        metadata, base_pdf = response.content.split(b"\n", 1)
        assert response.headers["content-type"] == "application/octet-stream"
        assert json.loads(metadata) == {
            "etag": '"current"',
            "annotations": [{"source": "%PDF-annotated"}],
            "is_einvoice": None,
        }
        assert base_pdf == b"%PDF-base"
        assert folder_calls == [(7, "dokumentation", role)]
        assert storage.calls[0][0] == "read"
    else:
        assert folder_calls == [] and storage.calls == []


@pytest.mark.parametrize("flatten", [False, True])
def test_pdf_update_passes_current_bytes_annotations_etag_and_flatten_mode(
    monkeypatch, flatten
):
    rendered = []
    client, storage, _folders, commits, invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(
        sites,
        "render_pdf",
        lambda data, annotations, mode, page_layout, deleted_pages: rendered.append(
            (data, annotations, mode, page_layout, deleted_pages)
        )
        or b"%PDF-rendered",
    )
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={"etag": '"current"', "annotations": [{"type": "ink"}], "flatten": flatten},
    )
    assert response.status_code == 200
    assert rendered == [(b"%PDF-annotated", [{"type": "ink"}], flatten, None, None)]
    assert storage.calls == [
        (
            "read",
            {
                "drive_id": "drive-1",
                "folder_item_id": "folder-1",
                "item_id": "pdf-1",
                "expected_etag": '"current"',
            },
        ),
        (
            "save",
            {
                "drive_id": "drive-1",
                "folder_item_id": "folder-1",
                "item_id": "pdf-1",
                "expected_etag": '"current"',
                "content": b"%PDF-rendered",
                "flatten": flatten,
            },
        ),
    ]
    assert commits == ([True] if flatten else [])
    assert invalidations == ([7] if flatten else [])
    assert response.json()["item"]["id"] == ("copy-1" if flatten else "pdf-1")
    assert response.json()["item"]["name"] == ("Plan_Sicherheitskopie.pdf" if flatten else "Plan.pdf")


def test_pdf_update_passes_strict_page_layout_and_annotation_view_rotation(monkeypatch):
    rendered = []
    client, _storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(
        sites,
        "render_pdf",
        lambda data, annotations, flatten, page_layout, deleted_pages: rendered.append(
            (data, annotations, flatten, page_layout, deleted_pages)
        )
        or b"%PDF-rendered",
    )
    annotation = {"kind": "line", "page": 2, "viewRotation": 270}
    layout = [
        {"page": 3, "rotation": 90},
        {"page": 1, "rotation": 270},
        {"page": 2, "rotation": 0},
    ]
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={
            "etag": '"current"',
            "annotations": [annotation],
            "flatten": False,
            "page_layout": layout,
        },
    )
    assert response.status_code == 200, response.text
    assert rendered == [(b"%PDF-annotated", [annotation], False, layout, None)]


@pytest.mark.parametrize(
    "page_layout",
    [
        [],
        [{"page": "1", "rotation": 0}],
        [{"page": True, "rotation": 0}],
        [{"page": 1, "rotation": "90"}],
        [{"page": 1, "rotation": False}],
        [{"page": 1, "rotation": 45}],
        [{"page": 1, "rotation": 90, "unexpected": True}],
    ],
)
def test_pdf_update_rejects_invalid_page_layout(monkeypatch, page_layout):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, []
    )
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={
            "etag": '"current"',
            "annotations": [],
            "flatten": False,
            "page_layout": page_layout,
        },
    )
    assert response.status_code == 422
    assert storage.calls == []


def test_pdf_update_rejects_unknown_top_level_fields(monkeypatch):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={
            "etag": '"current"',
            "annotations": [],
            "flatten": False,
            "page_layout": None,
            "unexpected": True,
        },
    )
    assert response.status_code == 422
    assert storage.calls == []


@pytest.mark.parametrize("flatten", [False, True])
def test_pdf_append_uses_editor_and_existing_etag_storage_flow(monkeypatch, flatten):
    rendered = []
    client, storage, _folders, commits, invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(
        sites,
        "render_pdf_with_attachments",
        lambda *args: rendered.append(args) or b"%PDF-combined",
        raising=False,
    )
    metadata = append_metadata(flatten=flatten, page_counts=[3, 1, 2])
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata,
            [
                ("Anhang A.pdf", b"%PDF-first", "application/pdf"),
                ("Anhang B.PDF", b"%PDF-second", "application/pdf"),
            ],
        ),
    )
    assert response.status_code == 200, response.text
    assert rendered == [
        (
            b"%PDF-annotated",
            [{"kind": "line"}],
            flatten,
            [b"%PDF-first", b"%PDF-second"],
            [3, 1, 2],
            None,
            None,
        )
    ]
    assert storage.calls == [
        (
            "read",
            {
                "drive_id": "drive-1",
                "folder_item_id": "folder-1",
                "item_id": "pdf-1",
                "expected_etag": '"current"',
            },
        ),
        (
            "save",
            {
                "drive_id": "drive-1",
                "folder_item_id": "folder-1",
                "item_id": "pdf-1",
                "expected_etag": '"current"',
                "content": b"%PDF-combined",
                "flatten": flatten,
            },
        ),
    ]
    assert commits == ([True] if flatten else [])
    assert invalidations == ([7] if flatten else [])


def test_pdf_append_passes_page_layout_after_attachments_and_counts(monkeypatch):
    rendered = []
    client, _storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, []
    )
    monkeypatch.setattr(
        sites,
        "render_pdf_with_attachments",
        lambda *args: rendered.append(args) or b"%PDF-combined",
    )
    annotation = {"kind": "line", "page": 2, "viewRotation": 90}
    layout = [
        {"page": 2, "rotation": 90},
        {"page": 1, "rotation": 180},
    ]
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata=append_metadata(
                annotations=[annotation], page_counts=[1, 1], page_layout=layout
            ),
            attachments=[("Anhang.pdf", b"%PDF-attachment", "application/pdf")],
        ),
    )
    assert response.status_code == 200, response.text
    assert rendered == [
        (
            b"%PDF-annotated",
            [annotation],
            False,
            [b"%PDF-attachment"],
            [1, 1],
            layout,
            None,
        )
    ]


@pytest.mark.parametrize(
    "role,permissions,expected",
    [
        (UserRole.ADMIN, [], 200),
        (UserRole.PROJECT_MANAGER, [], 200),
        (UserRole.OFFICE, ["sites"], 200),
        (UserRole.OFFICE, ["calendar"], 403),
        (UserRole.MONTEUR, ["sites"], 403),
    ],
)
def test_pdf_print_requires_office_site_write_access(
    monkeypatch, role, permissions, expected
):
    client, storage, folder_calls, _commits, _invalidations = route_client(
        monkeypatch, role, permissions
    )
    monkeypatch.setattr(sites, "render_pdf", lambda *_args: b"%PDF-print")

    response = client.post(
        PDF_PRINT_URL,
        files=append_parts(metadata=print_metadata(), attachments=[]),
    )

    assert response.status_code == expected
    if expected == 200:
        assert folder_calls == [(7, "dokumentation", role)]
        assert [call[0] for call in storage.calls] == ["read"]
    else:
        assert folder_calls == []
        assert storage.calls == []


def test_pdf_print_historical_version_returns_exact_bytes_without_rendering(monkeypatch):
    historical = sites.render_pdf(blank_pdf(1), [printable_annotation()], False)

    class HistoricalStorage(RouteStorage):
        def read_pdf_from_folder(self, **kwargs):
            self.calls.append(("read", kwargs))
            return {
                "content": historical if kwargs.get("version_id") else self.content,
                "etag": '"current"',
                "filename": "Plan.pdf",
            }

    storage = HistoricalStorage()
    client, storage, _folders, commits, invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], storage
    )
    monkeypatch.setattr(
        sites,
        "render_pdf",
        lambda *_args: pytest.fail("Historische PDFs dürfen nicht neu gerendert werden."),
    )

    response = client.post(
        f"{PDF_PRINT_URL}?version_id=1.0",
        files=append_parts(
            metadata=print_metadata(
                annotations=[{"kind": "line"}],
                page_layout=[{"page": 1, "rotation": 90}],
                deleted_pages=[1],
            ),
            attachments=[],
        ),
    )

    assert response.status_code == 200, response.text
    assert response.content == historical
    historical_stamp = PdfReader(BytesIO(response.content)).pages[0]["/Annots"][0].get_object()
    assert historical_stamp["/F"] & 4
    assert response.headers["cache-control"] == "private, no-store"
    assert storage.calls[0][1]["version_id"] == "1.0"
    assert "expected_etag" not in storage.calls[0][1]
    assert commits == []
    assert invalidations == []


@pytest.mark.parametrize(
    ("parts", "expected", "detail"),
    [
        (
            append_parts(attachments=[], metadata_bytes=b"{kaputt"),
            422,
            "Druckmetadaten",
        ),
        (
            append_parts(
                metadata={"etag": '"current"', "annotations": []}, attachments=[]
            ),
            422,
            "Druckmetadaten",
        ),
        (
            append_parts(metadata=print_metadata(flatten=True), attachments=[]),
            422,
            "Druckmetadaten",
        ),
        (
            append_parts(metadata=print_metadata(flatten="false"), attachments=[]),
            422,
            "Druckmetadaten",
        ),
        (
            append_parts(metadata=print_metadata(unexpected=True), attachments=[]),
            422,
            "Druckmetadaten",
        ),
        (
            append_parts(metadata=print_metadata(page_counts=[1, 1]), attachments=[]),
            422,
            "Mindestens eine PDF-Datei",
        ),
        (
            append_parts(
                metadata=print_metadata(),
                attachments=[("Anhang.pdf", b"%PDF-attachment", "application/pdf")]
            ),
            422,
            "Seitenzahlen",
        ),
    ],
)
def test_pdf_print_rejects_invalid_multipart_contract(
    monkeypatch, parts, expected, detail
):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )

    response = client.post(PDF_PRINT_URL, files=parts)

    assert response.status_code == expected
    assert detail in response.json()["detail"]
    assert storage.calls == []


@pytest.mark.parametrize(
    "role,permissions,expected",
    [
        (UserRole.ADMIN, [], 200),
        (UserRole.PROJECT_MANAGER, [], 200),
        (UserRole.OFFICE, ["sites"], 200),
        (UserRole.OFFICE, ["calendar"], 403),
        (UserRole.MONTEUR, ["sites"], 403),
    ],
)
def test_pdf_append_requires_office_site_write_access(
    monkeypatch, role, permissions, expected
):
    client, storage, folder_calls, _commits, _invalidations = route_client(
        monkeypatch, role, permissions
    )
    monkeypatch.setattr(
        sites,
        "render_pdf_with_attachments",
        lambda *_args: b"%PDF-combined",
        raising=False,
    )
    response = client.put(PDF_APPEND_URL, files=append_parts())
    assert response.status_code == expected
    if expected == 200:
        assert folder_calls == [(7, "dokumentation", role)]
        assert [call[0] for call in storage.calls] == ["read", "save"]
    else:
        assert folder_calls == [] and storage.calls == []


def test_pdf_append_stale_etag_stops_before_editor_and_save(monkeypatch):
    class StaleStorage(RouteStorage):
        def read_pdf_from_folder(self, **kwargs):
            self.calls.append(("read", kwargs))
            raise HTTPException(409, "Die PDF-Datei wurde zwischenzeitlich geändert.")

    editor_calls = []
    storage = StaleStorage()
    client, _storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], storage
    )
    monkeypatch.setattr(
        sites,
        "render_pdf_with_attachments",
        lambda *args: editor_calls.append(args) or b"%PDF-combined",
        raising=False,
    )
    response = client.put(PDF_APPEND_URL, files=append_parts())
    assert response.status_code == 409
    assert [call[0] for call in storage.calls] == ["read"]
    assert editor_calls == []


@pytest.mark.parametrize(
    "parts,expected,detail",
    [
        (
            append_parts(metadata_name="meta.json"),
            415,
            "metadata.json",
        ),
        (
            append_parts(metadata_type="text/plain"),
            415,
            "application/json",
        ),
        (
            append_parts(metadata_bytes=b"{kaputt"),
            422,
            "Metadaten",
        ),
        (
            append_parts(metadata={"etag": '"current"'}),
            422,
            "Metadaten",
        ),
        (
            append_parts(metadata=append_metadata(page_counts=[3, 1, 2])),
            422,
            "Seitenzahlen",
        ),
        (
            append_parts(
                attachments=[("Anhang.txt", b"%PDF-data", "application/pdf")]
            ),
            415,
            "PDF-Datei",
        ),
        (
            append_parts(attachments=[("Anhang.pdf", b"kein pdf", "application/pdf")]),
            415,
            "gültige PDF",
        ),
    ],
)
def test_pdf_append_rejects_invalid_multipart_contract(
    monkeypatch, parts, expected, detail
):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    response = client.put(PDF_APPEND_URL, files=parts)
    assert response.status_code == expected
    assert detail in response.json()["detail"]
    assert not any(call[0] == "save" for call in storage.calls)


@pytest.mark.parametrize(
    "content_type", ["", "application/octet-stream", "application/pdf", "application/x-pdf"]
)
def test_pdf_append_accepts_common_pdf_transport_types(monkeypatch, content_type):
    client, _storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(
        sites,
        "render_pdf_with_attachments",
        lambda *_args: b"%PDF-combined",
    )
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            attachments=[("Finder-Anhang.PDF", b"%PDF-data", content_type)]
        ),
    )
    assert response.status_code == 200, response.text


def test_pdf_append_requires_at_least_one_file(monkeypatch):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    response = client.put(
        PDF_APPEND_URL,
        files=[
            (
                "metadata",
                ("metadata.json", json.dumps(append_metadata()).encode(), "application/json"),
            )
        ],
    )
    assert response.status_code == 422
    assert "Mindestens eine PDF-Datei" in response.json()["detail"]
    assert storage.calls == []


def test_pdf_append_enforces_file_count_and_byte_limits(monkeypatch):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(sites, "PDF_APPEND_MAX_FILES", 1)
    too_many = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata=append_metadata(page_counts=[3, 1, 1]),
            attachments=[
                ("A.pdf", b"%PDF-a", "application/pdf"),
                ("B.pdf", b"%PDF-b", "application/pdf"),
            ],
        ),
    )
    assert too_many.status_code == 413
    assert "höchstens 1 PDF-Anhänge" in too_many.json()["detail"]

    monkeypatch.setattr(sites, "PDF_APPEND_MAX_FILES", 20)
    monkeypatch.setattr(sites, "PDF_APPEND_MAX_TOTAL_BYTES", 8)
    too_large = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata=append_metadata(page_counts=[3, 1, 1]),
            attachments=[
                ("A.pdf", b"%PDF-a", "application/pdf"),
                ("B.pdf", b"%PDF-b", "application/pdf"),
            ],
        ),
    )
    assert too_large.status_code == 413
    assert "100 MiB" in too_large.json()["detail"]
    assert not any(call[0] == "save" for call in storage.calls)


def test_pdf_append_enforces_metadata_limit(monkeypatch):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"]
    )
    monkeypatch.setattr(sites, "PDF_APPEND_MAX_METADATA_BYTES", 4)
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(metadata_bytes=b"12345"),
    )
    assert response.status_code == 413
    assert "10 MiB" in response.json()["detail"]
    assert storage.calls == []


def test_pdf_version_list_preview_and_restore_contract(monkeypatch):
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, []
    )
    listed = client.get(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf/versions"
    )
    preview = client.get(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf/versions/1.0"
    )
    restored = client.post(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf/versions/1.0/restore",
        json={"etag": '"current"'},
    )
    assert listed.json() == [
        {"id": "2.0", "modified": None, "author": "Büro", "current": True}
    ]
    metadata, base_pdf = preview.content.split(b"\n", 1)
    assert json.loads(metadata)["etag"] == '"current"'
    assert json.loads(metadata)["annotations"] == [{"source": "%PDF-historical"}]
    assert base_pdf == b"%PDF-base"
    assert restored.json()["etag"] == '"restored"'
    assert storage.calls[-1] == (
        "restore",
        {
            "drive_id": "drive-1",
            "folder_item_id": "folder-1",
            "item_id": "pdf-1",
            "version_id": "1.0",
            "expected_etag": '"current"',
        },
    )


def test_real_editor_round_trip_is_exposed_in_binary_api_body(monkeypatch):
    storage = RouteStorage(blank_pdf(1))
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch,
        UserRole.OFFICE,
        ["sites"],
        storage,
        stub_split=False,
    )
    annotation = {
        "page": 1,
        "kind": "rectangle",
        "color": "#ff0000",
        "strokeWidth": 2.0,
        "points": [{"x": 10.0, "y": 20.0}, {"x": 80.0, "y": 100.0}],
    }
    saved = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={"etag": '"current"', "annotations": [annotation], "flatten": False},
    )
    assert saved.status_code == 200, saved.text
    rendered = storage.calls[-1][1]["content"]
    storage.content = rendered

    viewed = client.get("/sites/7/documents/folders/dokumentation/items/pdf-1/pdf")
    assert viewed.status_code == 200, viewed.text
    metadata_bytes, base_pdf = viewed.content.split(b"\n", 1)
    assert json.loads(metadata_bytes) == {
        "etag": '"current"',
        "is_einvoice": False,
        "annotations": [annotation],
    }
    assert base_pdf.startswith(b"%PDF-")
    assert b"/BEGProducer" not in base_pdf


@pytest.mark.parametrize("deleted_pages", [[True], ["1"], [0], [1, 1], [3], [1, 2]])
def test_invalid_page_deletions_never_reach_storage_write(monkeypatch, deleted_pages):
    client, storage, _, commits, _ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(blank_pdf(2))
    )
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={"etag": '"current"', "annotations": [], "deleted_pages": deleted_pages},
    )
    assert response.status_code == 422
    assert not any(action == "save" for action, _ in storage.calls)
    assert not commits


@pytest.mark.parametrize("operation", ["save", "copy", "append", "print"])
def test_current_pdf_routes_apply_deletions_before_final_annotations(monkeypatch, operation):
    client, storage, _, commits, _ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(blank_pdf(3)), stub_split=False
    )
    metadata = print_metadata(
        deleted_pages=[2],
        page_layout=[{"page": 3, "rotation": 90}, {"page": 1, "rotation": 0}],
        annotations=[printable_annotation(page=2)],
        flatten=operation == "copy",
    )
    if operation in {"append", "print"}:
        metadata["page_counts"] = [3, 1]
        metadata["deleted_pages"].append(4)
        parts = append_parts(metadata, [("Anhang.pdf", blank_pdf(1), "application/pdf")])
        if operation == "print":
            response = client.post(PDF_PRINT_URL, files=parts)
        else:
            response = client.put(PDF_APPEND_URL, files=parts)
    else:
        response = client.put(
            "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf", json=metadata
        )
    assert response.status_code == 200, response.text
    if operation == "print":
        assert [action for action, _ in storage.calls] == ["read"]
        pdf = response.content
    else:
        action, saved = storage.calls[-1]
        assert action == "save" and saved["flatten"] == (operation == "copy")
        pdf = saved["content"]
    pages = PdfReader(BytesIO(pdf)).pages
    assert [page.rotation for page in pages] == [90, 0]
    assert not pages[0].get("/Annots")
    if operation == "copy":
        assert pages[1].get_contents().get_data()
    else:
        assert pages[1]["/Annots"][0].get_object()["/Subtype"] == "/Stamp"
    assert bool(commits) == (operation == "copy")


def test_real_pdf_print_marks_beg_stamps_printable_without_persisting(monkeypatch):
    original = blank_pdf(1)
    storage = RouteStorage(original)
    client, storage, _folders, commits, invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"], storage, stub_split=False
    )
    annotation = printable_annotation(kind="rectangle", color="#ff0000")

    response = client.post(
        PDF_PRINT_URL,
        files=append_parts(
            metadata=print_metadata(annotations=[annotation]), attachments=[]
        ),
    )

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == "inline; filename*=UTF-8''Plan.pdf"
    assert response.headers["cache-control"] == "private, no-store"
    page = PdfReader(BytesIO(response.content)).pages[0]
    stamp = page["/Annots"][0].get_object()
    assert stamp["/Subtype"] == "/Stamp"
    assert stamp["/F"] & 4
    assert stamp["/AP"]["/N"].get_object().get_data()
    assert storage.content == original
    assert [call[0] for call in storage.calls] == ["read"]
    assert storage.calls[0][1]["expected_etag"] == '"current"'
    assert commits == []
    assert invalidations == []


def test_real_pdf_print_reorders_rotates_and_appends_without_persisting(monkeypatch):
    original = blank_pdf(1)
    storage = RouteStorage(original)
    client, storage, _folders, commits, invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], storage, stub_split=False
    )
    annotation = printable_annotation(viewRotation=90)
    page_layout = [
        {"page": 2, "rotation": 90},
        {"page": 1, "rotation": 180},
    ]

    response = client.post(
        PDF_PRINT_URL,
        files=append_parts(
            metadata=print_metadata(
                annotations=[annotation],
                page_counts=[1, 1],
                page_layout=page_layout,
            ),
            attachments=[("Anhang.pdf", blank_pdf(1), "application/pdf")],
        ),
    )

    assert response.status_code == 200, response.text
    reader = PdfReader(BytesIO(response.content))
    assert len(reader.pages) == 2
    assert [int(page.get("/Rotate", 0)) % 360 for page in reader.pages] == [90, 180]
    stamp = reader.pages[0]["/Annots"][0].get_object()
    assert stamp["/F"] & 4
    assert storage.content == original
    assert [call[0] for call in storage.calls] == ["read"]
    assert commits == []
    assert invalidations == []


def test_real_editor_append_route_combines_pages_and_continuous_annotations(monkeypatch):
    storage = RouteStorage(blank_pdf(1))
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], storage, stub_split=False
    )
    annotation = {
        "page": 3,
        "kind": "rectangle",
        "color": "#ff0000",
        "strokeWidth": 2.0,
        "points": [{"x": 10.0, "y": 20.0}, {"x": 80.0, "y": 100.0}],
    }
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata=append_metadata(annotations=[annotation], page_counts=[1, 2]),
            attachments=[("Zwei Seiten.pdf", blank_pdf(2), "application/pdf")],
        ),
    )
    assert response.status_code == 200, response.text
    combined = storage.calls[-1][1]["content"]
    assert len(PdfReader(BytesIO(combined)).pages) == 3
    _base, annotations = sites.split_pdf(combined)
    assert annotations == [annotation]


def test_real_editor_append_rejects_incorrect_reported_page_counts(monkeypatch):
    storage = RouteStorage(blank_pdf(1))
    client, storage, _folders, _commits, _invalidations = route_client(
        monkeypatch, UserRole.OFFICE, ["sites"], storage
    )
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            metadata=append_metadata(annotations=[], page_counts=[1, 2]),
            attachments=[("Eine Seite.pdf", blank_pdf(1), "application/pdf")],
        ),
    )
    assert response.status_code == 409
    assert "Seitenzahl" in response.json()["detail"]
    assert [call[0] for call in storage.calls] == ["read"]
