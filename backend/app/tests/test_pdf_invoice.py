from io import BytesIO
import json

import pytest
from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
    TextStringObject,
)

from app.models.enums import UserRole
from app.services import project_pdf_editor
from app.services.customer_pdf_form import measurement_customer_form
from app.services.pdf_invoice import invoice_status
from app.tests.test_project_pdf_routes import (
    PDF_APPEND_URL,
    RouteStorage,
    append_metadata,
    append_parts,
    blank_pdf,
    printable_annotation,
    route_client,
)
from app.tests.test_project_pdf_storage import PdfGraph, service

PDF_URL = PDF_APPEND_URL.removesuffix("/append")
XML = b'<r:CrossIndustryInvoice xmlns:r="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"/>'
XMP = b'<x xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#" fx:DocumentFileName="factur-x.xml"/>'
FOLDER = dict(drive_id="drive-1", folder_item_id="folder-1", item_id="pdf-1")


def example(xml=XML, *, name="factur-x.xml", metadata=XMP, af=True, tree=True, annex=b"delivery"):
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=300)
    writer.add_attachment(name, xml)
    root = writer.root_object
    names = root["/Names"]
    spec = names["/EmbeddedFiles"]["/Names"][1]
    spec.get_object()[NameObject("/AFRelationship")] = NameObject("/Alternative")
    if af:
        root[NameObject("/AF")] = ArrayObject([spec])
    if annex:
        writer.add_attachment("Anlage.txt", annex)
    if tree:
        names[NameObject("/EmbeddedFiles")] = DictionaryObject(
            {NameObject("/Kids"): ArrayObject([names.raw_get("/EmbeddedFiles")])}
        )
    else:
        del root["/Names"]
    if metadata:
        xmp = DecodedStreamObject()
        xmp.set_data(metadata)
        xmp[NameObject("/Type")] = NameObject("/Metadata")
        xmp[NameObject("/Subtype")] = NameObject("/XML")
        root[NameObject("/Metadata")] = writer._add_object(xmp)
    buf = BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_content_detection_and_unknown_status():
    assert invoice_status(blank_pdf(1)) is False
    assert invoice_status(b"%PDF-corrupt") is None
    assert invoice_status(example(b"<prices/>", name="data.xml", metadata=None)) is False
    assert invoice_status(example(b"<prices/>")) is None
    assert invoice_status(example(b"<!DOCTYPE x><x/>")) is None
    assert invoice_status(example(name="other.xml")) is None
    assert invoice_status(example(af=False, name="renamed.dat", metadata=None)) is True
    assert invoice_status(example(tree=False)) is True
    for xml in (
        b'<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>',
        b'<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/>',
        b'<CrossIndustryDocument xmlns="urn:ferd:CrossIndustryDocument:invoice:1p0"/>',
    ):
        assert invoice_status(example(xml, name="rechnung.xml", metadata=None)) is True


@pytest.mark.parametrize("flatten", [True, False])
def test_invoice_in_viewer_and_save_including_append(monkeypatch, flatten):
    client, storage, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(example()), stub_split=False
    )
    header, _ = client.get(PDF_URL).content.split(b"\n", 1)
    assert json.loads(header)["is_einvoice"] is True
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            append_metadata(
                annotations=[printable_annotation()], page_counts=[1, 1], flatten=flatten
            ),
            [("Plan.pdf", blank_pdf(1), "application/pdf")],
        ),
    )
    assert response.status_code == 200, response.text
    action, data = storage.calls[-1]
    assert action == "save" and data["flatten"] is flatten
    saved = PdfReader(BytesIO(data["content"]))
    assert len(saved.pages) == 2
    assert saved.root_object["/AF"][0].get_object()["/EF"]["/F"].get_data() == XML
    assert saved.root_object["/Metadata"].get_data() == XMP
    assert saved.attachments["Anlage.txt"] == [b"delivery"]


