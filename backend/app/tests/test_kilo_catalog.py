from decimal import Decimal

import pandas as pd
import pytest

from app.services.kilo_catalog import build_kilo_catalog, kilo_line_weight
from app.services.price_comparison_storage import snapshot
from app.tests.test_price_comparison_routes import context as route_context, upload


context = route_context


def test_catalog_extracts_both_obo_weight_labels_without_price_data() -> None:
    frame = pd.DataFrame(
        [
            {
                "Artikelnummer": "6047611",
                "Bezeichnung": (
                    "Kabelrinne RKSM Magic\nRKSM 610 FS\nMat.: Stahl\n"
                    "Gewicht: 132,131 per 100"
                ),
                "Kurzbezeichnung": "RKSM 610 FS",
                "Einheit": "MTR",
                "Nettopreis": 38.40,
                "Preiseinheit": "0",
            },
            {
                "Artikelnummer": "1003038",
                "Bezeichnung": "Befestigungsschelle\n604 3 G\nGew.: 0,052 kg pro 100",
                "Kurzbezeichnung": "604 3 G",
                "Einheit": "STCK",
                "Nettopreis": 0.1945,
                "Preiseinheit": "2",
            },
        ]
    )

    rows = [row.to_api() for row in build_kilo_catalog(frame)]

    assert rows == [
        {
            "article_number": "6047611",
            "description": "RKSM 610 FS",
            "unit": "m",
            "weight_kg": "132.131",
            "weight_basis": "100",
            "search_text": frame.iloc[0]["Bezeichnung"].casefold(),
        },
        {
            "article_number": "1003038",
            "description": "604 3 G",
            "unit": "st",
            "weight_kg": "0.052",
            "weight_basis": "100",
            "search_text": frame.iloc[1]["Bezeichnung"].casefold(),
        },
    ]
    serialized = repr(rows)
    assert "38.4" not in serialized
    assert "0.1945" not in serialized
    assert "Nettopreis" not in serialized
    assert "Preiseinheit" not in serialized


def test_catalog_never_uses_price_basis_and_marks_missing_values() -> None:
    frame = pd.DataFrame(
        [
            {
                "Artikelnummer": "1",
                "Bezeichnung": "Artikel ohne Gewicht",
                "Kurzbezeichnung": None,
                "Einheit": float("nan"),
                "Preiseinheit": "2",
                "Nettopreis": 12.5,
            },
            {
                "Artikelnummer": "2",
                "Bezeichnung": "Unvollständig\nGewicht: 1,500 kg",
                "Kurzbezeichnung": "Typ 2",
                "Einheit": "STCK",
                "Preiseinheit": "3",
            },
        ]
    )

    rows = [row.to_api() for row in build_kilo_catalog(frame)]

    assert rows[0] == {
        "article_number": "1",
        "description": "-",
        "unit": "-",
        "weight_kg": None,
        "weight_basis": None,
        "search_text": "artikel ohne gewicht",
    }
    assert rows[1]["weight_kg"] == "1.500"
    assert rows[1]["weight_basis"] is None


@pytest.mark.parametrize(("raw", "label"), [
    (" Stk. ", "st"), ("Stück", "st"), ("lfm", "m"), ("PR", "paar"),
    ("vpe", "vpe"), ("KGM", "kg"), ("m²", "m²"), ("mA", "mA"),
])
def test_catalog_normalizes_known_unit_aliases_and_preserves_other_units(raw, label):
    frame = pd.DataFrame([{"Artikelnummer": "1", "Einheit": raw}])
    assert build_kilo_catalog(frame)[0].unit == label


def test_catalog_omits_every_row_for_a_duplicate_article_identifier() -> None:
    frame = pd.DataFrame(
        [
            {"Artikelnummer": "10", "Bezeichnung": "A", "Kurzbezeichnung": "A", "Einheit": "MTR"},
            {"Artikelnummer": "10", "Bezeichnung": "B", "Kurzbezeichnung": "B", "Einheit": "STCK"},
            {"Artikelnummer": "20", "Bezeichnung": "C", "Kurzbezeichnung": "C", "Einheit": "VPE"},
            {"Artikelnummer": None, "Bezeichnung": "D", "Kurzbezeichnung": "D", "Einheit": "PAAR"},
        ]
    )

    rows = build_kilo_catalog(frame)

    assert [row.article_number for row in rows] == ["20"]
    assert rows[0].unit == "vpe"


