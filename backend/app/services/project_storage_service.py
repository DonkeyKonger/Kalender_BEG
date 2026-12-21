from __future__ import annotations

import logging
import re
from collections.abc import Iterator
from time import monotonic
from datetime import UTC, datetime
from importlib import resources
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

from fastapi import HTTPException, status
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select

from app.core.config import settings
from app.models.project_folder import ProjectFolder
from app.services.microsoft_graph_client import (
    MicrosoftGraphClient,
    MicrosoftGraphConfigError,
    MicrosoftGraphRequestError,
)
from app.services.pdf_invoice import invoice_status, verify_pdf_restore
from app.services.project_pdf_invoice_cache import get_or_scan_invoice, invoice_version_key
from app.services.project_folder_template import (
    CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION,
    LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    PREVIOUS_V2_FOLDER_NAMES,
    PROJECT_FOLDER_TEMPLATE_V2,
    SUBCONTRACTOR_FOLDER_KEY,
    get_nested_project_folder_templates,
    get_project_folder_templates,
)

PROJECT_FOLDER_STATUS_DISABLED = "disabled"
PROJECT_FOLDER_STATUS_CREATED = "created"
PROJECT_FOLDER_STATUS_ERROR = "error"
PROJECT_FOLDER_ARCHIVE_FOLDER_NAME = "Archiv"
MAX_PROJECT_FOLDER_NAME_LENGTH = 120
MAX_PROJECT_FILE_NAME_LENGTH = 255
MATERIAL_ORDER_FOLDER_KEY = "lagerbestellungen"
MATERIAL_ORDER_TEMPLATE_FILENAME = "Materialschein_Formular_Master.pdf"
MATERIAL_ORDER_TEMPLATE_RESOURCE = (
    "templates/project_folders/Materialschein_Formular_Master.pdf"
)
EXTRA_WORK_ARCHIVE_FOLDER_KEY = "zusatzauftraege"

LOGGER = logging.getLogger(__name__)


