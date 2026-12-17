from io import BytesIO

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    NumberObject,
    TextStringObject,
)
import pytest
from reportlab.pdfgen.canvas import Canvas

from app.services.customer_pdf_form import CustomerFormField, add_customer_form
import app.services.project_pdf_editor as project_pdf_editor
from app.services.project_pdf_editor import (
    render_pdf,
    render_pdf_with_attachments,
    split_pdf,
)


def _base_pdf(*, pages: int = 1) -> bytes:
    output = BytesIO()
    canvas = Canvas(output, pagesize=(300, 400))
    for page in range(pages):
        canvas.drawString(20, 380, f"Basis Seite {page + 1}")
        canvas.showPage()
    canvas.save()
    return output.getvalue()


def _write(writer: PdfWriter) -> bytes:
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _pdf_with_text_form(value: str) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    add_customer_form(
        writer,
        0,
        [CustomerFormField("same_name", "Gleichnamiges Feld", (20, 20, 120, 24), value)],
    )
    return _write(writer)


def _line(*, page: int = 1, color: str = "#d10f20") -> dict:
    return {
        "page": page,
        "kind": "line",
        "color": color,
        "strokeWidth": 2,
        "points": [{"x": 20, "y": 30}, {"x": 140, "y": 80}],
    }


def _measure(*, page: int = 1, ratio: float = 100) -> dict:
    # 178.582677... viewport points at 1:100 are exactly 63 decimeters.
    length = 6300 * 72 / (25.4 * 100)
    return {
        "page": page,
        "kind": "measure",
        "color": "#07834d",
        "ratio": ratio,
        "points": [{"x": 20, "y": 60}, {"x": 20 + length, "y": 60}],
    }


def _text() -> dict:
    return {
        "page": 1,
        "kind": "text",
        "color": "#102030",
        "background": "#fff8dd",
        "box": {"x": 20, "y": 100, "width": 180, "height": 55},
        "text": "Grüße\nBEG",
        "fontSize": 12,
        "bold": True,
        "italic": True,
        "underline": True,
    }


@pytest.mark.parametrize("flatten", [False, True])
def test_unsupported_glyph_cannot_silently_change_on_save(flatten):
    with pytest.raises(HTTPException) as error:
        render_pdf(_base_pdf(), [{**_text(), "text": "Test ✓"}], flatten)
    assert "✓" in error.value.detail


def test_plain_pdf_is_returned_byte_for_byte_without_parser_rewrite():
    original = _base_pdf()

    basis, annotations = split_pdf(original)
    rendered = render_pdf(original, [], flatten=False)

    assert basis is original
    assert rendered is original
    assert annotations == []


def test_page_layout_reorders_and_additively_rotates_pages_without_annotations():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=3))))
    writer.pages[0].cropbox.lower_left = (10, 20)
    writer.pages[0].cropbox.upper_right = (280, 370)
    writer.pages[0][NameObject("/UserUnit")] = NumberObject(2)
    writer.pages[0].rotate(90)
    writer.pages[2].rotate(270)
    source = _write(writer)
    page_layout = [
        {"page": 3, "rotation": 90},
        {"page": 1, "rotation": 180},
        {"page": 2, "rotation": 270},
    ]

    rendered = render_pdf(source, [], False, page_layout)
    reader = PdfReader(BytesIO(rendered))

    assert [page.extract_text().strip() for page in reader.pages] == [
        "Basis Seite 3",
        "Basis Seite 1",
        "Basis Seite 2",
    ]
    assert [int(page.get("/Rotate", 0)) % 360 for page in reader.pages] == [0, 270, 270]
    moved = reader.pages[1]
    assert tuple(float(value) for value in moved.cropbox) == (10, 20, 280, 370)
    assert float(moved["/UserUnit"]) == 2
    assert moved.mediabox.width == pytest.approx(300)
    assert moved.mediabox.height == pytest.approx(400)
    assert all(page.get("/Annots") is None for page in reader.pages)


@pytest.mark.parametrize(
    "page_layout",
    [
        {},
        [{"page": 1, "rotation": 0}],
        [{"page": 1, "rotation": 0}, {"page": 1, "rotation": 90}],
        [{"page": True, "rotation": 0}, {"page": 2, "rotation": 0}],
        [{"page": 1, "rotation": False}, {"page": 2, "rotation": 0}],
        [{"page": 1, "rotation": 90.0}, {"page": 2, "rotation": 0}],
        [{"page": 1, "rotation": 45}, {"page": 2, "rotation": 0}],
        [{"page": 1, "rotation": 0, "extra": 1}, {"page": 2, "rotation": 0}],
    ],
)
def test_page_layout_requires_a_complete_strict_permutation(page_layout):
    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(pages=2), [], False, page_layout)

    assert raised.value.status_code == 422


def test_page_layout_rejects_an_empty_pdf_instead_of_rewriting_it():
    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(PdfWriter()), [], False, [])

    assert raised.value.status_code == 422
    assert "keine Seiten" in str(raised.value.detail)


def test_current_annotations_use_final_page_numbers_after_reordering():
    annotation = _line(page=1)
    rendered = render_pdf(
        _base_pdf(pages=2),
        [annotation],
        False,
        [{"page": 2, "rotation": 0}, {"page": 1, "rotation": 0}],
    )
    reader = PdfReader(BytesIO(rendered))

    assert reader.pages[0].extract_text().strip() == "Basis Seite 2"
    assert len(reader.pages[0]["/Annots"]) == 1
    assert reader.pages[1].get("/Annots") is None
    _, restored = split_pdf(rendered)
    assert restored == [annotation]


@pytest.mark.parametrize("flatten", [False, True])
def test_deleted_pages_keep_natural_order_and_final_annotation_page_numbers(flatten):
    annotation = _line(page=2)

    rendered = render_pdf(
        _base_pdf(pages=3),
        [annotation],
        flatten,
        deleted_pages=[2],
    )
    reader = PdfReader(BytesIO(rendered))

    assert [page.extract_text().splitlines()[0] for page in reader.pages] == [
        "Basis Seite 1",
        "Basis Seite 3",
    ]
    if flatten:
        assert all(page.get("/Annots") is None for page in reader.pages)
        assert split_pdf(rendered)[1] == []
    else:
        assert reader.pages[0].get("/Annots") is None
        assert len(reader.pages[1]["/Annots"]) == 1
        assert split_pdf(rendered)[1] == [annotation]


def test_deleted_pages_can_be_reordered_and_rotated_by_source_page_number():
    rendered = render_pdf(
        _base_pdf(pages=4),
        [],
        False,
        [
            {"page": 4, "rotation": 90},
            {"page": 1, "rotation": 0},
            {"page": 3, "rotation": 180},
        ],
        [2],
    )
    reader = PdfReader(BytesIO(rendered))

    assert [page.extract_text().strip() for page in reader.pages] == [
        "Basis Seite 4",
        "Basis Seite 1",
        "Basis Seite 3",
    ]
    assert [int(page.get("/Rotate", 0)) % 360 for page in reader.pages] == [90, 0, 180]


@pytest.mark.parametrize(
    ("deleted_pages", "page_layout"),
    [
        ("2", None),
        ([True], None),
        ([0], None),
        ([4], None),
        ([2, 2], None),
        ([1, 2, 3], None),
        ([2], [{"page": 1, "rotation": 0}, {"page": 2, "rotation": 0}]),
        ([2], [{"page": 1, "rotation": 0}]),
    ],
)
def test_deleted_pages_and_survivor_layout_are_strictly_validated(
    deleted_pages,
    page_layout,
):
    with pytest.raises(HTTPException) as raised:
        render_pdf(
            _base_pdf(pages=3),
            [],
            False,
            page_layout,
            deleted_pages,
        )

    assert raised.value.status_code == 422