@pytest.mark.parametrize("flatten", [True, False])
@pytest.mark.parametrize(
    "change",
    [
        {"xml": XML + b" "},
        {"annex": b"changed"},
        {"annex": None},
        {"af": False},
        {"tree": False},
        {"metadata": None},
        {"xml": b"<broken"},
    ],
)
def test_no_storage_write_for_changed_output(monkeypatch, flatten, change):
    client, storage, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(example()), stub_split=False
    )
    monkeypatch.setattr(project_pdf_editor, "_write_output", lambda *_: example(**change))
    response = client.put(
        PDF_URL,
        json={"etag": '"current"', "annotations": [printable_annotation()], "flatten": flatten},
    )
    assert response.status_code == 409
    assert "Original bleibt unverändert" in response.json()["detail"]
    assert [action for action, _ in storage.calls] == ["read"]


def test_reject_invoice_as_secondary_document_and_damaged_source(monkeypatch):
    client, storage, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(blank_pdf(1)), stub_split=False
    )
    response = client.put(
        PDF_APPEND_URL,
        files=append_parts(
            append_metadata(annotations=[], page_counts=[1, 1]),
            [("Plan.pdf", example(), "application/pdf")],
        ),
    )
    assert response.status_code == 409
    assert "E-Rechnung zuerst öffnen" in response.json()["detail"]
    storage.content = example(b"<broken")
    response = client.put(
        PDF_URL,
        json={"etag": '"current"', "annotations": [printable_annotation()], "flatten": False},
    )
    assert response.status_code == 409
    assert [action for action, _ in storage.calls] == ["read", "read"]


def test_list_status_scoped_to_authorized_folder_and_exact_version(monkeypatch):
    graph = PdfGraph()
    graph.etag = '"invoice-v1"'
    storage = service(graph)
    reads = []

    def read(path):
        reads.append(path)
        return (example() if len(reads) == 1 else blank_pdf(1)), "application/pdf"

    graph.get_content = read
    client, _, folders, *_ = route_client(monkeypatch, UserRole.MONTEUR, [], storage)
    url = PDF_URL + "/invoice-status"
    for _ in range(2):
        assert client.get(url).json() == {"is_einvoice": True}
    assert folders == [(7, "dokumentation", UserRole.MONTEUR)] * 2
    assert len(reads) == 1
    graph.items["pdf-1"]["parentReference"]["id"] = "outside"
    assert client.get(url).status_code in (403, 404)
    graph.items["pdf-1"]["parentReference"]["id"] = "nested-1"
    graph.etag = '"invoice-v2"'
    assert client.get(url).json() == {"is_einvoice": False}
    assert len(reads) == 2
    client, _, folders, *_ = route_client(monkeypatch, UserRole.OFFICE, ["calendar"], storage)
    assert client.get(url).status_code == 403
    assert not folders


def test_restore_cannot_discard_files():
    graph = PdfGraph()
    graph.get_content = lambda path: (
        blank_pdf(1) if "/versions/" in path else example(),
        "application/pdf",
    )
    with pytest.raises(HTTPException) as exc:
        service(graph).restore_pdf_version(**FOLDER, version_id="1.0", expected_etag='"v1"')
    assert exc.value.status_code == 409
    assert not graph.puts


def test_removing_page_with_its_own_embedded_file_is_blocked():
    writer = PdfWriter(clone_from=PdfReader(BytesIO(example(tree=False, annex=None))))
    writer.add_blank_page(width=200, height=300)
    # Only the first page associates the XML. No name tree or global AF exists.
    writer.pages[0][NameObject("/AF")] = writer.root_object.pop("/AF")
    buf = BytesIO()
    writer.write(buf)
    assert invoice_status(buf.getvalue()) is True
    with pytest.raises(HTTPException) as exc:
        project_pdf_editor.render_pdf(buf.getvalue(), [], False, deleted_pages=[1])
    assert exc.value.status_code == 409