class ProjectStorageService:
    def __init__(self, graph_client: MicrosoftGraphClient | None = None, config=settings, db=None) -> None:
        self.config = config
        self.graph_client = graph_client or MicrosoftGraphClient(config=config)
        self.db = db

    def test_project_storage_connection(self) -> dict[str, Any]:
        diagnostics: dict[str, Any] = {
            "connected": False,
            "graph_enabled": self.config.ms_graph_enabled,
            "config_loaded": False,
            "token_request_attempted": False,
            "token_acquired": False,
            "drive_check_attempted": False,
            "drive_check_status": None,
            "root_folder_check_attempted": False,
            "root_folder_check_status": None,
            "site_check_attempted": False,
            "site_check_status": None,
            "token_audience": None,
            "authorization_header_present": False,
            "authorization_header_scheme": None,
            "graph_base_url_used": self.config.ms_graph_base_url.rstrip("/"),
            "drive_url_shape": None,
            "microsoft_error_code": None,
            "microsoft_error_message_short": None,
            "failed_step": None,
        }
        if not self.config.ms_graph_enabled:
            return {
                **diagnostics,
                "reason": "MS_GRAPH_ENABLED is false",
            }

        missing = self._missing_project_config()
        if missing:
            return {
                **diagnostics,
                "config_loaded": False,
                "reason": "Missing Microsoft Graph configuration.",
                "missing_config": missing,
            }
        diagnostics["config_loaded"] = True

        try:
            diagnostics["token_request_attempted"] = True
            self.graph_client.get_access_token()
            diagnostics["token_acquired"] = True
            diagnostics["token_audience"] = getattr(self.graph_client, "token_audience", None)

            diagnostics["drive_check_attempted"] = True
            diagnostics["drive_url_shape"] = (
                f"GET {self.config.ms_graph_base_url.rstrip('/')}/drives/{{drive_id}}"
            )
            drive = self.graph_client.get(f"/drives/{self.config.ms_project_drive_id}")
            diagnostics["drive_check_status"] = 200

            diagnostics["root_folder_check_attempted"] = True
            root_folder = self.graph_client.get(
                f"/drives/{self.config.ms_project_drive_id}/items/{self.config.ms_project_root_folder_id}"
            )
            diagnostics["root_folder_check_status"] = 200

            site = None
            if self.config.ms_project_site_id:
                diagnostics["site_check_attempted"] = True
                site = self.graph_client.get(f"/sites/{self.config.ms_project_site_id}")
                diagnostics["site_check_status"] = 200
        except MicrosoftGraphConfigError as error:
            return {
                **diagnostics,
                "reason": "Missing Microsoft Graph configuration.",
                "missing_config": error.missing_config,
                "failed_step": "config",
            }
        except MicrosoftGraphRequestError as error:
            failed_step = _failed_step(diagnostics)
            request_diagnostics = getattr(error, "diagnostics", {})
            if isinstance(request_diagnostics, dict):
                diagnostics.update(request_diagnostics)
            return {
                **diagnostics,
                "reason": str(error),
                "status_code": error.status_code,
                "safe_error_code": error.error_code,
                "microsoft_error_code": error.error_code,
                "microsoft_error_message_short": error.error_message_short,
                "failed_step": failed_step,
                f"{failed_step}_error_status_code": error.status_code,
            }

        return {
            **diagnostics,
            "connected": True,
            "drive": _resource_summary(drive),
            "root_folder": _resource_summary(root_folder),
            "site": _resource_summary(site) if site else None,
        }

    def create_test_project_folder(self) -> dict[str, Any]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not self.config.ms_graph_create_test_folders_enabled:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Test folder creation is disabled. "
                "Set MS_GRAPH_CREATE_TEST_FOLDERS_ENABLED=true to allow this admin test.",
            )
        missing = self._missing_project_config()
        if missing:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"Missing Microsoft Graph configuration: {', '.join(missing)}",
            )

        timestamp = datetime.now(UTC).strftime("%Y%m%d_%H%M%S")
        root_name = f"_TEST_Kalender_Graph_Integration_{timestamp}"
        root_folder = self._create_folder(self.config.ms_project_root_folder_id, root_name)
        root_folder_id = root_folder.get("id")
        if not isinstance(root_folder_id, str) or not root_folder_id:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Microsoft Graph did not return folder id.")

        subfolders = []
        top_level_folders: dict[str, dict[str, Any]] = {}
        for template in get_project_folder_templates(CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION):
            folder_name = _project_subfolder_name(template)
            created = self._create_folder(root_folder_id, folder_name)
            top_level_folders[str(template["folder_key"])] = created
            subfolders.append(
                {
                    "folder_key": template["folder_key"],
                    "sort_order": template["sort_order"],
                    "name": folder_name,
                    "id": created.get("id"),
                    "web_url": created.get("webUrl"),
                }
            )
        nested_subfolders = self._ensure_nested_project_folders(
            top_level_folders,
            folder_structure_version=CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION,
        )

        return {
            "created": True,
            "root_folder": {
                "id": root_folder.get("id"),
                "name": root_folder.get("name"),
                "web_url": root_folder.get("webUrl"),
            },
            "subfolders": subfolders,
            "nested_subfolders": nested_subfolders,
        }

    def create_project_folder_for_site(
        self,
        *,
        site_id: int,
        site_number: str | None,
        site_name: str | None,
        project_manager_name: str | None = None,
        project_manager_id: int | None = None,
        is_archived: bool = False,
        existing_folder_id: str | None = None,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> dict[str, Any]:
        return self.sync_project_folder_for_site(
            site_id=site_id,
            site_number=site_number,
            site_name=site_name,
            project_manager_name=project_manager_name,
            project_manager_id=project_manager_id,
            is_archived=is_archived,
            existing_folder_id=existing_folder_id,
            folder_structure_version=folder_structure_version,
        )

    def sync_project_folder_for_site(
        self,
        *,
        site_id: int,
        site_number: str | None,
        site_name: str | None,
        project_manager_name: str | None,
        project_manager_id: int | None = None,
        is_archived: bool = False,
        existing_folder_id: str | None = None,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> dict[str, Any]:
        if not self.config.ms_graph_enabled or not self.config.ms_graph_create_project_folders_enabled:
            return {"status": PROJECT_FOLDER_STATUS_DISABLED}

        missing = self._missing_project_config()
        if missing:
            return {
                "status": PROJECT_FOLDER_STATUS_ERROR,
                "error": f"Missing Microsoft Graph configuration: {', '.join(missing)}",
            }

        templates = get_project_folder_templates(folder_structure_version)
        target = project_folder_target(
            site_id=site_id,
            site_number=site_number,
            site_name=site_name,
            project_manager_name=project_manager_name,
            project_manager_id=project_manager_id,
            is_archived=is_archived,
        )
        folder_name = target["site_folder_name"]
        root_folder: dict[str, Any] | None = None
        try:
            parent_folder_id = self.config.ms_project_root_folder_id
            if is_archived:
                archive_folder = self._ensure_folder(
                    parent_folder_id,
                    PROJECT_FOLDER_ARCHIVE_FOLDER_NAME,
                )
                parent_folder_id = _folder_id_or_raise(archive_folder)

            project_manager_folder = self.resolve_project_manager_folder(
                parent_id=parent_folder_id,
                name=target["project_manager_folder_name"],
                person_id=project_manager_id,
            )
            target["target_path"][-2] = project_manager_folder.get("name") or target["project_manager_folder_name"]
            parent_folder_id = _folder_id_or_raise(project_manager_folder)

            root_folder = self._resolve_site_folder(
                target_parent_item_id=parent_folder_id,
                folder_name=folder_name,
                existing_folder_id=existing_folder_id,
            )
            root_folder_id = root_folder.get("id")
            if not isinstance(root_folder_id, str) or not root_folder_id:
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Microsoft Graph did not return folder id.")

            subfolders = []
            top_level_folders: dict[str, dict[str, Any]] = {}
            updated = {}
            for template in templates:
                if folder_structure_version == 2 and template["folder_key"] == SUBCONTRACTOR_FOLDER_KEY:
                    updated = self.ensure_v2_numbered_folders(site_id, root_folder_id)
                subfolder_name = _project_subfolder_name(template)
                created = updated.get(template["folder_key"]) or self._ensure_folder(root_folder_id, subfolder_name)
                top_level_folders[str(template["folder_key"])] = created
                subfolders.append(
                    {
                        "folder_key": template["folder_key"],
                        "sort_order": template["sort_order"],
                        "name": subfolder_name,
                        "id": created.get("id"),
                        "web_url": created.get("webUrl"),
                    }
                )
                if template.get("folder_key") == MATERIAL_ORDER_FOLDER_KEY:
                    material_order_folder_id = _folder_id_or_raise(created)
                    try:
                        self._ensure_material_order_template(material_order_folder_id)
                    except Exception:
                        LOGGER.exception(
                            "Material order template upload failed for site %s in folder %s.",
                            site_id,
                            material_order_folder_id,
                        )
            nested_subfolders = self._ensure_nested_project_folders(
                top_level_folders, folder_structure_version=folder_structure_version
            )
        except HTTPException as error:
            return {
                "status": PROJECT_FOLDER_STATUS_ERROR,
                "folder_id": root_folder.get("id") if root_folder else None,
                "folder_name": root_folder.get("name") if root_folder else folder_name,
                "web_url": root_folder.get("webUrl") if root_folder else None,
                "error": _safe_http_error_detail(error),
            }

        return {
            "status": PROJECT_FOLDER_STATUS_CREATED,
            "folder_id": root_folder.get("id"),
            "folder_name": root_folder.get("name"),
            "web_url": root_folder.get("webUrl"),
            "drive_id": self.config.ms_project_drive_id,
            "target_path": target["target_path"],
            "subfolders": subfolders,
            "nested_subfolders": nested_subfolders,
        }

    def ensure_v2_numbered_folders(self, site_id: int, root_id: str) -> dict[str, dict[str, Any]]:
        """Resolve roots 11–14 by identity before changing any of their SharePoint names."""
        names = {
            entry["folder_key"]: _project_subfolder_name(entry)
            for entry in PROJECT_FOLDER_TEMPLATE_V2
            if entry["folder_key"] in PREVIOUS_V2_FOLDER_NAMES or entry["folder_key"] == SUBCONTRACTOR_FOLDER_KEY
        }
        bindings = {}
        if self.db is not None:
            rows = self.db.scalars(select(ProjectFolder).where(
                ProjectFolder.site_id == site_id, ProjectFolder.folder_key.in_(names)
            ).order_by(ProjectFolder.id).with_for_update().execution_options(populate_existing=True))
            bindings = {row.folder_key: row for row in rows}

        collection = f"/drives/{self.config.ms_project_drive_id}/items/{quote(root_id, safe='')}/children"
        children = list(self._iter_children(collection, "id,name,webUrl,folder,parentReference,remoteItem"))
        resolved = {}
        for key, name in names.items():
            candidates = {name.casefold(), PREVIOUS_V2_FOLDER_NAMES.get(key, name).casefold()}
            matches = [item for item in children if str(item.get("name")).casefold() in candidates]
            if len(matches) > 1:
                raise HTTPException(409, f"Mehrdeutige Zuordnung für {name}. Keine automatische Zusammenführung.")
            item = matches[0] if matches else None
            if item and (
                not item.get("id") or not isinstance(item.get("folder"), dict) or item.get("remoteItem")
                or _parent_reference_id(item) != root_id
            ):
                raise HTTPException(409, f"{name} ist kein direkter Projektordner.")
            binding = bindings.get(key)
            if binding and (
                (binding.external_drive_id and binding.external_drive_id != self.config.ms_project_drive_id)
                or (binding.external_item_id and (not item or binding.external_item_id != item["id"]))
            ):
                raise HTTPException(409, f"Verknüpfter Ordner für {name} fehlt oder wurde verschoben.")
            if item:
                resolved[key] = item

        # A retry can find a mix of old and new names after a partial Graph failure.
        for key, name in names.items():
            item = resolved.get(key)
            if not item:
                resolved[key] = self._create_folder(root_id, name)
            elif item["name"].casefold() != name.casefold():
                renamed = self._move_or_rename_folder(item_id=item["id"], folder_name=name)
                if renamed.get("id") != item["id"]:
                    raise HTTPException(502, "SharePoint hat die Ordner-ID beim Umbenennen nicht bestätigt.")
                resolved[key] = renamed
            _folder_id_or_raise(resolved[key])
        return resolved

    def upload_extra_work_archive_pdf(
        self,
        *,
        project_folder_item_id: str | None,
        filename: str,
        content: bytes,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> dict[str, Any]:
        """Store the current extra-work PDF at its stable project archive path.

        Graph's path-based PUT replaces the existing file with the same name. This
        keeps retries idempotent and prevents SharePoint from creating suffixes such
        as ``(1)``.
        """
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not self.config.ms_graph_create_project_folders_enabled:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "Project folder creation is disabled.",
            )
        if not project_folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Projektordner ist noch nicht angebunden.",
            )

        missing = self._missing_project_config()
        if missing:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"Missing Microsoft Graph configuration: {', '.join(missing)}",
            )

        archive_folder = self._ensure_nested_project_folder(
            project_folder_item_id,
            EXTRA_WORK_ARCHIVE_FOLDER_KEY,
            folder_structure_version=folder_structure_version,
        )
        return self.upload_file_to_folder(
            drive_id=self.config.ms_project_drive_id,
            folder_item_id=_folder_id_or_raise(archive_folder),
            filename=filename,
            content=content,
            content_type="application/pdf",
        )

    def list_folder_children(self, *, drive_id: str | None, folder_item_id: str | None) -> list[dict[str, Any]]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )

        collection = f"/drives/{quote(drive_id, safe='')}/items/{quote(folder_item_id, safe='')}/children"
        fields = "id,name,webUrl,size,eTag,createdDateTime,lastModifiedDateTime,file,folder"
        documents = []
        for item in self._iter_children(collection, fields):
            document = _document_item(item)
            etag = item.get("eTag") or item.get("@odata.etag")
            if (
                document["file_extension"] == "pdf" and document["id"]
                and isinstance(etag, str) and etag
            ):
                document["invoice_version"] = invoice_version_key(drive_id, document["id"], etag)
            documents.append(document)
        return documents

    def count_folder_files(self, *, drive_id: str | None, folder_item_id: str | None) -> int:
        """Count files in this tree, never folders or remote shortcuts; fail rather than return a partial count."""
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "SharePoint-Ordner ist noch nicht angebunden.")
        pending = [folder_item_id]
        seen_items = {folder_item_id}
        count = 0
        deadline = monotonic() + 20
        base_url = self.config.ms_graph_base_url.rstrip("/")
        while pending:
            item_id = pending.pop()
            children_path = f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}/children"
            path = children_path + "?$select=id,file,folder,remoteItem"
            seen_pages: set[str] = set()
            while path:
                if monotonic() > deadline or path in seen_pages:
                    raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Dateianzahl konnte nicht vollständig ermittelt werden.")
                seen_pages.add(path)
                try:
                    response = self.graph_client.get(path)
                except MicrosoftGraphRequestError as error:
                    raise _safe_graph_files_exception(error) from error
                items = response.get("value")
                if not isinstance(items, list):
                    raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Ungültige Dateiliste von SharePoint.")
                for item in items:
                    if not isinstance(item, dict) or item.get("remoteItem") is not None:
                        continue
                    child_id = item.get("id")
                    if not isinstance(child_id, str) or not child_id or child_id in seen_items:
                        continue
                    seen_items.add(child_id)
                    if isinstance(item.get("folder"), dict):
                        pending.append(child_id)
                    elif isinstance(item.get("file"), dict):
                        count += 1
                next_link = response.get("@odata.nextLink")
                if next_link:
                    # Accept only pages of this exact collection, never arbitrary URLs.
                    prefix = base_url + children_path + "?"
                    if not isinstance(next_link, str) or not next_link.startswith(prefix):
                        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Ungültige Folgeseite von SharePoint.")
                    path = next_link[len(base_url):]
                else:
                    path = ""
        return count

    def list_folder_item_children(
        self,
        *,
        drive_id: str | None,
        root_folder_item_id: str | None,
        item_id: str,
    ) -> list[dict[str, Any]]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not root_folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )

        folder_item = self._get_descendant_drive_item(
            drive_id=drive_id,
            root_folder_item_id=root_folder_item_id,
            item_id=item_id,
        )
        if not isinstance(folder_item.get("folder"), dict):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ausgewähltes Element ist kein Ordner.")
        return self.list_folder_children(drive_id=drive_id, folder_item_id=item_id)

    def resolve_upload_folder(
        self,
        *,
        drive_id: str | None,
        root_folder_item_id: str | None,
        parent_item_id: str,
    ) -> str:
        """Only allow uploads into folders within the authorized standard folder."""
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not root_folder_item_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "SharePoint-Ordner ist noch nicht angebunden.")
        parent = self._get_descendant_drive_item(
            drive_id=drive_id, root_folder_item_id=root_folder_item_id, item_id=parent_item_id,
        )
        if not isinstance(parent.get("folder"), dict):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ausgewähltes Element ist kein Ordner.")
        return parent_item_id

    def resolve_standard_upload_folder(
        self,
        *,
        drive_id: str | None,
        root_folder_item_id: str | None,
        root_folder_key: str,
        nested_folder_key: str | None,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> str:
        """Resolve one template-defined child below an already authorized root."""
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not root_folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )
        if drive_id != self.config.ms_project_drive_id:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "SharePoint-Ordnerzuordnung stimmt nicht mit dem Projektlaufwerk überein.",
            )

        roots_by_key = {
            str(item["folder_key"]): item
            for item in get_project_folder_templates(folder_structure_version)
        }
        if root_folder_key not in roots_by_key:
            raise HTTPException(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "Unbekannter Standard-Projektordner.",
            )
        if nested_folder_key is None:
            return root_folder_item_id

        nested_by_key = {
            str(item["folder_key"]): item
            for item in get_nested_project_folder_templates(folder_structure_version)
        }
        template = nested_by_key.get(nested_folder_key)
        if template is None or template["parent_folder_key"] != root_folder_key:
            raise HTTPException(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                "Unbekannter untergeordneter Standard-Projektordner.",
            )
        folder = self._ensure_folder(root_folder_item_id, str(template["name"]))
        return _folder_id_or_raise(folder)

    def create_subfolder(
        self,
        *,
        drive_id: str | None,
        root_folder_item_id: str | None,
        parent_item_id: str | None,
        name: str,
    ) -> dict[str, Any]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not root_folder_item_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "SharePoint-Ordner ist noch nicht angebunden.")
        parent_id = parent_item_id or root_folder_item_id
        parent = self._get_descendant_drive_item(
            drive_id=drive_id, root_folder_item_id=root_folder_item_id, item_id=parent_id,
        )
        if not isinstance(parent.get("folder"), dict):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ausgewähltes Element ist kein Ordner.")
        try:
            created = self.graph_client.post(
                f"/drives/{quote(drive_id, safe='')}/items/{quote(parent_id, safe='')}/children",
                {"name": name, "folder": {}, "@microsoft.graph.conflictBehavior": "fail"},
            )
        except MicrosoftGraphRequestError as error:
            if error.status_code == 409:
                raise HTTPException(status.HTTP_409_CONFLICT, "Ein Element mit diesem Namen existiert bereits. Bitte einen anderen Namen wählen.") from error
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Ordner konnte in SharePoint nicht erstellt werden. Bitte Namen und Berechtigung prüfen und erneut versuchen.") from error
        return _document_item(created)

    def download_file_from_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
        prefer_photo_thumbnail: bool = False,
    ) -> dict[str, Any]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )

        document = self.get_file_item_from_folder(
            drive_id=drive_id,
            folder_item_id=folder_item_id,
            item_id=item_id,
        )

        encoded_item_id = quote(item_id, safe="")
        if prefer_photo_thumbnail:
            try:
                # Keep the UI's 320px previews; fetch a larger prepared source
                # instead of transferring/decoding the full camera original.
                content, content_type = self.graph_client.get_content(
                    f"/drives/{drive_id}/items/{encoded_item_id}/thumbnails/0/largeSquare/content"
                )
                if _usable_photo_preview(content, content_type):
                    return {
                        "content": content,
                        "content_type": content_type,
                        "filename": document.get("name") or "download",
                    }
            except MicrosoftGraphRequestError as error:
                # Some formats/new uploads do not have a generated thumbnail yet.
                # Never retry authorization failures, throttling or outages as a
                # more expensive original download.
                if error.status_code not in {400, 404, 415, 501}:
                    raise _safe_graph_files_exception(error) from error
        try:
            content, content_type = self.graph_client.get_content(
                f"/drives/{drive_id}/items/{encoded_item_id}/content"
            )
        except MicrosoftGraphRequestError as error:
            raise _safe_graph_files_exception(error) from error

        return {
            "content": content,
            "content_type": content_type or document.get("mime_type") or "application/octet-stream",
            "filename": document.get("name") or "download",
        }

    def get_file_item_from_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
    ) -> dict[str, Any]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )

        drive_item = self._get_descendant_drive_item(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item_id=item_id,
        )
        if isinstance(drive_item.get("folder"), dict):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ordner können nicht heruntergeladen werden.")
        return _document_item(drive_item)

    def pdf_invoice_status(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
        expected_version: str | None = None,
    ) -> bool | None:
        drive_id, folder_item_id = self._require_pdf_storage(drive_id, folder_item_id)
        # Recheck folder membership and version even for cached results.
        item = self._get_pdf_drive_item(
            drive_id=drive_id, root_folder_item_id=folder_item_id, item_id=item_id
        )
        etag = _require_pdf_item(item)
        version = invoice_version_key(drive_id, item_id, etag)
        if expected_version is not None and version != expected_version:
            raise HTTPException(status.HTTP_409_CONFLICT, "Die PDF-Datei wurde zwischenzeitlich geändert.")

        def load_pdf() -> bytes:
            return self._read_pdf_snapshot(drive_id, folder_item_id, item_id, item, etag)["content"]

        if self.db is None:
            return invoice_status(load_pdf())
        return get_or_scan_invoice(self.db, version, load_pdf)

    def read_pdf_from_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
        expected_etag: str | None = None,
        version_id: str | None = None,
    ) -> dict[str, Any]:
        """Read one stable PDF snapshot from an authorized project folder."""
        drive_id, folder_item_id = self._require_pdf_storage(drive_id, folder_item_id)
        item = self._get_pdf_drive_item(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item_id=item_id,
        )
        etag = _require_pdf_item(item, expected_etag=expected_etag)
        return self._read_pdf_snapshot(drive_id, folder_item_id, item_id, item, etag, version_id)

    def _read_pdf_snapshot(
        self, drive_id: str, folder_item_id: str, item_id: str, item: dict[str, Any],
        etag: str, version_id: str | None = None,
    ) -> dict[str, Any]:
        encoded_drive_id = quote(drive_id, safe="")
        encoded_item_id = quote(item_id, safe="")
        content_path = f"/drives/{encoded_drive_id}/items/{encoded_item_id}"
        if version_id is not None:
            content_path += f"/versions/{quote(version_id, safe='')}"
        content_path += "/content"
        try:
            content, _content_type = self.graph_client.get_content(content_path)
        except MicrosoftGraphRequestError as error:
            raise _safe_pdf_graph_exception(error, action="PDF konnte nicht geladen werden") from error
        _require_pdf_content(content)

        # A content request can race with a replacement. Only return bytes when
        # the current item still has the version advertised to the caller.
        fresh_item = self._get_pdf_drive_item(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item_id=item_id,
        )
        _require_pdf_item(fresh_item, expected_etag=etag)
        return {
            "content": content,
            "etag": etag,
            "filename": item.get("name") or "Dokument.pdf",
            "item": _document_item(item),
        }

    def list_pdf_versions(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
    ) -> list[dict[str, Any]]:
        drive_id, folder_item_id = self._require_pdf_storage(drive_id, folder_item_id)
        item = self._get_pdf_drive_item(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item_id=item_id,
        )
        _require_pdf_item(item)
        versions = self._load_pdf_versions(drive_id=drive_id, item_id=item_id)
        result: list[dict[str, Any]] = []
        for index, version in enumerate(versions):
            version_id = version.get("id")
            if not isinstance(version_id, str) or not version_id:
                raise HTTPException(
                    status.HTTP_502_BAD_GATEWAY,
                    "OneDrive lieferte eine ungültige PDF-Version.",
                )
            result.append(
                {
                    "id": version_id,
                    "modified": version.get("lastModifiedDateTime")
                    if isinstance(version.get("lastModifiedDateTime"), str)
                    else None,
                    "author": _version_author(version),
                    # Microsoft Graph returns drive item versions newest first.
                    "current": bool(version.get("current", index == 0)),
                }
            )
        return result

    def save_pdf_to_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
        expected_etag: str,
        content: bytes,
        flatten: bool,
    ) -> dict[str, Any]:
        drive_id, folder_item_id = self._require_pdf_storage(drive_id, folder_item_id)
        _require_pdf_content(content)
        item = self._get_pdf_drive_item(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item_id=item_id,
        )
        _require_pdf_item(item, expected_etag=expected_etag)
        if flatten:
            return self._save_flattened_pdf_copy(
                drive_id=drive_id,
                folder_item_id=folder_item_id,
                source_item=item,
                content=content,
            )

        # Replacing the existing drive item is what creates a OneDrive version.
        # Refuse the mutation if the version-history API is unavailable.
        self._load_pdf_versions(drive_id=drive_id, item_id=item_id, check_only=True)
        try:
            updated = self.graph_client.put_content(
                f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}/content",
                content,
                content_type="application/pdf",
                if_match=expected_etag,
            )
        except MicrosoftGraphRequestError as error:
            raise _safe_pdf_graph_exception(error, action="PDF konnte nicht gespeichert werden") from error
        return _pdf_mutation_result(updated, source_item_id=item_id, require_new_item=False)

    def restore_pdf_version(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
        version_id: str,
        expected_etag: str,
    ) -> dict[str, Any]:
        historical = self.read_pdf_from_folder(
            drive_id=drive_id,
            folder_item_id=folder_item_id,
            item_id=item_id,
            version_id=version_id,
            expected_etag=expected_etag,
        )
        current = self.read_pdf_from_folder(
            drive_id=drive_id,
            folder_item_id=folder_item_id,
            item_id=item_id,
            expected_etag=expected_etag,
        )
        verify_pdf_restore(current["content"], historical["content"])
        return self.save_pdf_to_folder(
            drive_id=drive_id,
            folder_item_id=folder_item_id,
            item_id=item_id,
            expected_etag=expected_etag,
            content=historical["content"],
            flatten=False,
        )

    def _require_pdf_storage(
        self, drive_id: str | None, folder_item_id: str | None
    ) -> tuple[str, str]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )
        return drive_id, folder_item_id

    def _get_pdf_drive_item(
        self,
        *,
        drive_id: str,
        root_folder_item_id: str,
        item_id: str,
    ) -> dict[str, Any]:
        try:
            item = self.graph_client.get(
                f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}"
                "?$select=id,name,webUrl,size,eTag,createdDateTime,lastModifiedDateTime,"
                "file,folder,parentReference,remoteItem"
            )
        except MicrosoftGraphRequestError as error:
            raise _safe_pdf_graph_exception(error, action="PDF-Metadaten konnten nicht geladen werden") from error
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("id"), str)
            or not item.get("id")
        ):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF-Datei nicht gefunden.")
        parent_reference = item.get("parentReference")
        parent_drive_id = (
            parent_reference.get("driveId") if isinstance(parent_reference, dict) else None
        )
        if parent_drive_id is not None and parent_drive_id != drive_id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF-Datei nicht gefunden.")
        if item.get("id") != root_folder_item_id and not self._is_item_inside_folder(
            drive_id=drive_id,
            root_folder_item_id=root_folder_item_id,
            item=item,
        ):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "PDF-Datei nicht gefunden.")
        return item

    def _load_pdf_versions(
        self, *, drive_id: str, item_id: str, check_only: bool = False
    ) -> list[dict[str, Any]]:
        collection = f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}/versions"
        path = collection + ("?$select=id" if check_only else "?$select=id,lastModifiedDateTime,lastModifiedBy")
        versions: list[dict[str, Any]] = []
        seen: set[str] = set()
        while path:
            if path in seen or len(seen) >= 100:
                raise HTTPException(502, "Versionsverlauf konnte nicht vollständig geladen werden.")
            seen.add(path)
            try:
                response = self.graph_client.get(path)
            except MicrosoftGraphRequestError as error:
                detail = "OneDrive-Versionshistorie ist nicht verfügbar. Das Original wurde nicht geändert."
                if error.status_code:
                    detail += f" Graph-Status {error.status_code}."
                raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail) from error
            batch = response.get("value") if isinstance(response, dict) else None
            if not isinstance(batch, list) or not batch or not all(
                isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"] for item in batch
            ):
                raise HTTPException(
                    status.HTTP_502_BAD_GATEWAY,
                    "OneDrive lieferte keine gültige Versionshistorie. Das Original wurde nicht geändert.",
                )
            versions.extend(batch)
            next_link = response.get("@odata.nextLink")
            if check_only or not next_link:
                break
            base_url = self.config.ms_graph_base_url.rstrip("/")
            if not isinstance(next_link, str) or not next_link.startswith(base_url + collection + "?"):
                raise HTTPException(502, "Ungültige Folgeseite im Versionsverlauf.")
            path = next_link[len(base_url):]
        return versions

    def _save_flattened_pdf_copy(
        self,
        *,
        drive_id: str,
        folder_item_id: str,
        source_item: dict[str, Any],
        content: bytes,
    ) -> dict[str, Any]:
        parent_item_id = _parent_reference_id(source_item)
        if not parent_item_id:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, "OneDrive lieferte keinen Dateiordner.")
        if parent_item_id != folder_item_id:
            parent = self._get_descendant_drive_item(
                drive_id=drive_id,
                root_folder_item_id=folder_item_id,
                item_id=parent_item_id,
            )
            if not isinstance(parent.get("folder"), dict):
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Dateiordner nicht gefunden.")

        existing_names = {
            str(item.get("name") or "").casefold()
            for item in self.list_folder_children(
                drive_id=drive_id,
                folder_item_id=parent_item_id,
            )
        }
        source_name = str(source_item.get("name") or "Dokument.pdf")
        stem = Path(source_name).stem or "Dokument"
        for counter in range(1, 1000):
            number = "" if counter == 1 else f"_{counter}"
            suffix = f"_Sicherheitskopie{number}.pdf"
            candidate = stem[: MAX_PROJECT_FILE_NAME_LENGTH - len(suffix)] + suffix
            if candidate.casefold() in existing_names:
                continue
            path = (
                f"/drives/{quote(drive_id, safe='')}/items/{quote(parent_item_id, safe='')}:"
                f"/{quote(candidate, safe='')}:/content?@microsoft.graph.conflictBehavior=fail"
            )
            try:
                created = self.graph_client.put_content(
                    path,
                    content,
                    content_type="application/pdf",
                    if_none_match="*",
                )
            except MicrosoftGraphRequestError as error:
                if error.status_code in {409, 412}:
                    existing_names.add(candidate.casefold())
                    continue
                raise _safe_pdf_graph_exception(
                    error, action="Feste PDF-Kopie konnte nicht gespeichert werden"
                ) from error
            return _pdf_mutation_result(
                created,
                source_item_id=str(source_item.get("id") or ""),
                require_new_item=True,
            )
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Für die feste PDF-Kopie konnte kein eindeutiger Dateiname erzeugt werden.",
        )

    def move_file_from_folder(
        self, *, drive_id: str | None, folder_item_id: str | None, item_id: str,
        target_drive_id: str | None, target_folder_item_id: str | None,
        target_parent_item_id: str | None,
    ) -> dict[str, Any]:
        # Both standard folders are authorized by the route; verify the full
        # descendant chains as well before allowing any Graph mutation.
        self.get_file_item_from_folder(
            drive_id=drive_id, folder_item_id=folder_item_id, item_id=item_id,
        )
        if not target_drive_id or target_drive_id != drive_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Dateien können nur innerhalb desselben Laufwerks verschoben werden.")
        parent_id = self.resolve_upload_folder(
            drive_id=target_drive_id, root_folder_item_id=target_folder_item_id,
            parent_item_id=target_parent_item_id or target_folder_item_id,
        )
        try:
            updated = self.graph_client.patch(
                f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}",
                {"parentReference": {"id": parent_id}, "@microsoft.graph.conflictBehavior": "fail"},
            )
        except MicrosoftGraphRequestError as error:
            if error.status_code == 409:
                raise HTTPException(status.HTTP_409_CONFLICT, "Im Zielordner existiert bereits eine Datei mit diesem Namen. Bitte zuerst umbenennen.") from error
            raise _safe_graph_files_exception(error) from error
        return _document_item(updated)

    def rename_file_from_folder(
        self, *, drive_id: str | None, folder_item_id: str | None,
        item_id: str, name: str,
    ) -> dict[str, Any]:
        document = self.get_file_item_from_folder(
            drive_id=drive_id, folder_item_id=folder_item_id, item_id=item_id,
        )
        if document["name"] == name:
            return document
        try:
            updated = self.graph_client.patch(
                f"/drives/{quote(drive_id, safe='')}/items/{quote(item_id, safe='')}",
                {"name": name, "@microsoft.graph.conflictBehavior": "fail"},
            )
        except MicrosoftGraphRequestError as error:
            if error.status_code == 409:
                raise HTTPException(status.HTTP_409_CONFLICT, "Eine Datei mit diesem Namen existiert bereits.") from error
            raise _safe_graph_files_exception(error) from error
        return _document_item(updated)

    def delete_file_from_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        item_id: str,
    ) -> None:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )

        encoded_item_id = quote(item_id, safe="")
        try:
            drive_item = self.graph_client.get(
                f"/drives/{drive_id}/items/{encoded_item_id}"
                "?$select=id,name,webUrl,size,createdDateTime,lastModifiedDateTime,file,folder,parentReference"
            )
        except MicrosoftGraphRequestError as error:
            if error.status_code == 404:
                return
            raise _safe_graph_files_exception(error) from error
        if not isinstance(drive_item, dict) or not drive_item.get("id"):
            return
        if drive_item.get("id") == folder_item_id or isinstance(drive_item.get("folder"), dict):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ordner können nicht gelöscht werden.")
        if not self._is_item_inside_folder(
            drive_id=drive_id,
            root_folder_item_id=folder_item_id,
            item=drive_item,
        ):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Datei nicht gefunden.")

        try:
            self.graph_client.delete(f"/drives/{drive_id}/items/{encoded_item_id}")
        except MicrosoftGraphRequestError as error:
            if error.status_code == 404:
                return
            raise _safe_graph_files_exception(error) from error

    def _get_descendant_drive_item(
        self,
        *,
        drive_id: str,
        root_folder_item_id: str,
        item_id: str,
    ) -> dict[str, Any]:
        drive_item = self._get_drive_item(drive_id=drive_id, item_id=item_id)
        if drive_item.get("id") == root_folder_item_id:
            return drive_item
        if not self._is_item_inside_folder(
            drive_id=drive_id,
            root_folder_item_id=root_folder_item_id,
            item=drive_item,
        ):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Datei nicht gefunden.")
        return drive_item

    def _is_item_inside_folder(
        self,
        *,
        drive_id: str,
        root_folder_item_id: str,
        item: dict[str, Any],
    ) -> bool:
        parent_id = _parent_reference_id(item)
        seen: set[str] = set()
        for _ in range(40):
            if not parent_id:
                return False
            if parent_id == root_folder_item_id:
                return True
            if parent_id in seen:
                return False
            seen.add(parent_id)
            parent = self._get_drive_item(drive_id=drive_id, item_id=parent_id)
            parent_id = _parent_reference_id(parent)
        return False

    def _get_drive_item(self, *, drive_id: str, item_id: str) -> dict[str, Any]:
        encoded_item_id = quote(item_id, safe="")
        try:
            drive_item = self.graph_client.get(
                f"/drives/{drive_id}/items/{encoded_item_id}"
                "?$select=id,name,webUrl,size,createdDateTime,lastModifiedDateTime,file,folder,parentReference"
            )
        except MicrosoftGraphRequestError as error:
            raise _safe_graph_files_exception(error) from error
        if not isinstance(drive_item, dict) or not drive_item.get("id"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Datei nicht gefunden.")
        return drive_item

    def require_direct_child_folder(
        self, *, drive_id: str | None, root_folder_item_id: str | None,
        item_id: str, expected_name: str,
    ) -> None:
        if not self.config.ms_graph_enabled or not drive_id or not root_folder_item_id:
            raise HTTPException(400, "Der Projektordner ist noch nicht angebunden.")
        item = self._get_drive_item(drive_id=drive_id, item_id=item_id)
        if (not isinstance(item.get("folder"), dict) or item.get("name") != expected_name
                or _parent_reference_id(item) != root_folder_item_id):
            raise HTTPException(404, "Der Unterordner für Kilopositionen wurde nicht gefunden.")

    def upload_file_to_folder(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        filename: str | None,
        content: bytes,
        content_type: str | None = None,
        rename_on_conflict: bool = False,
    ) -> dict[str, Any]:
        if not self.config.ms_graph_enabled:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "MS_GRAPH_ENABLED is false.")
        if not drive_id or not folder_item_id:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "SharePoint-Ordner ist noch nicht angebunden.",
            )
        safe_filename = _safe_upload_filename(filename)
        if not safe_filename:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Dateiname fehlt.")

        encoded_filename = quote(safe_filename, safe="")
        path = f"/drives/{drive_id}/items/{folder_item_id}:/{encoded_filename}:/content"
        if rename_on_conflict:
            path += "?@microsoft.graph.conflictBehavior=rename"
        try:
            response = self.graph_client.put_content(
                path,
                content,
                content_type=content_type,
            )
        except MicrosoftGraphRequestError as error:
            raise _safe_graph_files_exception(error) from error
        return _document_item(response)

    def upload_file_to_folder_without_overwrite(
        self,
        *,
        drive_id: str | None,
        folder_item_id: str | None,
        filename: str | None,
        content: bytes,
        content_type: str | None = None,
    ) -> dict[str, Any]:
        safe_filename = _safe_upload_filename(filename)
        if not safe_filename:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Dateiname fehlt.")

        existing_names = {
            str(item.get("name") or "")
            for item in self.list_folder_children(drive_id=drive_id, folder_item_id=folder_item_id)
        }
        upload_filename = _unique_upload_filename(safe_filename, existing_names)
        return self.upload_file_to_folder(
            drive_id=drive_id,
            folder_item_id=folder_item_id,
            filename=upload_filename,
            content=content,
            content_type=content_type,
        )

    def _ensure_material_order_template(self, folder_item_id: str) -> None:
        existing_items = self.list_folder_children(
            drive_id=self.config.ms_project_drive_id,
            folder_item_id=folder_item_id,
        )
        expected_name = MATERIAL_ORDER_TEMPLATE_FILENAME.casefold()
        if any(
            not item.get("is_folder")
            and str(item.get("name") or "").casefold() == expected_name
            for item in existing_items
        ):
            return

        content = resources.files("app").joinpath(MATERIAL_ORDER_TEMPLATE_RESOURCE).read_bytes()
        encoded_filename = quote(MATERIAL_ORDER_TEMPLATE_FILENAME, safe="")
        try:
            self.graph_client.put_content(
                f"/drives/{self.config.ms_project_drive_id}/items/{folder_item_id}:/{encoded_filename}:/content"
                "?@microsoft.graph.conflictBehavior=fail",
                content,
                content_type="application/pdf",
            )
        except MicrosoftGraphRequestError as error:
            if _is_name_conflict(error):
                return
            raise _safe_graph_files_exception(error) from error

    def _ensure_nested_project_folders(
        self,
        top_level_folders: dict[str, dict[str, Any]],
        *,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> list[dict[str, Any]]:
        nested_subfolders: list[dict[str, Any]] = []
        for template in get_nested_project_folder_templates(folder_structure_version):
            parent_folder_key = str(template["parent_folder_key"])
            parent_folder = top_level_folders.get(parent_folder_key)
            if parent_folder is None:
                raise HTTPException(
                    status.HTTP_502_BAD_GATEWAY,
                    f"Parent project folder is missing: {parent_folder_key}",
                )
            created = self._ensure_folder(
                _folder_id_or_raise(parent_folder),
                str(template["name"]),
            )
            nested_subfolders.append(
                {
                    "folder_key": template["folder_key"],
                    "parent_folder_key": parent_folder_key,
                    "name": template["name"],
                    "id": created.get("id"),
                    "web_url": created.get("webUrl"),
                }
            )
        return nested_subfolders

    def _ensure_nested_project_folder(
        self,
        project_folder_item_id: str,
        nested_folder_key: str,
        *,
        folder_structure_version: int = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
    ) -> dict[str, Any]:
        nested_by_key = {
            item["folder_key"]: item
            for item in get_nested_project_folder_templates(folder_structure_version)
        }
        template = nested_by_key.get(nested_folder_key)
        if template is None:
            raise HTTPException(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                f"Unknown nested project folder: {nested_folder_key}",
            )
        roots_by_key = {
            item["folder_key"]: item
            for item in get_project_folder_templates(folder_structure_version)
        }
        parent_template = roots_by_key[str(template["parent_folder_key"])]
        parent_folder = self._ensure_folder(
            project_folder_item_id,
            _project_subfolder_name(parent_template),
        )
        return self._ensure_folder(
            _folder_id_or_raise(parent_folder),
            str(template["name"]),
        )

    def resolve_project_manager_folder(self, *, parent_id, name, person_id, create=True, previous_name=None):
        if self.db is not None and person_id is not None:
            from app.services.project_manager_folder_service import resolve_manager_folder
            return resolve_manager_folder(
                self, self.db, person_id=person_id, parent_id=parent_id, name=name,
                create=create, previous_name=previous_name,
            )
        return self._ensure_folder(parent_id, name) if create else self._find_child_folder(parent_id, name)

    def _resolve_site_folder(
        self,
        *,
        target_parent_item_id: str,
        folder_name: str,
        existing_folder_id: str | None,
    ) -> dict[str, Any]:
        if existing_folder_id:
            existing = self._try_get_drive_item(existing_folder_id)
            if existing is not None and isinstance(existing.get("folder"), dict):
                current_parent_id = _parent_reference_id(existing)
                current_name = existing.get("name")
                if current_parent_id != target_parent_item_id or current_name != folder_name:
                    target = self._find_child_folder(target_parent_item_id, folder_name)
                    if target is not None and target["id"] != existing_folder_id:
                        raise HTTPException(409, "Zielordner der Baustelle existiert bereits. Keine automatische Zusammenführung.")
                    return self._move_or_rename_folder(
                        item_id=existing_folder_id,
                        target_parent_item_id=target_parent_item_id,
                        folder_name=folder_name,
                    )
                return existing
            raise HTTPException(409, "Verknüpfter Baustellenordner fehlt. Bitte OneDrive-Zuordnung prüfen.")

        target_existing = self._find_child_folder(target_parent_item_id, folder_name)
        flat_existing = self._find_child_folder(self.config.ms_project_root_folder_id, folder_name)
        if target_existing is not None and flat_existing is not None and target_existing["id"] != flat_existing["id"]:
            raise HTTPException(409, "Baustellenordner ist mehrfach vorhanden. Keine automatische Zusammenführung.")
        if target_existing is not None:
            return target_existing

        if flat_existing is not None:
            return self._move_or_rename_folder(
                item_id=str(flat_existing["id"]),
                target_parent_item_id=target_parent_item_id,
                folder_name=folder_name,
            )

        return self._create_folder(target_parent_item_id, folder_name)

    def _ensure_folder(self, parent_item_id: str, folder_name: str) -> dict[str, Any]:
        existing = self._find_child_folder(parent_item_id, folder_name)
        if existing is not None:
            return existing
        return self._create_folder(parent_item_id, folder_name)

    def _find_child_folder(self, parent_item_id: str, folder_name: str) -> dict[str, Any] | None:
        expected = folder_name.casefold()
        return next((item for item in self._folder_children(parent_item_id) if item["name"].casefold() == expected), None)

    def _folder_children(self, parent_item_id: str) -> list[dict[str, Any]]:
        """Read every page before deciding a folder is missing (or creating a duplicate)."""
        encoded_parent_id = quote(parent_item_id, safe="")
        collection = f"/drives/{self.config.ms_project_drive_id}/items/{encoded_parent_id}/children"
        return [item for item in self._iter_children(collection, "id,name,webUrl,folder,parentReference")
                if isinstance(item.get("folder"), dict) and item.get("id")
                and isinstance(item.get("name"), str) and not item.get("remoteItem")]

    def _iter_children(self, collection: str, fields: str) -> Iterator[dict[str, Any]]:
        path = collection + "?$select=" + fields
        seen = set()
        while path:
            if path in seen or len(seen) >= 100:
                raise HTTPException(502, "Ordnerliste konnte nicht vollständig gelesen werden.")
            seen.add(path)
            try:
                response = self.graph_client.get(path)
            except MicrosoftGraphRequestError as error:
                raise _safe_graph_files_exception(error) from error
            items = response.get("value")
            if not isinstance(items, list):
                raise HTTPException(502, "Ungültige Ordnerliste von SharePoint.")
            yield from (item for item in items if isinstance(item, dict))
            next_link = response.get("@odata.nextLink")
            if not next_link:
                break
            base_url = self.config.ms_graph_base_url.rstrip("/")
            # Graph may return a literal "!" in an encoded drive ID. Reuse only
            # the opaque query and keep the original, authorized collection.
            if not isinstance(next_link, str) or not next_link.startswith(base_url + "/"):
                raise HTTPException(502, "Ungültige Folgeseite von SharePoint.")
            target, _, query = next_link[len(base_url):].partition("?")
            if not query or unquote(target) != unquote(collection):
                raise HTTPException(502, "Ungültige Folgeseite von SharePoint.")
            path = collection + "?" + query

    def _try_get_drive_item(self, item_id: str) -> dict[str, Any] | None:
        encoded_item_id = quote(item_id, safe="")
        try:
            item = self.graph_client.get(
                f"/drives/{self.config.ms_project_drive_id}/items/{encoded_item_id}"
                "?$select=id,name,webUrl,folder,parentReference"
            )
        except MicrosoftGraphRequestError as error:
            if error.status_code == 404:
                return None
            raise _safe_graph_files_exception(error) from error
        if not isinstance(item, dict) or not item.get("id"):
            return None
        return item

    def _move_or_rename_folder(
        self,
        *,
        item_id: str,
        target_parent_item_id: str | None = None,
        folder_name: str,
    ) -> dict[str, Any]:
        encoded_item_id = quote(item_id, safe="")
        payload: dict[str, Any] = {"name": folder_name}
        if target_parent_item_id is not None:
            payload["parentReference"] = {"id": target_parent_item_id}
        try:
            return self.graph_client.patch(
                f"/drives/{self.config.ms_project_drive_id}/items/{encoded_item_id}",
                payload,
            )
        except MicrosoftGraphRequestError as error:
            message = f"Microsoft Graph folder move failed with status {error.status_code}."
            if error.error_code:
                message = f"{message} Code: {error.error_code}."
            if error.error_message_short:
                message = f"{message} {error.error_message_short}"
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, message) from error

    def _create_folder(self, parent_item_id: str, name: str) -> dict[str, Any]:
        payload = {
            "name": name,
            "folder": {},
            "@microsoft.graph.conflictBehavior": "fail",
        }
        try:
            return self.graph_client.post(
                f"/drives/{self.config.ms_project_drive_id}/items/{parent_item_id}/children",
                payload,
            )
        except MicrosoftGraphRequestError as error:
            message = f"Microsoft Graph folder creation failed with status {error.status_code}."
            if error.error_code:
                message = f"{message} Code: {error.error_code}."
            if error.error_message_short:
                message = f"{message} {error.error_message_short}"
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, message) from error

    def _missing_project_config(self) -> list[str]:
        missing = [
            name
            for name, value in {
                "MS_TENANT_ID": self.config.ms_tenant_id,
                "MS_CLIENT_ID": self.config.ms_client_id,
                "MS_CLIENT_SECRET": self.config.ms_client_secret,
                "MS_PROJECT_DRIVE_ID": self.config.ms_project_drive_id,
                "MS_PROJECT_ROOT_FOLDER_ID": self.config.ms_project_root_folder_id,
            }.items()
            if not value
        ]
        return missing