def test_deleted_page_content_is_not_left_as_an_unreferenced_pdf_object():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    deleted_content = DecodedStreamObject()
    deleted_content.set_data(b"q % DELETED_PAGE_CONTENT_ONLY\nQ\n")
    writer.pages[1][NameObject("/Contents")] = writer._add_object(deleted_content)

    rendered = render_pdf(_write(writer), [], False, deleted_pages=[2])

    assert len(PdfReader(BytesIO(rendered)).pages) == 1
    assert b"DELETED_PAGE_CONTENT_ONLY" not in rendered


def test_page_deletion_preserves_document_metadata_objects():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    writer.add_metadata({"/Title": "Plan mit Löschung", "/BEGTest": "Metadatenwert"})
    writer.generate_file_identifiers()
    original = _write(writer)

    reader = PdfReader(BytesIO(render_pdf(original, [], False, deleted_pages=[2])))

    assert reader.metadata.title == "Plan mit Löschung"
    assert reader.metadata["/BEGTest"] == "Metadatenwert"
    assert reader.trailer["/ID"][0] == PdfReader(BytesIO(original)).trailer["/ID"][0]


def test_page_deletion_removes_only_links_targeting_deleted_pages():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=3))))
    links = ArrayObject()
    for target_index, y in ((1, 20), (2, 50)):
        link = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Link"),
                NameObject("/Rect"): ArrayObject(
                    [NumberObject(20), NumberObject(y), NumberObject(120), NumberObject(y + 20)]
                ),
                NameObject("/Dest"): ArrayObject(
                    [writer.pages[target_index].indirect_reference, NameObject("/Fit")]
                ),
                NameObject("/P"): writer.pages[0].indirect_reference,
            }
        )
        links.append(writer._add_object(link))
    writer.pages[0][NameObject("/Annots")] = links

    reader = PdfReader(
        BytesIO(render_pdf(_write(writer), [], False, deleted_pages=[2]))
    )
    remaining = reader.pages[0]["/Annots"]

    assert len(remaining) == 1
    destination = remaining[0].get_object().raw_get("/Dest")[0]
    assert destination.idnum == reader.pages[1].indirect_reference.idnum


@pytest.mark.parametrize(("field_page", "is_kept"), [(0, True), (1, False)])
def test_page_deletion_keeps_or_prunes_form_fields_with_their_page(field_page, is_kept):
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    add_customer_form(
        writer,
        field_page,
        [CustomerFormField("page_field", "Seitenfeld", (20, 20, 120, 24), "Wert")],
    )

    rendered = render_pdf(_write(writer), [], False, deleted_pages=[2])
    reader = PdfReader(BytesIO(rendered))
    fields = reader.get_fields() or {}

    assert ("page_field" in fields) is is_kept
    assert (reader.pages[0].get("/Annots") is not None) is is_kept
    if not is_kept:
        assert b"page_field" not in rendered


def test_page_deletion_blocks_unhandled_catalog_references_to_deleted_page():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    writer.add_outline_item(title="Gelöschte Seite", page_number=1)

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [], False, deleted_pages=[2])

    assert raised.value.status_code == 409
    assert "Verweise" in str(raised.value.detail)


def test_cyclic_destination_dictionary_is_treated_as_unsafe_without_recursion():
    first = DictionaryObject()
    second = DictionaryObject()
    first[NameObject("/D")] = second
    second[NameObject("/D")] = first

    assert project_pdf_editor._destination_targets_deleted_page(first, set()) is None


def test_xfa_form_blocks_page_deletion_instead_of_risking_data_loss():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
        {
            NameObject("/Fields"): ArrayObject(),
            NameObject("/XFA"): TextStringObject("dynamic form"),
        }
    )

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [], False, deleted_pages=[2])

    assert raised.value.status_code == 409
    assert "XFA-Formular" in str(raised.value.detail)


def test_editable_roundtrip_uses_visible_stamps_and_removes_payload_from_basis():
    original = _base_pdf(pages=2)
    annotations = [
        {
            "page": 1,
            "kind": "highlight",
            "color": "#ffff00",
            "rects": [{"x": 18, "y": 18, "width": 112, "height": 16}],
        },
        {
            "page": 1,
            "kind": "arrow",
            "color": "#ff0000",
            "strokeWidth": 3,
            "points": [{"x": 25, "y": 60}, {"x": 190, "y": 115}],
        },
        {
            "page": 1,
            "kind": "rectangle",
            "color": "#00aa00",
            "strokeWidth": 2,
            "points": [{"x": 30, "y": 170}, {"x": 170, "y": 230}],
        },
        {
            "page": 2,
            "kind": "ellipse",
            "color": "#0000ff",
            "strokeWidth": 2,
            "points": [{"x": 30, "y": 210}, {"x": 180, "y": 275}],
        },
        {
            "page": 2,
            "kind": "pen",
            "color": "#7030a0",
            "strokeWidth": 4,
            "points": [{"x": 20, "y": 300}, {"x": 40, "y": 285}, {"x": 70, "y": 310}],
        },
        _text(),
        {
            "page": 2,
            "kind": "callout",
            "color": "#204060",
            "background": None,
            "box": {"x": 80, "y": 80, "width": 150, "height": 50},
            "text": "Hinweis",
            "fontSize": 11,
            "bold": False,
            "italic": False,
            "underline": False,
            "tip": {"x": 30, "y": 40},
        },
    ]

    rendered = render_pdf(original, annotations, flatten=False)
    reader = PdfReader(BytesIO(rendered))
    stamps = [
        reference.get_object()
        for page in reader.pages
        for reference in page["/Annots"]
    ]

    assert len(stamps) == len(annotations)
    assert all(stamp["/Subtype"] == "/Stamp" for stamp in stamps)
    assert all(stamp["/AP"]["/N"].get_object().get_data() for stamp in stamps)
    assert all(stamp["/F"] & 4 for stamp in stamps)

    basis, restored = split_pdf(rendered)
    assert restored == annotations
    assert b"/BEGProducer" not in basis
    assert all(page.get("/Annots") is None for page in PdfReader(BytesIO(basis)).pages)


def test_resaving_replaces_old_beg_annotations_instead_of_accumulating_them():
    old = [_line(color="#ff0000"), _text()]
    current = [_line(color="#0000ff")]
    first = render_pdf(_base_pdf(), old, flatten=False)

    second = render_pdf(first, current, flatten=False)
    reader = PdfReader(BytesIO(second))
    annotations = reader.pages[0]["/Annots"]

    assert len(annotations) == 1
    _, restored = split_pdf(second)
    assert restored == current


@pytest.mark.parametrize(
    ("rotation", "expected"),
    [
        (0, (59, 129, 81, 151)),
        (90, (69, 29, 91, 51)),
        (180, (219, 39, 241, 61)),
        (270, (209, 139, 231, 161)),
    ],
)
def test_pdfjs_viewport_coordinates_honor_rotation_crop_and_user_unit(rotation, expected):
    writer = PdfWriter()
    writer.pdf_header = "%PDF-1.7"
    page = writer.add_blank_page(width=300, height=220)
    page.cropbox.lower_left = (50, 20)
    page.cropbox.upper_right = (250, 170)
    page[NameObject("/UserUnit")] = NumberObject(2)
    if rotation:
        page.rotate(rotation)
    source = _write(writer)
    annotation = {
        "page": 1,
        "kind": "line",
        "color": "#000000",
        "strokeWidth": 2,
        "points": [{"x": 20, "y": 40}, {"x": 60, "y": 80}],
    }

    rendered = render_pdf(source, [annotation], flatten=False)
    rect = PdfReader(BytesIO(rendered)).pages[0]["/Annots"][0].get_object()["/Rect"]

    assert tuple(round(float(value), 4) for value in rect) == expected
    assert rendered.startswith(b"%PDF-1.7")


