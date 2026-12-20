from decimal import Decimal
from io import BytesIO

import pdfplumber
import pytest

from app.models.enums import MeasurementBatchOrigin
from app.models.site_measurement_item import (
    SiteMeasurementAreaRow,
    SiteMeasurementBatch,
    SiteMeasurementEntry,
    SiteMeasurementItem,
)
from app.services.measurement_pdf_service import (
    MATRIX_AREA_LABEL_X,
    MATRIX_AREA_ROW_LINES,
    MATRIX_COLUMN_BOUNDARIES,
    MATRIX_X,
    MeasurementPdfService,
)
from app.tests.test_measurement_service import create_measurement_base, create_site, db_session


def _mobile_pdf(labels):
    with db_session() as db:
        site = create_site(db)
        base = create_measurement_base(db, site)
        batch = SiteMeasurementBatch(
            site=site, measurement_base=base, number=1, title="Aufmaß 1",
            origin=MeasurementBatchOrigin.MONTEUR.value, status="submitted",
        )
        item = SiteMeasurementItem(
            site=site, measurement_base=base, position="P1", description="Kabelrinne",
            unit="m", sort_order=1,
        )
        db.add_all([batch, item])
        for index, label in enumerate(labels):
            db.add(SiteMeasurementAreaRow(
                measurement_batch=batch, site=site, area_or_comment=label, sort_order=index,
            ))
            db.add(SiteMeasurementEntry(
                measurement_batch=batch, site=site, measurement_item=item,
                area_or_comment=label, quantity=Decimal(21 + index), status="submitted",
            ))
        db.commit()
        return MeasurementPdfService(db)._render_batch_pdf_content(batch=batch, mode="checked")


def _row_chars(page, index, span=1):
    top, bottom = MATRIX_AREA_ROW_LINES[index], MATRIX_AREA_ROW_LINES[index + span]
    return [
        char for char in page.chars
        if MATRIX_AREA_LABEL_X < char["x0"] < MATRIX_COLUMN_BOUNDARIES[1]
        and bottom < (char["y0"] + char["y1"]) / 2 < top
    ]


def test_mobile_locations_shrink_then_wrap_inside_their_own_cells():
    labels = [
        "UG 2.013",
        "BAUABSCHNITT 2 UNTERGESCHOSS SÜD",
        "BAUABSCHNITT 2 UNTERGESCHOSS SOZIALRÄUME",
        "W" * 44,
        *[f"Raum {n}" for n in range(5, 12)],
        "ÜBERGANG ZWISCHEN UNTERGESCHOSS UND HAUPTGEBÄUDE",
    ]
    with pdfplumber.open(BytesIO(_mobile_pdf(labels))) as pdf:
        [page] = pdf.pages
        for index, label in enumerate(labels):
            chars = _row_chars(page, index)
            location = [c for c in chars if c["x0"] < MATRIX_X]
            quantity = [c for c in chars if c["x0"] >= MATRIX_X]
            assert "".join(c["text"] for c in location).replace(" ", "") == label.replace(" ", "")
            assert "".join(c["text"] for c in quantity) == f"{21 + index},00"
            assert max(c["x1"] for c in location) <= MATRIX_X - 1.99
            assert all(
                MATRIX_AREA_ROW_LINES[index + 1] < c["y0"] < c["y1"] < MATRIX_AREA_ROW_LINES[index]
                for c in location
            )
            wrapped = index in (2, 3, 11)
            assert len({c["y0"] for c in location}) == (2 if wrapped else 1)
            if index == 1 or wrapped:
                assert location[0]["size"] < 7.3
            else:
                assert location[0]["size"] == pytest.approx(7.3)
        assert "318,00" in page.extract_text()


def test_large_location_moves_to_next_sheet_with_its_quantity_and_subtotal():
    labels = [f"Raum {n}" for n in range(11)] + ["W" * 1000, "Ende"]
    with pdfplumber.open(BytesIO(_mobile_pdf(labels))) as pdf:
        first, second, last = pdf.pages
        assert "286,00" in first.extract_text()
        chars = _row_chars(second, 0, 12)
        assert "".join(c["text"] for c in chars if c["x1"] < MATRIX_X) == labels[11]
        assert "".join(c["text"] for c in chars if c["x0"] > MATRIX_X) == "32,00"
        assert second.extract_text().count("32,00") == 2
        assert "Ende" in last.extract_text()
        assert last.extract_text().count("33,00") == 2
