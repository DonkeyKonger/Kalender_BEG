from datetime import date as Date
from decimal import Decimal
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.orm import Session

from app.api.dependencies import require_business_page, require_roles
from app.api.price_catalog import PriceService, catalog_response
from app.core.database import get_db
from app.models.enums import UserRole
from app.models.project_folder import ProjectFolder
from app.models.user import User
from app.schemas.project_folder import ProjectFolderDocumentItem
from app.services.kilo_catalog import kilo_line_weight
from app.services.kilo_position_pdf import KILO_POSITION_ROW_COUNT, render_kilo_position_pdf
from app.services.mobile_assignment_service import MobileAssignmentService
from app.services.project_folder_count_cache import invalidate_site_counts
from app.services.project_folder_service import ProjectFolderService
from app.services.project_folder_template import standard_child_keys_by_name
from app.services.project_storage_service import ProjectStorageService


router = APIRouter(tags=["kilo-positions"])
OFFICE_PATH = "/sites/{site_id}/kilo-positions"
MOBILE_PATH = "/me/assignments/{assignment_id}/kilo-positions"
Database = Annotated[Session, Depends(get_db)]


class KiloLineInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    position: int = Field(strict=True, ge=1, le=KILO_POSITION_ROW_COUNT)
    article_number: str = Field(min_length=1, max_length=100)
    quantity: Decimal = Field(gt=0, max_digits=16, decimal_places=6)


class KiloSheetInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    folder_item_id: str = Field(min_length=1, max_length=512)
    revision: str = Field(min_length=1, max_length=128)
    sheet: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")
    date: Date
    rows: list[KiloLineInput] = Field(min_length=1, max_length=KILO_POSITION_ROW_COUNT)

    @field_validator("rows")
    @classmethod
    def validate_positions(cls, rows: list[KiloLineInput]) -> list[KiloLineInput]:
        if len({line.position for line in rows}) != len(rows):
            raise ValueError("Jede Positionsnummer darf nur einmal belegt sein.")
        return rows


def resolve_kilo_folder(site_id: int, db: Session, user: User) -> tuple[ProjectFolder, str]:
    folder = ProjectFolderService(db).get_project_folder_for_site_by_key(site_id, "aufmass", user)
    children = standard_child_keys_by_name(folder.site.project_folder_structure_version, "aufmass")
    for name, key in children.items():
        if key == "kilopositionen":
            return folder, name
    raise HTTPException(404, "Dieses Projekt hat keinen Standardordner für Kilopositionen.")


def kilo_folder(
    site_id: int,
    db: Database,
    user: Annotated[User, Depends(require_business_page("sites"))],
) -> tuple[ProjectFolder, str]:
    return resolve_kilo_folder(site_id, db, user)


def mobile_kilo_folder(
    assignment_id: int,
    db: Database,
    user: Annotated[User, Depends(require_roles(UserRole.MONTEUR))],
) -> tuple[ProjectFolder, str]:
    site_id = MobileAssignmentService(db).get_own_assignment_site_id(assignment_id, user)
    return resolve_kilo_folder(site_id, db, user)


Folder = Annotated[tuple[ProjectFolder, str], Depends(kilo_folder)]
MobileFolder = Annotated[tuple[ProjectFolder, str], Depends(mobile_kilo_folder)]


@router.get(OFFICE_PATH + "/catalog")
def get_kilo_catalog(
    request: Request, folder: Folder, service: PriceService, refresh: bool = False,
) -> Response:
    return catalog_response(request, service.kilo_catalog(fresh=refresh))


@router.get(MOBILE_PATH + "/catalog")
def get_mobile_kilo_catalog(
    request: Request, folder: MobileFolder, service: PriceService, refresh: bool = False,
) -> Response:
    return catalog_response(request, service.kilo_catalog(fresh=refresh))


@router.post(MOBILE_PATH, response_model=ProjectFolderDocumentItem, status_code=201)
def save_mobile_kilo_positions(
    payload: KiloSheetInput, folder: MobileFolder, service: PriceService, db: Database,
) -> ProjectFolderDocumentItem:
    return _store_kilo_positions(payload, folder, service, db)


@router.post(OFFICE_PATH, response_model=ProjectFolderDocumentItem, status_code=201)
def save_kilo_positions(
    payload: KiloSheetInput, folder: Folder, service: PriceService, db: Database,
) -> ProjectFolderDocumentItem:
    return _store_kilo_positions(payload, folder, service, db)


def _store_kilo_positions(
    payload: KiloSheetInput, folder: tuple[ProjectFolder, str], service: PriceService, db: Session,
) -> ProjectFolderDocumentItem:
    root, child_name = folder
    storage = ProjectStorageService()
    storage.require_direct_child_folder(
        drive_id=root.external_drive_id, root_folder_item_id=root.external_item_id,
        item_id=payload.folder_item_id, expected_name=child_name,
    )
    catalog = service.kilo_catalog(fresh=True)
    if payload.revision != catalog["revision"]:
        raise HTTPException(409, "Die Artikelstammdaten haben sich geändert. Bitte den Katalog neu laden.")

    articles = {row["article_number"]: row for row in catalog["rows"]}
    rows = []
    for line in payload.rows:
        article = articles.get(line.article_number)
        if article is None:
            raise HTTPException(422, f"Artikel {line.article_number} ist im aktuellen Katalog nicht eindeutig vorhanden.")
        rows.append({
            "position": line.position, "article_number": line.article_number,
            "description": article["description"],
            "quantity": line.quantity, "unit": article["unit"],
            "weight": kilo_line_weight(article, line.quantity),
        })
    pdf = render_kilo_position_pdf(project=root.site.name, sheet=payload.sheet, date=payload.date, rows=rows)
    sheet_name = re.sub(r'[^\w.-]+', "_", payload.sheet).strip("._")
    basename = f"{payload.date:%y%m%d}_Kilopositionen"
    if sheet_name:
        basename += f"_{sheet_name}"
    document = storage.upload_file_to_folder(
        drive_id=root.external_drive_id, folder_item_id=payload.folder_item_id,
        filename=f"{basename}.pdf", content=pdf, content_type="application/pdf", rename_on_conflict=True,
    )
    invalidate_site_counts(db, root.site_id)
    db.commit()
    return ProjectFolderDocumentItem.model_validate(document)
