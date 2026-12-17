import json
import logging
from hashlib import sha256
from pathlib import Path
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse, Response
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.api.dependencies import require_business_page, require_office_page, require_roles
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.user import User
from app.schemas.extra_work import (
    ExtraWorkTicketCreate,
    ExtraWorkTicketDocumentRead,
    ExtraWorkTicketDocumentUpdate,
    ExtraWorkTicketInvoicedUpdate,
    ExtraWorkTicketManualStatusUpdate,
    ExtraWorkTicketPhotoRead,
    ExtraWorkTicketPhotoSelectionUpdate,
    ExtraWorkTicketRead,
    ExtraWorkTicketLabelRead,
    ExtraWorkTicketLabelUpdate,
)
from app.schemas.measurement import (
    MeasurementGroupCreate,
    MeasurementGroupRead,
    MeasurementBaseRead,
    MeasurementBaseUpdate,
    MeasurementEntryCreate,
    MeasurementEntryRead,
    MeasurementImportResponse,
    MeasurementItemRead,
    MeasurementItemUpdate,
    MeasurementAreaRowRead,
    MeasurementWorkerOptionRead,
    MeasurementBatchManualStatusUpdate,
    MeasurementBatchInvoicedUpdate,
    MeasurementBatchLabelRead,
    MeasurementBatchLabelUpdate,
    MeasurementStatusRollback,
    MeasurementAreaRename,
    MeasurementTimeAnalysisRead,
    MeasurementTimesheetRead,
    MobileMeasurementBatchRead,
    MobileMeasurementBatchPhotoRead,
    MobileMeasurementFreeItemCreate,
    MobileMeasurementItemRead,
    OfficeMeasurementBatchCreate,
    OfficeMeasurementAreaRowCreate,
)
from app.schemas.photo import PhotoCaptionUpdate
from app.schemas.person import PersonRead
from app.schemas.project_folder import (
    ProjectDocumentMove,
    ProjectDocumentRename,
    ProjectFolderDocumentItem,
    ProjectFolderDocumentList,
    ProjectFolderFileCount,
    ProjectFolderRead,
    ProjectFolderVisibilityUpdate,
    ProjectPdfAppendUpdate,
    ProjectPdfMutationResult,
    ProjectPdfRestore,
    ProjectPdfUpdate,
    ProjectPdfVersion,
    ProjectSubfolderCreate,
)
from app.schemas.site import (
    SiteCreate,
    SiteGeocodeSearchResult,
    SiteMapResponse,
    SiteRead,
    SiteRemovePlan,
    SiteSummary,
    SiteRemoveResponse,
    SiteUpdate,
)
from app.services.document_thumbnail_service import (
    DocumentThumbnailService,
    PdfThumbnailUnavailableError,
    THUMBNAIL_MEDIA_TYPE,
    is_pdf_document,
)
from app.services.project_folder_count_cache import cache_key, cached_counts, read_and_refresh, invalidate_site_counts
from app.services.extra_work_service import ExtraWorkService
from app.services.measurement_group_service import MeasurementGroupService
from app.services.document_photo_optimizer import create_document_photo_thumbnail, OPTIMIZED_PHOTO_CONTENT_TYPE
from app.services.extra_work_archive_service import (
    archive_completed_extra_work_ticket_after_response,
)
from app.services.extra_work_pdf_service import ExtraWorkPdfService
from app.services.geo_service import GeocodingUnavailableError, search_geocoding_candidates
from app.services.measurement_pdf_service import MeasurementPdfService
from app.services.measurement_service import MeasurementService
from app.services.measurement_archive_service import archive_completed_measurement_after_response
from app.services.photo_filename import (
    PHOTO_UPLOAD_FOLDER_KEY,
    build_photo_filename,
    is_supported_photo_upload,
    photo_extension_from_upload,
    user_photo_name,
)
from app.services.project_folder_service import ProjectFolderService, role_can_access_project_folder
from app.services.project_folder_template import CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION, standard_child_keys_by_name
from app.services.project_photo_pdf_service import ProjectPhotoPdfService
from app.services.project_manager_service import ProjectManagerService
from app.services.project_pdf_editor import render_pdf, render_pdf_with_attachments, split_pdf
from app.services.project_storage_service import ProjectStorageService
from app.services.site_service import SiteService
from app.services.site_note_service import SiteNoteService
from app.schemas.site_note import SiteNotesRead, SiteInternalNoteUpdate, SiteNoteBlockRead, SiteNoteBlockUpdate

router = APIRouter(prefix="/sites", tags=["sites"])
logger = logging.getLogger(__name__)

CAN_READ = require_business_page(
    "sites",
    "calendar",
    "map",
    "customers",
    "payroll",
)
CAN_FOLDER_READ = require_office_page(
    "sites",
    roles=(UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.OFFICE, UserRole.MONTEUR),
)
CAN_WRITE = require_business_page("sites", "calendar")
CAN_SITES_WRITE = require_business_page("sites")
CAN_ADMIN = require_roles(UserRole.ADMIN)

SAFE_INLINE_CONTENT_TYPES = {
    "application/pdf",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
}
PDF_APPEND_MAX_FILES = 20
PDF_APPEND_MAX_TOTAL_BYTES = 100 * 1024 * 1024
PDF_APPEND_MAX_METADATA_BYTES = 10 * 1024 * 1024
PDF_APPEND_CONTENT_TYPES = {
    "",
    "application/octet-stream",
    "application/pdf",
    "application/x-pdf",
}
TIMESHEET_DOCUMENTATION_FOLDER_KEY = "dokumentation"
TIMESHEET_NESTED_FOLDER_KEY = "zeitenlisten"