def test_view_rotation_is_accepted_and_restored_for_every_annotation_kind():
    annotations = [
        {
            "page": 1,
            "kind": "highlight",
            "color": "#ffff00",
            "rects": [{"x": 18, "y": 18, "width": 112, "height": 16}],
            "viewRotation": 90,
        },
        {**_measure(), "viewRotation": 90},
        *[
            {**_line(), "kind": kind, "viewRotation": 90}
            for kind in ("line", "arrow", "rectangle", "ellipse", "pen")
        ],
        {**_text(), "viewRotation": 90},
        {
            **_text(),
            "kind": "callout",
            "tip": {"x": 10, "y": 40},
            "viewRotation": 90,
        },
    ]

    editable = render_pdf(_base_pdf(), annotations, False)
    _, restored = split_pdf(editable)
    assert restored == annotations

    fixed = render_pdf(editable, restored, True)
    page = PdfReader(BytesIO(fixed)).pages[0]
    assert page.get("/Annots") is None
    assert "Grüße" in (page.extract_text() or "")


@pytest.mark.parametrize("view_rotation", [False, 90.0, "90", -90, 360, None])
def test_view_rotation_requires_a_strict_quarter_turn_integer(view_rotation):
    with pytest.raises(HTTPException) as raised:
        render_pdf(
            _base_pdf(),
            [{**_line(), "viewRotation": view_rotation}],
            False,
        )

    assert raised.value.status_code == 422
    assert "Anmerkungsdrehung" in str(raised.value.detail)


@pytest.mark.parametrize("view_rotation", [0, 90, 180, 270])
def test_view_rotation_accepts_each_quarter_turn(view_rotation):
    annotation = {**_line(), "viewRotation": view_rotation}

    rendered = render_pdf(_base_pdf(), [annotation], False)
    _, restored = split_pdf(rendered)

    assert restored == [annotation]


def test_view_rotation_uses_pre_rotation_geometry_and_survives_resaving_and_flattening():
    writer = PdfWriter()
    writer.pdf_header = "%PDF-1.7"
    page = writer.add_blank_page(width=300, height=220)
    page.cropbox.lower_left = (50, 20)
    page.cropbox.upper_right = (250, 170)
    page[NameObject("/UserUnit")] = NumberObject(2)
    source = _write(writer)
    annotation = {
        "page": 1,
        "kind": "line",
        "color": "#000000",
        "strokeWidth": 2,
        "points": [{"x": 20, "y": 40}, {"x": 60, "y": 80}],
        "viewRotation": 90,
    }
    page_layout = [{"page": 1, "rotation": 90}]

    editable = render_pdf(source, [annotation], False, page_layout)
    editable_page = PdfReader(BytesIO(editable)).pages[0]
    editable_rect = editable_page["/Annots"][0].get_object()["/Rect"]
    assert int(editable_page["/Rotate"]) == 90
    assert tuple(round(float(value), 4) for value in editable_rect) == (59, 129, 81, 151)

    without_view_rotation = render_pdf(
        source,
        [{key: value for key, value in annotation.items() if key != "viewRotation"}],
        False,
        page_layout,
    )
    final_geometry_rect = (
        PdfReader(BytesIO(without_view_rotation))
        .pages[0]["/Annots"][0]
        .get_object()["/Rect"]
    )
    assert tuple(round(float(value), 4) for value in final_geometry_rect) == (69, 29, 91, 51)

    _, restored = split_pdf(editable)
    saved_again = render_pdf(editable, restored, False)
    saved_page = PdfReader(BytesIO(saved_again)).pages[0]
    saved_rect = saved_page["/Annots"][0].get_object()["/Rect"]
    assert restored == [annotation]
    assert tuple(round(float(value), 4) for value in saved_rect) == (59, 129, 81, 151)

    fixed = render_pdf(editable, restored, True)
    fixed_page = PdfReader(BytesIO(fixed)).pages[0]
    assert int(fixed_page["/Rotate"]) == 90
    assert fixed_page.get("/Annots") is None
    assert b"60 150 m\n80 130 l" in fixed_page.get_contents().get_data()


def test_foreign_annotations_and_forms_survive_normal_editing():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    foreign = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Text"),
            NameObject("/Rect"): ArrayObject([NumberObject(10), NumberObject(10), NumberObject(20), NumberObject(20)]),
            NameObject("/Contents"): TextStringObject("Fremder Kommentar"),
        }
    )
    writer.add_annotation(0, foreign)
    field = writer._add_object(
        DictionaryObject(
            {
                NameObject("/FT"): NameObject("/Tx"),
                NameObject("/T"): TextStringObject("existing_field"),
                NameObject("/V"): TextStringObject("Wert"),
            }
        )
    )
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
        {NameObject("/Fields"): ArrayObject([field])}
    )

    rendered = render_pdf(_write(writer), [_line()], flatten=False)
    reader = PdfReader(BytesIO(rendered))
    subtypes = [item.get_object()["/Subtype"] for item in reader.pages[0]["/Annots"]]

    assert subtypes == ["/Text", "/Stamp"]
    assert reader.get_fields()["existing_field"]["/V"] == "Wert"


@pytest.mark.parametrize("with_form", [False, True])
def test_fixed_copy_blocks_foreign_annotations_or_forms(with_form):
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    if with_form:
        field = writer._add_object(
            DictionaryObject(
                {
                    NameObject("/FT"): NameObject("/Tx"),
                    NameObject("/T"): TextStringObject("field"),
                }
            )
        )
        writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
            {NameObject("/Fields"): ArrayObject([field])}
        )
    else:
        writer.add_annotation(
            0,
            DictionaryObject(
                {
                    NameObject("/Type"): NameObject("/Annot"),
                    NameObject("/Subtype"): NameObject("/Text"),
                    NameObject("/Rect"): ArrayObject([NumberObject(1)] * 4),
                }
            ),
        )

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [_line()], flatten=True)

    assert raised.value.status_code == 409
    assert "feste PDF-Kopie" in str(raised.value.detail)


def test_fixed_copy_embeds_annotations_and_keeps_no_editable_payload():
    editable = render_pdf(_base_pdf(), [_line(), _text()], flatten=False)

    fixed = render_pdf(editable, [_line(), _text()], flatten=True)
    reader = PdfReader(BytesIO(fixed))

    assert reader.pages[0].get("/Annots") is None
    assert reader.get_fields() is None
    assert b"/BEGProducer" not in fixed
    assert "Grüße" in (reader.pages[0].extract_text() or "")
    basis, annotations = split_pdf(fixed)
    assert basis == fixed
    assert annotations == []


def test_fixed_copy_preserves_functional_link_annotations():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    writer.add_uri(0, "mailto:projekt@example.invalid", (20, 20, 180, 40))

    fixed = render_pdf(_write(writer), [_line()], flatten=True)
    reader = PdfReader(BytesIO(fixed))
    annotations = [item.get_object() for item in reader.pages[0]["/Annots"]]

    assert len(annotations) == 1
    assert annotations[0]["/Subtype"] == "/Link"
    assert annotations[0]["/A"]["/S"] == "/URI"
    assert annotations[0]["/A"]["/URI"] == "mailto:projekt@example.invalid"
    assert b"/BEGProducer" not in fixed


def test_signed_pdf_is_never_rewritten():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    signature = writer._add_object(
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Sig"),
                NameObject("/ByteRange"): ArrayObject([NumberObject(0)] * 4),
                NameObject("/Contents"): TextStringObject("signed"),
            }
        )
    )
    field = writer._add_object(
        DictionaryObject(
            {
                NameObject("/FT"): NameObject("/Sig"),
                NameObject("/T"): TextStringObject("signature"),
                NameObject("/V"): signature,
            }
        )
    )
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
        {NameObject("/Fields"): ArrayObject([field])}
    )
    source = _write(writer)

    with pytest.raises(HTTPException) as raised:
        render_pdf(source, [_line()], flatten=False)

    assert raised.value.status_code == 409
    assert "Signierte" in str(raised.value.detail)

    with pytest.raises(HTTPException) as layout_error:
        render_pdf(
            source,
            [],
            False,
            [{"page": 1, "rotation": 0}, {"page": 2, "rotation": 0}],
        )
    assert layout_error.value.status_code == 409
    assert "Signierte" in str(layout_error.value.detail)

    with pytest.raises(HTTPException) as deletion_error:
        render_pdf(source, [], False, deleted_pages=[2])
    assert deletion_error.value.status_code == 409
    assert "Signierte" in str(deletion_error.value.detail)


