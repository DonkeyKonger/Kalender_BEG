import logging
from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, aliased

from app.core.database import SessionLocal
from app.models.dashboard_note import DashboardNote, MobileNoteDelivery
from app.models.enums import UserRole
from app.models.person import Person
from app.models.site import Site
from app.models.user import User
from app.schemas.dashboard_note import MobileNoteRead
from app.services.push_notification_service import PushNotificationService

logger = logging.getLogger(__name__)


def _active_recipient():
    return (
        User.role == UserRole.MONTEUR,
        User.is_active.is_(True),
        Person.is_active.is_(True),
        Person.deleted_at.is_(None),
    )


def _inbox():
    # Recheck the account/person link on every access, including delayed pushes.
    return (
        select(MobileNoteDelivery.id)
        .select_from(MobileNoteDelivery)
        .join(DashboardNote, DashboardNote.id == MobileNoteDelivery.note_id)
        .join(User, User.id == MobileNoteDelivery.user_id)
        .join(Person, Person.id == User.person_id)
        .where(
            *_active_recipient(),
            DashboardNote.employee_id == Person.id,
            DashboardNote.deleted_at.is_(None),
        )
    )


def _unread():
    return _inbox().where(
        MobileNoteDelivery.read_at.is_(None),
        DashboardNote.completed.is_(False),
    )


class MobileNoteService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def assign(self, note: DashboardNote) -> list[str]:
        """Run in the note transaction, only when the selected employee changes."""
        if note.id is not None:
            self.db.execute(delete(MobileNoteDelivery).where(MobileNoteDelivery.note_id == note.id))
        if note.employee_id is None:
            return []
        self.db.flush()
        recipients = self.db.scalars(
            select(User.id)
            .join(Person, Person.id == User.person_id)
            .where(User.person_id == note.employee_id, *_active_recipient())
        ).all()
        delivery_ids = []
        for recipient in recipients:
            # A stale read request must not acknowledge a later reassignment.
            delivery_id = uuid4().hex
            self.db.add(
                MobileNoteDelivery(
                    id=delivery_id,
                    user_id=recipient,
                    note_id=note.id,
                    assigned_at=datetime.now(timezone.utc),
                )
            )
            delivery_ids.append(delivery_id)
        return delivery_ids

    def list_notes(self, user_id: int) -> list[MobileNoteRead]:
        sender = aliased(User)
        statement = (
            _inbox()
            .join(sender, sender.id == DashboardNote.created_by_user_id)
            .outerjoin(Site, Site.id == DashboardNote.site_id)
            .where(User.id == user_id)
            .add_columns(
                DashboardNote.text,
                sender.display_name.label("sender"),
                MobileNoteDelivery.assigned_at,
                DashboardNote.due_date,
                Site.name.label("site_name"),
                Site.site_number,
                DashboardNote.completed,
                (MobileNoteDelivery.read_at.is_(None) & DashboardNote.completed.is_(False)).label(
                    "unread"
                ),
            )
            .order_by(
                DashboardNote.completed,
                MobileNoteDelivery.assigned_at.desc(),
                DashboardNote.id.desc(),
            )
        )
        return [MobileNoteRead.model_validate(row) for row in self.db.execute(statement).mappings()]

    def count_unread(self, user_id: int) -> int:
        return (
            self.db.scalar(
                select(func.count()).select_from(_unread().where(User.id == user_id).subquery())
            )
            or 0
        )

    def mark_read(self, user_id: int, ids: list[str]) -> None:
        self.db.execute(
            update(MobileNoteDelivery)
            .where(
                MobileNoteDelivery.id.in_(
                    _unread().where(User.id == user_id, MobileNoteDelivery.id.in_(ids))
                )
            )
            .values(read_at=datetime.now(timezone.utc))
            .execution_options(synchronize_session=False)
        )
        self.db.commit()


def send_mobile_note_push(delivery_id: str) -> None:
    """Use a fresh session after commit and keep private content off the lock screen."""
    try:
        with SessionLocal() as db:
            user_id = db.scalar(
                _unread().where(MobileNoteDelivery.id == delivery_id).with_only_columns(User.id)
            )
            if user_id is not None:
                PushNotificationService(db).send_to_user(
                    user_id=user_id,
                    title="Neue Nachricht",
                    body="Du hast eine neue Notiz. Tippe hier, um sie zu lesen.",
                    data={"type": "dashboard_note", "target": "messages"},
                )
    except Exception:
        logger.exception("Mobile note push failed for delivery %s", delivery_id)
