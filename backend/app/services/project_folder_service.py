from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import UserRole
from app.models.audit_log import AuditLog
from app.models.project_folder import ProjectFolder, ProjectFolderDocumentCaption
from app.models.site import Site
from app.models.user import User
from app.services.project_folder_template import (
    PREVIOUS_V2_FOLDER_NAMES,
    PROJECT_FOLDER_ROLES_BY_KEY,
    get_project_folder_templates,
)
from app.services.project_manager_folder_service import refresh_descendant_links

FULL_ACCESS_ROLES = {UserRole.ADMIN, UserRole.PROJECT_MANAGER, UserRole.OFFICE}


class ProjectFolderService:
    def __init__(self, db: Session) -> None:
        self.db = db

    def create_default_project_folders_for_site(self, site_id: int) -> list[ProjectFolder]:
        site = self._ensure_site_exists(site_id)
        templates = get_project_folder_templates(site.project_folder_structure_version)
        existing = self.db.scalars(
            select(ProjectFolder).where(ProjectFolder.site_id == site_id)
        ).all()
        existing_by_key = {folder.folder_key: folder for folder in existing}
        for template in templates:
            folder = existing_by_key.get(template["folder_key"])
            if folder is None:
                continue
            if folder.name != template["name"]:
                folder.name = template["name"]
            if (
                site.project_folder_structure_version == 2
                and folder.folder_key in PREVIOUS_V2_FOLDER_NAMES
                and folder.sort_order != template["sort_order"]
            ):
                folder.sort_order = template["sort_order"]
        created = []
        for template in templates:
            if template["folder_key"] in existing_by_key:
                continue
            folder = ProjectFolder(
                site_id=site_id,
                sort_order=template["sort_order"],
                name=template["name"],
                folder_key=template["folder_key"],
                is_active=True,
            )
            self.db.add(folder)
            created.append(folder)
        if created or existing:
            self.db.flush()
        return sorted([*existing, *created], key=lambda folder: folder.sort_order)

    def attach_external_subfolders_for_site(
        self,
        site_id: int,
        subfolders: list[dict[str, Any]],
        *,
        drive_id: str | None,
    ) -> None:
        folders = self.create_default_project_folders_for_site(site_id)
        folders_by_key = {folder.folder_key: folder for folder in folders}
        folders_by_sort_order = {folder.sort_order: folder for folder in folders}
        for subfolder in subfolders:
            folder_key = subfolder.get("folder_key")
            has_folder_key = isinstance(folder_key, str)
            folder = folders_by_key.get(folder_key) if has_folder_key else None
            sort_order = subfolder.get("sort_order")
            if not has_folder_key and isinstance(sort_order, int):
                folder = folders_by_sort_order.get(sort_order)
            if folder is None:
                continue
            if (
                folder.folder_key in PREVIOUS_V2_FOLDER_NAMES
                and folder.site.project_folder_structure_version == 2
                and folder.external_item_id
                and folder.external_item_id == subfolder.get("id")
                and folder.external_drive_id == drive_id
                and folder.external_web_url != subfolder.get("web_url")
            ):
                refresh_descendant_links(self.db, folder.external_web_url, subfolder.get("web_url"))
            folder.external_provider = "sharepoint"
            folder.external_drive_id = drive_id
            folder.external_item_id = subfolder.get("id")
            folder.external_web_url = subfolder.get("web_url")
        self.db.flush()

    def get_visible_project_folders_for_site(
        self, site_id: int, current_user: User
    ) -> list[ProjectFolder]:
        self.create_default_project_folders_for_site(site_id)
        folders = self.db.scalars(
            select(ProjectFolder)
            .where(ProjectFolder.site_id == site_id, ProjectFolder.is_active.is_(True))
            .order_by(ProjectFolder.sort_order, ProjectFolder.id)
        ).all()
        return [
            folder for folder in folders if user_can_access_project_folder(current_user, folder)
        ]

    def get_project_folder(self, folder_id: int, current_user: User) -> ProjectFolder:
        folder = self.db.get(ProjectFolder, folder_id)
        if folder is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Projektordner nicht gefunden.")
        if not user_can_access_project_folder(current_user, folder):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Keine Berechtigung fuer diesen Projektordner."
            )
        return folder

    def get_project_folder_for_site_by_key(
        self, site_id: int, folder_key: str, current_user: User
    ) -> ProjectFolder:
        self.create_default_project_folders_for_site(site_id)
        folder = self.db.scalar(
            select(ProjectFolder).where(
                ProjectFolder.site_id == site_id,
                ProjectFolder.folder_key == folder_key,
                ProjectFolder.is_active.is_(True),
            )
        )
        if folder is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Projektordner nicht gefunden.")
        if not user_can_access_project_folder(current_user, folder):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Keine Berechtigung fuer diesen Projektordner."
            )
        return folder

    def update_monteur_visibility(
        self, site_id: int, folder_key: str, visible: bool, current_user: User
    ) -> ProjectFolder:
        if current_user.role not in FULL_ACCESS_ROLES:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Keine Berechtigung zur Ordnerfreigabe.")
        folder = self.get_project_folder_for_site_by_key(site_id, folder_key, current_user)
        if folder_key not in PROJECT_FOLDER_ROLES_BY_KEY:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Projektordner nicht gefunden.")
        previous = role_can_access_project_folder(UserRole.MONTEUR, folder)
        folder.monteur_visibility_override = visible
        if previous != visible:
            self.db.add(AuditLog(
                user_id=current_user.id,
                action="project_folder_visibility_updated",
                entity_type="project_folder",
                entity_id=folder.id,
                old_value_json={"visible_for_monteurs": previous},
                new_value_json={"visible_for_monteurs": visible, "site_id": site_id},
            ))
        self.db.commit()
        self.db.refresh(folder)
        return folder

    def add_document_captions(
        self,
        *,
        site_id: int,
        folder_key: str,
        items: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        item_ids = [str(item.get("id")) for item in items if item.get("id")]
        if not item_ids:
            return [{**item, "caption": None} for item in items]
        captions = self.db.scalars(
            select(ProjectFolderDocumentCaption).where(
                ProjectFolderDocumentCaption.site_id == site_id,
                ProjectFolderDocumentCaption.folder_key == folder_key,
                ProjectFolderDocumentCaption.external_item_id.in_(item_ids),
            )
        ).all()
        caption_by_item_id = {
            record.external_item_id: record.caption for record in captions
        }
        return [
            {**item, "caption": caption_by_item_id.get(str(item.get("id")))}
            for item in items
        ]

    def update_document_caption(
        self,
        *,
        site_id: int,
        folder_key: str,
        item_id: str,
        caption: str | None,
    ) -> str | None:
        record = self.db.scalar(
            select(ProjectFolderDocumentCaption).where(
                ProjectFolderDocumentCaption.site_id == site_id,
                ProjectFolderDocumentCaption.folder_key == folder_key,
                ProjectFolderDocumentCaption.external_item_id == item_id,
            )
        )
        if caption is None:
            if record is not None:
                self.db.delete(record)
                self.db.commit()
            return None
        if record is None:
            record = ProjectFolderDocumentCaption(
                site_id=site_id,
                folder_key=folder_key,
                external_item_id=item_id,
                caption=caption,
            )
            self.db.add(record)
        else:
            record.caption = caption
        self.db.commit()
        return caption

    def _ensure_site_exists(self, site_id: int) -> Site:
        site = self.db.get(Site, site_id)
        if site is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Baustelle nicht gefunden.")
        return site


def user_can_access_project_folder(user: User, project_folder: ProjectFolder) -> bool:
    return role_can_access_project_folder(user.role, project_folder)


def role_can_access_project_folder(role: UserRole, project_folder: ProjectFolder) -> bool:
    if not project_folder.is_active:
        return False
    if role in FULL_ACCESS_ROLES:
        return True
    roles = PROJECT_FOLDER_ROLES_BY_KEY.get(project_folder.folder_key)
    if roles is None:
        return False
    if role == UserRole.MONTEUR and project_folder.monteur_visibility_override is not None:
        return project_folder.monteur_visibility_override
    return role.value in roles
