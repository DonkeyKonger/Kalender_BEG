import type { MeasurementGroup, SiteNotes, SiteNoteBlock, SiteNoteBlockUpdate } from "../types/site";
import { projectThumbnailCache } from "./projectThumbnailCache";
import type { Absence, AbsenceCreate, AbsenceUpdate, VacationCarryover, VacationCarryoverUpdate } from "../types/absence";
import type { CurrentUser, LoginResponse } from "../types/auth";
import type { MobileNote } from "../types/mobile";
import type { PayrollRemarks } from "./payrollRemarks";
import type { Customer, CustomerCreate, CustomerRemoveResponse, CustomerUpdate } from "../types/customer";
import type { MicrosoftGraphBackfillProjectFoldersResponse, MicrosoftGraphConnectionTestResponse, MicrosoftGraphCreateTestFolderResponse } from "../types/admin";
import type { AdminUser, AdminUserCreate, AdminUserUpdate } from "../types/user";
import type { AssignmentRead, AssignmentType, MatrixCell, MatrixCellMark, MatrixConflictMessage, MatrixEntryInput, MatrixMutationResponse, MatrixResponse, MatrixSite, MatrixVersionResponse } from "../types/matrix";
import type { Person, PersonCreate, PersonGeocodeSearchResult, PersonHoursAccount, PersonHoursManualAdjustmentPayload, PersonHoursPayoutPayload, PersonMapResponse, PersonRemovePlan, PersonRemoveResponse, PersonToolMaterialItem, PersonUpdate } from "../types/person";
import type { CustomerSignaturePayload, ExtraWorkCustomerSignaturePayload, ExtraWorkTicketDocumentRead, ExtraWorkTicketDocumentUpdate, ExtraWorkTicketEmailSendResponse, MeasurementAreaRow, MeasurementAreaRowPayload, MeasurementBase, MeasurementBaseUpdate, MeasurementDashboardSubmission, MeasurementEntry, MeasurementEntryPayload, MeasurementImportOptions, MeasurementImportResponse, MeasurementItem, MeasurementItemUpdatePayload, MeasurementTimeAnalysis, MeasurementTimesheet, MeasurementWorkerOption, MobileExtraWorkTicket, MobileExtraWorkTicketDetailsUpdate, MobileExtraWorkTicketEntry, MobileExtraWorkTicketEntryPayload, MobileExtraWorkTicketPhoto, MobileMeasurementBatch, MobileMeasurementBatchPhoto, MobileMeasurementFreeItemPayload, MobileMeasurementItem, OfficeMeasurementBatchPayload, ProjectFolder, ProjectFolderDocumentItem, ProjectFolderDocumentList, Site, SiteCreate, SiteEmailRecipientsResponse, SiteEmailRecipientsUpdate, SiteGeocodeSearchResult, SiteMapResponse, SiteRemovePlan, SiteRemoveResponse, SiteSummary, SiteUpdate, WorkerSignaturePayload } from "../types/site";
import type { ExtraWorkManualStatus, MeasurementManualStatus } from "./projectRecordStatuses";
import type { MobileAssignment, MobileAssignmentHistoryResponse, MobileAssignmentSiteHistoryResponse, MobileAssignmentSitesResponse, MobileAssignmentsResponse, MobilePersonalFile, MobilePersonalFileAbsenceResponse, MobilePersonalFileAbsenceType, MobilePersonalFileTool, MobileSite, MobileToolIssueReason, MobileToolIssueReport } from "../types/mobile";
import type { OvernightStatus, PayrollSiteCockpit, PersonWorkDay, TimeEntry, TimeEntryCorrection, TimeEntryCreate, TimeEntryPayrollCorrection, TimeEntryPayrollDateCorrection, TimeEntryPayrollDeleteResult, TimeEntryPayrollWeek, TimeEntryReviewDecisionPayload, TimeEntryReviewWeek, TimeEntryUpdate, TimeEntryWeeklyReview } from "../types/timeEntry";
import type { PayrollMonthLockStatus, PayrollMonthPeriod, PayrollWeeklyPlan, PayrollWeeklyPlanUpdate } from "../types/payrollMonth";
import type { ToolMaterialFilterOption, ToolMaterialFilterOptions, ToolMaterialItem, ToolMaterialItemCreate, ToolMaterialItemUpdate, ToolMaterialPage, ToolMaterialResponsibility, ToolResponsibleUser } from "../types/toolMaterial";
import type { WeatherSummary } from "../types/weather";
import type { VehicleDatabaseItem, VehicleDatabaseOptions, VehicleDatabasePayload, VehicleDatabaseSortDirection, VehicleDatabaseSortField } from "../types/vehicleDatabase";
import { buildToolMaterialSearchParams, type ToolMaterialListParams } from "./toolMaterialFilters";

import { fetchWithAuthRefresh } from "./authenticatedFetch";
import type { WarehouseBooking, WarehouseDirection, WarehouseHistoryDetail, WarehouseHistoryEntry, WarehouseHistoryPage, WarehousePerson, WarehouseReceipt, WarehouseToolPage } from "../types/warehouse";
import type { MaterialOrderDraft, MaterialOrderForm, MaterialOrderSavePayload } from "./materialOrders";
import type { KiloPositionCatalog, KiloPositionCreatePayload, KiloPositionTarget } from "./kiloPositions";
import { parseContentDispositionFilename, type NamedBlob } from "./namedBlob";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api";
const AUTH_REFRESH_PATH = "/auth/refresh";
let refreshAccessTokenPromise: Promise<string | null> | null = null;
const refreshedTokens = new Map<string, string>();

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function getAccessToken(): string | null {
  return localStorage.getItem("kb_access_token");
}

type AssignmentMutationApiResponse = {
  assignment: { id: number };
  warnings: MatrixConflictMessage[];
  infos: MatrixConflictMessage[];
  updated_site_cells?: Array<{ site_id: number; cells: MatrixCell[] }>;
};

type AssignmentPayload = {
  site_id?: number;
  person_id?: number;
  start_date?: string;
  end_date?: string;
  assignment_type?: AssignmentType;
  note?: string | null;
};

type AssignmentSegmentMovePayload = {
  segment_start_date: string;
  segment_end_date: string;
  target_site_id: number;
  target_start_date: string;
};

export type VehicleLatestPositionItem = {
  vehicle: {
    id: number;
    source: string;
    external_id: string;
    ctrack_node_id: number | null;
    label: string | null;
    vehicle_registration: string | null;
    fleet_number: string | null;
    description: string | null;
    is_active: boolean;
    created_at: string | null;
    updated_at: string | null;
  };
  position: {
    id: number;
    vehicle_asset_id: number;
    source: string;
    event_time_utc: string | null;
    latitude: number;
    longitude: number;
    speed: number | null;
    ignition: boolean | null;
    odometer: number | null;
    driver_id: string | null;
    driver_name: string | null;
    location_text: string | null;
    updated_at: string | null;
  };
};

export type DashboardMessagesSummary = {
  open_count: number;
  latest_messages: DashboardMessage[];
};

export type DashboardBillingItem = {
  id: number;
  kind: "measurement" | "extra_work";
  title: string;
  status: string;
  status_label: string;
  date: string | null;
};

export type DashboardBilling = {
  open_count: number;
  sites: Array<{
    site_id: number;
    site_number: string | null;
    site_name: string;
    project_manager_name: string | null;
    items: DashboardBillingItem[];
  }>;
};

export type DashboardMessageCount = {
  count: number;
};

export type DashboardMessage = {
  message_key: string;
  message_type: string;
  title: string;
  status: string;
  event_at: string | null;
  batch_id: number | null;
  extra_work_ticket_id: number | null;
  note_id: number | null;
  site_id: number | null;
  site_name: string | null;
  site_number: string | null;
  submitted_by_name: string | null;
  submitted_at: string | null;
  customer_signature_name: string | null;
  customer_signed_at: string | null;
  entry_count: number;
  position_count: number;
  note_preview: string | null;
  note_due_date: string | null;
  note_created_at: string | null;
  message_text: string | null;
  tool_id: number | null;
  tool_issue_report_id: number | null;
  tool_issue_reason: string | null;
  target_area: string | null;
  target_tab: string | null;
};

export type DashboardNoteUser = {
  id: number;
  username: string;
  display_name: string;
  role: "admin" | "project_manager" | "office";
};

export type DashboardNote = {
  id: number;
  text: string;
  due_date: string | null;
  completed: boolean;
  completed_at: string | null;
  site_id: number | null;
  employee_id: number | null;
  created_by_user_id: number;
  shared_with_user_id: number | null;
  share_revision: number;
  shared_at: string | null;
  site: {
    id: number;
    site_number: string | null;
    name: string;
  } | null;
  employee: {
    id: number;
    display_name: string;
    short_code: string;
  } | null;
  created_by: DashboardNoteUser;
  shared_with: DashboardNoteUser | null;
  created_at: string;
  updated_at: string;
};

export type DashboardNotePayload = {
  text: string;
  due_date?: string | null;
  site_id?: number | null;
  employee_id?: number | null;
  shared_with_user_id?: number | null;
};

export type DashboardNoteUpdatePayload = Partial<DashboardNotePayload> & {
  completed?: boolean;
};

export type OperationalAbsenceProjectManager = {
  id: number;
  display_name: string;
  short_code: string;
};

export type OperationalAbsenceSite = {
  id: number;
  site_number: string | null;
  name: string;
};

export type OperationalAbsence = {
  id: number;
  project_manager_id: number;
  date: string;
  start_time: string | null;
  end_time: string | null;
  site_id: number | null;
  text: string | null;
  created_by_user_id: number | null;
  created_at: string;
  updated_at: string;
  project_manager: OperationalAbsenceProjectManager;
  site: OperationalAbsenceSite | null;
};

export type OperationalAbsencePayload = {
  project_manager_id: number;
  date: string;
  start_time: string | null;
  end_time: string | null;
  site_id: number | null;
  text: string | null;
};

export type DashboardOverviewAssignedSite = {
  site: MatrixSite;
  managerLabel: string;
  internalCount: number;
  externalCount: number;
  hasWarnings: boolean;
};

export type DashboardOverviewStaffingNeed = {
  date: string;
  siteId: number;
  projectManagerPersonId: number | null;
  siteName: string;
  siteNumber: string | null;
  managerLabel: string;
};

export type DashboardOverviewConflict = {
  key: string;
  title: string;
  detail: string;
  severity: "hard" | "warning";
  date: string;
};

export type DashboardOverviewPerson = {
  id: number;
  first_name: string;
  last_name: string;
  display_name: string;
  short_code: string;
  detail?: string;
};

export type DashboardStaffingDay = {
  date: string;
  isWorkday: boolean;
  nonWorkdayLabel: string | null;
  needs: DashboardOverviewStaffingNeed[];
  freeWorkers: Array<DashboardOverviewPerson & { isExternal: boolean }>;
};

