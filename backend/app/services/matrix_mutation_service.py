from datetime import date as Date, timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.assignment import Assignment
from app.models.person import Person
from app.models.planning_cell_mark import PlanningCellMark
from app.repositories.assignment_repository import AssignmentRepository
from app.repositories.person_repository import PersonRepository
from app.repositories.site_repository import SiteRepository
from app.schemas.matrix import MatrixCellMarkPatch, MatrixCellPatch, MatrixEntryInput, MatrixRangePatch
from app.services.audit_service import AuditService
from app.services.conflict_service import ConflictMessage, ConflictService
from app.services.external_person_service import ExternalPersonService
from app.services.matrix_service import MatrixService
from app.services.push_notification_service import PushNotificationService


class MatrixMutationService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.assignments = AssignmentRepository(db)
        self.people = PersonRepository(db)
        self.sites = SiteRepository(db)
        self.audit = AuditService(db)
        self.conflicts = ConflictService(db)
        self.external_people = ExternalPersonService(db)

    def patch_cell(self, payload: MatrixCellPatch, user_id: int) -> dict:
        return self._replace_range(
            site_id=payload.site_id,
            start_date=payload.date,
            end_date=payload.date,
            entries=payload.entries,
            user_id=user_id,
            action="matrix.cell.updated",
        )

    def patch_range(self, payload: MatrixRangePatch, user_id: int) -> dict:
        if payload.end_date < payload.start_date:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enddatum liegt vor Startdatum.")
        initial_person_ids = payload.initial_person_ids
        if initial_person_ids is None:
            # Compatibility with already-open/older clients: their entry list
            # is seeded from the first selected cell, not the whole range.
            initial_person_ids = [item.person_id for item in self.assignments.list(
                start=payload.start_date, end=payload.start_date, site_id=payload.site_id,
            )]
        return self._replace_range(
            site_id=payload.site_id,
            start_date=payload.start_date,
            end_date=payload.end_date,
            entries=payload.entries,
            user_id=user_id,
            action="matrix.range.updated",
            initial_person_ids=set(initial_person_ids),
        )


    def patch_cell_mark(self, payload: MatrixCellMarkPatch, user_id: int) -> dict:
        end_date = payload.end_date or payload.date
        if end_date < payload.date:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enddatum liegt vor Startdatum.")
        if self.sites.get(payload.site_id) is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Baustelle nicht gefunden.")

        existing_by_date = {item.mark_date: item for item in self.db.scalars(
            select(PlanningCellMark).where(
                PlanningCellMark.site_id == payload.site_id,
                PlanningCellMark.mark_date >= payload.date,
                PlanningCellMark.mark_date <= end_date,
            )
        )}
        # One transaction for the complete selection; assignments are never modified.
        for offset in range((end_date - payload.date).days + 1):
            mark_date = payload.date + timedelta(days=offset)
            existing = existing_by_date.get(mark_date)
            old_value = {
                "site_id": payload.site_id,
                "date": mark_date.isoformat(),
                "mark": existing.mark.value if existing else None,
            }

            if payload.mark is None:
                if existing is not None:
                    self.db.delete(existing)
            elif existing is None:
                self.db.add(
                    PlanningCellMark(
                        site_id=payload.site_id,
                        mark_date=mark_date,
                        mark=payload.mark,
                        created_by_user_id=user_id,
                        updated_by_user_id=user_id,
                    )
                )
            else:
                existing.mark = payload.mark
                existing.updated_by_user_id = user_id

            self.audit.record(
                user_id=user_id,
                action="matrix.cell.mark.updated",
                entity_type="matrix_cell_mark",
                entity_id=payload.site_id,
                old_value=old_value,
                new_value={**old_value, "mark": payload.mark.value if payload.mark else None},
            )
        self.db.commit()
        return {
            "warnings": [],
            "infos": [],
            "updated_cells": MatrixService(self.db).get_site_cells(
                site_id=payload.site_id,
                start=payload.date,
                end=end_date,
            ),
        }

    def _replace_range(
        self,
        *,
        site_id: int,
        start_date: Date,
        end_date: Date,
        entries: list[MatrixEntryInput],
        user_id: int,
        action: str,
        initial_person_ids: set[int] | None = None,
    ) -> dict:
        if self.sites.get(site_id) is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Baustelle nicht gefunden.")

        people = self._resolve_entries(entries)
        existing = self.assignments.list(start=start_date, end=end_date, site_id=site_id)
        requested_person_ids = {person.id for person in people}
        removed = [item for item in existing if item.person_id not in requested_person_ids
                   and (initial_person_ids is None or item.person_id in initial_person_ids)]
        people_to_plan = [person for person in people
                          if initial_person_ids is None or person.id not in initial_person_ids]
        affected_person_ids = {assignment.person_id for assignment in removed}
        excluded_ids = {assignment.id for assignment in existing}
        blockers: list[ConflictMessage] = []
        warnings: list[ConflictMessage] = []
        infos: list[ConflictMessage] = []

        for person in people_to_plan:
            check = self.conflicts.check_assignment(
                person_id=person.id,
                site_id=site_id,
                start_date=start_date,
                end_date=end_date,
                exclude_assignment_ids=excluded_ids,
            )
            blockers.extend(check.blockers)
            warnings.extend(check.warnings)
            infos.extend(check.infos)

        old_value = {"assignments": [self._snapshot(item) for item in existing]}
        requested = {
            "site_id": site_id,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "people": [person.id for person in people],
        }
        if initial_person_ids is not None:
            requested["initial_person_ids"] = sorted(initial_person_ids)

        if blockers:
            self.audit.record(
                user_id=user_id,
                action=f"{action}.rejected",
                entity_type="matrix",
                entity_id=site_id,
                old_value=old_value,
                new_value={
                    "requested": requested,
                    "blockers": [item.to_dict() for item in blockers],
                    "warnings": [item.to_dict() for item in warnings],
                    "infos": [item.to_dict() for item in infos],
                },
            )
            self.db.commit()
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                {
                    "message": "Matrixaenderung wurde wegen Konflikten blockiert.",
                    "blockers": [item.to_dict() for item in blockers],
                    "warnings": [item.to_dict() for item in warnings],
                    "infos": [item.to_dict() for item in infos],
                },
            )

        for assignment in removed:
            self._split_or_delete_assignment(assignment, start_date, end_date, user_id)

        created = []
        for person in people_to_plan:
            # Keep every retained assignment intact, including its ID and metadata.
            # Only dates not already planned for this person need new assignments.
            retained = [item for item in existing if item.person_id == person.id]
            for gap_start, gap_end in uncovered_assignment_ranges(retained, start_date, end_date):
                affected_person_ids.add(person.id)
                assignment = Assignment(
                    site_id=site_id,
                    person_id=person.id,
                    start_date=gap_start,
                    end_date=gap_end,
                    created_by_user_id=user_id,
                    updated_by_user_id=user_id,
                )
                self.assignments.add(assignment)
                created.append(assignment)

        self.audit.record(
            user_id=user_id,
            action=action,
            entity_type="matrix",
            entity_id=site_id,
            old_value=old_value,
            new_value={**requested, "created_count": len(created)},
        )
        push_notifications = PushNotificationService(self.db)
        for person_id in sorted(affected_person_ids):
            push_notifications.record_plan_change_for_person(person_id)
        self.db.commit()
        return {
            "warnings": [item.to_dict() for item in warnings],
            "infos": [item.to_dict() for item in infos],
            "updated_cells": MatrixService(self.db).get_site_cells(
                site_id=site_id,
                # Removed assignments may have been split outside the edited range.
                # Return those cells too, so drag/resize never use stale assignment IDs.
                start=min([start_date, *(item.start_date for item in removed)]),
                end=max([end_date, *(item.end_date for item in removed)]),
            ),
        }

    def _resolve_entries(self, entries: list[MatrixEntryInput]) -> list[Person]:
        people: list[Person] = []
        seen_ids: set[int] = set()
        for entry in entries:
            person = self._resolve_entry(entry)
            if person.id not in seen_ids:
                people.append(person)
                seen_ids.add(person.id)
        return people

    def _resolve_entry(self, entry: MatrixEntryInput) -> Person:
        if entry.person_id is not None and entry.external_name:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Eingabe ist nicht eindeutig.")
        if entry.person_id is not None:
            person = self.people.get(entry.person_id)
            if person is None:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Person nicht gefunden.")
            return person
        if entry.external_name:
            return self.external_people.resolve_external_temp(entry.external_name)
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Matrixeintrag ist leer.")

    def _split_or_delete_assignment(
        self,
        assignment: Assignment,
        start_date: Date,
        end_date: Date,
        user_id: int,
    ) -> None:
        if assignment.start_date < start_date:
            self.assignments.add(
                Assignment(
                    site_id=assignment.site_id,
                    person_id=assignment.person_id,
                    start_date=assignment.start_date,
                    end_date=start_date - timedelta(days=1),
                    assignment_type=assignment.assignment_type,
                    note=assignment.note,
                    created_by_user_id=assignment.created_by_user_id,
                    updated_by_user_id=user_id,
                )
            )
        if assignment.end_date > end_date:
            self.assignments.add(
                Assignment(
                    site_id=assignment.site_id,
                    person_id=assignment.person_id,
                    start_date=end_date + timedelta(days=1),
                    end_date=assignment.end_date,
                    assignment_type=assignment.assignment_type,
                    note=assignment.note,
                    created_by_user_id=assignment.created_by_user_id,
                    updated_by_user_id=user_id,
                )
            )
        self.assignments.delete(assignment)

    def _snapshot(self, assignment: Assignment) -> dict:
        return {
            "id": assignment.id,
            "site_id": assignment.site_id,
            "person_id": assignment.person_id,
            "start_date": assignment.start_date.isoformat(),
            "end_date": assignment.end_date.isoformat(),
            "assignment_type": assignment.assignment_type.value,
            "note": assignment.note,
        }


def uncovered_assignment_ranges(
    assignments: list[Assignment], start_date: Date, end_date: Date,
) -> list[tuple[Date, Date]]:
    """Return only missing dates; existing assignment boundaries are independent."""
    cursor = start_date
    gaps = []
    for assignment in sorted(assignments, key=lambda item: (item.start_date, item.end_date)):
        if assignment.start_date > cursor:
            gaps.append((cursor, min(end_date, assignment.start_date - timedelta(days=1))))
        if assignment.end_date >= end_date:
            return gaps
        cursor = max(cursor, assignment.end_date + timedelta(days=1))
    if cursor <= end_date:
        gaps.append((cursor, end_date))
    return gaps
