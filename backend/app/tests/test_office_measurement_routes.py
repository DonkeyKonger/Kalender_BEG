from datetime import date, datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.dependencies import get_current_user
from app.api.routes import sites
from app.core.database import get_db
from app.models.enums import MeasurementBatchOrigin, MeasurementPositionMode, UserRole
from app.schemas.measurement import (
    MeasurementAreaRowRead,
    MobileMeasurementBatchAvailableActionsRead,
    MobileMeasurementBatchBlockReasonsRead,
    MobileMeasurementBatchRead,
)


def current_user(role: UserRole, *permissions: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=7,
        role=role,
        person_id=None,
        is_active=True,
        must_change_password=False,
        office_page_permissions=list(permissions),
    )


def created_batch() -> MobileMeasurementBatchRead:
    now = datetime.now(timezone.utc)
    return MobileMeasurementBatchRead(
        id=12,
        site_id=8,
        measurement_base_id=None,
        measurement_base_name=None,
        offer_id=None,
        offer_name=None,
        is_current_offer=False,
        number=2,
        title="Aufmaß 2",
        status="draft",
        origin=MeasurementBatchOrigin.OFFICE,
        position_mode=MeasurementPositionMode.BLANK,
        creator_role_at_creation=UserRole.OFFICE.value,
        area_location="1. Obergeschoss",
        measurement_date=date(2026, 7, 16),
        assigned_employee_id=None,
        assigned_employee_name=None,
        has_original_worker_submission=False,
        created_by_user_id=7,
        submitted_by_user_id=None,
        submitted_by_name=None,
        submitted_at=None,
        customer_signed_at=None,
        customer_signature_name=None,
        customer_signature_place=None,
        worker_signed_at=None,
        worker_signature_name=None,
        created_at=now,
        updated_at=now,
        position_count=0,
        entry_count=0,
        reported_minutes=None,
        reported_hours=None,
        available_actions=MobileMeasurementBatchAvailableActionsRead(can_customer_sign=False),
        block_reasons=MobileMeasurementBatchBlockReasonsRead(),
    )


class FakeMeasurementService:
    def __init__(self, _db) -> None:
        pass

    def create_office_batch(self, *, site_id, current_user, payload):
        assert site_id == 8
        assert current_user.id == 7
        assert payload.area_location == "1. Obergeschoss"
        return created_batch()

    def promote_site_batch_status(self, *, site_id, batch_id, target_status, current_user):
        assert site_id == 8
        assert batch_id == 12
        assert current_user.id == 7
        return created_batch().model_copy(update={"status": target_status})

    def set_site_batch_billing_status(self, *, site_id, batch_id, billing_status):
        assert (site_id, batch_id, billing_status) == (8, 12, "submitted")
        return created_batch().model_copy(update={"status": billing_status})

    def rollback_site_batch_status(self, *, site_id, batch_id, expected_revision, current_user):
        assert (site_id, batch_id, expected_revision, current_user.id) == (8, 12, 3, 7)
        return created_batch().model_copy(update={"status": "reviewed", "previous_status": "submitted", "status_revision": 4})

    def rename_site_batch_area(self, *, site_id, batch_id, previous, replacement):
        assert (site_id, batch_id, previous, replacement) == (8, 12, "EG", "1. OG")
        return []

    def create_site_area_row(self, *, site_id, batch_id, current_user, payload):
        assert (site_id, batch_id, current_user.id) == (8, 12, 7)
        now = datetime.now(timezone.utc)
        return MeasurementAreaRowRead(
            id=31,
            measurement_batch_id=batch_id,
            site_id=site_id,
            area_or_comment=payload.area_or_comment,
            sort_order=payload.sort_order,
            created_by_user_id=current_user.id,
            created_by_name=None,
            created_at=now,
            updated_at=now,
        )


