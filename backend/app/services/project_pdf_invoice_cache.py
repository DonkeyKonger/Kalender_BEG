"""Display hints for authorized Graph items. Never used to authorize a PDF edit."""

import logging
from collections.abc import Callable
from hashlib import sha256
from itertools import batched
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.models.project_folder import ProjectPdfInvoiceStatus
from app.services.pdf_invoice import invoice_status

LOGGER = logging.getLogger(__name__)


def invoice_version_key(drive_id: str, item_id: str, etag: str) -> str:
    # No paths, filenames, PDF bytes or invoice data in the index.
    return sha256(repr((drive_id, item_id, etag)).encode()).hexdigest()


def attach_invoice_statuses(db: Session, items: list[dict[str, Any]]) -> None:
    keys = {item["invoice_version"] for item in items if item.get("invoice_version")}
    if not keys:
        return
    found = {}
    try:
        for batch in batched(keys, 500):
            rows = db.execute(
                select(
                    ProjectPdfInvoiceStatus.version_key, ProjectPdfInvoiceStatus.is_einvoice
                ).where(ProjectPdfInvoiceStatus.version_key.in_(batch))
            )
            found.update(rows.all())
    except SQLAlchemyError:
        db.rollback()
        LOGGER.warning("Could not read the PDF invoice index", exc_info=True)
        return
    for item in items:
        key = item.get("invoice_version")
        if key in found:
            item["is_einvoice"] = found[key]


def get_or_scan_invoice(db: Session, version: str, load_pdf: Callable[[], bytes]) -> bool | None:
    """Only for read requests. Finish the index write before returning the scan result."""
    try:
        row = db.get(ProjectPdfInvoiceStatus, version)
    except SQLAlchemyError:
        db.rollback()
        LOGGER.warning("Could not look up PDF invoice status", exc_info=True)
        return invoice_status(load_pdf())
    if row is not None:
        return row.is_einvoice

    result = invoice_status(load_pdf())
    if result is not None:
        try:
            db.add(ProjectPdfInvoiceStatus(version_key=version, is_einvoice=result))
            db.commit()
        except IntegrityError:
            # Concurrent readers can discover the same immutable version.
            db.rollback()
        except SQLAlchemyError:
            db.rollback()
            LOGGER.warning("Could not persist PDF invoice status", exc_info=True)
    return result
