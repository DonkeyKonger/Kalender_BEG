"""Small, passive AcroForms for the customer section of unsigned documents.

Widgets and canonical fields deliberately share the same indirect object. No
template fields, JavaScript, automatic dates or signature values are imported.
"""

from dataclasses import dataclass
from io import BytesIO
import re

from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    ContentStream,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    IndirectObject,
    NameObject,
    NumberObject,
    StreamObject,
    TextStringObject,
)


@dataclass(frozen=True)
class CustomerFormField:
    name: str
    label: str
    rect: tuple[float, float, float, float]  # x, y, width, height, in PDF points
    value: str = ""
    signature: bool = False
    font_size: float = 8


def add_customer_form(writer: PdfWriter, page_index: int, fields: list[CustomerFormField]) -> None:
    """Add only the explicitly allowed customer fields to a clean document."""
    if "/AcroForm" in writer._root_object:
        raise ValueError("Customer fields must be added to a document without an existing form")
    page = writer.pages[page_index]
    font = writer._add_object(
        DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
                NameObject("/Encoding"): NameObject("/WinAnsiEncoding"),
            }
        )
    )
    resources = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/Helv"): font})}
    )
    field_refs = ArrayObject()
    form = DictionaryObject(
        {
            NameObject("/Fields"): field_refs,
            NameObject("/DR"): resources,
            NameObject("/DA"): TextStringObject("/Helv 8 Tf 0 g"),
            NameObject("/NeedAppearances"): BooleanObject(False),
            NameObject("/SigFlags"): NumberObject(1),  # Signature field present, not signed yet.
        }
    )
    writer._root_object[NameObject("/AcroForm")] = writer._add_object(form)
    annotations = page.setdefault(NameObject("/Annots"), ArrayObject()).get_object()
    values = {}
    for field in fields:
        x, y, width, height = field.rect
        appearance = DecodedStreamObject()
        appearance.set_data(b"")
        appearance.update(
            {
                NameObject("/Type"): NameObject("/XObject"),
                NameObject("/Subtype"): NameObject("/Form"),
                NameObject("/BBox"): ArrayObject([FloatObject(v) for v in (0, 0, width, height)]),
                NameObject("/Resources"): resources,
            }
        )
        widget = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Widget"),
                NameObject("/FT"): NameObject("/Sig" if field.signature else "/Tx"),
                NameObject("/T"): TextStringObject(field.name),
                NameObject("/TU"): TextStringObject(field.label),
                NameObject("/Rect"): ArrayObject(
                    [FloatObject(v) for v in (x, y, x + width, y + height)]
                ),
                NameObject("/P"): page.indirect_reference,
                NameObject("/F"): NumberObject(4),  # Print, but neither hidden nor read-only.
                NameObject("/Ff"): NumberObject(0),
                NameObject("/Border"): ArrayObject([NumberObject(0)] * 3),
                NameObject("/AP"): DictionaryObject(
                    {NameObject("/N"): writer._add_object(appearance)}
                ),
            }
        )
        if not field.signature:
            widget[NameObject("/DA")] = TextStringObject(f"/Helv {field.font_size} Tf 0 g")
            widget[NameObject("/V")] = TextStringObject(field.value)
            values[field.name] = field.value
        reference = writer._add_object(widget)
        field_refs.append(reference)
        annotations.append(reference)
    # Persist appearance streams as well as values so printing/viewing does not
    # rely on the PDF viewer regenerating fields (some mobile viewers do not).
    writer.update_page_form_field_values(page, values, auto_regenerate=False)


def _measurement_customer_fields(
    *,
    place: str = "",
    name: str = "",
    y_offset: float = 0,
) -> list[CustomerFormField]:
    """Shared template for generating and recognizing our unsigned Aufmaß fields."""
    return [
        CustomerFormField(
            "customer_place_date",
            "Ort / Datum",
            (136, 15 + y_offset, 97.5, 18),
            place,
            font_size=6.8,
        ),
        CustomerFormField(
            "customer_name",
            "Name Auftraggeber (Kunde)",
            (394.9, 15 + y_offset, 171.7, 18),
            name,
        ),
        CustomerFormField(
            "customer_signature",
            "Unterschrift Auftraggeber (Kunde)",
            (661, 17 + y_offset, 103, 24),
            signature=True,
        ),
    ]


