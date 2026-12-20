from datetime import datetime, timezone
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import inspect, select
from sqlalchemy.orm import sessionmaker

from app.api.dependencies import get_current_app_user
from app.core.database import get_db
from app.main import create_app
from app.models.dashboard_note import DashboardNote, MobileNoteDelivery
from app.models.enums import UserRole
from app.models.person import Person
from app.models.push_notification import UserPushDevice
from app.models.site import Site
from app.models.user import User
from app.schemas.dashboard_note import DashboardNoteCreate, DashboardNoteUpdate
from app.services import mobile_note_service, push_notification_service
from app.services.dashboard_note_service import DashboardNoteService
from app.services.mobile_note_service import MobileNoteService, send_mobile_note_push
from app.tests.test_dashboard_note_service import db_session


def worker(name):
    person = Person(first_name=name, last_name="Test", display_name=name, short_code=name)
    return User(
        username=name, display_name=name, role=UserRole.MONTEUR, password_hash="x", person=person
    )


@pytest.fixture()
def inbox(monkeypatch):
    db = db_session()
    office = User(username="office", display_name="Leitung", role=UserRole.ADMIN, password_hash="x")
    first, other = worker("Eins"), worker("Zwei")
    inactive = User(
        username="inactive",
        display_name="Alt",
        role=UserRole.MONTEUR,
        password_hash="x",
        is_active=False,
        person=first.person,
    )
    office.person = first.person
    db.add_all([office, first, other, inactive, Site(id=10, name="Klinik", site_number="1234")])
    for user in (first, other, office, inactive):
        db.add(
            UserPushDevice(
                user=user,
                token=user.username,
                platform="android",
                last_seen_at=datetime.now(timezone.utc),
            )
        )
    db.add(
        UserPushDevice(
            user=first, token="old", is_active=False, last_seen_at=datetime.now(timezone.utc)
        )
    )
    db.commit()
    pushes = []
    monkeypatch.setattr(mobile_note_service, "SessionLocal", sessionmaker(bind=db.get_bind()))
    monkeypatch.setattr(
        push_notification_service, "_send_fcm_message", lambda **kw: pushes.append(kw)
    )
    try:
        yield db, office, first, other, pushes
    finally:
        db.close()


def test_create_and_read_own_notes_without_exposing_office_data(inbox):
    db, office, first, other, pushes = inbox
    app = create_app()
    current = office
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_app_user] = lambda: current
    client = TestClient(app)
    path = "/api/me/notes"
    assert client.get(path).status_code == 403
    response = client.post(
        "/api/dashboard/notes",
        json={
            "employee_id": first.person_id,
            "text": "Türcode 123",
            "site_id": 10,
            "due_date": "2027-01-02",
        },
    )
    assert response.status_code == 201
    note_id = response.json()["id"]
    assert [p["token"] for p in pushes] == [first.username]
    assert pushes[0]["data"] == {"type": "dashboard_note", "target": "messages"}
    assert "Türcode" not in str(pushes)
    assert client.patch(
        f"/api/dashboard/notes/{note_id}",
        json={
            "text": "Geändert",
            "employee_id": first.person_id,
        },
    ).is_success
    assert len(pushes) == 1

    current = first
    assert client.get("/api/dashboard/notes").status_code == 403
    assert client.get(path + "/unread-count").json() == {"count": 1}
    (message,) = client.get(path).json()
    assert datetime.fromisoformat(message["assigned_at"]).tzinfo is not None
    assert message == {
        "id": message["id"],
        "assigned_at": message["assigned_at"],
        "text": "Geändert",
        "sender": "Leitung",
        "site_name": "Klinik",
        "site_number": "1234",
        "due_date": "2027-01-02",
        "unread": True,
        "completed": False,
    }
    current = other
    assert client.get(path, params={"user_id": first.id}).json() == []
    assert client.post(path + "/read", json={"ids": [message["id"]]}).json() == {"count": 0}
    current = first
    assert client.get(path + "/unread-count").json() == {"count": 1}
    for _ in range(2):
        assert client.post(path + "/read", json={"ids": [message["id"]]}).json() == {"count": 0}
    assert client.get(path).json()[0]["unread"] is False
    current = office
    assert client.patch(f"/api/dashboard/notes/{note_id}", json={"completed": True}).is_success
    assert len(pushes) == 1
    current = first
    assert client.get(path).json()[0]["completed"] is True