def test_encrypted_pdf_is_never_rewritten():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    writer.encrypt("secret")
    source = _write(writer)

    with pytest.raises(HTTPException) as raised:
        render_pdf(source, [_line()], flatten=False)

    assert raised.value.status_code == 409
    assert "Verschlüsselte" in str(raised.value.detail)

    with pytest.raises(HTTPException) as layout_error:
        render_pdf(
            source,
            [],
            False,
            [{"page": 1, "rotation": 0}, {"page": 2, "rotation": 0}],
        )
    assert layout_error.value.status_code == 409
    assert "Verschlüsselte" in str(layout_error.value.detail)

    with pytest.raises(HTTPException) as deletion_error:
        render_pdf(source, [], False, deleted_pages=[2])
    assert deletion_error.value.status_code == 409
    assert "Verschlüsselte" in str(deletion_error.value.detail)


def test_tampered_beg_payload_is_rejected_instead_of_silently_removed():
    rendered = render_pdf(_base_pdf(), [_line()], flatten=False)
    writer = PdfWriter(clone_from=PdfReader(BytesIO(rendered)))
    annotation = writer.pages[0]["/Annots"][0].get_object()
    annotation[NameObject("/BEGChecksum")] = TextStringObject("000000000000000000000000")
    tampered = _write(writer)

    with pytest.raises(HTTPException) as raised:
        split_pdf(tampered)

    assert raised.value.status_code == 409
    assert "beschädigt" in str(raised.value.detail)


def test_invalid_annotation_contract_uses_german_http_error():
    invalid = _line()
    invalid["strokeWidth"] = 0

    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [invalid], flatten=False)

    assert raised.value.status_code == 422
    assert "Linienstärke" in str(raised.value.detail)


def test_measurement_roundtrip_computes_label_without_accepting_one_from_client():
    annotation = _measure()

    rendered = render_pdf(_base_pdf(), [annotation], flatten=False)
    reader = PdfReader(BytesIO(rendered))
    stamp = reader.pages[0]["/Annots"][0].get_object()
    appearance = stamp["/AP"]["/N"].get_object().get_data()

    assert b"1.1 w" in appearance
    assert b"/BEGF1 11 Tf" in appearance
    assert b"<362C33206D> Tj" in appearance  # "6,3 m"
    assert "label" not in str(stamp["/BEGData"])
    _, restored = split_pdf(rendered)
    assert restored == [annotation]
    assert "labelOffsetY" not in restored[0]
    assert "dimensionOffset" not in restored[0]


def test_measurement_label_offset_roundtrips_and_fixed_export_keeps_measure_and_stroke():
    annotation = {**_measure(), "labelOffsetY": 24}
    reader = PdfReader(BytesIO(_base_pdf()))
    geometry = project_pdf_editor._page_geometry(reader.pages[0])
    original_layout = project_pdf_editor._measure_layout(_measure(), geometry)
    shifted_layout = project_pdf_editor._measure_layout(annotation, geometry)

    assert shifted_layout.label == original_layout.label == "6,3 m"
    assert shifted_layout.text_width == original_layout.text_width
    assert shifted_layout.ticks == original_layout.ticks
    assert shifted_layout.box[0] == original_layout.box[0]
    assert shifted_layout.box[1] + shifted_layout.box[3] / 2 == pytest.approx(84)

    rendered = render_pdf(_base_pdf(), [annotation], flatten=False)
    stamp = PdfReader(BytesIO(rendered)).pages[0]["/Annots"][0].get_object()
    assert b"1.1 w" in stamp["/AP"]["/N"].get_object().get_data()
    _, restored = split_pdf(rendered)
    assert restored == [annotation]

    fixed = render_pdf(rendered, [annotation], flatten=True)
    page = PdfReader(BytesIO(fixed)).pages[0]
    assert (page.extract_text() or "").count("6,3 m") == 1
    assert page.get("/Annots") is None


def test_fixed_measurement_contains_server_generated_label_as_page_content():
    fixed = render_pdf(_base_pdf(), [_measure()], flatten=True)
    page = PdfReader(BytesIO(fixed)).pages[0]

    assert "6,3 m" in (page.extract_text() or "")
    assert page.get("/Annots") is None
    assert b"/BEGProducer" not in fixed


@pytest.mark.parametrize("ratio", [False, 0, 0.0009, 1_000_000.1, float("inf"), float("nan")])
def test_measurement_ratio_is_strictly_validated(ratio):
    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [_measure(ratio=ratio)], flatten=False)
    assert raised.value.status_code == 422
    assert "Maßstab" in str(raised.value.detail)


@pytest.mark.parametrize(
    "offset",
    [False, None, "12", float("inf"), float("-inf"), float("nan")],
)
def test_measurement_label_offset_is_strictly_validated(offset):
    annotation = {**_measure(), "labelOffsetY": offset}

    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [annotation], flatten=False)

    assert raised.value.status_code == 422
    assert "Beschriftungsabstand" in str(raised.value.detail)


@pytest.mark.parametrize(
    "offset",
    [False, None, "12", float("inf"), float("-inf"), float("nan")],
)
def test_measurement_dimension_offset_is_strictly_validated(offset):
    annotation = {**_measure(), "dimensionOffset": offset}

    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [annotation], flatten=False)

    assert raised.value.status_code == 422
    assert "Maßlinienversatz" in str(raised.value.detail)


def test_measurement_dimension_and_label_offsets_are_mutually_exclusive():
    annotation = {**_measure(), "dimensionOffset": 10, "labelOffsetY": 10}

    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [annotation], flatten=False)

    assert raised.value.status_code == 422
    assert "nicht gemeinsam" in str(raised.value.detail)


@pytest.mark.parametrize(
    "change",
    [
        {"points": [{"x": 10, "y": 10}]},
        {"points": [{"x": 10, "y": 10}, {"x": 10, "y": 10}]},
        {"strokeWidth": 1.1},
        {"label": "999,9 m"},
    ],
)
def test_measurement_rejects_bad_points_and_forged_rendering_fields(change):
    annotation = {**_measure(), **change}
    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [annotation], flatten=False)
    assert raised.value.status_code == 422


def test_measurement_ratio_boundaries_are_accepted():
    for ratio in (0.001, 1_000_000):
        rendered = render_pdf(_base_pdf(), [_measure(ratio=ratio)], flatten=False)
        assert PdfReader(BytesIO(rendered)).pages[0]["/Annots"]


