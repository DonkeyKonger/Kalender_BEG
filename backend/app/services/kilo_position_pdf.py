"""Render a static, print-safe kilo-position sheet from the supplied PDF master."""

from __future__ import annotations

from copy import deepcopy
from datetime import date as Date, datetime
from decimal import Decimal, ROUND_HALF_UP, localcontext
from functools import lru_cache
from importlib import resources
from io import BytesIO
from typing import Any

from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas


KILO_POSITION_TEMPLATE_RESOURCE = (
    "templates/kilo_positions/Kiloposition_Vorlage_Formular.pdf"
)
KILO_POSITION_ROW_COUNT = 23
_MAX_DECIMAL_PLACES = 6
_DECIMAL_QUANTUM = Decimal("0.000001")
_WEIGHT_QUANTUM = Decimal("0.01")
_HEADER_FIELDS = {"Bauvorhaben", "Aufmaßblatt", "Datum", "Gesamtsumme"}
_ROW_FIELD_PREFIXES = (
    "Pos NrRow",
    "Art NrRow",
    "Art BezRow",
    "MengeRow",
    "Gewicht in kgRow",
)


class KiloPositionPdfValidationError(ValueError):
    """Raised when kilo-position data cannot be represented safely."""


def render_kilo_position_pdf(
    *,
    project: str,
    sheet: str,
    date: Date,
    rows: list[dict],
) -> bytes:
    """Return one flattened A4 sheet; optional row positions default to input order."""
    project_text = _plain_text(project, "project")
    sheet_text = _plain_text(sheet, "sheet")
    if not isinstance(date, Date) or isinstance(date, datetime):
        raise KiloPositionPdfValidationError("date must be a datetime.date")
    if not isinstance(rows, list):
        raise KiloPositionPdfValidationError("rows must be a list")
    if len(rows) > KILO_POSITION_ROW_COUNT:
        raise KiloPositionPdfValidationError(
            f"At most {KILO_POSITION_ROW_COUNT} kilo positions are supported"
        )

    normalized_rows: list[dict[str, object]] = []
    occupied_positions: set[int] = set()
    for index, row in enumerate(rows, 1):
        normalized_row = _normalize_row(row, index)
        position = normalized_row["position"]
        if position in occupied_positions:
            raise KiloPositionPdfValidationError(
                f"Row position {position} is used more than once"
            )
        occupied_positions.add(position)  # type: ignore[arg-type]
        normalized_rows.append(normalized_row)
    source = PdfReader(BytesIO(_template_bytes()))
    if len(source.pages) != 1:
        raise KiloPositionPdfValidationError("Kilo-position template must contain one page")
    source_page = source.pages[0]
    rects = _widget_rectangles(source_page)
    expected_fields = _expected_fields()
    if set(rects) != expected_fields:
        missing = sorted(expected_fields - set(rects))
        unexpected = sorted(set(rects) - expected_fields)
        raise KiloPositionPdfValidationError(
            f"Kilo-position template fields differ (missing={missing}, unexpected={unexpected})"
        )

    width = float(source_page.mediabox.width)
    height = float(source_page.mediabox.height)
    overlay = _render_overlay(
        width=width,
        height=height,
        rects=rects,
        project=project_text,
        sheet=sheet_text,
        document_date=date,
        rows=normalized_rows,
    )

    page = deepcopy(source_page)
    page.pop(NameObject("/Annots"), None)
    page.pop(NameObject("/AA"), None)
    writer = PdfWriter()
    writer.add_page(page)
    writer.pages[0].merge_page(PdfReader(BytesIO(overlay)).pages[0])
    writer.add_metadata(
        {
            "/Title": "Massen Kiloposition",
            "/Producer": "Kalender BEG",
        }
    )
    writer.pages[0].compress_content_streams()
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@lru_cache(maxsize=1)
def _template_bytes() -> bytes:
    return resources.files("app").joinpath(KILO_POSITION_TEMPLATE_RESOURCE).read_bytes()


def _expected_fields() -> set[str]:
    fields = set(_HEADER_FIELDS)
    for row_number in range(1, KILO_POSITION_ROW_COUNT + 1):
        fields.update(f"{prefix}{row_number}" for prefix in _ROW_FIELD_PREFIXES)
    return fields


