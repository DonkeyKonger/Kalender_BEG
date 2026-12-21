from datetime import datetime
from typing import Annotated, Any

from pydantic import BaseModel, Field, field_validator


class ProjectSubfolderCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    parent_item_id: str | None = Field(default=None, min_length=1, max_length=512)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        name = value.strip()
        if not name or name.endswith(".") or any(
            char in '\\/:*?"<>|' or ord(char) < 32 for char in name
        ):
            raise ValueError("Bitte einen gültigen Ordnernamen ohne Sonderzeichen oder abschließenden Punkt eingeben.")
        return name


class ProjectDocumentMove(BaseModel):
    target_folder_key: str = Field(min_length=1, max_length=100)
    target_parent_item_id: str | None = Field(default=None, min_length=1, max_length=512)


class ProjectDocumentRename(BaseModel):
    name: str = Field(min_length=1, max_length=255)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        name = value.strip()
        if not name or name.endswith(".") or any(
            char in '\\/:*?"<>|' or ord(char) < 32 for char in name
        ):
            raise ValueError("Bitte einen gültigen Dateinamen ohne Sonderzeichen oder abschließenden Punkt eingeben.")
        return name


class ProjectFolderVisibilityUpdate(BaseModel):
    visible_for_monteurs: bool = Field(strict=True)


class ProjectFolderRead(BaseModel):
    id: int
    site_id: int
    sort_order: int
    name: str
    folder_key: str
    is_active: bool
    external_provider: str | None = None
    external_drive_id: str | None = None
    external_item_id: str | None = None
    external_web_url: str | None = None
    created_at: datetime
    updated_at: datetime
    file_count: int | None = Field(default=None, ge=0)
    visible_for_monteurs: bool = False

    model_config = {"from_attributes": True}


class ProjectFolderDocumentItem(BaseModel):
    id: str
    name: str
    web_url: str | None = None
    size: int | None = None
    created_date_time: str | None = None
    last_modified_date_time: str | None = None
    invoice_version: str | None = None
    is_einvoice: bool | None = None
    mime_type: str | None = None
    file_extension: str | None = None
    standard_folder_key: str | None = None
    is_folder: bool = False
    caption: str | None = None


class ProjectFolderDocumentList(BaseModel):
    folder_key: str
    folder_name: str
    items: list[ProjectFolderDocumentItem]


class ProjectFolderFileCount(BaseModel):
    file_count: int | None = Field(default=None, ge=0)
    refreshing: bool = False


class ProjectPdfPageLayoutItem(BaseModel):
    page: int = Field(strict=True, ge=1)
    rotation: int = Field(strict=True)

    model_config = {"extra": "forbid"}

    @field_validator("rotation")
    @classmethod
    def validate_rotation(cls, value: int) -> int:
        if value not in {0, 90, 180, 270}:
            raise ValueError("Drehung muss 0, 90, 180 oder 270 Grad sein.")
        return value


class ProjectPdfUpdate(BaseModel):
    etag: str = Field(min_length=1, max_length=512)
    annotations: list[dict[str, Any]]
    flatten: bool = False
    page_layout: list[ProjectPdfPageLayoutItem] | None = Field(default=None, min_length=1)
    deleted_pages: list[Annotated[int, Field(strict=True, ge=1)]] | None = None

    model_config = {"extra": "forbid"}


class ProjectPdfAppendUpdate(ProjectPdfUpdate):
    flatten: bool = Field(strict=True)
    page_counts: list[Annotated[int, Field(strict=True, ge=1)]] = Field(min_length=2)

    model_config = {"extra": "forbid"}


class ProjectPdfRestore(BaseModel):
    etag: str = Field(min_length=1, max_length=512)


class ProjectPdfVersion(BaseModel):
    id: str
    modified: str | None = None
    author: str | None = None
    current: bool = False


class ProjectPdfMutationResult(BaseModel):
    etag: str
    item: ProjectFolderDocumentItem