def api_client(monkeypatch, user) -> TestClient:
    app = FastAPI()
    app.include_router(sites.router, prefix="/api")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: object()
    monkeypatch.setattr(sites, "MeasurementService", FakeMeasurementService)
    return TestClient(app)


PAYLOAD = {
    "area_location": "1. Obergeschoss",
    "measurement_date": "2026-07-16",
    "assigned_employee_id": None,
    "request_id": "route-measurement-request",
}


@pytest.mark.parametrize("user,expected", [(current_user(UserRole.PROJECT_MANAGER), 200), (current_user(UserRole.ADMIN), 200), (current_user(UserRole.OFFICE, "sites"), 200), (current_user(UserRole.MONTEUR), 403), (current_user(UserRole.OFFICE), 403)])
def test_atomic_area_edit_respects_office_permissions(monkeypatch, user, expected):
    response = api_client(monkeypatch, user).patch("/api/sites/8/measurement-batches/12/area", json={"previous": "EG", "replacement": "1. OG"})
    assert response.status_code == expected


@pytest.mark.parametrize("user,expected", [
    (current_user(UserRole.PROJECT_MANAGER), 201),
    (current_user(UserRole.ADMIN), 201),
    (current_user(UserRole.OFFICE, "sites"), 201),
    (current_user(UserRole.OFFICE, "calendar"), 201),
    (current_user(UserRole.MONTEUR), 403),
    (current_user(UserRole.OFFICE), 403),
])
def test_area_row_create_uses_existing_office_write_permissions(monkeypatch, user, expected):
    response = api_client(monkeypatch, user).post(
        "/api/sites/8/measurement-batches/12/area-rows",
        json={"area_or_comment": "Raum 101", "sort_order": 7},
    )
    assert response.status_code == expected
    if expected == 201:
        assert response.json()["area_or_comment"] == "Raum 101"
        assert response.json()["sort_order"] == 7


@pytest.mark.parametrize("payload", [
    {},
    {"area_or_comment": "Raum 101"},
    {"area_or_comment": "", "sort_order": 0},
    {"area_or_comment": "Raum 101", "sort_order": -1},
    {"area_or_comment": "Raum 101", "sort_order": 10_000},
])
def test_area_row_create_validates_label_and_absolute_position(monkeypatch, payload):
    response = api_client(monkeypatch, current_user(UserRole.ADMIN)).post(
        "/api/sites/8/measurement-batches/12/area-rows",
        json=payload,
    )
    assert response.status_code == 422


@pytest.mark.parametrize("user", [current_user(UserRole.ADMIN), current_user(UserRole.PROJECT_MANAGER), current_user(UserRole.OFFICE, "sites"), current_user(UserRole.OFFICE, "calendar")])
def test_history_rollback_route_uses_server_predecessor_and_revision(monkeypatch, user):
    response = api_client(monkeypatch, user).post("/api/sites/8/measurement-batches/12/rollback-status", json={"expected_revision": 3})
    assert response.status_code == 200
    assert response.json()["status"] == "reviewed"
    assert response.json()["previous_status"] == "submitted"
    assert response.json()["status_revision"] == 4


@pytest.mark.parametrize("user", [current_user(UserRole.MONTEUR), current_user(UserRole.OFFICE)])
def test_history_rollback_route_requires_existing_write_permission(monkeypatch, user):
    response = api_client(monkeypatch, user).post("/api/sites/8/measurement-batches/12/rollback-status", json={"expected_revision": 3})
    assert response.status_code == 403


@pytest.mark.parametrize("payload", [{}, {"expected_revision": -1}])
def test_history_rollback_requires_valid_revision(monkeypatch, payload):
    response = api_client(monkeypatch, current_user(UserRole.ADMIN)).post("/api/sites/8/measurement-batches/12/rollback-status", json=payload)
    assert response.status_code == 422


