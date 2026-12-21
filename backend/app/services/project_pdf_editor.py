from __future__ import annotations

from dataclasses import dataclass
import hashlib
from io import BytesIO
import json
import math
import re
from typing import Any, Iterable

from fastapi import HTTPException
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    BooleanObject,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    IndirectObject,
    NameObject,
    NumberObject,
    TextStringObject,
)
from reportlab.pdfbase import pdfmetrics

from app.services.customer_pdf_form import measurement_widgets
from app.services.pdf_invoice import protected_files, verify_embedded_files


_PRODUCER = "Kalender_BEG_2027/project-pdf-editor"
_FORMAT_VERSION = 1
_MARKER = b"/BEGProducer"
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
_GEOMETRY_KINDS = {"line", "arrow", "rectangle", "ellipse", "pen"}
_MEASURE_MIN_RATIO = 0.001
_MEASURE_MAX_RATIO = 1_000_000
_MEASURE_FONT_SIZE = 11.0
_MEASURE_BOX_HEIGHT = 16.0
_MEASURE_HORIZONTAL_PADDING = 3.0
_FONT_NAMES = {
    (False, False): "Helvetica",
    (True, False): "Helvetica-Bold",
    (False, True): "Helvetica-Oblique",
    (True, True): "Helvetica-BoldOblique",
}


@dataclass(frozen=True)
class _Point:
    x: float
    y: float


@dataclass(frozen=True)
class _PageGeometry:
    crop: tuple[float, float, float, float]
    user_unit: float
    rotation: int
    viewport_width: float
    viewport_height: float
    # Inverse of PDF.js' PageViewport transform at scale 1.  PDF point =
    # (ia*x + ic*y + ie, ib*x + id*y + iff).
    ia: float
    ib: float
    ic: float
    id: float
    ie: float
    iff: float

    def point(self, x: float, y: float) -> _Point:
        return _Point(
            self.ia * x + self.ic * y + self.ie,
            self.ib * x + self.id * y + self.iff,
        )


@dataclass(frozen=True)
class _Resources:
    regular: str
    bold: str
    italic: str
    bold_italic: str
    highlight: str

    def font(self, bold: bool, italic: bool) -> str:
        if bold and italic:
            return self.bold_italic
        if bold:
            return self.bold
        if italic:
            return self.italic
        return self.regular


@dataclass(frozen=True)
class _MeasureLayout:
    label: str
    text_width: float
    box: tuple[float, float, float, float]
    line: tuple[_Point, _Point]
    extensions: tuple[tuple[_Point, _Point], ...]
    ticks: tuple[tuple[_Point, _Point], tuple[_Point, _Point]]


def split_pdf(data: bytes) -> tuple[bytes, list[dict]]:
    """Separate editable BEG stamps from their otherwise unchanged PDF basis.

    Ordinary PDFs are deliberately returned byte-for-byte without invoking the
    PDF parser.  Files written by this module contain the uncompressed marker
    key and take the slower, validated path.
    """

    content = _pdf_bytes(data)
    if _MARKER not in content:
        return content, []

    reader = _open_reader(content)
    found = _find_beg_annotations(reader)
    if not found:
        # The marker can legitimately occur inside foreign PDF content.
        return content, []
    if reader.is_encrypted:
        raise _conflict("Verschlüsselte PDF-Dateien können im Kalender nicht bearbeitet werden.")
    if _is_signed(reader):
        raise _conflict(
            "Die PDF-Datei ist signiert. BEG-Anmerkungen können daraus nicht entfernt werden."
        )

    annotations = [item.annotation for item in found]
    return _write_clone(reader, remove_beg=True), annotations


def render_pdf(
    data: bytes,
    annotations: list[dict],
    flatten: bool,
    page_layout: list[dict] | None = None,
    deleted_pages: list[int] | None = None,
) -> bytes:
    """Render current annotations either as editable stamps or fixed content."""

    content = _pdf_bytes(data)
    _validate_render_arguments(annotations, flatten, page_layout, deleted_pages)

    # Clearing an already clean, editable document is a true no-op.  This also
    # avoids touching a signed/encrypted document when no change was requested.
    if (
        not flatten
        and not annotations
        and page_layout is None
        and not deleted_pages
        and _MARKER not in content
    ):
        return content

    reader = _open_reader(content)
    if reader.is_encrypted:
        raise _conflict("Verschlüsselte PDF-Dateien können im Kalender nicht verändert werden.")

    _find_beg_annotations(reader)
    deleted = _normalize_deleted_pages(deleted_pages, len(reader.pages))
    normalized_layout = _normalize_page_layout(page_layout, len(reader.pages), deleted)
    normalized = _normalize_annotations_for_page_count(
        annotations,
        len(reader.pages) - len(deleted),
    )
    if _is_signed(reader):
        raise _conflict("Signierte PDF-Dateien dürfen nicht verändert werden.")

    original = protected_files(reader)
    writer = _clone_writer([reader], for_rendering=True)
    _remove_beg_annotations(writer)
    _apply_page_layout(writer, normalized_layout)
    geometries = [_page_geometry(page) for page in writer.pages]
    _render_current_annotations(writer, normalized, flatten, geometries)
    output = _write_output(writer, "Die PDF-Datei konnte nicht gespeichert werden.")
    return verify_embedded_files(original, output)


def render_pdf_with_attachments(
    data: bytes,
    annotations: list[dict],
    flatten: bool,
    attachments: list[bytes],
    page_counts: list[int],
    page_layout: list[dict] | None = None,
    deleted_pages: list[int] | None = None,
) -> bytes:
    """Append PDFs and render editor annotations over the continuous page range.

    BEG annotations already present in an attachment are deliberately converted
    to page content before the current editor annotations are added.  They stay
    visible, but can no longer be mistaken for annotations owned by the newly
    combined document on a later save.
    """

    content = _pdf_bytes(data)
    _validate_render_arguments(annotations, flatten, page_layout, deleted_pages)
    counts = _validate_attachment_arguments(attachments, page_counts)

    readers: list[PdfReader] = [_open_reader(content)]
    for index, attachment in enumerate(attachments, start=1):
        try:
            attachment_content = _pdf_bytes(attachment)
            readers.append(_open_reader(attachment_content))
        except HTTPException as error:
            if error.status_code == 422:
                raise _invalid(f"PDF-Anhang {index} ist ungültig oder beschädigt.") from error
            raise

    stored_annotations: list[list[_StoredAnnotation]] = []
    actual_counts: list[int] = []
    for index, reader in enumerate(readers):
        label = "Die PDF-Datei" if index == 0 else f"PDF-Anhang {index}"
        if reader.is_encrypted:
            raise _conflict(f"{label} ist verschlüsselt und kann nicht zusammengeführt werden.")
        page_count = len(reader.pages)
        if page_count <= 0:
            raise _invalid(f"{label} enthält keine Seiten.")
        actual_counts.append(page_count)
        stored_annotations.append(_find_beg_annotations(reader))
        if _is_signed(reader):
            raise _conflict(f"{label} ist signiert und darf nicht zusammengeführt werden.")

    for index, (reported, actual) in enumerate(zip(counts, actual_counts, strict=True)):
        if reported != actual:
            label = "Ausgangs-PDF" if index == 0 else f"PDF-Anhang {index}"
            raise _conflict(
                f"Die gemeldete Seitenzahl für {label} stimmt nicht mit der PDF-Datei überein."
            )

    total_pages = sum(actual_counts)
    deleted = _normalize_deleted_pages(deleted_pages, total_pages)
    normalized_layout = _normalize_page_layout(page_layout, total_pages, deleted)
    normalized = _normalize_annotations_for_page_count(
        annotations,
        total_pages - len(deleted),
    )
    original = protected_files(readers[0])
    for attachment in readers[1:]:
        files = protected_files(attachment)
        if files.links:
            reason = (
                "Bitte die E-Rechnung zuerst öffnen und die andere PDF anhängen."
                if files.is_invoice else
                "Bitte die PDF mit eingebetteten Dateien zuerst öffnen."
            )
            raise _conflict(f"Beim Anhängen würden eingebettete Dateien verloren gehen. {reason}")
    writer = _clone_writer(readers, for_rendering=True)
    _remove_beg_annotations(writer)

    frozen: list[dict] = []
    used_form_names = _top_level_form_names(writer)
    for attachment_number, (reader, source_annotations, expected_pages) in enumerate(
        zip(readers[1:], stored_annotations[1:], actual_counts[1:], strict=True),
        start=1,
    ):
        _isolate_attachment_form(reader, attachment_number, used_form_names)
        start = len(writer.pages)
        try:
            # Catalog actions are not imported. Named destinations and page
            # annotations still go through pypdf's safe page remapping.
            writer.append(reader, import_outline=False)
        except Exception as error:
            raise _invalid("Ein PDF-Anhang konnte nicht zusammengeführt werden.") from error
        if len(writer.pages) - start != expected_pages:
            raise _invalid("Ein PDF-Anhang konnte nicht vollständig zusammengeführt werden.")
        appended_pages = list(writer.pages[start : start + expected_pages])
        _remove_beg_annotations_from_pages(appended_pages)
        for stored in source_annotations:
            annotation = dict(stored.annotation)
            annotation["page"] = start + stored.page_index + 1
            frozen.append(annotation)

    geometries = [_page_geometry(page) for page in writer.pages]
    if frozen:
        _flatten_annotations(writer, frozen, geometries)
    if normalized_layout is not None:
        _apply_page_layout(writer, normalized_layout)
        geometries = [_page_geometry(page) for page in writer.pages]
    _render_current_annotations(writer, normalized, flatten, geometries)
    output = _write_output(writer, "Die PDF-Dateien konnten nicht gespeichert werden.")
    return verify_embedded_files(original, output)


