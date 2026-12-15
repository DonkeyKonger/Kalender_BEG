from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import MeasurementBatchOrigin, MeasurementPositionMode


class MeasurementBaseRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    site_id: int
    name: str
    base_type: str | None
    status: str
    released_to_mobile: bool
    source_note: str | None
    import_label: str | None
    closed_at: datetime | None
    item_count: int = 0
    batch_count: int = 0
    created_at: datetime
    updated_at: datetime


class MeasurementBaseUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    status: str | None = Field(default=None, pattern="^(draft|active|closed|archived)$")
    released_to_mobile: bool | None = None
    source_note: str | None = Field(default=None, max_length=1000)
    import_label: str | None = Field(default=None, max_length=160)


class MeasurementItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    site_id: int
    measurement_base_id: int | None
    linked_measurement_item_id: int | None = None
    source_file_name: str | None
    source_project_number: str | None
    source_invoice_number: str | None
    source_customer_name: str | None
    source_section_key: str | None = None
    source_section_title: str | None = None
    position: str
    description: str
    list_quantity: Decimal | None
    unit: str | None
    minutes_per_unit: Decimal | None
    list_minutes_total: Decimal | None
    is_nep: bool
    is_free_position: bool = False
    is_hidden: bool = False
    sort_order: int
    measurement_base: MeasurementBaseRead | None = None
    created_at: datetime
    updated_at: datetime


