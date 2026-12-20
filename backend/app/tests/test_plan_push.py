from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from app.models.enums import UserRole
from app.models.person import Person
from app.models.push_notification import PendingPlanPushNotification as Pending
from app.models.push_notification import UserPushDevice
from app.models.user import User
from app.services import push_notification_service as service
from app.services import push_scheduler
from app.tests.test_dashboard_note_service import db_session


@pytest.fixture
def push(monkeypatch):
    db = db_session()
    for i, name in enumerate(("Anna", "Tim"), 1):
        person = Person(id=i, first_name=name, last_name="Test", display_name=name, short_code=name)
        user = User(
            id=i,
            username=name,
            display_name=name,
            role=UserRole.MONTEUR,
            password_hash="x",
            person=person,
        )
        db.add(UserPushDevice(user=user, token=f"fake-{i}", platform="android"))
    db.commit()
    calls = []

    def capture(**kw):
        calls.append(kw)
        return "sent"

    monkeypatch.setattr(
        push_scheduler, "SessionLocal", sessionmaker(bind=db.get_bind(), autoflush=False)
    )
    monkeypatch.setattr(service, "_send_fcm_message", capture)
    yield db, service.PushNotificationService(db), calls
    db.close()


@pytest.mark.parametrize("month, hour", [(1, 14), (7, 13)])
def test_send_only_during_1500_berlin_even_after_restart(push, monkeypatch, month, hour):
    db, sender, calls = push
    at = datetime(2026, month, 5, hour, tzinfo=timezone.utc)
    now = at - timedelta(seconds=1)
    monkeypatch.setattr(service, "_utcnow", lambda: now)
    for _ in range(3):
        sender.record_plan_change_for_person(1)
        db.commit()
    assert push_scheduler.run_push_plan_notifications_once() == 0

    # An edit exactly on the cutoff belongs to tomorrow, including on a slow first tick.
    now = at
    sender.record_plan_change_for_person(1)
    sender.record_plan_change_for_person(2)
    db.commit()
    now += timedelta(seconds=10)
    assert push_scheduler.run_push_plan_notifications_once() == 1
    assert len(calls) == 1 and calls[0]["token"] == "fake-1"
    assert "3x" in calls[0]["body"]
    assert calls[0]["data"]["type"] == "plan_update"
    now = at + timedelta(seconds=59)
    assert push_scheduler.run_push_plan_notifications_once() == 0
    now = at + timedelta(hours=4)
    sender.record_plan_change_for_person(1)
    db.commit()
    assert push_scheduler.run_push_plan_notifications_once() == 0
    now = at + timedelta(days=1)
    assert push_scheduler.run_push_plan_notifications_once() == 2
    assert [c["token"] for c in calls] == ["fake-1", "fake-1", "fake-2"]
    assert "2x" in calls[1]["body"]
    assert not db.scalar(select(Pending).where(Pending.sent_at.is_(None)))


def test_missed_minute_waits_for_next_day_and_merges_old_duplicate_rows(push, monkeypatch):
    db, sender, calls = push
    at = datetime(2026, 3, 28, 14, tzinfo=timezone.utc)
    now = at - timedelta(hours=1)
    monkeypatch.setattr(service, "_utcnow", lambda: now)
    for _ in range(2):
        db.add(Pending(user_id=1, first_changed_at=now, last_changed_at=now, change_count=2))
    db.commit()
    now = at + timedelta(minutes=1)
    assert sender.send_due_plan_change_notifications() == 0
    sender.record_plan_change_for_person(1)
    db.commit()
    now = at + timedelta(hours=23)  # Berlin switched to daylight saving time
    assert sender.send_due_plan_change_notifications() == 1
    assert len(calls) == 1 and "5x" in calls[0]["body"]
    assert not db.scalar(select(Pending).where(Pending.sent_at.is_(None)))


def test_ambiguous_handoff_cannot_replay_or_block_next_recipient(push, monkeypatch):
    db, sender, calls = push
    at = datetime(2026, 12, 21, 14, tzinfo=timezone.utc)
    now = at - timedelta(hours=2)
    monkeypatch.setattr(service, "_utcnow", lambda: now)
    for i in (1, 2):
        sender.record_plan_change_for_person(i)
    db.commit()

    def transport(**kw):
        calls.append(kw["token"])
        if kw["token"] == "fake-1":
            raise TimeoutError("no response")

    monkeypatch.setattr(service, "_send_fcm_message", transport)
    now = at
    assert push_scheduler.run_push_plan_notifications_once() == 1
    # A legacy pending row becomes visible after the first dispatch.
    earlier = at - timedelta(minutes=5)
    db.add(Pending(user_id=1, first_changed_at=earlier, last_changed_at=earlier, change_count=1))
    db.commit()
    assert push_scheduler.run_push_plan_notifications_once() == 0
    assert calls == ["fake-1", "fake-2"]


def test_inactive_accounts_are_excluded_and_direct_notifications_remain_independent(
    push, monkeypatch
):
    db, sender, calls = push
    now = datetime(2026, 12, 21, 13, tzinfo=timezone.utc)
    monkeypatch.setattr(service, "_utcnow", lambda: now)
    for i in (1, 2):
        sender.record_plan_change_for_person(i)
    db.get(User, 1).is_active = False
    db.commit()
    for kind in ("dashboard_note", "measurement_reviewed"):
        sender.send_to_user(user_id=2, title="Test", body="Test", data={"type": kind})
    now += timedelta(hours=1)
    assert sender.send_due_plan_change_notifications() == 1
    assert [c["data"]["type"] for c in calls] == [
        "dashboard_note",
        "measurement_reviewed",
        "plan_update",
    ]
    assert all(c["token"] == "fake-2" for c in calls)


def test_a_second_login_for_the_same_monteur_does_not_duplicate_plan_push(push, monkeypatch):
    db, sender, calls = push
    other = User(
        id=3,
        username="anna2",
        display_name="Anna",
        role=UserRole.MONTEUR,
        password_hash="x",
        person_id=1,
    )
    db.add(UserPushDevice(user=other, token="fake-3", platform="android"))
    db.commit()
    now = datetime(2026, 12, 21, 13, tzinfo=timezone.utc)
    monkeypatch.setattr(service, "_utcnow", lambda: now)
    sender.record_plan_change_for_person(1)
    db.commit()
    now += timedelta(hours=1)
    assert sender.send_due_plan_change_notifications() == 1
    assert [c["token"] for c in calls] == ["fake-1"]