@router.get("", response_model=list[SiteRead])
def list_sites(
    include_closed: bool = False,
    _user=Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[SiteRead]:
    sites = SiteService(db).list_sites(include_closed=include_closed)
    return [SiteRead.model_validate(site) for site in sites]


@router.get("/summary", response_model=list[SiteSummary])
def list_site_summaries(
    include_closed: bool = False,
    _user=Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[SiteSummary]:
    sites = SiteService(db).list_site_summaries(include_closed=include_closed)
    return [SiteSummary.model_validate(site) for site in sites]


@router.get("/project-managers", response_model=list[PersonRead])
def list_project_manager_people(
    _user=Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> list[PersonRead]:
    return [
        PersonRead.model_validate(person)
        for person in ProjectManagerService(db).list_active_project_managers()
    ]


@router.get("/map", response_model=SiteMapResponse)
def site_map(
    _user=Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> SiteMapResponse:
    return SiteService(db).site_map()


@router.get("/geocode/search", response_model=list[SiteGeocodeSearchResult])
def search_site_geocode(
    q: str = Query(..., min_length=3, max_length=200),
    limit: int = Query(default=5, ge=1, le=5),
    _user=Depends(CAN_READ),
) -> list[SiteGeocodeSearchResult]:
    try:
        candidates = search_geocoding_candidates(q, limit=limit)
    except GeocodingUnavailableError as error:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(error)) from error
    return [
        SiteGeocodeSearchResult(
            label=candidate.label,
            postal_code=candidate.postal_code,
            city=candidate.city,
            street=candidate.street,
            house_number=candidate.house_number,
            latitude=candidate.latitude,
            longitude=candidate.longitude,
            confidence=candidate.confidence,
            source=candidate.source,
        )
        for candidate in candidates
    ]


@router.get("/{site_id}", response_model=SiteRead)
def get_site(
    site_id: int,
    _user=Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).get_site(site_id)
    return SiteRead.model_validate(site)


@router.get("/{site_id}/project-folders", response_model=list[ProjectFolderRead])
def list_project_folders(
    site_id: int,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> list[ProjectFolderRead]:
    folders = ProjectFolderService(db).get_visible_project_folders_for_site(site_id, current_user)
    counts = cached_counts(db, site_id, folders)
    return [
        ProjectFolderRead.model_validate(folder).model_copy(update={
            "file_count": counts.get(cache_key(site_id, folder)),
            "visible_for_monteurs": role_can_access_project_folder(UserRole.MONTEUR, folder),
        })
        for folder in folders
    ]


@router.patch("/{site_id}/project-folders/{folder_key}/visibility", response_model=ProjectFolderRead)
def update_project_folder_visibility(
    site_id: int,
    folder_key: str,
    payload: ProjectFolderVisibilityUpdate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectFolderRead:
    folder = ProjectFolderService(db).update_monteur_visibility(
        site_id, folder_key, payload.visible_for_monteurs, current_user
    )
    return ProjectFolderRead.model_validate(folder).model_copy(update={
        "visible_for_monteurs": role_can_access_project_folder(UserRole.MONTEUR, folder),
    })


@router.get("/{site_id}/project-photos/photo-appendix")
def get_project_photo_appendix(
    site_id: int,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> Response:
    content, filename = ProjectPhotoPdfService(db).build_site_photo_appendix(
        site_id=site_id,
        current_user=current_user,
    )
    return Response(
        content=content,
        media_type="application/pdf",
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{quote(filename, safe='')}"},
    )


@router.get("/{site_id}/documents/folders/{folder_key}/file-count", response_model=ProjectFolderFileCount)
def get_project_folder_file_count(
    site_id: int,
    folder_key: str,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> ProjectFolderFileCount:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    return ProjectFolderFileCount(**read_and_refresh(db, site_id, folder, background_tasks))


@router.get(
    "/{site_id}/documents/folders/{folder_key}/children",
    response_model=ProjectFolderDocumentList,
)
def list_project_folder_documents(
    site_id: int,
    folder_key: str,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> ProjectFolderDocumentList:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    items = ProjectStorageService().list_folder_children(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
    )
    if folder.folder_key == "aufmass":
        version = getattr(getattr(folder, "site", None), "project_folder_structure_version", None)
        keys = standard_child_keys_by_name(version, folder.folder_key)
        items = [
            {**item, "standard_folder_key": keys.get(item["name"])} if item.get("is_folder") else item
            for item in items
        ]
    if folder.folder_key == PHOTO_UPLOAD_FOLDER_KEY:
        items = ProjectFolderService(db).add_document_captions(
            site_id=site_id,
            folder_key=folder.folder_key,
            items=items,
        )
    return ProjectFolderDocumentList(
        folder_key=folder.folder_key,
        folder_name=folder.name,
        items=items,
    )


@router.get(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/children",
    response_model=ProjectFolderDocumentList,
)
def list_project_folder_item_children(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> ProjectFolderDocumentList:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    items = ProjectStorageService().list_folder_item_children(
        drive_id=folder.external_drive_id,
        root_folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    if folder.folder_key == PHOTO_UPLOAD_FOLDER_KEY:
        items = ProjectFolderService(db).add_document_captions(
            site_id=site_id,
            folder_key=folder.folder_key,
            items=items,
        )
    return ProjectFolderDocumentList(
        folder_key=folder.folder_key,
        folder_name=folder.name,
        items=items,
    )


@router.post(
    "/{site_id}/documents/folders/{folder_key}/subfolders",
    response_model=ProjectFolderDocumentItem,
    status_code=status.HTTP_201_CREATED,
)
def create_project_subfolder(
    site_id: int,
    folder_key: str,
    payload: ProjectSubfolderCreate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectFolderDocumentItem:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    created = ProjectStorageService().create_subfolder(
        drive_id=folder.external_drive_id,
        root_folder_item_id=folder.external_item_id,
        parent_item_id=payload.parent_item_id,
        name=payload.name,
    )
    return ProjectFolderDocumentItem.model_validate(created)


@router.patch(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/name",
    response_model=ProjectFolderDocumentItem,
)
def rename_project_folder_document(
    site_id: int,
    folder_key: str,
    item_id: str,
    payload: ProjectDocumentRename,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectFolderDocumentItem:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    renamed = ProjectStorageService().rename_file_from_folder(
        drive_id=folder.external_drive_id, folder_item_id=folder.external_item_id,
        item_id=item_id, name=payload.name,
    )
    return ProjectFolderDocumentItem.model_validate(renamed)


@router.patch(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/move",
    response_model=ProjectFolderDocumentItem,
)
def move_project_folder_document(
    site_id: int, folder_key: str, item_id: str, payload: ProjectDocumentMove,
    current_user: User = Depends(CAN_SITES_WRITE), db: Session = Depends(get_db),
) -> ProjectFolderDocumentItem:
    folders = ProjectFolderService(db)
    source = folders.get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    target = folders.get_project_folder_for_site_by_key(site_id, payload.target_folder_key, current_user)
    moved = ProjectStorageService().move_file_from_folder(
        drive_id=source.external_drive_id, folder_item_id=source.external_item_id,
        item_id=item_id, target_drive_id=target.external_drive_id,
        target_folder_item_id=target.external_item_id,
        target_parent_item_id=payload.target_parent_item_id,
    )
    invalidate_site_counts(db, site_id)
    db.commit()
    return ProjectFolderDocumentItem.model_validate(moved)


@router.delete(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_project_folder_document(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> Response:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    # The storage service rejects folders and verifies the entire parent chain.
    ProjectStorageService().delete_file_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    invalidate_site_counts(db, site_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{site_id}/documents/folders/{folder_key}/items/{item_id}/download")
def download_project_folder_document(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> Response:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    download = ProjectStorageService().download_file_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    filename = str(download["filename"])
    return Response(
        content=download["content"],
        media_type=str(download["content_type"]),
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"},
    )


@router.get("/{site_id}/documents/folders/{folder_key}/items/{item_id}/content")
def get_project_folder_document_content(
    site_id: int,
    folder_key: str,
    item_id: str,
    disposition: str = Query(default="inline"),
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> Response:
    if disposition not in {"inline", "attachment"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ungültige Content-Disposition.")

    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    download = ProjectStorageService().download_file_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    filename = str(download["filename"])
    content_type = str(download["content_type"] or "application/octet-stream")
    normalized_content_type = content_type.split(";", 1)[0].strip().lower()
    effective_disposition = disposition
    media_type = content_type

    if disposition == "inline" and normalized_content_type not in SAFE_INLINE_CONTENT_TYPES:
        effective_disposition = "attachment"
        media_type = "application/octet-stream"

    return Response(
        content=download["content"],
        media_type=media_type,
        headers={
            "Content-Disposition": (
                f"{effective_disposition}; filename*=UTF-8''{quote(filename, safe='')}"
            )
        },
    )


@router.get("/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf")
def get_project_folder_pdf(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> Response:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    snapshot = ProjectStorageService().read_pdf_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    base_pdf, annotations = split_pdf(snapshot["content"])
    return _pdf_viewer_response(snapshot["etag"], annotations, base_pdf)


@router.put(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf",
    response_model=ProjectPdfMutationResult,
)
def update_project_folder_pdf(
    site_id: int,
    folder_key: str,
    item_id: str,
    payload: ProjectPdfUpdate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectPdfMutationResult:
    return _save_project_pdf(site_id, folder_key, item_id, payload, current_user, db)


@router.put(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf/append",
    response_model=ProjectPdfMutationResult,
)
def append_project_folder_pdfs(
    site_id: int,
    folder_key: str,
    item_id: str,
    metadata: UploadFile = File(...),
    files: list[UploadFile] | None = File(default=None),
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectPdfMutationResult:
    payload = _read_pdf_append_metadata(metadata)
    uploads = files or []
    _validate_pdf_append_uploads(uploads, payload)
    return _save_project_pdf(site_id, folder_key, item_id, payload, current_user, db, uploads)


@router.post(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf/print"
)
def print_project_folder_pdf(
    site_id: int,
    folder_key: str,
    item_id: str,
    metadata: UploadFile = File(...),
    files: list[UploadFile] | None = File(default=None),
    version_id: str | None = Query(default=None, min_length=1, max_length=512),
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> Response:
    payload = _read_pdf_print_metadata(metadata)
    uploads = files or []
    if version_id is not None:
        if uploads or isinstance(payload, ProjectPdfAppendUpdate):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "Beim Drucken einer früheren PDF-Version sind keine Anhänge erlaubt.",
            )
    elif isinstance(payload, ProjectPdfAppendUpdate):
        _validate_pdf_append_uploads(uploads, payload)
    elif uploads:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "PDF-Anhänge benötigen passende Seitenzahlen in den Metadaten.",
        )

    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    storage = ProjectStorageService()
    read_arguments = {
        "drive_id": folder.external_drive_id,
        "folder_item_id": folder.external_item_id,
        "item_id": item_id,
    }
    if version_id is not None:
        snapshot = storage.read_pdf_from_folder(**read_arguments, version_id=version_id)
        content = snapshot["content"]
    else:
        snapshot = storage.read_pdf_from_folder(
            **read_arguments,
            expected_etag=payload.etag,
        )
        content = _render_project_pdf_update(snapshot["content"], payload, uploads)
    filename = str(snapshot.get("filename") or "Dokument.pdf")
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(filename, safe='')}",
            "Cache-Control": "private, no-store",
        },
    )


@router.get(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf/versions",
    response_model=list[ProjectPdfVersion],
)
def list_project_folder_pdf_versions(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> list[ProjectPdfVersion]:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    versions = ProjectStorageService().list_pdf_versions(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    return [ProjectPdfVersion.model_validate(version) for version in versions]


@router.get(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf/versions/{version_id}"
)
def get_project_folder_pdf_version(
    site_id: int,
    folder_key: str,
    item_id: str,
    version_id: str,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> Response:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    snapshot = ProjectStorageService().read_pdf_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
        version_id=version_id,
    )
    base_pdf, annotations = split_pdf(snapshot["content"])
    return _pdf_viewer_response(snapshot["etag"], annotations, base_pdf)


@router.post(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/pdf/versions/{version_id}/restore",
    response_model=ProjectPdfMutationResult,
)
def restore_project_folder_pdf_version(
    site_id: int,
    folder_key: str,
    item_id: str,
    version_id: str,
    payload: ProjectPdfRestore,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ProjectPdfMutationResult:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    restored = ProjectStorageService().restore_pdf_version(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
        version_id=version_id,
        expected_etag=payload.etag,
    )
    return ProjectPdfMutationResult.model_validate(restored)


@router.patch(
    "/{site_id}/documents/folders/{folder_key}/items/{item_id}/caption",
    response_model=ProjectFolderDocumentItem,
)
def update_project_folder_document_caption(
    site_id: int,
    folder_key: str,
    item_id: str,
    payload: PhotoCaptionUpdate,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> ProjectFolderDocumentItem:
    if folder_key != PHOTO_UPLOAD_FOLDER_KEY:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Beschriftungen sind nur für Projektfotos verfügbar.")
    folder_service = ProjectFolderService(db)
    folder = folder_service.get_project_folder_for_site_by_key(site_id, folder_key, current_user)
    document = ProjectStorageService().get_file_item_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    mime_type = str(document.get("mime_type") or "").casefold()
    if not mime_type.startswith("image/"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Beschriftungen sind nur für Fotos verfügbar.")
    document["caption"] = folder_service.update_document_caption(
        site_id=site_id,
        folder_key=folder.folder_key,
        item_id=item_id,
        caption=payload.caption,
    )
    return ProjectFolderDocumentItem.model_validate(document)


@router.get("/{site_id}/documents/folders/{folder_key}/items/{item_id}/thumbnail")
def get_project_folder_document_thumbnail(
    site_id: int,
    folder_key: str,
    item_id: str,
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
) -> FileResponse:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    storage = ProjectStorageService()
    document = storage.get_file_item_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
    )
    is_photo = is_supported_photo_upload(filename=document.get("name"), content_type=document.get("mime_type"))
    if not is_pdf_document(document) and not is_photo:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Keine PDF-Vorschau verfügbar.")

    thumbnail_service = DocumentThumbnailService()
    cache_key = thumbnail_service.build_cache_key(
        site_id=site_id,
        folder_key=folder.folder_key,
        drive_id=folder.external_drive_id,
        item_id=item_id,
        document=document,
    )
    cached_thumbnail = thumbnail_service.get_cached_thumbnail(cache_key)
    if cached_thumbnail:
        return _thumbnail_response(cached_thumbnail)

    download = storage.download_file_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
        prefer_photo_thumbnail=is_photo,
    )
    try:
        renderer = thumbnail_service.get_or_create_photo_thumbnail if is_photo else thumbnail_service.get_or_create_pdf_thumbnail
        thumbnail_path = renderer(
            bytes(download["content"]),
            cache_key,
        )
    except PdfThumbnailUnavailableError as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF-Vorschau konnte nicht erzeugt werden.") from error
    return _thumbnail_response(thumbnail_path)


def _thumbnail_response(path: Path) -> FileResponse:
    return FileResponse(
        path,
        media_type=THUMBNAIL_MEDIA_TYPE,
        headers={"Cache-Control": "private, max-age=86400"},
    )


def _pdf_viewer_response(
    etag: str, annotations: list[dict], base_pdf: bytes
) -> Response:
    metadata = json.dumps(
        {"etag": etag, "annotations": annotations},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return Response(content=metadata + b"\n" + base_pdf, media_type="application/octet-stream")


def _save_project_pdf(
    site_id: int,
    folder_key: str,
    item_id: str,
    payload: ProjectPdfUpdate,
    current_user: User,
    db: Session,
    uploads: list[UploadFile] | None = None,
) -> ProjectPdfMutationResult:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    storage = ProjectStorageService()
    snapshot = storage.read_pdf_from_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
        expected_etag=payload.etag,
    )
    rendered = _render_project_pdf_update(snapshot["content"], payload, uploads or [])
    saved = storage.save_pdf_to_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=folder.external_item_id,
        item_id=item_id,
        expected_etag=payload.etag,
        content=rendered,
        flatten=payload.flatten,
    )
    if payload.flatten:
        invalidate_site_counts(db, site_id)
        db.commit()
    return ProjectPdfMutationResult.model_validate(saved)


def _render_project_pdf_update(
    content: bytes,
    payload: ProjectPdfUpdate,
    uploads: list[UploadFile],
) -> bytes:
    page_layout = (
        [item.model_dump() for item in payload.page_layout]
        if payload.page_layout is not None
        else None
    )
    if isinstance(payload, ProjectPdfAppendUpdate):
        return render_pdf_with_attachments(
            content,
            payload.annotations,
            payload.flatten,
            _read_pdf_attachments(uploads),
            payload.page_counts,
            page_layout,
            payload.deleted_pages,
        )
    return render_pdf(
        content,
        payload.annotations,
        payload.flatten,
        page_layout,
        payload.deleted_pages,
    )


def _read_pdf_append_metadata(upload: UploadFile) -> ProjectPdfAppendUpdate:
    raw = _read_pdf_metadata_upload(upload)
    try:
        return ProjectPdfAppendUpdate.model_validate_json(raw)
    except ValidationError as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Die PDF-Metadaten sind ungültig oder unvollständig.",
        ) from error


def _read_pdf_print_metadata(
    upload: UploadFile,
) -> ProjectPdfUpdate | ProjectPdfAppendUpdate:
    raw = _read_pdf_metadata_upload(upload)
    try:
        value = json.loads(raw)
        if not isinstance(value, dict) or value.get("flatten") is not False:
            raise ValueError("flatten must be the JSON value false")
        model = ProjectPdfAppendUpdate if "page_counts" in value else ProjectPdfUpdate
        return model.model_validate(value)
    except (UnicodeDecodeError, ValueError, ValidationError) as error:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Die PDF-Druckmetadaten sind ungültig oder unvollständig.",
        ) from error


def _read_pdf_metadata_upload(upload: UploadFile) -> bytes:
    content_type = str(upload.content_type or "").split(";", 1)[0].strip().casefold()
    if upload.filename != "metadata.json" or content_type != "application/json":
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Das Feld metadata muss metadata.json mit Content-Type application/json sein.",
        )
    raw = _read_upload_limited(
        upload,
        PDF_APPEND_MAX_METADATA_BYTES,
        "Die PDF-Metadaten überschreiten das Limit von 10 MiB.",
    )
    return raw


def _validate_pdf_append_uploads(
    uploads: list[UploadFile], payload: ProjectPdfAppendUpdate
) -> None:
    if not uploads:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Mindestens eine PDF-Datei muss angehängt werden.",
        )
    if len(uploads) > PDF_APPEND_MAX_FILES:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            f"Pro Speichervorgang sind höchstens {PDF_APPEND_MAX_FILES} PDF-Anhänge erlaubt.",
        )
    if sum(upload.size or 0 for upload in uploads) > PDF_APPEND_MAX_TOTAL_BYTES:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            "Die PDF-Anhänge überschreiten zusammen das Limit von 100 MiB.",
        )
    if len(payload.page_counts) != len(uploads) + 1:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Die Seitenzahlen stimmen nicht mit der Anzahl der angehängten PDFs überein.",
        )
    for index, upload in enumerate(uploads, start=1):
        content_type = str(upload.content_type or "").split(";", 1)[0].strip().casefold()
        if (
            not str(upload.filename or "").casefold().endswith(".pdf")
            or content_type not in PDF_APPEND_CONTENT_TYPES
        ):
            raise HTTPException(
                status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                f"Anhang {index} muss eine PDF-Datei sein.",
            )


def _read_pdf_attachments(uploads: list[UploadFile]) -> list[bytes]:
    attachments: list[bytes] = []
    total_bytes = 0
    for index, upload in enumerate(uploads, start=1):
        content = _read_upload_limited(
            upload,
            PDF_APPEND_MAX_TOTAL_BYTES - total_bytes,
            "Die PDF-Anhänge überschreiten zusammen das Limit von 100 MiB.",
        )
        if b"%PDF-" not in content[:1024]:
            raise HTTPException(
                status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                f"Anhang {index} enthält keine gültige PDF-Datei.",
            )
        attachments.append(content)
        total_bytes += len(content)
    return attachments


def _read_upload_limited(upload: UploadFile, max_bytes: int, error_detail: str) -> bytes:
    content = upload.file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, error_detail)
    return content


@router.post(
    "/{site_id}/documents/folders/{folder_key}/upload",
    response_model=ProjectFolderDocumentItem,
)
async def upload_project_folder_document(
    site_id: int,
    folder_key: str,
    file: UploadFile = File(...),
    current_user: User = Depends(CAN_FOLDER_READ),
    db: Session = Depends(get_db),
    parent_item_id: Annotated[str | None, Form()] = None,
) -> ProjectFolderDocumentItem:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
        site_id, folder_key, current_user
    )
    storage = ProjectStorageService()
    target_folder_id = folder.external_item_id
    if parent_item_id is not None:
        target_folder_id = storage.resolve_upload_folder(
            drive_id=folder.external_drive_id,
            root_folder_item_id=folder.external_item_id,
            parent_item_id=parent_item_id,
        )
    content = await file.read()
    filename = file.filename
    if folder_key == PHOTO_UPLOAD_FOLDER_KEY and is_supported_photo_upload(
        filename=file.filename,
        content_type=file.content_type,
    ):
        site = SiteService(db).get_site(site_id)
        existing_names = {
            str(item.get("name"))
            for item in storage.list_folder_children(
                drive_id=folder.external_drive_id,
                folder_item_id=target_folder_id,
            )
            if item.get("name")
        }
        filename = build_photo_filename(
            site_name=site.name,
            document_label=None,
            creator_name=user_photo_name(current_user),
            extension=photo_extension_from_upload(
                filename=file.filename,
                content_type=file.content_type,
            ),
            existing_names=existing_names,
        )
    uploaded = storage.upload_file_to_folder(
        drive_id=folder.external_drive_id,
        folder_item_id=target_folder_id,
        filename=filename,
        content=content,
        content_type=file.content_type,
    )
    invalidate_site_counts(db, site_id)
    db.commit()
    return ProjectFolderDocumentItem.model_validate(uploaded)




@router.get("/{site_id}/measurement-bases", response_model=list[MeasurementBaseRead])
def list_measurement_bases(
    site_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[MeasurementBaseRead]:
    return MeasurementService(db).list_measurement_bases(site_id)


@router.patch("/{site_id}/measurement-bases/{measurement_base_id}", response_model=MeasurementBaseRead)
def update_measurement_base(
    site_id: int,
    measurement_base_id: int,
    payload: MeasurementBaseUpdate,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementBaseRead:
    return MeasurementService(db).update_measurement_base(
        site_id=site_id,
        measurement_base_id=measurement_base_id,
        payload=payload,
    )


@router.post("/{site_id}/measurement-bases/{measurement_base_id}/activate", response_model=list[MeasurementBaseRead])
def activate_measurement_base(
    site_id: int,
    measurement_base_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> list[MeasurementBaseRead]:
    return MeasurementService(db).activate_measurement_base(
        site_id=site_id,
        measurement_base_id=measurement_base_id,
    )


@router.delete("/{site_id}/measurement-bases/{measurement_base_id}", response_model=list[MeasurementBaseRead])
def delete_measurement_base(
    site_id: int,
    measurement_base_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> list[MeasurementBaseRead]:
    return MeasurementService(db).delete_measurement_base(
        site_id=site_id,
        measurement_base_id=measurement_base_id,
    )


@router.get("/{site_id}/extra-work-tickets", response_model=list[ExtraWorkTicketRead])
def list_extra_work_tickets(
    site_id: int,
    archived_only: bool = Query(default=False),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[ExtraWorkTicketRead]:
    return ExtraWorkService(db).list_site_tickets(
        site_id,
        archived_only=archived_only,
        include_entry_summaries=True,
    )


@router.patch("/{site_id}/extra-work-tickets/{ticket_id}/internal-label", response_model=ExtraWorkTicketLabelRead)
def update_extra_work_ticket_internal_label(
    site_id: int, ticket_id: int, payload: ExtraWorkTicketLabelUpdate,
    current_user: User = Depends(CAN_SITES_WRITE), db: Session = Depends(get_db),
) -> dict:
    return ExtraWorkService(db).set_site_ticket_internal_label(
        site_id=site_id, ticket_id=ticket_id, internal_label=payload.internal_label, current_user=current_user,
    )


@router.post("/{site_id}/extra-work-tickets", response_model=ExtraWorkTicketRead, status_code=status.HTTP_201_CREATED)
def create_extra_work_ticket(
    site_id: int,
    payload: ExtraWorkTicketCreate,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketRead:
    return ExtraWorkService(db).create_site_ticket(
        site_id=site_id,
        current_user=current_user,
        payload=payload,
    )


@router.get(
    "/{site_id}/extra-work-tickets/{ticket_id}/document",
    response_model=ExtraWorkTicketDocumentRead,
)
def get_extra_work_ticket_document(
    site_id: int,
    ticket_id: int,
    include_deleted: bool = Query(default=False),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketDocumentRead:
    return ExtraWorkService(db).get_site_ticket_document(
        site_id=site_id,
        ticket_id=ticket_id,
        include_deleted=include_deleted,
    )


@router.put(
    "/{site_id}/extra-work-tickets/{ticket_id}/document",
    response_model=ExtraWorkTicketDocumentRead,
)
def update_extra_work_ticket_document(
    site_id: int,
    ticket_id: int,
    payload: ExtraWorkTicketDocumentUpdate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketDocumentRead:
    return ExtraWorkService(db).update_site_ticket_document(
        site_id=site_id,
        ticket_id=ticket_id,
        current_user=current_user,
        payload=payload,
    )


@router.get(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos",
    response_model=list[ExtraWorkTicketPhotoRead],
)
def list_extra_work_ticket_photos(
    site_id: int,
    ticket_id: int,
    include_deleted: bool = Query(default=False),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[ExtraWorkTicketPhotoRead]:
    return ExtraWorkService(db).list_site_ticket_photos(
        site_id=site_id,
        ticket_id=ticket_id,
        include_deleted=include_deleted,
    )


@router.post(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos",
    response_model=ExtraWorkTicketPhotoRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_extra_work_ticket_photo(
    site_id: int,
    ticket_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketPhotoRead:
    return ExtraWorkService(db).upload_site_ticket_photo(
        site_id=site_id,
        ticket_id=ticket_id,
        current_user=current_user,
        filename=file.filename,
        content=await file.read(),
        content_type=file.content_type,
    )


@router.get(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos/{photo_id}/content",
)
def download_extra_work_ticket_photo(
    site_id: int,
    ticket_id: int,
    photo_id: int,
    include_deleted: bool = Query(default=False),
    current_user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> Response:
    content, content_type, filename = ExtraWorkService(db).get_site_ticket_photo_content(
        site_id=site_id,
        ticket_id=ticket_id,
        photo_id=photo_id,
        current_user=current_user,
        include_deleted=include_deleted,
    )
    return Response(
        content=content,
        media_type=content_type,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(filename)}",
        },
    )


@router.get(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos/{photo_id}/thumbnail",
)
def download_extra_work_ticket_photo_thumbnail(
    site_id: int,
    ticket_id: int,
    photo_id: int,
    include_deleted: bool = Query(default=False),
    if_none_match: str | None = Header(default=None),
    current_user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> Response:
    content, content_type = ExtraWorkService(db).get_site_ticket_photo_thumbnail(
        site_id=site_id,
        ticket_id=ticket_id,
        photo_id=photo_id,
        current_user=current_user,
        include_deleted=include_deleted,
    )
    etag = f'"{sha256(content).hexdigest()}"'
    headers = {
        "Cache-Control": "private, max-age=86400, immutable",
        "ETag": etag,
    }
    if if_none_match == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=content, media_type=content_type, headers=headers)


@router.delete(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_extra_work_ticket_photo(
    site_id: int,
    ticket_id: int,
    photo_id: int,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> None:
    ExtraWorkService(db).delete_site_ticket_photo(
        site_id=site_id,
        ticket_id=ticket_id,
        photo_id=photo_id,
        current_user=current_user,
    )


@router.patch(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos/{photo_id}/caption",
    response_model=ExtraWorkTicketPhotoRead,
)
def update_extra_work_ticket_photo_caption(
    site_id: int,
    ticket_id: int,
    photo_id: int,
    payload: PhotoCaptionUpdate,
    _current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketPhotoRead:
    return ExtraWorkService(db).update_site_ticket_photo_caption(
        site_id=site_id,
        ticket_id=ticket_id,
        photo_id=photo_id,
        caption=payload.caption,
    )


@router.patch(
    "/{site_id}/extra-work-tickets/{ticket_id}/photos/{photo_id}/customer-document-selection",
    response_model=ExtraWorkTicketPhotoRead,
)
def update_extra_work_ticket_photo_selection(
    site_id: int,
    ticket_id: int,
    photo_id: int,
    payload: ExtraWorkTicketPhotoSelectionUpdate,
    _current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketPhotoRead:
    return ExtraWorkService(db).update_site_ticket_photo_selection(
        site_id=site_id,
        ticket_id=ticket_id,
        photo_id=photo_id,
        payload=payload,
    )


@router.get("/{site_id}/extra-work-template")
def download_extra_work_template(
    site_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> Response:
    ExtraWorkService(db)._get_site(site_id)
    content = ExtraWorkPdfService(db).build_clean_template_pdf()
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": "inline; filename=Zusatzauftrag_Vorlage_BEG_Master.pdf",
        },
    )


@router.delete("/{site_id}/extra-work-tickets/{ticket_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_extra_work_ticket(
    site_id: int,
    ticket_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> None:
    ExtraWorkService(db).delete_site_ticket(
        site_id=site_id,
        ticket_id=ticket_id,
        current_user=current_user,
    )


@router.post(
    "/{site_id}/extra-work-tickets/{ticket_id}/restore",
    response_model=ExtraWorkTicketRead,
)
def restore_extra_work_ticket(
    site_id: int,
    ticket_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketRead:
    return ExtraWorkService(db).restore_site_ticket(
        site_id=site_id,
        ticket_id=ticket_id,
    )


@router.patch(
    "/{site_id}/extra-work-tickets/{ticket_id}/status",
    response_model=ExtraWorkTicketRead,
)
def promote_extra_work_ticket_status(
    site_id: int,
    ticket_id: int,
    payload: ExtraWorkTicketManualStatusUpdate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketRead:
    return ExtraWorkService(db).promote_site_ticket_status(
        site_id=site_id,
        ticket_id=ticket_id,
        target_status=payload.status,
        current_user=current_user,
    )


@router.patch(
    "/{site_id}/extra-work-tickets/{ticket_id}/invoiced",
    response_model=ExtraWorkTicketRead,
)
def update_extra_work_ticket_invoiced(
    site_id: int,
    ticket_id: int,
    payload: ExtraWorkTicketInvoicedUpdate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> ExtraWorkTicketRead:
    return ExtraWorkService(db).set_site_ticket_invoiced(
        site_id=site_id,
        ticket_id=ticket_id,
        is_invoiced=payload.is_invoiced,
        current_user=current_user,
        schedule_completed_archive=lambda scheduled_site_id, scheduled_ticket_id: (
            background_tasks.add_task(
                archive_completed_extra_work_ticket_after_response,
                site_id=scheduled_site_id,
                ticket_id=scheduled_ticket_id,
            )
        ),
    )


@router.get("/{site_id}/extra-work-tickets/{ticket_id}/pdf")
def download_extra_work_ticket_pdf(
    site_id: int,
    ticket_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> Response:
    content, filename = ExtraWorkPdfService(db).build_site_ticket_pdf(
        site_id=site_id,
        ticket_id=ticket_id,
    )
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
        },
    )


@router.get("/{site_id}/measurement-items", response_model=list[MeasurementItemRead])
def list_measurement_items(
    site_id: int,
    measurement_base_id: int | None = Query(default=None),
    active_only: bool = Query(default=False),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[MeasurementItemRead]:
    items = MeasurementService(db).list_items(
        site_id,
        measurement_base_id=measurement_base_id,
        active_only=active_only,
    )
    return [MeasurementItemRead.model_validate(item) for item in items]


@router.get("/{site_id}/measurement-timesheet", response_model=MeasurementTimesheetRead)
def get_measurement_timesheet(
    site_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> MeasurementTimesheetRead:
    return MeasurementService(db).get_site_measurement_timesheet(site_id)


@router.post("/{site_id}/measurement-items/{measurement_item_id}/hide", response_model=MeasurementItemRead)
def hide_measurement_item(
    site_id: int,
    measurement_item_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementItemRead:
    return MeasurementService(db).hide_item(site_id=site_id, measurement_item_id=measurement_item_id)


@router.get("/{site_id}/measurement-time-analysis", response_model=MeasurementTimeAnalysisRead)
def get_measurement_time_analysis(
    site_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> MeasurementTimeAnalysisRead:
    return MeasurementService(db).get_site_measurement_time_analysis(site_id)


@router.get("/{site_id}/measurement-batches/{batch_id}/photos", response_model=list[MobileMeasurementBatchPhotoRead])
def list_measurement_batch_photos(site_id: int, batch_id: int, include_deleted: bool = Query(default=False), _user: User = Depends(CAN_READ), db: Session = Depends(get_db)) -> list[MobileMeasurementBatchPhotoRead]:
    return MeasurementService(db).list_site_batch_photos(site_id=site_id, batch_id=batch_id, include_deleted=include_deleted)


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/photos",
    response_model=MobileMeasurementBatchPhotoRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_measurement_batch_photo(
    site_id: int,
    batch_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchPhotoRead:
    return MeasurementService(db).upload_site_batch_photo(
        site_id=site_id,
        batch_id=batch_id,
        current_user=current_user,
        filename=file.filename,
        content=await file.read(),
        content_type=file.content_type,
    )


@router.get("/{site_id}/measurement-batches/{batch_id}/photos/{photo_id}/content")
def download_measurement_batch_photo(site_id: int, batch_id: int, photo_id: int, include_deleted: bool = Query(default=False), current_user: User = Depends(CAN_READ), db: Session = Depends(get_db)) -> Response:
    content, content_type, filename = MeasurementService(db).get_site_batch_photo_content(site_id=site_id, batch_id=batch_id, photo_id=photo_id, current_user=current_user, include_deleted=include_deleted)
    return Response(content=content, media_type=content_type, headers={"Content-Disposition": f"inline; filename*=UTF-8''{quote(filename)}"})


@router.get("/{site_id}/measurement-batches/{batch_id}/photos/{photo_id}/thumbnail")
def download_measurement_batch_photo_thumbnail(site_id: int, batch_id: int, photo_id: int, include_deleted: bool = Query(default=False), current_user: User = Depends(CAN_READ), db: Session = Depends(get_db)) -> Response:
    content, _content_type, _filename = MeasurementService(db).get_site_batch_photo_content(site_id=site_id, batch_id=batch_id, photo_id=photo_id, current_user=current_user, include_deleted=include_deleted)
    # Reuse the document-photo thumbnail renderer without changing persisted photos.
    thumbnail = create_document_photo_thumbnail(bytes(content))
    return Response(content=thumbnail, media_type=OPTIMIZED_PHOTO_CONTENT_TYPE, headers={"Cache-Control": "private, max-age=86400"})


@router.post("/{site_id}/measurement-groups", response_model=MeasurementGroupRead, status_code=status.HTTP_201_CREATED)
def combine_measurement_batches(site_id: int, payload: MeasurementGroupCreate,
                                current_user: User = Depends(CAN_WRITE), db: Session = Depends(get_db)):
    return MeasurementGroupService(db).create(site_id, payload.batch_ids, current_user)


@router.get("/{site_id}/measurement-groups/{group_id}/pdf")
def download_measurement_group_pdf(site_id: int, group_id: int,
                                  _user: User = Depends(CAN_READ), db: Session = Depends(get_db)):
    content, filename = MeasurementGroupService(db).pdf(site_id, group_id)
    return Response(content=content, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
        "Cache-Control": "no-store",
    })


@router.get("/{site_id}/measurement-batches", response_model=list[MobileMeasurementBatchRead])
def list_measurement_batches(
    site_id: int,
    measurement_base_id: int | None = Query(default=None),
    active_only: bool = Query(default=False),
    archived_only: bool = Query(default=False),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[MobileMeasurementBatchRead]:
    return MeasurementService(db).list_site_batches(
        site_id,
        measurement_base_id=measurement_base_id,
        active_only=active_only,
        archived_only=archived_only,
    )


@router.get(
    "/{site_id}/measurement-workers",
    response_model=list[MeasurementWorkerOptionRead],
)
def list_measurement_workers(
    site_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> list[MeasurementWorkerOptionRead]:
    return [
        MeasurementWorkerOptionRead.model_validate(person, from_attributes=True)
        for person in MeasurementService(db).list_office_measurement_workers(site_id)
    ]


@router.post(
    "/{site_id}/measurement-batches",
    response_model=MobileMeasurementBatchRead,
    status_code=status.HTTP_201_CREATED,
)
def create_office_measurement_batch(
    site_id: int,
    payload: OfficeMeasurementBatchCreate,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).create_office_batch(
        site_id=site_id,
        current_user=current_user,
        payload=payload,
    )


@router.get(
    "/{site_id}/measurement-batches/{batch_id}/items",
    response_model=list[MobileMeasurementItemRead],
)
def list_measurement_batch_items(
    site_id: int,
    batch_id: int,
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> list[MobileMeasurementItemRead]:
    return MeasurementService(db).list_site_batch_items(site_id=site_id, batch_id=batch_id)


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/items",
    response_model=MobileMeasurementItemRead,
)
def create_measurement_batch_free_item(
    site_id: int,
    batch_id: int,
    payload: MobileMeasurementFreeItemCreate,
    user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementItemRead:
    return MeasurementService(db).create_site_free_item(
        site_id=site_id,
        batch_id=batch_id,
        current_user=user,
        payload=payload,
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/area-rows",
    response_model=MeasurementAreaRowRead,
    status_code=status.HTTP_201_CREATED,
)
def create_measurement_batch_area_row(
    site_id: int,
    batch_id: int,
    payload: OfficeMeasurementAreaRowCreate,
    user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementAreaRowRead:
    return MeasurementService(db).create_site_area_row(
        site_id=site_id,
        batch_id=batch_id,
        current_user=user,
        payload=payload,
    )


@router.patch(
    "/{site_id}/measurement-batches/{batch_id}/items/{measurement_item_id}",
    response_model=MobileMeasurementItemRead,
)
def update_measurement_batch_free_item(
    site_id: int,
    batch_id: int,
    measurement_item_id: int,
    payload: MeasurementItemUpdate,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementItemRead:
    return MeasurementService(db).update_site_free_item(
        site_id=site_id,
        batch_id=batch_id,
        measurement_item_id=measurement_item_id,
        payload=payload,
    )


@router.delete(
    "/{site_id}/measurement-batches/{batch_id}/items/{measurement_item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_measurement_batch_free_item(
    site_id: int,
    batch_id: int,
    measurement_item_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> None:
    MeasurementService(db).delete_site_free_item(
        site_id=site_id,
        batch_id=batch_id,
        measurement_item_id=measurement_item_id,
    )


@router.patch("/{site_id}/measurement-batches/{batch_id}/invoiced", response_model=MobileMeasurementBatchRead)
def update_measurement_batch_invoiced(
    site_id: int,
    batch_id: int,
    payload: MeasurementBatchInvoicedUpdate,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).set_site_batch_invoiced(
        site_id=site_id, batch_id=batch_id, is_invoiced=payload.is_invoiced, current_user=current_user,
        schedule_completed_archive=lambda sid, bid, uid: background_tasks.add_task(
            archive_completed_measurement_after_response, sid, bid, uid,
        ),
    )


@router.patch("/{site_id}/measurement-batches/{batch_id}/internal-label", response_model=MeasurementBatchLabelRead)
def update_measurement_batch_internal_label(
    site_id: int, batch_id: int, payload: MeasurementBatchLabelUpdate,
    current_user: User = Depends(CAN_SITES_WRITE), db: Session = Depends(get_db),
) -> dict:
    return MeasurementService(db).set_site_batch_internal_label(
        site_id=site_id, batch_id=batch_id, internal_label=payload.internal_label, current_user=current_user,
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/mark-billed",
    response_model=MobileMeasurementBatchRead,
)
def mark_measurement_batch_billed(
    site_id: int,
    batch_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).set_site_batch_billing_status(
        site_id=site_id,
        batch_id=batch_id,
        billing_status="billed",
        current_user=current_user,
    )


@router.patch("/{site_id}/measurement-batches/{batch_id}/area", response_model=list[MobileMeasurementItemRead])
def rename_measurement_batch_area(
    site_id: int, batch_id: int, payload: MeasurementAreaRename,
    _user: User = Depends(CAN_WRITE), db: Session = Depends(get_db),
) -> list[MobileMeasurementItemRead]:
    return MeasurementService(db).rename_site_batch_area(site_id=site_id, batch_id=batch_id,
        previous=payload.previous, replacement=payload.replacement)


@router.post("/{site_id}/measurement-batches/{batch_id}/rollback-status", response_model=MobileMeasurementBatchRead)
def rollback_measurement_batch_status(
    site_id: int, batch_id: int, payload: MeasurementStatusRollback,
    current_user: User = Depends(CAN_WRITE), db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).rollback_site_batch_status(
        site_id=site_id, batch_id=batch_id, expected_revision=payload.expected_revision, current_user=current_user,
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/mark-open",
    response_model=MobileMeasurementBatchRead,
)
def mark_measurement_batch_open(
    site_id: int,
    batch_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).set_site_batch_billing_status(
        site_id=site_id, batch_id=batch_id, billing_status="submitted"
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/mark-reviewed",
    response_model=MobileMeasurementBatchRead,
)
def mark_measurement_batch_reviewed(
    site_id: int,
    batch_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    logger.info(
        "Measurement mark-reviewed endpoint called: site_id=%s batch_id=%s actor_user_id=%s actor_role=%s",
        site_id,
        batch_id,
        current_user.id,
        current_user.role.value if current_user.role else None,
    )
    return MeasurementService(db).set_site_batch_reviewed(site_id=site_id, batch_id=batch_id)


@router.patch(
    "/{site_id}/measurement-batches/{batch_id}/status",
    response_model=MobileMeasurementBatchRead,
)
def promote_measurement_batch_status(
    site_id: int,
    batch_id: int,
    payload: MeasurementBatchManualStatusUpdate,
    current_user: User = Depends(CAN_SITES_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).promote_site_batch_status(
        site_id=site_id,
        batch_id=batch_id,
        target_status=payload.status,
        current_user=current_user,
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/reset-to-submitted",
    response_model=list[MobileMeasurementItemRead],
)
def reset_measurement_batch_to_submitted(
    site_id: int,
    batch_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> list[MobileMeasurementItemRead]:
    return MeasurementService(db).reset_site_batch_to_submitted(
        site_id=site_id,
        batch_id=batch_id,
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/restore",
    response_model=MobileMeasurementBatchRead,
)
def restore_measurement_batch(
    site_id: int,
    batch_id: int,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MobileMeasurementBatchRead:
    return MeasurementService(db).restore_site_batch(
        site_id=site_id,
        batch_id=batch_id,
    )


@router.delete("/{site_id}/measurement-batches/{batch_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_measurement_batch(
    site_id: int,
    batch_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> None:
    MeasurementService(db).delete_site_batch(
        site_id=site_id,
        batch_id=batch_id,
        current_user=current_user,
    )


@router.get("/{site_id}/measurement-batches/{batch_id}/pdf")
def download_measurement_batch_pdf(
    site_id: int,
    batch_id: int,
    mode: str = Query("checked", pattern="^(checked|original)$"),
    _user: User = Depends(CAN_READ),
    db: Session = Depends(get_db),
) -> Response:
    content, filename = MeasurementPdfService(db).build_batch_pdf(
        site_id=site_id,
        batch_id=batch_id,
        mode=mode,
    )
    return Response(
        content=content,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
        },
    )


@router.post(
    "/{site_id}/measurement-batches/{batch_id}/items/{measurement_item_id}/entries",
    response_model=MeasurementEntryRead,
)
def create_measurement_entry(
    site_id: int,
    batch_id: int,
    measurement_item_id: int,
    payload: MeasurementEntryCreate,
    user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementEntryRead:
    return MeasurementService(db).create_site_entry(
        site_id=site_id,
        batch_id=batch_id,
        measurement_item_id=measurement_item_id,
        current_user=user,
        payload=payload,
    )


@router.patch(
    "/{site_id}/measurement-batches/{batch_id}/entries/{entry_id}",
    response_model=MeasurementEntryRead,
)
def update_measurement_entry(
    site_id: int,
    batch_id: int,
    entry_id: int,
    payload: MeasurementEntryCreate,
    _user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementEntryRead:
    return MeasurementService(db).update_site_entry(
        site_id=site_id,
        batch_id=batch_id,
        entry_id=entry_id,
        payload=payload,
    )


@router.post(
    "/{site_id}/measurement-timesheet/import",
    response_model=MeasurementImportResponse,
)
async def import_measurement_timesheet(
    site_id: int,
    file: UploadFile = File(...),
    import_mode: str = Form("existing"),
    measurement_base_id: int | None = Form(None),
    measurement_base_name: str | None = Form(None),
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> MeasurementImportResponse:
    file_name = file.filename or "zeitenliste.pdf"
    if not file_name.lower().endswith(".pdf"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Bitte eine PDF-Datei hochladen.")

    pdf_content = await file.read()
    summary, items = MeasurementService(db).import_timesheet(
        site_id,
        file_name=file_name,
        pdf_content=pdf_content,
        import_mode=import_mode,
        measurement_base_id=measurement_base_id,
        measurement_base_name=measurement_base_name,
    )
    document_result = store_timesheet_pdf_in_project_files(
        db=db,
        site_id=site_id,
        current_user=current_user,
        file_name=file_name,
        pdf_content=pdf_content,
        content_type=file.content_type,
    )
    return MeasurementImportResponse(
        **summary,
        **document_result,
        items=[MeasurementItemRead.model_validate(item) for item in items],
    )


def store_timesheet_pdf_in_project_files(
    *,
    db: Session,
    site_id: int,
    current_user: User,
    file_name: str,
    pdf_content: bytes,
    content_type: str | None,
) -> dict[str, object]:
    try:
        folder = ProjectFolderService(db).get_project_folder_for_site_by_key(
            site_id,
            TIMESHEET_DOCUMENTATION_FOLDER_KEY,
            current_user,
        )
        storage = ProjectStorageService()
        folder_structure_version = getattr(
            getattr(folder, "site", None), "project_folder_structure_version", 1
        )
        target_folder_id = folder.external_item_id
        if folder_structure_version == CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION:
            target_folder_id = storage.resolve_standard_upload_folder(
                drive_id=folder.external_drive_id,
                root_folder_item_id=folder.external_item_id,
                root_folder_key=TIMESHEET_DOCUMENTATION_FOLDER_KEY,
                nested_folder_key=TIMESHEET_NESTED_FOLDER_KEY,
                folder_structure_version=folder_structure_version,
            )
        uploaded = storage.upload_file_to_folder_without_overwrite(
            drive_id=folder.external_drive_id,
            folder_item_id=target_folder_id,
            filename=file_name,
            content=pdf_content,
            content_type=content_type or "application/pdf",
        )
    except HTTPException as error:
        detail = error.detail if isinstance(error.detail, str) else "Speicherung fehlgeschlagen."
        return {
            "timesheet_document_saved": False,
            "timesheet_document_name": None,
            "timesheet_document_error": detail,
        }

    return {
        "timesheet_document_saved": True,
        "timesheet_document_name": uploaded.get("name") or file_name,
        "timesheet_document_error": None,
    }

@router.get("/{site_id}/removal-plan", response_model=SiteRemovePlan)
def site_removal_plan(
    site_id: int,
    _user: User = Depends(CAN_ADMIN),
    db: Session = Depends(get_db),
) -> SiteRemovePlan:
    return SiteRemovePlan(action=SiteService(db).remove_plan(site_id))


@router.post("/{site_id}/remove", response_model=SiteRemoveResponse)
def remove_site(
    site_id: int,
    current_user: User = Depends(CAN_ADMIN),
    db: Session = Depends(get_db),
) -> SiteRemoveResponse:
    action, site = SiteService(db).remove_site(site_id, current_user.id)
    return SiteRemoveResponse(action=action, site=SiteRead.model_validate(site) if site else None)


@router.delete("/{site_id}", response_model=SiteRemoveResponse)
def delete_site(
    site_id: int,
    current_user: User = Depends(CAN_ADMIN),
    db: Session = Depends(get_db),
) -> SiteRemoveResponse:
    action, site = SiteService(db).remove_site(site_id, current_user.id)
    return SiteRemoveResponse(action=action, site=SiteRead.model_validate(site) if site else None)


@router.post("", response_model=SiteRead, status_code=201)
def create_site(
    payload: SiteCreate,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).create_site(payload, current_user.id)
    return SiteRead.model_validate(site)


@router.patch("/{site_id}", response_model=SiteRead)
def update_site(
    site_id: int,
    payload: SiteUpdate,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).update_site(site_id, payload, current_user.id)
    return SiteRead.model_validate(site)


@router.post("/{site_id}/close", response_model=SiteRead)
def close_site(
    site_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).close_site(site_id, current_user.id)
    return SiteRead.model_validate(site)


@router.post("/{site_id}/check-location", response_model=SiteRead)
def check_site_location(
    site_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).check_location(site_id, current_user.id)
    return SiteRead.model_validate(site)


@router.post("/{site_id}/reactivate", response_model=SiteRead)
def reactivate_site(
    site_id: int,
    current_user: User = Depends(CAN_WRITE),
    db: Session = Depends(get_db),
) -> SiteRead:
    site = SiteService(db).reactivate_site(site_id, current_user.id)
    return SiteRead.model_validate(site)


@router.get("/{site_id}/notes", response_model=SiteNotesRead)
def read_site_notes(site_id: int, response: Response, _user=Depends(CAN_SITES_WRITE), db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "no-store"
    return SiteNoteService(db).read(site_id)


@router.patch("/{site_id}/notes/internal", response_model=SiteNotesRead)
def update_site_internal_notes(site_id: int, payload: SiteInternalNoteUpdate, user=Depends(CAN_SITES_WRITE), db: Session = Depends(get_db)):
    return SiteNoteService(db).update_internal(site_id, payload, user.id)


@router.post("/{site_id}/notes/blocks", response_model=SiteNoteBlockRead, status_code=201)
def create_site_note_block(site_id: int, user=Depends(CAN_SITES_WRITE), db: Session = Depends(get_db)):
    return SiteNoteService(db).create_block(site_id, user.id)


@router.patch("/{site_id}/notes/blocks/{block_id}", response_model=SiteNoteBlockRead)
def update_site_note_block(site_id: int, block_id: int, payload: SiteNoteBlockUpdate, user=Depends(CAN_SITES_WRITE), db: Session = Depends(get_db)):
    return SiteNoteService(db).update_block(site_id, block_id, payload, user.id)


@router.delete("/{site_id}/notes/blocks/{block_id}", status_code=204)
def delete_site_note_block(
    site_id: int, block_id: int, expected_revision: int = Query(..., ge=1),
    user=Depends(CAN_SITES_WRITE), db: Session = Depends(get_db),
):
    SiteNoteService(db).delete_block(site_id, block_id, expected_revision, user.id)
    return Response(status_code=204)
