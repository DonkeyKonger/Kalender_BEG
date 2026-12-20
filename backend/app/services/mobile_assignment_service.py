import logging
from datetime import date, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session, selectinload

from app.models.assignment import Assignment
from app.models.enums import AssignmentType, SiteStatus, UserRole
from app.models.person import Person
from app.models.site import Site
from app.models.user import User
from app.repositories.absence_repository import AbsenceRepository
from app.schemas.assignment import AssignmentCreate
from app.schemas.site_note import MobileSiteNote, MobileProjectNotes
from app.schemas.mobile import (
    MobileAssignment,
    MobileAssignmentColleague,
    MobileAssignmentHistoryResponse,
    MobileAssignmentSiteHistoryResponse,
    MobileAssignmentSiteSummary,
    MobileAssignmentSitesResponse,
    MobileAssignmentsResponse,
    MobileCalendarAbsence,
    MobilePerson,
    MobileSelfPlanRequest,
    MobileSite,
)
from app.services.assignment_service import AssignmentService

MAX_DEFAULT_DAYS = 45
MAX_HISTORY_DAYS = 370
MAX_RECENT_SITES = 20
KNOWN_SITE_LOOKBACK_MONTHS = 6
SELF_PLANNED_NOTE = "Vom Monteur selbst nachgetragen, weil keine Planung vorhanden war."
logger = logging.getLogger(__name__)


