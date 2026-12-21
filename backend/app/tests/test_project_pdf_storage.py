from urllib.parse import unquote

import pytest
from fastapi import HTTPException

from app.services.microsoft_graph_client import MicrosoftGraphRequestError
from app.services.project_storage_service import ProjectStorageService
from app.tests.test_project_storage_service import enabled_config


class PdfGraph:
    def __init__(self):
        self.etag = '"v1"'
        self.metadata_reads = 0
        self.race_on_read = False
        self.versions_available = True
        self.copy_conflicts = 0
        self.gets = []
        self.contents = []
        self.puts = []
        self.items = {
            "folder-1": {"id": "folder-1", "name": "Dokumentation", "folder": {}},
            "nested-1": {
                "id": "nested-1",
                "name": "Pläne",
                "folder": {},
                "parentReference": {"id": "folder-1", "driveId": "drive-1"},
            },
            "pdf-1": {
                "id": "pdf-1",
                "name": "Plan.pdf",
                "file": {"mimeType": "application/pdf"},
                "parentReference": {"id": "nested-1", "driveId": "drive-1"},
            },
            "text-1": {
                "id": "text-1",
                "name": "Plan.txt",
                "file": {"mimeType": "text/plain"},
                "parentReference": {"id": "nested-1", "driveId": "drive-1"},
            },
            "foreign-1": {
                "id": "foreign-1",
                "name": "Fremd.pdf",
                "file": {"mimeType": "application/pdf"},
                "parentReference": {"id": "outside", "driveId": "drive-1"},
            },
            "outside": {"id": "outside", "name": "Extern", "folder": {}},
        }

    def get(self, path):
        self.gets.append(path)
        bare = path.split("?", 1)[0]
        if bare.endswith("/versions"):
            if not self.versions_available:
                raise MicrosoftGraphRequestError(403, "private")
            return {
                "value": [
                    {
                        "id": "2.0",
                        "lastModifiedDateTime": "2026-12-16T12:00:00Z",
                        "lastModifiedBy": {"user": {"displayName": "Erika Büro"}},
                    },
                    {"id": "1.0", "lastModifiedDateTime": None},
                ]
            }
        if "/children" in bare:
            return {"value": [{"id": "pdf-1", "name": "Plan.pdf", "file": {"mimeType": "application/pdf"}}]}
        item_id = unquote(bare.split("/items/", 1)[1])
        item = dict(self.items[item_id])
        if item_id == "pdf-1":
            self.metadata_reads += 1
            if self.race_on_read and self.metadata_reads > 1:
                self.etag = '"v2"'
            item["eTag"] = self.etag
        return item

    def get_content(self, path):
        self.contents.append(path)
        if "/versions/1.0/" in path:
            return b"%PDF-old", "application/octet-stream"
        return b"%PDF-current", "application/pdf"

    def put_content(
        self, path, content, content_type=None, *, if_match=None, if_none_match=None
    ):
        self.puts.append((path, content, content_type, if_match, if_none_match))
        if ":/" not in path:
            if if_match != self.etag:
                raise MicrosoftGraphRequestError(412, "private")
            self.etag = '"v2"'
            return {**self.items["pdf-1"], "eTag": self.etag, "size": len(content)}
        if self.copy_conflicts:
            self.copy_conflicts -= 1
            raise MicrosoftGraphRequestError(409, "private")
        encoded_name = path.split(":/", 1)[1].split(":/content", 1)[0]
        name = unquote(encoded_name)
        return {
            "id": "copy-1",
            "name": name,
            "eTag": '"copy-v1"',
            "size": len(content),
            "file": {"mimeType": "application/pdf"},
            "parentReference": {"id": "nested-1", "driveId": "drive-1"},
        }


def service(graph=None):
    return ProjectStorageService(config=enabled_config(), graph_client=graph or PdfGraph())


def test_reads_stable_current_and_historical_pdf_with_current_etag():
    graph = PdfGraph()
    current = service(graph).read_pdf_from_folder(
        drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1"
    )
    historical = service(graph).read_pdf_from_folder(
        drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1", version_id="1.0"
    )
    assert current["content"] == b"%PDF-current"
    assert historical["content"] == b"%PDF-old"
    assert current["etag"] == historical["etag"] == '"v1"'
    assert graph.contents[-1] == "/drives/drive-1/items/pdf-1/versions/1.0/content"


@pytest.mark.parametrize("item_id,expected", [("foreign-1", 404), ("text-1", 415)])
def test_read_rejects_foreign_paths_and_non_pdf_files(item_id, expected):
    graph = PdfGraph()
    with pytest.raises(HTTPException) as error:
        service(graph).read_pdf_from_folder(
            drive_id="drive-1", folder_item_id="folder-1", item_id=item_id
        )
    assert error.value.status_code == expected
    assert graph.contents == []


def test_read_detects_etag_race_after_content_download():
    graph = PdfGraph()
    graph.race_on_read = True
    with pytest.raises(HTTPException) as error:
        service(graph).read_pdf_from_folder(
            drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1"
        )
    assert error.value.status_code == 409