def test_measurement_layout_uses_exact_width_ticks_and_short_line_offsets():
    reader = PdfReader(BytesIO(_base_pdf()))
    geometry = project_pdf_editor._page_geometry(reader.pages[0])
    long_layout = project_pdf_editor._measure_layout(_measure(), geometry)
    expected_text_width = 11 * (0.556 * 2 + 0.278 * 2 + 0.889)

    assert long_layout.label == "6,3 m"
    assert long_layout.text_width == pytest.approx(expected_text_width)
    assert long_layout.box[2] == pytest.approx(expected_text_width + 6)
    assert long_layout.box[0] + long_layout.box[2] / 2 == pytest.approx(
        (_measure()["points"][0]["x"] + _measure()["points"][1]["x"]) / 2
    )
    assert long_layout.line == (
        project_pdf_editor._Point(**_measure()["points"][0]),
        project_pdf_editor._Point(**_measure()["points"][1]),
    )
    assert long_layout.extensions == ()
    for start, end in long_layout.ticks:
        assert ((end.x - start.x) ** 2 + (end.y - start.y) ** 2) ** 0.5 == pytest.approx(8)

    short_top = {**_measure(ratio=1), "points": [{"x": 80, "y": 10}, {"x": 90, "y": 10}]}
    short_middle = {
        **short_top,
        "points": [{"x": 80, "y": 50}, {"x": 90, "y": 50}],
    }
    assert project_pdf_editor._measure_layout(short_top, geometry).box[1] + 8 == 24
    assert project_pdf_editor._measure_layout(short_middle, geometry).box[1] + 8 == 36
    short_zero_offset = {**short_middle, "labelOffsetY": 0}
    short_positive_offset = {**short_middle, "labelOffsetY": 12}
    assert project_pdf_editor._measure_layout(short_zero_offset, geometry).box[1] + 8 == 50
    assert project_pdf_editor._measure_layout(short_positive_offset, geometry).box[1] + 8 == 62

    vertical_right = {
        **short_top,
        "points": [{"x": 50, "y": 50}, {"x": 50, "y": 60}],
    }
    vertical_left = {
        **short_top,
        "points": [{"x": 270, "y": 50}, {"x": 270, "y": 60}],
    }
    right_layout = project_pdf_editor._measure_layout(vertical_right, geometry)
    left_layout = project_pdf_editor._measure_layout(vertical_left, geometry)
    right_width = right_layout.box[2]
    left_width = left_layout.box[2]
    assert right_layout.box[0] + right_width / 2 == pytest.approx(50 + right_width / 2 + 7)
    assert left_layout.box[0] + left_width / 2 == pytest.approx(270 - left_width / 2 - 7)
    assert right_layout.box[0] >= 1
    assert left_layout.box[0] + left_width <= geometry.viewport_width - 1

    vertical_offset = {**vertical_right, "labelOffsetY": 20}
    vertical_offset_layout = project_pdf_editor._measure_layout(vertical_offset, geometry)
    assert vertical_offset_layout.box[0] == pytest.approx(right_layout.box[0])
    assert vertical_offset_layout.box[1] + 8 == pytest.approx(75)

    below_page = {**short_middle, "labelOffsetY": 10_000}
    above_page = {**short_middle, "labelOffsetY": -10_000}
    assert project_pdf_editor._measure_layout(below_page, geometry).box[1] + 8 == 391
    assert project_pdf_editor._measure_layout(above_page, geometry).box[1] + 8 == 9


@pytest.mark.parametrize(
    ("points", "offset", "expected_line", "expected_tick"),
    [
        (
            [{"x": 80, "y": 50}, {"x": 90, "y": 50}],
            20,
            ((80, 70), (90, 70)),
            (2**0.5 * 2, -(2**0.5) * 2),
        ),
        (
            [{"x": 100, "y": 50}, {"x": 100, "y": 150}],
            20,
            ((80, 50), (80, 150)),
            (2**0.5 * 2, 2**0.5 * 2),
        ),
        (
            [{"x": 50, "y": 50}, {"x": 150, "y": 150}],
            10 * 2**0.5,
            ((40, 60), (140, 160)),
            (4, 0),
        ),
    ],
)
def test_dimension_measurement_moves_line_parallel_with_diagonal_ticks(
    points,
    offset,
    expected_line,
    expected_tick,
):
    geometry = project_pdf_editor._page_geometry(PdfReader(BytesIO(_base_pdf())).pages[0])
    base = {**_measure(ratio=1), "points": points}
    annotation = {**base, "dimensionOffset": offset}

    layout = project_pdf_editor._measure_layout(annotation, geometry)
    old_layout = project_pdf_editor._measure_layout(base, geometry)

    for actual, expected in zip(layout.line, expected_line, strict=True):
        assert (actual.x, actual.y) == pytest.approx(expected)
    assert layout.extensions == (
        (project_pdf_editor._Point(**points[0]), layout.line[0]),
        (project_pdf_editor._Point(**points[1]), layout.line[1]),
    )
    assert layout.label == old_layout.label
    assert layout.box[0] + layout.box[2] / 2 == pytest.approx(
        (expected_line[0][0] + expected_line[1][0]) / 2
    )
    assert layout.box[1] + layout.box[3] / 2 == pytest.approx(
        (expected_line[0][1] + expected_line[1][1]) / 2
    )
    for center, tick in zip(layout.line, layout.ticks, strict=True):
        assert ((tick[0].x + tick[1].x) / 2, (tick[0].y + tick[1].y) / 2) == pytest.approx(
            (center.x, center.y)
        )
        assert (tick[1].x - center.x, tick[1].y - center.y) == pytest.approx(expected_tick)


def test_dimension_measurement_has_no_automatic_short_line_label_offset():
    geometry = project_pdf_editor._page_geometry(PdfReader(BytesIO(_base_pdf())).pages[0])
    horizontal = {
        **_measure(ratio=1),
        "points": [{"x": 80, "y": 50}, {"x": 90, "y": 50}],
        "dimensionOffset": 0,
    }
    vertical = {
        **_measure(ratio=1),
        "points": [{"x": 50, "y": 50}, {"x": 50, "y": 60}],
        "dimensionOffset": 0,
    }

    horizontal_layout = project_pdf_editor._measure_layout(horizontal, geometry)
    vertical_layout = project_pdf_editor._measure_layout(vertical, geometry)

    assert horizontal_layout.box[0] + horizontal_layout.box[2] / 2 == pytest.approx(85)
    assert horizontal_layout.box[1] + 8 == pytest.approx(50)
    assert vertical_layout.box[0] + vertical_layout.box[2] / 2 == pytest.approx(50)
    assert vertical_layout.box[1] + 8 == pytest.approx(55)
    assert horizontal_layout.extensions == ()
    assert vertical_layout.extensions == ()


@pytest.mark.parametrize(
    ("points", "offset", "expected_line"),
    [
        (
            [{"x": 20, "y": 390}, {"x": 280, "y": 390}],
            50,
            ((20, 400), (280, 400)),
        ),
        (
            [{"x": 20, "y": 10}, {"x": 280, "y": 10}],
            -50,
            ((20, 0), (280, 0)),
        ),
        (
            [{"x": 5, "y": 20}, {"x": 5, "y": 380}],
            50,
            ((0, 20), (0, 380)),
        ),
    ],
)
def test_dimension_offset_is_clamped_as_one_parallel_shift(points, offset, expected_line):
    geometry = project_pdf_editor._page_geometry(PdfReader(BytesIO(_base_pdf())).pages[0])
    annotation = {
        **_measure(ratio=1),
        "points": points,
        "dimensionOffset": offset,
    }

    layout = project_pdf_editor._measure_layout(annotation, geometry)

    for actual, expected in zip(layout.line, expected_line, strict=True):
        assert (actual.x, actual.y) == pytest.approx(expected)
    first_shift = (
        layout.line[0].x - points[0]["x"],
        layout.line[0].y - points[0]["y"],
    )
    second_shift = (
        layout.line[1].x - points[1]["x"],
        layout.line[1].y - points[1]["y"],
    )
    assert first_shift == pytest.approx(second_shift)


def test_dimension_offset_rejects_base_points_outside_the_page():
    annotation = {
        **_measure(),
        "points": [{"x": -1, "y": 60}, {"x": 100, "y": 60}],
        "dimensionOffset": 10,
    }

    with pytest.raises(HTTPException) as raised:
        render_pdf(_base_pdf(), [annotation], False)

    assert raised.value.status_code == 422
    assert "innerhalb der PDF-Seite" in str(raised.value.detail)