@pytest.mark.parametrize("already_attached", [False, True])
def test_invoice_copy_embeds_measurement_fields_and_preserves_original(
    monkeypatch, already_attached
):
    form = measurement_customer_form(blank_pdf(1), 0, place="Lüneburg", name="Müller", y_offset=32)
    source = example()
    if already_attached:
        source = project_pdf_editor.render_pdf_with_attachments(source, [], False, [form], [1, 1])
        assert (
            PdfReader(BytesIO(source)).get_fields()["BEG_Anhang_1.customer_name"]["/V"] == "Müller"
        )

    graph = PdfGraph()
    graph.get_content = lambda path: (source, "application/pdf")
    client, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], service(graph), stub_split=False
    )
    payload = {"etag": graph.etag, "annotations": [printable_annotation(page=2)], "flatten": True}
    if already_attached:
        response = client.put(PDF_URL, json=payload)
    else:
        files = append_parts(
            append_metadata(**payload, page_counts=[1, 1]),
            [("Aufmaß.pdf", form, "application/pdf")],
        )
        response = client.put(PDF_APPEND_URL, files=files)
    assert response.status_code == 200, response.text
    assert response.json()["item"]["id"] == "copy-1"
    [(path, data, _, match, none_match)] = graph.puts
    assert "nested-1:/" in path and match is None and none_match == "*"
    saved = PdfReader(BytesIO(data), strict=True)
    assert not saved.get_fields() and b"/Widget" not in data
    assert "/Annots" not in saved.pages[1]
    assert "Lüneburg" in saved.pages[1].extract_text() and "Müller" in saved.pages[1].extract_text()
    assert saved.attachments["factur-x.xml"] == [XML]
    assert saved.attachments["Anlage.txt"] == [b"delivery"]
    assert saved.root_object["/Metadata"].get_data() == XMP
    assert saved.root_object["/AF"][0].get_object()["/EF"]["/F"].get_data() == XML


@pytest.mark.parametrize(
    "problem",
    [
        "signed",
        "unexpected_field",
        "unmatched",
        "stale",
        "missing_appearance",
        "action",
        "xfa",
    ],
)
def test_unsafe_measurement_copy_never_reaches_storage(monkeypatch, problem):
    writer = PdfWriter(
        clone_from=PdfReader(BytesIO(measurement_customer_form(example(), 0, place="Bremen")))
    )
    form = writer.root_object["/AcroForm"]
    place, name, signature = [ref.get_object() for ref in form["/Fields"]]
    if problem == "signed":
        signature[NameObject("/V")] = DictionaryObject({NameObject("/Type"): NameObject("/Sig")})
    elif problem == "unexpected_field":
        name[NameObject("/TU")] = TextStringObject("Anderes Formular")
    elif problem == "unmatched":
        writer.pages[0]["/Annots"].pop()
    elif problem == "stale":
        place[NameObject("/V")] = TextStringObject("Hamburg")
    elif problem == "missing_appearance":
        del place["/AP"]
    elif problem == "action":
        name[NameObject("/AA")] = DictionaryObject()
    elif problem == "xfa":
        form[NameObject("/XFA")] = TextStringObject("dynamic form")
    buf = BytesIO()
    writer.write(buf)
    client, storage, *_ = route_client(
        monkeypatch, UserRole.PROJECT_MANAGER, [], RouteStorage(buf.getvalue()), stub_split=False
    )
    response = client.put(PDF_URL, json={"etag": '"current"', "annotations": [], "flatten": True})
    assert response.status_code == 409
    if problem == "signed":
        assert "signiert" in response.json()["detail"].lower()
    assert [action for action, _ in storage.calls] == ["read"]


def test_nested_measurements_keep_separate_values_and_links_when_reordered():
    first = measurement_customer_form(blank_pdf(1), 0, name="Firma A")
    writer = PdfWriter(clone_from=PdfReader(BytesIO(first)))
    writer.add_uri(0, "mailto:office@example.invalid", (2, 2, 47, 38))
    buf = BytesIO()
    writer.write(buf)
    second = measurement_customer_form(blank_pdf(1), 0, name="Firma B", place="Lüneburg")
    combined = project_pdf_editor.render_pdf_with_attachments(
        buf.getvalue(), [], False, [second], [1, 1]
    )
    fixed = project_pdf_editor.render_pdf_with_attachments(
        example(),
        [],
        True,
        [combined],
        [1, 2],
        page_layout=[
            {"page": 3, "rotation": 90},
            {"page": 1, "rotation": 0},
            {"page": 2, "rotation": 0},
        ],
    )
    reader = PdfReader(BytesIO(fixed), strict=True)
    assert not reader.get_fields() and b"/Widget" not in fixed
    assert reader.pages[0].rotation == 90
    assert "Firma B" in reader.pages[0].extract_text()
    assert "Firma A" in reader.pages[2].extract_text()
    [link] = reader.pages[2]["/Annots"]
    assert link.get_object()["/A"]["/URI"] == "mailto:office@example.invalid"
    assert reader.attachments["factur-x.xml"] == [XML]