def _validate_render_arguments(
    annotations: Any,
    flatten: Any,
    page_layout: Any,
    deleted_pages: Any,
) -> None:
    if not isinstance(flatten, bool):
        raise _invalid("Die Angabe für die feste PDF-Kopie ist ungültig.")
    if not isinstance(annotations, list):
        raise _invalid("Die PDF-Anmerkungen müssen als Liste übergeben werden.")
    if page_layout is not None and not isinstance(page_layout, list):
        raise _invalid("Die PDF-Seitenanordnung muss als Liste übergeben werden.")
    if deleted_pages is not None and not isinstance(deleted_pages, list):
        raise _invalid("Die zu löschenden PDF-Seiten müssen als Liste übergeben werden.")


def _validate_attachment_arguments(attachments: Any, page_counts: Any) -> list[int]:
    if not isinstance(attachments, list) or any(not isinstance(item, bytes) for item in attachments):
        raise _invalid("Die PDF-Anhänge müssen als Liste von PDF-Dateien übergeben werden.")
    if not isinstance(page_counts, list) or len(page_counts) != len(attachments) + 1:
        raise _invalid("Die Seitenzuordnung der PDF-Anhänge ist unvollständig.")
    if any(isinstance(value, bool) or not isinstance(value, int) or value <= 0 for value in page_counts):
        raise _invalid("Die Seitenzuordnung der PDF-Anhänge ist ungültig.")
    return page_counts


def _normalize_page_layout(
    value: list[dict] | None,
    page_count: int,
    deleted_pages: set[int] | None = None,
) -> list[tuple[int, int]] | None:
    deleted = deleted_pages or set()
    if value is None:
        if not deleted:
            return None
        return [(page_index, 0) for page_index in range(page_count) if page_index not in deleted]
    if page_count <= 0:
        raise _invalid("Die PDF-Datei enthält keine Seiten.")
    expected_pages = set(range(page_count)) - deleted
    if len(value) != len(expected_pages):
        raise _invalid(
            "Die PDF-Seitenanordnung muss jede Quellseite, die nicht gelöscht wird, "
            "genau einmal enthalten."
        )

    result: list[tuple[int, int]] = []
    for entry in value:
        if not isinstance(entry, dict) or set(entry) != {"page", "rotation"}:
            raise _invalid("Ein Eintrag der PDF-Seitenanordnung ist ungültig.")
        page = entry["page"]
        if type(page) is not int or not 1 <= page <= page_count:
            raise _invalid("Die PDF-Seitenanordnung enthält eine ungültige Quellseite.")
        rotation = _quarter_turn(entry["rotation"], "Die zusätzliche Seitendrehung")
        result.append((page - 1, rotation))

    if {page_index for page_index, _ in result} != expected_pages:
        raise _invalid(
            "Die PDF-Seitenanordnung muss jede Quellseite, die nicht gelöscht wird, "
            "genau einmal enthalten."
        )
    return result


def _normalize_deleted_pages(value: list[int] | None, page_count: int) -> set[int]:
    if value is None:
        return set()
    result: set[int] = set()
    for page in value:
        if type(page) is not int or not 1 <= page <= page_count:
            raise _invalid("Die Liste der zu löschenden PDF-Seiten ist ungültig.")
        page_index = page - 1
        if page_index in result:
            raise _invalid("Eine PDF-Seite darf nur einmal gelöscht werden.")
        result.add(page_index)
    if page_count > 0 and len(result) == page_count:
        raise _invalid("Mindestens eine PDF-Seite muss erhalten bleiben.")
    return result


def _apply_page_layout(
    writer: PdfWriter,
    page_layout: list[tuple[int, int]] | None,
) -> None:
    if page_layout is None:
        return

    source_pages = list(writer.pages)
    source_indices = [source_index for source_index, _ in page_layout]
    if (
        not page_layout
        or len(source_indices) != len(set(source_indices))
        or any(not 0 <= source_index < len(source_pages) for source_index in source_indices)
    ):
        raise _invalid("Die PDF-Seitenanordnung passt nicht zur PDF-Datei.")
    source_geometries = [_page_geometry(page) for page in source_pages]
    ordered_pages = [source_pages[source_index] for source_index, _ in page_layout]
    deleted_indices = set(range(len(source_pages))) - set(source_indices)
    deleted_references = {
        marker
        for index in deleted_indices
        if (marker := _reference_marker(source_pages[index].indirect_reference)) is not None
    }
    if deleted_indices:
        if not deleted_references:
            raise _invalid("Die zu löschenden PDF-Seiten konnten nicht ermittelt werden.")
        _prepare_page_deletion(
            writer,
            source_pages,
            deleted_indices,
            deleted_references,
        )

    # Rebuild only the page-tree order. Reusing the existing indirect page
    # references keeps link destinations, widgets, outlines, boxes and content
    # attached to their original page objects.
    pages_reference = writer._pages
    pages_root = pages_reference.get_object()
    references = ArrayObject()
    for target_page, (source_index, rotation) in zip(
        ordered_pages,
        page_layout,
        strict=True,
    ):
        reference = target_page.indirect_reference
        if reference is None:
            raise _invalid("Die PDF-Seiten konnten nicht neu angeordnet werden.")
        target_page[NameObject("/Parent")] = pages_reference
        target_page[NameObject("/Rotate")] = NumberObject(
            (source_geometries[source_index].rotation + rotation) % 360
        )
        references.append(reference)

    pages_root[NameObject("/Kids")] = references
    pages_root[NameObject("/Count")] = NumberObject(len(ordered_pages))
    writer.flattened_pages = ordered_pages
    if deleted_indices:
        _discard_unreachable_objects(writer, deleted_references)


def _discard_unreachable_objects(
    writer: PdfWriter,
    deleted_references: set[tuple[int, int]],
) -> None:
    reachable = _collect_reachable_object_ids(writer, deleted_references)
    for index in range(len(writer._objects)):
        if index + 1 not in reachable:
            writer._objects[index] = None


def _prepare_page_deletion(
    writer: PdfWriter,
    source_pages: list[DictionaryObject],
    deleted_indices: set[int],
    deleted_references: set[tuple[int, int]],
) -> None:
    _remove_links_to_deleted_pages(source_pages, deleted_indices, deleted_references)
    _prune_deleted_form_fields(writer, source_pages, deleted_indices, deleted_references)
    _remove_deleted_open_action(writer, deleted_references)


def _remove_links_to_deleted_pages(
    pages: list[DictionaryObject],
    deleted_indices: set[int],
    deleted_references: set[tuple[int, int]],
) -> None:
    for page_index, page in enumerate(pages):
        if page_index in deleted_indices:
            continue
        kept = ArrayObject()
        changed = False
        for reference in _page_annotation_references(page):
            annotation = reference.get_object()
            if not isinstance(annotation, DictionaryObject) or annotation.get("/Subtype") != "/Link":
                kept.append(reference)
                continue
            status = _link_targets_deleted_page(annotation, deleted_references)
            if status is None:
                raise _conflict(
                    "Das PDF enthält einen Seitenverweis, der beim Löschen nicht sicher "
                    "aktualisiert werden kann."
                )
            if status:
                changed = True
            else:
                kept.append(reference)
        if changed:
            if kept:
                page[NameObject("/Annots")] = kept
            elif "/Annots" in page:
                del page[NameObject("/Annots")]


def _link_targets_deleted_page(
    annotation: DictionaryObject,
    deleted_references: set[tuple[int, int]],
) -> bool | None:
    if "/Dest" in annotation:
        status = _destination_targets_deleted_page(
            annotation.raw_get("/Dest"),
            deleted_references,
        )
        if status is not False:
            return status
    action = annotation.get("/A")
    action = action.get_object() if hasattr(action, "get_object") else action
    if (
        isinstance(action, DictionaryObject)
        and action.get("/S") == "/GoTo"
        and "/D" in action
    ):
        return _destination_targets_deleted_page(action.raw_get("/D"), deleted_references)
    return False


