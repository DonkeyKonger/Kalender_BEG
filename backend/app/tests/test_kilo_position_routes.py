from datetime import date
from io import BytesIO
from types import SimpleNamespace

import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pypdf import PdfReader
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.dependencies import get_current_user
from app.api.price_catalog import price_service
from app.api.routes import kilo_positions, sites
from app.core.database import get_db
from app.models import Base
from app.models.assignment import Assignment
from app.models.enums import UserRole
from app.models.person import Person
from app.models.site import Site
from app.models.user import User
from app.services.kilo_catalog import build_kilo_catalog
from app.services.project_folder_service import ProjectFolderService
from app.services.project_storage_service import ProjectStorageService
from app.tests.test_project_storage_service import enabled_config


class KiloGraph:
    def __init__(self):
        self.items = {
            "kilo": dict(id="kilo", name="2. Kilopositionen", folder={}, parentReference={"id": "root"}),
            "foreign": dict(id="foreign", name="2. Kilopositionen", folder={}, parentReference={"id": "other-root"}),
            "nested": dict(id="nested", name="2. Kilopositionen", folder={}, parentReference={"id": "kilo"}),
            "wrong-name": dict(id="wrong-name", name="3. Lieferscheine", folder={}, parentReference={"id": "root"}),
            "file": dict(id="file", name="2. Kilopositionen", file={}, parentReference={"id": "root"}),
        }
        self.writes = []

    def get(self, path):
        item_id = path.split("/items/")[1].split("?")[0]
        if item_id == "root/children":
            return {"value": [item for item in self.items.values() if item["parentReference"]["id"] == "root"]}
        return self.items[item_id]

    def put_content(self, path, data, content_type):
        self.writes.append((path, data, content_type))
        return {"id": "document-1", "name": "261214_Kilopositionen_A_1.pdf", "file": {"mimeType": content_type}}