def make_project_folder_name(*, site_id: int, site_number: str | None, site_name: str | None) -> str:
    parts = [part for part in [site_number, site_name] if part]
    raw_name = "_".join(parts) if parts else f"Baustelle_{site_id}"
    normalized = _normalize_sharepoint_folder_name(raw_name)
    return normalized or f"Baustelle_{site_id}"


def make_project_manager_folder_name(
    *, project_manager_name: str | None, project_manager_id: int | None = None
) -> str:
    raw_name = project_manager_name or (
        f"Projektleiter_{project_manager_id}" if project_manager_id else "Ohne_Projektleiter"
    )
    normalized = _normalize_sharepoint_folder_name(raw_name)
    return normalized or "Ohne_Projektleiter"


def project_folder_target(
    *,
    site_id: int,
    site_number: str | None,
    site_name: str | None,
    project_manager_name: str | None,
    project_manager_id: int | None = None,
    is_archived: bool = False,
) -> dict[str, Any]:
    site_folder_name = make_project_folder_name(
        site_id=site_id,
        site_number=site_number,
        site_name=site_name,
    )
    project_manager_folder_name = make_project_manager_folder_name(
        project_manager_name=project_manager_name,
        project_manager_id=project_manager_id,
    )
    parent_path = [project_manager_folder_name]
    if is_archived:
        parent_path = [PROJECT_FOLDER_ARCHIVE_FOLDER_NAME, project_manager_folder_name]
    return {
        "site_folder_name": site_folder_name,
        "project_manager_folder_name": project_manager_folder_name,
        "target_path": [*parent_path, site_folder_name],
        "is_archived": is_archived,
    }