def _widget_rectangles(page: Any) -> dict[str, tuple[float, float, float, float]]:
    rectangles: dict[str, tuple[float, float, float, float]] = {}
    for reference in page.get("/Annots") or []:
        widget = reference.get_object()
        if widget.get("/Subtype") != "/Widget" or not isinstance(widget.get("/T"), str):
            continue
        name = str(widget["/T"])
        if name in rectangles:
            raise KiloPositionPdfValidationError(f"Duplicate template field: {name}")
        raw_rect = widget.get("/Rect")
        if raw_rect is None or len(raw_rect) != 4:
            raise KiloPositionPdfValidationError(f"Template field has no rectangle: {name}")
        x1, y1, x2, y2 = (float(value) for value in raw_rect)
        if not (x1 < x2 and y1 < y2):
            raise KiloPositionPdfValidationError(f"Template field has an invalid rectangle: {name}")
        rectangles[name] = (x1, y1, x2, y2)
    return rectangles


def _normalize_row(row: object, row_number: int) -> dict[str, object]:
    if not isinstance(row, dict):
        raise KiloPositionPdfValidationError(f"Row {row_number} must be a dictionary")
    required = {"article_number", "description", "quantity", "unit", "weight"}
    missing = required - set(row)
    if missing:
        raise KiloPositionPdfValidationError(
            f"Row {row_number} is missing: {', '.join(sorted(missing))}"
        )
    quantity = _decimal(row["quantity"], f"rows[{row_number}].quantity")
    if quantity < 0:
        raise KiloPositionPdfValidationError(f"Row {row_number} quantity must not be negative")
    weight_value = row["weight"]
    weight = None if weight_value is None else _decimal(
        weight_value, f"rows[{row_number}].weight"
    )
    if weight is not None and weight < 0:
        raise KiloPositionPdfValidationError(f"Row {row_number} weight must not be negative")
    position = row.get("position", row_number)
    if isinstance(position, bool) or not isinstance(position, int):
        raise KiloPositionPdfValidationError(
            f"Row {row_number} position must be an integer from 1 to {KILO_POSITION_ROW_COUNT}"
        )
    if not 1 <= position <= KILO_POSITION_ROW_COUNT:
        raise KiloPositionPdfValidationError(
            f"Row {row_number} position must be from 1 to {KILO_POSITION_ROW_COUNT}"
        )
    return {
        "position": position,
        "article_number": _plain_text(row["article_number"], f"rows[{row_number}].article_number"),
        "description": _plain_text(row["description"], f"rows[{row_number}].description"),
        "quantity": quantity,
        "unit": _plain_text(row["unit"], f"rows[{row_number}].unit"),
        "weight": weight,
    }


def _plain_text(value: object, field: str) -> str:
    if not isinstance(value, str):
        raise KiloPositionPdfValidationError(f"{field} must be a string")
    return " ".join(value.split())


def _decimal(value: object, field: str) -> Decimal:
    if not isinstance(value, Decimal) or not value.is_finite():
        raise KiloPositionPdfValidationError(f"{field} must be a finite Decimal")
    return value


