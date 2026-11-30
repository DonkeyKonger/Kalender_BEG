from datetime import date, time, timedelta
from io import BytesIO
from zipfile import ZipFile
import xml.etree.ElementTree as ET

import pytest

from app.models.absence import Absence
from app.models.enums import AbsenceStatus, AbsenceType
from app.services.payroll_month_xlsx_service import (
    PayrollMonthSheet,
    build_payroll_month_plan,
    build_payroll_month_xlsx,
    build_payroll_months_xlsx,
)
from app.tests.test_payroll_month_minutes import PERSON, entry, number


def boundary_entries(monday, minutes):
    return [entry(index + 1, monday + timedelta(days=index), start_time="06:00",
                  end_time=time((6 * 60 + value + 45) // 60, (value + 45) % 60),
                  break_minutes=45, work_minutes=value)
            for index, value in enumerate(minutes) if value is not None]


@pytest.mark.parametrize("monday,minutes,expected", [
    (date(2026, 9, 28), [600] * 4, {(2026, 9): [600] * 3, (2026, 10): [480, 120]}),
    (date(2026, 8, 31), [600] * 4, {(2026, 8): [600], (2026, 9): [480, 480, 480, 360]}),
    (date(2026, 6, 29), [600] * 4, {(2026, 6): [600] * 2, (2026, 7): [480, 480, 240]}),
    # Actual September/October attachment: 34 hours stay in September; 9:30
    # becomes Thursday 8:00 and Friday 1:30, without borrowing across months.
    (date(2026, 9, 28), [720, 660, 660, 570], {(2026, 9): [720, 660, 660], (2026, 10): [480, 90]}),
    (date(2025, 12, 29), [600] * 4, {(2025, 12): [600] * 3, (2026, 1): [480, 120]}),
    # The only day in the next month has no recorded hours to redistribute.
    (date(2026, 12, 28), [600] * 4, {(2026, 12): [600] * 4, (2027, 1): []}),
    # Also retain the month's own hours if the missing day precedes the boundary.
    (date(2026, 9, 28), [600, 600, None, 600, 600], {(2026, 9): [480, 480, 240], (2026, 10): [600, 600]}),
])
def test_boundary_segments_preserve_their_own_hours_and_use_explicit_allocation(monday, minutes, expected):
    entries = boundary_entries(monday, minutes)
    before = [dict(item.__dict__) for item in entries]
    entries_by_date = {item.work_date: item for item in entries}
    for (year, month), daily_minutes in expected.items():
        plan = build_payroll_month_plan(person=PERSON, year=year, month=month, entries=entries)
        assert [day.net_work_minutes for day in plan.days] == daily_minutes
        assert sum(daily_minutes) == sum(item.work_minutes for item in entries
                                         if (item.work_date.year, item.work_date.month) == (year, month))
        assert all((day.work_date.year, day.work_date.month) == (year, month) for day in plan.days)
        for day in plan.days:
            if day.is_derived:
                assert day.work_date not in entries_by_date
                assert day.source_entry_ids == ()
                if day.net_work_minutes:
                    assert day.break_minutes == 45
                    assert (day.end_time.hour * 60 + day.end_time.minute
                            - day.start_time.hour * 60 - day.start_time.minute) == day.net_work_minutes + 45
                else:
                    assert day.start_time is None
                    assert day.end_time is None
                    assert day.break_minutes == 0
            else:
                source = entries_by_date[day.work_date]
                assert day.source_entry_ids == (source.id,)
                if day.net_work_minutes == source.work_minutes:
                    assert day.start_time == source.start_time
                    assert day.end_time == source.end_time
                    assert day.break_minutes == source.break_minutes
                elif day.net_work_minutes:
                    assert day.break_minutes == 45
                    assert (day.end_time.hour * 60 + day.end_time.minute
                            - day.start_time.hour * 60 - day.start_time.minute) == day.net_work_minutes + 45
                else:
                    assert day.start_time is None
                    assert day.end_time is None
                    assert day.break_minutes == 0
    assert [dict(item.__dict__) for item in entries] == before


@pytest.mark.parametrize("blocked_kind", ["absence", "holiday"])
def test_boundary_blocked_day_is_excluded_without_losing_segment_hours(blocked_kind):
    entries = boundary_entries(date(2026, 9, 28), [600] * 4)
    before = [dict(item.__dict__) for item in entries]
    kwargs = {}
    if blocked_kind == "absence":
        kwargs["absences"] = [Absence(person_id=PERSON.id, absence_type=AbsenceType.FREE,
                                     start_date=date(2026, 10, 2), end_date=date(2026, 10, 2),
                                     status=AbsenceStatus.ACTIVE)]
    else:
        kwargs["non_working_dates"] = {date(2026, 10, 2)}
    plan = build_payroll_month_plan(person=PERSON, year=2026, month=10, entries=entries, **kwargs)
    assert not any(day.is_derived for day in plan.days)
    assert [(day.work_date, day.net_work_minutes) for day in plan.days] == [(date(2026, 10, 1), 600)]
    assert [dict(item.__dict__) for item in entries] == before


@pytest.mark.parametrize("minutes, expected, derived_dates", [
    ([600, 600, 600, 345], [345, 0], {date(2026, 10, 2)}),
    ([None, 600, 600, 600], [480, 120], {date(2026, 10, 2)}),
    ([600, 600, 600, 600, 60], [480, 180], set()),
    ([720, 720, 720, 30], [30, 0], {date(2026, 10, 2)}),
])
def test_boundary_segments_below_old_thresholds_follow_the_same_policy(
    minutes, expected, derived_dates,
):
    entries = boundary_entries(date(2026, 9, 28), minutes)
    before = [dict(item.__dict__) for item in entries]
    plan = build_payroll_month_plan(person=PERSON, year=2026, month=10, entries=entries)

    assert [day.net_work_minutes for day in plan.days] == expected
    assert {day.work_date for day in plan.days if day.is_derived} == derived_dates
    assert sum(day.net_work_minutes for day in plan.days) == sum(
        item.work_minutes for item in entries if item.work_date.month == 10
    )
    for day in plan.days:
        if day.net_work_minutes == 0:
            assert day.start_time is None
            assert day.end_time is None
            assert day.break_minutes == 0
    assert [dict(item.__dict__) for item in entries] == before


def test_single_and_combined_workbooks_write_the_same_boundary_days_and_totals():
    entries = boundary_entries(date(2026, 9, 28), [720, 660, 660, 570])
    for month, expected in [(9, {28: 720, 29: 660, 30: 660}), (10, {1: 480, 2: 90})]:
        single = build_payroll_month_xlsx(person=PERSON, year=2026, month=month, entries=entries)
        combined = build_payroll_months_xlsx([PayrollMonthSheet(PERSON, "Test", 2026, month, entries)])
        for content in (single.content, combined.content):
            with ZipFile(BytesIO(content)) as workbook:
                sheet = ET.fromstring(workbook.read("xl/worksheets/sheet1.xml"))
            assert number(sheet, "E41") * 1440 == pytest.approx(sum(expected.values()))
            for day, minutes in expected.items():
                assert number(sheet, f"E{day + 9}") * 1440 == pytest.approx(minutes)