def _normalize_sharepoint_folder_name(value: str) -> str:
    replacements = str.maketrans({
        "ä": "ae",
        "ö": "oe",
        "ü": "ue",
        "Ä": "Ae",
        "Ö": "Oe",
        "Ü": "Ue",
        "ß": "ss",
    })
    normalized = value.translate(replacements)
    normalized = re.sub(r"[^A-Za-z0-9_.-]+", "_", normalized)
    normalized = re.sub(r"[_.-]{2,}", "_", normalized)
    normalized = normalized.strip(" ._")
    return normalized[:MAX_PROJECT_FOLDER_NAME_LENGTH].strip(" ._")


def _folder_id_or_raise(item: dict[str, Any]) -> str:
    folder_id = item.get("id")
    if not isinstance(folder_id, str) or not folder_id:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Microsoft Graph did not return folder id.")
    return folder_id


def _project_subfolder_name(template: dict[str, Any]) -> str:
    return f"{template['sort_order']:02d}_{template['name']}"


def _resource_summary(resource: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": resource.get("id"),
        "name": resource.get("name") or resource.get("displayName"),
        "web_url": resource.get("webUrl"),
    }


def _usable_photo_preview(content: bytes, content_type: str | None) -> bool:
    if not str(content_type or "").split(";", 1)[0].lower().startswith("image/"):
        return False
    try:
        with Image.open(BytesIO(content)) as image:
            # A too-small/invalid remote preview must not degrade the existing UI.
            if min(image.size) < 320:
                return False
            image.verify()
    except (OSError, ValueError, UnidentifiedImageError):
        return False
    return True


