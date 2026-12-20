from datetime import datetime, timezone

import pytest

from app.models.audit_log import AuditLog
from app.models.enums import UserRole
from app.models.site_measurement_item import SiteMeasurementBatch
from app.models.user import User
from app.services.customer_email_status import audit_email_recipients
from app.services.extra_work_service import ExtraWorkService
from app.services.measurement_service import MeasurementService
from app.tests.test_measurement_service import create_site, db_session


@pytest.mark.parametrize("payload,expected", [
    ({}, []), ({"recipients": None}, []), ({"recipients": "legacy"}, []),
    ({"recipients": [" Kunde@example.de ", "kunde@example.de", "", None, 12, "bauleitung@example.de"]}, ["Kunde@example.de", "bauleitung@example.de"]),
])
def test_recorded_recipient_normalization(payload, expected):
    assert audit_email_recipients(payload) == expected


@pytest.mark.parametrize("kind", ["measurement", "extra_work"])
def test_status_uses_latest_matching_send_event_and_preserves_missing_legacy_recipients(kind):
    db = db_session()
    entity = "measurement_batch" if kind == "measurement" else "extra_work_ticket"
    timestamp = datetime(2026, 9, 28, 8, tzinfo=timezone.utc)
    for entity_id, action, payload in [
        (7, f"{kind}.email_sent", {"recipients": ["old@example.de"]}),
        (7, f"{kind}.email_sent", {"recipients": ["actual@example.de", "second@example.de"], "customer_signature_present": True}),
        (7, f"{kind}.updated", {"recipients": ["unrelated@example.de"]}),
        (8, f"{kind}.email_sent", {"customer_signature_present": False}),
    ]:
        db.add(AuditLog(user_id=None, action=action, entity_type=entity, entity_id=entity_id,
                        old_value_json=None, new_value_json=payload, created_at=timestamp))
        db.flush()
    db.commit()
    if kind == "measurement":
        statuses = MeasurementService(db)._latest_customer_email_statuses([7, 8, 9])
    else:
        statuses = ExtraWorkService(db)._latest_customer_email_statuses([7, 8, 9])
    assert statuses[7][1:] == (True, ["actual@example.de", "second@example.de"])
    assert statuses[8][1:] == (False, [])
    assert 9 not in statuses
    db.close()


@pytest.mark.parametrize("sent,signed", [(True, False), (True, True), (False, False)])
def test_measurement_status_responses_match_recorded_delivery_before_reload(monkeypatch, sent, signed):
    with db_session() as db:
        site = create_site(db)
        manager = User(username="pl", display_name="Leitung", password_hash="x", role=UserRole.PROJECT_MANAGER)
        worker = User(username="worker", display_name="Monteur", password_hash="x", role=UserRole.MONTEUR)
        batch = SiteMeasurementBatch(
            site=site, number=13, title="Aufmaß 13", origin="MONTEUR",
            status="customer_signed" if signed else "submitted",
            customer_signed_at=datetime.now(timezone.utc) if signed else None,
        )
        db.add_all([manager, worker, batch])
        db.flush()
        if sent:
            db.add(AuditLog(
                user_id=worker.id, entity_type="measurement_batch", entity_id=batch.id,
                action="measurement.email_sent",
                new_value_json={"recipients": ["kunde@example.de"], "customer_signature_present": signed},
            ))
        db.commit()
        service = MeasurementService(db)
        monkeypatch.setattr(service, "_archive_billed_batch_pdf", lambda **kwargs: None)
        [before] = service.list_site_batches(site.id)
        assert bool(before.customer_email_sent_at) == sent
        args = dict(site_id=site.id, batch_id=batch.id, current_user=manager)
        completed = service.promote_site_batch_status(**args, target_status="billed")
        invoiced = service.set_site_batch_invoiced(**args, is_invoiced=True)
        unmarked = service.set_site_batch_invoiced(**args, is_invoiced=False)
        rolled_back = service.rollback_site_batch_status(**args, expected_revision=unmarked.status_revision)
        [reloaded] = service.list_site_batches(site.id)
        for result in (completed, invoiced, unmarked, rolled_back, reloaded):
            assert result.customer_email_sent_at == before.customer_email_sent_at
            assert result.customer_email_recipients == (["kunde@example.de"] if sent else [])
            assert result.customer_email_signature_present is (signed if sent else None)