def _destination_targets_deleted_page(
    value: Any,
    deleted_references: set[tuple[int, int]],
    visited: set[tuple[str, int, int] | tuple[str, int]] | None = None,
) -> bool | None:
    marker = _reference_marker(value)
    if marker in deleted_references:
        return True
    seen = set() if visited is None else visited
    identity: tuple[str, int, int] | tuple[str, int]
    identity = ("ref", *marker) if marker is not None else ("object", id(value))
    if identity in seen or len(seen) >= 32:
        return None
    seen.add(identity)
    resolved = value.get_object() if hasattr(value, "get_object") else value
    if isinstance(resolved, DictionaryObject) and "/D" in resolved:
        return _destination_targets_deleted_page(
            resolved.raw_get("/D"),
            deleted_references,
            seen,
        )
    if not isinstance(resolved, (ArrayObject, list, tuple)) or not resolved:
        return False
    target = resolved[0]
    marker = _reference_marker(target)
    if marker in deleted_references:
        return True
    if isinstance(target, (int, NumberObject)) and not isinstance(target, bool):
        return None
    return False


def _prune_deleted_form_fields(
    writer: PdfWriter,
    pages: list[DictionaryObject],
    deleted_indices: set[int],
    deleted_references: set[tuple[int, int]],
) -> None:
    form_value = writer.root_object.get("/AcroForm")
    if form_value is None:
        return
    form = form_value.get_object() if hasattr(form_value, "get_object") else form_value
    if not isinstance(form, DictionaryObject):
        raise _invalid("Das PDF enthält ein ungültiges Formular.")
    if form.get("/XFA") is not None:
        raise _conflict(
            "PDF-Seiten mit einem XFA-Formular können nicht sicher gelöscht werden."
        )

    deleted_widgets: set[tuple[int, int]] = set()
    for page_index in deleted_indices:
        for reference in _page_annotation_references(pages[page_index]):
            annotation = reference.get_object()
            if isinstance(annotation, DictionaryObject) and annotation.get("/Subtype") == "/Widget":
                marker = _reference_marker(reference)
                if marker is not None:
                    deleted_widgets.add(marker)

    fields_value = form.get("/Fields", ArrayObject())
    fields = fields_value.get_object() if hasattr(fields_value, "get_object") else fields_value
    if not isinstance(fields, (ArrayObject, list, tuple)):
        raise _invalid("Das PDF enthält ein ungültiges Formular.")
    removed_fields: set[tuple[int, int]] = set()
    kept_fields = ArrayObject(
        reference
        for reference in fields
        if _prune_form_field(
            reference,
            deleted_references,
            deleted_widgets,
            removed_fields,
            set(),
        )
    )
    form[NameObject("/Fields")] = kept_fields

    calculation_order = form.get("/CO")
    calculation_order = (
        calculation_order.get_object()
        if hasattr(calculation_order, "get_object")
        else calculation_order
    )
    if isinstance(calculation_order, (ArrayObject, list, tuple)):
        form[NameObject("/CO")] = ArrayObject(
            reference
            for reference in calculation_order
            if _reference_marker(reference) not in removed_fields
        )


def _prune_form_field(
    reference: Any,
    deleted_references: set[tuple[int, int]],
    deleted_widgets: set[tuple[int, int]],
    removed_fields: set[tuple[int, int]],
    visited: set[tuple[int, int]],
) -> bool:
    marker = _reference_marker(reference)
    if marker is not None:
        if marker in visited:
            raise _conflict("Das PDF-Formular enthält zyklische Feldverweise.")
        visited.add(marker)
    field = reference.get_object() if hasattr(reference, "get_object") else reference
    if not isinstance(field, DictionaryObject):
        raise _invalid("Das PDF enthält ein ungültiges Formularfeld.")
    page_marker = _reference_marker(field.raw_get("/P")) if "/P" in field else None
    if marker in deleted_widgets or page_marker in deleted_references:
        if marker is not None:
            removed_fields.add(marker)
        return False

    children_value = field.get("/Kids")
    children = (
        children_value.get_object()
        if hasattr(children_value, "get_object")
        else children_value
    )
    if children is None:
        return True
    if not isinstance(children, (ArrayObject, list, tuple)):
        raise _invalid("Das PDF enthält ein ungültiges Formularfeld.")
    kept_children = ArrayObject(
        child
        for child in children
        if _prune_form_field(
            child,
            deleted_references,
            deleted_widgets,
            removed_fields,
            set(visited),
        )
    )
    if kept_children:
        field[NameObject("/Kids")] = kept_children
        return True
    if marker is not None:
        removed_fields.add(marker)
    return False


def _remove_deleted_open_action(
    writer: PdfWriter,
    deleted_references: set[tuple[int, int]],
) -> None:
    root = writer.root_object
    if "/OpenAction" not in root:
        return
    action = root.raw_get("/OpenAction")
    status = _destination_targets_deleted_page(action, deleted_references)
    if status is None:
        raise _conflict(
            "Die Startansicht des PDFs kann beim Löschen einer Seite nicht sicher "
            "aktualisiert werden."
        )
    if status:
        del root[NameObject("/OpenAction")]


def _reference_marker(value: Any) -> tuple[int, int] | None:
    if isinstance(value, IndirectObject):
        return value.idnum, value.generation
    reference = getattr(value, "indirect_reference", None)
    if isinstance(reference, IndirectObject):
        return reference.idnum, reference.generation
    return None


def _collect_reachable_object_ids(
    writer: PdfWriter,
    deleted_references: set[tuple[int, int]],
) -> set[int]:
    # pypdf 7 renamed the optional trailer /ID storage. Keep it as a root
    # whenever present so cleanup also preserves indirect identifiers.
    identifiers = getattr(writer, "_file_identifiers", getattr(writer, "_ID", None))
    stack = [writer.root_object, writer._info, identifiers]
    reachable_objects: set[int] = set()
    visited_references: set[tuple[int, int]] = set()
    visited_objects: set[int] = set()
    while stack:
        current = stack.pop()
        if current is None:
            continue
        marker = _reference_marker(current)
        if marker in deleted_references:
            raise _conflict(
                "Das PDF enthält nicht sicher unterstützte Verweise auf eine gelöschte Seite."
            )
        reference = (
            current
            if isinstance(current, IndirectObject)
            else getattr(current, "indirect_reference", None)
        )
        if (
            isinstance(reference, IndirectObject)
            and reference.pdf is writer
            and 1 <= reference.idnum <= len(writer._objects)
        ):
            reachable_objects.add(reference.idnum)
        if isinstance(current, IndirectObject):
            if marker is not None:
                if marker in visited_references:
                    continue
                visited_references.add(marker)
            current = current.get_object()
        if isinstance(current, DictionaryObject):
            object_id = id(current)
            if object_id in visited_objects:
                continue
            visited_objects.add(object_id)
            stack.extend(current.values())
        elif isinstance(current, (ArrayObject, list, tuple)):
            object_id = id(current)
            if object_id in visited_objects:
                continue
            visited_objects.add(object_id)
            stack.extend(current)
    return reachable_objects


def _render_current_annotations(
    writer: PdfWriter,
    annotations: list[dict],
    flatten: bool,
    geometries: list[_PageGeometry],
) -> None:
    if flatten:
        _prepare_fixed_copy(writer)
        _flatten_annotations(writer, annotations, geometries)
    else:
        _add_editable_annotations(writer, annotations, geometries)


def _write_output(writer: PdfWriter, error_message: str) -> bytes:
    try:
        # Avoid carrying unreachable appearance streams or old annotation payloads
        # from a previous revision into the saved document.
        if hasattr(writer, "compress_identical_objects"):
            writer.compress_identical_objects(
                remove_duplicates=True,
                remove_unreferenced=True,
            )
        output = BytesIO()
        writer.write(output)
    except Exception as error:  # pragma: no cover - pypdf exposes many writer-specific errors
        raise _invalid(error_message) from error
    return output.getvalue()


@dataclass(frozen=True)
class _StoredAnnotation:
    page_index: int
    order: int
    annotation: dict


def _pdf_bytes(data: bytes) -> bytes:
    if not isinstance(data, bytes):
        raise _invalid("Die PDF-Datei ist ungültig.")
    header_at = data[:1024].find(b"%PDF-")
    if header_at < 0:
        raise _invalid("Die PDF-Datei ist ungültig oder beschädigt.")
    return data


def _open_reader(data: bytes) -> PdfReader:
    try:
        reader = PdfReader(BytesIO(data), strict=False)
        # Accessing the page tree here turns malformed page structures into the
        # same stable API error as other invalid PDFs.
        if not reader.is_encrypted:
            len(reader.pages)
        return reader
    except HTTPException:
        raise
    except Exception as error:
        raise _invalid("Die PDF-Datei ist ungültig oder beschädigt.") from error


def _write_clone(reader: PdfReader, *, remove_beg: bool = False) -> bytes:
    try:
        writer = _clone_writer([reader], for_rendering=False)
        if remove_beg:
            _remove_beg_annotations(writer)
    except Exception as error:
        raise _invalid("Die PDF-Datei konnte nicht verarbeitet werden.") from error
    return _write_output(writer, "Die PDF-Datei konnte nicht verarbeitet werden.")


def _clone_writer(readers: list[PdfReader], *, for_rendering: bool) -> PdfWriter:
    # Clone only the base catalog. Appended pages can require a newer PDF version.
    writer = PdfWriter(clone_from=readers[0])
    version = max(_reader_pdf_version(reader) for reader in readers)
    if for_rendering:
        user_units = any(_has_user_unit(page) for reader in readers for page in reader.pages)
        version = max(version, (1, 6) if user_units else (1, 4))
    writer.pdf_header = f"%PDF-{version[0]}.{version[1]}"
    return writer