def measurement_customer_form(
    content: bytes,
    page_index: int,
    *,
    place: str = "",
    name: str = "",
    y_offset: float = 0,
) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(content)))
    add_customer_form(
        writer,
        page_index,
        _measurement_customer_fields(place=place, name=name, y_offset=y_offset),
    )
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _check_measurement_appearance(
    writer: PdfWriter,
    widget: DictionaryObject,
    field: CustomerFormField,
) -> None:
    """Only reuse printable, untransformed appearances matching the stored value."""
    x, y, width, height = field.rect
    appearance = widget["/AP"]["/N"]
    if (
        widget.get("/Type") != "/Annot"
        or widget.get("/Subtype") != "/Widget"
        or widget.get("/FT") != ("/Sig" if field.signature else "/Tx")
        or widget.get("/TU") != field.label
        or widget.get("/F") != 4
        or widget.get("/Ff") != 0
        or widget.keys() & {"/A", "/AA", "/JS", "/Lock", "/SV", "/MK", "/OC"}
        or widget["/Rect"] != [x, y, round(x + width, 5), round(y + height, 5)]
        or not isinstance(appearance, StreamObject)
        or appearance.get("/Subtype") != "/Form"
        or appearance["/BBox"] != [0, 0, width, height]
        or "/Matrix" in appearance
    ):
        raise ValueError("Unexpected measurement field")
    if field.signature:
        if "/V" in widget or appearance.get_data().strip():
            raise ValueError("Signature field is not empty")
        return

    # Our single-line fields use Helvetica/WinAnsi. Reject stale or missing
    # appearances rather than baking an obsolete value into the copy.
    font = appearance["/Resources"]["/Font"]["/Helv"]
    if font.get("/BaseFont") != "/Helvetica" or font.get("/Encoding") != "/WinAnsiEncoding":
        raise ValueError("Unexpected measurement font")
    text = bytearray()
    for operands, operator in ContentStream(appearance, writer).operations:
        if operator == b"Tj":
            value = operands[0]
            text.extend(value.original_bytes if isinstance(value, TextStringObject) else value)
        elif operator in (b"TJ", b"'", b'"', b"Do"):
            raise ValueError("Unsupported measurement appearance")
    if text.decode("cp1252") != widget["/V"]:
        raise ValueError("Measurement value does not match its printable appearance")


def measurement_widgets(writer: PdfWriter, form: DictionaryObject) -> set[IndirectObject]:
    """Accept only complete BEG measurement groups, also inside appended PDFs."""
    if "/XFA" in form:
        raise ValueError("Dynamic form")
    if "/Fields" not in form or not form["/Fields"]:
        return set()
    if form.get("/CO") or ("/NeedAppearances" in form and form["/NeedAppearances"].value):
        raise ValueError("Dynamic form")
    widgets: set[IndirectObject] = set()
    seen: set[IndirectObject] = set()
    pending = [(None, form["/Fields"])]
    while pending:
        parent, fields = pending.pop()
        group = {}
        for ref in fields:
            if not isinstance(ref, IndirectObject) or ref in seen:
                raise ValueError("Duplicate or invalid field")
            seen.add(ref)
            obj = ref.get_object()
            if obj.get("/Parent") != parent:
                raise ValueError("Unexpected form parent")
            if "/Kids" in obj:
                # The editor groups every appended form, including foreign ones.
                # A group name alone is never sufficient evidence.
                if (
                    not re.fullmatch(r"BEG_Anhang_\d+(?:_\d+)?", obj["/T"])
                    or obj.keys() - {"/T", "/Kids", "/Parent"}
                    or not obj["/Kids"]
                ):
                    raise ValueError("Unknown group")
                pending.append((ref, obj["/Kids"]))
            else:
                if obj["/T"] in group:
                    raise ValueError("Duplicate field name")
                group[obj["/T"]] = obj
                widgets.add(ref)
        if not group:
            continue
        template = _measurement_customer_fields()
        if len(group) != len(template) or len({w.get("/P") for w in group.values()}) != 1:
            raise ValueError("Incomplete measurement form")
        # Office and mobile sheets differ by a vertical offset.
        first = template[0]
        offset = float(group[first.name]["/Rect"][1]) - first.rect[1]
        for expected in _measurement_customer_fields(y_offset=offset):
            _check_measurement_appearance(writer, group[expected.name], expected)
    return widgets