export type DashboardOverview = {
  todayAssignedWorkerCounts?: { internalCount: number; externalCount: number };
  staffingDays: DashboardStaffingDay[];
  todayAssignedSites: DashboardOverviewAssignedSite[];
  todayAssignedSiteGroups: Array<{
    manager: {
      key: string;
      label: string;
      name: string;
    };
    sites: DashboardOverviewAssignedSite[];
  }>;
  workerSummaryGroups: Array<{
    kind: "assigned" | "free";
    manager: {
      key: string;
      label: string;
      name: string;
    };
    people: DashboardOverviewPerson[];
  }>;
  totalWorkerSummaryPeople: number;
  freeWorkerGroups: Array<{
    manager: {
      key: string;
      label: string;
      name: string;
    };
    people: DashboardOverviewPerson[];
  }>;
  totalFreeWorkers: number;
  openStaffingNeeds: DashboardOverviewStaffingNeed[];
  conflicts: DashboardOverviewConflict[];
  tomorrowAssignedCount: number;
  tomorrowOpenNeeds: DashboardOverviewStaffingNeed[];
  tomorrowConflicts: DashboardOverviewConflict[];
  currentWeekNeeds: DashboardOverviewStaffingNeed[];
  nextWeekNeeds: DashboardOverviewStaffingNeed[];
  workerLookup: Array<{
    person: DashboardOverviewPerson;
    status: string;
    detail: string;
    managerLabel: string;
  }>;
};

export class ApiError extends Error {
  status: number;
  detail: unknown;

  constructor(status: number, detail: unknown) {
    super(formatApiErrorDetail(detail));
    this.status = status;
    this.detail = detail;
  }
}

function formatApiErrorDetail(detail: unknown): string {
  if (typeof detail === "string") {
    return detail;
  }
  if (Array.isArray(detail)) {
    return detail.map(formatApiErrorDetail).filter(Boolean).join(" ") || "API-Anfrage fehlgeschlagen.";
  }
  if (isRecord(detail)) {
    if (typeof detail.msg === "string") {
      return detail.msg;
    }
    if (typeof detail.message === "string") {
      return detail.message;
    }
    if (typeof detail.detail === "string") {
      return detail.detail;
    }
    try {
      return JSON.stringify(detail);
    } catch {
      return "API-Anfrage fehlgeschlagen.";
    }
  }
  return "API-Anfrage fehlgeschlagen.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function requestBlobResponse(path: string, signal?: AbortSignal): Promise<Response> {
  const response = await authenticatedFetch(path, { headers: { Accept: "*/*" }, signal });
  if (!response.ok) {
    const contentType = response.headers.get("content-type") ?? "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();
    const detail = getApiErrorDetail(payload);
    console.error("API blob request failed", {
      method: "GET",
      url: `${API_BASE_URL}${path}`,
      status: response.status,
      responseBody: payload,
    });
    throw new ApiError(response.status, detail);
  }
  return response;
}

async function requestBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  return (await requestBlobResponse(path, signal)).blob();
}

async function requestNamedBlob(path: string, signal?: AbortSignal): Promise<NamedBlob> {
  const response = await requestBlobResponse(path, signal);
  return {
    blob: await response.blob(),
    filename: parseContentDispositionFilename(response.headers.get("content-disposition")),
  };
}

async function requestMutationBlob(path: string, options: RequestInit): Promise<Blob> {
  const response = await authenticatedFetch(path, {
    ...options,
    headers: {
      Accept: "application/pdf",
      "Content-Type": "application/json",
      ...options.headers,
    },
  });
  if (!response.ok) {
    const contentType = response.headers.get("content-type") ?? "";
    const payload = contentType.includes("application/json")
      ? await response.json()
      : await response.text();
    throw new ApiError(response.status, getApiErrorDetail(payload));
  }
  return response.blob();
}