def _format_decimal(value: Decimal) -> str:
    if value > 0 and value < _DECIMAL_QUANTUM / 2:
        return "<0,000001"
    with localcontext() as context:
        context.prec = max(28, len(value.as_tuple().digits) + abs(value.adjusted()) + 8)
        rounded = value.quantize(_DECIMAL_QUANTUM, rounding=ROUND_HALF_UP)
    text = format(rounded, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text.replace(".", ",") or "0"


def _format_weight(value: Decimal) -> str:
    with localcontext() as context:
        context.prec = max(28, len(value.as_tuple().digits) + abs(value.adjusted()) + 8)
        rounded = value.quantize(_WEIGHT_QUANTUM, rounding=ROUND_HALF_UP)
    return format(rounded, ".2f").replace(".", ",")


def _render_overlay(
    *,
    width: float,
    height: float,
    rects: dict[str, tuple[float, float, float, float]],
    project: str,
    sheet: str,
    document_date: Date,
    rows: list[dict[str, object]],
) -> bytes:
    output = BytesIO()
    pdf = canvas.Canvas(output, pagesize=(width, height), pageCompression=1)
    pdf.setTitle("Massen Kiloposition")
    _draw_fitted_text(pdf, project, rects["Bauvorhaben"], align="left", max_size=9)
    _draw_fitted_text(pdf, sheet, rects["Aufmaßblatt"], align="center", max_size=9)
    _draw_fitted_text(
        pdf,
        document_date.strftime("%d.%m.%Y"),
        rects["Datum"],
        align="center",
        max_size=8.5,
    )

    known_weights: list[Decimal] = []
    missing_weight_count = 0
    rows_by_position = {row["position"]: row for row in rows}
    for row_number in range(1, KILO_POSITION_ROW_COUNT + 1):
        _draw_fitted_text(
            pdf,
            str(row_number),
            rects[f"Pos NrRow{row_number}"],
            align="center",
            max_size=8,
        )
        row = rows_by_position.get(row_number)
        if row is None:
            continue
        quantity = row["quantity"]
        unit = row["unit"]
        weight = row["weight"]
        _draw_fitted_text(
            pdf,
            str(row["article_number"]),
            rects[f"Art NrRow{row_number}"],
            align="left",
            max_size=8,
        )
        _draw_fitted_text(
            pdf,
            str(row["description"]),
            rects[f"Art BezRow{row_number}"],
            align="left",
            max_size=8,
        )
        quantity_text = _format_decimal(quantity)  # type: ignore[arg-type]
        if unit:
            quantity_text = f"{quantity_text} {unit}"
        _draw_fitted_text(
            pdf,
            quantity_text,
            rects[f"MengeRow{row_number}"],
            align="right",
            max_size=8,
        )
        if weight is None:
            weight_text = "-"
            missing_weight_count += 1
        else:
            known_weights.append(weight)  # type: ignore[arg-type]
            weight_text = _format_weight(weight)  # type: ignore[arg-type]
        _draw_fitted_text(
            pdf,
            weight_text,
            rects[f"Gewicht in kgRow{row_number}"],
            align="right",
            max_size=8,
        )

    total_text = _format_weight(sum(known_weights, Decimal("0"))) if known_weights else "-"
    _draw_fitted_text(
        pdf,
        total_text,
        rects["Gesamtsumme"],
        align="right",
        max_size=9,
    )
    if known_weights and missing_weight_count:
        total_rect = rects["Gesamtsumme"]
        _draw_fitted_text(
            pdf,
            "Teilsumme - Gewichte fehlen",
            (total_rect[0], total_rect[1] - 11, total_rect[2], total_rect[1] - 1),
            align="right",
            max_size=6.5,
            min_size=4.5,
            padding=0,
        )
    pdf.save()
    return output.getvalue()


def _draw_fitted_text(
    pdf: canvas.Canvas,
    text: str,
    rect: tuple[float, float, float, float],
    *,
    align: str,
    max_size: float,
    min_size: float = 4.5,
    padding: float = 2,
) -> None:
    if not text:
        return
    x1, y1, x2, y2 = rect
    available = max(1.0, x2 - x1 - 2 * padding)
    size = max_size
    while size > min_size and stringWidth(text, "Helvetica", size) > available:
        size = max(min_size, size - 0.25)
    fitted = text
    if stringWidth(fitted, "Helvetica", size) > available:
        suffix = "..."
        while fitted and stringWidth(fitted + suffix, "Helvetica", size) > available:
            fitted = fitted[:-1]
        fitted = fitted.rstrip() + suffix if fitted else suffix
    baseline = y1 + max(0, ((y2 - y1) - size) / 2) + 1.2
    pdf.setFont("Helvetica", size)
    pdf.setFillColorRGB(0, 0, 0)
    if align == "center":
        pdf.drawCentredString((x1 + x2) / 2, baseline, fitted)
    elif align == "right":
        pdf.drawRightString(x2 - padding, baseline, fitted)
    else:
        pdf.drawString(x1 + padding, baseline, fitted)