def _reader_pdf_version(reader: PdfReader) -> tuple[int, int]:
    version = _pdf_version(str(reader.pdf_header))
    try:
        root_version = reader.trailer["/Root"].get_object().get("/Version")
        if root_version is not None:
            version = max(version, _pdf_version(str(root_version)))
    except Exception:
        # A malformed catalog will fail during cloning/writing with the stable
        # German API error; version discovery itself must not mask that error.
        pass
    return version


def _top_level_form_names(document: Any) -> set[str]:
    root = document.root_object
    form = root.get("/AcroForm")
    if form is None:
        return set()
    form = form.get_object() if hasattr(form, "get_object") else form
    fields = form.get("/Fields", []) if isinstance(form, DictionaryObject) else []
    fields = fields.get_object() if hasattr(fields, "get_object") else fields
    names: set[str] = set()
    for reference in fields:
        field = reference.get_object() if hasattr(reference, "get_object") else reference
        if isinstance(field, DictionaryObject) and field.get("/T") is not None:
            names.add(str(field.get("/T")))
    return names


def _isolate_attachment_form(
    reader: PdfReader,
    attachment_number: int,
    used_names: set[str],
) -> None:
    form = reader.root_object.get("/AcroForm")
    if form is None:
        return
    form = form.get_object() if hasattr(form, "get_object") else form
    if not isinstance(form, DictionaryObject):
        raise _invalid(f"PDF-Anhang {attachment_number} enthält ein ungültiges Formular.")
    if form.get("/XFA") is not None:
        raise _conflict(
            f"PDF-Anhang {attachment_number} enthält ein XFA-Formular und kann nicht "
            "verlustfrei zusammengeführt werden."
        )
    fields = form.get("/Fields")
    fields = fields.get_object() if hasattr(fields, "get_object") else fields
    if not fields:
        return
    preferred = f"BEG_Anhang_{attachment_number}"
    name = preferred
    suffix = 2
    while name in used_names:
        name = f"{preferred}_{suffix}"
        suffix += 1
    try:
        if reader.add_form_topname(name) is None:
            raise ValueError("form fields could not be grouped")
    except Exception as error:
        raise _invalid(
            f"Die Formularfelder in PDF-Anhang {attachment_number} konnten nicht isoliert werden."
        ) from error
    used_names.add(name)


def _pdf_version(value: str) -> tuple[int, int]:
    match = re.search(r"(\d+)\.(\d+)", value)
    return (int(match.group(1)), int(match.group(2))) if match else (1, 3)


def _has_user_unit(page: DictionaryObject) -> bool:
    try:
        return float(page.get("/UserUnit", 1)) != 1
    except (TypeError, ValueError):
        return True


def _find_beg_annotations(reader: PdfReader) -> list[_StoredAnnotation]:
    if reader.is_encrypted:
        raise _conflict("Verschlüsselte PDF-Dateien können im Kalender nicht bearbeitet werden.")
    found: list[_StoredAnnotation] = []
    try:
        for page_index, page in enumerate(reader.pages):
            for reference in _page_annotation_references(page):
                annotation = reference.get_object()
                if not isinstance(annotation, DictionaryObject):
                    continue
                if NameObject("/BEGProducer") not in annotation:
                    continue
                order = annotation.get("/BEGOrder")
                if isinstance(order, bool) or not isinstance(order, (int, NumberObject)):
                    raise _conflict(
                        "Die gespeicherten BEG-Anmerkungen sind inkompatibel oder beschädigt."
                    )
                order = int(order)
                if order < 0:
                    raise _conflict("Die gespeicherten BEG-Anmerkungen sind beschädigt.")
                found.append(
                    _StoredAnnotation(
                        page_index,
                        order,
                        _decode_stored_annotation(annotation, page_index, reader),
                    )
                )
    except HTTPException:
        raise
    except Exception as error:
        raise _invalid("Die PDF-Anmerkungen sind beschädigt.") from error
    orders = [item.order for item in found]
    if len(orders) != len(set(orders)):
        raise _conflict("Die gespeicherten BEG-Anmerkungen sind beschädigt.")
    return sorted(found, key=lambda item: item.order)


def _decode_stored_annotation(
    annotation: DictionaryObject,
    page_index: int,
    reader: PdfReader,
) -> dict:
    producer = annotation.get("/BEGProducer")
    version = annotation.get("/BEGVersion")
    payload = annotation.get("/BEGData")
    checksum = annotation.get("/BEGChecksum")
    try:
        parsed_version = int(version)
    except (TypeError, ValueError):
        parsed_version = -1
    if (
        annotation.get("/Subtype") != "/Stamp"
        or str(producer) != _PRODUCER
        or parsed_version != _FORMAT_VERSION
        or not isinstance(payload, str)
        or not isinstance(checksum, str)
    ):
        raise _conflict(
            "Die gespeicherten BEG-Anmerkungen sind inkompatibel oder beschädigt."
        )
    encoded = payload.encode("utf-8")
    if not _constant_time_equal(str(checksum), hashlib.sha256(encoded).hexdigest()[:24]):
        raise _conflict("Die gespeicherten BEG-Anmerkungen sind beschädigt.")
    try:
        value = json.loads(payload)
    except (TypeError, ValueError) as error:
        raise _conflict("Die gespeicherten BEG-Anmerkungen sind beschädigt.") from error
    normalized = _normalize_annotation(value, len(reader.pages))
    if normalized["page"] != page_index + 1:
        raise _conflict("Die gespeicherten BEG-Anmerkungen enthalten eine ungültige Seite.")
    return normalized


def _constant_time_equal(left: str, right: str) -> bool:
    return len(left) == len(right) and hashlib.sha256(left.encode()).digest() == hashlib.sha256(
        right.encode()
    ).digest()


def _remove_beg_annotations(document: Any) -> None:
    _remove_beg_annotations_from_pages(document.pages)


def _remove_beg_annotations_from_pages(pages: Iterable[DictionaryObject]) -> None:
    for page in pages:
        foreign = ArrayObject()
        for reference in _page_annotation_references(page):
            annotation = reference.get_object()
            if isinstance(annotation, DictionaryObject) and "/BEGProducer" in annotation:
                # Validation happened before mutation.
                continue
            foreign.append(reference)
        if foreign:
            page[NameObject("/Annots")] = foreign
        elif "/Annots" in page:
            del page[NameObject("/Annots")]


def _page_annotation_references(page: DictionaryObject) -> list[Any]:
    if "/Annots" not in page:
        return []
    raw = page.raw_get("/Annots")
    annotations = raw.get_object() if hasattr(raw, "get_object") else raw
    if not isinstance(annotations, (ArrayObject, list, tuple)):
        raise _invalid("Die PDF-Datei enthält ungültige Anmerkungen.")
    return list(annotations)


def _normalize_annotations(values: list[dict], reader: PdfReader) -> list[dict]:
    return _normalize_annotations_for_page_count(values, len(reader.pages))


def _normalize_annotations_for_page_count(values: list[dict], page_count: int) -> list[dict]:
    return [_normalize_annotation(value, page_count) for value in values]


