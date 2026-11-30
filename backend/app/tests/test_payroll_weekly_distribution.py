from __future__ import annotations

from datetime import date, time, timedelta

import pytest

from app.models.absence import Absence
from app.models.enums import AbsenceStatus, AbsenceType, OvernightStatus
from app.models.person import Person
from app.models.person_work_day import PersonWorkDay
from app.models.site import Site
from app.models.work_time_entry import WorkTimeEntry
from app.services.payroll_month_xlsx_service import (
    _allocate_weekday_minutes,
    build_payroll_month_plan,
)
from app.services.payroll_travel_expense_service import PayrollTravelMarkings


PERSON = Person(id=1, display_name="Test Monteur", weekly_hours=40)
WEEK_START = date(2026, 8, 3)


@pytest.mark.parametrize(
    ("total_minutes", "day_count", "expected"),
    [
        (0, 0, ()),
        (0, 5, (0, 0, 0, 0, 0)),
        (7 * 60 + 45, 5, (465, 0, 0, 0, 0)),
        (26 * 60, 5, (480, 480, 480, 120, 0)),
        (36 * 60, 5, (480, 480, 480, 480, 240)),
        (40 * 60, 5, (480, 480, 480, 480, 480)),
        (43 * 60, 5, (540, 540, 540, 480, 480)),
        (43 * 60 + 30, 5, (540, 540, 540, 510, 480)),
        (45 * 60, 5, (540, 540, 540, 540, 540)),
        (46 * 60 + 15, 5, (600, 555, 540, 540, 540)),
        (52 * 60 + 30, 5, (660, 660, 630, 600, 600)),
    ],
)
def test_allocate_weekday_minutes_matches_confirmed_examples(
    total_minutes: int,
    day_count: int,
    expected: tuple[int, ...],
) -> None:
    assert _allocate_weekday_minutes(total_minutes, day_count) == expected


@pytest.mark.parametrize(
    ("total_minutes", "day_count"),
    [
        (-1, 5),
        (1, 0),
        (0, -1),
        (-1, -1),
    ],
)
def test_allocate_weekday_minutes_rejects_invalid_inputs(
    total_minutes: int,
    day_count: int,
) -> None:
    with pytest.raises(ValueError):
        _allocate_weekday_minutes(total_minutes, day_count)


@pytest.mark.parametrize("day_count", range(1, 6))
@pytest.mark.parametrize(
    "total_minutes",
    [0, 1, 14, 59, 60, 479, 480, 481, 1_559, 1_560, 2_399, 2_400, 2_401, 2_611, 3_127],
)
def test_allocate_weekday_minutes_always_preserves_nonnegative_totals(
    total_minutes: int,
    day_count: int,
) -> None:
    allocation = _allocate_weekday_minutes(total_minutes, day_count)

    assert len(allocation) == day_count
    assert sum(allocation) == total_minutes
    assert all(minutes >= 0 for minutes in allocation)


@pytest.mark.parametrize(
    "daily_minutes",
    [
        [720, 660, 660, 570],
        [900, 300, 600, 450, 360],
    ],
    ids=["four-actual-days", "five-actual-days"],
)
def test_month_plan_distributes_four_and_five_actual_days(
    daily_minutes: list[int],
) -> None:
    entries = [
        make_entry(index + 1, WEEK_START + timedelta(days=index), minutes)
        for index, minutes in enumerate(daily_minutes)
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=8,
        entries=entries,
    )

    assert work_minutes_by_date(plan) == {
        WEEK_START + timedelta(days=0): 540,
        WEEK_START + timedelta(days=1): 540,
        WEEK_START + timedelta(days=2): 540,
        WEEK_START + timedelta(days=3): 510,
        WEEK_START + timedelta(days=4): 480,
    }
    assert sum(day.net_work_minutes for day in plan.days) == 43 * 60 + 30
    assert entry_snapshots(entries) == before


