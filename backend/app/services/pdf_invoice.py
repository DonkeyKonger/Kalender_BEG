"""Detect invoice XML and check PDF embedded files before publishing an edit."""

from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from xml.parsers import expat

from fastapi import HTTPException
from pypdf import PdfReader
from pypdf.generic import ArrayObject, DictionaryObject, StreamObject

_INVOICE_NAMES = {"factur-x.xml", "zugferd-invoice.xml", "zugferd.xml", "xrechnung.xml"}
_INVOICE_ROOTS = {
    "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100|CrossIndustryInvoice",
    "urn:ferd:CrossIndustryDocument:invoice:1p0|CrossIndustryDocument",
    "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2|Invoice",
    "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2|CreditNote",
}
_CHECK_FAILED = (
    "Die eingebetteten Dateien konnten nicht sicher geprüft werden. "
    "Das Original bleibt unverändert."
)


def _xml_info(data: bytes) -> tuple[str, set[str]]:
    """Read the root and XMP invoice references without building a document tree."""
    parser = expat.ParserCreate(namespace_separator="|")
    root = ""
    filenames: set[str] = set()
    value: list[str] | None = None

    def reject_doctype(*_args):
        raise ValueError("DTD")

    def filename_property(key):
        namespace, _, name = key.partition("|")
        return name == "DocumentFileName" and namespace.lower().startswith(
            ("urn:factur-x:", "urn:zugferd:", "urn:ferd:")
        )

    def start(tag, attrs):
        nonlocal root, value
        if not root:
            root = tag
        if filename_property(tag):
            value = []
        for key, text in attrs.items():
            if filename_property(key):
                filenames.add(text.strip())

    def characters(text):
        if value is not None:
            value.append(text)

    def end(tag):
        nonlocal value
        if value is not None and filename_property(tag):
            filenames.add("".join(value).strip())
            value = None

    parser.StartDoctypeDeclHandler = reject_doctype
    parser.StartElementHandler = start
    parser.CharacterDataHandler = characters
    parser.EndElementHandler = end
    parser.Parse(data, True)
    return root, filenames


def _named_files(tree):
    pending = [tree]
    visited = set()
    while pending:
        node = pending.pop().get_object()
        if not isinstance(node, DictionaryObject) or id(node) in visited:
            raise ValueError("Invalid embedded file tree")
        visited.add(id(node))
        if "/Kids" in node:
            pending.extend(node["/Kids"])
        if "/Names" in node:
            pairs = iter(node["/Names"])
            for name, spec in zip(pairs, pairs, strict=True):
                yield str(name.get_object()), spec.get_object()


def _file_links(root):
    """Follow name trees, associated files and attachment annotations, including nested AFs."""
    if "/Names" in root and "/EmbeddedFiles" in root["/Names"]:
        for name, spec in _named_files(root["/Names"]["/EmbeddedFiles"]):
            yield ("name", name), spec

    # PDF objects can reference their parents. Visit each container once and
    # never decode page contents, images or fonts to look for attachments.
    pending = [root]
    seen = set()
    while pending:
        obj = pending.pop().get_object()
        if not isinstance(obj, (DictionaryObject, ArrayObject)) or id(obj) in seen:
            continue
        seen.add(id(obj))
        if isinstance(obj, ArrayObject):
            pending.extend(obj)
            continue
        if "/AF" in obj:
            if not isinstance(obj["/AF"], ArrayObject):
                raise ValueError("Invalid associated files")
            for ref in obj["/AF"]:
                yield ("catalog" if obj is root else "associated", ""), ref.get_object()
        if obj.get("/Subtype") == "/FileAttachment":
            yield ("annotation", ""), obj["/FS"]
        if "/EF" in obj:
            yield ("embedded", ""), obj
        pending.extend(obj.values())


@dataclass(frozen=True)
class EmbeddedFiles:
    links: Counter
    metadata_hash: bytes | None
    is_invoice: bool