def _normalize_annotation(value: Any, page_count: int) -> dict:
    if not isinstance(value, dict):
        raise _invalid("Eine PDF-Anmerkung ist ungültig.")
    kind = value.get("kind")
    page = value.get("page")
    if isinstance(page, bool) or not isinstance(page, int) or not 1 <= page <= page_count:
        raise _invalid("Eine PDF-Anmerkung verweist auf eine ungültige Seite.")
    color = _color(value.get("color"), "Anmerkungsfarbe")

    if kind == "highlight":
        _only_keys(value, {"page", "kind", "color", "rects", "viewRotation"})
        rects = value.get("rects")
        if not isinstance(rects, list) or not rects:
            raise _invalid("Ein Marker benötigt mindestens ein Rechteck.")
        return _with_view_rotation(
            value,
            {
                "page": page,
                "kind": kind,
                "color": color,
                "rects": [_rect(item, "Marker-Rechteck") for item in rects],
            },
        )

    if kind == "measure":
        _only_keys(
            value,
            {
                "page",
                "kind",
                "color",
                "ratio",
                "points",
                "labelOffsetY",
                "dimensionOffset",
                "viewRotation",
            },
        )
        if "labelOffsetY" in value and "dimensionOffset" in value:
            raise _invalid(
                "Beschriftungsabstand und Maßlinienversatz dürfen nicht gemeinsam "
                "verwendet werden."
            )
        ratio = _number(value.get("ratio"), "Maßstab")
        if not _MEASURE_MIN_RATIO <= ratio <= _MEASURE_MAX_RATIO:
            raise _invalid("Der Maßstab muss zwischen 1:0,001 und 1:1000000 liegen.")
        points = value.get("points")
        if not isinstance(points, list) or len(points) != 2:
            raise _invalid("Eine Längenmessung benötigt genau zwei Punkte.")
        normalized_points = [_point(item, "Messpunkt") for item in points]
        if normalized_points[0] == normalized_points[1]:
            raise _invalid("Die Messpunkte müssen verschieden sein.")
        normalized = {
            "page": page,
            "kind": kind,
            "color": color,
            "ratio": ratio,
            "points": normalized_points,
        }
        if "labelOffsetY" in value:
            normalized["labelOffsetY"] = _number(
                value["labelOffsetY"],
                "Beschriftungsabstand",
            )
        if "dimensionOffset" in value:
            normalized["dimensionOffset"] = _number(
                value["dimensionOffset"],
                "Maßlinienversatz",
            )
        return _with_view_rotation(value, normalized)

    if kind in _GEOMETRY_KINDS:
        _only_keys(
            value,
            {"page", "kind", "color", "strokeWidth", "points", "viewRotation"},
        )
        width = _positive_number(value.get("strokeWidth"), "Linienstärke")
        points = value.get("points")
        required = 1 if kind == "pen" else 2
        if not isinstance(points, list) or len(points) < required:
            raise _invalid("Die Geometrie-Anmerkung enthält zu wenige Punkte.")
        if kind != "pen" and len(points) != 2:
            raise _invalid("Diese Geometrie-Anmerkung benötigt genau zwei Punkte.")
        return _with_view_rotation(
            value,
            {
                "page": page,
                "kind": kind,
                "color": color,
                "strokeWidth": width,
                "points": [_point(item, "Geometriepunkt") for item in points],
            },
        )

    if kind in {"text", "callout"}:
        allowed = {
            "page",
            "kind",
            "color",
            "background",
            "box",
            "text",
            "fontSize",
            "bold",
            "italic",
            "underline",
            "viewRotation",
        }
        if kind == "callout":
            allowed.add("tip")
        _only_keys(value, allowed)
        text = value.get("text")
        if not isinstance(text, str):
            raise _invalid("Der Text einer PDF-Anmerkung ist ungültig.")
        background_value = value.get("background")
        background = (
            None
            if background_value is None
            else _color(background_value, "Hintergrundfarbe")
        )
        result = {
            "page": page,
            "kind": kind,
            "color": color,
            "background": background,
            "box": _rect(value.get("box"), "Textfeld"),
            "text": text.replace("\r\n", "\n").replace("\r", "\n"),
            "fontSize": _positive_number(value.get("fontSize"), "Schriftgröße"),
            "bold": _boolean(value.get("bold"), "Fettschrift"),
            "italic": _boolean(value.get("italic"), "Kursivschrift"),
            "underline": _boolean(value.get("underline"), "Unterstreichung"),
        }
        if kind == "callout" and value.get("tip") is not None:
            result["tip"] = _point(value["tip"], "Sprechblasenspitze")
        return _with_view_rotation(value, result)

    raise _invalid("Die Art einer PDF-Anmerkung ist ungültig.")


def _only_keys(value: dict, allowed: set[str]) -> None:
    if any(not isinstance(key, str) or key not in allowed for key in value):
        raise _invalid("Eine PDF-Anmerkung enthält unbekannte Angaben.")


def _with_view_rotation(value: dict, normalized: dict) -> dict:
    if "viewRotation" in value:
        normalized["viewRotation"] = _quarter_turn(
            value["viewRotation"],
            "Die Anmerkungsdrehung",
        )
    return normalized


def _point(value: Any, label: str) -> dict[str, float]:
    if not isinstance(value, dict) or set(value) != {"x", "y"}:
        raise _invalid(f"{label} ist ungültig.")
    return {"x": _number(value["x"], label), "y": _number(value["y"], label)}


def _rect(value: Any, label: str) -> dict[str, float]:
    if not isinstance(value, dict) or set(value) != {"x", "y", "width", "height"}:
        raise _invalid(f"{label} ist ungültig.")
    width = _positive_number(value["width"], label)
    height = _positive_number(value["height"], label)
    return {
        "x": _number(value["x"], label),
        "y": _number(value["y"], label),
        "width": width,
        "height": height,
    }


def _number(value: Any, label: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _invalid(f"{label} enthält keine gültige Zahl.")
    result = float(value)
    if not math.isfinite(result):
        raise _invalid(f"{label} enthält keine gültige Zahl.")
    return result


def _quarter_turn(value: Any, label: str) -> int:
    if type(value) is not int or value not in {0, 90, 180, 270}:
        raise _invalid(f"{label} muss 0, 90, 180 oder 270 Grad betragen.")
    return value


def _positive_number(value: Any, label: str) -> float:
    result = _number(value, label)
    if result <= 0:
        raise _invalid(f"{label} muss größer als null sein.")
    return result


def _boolean(value: Any, label: str) -> bool:
    if not isinstance(value, bool):
        raise _invalid(f"{label} ist ungültig.")
    return value


def _color(value: Any, label: str) -> str:
    if not isinstance(value, str) or not _COLOR.fullmatch(value):
        raise _invalid(f"{label} muss als #rrggbb angegeben werden.")
    return value.lower()


def _page_geometry(page: DictionaryObject) -> _PageGeometry:
    try:
        box = page.cropbox
        x0, y0, x1, y1 = map(float, (box.left, box.bottom, box.right, box.top))
        unit = float(page.get("/UserUnit", 1))
        rotation = int(page.get("/Rotate", 0) or 0) % 360
    except Exception as error:
        raise _invalid("Die Seitengröße der PDF-Datei ist ungültig.") from error
    if (
        not all(math.isfinite(value) for value in (x0, y0, x1, y1, unit))
        or x1 <= x0
        or y1 <= y0
        or unit <= 0
        or rotation not in {0, 90, 180, 270}
    ):
        raise _invalid("Die Seitengröße oder Seitendrehung der PDF-Datei ist ungültig.")
    return _geometry_for_rotation((x0, y0, x1, y1), unit, rotation)


def _geometry_for_rotation(
    crop: tuple[float, float, float, float],
    user_unit: float,
    rotation: int,
) -> _PageGeometry:
    x0, y0, x1, y1 = crop
    inverse = 1.0 / user_unit
    if rotation == 0:
        transform = (inverse, 0.0, 0.0, -inverse, x0, y1)
        width, height = (x1 - x0) * user_unit, (y1 - y0) * user_unit
    elif rotation == 90:
        transform = (0.0, inverse, inverse, 0.0, x0, y0)
        width, height = (y1 - y0) * user_unit, (x1 - x0) * user_unit
    elif rotation == 180:
        transform = (-inverse, 0.0, 0.0, inverse, x1, y0)
        width, height = (x1 - x0) * user_unit, (y1 - y0) * user_unit
    else:
        transform = (0.0, -inverse, -inverse, 0.0, x1, y1)
        width, height = (y1 - y0) * user_unit, (x1 - x0) * user_unit
    return _PageGeometry(
        crop,
        user_unit,
        rotation,
        width,
        height,
        *transform,
    )


def _annotation_geometry(
    geometry: _PageGeometry,
    annotation: dict,
) -> _PageGeometry:
    view_rotation = annotation.get("viewRotation", 0)
    if view_rotation == 0:
        return geometry
    return _geometry_for_rotation(
        geometry.crop,
        geometry.user_unit,
        (geometry.rotation - view_rotation) % 360,
    )


def _add_editable_annotations(
    writer: PdfWriter,
    annotations: list[dict],
    geometries: list[_PageGeometry],
) -> None:
    resources = _Resources("/BEGF0", "/BEGF1", "/BEGF2", "/BEGF3", "/BEGGS")
    for position, annotation in enumerate(annotations):
        page_index = annotation["page"] - 1
        geometry = _annotation_geometry(geometries[page_index], annotation)
        commands, viewport_bounds = _draw_annotation(annotation, geometry, resources)
        pdf_bounds = _pdf_bounds(geometry, viewport_bounds)
        min_x, min_y, max_x, max_y = pdf_bounds
        appearance = DecodedStreamObject()
        translated = (
            f"q 1 0 0 1 {_fmt(-min_x)} {_fmt(-min_y)} cm\n".encode("ascii")
            + commands
            + b"\nQ"
        )
        appearance.set_data(translated)
        appearance.update(
            {
                NameObject("/Type"): NameObject("/XObject"),
                NameObject("/Subtype"): NameObject("/Form"),
                NameObject("/BBox"): _array((0, 0, max_x - min_x, max_y - min_y)),
                NameObject("/Resources"): _appearance_resources(writer, resources),
                NameObject("/Group"): DictionaryObject(
                    {
                        NameObject("/S"): NameObject("/Transparency"),
                        NameObject("/I"): BooleanObject(True),
                        NameObject("/K"): BooleanObject(False),
                    }
                ),
            }
        )
        appearance_ref = writer._add_object(appearance)
        payload = _canonical_json(annotation)
        checksum = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]
        stamp = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Annot"),
                NameObject("/Subtype"): NameObject("/Stamp"),
                NameObject("/Rect"): _array(pdf_bounds),
                NameObject("/F"): NumberObject(4),
                NameObject("/Border"): _array((0, 0, 0)),
                NameObject("/Name"): NameObject("/BEGMarkup"),
                NameObject("/T"): TextStringObject("BEG Kalender"),
                NameObject("/NM"): TextStringObject(f"BEG-{checksum}-{position}"),
                NameObject("/AP"): DictionaryObject({NameObject("/N"): appearance_ref}),
                NameObject("/BEGProducer"): TextStringObject(_PRODUCER),
                NameObject("/BEGVersion"): NumberObject(_FORMAT_VERSION),
                NameObject("/BEGOrder"): NumberObject(position),
                NameObject("/BEGData"): TextStringObject(payload),
                NameObject("/BEGChecksum"): TextStringObject(checksum),
            }
        )
        writer.add_annotation(page_index, stamp)