def test_unchanged_allocated_actual_day_keeps_its_original_display() -> None:
    entries = [
        make_entry(1, WEEK_START, 600, start=time(6), end=time(16), break_minutes=60),
        make_entry(
            2, WEEK_START + timedelta(days=1), 360, start=time(6), end=time(16), break_minutes=60
        ),
        make_entry(
            3, WEEK_START + timedelta(days=2), 480, start=time(7), end=time(16), break_minutes=60
        ),
        make_entry(
            4, WEEK_START + timedelta(days=3), 600, start=time(6), end=time(16), break_minutes=60
        ),
        make_entry(
            5, WEEK_START + timedelta(days=4), 360, start=time(6), end=time(16), break_minutes=60
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)
    days = {day.work_date: day for day in plan.days}

    unchanged = days[WEEK_START + timedelta(days=2)]
    assert unchanged.net_work_minutes == 480
    assert unchanged.start_time == time(7)
    assert unchanged.end_time == time(16)
    assert unchanged.break_minutes == 60
    assert unchanged.source_entry_ids == (3,)
    for offset in (0, 1, 3, 4):
        changed = days[WEEK_START + timedelta(days=offset)]
        assert changed.net_work_minutes == 480
        assert changed.break_minutes == 45
        assert changed.end_time == time(14, 45)
    assert entry_snapshots(entries) == before


def test_zero_day_has_no_shift_and_synthetic_days_do_not_invent_travel_data() -> None:
    first_site = Site(id=1, site_number="1001", name="Montag", city="Achim")
    last_site = Site(id=2, site_number="1002", name="Dienstag", city="Bremen")
    entries = [
        make_entry(
            1,
            WEEK_START,
            780,
            start=time(6),
            end=time(19),
            site=first_site,
            overnight_status=OvernightStatus.NONE,
        ),
        make_entry(
            2,
            WEEK_START + timedelta(days=1),
            780,
            start=time(7),
            end=time(20),
            site=last_site,
            overnight_status=OvernightStatus.NONE,
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)
    days = {day.work_date: day for day in plan.days}

    assert [days[WEEK_START + timedelta(days=offset)].net_work_minutes for offset in range(5)] == [
        480,
        480,
        480,
        120,
        0,
    ]
    for offset in (2, 3):
        synthetic = days[WEEK_START + timedelta(days=offset)]
        assert synthetic.start_time == time(7)
        assert synthetic.commission_number == "1002"
        assert synthetic.site_place == "Bremen"
        assert synthetic.overnight_status is None
        assert synthetic.source_entry_ids == ()
        assert synthetic.is_derived is True
        assert plan.travel_expenses.markings[synthetic.work_date] == PayrollTravelMarkings()

    zero_day = days[WEEK_START + timedelta(days=4)]
    assert zero_day.net_work_minutes == 0
    assert zero_day.start_time is None
    assert zero_day.end_time is None
    assert zero_day.break_minutes == 0
    assert zero_day.overnight_status is None
    assert zero_day.source_entry_ids == ()
    assert zero_day.is_derived is True
    assert plan.travel_expenses.markings[zero_day.work_date] == PayrollTravelMarkings()
    assert entry_snapshots(entries) == before


def test_actual_weekday_allocated_zero_keeps_source_context_and_travel_marking() -> None:
    friday = WEEK_START + timedelta(days=4)
    friday_site = Site(
        id=3,
        site_number="FRI-3",
        name="Freitagsbaustelle",
        city="Wilhelmshaven",
    )
    entries = [
        make_entry(
            1,
            WEEK_START,
            120,
            start=time(6),
            end=time(8),
            overnight_status=OvernightStatus.NONE,
        ),
        make_entry(
            2,
            friday,
            60,
            start=time(8),
            end=time(10),
            break_minutes=60,
            site=friday_site,
            overnight_status=OvernightStatus.SELF_PAID,
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)
    days = {day.work_date: day for day in plan.days}

    assert [days[WEEK_START + timedelta(days=offset)].net_work_minutes for offset in range(5)] == [
        180,
        0,
        0,
        0,
        0,
    ]
    actual_zero = days[friday]
    assert actual_zero.start_time is None
    assert actual_zero.end_time is None
    assert actual_zero.break_minutes == 0
    assert actual_zero.source_entry_ids == (2,)
    assert actual_zero.commission_number == "FRI-3"
    assert actual_zero.site_name == "Freitagsbaustelle"
    assert actual_zero.site_place == "Wilhelmshaven"
    assert actual_zero.overnight_status == OvernightStatus.SELF_PAID
    assert actual_zero.is_derived is False
    assert plan.travel_expenses.markings[friday] == PayrollTravelMarkings(
        travel_14=True,
        overnight_20=True,
    )
    for offset in (1, 2, 3):
        synthetic_date = WEEK_START + timedelta(days=offset)
        synthetic = days[synthetic_date]
        assert synthetic.is_derived is True
        assert synthetic.source_entry_ids == ()
        assert synthetic.overnight_status is None
        assert plan.travel_expenses.markings[synthetic_date] == PayrollTravelMarkings()
    assert sum(day.net_work_minutes for day in plan.days) == 180
    assert entry_snapshots(entries) == before


@pytest.mark.parametrize(
    ("absence_type", "absence_minutes"),
    [
        (AbsenceType.VACATION, 480),
        (AbsenceType.SICK, 0),
        (AbsenceType.SCHOOL, None),
        (AbsenceType.FREE, None),
        (AbsenceType.OTHER, None),
    ],
)
def test_active_absence_is_preserved_and_only_other_weekdays_are_distributed(
    absence_type: AbsenceType,
    absence_minutes: int | None,
) -> None:
    blocked_date = WEEK_START + timedelta(days=2)
    entries = entries_around_blocked_weekday()
    before = entry_snapshots(entries)
    absence = Absence(
        person_id=PERSON.id,
        absence_type=absence_type,
        start_date=blocked_date,
        end_date=blocked_date,
        status=AbsenceStatus.ACTIVE,
    )

    plan = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=8,
        entries=entries,
        absences=[absence],
    )

    assert work_minutes_by_date(plan) == {
        WEEK_START + timedelta(days=0): 660,
        WEEK_START + timedelta(days=1): 660,
        WEEK_START + timedelta(days=3): 660,
        WEEK_START + timedelta(days=4): 630,
    }
    blocked_day = next((day for day in plan.days if day.work_date == blocked_date), None)
    if absence_minutes is None:
        assert blocked_day is None
    else:
        assert blocked_day is not None
        assert blocked_day.absence_type == absence_type
        assert blocked_day.net_work_minutes == absence_minutes
        assert blocked_day.start_time is None
        assert blocked_day.end_time is None
        assert blocked_day.break_minutes == 0
    assert entry_snapshots(entries) == before


def test_public_holiday_is_preserved_and_only_other_weekdays_are_distributed() -> None:
    blocked_date = WEEK_START + timedelta(days=2)
    entries = entries_around_blocked_weekday()
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=8,
        entries=entries,
        non_working_dates={blocked_date},
    )

    assert work_minutes_by_date(plan) == {
        WEEK_START + timedelta(days=0): 660,
        WEEK_START + timedelta(days=1): 660,
        WEEK_START + timedelta(days=3): 660,
        WEEK_START + timedelta(days=4): 630,
    }
    assert all(day.work_date != blocked_date for day in plan.days)
    assert entry_snapshots(entries) == before


@pytest.mark.parametrize("blocked_kind", ["holiday", "vacation"])
def test_worked_blocked_day_stays_fully_unchanged_while_other_hours_move(
    blocked_kind: str,
) -> None:
    blocked_date = WEEK_START + timedelta(days=2)
    entries = [
        make_entry(1, WEEK_START, 780, start=time(6), end=time(19)),
        make_entry(2, WEEK_START + timedelta(days=1), 780, start=time(6), end=time(19)),
        make_entry(
            3,
            blocked_date,
            150,
            start=time(6),
            end=time(9),
            break_minutes=30,
        ),
    ]
    before = entry_snapshots(entries)
    kwargs: dict[str, object] = {}
    if blocked_kind == "holiday":
        kwargs["non_working_dates"] = {blocked_date}
    else:
        kwargs["absences"] = [
            Absence(
                person_id=PERSON.id,
                absence_type=AbsenceType.VACATION,
                start_date=blocked_date,
                end_date=blocked_date,
                status=AbsenceStatus.ACTIVE,
            )
        ]

    plan = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=8,
        entries=entries,
        **kwargs,
    )
    days = {day.work_date: day for day in plan.days}

    assert {work_date: days[work_date].net_work_minutes for work_date in sorted(days)} == {
        WEEK_START + timedelta(days=0): 480,
        WEEK_START + timedelta(days=1): 480,
        WEEK_START + timedelta(days=2): 150,
        WEEK_START + timedelta(days=3): 480,
        WEEK_START + timedelta(days=4): 120,
    }
    blocked_day = days[blocked_date]
    assert blocked_day.start_time == time(6)
    assert blocked_day.end_time == time(9)
    assert blocked_day.break_minutes == 30
    assert blocked_day.source_entry_ids == (3,)
    assert blocked_day.is_derived is False
    assert blocked_day.absence_type is None
    assert sum(day.net_work_minutes for day in plan.days) == sum(
        entry.work_minutes for entry in entries
    )
    assert entry_snapshots(entries) == before