def test_normal_save_preserves_item_and_uses_graph_if_match_after_version_check():
    graph = PdfGraph()
    result = service(graph).save_pdf_to_folder(
        drive_id="drive-1",
        folder_item_id="folder-1",
        item_id="pdf-1",
        expected_etag='"v1"',
        content=b"%PDF-updated",
        flatten=False,
    )
    assert result["etag"] == '"v2"'
    assert result["item"]["id"] == "pdf-1"
    assert any("/pdf-1/versions?" in path for path in graph.gets)
    assert graph.puts == [
        ("/drives/drive-1/items/pdf-1/content", b"%PDF-updated", "application/pdf", '"v1"', None)
    ]


def test_original_is_not_changed_when_version_history_is_unavailable():
    graph = PdfGraph()
    graph.versions_available = False
    with pytest.raises(HTTPException) as error:
        service(graph).save_pdf_to_folder(
            drive_id="drive-1",
            folder_item_id="folder-1",
            item_id="pdf-1",
            expected_etag='"v1"',
            content=b"%PDF-updated",
            flatten=False,
        )
    assert error.value.status_code == 502
    assert "nicht geändert" in error.value.detail
    assert graph.puts == []


@pytest.mark.parametrize(
    "filename,expected",
    [
        ("2. Teilrechnung_1260598.pdf", "2. Teilrechnung_1260598_Sicherheitskopie.pdf"),
        ("Pläne & Maße.V2.PDF", "Pläne & Maße.V2_Sicherheitskopie.pdf"),
        ("A" * 150 + ".pdf", "A" * 150 + "_Sicherheitskopie.pdf"),
        ("B" * 251 + ".pdf", "B" * (255 - len("_Sicherheitskopie.pdf")) + "_Sicherheitskopie.pdf"),
    ],
)
def test_flatten_names_copy_after_source(filename, expected):
    graph = PdfGraph()
    graph.items["pdf-1"]["name"] = filename
    result = service(graph).save_pdf_to_folder(
        drive_id="drive-1",
        folder_item_id="folder-1",
        item_id="pdf-1",
        expected_etag='"v1"',
        content=b"%PDF-flat",
        flatten=True,
    )
    assert result["item"]["name"] == expected
    assert graph.items["pdf-1"]["name"] == filename
    assert len(graph.puts) == 1


def test_flatten_creates_race_safe_unique_copy_in_actual_subfolder_without_versions(monkeypatch):
    graph = PdfGraph()
    graph.versions_available = False
    graph.copy_conflicts = 1
    storage = service(graph)
    monkeypatch.setattr(
        storage, "list_folder_children", lambda **kwargs: [{"name": "plan_sicherheitskopie.PDF"}]
    )
    result = storage.save_pdf_to_folder(
        drive_id="drive-1",
        folder_item_id="folder-1",
        item_id="pdf-1",
        expected_etag='"v1"',
        content=b"%PDF-flat",
        flatten=True,
    )
    assert result["item"]["id"] == "copy-1"
    assert "Plan_Sicherheitskopie_2.pdf" in graph.puts[0][0]
    assert result["item"]["name"] == "Plan_Sicherheitskopie_3.pdf"
    assert all("/items/nested-1:/" in call[0] for call in graph.puts)
    assert all(call[4] == "*" and "conflictBehavior=fail" in call[0] for call in graph.puts)
    assert not any("/versions?" in path for path in graph.gets)


def test_lists_versions_and_marks_newest_as_current():
    versions = service().list_pdf_versions(
        drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1"
    )
    assert versions == [
        {
            "id": "2.0",
            "modified": "2026-12-16T12:00:00Z",
            "author": "Erika Büro",
            "current": True,
        },
        {"id": "1.0", "modified": None, "author": None, "current": False},
    ]


def test_history_includes_oldest_version_across_pages_but_write_check_only_loads_first():
    graph = PdfGraph()
    get = graph.get
    collection = "/drives/drive-1/items/pdf-1/versions"
    calls = []

    def paged(path):
        if not path.startswith(collection):
            return get(path)
        calls.append(path)
        if "skiptoken" in path:
            return {"value": [{"id": "1.0"}]}
        return {
            "value": [{"id": "2.0"}],
            "@odata.nextLink": "https://graph.microsoft.com/v1.0" + collection + "?$skiptoken=1",
        }

    graph.get = paged
    storage = service(graph)
    versions = storage.list_pdf_versions(drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1")
    assert [(v["id"], v["current"]) for v in versions] == [("2.0", True), ("1.0", False)]
    calls.clear()
    storage.save_pdf_to_folder(
        drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1",
        expected_etag='"v1"', content=b"%PDF-updated", flatten=False,
    )
    assert calls == [collection + "?$select=id"]


def test_restore_reads_version_then_replaces_current_item_with_if_match():
    from app.tests.test_project_pdf_routes import blank_pdf

    graph = PdfGraph()
    old = blank_pdf(1)
    graph.get_content = lambda path: (old if "/versions/" in path else blank_pdf(2), "application/pdf")
    result = service(graph).restore_pdf_version(
        drive_id="drive-1",
        folder_item_id="folder-1",
        item_id="pdf-1",
        version_id="1.0",
        expected_etag='"v1"',
    )
    assert result["item"]["id"] == "pdf-1"
    assert graph.puts[0][1] == old
    assert graph.puts[0][3] == '"v1"'
