"""Regress the October example through both export paths and download formatting."""
from datetime import date, timedelta
from io import BytesIO
from zipfile import ZipFile
import xml.etree.ElementTree as ET

import pytest

from app.models.enums import OvernightStatus
from app.models.person import Person
from app.services.payroll_month_xlsx_service import (
    PayrollMonthSheet, build_payroll_month_xlsx, build_payroll_months_xlsx,
)
from app.services.payroll_workbook_presentation import prepare_payroll_workbook_download
from app.tests.test_payroll_month_xlsx_service import NS, cell_text, make_entry


OCTOBER_WEEKS = (
    (1, [11.75, 6], [9, 8.75]),
    (5, [9.5, 9.5, 9, 9.5, 6.5], [9, 9, 9, 9, 8]),
    (12, [9.5, 9.5, 9.75, 10, 7.5], [10, 9.25, 9, 9, 9]),
    (19, [10.5, 8.5, 9.5, 8.5, 7.5], [9, 9, 9, 9, 8.5]),
    (26, [9.5, 9.5, 10.5, 8.5, 7.5], [9.5, 9, 9, 9, 9]),
)


@pytest.mark.parametrize("combined", [False, True], ids=["single", "combined"])
def test_october_example_keeps_198_hours_allowances_and_approved_account_split(combined):
    person = Person(id=1, display_name="Test Monteur", weekly_hours=40)
    entries = []
    expected = {}
    for start, original_hours, allocated_hours in OCTOBER_WEEKS:
        for offset, (hours, allocated) in enumerate(zip(original_hours, allocated_hours, strict=True)):
            work_date = date(2026, 10, start) + timedelta(days=offset)
            end_minutes = 6 * 60 + int(hours * 60) + 30
            entries.append(make_entry(
                len(entries) + 1, work_date, "06:00",
                f"{end_minutes // 60:02d}:{end_minutes % 60:02d}", None,
                break_minutes=30, overnight_status=OvernightStatus.NONE,
            ))
            expected[work_date] = allocated
    before = [dict(item.__dict__) for item in entries]
    kwargs = dict(
        person=person, year=2026, month=10, entries=entries,
        opening_balance_minutes=78 * 60, closing_balance_minutes=100 * 60,
        account_settlement={"payout_minutes": 2 * 60},
    )
    if combined:
        result = build_payroll_months_xlsx([PayrollMonthSheet(sheet_name="Test", **kwargs)])
        plan = result.plans[0]
    else:
        result = build_payroll_month_xlsx(**kwargs)
        plan = result.plan
    assert {day.work_date: day.net_work_minutes / 60 for day in plan.days} == expected
    assert sum(day.net_work_minutes for day in plan.days) == 198 * 60
    assert [dict(item.__dict__) for item in entries] == before

    for download in (False, True):
        content = prepare_payroll_workbook_download(result.content) if download else result.content
        with ZipFile(BytesIO(content)) as workbook:
            assert workbook.testzip() is None
            sheet = ET.fromstring(workbook.read("xl/worksheets/sheet1.xml"))
        factor = 1 if download else 24
        assert float(cell_text(sheet, "E41")) * factor == pytest.approx(198)
        for work_date, hours in expected.items():
            assert float(cell_text(sheet, f"E{work_date.day + 9}")) * factor == pytest.approx(hours)
        assert float(cell_text(sheet, "D46")) == 174
        assert float(cell_text(sheet, "D47")) * factor == pytest.approx(2)
        assert float(cell_text(sheet, "K50")) * factor == pytest.approx(78)
        assert float(cell_text(sheet, "K51")) * factor == pytest.approx(100)
        assert float(cell_text(sheet, "E50")) == 22
        assert float(cell_text(sheet, "G50")) == 308
        assert float(cell_text(sheet, "D48")) == 0
        assert sheet.find('.//main:c[@r="E41"]/main:f', NS).text == 'SUM(E10:E40)'
        for day in range(1, 32):
            work_date = date(2026, 10, day)
            assert cell_text(sheet, f"J{day + 9}") == ("x" if work_date in expected else "")
            if work_date.weekday() >= 5:
                assert cell_text(sheet, f"E{day + 9}") == ""