def test_month_boundary_distributes_each_months_hours_without_borrowing() -> None:
    week_start = date(2026, 9, 28)
    entries = [
        make_entry(index + 1, week_start + timedelta(days=index), minutes)
        for index, minutes in enumerate((720, 660, 660, 570))
    ]
    before = entry_snapshots(entries)

    september = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=9,
        entries=entries,
    )
    october = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=10,
        entries=entries,
    )

    assert work_minutes_by_date(september) == {
        date(2026, 9, 28): 720,
        date(2026, 9, 29): 660,
        date(2026, 9, 30): 660,
    }
    assert work_minutes_by_date(october) == {
        date(2026, 10, 1): 480,
        date(2026, 10, 2): 90,
    }
    assert sum(day.net_work_minutes for day in september.days) == 34 * 60
    assert sum(day.net_work_minutes for day in october.days) == 9 * 60 + 30
    assert entry_snapshots(entries) == before


def test_five_actual_days_keep_saturday_and_ignore_zero_and_gps_for_the_cutoff() -> None:
    saturday = WEEK_START + timedelta(days=5)
    saturday_site = Site(
        id=20,
        site_number="SAT-20",
        name="Samstagsbaustelle",
        city="Oldenburg",
    )
    entries = [
        *[
            make_entry(index + 1, WEEK_START + timedelta(days=index), minutes)
            for index, minutes in enumerate((720, 660, 660, 570))
        ],
        make_entry(
            5,
            saturday,
            300,
            start=time(8),
            end=time(14),
            break_minutes=60,
            site=saturday_site,
            overnight_status=OvernightStatus.SELF_PAID,
        ),
        make_entry(6, WEEK_START + timedelta(days=4), 0),
        make_entry(
            7,
            WEEK_START + timedelta(days=6),
            600,
            start=time(6),
            end=time(16),
            source="gps_suggestion",
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)
    days = {day.work_date: day for day in plan.days}

    assert {work_date: day.net_work_minutes for work_date, day in days.items()} == {
        WEEK_START + timedelta(days=0): 540,
        WEEK_START + timedelta(days=1): 540,
        WEEK_START + timedelta(days=2): 540,
        WEEK_START + timedelta(days=3): 510,
        WEEK_START + timedelta(days=4): 480,
        saturday: 300,
    }
    saturday_day = days[saturday]
    assert saturday_day.start_time == time(8)
    assert saturday_day.end_time == time(14)
    assert saturday_day.break_minutes == 60
    assert saturday_day.commission_number == "SAT-20"
    assert saturday_day.site_name == "Samstagsbaustelle"
    assert saturday_day.site_place == "Oldenburg"
    assert saturday_day.overnight_status == OvernightStatus.SELF_PAID
    assert saturday_day.source_entry_ids == (5,)
    assert saturday_day.is_derived is False
    assert WEEK_START + timedelta(days=6) not in days
    assert days[WEEK_START + timedelta(days=4)].source_entry_ids == ()
    assert entry_snapshots(entries) == before


def test_more_than_five_actual_days_stay_unchanged_across_a_month_boundary() -> None:
    week_start = date(2026, 9, 28)
    specifications = (
        (0, 720, time(6), time(19), 60),
        (1, 660, time(6), time(18), 60),
        (2, 660, time(6), time(18), 60),
        (3, 570, time(6), time(16, 30), 60),
        (5, 300, time(8), time(13, 30), 30),
        (6, 240, time(9), time(13), 0),
    )
    entries = []
    for identifier, (offset, minutes, start, end, break_minutes) in enumerate(
        specifications,
        start=1,
    ):
        site = Site(
            id=30 + identifier,
            site_number=f"SITE-{identifier}",
            name=f"Baustelle {identifier}",
            city=f"Ort {identifier}",
        )
        entries.append(
            make_entry(
                identifier,
                week_start + timedelta(days=offset),
                minutes,
                start=start,
                end=end,
                break_minutes=break_minutes,
                site=site,
                overnight_status=OvernightStatus.NONE,
            )
        )
    before = entry_snapshots(entries)

    september = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=9,
        entries=entries,
    )
    october = build_payroll_month_plan(
        person=PERSON,
        year=2026,
        month=10,
        entries=entries,
    )

    assert work_minutes_by_date(september) == {
        date(2026, 9, 28): 720,
        date(2026, 9, 29): 660,
        date(2026, 9, 30): 660,
    }
    assert work_minutes_by_date(october) == {
        date(2026, 10, 1): 570,
        date(2026, 10, 3): 300,
        date(2026, 10, 4): 240,
    }
    assert all(day.is_derived is False for day in (*september.days, *october.days))
    assert all(day.work_date != date(2026, 10, 2) for day in october.days)
    assert_plan_days_match_entries(september, entries)
    assert_plan_days_match_entries(october, entries)
    assert entry_snapshots(entries) == before