@pytest.mark.parametrize("user", [
    current_user(UserRole.ADMIN), current_user(UserRole.PROJECT_MANAGER),
    current_user(UserRole.OFFICE, "sites"), current_user(UserRole.OFFICE, "calendar"),
])
def test_statusbar_reset_uses_existing_mark_open_service_and_permissions(monkeypatch, user):
    response = api_client(monkeypatch, user).post("/api/sites/8/measurement-batches/12/mark-open")
    assert response.status_code == 200
    assert response.json()["status"] == "submitted"


@pytest.mark.parametrize("user", [current_user(UserRole.MONTEUR), current_user(UserRole.OFFICE)])
def test_statusbar_reset_cannot_bypass_write_permissions(monkeypatch, user):
    response = api_client(monkeypatch, user).post("/api/sites/8/measurement-batches/12/mark-open")
    assert response.status_code == 403


def test_statusbar_reset_propagates_failure(monkeypatch):
    from fastapi import HTTPException

    client = api_client(monkeypatch, current_user(UserRole.ADMIN))

    def fail(*_args, **_kwargs):
        raise HTTPException(409, "Status konnte nicht geändert werden.")

    monkeypatch.setattr(FakeMeasurementService, "set_site_batch_billing_status", fail)
    response = client.post("/api/sites/8/measurement-batches/12/mark-open")
    assert response.status_code == 409
    assert response.json()["detail"] == "Status konnte nicht geändert werden."


@pytest.mark.parametrize("role", [UserRole.ADMIN, UserRole.PROJECT_MANAGER])
def test_management_roles_can_create_office_measurement(monkeypatch, role: UserRole):
    response = api_client(monkeypatch, current_user(role)).post(
        "/api/sites/8/measurement-batches",
        json=PAYLOAD,
    )

    assert response.status_code == 201
    assert response.json()["origin"] == "OFFICE"


def test_office_with_sites_opt_in_can_create_office_measurement(monkeypatch):
    response = api_client(monkeypatch, current_user(UserRole.OFFICE, "sites")).post(
        "/api/sites/8/measurement-batches",
        json=PAYLOAD,
    )

    assert response.status_code == 201


@pytest.mark.parametrize(
    "user",
    [current_user(UserRole.OFFICE), current_user(UserRole.MONTEUR)],
)
def test_unauthorized_roles_cannot_create_office_measurement(monkeypatch, user):
    response = api_client(monkeypatch, user).post(
        "/api/sites/8/measurement-batches",
        json=PAYLOAD,
    )

    assert response.status_code == 403


@pytest.mark.parametrize(
    "user",
    [
        current_user(UserRole.ADMIN),
        current_user(UserRole.PROJECT_MANAGER),
        current_user(UserRole.OFFICE, "sites"),
    ],
)
def test_sites_permission_allows_manual_measurement_status_promotion(monkeypatch, user):
    response = api_client(monkeypatch, user).patch(
        "/api/sites/8/measurement-batches/12/status",
        json={"status": "reviewed"},
    )

    assert response.status_code == 200
    assert response.json()["status"] == "reviewed"


@pytest.mark.parametrize(
    "user",
    [
        current_user(UserRole.ADMIN),
        current_user(UserRole.PROJECT_MANAGER),
        current_user(UserRole.OFFICE, "sites"),
    ],
)
def test_sites_permission_allows_measurement_status_reset_to_draft(monkeypatch, user):
    response = api_client(monkeypatch, user).patch(
        "/api/sites/8/measurement-batches/12/status",
        json={"status": "draft"},
    )

    assert response.status_code == 200
    assert response.json()["status"] == "draft"


@pytest.mark.parametrize(
    "user",
    [
        current_user(UserRole.OFFICE),
        current_user(UserRole.OFFICE, "calendar"),
        current_user(UserRole.MONTEUR),
    ],
)
def test_manual_measurement_status_promotion_requires_exact_sites_permission(monkeypatch, user):
    response = api_client(monkeypatch, user).patch(
        "/api/sites/8/measurement-batches/12/status",
        json={"status": "reviewed"},
    )

    assert response.status_code == 403
