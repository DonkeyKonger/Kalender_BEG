"""Finish the v2 SharePoint changes after the database migration, one site at a time."""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.project_folder import ProjectFolder
from app.models.site import Site
from app.services.project_folder_service import ProjectFolderService
from app.services.project_folder_template import SUBCONTRACTOR_FOLDER_KEY
from app.services.project_storage_service import ProjectStorageService

LOGGER = logging.getLogger(__name__)


def sync_pending_folders(db: Session, storage: ProjectStorageService) -> int:
    config = storage.config
    if not (config.ms_graph_enabled and config.ms_graph_create_project_folders_enabled):
        return 0
    if storage._missing_project_config():
        raise RuntimeError("SharePoint-Konfiguration für den Ordnerabgleich fehlt.")

    pending = select(Site.id, Site.project_folder_id).join(ProjectFolder).where(
        Site.project_folder_structure_version == 2,
        Site.project_folder_id != "",
        ProjectFolder.folder_key == SUBCONTRACTOR_FOLDER_KEY,
        ProjectFolder.is_active.is_(True),
        ProjectFolder.external_item_id.is_(None),
    )
    sites = db.execute(pending.order_by(Site.id)).all()
    errors = 0
    for site_id, root_id in sites:
        try:
            updated = storage.ensure_v2_numbered_folders(site_id, root_id)
            ProjectFolderService(db).attach_external_subfolders_for_site(
                site_id,
                [{"folder_key": key, "id": item["id"], "web_url": item.get("webUrl")}
                 for key, item in updated.items()],
                drive_id=config.ms_project_drive_id,
            )
            db.commit()
        except Exception:
            db.rollback()
            errors += 1
            LOGGER.exception("Nachunternehmer-Ordner für Baustellen-ID %s konnte nicht abgeglichen werden.", site_id)
    return errors


if __name__ == "__main__":
    with SessionLocal() as db:
        if sync_pending_folders(db, ProjectStorageService(db=db)):
            raise SystemExit(1)