def _document_item(item: dict[str, Any]) -> dict[str, Any]:
    name = item.get("name")
    file_info = item.get("file") if isinstance(item.get("file"), dict) else {}
    is_folder = isinstance(item.get("folder"), dict)
    return {
        "id": item.get("id") or "",
        "name": name or "Unbenannte Datei",
        "web_url": item.get("webUrl"),
        "size": item.get("size") if isinstance(item.get("size"), int) else None,
        "created_date_time": item.get("createdDateTime"),
        "last_modified_date_time": item.get("lastModifiedDateTime"),
        "mime_type": file_info.get("mimeType"),
        "file_extension": _file_extension(name) if isinstance(name, str) and not is_folder else None,
        "is_folder": is_folder,
    }


def _require_pdf_item(
    item: dict[str, Any], *, expected_etag: str | None = None
) -> str:
    name = item.get("name")
    file_info = item.get("file") if isinstance(item.get("file"), dict) else None
    mime_type = str(file_info.get("mimeType") or "").split(";", 1)[0].strip().casefold() if file_info else ""
    if (
        item.get("remoteItem") is not None
        or isinstance(item.get("folder"), dict)
        or not isinstance(name, str)
        or not name.casefold().endswith(".pdf")
        or mime_type not in {"application/pdf", "application/x-pdf", "application/octet-stream"}
    ):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Ausgewählte Datei ist keine PDF-Datei.")
    etag = item.get("eTag") or item.get("@odata.etag")
    if not isinstance(etag, str) or not etag:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "OneDrive lieferte keine Dateiversion.")
    if expected_etag is not None and etag != expected_etag:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Die PDF-Datei wurde zwischenzeitlich geändert. Bitte neu laden.",
        )
    return etag