def _flatten_annotations(
    writer: PdfWriter,
    annotations: list[dict],
    geometries: list[_PageGeometry],
) -> None:
    grouped: dict[int, list[dict]] = {}
    for annotation in annotations:
        grouped.setdefault(annotation["page"] - 1, []).append(annotation)
    for page_index, page_annotations in grouped.items():
        page = writer.pages[page_index]
        resources = _install_page_resources(writer, page)
        chunks = [
            _draw_annotation(
                annotation,
                _annotation_geometry(geometries[page_index], annotation),
                resources,
            )[0]
            for annotation in page_annotations
        ]
        stream = DecodedStreamObject()
        stream.set_data(b"q\n" + b"\n".join(chunks) + b"\nQ")
        stream_ref = writer._add_object(stream)
        _append_page_content(page, stream_ref)


def _draw_annotation(
    annotation: dict,
    geometry: _PageGeometry,
    resources: _Resources,
) -> tuple[bytes, tuple[float, float, float, float]]:
    kind = annotation["kind"]
    color = _rgb(annotation["color"])
    commands: list[str] = ["q"]
    bounds: list[_Point] = []
    margin = 1.0

    if kind == "highlight":
        commands.extend([f"/{resources.highlight[1:]} gs", f"{color} rg"])
        for rect in annotation["rects"]:
            corners = _rect_corners(rect)
            bounds.extend(corners)
            commands.extend(_closed_path(corners, geometry))
            commands.append("f")
    elif kind == "measure":
        measure_commands, measure_bounds = _measure_commands(annotation, geometry, resources, color)
        commands.extend(measure_commands)
        bounds.extend(measure_bounds)
    elif kind in _GEOMETRY_KINDS:
        width = annotation["strokeWidth"]
        points = [_Point(point["x"], point["y"]) for point in annotation["points"]]
        commands.extend([f"{color} RG", f"{_fmt(width / geometry.user_unit)} w", "1 J", "1 j"])
        margin = max(margin, width / 2 + 1)
        if kind in {"line", "arrow", "pen"}:
            bounds.extend(points)
            commands.extend(_open_path(points, geometry))
            commands.append("S")
            if kind == "arrow":
                head = _arrow_head(points[0], points[-1], width)
                bounds.extend(head)
                commands.extend(_open_path([points[-1], head[0]], geometry))
                commands.extend(_open_path([points[-1], head[1]], geometry))
                commands.append("S")
        elif kind == "rectangle":
            corners = _opposite_corners(points[0], points[1])
            bounds.extend(corners)
            commands.extend(_closed_path(corners, geometry))
            commands.append("S")
        else:
            ellipse_points, ellipse_commands = _ellipse(points[0], points[1], geometry)
            bounds.extend(ellipse_points)
            commands.extend(ellipse_commands)
            commands.append("S")
    else:
        box = annotation["box"]
        corners = _rect_corners(box)
        bounds.extend(corners)
        if annotation["background"] is not None:
            commands.append(f"{_rgb(annotation['background'])} rg")
            commands.extend(_closed_path(corners, geometry))
            commands.append("f")
        if kind == "callout":
            commands.extend([f"{color} RG", f"{_fmt(1.5 / geometry.user_unit)} w", "1 J", "1 j"])
            commands.extend(_closed_path(corners, geometry))
            commands.append("S")
            tip_value = annotation.get("tip")
            if tip_value is not None:
                tip = _Point(tip_value["x"], tip_value["y"])
                start = _nearest_box_edge(box, tip)
                head = _arrow_head(start, tip, 1.5)
                bounds.extend([tip, *head])
                commands.extend(_open_path([start, tip], geometry))
                commands.extend(_open_path([tip, head[0]], geometry))
                commands.extend(_open_path([tip, head[1]], geometry))
                commands.append("S")
                margin = 2.0
        commands.extend(_text_commands(annotation, geometry, resources, color))

    commands.append("Q")
    if not bounds:
        bounds = [_Point(0, 0), _Point(1, 1)]
    return "\n".join(commands).encode("ascii"), _bounds(bounds, margin)


def _measure_commands(
    annotation: dict,
    geometry: _PageGeometry,
    resources: _Resources,
    color: str,
) -> tuple[list[str], list[_Point]]:
    first = _Point(annotation["points"][0]["x"], annotation["points"][0]["y"])
    second = _Point(annotation["points"][1]["x"], annotation["points"][1]["y"])
    layout = _measure_layout(annotation, geometry)
    left, top, width, height = layout.box
    box_corners = _rect_corners({"x": left, "y": top, "width": width, "height": height})
    origin = geometry.point(left + _MEASURE_HORIZONTAL_PADDING, top + height / 2 + 4)
    encoded = layout.label.encode("ascii")
    if "dimensionOffset" in annotation:
        commands = [f"{color} RG", "1 J", "1 j"]
        if layout.extensions:
            commands.append(f"{_fmt(0.45 / geometry.user_unit)} w")
            for extension in layout.extensions:
                commands.extend(_open_path(extension, geometry))
            commands.append("S")
        commands.append(f"{_fmt(0.65 / geometry.user_unit)} w")
    else:
        commands = [
            f"{color} RG",
            f"{_fmt(1.1 / geometry.user_unit)} w",
            "1 J",
            "1 j",
        ]
    commands.extend(_open_path(layout.line, geometry))
    for tick in layout.ticks:
        commands.extend(_open_path(tick, geometry))
    commands.extend(
        [
            "S",
            "1 1 1 rg",
            *_closed_path(box_corners, geometry),
            "f",
            f"{color} rg",
            "BT",
            f"/{resources.bold[1:]} {_fmt(_MEASURE_FONT_SIZE)} Tf",
            (
                f"{_fmt(geometry.ia)} {_fmt(geometry.ib)} "
                f"{_fmt(-geometry.ic)} {_fmt(-geometry.id)} "
                f"{_fmt(origin.x)} {_fmt(origin.y)} Tm"
            ),
            f"<{encoded.hex().upper()}> Tj",
            "ET",
        ]
    )
    bounds = [first, second, *layout.line, *box_corners]
    for extension in layout.extensions:
        bounds.extend(extension)
    for tick in layout.ticks:
        bounds.extend(tick)
    return commands, bounds


def _measure_layout(annotation: dict, geometry: _PageGeometry) -> _MeasureLayout:
    first = _Point(annotation["points"][0]["x"], annotation["points"][0]["y"])
    second = _Point(annotation["points"][1]["x"], annotation["points"][1]["y"])
    dx, dy = second.x - first.x, second.y - first.y
    length = math.hypot(dx, dy)
    decimeters_value = length * 25.4 * annotation["ratio"] / 7200
    if not math.isfinite(length) or not math.isfinite(decimeters_value):
        raise _invalid("Die Längenmessung ist zu groß.")
    decimeters = math.floor(decimeters_value + 0.5)
    meters, remainder = divmod(decimeters, 10)
    label = f"{meters},{remainder} m"
    digits = sum(char.isdigit() for char in label)
    text_width = _MEASURE_FONT_SIZE * (0.556 * digits + 0.278 * 2 + 0.889)
    box_width = text_width + 2 * _MEASURE_HORIZONTAL_PADDING
    if (
        box_width + 2 > geometry.viewport_width
        or _MEASURE_BOX_HEIGHT + 2 > geometry.viewport_height
    ):
        raise _invalid("Die Beschriftung der Längenmessung passt nicht auf die PDF-Seite.")

    unit_x, unit_y = dx / length, dy / length
    extensions: tuple[tuple[_Point, _Point], ...] = ()
    if "dimensionOffset" in annotation:
        normal_x, normal_y = -unit_y, unit_x
        offset = _clamped_dimension_offset(
            first,
            second,
            normal_x,
            normal_y,
            annotation["dimensionOffset"],
            geometry.viewport_width,
            geometry.viewport_height,
        )
        line = (
            _Point(first.x + normal_x * offset, first.y + normal_y * offset),
            _Point(second.x + normal_x * offset, second.y + normal_y * offset),
        )
        if offset != 0:
            extensions = ((first, line[0]), (second, line[1]))
        tick_x = (unit_x + unit_y) / math.sqrt(2) * 4
        tick_y = (unit_y - unit_x) / math.sqrt(2) * 4
    else:
        line = (first, second)
        tick_x, tick_y = -unit_y * 4, unit_x * 4

    center_x = (line[0].x + line[1].x) / 2
    center_y = (line[0].y + line[1].y) / 2
    if "dimensionOffset" not in annotation:
        center_y += annotation.get("labelOffsetY", 0)
        if length < box_width + 14:
            if abs(dy) > abs(dx):
                offset = box_width / 2 + 7
                center_x += (
                    -offset
                    if center_x + box_width + 8 > geometry.viewport_width
                    else offset
                )
            elif "labelOffsetY" not in annotation:
                center_y += 14 if center_y < 22 else -14

    center_x = _clamp_box_center(
        center_x,
        box_width / 2 + 1,
        geometry.viewport_width - box_width / 2 - 1,
    )
    center_y = _clamp_box_center(
        center_y,
        _MEASURE_BOX_HEIGHT / 2 + 1,
        geometry.viewport_height - _MEASURE_BOX_HEIGHT / 2 - 1,
    )
    box = (
        center_x - box_width / 2,
        center_y - _MEASURE_BOX_HEIGHT / 2,
        box_width,
        _MEASURE_BOX_HEIGHT,
    )

    ticks = (
        (
            _Point(line[0].x - tick_x, line[0].y - tick_y),
            _Point(line[0].x + tick_x, line[0].y + tick_y),
        ),
        (
            _Point(line[1].x - tick_x, line[1].y - tick_y),
            _Point(line[1].x + tick_x, line[1].y + tick_y),
        ),
    )
    return _MeasureLayout(label, text_width, box, line, extensions, ticks)