def test_dimension_measurement_roundtrips_and_fixed_copy_draws_only_shifted_dimension_line():
    annotation = {**_measure(), "dimensionOffset": 100}

    editable = render_pdf(_base_pdf(), [annotation], False)
    stamp = PdfReader(BytesIO(editable)).pages[0]["/Annots"][0].get_object()
    appearance = stamp["/AP"]["/N"].get_object().get_data()
    rect = stamp["/Rect"]

    assert b"0.45 w" in appearance
    assert b"0.65 w" in appearance
    assert b"1.1 w" not in appearance
    assert b"20 340 m\n20 240 l" in appearance
    assert b"20 340 m\n198.582677 340 l" not in appearance
    assert float(rect[3]) == pytest.approx(341)
    _, restored = split_pdf(editable)
    assert restored == [annotation]

    fixed = render_pdf(editable, restored, True)
    fixed_page = PdfReader(BytesIO(fixed)).pages[0]
    fixed_content = fixed_page.get_contents().get_data()
    assert "6,3 m" in (fixed_page.extract_text() or "")
    assert fixed_page.get("/Annots") is None
    assert b"0.45 w" in fixed_content
    assert b"0.65 w" in fixed_content
    assert b"20 340 m\n198.582677 340 l" not in fixed_content


@pytest.mark.parametrize("flatten", [False, True])
def test_dimension_measurement_honors_rotation_view_rotation_and_user_unit(flatten):
    writer = PdfWriter()
    writer.pdf_header = "%PDF-1.7"
    page = writer.add_blank_page(width=300, height=220)
    page.cropbox.lower_left = (50, 20)
    page.cropbox.upper_right = (250, 170)
    page[NameObject("/UserUnit")] = NumberObject(2)
    page.rotate(90)
    annotation = {**_measure(), "dimensionOffset": 20, "viewRotation": 90}

    rendered = render_pdf(_write(writer), [annotation], flatten)
    result_page = PdfReader(BytesIO(rendered)).pages[0]

    assert rendered.startswith(b"%PDF-1.7")
    assert int(result_page["/Rotate"]) == 90
    if flatten:
        content = result_page.get_contents().get_data()
        assert b"0.225 w" in content
        assert b"0.325 w" in content
        assert "6,3 m" in (result_page.extract_text() or "")
        assert result_page.get("/Annots") is None
    else:
        stamp = result_page["/Annots"][0].get_object()
        appearance = stamp["/AP"]["/N"].get_object().get_data()
        assert b"0.225 w" in appearance
        assert b"0.325 w" in appearance
        _, restored = split_pdf(rendered)
        assert restored == [annotation]


@pytest.mark.parametrize(
    ("raw_decimeters", "expected"),
    [(62.499, "6,2 m"), (62.501, "6,3 m"), (63020, "6302,0 m")],
)
def test_measurement_rounds_directly_to_one_decimal_without_intermediate_rounding(
    raw_decimeters, expected
):
    reader = PdfReader(BytesIO(_base_pdf()))
    geometry = project_pdf_editor._page_geometry(reader.pages[0])
    ratio = 100
    length = raw_decimeters * 7200 / (25.4 * ratio)
    annotation = {
        **_measure(ratio=ratio),
        "points": [{"x": 20, "y": 60}, {"x": 20 + length, "y": 60}],
    }

    assert project_pdf_editor._measure_layout(annotation, geometry).label == expected


def test_measurement_label_is_rejected_if_one_point_margin_cannot_fit():
    writer = PdfWriter()
    writer.add_blank_page(width=35, height=40)

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [_measure()], flatten=False)

    assert raised.value.status_code == 422
    assert "Beschriftung" in str(raised.value.detail)


def test_measurement_can_be_added_to_a_new_blank_pdf():
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=400)
    annotation = _measure()

    rendered = render_pdf(_write(writer), [annotation], flatten=False)
    basis, restored = split_pdf(rendered)

    assert restored == [annotation]
    assert len(PdfReader(BytesIO(basis)).pages) == 1


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
@pytest.mark.parametrize("flatten", [False, True])
def test_measurement_honors_rotation_and_user_unit(rotation, flatten):
    writer = PdfWriter()
    writer.pdf_header = "%PDF-1.7"
    page = writer.add_blank_page(width=300, height=220)
    page.cropbox.lower_left = (50, 20)
    page.cropbox.upper_right = (250, 170)
    page[NameObject("/UserUnit")] = NumberObject(2)
    if rotation:
        page.rotate(rotation)
    annotation = _measure()

    rendered = render_pdf(_write(writer), [annotation], flatten=flatten)
    result_page = PdfReader(BytesIO(rendered)).pages[0]

    assert rendered.startswith(b"%PDF-1.7")
    if flatten:
        assert "6,3 m" in (result_page.extract_text() or "")
        assert result_page.get("/Annots") is None
    else:
        stamp = result_page["/Annots"][0].get_object()
        assert b"0.55 w" in stamp["/AP"]["/N"].get_object().get_data()
        _, restored = split_pdf(rendered)
        assert restored == [annotation]


def test_attachments_are_appended_in_order_and_editor_pages_are_continuous():
    base = _base_pdf(pages=2)
    first = _base_pdf(pages=2)
    second = _base_pdf(pages=1)
    annotations = [
        _line(page=1, color="#110000"),
        _line(page=3, color="#220000"),
        _line(page=5, color="#330000"),
    ]

    rendered = render_pdf_with_attachments(
        base,
        annotations,
        False,
        [first, second],
        [2, 2, 1],
    )
    reader = PdfReader(BytesIO(rendered))

    assert len(reader.pages) == 5
    assert [page.extract_text().strip() for page in reader.pages] == [
        "Basis Seite 1",
        "Basis Seite 2",
        "Basis Seite 1",
        "Basis Seite 2",
        "Basis Seite 1",
    ]
    basis, restored = split_pdf(rendered)
    assert restored == annotations
    assert len(PdfReader(BytesIO(basis)).pages) == 5


def test_attachment_pages_are_reordered_after_old_beg_stamps_are_frozen():
    old_attachment_note = {
        **_text(),
        "text": "Vorherige Anhang-Markierung",
        "viewRotation": 90,
    }
    attachment = render_pdf(_base_pdf(), [old_attachment_note], False)
    current = [_line(page=2)]
    page_layout = [
        {"page": 2, "rotation": 90},
        {"page": 1, "rotation": 180},
    ]

    combined = render_pdf_with_attachments(
        _base_pdf(),
        current,
        False,
        [attachment],
        [1, 1],
        page_layout,
    )
    reader = PdfReader(BytesIO(combined))

    assert "Vorherige Anhang-Markierung" in (reader.pages[0].extract_text() or "")
    assert reader.pages[0].get("/Annots") is None
    assert len(reader.pages[1]["/Annots"]) == 1
    assert [int(page.get("/Rotate", 0)) % 360 for page in reader.pages] == [90, 180]
    _, restored = split_pdf(combined)
    assert restored == current

    saved_again = render_pdf(combined, restored, False)
    saved_reader = PdfReader(BytesIO(saved_again))
    assert "Vorherige Anhang-Markierung" in (saved_reader.pages[0].extract_text() or "")
    assert saved_reader.pages[0].get("/Annots") is None
    assert len(saved_reader.pages[1]["/Annots"]) == 1


@pytest.mark.parametrize("flatten", [False, True])
def test_attachment_deletion_uses_combined_source_pages_and_keeps_surviving_beg_content(
    flatten,
):
    removed_note = {**_text(), "page": 1, "text": "ENTFERNTE ANHANG-MARKIERUNG"}
    surviving_note = {**_text(), "page": 2, "text": "ERHALTENE ANHANG-MARKIERUNG"}
    attachment = render_pdf(
        _base_pdf(pages=2),
        [removed_note, surviving_note],
        False,
    )
    current = [_line(page=2)]

    combined = render_pdf_with_attachments(
        _base_pdf(pages=2),
        current,
        flatten,
        [attachment],
        [2, 2],
        deleted_pages=[2, 3],
    )
    reader = PdfReader(BytesIO(combined))

    assert len(reader.pages) == 2
    assert reader.pages[0].extract_text().splitlines()[0] == "Basis Seite 1"
    final_text = reader.pages[1].extract_text() or ""
    assert "Basis Seite 2" in final_text
    assert "ERHALTENE ANHANG-MARKIERUNG" in final_text
    assert "ENTFERNTE ANHANG-MARKIERUNG" not in "".join(
        page.extract_text() or "" for page in reader.pages
    )
    basis, restored = split_pdf(combined)
    assert restored == ([] if flatten else current)
    assert "ERHALTENE ANHANG-MARKIERUNG" in (
        PdfReader(BytesIO(basis)).pages[1].extract_text() or ""
    )