def _require_pdf_content(content: bytes) -> None:
    if not isinstance(content, bytes) or b"%PDF-" not in content[:1024]:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "OneDrive-Inhalt ist keine gültige PDF-Datei.",
        )


def _pdf_mutation_result(
    item: dict[str, Any], *, source_item_id: str, require_new_item: bool
) -> dict[str, Any]:
    if not isinstance(item, dict):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "OneDrive lieferte kein gespeichertes PDF-Element.")
    item_id = item.get("id")
    if not isinstance(item_id, str) or not item_id:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "OneDrive lieferte keine Datei-ID.")
    if (require_new_item and item_id == source_item_id) or (
        not require_new_item and item_id != source_item_id
    ):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "OneDrive bestätigte nicht das erwartete PDF-Element.")
    etag = _require_pdf_item(item)
    return {"etag": etag, "item": _document_item(item)}


def _version_author(version: dict[str, Any]) -> str | None:
    modified_by = version.get("lastModifiedBy")
    if not isinstance(modified_by, dict):
        return None
    for kind in ("user", "application"):
        identity = modified_by.get(kind)
        if not isinstance(identity, dict):
            continue
        for field in ("displayName", "email", "id"):
            value = identity.get(field)
            if isinstance(value, str) and value:
                return value
    return None