def _clamped_dimension_offset(
    first: _Point,
    second: _Point,
    normal_x: float,
    normal_y: float,
    requested_offset: float,
    viewport_width: float,
    viewport_height: float,
) -> float:
    points = (first, second)
    if any(
        not 0 <= point.x <= viewport_width or not 0 <= point.y <= viewport_height
        for point in points
    ):
        raise _invalid(
            "Die Messpunkte für den Maßlinienversatz müssen innerhalb der PDF-Seite liegen."
        )

    factor = 1.0
    shift_x, shift_y = normal_x * requested_offset, normal_y * requested_offset
    for point in points:
        for position, shift, limit in (
            (point.x, shift_x, viewport_width),
            (point.y, shift_y, viewport_height),
        ):
            if shift > 0:
                factor = min(factor, (limit - position) / shift)
            elif shift < 0:
                factor = min(factor, -position / shift)
    actual_offset = requested_offset * min(max(factor, 0.0), 1.0)
    for _ in range(8):
        shifted = (
            _Point(first.x + normal_x * actual_offset, first.y + normal_y * actual_offset),
            _Point(second.x + normal_x * actual_offset, second.y + normal_y * actual_offset),
        )
        if all(
            0 <= point.x <= viewport_width and 0 <= point.y <= viewport_height
            for point in shifted
        ):
            return actual_offset
        actual_offset = math.nextafter(actual_offset, 0.0)
    return actual_offset


def _clamp_box_center(value: float, lower: float, upper: float) -> float:
    if lower > upper:
        return (lower + upper) / 2
    return min(max(value, lower), upper)


def _text_commands(
    annotation: dict,
    geometry: _PageGeometry,
    resources: _Resources,
    color: str,
) -> list[str]:
    box = annotation["box"]
    x0 = box["x"] + 4
    y0 = box["y"] + 4 + annotation["fontSize"]
    size = annotation["fontSize"]
    line_height = 1.25 * size
    font = resources.font(annotation["bold"], annotation["italic"])
    base_font = _FONT_NAMES[(annotation["bold"], annotation["italic"])]
    clip = _rect_corners(box)
    result = ["q", *_closed_path(clip, geometry), "W", "n", f"{color} rg"]
    for line_index, line in enumerate(annotation["text"].split("\n")):
        try:
            encoded = line.encode("cp1252")
        except UnicodeEncodeError as error:
            raise _invalid(
                f"Das Zeichen „{line[error.start]}“ kann in der PDF-Schrift nicht dargestellt "
                "werden. Bitte ersetzen und erneut speichern."
            ) from error
        baseline_y = y0 + line_index * line_height
        origin = geometry.point(x0, baseline_y)
        result.extend(
            [
                "BT",
                f"/{font[1:]} {_fmt(size)} Tf",
                (
                    f"{_fmt(geometry.ia)} {_fmt(geometry.ib)} "
                    f"{_fmt(-geometry.ic)} {_fmt(-geometry.id)} "
                    f"{_fmt(origin.x)} {_fmt(origin.y)} Tm"
                ),
                f"<{encoded.hex().upper()}> Tj",
                "ET",
            ]
        )
        if annotation["underline"]:
            text_width = pdfmetrics.stringWidth(line, base_font, size)
            end_x = min(box["x"] + box["width"] - 4, x0 + text_width)
            if end_x > x0:
                result.extend(
                    [
                        f"{color} RG",
                        f"{_fmt(max(0.65, size * 0.055) / geometry.user_unit)} w",
                        *_open_path(
                            [_Point(x0, baseline_y + 1), _Point(end_x, baseline_y + 1)],
                            geometry,
                        ),
                        "S",
                    ]
                )
    result.append("Q")
    return result


def _appearance_resources(writer: PdfWriter, names: _Resources) -> DictionaryObject:
    fonts = DictionaryObject()
    for resource_name, base_font in zip(
        (names.regular, names.bold, names.italic, names.bold_italic),
        ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"),
        strict=True,
    ):
        fonts[NameObject(resource_name)] = writer._add_object(_font(base_font))
    state = writer._add_object(_highlight_state())
    return DictionaryObject(
        {
            NameObject("/Font"): fonts,
            NameObject("/ExtGState"): DictionaryObject({NameObject(names.highlight): state}),
        }
    )


def _install_page_resources(writer: PdfWriter, page: DictionaryObject) -> _Resources:
    current = page.get("/Resources")
    current = current.get_object() if hasattr(current, "get_object") else current
    resources = DictionaryObject(dict(current or {}))
    current_fonts = resources.get("/Font")
    current_fonts = (
        current_fonts.get_object() if hasattr(current_fonts, "get_object") else current_fonts
    )
    fonts = DictionaryObject(dict(current_fonts or {}))
    chosen_fonts: list[str] = []
    for preferred, base_font in zip(
        ("/BEGF0", "/BEGF1", "/BEGF2", "/BEGF3"),
        ("Helvetica", "Helvetica-Bold", "Helvetica-Oblique", "Helvetica-BoldOblique"),
        strict=True,
    ):
        name = _unused_name(fonts, preferred)
        fonts[NameObject(name)] = writer._add_object(_font(base_font))
        chosen_fonts.append(name)
    resources[NameObject("/Font")] = fonts

    current_states = resources.get("/ExtGState")
    current_states = (
        current_states.get_object() if hasattr(current_states, "get_object") else current_states
    )
    states = DictionaryObject(dict(current_states or {}))
    state_name = _unused_name(states, "/BEGGS")
    states[NameObject(state_name)] = writer._add_object(_highlight_state())
    resources[NameObject("/ExtGState")] = states
    page[NameObject("/Resources")] = resources
    return _Resources(*chosen_fonts, state_name)


def _font(base_font: str) -> DictionaryObject:
    return DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject(f"/{base_font}"),
            NameObject("/Encoding"): NameObject("/WinAnsiEncoding"),
        }
    )


def _highlight_state() -> DictionaryObject:
    return DictionaryObject(
        {
            NameObject("/Type"): NameObject("/ExtGState"),
            NameObject("/ca"): FloatObject(0.53),
            NameObject("/CA"): FloatObject(0.53),
            NameObject("/BM"): NameObject("/Multiply"),
        }
    )


def _unused_name(resources: DictionaryObject, preferred: str) -> str:
    if preferred not in resources:
        return preferred
    number = 1
    while f"{preferred}_{number}" in resources:
        number += 1
    return f"{preferred}_{number}"


def _append_page_content(page: DictionaryObject, stream_reference: Any) -> None:
    if "/Contents" not in page:
        page[NameObject("/Contents")] = stream_reference
        return
    raw = page.raw_get("/Contents")
    value = raw.get_object() if hasattr(raw, "get_object") else raw
    if isinstance(value, ArrayObject):
        page[NameObject("/Contents")] = ArrayObject([*value, stream_reference])
    else:
        page[NameObject("/Contents")] = ArrayObject([raw, stream_reference])


def _embed_measurement_widgets(
    writer: PdfWriter,
    page: DictionaryObject,
    widgets: list[DictionaryObject],
) -> None:
    # Page resources can be shared by multiple sheets. Keep each sheet's
    # appearances local and retain the original form XObjects (fonts included).
    resources = DictionaryObject(page["/Resources"]) if "/Resources" in page else DictionaryObject()
    objects = (
        DictionaryObject(resources["/XObject"]) if "/XObject" in resources else DictionaryObject()
    )
    resources[NameObject("/XObject")] = objects
    page[NameObject("/Resources")] = resources

    def stream(data: bytes) -> IndirectObject:
        obj = DecodedStreamObject()
        obj.set_data(data)
        return writer._add_object(obj)

    # Office sheets leave a translation active at the end of /Contents.
    # Widgets are positioned in the original page coordinate system.
    if "/Contents" in page:
        original = page.raw_get("/Contents")
        parts = page["/Contents"] if isinstance(page["/Contents"], ArrayObject) else [original]
        page[NameObject("/Contents")] = ArrayObject([stream(b"q\n"), *parts, stream(b"\nQ\n")])

    commands = []
    for widget in widgets:
        key = _unused_name(objects, "/BEGField")
        objects[NameObject(key)] = widget["/AP"].raw_get("/N")
        x, y = widget["/Rect"][:2]
        commands.append(f"q 1 0 0 1 {_fmt(x)} {_fmt(y)} cm {key} Do Q\n")
    _append_page_content(page, stream("".join(commands).encode("ascii")))


