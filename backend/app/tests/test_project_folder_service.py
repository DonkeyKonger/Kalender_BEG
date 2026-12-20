import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.models import Base
from app.models.enums import SiteLocationStatus, SiteStatus, UserRole
from app.models.project_folder import ProjectFolder
from app.models.site import Site
from app.models.user import User
from app.services.project_folder_service import ProjectFolderService
from app.services.project_folder_template import (
    CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION,
    get_nested_project_folder_templates,
    get_project_folder_templates,
)
from app.schemas.photo import PhotoCaptionUpdate


def db_session():
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    return Session(engine)


def create_site(db: Session, *, folder_structure_version: int = 1) -> Site:
    site = Site(
        name="Testbaustelle",
        status=SiteStatus.ACTIVE,
        location_status=SiteLocationStatus.UNCHECKED,
        project_folder_structure_version=folder_structure_version,
    )
    db.add(site)
    db.flush()
    return site


def user(role: UserRole) -> User:
    return User(
        username=f"{role.value}-user",
        display_name="Test",
        password_hash="x",
        role=role,
        is_active=True,
    )


def test_default_project_folders_are_created_once():
    db = db_session()
    site = create_site(db)
    service = ProjectFolderService(db)

    first = service.create_default_project_folders_for_site(site.id)
    second = service.create_default_project_folders_for_site(site.id)
    stored_count = len(
        db.scalars(select(ProjectFolder).where(ProjectFolder.site_id == site.id)).all()
    )

    assert len(first) == 15
    assert len(second) == 15
    assert stored_count == 15


def test_current_project_folder_structure_has_fourteen_roots_and_preserves_standard_children():
    db = db_session()
    site = create_site(db, folder_structure_version=CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION)

    folders = ProjectFolderService(db).create_default_project_folders_for_site(site.id)

    assert [folder.sort_order for folder in folders] == list(range(1, 15))
    assert [(folder.name, folder.folder_key) for folder in folders[10:]] == [
        ("Nachunternehmer", "nachunternehmer"),
        ("Lagerbestellungen", "lagerbestellungen"),
        ("Fotos", "fotos"),
        ("Mails", "mails"),
    ]
    assert [(folder.sort_order, folder.name, folder.folder_key) for folder in folders] == [
        (template["sort_order"], template["name"], template["folder_key"])
        for template in get_project_folder_templates(CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION)
    ]
    assert [
        (template["parent_folder_key"], template["name"], template["folder_key"])
        for template in get_nested_project_folder_templates(
            CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION
        )
    ] == [
        ("angebote", "1. Nachtragsangebote", "nachtragsangebote"),
        ("aufmass", "1. Zusatzaufträge", "zusatzauftraege"),
        ("aufmass", "2. Kilopositionen", "kilopositionen"),
        ("aufmass", "3. Lieferscheine", "lieferscheine"),
        ("dokumentation", "1. Zeitenlisten", "zeitenlisten"),
    ]
    assert {folder.folder_key for folder in folders}.isdisjoint(
        {"nachtragsangebote", "schriftverkehr"}
    )


def test_legacy_site_stays_on_legacy_structure_after_current_version_exists():
    db = db_session()
    site = create_site(db)
    service = ProjectFolderService(db)
    original = service.create_default_project_folders_for_site(site.id)
    original_ids = {folder.folder_key: folder.id for folder in original}

    repeated = service.create_default_project_folders_for_site(site.id)

    assert len(repeated) == 15
    assert {folder.folder_key: folder.id for folder in repeated} == original_ids
    assert next(folder for folder in repeated if folder.folder_key == "aufmass").name == "Aufmass"
    assert next(folder for folder in repeated if folder.folder_key == "schriftverkehr").is_active


def test_default_project_folders_normalize_legacy_auftraege_name():
    db = db_session()
    site = create_site(db)
    legacy_folder = ProjectFolder(
        site_id=site.id,
        sort_order=3,
        name="Auftraege",
        folder_key="auftraege",
        is_active=True,
    )
    db.add(legacy_folder)
    db.flush()

    folders = ProjectFolderService(db).create_default_project_folders_for_site(site.id)

    auftraege = next(folder for folder in folders if folder.folder_key == "auftraege")
    assert auftraege.name == "Aufträge"
    assert legacy_folder.name == "Aufträge"


@pytest.mark.parametrize("version, expected_root_count", [(1, 15), (2, 14)])
def test_project_folder_visibility_by_role(version, expected_root_count):
    db = db_session()
    site = create_site(db, folder_structure_version=version)
    service = ProjectFolderService(db)
    service.create_default_project_folders_for_site(site.id)

    admin_folders = service.get_visible_project_folders_for_site(site.id, user(UserRole.ADMIN))
    monteur_folders = service.get_visible_project_folders_for_site(site.id, user(UserRole.MONTEUR))

    assert len(admin_folders) == expected_root_count
    assert [folder.folder_key for folder in monteur_folders] == [
        "terminplan",
        "aufmass",
        "dokumentation",
        "zeichnungen",
        "fotos",
    ]


@pytest.mark.parametrize("version", [1, 2])
def test_direct_folder_access_blocks_disallowed_role(version):
    db = db_session()
    site = create_site(db, folder_structure_version=version)
    service = ProjectFolderService(db)
    service.create_default_project_folders_for_site(site.id)
    folder = db.scalar(select(ProjectFolder).where(ProjectFolder.folder_key == "angebote"))
    assert folder is not None

    with pytest.raises(HTTPException) as error:
        service.get_project_folder(folder.id, user(UserRole.MONTEUR))

    assert error.value.status_code == 403


