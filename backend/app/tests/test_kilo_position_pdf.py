from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
from importlib import resources
from io import BytesIO

import pytest
import pdfplumber
from pypdf import PdfReader

from app.services.kilo_position_pdf import (
    KILO_POSITION_TEMPLATE_RESOURCE,
    KILO_POSITION_ROW_COUNT,
    KiloPositionPdfValidationError,
    render_kilo_position_pdf,
)


TEMPLATE_SHA256 = "0bc4d861cd1b2075ba3efea97c1abb6c6b2ff4cd0b4c71a09c17cfbc1fb115e3"


def _row(**overrides):
    row = {
        "article_number": "6047638",
        "description": "Kabelrinne 200 mm",
        "quantity": Decimal("12.5"),
        "unit": "m",
        "weight": Decimal("4.75"),
    }
    row.update(overrides)
    return row


def _reader_and_text(content: bytes):
    reader = PdfReader(BytesIO(content))
    return reader, reader.pages[0].extract_text()


def test_packaged_master_is_the_supplied_reference_pdf():
    content = resources.files("app").joinpath(KILO_POSITION_TEMPLATE_RESOURCE).read_bytes()

    assert sha256(content).hexdigest() == TEMPLATE_SHA256


def test_render_is_static_printable_and_uses_the_master_layout():
    content = render_kilo_position_pdf(
        project="Nexperia Hamburg",
        sheet="K-01",
        date=date(2026, 12, 14),
        rows=[_row()],
    )

    reader, text = _reader_and_text(content)
    root = reader.trailer["/Root"]
    assert len(reader.pages) == 1
    assert float(reader.pages[0].mediabox.width) == pytest.approx(595.2755)
    assert float(reader.pages[0].mediabox.height) == pytest.approx(841.8898)
    assert not reader.get_fields()
    assert "/AcroForm" not in root
    assert not reader.pages[0].get("/Annots")
    assert all(key not in root for key in ("/Names", "/OpenAction", "/AA"))
    assert b"/JavaScript" not in content and b"/JS" not in content
    assert "Nexperia Hamburg" in text
    assert "K-01" in text
    assert "14.12.2026" in text
    assert "6047638" in text
    assert "Kabelrinne 200 mm" in text
    assert "12,5 m" in text
    assert text.count("4,75") == 2  # Row weight and complete total.


def test_missing_weights_show_dashes_and_mark_a_known_total_as_partial():
    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="2",
        date=date(2026, 12, 14),
        rows=[
            _row(weight=Decimal("1.23456789")),
            _row(article_number="2", quantity=Decimal("0.0000001"), unit="Stck", weight=None),
        ],
    )

    _, text = _reader_and_text(content)
    assert text.count("1,23") == 2
    assert "<0,000001 Stck" in text
    assert "Teilsumme - Gewichte fehlen" in text
    assert "-" in text


def test_weights_use_commercial_two_decimal_rounding():
    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="Rundung",
        date=date(2026, 12, 14),
        rows=[
            _row(article_number="1", weight=Decimal("0.005")),
            _row(article_number="2", weight=Decimal("0.004")),
        ],
    )

    _, text = _reader_and_text(content)
    assert text.count("0,01") == 2  # First row and 0.009 unrounded total.
    assert text.count("0,00") == 1


def test_total_is_calculated_from_unrounded_weights():
    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="Summe",
        date=date(2026, 12, 14),
        rows=[
            _row(article_number="1", weight=Decimal("0.004")),
            _row(article_number="2", weight=Decimal("0.004")),
        ],
    )

    _, text = _reader_and_text(content)
    assert text.count("0,00") == 2
    assert text.count("0,01") == 1  # 0.008 total, not the sum of displayed row values.


def test_all_missing_weights_show_dash_as_total_without_partial_sum_note():
    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="3",
        date=date(2026, 12, 14),
        rows=[_row(weight=None), _row(article_number="2", weight=None)],
    )

    _, text = _reader_and_text(content)
    assert text.count("-") >= 3  # Two row values and the total.
    assert "Teilsumme - Gewichte fehlen" not in text


def test_render_accepts_exactly_twenty_three_rows():
    rows = [_row(article_number=str(index)) for index in range(1, KILO_POSITION_ROW_COUNT + 1)]

    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="23",
        date=date(2026, 12, 14),
        rows=rows,
    )

    _, text = _reader_and_text(content)
    assert "23" in text


def test_explicit_positions_preserve_blank_rows_and_render_position_twenty_three():
    content = render_kilo_position_pdf(
        project="Projekt",
        sheet="Lücken",
        date=date(2026, 12, 14),
        rows=[
            _row(position=7, article_number="ART-7", description="Zeile Sieben"),
            _row(position=23, article_number="ART-23", description="Zeile Dreiundzwanzig"),
        ],
    )

    with pdfplumber.open(BytesIO(content)) as pdf:
        words = pdf.pages[0].extract_words()

    def word_top(text):
        matches = [word["top"] for word in words if word["text"] == text]
        assert len(matches) == 1
        return matches[0]

    assert word_top("ART-7") == pytest.approx(word_top("7"), abs=1)
    assert word_top("ART-23") == pytest.approx(word_top("23"), abs=1)
    assert word_top("ART-7") < word_top("ART-23")


@pytest.mark.parametrize(
    ("kwargs", "message"),
    [
        (
            {"rows": [_row() for _ in range(KILO_POSITION_ROW_COUNT + 1)]},
            "At most 23",
        ),
        ({"rows": [_row(quantity=Decimal("NaN"))]}, "finite Decimal"),
        ({"rows": [_row(weight=Decimal("Infinity"))]}, "finite Decimal"),
        ({"rows": [_row(quantity=Decimal("-1"))]}, "quantity must not be negative"),
        ({"rows": [_row(weight=Decimal("-1"))]}, "weight must not be negative"),
        ({"rows": [_row(position=0)]}, "position must be from 1 to 23"),
        ({"rows": [_row(position=True)]}, "position must be an integer"),
        (
            {"rows": [_row(position=7), _row(article_number="2", position=7)]},
            "position 7 is used more than once",
        ),
        ({"date": datetime(2026, 12, 14, 8, 30)}, "datetime.date"),
    ],
)
def test_render_rejects_unrepresentable_values(kwargs, message):
    values = {
        "project": "Projekt",
        "sheet": "1",
        "date": date(2026, 12, 14),
        "rows": [_row()],
    }
    values.update(kwargs)

    with pytest.raises(KiloPositionPdfValidationError, match=message):
        render_kilo_position_pdf(**values)