def _safe_pdf_graph_exception(
    error: MicrosoftGraphRequestError, *, action: str
) -> HTTPException:
    if error.status_code == 404:
        status_code = status.HTTP_404_NOT_FOUND
    elif error.status_code in {409, 412}:
        return HTTPException(
            status.HTTP_409_CONFLICT,
            "Die PDF-Datei wurde zwischenzeitlich geändert. Bitte neu laden.",
        )
    else:
        status_code = status.HTTP_502_BAD_GATEWAY
    detail = f"{action}."
    if error.status_code:
        detail += f" Graph-Status: {error.status_code}."
    if error.error_code:
        detail += f" Code: {error.error_code}."
    if error.error_message_short:
        detail += f" {error.error_message_short}"
    return HTTPException(status_code, detail[:240])


def _file_extension(name: str) -> str | None:
    if "." not in name:
        return None
    extension = name.rsplit(".", 1)[-1].strip().lower()
    return extension or None


def _parent_reference_id(item: dict[str, Any]) -> str | None:
    parent_reference = item.get("parentReference")
    if not isinstance(parent_reference, dict):
        return None
    parent_id = parent_reference.get("id")
    return parent_id if isinstance(parent_id, str) and parent_id else None


def _safe_upload_filename(filename: str | None) -> str:
    if not filename:
        return ""
    sanitized = filename.replace("\\", "/").split("/")[-1].strip(" .")
    return sanitized[:180].strip(" .")