@pytest.mark.parametrize("version", [1, 2])
def test_folder_response_marks_exactly_the_folders_monteurs_can_access(monkeypatch, version):
    from app.api.routes import sites
    from app.services.project_folder_service import role_can_access_project_folder

    db = db_session()
    site = create_site(db, folder_structure_version=version)
    monkeypatch.setattr(sites, "cached_counts", lambda *_args: {})
    response = sites.list_project_folders(site.id, current_user=user(UserRole.ADMIN), db=db)
    actual_visible = ProjectFolderService(db).get_visible_project_folders_for_site(site.id, user(UserRole.MONTEUR))
    assert {folder.folder_key for folder in response if folder.visible_for_monteurs} == {
        folder.folder_key for folder in actual_visible
    }
    assert len([folder for folder in response if folder.visible_for_monteurs]) == 5
    assert all("visible_for_monteurs" in folder.model_dump() for folder in response)
    assert not role_can_access_project_folder(UserRole.MONTEUR, ProjectFolder(folder_key="unknown", is_active=True))
    assert not role_can_access_project_folder(UserRole.MONTEUR, ProjectFolder(folder_key="fotos", is_active=False))


def test_attach_external_subfolders_updates_matching_logical_folders():
    db = db_session()
    site = create_site(db)
    service = ProjectFolderService(db)
    service.create_default_project_folders_for_site(site.id)

    service.attach_external_subfolders_for_site(
        site.id,
        [
            {
                "sort_order": 1,
                "id": "sp-folder-1",
                "web_url": "https://example.invalid/01_Angebote",
            },
            {
                "sort_order": 5,
                "id": "sp-folder-5",
                "web_url": "https://example.invalid/05_Terminplan",
            },
        ],
        drive_id="drive-1",
    )

    angebote = db.scalar(
        select(ProjectFolder).where(ProjectFolder.site_id == site.id, ProjectFolder.sort_order == 1)
    )
    terminplan = db.scalar(
        select(ProjectFolder).where(ProjectFolder.site_id == site.id, ProjectFolder.sort_order == 5)
    )
    assert angebote is not None
    assert terminplan is not None
    assert angebote.external_provider == "sharepoint"
    assert angebote.external_drive_id == "drive-1"
    assert angebote.external_item_id == "sp-folder-1"
    assert angebote.external_web_url == "https://example.invalid/01_Angebote"
    assert terminplan.external_web_url == "https://example.invalid/05_Terminplan"


def test_attach_external_subfolders_prefers_folder_key_over_version_specific_sort_order():
    db = db_session()
    site = create_site(db, folder_structure_version=CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION)
    service = ProjectFolderService(db)
    service.create_default_project_folders_for_site(site.id)

    service.attach_external_subfolders_for_site(
        site.id,
        [
            {
                "folder_key": "terminplan",
                "sort_order": 5,
                "id": "v2-terminplan",
                "web_url": "https://example.invalid/04_Terminplan",
            },
            {
                "folder_key": "nachtragsangebote",
                "sort_order": 2,
                "id": "legacy-nachtragsangebote",
                "web_url": "https://example.invalid/02_Nachtragsangebote",
            },
        ],
        drive_id="drive-v2",
    )

    terminplan = db.scalar(
        select(ProjectFolder).where(
            ProjectFolder.site_id == site.id,
            ProjectFolder.folder_key == "terminplan",
        )
    )
    rechnungen = db.scalar(
        select(ProjectFolder).where(
            ProjectFolder.site_id == site.id,
            ProjectFolder.folder_key == "rechnungen",
        )
    )
    auftraege = db.scalar(
        select(ProjectFolder).where(
            ProjectFolder.site_id == site.id,
            ProjectFolder.folder_key == "auftraege",
        )
    )
    assert terminplan is not None and terminplan.external_item_id == "v2-terminplan"
    assert terminplan.external_drive_id == "drive-v2"
    assert rechnungen is not None and rechnungen.external_item_id is None
    assert auftraege is not None and auftraege.external_item_id is None


def test_project_document_captions_are_persisted_attached_and_removable():
    db = db_session()
    site = create_site(db)
    service = ProjectFolderService(db)

    saved = service.update_document_caption(
        site_id=site.id,
        folder_key="fotos",
        item_id="sharepoint-photo-1",
        caption="Montierte Kabelrinne",
    )
    items = service.add_document_captions(
        site_id=site.id,
        folder_key="fotos",
        items=[
            {"id": "sharepoint-photo-1", "name": "foto-1.jpg"},
            {"id": "sharepoint-photo-2", "name": "foto-2.jpg"},
        ],
    )

    assert saved == "Montierte Kabelrinne"
    assert [item["caption"] for item in items] == ["Montierte Kabelrinne", None]

    service.update_document_caption(
        site_id=site.id,
        folder_key="fotos",
        item_id="sharepoint-photo-1",
        caption=None,
    )
    cleared = service.add_document_captions(
        site_id=site.id,
        folder_key="fotos",
        items=[{"id": "sharepoint-photo-1", "name": "foto-1.jpg"}],
    )
    assert cleared[0]["caption"] is None


def test_photo_caption_payload_trims_text_and_keeps_empty_caption_optional():
    assert PhotoCaptionUpdate(caption="  Zwei Zeilen\nDokumentation  ").caption == "Zwei Zeilen\nDokumentation"
    assert PhotoCaptionUpdate(caption="   ").caption is None
