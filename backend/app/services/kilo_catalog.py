"""Price-free DATANORM catalogue data used for kilo-position calculations."""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import re

import pandas as pd


MISSING_TEXT = "-"

_UNIT_LABELS = {
    alias: label
    for label, aliases in {
        "st": ("st", "stk", "stck", "stück", "stueck", "stücke", "stuecke", "pce", "pcs", "piece"),
        "m": ("m", "mtr", "meter", "lfm", "laufmeter"),
        "paar": ("paar", "pa", "pr", "pair"),
        "vpe": ("vpe", "verpackungseinheit"),
        "kg": ("kg", "kgm", "kilogramm"),
        "std": ("h", "std", "stunde", "stunden"),
        "psch": ("psch", "pausch", "pauschal"),
    }.items()
    for alias in aliases
}

_WEIGHT_RE = re.compile(
    r"(?:^|\n)\s*(?:Gewicht|Gew\.)\s*:\s*"
    r"(?P<weight>\d+(?:[.,]\d+)?)\s*(?:kg\s*)?"
    r"(?:(?:per|pro)\s+(?P<basis>\d+(?:[.,]\d+)?))?\s*(?=$|\n)",
    flags=re.IGNORECASE,
)


@dataclass(frozen=True)
class KiloCatalogRow:
    """Immutable cached form; ``to_api`` returns a fresh mutable mapping."""

    article_number: str
    description: str
    unit: str
    weight_kg: str | None
    weight_basis: str | None
    search_text: str

    def to_api(self) -> dict[str, str | None]:
        return {
            "article_number": self.article_number,
            "description": self.description,
            "unit": self.unit,
            "weight_kg": self.weight_kg,
            "weight_basis": self.weight_basis,
            "search_text": self.search_text,
        }


def build_kilo_catalog(frame: pd.DataFrame) -> tuple[KiloCatalogRow, ...]:
    """Build a price-free, immutable catalogue from the active DATANORM frame.

    Duplicate article identifiers are omitted completely: a caller cannot safely
    select one of several conflicting source rows.  Weight and its reference
    quantity are derived exclusively from the description text; DATANORM's
    independent price-unit field is deliberately never consulted.
    """

    if frame.empty or "Artikelnummer" not in frame:
        return ()

    source_rows = frame.to_dict(orient="records")
    article_numbers = [_required_text(row.get("Artikelnummer")) for row in source_rows]
    counts = Counter(article for article in article_numbers if article is not None)
    rows: list[KiloCatalogRow] = []

    for source, article_number in zip(source_rows, article_numbers, strict=True):
        if article_number is None or counts[article_number] != 1:
            continue
        full_description = (
            _display_text(source.get("Bezeichnung"))
            .replace("\r\n", "\n")
            .replace("\r", "\n")
        )
        weight_kg, weight_basis = _description_weight(full_description)
        rows.append(
            KiloCatalogRow(
                article_number=article_number,
                description=_display_text(source.get("Kurzbezeichnung")),
                unit=_unit_label(source.get("Einheit")),
                weight_kg=weight_kg,
                weight_basis=weight_basis,
                search_text=full_description.casefold(),
            )
        )

    return tuple(rows)


def kilo_line_weight(row: Mapping[str, object], quantity: Decimal) -> Decimal | None:
    """Return the exact line weight, or ``None`` for incomplete/invalid data."""

    weight = _decimal(row.get("weight_kg"))
    basis = _decimal(row.get("weight_basis"))
    if (
        weight is None
        or basis is None
        or weight < 0
        or basis <= 0
        or not isinstance(quantity, Decimal)
        or not quantity.is_finite()
    ):
        return None
    return quantity * weight / basis


def _description_weight(description: str) -> tuple[str | None, str | None]:
    match = _WEIGHT_RE.search(description)
    if match is None:
        return None, None
    weight = _decimal(match.group("weight"))
    basis = _decimal(match.group("basis"))
    if weight is None or weight < 0:
        return None, None
    return (
        format(weight, "f"),
        format(basis, "f") if basis is not None and basis > 0 else None,
    )


def _required_text(value: object) -> str | None:
    if _missing(value):
        return None
    text = str(value).strip()
    return text or None


def _display_text(value: object) -> str:
    return _required_text(value) or MISSING_TEXT


def _unit_label(value: object) -> str:
    text = _display_text(value)
    return _UNIT_LABELS.get(text.casefold().rstrip("."), text)


def _missing(value: object) -> bool:
    if value is None:
        return True
    try:
        return bool(pd.isna(value))
    except (TypeError, ValueError):
        return False


def _decimal(value: object) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    text = str(value).strip()
    if not text or text == MISSING_TEXT:
        return None
    try:
        number = Decimal(text.replace(",", "."))
    except (InvalidOperation, ValueError):
        return None
    return number if number.is_finite() else None