def test_reordered_base_and_attachment_forms_keep_their_page_and_value():
    combined = render_pdf_with_attachments(
        _pdf_with_text_form("Basiswert"),
        [],
        False,
        [_pdf_with_text_form("Anhangwert")],
        [1, 1],
        [{"page": 2, "rotation": 90}, {"page": 1, "rotation": 270}],
    )
    reader = PdfReader(BytesIO(combined))
    fields = reader.get_fields()

    assert fields["same_name"]["/V"] == "Basiswert"
    assert fields["BEG_Anhang_1.same_name"]["/V"] == "Anhangwert"
    assert [page["/Annots"][0].get_object()["/V"] for page in reader.pages] == [
        "Anhangwert",
        "Basiswert",
    ]
    assert [int(page.get("/Rotate", 0)) % 360 for page in reader.pages] == [90, 270]


def test_attachment_beg_stamps_become_permanent_content_and_survive_future_save():
    old_attachment_note = {**_text(), "text": "Dauerhafte Anhang-Markierung"}
    attachment = render_pdf(_base_pdf(), [old_attachment_note], flatten=False)
    current = [_line(page=2, color="#2244aa")]

    combined = render_pdf_with_attachments(
        _base_pdf(),
        current,
        False,
        [attachment],
        [1, 1],
    )
    reader = PdfReader(BytesIO(combined))

    assert "Dauerhafte Anhang-Markierung" in (reader.pages[1].extract_text() or "")
    assert [item.get_object()["/Subtype"] for item in reader.pages[1]["/Annots"]] == [
        "/Stamp"
    ]
    _, restored = split_pdf(combined)
    assert restored == current

    saved_again = render_pdf(combined, [], flatten=False)
    saved_reader = PdfReader(BytesIO(saved_again))
    assert saved_reader.pages[1].get("/Annots") is None
    assert "Dauerhafte Anhang-Markierung" in (saved_reader.pages[1].extract_text() or "")
    assert b"/BEGProducer" not in saved_again


def test_measurement_on_appended_page_keeps_old_attachment_measurement_fixed():
    attachment = render_pdf(_base_pdf(), [_measure(ratio=10)], flatten=False)
    current = _measure(page=2)

    combined = render_pdf_with_attachments(_base_pdf(), [current], False, [attachment], [1, 1])
    appended_page = PdfReader(BytesIO(combined)).pages[1]

    assert "0,6 m" in (appended_page.extract_text() or "")
    assert len(appended_page["/Annots"]) == 1
    _, restored = split_pdf(combined)
    assert restored == [current]

    saved_again = render_pdf(combined, [], flatten=False)
    saved_page = PdfReader(BytesIO(saved_again)).pages[1]
    assert "0,6 m" in (saved_page.extract_text() or "")
    assert saved_page.get("/Annots") is None
    assert b"/BEGProducer" not in saved_again


def test_attachment_beg_stamps_leave_no_editable_marker_without_new_annotations():
    attachment = render_pdf(
        _base_pdf(),
        [{**_text(), "text": "Nur fest eingebettet"}],
        flatten=False,
    )

    combined = render_pdf_with_attachments(
        _base_pdf(), [], False, [attachment], [1, 1]
    )
    basis, restored = split_pdf(combined)

    assert basis == combined
    assert restored == []
    assert b"/BEGProducer" not in combined
    assert "Nur fest eingebettet" in (
        PdfReader(BytesIO(combined)).pages[1].extract_text() or ""
    )


def test_fixed_combination_embeds_frozen_and_current_annotations_together():
    attachment = render_pdf(
        _base_pdf(),
        [{**_text(), "text": "Frühere Anhang-Notiz"}],
        flatten=False,
    )
    current = [{**_text(), "page": 2, "text": "Aktuelle Editor-Notiz"}]

    fixed = render_pdf_with_attachments(
        _base_pdf(), current, True, [attachment], [1, 1]
    )
    page = PdfReader(BytesIO(fixed)).pages[1]
    text = page.extract_text() or ""

    assert "Frühere Anhang-Notiz" in text
    assert "Aktuelle Editor-Notiz" in text
    assert page.get("/Annots") is None
    assert b"/BEGProducer" not in fixed


def test_base_beg_stamps_are_replaced_while_attachment_stamps_are_frozen():
    base = render_pdf(
        _base_pdf(),
        [{**_text(), "text": "Veraltete Basis-Markierung"}],
        flatten=False,
    )
    attachment = render_pdf(
        _base_pdf(),
        [{**_text(), "text": "Bestehende Anhang-Markierung"}],
        flatten=False,
    )
    current = [_line(page=1), _line(page=2)]

    combined = render_pdf_with_attachments(base, current, False, [attachment], [1, 1])
    basis, restored = split_pdf(combined)
    pages = PdfReader(BytesIO(basis)).pages

    assert restored == current
    assert "Veraltete Basis-Markierung" not in (pages[0].extract_text() or "")
    assert "Bestehende Anhang-Markierung" in (pages[1].extract_text() or "")
    assert b"/BEGProducer" not in basis


def test_foreign_attachment_annotations_survive_editable_combination():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    writer.add_annotation(
        0,
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Text"),
                NameObject("/Rect"): ArrayObject([NumberObject(10)] * 4),
                NameObject("/Contents"): TextStringObject("Fremder Anhang-Kommentar"),
            }
        ),
    )

    combined = render_pdf_with_attachments(
        _base_pdf(),
        [_line(page=2)],
        False,
        [_write(writer)],
        [1, 1],
    )
    annotations = [
        item.get_object() for item in PdfReader(BytesIO(combined)).pages[1]["/Annots"]
    ]

    assert [item["/Subtype"] for item in annotations] == ["/Text", "/Stamp"]
    assert annotations[0]["/Contents"] == "Fremder Anhang-Kommentar"


def test_internal_attachment_link_is_remapped_to_the_appended_target_page():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    link = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject(
                [NumberObject(20), NumberObject(20), NumberObject(120), NumberObject(40)]
            ),
            NameObject("/Dest"): ArrayObject(
                [writer.pages[1].indirect_reference, NameObject("/Fit")]
            ),
            NameObject("/P"): writer.pages[0].indirect_reference,
        }
    )
    writer.pages[0][NameObject("/Annots")] = ArrayObject([writer._add_object(link)])

    combined = render_pdf_with_attachments(
        _base_pdf(), [], False, [_write(writer)], [1, 2]
    )
    reader = PdfReader(BytesIO(combined))
    link = reader.pages[1]["/Annots"][0].get_object()

    assert link["/Subtype"] == "/Link"
    assert link.raw_get("/Dest")[0].idnum == reader.pages[2].indirect_reference.idnum


def test_internal_attachment_link_keeps_its_target_when_combined_pages_are_reordered():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf(pages=2))))
    link = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject(
                [NumberObject(20), NumberObject(20), NumberObject(120), NumberObject(40)]
            ),
            NameObject("/Dest"): ArrayObject(
                [writer.pages[1].indirect_reference, NameObject("/Fit")]
            ),
            NameObject("/P"): writer.pages[0].indirect_reference,
        }
    )
    writer.pages[0][NameObject("/Annots")] = ArrayObject([writer._add_object(link)])

    combined = render_pdf_with_attachments(
        _base_pdf(),
        [],
        False,
        [_write(writer)],
        [1, 2],
        [
            {"page": 3, "rotation": 0},
            {"page": 1, "rotation": 0},
            {"page": 2, "rotation": 0},
        ],
    )
    reader = PdfReader(BytesIO(combined))
    moved_link = reader.pages[2]["/Annots"][0].get_object()

    assert moved_link["/Subtype"] == "/Link"
    assert moved_link.raw_get("/Dest")[0].idnum == reader.pages[0].indirect_reference.idnum
    assert moved_link.raw_get("/P").idnum == reader.pages[2].indirect_reference.idnum