def test_weekend_only_work_does_not_create_weekdays() -> None:
    entries = [
        make_entry(
            1,
            WEEK_START + timedelta(days=5),
            300,
            start=time(8),
            end=time(14),
            break_minutes=60,
            site=Site(id=41, site_number="SAT", name="Samstag", city="Leer"),
        ),
        make_entry(
            2,
            WEEK_START + timedelta(days=6),
            240,
            start=time(9),
            end=time(13),
            site=Site(id=42, site_number="SUN", name="Sonntag", city="Emden"),
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)

    assert work_minutes_by_date(plan) == {
        WEEK_START + timedelta(days=5): 300,
        WEEK_START + timedelta(days=6): 240,
    }
    assert all(day.work_date.weekday() >= 5 for day in plan.days)
    assert_plan_days_match_entries(plan, entries)
    assert entry_snapshots(entries) == before


def test_zero_hour_and_gps_entries_are_not_actual_workdays() -> None:
    entries = [
        make_entry(1, WEEK_START, 0, start=time(6), end=time(6)),
        make_entry(
            2,
            WEEK_START + timedelta(days=1),
            480,
            start=time(6),
            end=time(14),
            source="gps_suggestion",
        ),
    ]
    before = entry_snapshots(entries)

    plan = build_payroll_month_plan(person=PERSON, year=2026, month=8, entries=entries)

    assert plan.days == ()
    assert entry_snapshots(entries) == before


def entries_around_blocked_weekday() -> list[WorkTimeEntry]:
    offsets = (0, 1, 3, 4)
    minutes = (900, 300, 900, 510)
    return [
        make_entry(index + 1, WEEK_START + timedelta(days=offset), value)
        for index, (offset, value) in enumerate(zip(offsets, minutes, strict=True))
    ]


def make_entry(
    identifier: int,
    work_date: date,
    work_minutes: int,
    *,
    start: time | None = None,
    end: time | None = None,
    break_minutes: int = 0,
    site: Site | None = None,
    overnight_status: OvernightStatus | None = None,
    source: str = "manual",
) -> WorkTimeEntry:
    item = WorkTimeEntry(
        id=identifier,
        person_id=PERSON.id,
        site_id=site.id if site is not None else None,
        work_date=work_date,
        start_time=start,
        end_time=end,
        break_minutes=break_minutes,
        travel_minutes=0,
        work_minutes=work_minutes,
        source=source,
        status="submitted",
    )
    if site is not None:
        item.site = site
    if overnight_status is not None:
        item.__dict__["work_day"] = PersonWorkDay(
            person_id=PERSON.id,
            work_date=work_date,
            overnight_status=overnight_status.value,
        )
    return item


def work_minutes_by_date(plan) -> dict[date, int]:
    return {day.work_date: day.net_work_minutes for day in plan.days if day.absence_type is None}


def assert_plan_days_match_entries(plan, entries: list[WorkTimeEntry]) -> None:
    entries_by_date = {entry.work_date: entry for entry in entries}
    for day in plan.days:
        entry = entries_by_date[day.work_date]
        site = getattr(entry, "site", None)
        assert day.net_work_minutes == entry.work_minutes
        assert day.start_time == entry.start_time
        assert day.end_time == entry.end_time
        assert day.break_minutes == entry.break_minutes
        assert day.commission_number == (site.site_number if site is not None else None)
        assert day.site_name == (site.name if site is not None else None)
        assert day.site_place == (site.city if site is not None else None)
        assert day.source_entry_ids == (entry.id,)
        assert day.is_derived is False


def entry_snapshots(entries: list[WorkTimeEntry]) -> list[tuple[object, ...]]:
    return [
        (
            entry.id,
            entry.work_date,
            entry.start_time,
            entry.end_time,
            entry.break_minutes,
            entry.work_minutes,
            entry.travel_minutes,
            entry.payroll_corrected_start_time,
            entry.payroll_corrected_end_time,
            entry.payroll_corrected_break_minutes,
            entry.payroll_corrected_work_minutes,
            entry.site_id,
            entry.source,
            getattr(getattr(entry, "work_day", None), "overnight_status", None),
        )
        for entry in entries
    ]