class MeasurementItemUpdate(BaseModel):
    position: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, max_length=2000)
    unit: str | None = Field(default=None, max_length=40)
    linked_measurement_item_id: int | None = Field(default=None, gt=0)

    @field_validator("position", "description", "unit", mode="before")
    @classmethod
    def strip_position(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class MobileMeasurementFreeItemCreate(BaseModel):
    position: str | None = Field(default=None, max_length=80)
    description: str = Field(default="", max_length=2000)
    unit: str = Field(default="", max_length=40)
    linked_measurement_item_id: int | None = Field(default=None, gt=0)
    quantity: Decimal = Field(default=Decimal("0"))
    area_or_comment: str | None = Field(default=None, max_length=1000)

    @field_validator("position", "description", "unit", "area_or_comment", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class MeasurementEntryCreate(BaseModel):
    area_or_comment: str = Field(..., min_length=1, max_length=1000)
    quantity: Decimal = Field(...)


class MeasurementEntryRead(BaseModel):
    id: int
    measurement_batch_id: int
    measurement_item_id: int
    site_id: int
    quantity: Decimal
    area_or_comment: str
    status: str
    created_by_user_id: int | None
    created_by_name: str | None
    created_at: datetime
    updated_at: datetime


class MeasurementAreaRowCreate(BaseModel):
    area_or_comment: str = Field(..., min_length=1, max_length=1000)

    @field_validator("area_or_comment", mode="before")
    @classmethod
    def strip_area_or_comment(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class OfficeMeasurementAreaRowCreate(MeasurementAreaRowCreate):
    # Absolute, zero-based matrix row. Gaps are intentional and must survive.
    sort_order: int = Field(..., ge=0, le=9999)


class MeasurementAreaRowRead(BaseModel):
    id: int
    measurement_batch_id: int
    site_id: int
    area_or_comment: str
    sort_order: int
    created_by_user_id: int | None
    created_by_name: str | None
    created_at: datetime
    updated_at: datetime


class MobileMeasurementItemRead(MeasurementItemRead):
    entries: list[MeasurementEntryRead]
    reported_quantity: Decimal
    reported_minutes: Decimal | None
    reported_hours: Decimal | None
    mobile_status: str


class MobileMeasurementBatchPhotoRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    site_id: int
    measurement_batch_id: int
    filename: str
    content_type: str
    file_size_bytes: int | None
    external_web_url: str | None
    uploaded_by_name: str | None = None
    caption: str | None = None
    taken_at: datetime | None
    created_at: datetime
    updated_at: datetime


class MobileMeasurementBatchAvailableActionsRead(BaseModel):
    can_customer_sign: bool


class MobileMeasurementBatchBlockReasonsRead(BaseModel):
    customer_sign: str | None = None


class OfficeMeasurementBatchCreate(BaseModel):
    # Keep the existing API field for compatibility; office creation uses it as
    # an optional display hint, not as a mounting location.
    area_location: str | None = Field(default=None, max_length=260)
    measurement_date: date
    assigned_employee_id: int | None = Field(default=None, gt=0)
    request_id: str = Field(..., min_length=8, max_length=64)
    allow_duplicate: bool = False

    @field_validator("area_location", "request_id", mode="before")
    @classmethod
    def strip_office_batch_text(cls, value: object) -> object:
        if isinstance(value, str):
            return " ".join(value.split())
        return value


class MeasurementWorkerOptionRead(BaseModel):
    id: int
    first_name: str
    last_name: str
    display_name: str


class MeasurementGroupCreate(BaseModel):
    batch_ids: list[int] = Field(min_length=2, max_length=100)


class MeasurementGroupSourceRead(BaseModel):
    id: int
    number_label: str


class MeasurementGroupRead(BaseModel):
    id: int
    number_label: str
    created_at: datetime
    sources: list[MeasurementGroupSourceRead]
    position_count: int
    worker_signature_count: int
    has_customer_signature: bool


class MobileMeasurementBatchRead(BaseModel):
    document_filename: str = ""
    combined_measurement: MeasurementGroupRead | None = None
    id: int
    site_id: int
    measurement_base_id: int | None
    measurement_base_name: str | None
    offer_id: int | None
    offer_name: str | None
    is_current_offer: bool
    number: int
    title: str
    internal_label: str | None = None
    status: str
    previous_status: str | None = None
    status_rollback_floor: Literal["draft", "customer_signed"] = "draft"
    status_rollback_is_fallback: bool = False
    status_revision: int = 0
    status_path: list[str] | None = None
    has_signed_snapshot: bool = False
    is_invoiced: bool = False
    origin: MeasurementBatchOrigin = MeasurementBatchOrigin.LEGACY
    position_mode: MeasurementPositionMode = MeasurementPositionMode.OFFER_BASED
    creator_role_at_creation: str | None = None
    area_location: str | None = None
    measurement_date: date | None = None
    assigned_employee_id: int | None = None
    assigned_employee_name: str | None = None
    has_original_worker_submission: bool = False
    created_by_user_id: int | None
    created_by_name: str | None = None
    submitted_by_user_id: int | None
    submitted_by_name: str | None
    submitted_at: datetime | None
    customer_signed_at: datetime | None
    customer_signature_name: str | None
    customer_signature_place: str | None
    customer_email_sent_at: datetime | None = None
    customer_email_recipients: list[str] = Field(default_factory=list)
    customer_email_signature_present: bool | None = None
    worker_signed_at: datetime | None
    worker_signature_name: str | None
    deleted_at: datetime | None = None
    deleted_by_user_id: int | None = None
    deleted_by_name: str | None = None
    is_locked_for_worker: bool = False
    created_at: datetime
    updated_at: datetime
    position_count: int
    entry_count: int
    reported_minutes: Decimal | None
    reported_hours: Decimal | None
    photo_count: int = 0
    available_actions: MobileMeasurementBatchAvailableActionsRead
    block_reasons: MobileMeasurementBatchBlockReasonsRead
    area_rows: list[MeasurementAreaRowRead] = Field(default_factory=list)
    mounting_locations: list[str] = Field(default_factory=list)


class MeasurementStatusRollback(BaseModel):
    expected_revision: int = Field(ge=0)


class MeasurementAreaRename(BaseModel):
    previous: str = Field(min_length=1)
    replacement: str = Field(min_length=1)


class MobileMeasurementAreaRenameRead(BaseModel):
    batch: MobileMeasurementBatchRead
    items: list[MobileMeasurementItemRead]


class MeasurementBatchInvoicedUpdate(BaseModel):
    is_invoiced: bool


class MeasurementBatchLabelUpdate(BaseModel):
    internal_label: str = Field(max_length=120)


class MeasurementBatchLabelRead(BaseModel):
    id: int
    internal_label: str | None


class MeasurementBatchManualStatusUpdate(BaseModel):
    status: str = Field(min_length=1, max_length=32)


class MeasurementTimesheetKpiRead(BaseModel):
    position_count: int
    planned_minutes: Decimal
    measured_minutes: Decimal
    billed_minutes: Decimal | None = None
    billed_missing_position_count: int = 0
    completed_batch_count: int = 0
    open_minutes: Decimal | None
    progress_percent: float | None
    captured_count: int
    not_captured_count: int
    has_planned_basis: bool


class MeasurementTimesheetRowRead(BaseModel):
    position_id: int
    position_number: str
    description: str
    unit: str | None
    target_quantity: Decimal | None
    measured_quantity: Decimal
    remaining_quantity: Decimal | None
    minutes_per_unit: Decimal | None
    planned_minutes: Decimal
    measured_minutes: Decimal
    progress_percent: float | None
    is_captured: bool
    search_text: str


class MeasurementTimesheetRead(BaseModel):
    site_id: int
    measurement_base_id: int | None
    active_batch_ids: list[int]
    active_measurement_label: str | None
    last_import_label: str | None
    last_import_at: datetime | None
    kpi: MeasurementTimesheetKpiRead
    rows: list[MeasurementTimesheetRowRead]


class MeasurementTimeAnalysisExtraWorkTicketRead(BaseModel):
    id: int
    display_number: str
    title: str | None
    status: str
    relevant_at: datetime | None
    planned_minutes: Decimal


class MeasurementTimeAnalysisRowRead(BaseModel):
    measurement_batch_id: int
    measurement_number: int
    measurement_title: str
    measurement_status: str
    analysis_at: datetime | None
    period_start: datetime | None
    period_end: datetime | None
    measurement_minutes: Decimal
    extra_work_minutes: Decimal
    planned_minutes: Decimal
    actual_minutes: Decimal
    deviation_minutes: Decimal
    consumption_percent: float | None
    extra_work_tickets: list[MeasurementTimeAnalysisExtraWorkTicketRead]


class MeasurementTimeAnalysisTotalsRead(BaseModel):
    planned_minutes: Decimal
    actual_minutes: Decimal
    deviation_minutes: Decimal
    consumption_percent: float | None


class MeasurementTimeAnalysisRead(BaseModel):
    site_id: int
    totals: MeasurementTimeAnalysisTotalsRead
    rows: list[MeasurementTimeAnalysisRowRead]


class CustomerSignaturePoint(BaseModel):
    x: float = Field(..., ge=0, le=1)
    y: float = Field(..., ge=0, le=1)


class CustomerSignatureCreate(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=160)
    signature_strokes: list[list[CustomerSignaturePoint]] = Field(..., min_length=1)

    @field_validator("signature_strokes")
    @classmethod
    def validate_signature_strokes(
        cls, strokes: list[list[CustomerSignaturePoint]]
    ) -> list[list[CustomerSignaturePoint]]:
        if not any(len(stroke) >= 2 for stroke in strokes):
            raise ValueError("Unterschrift ist erforderlich.")
        return strokes


class WorkerSignatureCreate(BaseModel):
    worker_name: str = Field(..., min_length=1, max_length=160)
    signature_strokes: list[list[CustomerSignaturePoint]] = Field(..., min_length=1)

    @field_validator("signature_strokes")
    @classmethod
    def validate_signature_strokes(
        cls, strokes: list[list[CustomerSignaturePoint]]
    ) -> list[list[CustomerSignaturePoint]]:
        if not any(len(stroke) >= 2 for stroke in strokes):
            raise ValueError("Unterschrift ist erforderlich.")
        return strokes


class MeasurementDashboardSubmissionRead(BaseModel):
    message_key: str
    batch_id: int | None
    extra_work_ticket_id: int | None = None
    site_id: int
    site_name: str
    site_number: str | None
    title: str
    status: str
    message_type: str
    event_at: datetime | None
    submitted_by_name: str | None
    submitted_at: datetime | None
    customer_signature_name: str | None = None
    customer_signed_at: datetime | None = None
    entry_count: int
    position_count: int


class DashboardMessageRead(BaseModel):
    message_key: str
    message_type: str
    title: str
    status: str
    event_at: datetime | None = None
    batch_id: int | None = None
    extra_work_ticket_id: int | None = None
    note_id: int | None = None
    site_id: int | None = None
    site_name: str | None = None
    site_number: str | None = None
    submitted_by_name: str | None = None
    submitted_at: datetime | None = None
    customer_signature_name: str | None = None
    customer_signed_at: datetime | None = None
    entry_count: int = 0
    position_count: int = 0
    note_preview: str | None = None
    note_due_date: date | None = None
    note_created_at: datetime | None = None
    message_text: str | None = None
    tool_id: int | None = None
    tool_issue_report_id: int | None = None
    tool_issue_reason: str | None = None
    target_area: str | None = None
    target_tab: str | None = None


class DashboardMessagesSummaryRead(BaseModel):
    open_count: int
    latest_messages: list[DashboardMessageRead]


class DashboardMessageCountRead(BaseModel):
    count: int


class MeasurementImportResponse(BaseModel):
    imported_count: int
    measurement_base: MeasurementBaseRead
    source_project_number: str | None
    source_invoice_number: str | None
    source_customer_name: str | None
    timesheet_document_saved: bool = False
    timesheet_document_name: str | None = None
    timesheet_document_error: str | None = None
    items: list[MeasurementItemRead]