async function request<T>(path: string, options: RequestInit = {}, retryOnUnauthorized = true): Promise<T> {
  const { response, payload } = await sendRequest(path, options, retryOnUnauthorized);

  if (response.ok && /^(POST|DELETE)$/i.test(options.method ?? "GET") && /\/(photos|documents)(\/|$)/.test(path) && typeof window !== "undefined") {
    window.dispatchEvent(new Event("project-files-changed"));
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (!response.ok) {
    const detail = getApiErrorDetail(payload);
    console.error("API request failed", {
      method: options.method ?? "GET",
      url: `${API_BASE_URL}${path}`,
      requestBody: path.startsWith("/warehouse/") ? "[warehouse payload omitted]" : options.body,
      status: response.status,
      responseBody: path.startsWith("/warehouse/") ? "[warehouse response omitted]" : payload,
    });
    throw new ApiError(response.status, detail);
  }

  return payload as T;
}

export function authenticatedFetch(path: string, options: RequestInit, retryOnUnauthorized = true): Promise<Response> {
  return fetchWithAuthRefresh(`${API_BASE_URL}${path}`, options, {
    getToken: getAccessToken,
    refreshToken: refreshAccessToken,
    refreshedTokenFor,
  }, retryOnUnauthorized && path !== AUTH_REFRESH_PATH);
}

async function sendRequest(path: string, options: RequestInit = {}, retryOnUnauthorized = true): Promise<{ response: Response; payload: unknown }> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  if (options.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await authenticatedFetch(path, { ...options, headers }, retryOnUnauthorized);

  if (response.status === 204) {
    return { response, payload: undefined };
  }

  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  return { response, payload };
}

function getApiErrorDetail(payload: unknown): unknown {
  if (isRecord(payload) && "detail" in payload) {
    return payload.detail;
  }
  return payload;
}

function refreshedTokenFor(previousToken: string): string | null {
  let token = previousToken;
  const seen = new Set<string>();
  while (refreshedTokens.has(token) && !seen.has(token)) {
    seen.add(token);
    token = refreshedTokens.get(token)!;
  }
  return seen.size > 0 && token === getAccessToken() ? token : null;
}

async function refreshAccessToken(): Promise<string | null> {
  const requestedToken = getAccessToken();
  if (!requestedToken) {
    return null;
  }
  refreshAccessTokenPromise ??= request<LoginResponse>(
    AUTH_REFRESH_PATH,
    { method: "POST" },
    false,
  )
    .then((token) => {
      if (getAccessToken() !== requestedToken) {
        return null;
      }
      refreshedTokens.set(requestedToken, token.access_token);
      if (refreshedTokens.size > 8) refreshedTokens.delete(refreshedTokens.keys().next().value!);
      localStorage.setItem("kb_access_token", token.access_token);
      return token.access_token;
    })
    .catch((error) => {
      console.warn("Session refresh failed", error);
      return null;
    })
    .finally(() => {
      refreshAccessTokenPromise = null;
    });
  return refreshAccessTokenPromise;
}

function kiloPositionPath(target: KiloPositionTarget): string {
  return target.assignmentId !== undefined
    ? `/me/assignments/${encodeURIComponent(String(target.assignmentId))}/kilo-positions`
    : `/sites/${encodeURIComponent(String(target.siteId))}/kilo-positions`;
}

export const api = {
  warehousePeople(direction: WarehouseDirection, signal?: AbortSignal): Promise<WarehousePerson[]> {
    return request(`/warehouse/people?direction=${direction}`, { signal });
  },
  warehouseTools(direction: WarehouseDirection, employeeId: number, search: string, offset: number, signal?: AbortSignal): Promise<WarehouseToolPage> {
    const params = new URLSearchParams({ direction, employee_id: String(employeeId), search, offset: String(offset), limit: "40" });
    return request(`/warehouse/tools?${params}`, { signal });
  },
  bookWarehouseMovement(payload: WarehouseBooking): Promise<WarehouseReceipt> {
    return request("/warehouse/movements", { method: "POST", body: JSON.stringify(payload) });
  },
  warehouseHistory(search: string, signal?: AbortSignal): Promise<WarehouseHistoryPage> {
    return request(`/admin/tool-material-items/movements?${search}`, { signal, cache: "no-store" });
  },
  warehouseHistoryDetail(id: number, signal?: AbortSignal): Promise<WarehouseHistoryDetail> {
    return request(`/admin/tool-material-items/movements/${id}`, { signal, cache: "no-store" });
  },
  reviewWarehouseMovement(id: number, reviewed: boolean, expectedVersion: number): Promise<WarehouseHistoryEntry> {
    return request(`/admin/tool-material-items/movements/${id}/review`, {
      method: "PATCH", body: JSON.stringify({ reviewed, expected_version: expectedVersion }), cache: "no-store",
    });
  },
  async login(username: string, password: string): Promise<LoginResponse> {
    return request<LoginResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
  },

  async me(): Promise<CurrentUser> {
    return request<CurrentUser>("/auth/me");
  },

  async changePassword(newPassword: string): Promise<CurrentUser> {
    return request<CurrentUser>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ new_password: newPassword }),
    });
  },

  async logout(): Promise<void> {
    return request<void>("/auth/logout", { method: "POST" }, false);
  },

  async registerPushDevice(payload: {
    platform: string;
    token: string;
    device_id?: string | null;
  }): Promise<{ id: number; platform: string; is_active: boolean; last_seen_at: string | null }> {
    return request<{ id: number; platform: string; is_active: boolean; last_seen_at: string | null }>(
      "/me/push-devices/register",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  async dashboardWeather(): Promise<WeatherSummary> {
    return request<WeatherSummary>("/dashboard/weather");
  },

  async dashboardOverview(params: {
    historyStart: string;
    today: string;
    tomorrow: string;
    weekEnd: string;
    nextWeekStart: string;
    nextWeekEnd: string;
  }): Promise<DashboardOverview> {
    const search = new URLSearchParams({
      history_start: params.historyStart,
      today: params.today,
      tomorrow: params.tomorrow,
      week_end: params.weekEnd,
      next_week_start: params.nextWeekStart,
      next_week_end: params.nextWeekEnd,
    });
    return request<DashboardOverview>(`/dashboard/overview?${search.toString()}`);
  },

  async dashboardMeasurementSubmissions(params: { limit?: number } = {}): Promise<MeasurementDashboardSubmission[]> {
    const search = new URLSearchParams();
    if (params.limit !== undefined) {
      search.set("limit", String(params.limit));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<MeasurementDashboardSubmission[]>(`/dashboard/measurement-submissions${suffix}`);
  },

  async dashboardMessagesSummary(params: { limit?: number } = {}): Promise<DashboardMessagesSummary> {
    // Omitting limit returns the complete inbox, not a six-message preview.
    const search = new URLSearchParams();
    if (params.limit !== undefined) {
      search.set("limit", String(params.limit));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<DashboardMessagesSummary>(`/dashboard/messages/summary${suffix}`);
  },

  async dashboardMessageUnreadCount(): Promise<DashboardMessageCount> {
    return request<DashboardMessageCount>("/dashboard/messages/unread-count");
  },

  async dashboardBilling(): Promise<DashboardBilling> {
    return request<DashboardBilling>("/dashboard/billing");
  },

  async dismissDashboardMessage(messageKey: string): Promise<void> {
    await request<void>(`/dashboard/messages/${encodeURIComponent(messageKey)}/dismiss`, {
      method: "POST",
    });
  },

  async dashboardNotes(params: { completed?: boolean | null; siteId?: number | null } = {}): Promise<DashboardNote[]> {
    const search = new URLSearchParams();
    if (params.completed !== null && params.completed !== undefined) {
      search.set("completed", String(params.completed));
    }
    if (params.siteId !== null && params.siteId !== undefined) {
      search.set("site_id", String(params.siteId));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<DashboardNote[]>(`/dashboard/notes${suffix}`);
  },

  async dashboardNote(noteId: number): Promise<DashboardNote> {
    return request<DashboardNote>(`/dashboard/notes/${noteId}`);
  },

  async dashboardNoteSiteOptions(): Promise<SiteSummary[]> {
    return request<SiteSummary[]>("/dashboard/notes/site-options");
  },

  async dashboardNoteShareUserOptions(): Promise<DashboardNoteUser[]> {
    return request<DashboardNoteUser[]>("/dashboard/notes/share-user-options");
  },

  async createDashboardNote(payload: DashboardNotePayload): Promise<DashboardNote> {
    return request<DashboardNote>("/dashboard/notes", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateDashboardNote(noteId: number, payload: DashboardNoteUpdatePayload): Promise<DashboardNote> {
    return request<DashboardNote>(`/dashboard/notes/${noteId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteDashboardNote(noteId: number): Promise<void> {
    await request<void>(`/dashboard/notes/${noteId}`, { method: "DELETE" });
  },

  async operationalAbsences(params: { startDate: string; endDate: string }): Promise<OperationalAbsence[]> {
    const search = new URLSearchParams({
      start: params.startDate,
      end: params.endDate,
    });
    return request<OperationalAbsence[]>(`/operational-absences?${search.toString()}`);
  },

  async operationalAbsenceProjectManagers(): Promise<OperationalAbsenceProjectManager[]> {
    return request<OperationalAbsenceProjectManager[]>("/operational-absences/project-manager-options");
  },

  async operationalAbsenceSiteOptions(): Promise<OperationalAbsenceSite[]> {
    return request<OperationalAbsenceSite[]>("/operational-absences/site-options");
  },

  async createOperationalAbsence(payload: OperationalAbsencePayload): Promise<OperationalAbsence> {
    return request<OperationalAbsence>("/operational-absences", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async deleteOperationalAbsence(absenceId: number): Promise<void> {
    await request<void>(`/operational-absences/${absenceId}`, { method: "DELETE" });
  },

  async persons(params: { isActive?: boolean | null } = { isActive: true }): Promise<Person[]> {
    const search = new URLSearchParams();
    if (params.isActive !== null && params.isActive !== undefined) {
      search.set("is_active", String(params.isActive));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    const people = await request<Person[]>(`/persons${suffix}`);
    return people.filter((person) => person.deleted_at === null);
  },

  async personMap(): Promise<PersonMapResponse> {
    return request<PersonMapResponse>("/persons/map");
  },

  async personToolMaterialItems(personId: number): Promise<PersonToolMaterialItem[]> {
    return request<PersonToolMaterialItem[]>(`/persons/${personId}/tool-material-items`);
  },

  async vehicleLatestPositions(): Promise<VehicleLatestPositionItem[]> {
    return request<VehicleLatestPositionItem[]>("/vehicles/latest-positions");
  },

  async vehicleDatabaseItems(params: {
    search?: string;
    sortBy?: VehicleDatabaseSortField;
    sortDirection?: VehicleDatabaseSortDirection;
  } = {}): Promise<VehicleDatabaseItem[]> {
    const search = new URLSearchParams();
    if (params.search?.trim()) search.set("search", params.search.trim());
    if (params.sortBy) search.set("sort_by", params.sortBy);
    if (params.sortDirection) search.set("sort_direction", params.sortDirection);
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<VehicleDatabaseItem[]>(`/admin/vehicles${suffix}`);
  },

  async vehicleDatabaseItem(vehicleId: number): Promise<VehicleDatabaseItem> {
    return request<VehicleDatabaseItem>(`/admin/vehicles/${vehicleId}`);
  },

  async vehicleDatabaseOptions(): Promise<VehicleDatabaseOptions> {
    return request<VehicleDatabaseOptions>("/admin/vehicles/options");
  },

  async createVehicleDatabaseItem(payload: VehicleDatabasePayload): Promise<VehicleDatabaseItem> {
    return request<VehicleDatabaseItem>("/admin/vehicles", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateVehicleDatabaseItem(vehicleId: number, payload: VehicleDatabasePayload): Promise<VehicleDatabaseItem> {
    return request<VehicleDatabaseItem>(`/admin/vehicles/${vehicleId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteVehicleDatabaseItem(vehicleId: number): Promise<void> {
    await request<void>(`/admin/vehicles/${vehicleId}`, { method: "DELETE" });
  },

  async toolMaterialItems(params: ToolMaterialListParams = {}): Promise<ToolMaterialItem[]> {
    const search = buildToolMaterialSearchParams(params);
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<ToolMaterialItem[]>(`/admin/tool-material-items${suffix}`);
  },

  async toolMaterialItemsPage(params: ToolMaterialListParams = {}): Promise<ToolMaterialPage> {
    const search = buildToolMaterialSearchParams(params);
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<ToolMaterialPage>(`/admin/tool-material-items/page${suffix}`);
  },

  async toolMaterialItem(itemId: number): Promise<ToolMaterialItem> {
    return request<ToolMaterialItem>(`/admin/tool-material-items/${itemId}`);
  },

  async toolMaterialFilterOptions(): Promise<ToolMaterialFilterOptions> {
    return request<ToolMaterialFilterOptions>("/admin/tool-material-items/filter-options");
  },

  async toolMaterialFilterOptionsForColumn(column: string): Promise<ToolMaterialFilterOption[]> {
    return request<ToolMaterialFilterOption[]>(
      `/admin/tool-material-items/filter-options/${encodeURIComponent(column)}`,
    );
  },

  async toolMaterialResponsibility(): Promise<ToolMaterialResponsibility> {
    return request<ToolMaterialResponsibility>("/admin/tool-material-items/responsibility");
  },

  async toolMaterialResponsibleUserOptions(): Promise<ToolResponsibleUser[]> {
    return request<ToolResponsibleUser[]>("/admin/tool-material-items/responsibility/options");
  },

  async updateToolMaterialResponsibility(
    toolResponsibleUserId: number | null,
  ): Promise<ToolMaterialResponsibility> {
    return request<ToolMaterialResponsibility>("/admin/tool-material-items/responsibility", {
      method: "PUT",
      body: JSON.stringify({ tool_responsible_user_id: toolResponsibleUserId }),
    });
  },

  async createToolMaterialItem(payload: ToolMaterialItemCreate): Promise<ToolMaterialItem> {
    return request<ToolMaterialItem>("/admin/tool-material-items", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateToolMaterialItem(itemId: number, payload: ToolMaterialItemUpdate): Promise<ToolMaterialItem> {
    return request<ToolMaterialItem>(`/admin/tool-material-items/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteToolMaterialItem(itemId: number): Promise<void> {
    await request<void>(`/admin/tool-material-items/${itemId}`, { method: "DELETE" });
  },

  async searchPersonAddress(query: string): Promise<PersonGeocodeSearchResult[]> {
    const search = new URLSearchParams({ q: query, limit: "5" });
    return request<PersonGeocodeSearchResult[]>(`/persons/geocode/search?${search.toString()}`);
  },

  async users(): Promise<AdminUser[]> {
    return request<AdminUser[]>("/users");
  },

  async testMicrosoftGraphConnection(): Promise<MicrosoftGraphConnectionTestResponse> {
    return request<MicrosoftGraphConnectionTestResponse>("/admin/integrations/microsoft-graph/test");
  },

  async createMicrosoftGraphTestProjectFolder(): Promise<MicrosoftGraphCreateTestFolderResponse> {
    return request<MicrosoftGraphCreateTestFolderResponse>(
      "/admin/integrations/microsoft-graph/create-test-project-folder",
      { method: "POST" },
    );
  },

  async backfillMicrosoftGraphProjectFolders(limit = 10): Promise<MicrosoftGraphBackfillProjectFoldersResponse> {
    const search = new URLSearchParams({ limit: String(limit) });
    return request<MicrosoftGraphBackfillProjectFoldersResponse>(
      `/admin/integrations/microsoft-graph/backfill-project-folders?${search.toString()}`,
      { method: "POST" },
    );
  },

  async createPerson(payload: PersonCreate): Promise<Person> {
    return request<Person>("/persons", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async createExternalPerson(displayName: string): Promise<Person> {
    return request<Person>("/persons/external", {
      method: "POST",
      body: JSON.stringify({ display_name: displayName }),
    });
  },

  async updatePerson(personId: number, payload: PersonUpdate): Promise<Person> {
    return request<Person>(`/persons/${personId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async personHoursAccount(personId: number): Promise<PersonHoursAccount> {
    return request<PersonHoursAccount>(`/persons/${personId}/hours-account`);
  },

  async createPersonHoursManualAdjustment(personId: number, payload: PersonHoursManualAdjustmentPayload): Promise<PersonHoursAccount> {
    return request<PersonHoursAccount>(`/persons/${personId}/hours-account/manual-adjustment`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async createPersonHoursPayout(personId: number, payload: PersonHoursPayoutPayload): Promise<PersonHoursAccount> {
    return request<PersonHoursAccount>(`/persons/${personId}/hours-account/payout`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async personRemovalPlan(personId: number): Promise<PersonRemovePlan> {
    return request<PersonRemovePlan>(`/persons/${personId}/removal-plan`);
  },

  async removePerson(personId: number): Promise<PersonRemoveResponse> {
    return request<PersonRemoveResponse>(`/persons/${personId}/remove`, { method: "POST" });
  },

  async deletePerson(personId: number): Promise<void> {
    return request<void>(`/persons/${personId}`, { method: "DELETE" });
  },

  async personRegularWorkingTime(personId: number): Promise<PayrollWeeklyPlan[]> {
    return request<PayrollWeeklyPlan[]>(`/persons/${personId}/regular-working-time`);
  },

  async savePersonRegularWorkingTime(
    personId: number,
    payload: PayrollWeeklyPlanUpdate,
  ): Promise<PayrollWeeklyPlan> {
    return request<PayrollWeeklyPlan>(`/persons/${personId}/regular-working-time`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  async customers(params: { isActive?: boolean | null } = { isActive: true }): Promise<Customer[]> {
    const search = new URLSearchParams();
    if (params.isActive !== null && params.isActive !== undefined) {
      search.set("is_active", String(params.isActive));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<Customer[]>(`/customers${suffix}`);
  },

  async createCustomer(payload: CustomerCreate): Promise<Customer> {
    return request<Customer>("/customers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateCustomer(customerId: number, payload: CustomerUpdate): Promise<Customer> {
    return request<Customer>(`/customers/${customerId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async removeCustomer(customerId: number): Promise<CustomerRemoveResponse> {
    return request<CustomerRemoveResponse>(`/customers/${customerId}/remove`, { method: "POST" });
  },

  async createUser(payload: AdminUserCreate): Promise<AdminUser> {
    return request<AdminUser>("/users", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateUser(userId: number, payload: AdminUserUpdate): Promise<AdminUser> {
    return request<AdminUser>(`/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async resetUserPassword(userId: number, password: string): Promise<AdminUser> {
    return request<AdminUser>(`/users/${userId}/reset-password`, {
      method: "POST",
      body: JSON.stringify({ password }),
    });
  },

  async disableUser(userId: number): Promise<AdminUser> {
    return request<AdminUser>(`/users/${userId}/disable`, { method: "POST" });
  },

  async deleteUser(userId: number): Promise<void> {
    return request<void>(`/users/${userId}`, { method: "DELETE" });
  },

  async timeEntries(params: {
    personId?: number;
    siteId?: number;
    dateFrom?: string;
    dateTo?: string;
    includeGpsStatus?: boolean;
    reviewOpenOnly?: boolean;
    projectMountingOnly?: boolean;
    signal?: AbortSignal;
  } = {}): Promise<TimeEntry[]> {
    const search = new URLSearchParams();
    if (params.personId !== undefined) {
      search.set("person_id", String(params.personId));
    }
    if (params.siteId !== undefined) {
      search.set("site_id", String(params.siteId));
    }
    if (params.dateFrom) {
      search.set("date_from", params.dateFrom);
    }
    if (params.dateTo) {
      search.set("date_to", params.dateTo);
    }
    if (params.includeGpsStatus) {
      search.set("include_gps_status", "true");
    }
    if (params.reviewOpenOnly) {
      search.set("review_open_only", "true");
    }
    if (params.projectMountingOnly) {
      search.set("project_mounting_only", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<TimeEntry[]>(`/time-entries${suffix}`, { signal: params.signal });
  },

  async timeEntryReviewWeek(params: { dateFrom: string; dateTo: string; signal?: AbortSignal }): Promise<TimeEntryReviewWeek> {
    const search = new URLSearchParams({
      date_from: params.dateFrom,
      date_to: params.dateTo,
    });
    return request<TimeEntryReviewWeek>(`/time-entries/review-week?${search.toString()}`, { signal: params.signal });
  },

  async payrollSiteCockpit(params: {
    dateFrom: string;
    dateTo: string;
    signal?: AbortSignal;
  }): Promise<PayrollSiteCockpit> {
    const search = new URLSearchParams({
      date_from: params.dateFrom,
      date_to: params.dateTo,
    });
    return request<PayrollSiteCockpit>(
      `/time-entries/payroll-site-cockpit?${search.toString()}`,
      { signal: params.signal },
    );
  },

  async createTimeEntry(payload: TimeEntryCreate): Promise<TimeEntry> {
    return request<TimeEntry>("/time-entries", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async timeEntryDayStatus(params: { personId: number; workDate: string }): Promise<PersonWorkDay> {
    const search = new URLSearchParams({
      person_id: String(params.personId),
      work_date: params.workDate,
    });
    return request<PersonWorkDay>(`/time-entries/day-status?${search.toString()}`, { cache: "no-store" });
  },

  async setTimeEntryDayOvernightStatus(params: {
    personId: number;
    workDate: string;
    overnightStatus: OvernightStatus;
  }): Promise<PersonWorkDay> {
    const search = new URLSearchParams({
      person_id: String(params.personId),
      work_date: params.workDate,
    });
    return request<PersonWorkDay>(`/time-entries/day-status?${search.toString()}`, {
      method: "PATCH",
      body: JSON.stringify({ overnight_status: params.overnightStatus }),
    });
  },

  async updateTimeEntry(entryId: number, payload: TimeEntryUpdate): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteTimeEntry(entryId: number): Promise<void> {
    await request<void>(`/time-entries/${entryId}`, { method: "DELETE" });
  },

  async deleteTimeEntryFromPayrollReview(entryId: number): Promise<TimeEntryPayrollDeleteResult> {
    return request<TimeEntryPayrollDeleteResult>(`/time-entries/${entryId}/payroll`, { method: "DELETE" });
  },

  async approveTimeEntryReview(entryId: number): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/review/approve`, { method: "POST" });
  },

  async correctTimeEntryReview(entryId: number, payload: TimeEntryCorrection): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/review/correct`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async decideTimeEntryReview(entryId: number, payload: TimeEntryReviewDecisionPayload): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/review/decision`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async setTimeEntryPayrollReview(entryId: number, reviewed: boolean): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/payroll-review`, {
      method: "POST",
      body: JSON.stringify({ reviewed }),
    });
  },

  async setTimeEntryPayrollCorrection(entryId: number, payload: TimeEntryPayrollCorrection): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/payroll-correction`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async setTimeEntryPayrollDateCorrection(entryId: number, payload: TimeEntryPayrollDateCorrection): Promise<TimeEntry> {
    return request<TimeEntry>(`/time-entries/${entryId}/payroll-date-correction`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async timeEntryWeeklyReviews(params: { isoYear: number; isoWeek?: number; signal?: AbortSignal }): Promise<TimeEntryWeeklyReview[]> {
    const search = new URLSearchParams({
      iso_year: String(params.isoYear),
    });
    if (params.isoWeek !== undefined) {
      search.set("iso_week", String(params.isoWeek));
    }
    return request<TimeEntryWeeklyReview[]>(`/time-entries/weekly-reviews?${search.toString()}`, { signal: params.signal });
  },

  async timeEntryPayrollWeek(params: { isoYear: number; isoWeek: number; signal?: AbortSignal }): Promise<TimeEntryPayrollWeek> {
    const search = new URLSearchParams({
      iso_year: String(params.isoYear),
      iso_week: String(params.isoWeek),
    });
    return request<TimeEntryPayrollWeek>(`/time-entries/payroll-week?${search.toString()}`, { signal: params.signal });
  },

  async payrollMonthPeriod(params: { year: number; month: number; signal?: AbortSignal }): Promise<PayrollMonthPeriod> {
    return request<PayrollMonthPeriod>(`/payroll-months/${params.year}/${params.month}`, { signal: params.signal, cache: "no-store" });
  },

  async payrollMonthLockStatus(params: { year: number; month: number; signal?: AbortSignal }): Promise<PayrollMonthLockStatus> {
    return request<PayrollMonthLockStatus>(`/payroll-months/${params.year}/${params.month}/lock-status`, { cache: "no-store", signal: params.signal });
  },

  async lockPayrollMonth(params: { year: number; month: number }): Promise<PayrollMonthPeriod> {
    return request<PayrollMonthPeriod>(`/payroll-months/${params.year}/${params.month}/lock`, {
      method: "POST",
      body: JSON.stringify({ confirmed: true }),
    });
  },

  async reopenPayrollMonth(params: { year: number; month: number; reason: string }): Promise<PayrollMonthPeriod> {
    return request<PayrollMonthPeriod>(`/payroll-months/${params.year}/${params.month}/reopen`, {
      method: "POST",
      body: JSON.stringify({ reason: params.reason }),
    });
  },

  async approvePayrollPersonMonth(params: { year: number; month: number; personId: number; acknowledgedBlockerCount: number; acknowledgedBlockerFingerprint: string }): Promise<PayrollMonthPeriod> {
    return request<PayrollMonthPeriod>(`/payroll-months/${params.year}/${params.month}/people/${params.personId}/approve`, {
      method: "POST",
      body: JSON.stringify({ confirmed: true, acknowledged_blocker_count: params.acknowledgedBlockerCount, acknowledged_blocker_fingerprint: params.acknowledgedBlockerFingerprint }),
    });
  },

  async payrollRemarks(params: { year: number; month: number; personId: number }): Promise<PayrollRemarks> {
    return request<PayrollRemarks>(`/payroll-months/${params.year}/${params.month}/people/${params.personId}/remarks`, { cache: "no-store" });
  },

  async savePayrollRemarks(params: { year: number; month: number; personId: number; remarks: string }): Promise<PayrollRemarks> {
    return request<PayrollRemarks>(`/payroll-months/${params.year}/${params.month}/people/${params.personId}/remarks`, {
      method: "PUT", body: JSON.stringify({ remarks: params.remarks }),
    });
  },

  async reopenPayrollPersonMonth(params: { year: number; month: number; personId: number; reason: string }): Promise<PayrollMonthPeriod> {
    return request<PayrollMonthPeriod>(`/payroll-months/${params.year}/${params.month}/people/${params.personId}/reopen`, {
      method: "POST",
      body: JSON.stringify({ reason: params.reason }),
    });
  },

  async myTimeEntryWeeklyReviews(params: { isoYear: number; isoWeek?: number }): Promise<TimeEntryWeeklyReview[]> {
    const search = new URLSearchParams({
      iso_year: String(params.isoYear),
    });
    if (params.isoWeek !== undefined) {
      search.set("iso_week", String(params.isoWeek));
    }
    return request<TimeEntryWeeklyReview[]>(`/me/time-entry-weekly-reviews?${search.toString()}`);
  },

  async markTimeEntryWeeklyReview(payload: { personId: number; isoYear: number; isoWeek: number }): Promise<TimeEntryWeeklyReview> {
    return request<TimeEntryWeeklyReview>("/time-entries/weekly-reviews", {
      method: "POST",
      body: JSON.stringify({
        person_id: payload.personId,
        iso_year: payload.isoYear,
        iso_week: payload.isoWeek,
      }),
    });
  },

  async resetTimeEntryWeeklyReview(payload: { personId: number; isoYear: number; isoWeek: number }): Promise<TimeEntryWeeklyReview> {
    return request<TimeEntryWeeklyReview>("/time-entries/weekly-reviews/reset", {
      method: "POST",
      body: JSON.stringify({
        person_id: payload.personId,
        iso_year: payload.isoYear,
        iso_week: payload.isoWeek,
      }),
    });
  },


  async siteSummaries(params: { includeClosed?: boolean; signal?: AbortSignal } = {}): Promise<SiteSummary[]> {
    const search = new URLSearchParams();
    if (params.includeClosed) {
      search.set("include_closed", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<SiteSummary[]>(`/sites/summary${suffix}`, { signal: params.signal });
  },

  async sites(params: { includeClosed?: boolean } = {}): Promise<Site[]> {
    const search = new URLSearchParams();
    if (params.includeClosed) {
      search.set("include_closed", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<Site[]>(`/sites${suffix}`);
  },

  async siteProjectManagers(): Promise<Person[]> {
    return request<Person[]>("/sites/project-managers");
  },

  async siteMap(): Promise<SiteMapResponse> {
    return request<SiteMapResponse>("/sites/map");
  },

  async searchSiteAddress(query: string): Promise<SiteGeocodeSearchResult[]> {
    const search = new URLSearchParams({ q: query, limit: "5" });
    return request<SiteGeocodeSearchResult[]>(`/sites/geocode/search?${search.toString()}`);
  },

  async mobileProjectNotes(assignmentId: number): Promise<{ info: string | null; note_blocks: { id: number; number: number; title: string; content: string; updated_at: string }[] }> {
    return request(`/me/assignments/${assignmentId}/project-notes`);
  },

  async siteNotes(siteId: number): Promise<SiteNotes> {
    return request<SiteNotes>(`/sites/${siteId}/notes`);
  },

  async updateSiteInternalNotes(siteId: number, content: string, expectedRevision: number): Promise<SiteNotes> {
    return request<SiteNotes>(`/sites/${siteId}/notes/internal`, {
      method: "PATCH", body: JSON.stringify({ content, expected_revision: expectedRevision }),
    });
  },

  async createSiteNoteBlock(siteId: number): Promise<SiteNoteBlock> {
    return request<SiteNoteBlock>(`/sites/${siteId}/notes/blocks`, { method: "POST" });
  },

  async updateSiteNoteBlock(siteId: number, blockId: number, payload: SiteNoteBlockUpdate): Promise<SiteNoteBlock> {
    return request<SiteNoteBlock>(`/sites/${siteId}/notes/blocks/${blockId}`, {
      method: "PATCH", body: JSON.stringify(payload),
    });
  },

  async deleteSiteNoteBlock(siteId: number, blockId: number, expectedRevision: number): Promise<void> {
    await request<void>(`/sites/${siteId}/notes/blocks/${blockId}?expected_revision=${expectedRevision}`, { method: "DELETE" });
  },

  async site(siteId: number): Promise<Site> {
    return request<Site>(`/sites/${siteId}`);
  },

  async createSite(payload: SiteCreate): Promise<Site> {
    return request<Site>("/sites", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateSite(siteId: number, payload: SiteUpdate): Promise<Site> {
    return request<Site>(`/sites/${siteId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async closeSite(siteId: number): Promise<Site> {
    return request<Site>(`/sites/${siteId}/close`, { method: "POST" });
  },

  async reactivateSite(siteId: number): Promise<Site> {
    return request<Site>(`/sites/${siteId}/reactivate`, { method: "POST" });
  },

  async checkSiteLocation(siteId: number): Promise<Site> {
    return request<Site>(`/sites/${siteId}/check-location`, { method: "POST" });
  },

  async siteRemovalPlan(siteId: number): Promise<SiteRemovePlan> {
    return request<SiteRemovePlan>(`/sites/${siteId}/removal-plan`);
  },

  async projectFolders(siteId: number, signal?: AbortSignal): Promise<ProjectFolder[]> {
    return request<ProjectFolder[]>(`/sites/${siteId}/project-folders`, { signal });
  },

  async kiloPositionCatalog(
    target: KiloPositionTarget,
    options: { signal?: AbortSignal; refresh?: boolean } = {},
  ): Promise<KiloPositionCatalog> {
    const refresh = options.refresh ? "?refresh=true" : "";
    return request<KiloPositionCatalog>(
      `${kiloPositionPath(target)}/catalog${refresh}`,
      { signal: options.signal },
    );
  },

  async createKiloPosition(
    target: KiloPositionTarget,
    payload: KiloPositionCreatePayload,
  ): Promise<ProjectFolderDocumentItem> {
    return request<ProjectFolderDocumentItem>(
      kiloPositionPath(target),
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async createMaterialOrderDraft(siteId: number): Promise<MaterialOrderDraft> {
    return request<MaterialOrderDraft>(`/sites/${encodeURIComponent(String(siteId))}/material-orders/draft`, {
      method: "POST",
    });
  },

  async materialOrderTemplate(siteId: number): Promise<Blob> {
    return requestBlob(`/sites/${encodeURIComponent(String(siteId))}/material-orders/template`);
  },

  async materialOrderForm(siteId: number): Promise<MaterialOrderForm> {
    return request<MaterialOrderForm>(`/sites/${encodeURIComponent(String(siteId))}/material-orders/form`);
  },

  async materialOrderDraft(siteId: number, draftId: string): Promise<MaterialOrderDraft> {
    return request<MaterialOrderDraft>(
      `/sites/${encodeURIComponent(String(siteId))}/material-orders/${encodeURIComponent(draftId)}`,
    );
  },

  async updateMaterialOrderDraft(
    siteId: number,
    draftId: string,
    payload: MaterialOrderSavePayload,
  ): Promise<MaterialOrderDraft> {
    return request<MaterialOrderDraft>(
      `/sites/${encodeURIComponent(String(siteId))}/material-orders/${encodeURIComponent(draftId)}`,
      { method: "PUT", body: JSON.stringify(payload) },
    );
  },

  async completeMaterialOrder(
    siteId: number,
    draftId: string,
    payload: MaterialOrderSavePayload,
  ): Promise<{ draft: MaterialOrderDraft; document: ProjectFolderDocumentItem }> {
    return request<{ draft: MaterialOrderDraft; document: ProjectFolderDocumentItem }>(
      `/sites/${encodeURIComponent(String(siteId))}/material-orders/${encodeURIComponent(draftId)}/complete`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async materialOrderPreviewPdf(
    siteId: number,
    draftId: string,
    payload: MaterialOrderSavePayload,
  ): Promise<Blob> {
    return requestMutationBlob(
      `/sites/${encodeURIComponent(String(siteId))}/material-orders/${encodeURIComponent(draftId)}/preview-pdf`,
      { method: "POST", body: JSON.stringify(payload) },
    );
  },

  async updateProjectFolderVisibility(siteId: number, folderKey: string, visible: boolean): Promise<ProjectFolder> {
    return request<ProjectFolder>(`/sites/${siteId}/project-folders/${encodeURIComponent(folderKey)}/visibility`, {
      method: "PATCH",
      body: JSON.stringify({ visible_for_monteurs: visible }),
    });
  },

  async projectFolderFileCount(siteId: number, folderKey: string): Promise<{ file_count: number | null; refreshing?: boolean }> {
    return request<{ file_count: number | null; refreshing?: boolean }>(`/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/file-count`);
  },

  async projectFolderDocuments(siteId: number, folderKey: string, signal?: AbortSignal): Promise<ProjectFolderDocumentList> {
    return request<ProjectFolderDocumentList>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/children`,
      { signal },
    );
  },

  async projectPhotoAppendixPdf(siteId: number): Promise<Blob> {
    return requestBlob(`/sites/${encodeURIComponent(String(siteId))}/project-photos/photo-appendix`);
  },

  async projectFolderItemChildren(
    siteId: number,
    folderKey: string,
    itemId: string,
    signal?: AbortSignal,
  ): Promise<ProjectFolderDocumentList> {
    const encodedSiteId = encodeURIComponent(String(siteId));
    const encodedFolderKey = encodeURIComponent(folderKey);
    const encodedItemId = encodeURIComponent(itemId);
    return request<ProjectFolderDocumentList>(
      `/sites/${encodedSiteId}/documents/folders/${encodedFolderKey}/items/${encodedItemId}/children`,
      { signal },
    );
  },

  async moveProjectFolderDocument(siteId: number, folderKey: string, itemId: string, targetFolderKey: string, targetParentItemId: string | null): Promise<ProjectFolderDocumentItem> {
    const moved = await request<ProjectFolderDocumentItem>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/items/${encodeURIComponent(itemId)}/move`,
      { method: "PATCH", body: JSON.stringify({ target_folder_key: targetFolderKey, target_parent_item_id: targetParentItemId }) },
    );
    window.dispatchEvent(new Event("project-files-changed"));
    return moved;
  },

  async renameProjectFolderDocument(siteId: number, folderKey: string, itemId: string, name: string): Promise<ProjectFolderDocumentItem> {
    return request<ProjectFolderDocumentItem>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/items/${encodeURIComponent(itemId)}/name`,
      { method: "PATCH", body: JSON.stringify({ name }) },
    );
  },

  async deleteProjectFolderDocument(siteId: number, folderKey: string, itemId: string): Promise<void> {
    return request<void>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/items/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    );
  },

  async createProjectSubfolder(siteId: number, folderKey: string, name: string, parentItemId: string | null): Promise<ProjectFolderDocumentItem> {
    return request<ProjectFolderDocumentItem>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/subfolders`,
      { method: "POST", body: JSON.stringify({ name, parent_item_id: parentItemId }) },
    );
  },

  projectPdfInvoiceStatus(siteId: number, folderKey: string, itemId: string, signal: AbortSignal, version?: string | null) {
    const query = version ? "?version=" + encodeURIComponent(version) : "";
    return request<{ is_einvoice: boolean | null }>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/items/${encodeURIComponent(itemId)}/pdf/invoice-status${query}`,
      { signal, cache: "no-store" },
    );
  },

  async downloadProjectFolderDocument(
    siteId: number,
    folderKey: string,
    itemId: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    return requestBlob(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/items/${encodeURIComponent(itemId)}/download`,
      signal,
    );
  },

  async projectFolderDocumentContent(
    siteId: number,
    folderKey: string,
    itemId: string,
    disposition: "inline" | "attachment" = "inline",
  ): Promise<Blob> {
    const encodedSiteId = encodeURIComponent(String(siteId));
    const encodedFolderKey = encodeURIComponent(folderKey);
    const encodedItemId = encodeURIComponent(itemId);
    const encodedDisposition = encodeURIComponent(disposition);
    const path = `/sites/${encodedSiteId}/documents/folders/${encodedFolderKey}`
      + `/items/${encodedItemId}/content?disposition=${encodedDisposition}`;
    return requestBlob(path);
  },

  async updateProjectFolderDocumentCaption(
    siteId: number,
    folderKey: string,
    itemId: string,
    caption: string | null,
  ): Promise<ProjectFolderDocumentItem> {
    return request<ProjectFolderDocumentItem>(
      `/sites/${encodeURIComponent(String(siteId))}/documents/folders/${encodeURIComponent(folderKey)}`
      + `/items/${encodeURIComponent(itemId)}/caption`,
      {
        method: "PATCH",
        body: JSON.stringify({ caption }),
      },
    );
  },

  async projectFolderDocumentThumbnail(
    siteId: number,
    folderKey: string,
    itemId: string,
    version?: string | null,
  ): Promise<Blob> {
    const encodedSiteId = encodeURIComponent(String(siteId));
    const encodedFolderKey = encodeURIComponent(folderKey);
    const encodedItemId = encodeURIComponent(itemId);
    const path = `/sites/${encodedSiteId}/documents/folders/${encodedFolderKey}/items/${encodedItemId}/thumbnail${version ? `?v=${encodeURIComponent(version)}` : ""}`;
    return projectThumbnailCache.load(
      localStorage.getItem("kb_access_token"), path, () => requestBlob(path), Boolean(version),
    );
  },

  async uploadProjectFolderDocument(
    siteId: number,
    folderKey: string,
    file: File,
    parentItemId?: string,
  ): Promise<ProjectFolderDocumentItem> {
    const formData = new FormData();
    formData.append("file", file);
    if (parentItemId) formData.append("parent_item_id", parentItemId);
    return request<ProjectFolderDocumentItem>(
      `/sites/${siteId}/documents/folders/${encodeURIComponent(folderKey)}/upload`,
      {
        method: "POST",
        body: formData,
      },
    );
  },


  async measurementBases(siteId: number): Promise<MeasurementBase[]> {
    return request<MeasurementBase[]>(`/sites/${siteId}/measurement-bases`);
  },

  async updateMeasurementBase(siteId: number, baseId: number, payload: MeasurementBaseUpdate): Promise<MeasurementBase> {
    return request<MeasurementBase>(`/sites/${siteId}/measurement-bases/${baseId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async activateMeasurementBase(siteId: number, baseId: number): Promise<MeasurementBase[]> {
    return request<MeasurementBase[]>(`/sites/${siteId}/measurement-bases/${baseId}/activate`, {
      method: "POST",
    });
  },

  async deleteMeasurementBase(siteId: number, baseId: number): Promise<MeasurementBase[]> {
    return request<MeasurementBase[]>(`/sites/${siteId}/measurement-bases/${baseId}`, {
      method: "DELETE",
    });
  },

  async measurementItems(siteId: number, params: { measurementBaseId?: number | null; activeOnly?: boolean } = {}): Promise<MeasurementItem[]> {
    const search = new URLSearchParams();
    if (params.measurementBaseId !== null && params.measurementBaseId !== undefined) {
      search.set("measurement_base_id", String(params.measurementBaseId));
    }
    if (params.activeOnly) {
      search.set("active_only", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<MeasurementItem[]>(`/sites/${siteId}/measurement-items${suffix}`, {
      cache: "no-store",
    });
  },

  async measurementTimesheet(siteId: number): Promise<MeasurementTimesheet> {
    return request<MeasurementTimesheet>(`/sites/${siteId}/measurement-timesheet`);
  },

  async hideMeasurementItem(siteId: number, measurementItemId: number): Promise<MeasurementItem> {
    return request<MeasurementItem>(`/sites/${siteId}/measurement-items/${measurementItemId}/hide`, {
      method: "POST",
    });
  },

  async measurementTimeAnalysis(siteId: number): Promise<MeasurementTimeAnalysis> {
    return request<MeasurementTimeAnalysis>(`/sites/${siteId}/measurement-time-analysis`);
  },

  async siteMeasurementBatches(
    siteId: number,
    params: { measurementBaseId?: number | null; activeOnly?: boolean; archivedOnly?: boolean } = {},
  ): Promise<MobileMeasurementBatch[]> {
    const search = new URLSearchParams();
    if (params.measurementBaseId !== null && params.measurementBaseId !== undefined) {
      search.set("measurement_base_id", String(params.measurementBaseId));
    }
    if (params.activeOnly) {
      search.set("active_only", "true");
    }
    if (params.archivedOnly) {
      search.set("archived_only", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<MobileMeasurementBatch[]>(`/sites/${siteId}/measurement-batches${suffix}`);
  },

  async siteMeasurementBatchItems(siteId: number, batchId: number): Promise<MobileMeasurementItem[]> {
    return request<MobileMeasurementItem[]>(`/sites/${siteId}/measurement-batches/${batchId}/items`, {
      cache: "no-store",
    });
  },

  async siteMeasurementWorkers(siteId: number): Promise<MeasurementWorkerOption[]> {
    return request<MeasurementWorkerOption[]>(`/sites/${siteId}/measurement-workers`);
  },

  async createOfficeMeasurementBatch(
    siteId: number,
    payload: OfficeMeasurementBatchPayload,
  ): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async createSiteMeasurementFreeItem(
    siteId: number,
    batchId: number,
    payload: MobileMeasurementFreeItemPayload,
  ): Promise<MobileMeasurementItem> {
    return request<MobileMeasurementItem>(`/sites/${siteId}/measurement-batches/${batchId}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateSiteMeasurementFreeItem(
    siteId: number,
    batchId: number,
    measurementItemId: number,
    payload: MeasurementItemUpdatePayload,
  ): Promise<MobileMeasurementItem> {
    return request<MobileMeasurementItem>(`/sites/${siteId}/measurement-batches/${batchId}/items/${measurementItemId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteSiteMeasurementFreeItem(
    siteId: number,
    batchId: number,
    measurementItemId: number,
  ): Promise<void> {
    return request<void>(`/sites/${siteId}/measurement-batches/${batchId}/items/${measurementItemId}`, {
      method: "DELETE",
    });
  },

  async markSiteMeasurementBatchBilled(siteId: number, batchId: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/mark-billed`, { method: "POST" });
  },

  async updateSiteMeasurementBatchInvoiced(siteId: number, batchId: number, isInvoiced: boolean): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/invoiced`, {
      method: "PATCH", body: JSON.stringify({ is_invoiced: isInvoiced }),
    });
  },

  async updateSiteMeasurementBatchLabel(siteId: number, batchId: number, internalLabel: string): Promise<{ id: number; internal_label: string | null }> {
    return request(`/sites/${siteId}/measurement-batches/${batchId}/internal-label`, {
      method: "PATCH", body: JSON.stringify({ internal_label: internalLabel }),
    });
  },

  async markSiteMeasurementBatchOpen(siteId: number, batchId: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/mark-open`, {
      method: "POST",
    });
  },

  async rollbackSiteMeasurementBatchStatus(siteId: number, batchId: number, expectedRevision: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/rollback-status`, {
      method: "POST", body: JSON.stringify({ expected_revision: expectedRevision }),
    });
  },

  async createSiteMeasurementAreaRow(siteId: number, batchId: number, areaLabel: string, rowIndex: number): Promise<MeasurementAreaRow> {
    return request(`/sites/${siteId}/measurement-batches/${batchId}/area-rows`, {
      method: "POST",
      body: JSON.stringify({ area_or_comment: areaLabel, sort_order: rowIndex }),
    });
  },

  async renameSiteMeasurementArea(siteId: number, batchId: number, previous: string, replacement: string): Promise<MobileMeasurementItem[]> {
    return request(`/sites/${siteId}/measurement-batches/${batchId}/area`, {
      method: "PATCH", body: JSON.stringify({ previous, replacement }),
    });
  },

  async markSiteMeasurementBatchReviewed(siteId: number, batchId: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/mark-reviewed`, {
      method: "POST",
    });
  },

  async promoteSiteMeasurementBatchStatus(
    siteId: number,
    batchId: number,
    status: MeasurementManualStatus,
  ): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async resetSiteMeasurementBatchToSubmitted(siteId: number, batchId: number): Promise<MobileMeasurementItem[]> {
    return request<MobileMeasurementItem[]>(`/sites/${siteId}/measurement-batches/${batchId}/reset-to-submitted`, {
      method: "POST",
    });
  },

  async deleteSiteMeasurementBatch(siteId: number, batchId: number): Promise<void> {
    await request<void>(`/sites/${siteId}/measurement-batches/${batchId}`, {
      method: "DELETE",
    });
  },

  async restoreSiteMeasurementBatch(siteId: number, batchId: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/sites/${siteId}/measurement-batches/${batchId}/restore`, {
      method: "POST",
    });
  },

  async downloadSiteMeasurementBatchPdf(siteId: number, batchId: number, mode: "checked" | "original" = "checked"): Promise<NamedBlob> {
    return requestNamedBlob(`/sites/${siteId}/measurement-batches/${batchId}/pdf?mode=${mode}`);
  },

  async combineSiteMeasurements(siteId: number, batchIds: number[]): Promise<MeasurementGroup> {
    return request<MeasurementGroup>(`/sites/${siteId}/measurement-groups`, {
      method: "POST", body: JSON.stringify({ batch_ids: batchIds }),
    });
  },

  async downloadSiteMeasurementGroupPdf(siteId: number, groupId: number): Promise<NamedBlob> {
    return requestNamedBlob(`/sites/${siteId}/measurement-groups/${groupId}/pdf`);
  },

  async siteExtraWorkTickets(
    siteId: number,
    params: { archivedOnly?: boolean } = {},
  ): Promise<MobileExtraWorkTicket[]> {
    const search = new URLSearchParams();
    if (params.archivedOnly) {
      search.set("archived_only", "true");
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<MobileExtraWorkTicket[]>(`/sites/${siteId}/extra-work-tickets${suffix}`);
  },

  async createSiteExtraWorkTicket(siteId: number): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/sites/${siteId}/extra-work-tickets`, {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  async siteExtraWorkTicketDocument(
    siteId: number,
    ticketId: number,
    params: { includeDeleted?: boolean } = {},
  ): Promise<ExtraWorkTicketDocumentRead> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return request<ExtraWorkTicketDocumentRead>(`/sites/${siteId}/extra-work-tickets/${ticketId}/document${suffix}`);
  },

  async saveSiteExtraWorkTicketDocument(
    siteId: number,
    ticketId: number,
    payload: ExtraWorkTicketDocumentUpdate,
  ): Promise<ExtraWorkTicketDocumentRead> {
    return request<ExtraWorkTicketDocumentRead>(`/sites/${siteId}/extra-work-tickets/${ticketId}/document`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  async siteExtraWorkTemplate(siteId: number): Promise<Blob> {
    return requestBlob(`/sites/${siteId}/extra-work-template`);
  },

  async siteExtraWorkTicketPhotos(
    siteId: number,
    ticketId: number,
    params: { includeDeleted?: boolean } = {},
  ): Promise<MobileExtraWorkTicketPhoto[]> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return request<MobileExtraWorkTicketPhoto[]>(`/sites/${siteId}/extra-work-tickets/${ticketId}/photos${suffix}`);
  },

  async siteMeasurementBatchPhotos(siteId: number, batchId: number, params: { includeDeleted?: boolean } = {}): Promise<MobileMeasurementBatchPhoto[]> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return request<MobileMeasurementBatchPhoto[]>(`/sites/${siteId}/measurement-batches/${batchId}/photos${suffix}`);
  },

  async uploadSiteMeasurementBatchPhoto(siteId: number, batchId: number, file: File): Promise<MobileMeasurementBatchPhoto> {
    const formData = new FormData();
    formData.append("file", file, file.name);
    return request<MobileMeasurementBatchPhoto>(`/sites/${siteId}/measurement-batches/${batchId}/photos`, {
      method: "POST",
      body: formData,
    });
  },

  async siteMeasurementBatchPhotoContent(siteId: number, batchId: number, photoId: number, params: { includeDeleted?: boolean; signal?: AbortSignal } = {}): Promise<Blob> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return requestBlob(`/sites/${siteId}/measurement-batches/${batchId}/photos/${photoId}/content${suffix}`, params.signal);
  },

  async siteMeasurementBatchPhotoThumbnail(siteId: number, batchId: number, photoId: number, params: { includeDeleted?: boolean } = {}): Promise<Blob> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return requestBlob(`/sites/${siteId}/measurement-batches/${batchId}/photos/${photoId}/thumbnail${suffix}`);
  },

  async uploadSiteExtraWorkTicketPhoto(
    siteId: number,
    ticketId: number,
    file: File,
  ): Promise<MobileExtraWorkTicketPhoto> {
    const formData = new FormData();
    formData.append("file", file, file.name);
    return request<MobileExtraWorkTicketPhoto>(`/sites/${siteId}/extra-work-tickets/${ticketId}/photos`, {
      method: "POST",
      body: formData,
    });
  },

  async updateSiteExtraWorkTicketLabel(siteId: number, ticketId: number, internalLabel: string): Promise<{ id: number; internal_label: string | null }> {
    return request(`/sites/${siteId}/extra-work-tickets/${ticketId}/internal-label`, {
      method: "PATCH", body: JSON.stringify({ internal_label: internalLabel }),
    });
  },

  async updateSiteExtraWorkTicketPhotoSelection(
    siteId: number,
    ticketId: number,
    photoId: number,
    selected: boolean,
  ): Promise<MobileExtraWorkTicketPhoto> {
    return request<MobileExtraWorkTicketPhoto>(
      `/sites/${siteId}/extra-work-tickets/${ticketId}/photos/${photoId}/customer-document-selection`,
      {
        method: "PATCH",
        body: JSON.stringify({ selected }),
      },
    );
  },

  async siteExtraWorkTicketPhotoContent(
    siteId: number,
    ticketId: number,
    photoId: number,
    params: { includeDeleted?: boolean; signal?: AbortSignal } = {},
  ): Promise<Blob> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return requestBlob(
      `/sites/${siteId}/extra-work-tickets/${ticketId}/photos/${photoId}/content${suffix}`,
      params.signal,
    );
  },

  async siteExtraWorkTicketPhotoThumbnail(
    siteId: number,
    ticketId: number,
    photoId: number,
    params: { includeDeleted?: boolean } = {},
  ): Promise<Blob> {
    const suffix = params.includeDeleted ? "?include_deleted=true" : "";
    return requestBlob(`/sites/${siteId}/extra-work-tickets/${ticketId}/photos/${photoId}/thumbnail${suffix}`);
  },

  async deleteSiteExtraWorkTicketPhoto(
    siteId: number,
    ticketId: number,
    photoId: number,
  ): Promise<void> {
    await request<void>(`/sites/${siteId}/extra-work-tickets/${ticketId}/photos/${photoId}`, {
      method: "DELETE",
    });
  },

  async downloadSiteExtraWorkTicketPdf(siteId: number, ticketId: number): Promise<NamedBlob> {
    return requestNamedBlob(`/sites/${siteId}/extra-work-tickets/${ticketId}/pdf`);
  },

  async deleteSiteExtraWorkTicket(siteId: number, ticketId: number): Promise<void> {
    await request<void>(`/sites/${siteId}/extra-work-tickets/${ticketId}`, {
      method: "DELETE",
    });
  },

  async restoreSiteExtraWorkTicket(siteId: number, ticketId: number): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/sites/${siteId}/extra-work-tickets/${ticketId}/restore`, {
      method: "POST",
    });
  },

  async promoteSiteExtraWorkTicketStatus(
    siteId: number,
    ticketId: number,
    status: ExtraWorkManualStatus,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/sites/${siteId}/extra-work-tickets/${ticketId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async updateSiteExtraWorkTicketInvoiced(
    siteId: number,
    ticketId: number,
    isInvoiced: boolean,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/sites/${siteId}/extra-work-tickets/${ticketId}/invoiced`, {
      method: "PATCH",
      body: JSON.stringify({ is_invoiced: isInvoiced }),
    });
  },

  async createSiteMeasurementEntry(
    siteId: number,
    batchId: number,
    measurementItemId: number,
    payload: MeasurementEntryPayload,
  ): Promise<MeasurementEntry> {
    return request<MeasurementEntry>(`/sites/${siteId}/measurement-batches/${batchId}/items/${measurementItemId}/entries`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateSiteMeasurementEntry(
    siteId: number,
    batchId: number,
    entryId: number,
    payload: MeasurementEntryPayload,
  ): Promise<MeasurementEntry> {
    return request<MeasurementEntry>(`/sites/${siteId}/measurement-batches/${batchId}/entries/${entryId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async importMeasurementTimesheet(
    siteId: number,
    file: File,
    options: MeasurementImportOptions,
  ): Promise<MeasurementImportResponse> {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("import_mode", options.importMode);
    if (options.measurementBaseId) {
      formData.append("measurement_base_id", String(options.measurementBaseId));
    }
    if (options.measurementBaseName?.trim()) {
      formData.append("measurement_base_name", options.measurementBaseName.trim());
    }
    return request<MeasurementImportResponse>(`/sites/${siteId}/measurement-timesheet/import`, {
      method: "POST",
      body: formData,
    });
  },

  async removeSite(siteId: number): Promise<SiteRemoveResponse> {
    return request<SiteRemoveResponse>(`/sites/${siteId}`, { method: "DELETE" });
  },

  async absences(params: { start?: string; end?: string; personId?: number | null; signal?: AbortSignal } = {}): Promise<Absence[]> {
    const search = new URLSearchParams();
    if (params.start) {
      search.set("start", params.start);
    }
    if (params.end) {
      search.set("end", params.end);
    }
    if (params.personId) {
      search.set("person_id", String(params.personId));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<Absence[]>(`/absences${suffix}`, { signal: params.signal });
  },

  async vacationCarryover(params: { personId: number; year: number }): Promise<VacationCarryover> {
    const search = new URLSearchParams({
      person_id: String(params.personId),
      year: String(params.year),
    });
    return request<VacationCarryover>(`/absences/vacation-carryover?${search.toString()}`);
  },

  async updateVacationCarryover(payload: VacationCarryoverUpdate): Promise<VacationCarryover> {
    return request<VacationCarryover>("/absences/vacation-carryover", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  async createAbsence(payload: AbsenceCreate): Promise<Absence> {
    return request<Absence>("/absences", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateAbsence(absenceId: number, payload: AbsenceUpdate): Promise<Absence> {
    return request<Absence>(`/absences/${absenceId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async deleteAbsence(absenceId: number): Promise<void> {
    return request<void>(`/absences/${absenceId}`, { method: "DELETE" });
  },

  async deleteAbsenceDate(absenceId: number, date: string): Promise<Absence[]> {
    return request<Absence[]>(`/absences/${absenceId}/days/${date}`, { method: "DELETE" });
  },

  async payrollMonthlyWorkersXlsx(params: { year: number; month: number; version?: number }): Promise<Blob> {
    const search = new URLSearchParams({
      year: String(params.year),
      month: String(params.month),
    });
    if (params.version !== undefined) {
      search.set("version", String(params.version));
    }
    return requestBlob(`/exports/time-entries/payroll-monthly-workers-xlsx?${search.toString()}`);
  },

  async payrollMonthlyWorkerXlsx(params: { personId: number; year: number; month: number; version?: number }): Promise<Blob> {
    const search = new URLSearchParams({
      person_id: String(params.personId),
      year: String(params.year),
      month: String(params.month),
    });
    if (params.version !== undefined) {
      search.set("version", String(params.version));
    }
    return requestBlob(`/exports/time-entries/payroll-monthly-worker-xlsx?${search.toString()}`);
  },

  async weeklyWorkerHoursPdf(params: { weekStart: string }): Promise<Blob> {
    const search = new URLSearchParams({ week_start: params.weekStart });
    return requestBlob(`/exports/time-entries/weekly-worker-hours.pdf?${search.toString()}`);
  },

  async weeklyAllWorkersTimeEntriesXlsx(params: { weekStart: string }): Promise<Blob> {
    const search = new URLSearchParams({ week_start: params.weekStart });
    return requestBlob(`/exports/time-entries/weekly-workers-xlsx?${search.toString()}`);
  },

  async weeklyWorkerTimeEntriesXlsx(params: { personId: number; weekStart: string }): Promise<Blob> {
    const search = new URLSearchParams({
      person_id: String(params.personId),
      week_start: params.weekStart,
    });
    return requestBlob(`/exports/time-entries/weekly-worker-xlsx?${search.toString()}`);
  },

  async myNotes(): Promise<MobileNote[]> {
    return request<MobileNote[]>("/me/notes", { cache: "no-store" });
  },

  async myUnreadNoteCount(): Promise<{ count: number }> {
    return request<{ count: number }>("/me/notes/unread-count", { cache: "no-store" });
  },

  async markMyNotesRead(ids: string[]): Promise<{ count: number }> {
    return request<{ count: number }>("/me/notes/read", {
      method: "POST",
      body: JSON.stringify({ ids }),
    });
  },

  async myAssignments(params: { start: string; end: string }): Promise<MobileAssignmentsResponse> {
    const search = new URLSearchParams({ start: params.start, end: params.end });
    return request<MobileAssignmentsResponse>(`/me/assignments?${search.toString()}`, {
      cache: "no-store",
    });
  },

  async myAssignmentSites(): Promise<MobileAssignmentSitesResponse> {
    return request<MobileAssignmentSitesResponse>("/me/assignment-sites", {
      cache: "no-store",
    });
  },

  async myAssignmentSiteHistory(siteId: number): Promise<MobileAssignmentSiteHistoryResponse> {
    return request<MobileAssignmentSiteHistoryResponse>(`/me/assignment-sites/${siteId}/history`, {
      cache: "no-store",
    });
  },

  async myAssignmentHistory(params: { start: string; end: string }): Promise<MobileAssignmentHistoryResponse> {
    const search = new URLSearchParams({ start: params.start, end: params.end });
    return request<MobileAssignmentHistoryResponse>(`/me/assignments/history?${search.toString()}`, {
      cache: "no-store",
    });
  },

  async myPersonalFile(): Promise<MobilePersonalFile> {
    return request<MobilePersonalFile>("/me/personal-file", { cache: "no-store" });
  },

  async myPersonalFileAbsences(params: {
    absenceType: MobilePersonalFileAbsenceType;
    year: number;
  }): Promise<MobilePersonalFileAbsenceResponse> {
    const search = new URLSearchParams({
      absence_type: params.absenceType,
      year: String(params.year),
    });
    return request<MobilePersonalFileAbsenceResponse>(`/me/personal-file/absences?${search.toString()}`, {
      cache: "no-store",
    });
  },

  async myPersonalFileTools(): Promise<MobilePersonalFileTool[]> {
    return request<MobilePersonalFileTool[]>("/me/personal-file/tools", { cache: "no-store" });
  },

  async reportMyPersonalFileTool(
    toolId: number,
    reason: MobileToolIssueReason,
    requestId: string,
  ): Promise<MobileToolIssueReport> {
    return request<MobileToolIssueReport>(`/me/personal-file/tools/${toolId}/report`, {
      method: "POST",
      body: JSON.stringify({ reason, request_id: requestId }),
    });
  },

  async mySites(): Promise<MobileSite[]> {
    return request<MobileSite[]>("/me/sites");
  },

  async recentlyPlannedSites(params: { months?: number } = {}): Promise<MobileSite[]> {
    const search = new URLSearchParams();
    if (params.months !== undefined) {
      search.set("months", String(params.months));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<MobileSite[]>(`/me/sites/recently-planned${suffix}`);
  },

  async selfPlanAssignment(payload: { siteId: number; workDate: string }): Promise<MobileAssignment> {
    return request<MobileAssignment>("/me/assignments/self-plan", {
      method: "POST",
      body: JSON.stringify({
        site_id: payload.siteId,
        work_date: payload.workDate,
      }),
    });
  },

  async mobileMeasurementBatches(assignmentId: number): Promise<MobileMeasurementBatch[]> {
    return request<MobileMeasurementBatch[]>(`/me/assignments/${assignmentId}/measurement-batches`);
  },

  async createMobileMeasurementBatch(assignmentId: number): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/me/assignments/${assignmentId}/measurement-batches`, {
      method: "POST",
    });
  },

  async submitMobileMeasurementBatch(
    assignmentId: number,
    batchId: number,
  ): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/submit`, {
      method: "POST",
    });
  },

  async mobileExtraWorkTickets(assignmentId: number): Promise<MobileExtraWorkTicket[]> {
    return request<MobileExtraWorkTicket[]>(`/me/assignments/${assignmentId}/extra-work-tickets`);
  },

  async assignmentEmailRecipients(assignmentId: number): Promise<SiteEmailRecipientsResponse> {
    return request<SiteEmailRecipientsResponse>(`/me/assignments/${assignmentId}/email-recipients`);
  },

  async updateAssignmentEmailRecipients(
    assignmentId: number,
    payload: SiteEmailRecipientsUpdate,
  ): Promise<SiteEmailRecipientsResponse> {
    return request<SiteEmailRecipientsResponse>(`/me/assignments/${assignmentId}/email-recipients`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  async createMobileExtraWorkTicket(
    assignmentId: number,
    payload: { kind?: "billing" | "approval"; approval_ticket_id?: number | null } = {},
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async mobileExtraWorkTicket(assignmentId: number, ticketId: number): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}`);
  },

  async updateMobileExtraWorkTicketStatus(assignmentId: number, ticketId: number, status: "submitted"): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    });
  },

  async updateMobileExtraWorkTicketTitle(
    assignmentId: number,
    ticketId: number,
    title: string | null,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/title`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
  },

  async updateMobileExtraWorkTicketDetails(
    assignmentId: number,
    ticketId: number,
    payload: MobileExtraWorkTicketDetailsUpdate,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/details`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async mobileExtraWorkTicketEntry(assignmentId: number, ticketId: number): Promise<MobileExtraWorkTicketEntry | null> {
    return request<MobileExtraWorkTicketEntry | null>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/entry`);
  },

  async saveMobileExtraWorkTicketEntry(
    assignmentId: number,
    ticketId: number,
    payload: MobileExtraWorkTicketEntryPayload,
  ): Promise<MobileExtraWorkTicketEntry> {
    return request<MobileExtraWorkTicketEntry>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/entry`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  async mobileExtraWorkTicketPdf(assignmentId: number, ticketId: number): Promise<NamedBlob> {
    return requestNamedBlob(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/pdf`);
  },

  async sendMobileExtraWorkTicketEmail(
    assignmentId: number,
    ticketId: number,
  ): Promise<ExtraWorkTicketEmailSendResponse> {
    return request<ExtraWorkTicketEmailSendResponse>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/send-email`, {
      method: "POST",
    });
  },

  async sendMobileMeasurementBatchEmail(
    assignmentId: number,
    batchId: number,
  ): Promise<ExtraWorkTicketEmailSendResponse> {
    return request<ExtraWorkTicketEmailSendResponse>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/send-email`, {
      method: "POST",
    });
  },

  async signMobileExtraWorkTicketCustomer(
    assignmentId: number,
    ticketId: number,
    payload: ExtraWorkCustomerSignaturePayload,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/customer-signature`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async signMobileExtraWorkTicketWorker(
    assignmentId: number,
    ticketId: number,
    payload: WorkerSignaturePayload,
  ): Promise<MobileExtraWorkTicket> {
    return request<MobileExtraWorkTicket>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/worker-signature`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async mobileExtraWorkTicketPhotos(
    assignmentId: number,
    ticketId: number,
  ): Promise<MobileExtraWorkTicketPhoto[]> {
    return request<MobileExtraWorkTicketPhoto[]>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/photos`);
  },

  async uploadMobileExtraWorkTicketPhoto(
    assignmentId: number,
    ticketId: number,
    file: File,
  ): Promise<MobileExtraWorkTicketPhoto> {
    const formData = new FormData();
    formData.append("file", file, file.name);
    return request<MobileExtraWorkTicketPhoto>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/photos`, {
      method: "POST",
      body: formData,
    });
  },

  async mobileExtraWorkTicketPhotoContent(
    assignmentId: number,
    ticketId: number,
    photoId: number,
  ): Promise<Blob> {
    return requestBlob(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/photos/${photoId}/content`);
  },

  async deleteMobileExtraWorkTicketPhoto(
    assignmentId: number,
    ticketId: number,
    photoId: number,
  ): Promise<void> {
    await request<void>(`/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/photos/${photoId}`, {
      method: "DELETE",
    });
  },

  async updateMobileExtraWorkTicketPhotoCaption(
    assignmentId: number,
    ticketId: number,
    photoId: number,
    caption: string | null,
  ): Promise<MobileExtraWorkTicketPhoto> {
    return request<MobileExtraWorkTicketPhoto>(
      `/me/assignments/${assignmentId}/extra-work-tickets/${ticketId}/photos/${photoId}/caption`,
      {
        method: "PATCH",
        body: JSON.stringify({ caption }),
      },
    );
  },

  async mobileMeasurementBatchPdf(assignmentId: number, batchId: number): Promise<NamedBlob> {
    return requestNamedBlob(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/pdf?mode=checked`);
  },

  async mobileMeasurementTimesheetPdf(assignmentId: number): Promise<Blob> {
    return requestBlob(`/me/assignments/${assignmentId}/measurement-timesheet/pdf`);
  },

  async signMobileMeasurementBatch(
    assignmentId: number,
    batchId: number,
    payload: CustomerSignaturePayload,
  ): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/customer-signature`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async signMobileMeasurementBatchWorker(
    assignmentId: number,
    batchId: number,
    payload: WorkerSignaturePayload,
  ): Promise<MobileMeasurementBatch> {
    return request<MobileMeasurementBatch>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/worker-signature`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async mobileMeasurementBatchItems(assignmentId: number, batchId: number): Promise<MobileMeasurementItem[]> {
    return request<MobileMeasurementItem[]>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/items`, {
      cache: "no-store",
    });
  },

  async createMobileMeasurementFreeItem(
    assignmentId: number,
    batchId: number,
    payload: MobileMeasurementFreeItemPayload,
  ): Promise<MobileMeasurementItem> {
    return request<MobileMeasurementItem>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/items`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async createMobileMeasurementAreaRow(
    assignmentId: number,
    batchId: number,
    payload: MeasurementAreaRowPayload,
  ): Promise<MeasurementAreaRow> {
    return request<MeasurementAreaRow>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/area-rows`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async renameMobileMeasurementArea(assignmentId: number, batchId: number, previous: string, replacement: string): Promise<{ batch: MobileMeasurementBatch; items: MobileMeasurementItem[] }> {
    return request(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/areas`, {
      method: "PATCH", body: JSON.stringify({ previous, replacement }),
    });
  },

  async mobileMeasurementBatchPhotos(
    assignmentId: number,
    batchId: number,
  ): Promise<MobileMeasurementBatchPhoto[]> {
    return request<MobileMeasurementBatchPhoto[]>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/photos`);
  },

  async uploadMobileMeasurementBatchPhoto(
    assignmentId: number,
    batchId: number,
    file: File,
  ): Promise<MobileMeasurementBatchPhoto> {
    const formData = new FormData();
    formData.append("file", file, file.name);
    return request<MobileMeasurementBatchPhoto>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/photos`, {
      method: "POST",
      body: formData,
    });
  },

  async mobileMeasurementBatchPhotoContent(
    assignmentId: number,
    batchId: number,
    photoId: number,
  ): Promise<Blob> {
    return requestBlob(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/photos/${photoId}/content`);
  },

  async deleteMobileMeasurementBatchPhoto(
    assignmentId: number,
    batchId: number,
    photoId: number,
  ): Promise<void> {
    await request<void>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/photos/${photoId}`, {
      method: "DELETE",
    });
  },

  async updateMobileMeasurementBatchPhotoCaption(
    assignmentId: number,
    batchId: number,
    photoId: number,
    caption: string | null,
  ): Promise<MobileMeasurementBatchPhoto> {
    return request<MobileMeasurementBatchPhoto>(
      `/me/assignments/${assignmentId}/measurement-batches/${batchId}/photos/${photoId}/caption`,
      {
        method: "PATCH",
        body: JSON.stringify({ caption }),
      },
    );
  },

  async createMobileMeasurementEntry(
    assignmentId: number,
    batchId: number,
    measurementItemId: number,
    payload: MeasurementEntryPayload,
  ): Promise<MeasurementEntry> {
    return request<MeasurementEntry>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/items/${measurementItemId}/entries`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async deleteMobileMeasurementEntry(
    assignmentId: number,
    batchId: number,
    entryId: number,
  ): Promise<void> {
    return request<void>(`/me/assignments/${assignmentId}/measurement-batches/${batchId}/entries/${entryId}`, {
      method: "DELETE",
    });
  },

  async createAssignment(payload: Required<Pick<AssignmentPayload, "site_id" | "person_id" | "start_date" | "end_date">> & AssignmentPayload): Promise<AssignmentMutationApiResponse> {
    return request<AssignmentMutationApiResponse>("/assignments", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async updateAssignment(assignmentId: number, payload: AssignmentPayload): Promise<AssignmentMutationApiResponse> {
    return request<AssignmentMutationApiResponse>(`/assignments/${assignmentId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  async moveAssignmentSegment(assignmentId: number, payload: AssignmentSegmentMovePayload): Promise<AssignmentMutationApiResponse> {
    return request<AssignmentMutationApiResponse>(`/assignments/${assignmentId}/move-segment`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async deleteAssignment(assignmentId: number): Promise<AssignmentMutationApiResponse> {
    return request<AssignmentMutationApiResponse>(`/assignments/${assignmentId}`, { method: "DELETE" });
  },

  async deleteAssignmentDay(assignmentId: number, targetDate: string): Promise<AssignmentMutationApiResponse> {
    return request<AssignmentMutationApiResponse>(`/assignments/${assignmentId}/days/${targetDate}`, { method: "DELETE" });
  },

  async assignments(params: {
    start?: string;
    end?: string;
    personId?: number;
    siteId?: number;
  } = {}): Promise<AssignmentRead[]> {
    const search = new URLSearchParams();
    if (params.start) {
      search.set("start", params.start);
    }
    if (params.end) {
      search.set("end", params.end);
    }
    if (params.personId !== undefined) {
      search.set("person_id", String(params.personId));
    }
    if (params.siteId !== undefined) {
      search.set("site_id", String(params.siteId));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<AssignmentRead[]>(`/assignments${suffix}`);
  },

  async matrix(params: {
    start: string;
    end: string;
    includeWeekends: boolean;
    yearView?: boolean;
    projectManagerPersonId?: number;
  }): Promise<MatrixResponse> {
    const search = new URLSearchParams({
      start: params.start,
      end: params.end,
      include_weekends: String(params.includeWeekends),
    });
    if (params.yearView) {
      search.set("year_view", "true");
    }
    if (params.projectManagerPersonId !== undefined) {
      search.set("project_manager_person_id", String(params.projectManagerPersonId));
    }
    return request<MatrixResponse>(`/matrix?${search.toString()}`);
  },

  async matrixVersion(params: {
    start: string;
    end: string;
    yearView?: boolean;
    projectManagerPersonId?: number;
  }): Promise<MatrixVersionResponse> {
    const search = new URLSearchParams({
      start: params.start,
      end: params.end,
    });
    if (params.yearView) {
      search.set("year_view", "true");
    }
    if (params.projectManagerPersonId !== undefined) {
      search.set("project_manager_person_id", String(params.projectManagerPersonId));
    }
    return request<MatrixVersionResponse>(`/matrix/version?${search.toString()}`);
  },

  async matrixSiteNotes(
    siteId: number,
    params: { completed?: boolean | null } = {},
  ): Promise<DashboardNote[]> {
    const search = new URLSearchParams();
    if (params.completed !== null && params.completed !== undefined) {
      search.set("completed", String(params.completed));
    }
    const suffix = search.toString() ? `?${search.toString()}` : "";
    return request<DashboardNote[]>(`/matrix/sites/${siteId}/notes${suffix}`);
  },

  async patchMatrixCell(params: {
    siteId: number;
    date: string;
    entries: MatrixEntryInput[];
  }): Promise<MatrixMutationResponse> {
    return request<MatrixMutationResponse>("/matrix/cell", {
      method: "PATCH",
      body: JSON.stringify({
        site_id: params.siteId,
        date: params.date,
        entries: params.entries,
      }),
    });
  },

  async patchMatrixCellMark(params: {
    siteId: number;
    date: string;
    endDate?: string;
    mark: MatrixCellMark | null;
  }): Promise<MatrixMutationResponse> {
    return request<MatrixMutationResponse>("/matrix/cell-mark", {
      method: "PATCH",
      body: JSON.stringify({
        site_id: params.siteId,
        date: params.date,
        end_date: params.endDate,
        mark: params.mark,
      }),
    });
  },

  async patchMatrixRange(params: {
    siteId: number;
    startDate: string;
    endDate: string;
    entries: MatrixEntryInput[];
    initialPersonIds: number[];
  }): Promise<MatrixMutationResponse> {
    return request<MatrixMutationResponse>("/matrix/range", {
      method: "PATCH",
      body: JSON.stringify({
        site_id: params.siteId,
        start_date: params.startDate,
        end_date: params.endDate,
        entries: params.entries,
        initial_person_ids: params.initialPersonIds,
      }),
    });
  },
};