@pytest.fixture
def setup(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    graph = KiloGraph()
    storage = ProjectStorageService(graph_client=graph, config=enabled_config())
    catalog = {
        "revision": "revision-1", "casefold": {},
        "rows": [row.to_api() for row in build_kilo_catalog(pd.DataFrame([
            {"Artikelnummer": "111", "Kurzbezeichnung": "RKSM 620", "Einheit": "MTR",
             "Bezeichnung": "Kabelrinne\nGewicht: 132,131 per 100"},
            {"Artikelnummer": "222", "Kurzbezeichnung": "Klemme", "Einheit": "PAAR"},
        ]))],
    }
    catalog_checks = []

    def read_catalog(*, fresh=False):
        catalog_checks.append(fresh)
        return catalog

    app = FastAPI()
    app.include_router(kilo_positions.router)
    app.include_router(sites.router)
    monkeypatch.setattr(kilo_positions, "ProjectStorageService", lambda: storage)
    monkeypatch.setattr(sites, "ProjectStorageService", lambda: storage)
    with Session(engine) as db:
        user = User(username="pl", display_name="Leitung", password_hash="x", role=UserRole.PROJECT_MANAGER)
        site = Site(name="Beispiel", site_number="8000", customer="Kunde", project_folder_structure_version=2)
        db.add_all([user, site])
        db.commit()
        root = ProjectFolderService(db).get_project_folder_for_site_by_key(site.id, "aufmass", user)
        root.external_item_id = "root"
        root.external_drive_id = "drive"
        db.commit()
        app.dependency_overrides[get_db] = lambda: db
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[price_service] = lambda: SimpleNamespace(kilo_catalog=read_catalog)
        yield SimpleNamespace(
            db=db, catalog_checks=catalog_checks, client=TestClient(app), graph=graph, user=user, site=site, catalog=catalog,
            url=f"/sites/{site.id}/kilo-positions",
            payload={
                "folder_item_id": "kilo", "sheet": "A / 1", "date": "2026-12-14",
                "revision": "revision-1",
                "rows": [
                    {"position": 2, "article_number": "111", "quantity": "10"},
                    {"position": 23, "article_number": "222", "quantity": "10"},
                ],
            },
        )
    engine.dispose()


def test_create_pdf_from_canonical_values_in_direct_folder(setup):
    catalog = setup.client.get(setup.url + "/catalog").json()
    assert catalog == setup.catalog
    assert [row["unit"] for row in catalog["rows"]] == ["m", "paar"]
    assert setup.client.get(setup.url + "/catalog?refresh=true").json() == setup.catalog
    response = setup.client.post(setup.url, json=setup.payload)
    assert setup.catalog_checks == [False, True, True]
    assert response.status_code == 201, response.text
    assert response.json()["id"] == "document-1"
    (path, data, mime), = setup.graph.writes
    assert path == "/drives/drive/items/kilo:/261214_Kilopositionen_A_1.pdf:/content?@microsoft.graph.conflictBehavior=rename"
    assert mime == "application/pdf"
    reader = PdfReader(BytesIO(data))
    # pypdf trennt Tabellenzellen je nach Version mit Leerzeichen oder Zeilenumbrüchen.
    text = " ".join(reader.pages[0].extract_text().split())
    assert "2 111 RKSM 620 10 m 13,21" in text
    assert "23 222 Klemme 10 paar -" in text
    assert text.split().count("13,21") == 2  # Position und Summe
    for value in ["Beispiel", "A / 1", "14.12.2026"]:
        assert value in text


@pytest.mark.parametrize("role,permissions,expected", [
    (UserRole.ADMIN, [], 200), (UserRole.PROJECT_MANAGER, [], 200),
    (UserRole.OFFICE, ["sites"], 200), (UserRole.OFFICE, ["calendar"], 403),
    (UserRole.MONTEUR, [], 403),
])
def test_kilo_role_scoping(setup, role, permissions, expected):
    setup.user.role = role
    setup.user.office_page_permissions = permissions
    setup.db.commit()
    assert setup.client.get(setup.url + "/catalog").status_code == expected
    assert setup.client.post(setup.url, json=setup.payload).status_code == (201 if expected == 200 else 403)


@pytest.mark.parametrize("change,status", [
    ({"revision": "old"}, 409), ({"sheet": " "}, 422), ({"rows": []}, 422),
    ({"rows": [{"position": 1, "article_number": "unknown", "quantity": "10"}]}, 422),
    ({"rows": [{"position": 1, "article_number": "111", "quantity": "-1"}]}, 422),
    ({"rows": [{"position": 1, "article_number": "111", "quantity": "10", "weight": 9}]}, 422),
    ({"rows": [{"position": 1, "article_number": "111", "quantity": "10"}] * 24}, 422),
    ({"rows": [{"position": 4, "article_number": "111", "quantity": "1"}] * 2}, 422),
    ({"rows": [{"position": 24, "article_number": "111", "quantity": "1"}]}, 422),
    *[({"folder_item_id": key}, 404) for key in ["foreign", "nested", "wrong-name", "file"]],
])
def test_invalid_submissions_never_upload(setup, change, status):
    result = setup.client.post(setup.url, json={**setup.payload, **change})
    assert result.status_code == status, result.text
    assert not setup.graph.writes


@pytest.mark.parametrize("version,folder_key", [(1, None), (2, "kilopositionen")])
def test_only_standard_folders_enable_creation(setup, version, folder_key):
    setup.site.project_folder_structure_version = version
    setup.db.commit()
    path = f"/sites/{setup.site.id}/documents/folders/aufmass/children"
    response = setup.client.get(path)
    assert response.status_code == 200, response.text
    items = {item["id"]: item for item in response.json()["items"]}
    assert items["kilo"]["standard_folder_key"] == folder_key
    assert items["file"]["standard_folder_key"] is None
    if version == 1:
        assert setup.client.get(setup.url + "/catalog").status_code == 404
        assert setup.client.post(setup.url, json=setup.payload).status_code == 404
        assert not setup.graph.writes


@pytest.fixture
def mobile(setup):
    worker = Person(first_name="Max", last_name="Monteur", display_name="Max Monteur", short_code="MM")
    setup.user.role = UserRole.MONTEUR
    setup.user.person = worker
    assignment = Assignment(
        site=setup.site, person=worker, start_date=date(2026, 12, 14), end_date=date(2026, 12, 15),
    )
    setup.db.add(assignment)
    setup.db.commit()
    setup.mobile_url = f"/me/assignments/{assignment.id}/kilo-positions"
    return setup


def test_mobile_catalog_and_pdf_use_the_same_canonical_articles_and_folder(mobile):
    assert mobile.client.get(mobile.url + "/catalog").status_code == 403
    assert mobile.client.post(mobile.url, json=mobile.payload).status_code == 403
    catalog = mobile.client.get(mobile.mobile_url + "/catalog").json()
    assert catalog == mobile.catalog
    assert set(catalog["rows"][0]) == {
        "article_number", "description", "unit", "weight_kg", "weight_basis", "search_text",
    }
    response = mobile.client.post(mobile.mobile_url, json=mobile.payload)
    assert response.status_code == 201, response.text
    assert response.json()["name"] == "261214_Kilopositionen_A_1.pdf"
    (path, data, mime), = mobile.graph.writes
    assert path.startswith("/drives/drive/items/kilo:/")
    assert mime == "application/pdf"
    text = " ".join(PdfReader(BytesIO(data)).pages[0].extract_text().split())
    assert "2 111 RKSM 620 10 m 13,21" in text
    assert "23 222 Klemme 10 paar -" in text


@pytest.mark.parametrize("reason, status", [
    ("different_worker", 404), ("no_person", 403), ("hidden", 403),
    ("legacy", 404), ("office", 403), ("password_change", 403),
])
def test_mobile_catalog_and_save_require_own_assignment_and_visible_standard_folder(mobile, reason, status):
    if reason == "different_worker":
        mobile.user.person = Person(first_name="Joe", last_name="Test", display_name="Joe Test", short_code="JT")
    elif reason == "no_person":
        mobile.user.person = None
    elif reason == "hidden":
        root = ProjectFolderService(mobile.db).get_project_folder_for_site_by_key(mobile.site.id, "aufmass", mobile.user)
        root.monteur_visibility_override = False
    elif reason == "legacy":
        mobile.site.project_folder_structure_version = 1
    elif reason == "office":
        mobile.user.role = UserRole.OFFICE
    elif reason == "password_change":
        mobile.user.must_change_password = True
    mobile.db.commit()
    assert mobile.client.get(mobile.mobile_url + "/catalog").status_code == status
    assert mobile.client.post(mobile.mobile_url, json=mobile.payload).status_code == status
    assert not mobile.catalog_checks
    assert not mobile.graph.writes


@pytest.mark.parametrize("change,status", [
    ({"revision": "stale"}, 409), ({"site_id": 99}, 422),
    ({"rows": [{"position": 1, "article_number": "111", "quantity": "10", "weight": 99}]}, 422),
    *[({"folder_item_id": key}, 404) for key in ["foreign", "nested", "wrong-name", "file"]],
])
def test_invalid_mobile_submissions_never_upload(mobile, change, status):
    result = mobile.client.post(mobile.mobile_url, json={**mobile.payload, **change})
    assert result.status_code == status, result.text
    assert not mobile.graph.writes
