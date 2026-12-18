import { ProjectNoteDeleteButton } from "../components/ProjectNoteDeleteButton";
import { ProjectFolderCreateDialog } from "../components/ProjectFolderCreateDialog";
import { MaterialOrderDialog } from "../components/MaterialOrderDialog";
import { KiloPositionDialog } from "../components/KiloPositionDialog";
import "../components/MaterialOrderEntry.css";
import { ProjectFolderAccessMenu, type FolderAccessMenuTarget } from "../components/ProjectFolderAccessMenu";
import { ProjectDocumentFilename } from "../components/ProjectDocumentFilename";
import { forwardPdfToWindow, pdfFolderChannel, type PdfDocument } from "../components/projectPdf/pdfWindow";
import { ProjectFolderPhotoGrid } from "../components/ProjectFolderPhotoGrid";
import { useProjectDocumentDrag, type ProjectDocumentDrag } from "./useProjectDocumentDrag";
import { applyDocumentMoves, PROJECT_DOCUMENT_DRAG_TYPE } from "../lib/projectDocumentMove";
import "../components/ProjectDocumentDrag.css";
import { MeasurementReviewOverview } from "../components/MeasurementReviewOverview";
import { MeasurementLabelDialog } from "../components/MeasurementLabelDialog";
import { MeasurementImportDialog } from "../components/MeasurementImportDialog";
import { MeasurementReviewStatusBar } from "../components/MeasurementReviewStatusBar";
import { MeasurementOfferViewer } from "../components/MeasurementOfferViewer";
import "../components/MeasurementBasesPanel.css";
import type { MeasurementOverviewState } from "../lib/measurementReviewOverview";
import { canEditMeasurementContent } from "../lib/measurementReviewContent";
import { navigateMeasurementTable } from "../lib/measurementTableNavigation";
import { measurementReviewMarksKey } from "../lib/measurementReviewMarks";
import { useMeasurementReviewMarks } from "../hooks/useMeasurementReviewMarks";
import "../components/MeasurementReviewMarks.css";
import type { OverviewPhoto, OverviewPhotoKind } from "../lib/extraWorkPhotoPreview";
import { ProjectNoteTextarea } from "../components/ProjectNoteTextarea";
import { SiteProjectNotes } from "../components/SiteProjectNotes";
import { ArrowLeft, Building2, CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileImage, FileSpreadsheet, FileText, Flag, Folder, Mail, MailCheck, MailX, MapPin, Minus, MoreHorizontal, Pencil, Plus, RotateCcw, Ruler, Search, Trash2, UploadCloud, UserPlus, Wrench, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent as ReactDragEvent, KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { canEditMainPage } from "../auth/permissions";
import { AddressSearch } from "../components/AddressSearch";
import { DashboardNotePicker } from "../components/DashboardNotePickers";
import { EntityDetailDrawer } from "../components/EntityDetailDrawer";
import { SiteColorSelect } from "../components/SiteColorSelect";
import { SiteStatusBadge, StatusBadge, type StatusBadgeTone, siteStatusLabels } from "../components/StatusBadge";
import { SupplementaryOrderDetail } from "../components/SupplementaryOrderDetail";
import { ApiError, api } from "../lib/api";
import { MaterialOrderPreviewResourceCache } from "../lib/materialOrderPreview";
import { createNamedBlobObjectUrl, showNamedPdfPreview } from "../lib/namedBlob";
import {
  MATERIAL_ORDER_DESKTOP_ZOOM,
  MATERIAL_ORDER_MOBILE_ZOOM,
  readMaterialOrderZoom,
} from "../lib/materialOrders";
import { containsDraggedFiles } from "../lib/fileDrag";
import { getCustomerEmailStatus } from "../lib/customerEmailStatus";
import {
  EXTRA_WORK_PHOTO_ACCEPT,
  MAX_EXTRA_WORK_PHOTOS,
  validateExtraWorkPhotoFiles,
} from "../lib/extraWorkAttachments";
import {
  EXTRA_WORK_OVERVIEW_DEFAULT_PAGE_SIZE,
  buildExtraWorkOverviewEntrySummary,
  calculateExtraWorkOverviewPageSize,
  compareExtraWorkTicketsNewestFirst,
  filterExtraWorkOverviewTickets,
  formatExtraWorkOverviewCreatorName,
  formatExtraWorkOverviewIsoWeek,
  formatExtraWorkOverviewTitle,
  getExtraWorkOverviewDescription,
  getExtraWorkOverviewMaterials,
  getExtraWorkOverviewMasterHeight,
  getExtraWorkOverviewPageForIndex,
  getExtraWorkOverviewPageItems,
  getExtraWorkOverviewPageWindow,
  getExtraWorkOverviewPrimaryEntry,
  getExtraWorkOverviewScrollbarWidth,
} from "../lib/extraWorkOverview";
import {
  applyExtraWorkTicketInvoicedState,
  performExtraWorkTicketInvoicedUpdate,
  setExtraWorkTicketInvoicedState,
} from "../lib/extraWorkInvoiced";
import {
  getExtraWorkOverviewPhotoSlots,
  loadExtraWorkOverviewPhotoList,
  loadExtraWorkOverviewThumbnail,
} from "../lib/extraWorkPhotoPreview";
import {
  ExtraWorkPhotoOriginalCache,
  orderExtraWorkOriginalPhotoIds,
  shouldPrefetchExtraWorkOriginalPhotos,
  type NetworkInformationLike,
} from "../lib/extraWorkPhotoOriginalCache";
import {
  EXTRA_WORK_PHOTO_MAX_ZOOM,
  EXTRA_WORK_PHOTO_MIN_ZOOM,
  clampExtraWorkPhotoPan,
  clampExtraWorkPhotoZoom,
  getExtraWorkPhotoPointerCenter,
  getExtraWorkPhotoPointerDistance,
  getExtraWorkPhotoSafariGestureZoom,
  resolveExtraWorkPhotoWheelGesture,
  stepExtraWorkPhotoZoom,
  type ExtraWorkPhotoPoint,
} from "../lib/extraWorkPhotoViewer";
import { useMobileModalStack } from "../lib/useMobileModalStack";
import {
  formatGermanDateKey as formatDateOnly,
  formatGermanDateTimeShort as formatDateTime,
} from "../lib/formatters";
import {
  DEFAULT_PROJECT_DOCUMENT_SORT,
  getProjectDocumentTypeLabel,
  getNextProjectDocumentSort,
  sortProjectDocumentItems,
  type ProjectDocumentSort,
  type ProjectDocumentSortKey,
} from "../lib/projectDocumentSort";
import { getProjectDocumentKind, triggerBrowserDownload } from "../lib/projectFiles";
import { buildMeasurementPositionCatalog, getMeasurementPositionCatalogKey } from "../lib/measurementPositionCatalog";
import { buildDesktopMeasurementPositionGroups } from "../lib/measurementPositionGroups";
import { getMeasurementSuggestionAlignment, type MeasurementSuggestionAlignment } from "../lib/measurementSuggestionPlacement";
import {
  extraWorkStatusPromotionOptions,
  measurementStatusPromotionOptions,
  type ExtraWorkManualStatus,
  type MeasurementManualStatus,
  type ProjectRecordStatusOption,
} from "../lib/projectRecordStatuses";
import { DEFAULT_SITE_COLOR } from "../lib/siteColors";
import { getSiteStatusMenuNavigationIndex } from "../lib/siteStatusMenu";
import type { AssignmentRead } from "../types/matrix";
import type { Customer, CustomerCreate } from "../types/customer";
import type { Person } from "../types/person";
import type { ExtraWorkTicketEntrySummary, MeasurementAreaRow, MeasurementBase, MeasurementBaseUpdate, MeasurementEntry, MeasurementImportOptions, MeasurementItem, MeasurementItemUpdatePayload, MeasurementTimeAnalysis, MeasurementTimeAnalysisRow, MeasurementTimesheet, MeasurementWorkerOption, MobileExtraWorkTicket, MobileExtraWorkTicketEntry, MobileMeasurementBatch, MobileMeasurementFreeItemPayload, MobileMeasurementItem, OfficeMeasurementBatchPayload, ProjectFolder, ProjectFolderDocumentItem, ProjectFolderDocumentList, Site, SiteCreate, SiteUpdate } from "../types/site";
import type { TimeEntry, TimeEntryStatus } from "../types/timeEntry";
import { CustomerFields, normalizeCustomerPayload, validateCustomerPayload } from "./CustomersPage";
import { SiteFields, normalizeSitePayload, siteStatusOptions, toEditableSite, validateSitePayload } from "./SitesPage";
import type { EditableSite } from "./SitesPage";
import { useProjectFolderFileCounts } from "./useProjectFolderFileCounts";

type ProjectRecordTab = "overview" | "folders" | "assembly-times" | "measurement" | "extra-work" | "tools-material";
type MeasurementSubtab = "timesheet" | "review" | "time-analysis" | "bases";
type MeasurementPdfMode = "checked" | "original";
type SiteHoursComparisonStatus = "on_course" | "watch" | "critical" | "missing";
type SiteHoursComparison = {
  offerMinutes: number | null;
  valuedMeasurementMinutes: number | null;
  workerMinutes: number;
  offerDifferenceMinutes: number | null;
  valuedDifferenceMinutes: number | null;
  status: SiteHoursComparisonStatus;
};
type ProjectFolderNavigationLevel = {
  itemId: string;
  name: string;
  standardFolderKey: string | null;
  documents: ProjectFolderDocumentList;
};

const MEASUREMENT_TABLE_AXIS_WIDTH = 216;
const MEASUREMENT_IMPORT_DEFAULT_NAME = "Hauptauftrag";
const MEASUREMENT_TABLE_POSITION_WIDTH = 121;
const MEASUREMENT_TABLE_MIN_COLUMNS = 12;
const MEASUREMENT_FREE_INPUT_MIN_COLUMNS = 10;
const MEASUREMENT_BATCH_BEFORE_SUBMITTED_STATUSES = new Set(["draft"]);
const MEASUREMENT_BATCH_REVIEWED_STATUSES = new Set(["reviewed", "checked"]);
const MEASUREMENT_BATCH_BILLED_STATUSES = new Set(["billed", "approved", "closed", "completed", "finalized"]);
const MEASUREMENT_TABLE_MIN_AREA_ROWS = 12;
const MEASUREMENT_TIMESHEET_ROW_HEIGHT = 38;
const MEASUREMENT_TIMESHEET_OVERSCAN_ROWS = 10;
const MEASUREMENT_TIMESHEET_DEFAULT_VIEWPORT_HEIGHT = 560;
const EXTRA_WORK_OVERVIEW_MIN_WORKSPACE_HEIGHT = 280;
const EXTRA_WORK_OVERVIEW_VIEWPORT_GAP = 18;

const measurementSubtabs: { key: MeasurementSubtab; label: string }[] = [
  { key: "review", label: "Prüfung" },
  { key: "timesheet", label: "Ausführungsstand" },
  { key: "time-analysis", label: "Zeitauswertung" },
  { key: "bases", label: "Zeitenlisten" },
];

const projectRecordTabs: { key: ProjectRecordTab; label: string }[] = [
  { key: "overview", label: "Übersicht" },
  { key: "folders", label: "Projektdateien" },
  { key: "measurement", label: "Aufmaß" },
  { key: "extra-work", label: "Zusatzaufträge" },
  { key: "assembly-times", label: "Projektauswertung" },
  { key: "tools-material", label: "Werkzeuge" },
];

const timeEntryStatusLabels: Record<TimeEntryStatus, string> = {
  draft: "Entwurf",
  submitted: "Gemeldet",
  reviewed: "Geprüft",
};

const emptyCustomerForProjectRecord: CustomerCreate = {
  company_name: "",
  address_street: null,
  address_house_number: null,
  address_postal_code: null,
  address_city: null,
  address_country: "Deutschland",
  address_extra: null,
  address_formatted: null,
  address_latitude: null,
  address_longitude: null,
  address_location_status: "unchecked",
  company_phone: null,
  project_lead_name: null,
  project_lead_phone: null,
  project_lead_email: null,
  notes: null,
  is_active: true,
  contacts: [],
};

const ProjectPdfViewer = lazy(() => import("../components/projectPdf/ProjectPdfViewer"));

export function SiteDetailPage() {
  const { user } = useAuth();
  const canEditSite = canEditMainPage(user, "sites");
  const { siteId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const siteDetailReturnTo = (location.state as { returnTo?: string } | null)?.returnTo;
  const siteDetailBackPath = siteDetailReturnTo === "site-map" ? "/site-map" : siteDetailReturnTo === "matrix" ? "/matrix" : "/sites";
  const requestedProjectTab = searchParams.get("tab");
  const requestedMeasurementSubtab = searchParams.get("measurementSubtab");
  const [site, setSite] = useState<Site | null>(null);
  const [siteDraft, setSiteDraft] = useState<EditableSite | null>(null);
  const [projectManagerPeople, setProjectManagerPeople] = useState<Person[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ProjectRecordTab>("overview");
  const [editMode, setEditMode] = useState(false);
  const [isSavingSite, setIsSavingSite] = useState(false);
  const [isSavingSiteStatus, setIsSavingSiteStatus] = useState(false);
  const [isCheckingSiteLocation, setIsCheckingSiteLocation] = useState(false);
  const [siteSaveError, setSiteSaveError] = useState<string | null>(null);
  const [siteSaveMessage, setSiteSaveMessage] = useState<string | null>(null);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [foldersLoaded, setFoldersLoaded] = useState(false);
  const [foldersError, setFoldersError] = useState<string | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<ProjectFolder | null>(null);
  const [folderDocuments, setFolderDocuments] = useState<ProjectFolderDocumentList | null>(null);
  const [folderDocumentsLoading, setFolderDocumentsLoading] = useState(false);
  const [folderDocumentsError, setFolderDocumentsError] = useState<string | null>(null);
  const [folderDocumentsReloadKey, setFolderDocumentsReloadKey] = useState(0);
  const [uploadingFolderKey, setUploadingFolderKey] = useState<string | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOverFolderKey, setDragOverFolderKey] = useState<string | null>(null);
  const [measurementBases, setMeasurementBases] = useState<MeasurementBase[]>([]);
  const [measurementCatalogItems, setMeasurementCatalogItems] = useState<MeasurementItem[]>([]);
  const [measurementTimesheet, setMeasurementTimesheet] = useState<MeasurementTimesheet | null>(null);
  const [measurementTimeAnalysis, setMeasurementTimeAnalysis] = useState<MeasurementTimeAnalysis | null>(null);
  const [measurementTimeAnalysisLoading, setMeasurementTimeAnalysisLoading] = useState(false);
  const [measurementTimeAnalysisLoaded, setMeasurementTimeAnalysisLoaded] = useState(false);
  const [measurementTimeAnalysisError, setMeasurementTimeAnalysisError] = useState<string | null>(null);
  const [measurementLoading, setMeasurementLoading] = useState(false);
  const [measurementLoaded, setMeasurementLoaded] = useState(false);
  const [measurementError, setMeasurementError] = useState<string | null>(null);
  const [measurementImporting, setMeasurementImporting] = useState(false);
  const [measurementImportMessage, setMeasurementImportMessage] = useState<string | null>(null);
  const [measurementImportError, setMeasurementImportError] = useState<string | null>(null);
  const [measurementHideError, setMeasurementHideError] = useState<string | null>(null);
  const [measurementHidingItemId, setMeasurementHidingItemId] = useState<number | null>(null);
  const [measurementSubtab, setMeasurementSubtab] = useState<MeasurementSubtab>("review");
  const [measurementBatches, setMeasurementBatches] = useState<MobileMeasurementBatch[]>([]);
  const [measurementBatchesLoading, setMeasurementBatchesLoading] = useState(false);
  const [measurementArchiveSwitching, setMeasurementArchiveSwitching] = useState(false);
  const measurementBatchesRequestRef = useRef(0);
  const measurementAreaWriteVersionRef = useRef(0);
  const [measurementBatchesLoaded, setMeasurementBatchesLoaded] = useState(false);
  const [measurementBatchesError, setMeasurementBatchesError] = useState<string | null>(null);
  const [measurementArchiveMode, setMeasurementArchiveMode] = useState(false);
  const [selectedMeasurementBatch, setSelectedMeasurementBatch] = useState<MobileMeasurementBatch | null>(null);
  const [measurementBatchItems, setMeasurementBatchItems] = useState<MobileMeasurementItem[]>([]);
  const [measurementWorkerHeadCount, setMeasurementWorkerHeadCount] = useState(0);
  const [measurementBatchItemsLoading, setMeasurementBatchItemsLoading] = useState(false);
  const [measurementReviewMessage, setMeasurementReviewMessage] = useState<string | null>(null);
  const [measurementReviewError, setMeasurementReviewError] = useState<string | null>(null);
  const [measurementReviewActionLoading, setMeasurementReviewActionLoading] = useState(false);
  const [measurementStatusActionId, setMeasurementStatusActionId] = useState<number | null>(null);
  const [measurementWorkers, setMeasurementWorkers] = useState<MeasurementWorkerOption[]>([]);
  const [measurementWorkersLoading, setMeasurementWorkersLoading] = useState(false);
  const [measurementWorkersLoaded, setMeasurementWorkersLoaded] = useState(false);
  const [measurementWorkersError, setMeasurementWorkersError] = useState<string | null>(null);
  const [extraWorkTickets, setExtraWorkTickets] = useState<MobileExtraWorkTicket[]>([]);
  const [extraWorkLoading, setExtraWorkLoading] = useState(false);
  const [extraWorkLoaded, setExtraWorkLoaded] = useState(false);
  const [extraWorkError, setExtraWorkError] = useState<string | null>(null);
  const [extraWorkMessage, setExtraWorkMessage] = useState<string | null>(null);
  const [extraWorkArchiveMode, setExtraWorkArchiveMode] = useState(false);
  const [extraWorkOverviewTicketId, setExtraWorkOverviewTicketId] = useState<number | null>(null);
  const [selectedExtraWorkTicket, setSelectedExtraWorkTicket] = useState<MobileExtraWorkTicket | null>(null);
  const [creatingExtraWorkTicket, setCreatingExtraWorkTicket] = useState(false);
  const [extraWorkDocumentDirty, setExtraWorkDocumentDirty] = useState(false);
  const extraWorkCreateInFlightRef = useRef(false);
  const [extraWorkPdfAction, setExtraWorkPdfAction] = useState<string | null>(null);
  const [archivingExtraWorkTicketId, setArchivingExtraWorkTicketId] = useState<number | null>(null);
  const [restoringExtraWorkTicketId, setRestoringExtraWorkTicketId] = useState<number | null>(null);
  const [extraWorkStatusActionId, setExtraWorkStatusActionId] = useState<number | null>(null);
  const extraWorkInvoicedInFlightRef = useRef<Set<number>>(new Set());
  const [extraWorkInvoicedActionIds, setExtraWorkInvoicedActionIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [extraWorkInvoicedError, setExtraWorkInvoicedError] = useState<string | null>(null);

  useEffect(() => {
    async function loadSite() {
      const id = Number(siteId);
      if (!Number.isInteger(id)) {
        setError("Baustelle nicht gefunden.");
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError(null);
      try {
        setSite(await api.site(id));
      } catch (requestError) {
        setError(readApiError(requestError, "Baustelle konnte nicht geladen werden."));
      } finally {
        setIsLoading(false);
      }
    }

    void loadSite();
  }, [siteId]);

  useEffect(() => {
    setSiteDraft(site ? toEditableSite(site) : null);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
  }, [site?.id]);

  useEffect(() => {
    if (!canEditSite) {
      return;
    }

    let isCurrent = true;
    api
      .siteProjectManagers()
      .then((personData) => {
        if (isCurrent) {
          setProjectManagerPeople(personData);
        }
      })
      .catch(() => {
        if (isCurrent) {
          setProjectManagerPeople([]);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [canEditSite]);

  useEffect(() => {
    setActiveTab(
      projectRecordTabs.some((tab) => tab.key === requestedProjectTab)
        ? requestedProjectTab as ProjectRecordTab
        : "overview",
    );
    setMeasurementSubtab(
      measurementSubtabs.some((tab) => tab.key === requestedMeasurementSubtab)
        ? requestedMeasurementSubtab as MeasurementSubtab
        : "review",
    );
    setEditMode(false);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
    setFolders([]);
    setFoldersLoaded(false);
    setFoldersError(null);
    setSelectedFolder(null);
    setFolderDocuments(null);
    setFolderDocumentsLoading(false);
    setFolderDocumentsError(null);
    setFolderDocumentsReloadKey(0);
    setUploadingFolderKey(null);
    setUploadMessage(null);
    setUploadError(null);
    setDragOverFolderKey(null);
    setMeasurementCatalogItems([]);
    setMeasurementTimesheet(null);
    setMeasurementTimeAnalysis(null);
    setMeasurementTimeAnalysisLoading(false);
    setMeasurementTimeAnalysisLoaded(false);
    setMeasurementTimeAnalysisError(null);
    setMeasurementLoading(false);
    setMeasurementLoaded(false);
    setMeasurementError(null);
    setMeasurementImporting(false);
    setMeasurementImportMessage(null);
    setMeasurementImportError(null);
    setMeasurementBatches([]);
    setMeasurementBatchesLoading(false);
    setMeasurementArchiveSwitching(false);
    measurementBatchesRequestRef.current += 1;
    setMeasurementBatchesLoaded(false);
    setMeasurementBatchesError(null);
    setSelectedMeasurementBatch(null);
    setMeasurementBatchItems([]);
    setMeasurementWorkerHeadCount(0);
    setMeasurementBatchItemsLoading(false);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    setMeasurementReviewActionLoading(false);
    setMeasurementWorkers([]);
    setMeasurementWorkersLoading(false);
    setMeasurementWorkersLoaded(false);
    setMeasurementWorkersError(null);
    setExtraWorkTickets([]);
    setExtraWorkLoading(false);
    setExtraWorkLoaded(false);
    setExtraWorkError(null);
    setExtraWorkMessage(null);
    setExtraWorkArchiveMode(false);
    setExtraWorkOverviewTicketId(null);
    setExtraWorkPdfAction(null);
    setArchivingExtraWorkTicketId(null);
    setRestoringExtraWorkTicketId(null);
    setExtraWorkStatusActionId(null);
  }, [requestedMeasurementSubtab, requestedProjectTab, site?.id]);

  useEffect(() => {
    if (!uploadMessage || uploadingFolderKey) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setUploadMessage(null);
    }, 3000);

    return () => window.clearTimeout(timeoutId);
  }, [uploadMessage, uploadingFolderKey]);

  useEffect(() => {
    if (!site || activeTab !== "folders" || foldersLoaded || foldersLoading) {
      return;
    }

    async function loadFolders() {
      if (!site) {
        return;
      }
      setFoldersLoading(true);
      setFoldersError(null);
      try {
        const loadedFolders = await api.projectFolders(site.id);
        setFolders(loadedFolders);
        setSelectedFolder((currentFolder) => {
          if (currentFolder && loadedFolders.some((folder) => folder.id === currentFolder.id)) {
            return currentFolder;
          }
          return loadedFolders[0] ?? null;
        });
        setFoldersLoaded(true);
      } catch (requestError) {
        setFoldersError(readApiError(requestError, "Ordnerstruktur konnte nicht geladen werden."));
      } finally {
        setFoldersLoading(false);
      }
    }

    void loadFolders();
  }, [activeTab, foldersLoaded, foldersLoading, site]);

  useEffect(() => {
    setFolderDocuments(null);
    setFolderDocumentsError(null);
    setFolderDocumentsLoading(false);

    if (!site || activeTab !== "folders" || !selectedFolder || !site.project_folder_web_url) {
      return;
    }

    let isCurrent = true;
    async function loadFolderDocuments() {
      if (!site || !selectedFolder) {
        return;
      }
      setFolderDocumentsLoading(true);
      try {
        const documents = await api.projectFolderDocuments(site.id, selectedFolder.folder_key);
        if (isCurrent) {
          setFolderDocuments(documents);
        }
      } catch (requestError) {
        if (isCurrent) {
          setFolderDocumentsError(readApiError(requestError, "Dateien konnten nicht geladen werden."));
        }
      } finally {
        if (isCurrent) {
          setFolderDocumentsLoading(false);
        }
      }
    }

    void loadFolderDocuments();
    return () => {
      isCurrent = false;
    };
  }, [activeTab, folderDocumentsReloadKey, selectedFolder, site]);

  useEffect(() => {
    if (
      !site
      || activeTab !== "measurement"
      || (measurementSubtab !== "timesheet" && measurementSubtab !== "review" && measurementSubtab !== "bases")
      || (measurementLoaded && (measurementSubtab !== "timesheet" || measurementTimesheet !== null))
      || measurementLoading
      || measurementError !== null
    ) {
      return;
    }

    async function loadMeasurementItems() {
      if (!site) {
        return;
      }
      const loadStartedAt = startMeasurementTimesheetPerformanceTiming();
      setMeasurementLoading(true);
      setMeasurementError(null);
      try {
        const initialRequestsStartedAt = startMeasurementTimesheetPerformanceTiming();
        const [bases, catalogItems, timesheet] = await Promise.all([
          measurementLoaded ? Promise.resolve(measurementBases) : api.measurementBases(site.id),
          measurementLoaded ? Promise.resolve(measurementCatalogItems) : api.measurementItems(site.id, { activeOnly: true }),
          // The overview and import dialog do not consume the aggregated matrix.
          measurementSubtab === "timesheet" ? api.measurementTimesheet(site.id) : Promise.resolve(null),
        ]);
        logMeasurementTimesheetPerformance("API Zeitenliste aggregiert", initialRequestsStartedAt, {
          bases: bases.length,
          catalogItems: catalogItems.length,
          activeBatches: timesheet?.active_batch_ids.length ?? 0,
          rows: timesheet?.rows.length ?? 0,
        });
        setMeasurementBases(bases);
        setMeasurementCatalogItems(catalogItems);
        if (timesheet) setMeasurementTimesheet(timesheet);
        setMeasurementLoaded(true);
        logMeasurementTimesheetPerformance("Erstladen gesamt", loadStartedAt, {
          activeBatches: timesheet?.active_batch_ids.length ?? 0,
          rows: timesheet?.rows.length ?? 0,
        });
      } catch (requestError) {
        setMeasurementError(readApiError(requestError, "Aufmaßpositionen konnten nicht geladen werden."));
      } finally {
        setMeasurementLoading(false);
      }
    }

    void loadMeasurementItems();
  }, [activeTab, measurementLoaded, measurementLoading, measurementSubtab, measurementTimesheet, measurementError, site]);

  useEffect(() => {
    const currentSiteId = site?.id;
    if (!currentSiteId || activeTab !== "measurement" || measurementSubtab !== "timesheet") {
      return;
    }

    let isCurrent = true;
    const weekRange = getCurrentGermanWeekRange();
    setMeasurementWorkerHeadCount(0);
    api
      .assignments({
        siteId: currentSiteId,
        start: weekRange.start,
        end: weekRange.end,
      })
      .then((assignments) => {
        if (isCurrent) {
          setMeasurementWorkerHeadCount(getWeeklyWorkerHeadCount(assignments, weekRange.start, weekRange.end));
        }
      })
      .catch(() => {
        if (isCurrent) {
          setMeasurementWorkerHeadCount(0);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [activeTab, measurementSubtab, site?.id]);

  useEffect(() => {
    if (
      !site
      || activeTab !== "measurement"
      || measurementSubtab !== "review"
      || measurementBatchesLoaded
      || measurementBatchesLoading
      || measurementArchiveSwitching
      || measurementBatchesError !== null
    ) {
      return;
    }

    void loadMeasurementBatches();
  }, [activeTab, measurementArchiveMode, measurementBatchesLoaded, measurementBatchesLoading, measurementArchiveSwitching, measurementBatchesError, measurementSubtab, site]);

  useEffect(() => {
    if (
      !site
      || activeTab !== "measurement"
      || measurementSubtab !== "time-analysis"
      || measurementTimeAnalysisLoaded
      || measurementTimeAnalysisLoading
    ) {
      return;
    }

    async function loadMeasurementTimeAnalysis() {
      if (!site) {
        return;
      }
      setMeasurementTimeAnalysisLoading(true);
      setMeasurementTimeAnalysisError(null);
      try {
        setMeasurementTimeAnalysis(await api.measurementTimeAnalysis(site.id));
        setMeasurementTimeAnalysisLoaded(true);
      } catch (requestError) {
        setMeasurementTimeAnalysisError(readApiError(requestError, "Zeitauswertung konnte nicht geladen werden."));
      } finally {
        setMeasurementTimeAnalysisLoading(false);
      }
    }

    void loadMeasurementTimeAnalysis();
  }, [
    activeTab,
    measurementSubtab,
    measurementTimeAnalysisLoaded,
    measurementTimeAnalysisLoading,
    site,
  ]);

  useEffect(() => {
    if (!site || activeTab !== "extra-work" || extraWorkLoaded || extraWorkLoading) {
      return;
    }

    void loadExtraWorkTickets();
  }, [activeTab, extraWorkArchiveMode, extraWorkLoaded, extraWorkLoading, site]);

  async function loadMeasurementBatches(archivedOnly = measurementArchiveMode, switchArchive = false): Promise<void> {
    if (!site) {
      return;
    }
    const requestId = ++measurementBatchesRequestRef.current;
    const areaWriteVersion = measurementAreaWriteVersionRef.current;
    if (switchArchive) {
      setMeasurementArchiveSwitching(true);
      setMeasurementReviewError(null);
    } else {
      setMeasurementBatchesLoading(true);
    }
    setMeasurementBatchesError(null);
    try {
      const batches = await api.siteMeasurementBatches(site.id, { archivedOnly });
      if (requestId !== measurementBatchesRequestRef.current) return;
      // A quantity edit refreshes the list. A location saved during that read
      // must not be replaced with the older response.
      if (areaWriteVersion !== measurementAreaWriteVersionRef.current) {
        return loadMeasurementBatches(archivedOnly, switchArchive);
      }
      setMeasurementBatches(batches);
      if (switchArchive) {
        // Commit mode and result together. Never flash an empty intermediate list.
        setMeasurementArchiveMode(archivedOnly);
        setSelectedMeasurementBatch(null);
        setMeasurementBatchItems([]);
        setMeasurementReviewMessage(null);
      } else {
        setSelectedMeasurementBatch(current => current ? batches.find(batch => batch.id === current.id) ?? current : current);
      }
      setMeasurementBatchesLoaded(true);
    } catch (requestError) {
      if (requestId !== measurementBatchesRequestRef.current) return;
      const message = readApiError(requestError, "Aufmaßpakete konnten nicht geladen werden.");
      if (switchArchive) setMeasurementReviewError(message);
      else setMeasurementBatchesError(message);
    } finally {
      if (requestId === measurementBatchesRequestRef.current) {
        setMeasurementBatchesLoading(false);
        setMeasurementArchiveSwitching(false);
      }
    }
  }

  async function loadMeasurementWorkers(): Promise<void> {
    if (!site || measurementWorkersLoading || measurementWorkersLoaded) {
      return;
    }
    setMeasurementWorkersLoading(true);
    setMeasurementWorkersError(null);
    try {
      setMeasurementWorkers(await api.siteMeasurementWorkers(site.id));
      setMeasurementWorkersLoaded(true);
    } catch (requestError) {
      setMeasurementWorkersError(readApiError(requestError, "Monteure konnten nicht geladen werden."));
    } finally {
      setMeasurementWorkersLoading(false);
    }
  }

  async function createOfficeMeasurementBatch(
    payload: OfficeMeasurementBatchPayload,
  ): Promise<MobileMeasurementBatch> {
    if (!site) {
      throw new Error("Baustelle ist nicht geladen.");
    }
    const created = await api.createOfficeMeasurementBatch(site.id, payload);
    setMeasurementBatches((current) => {
      const withoutCreated = current.filter((batch) => batch.id !== created.id);
      return [...withoutCreated, created];
    });
    await selectMeasurementBatch(created);
    return created;
  }

  async function loadExtraWorkTickets(archivedOnly = extraWorkArchiveMode): Promise<void> {
    if (!site) {
      return;
    }
    setExtraWorkLoading(true);
    setExtraWorkError(null);
    setExtraWorkInvoicedError(null);
    try {
      setExtraWorkTickets(await api.siteExtraWorkTickets(site.id, { archivedOnly }));
      setExtraWorkLoaded(true);
    } catch (requestError) {
      setExtraWorkError(readApiError(requestError, "Zusatzaufträge konnten nicht geladen werden."));
    } finally {
      setExtraWorkLoading(false);
    }
  }

  async function createExtraWorkTicket(): Promise<void> {
    if (!site || !canEditSite || extraWorkCreateInFlightRef.current) {
      return;
    }
    extraWorkCreateInFlightRef.current = true;
    setCreatingExtraWorkTicket(true);
    setExtraWorkError(null);
    setExtraWorkMessage(null);
    try {
      const created = await api.createSiteExtraWorkTicket(site.id);
      setExtraWorkTickets((current) => [
        ...current.filter((entry) => entry.id !== created.id),
        created,
      ].sort(compareExtraWorkTicketsNewestFirst));
      setExtraWorkOverviewTicketId(created.id);
      setSelectedExtraWorkTicket(created);
      setExtraWorkDocumentDirty(false);
    } catch (requestError) {
      setExtraWorkError(readApiError(requestError, "Zusatzauftrag konnte nicht erstellt werden."));
    } finally {
      extraWorkCreateInFlightRef.current = false;
      setCreatingExtraWorkTicket(false);
    }
  }

  function updateExtraWorkTicket(
    ticket: MobileExtraWorkTicket,
    documentEntry?: MobileExtraWorkTicketEntry | null,
  ): void {
    setSelectedExtraWorkTicket((current) => ({
      ...ticket,
      entry_summaries: mergeExtraWorkOverviewEntrySummaries(ticket, current, documentEntry),
    }));
    setExtraWorkTickets((current) => current.map((entry) => (
      entry.id === ticket.id
        ? {
            ...ticket,
            entry_summaries: mergeExtraWorkOverviewEntrySummaries(ticket, entry, documentEntry),
          }
        : entry
    )));
  }

  function changeProjectRecordTab(nextTab: ProjectRecordTab): void {
    if (
      nextTab !== "extra-work"
      && selectedExtraWorkTicket
      && extraWorkDocumentDirty
      && !window.confirm("Ungespeicherte Änderungen verwerfen und den Bereich wechseln?")
    ) {
      return;
    }
    setActiveTab(nextTab);
    if (nextTab === "measurement") {
      setMeasurementSubtab("review");
    }
    if (nextTab !== "extra-work") {
      setSelectedExtraWorkTicket(null);
      setExtraWorkDocumentDirty(false);
    }
  }

  async function selectMeasurementBatch(batch: MobileMeasurementBatch): Promise<void> {
    if (!site) {
      return;
    }
    setSelectedMeasurementBatch(batch);
    setMeasurementBatchItems([]);
    setMeasurementBatchItemsLoading(true);
    setMeasurementReviewError(null);
    try {
      setMeasurementBatchItems(orderMeasurementItemsByColumnPosition(
        await api.siteMeasurementBatchItems(site.id, batch.id),
      ));
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Aufmaßzeilen konnten nicht geladen werden."));
    } finally {
      setMeasurementBatchItemsLoading(false);
    }
  }

  async function toggleMeasurementBatchInvoiced(batch: MobileMeasurementBatch): Promise<void> {
    if (!site || !canEditSite || measurementReviewActionLoading || measurementStatusActionId !== null || batch.deleted_at) return;
    setMeasurementReviewActionLoading(true);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updated = await api.updateSiteMeasurementBatchInvoiced(site.id, batch.id, !batch.is_invoiced);
      setMeasurementBatches(current => current.map(entry => entry.id === updated.id ? updated : entry));
      setSelectedMeasurementBatch(current => current?.id === updated.id ? updated : current);
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementReviewMessage(`${batch.title}: ${updated.is_invoiced ? "Abgerechnet und abgeschlossen" : "Abrechnungsmarkierung entfernt"}.`);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Abrechnungsmarkierung konnte nicht gespeichert werden."));
    } finally {
      setMeasurementReviewActionLoading(false);
    }
  }

  async function setMeasurementBatchBillingStatus(
    batch: MobileMeasurementBatch,
    billingStatus: "previous" | "billed",
  ): Promise<void> {
    if (!site || measurementReviewActionLoading) {
      return;
    }
    setMeasurementReviewActionLoading(true);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updated = billingStatus === "billed"
        ? await api.markSiteMeasurementBatchBilled(site.id, batch.id)
        : await api.rollbackSiteMeasurementBatchStatus(site.id, batch.id, batch.status_revision ?? 0);
      setMeasurementBatches((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      setSelectedMeasurementBatch(updated);
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementBatchItems(orderMeasurementItemsByColumnPosition(
        await api.siteMeasurementBatchItems(site.id, batch.id),
      ));
      setMeasurementReviewMessage(
        billingStatus === "billed"
          ? `${batch.title} wurde abgeschlossen.`
          : batch.status_rollback_is_fallback || !batch.previous_status
            ? `${batch.title}: Ohne verlässliche Statushistorie auf Eingereicht zurückgesetzt.`
            : `${batch.title}: Status wurde einen Schritt zurückgesetzt.`,
      );
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Abschlussstatus konnte nicht gespeichert werden."));
    } finally {
      setMeasurementReviewActionLoading(false);
    }
  }

  async function markMeasurementBatchReviewed(batch: MobileMeasurementBatch): Promise<void> {
    if (!site || measurementReviewActionLoading) {
      return;
    }
    setMeasurementReviewActionLoading(true);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updated = await api.markSiteMeasurementBatchReviewed(site.id, batch.id);
      setMeasurementBatches((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      setSelectedMeasurementBatch(updated);
      setMeasurementBatchItems(orderMeasurementItemsByColumnPosition(
        await api.siteMeasurementBatchItems(site.id, batch.id),
      ));
      setMeasurementReviewMessage(`${batch.title} wurde als geprüft markiert.`);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Prüfstatus konnte nicht gespeichert werden."));
    } finally {
      setMeasurementReviewActionLoading(false);
    }
  }

  async function promoteMeasurementBatchStatus(
    batch: MobileMeasurementBatch,
    targetStatus: MeasurementManualStatus,
  ): Promise<void> {
    if (!site || !canEditSite || measurementStatusActionId !== null) {
      return;
    }
    setMeasurementStatusActionId(batch.id);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updated = await api.promoteSiteMeasurementBatchStatus(site.id, batch.id, targetStatus);
      setMeasurementBatches((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      setSelectedMeasurementBatch((current) => (current?.id === updated.id ? updated : current));
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementReviewMessage(`${batch.title}: Status wurde auf ${getMeasurementBatchStatusBadge(updated).label} gesetzt.`);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Status konnte nicht geändert werden."));
    } finally {
      setMeasurementStatusActionId(null);
    }
  }

  async function deleteMeasurementBatch(batch: MobileMeasurementBatch): Promise<void> {
    if (!site || measurementReviewActionLoading) {
      return;
    }
    const displayTitle = formatMeasurementPackageNumber(site.site_number, batch.number, batch.title);
    if (!window.confirm(`${displayTitle} wirklich archivieren? Das Aufmaß wird ins Archiv verschoben und kann wiederhergestellt werden.`)) {
      return;
    }

    const wasSelectedBatch = selectedMeasurementBatch?.id === batch.id;
    setMeasurementReviewActionLoading(true);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      await api.deleteSiteMeasurementBatch(site.id, batch.id);
      setMeasurementBatches((current) => current.filter((entry) => entry.id !== batch.id));
      setSelectedMeasurementBatch((current) => (current?.id === batch.id ? null : current));
      setMeasurementBatchItems((current) => (wasSelectedBatch ? [] : current));
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementTimeAnalysisError(null);
      setMeasurementReviewMessage(`${displayTitle} wurde archiviert.`);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Aufmaß konnte nicht archiviert werden."));
      throw requestError;
    } finally {
      setMeasurementReviewActionLoading(false);
    }
  }

  async function restoreMeasurementBatch(batch: MobileMeasurementBatch): Promise<void> {
    if (!site || measurementReviewActionLoading) {
      return;
    }
    const displayTitle = formatMeasurementPackageNumber(site.site_number, batch.number, batch.title);
    setMeasurementReviewActionLoading(true);
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      await api.restoreSiteMeasurementBatch(site.id, batch.id);
      setMeasurementBatches((current) => current.filter((entry) => entry.id !== batch.id));
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementTimeAnalysisError(null);
      setMeasurementReviewMessage(`${displayTitle} wurde wiederhergestellt.`);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Aufmaß konnte nicht wiederhergestellt werden."));
      throw requestError;
    } finally {
      setMeasurementReviewActionLoading(false);
    }
  }

  function invalidateMeasurementContentSummary(): void {
    setMeasurementBatchesLoaded(false);
    setMeasurementTimesheet(null);
    setMeasurementLoaded(false);
    setMeasurementTimeAnalysis(null);
    setMeasurementTimeAnalysisLoaded(false);
  }

  function updateMeasurementAreaRows(batchId: number, change: (rows: MeasurementAreaRow[]) => MeasurementAreaRow[]): void {
    measurementAreaWriteVersionRef.current += 1;
    const update = (batch: MobileMeasurementBatch) => batch.id === batchId
      ? { ...batch, area_rows: change(batch.area_rows ?? []) }
      : batch;
    setSelectedMeasurementBatch(current => current && update(current));
    setMeasurementBatches(current => current.map(update));
  }

  async function createMeasurementArea(batch: MobileMeasurementBatch, label: string, rowIndex: number): Promise<void> {
    if (!site) throw new Error("Baustelle ist nicht geladen.");
    setMeasurementReviewError(null);
    try {
      const row = await api.createSiteMeasurementAreaRow(site.id, batch.id, label, rowIndex);
      updateMeasurementAreaRows(batch.id, rows => [...rows.filter(existing => existing.id !== row.id), row]);
    } catch (error) {
      setMeasurementReviewError(readApiError(error, "Bauteil oder Ort konnte nicht gespeichert werden."));
      throw error;
    }
  }

  async function renameMeasurementArea(batch: MobileMeasurementBatch, previous: string, replacement: string): Promise<void> {
    if (!site) return;
    setMeasurementReviewError(null);
    try {
      const items = await api.renameSiteMeasurementArea(site.id, batch.id, previous, replacement);
      updateMeasurementAreaRows(batch.id, rows => rows.map(row =>
        getMeasurementAreaKey(row.area_or_comment) === getMeasurementAreaKey(previous)
          ? { ...row, area_or_comment: replacement }
          : row
      ));
      setMeasurementBatchItems(orderMeasurementItemsByColumnPosition(items));
      invalidateMeasurementContentSummary();
    } catch (error) {
      setMeasurementReviewError(readApiError(error, "Montageort konnte nicht gespeichert werden."));
      throw error;
    }
  }

  async function updateMeasurementEntry(
    batch: MobileMeasurementBatch,
    entryId: number,
    payload: { area_or_comment: string; quantity: number },
  ): Promise<void> {
    if (!site) {
      return;
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updatedEntry = await api.updateSiteMeasurementEntry(site.id, batch.id, entryId, payload);
      setMeasurementBatchItems((current) => replaceMeasurementEntryInItems(current, updatedEntry));
      invalidateMeasurementContentSummary();
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Aufmaßzeile konnte nicht gespeichert werden."));
      throw requestError;
    }
  }

  async function createMeasurementEntry(
    batch: MobileMeasurementBatch,
    measurementItemId: number,
    payload: { area_or_comment: string; quantity: number },
  ): Promise<void> {
    if (!site) {
      return;
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const createdEntry = await api.createSiteMeasurementEntry(site.id, batch.id, measurementItemId, payload);
      setMeasurementBatchItems((current) => addMeasurementEntryToItems(current, createdEntry));
      invalidateMeasurementContentSummary();
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Aufmaßzeile konnte nicht angelegt werden."));
      throw requestError;
    }
  }

  async function createMeasurementFreeItem(
    batch: MobileMeasurementBatch,
    payload: MobileMeasurementFreeItemPayload,
  ): Promise<MobileMeasurementItem> {
    if (!site) {
      throw new Error("Baustelle ist nicht geladen.");
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const createdItem = await api.createSiteMeasurementFreeItem(site.id, batch.id, payload);
      setMeasurementBatchItems((current) => orderMeasurementItemsByColumnPosition([...current, createdItem]));
      invalidateMeasurementContentSummary();
      return createdItem;
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Büro-Zusatzposition konnte nicht angelegt werden."));
      throw requestError;
    }
  }

  async function updateMeasurementFreeItem(
    batch: MobileMeasurementBatch,
    measurementItemId: number,
    payload: MeasurementItemUpdatePayload,
  ): Promise<MobileMeasurementItem> {
    if (!site) {
      throw new Error("Baustelle ist nicht geladen.");
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const updatedItem = await api.updateSiteMeasurementFreeItem(site.id, batch.id, measurementItemId, payload);
      setMeasurementBatchItems((current) => replaceMeasurementItem(current, updatedItem));
      invalidateMeasurementContentSummary();
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      return updatedItem;
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Manuelle Positionsnummer konnte nicht gespeichert werden."));
      throw requestError;
    }
  }

  async function deleteMeasurementFreeItem(
    batch: MobileMeasurementBatch,
    measurementItemId: number,
  ): Promise<void> {
    if (!site) {
      return;
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      await api.deleteSiteMeasurementFreeItem(site.id, batch.id, measurementItemId);
      setMeasurementBatchItems((current) => current.filter((item) => item.id !== measurementItemId));
      invalidateMeasurementContentSummary();
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "Position konnte nicht gelöscht werden."));
      throw requestError;
    }
  }

  async function downloadMeasurementBatchPdf(batch: MobileMeasurementBatch, mode: MeasurementPdfMode): Promise<void> {
    if (!site || measurementReviewActionLoading) {
      return;
    }
    setMeasurementReviewMessage(null);
    setMeasurementReviewError(null);
    try {
      const download = await api.downloadSiteMeasurementBatchPdf(site.id, batch.id, mode);
      triggerBrowserDownload(download.blob, download.filename || batch.document_filename || "Aufmaß.pdf");
    } catch (requestError) {
      setMeasurementReviewError(readApiError(requestError, "PDF konnte nicht erstellt werden."));
    }
  }

  async function handleExtraWorkTicketPdf(ticket: MobileExtraWorkTicket, mode: "open" | "download"): Promise<void> {
    if (!site || extraWorkPdfAction) {
      return;
    }
    const actionKey = `${ticket.id}:${mode}`;
    const openedWindow = mode === "open" ? window.open("about:blank", "_blank") : null;
    if (openedWindow) {
      openedWindow.opener = null;
    }
    setExtraWorkPdfAction(actionKey);
    setExtraWorkError(null);
    try {
      const download = await api.downloadSiteExtraWorkTicketPdf(site.id, ticket.id);
      const filename = download.filename || ticket.document_filename || "Zusatzauftrag.pdf";
      if (mode === "open") {
        if (openedWindow && !openedWindow.closed) {
          showNamedPdfPreview(openedWindow, download.blob, filename);
        } else if (!openedWindow) {
          triggerBrowserDownload(download.blob, filename);
        }
      } else {
        triggerBrowserDownload(download.blob, filename);
      }
    } catch (requestError) {
      if (openedWindow) {
        openedWindow.close();
      }
      setExtraWorkError(readApiError(requestError, "Zusatzauftrag-PDF konnte nicht erstellt werden."));
    } finally {
      setExtraWorkPdfAction(null);
    }
  }

  async function archiveExtraWorkTicket(ticket: MobileExtraWorkTicket): Promise<boolean> {
    if (!site || archivingExtraWorkTicketId !== null || extraWorkPdfAction) {
      return false;
    }
    const displayTitle = formatExtraWorkOverviewTitle(ticket);
    if (!window.confirm(`${displayTitle} wirklich archivieren? Der Zusatzauftrag kann später wiederhergestellt werden.`)) {
      return false;
    }

    setArchivingExtraWorkTicketId(ticket.id);
    setExtraWorkMessage(null);
    setExtraWorkError(null);
    try {
      await api.deleteSiteExtraWorkTicket(site.id, ticket.id);
      setExtraWorkTickets((current) => current.filter((entry) => entry.id !== ticket.id));
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementTimeAnalysisError(null);
      setExtraWorkMessage(`${displayTitle} wurde archiviert.`);
      return true;
    } catch (requestError) {
      setExtraWorkError(readApiError(requestError, "Zusatzauftrag konnte nicht archiviert werden."));
      return false;
    } finally {
      setArchivingExtraWorkTicketId(null);
    }
  }

  async function restoreExtraWorkTicket(ticket: MobileExtraWorkTicket): Promise<boolean> {
    if (!site || restoringExtraWorkTicketId !== null) {
      return false;
    }
    const displayTitle = formatExtraWorkOverviewTitle(ticket);
    setRestoringExtraWorkTicketId(ticket.id);
    setExtraWorkMessage(null);
    setExtraWorkError(null);
    try {
      await api.restoreSiteExtraWorkTicket(site.id, ticket.id);
      setExtraWorkTickets((current) => current.filter((entry) => entry.id !== ticket.id));
      setMeasurementTimesheet(null);
      setMeasurementLoaded(false);
      setMeasurementTimeAnalysis(null);
      setMeasurementTimeAnalysisLoaded(false);
      setMeasurementTimeAnalysisError(null);
      setExtraWorkMessage(`${displayTitle} wurde wiederhergestellt.`);
      return true;
    } catch (requestError) {
      setExtraWorkError(readApiError(requestError, "Zusatzauftrag konnte nicht wiederhergestellt werden."));
      return false;
    } finally {
      setRestoringExtraWorkTicketId(null);
    }
  }

  async function promoteExtraWorkTicketStatus(
    ticket: MobileExtraWorkTicket,
    targetStatus: ExtraWorkManualStatus,
  ): Promise<void> {
    if (!site || !canEditSite || extraWorkStatusActionId !== null) {
      return;
    }
    setExtraWorkStatusActionId(ticket.id);
    setExtraWorkError(null);
    try {
      const updated = await api.promoteSiteExtraWorkTicketStatus(site.id, ticket.id, targetStatus);
      setExtraWorkTickets((current) => current.map((entry) => (
        entry.id === updated.id
          ? {
              ...updated,
              entry_summaries: mergeExtraWorkOverviewEntrySummaries(updated, entry),
            }
          : entry
      )));
    } catch (requestError) {
      setExtraWorkError(readApiError(requestError, "Status konnte nicht aufgewertet werden."));
    } finally {
      setExtraWorkStatusActionId(null);
    }
  }

  async function toggleExtraWorkTicketInvoiced(ticket: MobileExtraWorkTicket): Promise<void> {
    if (
      !site
      || !canEditSite
      || extraWorkInvoicedInFlightRef.current.has(ticket.id)
      || extraWorkStatusActionId === ticket.id
    ) {
      return;
    }
    const applyState = (state: Pick<MobileExtraWorkTicket, "is_invoiced" | "status">) => {
      setExtraWorkTickets((current) => (
        setExtraWorkTicketInvoicedState(current, ticket.id, state)
      ));
      setSelectedExtraWorkTicket((current) => (
        current?.id === ticket.id
          ? applyExtraWorkTicketInvoicedState(current, state)
          : current
      ));
    };
    extraWorkInvoicedInFlightRef.current.add(ticket.id);
    setExtraWorkInvoicedActionIds((current) => new Set(current).add(ticket.id));
    setExtraWorkInvoicedError(null);
    try {
      await performExtraWorkTicketInvoicedUpdate({
        ticket,
        request: (isInvoiced) => api.updateSiteExtraWorkTicketInvoiced(
          site.id,
          ticket.id,
          isInvoiced,
        ),
        onOptimistic: applyState,
        onCanonical: applyState,
        onRollback: applyState,
      });
    } catch (requestError) {
      setExtraWorkInvoicedError(readApiError(
        requestError,
        "Abrechnungsmarkierung konnte nicht gespeichert werden.",
      ));
    } finally {
      extraWorkInvoicedInFlightRef.current.delete(ticket.id);
      setExtraWorkInvoicedActionIds((current) => {
        const next = new Set(current);
        next.delete(ticket.id);
        return next;
      });
    }
  }


  async function updateMeasurementBase(base: MeasurementBase, payload: MeasurementBaseUpdate): Promise<void> {
    if (!site || measurementImporting) {
      return;
    }
    setMeasurementImportMessage(null);
    setMeasurementImportError(null);
    try {
      const updated = await api.updateMeasurementBase(site.id, base.id, payload);
      setMeasurementBases((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      setMeasurementCatalogItems(await api.measurementItems(site.id, { activeOnly: true }));
      if (payload.status !== undefined || payload.released_to_mobile !== undefined) {
        setMeasurementTimesheet(await api.measurementTimesheet(site.id));
        setMeasurementBatches([]);
        setMeasurementBatchesLoaded(false);
        setMeasurementImportMessage("Zeitenliste wurde deaktiviert.");
      }
    } catch (requestError) {
      setMeasurementImportError(readApiError(requestError, "Angebot konnte nicht aktualisiert werden."));
    }
  }

  async function activateMeasurementBase(base: MeasurementBase): Promise<void> {
    if (!site || measurementImporting) {
      return;
    }
    setMeasurementImportMessage(null);
    setMeasurementImportError(null);
    try {
      const bases = await api.activateMeasurementBase(site.id, base.id);
      const [catalogItems, timesheet] = await Promise.all([
        api.measurementItems(site.id, { activeOnly: true }),
        api.measurementTimesheet(site.id),
      ]);
      setMeasurementBases(bases);
      setMeasurementCatalogItems(catalogItems);
      setMeasurementTimesheet(timesheet);
      setMeasurementBatches([]);
      setMeasurementLoaded(true);
      setMeasurementBatchesLoaded(false);
      setMeasurementImportMessage("Angebot ist jetzt aktiv.");
    } catch (requestError) {
      setMeasurementImportError(readApiError(requestError, "Angebot konnte nicht aktiviert werden."));
    }
  }

  async function deleteMeasurementBase(base: MeasurementBase): Promise<void> {
    if (!site || measurementImporting) {
      return;
    }
    const confirmed = window.confirm(
      "Angebot wirklich löschen?\n\nImportierte Positionen dieses Angebots werden entfernt. Bereits erfasste oder abgeschlossene Aufmaße dürfen nicht gelöscht werden.",
    );
    if (!confirmed) {
      return;
    }
    setMeasurementImportMessage(null);
    setMeasurementImportError(null);
    try {
      const bases = await api.deleteMeasurementBase(site.id, base.id);
      const [catalogItems, timesheet] = await Promise.all([
        api.measurementItems(site.id, { activeOnly: true }),
        api.measurementTimesheet(site.id),
      ]);
      setMeasurementBases(bases);
      setMeasurementCatalogItems(catalogItems);
      setMeasurementTimesheet(timesheet);
      setMeasurementBatches([]);
      setMeasurementBatchesLoaded(false);
      setMeasurementImportMessage("Angebot wurde gelöscht.");
    } catch (requestError) {
      setMeasurementImportError(readApiError(requestError, "Angebot konnte nicht gelöscht werden."));
    }
  }

  async function hideMeasurementItem(measurementItemId: number): Promise<void> {
    if (!site || !canEditSite || measurementHidingItemId !== null) {
      return;
    }
    setMeasurementHidingItemId(measurementItemId);
    setMeasurementHideError(null);
    setMeasurementImportMessage(null);
    try {
      await api.hideMeasurementItem(site.id, measurementItemId);
      const [bases, catalogItems, timesheet] = await Promise.all([
        api.measurementBases(site.id),
        api.measurementItems(site.id, { activeOnly: true }),
        api.measurementTimesheet(site.id),
      ]);
      setMeasurementBases(bases);
      setMeasurementCatalogItems(catalogItems);
      setMeasurementTimesheet(timesheet);
      setMeasurementBatches([]);
      setMeasurementBatchesLoaded(false);
    } catch (requestError) {
      setMeasurementHideError(readApiError(requestError, "Aufmaßposition konnte nicht ausgeblendet werden."));
    } finally {
      setMeasurementHidingItemId(null);
    }
  }

  async function importMeasurementTimesheet(file: File, options: MeasurementImportOptions): Promise<void> {
    if (!site || measurementImporting) {
      return;
    }
    setMeasurementImporting(true);
    setMeasurementImportMessage(null);
    setMeasurementImportError(null);
    try {
      const result = await api.importMeasurementTimesheet(site.id, file, options);
      const selectedBatchId = selectedMeasurementBatch?.id ?? null;
      const [bases, catalogItems, timesheet, selectedBatchItems] = await Promise.all([
        api.measurementBases(site.id),
        api.measurementItems(site.id, { activeOnly: true }),
        api.measurementTimesheet(site.id),
        selectedBatchId === null
          ? Promise.resolve(null)
          : api.siteMeasurementBatchItems(site.id, selectedBatchId),
      ]);
      setMeasurementBases(bases);
      setMeasurementCatalogItems(catalogItems);
      setMeasurementTimesheet(timesheet);
      if (selectedBatchItems !== null) {
        setMeasurementBatchItems(orderMeasurementItemsByColumnPosition(selectedBatchItems));
      }
      setMeasurementBatches([]);
      setMeasurementLoaded(true);
      setMeasurementBatchesLoaded(false);
      setFoldersLoaded(false);
      setFolderDocumentsReloadKey((currentKey) => currentKey + 1);
      if (result.timesheet_document_saved) {
        setMeasurementImportMessage(
          `Zeitenliste importiert und unter 9. Dokumentation gespeichert: ${result.imported_count} Positionen in ${formatMeasurementBaseName(result.measurement_base)} erkannt.`,
        );
      } else {
        setMeasurementImportMessage(
          "Zeitenliste importiert. Speicherung unter 9. Dokumentation fehlgeschlagen.",
        );
      }
    } catch (requestError) {
      setMeasurementImportError(readApiError(requestError, "Zeitenliste konnte nicht importiert werden."));
      throw requestError;
    } finally {
      setMeasurementImporting(false);
    }
  }

  function updateSiteDraft(values: Partial<SiteCreate>): void {
    setSiteDraft((current) => (current ? { ...current, ...values } : current));
    setSiteSaveError(null);
    setSiteSaveMessage(null);
  }

  function cancelSiteEdit(): void {
    setSiteDraft(site ? toEditableSite(site) : null);
    setEditMode(false);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
  }

  async function saveSiteDetails(): Promise<void> {
    if (!site || !siteDraft || isSavingSite) {
      return;
    }
    const validationError = validateSitePayload(siteDraft);
    if (validationError) {
      setSiteSaveError(validationError);
      setSiteSaveMessage(null);
      return;
    }

    setIsSavingSite(true);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
    try {
      const updated = await api.updateSite(site.id, normalizeSitePayload(siteDraft));
      setSite(updated);
      setSiteDraft(toEditableSite(updated));
      setEditMode(false);
      setSiteSaveMessage("Baustelle gespeichert.");
    } catch (requestError) {
      setSiteSaveError(readApiError(requestError, "Baustelle konnte nicht gespeichert werden."));
    } finally {
      setIsSavingSite(false);
    }
  }

  async function saveSiteInline(values: SiteUpdate): Promise<void> {
    if (!site || !canEditSite) {
      return;
    }
    const updated = await api.updateSite(site.id, values);
    setSite(updated);
    setSiteDraft(toEditableSite(updated));
  }

  async function updateSiteHeaderStatus(nextStatus: Site["status"]): Promise<void> {
    if (!site || !canEditSite || site.status === nextStatus || isSavingSiteStatus) {
      return;
    }
    setIsSavingSiteStatus(true);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
    try {
      const updated = await api.updateSite(site.id, { status: nextStatus });
      setSite(updated);
      setSiteDraft(toEditableSite(updated));
      setSiteSaveMessage(`Status aktualisiert: ${siteStatusLabels[updated.status]}.`);
    } catch (requestError) {
      setSiteSaveError(readApiError(requestError, "Status konnte nicht gespeichert werden."));
    } finally {
      setIsSavingSiteStatus(false);
    }
  }

  async function saveSiteNotes(info: string | null): Promise<void> {
    await saveSiteInline({ info });
  }

  async function applyGeocodedSite(values: Partial<SiteCreate>): Promise<void> {
    if (!site || !siteDraft || isSavingSite) {
      return;
    }
    const nextDraft = { ...siteDraft, ...values };
    setSiteDraft(nextDraft);
    setIsSavingSite(true);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
    try {
      const updated = await api.updateSite(site.id, normalizeSitePayload(nextDraft));
      setSite(updated);
      setSiteDraft(toEditableSite(updated));
      setSiteSaveMessage("Standort aus Vorschlag übernommen und gespeichert.");
    } catch (requestError) {
      setSiteSaveError(readApiError(requestError, "Standort konnte nicht gespeichert werden."));
    } finally {
      setIsSavingSite(false);
    }
  }

  async function checkSiteLocation(): Promise<void> {
    if (!site || !siteDraft || isCheckingSiteLocation) {
      return;
    }
    const validationError = validateSitePayload(siteDraft);
    if (validationError) {
      setSiteSaveError(validationError);
      setSiteSaveMessage(null);
      return;
    }

    setIsCheckingSiteLocation(true);
    setSiteSaveError(null);
    setSiteSaveMessage(null);
    try {
      await api.updateSite(site.id, normalizeSitePayload(siteDraft));
      const updated = await api.checkSiteLocation(site.id);
      setSite(updated);
      setSiteDraft(toEditableSite(updated));
      if (updated.location_status === "geocoded") {
        setSiteSaveMessage("Standort wurde geprüft und Koordinaten wurden gespeichert.");
      } else if (updated.location_status === "ambiguous") {
        setSiteSaveError("Standort ist nicht eindeutig. Bitte Adresse genauer erfassen.");
      } else {
        setSiteSaveError("Standort konnte nicht geprüft werden. Bitte Adresse prüfen.");
      }
    } catch (requestError) {
      setSiteSaveError(readApiError(requestError, "Standort konnte nicht geprüft werden."));
    } finally {
      setIsCheckingSiteLocation(false);
    }
  }

  async function uploadFilesToFolder(folder: ProjectFolder, files: FileList | File[], parentItemId?: string): Promise<void> {
    if (!site || uploadingFolderKey) {
      return;
    }
    const fileList = Array.from(files);
    setUploadMessage(null);
    setUploadError(null);
    if (!site.project_folder_web_url) {
      setUploadError("Für diese Baustelle ist noch kein SharePoint-Projektordner vorhanden.");
      return;
    }
    if (fileList.length === 0) {
      setUploadError("Keine Datei zum Hochladen gefunden.");
      return;
    }

    setUploadingFolderKey(folder.folder_key);
    setSelectedFolder(folder);
    setUploadMessage(
      fileList.length === 1 ? "Datei wird hochgeladen..." : `${fileList.length} Dateien werden hochgeladen...`,
    );

    let uploadedCount = 0;
    const failedFiles: string[] = [];
    for (const file of fileList) {
      try {
        await api.uploadProjectFolderDocument(site.id, folder.folder_key, file, parentItemId);
        uploadedCount += 1;
      } catch {
        failedFiles.push(file.name);
      }
    }

    if (uploadedCount > 0) {
      setFolderDocumentsReloadKey((value) => value + 1);
    }
    if (failedFiles.length === 0) {
      setUploadMessage(
        uploadedCount === 1 ? "1 Datei wurde hochgeladen." : `${uploadedCount} Dateien wurden hochgeladen.`,
      );
      setUploadError(null);
    } else if (uploadedCount > 0) {
      setUploadMessage(`${uploadedCount} von ${fileList.length} Dateien wurden hochgeladen.`);
      setUploadError(`Fehler bei: ${failedFiles.join(", ")}`);
    } else {
      setUploadMessage(null);
      setUploadError(`Keine Datei wurde hochgeladen. Fehler bei: ${failedFiles.join(", ")}`);
    }
    setUploadingFolderKey(null);
    setDragOverFolderKey(null);
  }

  if (isLoading) {
    return <div className="matrix-state">Projektakte wird geladen...</div>;
  }

  if (error || !site) {
    return <p className="form-error">{error ?? "Baustelle nicht gefunden."}</p>;
  }

  if (activeTab === "extra-work" && selectedExtraWorkTicket) {
    return (
      <SupplementaryOrderDetail
        site={site}
        ticket={selectedExtraWorkTicket}
        canEdit={canEditSite}
        includeDeleted={extraWorkArchiveMode || Boolean(selectedExtraWorkTicket.deleted_at)}
        pdfBusy={extraWorkPdfAction !== null}
        actionError={extraWorkError}
        onBack={() => {
          setSelectedExtraWorkTicket(null);
          setExtraWorkDocumentDirty(false);
        }}
        onDirtyChange={setExtraWorkDocumentDirty}
        onTicketUpdated={updateExtraWorkTicket}
        onDownloadPdf={(ticket) => void handleExtraWorkTicketPdf(ticket, "download")}
      />
    );
  }

  const isMeasurementReviewWorkspace = activeTab === "measurement" && measurementSubtab === "review";
  const isMeasurementTimesheetWorkspace = activeTab === "measurement" && measurementSubtab === "timesheet";

  return (
    <section
      className={`site-detail-page is-project-file-workspace${activeTab === "overview" ? " is-project-overview" : ""}${isMeasurementReviewWorkspace ? " is-measurement-review-workspace" : ""}${isMeasurementTimesheetWorkspace ? " is-measurement-timesheet-workspace" : ""}`}
    >
      <Link
        className="back-link"
        to={siteDetailBackPath}
        onClick={(event) => {
          if (extraWorkDocumentDirty && !window.confirm("Ungespeicherte Änderungen verwerfen und die Projektakte verlassen?")) {
            event.preventDefault();
          }
        }}
      >
        <ArrowLeft aria-hidden="true" size={16} />
        <span>{siteDetailReturnTo === "site-map" ? "Baustellenkarte" : "Baustellen"}</span>
      </Link>

      <div className="site-detail-header site-project-header">
        <div className="site-project-header-title">
          <EditableSiteHeaderName
            name={site.name}
            canEdit={canEditSite}
            disabled={isSavingSite}
            onSave={(name) => saveSiteInline({ name })}
          />
        </div>
        <div className="site-detail-header-actions">
          {canEditSite ? (
            <SiteHeaderStatusSelect
              disabled={isSavingSiteStatus}
              label={`Status fuer ${site.name} aendern`}
              value={site.status}
              onChange={(status) => void updateSiteHeaderStatus(status)}
            />
          ) : (
            <SiteStatusBadge status={site.status} />
          )}
        </div>
        <dl className="site-project-header-info">
          <div className="site-project-header-info-group">
            <dt>Baustelle</dt>
            <dd>{site.site_number || "–"}</dd>
          </div>
          <div className="site-project-header-info-group">
            <dt>Kunde</dt>
            <dd>{site.customer || "–"}</dd>
          </div>
        </dl>
      </div>

      <ProjectRecordTabs activeTab={activeTab} onChange={changeProjectRecordTab} />

      {activeTab === "overview" ? (
        <OverviewTab
          site={site}
          draft={siteDraft}
          people={projectManagerPeople}
          editMode={editMode}
          canEdit={canEditSite}
          isSaving={isSavingSite}
          isCheckingLocation={isCheckingSiteLocation}
          saveError={siteSaveError}
          saveMessage={siteSaveMessage}
          onCancelEdit={cancelSiteEdit}
          onDraftChange={updateSiteDraft}
          onSave={() => void saveSiteDetails()}
          onSaveField={saveSiteInline}
          onSaveNotes={saveSiteNotes}
          onCheckLocation={() => void checkSiteLocation()}
          onGeocodeSelected={(values) => void applyGeocodedSite(values)}
        />
      ) : null}
      {activeTab === "folders" ? (
        <ProjectFoldersPanel
          key={site.id}
          site={site}
          folders={folders}
          isLoading={foldersLoading}
          error={foldersError}
          selectedFolder={selectedFolder}
          documents={folderDocuments}
          documentsLoading={folderDocumentsLoading}
          documentsError={folderDocumentsError}
          uploadingFolderKey={uploadingFolderKey}
          uploadMessage={uploadMessage}
          uploadError={uploadError}
          dragOverFolderKey={dragOverFolderKey}
          onSelectFolder={setSelectedFolder}
          onFolderUpdated={(updated) => {
            setFolders((previous) => previous.map((folder) => folder.id === updated.id ? updated : folder));
            setSelectedFolder((previous) => previous?.id === updated.id ? updated : previous);
          }}
          onUploadFiles={uploadFilesToFolder}
          onDragOverFolder={setDragOverFolderKey}
          onRetry={() => {
            setFoldersLoaded(false);
            setFoldersError(null);
          }}
          onRetryDocuments={() => setFolderDocumentsReloadKey((value) => value + 1)}
          onPdfSaved={(saved) => setFolderDocuments((previous) => previous ? withSavedPdf(previous, saved) : previous)}
        />
      ) : null}
      {activeTab === "assembly-times" ? (
        <SiteWorkTimesPanel site={site} />
      ) : null}
      {activeTab === "measurement" ? (
        <MeasurementTab
          markUserId={user?.id}
          site={site}
          siteNumber={site.site_number}
          activeSubtab={measurementSubtab}
          onSubtabChange={(subtab) => {
            setMeasurementSubtab(subtab);
            setSelectedMeasurementBatch(null);
            setMeasurementReviewMessage(null);
            setMeasurementReviewError(null);
            if (subtab !== "review") {
              setMeasurementArchiveMode(false);
            }
          }}
          bases={measurementBases}
          catalogItems={measurementCatalogItems}
          canCreateBatch={canEditSite}
          canPromoteStatus={canEditSite}
          timesheet={measurementTimesheet}
          timeAnalysis={measurementTimeAnalysis}
          timeAnalysisLoading={measurementTimeAnalysisLoading}
          timeAnalysisError={measurementTimeAnalysisError}
          canHideItems={canEditSite}
          isLoading={measurementLoading}
          error={measurementError}
          isImporting={measurementImporting}
          importMessage={measurementImportMessage}
          importError={measurementImportError}
          hideError={measurementHideError}
          hidingItemId={measurementHidingItemId}
          onImport={importMeasurementTimesheet}
          onUpdateBase={(base, payload) => void updateMeasurementBase(base, payload)}
          onActivateBase={(base) => void activateMeasurementBase(base)}
          onDeleteBase={(base) => void deleteMeasurementBase(base)}
          onHideItem={(measurementItemId) => void hideMeasurementItem(measurementItemId)}
          onRetry={() => {
            setMeasurementLoaded(false);
            setMeasurementCatalogItems([]);
            setMeasurementTimesheet(null);
            setMeasurementError(null);
            setMeasurementHideError(null);
          }}
          onRetryTimeAnalysis={() => {
            setMeasurementTimeAnalysisLoaded(false);
            setMeasurementTimeAnalysis(null);
            setMeasurementTimeAnalysisError(null);
          }}
          batches={measurementBatches}
          onLabelBatch={async (batch, label) => {
            const updated = await api.updateSiteMeasurementBatchLabel(site.id, batch.id, label);
            setMeasurementBatches(current => current.map(row => row.id === updated.id ? { ...row, ...updated } : row));
            setSelectedMeasurementBatch(current => current?.id === updated.id ? { ...current, ...updated } : current);
          }}
          onBatchPhotoCountUpdated={(batchId, photoCount) => {
            setMeasurementBatches((current) => current.map((batch) => batch.id === batchId ? { ...batch, photo_count: photoCount, combined_measurement: batch.photo_count === photoCount ? batch.combined_measurement : null } : batch));
            setSelectedMeasurementBatch((current) => current?.id === batchId ? { ...current, photo_count: photoCount } : current);
          }}
          measurementWorkers={measurementWorkers}
          measurementWorkersLoading={measurementWorkersLoading}
          measurementWorkersError={measurementWorkersError}
          workerHeadCount={measurementWorkerHeadCount}
          batchesLoading={measurementBatchesLoading}
          archiveSwitching={measurementArchiveSwitching}
          batchesError={measurementBatchesError}
          selectedBatch={selectedMeasurementBatch}
          batchItems={measurementBatchItems}
          batchItemsLoading={measurementBatchItemsLoading}
          reviewMessage={measurementReviewMessage}
          reviewError={measurementReviewError}
          reviewActionLoading={measurementReviewActionLoading}
          statusActionId={measurementStatusActionId}
          archiveMode={measurementArchiveMode}
          onRetryBatches={() => {
            setMeasurementBatchesLoaded(false);
            setMeasurementBatchesError(null);
          }}
          onLoadMeasurementWorkers={() => void loadMeasurementWorkers()}
          onCreateBatch={createOfficeMeasurementBatch}
          onToggleArchive={() => {
            if (!measurementBatchesLoading && !measurementArchiveSwitching) {
              void loadMeasurementBatches(!measurementArchiveMode, true);
            }
          }}
          onSelectBatch={(batch) => void selectMeasurementBatch(batch)}
          onBackToBatchList={() => {
            setSelectedMeasurementBatch(null);
            setMeasurementBatchItems([]);
            setMeasurementReviewMessage(null);
            setMeasurementReviewError(null);
          }}
          onMarkBilled={(batch) => void setMeasurementBatchBillingStatus(batch, "billed")}
          onRollbackStatus={(batch) => void setMeasurementBatchBillingStatus(batch, "previous")}
          onMarkReviewed={(batch) => void markMeasurementBatchReviewed(batch)}
          onToggleBatchInvoiced={(batch) => void toggleMeasurementBatchInvoiced(batch)}
          onPromoteStatus={(batch, status) => void promoteMeasurementBatchStatus(batch, status)}
          onDeleteBatch={deleteMeasurementBatch}
          onRestoreBatch={restoreMeasurementBatch}
          onUpdateEntry={updateMeasurementEntry}
          onCreateArea={createMeasurementArea}
          onRenameArea={renameMeasurementArea}
          onCreateEntry={createMeasurementEntry}
          onCreateFreeItem={createMeasurementFreeItem}
          onUpdateFreeItem={updateMeasurementFreeItem}
          onDeleteFreeItem={deleteMeasurementFreeItem}
          onExportPdf={downloadMeasurementBatchPdf}
        />
      ) : null}
      {activeTab === "extra-work" ? (
        <ExtraWorkTab
            site={site}
            tickets={extraWorkTickets}
            isLoading={extraWorkLoading}
            error={extraWorkError}
            message={extraWorkMessage}
            archiveMode={extraWorkArchiveMode}
            selectedTicketId={extraWorkOverviewTicketId}
            isCreating={creatingExtraWorkTicket}
            pdfAction={extraWorkPdfAction}
            archivingTicketId={archivingExtraWorkTicketId}
            restoringTicketId={restoringExtraWorkTicketId}
            statusActionId={extraWorkStatusActionId}
            invoicedActionIds={extraWorkInvoicedActionIds}
            invoicedError={extraWorkInvoicedError}
            canCreate={canEditSite}
            canPromoteStatus={canEditSite}
            canMarkInvoiced={canEditSite}
            onCreate={() => void createExtraWorkTicket()}
            onRetry={() => {
              setExtraWorkLoaded(false);
              setExtraWorkError(null);
              setExtraWorkInvoicedError(null);
            }}
            onToggleArchive={() => {
              setExtraWorkArchiveMode((current) => !current);
              setExtraWorkTickets([]);
              setExtraWorkLoaded(false);
              setExtraWorkError(null);
              setExtraWorkInvoicedError(null);
              setExtraWorkMessage(null);
              setExtraWorkOverviewTicketId(null);
              setSelectedExtraWorkTicket(null);
              setExtraWorkDocumentDirty(false);
            }}
            onSelectTicketId={setExtraWorkOverviewTicketId}
            onOpenTicket={setSelectedExtraWorkTicket}
            onDownloadPdf={(ticket) => void handleExtraWorkTicketPdf(ticket, "download")}
            onArchiveTicket={archiveExtraWorkTicket}
            onRestoreTicket={restoreExtraWorkTicket}
            onLabelTicket={async (ticket, label) => {
              const updated = await api.updateSiteExtraWorkTicketLabel(site.id, ticket.id, label);
              setExtraWorkTickets(current => current.map(row => row.id === updated.id ? { ...row, ...updated } : row));
              setSelectedExtraWorkTicket(current => current?.id === updated.id ? { ...current, ...updated } : current);
            }}
            onPromoteStatus={(ticket, status) => void promoteExtraWorkTicketStatus(ticket, status)}
            onToggleInvoiced={(ticket) => void toggleExtraWorkTicketInvoiced(ticket)}
            onPhotoCountUpdated={(ticketId, photoCount) => {
              setExtraWorkTickets((current) => current.map((entry) => (
                entry.id === ticketId ? { ...entry, photo_count: photoCount } : entry
              )));
            }}
          />
      ) : null}
      {activeTab === "tools-material" ? (
        <PlaceholderTab
          icon={Wrench}
          title="Werkzeuge & Material"
          description="Werkzeuge und Material werden später baustellenbezogen geplant, dokumentiert und geprüft."
          emptyText="Noch keine Werkzeuge oder Materialeinträge vorhanden."
          sections={["Werkzeuge", "Geräte", "Material", "Bestellungen", "Rückgaben / Klärungen"]}
        />
      ) : null}
    </section>
  );
}

const siteHeaderStatusLabels: Record<Site["status"], string> = {
  active: "Aktiv",
  paused: "Pause",
  planned: "Geplant",
  completed: "Abgeschlossen",
  deleted: "Gelöscht",
};

export function SiteHeaderStatusSelect({
  disabled,
  label,
  value,
  onChange,
}: {
  disabled: boolean;
  label: string;
  value: Site["status"];
  onChange: (status: Site["status"]) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const selectedLabel = siteHeaderStatusLabels[value];

  const closeAndFocusTrigger = () => {
    setIsOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useLayoutEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => {
      listboxRef.current
        ?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
        ?.focus();
    });
    return () => window.cancelAnimationFrame(focusFrame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !triggerRef.current?.parentElement?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAndFocusTrigger();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  const moveOptionFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const options = Array.from(
      listboxRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
    );
    const nextIndex = getSiteStatusMenuNavigationIndex(
      options.indexOf(document.activeElement as HTMLButtonElement),
      options.length,
      event.key,
    );
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    options[nextIndex]?.focus();
  };

  return (
    <span
      className={`site-detail-status-control status-badge-${value}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsOpen(false);
        }
      }}
    >
      <button
        aria-busy={disabled}
        aria-controls={isOpen ? listboxId : undefined}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label={label}
        className="site-detail-status-trigger"
        disabled={disabled}
        ref={triggerRef}
        role="combobox"
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        <span>{selectedLabel}</span>
        <ChevronDown aria-hidden="true" className="site-detail-status-caret" size={12} strokeWidth={2.2} />
      </button>
      {isOpen ? (
        <div
          aria-label="Baustellenstatus"
          className="site-detail-status-menu"
          id={listboxId}
          ref={listboxRef}
          role="listbox"
          onKeyDown={(event) => {
            if (
              (event.key === "Enter" || event.key === " ")
              && event.target instanceof HTMLButtonElement
            ) {
              event.preventDefault();
              event.target.click();
              return;
            }
            moveOptionFocus(event);
          }}
        >
          {siteStatusOptions.map((option) => (
            <button
              aria-selected={option.value === value}
              key={option.value}
              role="option"
              type="button"
              onClick={() => {
                onChange(option.value);
                closeAndFocusTrigger();
              }}
            >
              <span className={`site-detail-status-option-indicator status-badge-${option.value}`} aria-hidden="true" />
              <span>{siteHeaderStatusLabels[option.value]}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

function ProjectRecordTabs({
  activeTab,
  onChange,
}: {
  activeTab: ProjectRecordTab;
  onChange: (tab: ProjectRecordTab) => void;
}) {
  return (
    <div className="project-record-tabs" role="tablist" aria-label="Projektakte Bereiche">
      {projectRecordTabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.key}
          className={activeTab === tab.key ? "is-active" : ""}
          onClick={() => onChange(tab.key)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function OverviewTab({
  site,
  draft,
  people,
  editMode,
  canEdit,
  isSaving,
  isCheckingLocation,
  saveError,
  saveMessage,
  onCancelEdit,
  onDraftChange,
  onSave,
  onSaveField,
  onSaveNotes,
  onCheckLocation,
  onGeocodeSelected,
}: {
  site: Site;
  draft: EditableSite | null;
  people: Person[];
  editMode: boolean;
  canEdit: boolean;
  isSaving: boolean;
  isCheckingLocation: boolean;
  saveError: string | null;
  saveMessage: string | null;
  onCancelEdit: () => void;
  onDraftChange: (values: Partial<SiteCreate>) => void;
  onSave: () => void;
  onSaveField: (values: SiteUpdate) => Promise<void>;
  onSaveNotes: (info: string | null) => Promise<void>;
  onCheckLocation: () => void;
  onGeocodeSelected: (values: Partial<SiteCreate>) => void;
}) {
  const [notesDraft, setNotesDraft] = useState(site.info ?? "");
  const [notesSaveStatus, setNotesSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const externalNotesRef = useRef(site.info ?? "");
  const [deletingNotes, setDeletingNotes] = useState(false);
  const [deleteNotesError, setDeleteNotesError] = useState<string | null>(null);
  const deletingNotesRef = useRef(false);
  const pendingNoteSavesRef = useRef(new Set<Promise<void>>());
  const notesSaveTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const nextInfo = site.info ?? "";
    setNotesDraft((currentDraft) => (
      currentDraft === externalNotesRef.current ? nextInfo : currentDraft
    ));
    externalNotesRef.current = nextInfo;
  }, [site.id, site.info]);

  useEffect(() => {
    setNotesSaveStatus("idle");
  }, [site.id]);

  const persistNotes = useCallback(async (value: string): Promise<void> => {
    if (!canEdit || deletingNotesRef.current) {
      return;
    }
    const normalizedInfo = normalizeSiteNotesInput(value);
    const normalizedCurrent = normalizeSiteNotesInput(site.info ?? "");
    if (normalizedInfo === normalizedCurrent) {
      return;
    }
    setNotesSaveStatus("saving");
    const operation = onSaveNotes(normalizedInfo);
    pendingNoteSavesRef.current.add(operation);
    try {
      await operation;
      externalNotesRef.current = normalizedInfo ?? "";
      setNotesSaveStatus("saved");
    } catch {
      setNotesSaveStatus("error");
    } finally {
      pendingNoteSavesRef.current.delete(operation);
    }
  }, [canEdit, onSaveNotes, site.info]);

  useEffect(() => {
    if (!canEdit || editMode || deletingNotes) {
      return;
    }
    if (normalizeSiteNotesInput(notesDraft) === normalizeSiteNotesInput(site.info ?? "")) {
      return;
    }
    const timeoutId = window.setTimeout(() => {
      void persistNotes(notesDraft);
    }, 1000);
    notesSaveTimerRef.current = timeoutId;
    return () => window.clearTimeout(timeoutId);
  }, [canEdit, deletingNotes, editMode, notesDraft, persistNotes, site.info]);

  function handleNotesBlur(): void {
    if (!canEdit || editMode) {
      return;
    }
    void persistNotes(notesDraft);
  }

  async function deleteGeneralNotes(): Promise<void> {
    if (!canEdit || deletingNotesRef.current) return;
    deletingNotesRef.current = true;
    window.clearTimeout(notesSaveTimerRef.current);
    setDeletingNotes(true);
    setDeleteNotesError(null);
    try {
      // Any already-started autosaves must finish before the final clear operation.
      await Promise.allSettled([...pendingNoteSavesRef.current]);
      await onSaveNotes(null);
      externalNotesRef.current = "";
      setNotesDraft("");
      setNotesSaveStatus("saved");
    } catch (reason) {
      setDeleteNotesError(readApiError(reason, "Die Notiz konnte nicht gelöscht werden. Bitte erneut versuchen."));
    } finally {
      deletingNotesRef.current = false;
      setDeletingNotes(false);
    }
  }

  const projectManagerOptions = getProjectManagerInlineOptions(people, site.project_manager);

  return (
    <div className="project-record-tab-panel">
      {saveError ? <p className="form-error">{saveError}</p> : null}
      {saveMessage ? <p className="form-info">{saveMessage}</p> : null}

      {editMode && draft ? (
        <div className="project-record-edit-panel">
          <SiteFields
            draft={draft}
            people={people}
            currentProjectManager={site.project_manager}
            disabled={!canEdit || isSaving}
            isCheckingLocation={isCheckingLocation}
            onChange={onDraftChange}
            onCheckLocation={onCheckLocation}
            onGeocodeSelected={onGeocodeSelected}
          />
          <div className="project-record-edit-actions">
            <button type="button" className="secondary-action" disabled={isSaving} onClick={onCancelEdit}>
              Abbrechen
            </button>
            <button type="button" className="secondary-action primary-action" disabled={isSaving} onClick={onSave}>
              {isSaving ? "Speichert..." : "Speichern"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <SiteProjectNotes key={site.id} siteId={site.id} canEdit={canEdit}
            information={(
              <div className="site-detail-grid">
                <DetailSection title="Stammdaten" icon={Building2}>
                  <InlineEditableDetailItem
                    label="Baustellennummer"
                    value={site.site_number}
                    canEdit={canEdit}
                    required
                    emptyMessage="Baustellennummer darf nicht leer sein."
                    onSave={(value) => onSaveField({ site_number: value })}
                  />
                  <CustomerAssignmentDetailItem
                    label="Kunde"
                    site={site}
                    canEdit={canEdit}
                    onSaveCustomer={(customer) => onSaveField({ customer_id: customer.id, customer: customer.company_name })}
                  />
                  <DetailItem label="Aktualisiert" value={formatDateTime(site.updated_at)} />
                </DetailSection>

                <DetailSection title="Adresse / Standort" icon={MapPin}>
                  {canEdit && draft ? (
                    <AddressSearch
                      className="site-detail-address-search"
                      disabled={isSaving}
                      onSelect={(result) => {
                        const selectedValues: Partial<SiteCreate> = {
                          address: result.label,
                          postal_code: result.postal_code,
                          city: result.city,
                          location: result.city ?? draft.location,
                          street: result.street,
                          house_number: result.house_number,
                          latitude: result.latitude,
                          longitude: result.longitude,
                          location_status: "geocoded",
                        };
                        onDraftChange(selectedValues);
                        onGeocodeSelected?.(selectedValues);
                      }}
                    />
                  ) : null}
                  <InlineEditableDetailItem
                    label="Ort"
                    value={site.location}
                    canEdit={canEdit}
                    onSave={(value) => onSaveField({ location: value })}
                  />
                  <InlineEditablePairItem
                    label="PLZ / Stadt"
                    firstValue={site.postal_code}
                    secondValue={site.city}
                    firstPlaceholder="PLZ"
                    secondPlaceholder="Stadt"
                    displayValue={[site.postal_code, site.city].filter(Boolean).join(" ")}
                    canEdit={canEdit}
                    onSave={(postalCode, city) => onSaveField({ postal_code: postalCode, city })}
                  />
                  <InlineEditablePairItem
                    label="Strasse"
                    firstValue={site.street}
                    secondValue={site.house_number}
                    firstPlaceholder="Strasse"
                    secondPlaceholder="Hausnummer"
                    displayValue={[site.street, site.house_number].filter(Boolean).join(" ")}
                    canEdit={canEdit}
                    onSave={(street, houseNumber) => onSaveField({ street, house_number: houseNumber })}
                  />
                  <InlineEditableDetailItem
                    label="Adresszusatz"
                    collapsible
                    value={site.address_extra || site.address}
                    canEdit={canEdit}
                    onSave={(value) => onSaveField({ address_extra: value })}
                  />
                </DetailSection>

                <DetailSection title="Planstatus" icon={CalendarClock} className="site-detail-section--planstatus">
                  <DetailItem label="Angelegt" value={formatDateTime(site.created_at)} />
                  <InlineEditableSelectItem
                    label="Projektleiter"
                    value={site.project_manager_person_id !== null ? String(site.project_manager_person_id) : ""}
                    displayValue={site.project_manager?.display_name}
                    canEdit={canEdit}
                    options={projectManagerOptions}
                    onSave={(value) => onSaveField({ project_manager_person_id: value ? Number(value) : null })}
                  />
                  <SiteColorDetailItem
                    label="Farbe"
                    value={site.color ?? DEFAULT_SITE_COLOR}
                    canEdit={canEdit}
                    disabled={isSaving}
                    onSave={(color) => onSaveField({ color })}
                  />
                </DetailSection>
              </div>
            )}>
            <section className="site-notes-section">
              <div className="site-notes-header">
                <h2><FileText size={17} aria-hidden="true" />Schnell Notizen</h2>
                {canEdit && <ProjectNoteDeleteButton title="Schnell Notizen"
                  disabled={deletingNotes || (!notesDraft && !site.info)} onDelete={() => void deleteGeneralNotes()} />}
              </div>
              <p className="site-project-note-help">Für Monteure sichtbar und in der Planmatrix rot hervorgehoben.</p>
              <ProjectNoteTextarea
                aria-label="Schnell Notizen"
                className="site-notes-textarea"
                disabled={!canEdit || deletingNotes}
                placeholder={canEdit ? "Baustellennotizen eintragen..." : "Keine Notizen hinterlegt."}
                value={notesDraft}
                onChange={(event) => {
                  setNotesDraft(event.target.value);
                  setNotesSaveStatus("idle");
                }}
                onBlur={handleNotesBlur}
              />
              <span className={`site-notes-save-status is-${notesSaveStatus}`} role="status">
                {deletingNotes ? "Wird gelöscht…" : canEdit && notesSaveStatus !== "idle" ? formatSiteNotesSaveStatus(notesSaveStatus) : ""}
              </span>
              {deleteNotesError && <p className="form-error" role="alert">{deleteNotesError}</p>}
            </section>
          </SiteProjectNotes>
        </>
      )}
    </div>
  );
}

function withSavedPdf(documents: ProjectFolderDocumentList, saved: ProjectFolderDocumentItem) {
  const found = documents.items.find(entry => entry.id === saved.id);
  return {
    ...documents,
    items: found ? documents.items.map(entry => entry === found ? { ...saved, caption: found.caption } : entry)
      : [...documents.items, saved],
  };
}

function ProjectFoldersPanel({
  site,
  folders,
  isLoading,
  error,
  selectedFolder,
  documents,
  documentsLoading,
  documentsError,
  uploadingFolderKey,
  uploadMessage,
  uploadError,
  dragOverFolderKey,
  onSelectFolder,
  onFolderUpdated,
  onUploadFiles,
  onDragOverFolder,
  onRetry,
  onRetryDocuments,
  onPdfSaved,
}: {
  site: Site;
  folders: ProjectFolder[];
  isLoading: boolean;
  error: string | null;
  selectedFolder: ProjectFolder | null;
  documents: ProjectFolderDocumentList | null;
  documentsLoading: boolean;
  documentsError: string | null;
  uploadingFolderKey: string | null;
  uploadMessage: string | null;
  uploadError: string | null;
  dragOverFolderKey: string | null;
  onSelectFolder: (folder: ProjectFolder | null) => void;
  onFolderUpdated: (folder: ProjectFolder) => void;
  onUploadFiles: (folder: ProjectFolder, files: FileList | File[], parentItemId?: string) => Promise<void>;
  onDragOverFolder: (folderKey: string | null) => void;
  onRetry: () => void;
  onRetryDocuments: () => void;
  onPdfSaved: (item: ProjectFolderDocumentItem) => void;
}) {
  const fileCounts = useProjectFolderFileCounts(site.id, folders);
  const { user } = useAuth();
  const documentDrag = useProjectDocumentDrag(site.id, canEditMainPage(user, "sites"), onRetryDocuments);
  const [accessMenu, setAccessMenu] = useState<FolderAccessMenuTarget | null>(null);
  const canManageAccess = canEditMainPage(user, "sites");

  if (isLoading) {
    return <div className="matrix-state">Ordnerstruktur wird geladen...</div>;
  }

  if (error) {
    return (
      <div className="project-record-empty-state is-error">
        <strong>{error}</strong>
        <button type="button" className="secondary-action" onClick={onRetry}>Erneut laden</button>
      </div>
    );
  }

  return (
    <div className="project-record-tab-panel">
      {documentDrag.isMoving ? <div className="project-record-empty-state" role="status">Datei wird verschoben …</div> : null}
      {documentDrag.message ? <div className="project-record-empty-state is-success" role="status">{documentDrag.message}</div> : null}
      {documentDrag.error ? <div className="project-record-empty-state is-error" role="alert">{documentDrag.error}</div> : null}
      {site.project_folder_status === "error" && site.project_folder_error ? (
        <div className="project-record-empty-state is-error">{site.project_folder_error}</div>
      ) : null}

      {folders.length === 0 ? (
        <div className="project-record-empty-state">Keine Ordner vorhanden.</div>
      ) : (
        <div className="project-folder-workspace">
          <nav className="project-folder-sidebar" aria-label="Standardordner">
            <div className="project-folder-grid is-folder-list">
              {folders.map((folder) => {
                const isSelected = selectedFolder?.id === folder.id;
                const fileCount = fileCounts[folder.folder_key];
                const target = { folderKey: folder.folder_key, parentId: null };
                const dropProps = documentDrag.targetProps(target);
                return (
                  <button
                    key={folder.id}
                    type="button"
                    className={`project-folder-card${folder.visible_for_monteurs ? " is-monteur-visible" : ""}${isSelected ? " is-selected" : ""}${documentDrag.isHighlighted(target) ? " is-move-target" : ""}${dragOverFolderKey === folder.folder_key ? " is-drag-over" : ""}`}
                    onClick={() => onSelectFolder(folder)}
                    aria-haspopup={canManageAccess ? "menu" : undefined}
                    onContextMenu={(event) => {
                      if (!canManageAccess) return;
                      event.preventDefault();
                      setAccessMenu({ folder, x: event.clientX, y: event.clientY, trigger: event.currentTarget });
                    }}
                    onKeyDown={(event) => {
                      if (!canManageAccess || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
                      event.preventDefault();
                      const rect = event.currentTarget.getBoundingClientRect();
                      setAccessMenu({ folder, x: rect.left + 20, y: rect.bottom, trigger: event.currentTarget });
                    }}
                    onDragOver={(event) => {
                      if (documentDrag.isInternal(event)) { dropProps.onDragOver?.(event); return; }
                      if (!containsDraggedFiles(event.dataTransfer.types)) return;
                      event.preventDefault();
                      onDragOverFolder(folder.folder_key);
                    }}
                    onDragLeave={(event) => { dropProps.onDragLeave?.(event); onDragOverFolder(null); }}
                    onDrop={(event) => {
                      if (documentDrag.isInternal(event)) { dropProps.onDrop?.(event); return; }
                      if (!containsDraggedFiles(event.dataTransfer.types)) return;
                      event.preventDefault();
                      event.stopPropagation();
                      onDragOverFolder(null);
                      void onUploadFiles(folder, event.dataTransfer.files);
                    }}
                    title={`${folder.sort_order}. ${folder.name} Dateien anzeigen${folder.visible_for_monteurs ? " · Für Monteure sichtbar" : ""}`}
                  >
                    <span>{folder.sort_order}.</span>
                    <strong>{documentDrag.isHighlighted(target) ? "Hierher verschieben" : dragOverFolderKey === folder.folder_key ? "Hier ablegen zum Hochladen" : folder.name}</strong>
                    <span className="project-folder-count-slot">
                      {typeof fileCount === "number" && fileCount > 0 ? (
                        <span
                          className="project-folder-file-count"
                          aria-label={`${fileCount} ${fileCount === 1 ? "Datei" : "Dateien"} einschließlich Unterordner`}
                          title={`${fileCount} ${fileCount === 1 ? "Datei" : "Dateien"} einschließlich Unterordner`}
                        >
                          {fileCount}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="project-folder-content">
            {selectedFolder ? (
              <ProjectFolderDocumentBrowser
                documentDrag={documentDrag}
                key={`${site.id}:${selectedFolder.id}`}
                siteId={site.id}
                projectLabel={site.name}
                folder={selectedFolder}
                hasSharePointFolder={Boolean(site.project_folder_web_url)}
                documents={documents}
                isLoading={documentsLoading}
                error={documentsError}
                isUploading={uploadingFolderKey === selectedFolder.folder_key}
                uploadMessage={uploadMessage}
                uploadError={uploadError}
                onUpload={(files, parentItemId) => onUploadFiles(selectedFolder, files, parentItemId)}
                onRetry={onRetryDocuments}
                onPdfSaved={onPdfSaved}
              />
            ) : (
              <div className="project-record-empty-state">Ordner auswählen, um Dateien anzuzeigen.</div>
            )}
          </div>
        </div>
      )}
      {accessMenu && canManageAccess ? (
        <ProjectFolderAccessMenu key={accessMenu.folder.id} target={accessMenu}
          onUpdated={onFolderUpdated} onClose={() => setAccessMenu(null)} />
      ) : null}
    </div>
  );
}

function ProjectFolderDocumentBrowser({
  onPdfSaved,
  documentDrag,
  siteId,
  projectLabel,
  folder,
  hasSharePointFolder,
  documents,
  isLoading,
  error,
  isUploading,
  uploadMessage,
  uploadError,
  onUpload,
  onRetry,
}: {
  documentDrag: ProjectDocumentDrag;
  onPdfSaved: (item: ProjectFolderDocumentItem) => void;
  siteId: number;
  projectLabel: string;
  folder: ProjectFolder;
  hasSharePointFolder: boolean;
  documents: ProjectFolderDocumentList | null;
  isLoading: boolean;
  error: string | null;
  isUploading: boolean;
  uploadMessage: string | null;
  uploadError: string | null;
  onUpload: (files: FileList | File[], parentItemId?: string) => Promise<void>;
  onRetry: () => void;
}) {
  const { user } = useAuth();
  const canDeleteDocuments = canEditMainPage(user, "sites");
  const canCreateMaterialOrder = canDeleteDocuments && folder.folder_key === "lagerbestellungen";
  const materialOrderResourceScope = `${siteId}:${folder.id}:${user?.id ?? "anonymous"}`;
  const materialOrderResourceRef = useRef<{
    scope: string;
    cache: MaterialOrderPreviewResourceCache;
  } | null>(null);
  if (!materialOrderResourceRef.current || materialOrderResourceRef.current.scope !== materialOrderResourceScope) {
    materialOrderResourceRef.current = {
      scope: materialOrderResourceScope,
      cache: new MaterialOrderPreviewResourceCache(async () => {
        const [form, template] = await Promise.all([
          api.materialOrderForm(siteId),
          api.materialOrderTemplate(siteId),
        ]);
        return { form, template };
      }),
    };
  }
  const materialOrderResourceCache = materialOrderResourceRef.current.cache;
  const [materialOrderOpen, setMaterialOrderOpen] = useState(false);
  const [materialOrderMessage, setMaterialOrderMessage] = useState<string | null>(null);
  const [kiloPositionOpen, setKiloPositionOpen] = useState(false);
  const [kiloPositionMessage, setKiloPositionMessage] = useState<string | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null);
  const [deletedItemIds, setDeletedItemIds] = useState<Set<string>>(() => new Set());
  const [renamedItems, setRenamedItems] = useState<Record<string, ProjectFolderDocumentItem>>({});
  const deletePendingRef = useRef(false);
  const browserMountedRef = useRef(false);
  useEffect(() => {
    browserMountedRef.current = true;
    return () => { browserMountedRef.current = false; };
  }, []);

  const warmMaterialOrderResources = useCallback(() => {
    if (!canCreateMaterialOrder || !hasSharePointFolder) return;
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    const fallbackZoom = window.innerWidth < 720
      ? MATERIAL_ORDER_MOBILE_ZOOM
      : MATERIAL_ORDER_DESKTOP_ZOOM;
    const zoom = readMaterialOrderZoom(storage, user?.id, fallbackZoom);
    void materialOrderResourceCache.warm(zoom, window.devicePixelRatio || 1).catch(() => undefined);
  }, [canCreateMaterialOrder, hasSharePointFolder, materialOrderResourceCache, user?.id]);

  useEffect(() => {
    if (!canCreateMaterialOrder || !hasSharePointFolder) return;
    let cancelled = false;
    const warm = () => {
      if (!cancelled) warmMaterialOrderResources();
    };
    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(warm, { timeout: 1_200 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
      };
    }
    const timer = window.setTimeout(warm, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [canCreateMaterialOrder, hasSharePointFolder, warmMaterialOrderResources]);

  async function handleDelete(item: ProjectFolderDocumentItem): Promise<void> {
    if (!canDeleteDocuments || item.is_folder || !item.id || deletePendingRef.current) return;
    if (!window.confirm(`„${item.name}“ wirklich löschen?\n\nDie Datei wird auch aus SharePoint entfernt und in den SharePoint-Papierkorb verschoben.`)) return;
    deletePendingRef.current = true;
    setDeletingItemId(item.id);
    setDeleteError(null);
    setDeleteMessage(null);
    try {
      await api.deleteProjectFolderDocument(siteId, folder.folder_key, item.id);
      if (!browserMountedRef.current) return;
      setDeletedItemIds((current) => new Set([...current, item.id]));
      setDeleteMessage(`„${item.name}“ wurde gelöscht.`);
    } catch (requestError) {
      if (browserMountedRef.current) {
        setDeleteError(readApiError(requestError, "Datei konnte nicht gelöscht werden. Bitte erneut versuchen."));
      }
    } finally {
      deletePendingRef.current = false;
      if (browserMountedRef.current) setDeletingItemId(null);
    }
  }

  async function handleRename(item: ProjectFolderDocumentItem, name: string): Promise<void> {
    if (!canDeleteDocuments || item.is_folder || !item.id) return;
    try {
      const renamed = await api.renameProjectFolderDocument(siteId, folder.folder_key, item.id, name);
      if (browserMountedRef.current) {
        setRenamedItems((current) => ({ ...current, [item.id]: { ...renamed, caption: item.caption } }));
      }
    } catch (requestError) {
      throw new Error(readApiError(requestError, "Datei konnte nicht umbenannt werden."));
    }
  }

  const [query, setQuery] = useState("");
  const [folderStack, setFolderStack] = useState<ProjectFolderNavigationLevel[]>([]);
  useEffect(() => {
    const move = documentDrag.lastMove;
    if (!move) return;
    setFolderStack(stack => stack.map(level => ({ ...level, documents: { ...level.documents,
      items: applyDocumentMoves(level.documents.items, { folderKey: folder.folder_key, parentId: level.itemId }, [move]),
    } })));
  }, [documentDrag.lastMove, folder.folder_key]);
  const [folderNavigationLoading, setFolderNavigationLoading] = useState(false);
  const folderNavigationPendingRef = useRef(false);
  const [folderNavigationError, setFolderNavigationError] = useState<string | null>(null);
  const [openingItemId, setOpeningItemId] = useState<string | null>(null);
  const [pdfFile, setPdfFile] = useState<PdfDocument | null>(null);
  const [downloadingItemId, setDownloadingItemId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [documentSort, setDocumentSort] = useState<ProjectDocumentSort>(() => ({
    ...DEFAULT_PROJECT_DOCUMENT_SORT,
  }));
  const [isFileDropActive, setIsFileDropActive] = useState(false);
  const fileDragDepthRef = useRef(0);
  const fileDropUploadPendingRef = useRef(false);

  function resetFileDropState(): void {
    fileDragDepthRef.current = 0;
    setIsFileDropActive(false);
  }

  useEffect(() => {
    setDocumentSort({ ...DEFAULT_PROJECT_DOCUMENT_SORT });
  }, [siteId]);

  useEffect(() => {
    setQuery("");
    setFolderStack([]);
    setFolderNavigationError(null);
    setOpenError(null);
    setDownloadError(null);
    resetFileDropState();
  }, [folder.id]);

  async function handleOpenFolder(item: ProjectFolderDocumentItem): Promise<void> {
    if (!item.is_folder || folderNavigationPendingRef.current || isUploading || fileDropUploadPendingRef.current) {
      return;
    }
    folderNavigationPendingRef.current = true;
    setFolderNavigationError(null);
    setFolderNavigationLoading(true);
    try {
      const childDocuments = await api.projectFolderItemChildren(siteId, folder.folder_key, item.id);
      if (!browserMountedRef.current) return;
      setFolderStack((currentStack) => [
        ...currentStack,
        {
          itemId: item.id,
          name: item.name,
          standardFolderKey: item.standard_folder_key ?? null,
          documents: childDocuments,
        },
      ]);
      setKiloPositionMessage(null);
      resetFileDropState();
      setQuery("");
    } catch (requestError) {
      if (browserMountedRef.current) {
        setFolderNavigationError(readApiError(requestError, "Unterordner konnte nicht geladen werden."));
      }
    } finally {
      folderNavigationPendingRef.current = false;
      if (browserMountedRef.current) setFolderNavigationLoading(false);
    }
  }

  function handleBackToParentFolder(): void {
    if (folderNavigationPendingRef.current || isUploading || fileDropUploadPendingRef.current) return;
    setFolderStack((currentStack) => currentStack.slice(0, -1));
    setKiloPositionMessage(null);
    setFolderNavigationError(null);
    resetFileDropState();
    setQuery("");
  }

  async function handleOpen(item: ProjectFolderDocumentItem): Promise<void> {
    if (canCreateMaterialOrder && item.name.toLowerCase() === "materialschein_formular_master.pdf") {
      setMaterialOrderMessage(null);
      setMaterialOrderOpen(true);
      return;
    }
    setOpenError(null);
    if (user && canEditMainPage(user, "sites") && window.matchMedia("(min-width: 900px)").matches
      && !item.is_folder && (getProjectDocumentKind(item) === "pdf" || /\.pdf$/i.test(item.name))) {
      const pdf: PdfDocument = {
        userId: user.id, siteId, projectLabel, ...currentLocation,
        item: { id: item.id, name: item.name },
        folderPath: [{ id: folder.folder_key, name: `${folder.sort_order}. ${folder.name}` },
          ...folderStack.map(level => ({ id: level.itemId, name: level.name }))],
      };
      setOpeningItemId(item.id);
      const forwarded = await forwardPdfToWindow(pdf);
      if (browserMountedRef.current) {
        setOpeningItemId(current => current === item.id ? null : current);
        if (!forwarded) setPdfFile(pdf);
      }
      return;
    }
    setOpeningItemId(item.id);
    const openedWindow = window.open("about:blank", "_blank");
    if (openedWindow) {
      openedWindow.opener = null;
    }
    try {
      const blob = await api.projectFolderDocumentContent(siteId, folder.folder_key, item.id, "inline");
      const usesNamedBillingPreview = (
        folder.folder_key === "aufmass" || folder.folder_key === "zusatzauftraege"
      ) && getProjectDocumentKind(item) === "pdf";
      if (usesNamedBillingPreview) {
        if (openedWindow && !openedWindow.closed) {
          showNamedPdfPreview(openedWindow, blob, item.name);
        } else if (!openedWindow) {
          triggerBrowserDownload(blob, item.name);
        }
      } else {
        openBlobInNewTab(blob, openedWindow, item.name);
      }
    } catch (requestError) {
      openedWindow?.close();
      setOpenError(readApiError(requestError, "Datei konnte nicht geöffnet werden."));
    } finally {
      setOpeningItemId(null);
    }
  }

  async function handleDownload(item: ProjectFolderDocumentItem): Promise<void> {
    setDownloadError(null);
    setDownloadingItemId(item.id);
    try {
      const blob = await api.downloadProjectFolderDocument(siteId, folder.folder_key, item.id);
      triggerBrowserDownload(blob, item.name);
    } catch (requestError) {
      setDownloadError(readApiError(requestError, "Datei konnte nicht heruntergeladen werden."));
    } finally {
      setDownloadingItemId(null);
    }
  }

  const currentLevel = folderStack.length > 0 ? folderStack[folderStack.length - 1] : undefined;
  const sourceDocuments = currentLevel?.documents ?? documents;
  const currentLocation = { folderKey: folder.folder_key, parentId: currentLevel?.itemId ?? null };
  const applyPdfSave = useCallback((saved: ProjectFolderDocumentItem, originalId: string, parentId: string | null) => {
    if (saved.id !== originalId) window.dispatchEvent(new Event("project-files-changed"));
    setRenamedItems(items => items[saved.id] ? { ...items, [saved.id]: { ...saved, caption: items[saved.id].caption } } : items);
    if (!parentId) {
      onPdfSaved(saved);
      return;
    }
    setFolderStack(stack => stack.map(level => level.itemId !== parentId ? level : {
      ...level, documents: withSavedPdf(level.documents, saved),
    }));
  }, [onPdfSaved]);
  useEffect(() => {
    if (!user || !canEditMainPage(user, "sites")) return;
    const channel = pdfFolderChannel({ userId: user.id, siteId, folderKey: folder.folder_key });
    if (!channel) return;
    channel.onmessage = ({ data }) => applyPdfSave(data.saved, data.originalId, data.parentId);
    return () => channel.close();
  }, [user, siteId, folder.folder_key, applyPdfSave]);
  const currentDocuments = useMemo(() => sourceDocuments ? {
    ...sourceDocuments,
    items: sourceDocuments.items.filter((item) => !deletedItemIds.has(item.id))
      .map((item) => renamedItems[item.id] ?? item),
  } : null, [sourceDocuments, deletedItemIds, renamedItems]);
  const isInSubfolder = Boolean(currentLevel);
  const currentFolderTitle = currentLevel?.name ?? `${folder.sort_order}. ${folder.name}`;
  const canCreateKiloPosition = canDeleteDocuments
    && folder.folder_key === "aufmass"
    && currentLevel?.standardFolderKey === "kilopositionen";
  const hasDocumentCreateAction = canCreateMaterialOrder || canCreateKiloPosition;
  const normalizedQuery = query.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!currentDocuments) {
      return [];
    }
    const filteredItems = normalizedQuery
      ? currentDocuments.items.filter((item) => (
          [item.name, item.file_extension, item.mime_type]
            .filter(Boolean)
            .some((value) => value?.toLowerCase().includes(normalizedQuery))
        ))
      : currentDocuments.items;
    return sortProjectDocumentItems(filteredItems, documentSort);
  }, [currentDocuments, documentSort, normalizedQuery]);
  const hasLoadedItems = Boolean(currentDocuments && currentDocuments.items.length > 0);
  const isCurrentLoading = isInSubfolder ? folderNavigationLoading : isLoading;
  const canUploadToCurrentFolder = hasSharePointFolder && !folderNavigationLoading;

  async function handleUploadToCurrentFolder(files: FileList | File[]): Promise<void> {
    if (!canUploadToCurrentFolder || isUploading || fileDropUploadPendingRef.current || files.length === 0) return;
    const parentItemId = currentLevel?.itemId;
    fileDropUploadPendingRef.current = true;
    setFolderNavigationError(null);
    try {
      await onUpload(Array.from(files), parentItemId);
      if (!browserMountedRef.current || !parentItemId) return;
      const refreshed = await api.projectFolderItemChildren(siteId, folder.folder_key, parentItemId);
      if (!browserMountedRef.current) return;
      setFolderStack((stack) => stack.map((level) => level.itemId === parentItemId
        ? { ...level, documents: refreshed }
        : level));
    } catch (requestError) {
      if (browserMountedRef.current) {
        setFolderNavigationError(readApiError(requestError, "Ordner konnte nach dem Hochladen nicht aktualisiert werden. Bitte erneut öffnen."));
      }
    } finally {
      fileDropUploadPendingRef.current = false;
    }
  }

  async function refreshKiloPositionListing(folderItemId: string): Promise<void> {
    setFolderNavigationError(null);
    setFolderNavigationLoading(true);
    try {
      const refreshed = await api.projectFolderItemChildren(siteId, folder.folder_key, folderItemId);
      if (!browserMountedRef.current) return;
      setFolderStack((stack) => stack.map((level) => level.itemId === folderItemId
        ? { ...level, documents: refreshed }
        : level));
    } catch (requestError) {
      if (browserMountedRef.current) {
        setFolderNavigationError(readApiError(
          requestError,
          "Kilopositionen wurden gespeichert, die Dateiliste konnte aber nicht aktualisiert werden. Bitte erneut öffnen.",
        ));
      }
    } finally {
      if (browserMountedRef.current) setFolderNavigationLoading(false);
    }
  }

  async function handleCreateFolder(name: string): Promise<void> {
    if (!canDeleteDocuments) throw new Error("Keine Bearbeitungsberechtigung.");
    const parentItemId = currentLevel?.itemId ?? null;
    const created = await api.createProjectSubfolder(siteId, folder.folder_key, name, parentItemId);
    if (!browserMountedRef.current) return;
    setQuery("");
    if (parentItemId) {
      setFolderStack((stack) => stack.map((level) => level.itemId === parentItemId ? {
        ...level, documents: { ...level.documents, items: [...level.documents.items, created] },
      } : level));
    } else {
      onRetry();
    }
  }

  function handleDocumentSort(key: ProjectDocumentSortKey): void {
    setDocumentSort((currentSort) => getNextProjectDocumentSort(currentSort, key));
  }

  function handleFileDragEnter(event: ReactDragEvent<HTMLElement>): void {
    if (Array.from(event.dataTransfer.types).includes(PROJECT_DOCUMENT_DRAG_TYPE)) return;
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!canUploadToCurrentFolder || isUploading || fileDropUploadPendingRef.current) {
      event.dataTransfer.dropEffect = "none";
      return;
    }
    fileDragDepthRef.current += 1;
    setIsFileDropActive(true);
  }

  function handleFileDragOver(event: ReactDragEvent<HTMLElement>): void {
    if (Array.from(event.dataTransfer.types).includes(PROJECT_DOCUMENT_DRAG_TYPE)) return;
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = canUploadToCurrentFolder && !isUploading && !fileDropUploadPendingRef.current
      ? "copy"
      : "none";
  }

  function handleFileDragLeave(event: ReactDragEvent<HTMLElement>): void {
    if (fileDragDepthRef.current === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    if (fileDragDepthRef.current === 0) {
      setIsFileDropActive(false);
    }
  }

  function handleFileDrop(event: ReactDragEvent<HTMLElement>): void {
    if (Array.from(event.dataTransfer.types).includes(PROJECT_DOCUMENT_DRAG_TYPE)) return;
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    resetFileDropState();
    if (!canUploadToCurrentFolder || isUploading || fileDropUploadPendingRef.current || event.dataTransfer.files.length === 0) {
      return;
    }
    void handleUploadToCurrentFolder(event.dataTransfer.files);
  }

  return (
    <aside
      className={`project-document-browser${isFileDropActive ? " is-file-drag-over" : ""}`}
      aria-live="polite"
      onDragEnter={handleFileDragEnter}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDragEnd={resetFileDropState}
      onDrop={handleFileDrop}
    >
      {isFileDropActive ? (
        <div className="project-document-drop-overlay" role="status">
          <UploadCloud aria-hidden="true" size={30} />
          <strong>Dateien hier ablegen</strong>
        </div>
      ) : null}
      <div className={`project-document-browser-header${hasDocumentCreateAction ? " has-material-order-action" : ""}`}>
        <div className="project-document-browser-title">
          <span>Ordner {folder.sort_order}</span>
          <h3>{currentFolderTitle}</h3>
        </div>
        <div className="project-document-browser-actions">
          {hasSharePointFolder ? (
            <label className="project-document-search">
              <Search aria-hidden="true" size={15} />
              <input
                type="search"
                value={query}
                placeholder="Suchen ..."
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          ) : null}
          {hasSharePointFolder && canCreateMaterialOrder ? (
            <button
              type="button"
              className="primary-action project-material-order-create"
              onFocus={warmMaterialOrderResources}
              onPointerEnter={warmMaterialOrderResources}
              onClick={() => { setMaterialOrderMessage(null); setMaterialOrderOpen(true); }}
            >
              <Plus aria-hidden="true" size={15} />
              <span>Neue Lagerbestellung</span>
            </button>
          ) : null}
          {hasSharePointFolder && canCreateKiloPosition ? (
            <button
              type="button"
              className="primary-action project-material-order-create"
              onClick={() => { setKiloPositionMessage(null); setKiloPositionOpen(true); }}
            >
              <Plus aria-hidden="true" size={15} />
              <span>Kilopositionen erfassen</span>
            </button>
          ) : null}
          {isInSubfolder ? (
            <button type="button"
              {...documentDrag.targetProps({ folderKey: folder.folder_key, parentId: folderStack.at(-2)?.itemId ?? null })}
              className={`secondary-action${documentDrag.isHighlighted({ folderKey: folder.folder_key, parentId: folderStack.at(-2)?.itemId ?? null }) ? " is-move-target" : ""}`}
              title="Übergeordneten Ordner öffnen oder Datei hierher verschieben"
              disabled={folderNavigationLoading || isUploading} onClick={handleBackToParentFolder}>
              <ArrowLeft aria-hidden="true" size={15} />
              <span>Zurück</span>
            </button>
          ) : null}
          {hasSharePointFolder ? (
            <label className={`secondary-action project-upload-action${isUploading ? " is-disabled" : ""}`}>
              <UploadCloud aria-hidden="true" size={15} />
              <span>{isUploading ? "Lädt..." : "Hochladen"}</span>
              <input
                className="project-upload-input"
                type="file"
                multiple
                disabled={isUploading || !canUploadToCurrentFolder}
                onChange={(event) => {
                  if (event.target.files) {
                    void handleUploadToCurrentFolder(event.target.files);
                    event.target.value = "";
                  }
                }}
              />
            </label>
          ) : null}
          {hasSharePointFolder && canDeleteDocuments ? (
            <button type="button" className="secondary-action project-document-open-action"
              disabled={isCurrentLoading || folderNavigationLoading}
              onClick={() => setCreateFolderOpen(true)}>
              <Folder aria-hidden="true" size={15} />
              <span>Ordner erstellen</span>
            </button>
          ) : null}
        </div>
      </div>

      {materialOrderMessage ? <div className="project-record-empty-state is-success" role="status">{materialOrderMessage}</div> : null}
      {materialOrderOpen ? (
        <MaterialOrderDialog
          siteId={siteId}
          resourceCache={materialOrderResourceCache}
          onClose={() => setMaterialOrderOpen(false)}
          onCompleted={(document) => {
            setMaterialOrderOpen(false);
            setMaterialOrderMessage(`„${document.name}“ wurde in Lagerbestellungen abgelegt.`);
            setFolderStack([]);
            setQuery("");
            onRetry();
          }}
        />
      ) : null}
      {kiloPositionMessage ? <div className="project-record-empty-state is-success" role="status">{kiloPositionMessage}</div> : null}
      {kiloPositionOpen && currentLevel ? (
        <KiloPositionDialog
          siteId={siteId}
          projectLabel={projectLabel}
          folderItemId={currentLevel.itemId}
          onClose={() => setKiloPositionOpen(false)}
          onCompleted={(document) => {
            setKiloPositionOpen(false);
            setKiloPositionMessage(`„${document.name}“ wurde in 2. Kilopositionen abgelegt.`);
            setQuery("");
            void refreshKiloPositionListing(currentLevel.itemId);
          }}
        />
      ) : null}
      {uploadMessage ? <div className="project-record-empty-state is-success">{uploadMessage}</div> : null}
      {uploadError ? <div className="project-record-empty-state is-error"><strong>{uploadError}</strong></div> : null}
      {folderNavigationError ? <div className="project-record-empty-state is-error"><strong>{folderNavigationError}</strong></div> : null}
      {openError ? <div className="project-record-empty-state is-error"><strong>{openError}</strong></div> : null}
      {downloadError ? <div className="project-record-empty-state is-error"><strong>{downloadError}</strong></div> : null}
      {deleteError ? <div className="project-record-empty-state is-error" role="alert"><strong>{deleteError}</strong></div> : null}
      {deleteMessage ? <div className="project-record-empty-state is-success" role="status">{deleteMessage}</div> : null}
      {pdfFile && user?.id === pdfFile.userId && createPortal(
        <Suspense fallback={<div role="status" className="project-record-empty-state">PDF wird geöffnet …</div>}>
          <ProjectPdfViewer key={`${pdfFile.userId}:${pdfFile.item.id}`} {...pdfFile}
            onClose={() => setPdfFile(null)}
            onSaved={(saved, active) => {
              if (active.siteId === siteId && active.folderKey === folder.folder_key) {
                applyPdfSave(saved, active.item.id, active.parentId);
              } else if (active.siteId === siteId && active.item.id !== saved.id) {
                window.dispatchEvent(new Event("project-files-changed"));
              }
            }} />
        </Suspense>, document.body)}
      {createFolderOpen ? (
        <ProjectFolderCreateDialog parentName={currentFolderTitle} onCreate={handleCreateFolder} onClose={() => setCreateFolderOpen(false)} />
      ) : null}

      {!hasSharePointFolder ? (
        <div className="project-record-empty-state">Noch kein SharePoint-Projektordner für diese Baustelle vorhanden.</div>
      ) : null}
      {hasSharePointFolder && isCurrentLoading ? (
        <div className="project-record-empty-state">Dateien werden geladen...</div>
      ) : null}
      {hasSharePointFolder && !isInSubfolder && error ? (
        <div className="project-record-empty-state is-error">
          <strong>{error}</strong>
          <button type="button" className="secondary-action" onClick={onRetry}>Erneut laden</button>
        </div>
      ) : null}
      {hasSharePointFolder && !isCurrentLoading && !error && currentDocuments?.items.length === 0 ? (
        <div className="project-record-empty-state">
          {isInSubfolder ? "Noch keine Dateien in diesem Unterordner." : "Noch keine Dateien in diesem Ordner. Datei hochladen oder per Drag & Drop auf den Ordner ziehen."}
        </div>
      ) : null}
      {hasSharePointFolder && !isCurrentLoading && !error && hasLoadedItems && visibleItems.length === 0 ? (
        <div className="project-record-empty-state">Keine Dateien gefunden.</div>
      ) : null}
      {hasSharePointFolder && !isCurrentLoading && !error && visibleItems.length > 0 ? (
        folder.folder_key === "fotos" ? (
          <ProjectFolderPhotoGrid siteId={siteId} folderKey={folder.folder_key} items={visibleItems}
            itemDragProps={(item) => item.is_folder ? documentDrag.targetProps({ folderKey: folder.folder_key, parentId: item.id }) : documentDrag.sourceProps(item, currentLocation)}
            isDropTarget={(item) => item.is_folder && documentDrag.isHighlighted({ folderKey: folder.folder_key, parentId: item.id })}
            sort={documentSort} onSort={handleDocumentSort} canEdit={canDeleteDocuments}
            openingItemId={openingItemId} downloadingItemId={downloadingItemId} deletingItemId={deletingItemId}
            folderNavigationLoading={folderNavigationLoading} onOpen={handleOpen} onOpenFolder={handleOpenFolder}
            onDownload={handleDownload} onDelete={handleDelete} onRename={handleRename} />
        ) : (
        <div className="project-document-table-wrap">
          <table className="project-document-table">
            <thead>
              <tr>
                <ProjectDocumentSortHeader
                  label="Dateiname"
                  sortKey="name"
                  activeSort={documentSort}
                  onSort={handleDocumentSort}
                />
                <ProjectDocumentSortHeader
                  label="Typ"
                  sortKey="type"
                  activeSort={documentSort}
                  onSort={handleDocumentSort}
                />
                <ProjectDocumentSortHeader
                  label="Hochgeladen"
                  sortKey="uploaded"
                  activeSort={documentSort}
                  onSort={handleDocumentSort}
                />
                <th aria-label="Aktionen"></th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item) => (
                <tr key={item.id || item.name}
                  {...(item.is_folder ? documentDrag.targetProps({ folderKey: folder.folder_key, parentId: item.id }) : documentDrag.sourceProps(item, currentLocation))}
                  className={`project-document-row${item.is_folder ? " is-folder" : ""}${item.is_folder && documentDrag.isHighlighted({ folderKey: folder.folder_key, parentId: item.id }) ? " is-move-target" : ""}`}
                  onClick={item.is_folder ? (event) => {
                    if (event.target instanceof Element && event.target.closest("button, a, input")) return;
                    void handleOpenFolder(item);
                  } : undefined}>
                  <td>
                    <div className={`project-document-name-cell${canDeleteDocuments ? " has-delete-actions" : ""}`}>
                      {canDeleteDocuments ? (
                        <span className={`project-document-delete-slot${item.is_folder || !item.id ? " is-placeholder" : ""}`} aria-hidden={item.is_folder || !item.id ? true : undefined}>
                          {!item.is_folder && item.id ? (
                            <button
                              type="button"
                              className="project-document-delete-action"
                              aria-label={`Datei „${item.name}“ löschen`}
                              title={`Datei „${item.name}“ löschen`}
                              disabled={deletingItemId !== null}
                              aria-busy={deletingItemId === item.id}
                              onClick={() => void handleDelete(item)}
                            >
                              <X aria-hidden="true" size={14} />
                            </button>
                          ) : null}
                        </span>
                      ) : null}
                      <DocumentTypeIcon item={item} />
                      <ProjectDocumentFilename name={item.name}
                        editable={canDeleteDocuments && !item.is_folder && Boolean(item.id) && deletingItemId !== item.id}
                        onRename={(name) => handleRename(item, name)} />
                    </div>
                  </td>
                  <td>{formatProjectDocumentType(item)}</td>
                  <td>{formatProjectDocumentUploaded(item)}</td>
                  <td>
                    <div className="project-document-item-actions">
                      {item.is_folder ? (
                        <button
                          type="button"
                          className="secondary-action project-document-open-action"
                          disabled={folderNavigationLoading}
                          onClick={() => void handleOpenFolder(item)}
                        >
                          <Folder aria-hidden="true" size={14} />
                          <span>Öffnen</span>
                        </button>
                      ) : null}
                      {!item.is_folder ? (
                        <button
                          type="button"
                          className="secondary-action project-document-open-action"
                          disabled={openingItemId === item.id}
                          onClick={() => void handleOpen(item)}
                        >
                          <ExternalLink aria-hidden="true" size={14} />
                          <span>{openingItemId === item.id ? "Öffnet..." : "Öffnen"}</span>
                        </button>
                      ) : null}
                      {!item.is_folder ? (
                        <button
                          type="button"
                          className="secondary-action project-document-open-action"
                          disabled={downloadingItemId === item.id}
                          onClick={() => void handleDownload(item)}
                        >
                          <Download aria-hidden="true" size={14} />
                          <span>{downloadingItemId === item.id ? "Lädt..." : "Download"}</span>
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )
      ) : null}
    </aside>
  );
}

function ProjectDocumentSortHeader({
  label,
  sortKey,
  activeSort,
  onSort,
}: {
  label: string;
  sortKey: ProjectDocumentSortKey;
  activeSort: ProjectDocumentSort;
  onSort: (key: ProjectDocumentSortKey) => void;
}) {
  const isActive = activeSort.key === sortKey;
  const ariaSort = isActive
    ? activeSort.direction === "asc" ? "ascending" : "descending"
    : "none";
  const nextDirection = isActive
    ? activeSort.direction === "asc" ? "absteigend" : "aufsteigend"
    : sortKey === "uploaded" ? "absteigend" : "aufsteigend";

  return (
    <th scope="col" aria-sort={ariaSort}>
      <button
        type="button"
        className={`project-document-sort-trigger${isActive ? " is-active" : ""}`}
        aria-label={`${label} ${nextDirection} sortieren`}
        onClick={() => onSort(sortKey)}
      >
        <span>{label}</span>
        {isActive ? (
          <span className="project-document-sort-indicator" aria-hidden="true">
            {activeSort.direction === "asc" ? "↑" : "↓"}
          </span>
        ) : null}
      </button>
    </th>
  );
}

function formatProjectDocumentType(item: ProjectFolderDocumentItem): string {
  return getProjectDocumentTypeLabel(item) ?? "Datei";
}

function formatProjectDocumentUploaded(item: ProjectFolderDocumentItem): string {
  return item.created_date_time ? formatDateTime(item.created_date_time) : "-";
}

function DocumentTypeIcon({ item }: { item: ProjectFolderDocumentItem }) {
  if (item.is_folder) {
    return <Folder aria-hidden="true" size={20} />;
  }
  const kind = getProjectDocumentKind(item);
  if (kind === "pdf") {
    return <FileText aria-hidden="true" className="is-pdf" size={20} />;
  }
  if (kind === "word") {
    return <FileText aria-hidden="true" className="is-word" size={20} />;
  }
  if (kind === "excel") {
    return <FileSpreadsheet aria-hidden="true" className="is-excel" size={20} />;
  }
  if (kind === "image") {
    return <FileImage aria-hidden="true" className="is-image" size={20} />;
  }
  if (kind === "mail") {
    return <Mail aria-hidden="true" className="is-mail" size={20} />;
  }
  return <FileIcon aria-hidden="true" size={20} />;
}

function ProjectRecordStatusControl<T extends string>({
  active,
  ariaLabel,
  busy,
  label,
  options,
  onClose,
  onSelect,
  onToggle,
  showCaret = true,
  menuLabel = "Status ändern",
  menuHeading = "Status setzen auf",
  menuAlign = "start",
  menuWidthAnchor,
}: {
  active: boolean;
  ariaLabel: string;
  busy: boolean;
  label: string;
  options: ProjectRecordStatusOption<T>[];
  onClose: () => void;
  onSelect: (status: T) => void;
  onToggle: () => void;
  showCaret?: boolean;
  menuLabel?: string;
  menuHeading?: string;
  menuAlign?: "start" | "end";
  menuWidthAnchor?: string;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width?: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!active) {
      return undefined;
    }
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const anchorWidth = menuWidthAnchor ? trigger.closest(menuWidthAnchor)?.getBoundingClientRect().width : undefined;
      const width = Math.min(anchorWidth ?? popoverRef.current?.getBoundingClientRect().width ?? 190, viewportWidth - 16);
      const estimatedHeight = popoverRef.current?.getBoundingClientRect().height ?? ((menuHeading ? 34 : 0) + options.length * 32);
      const anchorLeft = menuAlign === "end" ? rect.right - width : rect.left;
      const left = Math.max(8, Math.min(anchorLeft, viewportWidth - width - 8));
      const opensAbove = viewportHeight - rect.bottom < estimatedHeight + 8 && rect.top > estimatedHeight;
      const top = opensAbove
        ? rect.top - estimatedHeight - 4
        : Math.min(viewportHeight - estimatedHeight - 8, rect.bottom + 4);
      setPosition({ left, top: Math.max(8, Math.min(top, viewportHeight - estimatedHeight - 8)), width: anchorWidth === undefined ? undefined : width });
    };
    updatePosition();
    const widthAnchor = menuWidthAnchor ? triggerRef.current?.closest(menuWidthAnchor) : null;
    const observer = widthAnchor ? new ResizeObserver(updatePosition) : null;
    if (widthAnchor) observer?.observe(widthAnchor);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [active, options.length, menuHeading, menuAlign, menuWidthAnchor]);

  useEffect(() => {
    if (!active) return undefined;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) onClose();
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer, true);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [active, onClose]);

  if (options.length === 0) {
    return <span className="measurement-review-status-label">{label}</span>;
  }

  return (
    <>
      <button
        ref={triggerRef}
        aria-expanded={active}
        aria-haspopup="menu"
        aria-label={ariaLabel}
        className="measurement-review-status-label measurement-review-status-trigger"
        disabled={busy}
        type="button"
        onClick={onToggle}
      >
        <span>{busy ? "Speichert..." : label}</span>
        {showCaret ? <span aria-hidden="true" className="measurement-review-status-caret">⌄</span> : null}
      </button>
      {active ? createPortal(
        <div
          ref={popoverRef}
          aria-label={menuLabel}
          className="project-record-status-popover"
          role="menu"
          style={{ left: position.left, top: position.top, width: position.width }}
        >
          {menuHeading ? <strong>{menuHeading}</strong> : null}
          {options.map((option) => (
            <button key={option.value} role="menuitem" type="button" onClick={() => onSelect(option.value)}>
              {option.label}
            </button>
          ))}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

function mergeExtraWorkOverviewEntrySummaries(
  incomingTicket: MobileExtraWorkTicket,
  currentTicket?: MobileExtraWorkTicket | null,
  documentEntry?: MobileExtraWorkTicketEntry | null,
): ExtraWorkTicketEntrySummary[] {
  const summaries = incomingTicket.entry_summaries?.length
    ? incomingTicket.entry_summaries
    : currentTicket?.entry_summaries ?? [];
  if (!documentEntry) {
    return summaries;
  }

  const updatedSummary = buildExtraWorkOverviewEntrySummary(documentEntry);
  const hasExistingSummary = summaries.some((summary) => summary.id === updatedSummary.id);
  return (hasExistingSummary
    ? summaries.map((summary) => summary.id === updatedSummary.id ? updatedSummary : summary)
    : [...summaries, updatedSummary]
  ).sort((left, right) => left.id - right.id);
}

function ExtraWorkTab({
  onLabelTicket,
  site,
  tickets,
  isLoading,
  error,
  message,
  archiveMode,
  selectedTicketId,
  isCreating,
  pdfAction,
  archivingTicketId,
  restoringTicketId,
  statusActionId,
  invoicedActionIds,
  invoicedError,
  canCreate,
  canPromoteStatus,
  canMarkInvoiced,
  onCreate,
  onRetry,
  onToggleArchive,
  onSelectTicketId,
  onOpenTicket,
  onDownloadPdf,
  onArchiveTicket,
  onRestoreTicket,
  onPromoteStatus,
  onToggleInvoiced,
  onPhotoCountUpdated,
}: {
  site: Site;
  tickets: MobileExtraWorkTicket[];
  onLabelTicket: (ticket: MobileExtraWorkTicket, label: string) => Promise<void>;
  isLoading: boolean;
  error: string | null;
  message: string | null;
  archiveMode: boolean;
  selectedTicketId: number | null;
  isCreating: boolean;
  pdfAction: string | null;
  archivingTicketId: number | null;
  restoringTicketId: number | null;
  statusActionId: number | null;
  invoicedActionIds: ReadonlySet<number>;
  invoicedError: string | null;
  canCreate: boolean;
  canPromoteStatus: boolean;
  canMarkInvoiced: boolean;
  onCreate: () => void;
  onRetry: () => void;
  onToggleArchive: () => void;
  onSelectTicketId: (ticketId: number | null) => void;
  onOpenTicket: (ticket: MobileExtraWorkTicket) => void;
  onDownloadPdf: (ticket: MobileExtraWorkTicket) => void;
  onArchiveTicket: (ticket: MobileExtraWorkTicket) => Promise<boolean>;
  onRestoreTicket: (ticket: MobileExtraWorkTicket) => Promise<boolean>;
  onPromoteStatus: (ticket: MobileExtraWorkTicket, status: ExtraWorkManualStatus) => void;
  onToggleInvoiced: (ticket: MobileExtraWorkTicket) => void;
  onPhotoCountUpdated: (ticketId: number, photoCount: number) => void;
}) {
  const [openStatusControl, setOpenStatusControl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [actionRailWidth, setActionRailWidth] = useState<number | null>(null);
  const [overviewLayout, setOverviewLayout] = useState(() => ({
    pageSize: EXTRA_WORK_OVERVIEW_DEFAULT_PAGE_SIZE,
    workspaceHeight: getExtraWorkOverviewMasterHeight(EXTRA_WORK_OVERVIEW_DEFAULT_PAGE_SIZE),
  }));
  const workspaceRef = useRef<HTMLDivElement>(null);
  const masterBodyRef = useRef<HTMLDivElement>(null);
  const selectedRowRef = useRef<HTMLDivElement>(null);
  const createActionRef = useRef<HTMLButtonElement>(null);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const sortedTickets = useMemo(
    () => [...tickets].sort(compareExtraWorkTicketsNewestFirst),
    [tickets],
  );
  const filteredTickets = useMemo(
    () => filterExtraWorkOverviewTickets(sortedTickets, site, deferredSearchQuery),
    [deferredSearchQuery, site, sortedTickets],
  );
  const selectedTicket = useMemo(
    () => filteredTickets.find((ticket) => ticket.id === selectedTicketId) ?? null,
    [filteredTickets, selectedTicketId],
  );
  const pageWindow = getExtraWorkOverviewPageWindow(
    filteredTickets.length,
    page,
    overviewLayout.pageSize,
  );
  const pageItems = getExtraWorkOverviewPageItems(pageWindow.pageCount, pageWindow.page);
  const visibleTickets = filteredTickets.slice(pageWindow.start, pageWindow.end);
  const workspaceStyle = {
    "--project-extra-work-workspace-height": `${overviewLayout.workspaceHeight}px`,
    "--project-extra-work-master-height": `${getExtraWorkOverviewMasterHeight(overviewLayout.pageSize)}px`,
    ...(actionRailWidth === null
      ? {}
      : { "--project-extra-work-action-rail-width": `${actionRailWidth}px` }),
  } as CSSProperties;

  useLayoutEffect(() => {
    const createAction = createActionRef.current;
    if (!createAction) {
      return undefined;
    }
    const syncActionRailWidth = () => {
      const nextWidth = createAction.getBoundingClientRect().width;
      setActionRailWidth((current) => (
        current !== null && Math.abs(current - nextWidth) < 0.01 ? current : nextWidth
      ));
    };
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(syncActionRailWidth);
    syncActionRailWidth();
    resizeObserver?.observe(createAction);
    return () => resizeObserver?.disconnect();
  }, [archiveMode, canCreate]);

  useLayoutEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) {
      return;
    }

    let frameId: number | null = null;
    const updateLayout = () => {
      frameId = null;
      const workspaceTop = workspace.getBoundingClientRect().top;
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const availableHeight = Math.max(
        EXTRA_WORK_OVERVIEW_MIN_WORKSPACE_HEIGHT,
        Math.floor(viewportHeight - workspaceTop - EXTRA_WORK_OVERVIEW_VIEWPORT_GAP),
      );
      const nextPageSize = calculateExtraWorkOverviewPageSize(availableHeight);
      setOverviewLayout((current) => (
        current.pageSize === nextPageSize && current.workspaceHeight === availableHeight
          ? current
          : { pageSize: nextPageSize, workspaceHeight: availableHeight }
      ));

      const selectedIndex = filteredTickets.findIndex((ticket) => ticket.id === selectedTicketId);
      setPage((current) => {
        if (selectedIndex >= 0) {
          return getExtraWorkOverviewPageForIndex(selectedIndex, nextPageSize);
        }
        return getExtraWorkOverviewPageWindow(filteredTickets.length, current, nextPageSize).page;
      });
    };
    const scheduleLayout = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
      frameId = requestAnimationFrame(updateLayout);
    };
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(scheduleLayout);
    resizeObserver?.observe(workspace.parentElement ?? workspace);
    window.addEventListener("resize", scheduleLayout);
    window.visualViewport?.addEventListener("resize", scheduleLayout);
    scheduleLayout();

    return () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleLayout);
      window.visualViewport?.removeEventListener("resize", scheduleLayout);
    };
  }, [filteredTickets, selectedTicketId]);

  useLayoutEffect(() => {
    if (filteredTickets.length === 0) {
      if (selectedTicketId !== null) {
        onSelectTicketId(null);
      }
      setPage(1);
      return;
    }
    const selectedIndex = filteredTickets.findIndex((ticket) => ticket.id === selectedTicketId);
    const nextIndex = selectedIndex >= 0 ? selectedIndex : 0;
    if (selectedIndex < 0) {
      onSelectTicketId(filteredTickets[nextIndex].id);
    }
    const nextPage = getExtraWorkOverviewPageForIndex(nextIndex, overviewLayout.pageSize);
    setPage((current) => (current === nextPage ? current : nextPage));
  }, [filteredTickets, onSelectTicketId, overviewLayout.pageSize, selectedTicketId]);

  useLayoutEffect(() => {
    const masterBody = masterBodyRef.current;
    const selectedRow = selectedRowRef.current;
    if (!masterBody || !selectedRow) {
      return;
    }
    const bodyBounds = masterBody.getBoundingClientRect();
    const rowBounds = selectedRow.getBoundingClientRect();
    if (rowBounds.top < bodyBounds.top) {
      masterBody.scrollTop -= bodyBounds.top - rowBounds.top;
    } else if (rowBounds.bottom > bodyBounds.bottom) {
      masterBody.scrollTop += rowBounds.bottom - bodyBounds.bottom;
    }
  }, [overviewLayout.pageSize, pageWindow.page, selectedTicketId]);

  useLayoutEffect(() => {
    const masterBody = masterBodyRef.current;
    const master = masterBody?.parentElement;
    if (!masterBody || !master) {
      return undefined;
    }
    const updateScrollbarWidth = () => {
      const scrollbarWidth = getExtraWorkOverviewScrollbarWidth(masterBody);
      master.style.setProperty("--project-extra-work-master-scrollbar-width", `${scrollbarWidth}px`);
    };
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(updateScrollbarWidth);
    updateScrollbarWidth();
    resizeObserver?.observe(masterBody);
    window.addEventListener("resize", updateScrollbarWidth);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateScrollbarWidth);
      master.style.removeProperty("--project-extra-work-master-scrollbar-width");
    };
  }, [filteredTickets.length, overviewLayout.pageSize, pageWindow.page]);

  useEffect(() => {
    setOpenStatusControl(null);
  }, [archiveMode, deferredSearchQuery, selectedTicketId]);

  function selectPage(nextPage: number): void {
    const boundedPage = Math.min(Math.max(nextPage, 1), pageWindow.pageCount);
    const firstTicket = filteredTickets[(boundedPage - 1) * overviewLayout.pageSize];
    setPage(boundedPage);
    onSelectTicketId(firstTicket?.id ?? null);
  }

  async function removeSelectedTicket(
    ticket: MobileExtraWorkTicket,
    action: (selected: MobileExtraWorkTicket) => Promise<boolean>,
  ): Promise<void> {
    const currentIndex = filteredTickets.findIndex((entry) => entry.id === ticket.id);
    if (!await action(ticket)) {
      return;
    }
    const remaining = filteredTickets.filter((entry) => entry.id !== ticket.id);
    const nextTicket = remaining[Math.min(Math.max(currentIndex, 0), remaining.length - 1)] ?? null;
    onSelectTicketId(nextTicket?.id ?? null);
  }

  const hasSearch = searchQuery.trim().length > 0;
  const actionBusy = isCreating || isLoading || archivingTicketId !== null || restoringTicketId !== null;

  return (
    <section className="project-extra-work-overview">
      <header className="project-record-toolbar project-extra-work-toolbar measurement-review-toolbar">
        <div className="project-extra-work-toolbar-master">
          <div className="project-extra-work-toolbar-title">
            <h2><FileText aria-hidden="true" size={18} />{archiveMode ? "Archivierte Zusatzaufträge" : "Zusatzaufträge"}</h2>
            <div className="project-extra-work-mode-switch" role="group" aria-label="Zusatzauftragsansicht">
              <button
                type="button"
                aria-pressed={!archiveMode}
                disabled={actionBusy}
                onClick={() => archiveMode && onToggleArchive()}
              >
                Aktiv
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                aria-pressed={archiveMode}
                disabled={actionBusy}
                onClick={() => !archiveMode && onToggleArchive()}
              >
                Archiv
              </button>
            </div>
          </div>
        </div>
        <div className="project-extra-work-toolbar-detail">
          <label className="project-extra-work-search">
            <span className="sr-only">Zusatzaufträge durchsuchen</span>
            <input
              type="search"
              value={searchQuery}
              placeholder="Suche..."
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            <Search aria-hidden="true" size={16} />
          </label>
          {canCreate && !archiveMode ? (
            <button
              ref={createActionRef}
              type="button"
              className="primary-action project-extra-work-key-action project-extra-work-key-action--filled"
              disabled={actionBusy}
              onClick={onCreate}
            >
              {isCreating ? "Wird erstellt..." : "+ Zusatzauftrag erstellen"}
            </button>
          ) : null}
        </div>
      </header>
      {message ? <div className="project-record-empty-state is-success">{message}</div> : null}
      {invoicedError ? (
        <div className="project-extra-work-invoiced-error" role="alert">{invoicedError}</div>
      ) : null}
      {isLoading ? <div className="matrix-state">Zusatzaufträge werden geladen...</div> : null}
      {error ? (
        <div className="project-record-empty-state is-error">
          <strong>{error}</strong>
          <button type="button" className="secondary-action" onClick={onRetry}>Erneut laden</button>
        </div>
      ) : null}
      {!isLoading && !error && sortedTickets.length === 0 ? (
        <div className="project-record-empty-state">
          {archiveMode ? "Keine archivierten Zusatzaufträge vorhanden." : "Noch keine Zusatzaufträge vorhanden."}
        </div>
      ) : null}
      {!isLoading && !error && sortedTickets.length > 0 ? (
        <div className="project-extra-work-workspace" ref={workspaceRef} style={workspaceStyle}>
          <div className="project-extra-work-master" role="grid" aria-label="Zusatzaufträge">
            <div className="project-extra-work-master-head" role="row">
              <span role="columnheader">Status</span>
              <span role="columnheader">Titel / Nummer</span>
              <span role="columnheader">Abgerechnet</span>
              <span role="columnheader">Erstellt am</span>
              <span role="columnheader">Ersteller</span>
              <span role="columnheader">Stunden</span>
            </div>
            <div className="project-extra-work-master-body" ref={masterBodyRef} role="rowgroup">
              {filteredTickets.length === 0 ? (
                <div className="project-extra-work-master-empty">
                  {hasSearch ? "Keine passenden Zusatzaufträge gefunden." : "Keine Zusatzaufträge vorhanden."}
                </div>
              ) : (
                visibleTickets.map((ticket) => {
                  const statusBadge = getExtraWorkTicketStatusBadge(ticket);
                  const listControlKey = `list:${ticket.id}`;
                  const statusOptions = canPromoteStatus && !archiveMode
                    ? extraWorkStatusPromotionOptions(ticket.status, ticket.customer_signed_at)
                    : [];
                  const createdDate = formatExtraWorkOverviewCreatedDate(ticket.created_at);
                  const creatorName = formatExtraWorkOverviewCreatorName(ticket.created_by_name);
                  return (
                    <div
                      key={ticket.id}
                      ref={selectedTicketId === ticket.id ? selectedRowRef : undefined}
                      role="row"
                      tabIndex={0}
                      aria-selected={selectedTicketId === ticket.id}
                      className={`project-extra-work-master-row${selectedTicketId === ticket.id ? " is-selected" : ""}`}
                      onClick={() => onSelectTicketId(ticket.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onSelectTicketId(ticket.id);
                        }
                      }}
                    >
                      <div className="project-extra-work-master-status" role="gridcell" onClick={(event) => {
                        event.stopPropagation();
                        onSelectTicketId(ticket.id);
                      }}>
                        <span className={statusBadge.className}>
                          <ProjectRecordStatusControl
                            active={openStatusControl === listControlKey}
                            ariaLabel={`${formatExtraWorkOverviewTitle(ticket)}: Status ${statusBadge.label}`}
                            busy={statusActionId === ticket.id}
                            label={statusBadge.label}
                            options={statusOptions}
                            onClose={() => setOpenStatusControl(null)}
                            onSelect={(status) => {
                              setOpenStatusControl(null);
                              onPromoteStatus(ticket, status);
                            }}
                            onToggle={() => setOpenStatusControl((current) => current === listControlKey ? null : listControlKey)}
                            showCaret={false}
                          />
                        </span>
                      </div>
                      <div className={`project-extra-work-master-title${ticket.internal_label ? " has-internal-label" : ""}`} role="gridcell" title={formatExtraWorkOverviewTitle(ticket)}>
                        <strong>{formatExtraWorkOverviewTitle(ticket)}</strong>
                      </div>
                      <div
                        className="project-extra-work-master-invoiced"
                        role="gridcell"
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        <label
                          className="project-extra-work-invoiced-control"
                          title={ticket.is_invoiced ? "Abgerechnet" : "Nicht abgerechnet"}
                        >
                          <input
                            type="checkbox"
                            checked={ticket.is_invoiced}
                            disabled={
                              !canMarkInvoiced
                              || invoicedActionIds.has(ticket.id)
                              || statusActionId === ticket.id
                            }
                            aria-label={`${formatExtraWorkOverviewTitle(ticket)}: ${ticket.is_invoiced ? "Abrechnungsmarkierung entfernen" : "Als abgerechnet markieren"}`}
                            onChange={() => onToggleInvoiced(ticket)}
                          />
                          <span className="project-extra-work-invoiced-box" aria-hidden="true">
                            {ticket.is_invoiced ? <Check size={14} strokeWidth={3} /> : null}
                          </span>
                        </label>
                      </div>
                      <time role="gridcell" dateTime={ticket.created_at}>{createdDate}</time>
                      <span
                        className="project-extra-work-master-creator"
                        role="gridcell"
                        aria-label={creatorName.accessibleName}
                        title={creatorName.fullName || undefined}
                      >
                        {creatorName.shortName}
                      </span>
                      <strong role="gridcell">{formatExtraWorkTicketHours(ticket)}</strong>
                    </div>
                  );
                })
              )}
            </div>
            {filteredTickets.length > 0 ? (
              <footer className="project-extra-work-pagination">
                <span>
                  {pageWindow.start + 1}–{pageWindow.end} von {filteredTickets.length}
                </span>
                <nav aria-label="Seiten der Zusatzaufträge">
                  <button type="button" aria-label="Erste Seite" disabled={pageWindow.page === 1} onClick={() => selectPage(1)}>«</button>
                  <button type="button" aria-label="Vorherige Seite" disabled={pageWindow.page === 1} onClick={() => selectPage(pageWindow.page - 1)}>‹</button>
                  {pageItems.map((pageItem) => (
                    typeof pageItem === "number" ? (
                      <button
                        type="button"
                        key={pageItem}
                        className={pageWindow.page === pageItem ? "is-active" : ""}
                        aria-label={`Seite ${pageItem}`}
                        aria-current={pageWindow.page === pageItem ? "page" : undefined}
                        onClick={() => selectPage(pageItem)}
                      >
                        {pageItem}
                      </button>
                    ) : (
                      <span className="project-extra-work-pagination-ellipsis" key={pageItem} aria-hidden="true">…</span>
                    )
                  ))}
                  <button type="button" aria-label="Nächste Seite" disabled={pageWindow.page === pageWindow.pageCount} onClick={() => selectPage(pageWindow.page + 1)}>›</button>
                  <button type="button" aria-label="Letzte Seite" disabled={pageWindow.page === pageWindow.pageCount} onClick={() => selectPage(pageWindow.pageCount)}>»</button>
                </nav>
              </footer>
            ) : null}
          </div>

          <ExtraWorkOverviewDetail
            onLabelTicket={onLabelTicket}
            site={site}
            ticket={selectedTicket}
            archiveMode={archiveMode}
            pdfAction={pdfAction}
            archivingTicketId={archivingTicketId}
            restoringTicketId={restoringTicketId}
            onOpenTicket={onOpenTicket}
            onDownloadPdf={onDownloadPdf}
            onArchiveTicket={(ticket) => void removeSelectedTicket(ticket, onArchiveTicket)}
            onRestoreTicket={(ticket) => void removeSelectedTicket(ticket, onRestoreTicket)}
            canEdit={canCreate}
            onPhotoCountUpdated={onPhotoCountUpdated}
          />
        </div>
      ) : null}
    </section>
  );
}

function ExtraWorkOverviewDetail({
  onLabelTicket,
  site,
  ticket,
  archiveMode,
  pdfAction,
  archivingTicketId,
  restoringTicketId,
  onOpenTicket,
  onDownloadPdf,
  onArchiveTicket,
  onRestoreTicket,
  canEdit,
  onPhotoCountUpdated,
}: {
  site: Site;
  ticket: MobileExtraWorkTicket | null;
  onLabelTicket: (ticket: MobileExtraWorkTicket, label: string) => Promise<void>;
  archiveMode: boolean;
  pdfAction: string | null;
  archivingTicketId: number | null;
  restoringTicketId: number | null;
  onOpenTicket: (ticket: MobileExtraWorkTicket) => void;
  onDownloadPdf: (ticket: MobileExtraWorkTicket) => void;
  onArchiveTicket: (ticket: MobileExtraWorkTicket) => void;
  onRestoreTicket: (ticket: MobileExtraWorkTicket) => void;
  canEdit: boolean;
  onPhotoCountUpdated: (ticketId: number, photoCount: number) => void;
}) {
  const detailRef = useRef<HTMLElement>(null);
  const actionMenuRootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuItemRef = useRef<HTMLButtonElement>(null);
  const labelItemRef = useRef<HTMLButtonElement>(null);
  const [labelTicket, setLabelTicket] = useState<MobileExtraWorkTicket | null>(null);
  const actionMenuId = useId();
  const [isActionMenuOpen, setIsActionMenuOpen] = useState(false);

  const closeActionMenu = useCallback((restoreFocus: boolean) => {
    setIsActionMenuOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useLayoutEffect(() => {
    if (detailRef.current) {
      detailRef.current.scrollTop = 0;
    }
  }, [ticket?.id]);

  useEffect(() => {
    setIsActionMenuOpen(false);
  }, [archiveMode, ticket?.id]);

  useEffect(() => {
    if (!isActionMenuOpen) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => (labelItemRef.current ?? menuItemRef.current)?.focus());
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !actionMenuRootRef.current?.contains(target)) {
        closeActionMenu(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeActionMenu(true);
        return;
      }
      if (["Tab", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [labelItemRef.current, menuItemRef.current].filter((item): item is HTMLButtonElement => Boolean(item && !item.disabled));
        const current = items.findIndex(item => item === document.activeElement);
        const backwards = event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey);
        const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (backwards ? -1 : 1) + items.length) % items.length;
        items[index]?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeActionMenu, isActionMenuOpen]);

  if (!ticket) {
    return (
      <aside className="project-extra-work-detail is-empty" ref={detailRef}>
        <p>Kein Zusatzauftrag für die Detailansicht ausgewählt.</p>
      </aside>
    );
  }

  const selectedTicket = ticket;
  const emailStatus = getCustomerEmailStatus(ticket);
  const emailStatusTooltipId = `extra-work-delivery-status-${ticket.id}`;
  const primaryEntry = getExtraWorkOverviewPrimaryEntry(ticket);
  const description = getExtraWorkOverviewDescription(ticket);
  const materials = getExtraWorkOverviewMaterials(ticket);
  const isDownloadingPdf = pdfAction === `${ticket.id}:download`;
  const isArchiving = archivingTicketId === ticket.id;
  const isRestoring = restoringTicketId === ticket.id;
  const actionMenuBusy = archiveMode
    ? restoringTicketId !== null
    : archivingTicketId !== null || pdfAction !== null;

  function runActionMenuCommand(): void {
    closeActionMenu(true);
    if (archiveMode) {
      onRestoreTicket(selectedTicket);
    } else {
      onArchiveTicket(selectedTicket);
    }
  }

  return (
    <aside className="project-extra-work-detail" ref={detailRef} aria-label={`Details zu ${formatExtraWorkOverviewTitle(ticket)}`}>
      <header className="project-extra-work-detail-head">
        <h3>{formatExtraWorkOverviewTitle(ticket)}</h3>
        <div className={`project-extra-work-detail-actions${archiveMode ? " is-archive" : ""}`}>
          <button type="button" className="secondary-action project-extra-work-key-action project-extra-work-key-action--outline" onClick={() => onOpenTicket(ticket)}>Öffnen</button>
          {!archiveMode ? (
            <button
              type="button"
              className="secondary-action"
              disabled={pdfAction !== null || isArchiving}
              onClick={() => onDownloadPdf(ticket)}
            >
              {isDownloadingPdf ? "Lädt..." : "PDF"}
            </button>
          ) : null}
          <div className="project-extra-work-action-menu-root" ref={actionMenuRootRef}>
            <button
              ref={triggerRef}
              type="button"
              className="secondary-action project-extra-work-action-menu-trigger"
              aria-label={`Weitere Aktionen für ${formatExtraWorkOverviewTitle(ticket)}`}
              aria-haspopup="menu"
              aria-expanded={isActionMenuOpen}
              aria-controls={isActionMenuOpen ? actionMenuId : undefined}
              disabled={actionMenuBusy}
              onClick={() => setIsActionMenuOpen((current) => !current)}
              onKeyDown={(event) => {
                if (["ArrowDown", "ArrowUp"].includes(event.key)) {
                  event.preventDefault();
                  setIsActionMenuOpen(true);
                }
              }}
            >
              <MoreHorizontal aria-hidden="true" size={18} />
            </button>
            {isActionMenuOpen ? (
              <div className="project-extra-work-action-menu" id={actionMenuId} role="menu" aria-label="Zusatzauftragsaktionen">
                {canEdit ? <button
                  ref={labelItemRef} type="button" role="menuitem" disabled={actionMenuBusy}
                  onClick={() => { closeActionMenu(false); setLabelTicket(ticket); }}
                >Zusatzauftrag beschriften</button> : null}
                <button
                  ref={menuItemRef}
                  type="button"
                  role="menuitem"
                  disabled={actionMenuBusy}
                  onClick={runActionMenuCommand}
                >
                  {archiveMode
                    ? isRestoring ? "Stellt wieder her..." : "Wiederherstellen"
                    : isArchiving ? "Archiviert..." : "Archivieren"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {archiveMode ? (
        <p className="project-extra-work-archive-note">
          Archiviert {ticket.deleted_at ? formatDateTime(ticket.deleted_at) : "ohne Datum"}
          {ticket.deleted_by_name ? ` · von ${ticket.deleted_by_name}` : ""}
        </p>
      ) : null}

      <dl className="project-extra-work-key-data">
        <div><dt>Ersteller</dt><dd>{ticket.created_by_name || "–"}</dd></div>
        <div><dt>Erstelldatum</dt><dd>{formatDateTime(ticket.created_at)}</dd></div>
        <div><dt>Zeitraum</dt><dd>{formatExtraWorkOverviewIsoWeek(ticket)}</dd></div>
        <div><dt>Gesamtstunden</dt><dd>{formatExtraWorkTicketHours(ticket)}</dd></div>
      </dl>

      <section className="project-extra-work-detail-section">
        <dl className="project-extra-work-project-data">
          <div><dt>Kunde</dt><dd>{ticket.customer_name?.trim() || site.customer || "–"}</dd></div>
          <div><dt>Projekt</dt><dd>{site.name}</dd></div>
          <div><dt>Kom.-Nr.</dt><dd>{site.site_number || "–"}</dd></div>
          <div className="project-extra-work-delivery-field">
            <dt>Versandstatus</dt>
            <dd>
              <span
                className={`project-extra-work-delivery-status ${emailStatus.className}`}
                role="img"
                tabIndex={0}
                aria-label={emailStatus.accessibleLabel}
                aria-describedby={emailStatusTooltipId}
              >
                {emailStatus.isSent ? <MailCheck aria-hidden="true" size={19} /> : <MailX aria-hidden="true" size={19} />}
                <span className="project-extra-work-delivery-tooltip" id={emailStatusTooltipId} role="tooltip">
                  {emailStatus.accessibleLabel}
                </span>
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className="project-extra-work-detail-section">
        <p className="project-extra-work-description" aria-label="Kurzbeschreibung">{description || "–"}</p>
        <div className="project-extra-work-materials" role="group" aria-label="Material im Zusatzauftrag">
          {materials.length > 0 ? (
            <ul aria-label="Material im Zusatzauftrag">
              {materials.map((material, index) => <li key={index}>{material}</li>)}
            </ul>
          ) : <span>-</span>}
        </div>
      </section>

      <section className="project-extra-work-detail-section">
        <dl className="project-extra-work-additional-data">
          <div><dt>Bauteil</dt><dd>{primaryEntry?.component?.trim() || "–"}</dd></div>
          <div><dt>Etage</dt><dd>{primaryEntry?.floor?.trim() || "–"}</dd></div>
          <div><dt>Raum Nr.</dt><dd>{primaryEntry?.room_number?.trim() || "–"}</dd></div>
          <div><dt>Achse</dt><dd>{primaryEntry?.axis?.trim() || "–"}</dd></div>
        </dl>
      </section>

      <ExtraWorkOverviewPhotos
        key={`${ticket.id}:${archiveMode ? "archived" : "active"}`}
        siteId={site.id}
        ticket={ticket}
        includeDeleted={archiveMode}
        canUpload={canEdit && !archiveMode}
        onPhotoCountUpdated={onPhotoCountUpdated}
      />
      {labelTicket ? <MeasurementLabelDialog key={labelTicket.id} batch={labelTicket}
        documentKind="Zusatzauftrag" title={`Zusatzauftrag ${labelTicket.display_number}`}
        onSave={onLabelTicket} onClose={() => { setLabelTicket(null); window.requestAnimationFrame(() => triggerRef.current?.focus()); }} /> : null}
    </aside>
  );
}

function ExtraWorkOverviewPhotos({
  siteId,
  ticket,
  includeDeleted,
  canUpload,
  onPhotoCountUpdated,
  photoKind = "extra-work",
}: {
  siteId: number;
  ticket: Pick<MobileExtraWorkTicket, "id" | "photo_count" | "customer_signed_at">;
  includeDeleted: boolean;
  canUpload: boolean;
  onPhotoCountUpdated: (ticketId: number, photoCount: number) => void;
  photoKind?: OverviewPhotoKind;
}) {
  const [photos, setPhotos] = useState<OverviewPhoto[]>([]);
  const [photoOwnerTicketId, setPhotoOwnerTicketId] = useState<number | null>(
    ticket.photo_count > 0 ? null : ticket.id,
  );
  const [isLoading, setIsLoading] = useState(ticket.photo_count > 0);
  const [hasError, setHasError] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<OverviewPhoto | null>(null);
  const [uploadingSlotIndex, setUploadingSlotIndex] = useState<number | null>(null);
  const [dragOverSlotIndex, setDragOverSlotIndex] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadErrorSlotIndex, setUploadErrorSlotIndex] = useState<number | null>(null);
  const [selectionPendingPhotoId, setSelectionPendingPhotoId] = useState<number | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const focusFrameRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const filePickerSlotRef = useRef<number | null>(null);
  const photoUploadSequenceRef = useRef(0);
  const photoUploadOperationRef = useRef<{ token: number; ticketId: number } | null>(null);
  const activeTicketIdRef = useRef(ticket.id);
  const isMountedRef = useRef(true);
  const originalPhotoCacheRef = useRef<ExtraWorkPhotoOriginalCache | null>(null);
  if (originalPhotoCacheRef.current === null) {
    originalPhotoCacheRef.current = new ExtraWorkPhotoOriginalCache();
  }
  const originalPhotoCache = originalPhotoCacheRef.current;
  const initialPhotoCountRef = useRef({ ticketId: ticket.id, count: ticket.photo_count });
  if (activeTicketIdRef.current !== ticket.id) {
    activeTicketIdRef.current = ticket.id;
    photoUploadOperationRef.current = null;
    filePickerSlotRef.current = null;
  }
  if (initialPhotoCountRef.current.ticketId !== ticket.id) {
    initialPhotoCountRef.current = { ticketId: ticket.id, count: ticket.photo_count };
  }
  const photoSlots = getExtraWorkOverviewPhotoSlots(photos);
  const photoIdentity = photos.map((photo) => photo.id).join(":");
  const isUploadBlocked = (
    !canUpload
    || includeDeleted
    || isLoading
    || hasError
    || uploadingSlotIndex !== null
    || photos.length >= MAX_EXTRA_WORK_PHOTOS
  );

  const openPhotoPreview = useCallback((photo: OverviewPhoto, opener: HTMLButtonElement) => {
    if (focusFrameRef.current !== null) {
      window.cancelAnimationFrame(focusFrameRef.current);
      focusFrameRef.current = null;
    }
    openerRef.current = opener;
    setSelectedPhoto(photo);
  }, []);

  const closePhotoPreview = useCallback(() => {
    const opener = openerRef.current;
    openerRef.current = null;
    setSelectedPhoto(null);
    focusFrameRef.current = window.requestAnimationFrame(() => {
      focusFrameRef.current = null;
      if (opener?.isConnected) {
        opener.focus();
      }
    });
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (focusFrameRef.current !== null) {
        window.cancelAnimationFrame(focusFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    activeTicketIdRef.current = ticket.id;
    photoUploadOperationRef.current = null;
    filePickerSlotRef.current = null;
    setUploadingSlotIndex(null);
    setDragOverSlotIndex(null);
    setUploadError(null);
    setUploadErrorSlotIndex(null);
  }, [ticket.id]);

  useEffect(() => {
    let active = true;
    if (initialPhotoCountRef.current.count <= 0) {
      setPhotos([]);
      setPhotoOwnerTicketId(ticket.id);
      setIsLoading(false);
      setHasError(false);
      return () => {
        active = false;
      };
    }

    setPhotos([]);
    setPhotoOwnerTicketId(null);
    setIsLoading(true);
    setHasError(false);
    void loadExtraWorkOverviewPhotoList(
      siteId,
      ticket.id,
      includeDeleted,
      () => photoKind === "measurement" ? api.siteMeasurementBatchPhotos(siteId, ticket.id, { includeDeleted }) : api.siteExtraWorkTicketPhotos(siteId, ticket.id, { includeDeleted }),
      photoKind,
    )
      .then((loadedPhotos) => {
        if (active) {
          setPhotos(loadedPhotos);
          setPhotoOwnerTicketId(ticket.id);
        }
      })
      .catch(() => {
        if (active) {
          setHasError(true);
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [includeDeleted, siteId, ticket.id, photoKind]);

  useEffect(() => {
    if (isLoading || hasError || photoOwnerTicketId !== ticket.id || photoIdentity.length === 0) {
      return undefined;
    }
    originalPhotoCache.clear();
    const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
    if (!shouldPrefetchExtraWorkOriginalPhotos(connection)) {
      return () => originalPhotoCache.clear();
    }
    let cancelled = false;
    const photoIds = photoIdentity.split(":").filter(Boolean).map(Number);
    const orderedPhotoIds = orderExtraWorkOriginalPhotoIds(photoIds, photoIds[0]);
    const prefetch = async () => {
      for (const photoId of orderedPhotoIds) {
        if (cancelled) {
          return;
        }
        try {
          await originalPhotoCache.load(photoId, (signal) => (photoKind === "measurement" ? api.siteMeasurementBatchPhotoContent : api.siteExtraWorkTicketPhotoContent)(
            siteId,
            ticket.id,
            photoId,
            { includeDeleted, signal },
          ));
        } catch {
          if (cancelled) {
            return;
          }
        }
      }
    };
    const idleCallback = () => void prefetch();
    const usesIdleCallback = typeof window.requestIdleCallback === "function";
    const idleId = usesIdleCallback
      ? window.requestIdleCallback(idleCallback, { timeout: 1500 })
      : window.setTimeout(idleCallback, 350);
    return () => {
      cancelled = true;
      if (usesIdleCallback) {
        window.cancelIdleCallback(idleId);
      } else {
        window.clearTimeout(idleId);
      }
      originalPhotoCache.clear();
    };
  }, [hasError, includeDeleted, isLoading, originalPhotoCache, photoIdentity, photoOwnerTicketId, siteId, ticket.id, photoKind]);

  function canUseUploadSlot(): boolean {
    return !isUploadBlocked && photoUploadOperationRef.current === null;
  }

  async function togglePhotoSelection(photo: OverviewPhoto): Promise<void> {
    if (photoKind === "measurement" || selectionPendingPhotoId !== null) {
      return;
    }
    const uploadTicketId = ticket.id;
    setSelectionPendingPhotoId(photo.id);
    setSelectionError(null);
    try {
      const updated = await api.updateSiteExtraWorkTicketPhotoSelection(
        siteId,
        uploadTicketId,
        photo.id,
        !photo.customer_document_selected,
      );
      if (activeTicketIdRef.current === uploadTicketId) {
        setPhotos((current) => current.map((item) => item.id === updated.id ? updated : item));
      }
    } catch (requestError) {
      if (activeTicketIdRef.current === uploadTicketId) {
        setSelectionError(readApiError(requestError, "Die Fotoauswahl konnte nicht gespeichert werden."));
      }
    } finally {
      if (activeTicketIdRef.current === uploadTicketId) {
        setSelectionPendingPhotoId(null);
      }
    }
  }

  function openPhotoFilePicker(slotIndex: number): void {
    if (!canUseUploadSlot()) {
      return;
    }
    setUploadError(null);
    setUploadErrorSlotIndex(null);
    filePickerSlotRef.current = slotIndex;
    fileInputRef.current?.click();
  }

  async function uploadPhoto(file: File, slotIndex: number): Promise<void> {
    if (!canUseUploadSlot()) {
      return;
    }
    const candidate = validateExtraWorkPhotoFiles([file], photos.length)[0];
    if (!candidate || candidate.error) {
      setUploadError(candidate?.error ?? "Die Datei konnte nicht ausgewählt werden.");
      setUploadErrorSlotIndex(slotIndex);
      return;
    }

    const uploadSiteId = siteId;
    const uploadTicketId = ticket.id;
    const persistedPhotoCount = photos.length;
    const uploadToken = photoUploadSequenceRef.current + 1;
    photoUploadSequenceRef.current = uploadToken;
    photoUploadOperationRef.current = { token: uploadToken, ticketId: uploadTicketId };
    setUploadingSlotIndex(slotIndex);
    setDragOverSlotIndex(null);
    setUploadError(null);
    setUploadErrorSlotIndex(null);
    try {
      const upload = photoKind === "measurement" ? api.uploadSiteMeasurementBatchPhoto : api.uploadSiteExtraWorkTicketPhoto;
      const storedPhoto = await upload(
        uploadSiteId,
        uploadTicketId,
        candidate.file,
      );
      const nextPhotoCount = Math.min(persistedPhotoCount + 1, MAX_EXTRA_WORK_PHOTOS);
      onPhotoCountUpdated(uploadTicketId, nextPhotoCount);
      if (
        isMountedRef.current
        && activeTicketIdRef.current === uploadTicketId
        && photoUploadOperationRef.current?.token === uploadToken
      ) {
        setPhotos((current) => (
          current.some((photo) => photo.id === storedPhoto.id)
            ? current
            : [...current, storedPhoto].slice(0, MAX_EXTRA_WORK_PHOTOS)
        ));
      }
    } catch (requestError) {
      if (
        isMountedRef.current
        && activeTicketIdRef.current === uploadTicketId
        && photoUploadOperationRef.current?.token === uploadToken
      ) {
        setUploadError(readApiError(requestError, `${candidate.file.name} konnte nicht hochgeladen werden.`));
        setUploadErrorSlotIndex(slotIndex);
      }
    } finally {
      if (photoUploadOperationRef.current?.token === uploadToken) {
        photoUploadOperationRef.current = null;
      }
      if (
        isMountedRef.current
        && activeTicketIdRef.current === uploadTicketId
        && photoUploadOperationRef.current === null
      ) {
        setUploadingSlotIndex(null);
      }
    }
  }

  function handlePhotoSlotDragEnter(index: number, event: ReactDragEvent<HTMLButtonElement>): void {
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!canUseUploadSlot()) {
      event.dataTransfer.dropEffect = "none";
      return;
    }
    event.dataTransfer.dropEffect = "copy";
    setDragOverSlotIndex(index);
  }

  function handlePhotoSlotDragOver(index: number, event: ReactDragEvent<HTMLButtonElement>): void {
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = canUseUploadSlot() ? "copy" : "none";
    if (canUseUploadSlot() && dragOverSlotIndex !== index) {
      setDragOverSlotIndex(index);
    }
  }

  function handlePhotoSlotDragLeave(event: ReactDragEvent<HTMLButtonElement>): void {
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    setDragOverSlotIndex(null);
  }

  function handlePhotoSlotDrop(index: number, event: ReactDragEvent<HTMLButtonElement>): void {
    if (!containsDraggedFiles(event.dataTransfer.types)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setDragOverSlotIndex(null);
    const file = event.dataTransfer.files[0];
    if (file && canUseUploadSlot()) {
      void uploadPhoto(file, index);
    }
  }

  return (
    <section
      className="project-extra-work-photo-preview"
      aria-busy={isLoading || uploadingSlotIndex !== null}
      aria-label={photoKind === "measurement" ? "Fotos zum Aufmaß" : "Fotos zum Zusatzauftrag"}
    >
      <div className="project-extra-work-photo-list">
        {photoSlots.map((photo, index) => (
          photo ? (
            <ExtraWorkOverviewThumbnail
              key={photo.id}
              photoKind={photoKind}
              siteId={siteId}
              ticketId={ticket.id}
              photo={photo}
              includeDeleted={includeDeleted}
              onOpen={openPhotoPreview}
              onToggleSelection={togglePhotoSelection}
              selectionPending={selectionPendingPhotoId === photo.id}
            />
          ) : (
            canUpload && !isLoading && !hasError ? (
              <button
                key={`photo-placeholder-${index + 1}`}
                aria-busy={uploadingSlotIndex === index}
                aria-disabled={isUploadBlocked}
                aria-label={`Foto hinzufügen, Platz ${index + 1} von ${MAX_EXTRA_WORK_PHOTOS}`}
                className={`project-extra-work-photo project-extra-work-photo-placeholder project-extra-work-photo-upload${dragOverSlotIndex === index ? " is-drag-over" : ""}${uploadingSlotIndex === index ? " is-uploading" : ""}${uploadErrorSlotIndex === index ? " is-error" : ""}`}
                type="button"
                onClick={() => openPhotoFilePicker(index)}
                onDragEnter={(event) => handlePhotoSlotDragEnter(index, event)}
                onDragOver={(event) => handlePhotoSlotDragOver(index, event)}
                onDragLeave={handlePhotoSlotDragLeave}
                onDragEnd={() => setDragOverSlotIndex(null)}
                onDrop={(event) => handlePhotoSlotDrop(index, event)}
              >
                {uploadingSlotIndex === index ? (
                  <>
                    <span className="project-extra-work-photo-upload-spinner" aria-hidden="true" />
                    <small>Wird hochgeladen…</small>
                  </>
                ) : (
                  <>
                    <Plus aria-hidden="true" size={24} />
                    <small>{uploadErrorSlotIndex === index ? "Erneut versuchen" : "Foto hinzufügen"}</small>
                  </>
                )}
              </button>
            ) : (
              <span
                key={`photo-placeholder-${index + 1}`}
                className="project-extra-work-photo project-extra-work-photo-placeholder"
                role="img"
                aria-label={`Freier Fotoplatz ${index + 1} von ${MAX_EXTRA_WORK_PHOTOS}`}
              />
            )
          )
        ))}
      </div>
      <input
        ref={fileInputRef}
        accept={EXTRA_WORK_PHOTO_ACCEPT}
        aria-hidden="true"
        className="sr-only"
        tabIndex={-1}
        type="file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const slotIndex = filePickerSlotRef.current ?? photos.length;
          event.target.value = "";
          filePickerSlotRef.current = null;
          if (file) {
            void uploadPhoto(file, slotIndex);
          }
        }}
      />
      {isLoading ? <span className="sr-only" role="status">Fotovorschau wird geladen…</span> : null}
      {hasError ? <span className="project-extra-work-photo-feedback is-error" role="status">Fotovorschau nicht verfügbar.</span> : null}
      {uploadError ? <span className="project-extra-work-photo-feedback is-error" role="alert">{uploadError}</span> : null}
      {photoKind === "measurement" && !canUpload && !isLoading && !hasError && photos.length === 0 ? <span className="sr-only">Keine Fotos vorhanden.</span> : null}
      {photoKind === "extra-work" && photos.length > 0 ? (
        <span aria-live="polite" className="sr-only" role="status">
          {photos.filter((photo) => photo.customer_document_selected).length} von {photos.length} Fotos werden im Dokument verwendet
        </span>
      ) : null}
      {selectionError ? <span className="project-extra-work-photo-feedback is-error" role="alert">{selectionError}</span> : null}
      {selectedPhoto ? (
        <ExtraWorkOverviewPhotoModal
          key={ticket.id}
          photoKind={photoKind}
          includeDeleted={includeDeleted}
          initialPhotoId={selectedPhoto.id}
          photos={photos}
          originalPhotoCache={originalPhotoCache}
          siteId={siteId}
          ticketId={ticket.id}
          onClose={closePhotoPreview}
        />
      ) : null}
    </section>
  );
}

function ExtraWorkOverviewThumbnail({
  siteId,
  ticketId,
  photo,
  includeDeleted,
  onOpen,
  onToggleSelection,
  selectionPending,
  photoKind = "extra-work",
}: {
  siteId: number;
  ticketId: number;
  photo: OverviewPhoto;
  includeDeleted: boolean;
  onOpen: (photo: OverviewPhoto, opener: HTMLButtonElement) => void;
  onToggleSelection: (photo: OverviewPhoto) => void;
  selectionPending: boolean;
  photoKind?: OverviewPhotoKind;
}) {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    void loadExtraWorkOverviewThumbnail(
      siteId,
      ticketId,
      photo.id,
      includeDeleted,
      () => (photoKind === "measurement" ? api.siteMeasurementBatchPhotoThumbnail : api.siteExtraWorkTicketPhotoThumbnail)(
        siteId,
        ticketId,
        photo.id,
        { includeDeleted },
      ),
      photoKind,
    )
      .then((blob) => {
        if (!active) {
          return;
        }
        objectUrl = window.URL.createObjectURL(blob);
        setThumbnailUrl(objectUrl);
      })
      .catch(() => {
        if (active) {
          setHasError(true);
        }
      });
    return () => {
      active = false;
      if (objectUrl) {
        window.URL.revokeObjectURL(objectUrl);
      }
    };
  }, [includeDeleted, photo.id, siteId, ticketId, photoKind]);

  const accessibleName = photo.caption?.trim()
    ? `Foto: ${photo.caption.trim()}`
    : `Foto: ${photo.filename}`;
  const selectionLabel = photo.customer_document_selected
    ? "Aus PDF und E-Mail ausschließen"
    : "In PDF und E-Mail verwenden";
  return (
    <div className={`project-extra-work-photo-wrap${photoKind === "measurement" || photo.customer_document_selected ? "" : " is-excluded"}`}>
    <button
      aria-haspopup="dialog"
      className={`project-extra-work-photo project-extra-work-photo-trigger${hasError ? " has-error" : ""}`}
      title={`${photo.filename} in Großansicht öffnen`}
      type="button"
      onClick={(event) => onOpen(photo, event.currentTarget)}
    >
      {thumbnailUrl ? (
        <img src={thumbnailUrl} alt={accessibleName} loading="eager" decoding="async" />
      ) : (
        <span aria-label={hasError ? `${accessibleName} – Vorschau nicht verfügbar` : `${accessibleName} – wird geladen`} role="img">
          <FileImage aria-hidden="true" size={20} />
        </span>
      )}
    </button>
      {photoKind === "extra-work" ? <button
        aria-label={`${selectionLabel}: ${photo.filename}`}
        aria-busy={selectionPending}
        aria-pressed={photo.customer_document_selected}
        className="project-extra-work-photo-selection-badge"
        disabled={selectionPending}
        title={selectionLabel}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onToggleSelection(photo);
        }}
      >
        {selectionPending ? "…" : photo.customer_document_selected ? <Check aria-hidden="true" size={15} /> : "○"}
      </button> : null}
      {photoKind === "extra-work" && !photo.customer_document_selected ? <span className="project-extra-work-photo-selection-label">Nicht in PDF / E-Mail</span> : null}
    </div>
  );
}

function ExtraWorkOverviewPhotoModal({
  includeDeleted,
  initialPhotoId,
  photos,
  originalPhotoCache,
  siteId,
  ticketId,
  onClose,
  photoKind = "extra-work",
}: {
  includeDeleted: boolean;
  initialPhotoId: number;
  photos: OverviewPhoto[];
  originalPhotoCache: ExtraWorkPhotoOriginalCache;
  siteId: number;
  ticketId: number;
  onClose: () => void;
  photoKind?: OverviewPhotoKind;
}) {
  const [activePhotoIndex, setActivePhotoIndex] = useState(() => {
    const initialIndex = photos.findIndex((photo) => photo.id === initialPhotoId);
    return initialIndex >= 0 ? initialIndex : 0;
  });
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => originalPhotoCache.get(initialPhotoId) === null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(EXTRA_WORK_PHOTO_MIN_ZOOM);
  const [pan, setPan] = useState<ExtraWorkPhotoPoint>({ x: 0, y: 0 });
  const dialogRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const zoomRef = useRef(EXTRA_WORK_PHOTO_MIN_ZOOM);
  const panRef = useRef<ExtraWorkPhotoPoint>({ x: 0, y: 0 });
  const pointerPositionsRef = useRef(new Map<number, ExtraWorkPhotoPoint>());
  const panGestureRef = useRef<{
    pointerId: number;
    startPointer: ExtraWorkPhotoPoint;
    startPan: ExtraWorkPhotoPoint;
  } | null>(null);
  const pinchGestureRef = useRef<{
    startCenter: ExtraWorkPhotoPoint;
    startDistance: number;
    startPan: ExtraWorkPhotoPoint;
    startZoom: number;
  } | null>(null);
  const safariGestureStartZoomRef = useRef<number | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const isTopModal = useMobileModalStack(true);
  const activePhoto = photos[activePhotoIndex] ?? photos[0];
  const accessibleName = activePhoto.caption?.trim()
    ? `Foto: ${activePhoto.caption.trim()}`
    : `Foto: ${activePhoto.filename}`;
  const canShowPrevious = activePhotoIndex > 0;
  const canShowNext = activePhotoIndex < photos.length - 1;

  const updatePan = useCallback((nextPan: ExtraWorkPhotoPoint, nextZoom = zoomRef.current) => {
    const stageBounds = stageRef.current?.getBoundingClientRect();
    const clamped = clampExtraWorkPhotoPan(
      nextPan,
      nextZoom,
      stageBounds?.width ?? 0,
      stageBounds?.height ?? 0,
    );
    panRef.current = clamped;
    setPan(clamped);
  }, []);

  const updateZoom = useCallback((nextZoom: number) => {
    const clamped = clampExtraWorkPhotoZoom(nextZoom);
    zoomRef.current = clamped;
    setZoom(clamped);
    updatePan(panRef.current, clamped);
  }, [updatePan]);

  const resetViewer = useCallback(() => {
    zoomRef.current = EXTRA_WORK_PHOTO_MIN_ZOOM;
    panRef.current = { x: 0, y: 0 };
    pointerPositionsRef.current.clear();
    panGestureRef.current = null;
    pinchGestureRef.current = null;
    safariGestureStartZoomRef.current = null;
    setZoom(EXTRA_WORK_PHOTO_MIN_ZOOM);
    setPan({ x: 0, y: 0 });
  }, []);

  const navigatePhoto = useCallback((direction: -1 | 1) => {
    setActivePhotoIndex((current) => {
      const next = Math.min(photos.length - 1, Math.max(0, current + direction));
      if (next !== current) {
        resetViewer();
      }
      return next;
    });
  }, [photos.length, resetViewer]);

  useLayoutEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const requestWasAlreadyCached = originalPhotoCache.contains(activePhoto.id);

    resetViewer();
    setImageUrl(null);
    setError(null);
    const cachedBlob = originalPhotoCache.get(activePhoto.id);
    if (cachedBlob) {
      objectUrl = window.URL.createObjectURL(cachedBlob);
      setImageUrl(objectUrl);
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }
    if (!cachedBlob) {
      void originalPhotoCache.load(activePhoto.id, (signal) => (photoKind === "measurement" ? api.siteMeasurementBatchPhotoContent : api.siteExtraWorkTicketPhotoContent)(
        siteId,
        ticketId,
        activePhoto.id,
        { includeDeleted, signal },
      ))
      .then((blob) => {
        if (!active) {
          return;
        }
        objectUrl = window.URL.createObjectURL(blob);
        setImageUrl(objectUrl);
        setIsLoading(false);
      })
      .catch((requestError) => {
        if (active && !(requestError instanceof DOMException && requestError.name === "AbortError")) {
          setError("Das Originalfoto konnte nicht geladen werden.");
          setIsLoading(false);
        }
      });
    }

    return () => {
      active = false;
      if (!requestWasAlreadyCached && !cachedBlob) {
        originalPhotoCache.abort(activePhoto.id);
      }
      if (objectUrl) {
        window.URL.revokeObjectURL(objectUrl);
      }
    };
  }, [activePhoto.id, includeDeleted, originalPhotoCache, resetViewer, siteId, ticketId, photoKind]);

  useEffect(() => {
    if (!isTopModal) {
      return undefined;
    }
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "ArrowLeft" && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (canShowPrevious) {
          navigatePhoto(-1);
        }
        return;
      }
      if (event.key === "ArrowRight" && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (canShowNext) {
          navigatePhoto(1);
        }
        return;
      }
      if (event.key === "Tab") {
        const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ) ?? []).filter((element) => !element.hasAttribute("inert"));
        if (focusable.length === 0) {
          event.preventDefault();
          closeButtonRef.current?.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [canShowNext, canShowPrevious, isTopModal, navigatePhoto, onClose]);

  const handleWheel = useCallback((event: globalThis.WheelEvent): void => {
    if (!imageUrl || (event.target instanceof Element && event.target.closest("button"))) {
      return;
    }
    const interaction = resolveExtraWorkPhotoWheelGesture(zoomRef.current, {
      ctrlKey: event.ctrlKey,
      deltaMode: event.deltaMode,
      deltaY: event.deltaY,
    });
    if (interaction.preventDefault && event.cancelable) {
      event.preventDefault();
    }
    if (interaction.nextZoom === zoomRef.current) {
      return;
    }
    updateZoom(interaction.nextZoom);
  }, [imageUrl, updateZoom]);

  const handleSafariGestureStart = useCallback((event: Event): void => {
    if (!imageUrl || (event.target instanceof Element && event.target.closest("button"))) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    safariGestureStartZoomRef.current = zoomRef.current;
  }, [imageUrl]);

  const handleSafariGestureChange = useCallback((event: Event): void => {
    const startZoom = safariGestureStartZoomRef.current;
    if (startZoom === null || !imageUrl) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    const scale = "scale" in event && typeof event.scale === "number" ? event.scale : 1;
    updateZoom(getExtraWorkPhotoSafariGestureZoom(startZoom, scale));
  }, [imageUrl, updateZoom]);

  const handleSafariGestureEnd = useCallback((event: Event): void => {
    if (safariGestureStartZoomRef.current === null) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    safariGestureStartZoomRef.current = null;
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) {
      return undefined;
    }
    const listenerOptions = { capture: true, passive: false } as const;
    stage.addEventListener("wheel", handleWheel, listenerOptions);
    stage.addEventListener("gesturestart", handleSafariGestureStart, listenerOptions);
    stage.addEventListener("gesturechange", handleSafariGestureChange, listenerOptions);
    stage.addEventListener("gestureend", handleSafariGestureEnd, listenerOptions);
    return () => {
      stage.removeEventListener("wheel", handleWheel, listenerOptions);
      stage.removeEventListener("gesturestart", handleSafariGestureStart, listenerOptions);
      stage.removeEventListener("gesturechange", handleSafariGestureChange, listenerOptions);
      stage.removeEventListener("gestureend", handleSafariGestureEnd, listenerOptions);
      safariGestureStartZoomRef.current = null;
    };
  }, [handleSafariGestureChange, handleSafariGestureEnd, handleSafariGestureStart, handleWheel]);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (
      !imageUrl
      || (event.target instanceof Element && event.target.closest("button"))
      || (event.pointerType === "mouse" && event.button !== 0)
    ) {
      return;
    }
    const pointer = { x: event.clientX, y: event.clientY };
    pointerPositionsRef.current.set(event.pointerId, pointer);
    if (event.pointerType === "touch") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const pointers = Array.from(pointerPositionsRef.current.values());
    if (pointers.length >= 2) {
      const [first, second] = pointers;
      const startDistance = getExtraWorkPhotoPointerDistance(first, second);
      if (startDistance > 0) {
        event.preventDefault();
        pinchGestureRef.current = {
          startCenter: getExtraWorkPhotoPointerCenter(first, second),
          startDistance,
          startPan: panRef.current,
          startZoom: zoomRef.current,
        };
        panGestureRef.current = null;
      }
      return;
    }
    if (zoomRef.current > EXTRA_WORK_PHOTO_MIN_ZOOM) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panGestureRef.current = {
        pointerId: event.pointerId,
        startPointer: pointer,
        startPan: panRef.current,
      };
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    if (!pointerPositionsRef.current.has(event.pointerId)) {
      return;
    }
    const pointer = { x: event.clientX, y: event.clientY };
    pointerPositionsRef.current.set(event.pointerId, pointer);
    const pointers = Array.from(pointerPositionsRef.current.values());
    const pinchGesture = pinchGestureRef.current;
    if (pinchGesture && pointers.length >= 2) {
      const [first, second] = pointers;
      event.preventDefault();
      const center = getExtraWorkPhotoPointerCenter(first, second);
      const distance = getExtraWorkPhotoPointerDistance(first, second);
      const nextZoom = clampExtraWorkPhotoZoom(
        pinchGesture.startZoom * distance / pinchGesture.startDistance,
      );
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
      updatePan({
        x: pinchGesture.startPan.x + center.x - pinchGesture.startCenter.x,
        y: pinchGesture.startPan.y + center.y - pinchGesture.startCenter.y,
      }, nextZoom);
      return;
    }
    const panGesture = panGestureRef.current;
    if (panGesture?.pointerId === event.pointerId && zoomRef.current > EXTRA_WORK_PHOTO_MIN_ZOOM) {
      event.preventDefault();
      updatePan({
        x: panGesture.startPan.x + pointer.x - panGesture.startPointer.x,
        y: panGesture.startPan.y + pointer.y - panGesture.startPointer.y,
      });
    }
  }

  function finishPointerGesture(event: ReactPointerEvent<HTMLDivElement>): void {
    pointerPositionsRef.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    pinchGestureRef.current = null;
    panGestureRef.current = null;
    const remaining = Array.from(pointerPositionsRef.current.entries())[0];
    if (remaining && zoomRef.current > EXTRA_WORK_PHOTO_MIN_ZOOM) {
      panGestureRef.current = {
        pointerId: remaining[0],
        startPointer: remaining[1],
        startPan: panRef.current,
      };
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      aria-hidden={!isTopModal}
      className="project-extra-work-photo-modal-backdrop"
      data-mobile-modal-active={isTopModal}
      inert={!isTopModal}
      role="presentation"
      onPointerDown={(event) => {
        if (isTopModal && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        aria-describedby={descriptionId}
        aria-labelledby={titleId}
        aria-modal="true"
        className="project-extra-work-photo-modal"
        ref={dialogRef}
        role="dialog"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="project-extra-work-photo-modal-header">
          <div>
            <h2 id={titleId}>Fotoansicht</h2>
            <p id={descriptionId} title={activePhoto.filename}>{activePhoto.filename}</p>
          </div>
          <button
            aria-label="Fotoansicht schließen"
            className="project-extra-work-photo-modal-close"
            ref={closeButtonRef}
            title="Schließen"
            type="button"
            onClick={onClose}
          >
            <X aria-hidden="true" size={22} />
          </button>
        </header>
        <div
          aria-busy={isLoading}
          aria-label="Bildfläche – Mausrad oder Zwei-Finger-Geste zum Zoomen, Ziehen zum Verschieben"
          className={`project-extra-work-photo-modal-stage${imageUrl ? " is-interactive" : ""}${zoom > EXTRA_WORK_PHOTO_MIN_ZOOM ? " is-zoomed" : ""}`}
          ref={stageRef}
          role="group"
          onPointerCancel={finishPointerGesture}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointerGesture}
        >
          {isLoading ? (
            <span className="project-extra-work-photo-modal-loading" role="status">
              <span aria-hidden="true" />
              Originalfoto wird geladen…
            </span>
          ) : null}
          {error ? <p className="project-extra-work-photo-modal-error" role="alert">{error}</p> : null}
          {imageUrl ? (
            <img
              alt={accessibleName}
              draggable={false}
              src={imageUrl}
              style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
              onDragStart={(event) => event.preventDefault()}
            />
          ) : null}
          <button
            aria-label="Vorheriges Foto"
            className="project-extra-work-photo-modal-nav is-previous"
            disabled={!canShowPrevious}
            title="Vorheriges Foto (Pfeiltaste links)"
            type="button"
            onClick={() => navigatePhoto(-1)}
          >
            <ChevronLeft aria-hidden="true" size={24} />
          </button>
          <button
            aria-label="Nächstes Foto"
            className="project-extra-work-photo-modal-nav is-next"
            disabled={!canShowNext}
            title="Nächstes Foto (Pfeiltaste rechts)"
            type="button"
            onClick={() => navigatePhoto(1)}
          >
            <ChevronRight aria-hidden="true" size={24} />
          </button>
          <div className="project-extra-work-photo-modal-zoom-controls" aria-label="Bildvergrößerung" role="group">
            <button
              aria-label="Verkleinern"
              disabled={zoom <= EXTRA_WORK_PHOTO_MIN_ZOOM}
              title="Verkleinern"
              type="button"
              onClick={() => updateZoom(stepExtraWorkPhotoZoom(zoomRef.current, -1))}
            >
              <Minus aria-hidden="true" size={17} />
            </button>
            <button
              aria-label={`Zoom zurücksetzen, aktuell ${Math.round(zoom * 100)} Prozent`}
              disabled={zoom <= EXTRA_WORK_PHOTO_MIN_ZOOM && pan.x === 0 && pan.y === 0}
              className="project-extra-work-photo-modal-zoom-reset"
              title="Auf Einpassen zurücksetzen"
              type="button"
              onClick={resetViewer}
            >
              <RotateCcw aria-hidden="true" size={15} />
              <span>{Math.round(zoom * 100)} %</span>
            </button>
            <button
              aria-label="Vergrößern"
              disabled={zoom >= EXTRA_WORK_PHOTO_MAX_ZOOM}
              title="Vergrößern"
              type="button"
              onClick={() => updateZoom(stepExtraWorkPhotoZoom(zoomRef.current, 1))}
            >
              <Plus aria-hidden="true" size={17} />
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}


function MeasurementTab({
  markUserId,
  site,
  siteNumber,
  activeSubtab,
  onSubtabChange,
  bases,
  catalogItems,
  canCreateBatch,
  canPromoteStatus,
  timesheet,
  timeAnalysis,
  timeAnalysisLoading,
  timeAnalysisError,
  canHideItems,
  isLoading,
  error,
  isImporting,
  importMessage,
  importError,
  hideError,
  hidingItemId,
  onImport,
  onUpdateBase,
  onActivateBase,
  onDeleteBase,
  onHideItem,
  onRetry,
  onRetryTimeAnalysis,
  batches,
  onBatchPhotoCountUpdated,
  onLabelBatch,
  measurementWorkers,
  measurementWorkersLoading,
  measurementWorkersError,
  workerHeadCount,
  batchesLoading,
  archiveSwitching,
  batchesError,
  selectedBatch,
  batchItems,
  batchItemsLoading,
  reviewMessage,
  reviewError,
  reviewActionLoading,
  statusActionId,
  archiveMode,
  onRetryBatches,
  onLoadMeasurementWorkers,
  onCreateBatch,
  onToggleArchive,
  onSelectBatch,
  onBackToBatchList,
  onMarkBilled,
  onRollbackStatus,
  onMarkReviewed,
  onToggleBatchInvoiced,
  onPromoteStatus,
  onDeleteBatch,
  onRestoreBatch,
  onUpdateEntry,
  onCreateArea,
  onRenameArea,
  onCreateEntry,
  onCreateFreeItem,
  onUpdateFreeItem,
  onDeleteFreeItem,
  onExportPdf,
}: {
  siteNumber: string | null;
  site: Site;
  activeSubtab: MeasurementSubtab;
  onSubtabChange: (subtab: MeasurementSubtab) => void;
  bases: MeasurementBase[];
  catalogItems: MeasurementItem[];
  canCreateBatch: boolean;
  canPromoteStatus: boolean;
  timesheet: MeasurementTimesheet | null;
  timeAnalysis: MeasurementTimeAnalysis | null;
  timeAnalysisLoading: boolean;
  timeAnalysisError: string | null;
  canHideItems: boolean;
  isLoading: boolean;
  error: string | null;
  isImporting: boolean;
  importMessage: string | null;
  importError: string | null;
  hideError: string | null;
  hidingItemId: number | null;
  onImport: (file: File, options: MeasurementImportOptions) => Promise<void>;
  onUpdateBase: (base: MeasurementBase, payload: MeasurementBaseUpdate) => void;
  onActivateBase: (base: MeasurementBase) => void;
  onDeleteBase: (base: MeasurementBase) => void;
  onHideItem: (measurementItemId: number) => void;
  onRetry: () => void;
  onRetryTimeAnalysis: () => void;
  batches: MobileMeasurementBatch[];
  onBatchPhotoCountUpdated: (batchId: number, photoCount: number) => void;
  onLabelBatch: (batch: MobileMeasurementBatch, label: string) => Promise<void>;
  markUserId?: number;
  measurementWorkers: MeasurementWorkerOption[];
  measurementWorkersLoading: boolean;
  measurementWorkersError: string | null;
  workerHeadCount: number;
  batchesLoading: boolean;
  archiveSwitching?: boolean;
  batchesError: string | null;
  selectedBatch: MobileMeasurementBatch | null;
  batchItems: MobileMeasurementItem[];
  batchItemsLoading: boolean;
  reviewMessage: string | null;
  reviewError: string | null;
  reviewActionLoading: boolean;
  statusActionId: number | null;
  archiveMode: boolean;
  onRetryBatches: () => void;
  onLoadMeasurementWorkers: () => void;
  onCreateBatch: (payload: OfficeMeasurementBatchPayload) => Promise<MobileMeasurementBatch>;
  onToggleArchive: () => void;
  onSelectBatch: (batch: MobileMeasurementBatch) => void;
  onBackToBatchList: () => void;
  onMarkBilled: (batch: MobileMeasurementBatch) => void;
  onRollbackStatus: (batch: MobileMeasurementBatch) => void;
  onMarkReviewed: (batch: MobileMeasurementBatch) => void;
  onToggleBatchInvoiced: (batch: MobileMeasurementBatch) => void;
  onPromoteStatus: (batch: MobileMeasurementBatch, status: MeasurementManualStatus) => void;
  onDeleteBatch: (batch: MobileMeasurementBatch) => Promise<void>;
  onRestoreBatch: (batch: MobileMeasurementBatch) => Promise<void>;
  onUpdateEntry: (batch: MobileMeasurementBatch, entryId: number, payload: { area_or_comment: string; quantity: number }) => Promise<void>;
  onCreateArea: (batch: MobileMeasurementBatch, label: string, rowIndex: number) => Promise<void>;
  onRenameArea: (batch: MobileMeasurementBatch, previous: string, replacement: string) => Promise<void>;
  onCreateEntry: (batch: MobileMeasurementBatch, measurementItemId: number, payload: { area_or_comment: string; quantity: number }) => Promise<void>;
  onCreateFreeItem: (batch: MobileMeasurementBatch, payload: MobileMeasurementFreeItemPayload) => Promise<MobileMeasurementItem>;
  onUpdateFreeItem: (batch: MobileMeasurementBatch, measurementItemId: number, payload: MeasurementItemUpdatePayload) => Promise<MobileMeasurementItem>;
  onDeleteFreeItem: (batch: MobileMeasurementBatch, measurementItemId: number) => Promise<void>;
  onExportPdf: (batch: MobileMeasurementBatch, mode: MeasurementPdfMode) => Promise<void>;
}) {
  const selectableBases = useMemo(
    () => bases.filter((base) => base.status !== "closed" && base.status !== "archived"),
    [bases],
  );
  const defaultBase = useMemo(
    () => selectableBases.find((base) => base.status === "active" && base.released_to_mobile) ?? selectableBases[0] ?? null,
    [selectableBases],
  );
  const projectPositionSuggestions = useMemo<MeasurementPositionSuggestion[]>(
    () => buildMeasurementPositionCatalog(catalogItems).map((item) => ({
      ...item,
      linkedItem: {
        id: item.id,
        position: item.position,
      },
    })),
    [catalogItems],
  );
  const [importMode, setImportMode] = useState<MeasurementImportOptions["importMode"]>(defaultBase ? "append_existing" : "create_new");
  const [selectedBaseId, setSelectedBaseId] = useState<number | null>(defaultBase?.id ?? null);
  const [newBaseName, setNewBaseName] = useState(MEASUREMENT_IMPORT_DEFAULT_NAME);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isDropTargetActive, setIsDropTargetActive] = useState(false);
  const [fileSelectionError, setFileSelectionError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultBase && selectedBaseId === null) {
      setSelectedBaseId(defaultBase.id);
      setImportMode("append_existing");
    }
    if (!defaultBase && importMode === "append_existing") {
      setImportMode("create_new");
      setSelectedBaseId(null);
    }
  }, [defaultBase, importMode, selectedBaseId]);

  function resetImportDialog() {
    setPendingFile(null);
    setIsImportDialogOpen(false);
    setDialogError(null);
    setFileSelectionError(null);
    setIsDropTargetActive(false);
  }

  function openImportDialog(file: File) {
    if (!isPdfFile(file)) {
      setFileSelectionError("Bitte eine PDF-Datei auswählen oder ablegen.");
      return;
    }
    setPendingFile(file);
    setImportMode(defaultBase ? "append_existing" : "create_new");
    setSelectedBaseId(defaultBase?.id ?? null);
    setNewBaseName(MEASUREMENT_IMPORT_DEFAULT_NAME);
    setDialogError(null);
    setFileSelectionError(null);
    setIsImportDialogOpen(true);
  }

  async function submitImport() {
    if (!pendingFile || isImporting) {
      return;
    }
    if (importMode === "append_existing" && selectedBaseId === null) {
      setDialogError("Bitte ein Aufmaßblatt auswählen.");
      return;
    }
    if (importMode === "create_new" && !newBaseName.trim()) {
      setDialogError("Bitte einen Namen für das neue Aufmaßblatt eintragen.");
      return;
    }

    try {
      await onImport(pendingFile, {
        importMode,
        measurementBaseId: importMode === "append_existing" ? selectedBaseId : null,
        measurementBaseName: importMode === "create_new" ? newBaseName : null,
      });
      resetImportDialog();
    } catch {
      setDialogError("Zeitenliste konnte nicht importiert werden. Bitte die Angaben prüfen.");
    }
  }

  return (
    <div className={`project-record-tab-panel${activeSubtab === "bases" ? " is-measurement-bases-panel" : ""}`}>
      <div className="project-record-subtab-bar">
        <div className="project-record-subtabs" role="tablist" aria-label="Aufmaß Bereiche">
          {measurementSubtabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeSubtab === tab.key}
              className={activeSubtab === tab.key ? "is-active" : ""}
              onClick={() => onSubtabChange(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <label
          className={`secondary-action project-upload-action measurement-import-drop-action${isImporting ? " is-disabled" : ""}${isDropTargetActive ? " is-drop-target" : ""}`}
          onDragEnter={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!isImporting) {
              setIsDropTargetActive(true);
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setIsDropTargetActive(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setIsDropTargetActive(false);
            const file = event.dataTransfer.files?.[0];
            if (file) {
              openImportDialog(file);
            }
          }}
        >
          <UploadCloud aria-hidden="true" size={15} />
          <span>{isDropTargetActive ? "PDF hier ablegen" : "Zeitenliste importieren"}</span>
          <input
            className="project-upload-input"
            type="file"
            accept="application/pdf,.pdf"
            disabled={isImporting}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                openImportDialog(file);
                event.target.value = "";
              }
            }}
          />
        </label>
      </div>

      {activeSubtab === "timesheet" ? (
        <MeasurementTimesheetPanel
          timesheet={timesheet}
          catalogItems={catalogItems}
          workerHeadCount={workerHeadCount}
          isLoading={isLoading}
          error={error}
          fileSelectionError={fileSelectionError}
          isImportDialogOpen={isImportDialogOpen}
          importMessage={importMessage}
          importError={importError}
          canHideItems={canHideItems}
          hideError={hideError}
          hidingItemId={hidingItemId}
          onRetry={onRetry}
          onHideItem={onHideItem}
        />
      ) : null}

      {activeSubtab === "review" ? (
        <MeasurementReviewPanel
          markUserId={markUserId}
          site={site}
          siteNumber={siteNumber}
          projectPositionSuggestions={projectPositionSuggestions}
          canCreateBatch={canCreateBatch}
          canPromoteStatus={canPromoteStatus}
          batches={batches}
          onBatchPhotoCountUpdated={onBatchPhotoCountUpdated}
          onLabelBatch={onLabelBatch}
          measurementWorkers={measurementWorkers}
          measurementWorkersLoading={measurementWorkersLoading}
          measurementWorkersError={measurementWorkersError}
          batchesLoading={batchesLoading}
          archiveSwitching={archiveSwitching}
          batchesError={batchesError}
          selectedBatch={selectedBatch}
          batchItems={batchItems}
          batchItemsLoading={batchItemsLoading}
          reviewMessage={reviewMessage}
          reviewError={reviewError}
          reviewActionLoading={reviewActionLoading}
          statusActionId={statusActionId}
          archiveMode={archiveMode}
          onRetryBatches={onRetryBatches}
          onLoadMeasurementWorkers={onLoadMeasurementWorkers}
          onCreateBatch={onCreateBatch}
          onToggleArchive={onToggleArchive}
          onSelectBatch={onSelectBatch}
          onBackToBatchList={onBackToBatchList}
          onMarkBilled={onMarkBilled}
          onRollbackStatus={onRollbackStatus}
          onMarkReviewed={onMarkReviewed}
          onToggleBatchInvoiced={onToggleBatchInvoiced}
          onPromoteStatus={onPromoteStatus}
          onDeleteBatch={onDeleteBatch}
          onRestoreBatch={onRestoreBatch}
          onUpdateEntry={onUpdateEntry}
          onCreateArea={onCreateArea}
          onRenameArea={onRenameArea}
          onCreateEntry={onCreateEntry}
          onCreateFreeItem={onCreateFreeItem}
          onUpdateFreeItem={onUpdateFreeItem}
          onDeleteFreeItem={onDeleteFreeItem}
          onExportPdf={onExportPdf}
        />
      ) : null}

      {activeSubtab === "time-analysis" ? (
        <MeasurementTimeAnalysisPanel
          analysis={timeAnalysis}
          isLoading={timeAnalysisLoading}
          error={timeAnalysisError}
          onRetry={onRetryTimeAnalysis}
        />
      ) : null}

      {activeSubtab === "bases" ? (
        <MeasurementBasesPanel
          bases={bases}
          message={importMessage}
          error={importError}
          onUpdateBase={onUpdateBase}
          onActivateBase={onActivateBase}
          onDeleteBase={onDeleteBase}
        />
      ) : null}

      {isImportDialogOpen && pendingFile ? (
        <MeasurementImportDialog
          fileName={pendingFile.name}
          mode={importMode}
          bases={selectableBases.map((base) => ({ id: base.id, name: formatMeasurementBaseName(base) }))}
          hasExistingBase={bases.length > 0}
          selectedBaseId={selectedBaseId}
          newBaseName={newBaseName}
          pending={isImporting}
          error={dialogError || importError}
          onMode={setImportMode}
          onBase={setSelectedBaseId}
          onName={setNewBaseName}
          onClose={resetImportDialog}
          onSubmit={submitImport}
        />
      ) : null}
    </div>
  );
}

function MeasurementTimesheetPanel({
  timesheet,
  catalogItems,
  workerHeadCount,
  isLoading,
  error,
  fileSelectionError,
  isImportDialogOpen,
  importMessage,
  importError,
  canHideItems,
  onRetry,
  hideError,
  hidingItemId,
  onHideItem,
}: {
  timesheet: MeasurementTimesheet | null;
  catalogItems: MeasurementItem[];
  workerHeadCount: number;
  isLoading: boolean;
  error: string | null;
  fileSelectionError: string | null;
  isImportDialogOpen: boolean;
  importMessage: string | null;
  importError: string | null;
  canHideItems: boolean;
  onRetry: () => void;
  hideError: string | null;
  hidingItemId: number | null;
  onHideItem: (measurementItemId: number) => void;
}) {
  const [activePositionGroupKey, setActivePositionGroupKey] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [isTableRenderReady, setIsTableRenderReady] = useState(false);
  const [tableViewport, setTableViewport] = useState({
    firstVisibleRow: 0,
    height: MEASUREMENT_TIMESHEET_DEFAULT_VIEWPORT_HEIGHT,
  });
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const tableScrollFrameRef = useRef<number | null>(null);
  const tableRenderStartedAtRef = useRef<number | null>(null);
  const tableResetKeyRef = useRef<string | null>(null);

  const updateTableViewport = useCallback(() => {
    const element = tableWrapRef.current;
    if (!element) {
      return;
    }

    const nextViewport = {
      firstVisibleRow: Math.max(0, Math.floor(element.scrollTop / MEASUREMENT_TIMESHEET_ROW_HEIGHT)),
      height: element.clientHeight || MEASUREMENT_TIMESHEET_DEFAULT_VIEWPORT_HEIGHT,
    };

    setTableViewport((currentViewport) => (
      currentViewport.firstVisibleRow === nextViewport.firstVisibleRow
        && Math.abs(currentViewport.height - nextViewport.height) < 1
        ? currentViewport
        : nextViewport
    ));
  }, []);

  const handleTableScroll = useCallback(() => {
    if (tableScrollFrameRef.current !== null) {
      return;
    }

    tableScrollFrameRef.current = window.requestAnimationFrame(() => {
      tableScrollFrameRef.current = null;
      updateTableViewport();
    });
  }, [updateTableViewport]);

  const projectPositionRows = useMemo(() => {
    const startedAt = startMeasurementTimesheetPerformanceTiming();
    const rows = (timesheet?.rows ?? []).map((row) => {
      const plannedQuantity = getMeasurementNumericValue(row.target_quantity);
      const measuredQuantity = getMeasurementNumericValue(row.measured_quantity);

      return {
        positionId: row.position_id,
        positionNumber: row.position_number,
        description: row.description,
        searchText: row.search_text || `${row.position_number} ${row.description ?? ""}`.toLocaleLowerCase("de-DE"),
        unit: row.unit,
        plannedQuantity,
        hasPlannedQuantity: plannedQuantity > 0,
        measuredQuantity,
        minutesPerUnit: getMeasurementNumericValue(row.minutes_per_unit),
        plannedMinutes: getMeasurementNumericValue(row.planned_minutes),
        measuredMinutes: getMeasurementNumericValue(row.measured_minutes),
        progressPercent: row.progress_percent,
        isCaptured: row.is_captured,
      };
    });
    logMeasurementTimesheetPerformance("Derived Positionszeilen", startedAt, {
      rows: rows.length,
      source: "backend-timesheet",
    });
    return rows;
  }, [timesheet?.rows]);

  const projectPositionStats = useMemo(() => {
    const kpi = timesheet?.kpi;
    if (!kpi) {
      return {
        plannedMinutes: 0,
        measuredMinutes: 0,
        progressPercent: null,
        openMinutes: null,
        hasPlannedBasis: false,
      };
    }

    return {
      plannedMinutes: getMeasurementNumericValue(kpi.planned_minutes),
      measuredMinutes: getMeasurementNumericValue(kpi.measured_minutes),
      progressPercent: kpi.progress_percent,
      openMinutes: kpi.open_minutes === null ? null : getMeasurementNumericValue(kpi.open_minutes),
      hasPlannedBasis: kpi.has_planned_basis,
    };
  }, [timesheet?.kpi]);

  const projectPositionCaptureStats = useMemo(() => {
    const capturedPositions = projectPositionRows.filter((row) => row.isCaptured).length;
    return {
      capturedPositions,
      openPositions: projectPositionRows.length - capturedPositions,
      totalPositions: projectPositionRows.length,
    };
  }, [projectPositionRows]);

  const positionGroups = useMemo(() => {
    const catalogById = new Map(catalogItems.map((item) => [item.id, item]));
    const groupItems = projectPositionRows.map((row) => catalogById.get(row.positionId) ?? {
      id: row.positionId,
      position: row.positionNumber,
      source_file_name: null,
      source_invoice_number: null,
      is_free_position: false,
      is_hidden: false,
    });
    return buildDesktopMeasurementPositionGroups(groupItems);
  }, [catalogItems, projectPositionRows]);

  const activePositionGroup = useMemo(
    () => positionGroups.find((group) => group.key === activePositionGroupKey) ?? positionGroups[0] ?? null,
    [activePositionGroupKey, positionGroups],
  );

  useEffect(() => {
    if (!positionGroups.some((group) => group.key === activePositionGroupKey)) {
      setActivePositionGroupKey("all");
    }
  }, [activePositionGroupKey, positionGroups]);

  const filteredProjectPositionRows = useMemo(() => {
    const startedAt = startMeasurementTimesheetPerformanceTiming();
    const normalizedSearch = deferredSearchTerm.trim().toLocaleLowerCase("de-DE");

    const rows = projectPositionRows.filter((row) => {
      const matchesFilter = activePositionGroup?.key === "all"
        || activePositionGroup?.itemIds.has(row.positionId);

      if (!matchesFilter) {
        return false;
      }
      if (!normalizedSearch) {
        return true;
      }

      return row.searchText.includes(normalizedSearch);
    });
    logMeasurementTimesheetPerformance("Derived Tabellenfilter", startedAt, {
      rows: projectPositionRows.length,
      filteredRows: rows.length,
      group: activePositionGroup?.key ?? "all",
      hasSearch: normalizedSearch.length > 0,
    });
    return rows;
  }, [activePositionGroup, deferredSearchTerm, projectPositionRows]);

  const tableResetKey = useMemo(
    () => `${activePositionGroup?.key ?? "all"}\u0000${deferredSearchTerm.trim().toLocaleLowerCase("de-DE")}`,
    [activePositionGroup?.key, deferredSearchTerm],
  );

  useEffect(() => {
    const rowCount = filteredProjectPositionRows.length;
    const shouldResetScroll = tableResetKeyRef.current !== tableResetKey;
    tableResetKeyRef.current = tableResetKey;
    tableRenderStartedAtRef.current = startMeasurementTimesheetPerformanceTiming();

    if (shouldResetScroll) {
      setIsTableRenderReady(false);
      if (tableWrapRef.current) {
        tableWrapRef.current.scrollTop = 0;
      }
      setTableViewport((currentViewport) => ({
        firstVisibleRow: 0,
        height: currentViewport.height || MEASUREMENT_TIMESHEET_DEFAULT_VIEWPORT_HEIGHT,
      }));
    }

    if (rowCount === 0) {
      setIsTableRenderReady(true);
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      if (!shouldResetScroll) {
        const element = tableWrapRef.current;
        if (element) {
          const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
          element.scrollTop = Math.min(element.scrollTop, maxScrollTop);
        }
        updateTableViewport();
      }
      setIsTableRenderReady(true);
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [filteredProjectPositionRows, tableResetKey, updateTableViewport]);

  useEffect(() => {
    const element = tableWrapRef.current;
    if (!element || !isTableRenderReady) {
      return;
    }

    updateTableViewport();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => updateTableViewport());
    observer.observe(element);
    return () => observer.disconnect();
  }, [isTableRenderReady, updateTableViewport]);

  useEffect(() => () => {
    if (tableScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(tableScrollFrameRef.current);
    }
  }, []);

  const virtualProjectPositionRows = useMemo(() => {
    if (!isTableRenderReady) {
      return {
        bottomSpacerHeight: 0,
        endIndex: 0,
        rows: [],
        startIndex: 0,
        topSpacerHeight: 0,
      };
    }

    const totalRows = filteredProjectPositionRows.length;
    const startIndex = Math.max(0, tableViewport.firstVisibleRow - MEASUREMENT_TIMESHEET_OVERSCAN_ROWS);
    const visibleRowCount = Math.ceil(
      (tableViewport.height || MEASUREMENT_TIMESHEET_DEFAULT_VIEWPORT_HEIGHT) / MEASUREMENT_TIMESHEET_ROW_HEIGHT,
    ) + (MEASUREMENT_TIMESHEET_OVERSCAN_ROWS * 2);
    const endIndex = Math.min(totalRows, startIndex + visibleRowCount);

    return {
      bottomSpacerHeight: Math.max(0, totalRows - endIndex) * MEASUREMENT_TIMESHEET_ROW_HEIGHT,
      endIndex,
      rows: filteredProjectPositionRows.slice(startIndex, endIndex),
      startIndex,
      topSpacerHeight: startIndex * MEASUREMENT_TIMESHEET_ROW_HEIGHT,
    };
  }, [filteredProjectPositionRows, isTableRenderReady, tableViewport.firstVisibleRow, tableViewport.height]);

  useEffect(() => {
    const startedAt = tableRenderStartedAtRef.current;
    if (!isTableRenderReady || startedAt === null) {
      return;
    }
    logMeasurementTimesheetPerformance("Tabelle sichtbar", startedAt, {
      renderedRows: virtualProjectPositionRows.rows.length,
      totalRows: filteredProjectPositionRows.length,
      virtualStart: virtualProjectPositionRows.startIndex,
      virtualEnd: virtualProjectPositionRows.endIndex,
    });
    tableRenderStartedAtRef.current = null;
  }, [
    filteredProjectPositionRows.length,
    isTableRenderReady,
    virtualProjectPositionRows.endIndex,
    virtualProjectPositionRows.rows.length,
    virtualProjectPositionRows.startIndex,
  ]);

  return (
    <>
      <div className="measurement-timesheet-workspace">
        {fileSelectionError ? <div className="project-record-empty-state is-error"><strong>{fileSelectionError}</strong></div> : null}
        {importMessage ? <div className="project-record-empty-state is-success">{importMessage}</div> : null}
        {importError && !isImportDialogOpen ? <div className="project-record-empty-state is-error"><strong>{importError}</strong></div> : null}
        {hideError ? <div className="project-record-empty-state is-error"><strong>{hideError}</strong></div> : null}

        {isLoading ? <div className="matrix-state">Aufmaßpositionen werden geladen...</div> : null}
        {error ? (
          <div className="project-record-empty-state is-error">
            <strong>{error}</strong>
            <button type="button" className="secondary-action" onClick={onRetry}>Erneut laden</button>
          </div>
        ) : null}
        {!isLoading && !error && projectPositionRows.length === 0 ? (
          <div className="project-record-empty-state">Noch keine Aufmaßpositionen importiert.</div>
        ) : null}
        {!isLoading && !error && projectPositionRows.length > 0 ? (
          <>
            <div className="measurement-timesheet-progress-row">
              <section className="measurement-timesheet-progress-panel" aria-label="Rechnerischer Ausführungsstand">
                <div className="measurement-timesheet-progress-head">
                  <div>
                    <h3>Rechnerischer Ausführungsstand</h3>
                    <p>Aufmaß-/Leistungsfortschritt auf Basis von Montagezeiten und erfassten Aufmaßmengen.</p>
                  </div>
                  {projectPositionStats.progressPercent !== null ? (
                    <strong className={projectPositionStats.progressPercent < 0 ? "measurement-negative-quantity" : undefined}>
                      {formatMeasurementPercent(projectPositionStats.progressPercent)}
                    </strong>
                  ) : null}
                </div>
                {projectPositionStats.progressPercent !== null ? (
                  <>
                    <ExecutionProgressTrack
                      percent={projectPositionStats.progressPercent}
                      workerHeadCount={workerHeadCount}
                    />
                  </>
                ) : (
                  <p className="measurement-timesheet-progress-note">
                    Für einen belastbaren Fortschritt fehlt aktuell noch die Sollbasis aus Angebots-/Projektmengen.
                  </p>
                )}
              </section>
              <aside className="measurement-timesheet-hours-card" aria-label="Stundenübersicht">
                <div>
                  <span>Gesamtstunden Angebot</span>
                  <strong>{projectPositionStats.hasPlannedBasis ? formatMeasurementDuration(projectPositionStats.plannedMinutes) : "Keine Sollbasis"}</strong>
                </div>
                <div>
                  <span>Geleistete Stunden</span>
                  <strong className={projectPositionStats.measuredMinutes < 0 ? "measurement-negative-quantity" : undefined}>
                    {formatMeasurementDuration(projectPositionStats.measuredMinutes)}
                  </strong>
                </div>
                <div>
                  <span>Offene Stunden</span>
                  <strong className={projectPositionStats.openMinutes !== null && projectPositionStats.openMinutes < 0 ? "measurement-negative-quantity" : undefined}>
                    {projectPositionStats.openMinutes !== null ? formatMeasurementDuration(projectPositionStats.openMinutes) : "Keine Sollbasis"}
                  </strong>
                </div>
              </aside>
            </div>

            <section className="measurement-timesheet-table-panel" aria-label="Projektpositionen Tabelle">
              <div className="measurement-timesheet-filterbar">
                <div className="measurement-timesheet-filter-group" aria-label="Positionsgruppen filtern">
                  {positionGroups.map((group) => (
                    <button
                      key={group.key}
                      type="button"
                      className={activePositionGroup?.key === group.key ? "is-active" : ""}
                      aria-label={`${group.label}, ${group.count} ${group.count === 1 ? "Position" : "Positionen"}`}
                      onClick={() => setActivePositionGroupKey(group.key)}
                    >
                      {group.label}
                      <span aria-hidden="true">{group.count}</span>
                    </button>
                  ))}
                </div>
                <label className="measurement-timesheet-search">
                  <Search aria-hidden="true" size={15} />
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Position oder Beschreibung suchen..."
                  />
                </label>
              </div>

              {filteredProjectPositionRows.length === 0 ? (
                <div className="project-record-empty-state">Keine passenden Projektpositionen gefunden.</div>
              ) : !isTableRenderReady ? (
                <div className="project-record-empty-state">Tabelle wird vorbereitet...</div>
              ) : (
                <>
                  <div
                    className="measurement-table-wrap measurement-timesheet-table-wrap"
                    ref={tableWrapRef}
                    onScroll={handleTableScroll}
                  >
                    <table className="measurement-table measurement-timesheet-table">
                      <thead>
                        <tr>
                          <th className="measurement-timesheet-remove-col" aria-label="Ausblenden" />
                          <th>Pos.-Nr.</th>
                          <th>Bezeichnung</th>
                          <th>Einheit</th>
                          <th className="measurement-timesheet-number">Soll</th>
                          <th className="measurement-timesheet-number">Ist</th>
                          <th className="measurement-timesheet-number">Minuten</th>
                          <th className="measurement-timesheet-number">Gesamt</th>
                          <th className="measurement-timesheet-number">Fortschritt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {virtualProjectPositionRows.topSpacerHeight > 0 ? (
                          <tr className="measurement-timesheet-virtual-spacer" aria-hidden="true">
                            <td colSpan={9} style={{ height: virtualProjectPositionRows.topSpacerHeight }} />
                          </tr>
                        ) : null}
                        {virtualProjectPositionRows.rows.map((row) => (
                          <tr
                            key={row.positionId}
                            className={row.isCaptured ? "has-quantity" : undefined}
                          >
                            <td className="measurement-timesheet-remove-cell">
                              {canHideItems ? (
                                <button
                                  type="button"
                                  className="measurement-timesheet-hide-button"
                                  disabled={hidingItemId === row.positionId}
                                  aria-label={`Position ${row.positionNumber} ausblenden`}
                                  title="Position ausblenden"
                                  onClick={() => onHideItem(row.positionId)}
                                >
                                  ×
                                </button>
                              ) : null}
                            </td>
                            <td><strong>{row.positionNumber}</strong></td>
                            <td className="measurement-timesheet-description" title={row.description}>{row.description}</td>
                            <td>{row.unit ?? "-"}</td>
                            <td className="measurement-timesheet-number">{row.hasPlannedQuantity ? formatMeasurementNumber(row.plannedQuantity) : "-"}</td>
                            <td className={`measurement-timesheet-number${row.measuredQuantity < 0 ? " measurement-negative-quantity" : ""}`}>
                              {row.isCaptured ? formatMeasurementNumber(row.measuredQuantity) : "-"}
                            </td>
                            <td className="measurement-timesheet-number">{row.minutesPerUnit > 0 ? formatMeasurementNumber(row.minutesPerUnit) : "-"}</td>
                            <td className={`measurement-timesheet-number${row.measuredMinutes < 0 ? " measurement-negative-quantity" : ""}`}>
                              {row.isCaptured ? formatMeasurementDuration(row.measuredMinutes) : "-"}
                            </td>
                            <td className={`measurement-timesheet-number measurement-timesheet-progress-cell${row.progressPercent !== null && row.progressPercent < 0 ? " measurement-negative-quantity" : ""}`}>
                              {row.progressPercent !== null ? (
                                <span className="measurement-timesheet-cell-progress">
                                  <span className="measurement-timesheet-cell-progress-value">{formatMeasurementPercent(row.progressPercent)}</span>
                                  <span className="measurement-timesheet-cell-progress-track" aria-hidden="true">
                                    <span style={{ width: `${Math.min(Math.max(row.progressPercent, 0), 100)}%` }} />
                                  </span>
                                </span>
                              ) : (
                                <span className="measurement-timesheet-empty-value">-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {virtualProjectPositionRows.bottomSpacerHeight > 0 ? (
                          <tr className="measurement-timesheet-virtual-spacer" aria-hidden="true">
                            <td colSpan={9} style={{ height: virtualProjectPositionRows.bottomSpacerHeight }} />
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                  <div className="measurement-timesheet-statusbar" aria-label="Positionsstatus">
                    <span>{projectPositionCaptureStats.totalPositions} Positionen</span>
                    <span>{projectPositionCaptureStats.capturedPositions} erfasst</span>
                    <span>{projectPositionCaptureStats.openPositions} offen</span>
                  </div>
                </>
              )}
            </section>
          </>
        ) : null}
      </div>

    </>
  );
}

function ExecutionProgressTrack({
  percent,
  workerHeadCount,
}: {
  percent: number;
  workerHeadCount: number;
}) {
  const visualPercent = clampProgressPercent(percent);
  const displayPercent = Number.isFinite(percent) ? percent : 0;
  const markerPlacement = visualPercent <= 8
    ? " is-near-start"
    : visualPercent >= 92
      ? " is-near-end"
      : "";
  const headCount = Math.min(Math.max(Math.floor(workerHeadCount), 0), 5);

  return (
    <div
      className={`measurement-execution-track${displayPercent > 100 ? " is-over-target" : ""}`}
      role="meter"
      aria-label={`Rechnerischer Ausführungsstand ${formatMeasurementPercent(displayPercent)}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(visualPercent)}
    >
      <div className="measurement-execution-rail">
        <span className="measurement-execution-fill" style={{ width: `${visualPercent}%` }} />
        <span className="measurement-execution-flag" aria-hidden="true">
          <Flag size={14} />
        </span>
        <span
          className={`measurement-execution-marker${markerPlacement}`}
          style={{ left: `${visualPercent}%` }}
          aria-hidden="true"
        >
          {headCount > 0 ? (
            <span className="measurement-worker-heads">
              {Array.from({ length: headCount }).map((_, index) => (
                <span className="measurement-worker-head" key={index} />
              ))}
            </span>
          ) : null}
          <span className="measurement-execution-pin" />
        </span>
      </div>
      <div className="measurement-execution-scale" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((tick) => (
          <span key={tick}>{tick} %</span>
        ))}
      </div>
    </div>
  );
}

function MeasurementBasesPanel({
  bases,
  message,
  error,
  onUpdateBase,
  onActivateBase,
  onDeleteBase,
}: {
  bases: MeasurementBase[];
  message: string | null;
  error: string | null;
  onUpdateBase: (base: MeasurementBase, payload: MeasurementBaseUpdate) => void;
  onActivateBase: (base: MeasurementBase) => void;
  onDeleteBase: (base: MeasurementBase) => void;
}) {
  const sortedBases = useMemo(() => bases.slice().sort((left, right) => (
    new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
    || left.id - right.id
  )), [bases]);
  const offerNumberByBaseId = useMemo(
    () => new Map(sortedBases.map((base, index) => [base.id, index + 1])),
    [sortedBases],
  );
  const groups = [
    { title: "Aktuell für Monteure", active: true },
    { title: "Inaktive Zeitenlisten", active: false },
  ];

  return (
    <section className="measurement-bases-panel">
      <header className="measurement-bases-heading">
        <FileText aria-hidden="true" size={24} />
        <h2>Zeitenlisten</h2>
      </header>
      {message ? <div className="project-record-empty-state is-success">{message}</div> : null}
      {error ? <div className="project-record-empty-state is-error"><strong>{error}</strong></div> : null}
      {bases.length === 0 ? (
        <div className="project-record-empty-state">Noch keine Zeitenliste vorhanden.</div>
      ) : (
        groups.map((group) => (
        <section className="measurement-base-group" key={group.title} aria-label={group.title}>
          <h3>{group.title}</h3>
          {group.active && !sortedBases.some((base) => base.status === "active" && base.released_to_mobile) ? (
            <div className="project-record-empty-state">Aktuell ist keine Zeitenliste für Monteure freigegeben.</div>
          ) : null}
          {!group.active && sortedBases.every((base) => base.status === "active" && base.released_to_mobile) ? (
            <div className="project-record-empty-state">Keine inaktiven Zeitenlisten.</div>
          ) : null}
          <div className="measurement-base-list">
          {sortedBases.filter((base) => (base.status === "active" && base.released_to_mobile) === group.active).map((base) => {
            const isActive = base.status === "active" && base.released_to_mobile;
            const positionCount = base.item_count ?? 0;
            const hasMeasurementData = (base.batch_count ?? 0) > 0;
            const fallbackOfferLabel = `Angebot ${offerNumberByBaseId.get(base.id) ?? ""}`.trim();
            const offerLabel = formatMeasurementBaseName(base).trim() || fallbackOfferLabel;
            return (
              <article className={`measurement-base-card${isActive ? " is-active" : ""}`} key={base.id}>
                <div className="measurement-base-main">
                  <FileText className="measurement-base-document-icon" aria-hidden="true" size={28} />
                  <div className="measurement-base-copy">
                    <div className="measurement-base-title-row">
                      <strong title={offerLabel}>{offerLabel}</strong>
                      <input
                        className="measurement-offer-note-input"
                        key={`${base.id}-${base.source_note ?? ""}`}
                        defaultValue={base.source_note ?? ""}
                        aria-label={`Kurzkennung zu ${offerLabel}`}
                        placeholder="Kurzkennung"
                        onBlur={(event) => {
                          const nextValue = event.currentTarget.value.trim();
                          if (nextValue !== (base.source_note ?? "")) {
                            onUpdateBase(base, { source_note: nextValue || null });
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.currentTarget.blur();
                          }
                          if (event.key === "Escape") {
                            event.currentTarget.value = base.source_note ?? "";
                            event.currentTarget.blur();
                          }
                        }}
                      />
                    </div>
                    <small>
                      {positionCount} Positionen · Importiert am {formatDateTime(base.created_at)}
                    </small>
                  </div>
                </div>
                <div className="measurement-base-actions">
                  {isActive ? <span className="measurement-base-visibility"><span aria-hidden="true" />Für Monteure sichtbar</span> : null}
                  {!isActive ? (
                    <button type="button" className="primary-action" onClick={() => onActivateBase(base)}>Aktivieren</button>
                  ) : (
                    <button type="button" className="secondary-action" onClick={() => onUpdateBase(base, { status: "draft", released_to_mobile: false })}>Deaktivieren</button>
                  )}
                  <button
                    type="button"
                    className="measurement-base-delete-action"
                    aria-label={`Zeitenliste ${offerLabel} löschen`}
                    disabled={base.status === "active" || base.released_to_mobile || hasMeasurementData}
                    title={
                      base.status === "active" || base.released_to_mobile
                        ? "Aktive Zeitenlisten können nicht gelöscht werden."
                        : hasMeasurementData
                          ? "Zeitenlisten mit erfassten Aufmaßen können nicht gelöscht werden."
                          : "Zeitenliste löschen"
                    }
                    onClick={() => onDeleteBase(base)}
                  >
                    <Trash2 aria-hidden="true" size={20} />
                  </button>
                </div>
              </article>
            );
          })}
          </div>
        </section>
        ))
      )}
    </section>
  );
}


type MeasurementEntryDraft = {
  area_or_comment: string;
  quantity: string;
};

type MeasurementManualColumnDraft = {
  position: string;
  description: string;
  unit: string;
  linkedItemId?: number | null;
};

const MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY = "office-extra-column";

type MeasurementPositionSuggestion = {
  id: number;
  position: string;
  description: string;
  unit: string | null;
  linkedItem: {
    id: number;
    position: string;
  } | null;
};

type MeasurementSuggestionState = {
  columnKey: string;
  query: string;
  activeIndex: number;
  alignment: MeasurementSuggestionAlignment;
} | null;


type MeasurementMatrixAreaRow = { key: string; label: string; rowIndex: number; storedLabel: string; hasSavedSlot: boolean };

function buildMeasurementMatrixAreaRows(
  items: MobileMeasurementItem[], persistedAreas: MeasurementAreaRow[] | undefined, minimumRows: number,
): MeasurementMatrixAreaRow[] {
  const slots = new Map<number, string>();
  const known = new Set<string>();
  for (const area of [...(persistedAreas ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)) {
    const label = normalizeMeasurementAreaLabel(area.area_or_comment);
    const key = getMeasurementAreaKey(label);
    if (!label || known.has(key)) continue;
    // Older mobile rows can share a sort order. Keep both in their saved order.
    let index = Math.max(0, area.sort_order);
    while (slots.has(index)) index++;
    slots.set(index, area.area_or_comment);
    known.add(key);
  }

  // Older batches can contain quantities without separate location rows. Use
  // the first entry for each location, independently of the column being edited.
  const legacyRows = new Map<string, { label: string; firstEntryId: number }>();
  for (const item of items) {
    for (const entry of item.entries) {
      const label = normalizeMeasurementAreaLabel(entry.area_or_comment);
      const key = getMeasurementAreaKey(label);
      if (!label || known.has(key)) continue;
      const previous = legacyRows.get(key);
      if (!previous || entry.id < previous.firstEntryId) {
        legacyRows.set(key, { label: entry.area_or_comment, firstEntryId: entry.id });
      }
    }
  }
  let nextIndex = 0;
  for (const row of [...legacyRows.values()].sort((a, b) =>
    getMeasurementAreaSortRank(a.label) - getMeasurementAreaSortRank(b.label) || a.firstEntryId - b.firstEntryId
  )) {
    while (slots.has(nextIndex)) nextIndex++;
    slots.set(nextIndex++, row.label);
  }
  let count = minimumRows;
  for (const index of slots.keys()) count = Math.max(count, index + 1);
  return Array.from({ length: count }, (_, rowIndex) => {
    const storedLabel = slots.get(rowIndex) ?? "";
    const label = normalizeMeasurementAreaLabel(storedLabel);
    const key = label ? getMeasurementAreaKey(label) : `placeholder-area-${rowIndex + 1}`;
    return { rowIndex, label, key, storedLabel, hasSavedSlot: Boolean(label) && known.has(key) };
  });
}

function normalizeMeasurementAreaLabel(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) {
    return "";
  }
  const upper = trimmed.toUpperCase();
  if (["UG", "EG", "DG"].includes(upper)) {
    return upper;
  }
  if (upper === "DACH") {
    return "Dach";
  }
  const floorMatch = trimmed.match(/^(\d+)\s*\.?\s*og$/i);
  if (floorMatch) {
    return `${Number(floorMatch[1])}. OG`;
  }
  return trimmed;
}

function normalizeMeasurementUnitDisplay(unit: string | null | undefined): string {
  const raw = (unit ?? "").trim();
  if (!raw) {
    return "";
  }
  const normalized = raw
    .toLocaleLowerCase("de-DE")
    .replace(/\./g, "")
    .replace(/\s+/g, " ");

  if (["st", "stk", "stck", "stück", "stueck", "stücke", "stuecke"].includes(normalized)) {
    return "st";
  }
  if (["m", "mtr", "meter", "lfm", "laufmeter"].includes(normalized)) {
    return "m";
  }
  if (["std", "stunde", "stunden", "h"].includes(normalized)) {
    return "std";
  }
  if (["pausch", "pauschal", "psch"].includes(normalized)) {
    return "psch";
  }
  return normalized;
}

function getMeasurementAreaKey(value: string): string {
  return normalizeMeasurementAreaLabel(value).toLocaleLowerCase("de-DE");
}

function getMeasurementAreaSortRank(label: string): number {
  const normalized = normalizeMeasurementAreaLabel(label);
  const upper = normalized.toUpperCase();
  if (upper === "UG") {
    return 0;
  }
  if (upper === "EG") {
    return 10;
  }
  const floorMatch = upper.match(/^(\d+)\. OG$/);
  if (floorMatch) {
    return 20 + Number(floorMatch[1]);
  }
  if (upper === "DG") {
    return 900;
  }
  if (upper === "DACH") {
    return 910;
  }
  if (upper.includes("AUSSEN") || upper.includes("AUßEN")) {
    return 920;
  }
  return 1000;
}

function getMeasurementCellQuantity(entries: MobileMeasurementItem["entries"]): number {
  return entries.reduce((sum, entry) => {
    const quantity = typeof entry.quantity === "number" ? entry.quantity : Number(entry.quantity);
    return Number.isFinite(quantity) ? sum + quantity : sum;
  }, 0);
}

function isTechnicalFreeMeasurementPosition(value: string | null | undefined): boolean {
  const normalized = (value ?? "").trim().toUpperCase();
  return /^FREI-\d+$/.test(normalized);
}

function getVisibleMeasurementPosition(item: MobileMeasurementItem): string {
  return item.is_free_position && isTechnicalFreeMeasurementPosition(item.position) ? "" : item.position;
}

function hasMeaningfulFreeMeasurementData(item: MobileMeasurementItem): boolean {
  return item.entries.length > 0
    || item.description.trim().length > 0
    || (item.unit ?? "").trim().length > 0
    || getVisibleMeasurementPosition(item).trim().length > 0;
}

function recalculateMeasurementItemTotals(item: MobileMeasurementItem, entries: MeasurementEntry[]): MobileMeasurementItem {
  const reportedQuantity = getMeasurementCellQuantity(entries);
  const minutesPerUnit = typeof item.minutes_per_unit === "number" ? item.minutes_per_unit : Number(item.minutes_per_unit);
  const reportedMinutes = Number.isFinite(minutesPerUnit) ? reportedQuantity * minutesPerUnit : item.reported_minutes;
  const reportedHours = typeof reportedMinutes === "number" && Number.isFinite(reportedMinutes) ? reportedMinutes / 60 : item.reported_hours;
  return {
    ...item,
    entries,
    reported_quantity: reportedQuantity,
    reported_minutes: reportedMinutes,
    reported_hours: reportedHours,
    mobile_status: entries.length > 0 ? "edited" : "open",
  };
}

function replaceMeasurementItem(items: MobileMeasurementItem[], updatedItem: MobileMeasurementItem): MobileMeasurementItem[] {
  return items.map((item) => (item.id === updatedItem.id ? updatedItem : item));
}

function orderMeasurementItemsByColumnPosition(items: MobileMeasurementItem[]): MobileMeasurementItem[] {
  return [...items].sort((left, right) => left.sort_order - right.sort_order || left.id - right.id);
}

function replaceMeasurementEntryInItems(items: MobileMeasurementItem[], updatedEntry: MeasurementEntry): MobileMeasurementItem[] {
  return items.map((item) => {
    if (item.id !== updatedEntry.measurement_item_id) {
      return item;
    }
    const entries = item.entries.map((entry) => (entry.id === updatedEntry.id ? updatedEntry : entry));
    return recalculateMeasurementItemTotals(item, entries);
  });
}

function addMeasurementEntryToItems(items: MobileMeasurementItem[], createdEntry: MeasurementEntry): MobileMeasurementItem[] {
  return items.map((item) => {
    if (item.id !== createdEntry.measurement_item_id) {
      return item;
    }
    const entries = item.entries.some((entry) => entry.id === createdEntry.id)
      ? item.entries
      : [...item.entries, createdEntry];
    return recalculateMeasurementItemTotals(item, entries);
  });
}

function MeasurementReviewPanel({
  markUserId,
  site,
  siteNumber,
  projectPositionSuggestions,
  canCreateBatch,
  canPromoteStatus,
  batches,
  onBatchPhotoCountUpdated,
  onLabelBatch,
  measurementWorkers,
  measurementWorkersLoading,
  measurementWorkersError,
  batchesLoading,
  archiveSwitching = false,
  batchesError,
  selectedBatch,
  batchItems,
  batchItemsLoading,
  reviewMessage,
  reviewError,
  reviewActionLoading,
  statusActionId,
  archiveMode,
  onRetryBatches,
  onLoadMeasurementWorkers,
  onCreateBatch,
  onToggleArchive,
  onSelectBatch,
  onBackToBatchList,
  onMarkBilled,
  onRollbackStatus,
  onMarkReviewed,
  onToggleBatchInvoiced,
  onPromoteStatus,
  onDeleteBatch,
  onRestoreBatch,
  onUpdateEntry,
  onCreateArea,
  onRenameArea,
  onCreateEntry,
  onCreateFreeItem,
  onUpdateFreeItem,
  onDeleteFreeItem,
  onExportPdf,
}: {
  site: Site;
  siteNumber: string | null;
  projectPositionSuggestions: MeasurementPositionSuggestion[];
  markUserId?: number;
  canCreateBatch: boolean;
  canPromoteStatus: boolean;
  batches: MobileMeasurementBatch[];
  onBatchPhotoCountUpdated: (batchId: number, photoCount: number) => void;
  onLabelBatch: (batch: MobileMeasurementBatch, label: string) => Promise<void>;
  measurementWorkers: MeasurementWorkerOption[];
  measurementWorkersLoading: boolean;
  measurementWorkersError: string | null;
  batchesLoading: boolean;
  archiveSwitching?: boolean;
  batchesError: string | null;
  selectedBatch: MobileMeasurementBatch | null;
  batchItems: MobileMeasurementItem[];
  batchItemsLoading: boolean;
  reviewMessage: string | null;
  reviewError: string | null;
  reviewActionLoading: boolean;
  statusActionId: number | null;
  archiveMode: boolean;
  onRetryBatches: () => void;
  onLoadMeasurementWorkers: () => void;
  onCreateBatch: (payload: OfficeMeasurementBatchPayload) => Promise<MobileMeasurementBatch>;
  onToggleArchive: () => void;
  onSelectBatch: (batch: MobileMeasurementBatch) => void;
  onBackToBatchList: () => void;
  onMarkBilled: (batch: MobileMeasurementBatch) => void;
  onRollbackStatus: (batch: MobileMeasurementBatch) => void;
  onMarkReviewed: (batch: MobileMeasurementBatch) => void;
  onToggleBatchInvoiced: (batch: MobileMeasurementBatch) => void;
  onPromoteStatus: (batch: MobileMeasurementBatch, status: MeasurementManualStatus) => void;
  onDeleteBatch: (batch: MobileMeasurementBatch) => Promise<void>;
  onRestoreBatch: (batch: MobileMeasurementBatch) => Promise<void>;
  onUpdateEntry: (batch: MobileMeasurementBatch, entryId: number, payload: { area_or_comment: string; quantity: number }) => Promise<void>;
  onCreateArea: (batch: MobileMeasurementBatch, label: string, rowIndex: number) => Promise<void>;
  onRenameArea: (batch: MobileMeasurementBatch, previous: string, replacement: string) => Promise<void>;
  onCreateEntry: (batch: MobileMeasurementBatch, measurementItemId: number, payload: { area_or_comment: string; quantity: number }) => Promise<void>;
  onCreateFreeItem: (batch: MobileMeasurementBatch, payload: MobileMeasurementFreeItemPayload) => Promise<MobileMeasurementItem>;
  onUpdateFreeItem: (batch: MobileMeasurementBatch, measurementItemId: number, payload: MeasurementItemUpdatePayload) => Promise<MobileMeasurementItem>;
  onDeleteFreeItem: (batch: MobileMeasurementBatch, measurementItemId: number) => Promise<void>;
  onExportPdf: (batch: MobileMeasurementBatch, mode: MeasurementPdfMode) => Promise<void>;
}) {
  const [, setEntryDrafts] = useState<Record<number, MeasurementEntryDraft>>({});
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [savingEntryId, setSavingEntryId] = useState<number | null>(null);
  const [isOfferVisible, setIsOfferVisible] = useState(false);
  const offerTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { setIsOfferVisible(false); }, [selectedBatch?.id]);
  function closeOffer() {
    setIsOfferVisible(false);
    offerTrigger.current?.focus({ preventScroll: true });
  }
  const [overviewState, setOverviewState] = useState<MeasurementOverviewState>({ selectedId: null, query: "", page: 1 });
  useLayoutEffect(() => {
    setOverviewState({ selectedId: null, query: "", page: 1 });
  }, [archiveMode]);
  const [openOverviewActionId, setOpenOverviewActionId] = useState<number | null>(null);
  const [labelBatch, setLabelBatch] = useState<MobileMeasurementBatch | null>(null);
  const [deletingBatchId, setDeletingBatchId] = useState<number | null>(null);
  const [restoringBatchId, setRestoringBatchId] = useState<number | null>(null);
  const [openStatusBatchId, setOpenStatusBatchId] = useState<number | null>(null);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [createAreaLocation, setCreateAreaLocation] = useState("");
  const [createMeasurementDate, setCreateMeasurementDate] = useState("");
  const [createEmployeeId, setCreateEmployeeId] = useState("");
  const [createRequestId, setCreateRequestId] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreatingBatch, setIsCreatingBatch] = useState(false);
  const [forceDuplicateConfirmation, setForceDuplicateConfirmation] = useState(false);
  const createAreaLabelId = useId();
  const createDateLabelId = useId();
  const createEmployeeLabelId = useId();
  const workerPickerOptions = useMemo(
    () => measurementWorkers.map((worker) => ({
      value: String(worker.id),
      label: worker.display_name,
      searchText: `${worker.first_name} ${worker.last_name} ${worker.display_name} ${worker.last_name} ${worker.first_name}`,
    })),
    [measurementWorkers],
  );
  const matchingDraft = useMemo(() => {
    const areaKey = normalizeMeasurementArea(createAreaLocation);
    if (!areaKey || !createMeasurementDate) {
      return null;
    }
    return batches.find((batch) => (
      batch.status === "draft"
      && batch.measurement_date === createMeasurementDate
      && normalizeMeasurementArea(batch.area_location ?? "") === areaKey
    )) ?? null;
  }, [batches, createAreaLocation, createMeasurementDate]);
  const reviewPositionSuggestions = useMemo<MeasurementPositionSuggestion[]>(() => {
    const suggestionsByPosition = new Map<string, MeasurementPositionSuggestion>();
    const historicalSuggestions = buildMeasurementPositionCatalog(batchItems).map((item) => ({
      ...item,
      linkedItem: {
        id: item.id,
        position: item.position,
      },
    }));

    for (const suggestion of [...historicalSuggestions, ...projectPositionSuggestions]) {
      const positionKey = getMeasurementPositionCatalogKey(suggestion.position);
      if (positionKey && !suggestionsByPosition.has(positionKey)) {
        suggestionsByPosition.set(positionKey, suggestion);
      }
    }
    return [...suggestionsByPosition.values()];
  }, [batchItems, projectPositionSuggestions]);

  useEffect(() => {
    if (!selectedBatch) {
      setEntryDrafts({});
      setInlineError(null);
      return;
    }

    const drafts: Record<number, MeasurementEntryDraft> = {};
    for (const item of batchItems) {
      for (const entry of item.entries) {
        drafts[entry.id] = {
          area_or_comment: entry.area_or_comment,
          quantity: formatMeasurementDraftQuantity(entry.quantity),
        };
      }
    }
    setEntryDrafts(drafts);
    setInlineError(null);
  }, [batchItems, selectedBatch?.id]);

  useEffect(() => {
    if (!isCreateDialogOpen) {
      return undefined;
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isCreatingBatch) {
        setIsCreateDialogOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isCreateDialogOpen, isCreatingBatch]);

  function openCreateDialog(): void {
    setCreateAreaLocation("");
    setCreateMeasurementDate(toLocalDateKey(new Date()));
    setCreateEmployeeId("");
    setCreateRequestId(createClientRequestId());
    setCreateError(null);
    setForceDuplicateConfirmation(false);
    setIsCreateDialogOpen(true);
    onLoadMeasurementWorkers();
  }

  async function submitCreateBatch(): Promise<void> {
    const areaLocation = createAreaLocation.trim().split(/\s+/).join(" ");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(createMeasurementDate)) {
      setCreateError("Bitte ein gültiges Aufmaßdatum angeben.");
      return;
    }
    setIsCreatingBatch(true);
    setCreateError(null);
    try {
      await onCreateBatch({
        area_location: areaLocation || null,
        measurement_date: createMeasurementDate,
        assigned_employee_id: createEmployeeId ? Number(createEmployeeId) : null,
        request_id: createRequestId,
        allow_duplicate: Boolean(matchingDraft) || forceDuplicateConfirmation,
      });
      setIsCreateDialogOpen(false);
    } catch (error) {
      const message = readApiError(error, "Aufmaß konnte nicht angelegt werden.");
      if (message.includes("bereits ein offener Entwurf")) {
        setForceDuplicateConfirmation(true);
      }
      setCreateError(message);
    } finally {
      setIsCreatingBatch(false);
    }
  }

  function resetEntryDraft(entry: MobileMeasurementItem["entries"][number]): void {
    setEntryDrafts((current) => ({
      ...current,
      [entry.id]: {
        area_or_comment: entry.area_or_comment,
        quantity: formatMeasurementDraftQuantity(entry.quantity),
      },
    }));
    setInlineError(null);
  }

  async function saveEntryDraft(
    batch: MobileMeasurementBatch,
    entry: MobileMeasurementItem["entries"][number],
    draft: MeasurementEntryDraft | undefined,
  ): Promise<void> {
    if (!draft || savingEntryId === entry.id || reviewActionLoading) {
      return;
    }

    const comment = draft.area_or_comment.trim();
    const quantity = parseMeasurementQuantityInput(draft.quantity);
    if (!comment) {
      setInlineError("Bereich oder Kommentar darf nicht leer sein.");
      resetEntryDraft(entry);
      return;
    }
    if (quantity === null) {
      setInlineError("Bitte eine gültige Menge eingeben.");
      resetEntryDraft(entry);
      return;
    }

    const currentQuantity = Number(entry.quantity);
    if (entry.area_or_comment === comment && Number.isFinite(currentQuantity) && currentQuantity === quantity) {
      setEntryDrafts((current) => ({
        ...current,
        [entry.id]: { area_or_comment: comment, quantity: formatMeasurementDraftQuantity(quantity) },
      }));
      setInlineError(null);
      return;
    }

    setSavingEntryId(entry.id);
    setInlineError(null);
    try {
      await onUpdateEntry(batch, entry.id, { area_or_comment: comment, quantity });
      setEntryDrafts((current) => ({
        ...current,
        [entry.id]: { area_or_comment: comment, quantity: formatMeasurementDraftQuantity(quantity) },
      }));
    } catch {
      setInlineError("Änderung konnte nicht gespeichert werden.");
      resetEntryDraft(entry);
    } finally {
      setSavingEntryId(null);
    }
  }

  async function deleteBatch(batch: MobileMeasurementBatch): Promise<void> {
    if (deletingBatchId !== null || reviewActionLoading) {
      return;
    }
    setDeletingBatchId(batch.id);
    try {
      await onDeleteBatch(batch);
    } catch {
      // The parent handler already surfaces the API error.
    } finally {
      setDeletingBatchId(null);
    }
  }

  async function restoreBatch(batch: MobileMeasurementBatch): Promise<void> {
    if (restoringBatchId !== null || reviewActionLoading) {
      return;
    }
    setRestoringBatchId(batch.id);
    try {
      await onRestoreBatch(batch);
    } catch {
      // The parent handler already surfaces the API error.
    } finally {
      setRestoringBatchId(null);
    }
  }

  if (selectedBatch && !archiveMode) {
    const itemsWithEntries = batchItems.filter((item) => item.entries.length > 0);
    const isFreePositionOnlyBatch = selectedBatch.position_mode === "BLANK";
    const isOfficeCreatedBatch = selectedBatch.origin === "OFFICE";
    const tableItems = isFreePositionOnlyBatch
      ? batchItems.filter(hasMeaningfulFreeMeasurementData)
      : itemsWithEntries;
    const isBilled = isMeasurementBatchBilled(selectedBatch.status);
    const isReviewed = isMeasurementBatchReviewed(selectedBatch.status);
    const isCustomerSigned = isCustomerSignedMeasurementBatch(selectedBatch);
    const showUnsubmittedWarning = isMeasurementBatchBeforeSubmitted(selectedBatch.status);
    const canEditRows = canEditMeasurementContent(selectedBatch, canCreateBatch);
    const displayTitle = formatMeasurementPackageNumber(siteNumber, selectedBatch.number, selectedBatch.title);
    const updatedLabel = selectedBatch.updated_at ? formatDateTime(selectedBatch.updated_at) : null;

    return (
      <div className="measurement-review-detail is-table-view">
        <div className="measurement-package-header measurement-review-package-row">
          <div className="measurement-review-package-title">
            <button type="button" className="secondary-action" onClick={onBackToBatchList}><ArrowLeft size={16} aria-hidden="true" />Zurück</button>
            <span className="measurement-review-action-divider" aria-hidden="true" />
            <h2>{displayTitle}</h2>
          </div>
          {updatedLabel ? <span className="measurement-review-updated">Letzte Änderung: {updatedLabel}</span> : null}
        </div>

        <MeasurementReviewStatusBar
          batch={selectedBatch} busy={reviewActionLoading}
          isBilled={isBilled} canReview={!isOfficeCreatedBatch && !isReviewed && !isCustomerSigned}
          additionalActions={<button ref={offerTrigger} type="button" className="secondary-action" aria-expanded={isOfferVisible}
            onClick={() => isOfferVisible ? closeOffer() : setIsOfferVisible(true)}><FileText size={15} aria-hidden="true" />Angebot anzeigen</button>}
          onRollbackStatus={onRollbackStatus} onMarkReviewed={onMarkReviewed} onMarkBilled={onMarkBilled}
        />

        {!isOfficeCreatedBatch && showUnsubmittedWarning ? (
          <div className="measurement-review-unsubmitted-warning" role="note">
            Dieses Aufmaß wurde noch nicht zur Prüfung eingereicht. Eine Prüfung oder ein Abschluss ist trotzdem möglich. Bitte vor dem Fortfahren fachlich kontrollieren.
          </div>
        ) : null}
        {reviewMessage ? <div className="project-record-empty-state is-success">{reviewMessage}</div> : null}
        {reviewError ? <div className="project-record-empty-state is-error"><strong>{reviewError}</strong></div> : null}
        {inlineError ? <div className="project-record-empty-state is-error"><strong>{inlineError}</strong></div> : null}
        <div className={`measurement-review-content${isOfferVisible ? " has-offer" : ""}`}>
        <div className="measurement-review-main">
        {batchItemsLoading ? <div className="matrix-state">Aufmaßzeilen werden geladen...</div> : null}
        {!batchItemsLoading && !isFreePositionOnlyBatch && itemsWithEntries.length === 0 ? (
          <div className="project-record-empty-state">Keine Aufmaßzeilen in diesem Paket.</div>
        ) : null}
        {!batchItemsLoading ? (
          <MeasurementReviewTable
            items={tableItems}
            key={selectedBatch.id}
            marksCacheKey={measurementReviewMarksKey(markUserId, site.id, selectedBatch.id)}
            persistedAreas={selectedBatch.area_rows}
            positionSuggestions={reviewPositionSuggestions}
            freePositionOnly={isFreePositionOnlyBatch}
            canEditRows={canEditRows}
            reviewActionLoading={reviewActionLoading}
            savingEntryId={savingEntryId}
            onDraftSave={(entry, draft) => void saveEntryDraft(selectedBatch, entry, draft)}
            onDraftReset={resetEntryDraft}
            onCreateArea={(label, rowIndex) => onCreateArea(selectedBatch, label, rowIndex)}
            onRenameArea={(previous, replacement) => onRenameArea(selectedBatch, previous, replacement)}
            onCellCreate={(item, areaLabel, quantity) => onCreateEntry(selectedBatch, item.id, { area_or_comment: areaLabel, quantity })}
            onFreeItemCreate={(payload) => onCreateFreeItem(selectedBatch, payload)}
            onFreeItemUpdate={(item, payload) => onUpdateFreeItem(selectedBatch, item.id, payload)}
            onFreeItemDelete={(item) => onDeleteFreeItem(selectedBatch, item.id)}
          />
        ) : null}
        </div>
        {isOfferVisible ? <MeasurementOfferViewer key={selectedBatch.id} siteId={site.id}
          baseId={selectedBatch.offer_id ?? selectedBatch.measurement_base_id ?? null}
          name={selectedBatch.offer_name ?? selectedBatch.measurement_base_name ?? null} onClose={closeOffer} /> : null}
        </div>
      </div>
    );
  }

  return (
    <>
      <MeasurementReviewOverview
        site={site} batches={batches} state={overviewState} onState={(state) => { setOverviewState(state); setOpenStatusBatchId(null); setOpenOverviewActionId(null); }}
        loading={batchesLoading} error={batchesError} message={reviewMessage} actionError={reviewError}
        archive={archiveMode} switchingArchive={archiveSwitching} busy={reviewActionLoading || statusActionId !== null || isCreatingBatch || archiveSwitching}
        canCreate={canCreateBatch} onCreate={openCreateDialog} onRetry={onRetryBatches}
        canMarkInvoiced={canPromoteStatus} onToggleInvoiced={onToggleBatchInvoiced}
        onToggleArchive={() => { setOpenStatusBatchId(null); setOpenOverviewActionId(null); onToggleArchive(); }}
        onOpen={onSelectBatch} onExport={onExportPdf} canExport={isMeasurementBatchPdfExportable}
        onCombine={canCreateBatch ? async (ids) => {
          const group = await api.combineSiteMeasurements(site.id, ids);
          onRetryBatches();
          return group;
        } : undefined}
        onExportGroup={async (group) => {
          const download = await api.downloadSiteMeasurementGroupPdf(site.id, group.id);
          triggerBrowserDownload(
            download.blob,
            download.filename || "Gesamtaufmaß.pdf",
          );
        }}
        renderPhotos={(batch) => <ExtraWorkOverviewPhotos key={`measurement:${site.id}:${batch.id}:${archiveMode}`} siteId={site.id} ticket={batch} photoKind="measurement" includeDeleted={archiveMode} canUpload={!archiveMode && canEditMeasurementContent(batch, canCreateBatch)} onPhotoCountUpdated={onBatchPhotoCountUpdated} />}
        title={(batch) => formatMeasurementPackageNumber(siteNumber, batch.number, batch.title)}
        date={(value) => value.length === 10 ? formatDateOnly(value) : formatExtraWorkOverviewCreatedDate(value)} dateTime={formatDateTime}
        renderStatus={(batch) => {
          const badge = getMeasurementBatchStatusBadge(batch);
          return <span className={`${badge.className} measurement-overview-status`}>
            <ProjectRecordStatusControl
              active={openStatusBatchId === batch.id} label={badge.label}
              showCaret={false}
              menuHeading=""
              ariaLabel={`${formatMeasurementPackageNumber(siteNumber, batch.number, batch.title)}: Status ${badge.label}`}
              busy={reviewActionLoading || statusActionId !== null}
              options={!archiveMode && canPromoteStatus ? measurementStatusPromotionOptions(batch.status, batch.customer_signed_at, batch.status_rollback_floor) : []}
              onClose={() => setOpenStatusBatchId(null)}
              onSelect={(status) => { setOpenStatusBatchId(null); onPromoteStatus(batch, status); }}
              onToggle={() => setOpenStatusBatchId(current => current === batch.id ? null : batch.id)}
            />
          </span>;
        }}
        renderActions={(batch) => canCreateBatch ? <div className="measurement-overview-more">
          <ProjectRecordStatusControl
            active={openOverviewActionId === batch.id} label="⋯" showCaret={false}
            menuLabel="Aufmaßaktionen" menuHeading="" menuAlign="end"
            menuWidthAnchor=".measurement-overview-detail-head > div"
            ariaLabel={`Weitere Aktionen für ${formatMeasurementPackageNumber(siteNumber, batch.number, batch.title)}`}
            busy={reviewActionLoading || deletingBatchId !== null || restoringBatchId !== null}
            options={[{value: "label", label: "Aufmaß beschriften"}, {value: "action", label: archiveMode ? "Wiederherstellen" : "Aufmaß Archivieren"}]}
            onClose={() => setOpenOverviewActionId(null)}
            onToggle={() => setOpenOverviewActionId(current => current === batch.id ? null : batch.id)}
            onSelect={(action) => { setOpenOverviewActionId(null); if (action === "label") setLabelBatch(batch); else if (archiveMode) void restoreBatch(batch); else void deleteBatch(batch); }}
          />
        </div> : null}
      />
      {labelBatch ? <MeasurementLabelDialog key={labelBatch.id} batch={labelBatch}
        title={formatMeasurementPackageNumber(siteNumber, labelBatch.number, labelBatch.title)}
        onSave={onLabelBatch} onClose={() => setLabelBatch(null)} /> : null}
      {isCreateDialogOpen ? (
        <div
          className="measurement-create-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !isCreatingBatch) {
              setIsCreateDialogOpen(false);
            }
          }}
        >
          <section
            aria-labelledby="measurement-create-modal-title"
            aria-modal="true"
            className="measurement-create-modal"
            role="dialog"
          >
            <header className="measurement-create-modal-header">
              <div>
                <h3 id="measurement-create-modal-title">Aufmaß anlegen</h3>
                <p>Neues Aufmaßpaket direkt in der Projektakte erstellen.</p>
              </div>
              <button
                aria-label="Dialog schließen"
                className="measurement-create-modal-close"
                disabled={isCreatingBatch}
                type="button"
                onClick={() => setIsCreateDialogOpen(false)}
              >
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className="measurement-create-modal-form">
              <label className="measurement-create-field" htmlFor={`${createAreaLabelId}-input`}>
                <span id={createAreaLabelId}>Hinweis</span>
                <input
                  autoFocus
                  id={`${createAreaLabelId}-input`}
                  maxLength={260}
                  placeholder="Optionaler Hinweis zum Aufmaß"
                  type="text"
                  value={createAreaLocation}
                  onChange={(event) => {
                    setCreateAreaLocation(event.target.value);
                    setCreateError(null);
                    setForceDuplicateConfirmation(false);
                  }}
                />
              </label>
              <label className="measurement-create-field" htmlFor={`${createDateLabelId}-input`}>
                <span id={createDateLabelId}>Aufmaßdatum *</span>
                <input
                  id={`${createDateLabelId}-input`}
                  type="date"
                  value={createMeasurementDate}
                  onChange={(event) => {
                    setCreateMeasurementDate(event.target.value);
                    setCreateError(null);
                    setForceDuplicateConfirmation(false);
                  }}
                />
              </label>
              <div className="measurement-create-field">
                <span id={createEmployeeLabelId}>Verantwortlicher Monteur</span>
                <DashboardNotePicker
                  emptyText="Kein aktiver interner Monteur gefunden"
                  error={measurementWorkersError}
                  errorText="Monteure konnten nicht geladen werden."
                  labelId={createEmployeeLabelId}
                  listLabel="Verantwortlichen Monteur auswählen"
                  loading={measurementWorkersLoading}
                  loadingText="Monteure werden geladen..."
                  options={workerPickerOptions}
                  searchLabel="Monteur suchen"
                  searchPlaceholder="Monteur suchen…"
                  value={createEmployeeId}
                  onChange={(value) => {
                    setCreateEmployeeId(value);
                    setCreateError(null);
                  }}
                />
              </div>
              {matchingDraft || forceDuplicateConfirmation ? (
                <div className="measurement-create-duplicate-note" role="note">
                  Für diesen Hinweis und dieses Datum besteht bereits ein offener Entwurf. Ein weiteres Aufmaß kann bewusst trotzdem angelegt werden.
                </div>
              ) : null}
              {createError ? <div className="project-record-empty-state is-error"><strong>{createError}</strong></div> : null}
            </div>
            <footer className="measurement-create-modal-actions">
              <button
                className="secondary-action"
                disabled={isCreatingBatch}
                type="button"
                onClick={() => setIsCreateDialogOpen(false)}
              >
                Abbrechen
              </button>
              <button
                className="primary-action"
                disabled={
                  isCreatingBatch
                  || !createMeasurementDate
                }
                type="button"
                onClick={() => void submitCreateBatch()}
              >
                {isCreatingBatch
                  ? "Wird angelegt..."
                  : matchingDraft || forceDuplicateConfirmation
                    ? "Trotzdem anlegen"
                    : "Aufmaß anlegen"}
              </button>
            </footer>
          </section>
        </div>
      ) : null}
    </>
  );
}

function MeasurementAreaLabelInput({ label, disabled, onEdit, onCommit }: {
  label: string;
  disabled: boolean;
  onEdit: (value: string) => void;
  onCommit: () => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input className="measurement-area-input" value={draft ?? label} disabled={disabled}
      placeholder={label ? undefined : "Bereich / Ort"} aria-label="Bauteil oder Ort"
      onChange={event => {
        setDraft(event.currentTarget.value);
        onEdit(event.currentTarget.value);
      }}
      onBlur={async () => {
        if (draft === null) return;
        const saved = await onCommit();
        if (saved !== null) setDraft(current => current === draft ? null : current);
      }}
    />
  );
}

function MeasurementReviewTable({
  marksCacheKey = null,
  items,
  persistedAreas,
  positionSuggestions,
  freePositionOnly,
  canEditRows,
  reviewActionLoading,
  savingEntryId,
  onDraftSave,
  onDraftReset,
  onCreateArea,
  onRenameArea,
  onCellCreate,
  onFreeItemCreate,
  onFreeItemUpdate,
  onFreeItemDelete,
}: {
  items: MobileMeasurementItem[];
  marksCacheKey?: string | null;
  persistedAreas?: MobileMeasurementBatch["area_rows"];
  positionSuggestions: MeasurementPositionSuggestion[];
  freePositionOnly: boolean;
  canEditRows: boolean;
  reviewActionLoading: boolean;
  savingEntryId: number | null;
  onDraftSave: (entry: MobileMeasurementItem["entries"][number], draft: MeasurementEntryDraft | undefined) => void;
  onDraftReset: (entry: MobileMeasurementItem["entries"][number]) => void;
  onCreateArea: (label: string, rowIndex: number) => Promise<void>;
  onRenameArea: (previous: string, replacement: string) => Promise<void>;
  onCellCreate: (item: { id: number; position: string }, areaLabel: string, quantity: number) => Promise<void>;
  onFreeItemCreate: (payload: MobileMeasurementFreeItemPayload) => Promise<MobileMeasurementItem>;
  onFreeItemUpdate: (item: MobileMeasurementItem, payload: MeasurementItemUpdatePayload) => Promise<MobileMeasurementItem>;
  onFreeItemDelete: (item: MobileMeasurementItem) => Promise<void>;
}) {
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const markTableRef = useRef<HTMLTableElement | null>(null);
  const markEvents = useMeasurementReviewMarks(markTableRef, marksCacheKey);
  const areaLabelDraftsRef = useRef(new Map<number, string>());
  const [areaValidationError, setAreaValidationError] = useState<string | null>(null);
  const pendingAreaSavesRef = useRef(new Map<number, { label: string; result: Promise<string | null> }>());
  const savingCellKeysRef = useRef<Set<string>>(new Set());
  const pendingCreatedCellFocusRef = useRef<{ cellKey: string; source: HTMLInputElement } | null>(null);
  const pendingNewAreaFocusRef = useRef(false);
  const [minimumAreaRowCount, setMinimumAreaRowCount] = useState(MEASUREMENT_TABLE_MIN_AREA_ROWS);
  const [viewportColumnCount, setViewportColumnCount] = useState(MEASUREMENT_TABLE_MIN_COLUMNS);
  const [manualColumnDrafts, setManualColumnDrafts] = useState<Record<string, MeasurementManualColumnDraft>>({});
  const [manualColumnTotals, setManualColumnTotals] = useState<Record<string, number>>({});
  const [suggestionState, setSuggestionState] = useState<MeasurementSuggestionState>(null);
  const [savingPositionItemId, setSavingPositionItemId] = useState<number | null>(null);
  // The draft input is reused for the next empty column after creation. Move
  // Enter's focus to the persisted cell instead, once React has rendered it.
  useLayoutEffect(() => {
    const pending = pendingCreatedCellFocusRef.current;
    if (!pending) return;
    const focused = document.activeElement;
    if (focused !== pending.source && !(focused === document.body && !pending.source.isConnected)) {
      pendingCreatedCellFocusRef.current = null;
      return;
    }
    const target = Array.from(tableWrapRef.current?.querySelectorAll<HTMLInputElement>("input[data-measurement-cell]") ?? [])
      .find(input => input.dataset.measurementCell === pending.cellKey);
    if (!target || target.disabled) return;
    pendingCreatedCellFocusRef.current = null;
    target.focus({ preventScroll: true });
  });
  const activeManualColumnIndexes = useMemo(() => Object.entries(manualColumnDrafts)
    .filter(([columnKey, draft]) => (
      columnKey.startsWith(`${MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY}-`)
      && Boolean(draft.position.trim() || draft.description.trim() || draft.unit.trim())
    ))
    .map(([columnKey]) => Number(columnKey.slice(MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY.length + 1)))
    .filter(Number.isFinite), [manualColumnDrafts]);
  const activeQuantityColumnIndexes = useMemo(() => Object.entries(manualColumnTotals)
    .filter(([columnKey, total]) => columnKey.startsWith(`${MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY}-`) && total > 0)
    .map(([columnKey]) => Number(columnKey.slice(MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY.length + 1)))
    .filter(Number.isFinite), [manualColumnTotals]);
  const highestActiveFreeColumnIndex = Math.max(0, ...activeManualColumnIndexes, ...activeQuantityColumnIndexes);
  const freeInputColumnCount = freePositionOnly
    ? Math.max(MEASUREMENT_FREE_INPUT_MIN_COLUMNS - items.length, highestActiveFreeColumnIndex + 1, 1)
    : Math.max(highestActiveFreeColumnIndex + 1, 1);
  const displayColumnCount = freePositionOnly
    ? items.length + freeInputColumnCount
    : Math.max(MEASUREMENT_TABLE_MIN_COLUMNS, items.length + freeInputColumnCount, viewportColumnCount);
  const fillerColumnCount = freePositionOnly
    ? 0
    : Math.max(0, displayColumnCount - items.length - freeInputColumnCount);
  const displayColumns: Array<
    | { key: string; kind: "item"; item: MobileMeasurementItem }
    | { key: string; kind: "placeholder"; index: number }
    | { key: string; kind: "office-extra"; index: number }
  > = useMemo(() => {
    const itemColumns = items.map((item) => ({ key: `item-${item.id}`, kind: "item" as const, item }));
    if (freePositionOnly) {
      return [
        ...itemColumns,
        ...Array.from({ length: freeInputColumnCount }, (_, index) => ({
          key: `${MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY}-${index + 1}`,
          kind: "office-extra" as const,
          index: index + 1,
        })),
      ];
    }
    return [
      ...itemColumns,
      ...Array.from({ length: freeInputColumnCount }, (_, index) => ({
        key: `${MEASUREMENT_OFFICE_EXTRA_COLUMN_KEY}-${index + 1}`,
        kind: "office-extra" as const,
        index: index + 1,
      })),
      ...Array.from({ length: fillerColumnCount }, (_, index) => ({
        key: `placeholder-column-${index + 1}`,
        kind: "placeholder" as const,
        index: index + 1,
      })),
    ];
  }, [items, fillerColumnCount, freeInputColumnCount, freePositionOnly]);
  const displayAreaRows: MeasurementMatrixAreaRow[] = useMemo(
    () => buildMeasurementMatrixAreaRows(items, persistedAreas, minimumAreaRowCount),
    [items, persistedAreas, minimumAreaRowCount],
  );
  useLayoutEffect(() => {
    if (!pendingNewAreaFocusRef.current) return;
    pendingNewAreaFocusRef.current = false;
    const inputs = tableWrapRef.current?.querySelectorAll<HTMLInputElement>(".measurement-area-input");
    const input = inputs?.[inputs.length - 1];
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [displayAreaRows]);

  function addAreaRow(): void {
    if (!canEditRows || reviewActionLoading) return;
    pendingNewAreaFocusRef.current = true;
    setMinimumAreaRowCount((current) => Math.max(current, displayAreaRows.length) + 1);
  }
  const entryGroups = useMemo(() => {
    const groups = new Map<string, MobileMeasurementItem["entries"]>();
    for (const item of items) {
      for (const entry of item.entries) {
        const key = `${item.id}:${getMeasurementAreaKey(entry.area_or_comment)}`;
        const entries = groups.get(key) ?? [];
        entries.push(entry);
        groups.set(key, entries);
      }
    }
    return groups;
  }, [items]);
  const totalsByItemId = useMemo(() => new Map(items.map((item) => [item.id, getMeasurementCellQuantity(item.entries)])), [items]);
  const suggestionMatches = useMemo(() => {
    if (!suggestionState?.query.trim()) {
      return [];
    }
    const query = suggestionState.query.trim().toLocaleLowerCase("de-DE");
    return positionSuggestions
      .filter((item) => (
        item.position.toLocaleLowerCase("de-DE").includes(query)
        || item.description.toLocaleLowerCase("de-DE").includes(query)
      ))
      .sort((left, right) => left.position.localeCompare(right.position, "de-DE", { numeric: true, sensitivity: "base" }))
      .slice(0, 8);
  }, [positionSuggestions, suggestionState]);
  const tableStyle = useMemo(() => ({
    "--measurement-axis-width": `${MEASUREMENT_TABLE_AXIS_WIDTH}px`,
    "--measurement-position-width": `${MEASUREMENT_TABLE_POSITION_WIDTH}px`,
    "--measurement-table-width": `${MEASUREMENT_TABLE_AXIS_WIDTH + displayColumnCount * MEASUREMENT_TABLE_POSITION_WIDTH}px`,
  }) as CSSProperties, [displayColumnCount]);

  useEffect(() => {
    const node = tableWrapRef.current;
    if (!node || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const updateViewportColumns = () => {
      const availableWidth = Math.max(0, node.clientWidth - MEASUREMENT_TABLE_AXIS_WIDTH);
      setViewportColumnCount(Math.max(MEASUREMENT_TABLE_MIN_COLUMNS, Math.ceil(availableWidth / MEASUREMENT_TABLE_POSITION_WIDTH)));
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const availableHeight = Math.max(160, Math.floor(viewportHeight - node.getBoundingClientRect().top - 16));
      node.style.setProperty("--measurement-review-available-height", `${availableHeight}px`);
    };

    updateViewportColumns();
    const observer = new ResizeObserver(updateViewportColumns);
    observer.observe(node);
    const workspace = node.closest(".site-detail-page");
    if (workspace) observer.observe(workspace);
    window.addEventListener("resize", updateViewportColumns);
    window.visualViewport?.addEventListener("resize", updateViewportColumns);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateViewportColumns);
      window.visualViewport?.removeEventListener("resize", updateViewportColumns);
    };
  }, []);

  useEffect(() => {
    if (!suggestionState) {
      return undefined;
    }
    const closeSuggestionOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;
      const anchor = target instanceof Element
        ? target.closest<HTMLElement>("[data-position-suggestion-column]")
        : null;
      if (anchor?.dataset.positionSuggestionColumn !== suggestionState.columnKey) {
        setSuggestionState(null);
      }
    };
    document.addEventListener("pointerdown", closeSuggestionOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeSuggestionOnOutsidePointer);
  }, [suggestionState]);

  useLayoutEffect(() => {
    if (!suggestionState) {
      return undefined;
    }
    const updateSuggestionAlignment = () => {
      const anchor = Array.from(
        tableWrapRef.current?.querySelectorAll<HTMLElement>("[data-position-suggestion-column]") ?? [],
      ).find((element) => element.dataset.positionSuggestionColumn === suggestionState.columnKey);
      if (!anchor) {
        return;
      }
      const alignment = getMeasurementSuggestionAlignment(anchor.getBoundingClientRect(), window.innerWidth);
      setSuggestionState((current) => current?.columnKey === suggestionState.columnKey && current.alignment !== alignment
        ? { ...current, alignment }
        : current);
    };
    updateSuggestionAlignment();
    window.addEventListener("resize", updateSuggestionAlignment);
    window.addEventListener("scroll", updateSuggestionAlignment, true);
    return () => {
      window.removeEventListener("resize", updateSuggestionAlignment);
      window.removeEventListener("scroll", updateSuggestionAlignment, true);
    };
  }, [suggestionState?.columnKey]);

  function openPositionSuggestions(columnKey: string, query: string, anchor: HTMLElement): void {
    const alignment = getMeasurementSuggestionAlignment(anchor.getBoundingClientRect(), window.innerWidth);
    setSuggestionState({ columnKey, query, activeIndex: 0, alignment });
  }

  function getAreaLabel(area: MeasurementMatrixAreaRow): string {
    return areaLabelDraftsRef.current.get(area.rowIndex) ?? area.label;
  }

  function saveAreaLabelDraft(area: MeasurementMatrixAreaRow): Promise<string | null> {
    const index = area.rowIndex;
    const draft = areaLabelDraftsRef.current.get(index);
    if (draft === undefined && !pendingAreaSavesRef.current.has(index)) {
      return Promise.resolve(area.storedLabel);
    }
    const nextLabel = normalizeMeasurementAreaLabel(draft ?? area.label);
    const pending = pendingAreaSavesRef.current.get(index);
    if (pending?.label === nextLabel) return pending.result;
    if (nextLabel && displayAreaRows.some(row =>
      row.rowIndex !== index && row.label && row.key === getMeasurementAreaKey(nextLabel)
    )) {
      setAreaValidationError(`„${nextLabel}“ ist bereits in einer anderen Zeile eingetragen.`);
      return Promise.resolve(null);
    }
    setAreaValidationError(null);

    // Blur and the first quantity can be saved back-to-back. Keep writes in
    // order for this one row while other locations remain independently editable.
    async function persist(): Promise<string | null> {
      const previous = pending ? await pending.result : area.storedLabel;
      if (previous === null) return null;
      if (!nextLabel || nextLabel === normalizeMeasurementAreaLabel(previous)) return previous;
      try {
        if (previous) {
          if (!pending && !area.hasSavedSlot) await onCreateArea(previous, index);
          await onRenameArea(previous, nextLabel);
        } else {
          await onCreateArea(nextLabel, index);
        }
        return nextLabel;
      } catch {
        // Keep the draft available for a retry. The parent shows the server error.
        return null;
      }
    }
    const result = persist().then(saved => {
      if (pendingAreaSavesRef.current.get(index)?.result === result) {
        pendingAreaSavesRef.current.delete(index);
        if (saved !== null && areaLabelDraftsRef.current.get(index) === draft) {
          areaLabelDraftsRef.current.delete(index);
        }
      }
      return saved;
    });
    pendingAreaSavesRef.current.set(index, { label: nextLabel, result });
    return result;
  }

  function getManualColumnDraft(columnKey: string): MeasurementManualColumnDraft {
    return manualColumnDrafts[columnKey] ?? { position: "", description: "", unit: "", linkedItemId: null };
  }

  function updateManualColumnDraft(columnKey: string, patch: Partial<MeasurementManualColumnDraft>): void {
    setManualColumnDrafts((current) => ({
      ...current,
      [columnKey]: {
        position: current[columnKey]?.position ?? "",
        description: current[columnKey]?.description ?? "",
        unit: current[columnKey]?.unit ?? "",
        linkedItemId: current[columnKey]?.linkedItemId ?? null,
        ...patch,
      },
    }));
  }

  async function selectPositionSuggestion(
    columnKey: string,
    suggestion: MeasurementPositionSuggestion,
    existingItem?: MobileMeasurementItem,
  ): Promise<void> {
    setSuggestionState(null);
    if (existingItem) {
      setSavingPositionItemId(existingItem.id);
      try {
        await onFreeItemUpdate(existingItem, {
          position: suggestion.position,
          linked_measurement_item_id: suggestion.id,
        });
      } finally {
        setSavingPositionItemId(null);
      }
      clearManualColumnDraft(columnKey);
      return;
    }
    if (freePositionOnly) {
      await onFreeItemCreate({
        position: suggestion.position,
        description: suggestion.description,
        unit: normalizeMeasurementUnitDisplay(suggestion.unit),
        linked_measurement_item_id: suggestion.id,
        quantity: 0,
      });
      clearManualColumnDraft(columnKey);
      return;
    }
    updateManualColumnDraft(columnKey, {
      position: suggestion.position,
      description: suggestion.description,
      unit: normalizeMeasurementUnitDisplay(suggestion.unit),
      linkedItemId: suggestion.linkedItem?.id ?? null,
    });
    setSuggestionState(null);
  }

  function updateManualColumnTotal(columnKey: string): void {
    const node = tableWrapRef.current;
    if (!node) {
      return;
    }
    const inputs = node.querySelectorAll<HTMLInputElement>(`input[data-manual-column="${columnKey}"]`);
    let total = 0;
    inputs.forEach((input) => {
      const quantity = parseMeasurementQuantityInput(input.value);
      if (quantity !== null) {
        total += quantity;
      }
    });
    setManualColumnTotals((current) => ({ ...current, [columnKey]: total }));
  }

  function clearManualColumnDraft(columnKey: string): void {
    setManualColumnDrafts((current) => {
      const next = { ...current };
      delete next[columnKey];
      return next;
    });
    setManualColumnTotals((current) => {
      const next = { ...current };
      delete next[columnKey];
      return next;
    });
  }

  function removeManualColumnDraft(columnKey: string): void {
    if (!canEditRows || reviewActionLoading || [...savingCellKeysRef.current].some(key => key.endsWith(`-${columnKey}`))) return;
    const draft = getManualColumnDraft(columnKey);
    if (!window.confirm(`Neue Position ${draft.position || draft.description} wirklich entfernen?`)) return;
    tableWrapRef.current?.querySelectorAll<HTMLInputElement>(`input[data-manual-column="${columnKey}"]`)
      .forEach(input => { input.value = ""; });
    clearManualColumnDraft(columnKey);
    setSuggestionState(null);
  }

  async function createFreeItemFromHeaderDraft(
    columnKey: string,
    patch: Partial<MeasurementManualColumnDraft> = {},
  ): Promise<void> {
    if (!freePositionOnly) {
      return;
    }
    const draft = { ...getManualColumnDraft(columnKey), ...patch };
    const position = draft.position.trim();
    const description = draft.description.trim();
    const unit = normalizeMeasurementUnitDisplay(draft.unit);
    if (!position && !description && !unit) {
      return;
    }
    const cellKey = `header-${columnKey}`;
    if (savingCellKeysRef.current.has(cellKey)) {
      return;
    }
    savingCellKeysRef.current.add(cellKey);
    try {
      await onFreeItemCreate({
        position: position || null,
        description,
        unit,
        linked_measurement_item_id: draft.linkedItemId ?? null,
        quantity: 0,
      });
      clearManualColumnDraft(columnKey);
      setSuggestionState(null);
    } finally {
      savingCellKeysRef.current.delete(cellKey);
    }
  }

  function getCellEntries(item: MobileMeasurementItem, areaKey: string): MobileMeasurementItem["entries"] {
    return entryGroups.get(`${item.id}:${areaKey}`) ?? [];
  }

  async function saveNewCellDraft(
    item: { id: number; position: string },
    area: MeasurementMatrixAreaRow,
    input: HTMLInputElement,
  ): Promise<void> {
    const value = input.value;
    const quantity = parseMeasurementQuantityInput(value);
    if (value.trim() === "") {
      return;
    }
    if (!getAreaLabel(area).trim() || quantity === null) {
      input.value = "";
      return;
    }

    const cellKey = `${area.rowIndex}-${item.id}`;
    if (savingCellKeysRef.current.has(cellKey)) {
      return;
    }
    savingCellKeysRef.current.add(cellKey);
    try {
      const areaLabel = await saveAreaLabelDraft(area);
      if (!areaLabel) return;
      await onCellCreate(item, areaLabel, quantity);
      input.value = "";
    } finally {
      savingCellKeysRef.current.delete(cellKey);
    }
  }

  async function saveOfficeExtraCellDraft(
    columnKey: string,
    area: MeasurementMatrixAreaRow,
    input: HTMLInputElement,
    keepCellFocus = false,
  ): Promise<void> {
    const value = input.value;
    const quantity = parseMeasurementQuantityInput(value);
    if (value.trim() === "") {
      return;
    }
    if (!getAreaLabel(area).trim() || quantity === null) {
      input.value = "";
      updateManualColumnTotal(columnKey);
      return;
    }

    const draft = getManualColumnDraft(columnKey);
    const position = draft.position.trim();
    const description = draft.description.trim();
    const unit = normalizeMeasurementUnitDisplay(draft.unit);
    if (!freePositionOnly && (!description || !unit)) {
      return;
    }

    const cellKey = `${area.rowIndex}-${columnKey}`;
    if (savingCellKeysRef.current.has(cellKey)) {
      return;
    }
    savingCellKeysRef.current.add(cellKey);
    try {
      const areaLabel = await saveAreaLabelDraft(area);
      if (!areaLabel) return;
      const createdItem = await onFreeItemCreate({
        position: position || null,
        description,
        unit,
        linked_measurement_item_id: draft.linkedItemId ?? null,
        quantity,
        area_or_comment: areaLabel,
      });
      if (keepCellFocus) {
        pendingCreatedCellFocusRef.current = {
          cellKey: `${createdItem.id}:${getMeasurementAreaKey(areaLabel)}`,
          source: input,
        };
      }
      input.value = "";
      clearManualColumnDraft(columnKey);
      setSuggestionState(null);
    } finally {
      savingCellKeysRef.current.delete(cellKey);
    }
  }

  async function saveFreeItemPositionDraft(item: MobileMeasurementItem, input: HTMLInputElement): Promise<void> {
    if (!canEditRows || reviewActionLoading) return;
    const currentVisiblePosition = getVisibleMeasurementPosition(item);
    const nextPosition = input.value.trim();
    if (nextPosition === currentVisiblePosition || savingPositionItemId === item.id) {
      input.value = currentVisiblePosition;
      return;
    }

    setSavingPositionItemId(item.id);
    try {
      const updatedItem = await onFreeItemUpdate(item, { position: nextPosition || null });
      input.value = getVisibleMeasurementPosition(updatedItem);
    } catch {
      input.value = currentVisiblePosition;
    } finally {
      setSavingPositionItemId(null);
    }
  }

  async function saveFreeItemTextDraft(
    item: MobileMeasurementItem,
    field: "description" | "unit",
    input: HTMLInputElement | HTMLTextAreaElement,
  ): Promise<void> {
    if (!canEditRows || reviewActionLoading) return;
    // Compare the same normalized representation that is displayed/accepted by
    // the editor. Focus and blur alone must not create a signed PDF correction.
    const currentValue = field === "description"
      ? item.description.trim().replace(/\s+/g, " ")
      : normalizeMeasurementUnitDisplay(item.unit);
    const nextValue = field === "description"
      ? input.value.trim().replace(/\s+/g, " ")
      : normalizeMeasurementUnitDisplay(input.value);
    if (nextValue === currentValue || savingPositionItemId === item.id) {
      input.value = currentValue;
      return;
    }
    if (!nextValue && !freePositionOnly) {
      input.value = currentValue;
      return;
    }

    setSavingPositionItemId(item.id);
    try {
      const updatedItem = await onFreeItemUpdate(item, { [field]: nextValue });
      input.value = field === "description" ? updatedItem.description : (updatedItem.unit ?? "");
    } catch {
      input.value = currentValue;
    } finally {
      setSavingPositionItemId(null);
    }
  }

  async function deleteFreeItem(item: MobileMeasurementItem): Promise<void> {
    if (!canEditRows || reviewActionLoading || savingPositionItemId === item.id) {
      return;
    }
    if (!window.confirm(`Position ${getVisibleMeasurementPosition(item) || item.description} samt Mengen wirklich aus diesem Aufmaß entfernen?`)) {
      return;
    }
    setSavingPositionItemId(item.id);
    try {
      await onFreeItemDelete(item);
    } catch {
      // The parent displays the API error; keep the column available for retry.
    } finally {
      setSavingPositionItemId(null);
    }
  }

  async function saveExistingQuantityDraft(area: MeasurementMatrixAreaRow, entry: MeasurementEntry, input: HTMLInputElement): Promise<void> {
    const quantity = input.value;
    const label = await saveAreaLabelDraft(area);
    if (label) onDraftSave(entry, { area_or_comment: label, quantity });
  }

  return (
    <div className="measurement-table-surface measurement-review-table-wrap" ref={tableWrapRef} role="region" aria-label="Tabellarische Aufmaßaufstellung">
      {areaValidationError && <div className="project-record-empty-state is-error" role="alert">{areaValidationError}</div>}
      <table className="measurement-table-view measurement-matrix-table measurement-review-table" style={tableStyle}
        ref={markTableRef} {...markEvents}
        onKeyDown={(event) => navigateMeasurementTable(event.nativeEvent, event.currentTarget)}>
        <colgroup>
          <col className="measurement-matrix-label-col" data-review-column="axis" />
          {displayColumns.map((column) => (
            <col className="measurement-matrix-position-col" key={column.key} data-review-column={column.key} />
          ))}
        </colgroup>
        <thead>
          <tr className="measurement-matrix-meta-row measurement-matrix-position-row" data-review-row="position">
            <th className="measurement-matrix-axis" scope="row">Pos.-Nr.</th>
            {displayColumns.map((column) => {
              if (column.kind === "item") {
                const visiblePosition = getVisibleMeasurementPosition(column.item);
                {
                  const isSavingPosition = savingPositionItemId === column.item.id;
                  const suggestionColumnKey = `item-${column.item.id}`;
                  const isSuggestionOpen = suggestionState?.columnKey === suggestionColumnKey
                    && suggestionMatches.length > 0;
                  const positionInput = (
                    <input
                      key={`${column.item.id}-${column.item.updated_at}-${visiblePosition}`}
                      className="measurement-placeholder-header-input is-free-position"
                      defaultValue={visiblePosition}
                      disabled={!canEditRows || reviewActionLoading || isSavingPosition}
                      aria-label={`Positionsnummer für ${column.item.description}`}
                      placeholder="Pos."
                      autoComplete="off"
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        openPositionSuggestions(suggestionColumnKey, value, event.currentTarget);
                      }}
                      onFocus={(event) => {
                        if (event.currentTarget.value.trim()) {
                          openPositionSuggestions(suggestionColumnKey, event.currentTarget.value, event.currentTarget);
                        }
                      }}
                      onBlur={(event) => void saveFreeItemPositionDraft(column.item, event.currentTarget)}
                      onKeyDown={(event) => {
                        if (event.key === "ArrowDown" && suggestionMatches.length > 0) {
                          event.preventDefault();
                          setSuggestionState((current) => current?.columnKey === suggestionColumnKey
                            ? { ...current, activeIndex: Math.min(current.activeIndex + 1, suggestionMatches.length - 1) }
                            : current);
                        }
                        if (event.key === "ArrowUp" && suggestionMatches.length > 0) {
                          event.preventDefault();
                          setSuggestionState((current) => current?.columnKey === suggestionColumnKey
                            ? { ...current, activeIndex: Math.max(current.activeIndex - 1, 0) }
                            : current);
                        }
                        if (event.key === "Enter") {
                          event.preventDefault();
                          if (suggestionState?.columnKey === suggestionColumnKey && suggestionMatches.length > 0) {
                            void selectPositionSuggestion(
                              suggestionColumnKey,
                              suggestionMatches[suggestionState.activeIndex] ?? suggestionMatches[0],
                              column.item,
                            );
                          } else {
                            void saveFreeItemPositionDraft(column.item, event.currentTarget);
                          }
                        }
                        if (event.key === "Escape") {
                          event.currentTarget.value = visiblePosition;
                          setSuggestionState(null);
                        }
                      }}
                    />
                  );
                  return (
              <th
                className="measurement-matrix-position-heading"
                data-position-suggestion-column={suggestionColumnKey}
                key={column.key}
                scope="col"
              >
                  <div className="measurement-free-position-head">
                    {positionInput}
                    <button
                      aria-label={`Position ${visiblePosition || column.item.description} löschen`}
                      className="measurement-free-position-delete"
                      disabled={!canEditRows || reviewActionLoading || isSavingPosition}
                      title="Position aus diesem Aufmaß entfernen"
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void deleteFreeItem(column.item)}
                    ><X size={10} aria-hidden="true" /></button>
                  </div>
                {isSuggestionOpen ? (
                  <div className={`measurement-position-suggestions is-aligned-${suggestionState.alignment}`} role="listbox">
                    {suggestionMatches.map((suggestion, index) => (
                      <button
                        className={index === suggestionState.activeIndex ? "is-active" : ""}
                        key={suggestion.id}
                        type="button"
                        role="option"
                        aria-selected={index === suggestionState.activeIndex}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          void selectPositionSuggestion(suggestionColumnKey, suggestion, column.item);
                        }}
                      >
                        <strong>{suggestion.position}</strong>
                        <span>{suggestion.description}</span>
                        <small>{normalizeMeasurementUnitDisplay(suggestion.unit)}</small>
                      </button>
                    ))}
                  </div>
                ) : null}
              </th>
                  );
                }
              }
              if (column.kind === "placeholder") {
                return (
                  <th className="measurement-matrix-position-heading measurement-matrix-placeholder-heading" key={column.key} scope="col" />
                );
              }
              const draft = getManualColumnDraft(column.key);
              const hasDraft = Boolean(draft.position.trim() || draft.description.trim() || draft.unit.trim());
              const isSuggestionOpen = suggestionState?.columnKey === column.key && suggestionMatches.length > 0;
              return (
              <th
                className="measurement-matrix-position-heading measurement-matrix-placeholder-heading measurement-matrix-office-extra-heading"
                data-position-suggestion-column={column.key}
                key={column.key}
                scope="col"
              >
                <div className={hasDraft ? "measurement-free-position-head" : undefined}>
                <input
                  className="measurement-placeholder-header-input"
                  value={draft.position}
                  disabled={!canEditRows || reviewActionLoading}
                  aria-label="Büro-Zusatzposition Pos.-Nr."
                  placeholder="Pos."
                  autoComplete="off"
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    updateManualColumnDraft(column.key, { position: value, linkedItemId: null });
                    openPositionSuggestions(column.key, value, event.currentTarget);
                  }}
                  onFocus={(event) => {
                    if (event.currentTarget.value.trim()) {
                      openPositionSuggestions(column.key, event.currentTarget.value, event.currentTarget);
                    }
                  }}
                  onBlur={(event) => void createFreeItemFromHeaderDraft(column.key, { position: event.currentTarget.value })}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown" && suggestionMatches.length > 0) {
                      event.preventDefault();
                      setSuggestionState((current) => current?.columnKey === column.key
                        ? { ...current, activeIndex: Math.min(current.activeIndex + 1, suggestionMatches.length - 1) }
                        : current);
                    }
                    if (event.key === "ArrowUp" && suggestionMatches.length > 0) {
                      event.preventDefault();
                      setSuggestionState((current) => current?.columnKey === column.key
                        ? { ...current, activeIndex: Math.max(current.activeIndex - 1, 0) }
                        : current);
                    }
                    if (event.key === "Enter" && suggestionState?.columnKey === column.key && suggestionMatches.length > 0) {
                      event.preventDefault();
                      void selectPositionSuggestion(column.key, suggestionMatches[suggestionState.activeIndex] ?? suggestionMatches[0]);
                    }
                    if (event.key === "Escape") {
                      setSuggestionState(null);
                    }
                  }}
                />
                {hasDraft ? <button type="button" className="measurement-free-position-delete"
                  aria-label={`Neue Position ${draft.position || draft.description} entfernen`}
                  title="Neue Position entfernen" disabled={!canEditRows || reviewActionLoading}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => removeManualColumnDraft(column.key)}><X size={10} aria-hidden="true" /></button> : null}
                </div>
                {isSuggestionOpen ? (
                  <div className={`measurement-position-suggestions is-aligned-${suggestionState.alignment}`} role="listbox">
                    {suggestionMatches.map((item, index) => (
                      <button
                        className={index === suggestionState.activeIndex ? "is-active" : ""}
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={index === suggestionState.activeIndex}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          void selectPositionSuggestion(column.key, item);
                        }}
                      >
                        <strong>{item.position}</strong>
                        <span>{item.description}</span>
                        <small>{normalizeMeasurementUnitDisplay(item.unit)}</small>
                      </button>
                    ))}
                  </div>
                ) : null}
              </th>
              );
            })}
          </tr>
          <tr className="measurement-matrix-meta-row measurement-matrix-description-row" data-review-row="description">
            <th className="measurement-matrix-axis" scope="row">Beschreibung</th>
            {displayColumns.map((column) => {
              if (column.kind === "item") {
                {
                  return (
                    <th className="measurement-matrix-description-heading" key={column.key} scope="col">
                      <textarea
                        key={`${column.item.id}-${column.item.description}`}
                        className="measurement-placeholder-header-input is-description"
                        defaultValue={column.item.description}
                        disabled={!canEditRows || reviewActionLoading || savingPositionItemId === column.item.id}
                        aria-label={`Beschreibung für Position ${getVisibleMeasurementPosition(column.item) || column.item.id}`}
                        placeholder="Beschreibung"
                        rows={6}
                        onBlur={(event) => void saveFreeItemTextDraft(column.item, "description", event.currentTarget)}
                      />
                    </th>
                  );
                }
              }
              if (column.kind === "placeholder") {
                return (
                  <th className="measurement-matrix-description-heading measurement-matrix-placeholder-heading" key={column.key} scope="col" />
                );
              }
              return (
              <th className="measurement-matrix-description-heading measurement-matrix-placeholder-heading measurement-matrix-office-extra-heading" key={column.key} scope="col">
                <textarea
                  className="measurement-placeholder-header-input is-description"
                  value={getManualColumnDraft(column.key).description}
                  disabled={!canEditRows || reviewActionLoading}
                  aria-label="Büro-Zusatzposition Beschreibung"
                  placeholder="Beschreibung"
                  rows={6}
                  onChange={(event) => updateManualColumnDraft(column.key, { description: event.currentTarget.value })}
                  onBlur={(event) => void createFreeItemFromHeaderDraft(column.key, { description: event.currentTarget.value })}
                />
              </th>
              );
            })}
          </tr>
          <tr className="measurement-matrix-meta-row measurement-matrix-unit-row" data-review-row="unit">
            <th className="measurement-matrix-axis" scope="row">Einheit</th>
            {displayColumns.map((column) => {
              if (column.kind === "item") {
                {
                  return (
                    <th className="measurement-matrix-unit-heading" key={column.key} scope="col">
                      <input
                        key={`${column.item.id}-${column.item.unit}`}
                        className="measurement-placeholder-header-input"
                        defaultValue={normalizeMeasurementUnitDisplay(column.item.unit)}
                        disabled={!canEditRows || reviewActionLoading || savingPositionItemId === column.item.id}
                        aria-label={`Einheit für Position ${getVisibleMeasurementPosition(column.item) || column.item.id}`}
                        placeholder="Einheit"
                        onBlur={(event) => void saveFreeItemTextDraft(column.item, "unit", event.currentTarget)}
                      />
                    </th>
                  );
                }
              }
              if (column.kind === "placeholder") {
                return (
                  <th className="measurement-matrix-unit-heading measurement-matrix-placeholder-heading" key={column.key} scope="col" />
                );
              }
              return (
              <th className="measurement-matrix-unit-heading measurement-matrix-placeholder-heading measurement-matrix-office-extra-heading" key={column.key} scope="col">
                <input
                  className="measurement-placeholder-header-input"
                  value={getManualColumnDraft(column.key).unit}
                  disabled={!canEditRows || reviewActionLoading}
                  aria-label="Büro-Zusatzposition Einheit"
                  placeholder="Einheit"
                  onChange={(event) => updateManualColumnDraft(column.key, { unit: event.currentTarget.value })}
                  onBlur={(event) => {
                    updateManualColumnDraft(column.key, { unit: normalizeMeasurementUnitDisplay(event.currentTarget.value) });
                    void createFreeItemFromHeaderDraft(column.key, { unit: event.currentTarget.value });
                  }}
                />
              </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          <tr className="measurement-matrix-section-row" data-review-row="section">
            <th className="measurement-matrix-axis" scope="row">Bauteil / Ort</th>
            {displayColumns.map((column) => (
              <td
                className={column.kind === "item" ? undefined : `measurement-matrix-placeholder-cell${column.kind === "office-extra" ? " is-office-extra-column" : ""}`}
                key={column.key}
              />
            ))}
          </tr>
          {displayAreaRows.map((area) => {
            const areaLabel = getAreaLabel(area);
            return (
            <tr key={area.rowIndex} data-review-row={`area:${area.key}`}>
              <th className={`measurement-matrix-axis measurement-matrix-area-axis${area.label ? "" : " is-placeholder-row"}`} scope="row">
                <MeasurementAreaLabelInput label={area.label} disabled={!canEditRows || reviewActionLoading}
                  onEdit={value => areaLabelDraftsRef.current.set(area.rowIndex, value)}
                  onCommit={() => saveAreaLabelDraft(area)}
                />
              </th>
              {displayColumns.map((column) => {
                if (column.kind === "placeholder") {
                  return (
                    <td className="measurement-matrix-empty-cell measurement-matrix-placeholder-cell" key={column.key} />
                  );
                }
                if (column.kind === "office-extra") {
                  const manualDraft = getManualColumnDraft(column.key);
                  const isManualColumnActive = Boolean(
                    manualDraft.position.trim()
                    || manualDraft.description.trim()
                    || manualDraft.unit.trim(),
                  );
                  return (
                    <td className={`measurement-matrix-empty-cell is-office-extra-column${isManualColumnActive ? " is-manual-column" : " measurement-matrix-placeholder-cell"}`} key={column.key}>
                      <input
                        className="measurement-table-input is-quantity"
                        data-manual-column={column.key}
                        disabled={!canEditRows || reviewActionLoading}
                        inputMode="decimal"
                        aria-label={`Neue Menge ${areaLabel || "ohne Bereich"} in Büro-Zusatzspalte`}
                        title="Büro-Zusatzposition: Pos.-Nr., Beschreibung und Einheit oben eintragen, danach Menge speichern."
                        onInput={(event) => {
                          syncMeasurementNegativeInputClass(event.currentTarget);
                          updateManualColumnTotal(column.key);
                        }}
                        onBlur={(event) => {
                          updateManualColumnTotal(column.key);
                          void saveOfficeExtraCellDraft(column.key, area, event.currentTarget);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            updateManualColumnTotal(column.key);
                            void saveOfficeExtraCellDraft(column.key, area, event.currentTarget, true);
                          }
                          if (event.key === "Escape") {
                            event.currentTarget.value = "";
                            updateManualColumnTotal(column.key);
                          }
                        }}
                      />
                    </td>
                  );
                }
                const item = column.item;
                const entries = area.label ? getCellEntries(item, area.key) : [];
                if (entries.length === 0) {
                  return (
                    <td className="measurement-matrix-empty-cell" key={column.key}>
                      <input
                        className="measurement-table-input is-quantity"
                        disabled={!canEditRows || reviewActionLoading}
                        inputMode="decimal"
                        aria-label={`Neue Menge ${areaLabel || "ohne Bereich"} für ${item.position}`}
                        onInput={(event) => syncMeasurementNegativeInputClass(event.currentTarget)}
                        onBlur={(event) => void saveNewCellDraft(item, area, event.currentTarget)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void saveNewCellDraft(item, area, event.currentTarget);
                          }
                          if (event.key === "Escape") {
                            event.currentTarget.value = "";
                          }
                        }}
                      />
                    </td>
                  );
                }
                if (entries.length > 1) {
                  return (
                    <td className={`measurement-matrix-quantity-cell is-combined${getMeasurementCellQuantity(entries) < 0 ? " measurement-negative-quantity" : ""}`} key={item.id}>
                      <strong>{formatMeasurementNumber(getMeasurementCellQuantity(entries))}</strong>
                    </td>
                  );
                }
                const entry = entries[0];
                const displayedQuantity = formatMeasurementDraftQuantity(entry.quantity);
                const isSaving = savingEntryId === entry.id;
                return (
                  <td className={`measurement-matrix-quantity-cell${Number(entry.quantity) < 0 ? " measurement-negative-quantity" : ""}`} key={column.key}>
                    <input
                      key={`${entry.id}-${entry.updated_at}-${entry.quantity}`}
                      className={`measurement-table-input is-quantity${Number(entry.quantity) < 0 ? " measurement-negative-quantity" : ""}`}
                      defaultValue={displayedQuantity}
                      disabled={!canEditRows || reviewActionLoading || isSaving}
                      inputMode="decimal"
                      aria-label={`Menge ${areaLabel || "ohne Bereich"} für ${item.position}`}
                      data-measurement-cell={`${item.id}:${area.key}`}
                      onInput={(event) => syncMeasurementNegativeInputClass(event.currentTarget)}
                      onBlur={(event) => void saveExistingQuantityDraft(area, entry, event.currentTarget)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void saveExistingQuantityDraft(area, entry, event.currentTarget);
                        }
                        if (event.key === "Escape") {
                          event.currentTarget.value = displayedQuantity;
                          onDraftReset(entry);
                        }
                      }}
                    />
                  </td>
                );
              })}
            </tr>
            );
          })}
          {canEditRows ? (
            <tr className="measurement-matrix-add-row">
              <th className="measurement-matrix-axis" scope="row">
                <button
                  className="measurement-add-area-button"
                  type="button"
                  disabled={reviewActionLoading}
                  onClick={addAreaRow}
                >
                  <Plus aria-hidden="true" size={14} />
                  Zeile hinzufügen
                </button>
              </th>
              {displayColumns.map((column) => <td key={column.key} />)}
            </tr>
          ) : null}
        </tbody>
        <tfoot>
          <tr className="measurement-matrix-total-row" data-review-row="total">
            <th className="measurement-matrix-axis" scope="row">Gesamt</th>
            {displayColumns.map((column) => column.kind === "item" ? (
              <td className={`measurement-matrix-quantity-cell${(totalsByItemId.get(column.item.id) ?? 0) < 0 ? " measurement-negative-quantity" : ""}`} key={column.key}>
                <strong>{formatMeasurementNumber(totalsByItemId.get(column.item.id) ?? 0)}</strong>
              </td>
            ) : column.kind === "placeholder" ? (
              <td className="measurement-matrix-quantity-cell measurement-matrix-placeholder-cell" key={column.key} />
            ) : (
              <td className="measurement-matrix-quantity-cell measurement-matrix-placeholder-cell is-office-extra-column" key={column.key}>
                <strong className={(manualColumnTotals[column.key] ?? 0) < 0 ? "measurement-negative-quantity" : undefined}>
                  {manualColumnTotals[column.key] !== undefined ? formatMeasurementNumber(manualColumnTotals[column.key]) : ""}
                </strong>
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function MeasurementTimeAnalysisPanel({
  analysis,
  isLoading,
  error,
  onRetry,
}: {
  analysis: MeasurementTimeAnalysis | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const displayRows = analysis ? getMeasurementTimeAnalysisRowsNewestFirst(analysis.rows) : [];

  return (
    <div className="measurement-time-analysis-panel">
      <div className="project-record-toolbar">
        <div>
          <h2><Ruler aria-hidden="true" size={18} />Zeitauswertung</h2>
          <p>Aufmaßpakete werden mit den zugehörigen Montagezeiten und Zusatzaufträgen je Abrechnungszeitraum verglichen.</p>
        </div>
      </div>
      {error ? (
        <div className="project-record-empty-state">
          <p>{error}</p>
          <button type="button" className="secondary-action" onClick={onRetry}>Erneut laden</button>
        </div>
      ) : isLoading ? (
        <div className="project-record-empty-state">
          <p>Zeitauswertung wird geladen…</p>
        </div>
      ) : analysis && analysis.rows.length > 0 ? (
        <>
          <div className="measurement-evaluation-grid">
            <div>
              <span>Soll gesamt</span>
              <strong className={getMeasurementNumericValue(analysis.totals.planned_minutes) < 0 ? "measurement-negative-quantity" : undefined}>
                {formatMeasurementDuration(getMeasurementNumericValue(analysis.totals.planned_minutes))}
              </strong>
            </div>
            <div><span>Ist gesamt</span><strong>{formatMeasurementDuration(getMeasurementNumericValue(analysis.totals.actual_minutes))}</strong></div>
            <div>
              <span>Abweichung</span>
              <strong className={signedMeasurementDurationClassName(getMeasurementNumericValue(analysis.totals.deviation_minutes))}>
                {formatSignedMeasurementDuration(getMeasurementNumericValue(analysis.totals.deviation_minutes))}
              </strong>
            </div>
          </div>
          <div className="measurement-table-wrap measurement-time-analysis-table-wrap">
            <table className="measurement-table measurement-time-analysis-table">
              <thead>
                <tr>
                  <th>Aufmaß</th>
                  <th>Zeitraum</th>
                  <th>Zusatzaufträge</th>
                  <th>Soll Aufmaß</th>
                  <th>Soll Zusatz</th>
                  <th>Soll Gesamt</th>
                  <th>Ist Monteure</th>
                  <th>Abweichung</th>
                  <th>Ist/Soll-Quote</th>
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row) => (
                  <tr key={row.measurement_batch_id}>
                    <td>
                      <strong>{`Aufmaß ${row.measurement_number}`}</strong>
                      <span>{row.measurement_title}</span>
                    </td>
                    <td>{formatMeasurementAnalysisPeriod(row.period_start, row.period_end)}</td>
                    <td className="measurement-time-analysis-extra-work-cell">
                      {row.extra_work_tickets.length > 0 ? (
                        <MeasurementTimeAnalysisExtraWorkDropdown tickets={row.extra_work_tickets} />
                      ) : "-"}
                    </td>
                    <td className={`measurement-timesheet-number${getMeasurementNumericValue(row.measurement_minutes) < 0 ? " measurement-negative-quantity" : ""}`}>
                      {formatMeasurementDuration(getMeasurementNumericValue(row.measurement_minutes))}
                    </td>
                    <td className="measurement-timesheet-number">{formatMeasurementDuration(getMeasurementNumericValue(row.extra_work_minutes))}</td>
                    <td className={`measurement-timesheet-number${getMeasurementNumericValue(row.planned_minutes) < 0 ? " measurement-negative-quantity" : ""}`}>
                      {formatMeasurementDuration(getMeasurementNumericValue(row.planned_minutes))}
                    </td>
                    <td className="measurement-timesheet-number">{formatMeasurementDuration(getMeasurementNumericValue(row.actual_minutes))}</td>
                    <td className="measurement-timesheet-number">
                      <span className={signedMeasurementDurationClassName(getMeasurementNumericValue(row.deviation_minutes))}>
                        {formatSignedMeasurementDuration(getMeasurementNumericValue(row.deviation_minutes))}
                      </span>
                    </td>
                    <td className="measurement-timesheet-number">{row.consumption_percent !== null ? formatMeasurementPercent(row.consumption_percent) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="project-record-empty-state">
          <p>Noch keine eingereichten Aufmaße für eine Zeitauswertung vorhanden.</p>
        </div>
      )}
    </div>
  );
}

function MeasurementTimeAnalysisExtraWorkDropdown({
  tickets,
}: {
  tickets: MeasurementTimeAnalysis["rows"][number]["extra_work_tickets"];
}) {
  const [isOpen, setIsOpen] = useState(false);
  const totalMinutes = tickets.reduce(
    (sum, ticket) => sum + getMeasurementNumericValue(ticket.planned_minutes),
    0,
  );
  const ticketLabel = `${tickets.length} ${tickets.length === 1 ? "Zusatzauftrag" : "Zusatzaufträge"}`;

  return (
    <div className="measurement-time-analysis-extra-work-dropdown">
      <button
        type="button"
        className="measurement-time-analysis-extra-work-toggle"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setIsOpen(false);
          }
        }}
      >
        <span>
          <strong>{ticketLabel}</strong>
          <small>{formatMeasurementDuration(totalMinutes)} Zusatz</small>
        </span>
        <span aria-hidden="true">{isOpen ? "▴" : "▾"}</span>
      </button>
      {isOpen ? (
        <div className="measurement-time-analysis-extra-work-menu" role="menu">
          {tickets.map((ticket) => (
            <div className="measurement-time-analysis-extra-work-item" key={ticket.id} role="menuitem">
              <strong>{ticket.display_number}</strong>
              <span>{ticket.title || "Ohne Bezeichnung"}</span>
              <small>{formatMeasurementDuration(getMeasurementNumericValue(ticket.planned_minutes))}</small>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SiteWorkTimesPanel({
  site,
}: {
  site: Site;
}) {
  const [entries, setEntries] = useState<TimeEntry[]>([]);
  const [projectTimesheet, setProjectTimesheet] = useState<MeasurementTimesheet | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isComparisonLoading, setIsComparisonLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comparisonError, setComparisonError] = useState<string | null>(null);
  const summary = useMemo(() => ({
    count: entries.length,
    workerCount: countSiteWorkTimeParticipants(entries),
    internalWorkMinutes: sumSiteWorkTimeMinutes(entries, "internal-work"),
    externalWorkMinutes: sumSiteWorkTimeMinutes(entries, "external-work"),
    workMinutes: sumSiteWorkTimeMinutes(entries, "work"),
    breakMinutes: sumSiteWorkTimeMinutes(entries, "break"),
    travelMinutes: sumSiteWorkTimeMinutes(entries, "travel"),
  }), [entries]);
  const hoursComparison = useMemo(
    () => buildSiteHoursComparison(projectTimesheet, summary.workMinutes),
    [projectTimesheet, summary.workMinutes],
  );
  const hourCreditMinutes = hoursComparison.valuedDifferenceMinutes !== null
    ? -hoursComparison.valuedDifferenceMinutes
    : null;
  const internalWorkTimeRows = useMemo(() => buildSiteWorkTimeDisplayRows(entries, "internal"), [entries]);
  const externalWorkTimeRows = useMemo(() => buildSiteWorkTimeDisplayRows(entries, "external"), [entries]);

  useEffect(() => {
    let ignore = false;
    setIsLoading(true);
    setError(null);

    api.timeEntries({
      siteId: site.id,
      projectMountingOnly: true,
    })
      .then((entryData) => {
        if (!ignore) {
          setEntries(entryData);
        }
      })
      .catch((requestError) => {
        if (!ignore) {
          setEntries([]);
          setError(readApiError(requestError, "Arbeitszeiten konnten nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!ignore) {
          setIsLoading(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [site.id]);

  useEffect(() => {
    let ignore = false;
    setIsComparisonLoading(true);
    setComparisonError(null);

    api.measurementTimesheet(site.id)
      .then((timesheetData) => {
        if (!ignore) {
          setProjectTimesheet(timesheetData);
        }
      })
      .catch((requestError) => {
        if (!ignore) {
          setProjectTimesheet(null);
          setComparisonError(readApiError(requestError, "Stundenvergleich konnte nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!ignore) {
          setIsComparisonLoading(false);
        }
      });

    return () => {
      ignore = true;
    };
  }, [site.id]);

  return (
    <div className="project-record-tab-panel site-times-shell">
      <div className="site-times-insights">
        <section className="site-times-panel site-times-overview-panel" aria-label="Gesamtstunden">
          <div className="site-times-panel-heading">
            <h3>Gesamtstunden</h3>
            <p>Zusammenfassung aller erfassten Zeiten dieser Baustelle</p>
          </div>
          <div className="site-times-summary-list">
            <div className="site-times-summary-row">
              <span><i className="is-work" aria-hidden="true" />Arbeitszeit Monteure</span>
              <strong>{formatMeasurementDuration(summary.internalWorkMinutes)}</strong>
            </div>
            <div className="site-times-summary-row">
              <span><i className="is-external-work" aria-hidden="true" />Arbeitszeit externe</span>
              <strong>{formatMeasurementDuration(summary.externalWorkMinutes)}</strong>
            </div>
            <div className="site-times-summary-row">
              <span><i className="is-break" aria-hidden="true" />Pause</span>
              <strong>{formatMeasurementDuration(summary.breakMinutes)}</strong>
            </div>
            <div className="site-times-summary-row">
              <span><i className="is-travel" aria-hidden="true" />Fahrtzeit</span>
              <strong>{formatMeasurementDuration(summary.travelMinutes)}</strong>
            </div>
          </div>
        </section>

        <section className="site-times-panel site-times-balance-panel" aria-label="Stundenvergleich">
          <div className="site-times-panel-heading site-times-balance-heading">
            <div>
              <h3>Stundenvergleich</h3>
              <p>Vergleich aus gewerteten Aufmaßen und geleisteten Monteurstunden</p>
            </div>
            <StatusBadge tone={siteHoursComparisonTone(hoursComparison.status)}>
              {siteHoursComparisonLabel(hoursComparison.status)}
            </StatusBadge>
          </div>
          {comparisonError ? <div className="project-record-empty-state is-error">{comparisonError}</div> : null}
          {isComparisonLoading ? (
            <div className="project-record-empty-state">Stundenvergleich wird geladen...</div>
          ) : null}
          {!isComparisonLoading && !comparisonError ? (
            <div className="site-times-summary-list site-times-comparison-list">
              <div className="site-times-summary-row">
                <span>Stunden abgerechnet</span>
                <strong className={hoursComparison.valuedMeasurementMinutes !== null && hoursComparison.valuedMeasurementMinutes < 0 ? "measurement-negative-quantity" : undefined}>
                  {hoursComparison.valuedMeasurementMinutes !== null
                    ? formatMeasurementDuration(hoursComparison.valuedMeasurementMinutes)
                    : "Keine gewerteten Aufmaße"}
                </strong>
              </div>
              <div className="site-times-summary-row">
                <span>Geleistete Monteurstunden</span>
                <strong>
                  {hoursComparison.workerMinutes > 0
                    ? formatMeasurementDuration(hoursComparison.workerMinutes)
                    : "Keine Stunden erfasst"}
                </strong>
              </div>
              <div className="site-times-summary-row site-times-credit-row">
                <span>Stundenguthaben</span>
                <strong className={signedMeasurementDurationClassName(hourCreditMinutes)}>
                  {hourCreditMinutes !== null
                    ? formatSignedMeasurementDuration(hourCreditMinutes)
                    : "-"}
                </strong>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <section className="site-times-table-card" aria-label="Geleistete Monteurstunden">
        <div className="site-times-table-toolbar">
          <div>
            <h3>Geleistete Monteurstunden</h3>
            <p>Finale, abrechnungsfähige Ist-Zeiten dieser Baustelle</p>
          </div>
        </div>
        {error ? <div className="project-record-empty-state is-error">{error}</div> : null}
        {isLoading ? <div className="project-record-empty-state">Arbeitszeiten werden geladen...</div> : null}
        {!isLoading && !error && entries.length === 0 ? (
          <div className="project-record-empty-state">Für diese Baustelle wurden noch keine geleisteten Monteurstunden erfasst.</div>
        ) : null}
        {!isLoading && !error && entries.length > 0 ? (
          <div className="site-worktime-table-wrap">
            <table className="site-worktime-table">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Monteur</th>
                  <th>Arbeitszeit</th>
                  <th>Pause</th>
                  <th>Fahrtzeit</th>
                  <th>Status</th>
                  <th>Notiz</th>
                </tr>
              </thead>
              <tbody>
                {internalWorkTimeRows.length > 0 ? (
                  <>
                    <tr className="site-worktime-section-row">
                      <td colSpan={7}>Interne Monteurstunden</td>
                    </tr>
                    {internalWorkTimeRows.map((row) => (
                      <SiteWorkTimeTableRow key={row.key} row={row} />
                    ))}
                  </>
                ) : null}
                {externalWorkTimeRows.length > 0 ? (
                  <>
                    <tr className="site-worktime-section-row is-external">
                      <td colSpan={7}>Externe Monteurstunden</td>
                    </tr>
                    {externalWorkTimeRows.map((row) => (
                      <SiteWorkTimeTableRow key={row.key} row={row} />
                    ))}
                  </>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}

type SiteWorkTimeDisplayScope = "internal" | "external";

type SiteWorkTimeDisplayRow = {
  key: string;
  entry: TimeEntry;
  scope: SiteWorkTimeDisplayScope;
  personName: string;
  workMinutes: number;
  breakMinutes: number;
  travelMinutes: number;
};

function SiteWorkTimeTableRow({ row }: { row: SiteWorkTimeDisplayRow }) {
  return (
    <tr className={row.scope === "external" ? "is-external-worktime" : undefined}>
      <td>{formatDateOnly(row.entry.work_date)}</td>
      <td>{row.personName}</td>
      <td className="site-worktime-number">{formatMeasurementDuration(row.workMinutes)}</td>
      <td className="site-worktime-number">{formatMeasurementDuration(row.breakMinutes)}</td>
      <td className="site-worktime-number">{formatMeasurementDuration(row.travelMinutes)}</td>
      <td>
        <StatusBadge tone={timeEntryStatusTone(row.entry.status)}>
          {timeEntryStatusLabels[row.entry.status] ?? row.entry.status}
        </StatusBadge>
      </td>
      <td>{row.entry.note || "-"}</td>
    </tr>
  );
}


function PlaceholderTab({
  icon: Icon,
  title,
  description,
  emptyText,
  sections,
  disabledActions = [],
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  emptyText: string;
  sections: string[];
  disabledActions?: string[];
}) {
  return (
    <div className="project-record-tab-panel">
      <div className="project-record-toolbar">
        <div>
          <h2><Icon aria-hidden="true" size={18} />{title}</h2>
          <p>{description}</p>
        </div>
      </div>
      <div className="project-record-empty-state">{emptyText}</div>
      <div className="project-placeholder-grid">
        {sections.map((section) => (
          <div key={section} className="project-placeholder-card">
            <span>{section}</span>
            <small>Wird in einer späteren Ausbaustufe aktiviert.</small>
          </div>
        ))}
      </div>
      {disabledActions.length > 0 ? (
        <div className="project-placeholder-actions">
          {disabledActions.map((action) => (
            <button key={action} type="button" disabled title="Wird in einer späteren Ausbaustufe aktiviert.">{action}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DetailSection({
  title,
  icon: Icon,
  children,
  className = "",
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`site-detail-section ${className}`}>
      <h2><Icon aria-hidden="true" size={17} />{title}</h2>
      <div className="site-detail-section-content">{children}</div>
    </section>
  );
}

function DetailItem({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | null | undefined;
  icon?: LucideIcon;
}) {
  return (
    <p className="detail-item">
      <span>{label}</span>
      <strong>{Icon && value ? <Icon aria-hidden="true" size={14} /> : null}{value || "-"}</strong>
    </p>
  );
}

function EditableSiteHeaderName({
  name,
  canEdit,
  disabled,
  onSave,
}: {
  name: string;
  canEdit: boolean;
  disabled?: boolean;
  onSave: (name: string) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  useEffect(() => {
    if (!isEditing) {
      setDraftName(name);
    }
  }, [isEditing, name]);

  async function commit(): Promise<void> {
    const nextName = draftName.trim();
    if (!nextName) {
      setStatus("error");
      return;
    }
    if (nextName === name.trim()) {
      setDraftName(name);
      setIsEditing(false);
      setStatus("idle");
      return;
    }
    setStatus("saving");
    try {
      await onSave(nextName);
      setIsEditing(false);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  function cancel(): void {
    setDraftName(name);
    setIsEditing(false);
    setStatus("idle");
  }

  if (isEditing) {
    return (
      <div className="site-header-name-edit">
        <input
          className="site-header-name-input"
          autoFocus
          value={draftName}
          aria-invalid={!draftName.trim()}
          disabled={disabled || status === "saving"}
          onBlur={() => void commit()}
          onChange={(event) => {
            setDraftName(event.target.value);
            setStatus("idle");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commit();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
          }}
        />
        {status !== "idle" ? (
          <small className={`site-inline-edit-status is-${status}`}>
            {status === "error" && !draftName.trim() ? "Baustellenname darf nicht leer sein." : formatInlineEditStatus(status)}
          </small>
        ) : null}
      </div>
    );
  }

  return (
    <div className="site-header-name-row">
      <h1>{name}</h1>
      {canEdit ? (
        <button
          type="button"
          className="site-inline-edit-button site-header-name-edit-button"
          aria-label="Baustellenname bearbeiten"
          disabled={disabled}
          onClick={() => {
            setDraftName(name);
            setIsEditing(true);
            setStatus("idle");
          }}
        >
          <Pencil aria-hidden="true" size={13} />
        </button>
      ) : null}
      {status === "saved" || status === "error" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
    </div>
  );
}

function SiteColorDetailItem({
  label,
  value,
  canEdit,
  disabled,
  onSave,
}: {
  label: string;
  value: string;
  canEdit: boolean;
  disabled?: boolean;
  onSave: (value: string) => Promise<void>;
}) {
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  useEffect(() => {
    setStatus("idle");
  }, [value]);

  async function commit(nextColor: string): Promise<void> {
    if (!canEdit || disabled || nextColor.toLowerCase() === value.toLowerCase()) {
      return;
    }
    setStatus("saving");
    try {
      await onSave(nextColor);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  return (
    <div className="detail-item site-planstatus-color-item">
      <span>{label}</span>
      <div className="site-planstatus-color-control">
        <SiteColorSelect
          className="site-planstatus-color-select"
          disabled={!canEdit || disabled || status === "saving"}
          hideLabel
          value={value}
          onChange={(color) => void commit(color)}
        />
        {status !== "idle" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
      </div>
    </div>
  );
}

type InlineEditStatus = "idle" | "saving" | "saved" | "error";

function CustomerAssignmentDetailItem({
  label,
  site,
  canEdit,
  onSaveCustomer,
}: {
  label: string;
  site: Site;
  canEdit: boolean;
  onSaveCustomer: (customer: Customer) => Promise<void>;
}) {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  async function assignCustomer(customer: Customer): Promise<void> {
    setStatus("saving");
    try {
      await onSaveCustomer(customer);
      setStatus("saved");
    } catch (error) {
      setStatus("error");
      throw error;
    }
  }

  return (
    <div className="detail-item site-inline-edit-item project-customer-detail-item">
      <span>{label}</span>
      <strong className="site-inline-edit-display">
        <span>{site.customer || "-"}</span>
        {canEdit ? (
          <button
            type="button"
            className="site-inline-edit-button"
            aria-label={`${label} bearbeiten`}
            onClick={() => {
              setStatus("idle");
              setIsDialogOpen(true);
            }}
          >
            <Pencil aria-hidden="true" size={13} />
          </button>
        ) : null}
      </strong>
      {status === "saved" || status === "error" ? (
        <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small>
      ) : null}
      {isDialogOpen ? (
        <CustomerAssignmentDialog
          currentCustomerText={site.customer}
          currentCustomerId={site.customer_id}
          onAssignCustomer={assignCustomer}
          onClose={() => setIsDialogOpen(false)}
        />
      ) : null}
    </div>
  );
}

function CustomerAssignmentDialog({
  currentCustomerText,
  currentCustomerId,
  onAssignCustomer,
  onClose,
}: {
  currentCustomerText: string | null;
  currentCustomerId: number | null;
  onAssignCustomer: (customer: Customer) => Promise<void>;
  onClose: () => void;
}) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [query, setQuery] = useState(currentCustomerText ?? "");
  const [isLoading, setIsLoading] = useState(true);
  const [actionCustomerId, setActionCustomerId] = useState<number | "new" | null>(null);
  const [isCreateDrawerOpen, setIsCreateDrawerOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CustomerCreate>(emptyCustomerForProjectRecord);
  const [createError, setCreateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    api
      .customers({ isActive: true })
      .then((customerData) => {
        if (!cancelled) {
          setCustomers(customerData);
        }
      })
      .catch((requestError) => {
        if (!cancelled) {
          setError(readApiError(requestError, "Kunden konnten nicht geladen werden."));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleEscape(event: globalThis.KeyboardEvent): void {
      if (event.key === "Escape" && actionCustomerId === null && !isCreateDrawerOpen) {
        onClose();
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [actionCustomerId, isCreateDrawerOpen, onClose]);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const matchingCustomers = useMemo(() => {
    const activeCustomers = customers.filter((customer) => customer.is_active);
    const matches = normalizedQuery
      ? activeCustomers.filter((customer) => customer.company_name.toLowerCase().includes(normalizedQuery))
      : activeCustomers;
    return matches.slice(0, 8);
  }, [customers, normalizedQuery]);
  const canOpenCreateDrawer = actionCustomerId === null && !isLoading;

  function openCreateDrawer(): void {
    setCreateForm({
      ...emptyCustomerForProjectRecord,
      company_name: trimmedQuery,
    });
    setCreateError(null);
    setError(null);
    setIsCreateDrawerOpen(true);
  }

  function closeCreateDrawer(): void {
    if (actionCustomerId !== null) {
      return;
    }
    setIsCreateDrawerOpen(false);
    setCreateForm(emptyCustomerForProjectRecord);
    setCreateError(null);
  }

  async function assignExistingCustomer(customer: Customer): Promise<void> {
    if (actionCustomerId !== null) {
      return;
    }
    setActionCustomerId(customer.id);
    setError(null);
    let shouldClose = false;
    try {
      await onAssignCustomer(customer);
      shouldClose = true;
    } catch (requestError) {
      setError(readApiError(requestError, "Kunde konnte nicht zugeordnet werden."));
    } finally {
      setActionCustomerId(null);
    }
    if (shouldClose) {
      onClose();
    }
  }

  async function createAndAssignCustomer(): Promise<void> {
    if (actionCustomerId !== null) {
      return;
    }
    const validationError = validateCustomerPayload(createForm);
    if (validationError) {
      setCreateError(validationError);
      return;
    }
    setActionCustomerId("new");
    setCreateError(null);
    setError(null);
    let shouldClose = false;
    try {
      const created = await api.createCustomer(normalizeCustomerPayload(createForm));
      setCustomers((current) => [...current.filter((customer) => customer.id !== created.id), created].sort(compareCustomersByName));
      setQuery(created.company_name);
      await onAssignCustomer(created);
      setIsCreateDrawerOpen(false);
      setCreateForm(emptyCustomerForProjectRecord);
      shouldClose = true;
    } catch (requestError) {
      setCreateError(readApiError(requestError, "Kunde konnte nicht angelegt oder zugeordnet werden."));
    } finally {
      setActionCustomerId(null);
    }
    if (shouldClose) {
      onClose();
    }
  }

  return (
    <div
      className="project-customer-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && actionCustomerId === null) {
          onClose();
        }
      }}
    >
      <section className="project-customer-dialog" role="dialog" aria-modal="true" aria-labelledby="project-customer-dialog-title">
        <header className="project-customer-dialog-header">
          <div>
            <h3 id="project-customer-dialog-title">Kunde zuordnen</h3>
            <p>{currentCustomerId ? "Aktuell mit Kundenstamm verknuepft." : currentCustomerText ? `Bisheriger Kundentext: ${currentCustomerText}` : "Noch kein Kunde zugeordnet."}</p>
          </div>
          <button type="button" className="secondary-action" disabled={actionCustomerId !== null} onClick={onClose}>
            Schliessen
          </button>
        </header>

        <label className="project-customer-search-field">
          <span>Kunde suchen</span>
          <input
            autoFocus
            autoComplete="off"
            disabled={actionCustomerId !== null}
            placeholder="Kundenname"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setError(null);
            }}
          />
        </label>

        <div className="project-customer-result-list" role="listbox" aria-busy={isLoading}>
          {isLoading ? <span className="project-customer-empty">Kunden werden geladen...</span> : null}
          {!isLoading && matchingCustomers.map((customer) => (
            <button
              key={customer.id}
              type="button"
              role="option"
              aria-selected={currentCustomerId === customer.id}
              disabled={actionCustomerId !== null}
              onClick={() => void assignExistingCustomer(customer)}
            >
              <strong>{customer.company_name}</strong>
              <span>{formatCustomerMetaForProjectRecord(customer)}</span>
            </button>
          ))}
          {!isLoading && matchingCustomers.length === 0 ? (
            <span className="project-customer-empty">Kein passender Kunde gefunden.</span>
          ) : null}
        </div>

        <div className="project-customer-create-row">
          <span>Nicht in der Liste?</span>
          <button type="button" className="secondary-action" disabled={!canOpenCreateDrawer} onClick={openCreateDrawer}>
            <UserPlus aria-hidden="true" size={15} />
            Neuen Kunden anlegen
          </button>
        </div>

        {error ? <p className="form-error">{error}</p> : null}
      </section>

      <EntityDetailDrawer
        isOpen={isCreateDrawerOpen}
        title="Neuer Kunde"
        subtitle="Kundenstammdaten anlegen"
        onClose={closeCreateDrawer}
        footer={(
          <button className="icon-button" disabled={actionCustomerId !== null} type="button" onClick={() => void createAndAssignCustomer()}>
            <UserPlus aria-hidden="true" size={17} />
            <span>{actionCustomerId === "new" ? "Kunde wird angelegt..." : "Kunde anlegen"}</span>
          </button>
        )}
      >
        {createError ? <p className="form-error">{createError}</p> : null}
        <CustomerFields
          draft={createForm}
          onChange={(values) => setCreateForm((current) => ({ ...current, ...values }))}
        />
      </EntityDetailDrawer>
    </div>
  );
}

function compareCustomersByName(left: Customer, right: Customer): number {
  return left.company_name.localeCompare(right.company_name, "de");
}

function formatCustomerMetaForProjectRecord(customer: Customer): string {
  return [
    formatCustomerAddressForProjectRecord(customer),
    customer.project_lead_name ? `Projektleiter: ${customer.project_lead_name}` : "",
    customer.company_phone,
  ].filter(Boolean).join(" · ") || "Kundenstamm";
}

function formatCustomerAddressForProjectRecord(
  customer: Pick<Customer, "address_street" | "address_house_number" | "address_postal_code" | "address_city" | "address_country">,
): string {
  const streetLine = [customer.address_street, customer.address_house_number].filter(Boolean).join(" ");
  const cityLine = [customer.address_postal_code, customer.address_city].filter(Boolean).join(" ");
  return [streetLine, cityLine, customer.address_country].filter(Boolean).join(", ");
}

function InlineEditableDetailItem({
  label,
  value,
  canEdit,
  required = false,
  collapsible = false,
  emptyMessage = "Dieses Feld darf nicht leer sein.",
  onSave,
}: {
  label: string;
  value: string | null | undefined;
  canEdit: boolean;
  required?: boolean;
  collapsible?: boolean;
  emptyMessage?: string;
  onSave: (value: string | null) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const valueId = useId();
  const [draftValue, setDraftValue] = useState(value ?? "");
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  useEffect(() => {
    if (!isEditing) {
      setDraftValue(value ?? "");
    }
  }, [isEditing, value]);

  async function commit(): Promise<void> {
    const nextValue = normalizeInlineEditText(draftValue);
    if (required && nextValue === null) {
      setStatus("error");
      return;
    }
    if (nextValue === normalizeInlineEditText(value ?? "")) {
      setIsEditing(false);
      return;
    }
    setStatus("saving");
    try {
      await onSave(nextValue);
      setIsEditing(false);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  function cancel(): void {
    setDraftValue(value ?? "");
    setIsEditing(false);
    setStatus("idle");
  }

  return (
    <div className={`detail-item site-inline-edit-item${isEditing ? " is-editing" : ""}`}>
      <span>{label}</span>
      {isEditing ? (
        <div className="site-inline-edit-control">
          <input
            className="site-inline-edit-input"
            autoFocus
            value={draftValue}
            aria-invalid={required && normalizeInlineEditText(draftValue) === null}
            onChange={(event) => {
              setDraftValue(event.target.value);
              setStatus("idle");
            }}
            onBlur={() => void commit()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commit();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
          />
          {status !== "idle" ? <small className={`site-inline-edit-status is-${status}`}>{status === "error" && required && normalizeInlineEditText(draftValue) === null ? emptyMessage : formatInlineEditStatus(status)}</small> : null}
        </div>
      ) : (
        <>
          <strong className={`site-inline-edit-display${collapsible ? " is-collapsible" : ""}${isExpanded ? " is-expanded" : ""}`}>
            <span id={valueId}>{value || "-"}</span>
            {collapsible && value ? (
              <button
                type="button"
                className="site-inline-edit-button"
                aria-label={`${label} ${isExpanded ? "einklappen" : "ausklappen"}`}
                aria-expanded={isExpanded}
                aria-controls={valueId}
                onClick={() => setIsExpanded((expanded) => !expanded)}
              >
                <ChevronDown aria-hidden="true" size={13} className="site-inline-expand-icon" />
              </button>
            ) : null}
            {canEdit ? (
              <button
                type="button"
                className="site-inline-edit-button"
                aria-label={`${label} bearbeiten`}
                onClick={() => {
                  setDraftValue(value ?? "");
                  setIsEditing(true);
                  setStatus("idle");
                }}
              >
                <Pencil aria-hidden="true" size={13} />
              </button>
            ) : null}
          </strong>
          {status === "saved" || status === "error" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
        </>
      )}
    </div>
  );
}

function InlineEditablePairItem({
  label,
  firstValue,
  secondValue,
  firstPlaceholder,
  secondPlaceholder,
  displayValue,
  canEdit,
  onSave,
}: {
  label: string;
  firstValue: string | null | undefined;
  secondValue: string | null | undefined;
  firstPlaceholder: string;
  secondPlaceholder: string;
  displayValue: string;
  canEdit: boolean;
  onSave: (firstValue: string | null, secondValue: string | null) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [firstDraft, setFirstDraft] = useState(firstValue ?? "");
  const [secondDraft, setSecondDraft] = useState(secondValue ?? "");
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  useEffect(() => {
    if (!isEditing) {
      setFirstDraft(firstValue ?? "");
      setSecondDraft(secondValue ?? "");
    }
  }, [firstValue, isEditing, secondValue]);

  async function commit(): Promise<void> {
    const nextFirst = normalizeInlineEditText(firstDraft);
    const nextSecond = normalizeInlineEditText(secondDraft);
    if (
      nextFirst === normalizeInlineEditText(firstValue ?? "")
      && nextSecond === normalizeInlineEditText(secondValue ?? "")
    ) {
      setIsEditing(false);
      return;
    }
    setStatus("saving");
    try {
      await onSave(nextFirst, nextSecond);
      setIsEditing(false);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  function cancel(): void {
    setFirstDraft(firstValue ?? "");
    setSecondDraft(secondValue ?? "");
    setIsEditing(false);
    setStatus("idle");
  }

  function handleEditKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      void commit();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  }

  return (
    <div className={`detail-item site-inline-edit-item${isEditing ? " is-editing" : ""}`}>
      <span>{label}</span>
      {isEditing ? (
        <div
          className="site-inline-edit-control"
          onBlur={(event) => {
            const nextTarget = event.relatedTarget as Node | null;
            if (!event.currentTarget.contains(nextTarget)) {
              void commit();
            }
          }}
        >
          <div className="site-inline-edit-pair">
            <input
              className="site-inline-edit-input"
              autoFocus
              placeholder={firstPlaceholder}
              value={firstDraft}
              onChange={(event) => {
                setFirstDraft(event.target.value);
                setStatus("idle");
              }}
              onKeyDown={handleEditKeyDown}
            />
            <input
              className="site-inline-edit-input"
              placeholder={secondPlaceholder}
              value={secondDraft}
              onChange={(event) => {
                setSecondDraft(event.target.value);
                setStatus("idle");
              }}
              onKeyDown={handleEditKeyDown}
            />
          </div>
          {status !== "idle" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
        </div>
      ) : (
        <>
          <strong className="site-inline-edit-display">
            <span>{displayValue || "-"}</span>
            {canEdit ? (
              <button
                type="button"
                className="site-inline-edit-button"
                aria-label={`${label} bearbeiten`}
                onClick={() => {
                  setFirstDraft(firstValue ?? "");
                  setSecondDraft(secondValue ?? "");
                  setIsEditing(true);
                  setStatus("idle");
                }}
              >
                <Pencil aria-hidden="true" size={13} />
              </button>
            ) : null}
          </strong>
          {status === "saved" || status === "error" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
        </>
      )}
    </div>
  );
}

function InlineEditableSelectItem({
  label,
  value,
  displayValue,
  canEdit,
  options,
  onSave,
}: {
  label: string;
  value: string;
  displayValue: string | null | undefined;
  canEdit: boolean;
  options: Array<{ value: string; label: string }>;
  onSave: (value: string) => Promise<void>;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftValue, setDraftValue] = useState(value);
  const [status, setStatus] = useState<InlineEditStatus>("idle");

  useEffect(() => {
    if (!isEditing) {
      setDraftValue(value);
    }
  }, [isEditing, value]);

  async function commit(): Promise<void> {
    if (draftValue === value) {
      setIsEditing(false);
      return;
    }
    setStatus("saving");
    try {
      await onSave(draftValue);
      setIsEditing(false);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }

  function cancel(): void {
    setDraftValue(value);
    setIsEditing(false);
    setStatus("idle");
  }

  return (
    <div className={`detail-item site-inline-edit-item${isEditing ? " is-editing" : ""}`}>
      <span>{label}</span>
      {isEditing ? (
        <div className="site-inline-edit-control">
          <select
            className="site-inline-edit-input"
            autoFocus
            value={draftValue}
            onChange={(event) => {
              setDraftValue(event.target.value);
              setStatus("idle");
            }}
            onBlur={() => void commit()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void commit();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
          >
            {options.map((option) => (
              <option value={option.value} key={option.value}>{option.label}</option>
            ))}
          </select>
          {status !== "idle" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
        </div>
      ) : (
        <>
          <strong className="site-inline-edit-display">
            <span>{displayValue || "-"}</span>
            {canEdit ? (
              <button
                type="button"
                className="site-inline-edit-button"
                aria-label={`${label} bearbeiten`}
                onClick={() => {
                  setDraftValue(value);
                  setIsEditing(true);
                  setStatus("idle");
                }}
              >
                <Pencil aria-hidden="true" size={13} />
              </button>
            ) : null}
          </strong>
          {status === "saved" || status === "error" ? <small className={`site-inline-edit-status is-${status}`}>{formatInlineEditStatus(status)}</small> : null}
        </>
      )}
    </div>
  );
}

function startMeasurementTimesheetPerformanceTiming(): number | null {
  return isMeasurementTimesheetPerformanceLoggingEnabled() ? performance.now() : null;
}

function logMeasurementTimesheetPerformance(label: string, startedAt: number | null, details?: Record<string, unknown>): void {
  if (startedAt === null) {
    return;
  }
  const duration = performance.now() - startedAt;
  console.debug(`[Aufmaß Zeitenliste] ${label}: ${duration.toFixed(1)} ms`, details ?? {});
}

function isMeasurementTimesheetPerformanceLoggingEnabled(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") {
    return false;
  }
  return window.localStorage.getItem("beg_measurement_timesheet_perf") === "1";
}

function openBlobInNewTab(blob: Blob, openedWindow: Window | null, filename: string | null = null): void {
  const url = createNamedBlobObjectUrl(blob, filename);
  if (openedWindow) {
    openedWindow.location.href = url;
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
}

function formatMeasurementPackageNumber(
  siteNumber: string | null,
  packageNumber: number,
  fallbackTitle: string,
): string {
  const cleanSiteNumber = siteNumber?.trim();
  if (!cleanSiteNumber) {
    return fallbackTitle;
  }
  return `Aufmaß ${cleanSiteNumber}.${String(packageNumber).padStart(2, "0")}`;
}

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function formatMeasurementBaseName(base: MeasurementBase): string {
  return base.name.replace("Aufmaßbasis", "Aufmaßblatt");
}

function normalizeSiteNotesInput(value: string): string | null {
  return value.trim() ? value : null;
}

function normalizeInlineEditText(value: string): string | null {
  return value.trim() ? value : null;
}

function formatSiteNotesSaveStatus(status: "idle" | "saving" | "saved" | "error"): string {
  if (status === "saving") {
    return "Speichert...";
  }
  if (status === "saved") {
    return "Gespeichert";
  }
  if (status === "error") {
    return "Fehler beim Speichern";
  }
  return "";
}

function formatInlineEditStatus(status: InlineEditStatus): string {
  if (status === "saving") {
    return "Speichert...";
  }
  if (status === "saved") {
    return "Gespeichert";
  }
  if (status === "error") {
    return "Fehler beim Speichern";
  }
  return "";
}

function getProjectManagerInlineOptions(
  people: Person[],
  currentProjectManager: Site["project_manager"],
): Array<{ value: string; label: string }> {
  const options = [
    { value: "", label: "Nicht zugeordnet" },
    ...people.map((person) => ({ value: String(person.id), label: person.display_name })),
  ];
  if (
    currentProjectManager
    && !options.some((option) => option.value === String(currentProjectManager.id))
  ) {
    options.splice(1, 0, {
      value: String(currentProjectManager.id),
      label: `${currentProjectManager.display_name} (aktuell zugeordnet)`,
    });
  }
  return options;
}

function getExtraWorkTicketStatusBadge(ticket: MobileExtraWorkTicket): {
  label: string;
  className: string;
} {
  const status = ticket.status.toLowerCase();
  if (["approved", "billed", "closed", "completed", "finalized", "abgeschlossen"].includes(status)) {
    return { label: "Abgeschlossen", className: "measurement-status measurement-review-status-badge is-billed" };
  }
  if (ticket.customer_signed_at || status === "signed") {
    return {
      label: "Unterschrieben",
      className: "measurement-status measurement-review-status-badge is-signed-review",
    };
  }
  if (status === "reviewed") {
    return { label: "Geprüft", className: "measurement-status measurement-review-status-badge is-reviewed" };
  }
  if (status === "submitted") {
    return { label: "Eingereicht", className: "measurement-status measurement-review-status-badge is-review-required" };
  }
  const labels: Record<string, string> = {
    draft: "Entwurf",
  };
  return {
    label: labels[status] ?? status,
    className: ["measurement-status", "measurement-review-status-badge", `is-${status}`].join(" "),
  };
}

function formatExtraWorkTicketHours(ticket: MobileExtraWorkTicket): string {
  return `${formatMeasurementNumber(ticket.total_hours)} h`;
}

function formatExtraWorkOverviewCreatedDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "–";
  }
  return new Intl.DateTimeFormat("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  }).format(parsed);
}

function getMeasurementBatchStatusBadge(batch: MobileMeasurementBatch): {
  label: string;
  className: string;
} {
  const status = batch.status.toLowerCase();
  if (isMeasurementBatchBilled(status)) {
    return { label: "Abgeschlossen", className: "measurement-status measurement-review-status-badge is-billed" };
  }
  if (isCustomerSignedMeasurementBatch(batch)) {
    return {
      label: "Unterschrieben",
      className: "measurement-status measurement-review-status-badge is-signed-review",
    };
  }
  if (isMeasurementBatchOpen(status)) {
    return { label: "Eingereicht", className: "measurement-status measurement-review-status-badge is-review-required" };
  }
  const labels: Record<string, string> = {
    draft: "Entwurf",
    in_review: "Eingereicht",
    reviewed: "Geprüft",
    closed: "Abgeschlossen",
  };
  const normalizedStatus = status === "in_review" ? "review-required" : status;
  return {
    label: labels[status] ?? status,
    className: ["measurement-status", "measurement-review-status-badge", `is-${normalizedStatus}`].join(" "),
  };
}

function isMeasurementBatchBilled(status: string): boolean {
  return MEASUREMENT_BATCH_BILLED_STATUSES.has(status.toLowerCase());
}

function isMeasurementBatchPdfExportable(status: string): boolean {
  return isMeasurementBatchBilled(status) || isMeasurementBatchReviewed(status) || status === "customer_signed";
}

function isMeasurementBatchReviewed(status: string): boolean {
  return MEASUREMENT_BATCH_REVIEWED_STATUSES.has(status.toLowerCase());
}

function isMeasurementBatchBeforeSubmitted(status: string): boolean {
  return MEASUREMENT_BATCH_BEFORE_SUBMITTED_STATUSES.has(status.toLowerCase());
}

function isMeasurementBatchOpen(status: string): boolean {
  return status === "submitted" || status === "rejected" || status === "customer_signed";
}

function isCustomerSignedMeasurementBatch(batch: MobileMeasurementBatch): boolean {
  return Boolean(batch.customer_signed_at || batch.customer_signature_name || batch.is_locked_for_worker);
}

function formatMeasurementNumber(value: string | number | null): string {
  if (value === null || value === undefined || value === "") {
    return "-";
  }
  const numericValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numericValue)) {
    return String(value);
  }
  return new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numericValue);
}

function getMeasurementNumericValue(value: string | number | null): number {
  if (value === null || value === undefined || value === "") {
    return 0;
  }
  const normalizedValue = typeof value === "number"
    ? value
    : Number(String(value).includes(",") ? String(value).replace(/\./g, "").replace(",", ".") : value);
  return Number.isFinite(normalizedValue) ? normalizedValue : 0;
}

function formatMeasurementDuration(minutes: number): string {
  const sign = minutes < 0 ? "-" : "";
  const absoluteMinutes = Math.abs(minutes);
  if (absoluteMinutes >= 60) {
    const roundedMinutes = Math.round(absoluteMinutes);
    const hours = Math.floor(roundedMinutes / 60);
    const restMinutes = roundedMinutes % 60;
    return `${sign}${hours} Std. ${restMinutes} Min.`;
  }
  return `${sign}${formatMeasurementNumber(absoluteMinutes)} min`;
}

function formatSignedMeasurementDuration(minutes: number): string {
  if (minutes === 0) {
    return formatMeasurementDuration(0);
  }
  return `${minutes > 0 ? "+" : ""}${formatMeasurementDuration(minutes)}`;
}

function siteTimeCreditClassName(minutes: number | null): string {
  if (minutes === null || minutes === 0) {
    return "is-neutral";
  }
  return minutes > 0 ? "is-positive" : "is-negative";
}

function signedMeasurementDurationClassName(minutes: number | null): string {
  return `measurement-signed-duration ${siteTimeCreditClassName(minutes)}`;
}

function getMeasurementTimeAnalysisRowsNewestFirst(rows: MeasurementTimeAnalysisRow[]): MeasurementTimeAnalysisRow[] {
  return [...rows].sort(compareMeasurementTimeAnalysisRowsNewestFirst);
}

function compareMeasurementTimeAnalysisRowsNewestFirst(
  left: MeasurementTimeAnalysisRow,
  right: MeasurementTimeAnalysisRow,
): number {
  const rightTime = getMeasurementTimeAnalysisRowSortTime(right);
  const leftTime = getMeasurementTimeAnalysisRowSortTime(left);
  if (rightTime !== leftTime) {
    return rightTime - leftTime;
  }
  if (right.measurement_number !== left.measurement_number) {
    return right.measurement_number - left.measurement_number;
  }
  return right.measurement_batch_id - left.measurement_batch_id;
}

function getMeasurementTimeAnalysisRowSortTime(row: MeasurementTimeAnalysisRow): number {
  const value = row.analysis_at ?? row.period_end ?? row.period_start;
  if (!value) {
    return 0;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function formatMeasurementAnalysisPeriod(start: string | null, end: string | null): string {
  if (!end) {
    return "-";
  }
  if (!start) {
    return `Bis ${formatDateTime(end)}`;
  }
  return `${formatDateTime(start)} bis ${formatDateTime(end)}`;
}

function formatMeasurementPercent(value: number): string {
  return `${new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(value)} %`;
}

function formatMeasurementDraftQuantity(value: string | number | null): string {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  const numericValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numericValue)) {
    return String(value).replace(".", ",");
  }
  return new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numericValue);
}

function parseMeasurementQuantityInput(value: string): number | null {
  const trimmed = value.trim();
  const normalized = trimmed.includes(",")
    ? trimmed.replace(/\./g, "").replace(",", ".")
    : trimmed;
  if (!normalized) {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function syncMeasurementNegativeInputClass(input: HTMLInputElement): void {
  const quantity = parseMeasurementQuantityInput(input.value);
  input.classList.toggle("measurement-negative-quantity", quantity !== null && quantity < 0);
}

function clampProgressPercent(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(value, 100);
}

function getCurrentGermanWeekRange(referenceDate = new Date()): { start: string; end: string } {
  const start = new Date(referenceDate);
  const day = start.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + diffToMonday);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);

  return {
    start: toLocalDateKey(start),
    end: toLocalDateKey(end),
  };
}

function sumSiteWorkTimeMinutes(entries: TimeEntry[], field: "work" | "internal-work" | "external-work" | "break" | "travel"): number {
  return entries.reduce((sum, entry) => sum + getSiteWorkTimeMinutes(entry, field), 0);
}

function buildSiteWorkTimeDisplayRows(entries: TimeEntry[], scope: SiteWorkTimeDisplayScope): SiteWorkTimeDisplayRow[] {
  return entries.flatMap((entry): SiteWorkTimeDisplayRow[] => {
    if (scope === "internal") {
      if (isExternalTimeEntryPerson(entry)) {
        return [];
      }
      return [{
        key: `internal-${entry.id}`,
        entry,
        scope,
        personName: entry.person_name || `Person ${entry.person_id}`,
        workMinutes: getSiteWorkTimeBaseMinutes(entry),
        breakMinutes: getSiteWorkTimeBaseBreakMinutes(entry),
        travelMinutes: getSiteWorkTimeBaseTravelMinutes(entry),
      }];
    }

    const externalFactor = getSiteWorkTimeExternalFactor(entry);
    if (externalFactor <= 0) {
      return [];
    }

    return [{
      key: `external-${entry.id}`,
      entry,
      scope,
      personName: formatSiteWorkTimeExternalNames(entry, externalFactor),
      workMinutes: getSiteWorkTimeBaseMinutes(entry) * externalFactor,
      breakMinutes: getSiteWorkTimeBaseBreakMinutes(entry) * externalFactor,
      travelMinutes: getSiteWorkTimeBaseTravelMinutes(entry) * externalFactor,
    }];
  });
}

function getSiteWorkTimeMinutes(entry: TimeEntry, field: "work" | "internal-work" | "external-work" | "break" | "travel"): number {
  if (field === "work") {
    return entry.project_mounting_work_minutes ?? entry.work_minutes;
  }
  if (field === "internal-work") {
    return isExternalTimeEntryPerson(entry) ? 0 : getSiteWorkTimeBaseMinutes(entry);
  }
  if (field === "external-work") {
    const baseMinutes = getSiteWorkTimeBaseMinutes(entry);
    const externalFactor = entry.project_mounting_external_person_count + (isExternalTimeEntryPerson(entry) ? 1 : 0);
    return baseMinutes * externalFactor;
  }
  if (field === "break") {
    return entry.project_mounting_break_minutes ?? entry.break_minutes;
  }
  return entry.project_mounting_travel_minutes ?? entry.travel_minutes;
}

function getSiteWorkTimeBaseMinutes(entry: TimeEntry): number {
  return entry.project_mounting_base_work_minutes ?? entry.work_minutes;
}

function getSiteWorkTimeBaseBreakMinutes(entry: TimeEntry): number {
  return getSiteWorkTimeBaseShare(entry.project_mounting_break_minutes, entry.break_minutes, entry.project_mounting_multiplier);
}

function getSiteWorkTimeBaseTravelMinutes(entry: TimeEntry): number {
  return getSiteWorkTimeBaseShare(entry.project_mounting_travel_minutes, entry.travel_minutes, entry.project_mounting_multiplier);
}

function getSiteWorkTimeBaseShare(totalMinutes: number | null, fallbackMinutes: number, multiplier: number): number {
  if (totalMinutes === null || multiplier <= 1) {
    return fallbackMinutes;
  }
  return Math.round(totalMinutes / multiplier);
}

function isExternalTimeEntryPerson(entry: TimeEntry): boolean {
  return entry.person_type === "external" || entry.person_type === "external_temp";
}

function getSiteWorkTimeExternalFactor(entry: TimeEntry): number {
  return entry.project_mounting_external_person_count + (isExternalTimeEntryPerson(entry) ? 1 : 0);
}

function formatSiteWorkTimeExternalNames(entry: TimeEntry, externalFactor: number): string {
  const participantNames = entry.project_mounting_participant_names.filter((name) => name.trim().length > 0);
  const externalNames = isExternalTimeEntryPerson(entry)
    ? [entry.person_name || `Person ${entry.person_id}`, ...participantNames.filter((name) => name !== entry.person_name)]
    : participantNames.slice(1);
  const uniqueNames = Array.from(new Set(externalNames)).filter((name) => name.trim().length > 0);

  if (uniqueNames.length === 1) {
    return uniqueNames[0];
  }
  if (uniqueNames.length > 1) {
    return `${uniqueNames.length} externe Monteure (${uniqueNames.join(", ")})`;
  }
  return externalFactor === 1 ? "Externer Monteur" : `${externalFactor} externe Monteure`;
}

function countSiteWorkTimeParticipants(entries: TimeEntry[]): number {
  const participantIds = new Set<number>();
  entries.forEach((entry) => {
    if (entry.project_mounting_participant_ids.length > 0) {
      entry.project_mounting_participant_ids.forEach((participantId) => participantIds.add(participantId));
    } else {
      participantIds.add(entry.person_id);
    }
  });
  return participantIds.size;
}

function buildSiteHoursComparison(
  timesheet: MeasurementTimesheet | null,
  workerMinutes: number,
): SiteHoursComparison {
  const offerMinutes = timesheet?.kpi.has_planned_basis
    ? getMeasurementNumericValue(timesheet.kpi.planned_minutes)
    : null;
  const valuedMeasurementMinutes = timesheet?.kpi.billed_minutes === null
    || timesheet?.kpi.billed_minutes === undefined
    ? null
    : getMeasurementNumericValue(timesheet.kpi.billed_minutes);
  const hasMissingMeasurementBasis = (timesheet?.kpi.billed_missing_position_count ?? 0) > 0;

  return {
    offerMinutes,
    valuedMeasurementMinutes,
    workerMinutes,
    offerDifferenceMinutes: offerMinutes !== null ? workerMinutes - offerMinutes : null,
    valuedDifferenceMinutes: valuedMeasurementMinutes !== null ? workerMinutes - valuedMeasurementMinutes : null,
    status: getSiteHoursComparisonStatus(
      offerMinutes,
      valuedMeasurementMinutes,
      workerMinutes,
      hasMissingMeasurementBasis,
    ),
  };
}

function getSiteHoursComparisonStatus(
  offerMinutes: number | null,
  valuedMeasurementMinutes: number | null,
  workerMinutes: number,
  hasMissingMeasurementBasis = false,
): SiteHoursComparisonStatus {
  if (
    hasMissingMeasurementBasis
    || offerMinutes === null
    || offerMinutes <= 0
    || valuedMeasurementMinutes === null
    || valuedMeasurementMinutes <= 0
    || workerMinutes <= 0
  ) {
    return "missing";
  }
  const offerUsage = workerMinutes / offerMinutes;
  const valuedUsage = workerMinutes / valuedMeasurementMinutes;
  if (offerUsage > 1 || valuedUsage > 1.15) {
    return "critical";
  }
  if (offerUsage >= 0.85 || valuedUsage > 1.05) {
    return "watch";
  }
  return "on_course";
}

function siteHoursComparisonLabel(status: SiteHoursComparisonStatus): string {
  if (status === "on_course") {
    return "Auf Kurs";
  }
  if (status === "watch") {
    return "Beobachten";
  }
  if (status === "critical") {
    return "Kritisch";
  }
  return "Daten fehlen";
}

function siteHoursComparisonTone(status: SiteHoursComparisonStatus): StatusBadgeTone {
  if (status === "on_course") {
    return "active";
  }
  if (status === "watch") {
    return "warning";
  }
  if (status === "critical") {
    return "danger";
  }
  return "neutral";
}

function timeEntryStatusTone(status: TimeEntryStatus): StatusBadgeTone {
  if (status === "reviewed") {
    return "active";
  }
  if (status === "submitted") {
    return "planned";
  }
  return "neutral";
}

function getWeeklyWorkerHeadCount(assignments: AssignmentRead[], weekStart: string, weekEnd: string): number {
  const weekDays = getDateKeysBetween(weekStart, weekEnd);
  const peopleByDay = new Map(weekDays.map((day) => [day, new Set<number>()]));

  for (const assignment of assignments) {
    const assignmentDays = getDateKeysBetween(
      assignment.start_date > weekStart ? assignment.start_date : weekStart,
      assignment.end_date < weekEnd ? assignment.end_date : weekEnd,
    );
    for (const day of assignmentDays) {
      peopleByDay.get(day)?.add(assignment.person_id);
    }
  }

  return Math.min(
    Math.max(...Array.from(peopleByDay.values(), (people) => people.size), 0),
    5,
  );
}

function getDateKeysBetween(startKey: string, endKey: string): string[] {
  const start = parseLocalDateKey(startKey);
  const end = parseLocalDateKey(endKey);
  if (!start || !end || end < start) {
    return [];
  }

  const days: string[] = [];
  for (const current = new Date(start); current <= end; current.setDate(current.getDate() + 1)) {
    days.push(toLocalDateKey(current));
  }
  return days;
}

function parseLocalDateKey(value: string): Date | null {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) {
    return null;
  }
  return new Date(year, month - 1, day);
}

function toLocalDateKey(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeMeasurementArea(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
}

function createClientRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `measurement-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function readApiError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }
  if (typeof error.detail === "string") {
    return error.detail;
  }
  return error.message;
}