def _prepare_fixed_copy(writer: PdfWriter) -> None:
    root = writer.root_object
    try:
        form = root["/AcroForm"] if "/AcroForm" in root else None
        remaining = measurement_widgets(writer, form) if form is not None else set()
        has_widgets = bool(remaining)
        for page in writer.pages:
            links = ArrayObject()
            widgets = []
            for ref in _page_annotation_references(page):
                annotation = ref.get_object()
                if annotation.get("/Subtype") == "/Link":
                    links.append(ref)
                elif (
                    isinstance(ref, IndirectObject)
                    and ref in remaining
                    and annotation.get("/P") == page.indirect_reference
                ):
                    remaining.remove(ref)
                    widgets.append(annotation)
                else:
                    raise ValueError("Foreign or orphan annotation")
            if widgets:
                _embed_measurement_widgets(writer, page, widgets)
                if links:
                    page[NameObject("/Annots")] = links
                else:
                    del page[NameObject("/Annots")]
        if remaining:
            raise ValueError("Missing widget on page")
        if has_widgets:
            del root[NameObject("/AcroForm")]
            # Group parents and child widgets can keep each other alive even
            # after both the page and the catalog have stopped referencing them.
            _discard_unreachable_objects(writer, set())
    except Exception as error:
        raise _conflict(
            "Eine feste PDF-Kopie ist nicht möglich. Die PDF enthält fremde Anmerkungen "
            "oder Formularfelder, die nicht sicher eingebettet werden können."
        ) from error


def _is_signed(reader: PdfReader) -> bool:
    try:
        root = reader.trailer["/Root"].get_object()
        if root.get("/Perms") is not None:
            return True
        form = root.get("/AcroForm")
        if form is not None:
            form = form.get_object() if hasattr(form, "get_object") else form
            fields = form.get("/Fields", []) if isinstance(form, DictionaryObject) else []
            fields = fields.get_object() if hasattr(fields, "get_object") else fields
            if any(_field_is_signed(field, set()) for field in fields):
                return True
        for page in reader.pages:
            for reference in _page_annotation_references(page):
                annotation = reference.get_object()
                if not isinstance(annotation, DictionaryObject):
                    continue
                if annotation.get("/Subtype") != "/Widget":
                    continue
                if _field_is_signed(reference, set()):
                    return True
                parent = annotation.get("/Parent")
                if parent is not None and _field_is_signed(parent, set()):
                    return True
        return False
    except Exception as error:
        raise _invalid("Der Signaturstatus der PDF-Datei konnte nicht geprüft werden.") from error


def _field_is_signed(reference: Any, visited: set[tuple[int, int]]) -> bool:
    marker = None
    if hasattr(reference, "idnum"):
        marker = (reference.idnum, reference.generation)
        if marker in visited:
            return False
        visited.add(marker)
    field = reference.get_object() if hasattr(reference, "get_object") else reference
    if not isinstance(field, DictionaryObject):
        return False
    value = field.get("/V")
    if value is not None:
        value = value.get_object() if hasattr(value, "get_object") else value
        if isinstance(value, DictionaryObject) and (
            value.get("/Type") == "/Sig" or "/ByteRange" in value or "/Contents" in value
        ):
            return True
    children = field.get("/Kids", [])
    children = children.get_object() if hasattr(children, "get_object") else children
    return any(_field_is_signed(child, visited) for child in children)


def _rect_corners(rect: dict) -> list[_Point]:
    x, y = rect["x"], rect["y"]
    right, bottom = x + rect["width"], y + rect["height"]
    return [_Point(x, y), _Point(right, y), _Point(right, bottom), _Point(x, bottom)]


def _opposite_corners(first: _Point, second: _Point) -> list[_Point]:
    return [first, _Point(second.x, first.y), second, _Point(first.x, second.y)]


def _open_path(points: Iterable[_Point], geometry: _PageGeometry) -> list[str]:
    converted = [geometry.point(point.x, point.y) for point in points]
    if not converted:
        return []
    result = [f"{_fmt(converted[0].x)} {_fmt(converted[0].y)} m"]
    result.extend(f"{_fmt(point.x)} {_fmt(point.y)} l" for point in converted[1:])
    if len(converted) == 1:
        result.append(f"{_fmt(converted[0].x)} {_fmt(converted[0].y)} l")
    return result


def _closed_path(points: Iterable[_Point], geometry: _PageGeometry) -> list[str]:
    return [*_open_path(points, geometry), "h"]


def _ellipse(
    first: _Point,
    second: _Point,
    geometry: _PageGeometry,
) -> tuple[list[_Point], list[str]]:
    left, right = sorted((first.x, second.x))
    top, bottom = sorted((first.y, second.y))
    cx, cy = (left + right) / 2, (top + bottom) / 2
    rx, ry = (right - left) / 2, (bottom - top) / 2
    k = 0.5522847498307936
    points = [
        _Point(cx + rx, cy),
        _Point(cx + rx, cy + k * ry),
        _Point(cx + k * rx, cy + ry),
        _Point(cx, cy + ry),
        _Point(cx - k * rx, cy + ry),
        _Point(cx - rx, cy + k * ry),
        _Point(cx - rx, cy),
        _Point(cx - rx, cy - k * ry),
        _Point(cx - k * rx, cy - ry),
        _Point(cx, cy - ry),
        _Point(cx + k * rx, cy - ry),
        _Point(cx + rx, cy - k * ry),
    ]
    points.append(points[0])
    pdf = [geometry.point(point.x, point.y) for point in points]
    commands = [f"{_fmt(pdf[0].x)} {_fmt(pdf[0].y)} m"]
    for index in (1, 4, 7, 10):
        c1, c2, end = pdf[index : index + 3]
        commands.append(
            f"{_fmt(c1.x)} {_fmt(c1.y)} {_fmt(c2.x)} {_fmt(c2.y)} "
            f"{_fmt(end.x)} {_fmt(end.y)} c"
        )
    commands.append("h")
    return [_Point(left, top), _Point(right, bottom)], commands


def _arrow_head(start: _Point, end: _Point, width: float) -> list[_Point]:
    angle = math.atan2(start.y - end.y, start.x - end.x)
    length = 6 + width * 2
    return [
        _Point(end.x + length * math.cos(angle + delta), end.y + length * math.sin(angle + delta))
        for delta in (-0.46, 0.46)
    ]


def _nearest_box_edge(box: dict, tip: _Point) -> _Point:
    left, top = box["x"], box["y"]
    right, bottom = left + box["width"], top + box["height"]
    x = min(max(tip.x, left), right)
    y = min(max(tip.y, top), bottom)
    if left < tip.x < right and top < tip.y < bottom:
        distances = ((tip.x - left, left, tip.y), (right - tip.x, right, tip.y))
        vertical = ((tip.y - top, tip.x, top), (bottom - tip.y, tip.x, bottom))
        _, x, y = min((*distances, *vertical), key=lambda item: item[0])
    return _Point(x, y)


def _bounds(points: Iterable[_Point], margin: float) -> tuple[float, float, float, float]:
    values = list(points)
    return (
        min(point.x for point in values) - margin,
        min(point.y for point in values) - margin,
        max(point.x for point in values) + margin,
        max(point.y for point in values) + margin,
    )


def _pdf_bounds(
    geometry: _PageGeometry,
    viewport_bounds: tuple[float, float, float, float],
) -> tuple[float, float, float, float]:
    left, top, right, bottom = viewport_bounds
    converted = [
        geometry.point(x, y)
        for x, y in ((left, top), (right, top), (right, bottom), (left, bottom))
    ]
    min_x, max_x = min(point.x for point in converted), max(point.x for point in converted)
    min_y, max_y = min(point.y for point in converted), max(point.y for point in converted)
    if max_x - min_x < 0.01:
        max_x = min_x + 0.01
    if max_y - min_y < 0.01:
        max_y = min_y + 0.01
    return min_x, min_y, max_x, max_y


def _rgb(value: str) -> str:
    return " ".join(_fmt(int(value[index : index + 2], 16) / 255) for index in (1, 3, 5))


def _array(values: Iterable[float]) -> ArrayObject:
    return ArrayObject([FloatObject(float(value)) for value in values])


def _fmt(value: float) -> str:
    if abs(value) < 0.0000005:
        return "0"
    return f"{value:.6f}".rstrip("0").rstrip(".")


def _canonical_json(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _invalid(message: str) -> HTTPException:
    return HTTPException(422, message)


def _conflict(message: str) -> HTTPException:
    return HTTPException(409, message)
