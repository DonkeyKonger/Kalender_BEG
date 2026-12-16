from io import BytesIO
import json
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.api.dependencies import get_current_app_user
from app.api.routes import sites
from app.core.database import get_db
from app.models.enums import UserRole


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
            "item": {"id": item_id, "name": "Plan_fest.pdf" if kwargs["flatten"] else "Plan.pdf"},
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
            return SimpleNamespace(external_drive_id="drive-1", external_item_id="folder-1")

    monkeypatch.setattr(sites, "ProjectFolderService", Folders)
    monkeypatch.setattr(sites, "ProjectStorageService", lambda: storage)
    monkeypatch.setattr(sites, "invalidate_site_counts", lambda db, site_id: invalidations.append(site_id))
    if stub_split:
        monkeypatch.setattr(
            sites,
            "split_pdf",
            lambda data: (b"%PDF-base", [{"source": data.decode("ascii")}]),
        )
    app = FastAPI()
    app.include_router(sites.router)
    app.dependency_overrides[get_db] = lambda: SimpleNamespace(commit=lambda: commits.append(True))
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
        lambda data, annotations, mode: rendered.append((data, annotations, mode)) or b"%PDF-rendered",
    )
    response = client.put(
        "/sites/7/documents/folders/dokumentation/items/pdf-1/pdf",
        json={"etag": '"current"', "annotations": [{"type": "ink"}], "flatten": flatten},
    )
    assert response.status_code == 200
    assert rendered == [(b"%PDF-annotated", [{"type": "ink"}], flatten)]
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
    output = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=300)
    writer.write(output)
    storage = RouteStorage(output.getvalue())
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
        "annotations": [annotation],
    }
    assert base_pdf.startswith(b"%PDF-")
    assert b"/BEGProducer" not in base_pdf