class MobileAssignmentService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_own_assignment_site_id(self, assignment_id: int, current_user: User) -> int:
        person_id = self._require_person_id(current_user)
        site_id = self.db.scalar(select(Assignment.site_id).where(
            Assignment.id == assignment_id, Assignment.person_id == person_id,
        ))
        if site_id is None:
            raise HTTPException(404, "Einsatz nicht gefunden.")
        return site_id

    def project_notes(self, assignment_id: int, current_user: User) -> MobileProjectNotes:
        person_id = self._require_person_id(current_user)
        assignment = self.db.scalar(select(Assignment).where(
            Assignment.id == assignment_id, Assignment.person_id == person_id,
        ).options(selectinload(Assignment.site).selectinload(Site.visible_note_blocks)))
        if assignment is None:
            raise HTTPException(404, "Einsatz nicht gefunden.")
        return MobileProjectNotes(
            info=assignment.site.info,
            note_blocks=[MobileSiteNote.model_validate(note) for note in assignment.site.visible_note_blocks if note.content.strip()],
        )

    def list_own_assignments(
        self,
        *,
        current_user: User,
        start: date,
        end: date,
    ) -> MobileAssignmentsResponse:
        return self._list_own_assignments(
            current_user=current_user,
            start=start,
            end=end,
            max_days=MAX_DEFAULT_DAYS,
            view="upcoming",
        )

    def list_own_assignment_history(
        self,
        *,
        current_user: User,
        start: date,
        end: date,
    ) -> MobileAssignmentHistoryResponse:
        history = self._list_own_assignments(
            current_user=current_user,
            start=start,
            end=end,
            max_days=MAX_HISTORY_DAYS,
            view="history",
        )
        # A planned absence may cover days without any assignment.
        absences = AbsenceRepository(self.db).list(
            person_id=self._require_person_id(current_user), start=start, end=end,
        )
        return MobileAssignmentHistoryResponse(
            start_date=start,
            end_date=end,
            assignments=history.assignments,
            absences=[
                MobileCalendarAbsence(
                    absence_type=absence.absence_type,
                    start_date=max(start, absence.start_date),
                    end_date=min(end, absence.end_date),
                )
                for absence in absences
            ],
        )

    def list_own_assignment_sites(
        self,
        *,
        current_user: User,
        through_date: date,
    ) -> MobileAssignmentSitesResponse:
        person_id = self._require_person_id(current_user)
        effective_end_date = case(
            (Assignment.end_date > through_date, through_date),
            else_=Assignment.end_date,
        )
        latest_assignment = (
            select(
                Assignment.site_id.label("site_id"),
                func.max(effective_end_date).label("last_assignment_date"),
            )
            .where(
                Assignment.person_id == person_id,
                Assignment.start_date <= through_date,
            )
            .group_by(Assignment.site_id)
            .subquery()
        )
        statement = (
            select(Site, latest_assignment.c.last_assignment_date)
            .join(latest_assignment, Site.id == latest_assignment.c.site_id)
            .options(selectinload(Site.project_manager), selectinload(Site.visible_note_blocks))
            .order_by(latest_assignment.c.last_assignment_date.desc(), Site.id)
        )
        rows = self.db.execute(statement).all()
        return MobileAssignmentSitesResponse(
            through_date=through_date,
            sites=[
                MobileAssignmentSiteSummary(
                    site=self._build_site(site),
                    last_assignment_date=last_assignment_date,
                )
                for site, last_assignment_date in rows
            ],
        )

    def get_own_assignment_site_history(
        self,
        *,
        current_user: User,
        site_id: int,
        through_date: date,
    ) -> MobileAssignmentSiteHistoryResponse:
        person_id = self._require_person_id(current_user)
        statement = (
            select(Assignment)
            .options(
                selectinload(Assignment.person),
                selectinload(Assignment.site).selectinload(Site.project_manager),
                selectinload(Assignment.site).selectinload(Site.visible_note_blocks),
            )
            .where(
                Assignment.person_id == person_id,
                Assignment.site_id == site_id,
                Assignment.start_date <= through_date,
            )
            .order_by(
                Assignment.end_date.desc(),
                Assignment.start_date.desc(),
                Assignment.id.desc(),
            )
        )
        assignments = list(self.db.scalars(statement))
        if not assignments:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Keine Einsatzhistorie gefunden.")

        return MobileAssignmentSiteHistoryResponse(
            through_date=through_date,
            site=self._build_site(assignments[0].site),
            assignments=[
                self._build_assignment(
                    assignment,
                    end_date=min(assignment.end_date, through_date),
                )
                for assignment in assignments
            ],
        )

    def _list_own_assignments(
        self,
        *,
        current_user: User,
        start: date,
        end: date,
        max_days: int,
        view: str,
    ) -> MobileAssignmentsResponse:
        person_id = self._require_person_id(current_user)
        if end < start:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enddatum liegt vor Startdatum.")

        if (end - start).days + 1 > max_days:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Der angefragte Zeitraum ist fuer diese Ansicht zu gross.",
            )

        statement = (
            select(Assignment)
            .options(
                selectinload(Assignment.person),
                selectinload(Assignment.site).selectinload(Site.project_manager),
                selectinload(Assignment.site).selectinload(Site.visible_note_blocks),
            )
            .where(
                Assignment.person_id == person_id,
                Assignment.start_date <= end,
                Assignment.end_date >= start,
            )
            # Assignment is the authoritative Planmatrix record. Deliberately do not
            # join against, or filter by, the current site status here: a completed,
            # paused or archived site must retain its historical assignments.
            .order_by(
                Assignment.end_date.desc(),
                Assignment.start_date.desc(),
                Assignment.id.desc(),
            )
        )
        assignments = list(self.db.scalars(statement))
        logger.info(
            "Mobile assignments loaded: view=%s user_id=%s person_id=%s start=%s end=%s count=%s",
            view,
            current_user.id,
            current_user.person_id,
            start,
            end,
            len(assignments),
        )
        colleagues = self._load_assignment_colleagues(assignments, person_id=person_id, start=start, end=end) if view == "upcoming" else {}
        return MobileAssignmentsResponse(
            start_date=start,
            end_date=end,
            assignments=[self._build_assignment(item, colleagues=colleagues.get(item.id)) for item in assignments],
        )

    def _load_assignment_colleagues(
        self, assignments: list[Assignment], *, person_id: int, start: date, end: date,
    ) -> dict[int, list[MobileAssignmentColleague]]:
        if not assignments:
            return {}
        # One query for the visible sites, including both internal and external people.
        rows = self.db.execute(
            select(Assignment.site_id, Assignment.person_id, Assignment.start_date, Assignment.end_date,
                   Person.last_name, Person.display_name)
            .join(Person, Person.id == Assignment.person_id)
            .where(Assignment.site_id.in_({item.site_id for item in assignments}),
                   Assignment.person_id != person_id, Assignment.start_date <= end, Assignment.end_date >= start)
            .order_by(Person.last_name, Person.id, Assignment.start_date, Assignment.end_date)
        ).all()
        by_site: dict[int, list] = {}
        for row in rows:
            by_site.setdefault(row.site_id, []).append(row)
        result: dict[int, list[MobileAssignmentColleague]] = {}
        for assignment in assignments:
            peers = []
            seen = set()
            for row in by_site.get(assignment.site_id, []):
                first = max(start, assignment.start_date, row.start_date)
                last = min(end, assignment.end_date, row.end_date)
                key = (row.person_id, first, last)
                if first > last or key in seen:
                    continue
                seen.add(key)
                peers.append(MobileAssignmentColleague(
                    person_id=row.person_id, last_name=row.last_name.strip() or row.display_name,
                    start_date=first, end_date=last,
                ))
            result[assignment.id] = peers
        return result

    def list_active_sites_for_mobile(self, *, current_user: User) -> list[MobileSite]:
        if current_user.role == UserRole.MONTEUR and current_user.person_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Dieser Benutzer ist keiner Person zugeordnet.",
            )

        statement = (
            select(Site)
            .options(selectinload(Site.project_manager), selectinload(Site.visible_note_blocks))
            .where(Site.status == SiteStatus.ACTIVE)
            .order_by(Site.site_number, Site.name, Site.id)
        )
        return [self._build_site(site) for site in self.db.scalars(statement)]

    def list_recently_planned_sites(
        self,
        *,
        current_user: User,
        months: int = 12,
    ) -> list[MobileSite]:
        if current_user.person_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Dieser Benutzer ist keiner Person zugeordnet.",
            )

        bounded_months = min(max(months, 1), KNOWN_SITE_LOOKBACK_MONTHS)
        since = self._known_site_cutoff(months=bounded_months)
        latest_assignment = (
            select(
                Assignment.site_id.label("site_id"),
                func.max(Assignment.end_date).label("last_planned_date"),
            )
            .where(
                Assignment.person_id == current_user.person_id,
                Assignment.end_date >= since,
            )
            .group_by(Assignment.site_id)
            .subquery()
        )
        statement = (
            select(Site)
            .join(latest_assignment, Site.id == latest_assignment.c.site_id)
            .options(selectinload(Site.project_manager), selectinload(Site.visible_note_blocks))
            .where(Site.status.not_in([SiteStatus.COMPLETED, SiteStatus.DELETED]))
            .order_by(latest_assignment.c.last_planned_date.desc(), Site.name, Site.id)
            .limit(MAX_RECENT_SITES)
        )
        return [self._build_site(site) for site in self.db.scalars(statement)]

    def self_plan_assignment(
        self,
        *,
        current_user: User,
        payload: MobileSelfPlanRequest,
    ) -> MobileAssignment:
        if current_user.role != UserRole.MONTEUR:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Nur Monteure koennen Einsaetze mobil selbst nachtragen.",
            )
        if current_user.person_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Dieser Benutzer ist keiner Person zugeordnet.",
            )

        site = self.db.scalar(
            select(Site)
            .options(selectinload(Site.project_manager), selectinload(Site.visible_note_blocks))
            .where(Site.id == payload.site_id)
        )
        if site is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Baustelle nicht gefunden.")

        is_known_site = self._is_known_site_for_mobile(
            person_id=current_user.person_id,
            site_id=payload.site_id,
        )
        if site.status in [SiteStatus.COMPLETED, SiteStatus.DELETED] or not is_known_site:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                "Diese Baustelle kann mobil nicht nachgetragen werden.",
            )

        existing_assignment = self.db.scalar(
            select(Assignment)
            .options(
                selectinload(Assignment.person),
                selectinload(Assignment.site).selectinload(Site.project_manager),
                selectinload(Assignment.site).selectinload(Site.visible_note_blocks),
            )
            .where(
                Assignment.person_id == current_user.person_id,
                Assignment.site_id == payload.site_id,
                Assignment.start_date <= payload.work_date,
                Assignment.end_date >= payload.work_date,
            )
            .limit(1)
        )
        if existing_assignment is not None:
            peers = self._load_assignment_colleagues(
                [existing_assignment], person_id=current_user.person_id,
                start=existing_assignment.start_date, end=existing_assignment.end_date,
            )
            return self._build_assignment(existing_assignment, colleagues=peers[existing_assignment.id])

        result = AssignmentService(self.db).create_assignment(
            AssignmentCreate(
                site_id=payload.site_id,
                person_id=current_user.person_id,
                start_date=payload.work_date,
                end_date=payload.work_date,
                assignment_type=AssignmentType.SELF_PLANNED,
                note=SELF_PLANNED_NOTE,
            ),
            user_id=current_user.id,
            audit_action="assignment.mobile_self_planned",
        )
        peers = self._load_assignment_colleagues(
            [result.assignment], person_id=current_user.person_id,
            start=result.assignment.start_date, end=result.assignment.end_date,
        )
        return self._build_assignment(result.assignment, colleagues=peers[result.assignment.id])

    def _is_known_site_for_mobile(self, *, person_id: int, site_id: int) -> bool:
        return self.db.scalar(
            select(Assignment.id)
            .where(
                Assignment.person_id == person_id,
                Assignment.site_id == site_id,
                Assignment.end_date >= self._known_site_cutoff(),
            )
            .limit(1)
        ) is not None

    @staticmethod
    def _known_site_cutoff(*, months: int = KNOWN_SITE_LOOKBACK_MONTHS) -> date:
        return date.today() - timedelta(days=months * 31)

    @staticmethod
    def _require_person_id(current_user: User) -> int:
        if current_user.person_id is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Dieser Benutzer ist keiner Person zugeordnet.",
            )
        return current_user.person_id

    def _build_assignment(
        self,
        assignment: Assignment,
        *,
        end_date: date | None = None,
        colleagues: list[MobileAssignmentColleague] | None = None,
    ) -> MobileAssignment:
        return MobileAssignment(
            id=assignment.id,
            start_date=assignment.start_date,
            end_date=end_date or assignment.end_date,
            assignment_type=assignment.assignment_type,
            note=assignment.note,
            person=self._build_person(assignment.person),
            site=self._build_site(assignment.site),
            colleagues=colleagues,
        )

    def _build_site(self, site: Site) -> MobileSite:
        notes = [MobileSiteNote.model_validate(note) for note in site.visible_note_blocks if note.content.strip()]
        # Old installed apps know only site.info. Compose their display text at the
        # response boundary, without changing general notes used by the plan matrix.
        legacy_sections = [site.info] if site.info else []
        for note in notes:
            updated_at = note.updated_at
            if updated_at.tzinfo is None:
                updated_at = updated_at.replace(tzinfo=timezone.utc)
            stand = updated_at.astimezone(ZoneInfo("Europe/Berlin")).strftime("%d.%m.%Y")
            legacy_sections.append(f"[{note.title} · {stand}]\n{note.content}")
        legacy_info = "\n\n".join(legacy_sections) if notes else site.info
        return MobileSite(
            id=site.id,
            site_number=site.site_number,
            name=site.name,
            location=site.location,
            address=site.address,
            street=getattr(site, "street", None),
            house_number=getattr(site, "house_number", None),
            postal_code=getattr(site, "postal_code", None),
            city=getattr(site, "city", None),
            address_extra=getattr(site, "address_extra", None),
            customer=site.customer,
            project_manager=self._build_person(site.project_manager) if site.project_manager else None,
            status=site.status,
            info=legacy_info,
            general_info=site.info,
            note_blocks=notes,
            requires_extra_work_approval=bool(getattr(site, "requires_extra_work_approval", False)),
        )

    def _build_person(self, person: Person) -> MobilePerson:
        return MobilePerson(
            id=person.id,
            first_name=getattr(person, "first_name", None),
            last_name=getattr(person, "last_name", None),
            display_name=person.display_name,
            phone=person.phone,
            email=person.email,
            can_sign_measurements_immediately=person.can_sign_measurements_immediately,
        )