def test_same_named_filled_forms_from_base_and_attachments_keep_separate_values():
    combined = render_pdf_with_attachments(
        _pdf_with_text_form("Basiswert"),
        [],
        False,
        [_pdf_with_text_form("Anhang A"), _pdf_with_text_form("Anhang B")],
        [1, 1, 1],
    )
    reader = PdfReader(BytesIO(combined))
    fields = reader.get_fields()

    assert fields["same_name"]["/V"] == "Basiswert"
    assert fields["BEG_Anhang_1.same_name"]["/V"] == "Anhang A"
    assert fields["BEG_Anhang_2.same_name"]["/V"] == "Anhang B"
    assert [
        page["/Annots"][0].get_object()["/V"] for page in reader.pages
    ] == ["Basiswert", "Anhang A", "Anhang B"]


def test_later_attachment_merge_does_not_reuse_an_existing_form_namespace():
    first = render_pdf_with_attachments(
        _pdf_with_text_form("Basiswert"),
        [],
        False,
        [_pdf_with_text_form("Erster Anhang")],
        [1, 1],
    )

    second = render_pdf_with_attachments(
        first,
        [],
        False,
        [_pdf_with_text_form("Späterer Anhang")],
        [2, 1],
    )
    fields = PdfReader(BytesIO(second)).get_fields()

    assert fields["same_name"]["/V"] == "Basiswert"
    assert fields["BEG_Anhang_1.same_name"]["/V"] == "Erster Anhang"
    assert fields["BEG_Anhang_1_2.same_name"]["/V"] == "Späterer Anhang"


def test_xfa_attachment_is_blocked_instead_of_silently_losing_form_data():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
        {
            NameObject("/Fields"): ArrayObject(),
            NameObject("/XFA"): TextStringObject("dynamic form"),
        }
    )

    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(
            _base_pdf(), [], False, [_write(writer)], [1, 1]
        )

    assert raised.value.status_code == 409
    assert "XFA-Formular" in str(raised.value.detail)


def test_fixed_combination_blocks_foreign_attachment_markup_but_keeps_links():
    marked = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    marked.add_annotation(
        0,
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Text"),
                NameObject("/Rect"): ArrayObject([NumberObject(10)] * 4),
            }
        ),
    )
    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(
            _base_pdf(), [], True, [_write(marked)], [1, 1]
        )
    assert raised.value.status_code == 409

    linked = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    linked.add_uri(0, "mailto:anhang@example.invalid", (20, 20, 160, 40))
    fixed = render_pdf_with_attachments(
        _base_pdf(), [_line(page=2)], True, [_write(linked)], [1, 1]
    )
    link = PdfReader(BytesIO(fixed)).pages[1]["/Annots"][0].get_object()
    assert link["/Subtype"] == "/Link"
    assert link["/A"]["/URI"] == "mailto:anhang@example.invalid"
    assert b"/BEGProducer" not in fixed


@pytest.mark.parametrize(
    ("attachments", "page_counts"),
    [
        ([], []),
        ([_base_pdf()], [1]),
        ([_base_pdf()], [1, 0]),
        ([_base_pdf()], [1, True]),
        ([_base_pdf()], [1, 2]),
    ],
)
def test_attachment_page_mapping_is_strictly_validated(attachments, page_counts):
    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(_base_pdf(), [], False, attachments, page_counts)
    assert raised.value.status_code in {409, 422}
    assert "Seiten" in str(raised.value.detail)


def test_attachment_page_layout_must_cover_the_actual_combined_page_count():
    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(
            _base_pdf(),
            [],
            False,
            [_base_pdf()],
            [1, 1],
            [{"page": 1, "rotation": 0}],
        )

    assert raised.value.status_code == 422
    assert "jede Quellseite" in str(raised.value.detail)


def test_editor_annotation_page_is_checked_against_combined_page_count():
    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(
            _base_pdf(), [_line(page=3)], False, [_base_pdf()], [1, 1]
        )
    assert raised.value.status_code == 422
    assert "ungültige Seite" in str(raised.value.detail)


@pytest.mark.parametrize("as_base", [False, True])
def test_empty_pdf_is_rejected_for_base_and_attachments(as_base):
    empty = _write(PdfWriter())
    base = empty if as_base else _base_pdf()
    attachments = [] if as_base else [empty]
    counts = [1] if as_base else [1, 1]

    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(base, [], False, attachments, counts)

    assert raised.value.status_code == 422
    assert "keine Seiten" in str(raised.value.detail)


def test_invalid_attachment_is_rejected_with_attachment_context():
    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(_base_pdf(), [], False, [b"not a PDF"], [1, 1])
    assert raised.value.status_code == 422
    assert "PDF-Anhang 1" in str(raised.value.detail)


@pytest.mark.parametrize(("protected", "detail"), [("encrypted", "verschlüsselt"), ("signed", "signiert")])
@pytest.mark.parametrize("as_base", [False, True])
def test_protected_base_or_attachment_is_never_combined(protected, detail, as_base):
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    if protected == "encrypted":
        writer.encrypt("secret")
    else:
        signature = writer._add_object(
            DictionaryObject(
                {
                    NameObject("/Type"): NameObject("/Sig"),
                    NameObject("/ByteRange"): ArrayObject([NumberObject(0)] * 4),
                    NameObject("/Contents"): TextStringObject("signed"),
                }
            )
        )
        field = writer._add_object(
            DictionaryObject(
                {
                    NameObject("/FT"): NameObject("/Sig"),
                    NameObject("/T"): TextStringObject("signature"),
                    NameObject("/V"): signature,
                }
            )
        )
        writer.root_object[NameObject("/AcroForm")] = DictionaryObject(
            {NameObject("/Fields"): ArrayObject([field])}
        )
    protected_pdf = _write(writer)

    with pytest.raises(HTTPException) as raised:
        render_pdf_with_attachments(
            protected_pdf if as_base else _base_pdf(),
            [],
            False,
            [] if as_base else [protected_pdf],
            [1] if as_base else [1, 1],
        )

    assert raised.value.status_code == 409
    assert detail in str(raised.value.detail)


def test_attachment_pdf_version_and_user_unit_are_preserved():
    writer = PdfWriter()
    writer.pdf_header = "%PDF-1.7"
    page = writer.add_blank_page(width=200, height=300)
    page[NameObject("/UserUnit")] = NumberObject(2)

    combined = render_pdf_with_attachments(
        _base_pdf(), [], False, [_write(writer)], [1, 1]
    )
    reader = PdfReader(BytesIO(combined))

    assert combined.startswith(b"%PDF-1.7")
    assert float(reader.pages[1]["/UserUnit"]) == 2


def test_attachment_catalog_action_is_not_imported():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    writer.root_object[NameObject("/OpenAction")] = DictionaryObject(
        {
            NameObject("/S"): NameObject("/JavaScript"),
            NameObject("/JS"): TextStringObject("app.alert('never run')"),
        }
    )

    combined = render_pdf_with_attachments(
        _base_pdf(), [], False, [_write(writer)], [1, 1]
    )

    assert "/OpenAction" not in PdfReader(BytesIO(combined)).trailer["/Root"]


def test_each_pdf_is_opened_only_once(monkeypatch):
    opened = 0
    original = project_pdf_editor._open_reader

    def counting_reader(data):
        nonlocal opened
        opened += 1
        return original(data)

    monkeypatch.setattr(project_pdf_editor, "_open_reader", counting_reader)
    render_pdf_with_attachments(
        _base_pdf(), [], False, [_base_pdf(), _base_pdf()], [1, 1, 1]
    )

    assert opened == 3