def _unique_upload_filename(filename: str, existing_names: set[str]) -> str:
    if filename not in existing_names:
        return filename

    path = Path(filename)
    suffix = path.suffix
    stem = path.stem if suffix else filename
    timestamp = datetime.now(UTC).strftime("%Y%m%d_%H%M%S")
    for counter in range(1, 1000):
        counter_suffix = "" if counter == 1 else f"_{counter:02d}"
        candidate = f"{stem}_{timestamp}{counter_suffix}{suffix}"
        if candidate not in existing_names:
            return candidate
    raise HTTPException(status.HTTP_409_CONFLICT, "Eindeutiger Dateiname konnte nicht erzeugt werden.")


def _safe_graph_files_exception(error: MicrosoftGraphRequestError) -> HTTPException:
    status_code = status.HTTP_404_NOT_FOUND if error.status_code == 404 else status.HTTP_502_BAD_GATEWAY
    message = "SharePoint-Dateien konnten nicht geladen werden."
    if error.status_code:
        message = f"{message} Graph-Status: {error.status_code}."
    if error.error_code:
        message = f"{message} Code: {error.error_code}."
    if error.error_message_short:
        message = f"{message} {error.error_message_short}"
    return HTTPException(status_code, message[:240])


def _is_name_conflict(error: MicrosoftGraphRequestError) -> bool:
    error_code = (error.error_code or "").casefold()
    return error.status_code in {409, 412} and error_code in {
        "itemalreadyexists",
        "namealreadyexists",
    }


def _failed_step(diagnostics: dict[str, Any]) -> str:
    if diagnostics["token_request_attempted"] and not diagnostics["token_acquired"]:
        return "token"
    if diagnostics["drive_check_attempted"] and diagnostics["drive_check_status"] is None:
        return "drive"
    if diagnostics["root_folder_check_attempted"] and diagnostics["root_folder_check_status"] is None:
        return "root_folder"
    if diagnostics["site_check_attempted"] and diagnostics["site_check_status"] is None:
        return "site"
    return "unknown"


def _safe_http_error_detail(error: HTTPException) -> str:
    detail = error.detail if isinstance(error.detail, str) else "Microsoft Graph folder creation failed."
    return detail[:240]
