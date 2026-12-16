from io import BytesIO

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DictionaryObject,
    NameObject,
    NumberObject,
    TextStringObject,
)
import pytest
from reportlab.pdfgen.canvas import Canvas

from app.services.project_pdf_editor import render_pdf, split_pdf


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


def _line(*, page: int = 1, color: str = "#d10f20") -> dict:
    return {
        "page": page,
        "kind": "line",
        "color": color,
        "strokeWidth": 2,
        "points": [{"x": 20, "y": 30}, {"x": 140, "y": 80}],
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
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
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

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [_line()], flatten=False)

    assert raised.value.status_code == 409
    assert "Signierte" in str(raised.value.detail)


def test_encrypted_pdf_is_never_rewritten():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(_base_pdf())))
    writer.encrypt("secret")

    with pytest.raises(HTTPException) as raised:
        render_pdf(_write(writer), [_line()], flatten=False)

    assert raised.value.status_code == 409
    assert "Verschlüsselte" in str(raised.value.detail)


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