def _inspect(reader: PdfReader) -> EmbeddedFiles:
    root = reader.root_object
    metadata = root["/Metadata"].get_data() if "/Metadata" in root else b""
    declared: set[str] = set()
    if metadata:
        try:
            _, declared = _xml_info(metadata)
        except (expat.ExpatError, ValueError, LookupError):
            if any(
                key in metadata.replace(b"\0", b"").lower()
                for key in (b"factur-x", b"zugferd", b"urn:ferd:")
            ):
                raise
    invoice_names: set[str] = set()
    links = Counter()
    streams = {}
    for link, spec in _file_links(root):
        names = tuple(str(spec[key]) if key in spec else "" for key in ("/F", "/UF"))
        candidates = {name for name in (*names, link[1]) if name}
        known = any(name.lower() in _INVOICE_NAMES or name in declared for name in candidates)
        ef = spec["/EF"]
        if not isinstance(ef, DictionaryObject) or not ef:
            raise ValueError("Missing embedded file")
        for key in ef:
            stream = ef[key]
            if not isinstance(stream, StreamObject):
                raise ValueError("Invalid embedded file")
            mime = str(stream["/Subtype"]) if "/Subtype" in stream else ""
            params = stream["/Params"] if "/Params" in stream else {}
            attributes = tuple(
                str(params[k]) if k in params else None
                for k in ("/Size", "/CheckSum", "/CreationDate", "/ModDate")
            )
            if id(stream) not in streams:
                data = stream.get_data()
                if "/Size" in params and int(params["/Size"]) != len(data):
                    raise ValueError("Incomplete embedded file")
                is_invoice = False
                if data.lstrip().startswith(
                    (b"<", b"\xef\xbb\xbf", b"\xff\xfe", b"\xfe\xff", b"\0<")
                ):
                    try:
                        is_invoice = _xml_info(data)[0] in _INVOICE_ROOTS
                    except (expat.ExpatError, ValueError, LookupError):
                        pass
                streams[id(stream)] = sha256(data).digest(), is_invoice
            digest, is_invoice = streams[id(stream)]
            if known and not is_invoice:
                raise ValueError("Unreadable invoice XML")
            if is_invoice:
                invoice_names.update(candidates or {""})
            links[
                link,
                names,
                str(spec["/AFRelationship"]) if "/AFRelationship" in spec else "",
                str(spec["/Desc"]) if "/Desc" in spec else "",
                key,
                mime,
                str(stream["/Type"]) if "/Type" in stream else "",
                attributes,
                digest,
            ] += 1
    if not declared.issubset(invoice_names):
        raise ValueError("Missing invoice XML")
    return EmbeddedFiles(links, sha256(metadata).digest() if links else None, bool(invoice_names))


def invoice_status(content: bytes) -> bool | None:
    """An inconclusive inspection must not prevent opening a PDF."""
    try:
        return _inspect(PdfReader(BytesIO(content))).is_invoice
    except Exception:
        return None


def protected_files(reader: PdfReader) -> EmbeddedFiles:
    try:
        return _inspect(reader)
    except Exception as error:
        raise HTTPException(409, _CHECK_FAILED) from error


def verify_embedded_files(original: EmbeddedFiles, output: bytes) -> bytes:
    if original.links:
        try:
            saved = _inspect(PdfReader(BytesIO(output), strict=True))
        except Exception as error:
            raise HTTPException(409, _CHECK_FAILED) from error
        if original != saved:
            raise HTTPException(
                409,
                "Speichern gestoppt. Eingebettete Dateien oder ihre Verknüpfungen "
                "würden verändert. Das Original bleibt unverändert.",
            )
    return output


def verify_pdf_restore(current: bytes, historical: bytes) -> None:
    try:
        original = _inspect(PdfReader(BytesIO(current)))
    except Exception as error:
        raise HTTPException(409, _CHECK_FAILED) from error
    verify_embedded_files(original, historical)