def test_reassign_revoke_and_ignore_stale_push_and_read(inbox):
    db, office, first, other, pushes = inbox
    pending = []
    service = DashboardNoteService(db, schedule_push=pending.append)
    mobile = MobileNoteService(db)
    note = service.create_note(DashboardNoteCreate(text="Aufmaß"), office.id)
    assert pending == []
    for user in (first, other, first):
        service.update_note(
            note.id, DashboardNoteUpdate(employee_id=user.person_id), user_id=office.id
        )
        assert mobile.count_unread(user.id) == 1
    assert mobile.list_notes(other.id) == []
    assert len(pending) == 3
    mobile.mark_read(first.id, pending[:2])
    assert mobile.count_unread(first.id) == 1
    for delivery in pending:
        send_mobile_note_push(delivery)
    assert [p["token"] for p in pushes] == [first.username]
    service.update_note(note.id, DashboardNoteUpdate(completed=True), user_id=office.id)
    assert mobile.count_unread(first.id) == 0
    assert mobile.list_notes(first.id)[0].completed
    service.update_note(note.id, DashboardNoteUpdate(employee_id=None), user_id=office.id)
    assert mobile.list_notes(first.id) == []
    assert len(pending) == 3


def test_old_notes_no_account_and_deleted_or_inactive_recipients(inbox):
    db, office, first, other, pushes = inbox
    mobile = MobileNoteService(db)
    service = DashboardNoteService(db, schedule_push=send_mobile_note_push)
    old = DashboardNote(created_by_user_id=office.id, employee_id=first.person_id, text="Intern")
    db.add(old)
    db.commit()
    service.update_note(old.id, DashboardNoteUpdate(employee_id=first.person_id), user_id=office.id)
    other.is_active = False
    db.commit()
    service.create_note(
        DashboardNoteCreate(text="Ohne Zugang", employee_id=other.person_id), office.id
    )
    assert not pushes and mobile.list_notes(first.id) == []
    assert db.scalar(select(MobileNoteDelivery)) is None
    note = service.create_note(
        DashboardNoteCreate(text="Neue Notiz", employee_id=first.person_id), office.id
    )
    assert len(pushes) == 1
    first.person.is_active = False
    db.commit()
    assert mobile.list_notes(first.id) == []
    first.person.is_active = True
    first.person_id = other.person_id
    db.commit()
    assert mobile.count_unread(first.id) == 0
    first.person_id = note.employee_id
    db.commit()
    assert mobile.count_unread(first.id) == 1
    service.delete_note(note.id, office.id)
    assert mobile.list_notes(first.id) == []


def test_push_failure_does_not_lose_note(inbox, monkeypatch):
    db, office, first, _, _ = inbox

    def fail(**kwargs):
        raise RuntimeError("offline")

    monkeypatch.setattr(push_notification_service, "_send_fcm_message", fail)
    service = DashboardNoteService(db, schedule_push=send_mobile_note_push)
    service.create_note(DashboardNoteCreate(text="Offline", employee_id=first.person_id), office.id)
    assert MobileNoteService(db).count_unread(first.id) == 1


def test_mobile_note_migration_preserves_existing_notes(inbox, monkeypatch):
    db, office, first, _, _ = inbox
    path = (
        Path(__file__).resolve().parents[2]
        / "alembic/versions/20261220_0137_mobile_note_deliveries.py"
    )
    spec = spec_from_file_location("mobile_note_deliveries", path)
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)
    db.add(DashboardNote(created_by_user_id=office.id, employee_id=first.person_id, text="Alt"))
    db.commit()
    connection = db.connection()
    monkeypatch.setattr(migration, "op", Operations(MigrationContext.configure(connection)))
    migration.downgrade()
    assert "mobile_note_deliveries" not in inspect(connection).get_table_names()
    migration.upgrade()
    assert db.scalar(select(DashboardNote.text)) == "Alt"
    assert MobileNoteService(db).list_notes(first.id) == []