@pytest.mark.parametrize(
    "row,quantity,expected",
    [
        ({"weight_kg": "132.131", "weight_basis": "100"}, Decimal("3"), Decimal("3.96393")),
        ({"weight_kg": "0,052", "weight_basis": "100"}, Decimal("250"), Decimal("0.130")),
        ({"weight_kg": "0", "weight_basis": "100"}, Decimal("5"), Decimal("0")),
        ({"weight_kg": None, "weight_basis": "100"}, Decimal("5"), None),
        ({"weight_kg": "1", "weight_basis": None}, Decimal("5"), None),
        ({"weight_kg": "1", "weight_basis": "-"}, Decimal("5"), None),
        ({"weight_kg": "1", "weight_basis": "0"}, Decimal("5"), None),
        ({"weight_kg": "NaN", "weight_basis": "100"}, Decimal("5"), None),
        ({"weight_kg": "1", "weight_basis": "100"}, Decimal("NaN"), None),
    ],
)
def test_kilo_line_weight_uses_exact_decimal_arithmetic(row, quantity, expected) -> None:
    assert kilo_line_weight(row, quantity) == expected


def test_service_catalog_reuses_datanorm_revision_and_cache_without_offers(
    context,
    monkeypatch,
) -> None:
    client, service, _ = context
    raw = "\n".join(
        [
            "A;N;6047611;;Kabelrinne;;2;0;MTR;1000;0410",
            "B;N;6047611;RKSM 610 FS",
            "T;N;6047611;;01;;Magic;06;;Gew.: 132,131 per 100",
            "C;N;ECC;6047611",
        ]
    ).encode()
    assert upload(client, "preise.dat", raw, "datanorm").status_code == 200

    original_parsed = service.parsed

    def datanorm_only(item, **kwargs):
        assert item.kind == "datanorm"
        return original_parsed(item, **kwargs)

    monkeypatch.setattr(service, "parsed", datanorm_only)
    monkeypatch.setattr(
        service,
        "load",
        lambda *args, **kwargs: pytest.fail("full price load in kilo catalogue"),
    )

    first = service.kilo_catalog()
    assert first["revision"] == service.article_search_index()["revision"]
    assert first["casefold"]["ß"] == "ss"
    assert first["rows"] == [
        {
            "article_number": "6047611",
            "description": "RKSM 610 FS",
            "unit": "m",
            "weight_kg": "132.131",
            "weight_basis": "100",
            "search_text": "kabelrinne\nrksm 610 fs\nmagic\ngew.: 132,131 per 100",
        }
    ]

    from app.services import price_comparison_service as service_module

    monkeypatch.setattr(
        service_module,
        "build_kilo_catalog",
        lambda *_args, **_kwargs: pytest.fail("cached catalogue was rebuilt"),
    )
    first["rows"][0]["description"] = "mutated"
    second = service.kilo_catalog()
    assert second["rows"][0]["description"] == "RKSM 610 FS"
    assert service.kilo_catalog(fresh=True)["rows"] == second["rows"]


def test_fresh_service_catalog_bypasses_a_stale_read_snapshot_after_source_switch(
    context,
    monkeypatch,
) -> None:
    client, service, _ = context
    old = "\n".join(
        [
            "A;N;1;;Alt;;2;0;STCK;100;0100",
            "B;N;1;ALT",
            "T;N;1;;01;;Alt;06;;Gewicht: 1,000 per 100",
            "C;N;ECC;1",
        ]
    ).encode()
    assert upload(client, "alt.dat", old, "datanorm").status_code == 200
    stale_snapshot = snapshot(service.store)
    stale = service.kilo_catalog()

    new = "\n".join(
        [
            "A;N;2;;Neu;;2;0;MTR;200;0100",
            "B;N;2;NEU",
            "T;N;2;;01;;Neu;06;;Gew.: 2,500 per 100",
            "C;N;ECC;2",
        ]
    ).encode()
    assert upload(client, "neu.dat", new, "datanorm").status_code == 200
    current_snapshot = snapshot(service.store)
    assert current_snapshot.revision != stale_snapshot.revision

    monkeypatch.setattr(service, "_read_snapshot", lambda: stale_snapshot)
    assert service.kilo_catalog()["revision"] == stale["revision"]

    fresh = service.kilo_catalog(fresh=True)
    assert fresh["revision"] == service._article_index_revision(current_snapshot)
    assert fresh["revision"] != stale["revision"]
    assert [row["article_number"] for row in fresh["rows"]] == ["2"]
    assert fresh["rows"][0]["weight_kg"] == "2.500"
