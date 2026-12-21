import { Check, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { canEditMainPage } from "../auth/permissions";
import { DashboardNoteEmployeeSelect, DashboardNoteShareUserSelect } from "../components/DashboardNotePickers";
import { MobilePlanMatrix } from "../components/MobilePlanMatrix";
import type { MobileAbsence } from "../lib/mobilePlanMatrix";
import { absenceTypeLabels, siteStatusLabels } from "../components/StatusBadge";
import { ApiError, api, type DashboardNote, type DashboardNotePayload, type DashboardNoteUser, type OperationalAbsence } from "../lib/api";
import {
  publishOperationalAbsencesUpdated,
  subscribeToOperationalAbsenceUpdates,
} from "../lib/operationalAbsence";
import { getOperationalAbsenceOptionalDetails } from "../lib/operationalAbsenceDetails";
import {
  planningAbsenceTypePriority,
  sortPlanningAbsenceEntries,
} from "../lib/planningAbsenceSort";
import { getSiteColorDisplayValue } from "../lib/siteColors";
import { currentlyPlannedRows } from "../lib/currentPlanning";
import { matrixNavigationTarget, matrixSiteScrollTop } from "../lib/matrixNavigation";
import { searchMatrixRows } from "../lib/matrixSearch";
import { SiteCreateDrawer } from "./SitesPage";
import type { Absence } from "../types/absence";
import type { CurrentUser } from "../types/auth";
import type {
  MatrixAssignment,
  MatrixCell,
  MatrixCellMark,
  MatrixDay,
  MatrixEntryInput,
  MatrixPerson,
  MatrixResponse,
  MatrixRow,
  AbsenceType,
  SiteStatus,
} from "../types/matrix";
import type { Person } from "../types/person";
import { calendarPersonCode } from "../types/person";
import {
  formatDayHeader,
  formatDayNumber,
  getDefaultPlanningRange,
  getIsoWeekInfo,
  getIsoWeekRange,
  getIsoWeekStartDate,
  getLowerSaxonyPublicHolidayMap,
  isWeekendDate,
  toDateInputValue,
  type HolidayInfo,
  type PlanningRange,
} from "../utils/dateRange";

type CellKey = `${number}-${string}`;
type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";
type MatrixKeyboardEvent = KeyboardEvent | ReactKeyboardEvent<HTMLElement>;
type DraftEntry = MatrixEntryInput & { key: string; label: string };
type AssignmentSuggestion =
  | { kind: "person"; person: Person }
  | { kind: "create_external"; key: "create-external"; displayName: string };
type ActiveCell = { siteId: number; date: string; endDate: string; key: CellKey };
type ActiveAbsenceCell = { date: string; endDate: string };
type EditorAnchor = { bottom: number; left: number; top: number; width: number };
type SelectionCell = { siteId: number; date: string; dayIndex: number };
type CellRange = {
  siteId: number;
  startDate: string;
  endDate: string;
  startIndex: number;
  endIndex: number;
  dates: string[];
};
type MatrixCellMouseEvent = ReactMouseEvent<HTMLTableCellElement>;
type AssignmentDragMode = "move" | "copy";
type AssignmentDragTarget = SelectionCell;
type AssignmentResizeEdge = "start" | "end";
type AssignmentDragState = {
  assignment: MatrixAssignment;
  sourceSiteId: number;
  sourceStartDate: string;
  sourceEndDate: string;
  segmentStartDate: string;
  segmentEndDate: string;
  durationDays: number;
  mode: AssignmentDragMode;
  pointerOffsetX: number;
  pointerOffsetY: number;
  originX: number;
  originY: number;
  left: number;
  top: number;
  width: number;
  height: number;
  target: AssignmentDragTarget | null;
};
type AssignmentResizeState = {
  assignment: MatrixAssignment;
  edge: AssignmentResizeEdge;
  siteId: number;
  originalStartDate: string;
  originalEndDate: string;
  previewStartDate: string;
  previewEndDate: string;
  rowY: number;
};
type PlanningClassicAbsenceItem = {
  kind: "classic";
  absence: Absence;
  personLabel: string;
  personName: string;
};
type PlanningOperationalAbsenceItem = {
  kind: "operational";
  operationalAbsence: OperationalAbsence;
  personLabel: string;
  personName: string;
};
type PlanningAbsenceItem = PlanningClassicAbsenceItem | PlanningOperationalAbsenceItem;
type OperationalAbsenceDetailState = {
  absence: OperationalAbsence;
  anchor: EditorAnchor;
};
type AbsenceOverflowDetailState = {
  date: string;
  anchor: EditorAnchor;
};
type CellTypingPreview = { siteId: number; date: string; text: string };
type CalendarWeekGroup = { isoYear: number; week: number; dayCount: number; width: number };
type UpdatedMatrixSiteCells = { site_id: number; cells: MatrixCell[] };
type AssignmentCollisionItem = {
  assignmentId: number;
  personName: string;
  siteId: number;
  siteLabel: string;
};
type AssignmentCollisionDay = {
  date: string;
  items: AssignmentCollisionItem[];
};
type AssignmentCollisionNotice = {
  days: AssignmentCollisionDay[];
};
type AssignmentCollisionCheck = {
  endDate: string;
  personIds: number[];
  startDate: string;
  targetSiteId: number;
};
type CurrentWeekResetRequest = {
  id: number;
  weekStart: string;
};
type MatrixNoteMode = "open" | "completed";
type MatrixNotePreviewAnchor = {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
};
type MatrixNotePreviewState = {
  anchor: MatrixNotePreviewAnchor;
  notes: DashboardNote[];
  site: MatrixRow["site"];
  status: "loading" | "ready" | "error";
};
type MatrixNoteCacheEntry = {
  loadedAt: number;
  notes: DashboardNote[];
};
type MatrixNoteInteractionContext = {
  cacheRef: RefObject<Map<number, MatrixNoteCacheEntry>>;
  currentUserId: number | null;
  onModalOpenChange: (siteId: number, isOpen: boolean) => void;
  onMutationCommitted: () => void;
  people: Person[];
  requestsRef: RefObject<Map<number, Promise<DashboardNote[]>>>;
  today: string;
  userIdRef: RefObject<number | null>;
};
type MatrixNoteDraft = {
  text: string;
  dueDate: string;
  employeeId: string;
  sharedWithUserId: string;
};

const CELL_ERROR_MESSAGE = "Nicht möglich";
const ERROR_AUTO_HIDE_MS = 5000;
const MAX_VISIBLE_ABSENCES_PER_DAY = 4;
const ABSENCE_OVERFLOW_HOVER_CLOSE_DELAY_MS = 200;
const MATRIX_BACKGROUND_REFRESH_INTERVAL_MS = 60_000;
const MATRIX_NOTE_CACHE_TTL_MS = 30_000;
const MATRIX_NOTE_HOVER_OPEN_DELAY_MS = 200;
const MATRIX_NOTE_HOVER_CLOSE_DELAY_MS = 140;
const EMPTY_MATRIX_NOTE_DRAFT: MatrixNoteDraft = {
  text: "",
  dueDate: "",
  employeeId: "",
  sharedWithUserId: "",
};

export function MatrixPage() {
  const { user } = useAuth();
  const location = useLocation();
  const navigationTarget = useMemo(() => matrixNavigationTarget(location.search), [location.search]);
  const navigatedSiteRef = useRef<string | null>(null);
  const [planningReferenceDate, setPlanningReferenceDate] = useState(() => new Date());
  const defaultRange = useMemo(() => getDefaultPlanningRange(planningReferenceDate), [planningReferenceDate]);
  const [matrix, setMatrix] = useState<MatrixResponse | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [operationalAbsences, setOperationalAbsences] = useState<OperationalAbsence[]>([]);
  const [operationalAbsenceDetail, setOperationalAbsenceDetail] = useState<OperationalAbsenceDetailState | null>(null);
  const [absenceOverflowDetail, setAbsenceOverflowDetail] = useState<AbsenceOverflowDetailState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeCell, setActiveCell] = useState<ActiveCell | null>(null);
  const [editorAnchor, setEditorAnchor] = useState<EditorAnchor | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectionStartCell, setSelectionStartCell] = useState<SelectionCell | null>(null);
  const [selectionEndCell, setSelectionEndCell] = useState<SelectionCell | null>(null);
  const [activeEditorRange, setActiveEditorRange] = useState<CellRange | null>(null);
  const [draftEntries, setDraftEntries] = useState<DraftEntry[]>([]);
  const [initialEntries, setInitialEntries] = useState<DraftEntry[]>([]);
  const [personSearchSeed, setPersonSearchSeed] = useState("");
  const [highlightedPersonIndex, setHighlightedPersonIndex] = useState(-1);
  const [activeAbsenceCell, setActiveAbsenceCell] = useState<ActiveAbsenceCell | null>(null);
  const [absenceEditorAnchor, setAbsenceEditorAnchor] = useState<EditorAnchor | null>(null);
  const [selectedAbsencePersonId, setSelectedAbsencePersonId] = useState("");
  const [selectedAbsenceType, setSelectedAbsenceType] = useState<AbsenceType>("vacation");
  const [saveStatus, setSaveStatus] = useState<Record<CellKey, SaveStatus>>({});
  const [cellMessage, setCellMessage] = useState<Record<CellKey, string>>({});
  const [isCurrentPlanningOnly, setIsCurrentPlanningOnly] = useState(false);
  const autosaveRef = useRef<number | null>(null);
  const cellMessageTimeoutsRef = useRef<Record<CellKey, number>>({});
  const errorTimeoutRef = useRef<number | null>(null);
  const skipNextDraftAutosaveRef = useRef(false);
  const activeCellRef = useRef<ActiveCell | null>(null);
  const activeEditorRangeRef = useRef<CellRange | null>(null);
  const cellMarkSavePendingRef = useRef(false);
  const matrixScrollRef = useRef<HTMLDivElement | null>(null);
  const selectionAnchorRef = useRef<EditorAnchor | null>(null);
  const assignmentDragRef = useRef<AssignmentDragState | null>(null);
  const assignmentResizeRef = useRef<AssignmentResizeState | null>(null);
  const initializedProjectManagerFilterUserIdRef = useRef<number | null>(null);
  const rangeScrollKeyRef = useRef<string | null>(null);
  const interactionWeekSnapKeyRef = useRef<string | null>(null);
  const rangeScrollFrameRef = useRef<number | null>(null);
  const rangeScrollSecondFrameRef = useRef<number | null>(null);
  const rangeScrollFallbackTimeoutRef = useRef<number | null>(null);
  const initialScrollSnapResetTimeoutRef = useRef<number | null>(null);
  const matrixVersionRef = useRef<string | null>(null);
  const classicAbsenceLoadRequestIdRef = useRef(0);
  const operationalAbsenceLoadRequestIdRef = useRef(0);
  const matrixNotePreviewCacheRef = useRef<Map<number, MatrixNoteCacheEntry>>(new Map());
  const matrixNotePreviewRequestsRef = useRef<Map<number, Promise<DashboardNote[]>>>(new Map());
  const matrixNotePreviewUserIdRef = useRef<number | null>(user?.id ?? null);
  const matrixNoteModalSiteIdsRef = useRef<Set<number>>(new Set());
  const isCheckingMatrixVersionRef = useRef(false);
  const hasDeferredMatrixRefreshRef = useRef(false);
  const isApplyingWeekSnapRef = useRef(false);
  const hasLoadedPeopleRef = useRef(false);
  const matrixContextVersionRef = useRef(0);
  const matrixDataContextVersionRef = useRef(-1);
  const matrixLoadRequestIdRef = useRef(0);
  const weekResetSequenceRef = useRef(0);
  const today = toDateInputValue(planningReferenceDate);
  const [currentWeekResetRequest, setCurrentWeekResetRequest] = useState<CurrentWeekResetRequest>(() => ({
    id: 0,
    weekStart: getIsoWeekStartDate(planningReferenceDate),
  }));
  const [projectManagerFilter, setProjectManagerFilter] = useState(() => (
    navigationTarget?.managerFilter ?? initialMatrixProjectManagerFilterFromUser(user)
  ));
  const [matrixSearch, setMatrixSearch] = useState("");
  const isMatrixSearchActive = matrixSearch.trim().length > 0;
  const searchScrollRestoreRef = useRef<{ left: number; top: number } | null>(null);
  const [isCompactView, setIsCompactView] = useState(false);
  const [desktopYearView, setIsYearView] = useState(false);
  const [siteInfoDrafts, setSiteInfoDrafts] = useState<Record<number, string>>({});
  const [assignmentDrag, setAssignmentDrag] = useState<AssignmentDragState | null>(null);
  const [assignmentResize, setAssignmentResize] = useState<AssignmentResizeState | null>(null);
  const [assignmentCollisionNotice, setAssignmentCollisionNotice] = useState<AssignmentCollisionNotice | null>(null);
  const [savingInfoSiteId, setSavingInfoSiteId] = useState<number | null>(null);
  const [savingStatusSiteId, setSavingStatusSiteId] = useState<number | null>(null);
  const [isSavingAbsence, setIsSavingAbsence] = useState(false);
  const [isSiteCreateDrawerOpen, setIsSiteCreateDrawerOpen] = useState(false);
  const [siteCreateProjectManagerId, setSiteCreateProjectManagerId] = useState<number | null>(null);
  // Wide phones can cross the desktop breakpoint in landscape. Keep them read-only.
  const [mobileViewport] = useState(() => window.matchMedia(
    "(max-width: 899px), (pointer: coarse) and (max-width: 1024px) and (max-height: 480px)",
  ));
  const [isMobileView, setIsMobileView] = useState(() => mobileViewport.matches);
  const [mobileDay, setMobileDay] = useState(today);
  const isYearView = !isMobileView && desktopYearView;
  // Mobile filters locally so a worker's week includes assignments with other managers.
  const dataProjectManagerFilter = isMatrixSearchActive || isMobileView ? "all" : projectManagerFilter;
  const matrixIsEditable = !isMobileView && !isYearView && canEditMainPage(user, "calendar");

  const clearSelection = useCallback(() => {
    setIsSelecting(false);
    setSelectionStartCell(null);
    setSelectionEndCell(null);
    selectionAnchorRef.current = null;
  }, []);

  const closeActiveEditor = useCallback(() => {
    activeCellRef.current = null;
    activeEditorRangeRef.current = null;
    setActiveCell(null);
    setEditorAnchor(null);
    setActiveEditorRange(null);
    setPersonSearchSeed("");
    setHighlightedPersonIndex(-1);
    setOperationalAbsenceDetail(null);
    clearSelection();
  }, [clearSelection]);

  useEffect(() => {
    function syncViewport() {
      setIsMobileView(mobileViewport.matches);
      if (!mobileViewport.matches) return;

      // A rotation or resize must not finish a desktop edit on the next tap.
      if (autosaveRef.current !== null) {
        window.clearTimeout(autosaveRef.current);
        autosaveRef.current = null;
      }
      closeActiveEditor();
      closeAbsenceEditor();
      updateAssignmentDrag(null);
      updateAssignmentResize(null);
      setAssignmentCollisionNotice(null);
      setIsSiteCreateDrawerOpen(false);
    }
    mobileViewport.addEventListener("change", syncViewport);
    return () => mobileViewport.removeEventListener("change", syncViewport);
  }, [mobileViewport, closeActiveEditor]);

  const hasPendingMatrixSave = useMemo(
    () => Object.values(saveStatus).some((status) => status === "dirty" || status === "saving"),
    [saveStatus],
  );
  const isMatrixInteractionActive = Boolean(
    activeCell
    || activeEditorRange
    || editorAnchor
    || activeAbsenceCell
    || absenceEditorAnchor
    || operationalAbsenceDetail
    || isSelecting
    || assignmentDrag
    || assignmentResize
    || isSiteCreateDrawerOpen
    || isSavingAbsence
    || savingInfoSiteId !== null
    || savingStatusSiteId !== null
    || hasPendingMatrixSave,
  );
  const activeRange = useMemo(() => {
    if (isMobileView) {
      const { isoYear, week } = getIsoWeekInfo(mobileDay);
      return getIsoWeekRange(isoYear, week);
    }
    return isYearView ? getYearPlanningRange(today) : defaultRange;
  }, [defaultRange, isMobileView, isYearView, mobileDay, today]);
  const dayColumnWidth = matrixDayColumnWidth(isCompactView);
  const selectedCellRange = useMemo(() => {
    if (!matrix || !selectionStartCell || !selectionEndCell) {
      return null;
    }
    return buildCellRange(selectionStartCell, selectionEndCell, matrix.days);
  }, [matrix, selectionEndCell, selectionStartCell]);
  const highlightedCellRange = isSelecting ? selectedCellRange : activeEditorRange;
  const assignmentResizeRange = useMemo(() => {
    if (!matrix || !assignmentResize) {
      return null;
    }
    return rangeFromDates(
      assignmentResize.siteId,
      assignmentResize.previewStartDate,
      assignmentResize.previewEndDate,
      matrix.days,
    );
  }, [assignmentResize, matrix]);
  const typingPreview = activeCell && editorAnchor && personSearchSeed
    ? { siteId: activeCell.siteId, date: activeCell.date, text: personSearchSeed }
    : null;
  const isDraggingAssignment = assignmentDrag !== null;
  const isResizingAssignment = assignmentResize !== null;
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const assignmentSuggestions = useMemo(() => {
    const rawQuery = personSearchSeed.trim();
    const query = rawQuery.toLowerCase();
    if (!query) {
      return [];
    }
    const assignedKeys = new Set(draftEntries.map((entry) => entry.key));
    const matches = people
      .filter(isAssignmentSuggestionPerson)
      .filter((person) => !assignedKeys.has(`p-${person.id}`))
      .filter((person) => personMatchesQuery(person, query));
    const internalMatches = matches
      .filter((person) => person.person_type === "internal")
      .sort(compareAssignmentPeople)
      .slice(0, 6);
    const externalMatches = matches
      .filter((person) => person.person_type !== "internal")
      .sort(compareAssignmentPeople)
      .slice(0, Math.max(0, 8 - internalMatches.length));
    const createExternalSuggestion: AssignmentSuggestion = {
      kind: "create_external",
      key: "create-external",
      displayName: rawQuery,
    };
    return [
      ...internalMatches.map((person): AssignmentSuggestion => ({ kind: "person", person })),
      ...externalMatches.map((person): AssignmentSuggestion => ({ kind: "person", person })),
      createExternalSuggestion,
    ];
  }, [draftEntries, people, personSearchSeed]);

  const invalidateMatrixDataContext = useCallback(() => {
    matrixContextVersionRef.current += 1;
    matrixLoadRequestIdRef.current += 1;
    classicAbsenceLoadRequestIdRef.current += 1;
    operationalAbsenceLoadRequestIdRef.current += 1;
    matrixVersionRef.current = null;
    hasDeferredMatrixRefreshRef.current = false;
  }, []);

  // Discard pending responses when switching weeks or crossing the desktop breakpoint.
  const mobileWeekStart = isMobileView ? activeRange.start : null;
  useLayoutEffect(() => {
    invalidateMatrixDataContext();
    setIsLoading(true);
    setMatrix(null);
    rangeScrollKeyRef.current = null;
  }, [invalidateMatrixDataContext, mobileWeekStart]);

  const applyOperationalAbsenceData = useCallback((items: OperationalAbsence[]) => {
    setOperationalAbsences(items);
    setOperationalAbsenceDetail((current) => {
      if (!current) {
        return null;
      }
      const currentAbsence = items.find((item) => item.id === current.absence.id);
      return currentAbsence ? { ...current, absence: currentAbsence } : null;
    });
  }, []);

  const loadMatrix = useCallback(async () => {
    const contextVersion = matrixContextVersionRef.current;
    const requestId = ++matrixLoadRequestIdRef.current;
    const classicAbsenceRequestId = ++classicAbsenceLoadRequestIdRef.current;
    const operationalAbsenceRequestId = ++operationalAbsenceLoadRequestIdRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const shouldLoadPeople = !hasLoadedPeopleRef.current;
      const projectManagerPersonId = matrixProjectManagerPersonIdFromFilter(dataProjectManagerFilter);
      const [matrixData, personData, absenceData, operationalAbsenceData, versionData] = await Promise.all([
        api.matrix({
          start: activeRange.start,
          end: activeRange.end,
          includeWeekends: true,
          yearView: isYearView,
          projectManagerPersonId,
        }),
        shouldLoadPeople ? api.persons() : Promise.resolve<Person[] | null>(null),
        api.absences({ start: activeRange.start, end: activeRange.end }),
        api.operationalAbsences({ startDate: activeRange.start, endDate: activeRange.end }),
        api.matrixVersion({
          start: activeRange.start,
          end: activeRange.end,
          yearView: isYearView,
          projectManagerPersonId,
        }),
      ]);
      if (contextVersion !== matrixContextVersionRef.current || requestId !== matrixLoadRequestIdRef.current) {
        return;
      }
      matrixDataContextVersionRef.current = contextVersion;
      setMatrix(matrixData);
      matrixVersionRef.current = versionData.version;
      setSiteInfoDrafts(siteInfoDraftsFromRows(matrixData.rows));
      if (personData) {
        setPeople(personData);
        hasLoadedPeopleRef.current = personData.length > 0;
      }
      if (classicAbsenceRequestId === classicAbsenceLoadRequestIdRef.current) {
        setAbsences(absenceData);
      }
      if (operationalAbsenceRequestId === operationalAbsenceLoadRequestIdRef.current) {
        applyOperationalAbsenceData(operationalAbsenceData);
      }
    } catch (requestError) {
      if (contextVersion !== matrixContextVersionRef.current || requestId !== matrixLoadRequestIdRef.current) {
        return;
      }
      setError(readApiError(requestError, "Matrixdaten konnten nicht geladen werden."));
    } finally {
      if (contextVersion === matrixContextVersionRef.current && requestId === matrixLoadRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [activeRange.end, activeRange.start, applyOperationalAbsenceData, isYearView, dataProjectManagerFilter]);

  const refreshMatrixOnly = useCallback(async () => {
    const contextVersion = matrixContextVersionRef.current;
    const projectManagerPersonId = matrixProjectManagerPersonIdFromFilter(dataProjectManagerFilter);
    const matrixData = await api.matrix({
      start: activeRange.start,
      end: activeRange.end,
      includeWeekends: true,
      yearView: isYearView,
      projectManagerPersonId,
    });
    if (contextVersion !== matrixContextVersionRef.current) {
      return;
    }
    matrixDataContextVersionRef.current = contextVersion;
    setMatrix(matrixData);
    setSiteInfoDrafts(siteInfoDraftsFromRows(matrixData.rows));
  }, [activeRange.end, activeRange.start, isYearView, dataProjectManagerFilter]);

  const refreshAbsencesOnly = useCallback(async () => {
    const contextVersion = matrixContextVersionRef.current;
    const classicAbsenceRequestId = ++classicAbsenceLoadRequestIdRef.current;
    const operationalAbsenceRequestId = ++operationalAbsenceLoadRequestIdRef.current;
    const [absenceData, operationalAbsenceData] = await Promise.all([
      api.absences({ start: activeRange.start, end: activeRange.end }),
      api.operationalAbsences({ startDate: activeRange.start, endDate: activeRange.end }),
    ]);
    if (
      contextVersion !== matrixContextVersionRef.current
    ) {
      return;
    }
    if (classicAbsenceRequestId === classicAbsenceLoadRequestIdRef.current) {
      setAbsences(absenceData);
    }
    if (operationalAbsenceRequestId === operationalAbsenceLoadRequestIdRef.current) {
      applyOperationalAbsenceData(operationalAbsenceData);
    }
  }, [activeRange.end, activeRange.start, applyOperationalAbsenceData]);

  const refreshOperationalAbsencesOnly = useCallback(async () => {
    const contextVersion = matrixContextVersionRef.current;
    const operationalAbsenceRequestId = ++operationalAbsenceLoadRequestIdRef.current;
    const operationalAbsenceData = await api.operationalAbsences({
      startDate: activeRange.start,
      endDate: activeRange.end,
    });
    if (
      contextVersion !== matrixContextVersionRef.current
      || operationalAbsenceRequestId !== operationalAbsenceLoadRequestIdRef.current
    ) {
      return;
    }
    applyOperationalAbsenceData(operationalAbsenceData);
  }, [activeRange.end, activeRange.start, applyOperationalAbsenceData]);

  useEffect(() => subscribeToOperationalAbsenceUpdates(() => {
    void refreshOperationalAbsencesOnly().catch(() => {
      // Die reguläre Hintergrundaktualisierung versucht es erneut.
    });
  }), [refreshOperationalAbsencesOnly]);

  const syncMatrixVersionSilently = useCallback(async () => {
    const contextVersion = matrixContextVersionRef.current;
    const projectManagerPersonId = matrixProjectManagerPersonIdFromFilter(dataProjectManagerFilter);
    try {
      const versionData = await api.matrixVersion({
        start: activeRange.start,
        end: activeRange.end,
        yearView: isYearView,
        projectManagerPersonId,
      });
      if (contextVersion !== matrixContextVersionRef.current) {
        return;
      }
      matrixVersionRef.current = versionData.version;
    } catch {
      // Hintergrund-Sync darf den Nutzer nicht stören.
    }
  }, [activeRange.end, activeRange.start, isYearView, dataProjectManagerFilter]);

  const refreshMatrixInBackground = useCallback(async (nextVersion: string, contextVersion: number) => {
    if (contextVersion !== matrixContextVersionRef.current) {
      return;
    }
    const projectManagerPersonId = matrixProjectManagerPersonIdFromFilter(dataProjectManagerFilter);
    const matrixScroll = matrixScrollRef.current;
    const scrollSnapshot = matrixScroll
      ? { left: matrixScroll.scrollLeft, top: matrixScroll.scrollTop }
      : null;
    const windowScrollSnapshot = { left: window.scrollX, top: window.scrollY };
    const classicAbsenceRequestId = ++classicAbsenceLoadRequestIdRef.current;
    const operationalAbsenceRequestId = ++operationalAbsenceLoadRequestIdRef.current;
    const [matrixData, absenceData, operationalAbsenceData] = await Promise.all([
      api.matrix({
        start: activeRange.start,
        end: activeRange.end,
        includeWeekends: true,
        yearView: isYearView,
        projectManagerPersonId,
      }),
      api.absences({ start: activeRange.start, end: activeRange.end }),
      api.operationalAbsences({ startDate: activeRange.start, endDate: activeRange.end }),
    ]);
    if (contextVersion !== matrixContextVersionRef.current) {
      return;
    }
    matrixDataContextVersionRef.current = contextVersion;
    setMatrix(matrixData);
    setSiteInfoDrafts(siteInfoDraftsFromRows(matrixData.rows));
    if (classicAbsenceRequestId === classicAbsenceLoadRequestIdRef.current) {
      setAbsences(absenceData);
    }
    if (operationalAbsenceRequestId === operationalAbsenceLoadRequestIdRef.current) {
      applyOperationalAbsenceData(operationalAbsenceData);
    }
    matrixVersionRef.current = nextVersion;
    window.requestAnimationFrame(() => {
      if (contextVersion !== matrixContextVersionRef.current) {
        return;
      }
      if (scrollSnapshot && matrixScrollRef.current) {
        matrixScrollRef.current.scrollLeft = scrollSnapshot.left;
        matrixScrollRef.current.scrollTop = scrollSnapshot.top;
      }
      window.scrollTo(windowScrollSnapshot.left, windowScrollSnapshot.top);
    });
  }, [activeRange.end, activeRange.start, applyOperationalAbsenceData, isYearView, dataProjectManagerFilter]);

  const checkMatrixVersionInBackground = useCallback(async () => {
    if (!matrix || isCheckingMatrixVersionRef.current) {
      return;
    }
    if (isMatrixInteractionActive || matrixNoteModalSiteIdsRef.current.size > 0 || autosaveRef.current !== null) {
      hasDeferredMatrixRefreshRef.current = true;
      return;
    }
    const contextVersion = matrixContextVersionRef.current;
    isCheckingMatrixVersionRef.current = true;
    try {
      const projectManagerPersonId = matrixProjectManagerPersonIdFromFilter(dataProjectManagerFilter);
      const versionData = await api.matrixVersion({
        start: activeRange.start,
        end: activeRange.end,
        yearView: isYearView,
        projectManagerPersonId,
      });
      if (contextVersion !== matrixContextVersionRef.current) {
        return;
      }
      if (matrixVersionRef.current === null) {
        matrixVersionRef.current = versionData.version;
        return;
      }
      if (versionData.version !== matrixVersionRef.current) {
        await refreshMatrixInBackground(versionData.version, contextVersion);
      }
      hasDeferredMatrixRefreshRef.current = false;
    } catch {
      // Polling bleibt unsichtbar. Fehler zeigt die normale manuelle/initiale Ladung.
    } finally {
      isCheckingMatrixVersionRef.current = false;
    }
  }, [
    activeRange.end,
    activeRange.start,
    isMatrixInteractionActive,
    isYearView,
    matrix,
    dataProjectManagerFilter,
    refreshMatrixInBackground,
  ]);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  useLayoutEffect(() => {
    matrixNotePreviewUserIdRef.current = user?.id ?? null;
    matrixNotePreviewCacheRef.current.clear();
    matrixNotePreviewRequestsRef.current.clear();
    matrixNoteModalSiteIdsRef.current.clear();
  }, [user?.id]);

  useEffect(() => {
    if (!matrix) {
      return undefined;
    }
    const intervalId = window.setInterval(() => {
      void checkMatrixVersionInBackground();
    }, MATRIX_BACKGROUND_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [checkMatrixVersionInBackground, matrix]);

  useEffect(() => {
    function checkOnReturn() {
      if (document.visibilityState === "visible") {
        void checkMatrixVersionInBackground();
      }
    }
    document.addEventListener("visibilitychange", checkOnReturn);
    window.addEventListener("focus", checkOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", checkOnReturn);
      window.removeEventListener("focus", checkOnReturn);
    };
  }, [checkMatrixVersionInBackground]);

  useEffect(() => {
    if (isMatrixInteractionActive || !hasDeferredMatrixRefreshRef.current) {
      return;
    }
    hasDeferredMatrixRefreshRef.current = false;
    void checkMatrixVersionInBackground();
  }, [checkMatrixVersionInBackground, isMatrixInteractionActive]);

  const handleMatrixNotesModalOpenChange = useCallback((siteId: number, isOpen: boolean): void => {
    if (isOpen) {
      matrixNoteModalSiteIdsRef.current.add(siteId);
    } else {
      matrixNoteModalSiteIdsRef.current.delete(siteId);
    }
    if (matrixNoteModalSiteIdsRef.current.size === 0 && hasDeferredMatrixRefreshRef.current) {
      hasDeferredMatrixRefreshRef.current = false;
      void checkMatrixVersionInBackground();
    }
  }, [checkMatrixVersionInBackground]);

  useEffect(() => {
    if (!user?.id) {
      return;
    }
    setIsCompactView(localStorage.getItem(matrixCompactPreferenceKey(user.id)) === "true");
  }, [user?.id]);

  const clearScheduledMatrixRangeScroll = useCallback(() => {
    if (rangeScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(rangeScrollFrameRef.current);
      rangeScrollFrameRef.current = null;
    }
    if (rangeScrollSecondFrameRef.current !== null) {
      window.cancelAnimationFrame(rangeScrollSecondFrameRef.current);
      rangeScrollSecondFrameRef.current = null;
    }
    if (rangeScrollFallbackTimeoutRef.current !== null) {
      window.clearTimeout(rangeScrollFallbackTimeoutRef.current);
      rangeScrollFallbackTimeoutRef.current = null;
    }
  }, []);

  const updateProjectManagerFilter = useCallback((nextFilter: string) => {
    if (nextFilter === projectManagerFilter) {
      return;
    }
    if (isMobileView) {
      setProjectManagerFilter(nextFilter);
      return;
    }
    const currentDate = new Date();
    weekResetSequenceRef.current += 1;
    invalidateMatrixDataContext();
    setIsLoading(true);
    rangeScrollKeyRef.current = null;
    interactionWeekSnapKeyRef.current = null;
    clearScheduledMatrixRangeScroll();
    if (initialScrollSnapResetTimeoutRef.current) {
      window.clearTimeout(initialScrollSnapResetTimeoutRef.current);
      initialScrollSnapResetTimeoutRef.current = null;
    }
    isApplyingWeekSnapRef.current = false;
    setPlanningReferenceDate(currentDate);
    setCurrentWeekResetRequest({
      id: weekResetSequenceRef.current,
      weekStart: getIsoWeekStartDate(currentDate),
    });
    setProjectManagerFilter(nextFilter);
  }, [clearScheduledMatrixRangeScroll, invalidateMatrixDataContext, isMobileView, projectManagerFilter]);

  const selectProjectManagerFilter = useCallback((nextFilter: string) => {
    initializedProjectManagerFilterUserIdRef.current = user?.id ?? null;
    updateProjectManagerFilter(nextFilter);
  }, [updateProjectManagerFilter, user?.id]);

  useLayoutEffect(() => {
    if (!user || !matrix || initializedProjectManagerFilterUserIdRef.current === user.id) {
      return;
    }
    const initialFilter = navigationTarget?.managerFilter ?? resolveInitialMatrixProjectManagerFilter(user, matrix.project_managers, people);
    initializedProjectManagerFilterUserIdRef.current = user.id;
    updateProjectManagerFilter(initialFilter);
  }, [matrix, navigationTarget, people, updateProjectManagerFilter, user]);

  const scheduleScrollToCurrentWeek = useCallback(() => {
    if (!matrix || !matrixScrollRef.current) {
      return;
    }
    if (matrixDataContextVersionRef.current !== matrixContextVersionRef.current) {
      return;
    }
    const firstDay = matrix.days[0]?.date ?? "";
    const lastDay = matrix.days.at(-1)?.date ?? "";
    if (firstDay !== activeRange.start || lastDay !== activeRange.end) {
      return;
    }

    const scrollKey = [
      isYearView ? "year" : "standard",
      projectManagerFilter,
      isCompactView ? "compact" : "normal",
      activeRange.start,
      activeRange.end,
      currentWeekResetRequest.id,
      matrix.days.length,
      firstDay,
      lastDay,
    ].join(":");
    if (rangeScrollKeyRef.current === scrollKey) {
      return;
    }

    clearScheduledMatrixRangeScroll();
    if (initialScrollSnapResetTimeoutRef.current) {
      window.clearTimeout(initialScrollSnapResetTimeoutRef.current);
      initialScrollSnapResetTimeoutRef.current = null;
    }

    if (isYearView) {
      const scrollElement = matrixScrollRef.current;
      scrollElement.scrollLeft = 0;
      rangeScrollKeyRef.current = scrollKey;
      return;
    }

    if (!matrix.days.some((day) => day.date === currentWeekResetRequest.weekStart)) {
      return;
    }

    const desiredScrollLeft = matrixScrollableDetailsWidth(matrixScrollRef.current)
      + matrixScrollOffsetForDate(matrix.days, currentWeekResetRequest.weekStart, isCompactView);
    const expectedTableWidth = matrixNumericTableWidth(matrix.days, isCompactView);
    let attempt = 0;
    const applyScroll = () => {
      const scrollElement = matrixScrollRef.current;
      if (!scrollElement) {
        return;
      }
      attempt += 1;
      const maxScrollLeft = Math.max(0, scrollElement.scrollWidth - scrollElement.clientWidth);
      const targetScrollLeft = Math.min(desiredScrollLeft, maxScrollLeft);
      const isLikelyBeforeLayout = expectedTableWidth > scrollElement.clientWidth && maxScrollLeft === 0;
      if (isLikelyBeforeLayout && attempt < 5) {
        rangeScrollFallbackTimeoutRef.current = window.setTimeout(() => {
          rangeScrollFallbackTimeoutRef.current = null;
          applyScroll();
        }, 80);
        return;
      }
      isApplyingWeekSnapRef.current = true;
      scrollElement.scrollLeft = targetScrollLeft;

      const wasApplied = Math.abs(scrollElement.scrollLeft - targetScrollLeft) <= 2;
      if (wasApplied || attempt >= 3) {
        if (wasApplied && !isLikelyBeforeLayout) {
          rangeScrollKeyRef.current = scrollKey;
        }
        initialScrollSnapResetTimeoutRef.current = window.setTimeout(() => {
          isApplyingWeekSnapRef.current = false;
          initialScrollSnapResetTimeoutRef.current = null;
        }, 120);
        return;
      }

      rangeScrollFallbackTimeoutRef.current = window.setTimeout(() => {
        rangeScrollFallbackTimeoutRef.current = null;
        applyScroll();
      }, 80);
    };

    rangeScrollFrameRef.current = window.requestAnimationFrame(() => {
      rangeScrollFrameRef.current = null;
      rangeScrollSecondFrameRef.current = window.requestAnimationFrame(() => {
        rangeScrollSecondFrameRef.current = null;
        applyScroll();
      });
    });
  }, [
    activeRange.end,
    activeRange.start,
    clearScheduledMatrixRangeScroll,
    currentWeekResetRequest.id,
    currentWeekResetRequest.weekStart,
    isCompactView,
    isYearView,
    matrix,
    projectManagerFilter,
  ]);

  useEffect(() => {
    scheduleScrollToCurrentWeek();
  }, [scheduleScrollToCurrentWeek]);

  const handleMatrixFirstInteraction = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" || !matrix || isYearView || isApplyingWeekSnapRef.current) {
      return;
    }
    const scrollElement = event.currentTarget;
    const firstDay = matrix.days[0]?.date ?? "";
    const lastDay = matrix.days.at(-1)?.date ?? "";
    const snapKey = [
      projectManagerFilter,
      isCompactView ? "compact" : "normal",
      activeRange.start,
      activeRange.end,
      matrix.days.length,
      firstDay,
      lastDay,
    ].join(":");
    if (interactionWeekSnapKeyRef.current === snapKey) {
      return;
    }
    const detailsWidth = matrixScrollableDetailsWidth(scrollElement);
    if (scrollElement.scrollLeft < detailsWidth) {
      return;
    }
    const leftVisibleDate = matrixDateAtScrollOffset(matrix.days, scrollElement.scrollLeft - detailsWidth, isCompactView);
    if (!leftVisibleDate) {
      return;
    }
    const weekStartDate = matrixWeekStartDate(leftVisibleDate);
    const targetScrollLeft = detailsWidth + matrixScrollOffsetForDate(matrix.days, weekStartDate, isCompactView);
    interactionWeekSnapKeyRef.current = snapKey;
    if (Math.abs(scrollElement.scrollLeft - targetScrollLeft) < 2) {
      return;
    }
    isApplyingWeekSnapRef.current = true;
    scrollElement.scrollLeft = targetScrollLeft;
    initialScrollSnapResetTimeoutRef.current = window.setTimeout(() => {
      isApplyingWeekSnapRef.current = false;
      initialScrollSnapResetTimeoutRef.current = null;
    }, 80);
  }, [activeRange.end, activeRange.start, isCompactView, isYearView, matrix, projectManagerFilter]);

  useEffect(() => {
    return () => {
      clearScheduledMatrixRangeScroll();
      Object.values(cellMessageTimeoutsRef.current).forEach((timeoutId) => window.clearTimeout(timeoutId));
      if (errorTimeoutRef.current) {
        window.clearTimeout(errorTimeoutRef.current);
      }
      if (initialScrollSnapResetTimeoutRef.current) {
        window.clearTimeout(initialScrollSnapResetTimeoutRef.current);
      }
      isApplyingWeekSnapRef.current = false;
    };
  }, [clearScheduledMatrixRangeScroll]);

  useEffect(() => {
    if (errorTimeoutRef.current) {
      window.clearTimeout(errorTimeoutRef.current);
      errorTimeoutRef.current = null;
    }
    if (!error || isMobileView) {
      return undefined;
    }
    errorTimeoutRef.current = window.setTimeout(() => {
      setError(null);
      errorTimeoutRef.current = null;
    }, ERROR_AUTO_HIDE_MS);
    return () => {
      if (errorTimeoutRef.current) {
        window.clearTimeout(errorTimeoutRef.current);
        errorTimeoutRef.current = null;
      }
    };
  }, [error, isMobileView]);

  useEffect(() => {
    if (!activeCell) {
      return;
    }
    if (skipNextDraftAutosaveRef.current) {
      skipNextDraftAutosaveRef.current = false;
      return;
    }
    setSaveStatus((current) => ({ ...current, [activeCell.key]: "dirty" }));
    if (autosaveRef.current) {
      window.clearTimeout(autosaveRef.current);
    }
    autosaveRef.current = window.setTimeout(() => {
      void saveActiveCell();
    }, 700);
    return () => {
      if (autosaveRef.current) {
        window.clearTimeout(autosaveRef.current);
      }
    };
  }, [draftEntries]);

  useEffect(() => {
    if (!editorAnchor) {
      setHighlightedPersonIndex(-1);
      return;
    }
    setHighlightedPersonIndex(assignmentSuggestions.length === 1 ? 0 : -1);
  }, [assignmentSuggestions.length, editorAnchor, personSearchSeed]);

  const handleMatrixKeyboard = useCallback((event: MatrixKeyboardEvent) => {
    if (!matrixIsEditable || isSelecting || assignmentDrag || activeAbsenceCell) {
      return;
    }
    if (!(activeCell ?? activeCellRef.current) || !(activeEditorRange ?? activeEditorRangeRef.current)) {
      return;
    }
    if (isKeyboardEventFromFormControl(event)) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (editorAnchor) {
        closeKeyboardEntry();
      } else {
        closeActiveEditor();
      }
      return;
    }
    if (editorAnchor) {
      if (event.key === "ArrowDown" && assignmentSuggestions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedPersonIndex((current) => (current < 0 ? 0 : (current + 1) % assignmentSuggestions.length));
        return;
      }
      if (event.key === "ArrowUp" && assignmentSuggestions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedPersonIndex((current) => (current < 0 ? assignmentSuggestions.length - 1 : current <= 0 ? assignmentSuggestions.length - 1 : current - 1));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const selectedPerson = highlightedPersonIndex >= 0
          ? assignmentSuggestions[highlightedPersonIndex]
          : assignmentSuggestions.length === 1 ? assignmentSuggestions[0] : null;
        if (selectedPerson) {
          void applyAssignmentSuggestion(selectedPerson);
        }
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        event.stopPropagation();
        setPersonSearchSeed((current) => current.slice(0, -1));
        return;
      }
      if (isSearchStartKey(event)) {
        event.preventDefault();
        event.stopPropagation();
        setPersonSearchSeed((current) => current + event.key);
      }
      return;
    }
    if (!isSearchStartKey(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setPersonSearchSeed(event.key);
    setEditorAnchor(selectionAnchorRef.current ?? fallbackEditorAnchor(matrixScrollRef.current));
  }, [activeAbsenceCell, activeCell, activeEditorRange, assignmentDrag, assignmentSuggestions, closeActiveEditor, editorAnchor, highlightedPersonIndex, isSelecting, matrixIsEditable]);

  useEffect(() => {
    document.addEventListener("keydown", handleMatrixKeyboard);
    return () => document.removeEventListener("keydown", handleMatrixKeyboard);
  }, [handleMatrixKeyboard]);

  function updateCompactView(value: boolean) {
    setIsCompactView(value);
    if (user) {
      localStorage.setItem(matrixCompactPreferenceKey(user.id), String(value));
    }
  }

  function updateYearView(value: boolean) {
    if (activeCell) {
      closeOrSaveActiveEditor();
    }
    closeAbsenceEditor();
    clearSelection();
    updateAssignmentDrag(null);
    updateAssignmentResize(null);
    setIsSiteCreateDrawerOpen(false);
    invalidateMatrixDataContext();
    setIsLoading(true);
    rangeScrollKeyRef.current = null;
    interactionWeekSnapKeyRef.current = null;
    clearScheduledMatrixRangeScroll();
    setIsYearView(value);
  }

  function openEditorForRange(row: MatrixRow, cell: MatrixCell, range: CellRange, anchor?: EditorAnchor) {
    closeAbsenceEditor();
    matrixScrollRef.current?.focus({ preventScroll: true });
    const key = cellKey(row.site.id, range.startDate);
    const nextActiveCell = { siteId: row.site.id, date: range.startDate, endDate: range.endDate, key };
    const entries = entriesFromCell(cell);
    skipNextDraftAutosaveRef.current = true;
    selectionAnchorRef.current = anchor ?? selectionAnchorRef.current;
    activeCellRef.current = nextActiveCell;
    activeEditorRangeRef.current = range;
    setActiveCell(nextActiveCell);
    setActiveEditorRange(range);
    setEditorAnchor(null);
    setPersonSearchSeed("");
    setHighlightedPersonIndex(-1);
    setDraftEntries(entries);
    setInitialEntries(entries);
  }

  function addSelectedPersonAndSave(personId: string) {
    const person = people.find((item) => item.id === Number(personId));
    if (!person || !activeCell) {
      return;
    }
    const nextEntries = addDraftEntry(draftEntries, {
      key: `p-${person.id}`,
      label: calendarPersonCode(person),
      person_id: person.id,
    });
    skipNextDraftAutosaveRef.current = true;
    setDraftEntries(nextEntries);
    setPersonSearchSeed("");
    setHighlightedPersonIndex(-1);
    void saveActiveCell({ closeOnSuccess: true }, nextEntries);
  }

  async function createExternalPersonAndSave(displayName: string) {
    if (!activeCell) {
      return;
    }
    try {
      const person = await api.createExternalPerson(displayName);
      setPeople((current) => {
        const nextPeople = upsertPerson(current, person);
        hasLoadedPeopleRef.current = nextPeople.length > 0;
        return nextPeople;
      });
      const nextEntries = addDraftEntry(draftEntries, {
        key: `p-${person.id}`,
        label: calendarPersonCode(person),
        person_id: person.id,
      });
      skipNextDraftAutosaveRef.current = true;
      setDraftEntries(nextEntries);
      setPersonSearchSeed("");
      setHighlightedPersonIndex(-1);
      void saveActiveCell({ closeOnSuccess: true }, nextEntries);
    } catch (requestError) {
      setError(readApiError(requestError, "Externe Person konnte nicht angelegt werden."));
    }
  }

  function applyAssignmentSuggestion(suggestion: AssignmentSuggestion) {
    if (suggestion.kind === "create_external") {
      void createExternalPersonAndSave(suggestion.displayName);
      return;
    }
    addSelectedPersonAndSave(String(suggestion.person.id));
  }
  function openAbsenceCell(date: string, anchor: EditorAnchor) {
    if (!matrixIsEditable) {
      return;
    }
    setAbsenceOverflowDetail(null);
    setOperationalAbsenceDetail(null);
    closeActiveEditor();
    setActiveAbsenceCell({ date, endDate: date });
    setAbsenceEditorAnchor(anchor);
    setSelectedAbsencePersonId("");
    setSelectedAbsenceType("vacation");
  }

  function openOperationalAbsenceDetail(absence: OperationalAbsence, anchor: EditorAnchor) {
    setAbsenceOverflowDetail(null);
    closeActiveEditor();
    closeAbsenceEditor();
    setOperationalAbsenceDetail({ absence, anchor });
  }

  function toggleAbsenceOverflowDetail(date: string, anchor: EditorAnchor) {
    closeActiveEditor();
    closeAbsenceEditor();
    setOperationalAbsenceDetail(null);
    setAbsenceOverflowDetail((current) => (
      current?.date === date ? null : { date, anchor }
    ));
  }

  function closeAbsenceEditor() {
    setActiveAbsenceCell(null);
    setAbsenceEditorAnchor(null);
    setSelectedAbsencePersonId("");
    setSelectedAbsenceType("vacation");
  }

  async function saveAbsenceFromEditor() {
    if (!matrixIsEditable) return;
    if (!activeAbsenceCell || !selectedAbsencePersonId) {
      setError("Bitte eine Person fuer die Fehlzeit auswaehlen.");
      return;
    }
    const [startDate, endDate] = sortDates(activeAbsenceCell.date, activeAbsenceCell.endDate);
    setIsSavingAbsence(true);
    try {
      await api.createAbsence({
        person_id: Number(selectedAbsencePersonId),
        absence_type: selectedAbsenceType,
        start_date: startDate,
        end_date: endDate,
        status: "active",
        note: null,
      });
      setError(null);
      closeAbsenceEditor();
      await Promise.all([refreshAbsencesOnly(), refreshMatrixOnly()]);
      await syncMatrixVersionSilently();
    } catch (requestError) {
      setError(readApiError(requestError, "Fehlzeit konnte nicht gespeichert werden."));
    } finally {
      setIsSavingAbsence(false);
    }
  }

  async function deleteAbsenceDayFromPlanning(absence: Absence, date: string) {
    if (!matrixIsEditable || date < absence.start_date || date > absence.end_date) {
      return;
    }
    try {
      const affectedAbsences = activeAbsencesForPersonOnDay(absences, absence.person_id, date);
      const targetAbsences = affectedAbsences.length > 0 ? affectedAbsences : [absence];
      for (const targetAbsence of targetAbsences) {
        await deleteSingleAbsenceDayFromPlanning(targetAbsence, date);
      }
      setError(null);
      await Promise.all([refreshAbsencesOnly(), refreshMatrixOnly()]);
      await syncMatrixVersionSilently();
    } catch (requestError) {
      setError(readApiError(requestError, "Fehlzeit konnte nicht fuer diesen Tag entfernt werden."));
      await Promise.all([refreshAbsencesOnly(), refreshMatrixOnly()]);
      await syncMatrixVersionSilently();
    }
  }

  async function deleteOperationalAbsenceFromPlanning(absence: OperationalAbsence) {
    if (isMobileView) return;
    const managerName = absence.project_manager.display_name;
    if (!window.confirm(`Abwesenheit von ${managerName} am ${formatOperationalAbsenceDate(absence.date)} löschen?`)) {
      return;
    }
    operationalAbsenceLoadRequestIdRef.current += 1;
    setOperationalAbsences((current) => current.filter((item) => item.id !== absence.id));
    setOperationalAbsenceDetail((current) => current?.absence.id === absence.id ? null : current);
    try {
      await api.deleteOperationalAbsence(absence.id);
      publishOperationalAbsencesUpdated();
      setError(null);
      await syncMatrixVersionSilently();
    } catch (requestError) {
      setError(readApiError(requestError, "Betriebliche Abwesenheit konnte nicht gelöscht werden."));
      try {
        await refreshOperationalAbsencesOnly();
      } catch {
        setOperationalAbsences((current) => (
          current.some((item) => item.id === absence.id)
            ? current
            : [...current, absence]
        ));
      }
    }
  }

  async function deleteSingleAbsenceDayFromPlanning(absence: Absence, date: string) {
    if (absence.start_date === absence.end_date) {
      await api.deleteAbsence(absence.id);
    } else if (date === absence.start_date) {
      await api.updateAbsence(absence.id, { start_date: addIsoDays(date, 1) });
    } else if (date === absence.end_date) {
      await api.updateAbsence(absence.id, { end_date: addIsoDays(date, -1) });
    } else {
      let rightAbsence: Absence | null = null;
      try {
        rightAbsence = await api.createAbsence({
          person_id: absence.person_id,
          absence_type: absence.absence_type,
          start_date: addIsoDays(date, 1),
          end_date: absence.end_date,
          status: absence.status,
          note: absence.note,
        });
        await api.updateAbsence(absence.id, { end_date: addIsoDays(date, -1) });
      } catch (splitError) {
        if (rightAbsence) {
          await api.deleteAbsence(rightAbsence.id).catch(() => undefined);
        }
        throw splitError;
      }
    }
  }

  function closeKeyboardEntry() {
    setEditorAnchor(null);
    setPersonSearchSeed("");
    setHighlightedPersonIndex(-1);
  }

  function closeOrSaveActiveEditor() {
    if (!activeCell) {
      return;
    }
    const hasChanges = !sameEntries(initialEntries, draftEntries);
    if (!hasChanges) {
      closeActiveEditor();
      return;
    }
    void saveActiveCell({ closeOnSuccess: true });
  }

  async function saveActiveCell(options: { closeOnSuccess?: boolean } = {}, entriesForSave = draftEntries) {
    if (!matrixIsEditable || !activeCell) {
      return;
    }
    if (autosaveRef.current) {
      window.clearTimeout(autosaveRef.current);
      autosaveRef.current = null;
    }
    const unchanged = sameEntries(initialEntries, entriesForSave);
    if (unchanged) {
      setSaveStatus((current) => ({ ...current, [activeCell.key]: "idle" }));
      if (options.closeOnSuccess) {
        closeActiveEditor();
      }
      return;
    }
    const entries = entriesForSave.map(toMatrixEntryInput);
    const savedCell = activeCell;
    const collisionPersonIds = uniqueAddedPersonIds(entriesForSave, initialEntries);
    clearTemporaryCellFeedback(activeCell.key);
    setSaveStatus((current) => ({ ...current, [activeCell.key]: "saving" }));
    setCellMessage((current) => ({ ...current, [activeCell.key]: "" }));

    try {
      const response = activeCell.endDate === activeCell.date
        ? await api.patchMatrixCell({
            siteId: activeCell.siteId,
            date: activeCell.date,
            entries,
          })
        : await api.patchMatrixRange({
            siteId: activeCell.siteId,
            startDate: activeCell.date,
            endDate: activeCell.endDate,
            entries,
            initialPersonIds: initialEntries.flatMap((entry) => entry.person_id === undefined ? [] : [entry.person_id]),
          });
      setInitialEntries(entriesForSave);
      setError(null);
      if (response.warnings[0]?.message) {
        showTemporaryCellFeedback(activeCell.key, "");
      } else {
        showTemporaryCellFeedback(activeCell.key, "Gespeichert");
      }
      replaceMatrixCells(activeCell.siteId, response.updated_cells);
      void syncMatrixVersionSilently();
      void showAssignmentCollisionNoticeForPlan({
        endDate: savedCell.endDate,
        personIds: collisionPersonIds,
        startDate: savedCell.date,
        targetSiteId: savedCell.siteId,
      });
      if (options.closeOnSuccess) {
        closeActiveEditor();
      } else {
        activeEditorRangeRef.current = null;
        setActiveEditorRange(null);
        clearSelection();
      }
    } catch (requestError) {
      setSaveStatus((current) => ({ ...current, [activeCell.key]: "error" }));
      const message = readApiError(requestError, "Speichern fehlgeschlagen.");
      setError(message);
      setCellMessage((current) => ({
        ...current,
        [activeCell.key]: CELL_ERROR_MESSAGE,
      }));
    }
  }

  function startCellSelection(row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) {
    if (!matrixIsEditable || event.button !== 0) {
      return;
    }
    event.preventDefault();
    matrixScrollRef.current?.focus({ preventScroll: true });
    if (activeCell) {
      closeActiveEditor();
    }
    const selectionCell = { siteId: row.site.id, date: cell.date, dayIndex: cellIndex };
    selectionAnchorRef.current = anchorFromRect(event.currentTarget.getBoundingClientRect());
    setIsSelecting(true);
    setSelectionStartCell(selectionCell);
    setSelectionEndCell(selectionCell);
  }

  function extendCellSelection(row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) {
    if (!isSelecting || !selectionStartCell || row.site.id !== selectionStartCell.siteId) {
      return;
    }
    selectionAnchorRef.current = anchorFromRect(event.currentTarget.getBoundingClientRect());
    setSelectionEndCell({ siteId: row.site.id, date: cell.date, dayIndex: cellIndex });
  }

  function finishCellSelection(row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) {
    if (event.button !== 0 || !isSelecting || !selectionStartCell || row.site.id !== selectionStartCell.siteId) {
      return;
    }
    event.preventDefault();
    const endCell = { siteId: row.site.id, date: cell.date, dayIndex: cellIndex };
    const range = buildCellRange(selectionStartCell, endCell, matrix?.days ?? []);
    setIsSelecting(false);
    setSelectionEndCell(endCell);
    selectionAnchorRef.current = anchorFromRect(event.currentTarget.getBoundingClientRect());
    const startCell = row.cells[range.startIndex] ?? cell;
    openEditorForRange(row, startCell, range, selectionAnchorRef.current);
  }

  useEffect(() => {
    if (!isSelecting) {
      return;
    }
    function cancelSelection(event: KeyboardEvent) {
      if (event.key === "Escape") {
        clearSelection();
      }
    }
    document.addEventListener("keydown", cancelSelection);
    return () => document.removeEventListener("keydown", cancelSelection);
  }, [clearSelection, isSelecting]);

  useEffect(() => {
    if (!assignmentDrag) {
      return undefined;
    }

    function handlePointerMove(event: PointerEvent) {
      const current = assignmentDragRef.current;
      if (!current) {
        return;
      }
      event.preventDefault();
      const left = event.clientX - current.pointerOffsetX;
      const top = event.clientY - current.pointerOffsetY;
      const target = findMatrixCellAtPoint(left + 4, event.clientY);
      updateAssignmentDrag({
        ...current,
        left,
        top,
        mode: event.shiftKey ? "copy" : "move",
        target,
      });
    }

    function handlePointerUp(event: PointerEvent) {
      const current = assignmentDragRef.current;
      if (!current) {
        return;
      }
      event.preventDefault();
      updateAssignmentDrag(null);
      if (event.type === "pointercancel") return;
      void finishAssignmentDrag({
        ...current,
        mode: event.shiftKey ? "copy" : "move",
        target: findMatrixCellAtPoint(current.left + 4, event.clientY) ?? current.target,
      });
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        updateAssignmentDrag(null);
      }
    }

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerUp);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerUp);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isDraggingAssignment]);

  useEffect(() => {
    if (!assignmentResize) {
      return undefined;
    }

    function handlePointerMove(event: PointerEvent) {
      const current = assignmentResizeRef.current;
      if (!current) {
        return;
      }
      event.preventDefault();
      const target = findMatrixCellAtPoint(event.clientX, current.rowY);
      updateAssignmentResize(resizeStateForTarget(current, target));
    }

    function handlePointerUp(event: PointerEvent) {
      const current = assignmentResizeRef.current;
      if (!current) {
        return;
      }
      event.preventDefault();
      updateAssignmentResize(null);
      if (event.type === "pointercancel") return;
      const target = findMatrixCellAtPoint(event.clientX, current.rowY);
      const finalResize = resizeStateForTarget(current, target);
      void finishAssignmentResize(finalResize);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        updateAssignmentResize(null);
      }
    }

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerUp);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerUp);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isResizingAssignment]);

  function replaceMatrixCells(siteId: number, updatedCells: MatrixCell[]) {
    if (!updatedCells.length) {
      return;
    }
    const cellsByDate = new Map(updatedCells.map((cell) => [cell.date, cell]));
    setMatrix((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        rows: current.rows.map((row) => {
          if (row.site.id !== siteId) {
            return row;
          }
          return {
            ...row,
            cells: row.cells.map((cell) => cellsByDate.get(cell.date) ?? cell),
          };
        }),
      };
    });
  }

  async function replaceMatrixSiteCellsOrRefresh(updatedSiteCells: UpdatedMatrixSiteCells[] | undefined) {
    if (!updatedSiteCells?.length) {
      await refreshMatrixOnly();
      await syncMatrixVersionSilently();
      return;
    }
    updatedSiteCells.forEach((item) => {
      replaceMatrixCells(item.site_id, item.cells);
    });
    await syncMatrixVersionSilently();
  }

  function dismissAssignmentCollisionNotice() {
    setAssignmentCollisionNotice(null);
  }

  function showAssignmentCollisionNotice(notice: AssignmentCollisionNotice) {
    setAssignmentCollisionNotice(notice);
  }

  async function deleteAssignmentCollisionDay(date: string, item: AssignmentCollisionItem) {
    if (!matrixIsEditable) {
      return;
    }
    if (!window.confirm("Vorhandene Planung an diesem Tag wirklich löschen?")) {
      return;
    }
    try {
      const response = await api.deleteAssignmentDay(item.assignmentId, date);
      setError(null);
      await replaceMatrixSiteCellsOrRefresh(response.updated_site_cells);
      setAssignmentCollisionNotice((current) => {
        if (!current) {
          return current;
        }
        const days = current.days
          .map((day) => {
            if (day.date !== date) {
              return day;
            }
            return {
              ...day,
              items: day.items.filter((collisionItem) => !(
                collisionItem.assignmentId === item.assignmentId
                && collisionItem.siteId === item.siteId
              )),
            };
          })
          .filter((day) => day.items.length > 0);
        return days.length ? { days } : null;
      });
    } catch (requestError) {
      setError(readApiError(requestError, "Vorhandene Planung konnte nicht für diesen Tag gelöscht werden."));
    }
  }

  async function showAssignmentCollisionNoticeForPlan(check: AssignmentCollisionCheck) {
    const personIds = Array.from(new Set(check.personIds.filter((personId) => Number.isFinite(personId))));
    if (!personIds.length) {
      return;
    }
    try {
      const days = await buildAssignmentCollisionDays({ ...check, personIds });
      if (days.length) {
        showAssignmentCollisionNotice({ days });
      }
    } catch {
      // Kollisionshinweise duerfen die eigentliche Planung nicht stoeren.
    }
  }

  async function buildAssignmentCollisionDays(check: AssignmentCollisionCheck): Promise<AssignmentCollisionDay[]> {
    const assignmentGroups = await Promise.all(
      check.personIds.map((personId) => api.assignments({
        end: check.endDate,
        personId,
        start: check.startDate,
      })),
    );
    const assignments = assignmentGroups.flat().filter((assignment) => (
      assignment.site_id !== check.targetSiteId
      && assignment.end_date >= check.startDate
      && assignment.start_date <= check.endDate
    ));
    if (!assignments.length) {
      return [];
    }

    const siteLabels = await buildCollisionSiteLabels(assignments.map((assignment) => assignment.site_id));
    const personNames = buildCollisionPersonNames();
    const itemsByDate = new Map<string, AssignmentCollisionItem[]>();
    const seen = new Set<string>();

    assignments.forEach((assignment) => {
      const overlapStart = assignment.start_date > check.startDate ? assignment.start_date : check.startDate;
      const overlapEnd = assignment.end_date < check.endDate ? assignment.end_date : check.endDate;
      for (let date = overlapStart; date <= overlapEnd; date = addIsoDays(date, 1)) {
        const signature = `${date}:${assignment.id}:${assignment.site_id}`;
        if (seen.has(signature)) {
          continue;
        }
        seen.add(signature);
        const item: AssignmentCollisionItem = {
          assignmentId: assignment.id,
          personName: personNames.get(assignment.person_id) ?? "Monteur",
          siteId: assignment.site_id,
          siteLabel: siteLabels.get(assignment.site_id) ?? `Baustelle ${assignment.site_id}`,
        };
        const items = itemsByDate.get(date) ?? [];
        items.push(item);
        itemsByDate.set(date, items);
      }
    });

    return Array.from(itemsByDate.entries())
      .sort(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
      .map(([date, items]) => ({
        date,
        items: items.sort((left, right) => left.siteLabel.localeCompare(right.siteLabel, "de")),
      }));
  }

  async function buildCollisionSiteLabels(siteIds: number[]): Promise<Map<number, string>> {
    const labels = new Map<number, string>();
    matrix?.rows.forEach((row) => {
      labels.set(row.site.id, collisionSiteLabel(row.site.site_number, row.site.name));
    });

    const missingSiteIds = Array.from(new Set(siteIds.filter((siteId) => !labels.has(siteId))));
    if (!missingSiteIds.length) {
      return labels;
    }

    const summaries = await api.siteSummaries({ includeClosed: true }).catch(() => []);
    summaries.forEach((site) => {
      if (missingSiteIds.includes(site.id)) {
        labels.set(site.id, collisionSiteLabel(site.site_number, site.name));
      }
    });
    return labels;
  }

  function buildCollisionPersonNames(): Map<number, string> {
    const names = new Map(people.map((person) => [person.id, person.display_name]));
    matrix?.rows.forEach((row) => {
      row.cells.forEach((cell) => {
        cell.assignments.forEach((assignment) => {
          names.set(assignment.person.id, assignment.person.display_name);
        });
      });
    });
    return names;
  }

  async function deleteAssignmentFromCell(row: MatrixRow, cell: MatrixCell, assignment: MatrixAssignment) {
    if (!matrixIsEditable) {
      return;
    }
    const key = cellKey(row.site.id, cell.date);
    clearTemporaryCellFeedback(key);
    setSaveStatus((current) => ({ ...current, [key]: "saving" }));
    setCellMessage((current) => ({ ...current, [key]: "" }));
    try {
      const response = await api.deleteAssignment(assignment.id);
      setError(null);
      showTemporaryCellFeedback(key, assignment.start_date === assignment.end_date ? "Monteur entfernt" : "Einsatz entfernt");
      await replaceMatrixSiteCellsOrRefresh(response.updated_site_cells);
    } catch (requestError) {
      const message = readApiError(requestError, "Einsatz konnte nicht entfernt werden.");
      setError(message);
      setSaveStatus((current) => ({ ...current, [key]: "error" }));
      setCellMessage((current) => ({ ...current, [key]: CELL_ERROR_MESSAGE }));
    }
  }


  function updateAssignmentDrag(nextDrag: AssignmentDragState | null) {
    assignmentDragRef.current = nextDrag;
    setAssignmentDrag(nextDrag);
  }

  function updateAssignmentResize(nextResize: AssignmentResizeState | null) {
    assignmentResizeRef.current = nextResize;
    setAssignmentResize(nextResize);
  }

  function startAssignmentDrag(
    row: MatrixRow,
    cell: MatrixCell,
    assignment: MatrixAssignment,
    segmentStartDate: string,
    segmentEndDate: string,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) {
    if (!matrixIsEditable || event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (activeCell) {
      closeActiveEditor();
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const nextDrag: AssignmentDragState = {
      assignment,
      sourceSiteId: row.site.id,
      sourceStartDate: segmentStartDate,
      sourceEndDate: segmentEndDate,
      segmentStartDate,
      segmentEndDate,
      durationDays: inclusiveDateDistance(segmentStartDate, segmentEndDate),
      mode: event.shiftKey ? "copy" : "move",
      pointerOffsetX: event.clientX - rect.left,
      pointerOffsetY: event.clientY - rect.top,
      originX: event.clientX,
      originY: event.clientY,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      target: { siteId: row.site.id, date: cell.date, dayIndex: row.cells.findIndex((item) => item.date === cell.date) },
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updateAssignmentDrag(nextDrag);
  }

  function startAssignmentResize(
    row: MatrixRow,
    assignment: MatrixAssignment,
    edge: AssignmentResizeEdge,
    event: ReactPointerEvent<HTMLSpanElement>,
  ) {
    if (!matrixIsEditable || event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (activeCell) {
      closeActiveEditor();
    }
    updateAssignmentDrag(null);
    const chip = event.currentTarget.closest(".person-chip");
    const rect = (chip instanceof HTMLElement ? chip : event.currentTarget).getBoundingClientRect();
    const nextResize: AssignmentResizeState = {
      assignment,
      edge,
      siteId: row.site.id,
      originalStartDate: assignment.start_date,
      originalEndDate: assignment.end_date,
      previewStartDate: assignment.start_date,
      previewEndDate: assignment.end_date,
      rowY: rect.top + rect.height / 2,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    updateAssignmentResize(nextResize);
  }

  async function finishAssignmentDrag(drag: AssignmentDragState) {
    const movedDistance = Math.abs(drag.left + drag.pointerOffsetX - drag.originX)
      + Math.abs(drag.top + drag.pointerOffsetY - drag.originY);
    if (movedDistance < 6 || !drag.target) {
      return;
    }
    const targetStartDate = drag.target.date;
    const targetEndDate = addIsoDays(targetStartDate, drag.durationDays - 1);
    if (
      drag.mode === "move"
      && drag.target.siteId === drag.sourceSiteId
      && targetStartDate === drag.sourceStartDate
      && targetEndDate === drag.sourceEndDate
    ) {
      return;
    }

    const key = cellKey(drag.target.siteId, targetStartDate);
    clearTemporaryCellFeedback(key);
    setSaveStatus((current) => ({ ...current, [key]: "saving" }));
    setCellMessage((current) => ({ ...current, [key]: "" }));
    try {
      let response: Awaited<ReturnType<typeof api.createAssignment>>;
      if (drag.mode === "copy") {
        response = await api.createAssignment({
          site_id: drag.target.siteId,
          person_id: drag.assignment.person.id,
          start_date: targetStartDate,
          end_date: targetEndDate,
          assignment_type: drag.assignment.assignment_type,
          note: drag.assignment.note,
        });
      } else if (isFullAssignmentDrag(drag)) {
        response = await api.updateAssignment(drag.assignment.id, {
          site_id: drag.target.siteId,
          start_date: targetStartDate,
          end_date: targetEndDate,
        });
      } else {
        response = await api.moveAssignmentSegment(drag.assignment.id, {
          segment_start_date: drag.segmentStartDate,
          segment_end_date: drag.segmentEndDate,
          target_site_id: drag.target.siteId,
          target_start_date: targetStartDate,
        });
      }
      setError(null);
      showTemporaryCellFeedback(key, drag.mode === "copy" ? "Einsatz kopiert" : "Einsatz verschoben");
      await replaceMatrixSiteCellsOrRefresh(response.updated_site_cells);
      void showAssignmentCollisionNoticeForPlan({
        endDate: targetEndDate,
        personIds: [drag.assignment.person.id],
        startDate: targetStartDate,
        targetSiteId: drag.target.siteId,
      });
    } catch (requestError) {
      const message = readApiError(requestError, drag.mode === "copy"
        ? "Einsatz konnte nicht kopiert werden."
        : "Einsatz konnte nicht verschoben werden.");
      setError(message);
      setSaveStatus((current) => ({ ...current, [key]: "error" }));
      setCellMessage((current) => ({ ...current, [key]: CELL_ERROR_MESSAGE }));
    }
  }

  async function finishAssignmentResize(resize: AssignmentResizeState) {
    if (resize.previewStartDate === resize.originalStartDate && resize.previewEndDate === resize.originalEndDate) {
      return;
    }
    const key = cellKey(resize.siteId, resize.previewStartDate);
    clearTemporaryCellFeedback(key);
    setSaveStatus((current) => ({ ...current, [key]: "saving" }));
    setCellMessage((current) => ({ ...current, [key]: "" }));
    try {
      const response = await api.updateAssignment(resize.assignment.id, {
        site_id: resize.siteId,
        start_date: resize.previewStartDate,
        end_date: resize.previewEndDate,
      });
      setError(null);
      showTemporaryCellFeedback(key, "Einsatz angepasst");
      await replaceMatrixSiteCellsOrRefresh(response.updated_site_cells);
      void showAssignmentCollisionNoticeForPlan({
        endDate: resize.previewEndDate,
        personIds: [resize.assignment.person.id],
        startDate: resize.previewStartDate,
        targetSiteId: resize.siteId,
      });
    } catch (requestError) {
      setError(readApiError(requestError, "Einsatz konnte nicht angepasst werden."));
      setSaveStatus((current) => ({ ...current, [key]: "error" }));
      setCellMessage((current) => ({ ...current, [key]: CELL_ERROR_MESSAGE }));
    }
  }


  async function clearCellMark(row: MatrixRow, cell: MatrixCell) {
    if (!matrixIsEditable || !cell.mark || cellMarkSavePendingRef.current) {
      return;
    }
    cellMarkSavePendingRef.current = true;
    const key = cellKey(row.site.id, cell.date);
    clearTemporaryCellFeedback(key);
    setSaveStatus((current) => ({ ...current, [key]: "saving" }));
    setCellMessage((current) => ({ ...current, [key]: "" }));
    try {
      const response = await api.patchMatrixCellMark({
        siteId: row.site.id,
        date: cell.date,
        mark: null,
      });
      setError(null);
      showTemporaryCellFeedback(key, "Markierung entfernt");
      replaceMatrixCells(row.site.id, response.updated_cells);
      void syncMatrixVersionSilently();
    } catch (requestError) {
      const message = readApiError(requestError, "Markierung konnte nicht entfernt werden.");
      setError(message);
      setSaveStatus((current) => ({ ...current, [key]: "error" }));
      setCellMessage((current) => ({ ...current, [key]: CELL_ERROR_MESSAGE }));
    } finally {
      cellMarkSavePendingRef.current = false;
    }
  }

  async function cycleCellMark(row: MatrixRow, cell: MatrixCell) {
    if (!matrixIsEditable || cellMarkSavePendingRef.current) {
      return;
    }
    const cells = matrixCellMarkTargets(row, cell, highlightedCellRange);
    const nextMark = nextMatrixCellMark(cells.every((target) => target.mark === "orange") ? "orange" : null);
    const keys = cells.map((target) => cellKey(row.site.id, target.date));
    cellMarkSavePendingRef.current = true;
    keys.forEach(clearTemporaryCellFeedback);
    setSaveStatus((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, "saving" as const])) }));
    setCellMessage((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, ""])) }));
    try {
      const response = await api.patchMatrixCellMark({
        siteId: row.site.id,
        date: cells[0].date,
        endDate: cells[cells.length - 1].date,
        mark: nextMark,
      });
      setError(null);
      keys.forEach((key) => showTemporaryCellFeedback(key, nextMark ? "Markierung gespeichert" : "Markierung entfernt"));
      replaceMatrixCells(row.site.id, response.updated_cells);
      void syncMatrixVersionSilently();
    } catch (requestError) {
      const message = readApiError(requestError, "Markierung konnte nicht gespeichert werden.");
      setError(message);
      setSaveStatus((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, "error" as const])) }));
      setCellMessage((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, CELL_ERROR_MESSAGE])) }));
    } finally {
      cellMarkSavePendingRef.current = false;
    }
  }

  function handleMatrixContextMenu(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".person-chip") || target?.closest(".matrix-cell-editor-popup") || target?.closest(".assignment-autocomplete")) {
      return;
    }
    event.preventDefault();
    if (activeCell) {
      closeOrSaveActiveEditor();
    }
    if (activeAbsenceCell) {
      closeAbsenceEditor();
    }
  }

  function showTemporaryCellFeedback(key: CellKey, message: string) {
    clearTemporaryCellFeedback(key);
    setSaveStatus((current) => ({ ...current, [key]: "saved" }));
    setCellMessage((current) => ({ ...current, [key]: message }));
    cellMessageTimeoutsRef.current[key] = window.setTimeout(() => {
      setCellMessage((current) => {
        if (current[key] !== message) {
          return current;
        }
        const next = { ...current };
        delete next[key];
        return next;
      });
      setSaveStatus((current) => {
        if (current[key] !== "saved") {
          return current;
        }
        const next = { ...current };
        delete next[key];
        return next;
      });
      delete cellMessageTimeoutsRef.current[key];
    }, 3000);
  }

  function clearTemporaryCellFeedback(key: CellKey) {
    const timeoutId = cellMessageTimeoutsRef.current[key];
    if (timeoutId) {
      window.clearTimeout(timeoutId);
      delete cellMessageTimeoutsRef.current[key];
    }
  }

  async function saveSiteInfo(siteId: number) {
    const currentRow = matrix?.rows.find((row) => row.site.id === siteId);
    if (!matrixIsEditable || !currentRow) {
      return;
    }
    const nextInfo = siteInfoDrafts[siteId]?.trim() || null;
    if ((currentRow.site.info ?? null) === nextInfo) {
      return;
    }
    setSavingInfoSiteId(siteId);
    try {
      const updated = await api.updateSite(siteId, { info: nextInfo });
      setError(null);
      updateMatrixSiteInfo(updated.id, updated.info);
      setSiteInfoDrafts((current) => ({ ...current, [updated.id]: updated.info ?? "" }));
      void syncMatrixVersionSilently();
    } catch (requestError) {
      setError(readApiError(requestError, "Info konnte nicht gespeichert werden."));
      setSiteInfoDrafts((current) => ({ ...current, [siteId]: currentRow.site.info ?? "" }));
    } finally {
      setSavingInfoSiteId(null);
    }
  }

  async function saveSiteStatus(siteId: number, status: SiteStatus) {
    const currentRow = matrix?.rows.find((row) => row.site.id === siteId);
    if (!matrixIsEditable || !currentRow || currentRow.site.status === status) {
      return;
    }
    setSavingStatusSiteId(siteId);
    try {
      const updated = await api.updateSite(siteId, { status });
      setError(null);
      updateMatrixSiteStatus(updated.id, updated.status);
      setSiteInfoDrafts((current) => {
        if (isMatrixVisibleSiteStatus(updated.status, isYearView, currentRow.cells.some((cell) => cell.assignments.length > 0))) {
          return current;
        }
        const next = { ...current };
        delete next[updated.id];
        return next;
      });
      void syncMatrixVersionSilently();
    } catch (requestError) {
      setError(readApiError(requestError, "Status konnte nicht gespeichert werden."));
    } finally {
      setSavingStatusSiteId(null);
    }
  }

  function updateMatrixSiteInfo(siteId: number, info: string | null) {
    setMatrix((current) => {
      if (!current) {
        return current;
      }
      return {
        ...current,
        rows: current.rows.map((row) => row.site.id === siteId
          ? { ...row, site: { ...row.site, info } }
          : row),
      };
    });
  }

  function updateMatrixSiteStatus(siteId: number, status: SiteStatus) {
    setMatrix((current) => {
      if (!current) {
        return current;
      }
      const row = current.rows.find((item) => item.site.id === siteId);
      if (!isMatrixVisibleSiteStatus(status, isYearView, row?.cells.some((cell) => cell.assignments.length > 0) ?? false)) {
        return {
          ...current,
          rows: current.rows.filter((row) => row.site.id !== siteId),
        };
      }
      return {
        ...current,
        rows: current.rows.map((row) => row.site.id === siteId
          ? { ...row, site: { ...row.site, status } }
          : row),
      };
    });
  }

  function openSiteCreateDrawer(projectManagerPersonId: number | null) {
    setSiteCreateProjectManagerId(projectManagerPersonId);
    setIsSiteCreateDrawerOpen(true);
  }

  const handleMatrixNotesMutated = useCallback((): void => {
    void syncMatrixVersionSilently();
  }, [syncMatrixVersionSilently]);

  const matrixNoteInteractionContext = useMemo<MatrixNoteInteractionContext>(() => ({
    cacheRef: matrixNotePreviewCacheRef,
    currentUserId: user?.id ?? null,
    onModalOpenChange: handleMatrixNotesModalOpenChange,
    onMutationCommitted: handleMatrixNotesMutated,
    people,
    requestsRef: matrixNotePreviewRequestsRef,
    today,
    userIdRef: matrixNotePreviewUserIdRef,
  }), [
    handleMatrixNotesModalOpenChange,
    handleMatrixNotesMutated,
    people,
    today,
    user?.id,
  ]);

  const projectManagerOptions = useMemo(() => {
    if (!matrix) {
      return [];
    }
    return projectManagerOptionsFromPeople(matrix.project_managers);
  }, [matrix]);

  // Restore the date position when changing the server-side PM scope for a search.
  useLayoutEffect(() => {
    const element = matrixScrollRef.current;
    if (!element || !matrix || isLoading) return;
    if (searchScrollRestoreRef.current) {
      element.scrollLeft = searchScrollRestoreRef.current.left;
      element.scrollTop = searchScrollRestoreRef.current.top;
      searchScrollRestoreRef.current = null;
    }
  }, [matrix, isLoading]);

  const searchIsBlocked = hasPendingMatrixSave || Boolean(activeCell && !sameEntries(initialEntries, draftEntries))
    || Boolean(activeAbsenceCell || assignmentDrag || assignmentResize || isSelecting)
    || savingInfoSiteId !== null || savingStatusSiteId !== null;

  function updateMatrixSearch(value: string) {
    if (searchIsBlocked) return;
    closeActiveEditor();
    const nextFilter = value.trim() ? "all" : projectManagerFilter;
    if (nextFilter !== dataProjectManagerFilter) {
      const scroll = matrixScrollRef.current;
      if (scroll) searchScrollRestoreRef.current = { left: scroll.scrollLeft, top: scroll.scrollTop };
      clearScheduledMatrixRangeScroll();
      invalidateMatrixDataContext();
      setIsLoading(true);
    }
    setMatrixSearch(value);
  }

  const visibleRowGroups = useMemo(() => {
    if (!matrix) {
      return [];
    }
    const rows = isCurrentPlanningOnly ? currentlyPlannedRows(matrix) : matrix.rows;
    if (isMatrixSearchActive) {
      // Search the loaded range, not the viewport: scrolling must not change the site list.
      const matches = searchMatrixRows(rows, matrixSearch, people, {
        start: matrix.start_date,
        end: matrix.end_date,
      }).slice().sort(compareMatrixRowsByNumber);
      return matches.length ? [{ key: "search", label: "", rows: matches, showHeading: true }] : [];
    }
    return groupMatrixRows(rows, projectManagerFilter);
  }, [matrix, projectManagerFilter, isCurrentPlanningOnly, isMatrixSearchActive, matrixSearch, people]);

  useEffect(() => {
    if (!navigationTarget || isLoading || navigatedSiteRef.current === location.key) return;
    const container = matrixScrollRef.current;
    const row = container?.querySelector<HTMLElement>(`tr[data-matrix-row-site-id="${navigationTarget.siteId}"]`);
    if (!container || !row) return;
    const frame = window.requestAnimationFrame(() => {
      const headerHeight = container.querySelector("thead")?.getBoundingClientRect().height ?? 0;
      const absenceHeight = container.querySelector(".matrix-absence-row")?.getBoundingClientRect().height ?? 0;
      const absenceGap = absenceHeight ? parseFloat(window.getComputedStyle(container).getPropertyValue("--matrix-absence-separator-height")) || 0 : 0;
      container.scrollTop = matrixSiteScrollTop(container.scrollTop, row.getBoundingClientRect().top,
        container.getBoundingClientRect().top, headerHeight + absenceHeight + absenceGap);
      navigatedSiteRef.current = location.key;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isLoading, location.key, navigationTarget, visibleRowGroups]);

  const mobileAbsences = useMemo(() => {
    const byDate = new Map<string, MobileAbsence[]>();
    if (isMobileView && matrix) {
      const days = buildAbsencePlanningItemsByDate(absences, operationalAbsences, matrix.days, peopleById);
      days.forEach((items, date) => {
        byDate.set(date, items.map((item): MobileAbsence => item.kind === "classic"
          ? { personId: item.absence.person_id, name: item.personLabel, type: item.absence.absence_type }
          : {
            personId: item.operationalAbsence.project_manager_id, name: item.personLabel, type: "operational",
            time: item.operationalAbsence.start_time ? formatOperationalAbsenceTimeRange(item.operationalAbsence) : undefined,
          }));
      });
    }
    return byDate;
  }, [absences, isMobileView, matrix, operationalAbsences, peopleById]);

  if (isMobileView) {
    return (
      <MobilePlanMatrix
        key={location.key}
        initialSiteId={navigationTarget?.siteId}
        matrix={matrix}
        people={peopleById}
        absences={mobileAbsences}
        day={mobileDay}
        onDayChange={setMobileDay}
        manager={projectManagerFilter}
        onManagerChange={selectProjectManagerFilter}
        loading={isLoading}
        error={error}
        onRetry={loadMatrix}
      />
    );
  }

  return (
    <section className={["matrix-page", isCompactView ? "is-compact" : "", isYearView ? "is-year-view" : "", isCurrentPlanningOnly ? "is-current-planning" : ""].filter(Boolean).join(" ")}>
      <div className="matrix-toolbar">
        <div>
          <p className="eyebrow">Planung</p>
          <h1>Baustellenkalender</h1>
        </div>
        <div className="matrix-actions">
          <div className="matrix-search" role="search">
            <Search aria-hidden="true" size={15} />
            <input
              aria-label="Monteur oder Baustelle suchen"
              placeholder="Monteur / Baustelle suchen …"
              title="Projektleiterübergreifend suchen. Monteure: alle Einplanungen im gesamten geladenen Zeitraum."
              type="search"
              value={matrixSearch}
              disabled={searchIsBlocked}
              onChange={(event) => updateMatrixSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") { event.preventDefault(); updateMatrixSearch(""); }
              }}
            />
            {matrixSearch && <button aria-label="Suche leeren" disabled={searchIsBlocked} type="button" onClick={() => updateMatrixSearch("")}><X aria-hidden="true" size={14} /></button>}
          </div>
          {projectManagerOptions.length > 0 && (
            <div className="matrix-pm-filter" aria-label="Projektleiter filtern" title={isMatrixSearchActive ? "Die Suche berücksichtigt alle Projektleiter." : undefined}>
              <button
                className={dataProjectManagerFilter === "all" ? "is-active" : ""}
                disabled={isMatrixSearchActive}
                type="button"
                onClick={() => selectProjectManagerFilter("all")}
              >
                Alle
              </button>
              {projectManagerOptions.map((manager) => (
                <button
                  className={dataProjectManagerFilter === String(manager.id) ? "is-active" : ""}
                  disabled={isMatrixSearchActive}
                  key={manager.id}
                  type="button"
                  onClick={() => selectProjectManagerFilter(String(manager.id))}
                >
                  {projectManagerFilterLabel(manager)}
                </button>
              ))}
            </div>
          )}
          <label className="switch-control matrix-compact-toggle">
            <input
              checked={isCompactView}
              type="checkbox"
              onChange={(event) => updateCompactView(event.target.checked)}
            />
            <span>Kompakte Ansicht</span>
          </label>
          <label className="switch-control matrix-year-toggle">
            <input
              checked={isYearView}
              type="checkbox"
              onChange={(event) => updateYearView(event.target.checked)}
            />
            <span>Jahresansicht</span>
          </label>
          <button
            className="icon-button secondary matrix-current-planning-toggle"
            aria-pressed={isCurrentPlanningOnly}
            disabled={!matrix?.current_planning_start || hasPendingMatrixSave || Boolean(activeCell && !sameEntries(initialEntries, draftEntries)) || Boolean(activeAbsenceCell || assignmentDrag || assignmentResize)}
            title="Nur Baustellen mit Mitarbeiter- oder Externen-Einsätzen in dieser und der nächsten Kalenderwoche anzeigen"
            type="button"
            onClick={() => {
              closeActiveEditor();
              setIsCurrentPlanningOnly((current) => !current);
            }}
          >
            <span>Aktuelle Planung</span>
          </button>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {isLoading && <div className="matrix-state">Matrix wird geladen...</div>}
      {!isLoading && matrix && (
        <>
          {isMatrixSearchActive && visibleRowGroups.length === 0 && (
            <p className="matrix-current-planning-empty" role="status">
              Keine passenden Baustellen oder Monteur-Einplanungen im geladenen Zeitraum{isCurrentPlanningOnly ? " mit aktueller Planung" : ""}.
            </p>
          )}
          {!isMatrixSearchActive && isCurrentPlanningOnly && visibleRowGroups.length === 0 && (
            <p className="matrix-current-planning-empty" role="status">
              Keine Baustellen mit Planung in dieser oder der nächsten Kalenderwoche für die gewählte Projektleiter-Auswahl.
            </p>
          )}
          <MatrixTable
            showAbsences={!isCurrentPlanningOnly}
            absences={absences}
            absenceOverflowDetail={absenceOverflowDetail}
            operationalAbsences={operationalAbsences}
            canCreateSites={matrixIsEditable && !isCurrentPlanningOnly && !isMatrixSearchActive}
            cellMessage={cellMessage}
            dayColumnWidth={dayColumnWidth}
            isCompactView={isCompactView}
            isMobileView={isMobileView}
            isEditable={matrixIsEditable}
            assignmentDragTarget={assignmentDrag?.target ?? null}
            assignmentResize={assignmentResize}
            assignmentResizeRange={assignmentResizeRange}
            matrix={matrix}
            matrixScrollRef={matrixScrollRef}
            noteInteractionContext={matrixNoteInteractionContext}
            peopleById={peopleById}
            onDeleteAbsence={deleteAbsenceDayFromPlanning}
            onDeleteOperationalAbsence={(absence) => void deleteOperationalAbsenceFromPlanning(absence)}
            onCloseAbsenceOverflow={() => setAbsenceOverflowDetail(null)}
            onOpenOperationalAbsence={openOperationalAbsenceDetail}
            onToggleAbsenceOverflow={toggleAbsenceOverflowDetail}
            onDeleteAssignment={deleteAssignmentFromCell}
            onStartAssignmentDrag={startAssignmentDrag}
            onStartAssignmentResize={startAssignmentResize}
            onClearCellMark={clearCellMark}
            onCreateSiteForGroup={openSiteCreateDrawer}
            onCycleCellMark={cycleCellMark}
            onMatrixKeyDown={handleMatrixKeyboard}
            onMatrixContextMenu={handleMatrixContextMenu}
            onMatrixFirstInteraction={handleMatrixFirstInteraction}
            onInfoChange={(siteId, value) => setSiteInfoDrafts((current) => ({ ...current, [siteId]: value }))}
            onInfoSave={(siteId) => void saveSiteInfo(siteId)}
            onStatusChange={(siteId, status) => void saveSiteStatus(siteId, status)}
            highlightedCellRange={highlightedCellRange}
            onCellMouseDown={startCellSelection}
            onCellMouseEnter={extendCellSelection}
            onCellMouseUp={finishCellSelection}
            onOpenAbsenceCell={openAbsenceCell}
            saveStatus={saveStatus}
            savingInfoSiteId={savingInfoSiteId}
            savingStatusSiteId={savingStatusSiteId}
            siteInfoDrafts={siteInfoDrafts}
            today={today}
            typingPreview={typingPreview}
            visibleRowGroups={visibleRowGroups}
          />

          <SiteCreateDrawer
            canEdit={matrixIsEditable}
            initialProjectManagerPersonId={siteCreateProjectManagerId}
            isOpen={isSiteCreateDrawerOpen}
            onClose={() => setIsSiteCreateDrawerOpen(false)}
            onCreated={() => {
              setError(null);
              void refreshMatrixOnly();
            }}
          />

          {editorAnchor && assignmentSuggestions.length > 0 && (
            <AssignmentAutocompleteDropdown
              anchor={editorAnchor}
              highlightedIndex={highlightedPersonIndex}
              items={assignmentSuggestions}
              onClose={closeKeyboardEntry}
              onHighlight={setHighlightedPersonIndex}
              onSelect={applyAssignmentSuggestion}
            />
          )}

          {activeAbsenceCell && absenceEditorAnchor && (
            <AbsenceCellEditorPopup
              activeCell={activeAbsenceCell}
              anchor={absenceEditorAnchor}
              absenceType={selectedAbsenceType}
              isSaving={isSavingAbsence}
              onAbsenceTypeChange={setSelectedAbsenceType}
              onClose={closeAbsenceEditor}
              onEndDateChange={(endDate) => setActiveAbsenceCell({ ...activeAbsenceCell, endDate })}
              onSave={() => void saveAbsenceFromEditor()}
              onSelectedPersonChange={setSelectedAbsencePersonId}
              people={people}
              selectedPersonId={selectedAbsencePersonId}
            />
          )}

          {operationalAbsenceDetail && (
            <OperationalAbsenceDetailPopup
              absence={operationalAbsenceDetail.absence}
              anchor={operationalAbsenceDetail.anchor}
              onClose={() => setOperationalAbsenceDetail(null)}
            />
          )}

          {assignmentDrag && typeof document !== "undefined" && createPortal(
            <div
              className={`assignment-drag-ghost ${assignmentDrag.mode === "copy" ? "is-copy" : "is-move"}`}
              style={{
                height: assignmentDrag.height,
                left: assignmentDrag.left,
                top: assignmentDrag.top,
                width: assignmentDrag.width,
              }}
            >
              <span className="person-chip-label">{calendarPersonCode(assignmentDrag.assignment.person)}</span>
            </div>,
            document.body,
          )}

          {!isMobileView && assignmentCollisionNotice && (
            <AssignmentCollisionNoticePopup
              notice={assignmentCollisionNotice}
              onDeleteCollisionDay={deleteAssignmentCollisionDay}
              onClose={dismissAssignmentCollisionNotice}
            />
          )}
        </>
      )}
    </section>
  );
}

function MatrixNoteBadge({
  interactionContext,
  readOnly,
  site,
}: {
  interactionContext: MatrixNoteInteractionContext;
  readOnly: boolean;
  site: MatrixRow["site"];
}) {
  const [openNoteCount, setOpenNoteCount] = useState(site.open_note_count);
  const [preview, setPreview] = useState<MatrixNotePreviewState | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const hoverOpenTimeoutRef = useRef<number | null>(null);
  const hoverCloseTimeoutRef = useRef<number | null>(null);
  const hoverGenerationRef = useRef(0);
  const previewOpenRef = useRef(false);
  const modalOpenRef = useRef(false);
  const modalOpenChangeRef = useRef(interactionContext.onModalOpenChange);

  useEffect(() => {
    modalOpenChangeRef.current = interactionContext.onModalOpenChange;
  }, [interactionContext.onModalOpenChange]);

  useLayoutEffect(() => {
    setOpenNoteCount(site.open_note_count);
    const cached = interactionContext.cacheRef.current.get(site.id);
    if (cached && cached.notes.filter((note) => !note.completed).length !== site.open_note_count) {
      interactionContext.cacheRef.current.delete(site.id);
    }
  }, [interactionContext.cacheRef, site.id, site.open_note_count]);

  const clearHoverOpenTimer = useCallback((): void => {
    if (hoverOpenTimeoutRef.current !== null) {
      window.clearTimeout(hoverOpenTimeoutRef.current);
      hoverOpenTimeoutRef.current = null;
    }
  }, []);

  const cancelPreviewClose = useCallback((): void => {
    if (hoverCloseTimeoutRef.current !== null) {
      window.clearTimeout(hoverCloseTimeoutRef.current);
      hoverCloseTimeoutRef.current = null;
    }
  }, []);

  const closePreviewNow = useCallback((): void => {
    clearHoverOpenTimer();
    cancelPreviewClose();
    hoverGenerationRef.current += 1;
    previewOpenRef.current = false;
    setPreview(null);
  }, [cancelPreviewClose, clearHoverOpenTimer]);

  const schedulePreviewClose = useCallback((): void => {
    clearHoverOpenTimer();
    if (!previewOpenRef.current) {
      hoverGenerationRef.current += 1;
      return;
    }
    cancelPreviewClose();
    hoverCloseTimeoutRef.current = window.setTimeout(() => {
      hoverCloseTimeoutRef.current = null;
      hoverGenerationRef.current += 1;
      previewOpenRef.current = false;
      setPreview(null);
    }, MATRIX_NOTE_HOVER_CLOSE_DELAY_MS);
  }, [cancelPreviewClose, clearHoverOpenTimer]);

  const loadNotes = useCallback((): Promise<DashboardNote[]> => (
    loadMatrixSiteNotesCached(site.id, interactionContext)
  ), [interactionContext, site.id]);

  const schedulePreviewOpen = useCallback((anchorElement: HTMLElement): void => {
    cancelPreviewClose();
    if (previewOpenRef.current) {
      return;
    }
    clearHoverOpenTimer();
    const generation = ++hoverGenerationRef.current;
    hoverOpenTimeoutRef.current = window.setTimeout(() => {
      hoverOpenTimeoutRef.current = null;
      if (hoverGenerationRef.current !== generation || !anchorElement.isConnected) {
        return;
      }
      const bounds = anchorElement.getBoundingClientRect();
      const anchor: MatrixNotePreviewAnchor = {
        bottom: bounds.bottom,
        height: bounds.height,
        left: bounds.left,
        right: bounds.right,
        top: bounds.top,
        width: bounds.width,
      };
      const cached = readFreshMatrixSiteNoteCache(site.id, interactionContext.cacheRef);
      previewOpenRef.current = true;
      setPreview({
        anchor,
        notes: cached ?? [],
        site,
        status: cached ? "ready" : "loading",
      });
      if (cached) {
        return;
      }
      void loadNotes()
        .then((notes) => {
          if (hoverGenerationRef.current === generation && previewOpenRef.current) {
            setPreview({ anchor, notes, site, status: "ready" });
          }
        })
        .catch(() => {
          if (hoverGenerationRef.current === generation && previewOpenRef.current) {
            setPreview({ anchor, notes: [], site, status: "error" });
          }
        });
    }, MATRIX_NOTE_HOVER_OPEN_DELAY_MS);
  }, [cancelPreviewClose, clearHoverOpenTimer, interactionContext.cacheRef, loadNotes, site]);

  const openModal = useCallback((): void => {
    closePreviewNow();
    modalOpenRef.current = true;
    setIsModalOpen(true);
    modalOpenChangeRef.current(site.id, true);
  }, [closePreviewNow, site.id]);

  const closeModal = useCallback((): void => {
    modalOpenRef.current = false;
    setIsModalOpen(false);
    modalOpenChangeRef.current(site.id, false);
  }, [site.id]);

  const handleNotesChange = useCallback((siteId: number, notes: DashboardNote[]): void => {
    writeMatrixSiteNoteCache(siteId, notes, interactionContext.cacheRef);
    if (previewOpenRef.current) {
      setPreview((current) => current ? { ...current, notes, status: "ready" } : current);
    }
  }, [interactionContext.cacheRef]);

  const handleOpenCountChange = useCallback((_siteId: number, count: number): void => {
    setOpenNoteCount(count);
  }, []);

  useEffect(() => () => {
    clearHoverOpenTimer();
    cancelPreviewClose();
    hoverGenerationRef.current += 1;
    if (modalOpenRef.current) {
      modalOpenChangeRef.current(site.id, false);
    }
  }, [cancelPreviewClose, clearHoverOpenTimer, site.id]);

  return (
    <>
      {openNoteCount > 0 ? (
        <button
          aria-label={formatMatrixOpenNoteBadgeLabel(site.name, openNoteCount)}
          className="matrix-open-note-badge"
          type="button"
          onBlur={schedulePreviewClose}
          onClick={(event) => {
            event.stopPropagation();
            openModal();
          }}
          onFocus={(event) => schedulePreviewOpen(event.currentTarget)}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") schedulePreviewOpen(event.currentTarget);
          }}
          onPointerLeave={schedulePreviewClose}
        >
          {formatMatrixOpenNoteBadgeCount(openNoteCount)}
        </button>
      ) : null}

      {preview ? (
        <MatrixNoteHoverPreview
          preview={preview}
          today={interactionContext.today}
          onPointerEnter={cancelPreviewClose}
          onPointerLeave={schedulePreviewClose}
        />
      ) : null}

      {isModalOpen ? (
        <MatrixSiteNotesModal
          currentUserId={interactionContext.currentUserId}
          readOnly={readOnly}
          loadNotes={loadNotes}
          people={interactionContext.people}
          site={site}
          today={interactionContext.today}
          onClose={closeModal}
          onMutationCommitted={interactionContext.onMutationCommitted}
          onNotesChange={handleNotesChange}
          onOpenCountChange={handleOpenCountChange}
        />
      ) : null}
    </>
  );
}

function MatrixNoteHoverPreview({
  preview,
  today,
  onPointerEnter,
  onPointerLeave,
}: {
  preview: MatrixNotePreviewState;
  today: string;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}) {
  if (typeof document === "undefined") {
    return null;
  }
  const visibleNotes = sortMatrixSiteNotes(
    preview.notes.filter((note) => !note.completed),
    "open",
  );
  return createPortal(
    <section
      aria-label={`Offene Notizen für ${formatMatrixNoteSiteLabel(preview.site)}`}
      aria-live="polite"
      className="matrix-note-hover-preview"
      role="tooltip"
      style={matrixNoteHoverPreviewStyle(preview.anchor)}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <p className="matrix-note-hover-preview-title">
        {formatMatrixNoteSiteLabel(preview.site)}
      </p>
      {preview.status === "loading" ? (
        <p className="matrix-note-hover-preview-state">Notizen werden geladen...</p>
      ) : preview.status === "error" ? (
        <p className="matrix-note-hover-preview-state">Vorschau konnte nicht geladen werden.</p>
      ) : visibleNotes.length === 0 ? (
        <p className="matrix-note-hover-preview-state">Keine offenen Notizen.</p>
      ) : (
        <div className="matrix-note-hover-preview-list">
          {visibleNotes.map((note) => (
            <article className="matrix-note-hover-preview-item" key={note.id}>
              <strong title={note.text}>{note.text}</strong>
              <span>{formatMatrixNotePreviewDueLabel(note, today)}</span>
            </article>
          ))}
        </div>
      )}
    </section>,
    document.body,
  );
}

type MatrixSiteNotesModalProps = {
  currentUserId: number | null;
  readOnly: boolean;
  loadNotes: () => Promise<DashboardNote[]>;
  people: Person[];
  site: MatrixRow["site"];
  today: string;
  onClose: () => void;
  onMutationCommitted: () => void;
  onNotesChange: (siteId: number, notes: DashboardNote[]) => void;
  onOpenCountChange: (siteId: number, count: number) => void;
};

function MatrixSiteNotesModal({
  currentUserId,
  readOnly,
  loadNotes,
  people,
  site,
  today,
  onClose,
  onMutationCommitted,
  onNotesChange,
  onOpenCountChange,
}: MatrixSiteNotesModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const [notes, setNotes] = useState<DashboardNote[]>([]);
  const [mode, setMode] = useState<MatrixNoteMode>("open");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [draft, setDraft] = useState<MatrixNoteDraft>(EMPTY_MATRIX_NOTE_DRAFT);
  const [isSaving, setIsSaving] = useState(false);
  const [busyNoteId, setBusyNoteId] = useState<number | null>(null);
  const [shareUsers, setShareUsers] = useState<DashboardNoteUser[]>([]);
  const [shareUsersLoading, setShareUsersLoading] = useState(true);
  const [shareUsersLoaded, setShareUsersLoaded] = useState(false);
  const [shareUsersError, setShareUsersError] = useState<string | null>(null);
  const shareUsersRequestRef = useRef<Promise<DashboardNoteUser[]> | null>(null);
  const openCount = notes.filter((note) => !note.completed).length;
  const completedCount = notes.filter((note) => note.completed).length;
  const visibleNotes = useMemo(() => sortMatrixSiteNotes(
    notes.filter((note) => mode === "open" ? !note.completed : note.completed),
    mode,
  ), [mode, notes]);
  const editingNote = editingNoteId === null
    ? null
    : notes.find((note) => note.id === editingNoteId) ?? null;
  const canManageShare = editingNote === null || editingNote.created_by_user_id === currentUserId;
  const titleId = `matrix-site-notes-title-${site.id}`;
  const employeeLabelId = `matrix-site-notes-employee-${site.id}`;
  const shareUserLabelId = `matrix-site-notes-share-user-${site.id}`;

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError(null);
    void loadNotes()
      .then((loadedNotes) => {
        if (active) {
          setNotes(loadedNotes);
          onNotesChange(site.id, loadedNotes);
          onOpenCountChange(site.id, loadedNotes.filter((note) => !note.completed).length);
        }
      })
      .catch(() => {
        if (active) {
          setError("Notizen konnten nicht geladen werden.");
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
  }, [loadNotes, onNotesChange, onOpenCountChange, site.id]);

  useEffect(() => {
    if (!isFormOpen || shareUsersLoaded) {
      return undefined;
    }
    let active = true;
    setShareUsersLoading(true);
    setShareUsersError(null);
    const request = shareUsersRequestRef.current ?? api.dashboardNoteShareUserOptions();
    shareUsersRequestRef.current = request;
    void request
      .then((loadedUsers) => {
        if (active) {
          setShareUsers(loadedUsers);
          setShareUsersLoaded(true);
        }
      })
      .catch(() => {
        if (active) {
          setShareUsers([]);
          setShareUsersError("Büronutzer konnten nicht geladen werden.");
        }
      })
      .finally(() => {
        if (shareUsersRequestRef.current === request) {
          shareUsersRequestRef.current = null;
        }
        if (active) {
          setShareUsersLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [isFormOpen, shareUsersLoaded]);

  useEffect(() => {
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
    };
  }, [onClose]);

  function applyNotes(nextNotes: DashboardNote[]): void {
    setNotes(nextNotes);
    onNotesChange(site.id, nextNotes);
    onOpenCountChange(site.id, nextNotes.filter((note) => !note.completed).length);
  }

  function openCreateForm(): void {
    setMode("open");
    setDraft(EMPTY_MATRIX_NOTE_DRAFT);
    setEditingNoteId(null);
    setIsFormOpen(true);
    setError(null);
  }

  function openEditForm(note: DashboardNote): void {
    setDraft({
      text: note.text,
      dueDate: note.due_date ?? "",
      employeeId: note.employee_id === null ? "" : String(note.employee_id),
      sharedWithUserId: note.shared_with_user_id === null ? "" : String(note.shared_with_user_id),
    });
    setEditingNoteId(note.id);
    setIsFormOpen(true);
    setError(null);
  }

  function closeForm(): void {
    setDraft(EMPTY_MATRIX_NOTE_DRAFT);
    setEditingNoteId(null);
    setIsFormOpen(false);
    setError(null);
  }

  async function saveNote(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    const payload: DashboardNotePayload = {
      text: draft.text.trim(),
      due_date: draft.dueDate || null,
      site_id: site.id,
      employee_id: draft.employeeId ? Number(draft.employeeId) : null,
    };
    if (canManageShare) {
      payload.shared_with_user_id = draft.sharedWithUserId
        ? Number(draft.sharedWithUserId)
        : null;
    }
    if (!payload.text) {
      setError("Bitte einen Notiztext eingeben.");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const savedNote = editingNoteId === null
        ? await api.createDashboardNote(payload)
        : await api.updateDashboardNote(editingNoteId, payload);
      applyNotes(upsertMatrixSiteNote(notes, savedNote));
      onMutationCommitted();
      closeForm();
    } catch (requestError) {
      setError(readApiError(requestError, "Notiz konnte nicht gespeichert werden."));
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleNoteCompleted(note: DashboardNote): Promise<void> {
    if (busyNoteId !== null) {
      return;
    }
    setBusyNoteId(note.id);
    setError(null);
    try {
      const updatedNote = await api.updateDashboardNote(note.id, { completed: !note.completed });
      applyNotes(upsertMatrixSiteNote(notes, updatedNote));
      onMutationCommitted();
      if (editingNoteId === note.id) {
        closeForm();
      }
    } catch (requestError) {
      setError(readApiError(requestError, "Notiz konnte nicht aktualisiert werden."));
    } finally {
      setBusyNoteId(null);
    }
  }

  async function deleteNote(note: DashboardNote): Promise<void> {
    if (busyNoteId !== null) {
      return;
    }
    const previousNotes = notes;
    setBusyNoteId(note.id);
    setError(null);
    applyNotes(notes.filter((entry) => entry.id !== note.id));
    try {
      await api.deleteDashboardNote(note.id);
      onMutationCommitted();
      if (editingNoteId === note.id) {
        closeForm();
      }
    } catch (requestError) {
      applyNotes(previousNotes);
      setError(readApiError(requestError, "Notiz konnte nicht gelöscht werden."));
    } finally {
      setBusyNoteId(null);
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="matrix-notes-modal-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        aria-labelledby={titleId}
        aria-modal="true"
        className="matrix-notes-modal"
        role="dialog"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="matrix-notes-modal-header">
          <div>
            <h2 id={titleId}>Notizen</h2>
            <p>{formatMatrixNoteSiteLabel(site)}</p>
          </div>
          <button
            aria-label="Notizen schließen"
            ref={closeButtonRef}
            title="Schließen"
            type="button"
            onClick={onClose}
          >
            <X aria-hidden="true" size={17} />
          </button>
        </header>

        <div className="matrix-notes-modal-body">
          <div className="matrix-notes-modal-toolbar">
            <div className="dashboard-note-tabs" role="tablist" aria-label="Notizansicht">
              <button
                aria-selected={mode === "open"}
                className={mode === "open" ? "is-active" : ""}
                role="tab"
                type="button"
                onClick={() => setMode("open")}
              >
                Noch offen <span>{openCount}</span>
              </button>
              <button
                aria-selected={mode === "completed"}
                className={mode === "completed" ? "is-active" : ""}
                role="tab"
                type="button"
                onClick={() => setMode("completed")}
              >
                Erledigt <span>{completedCount}</span>
              </button>
            </div>
            {!readOnly && (
              <button
                className="dashboard-note-add-button"
                disabled={isFormOpen}
                type="button"
                onClick={openCreateForm}
              >
                <Plus aria-hidden="true" size={14} />
                Notiz hinzufügen
              </button>
            )}
          </div>

          {error ? <p className="dashboard-note-error">{error}</p> : null}

          {!readOnly && isFormOpen ? (
            <form className="dashboard-note-form matrix-notes-form" onSubmit={(event) => void saveNote(event)}>
              <label className="dashboard-note-field dashboard-note-field-wide">
                <span>Text</span>
                <textarea
                  autoFocus
                  required
                  rows={3}
                  value={draft.text}
                  onChange={(event) => setDraft((current) => ({ ...current, text: event.target.value }))}
                />
              </label>
              <div className="matrix-notes-form-grid">
                <label className="dashboard-note-field">
                  <span>Fällig am</span>
                  <input
                    type="date"
                    value={draft.dueDate}
                    onChange={(event) => setDraft((current) => ({ ...current, dueDate: event.target.value }))}
                  />
                </label>
                <div className="dashboard-note-field">
                  <span id={employeeLabelId}>Monteur</span>
                  <DashboardNoteEmployeeSelect
                    error={null}
                    historicalEmployee={editingNote?.employee ?? null}
                    labelId={employeeLabelId}
                    loading={false}
                    people={people}
                    value={draft.employeeId}
                    onChange={(value) => setDraft((current) => ({ ...current, employeeId: value }))}
                  />
                </div>
              </div>
              <div className="dashboard-note-field dashboard-note-share-field">
                <span id={shareUserLabelId}>Büro anpingen</span>
                <DashboardNoteShareUserSelect
                  disabled={!canManageShare}
                  error={shareUsersError}
                  historicalUser={editingNote?.shared_with ?? null}
                  labelId={shareUserLabelId}
                  loading={shareUsersLoading}
                  users={shareUsers}
                  value={draft.sharedWithUserId}
                  onChange={(value) => setDraft((current) => ({
                    ...current,
                    sharedWithUserId: value,
                  }))}
                />
                {!canManageShare ? (
                  <small className="dashboard-note-field-status">
                    Nur der Ersteller kann die Bürofreigabe ändern.
                  </small>
                ) : null}
              </div>
              <p className="matrix-notes-fixed-site">Baustelle: <strong>{formatMatrixNoteSiteLabel(site)}</strong></p>
              <div className="dashboard-note-form-actions">
                <button className="dashboard-note-form-button" type="button" onClick={closeForm}>
                  <X aria-hidden="true" size={14} />
                  Abbrechen
                </button>
                <button className="dashboard-note-form-button is-primary" disabled={isSaving} type="submit">
                  {isSaving ? "Speichert..." : editingNoteId === null ? "Anlegen" : "Speichern"}
                </button>
              </div>
            </form>
          ) : null}

          <div className="matrix-notes-list-region">
            {isLoading ? (
              <p className="matrix-notes-empty">Notizen werden geladen...</p>
            ) : visibleNotes.length > 0 ? (
              <div className="dashboard-note-list matrix-notes-list">
                {visibleNotes.map((note) => (
                  <MatrixSiteNoteRow
                    busy={busyNoteId === note.id}
                    canDelete={!readOnly && note.created_by_user_id === currentUserId}
                    canEdit={!readOnly && (note.created_by_user_id === currentUserId || note.shared_with_user_id === currentUserId)}
                    key={note.id}
                    note={note}
                    today={today}
                    onDelete={() => void deleteNote(note)}
                    onEdit={() => openEditForm(note)}
                    onToggle={() => void toggleNoteCompleted(note)}
                  />
                ))}
              </div>
            ) : (
              <p className="matrix-notes-empty">
                {mode === "open" ? "Keine offenen Notizen." : "Keine erledigten Notizen."}
              </p>
            )}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}

function MatrixSiteNoteRow({
  note,
  busy,
  canDelete,
  canEdit,
  today,
  onToggle,
  onEdit,
  onDelete,
}: {
  note: DashboardNote;
  busy: boolean;
  canDelete: boolean;
  canEdit: boolean;
  today: string;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const dueState = getMatrixSiteNoteDueState(note, today);
  return (
    <article className={`dashboard-note-row${note.completed ? " is-completed" : ""}${dueState !== "none" ? ` is-${dueState}` : ""}`}>
      <button
        aria-label={note.completed ? "Notiz wieder öffnen" : "Notiz als erledigt markieren"}
        className={`dashboard-note-checkbox${note.completed ? " is-checked" : ""}`}
        disabled={busy || !canEdit}
        title={!canEdit ? "Nur der Ersteller oder der angepingte Büronutzer darf den Status ändern." : undefined}
        type="button"
        onClick={onToggle}
      >
        {note.completed ? <Check aria-hidden="true" size={13} /> : null}
      </button>
      <div className="dashboard-note-body">
        <strong>{note.text}</strong>
        <div className="dashboard-note-meta">
          <span className={`dashboard-note-due is-${dueState}`}>
            {formatMatrixSiteNoteDueLabel(note, today)}
          </span>
          {note.employee ? <span>Monteur: {note.employee.display_name}</span> : null}
          {note.shared_with ? <span>Büro: {note.shared_with.display_name}</span> : null}
        </div>
      </div>
      <div className="dashboard-note-row-actions">
        {canEdit ? (
          <button aria-label="Notiz bearbeiten" disabled={busy} title="Notiz bearbeiten" type="button" onClick={onEdit}>
            <Pencil aria-hidden="true" size={14} />
          </button>
        ) : null}
        {canDelete ? (
          <button aria-label="Notiz löschen" disabled={busy} title="Notiz löschen" type="button" onClick={onDelete}>
            <Trash2 aria-hidden="true" size={14} />
          </button>
        ) : null}
      </div>
    </article>
  );
}

type AssignmentCollisionNoticePopupProps = {
  notice: AssignmentCollisionNotice;
  onDeleteCollisionDay: (date: string, item: AssignmentCollisionItem) => Promise<void>;
  onClose: () => void;
};

function AssignmentCollisionNoticePopup({ notice, onDeleteCollisionDay, onClose }: AssignmentCollisionNoticePopupProps) {
  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null);
  const personNames = Array.from(new Set(
    notice.days.flatMap((day) => day.items.map((item) => item.personName)),
  )).filter(Boolean);
  const title = personNames.length === 1
    ? `Monteur ${personNames[0]} bereits eingeplant`
    : `Monteure ${personNames.join(", ")} bereits eingeplant`;

  if (typeof document === "undefined") {
    return null;
  }

  async function handleDeleteCollisionDay(date: string, item: AssignmentCollisionItem) {
    const key = `${date}-${item.assignmentId}-${item.siteId}`;
    setPendingDeleteKey(key);
    try {
      await onDeleteCollisionDay(date, item);
    } finally {
      setPendingDeleteKey(null);
    }
  }

  return createPortal(
    <div className="assignment-collision-backdrop" role="presentation">
      <section
        aria-labelledby="assignment-collision-title"
        aria-modal="true"
        className="assignment-collision-notice"
        role="dialog"
      >
        <header className="assignment-collision-notice-header">
          <div>
            <span>Planungshinweis</span>
            <h2 id="assignment-collision-title">{title}</h2>
          </div>
          <button aria-label="Hinweis schließen" type="button" onClick={onClose}>
            x
          </button>
        </header>
        <div className="assignment-collision-notice-body">
          {notice.days.map((day) => (
            <section className="assignment-collision-notice-day" key={day.date}>
              <h3>{formatDayHeader(day.date)} {formatDayNumber(day.date)}</h3>
              <ul>
                {day.items.map((item) => {
                  const key = `${day.date}-${item.assignmentId}-${item.siteId}`;
                  return (
                    <li key={key}>
                      <span>{item.siteLabel}</span>
                      <button
                        className="assignment-collision-delete-day"
                        disabled={pendingDeleteKey !== null}
                        type="button"
                        onClick={() => void handleDeleteCollisionDay(day.date, item)}
                      >
                        {pendingDeleteKey === key ? "Löscht..." : "Planung an diesem Tag löschen"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <footer className="assignment-collision-notice-actions">
          <button className="icon-button secondary" type="button" onClick={onClose}>
            Schließen
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

type AssignmentAutocompleteDropdownProps = {
  anchor: EditorAnchor;
  highlightedIndex: number;
  items: AssignmentSuggestion[];
  onClose: () => void;
  onHighlight: (index: number) => void;
  onSelect: (suggestion: AssignmentSuggestion) => void;
};

function AssignmentAutocompleteDropdown({
  anchor,
  highlightedIndex,
  items,
  onClose,
  onHighlight,
  onSelect,
}: AssignmentAutocompleteDropdownProps) {
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target instanceof Node ? event.target : null;
      if (!target || dropdownRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="assignment-autocomplete"
      ref={dropdownRef}
      role="listbox"
      style={autocompleteDropdownPosition(anchor)}
    >
      {items.map((item, index) => {
        const isCreateAction = item.kind === "create_external";
        const key = isCreateAction ? item.key : item.person.id;
        return (
          <button
            aria-selected={highlightedIndex === index}
            className={[
              "assignment-autocomplete-item",
              highlightedIndex === index ? "is-active" : "",
              isCreateAction ? "is-create-action" : "",
            ].filter(Boolean).join(" ")}
            key={key}
            role="option"
            type="button"
            onClick={() => onSelect(item)}
            onMouseEnter={() => onHighlight(index)}
          >
            {isCreateAction ? (
              <>
                <span className="assignment-autocomplete-name">Extern anlegen</span>
                <span className="assignment-autocomplete-short">{item.displayName}</span>
              </>
            ) : (
              <>
                <span className="assignment-autocomplete-name">{item.person.display_name}</span>
                <span className="assignment-autocomplete-short">
                  {item.person.person_type === "internal" ? calendarPersonCode(item.person) : "Extern"}
                </span>
              </>
            )}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

function OperationalAbsenceDetailPopup({
  absence,
  anchor,
  onClose,
}: {
  absence: OperationalAbsence;
  anchor: EditorAnchor;
  onClose: () => void;
}) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(() => ({ left: anchor.left, top: anchor.bottom + 6 }));
  const optionalDetails = getOperationalAbsenceOptionalDetails(absence);

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup) {
      return;
    }
    const gap = 6;
    const viewportPadding = 8;
    const bounds = popup.getBoundingClientRect();
    const left = Math.min(
      Math.max(viewportPadding, anchor.left),
      Math.max(viewportPadding, window.innerWidth - bounds.width - viewportPadding),
    );
    const preferredTop = anchor.bottom + gap;
    const top = preferredTop + bounds.height <= window.innerHeight - viewportPadding
      ? preferredTop
      : Math.max(viewportPadding, anchor.top - bounds.height - gap);
    setPosition({ left, top });
    popup.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (!popupRef.current?.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    function handleViewportChange() {
      onClose();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      aria-label={`Betriebliche Abwesenheit ${absence.project_manager.display_name}`}
      className="operational-absence-detail-popover"
      ref={popupRef}
      role="dialog"
      style={position}
      tabIndex={-1}
      onClick={(event) => event.stopPropagation()}
    >
      <strong>{absence.project_manager.display_name}</strong>
      <dl>
        <div>
          <dt>Zeitraum</dt>
          <dd>{formatOperationalAbsenceTimeRange(absence)}</dd>
        </div>
        {optionalDetails.hasSite && (
          <div>
            <dt>Baustelle</dt>
            <dd>{formatOperationalAbsenceSite(absence)}</dd>
          </div>
        )}
        {optionalDetails.noteText && (
          <div>
            <dt>Notizen</dt>
            <dd className="operational-absence-detail-notes">
              {optionalDetails.noteText}
            </dd>
          </div>
        )}
      </dl>
    </div>,
    document.body,
  );
}

type AbsenceCellEditorPopupProps = {
  activeCell: ActiveAbsenceCell;
  anchor: EditorAnchor;
  absenceType: AbsenceType;
  isSaving: boolean;
  onAbsenceTypeChange: (value: AbsenceType) => void;
  onClose: () => void;
  onEndDateChange: (date: string) => void;
  onSave: () => void;
  onSelectedPersonChange: (value: string) => void;
  people: Person[];
  selectedPersonId: string;
};

function AbsenceCellEditorPopup({
  activeCell,
  anchor,
  absenceType,
  isSaving,
  onAbsenceTypeChange,
  onClose,
  onEndDateChange,
  onSave,
  onSelectedPersonChange,
  people,
  selectedPersonId,
}: AbsenceCellEditorPopupProps) {
  const popupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      if (popupRef.current?.contains(event.target as Node)) {
        return;
      }
      onClose();
    }

    function handleScroll(event: Event) {
      const target = event.target instanceof Node ? event.target : null;
      if (target && popupRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    function handleResize() {
      onClose();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  const position = absenceEditorPopupPosition(anchor);

  return createPortal(
    <div
      className="matrix-cell-editor-popup absence-cell-editor-popup"
      ref={popupRef}
      style={{ left: position.left, top: position.top }}
      onClick={(event) => event.stopPropagation()}
    >
      <AbsenceCellEditor
        activeCell={activeCell}
        absenceType={absenceType}
        isSaving={isSaving}
        onAbsenceTypeChange={onAbsenceTypeChange}
        onClose={onClose}
        onEndDateChange={onEndDateChange}
        onSave={onSave}
        onSelectedPersonChange={onSelectedPersonChange}
        people={people}
        selectedPersonId={selectedPersonId}
      />
    </div>,
    document.body,
  );
}

function AbsencePersonName({ person }: { person: Person }) {
  const label = absencePersonLabel(person);
  return (
    <>
      <span>{person.display_name}</span>
      {label !== person.display_name.trim() && <small>{label}</small>}
    </>
  );
}

function AbsenceCellEditor({
  activeCell,
  absenceType,
  isSaving,
  onAbsenceTypeChange,
  onClose,
  onEndDateChange,
  onSave,
  onSelectedPersonChange,
  people,
  selectedPersonId,
}: Omit<AbsenceCellEditorPopupProps, "anchor">) {
  const [personQuery, setPersonQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const suggestionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedPerson = people.find((person) => person.id === Number(selectedPersonId)) ?? null;
  const suggestions = useMemo(() => {
    const query = personQuery.trim().toLowerCase();
    if (!query) {
      return [];
    }
    return people
      .filter((person) => person.is_active)
      .filter((person) => [person.display_name, person.first_name, person.last_name, person.short_code, calendarPersonCode(person)]
        .some((value) => value.toLowerCase().includes(query)))
      .slice(0, 6);
  }, [people, personQuery]);

  useEffect(() => {
    setHighlightedIndex(suggestions.length > 0 ? 0 : -1);
  }, [personQuery, suggestions.length]);

  useEffect(() => {
    if (highlightedIndex < 0) {
      return;
    }
    suggestionRefs.current[highlightedIndex]?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex]);

  function choosePerson(person: Person) {
    onSelectedPersonChange(String(person.id));
    setPersonQuery("");
    setHighlightedIndex(-1);
  }

  return (
    <div className="cell-editor absence-cell-editor" onClick={(event) => event.stopPropagation()}>
      <header className="cell-editor-header">
        <p className="cell-editor-eyebrow">Fehlzeit eintragen</p>
        <h2>{formatShortDate(activeCell.date)}</h2>
        <div className="cell-editor-context">
          <span>{activeCell.endDate === activeCell.date ? "Ein Tag" : `${formatShortDate(activeCell.date)} - ${formatShortDate(activeCell.endDate)}`}</span>
        </div>
      </header>

      <section className="cell-editor-section">
        <label className="cell-editor-label" htmlFor="matrix-absence-person-search">Person</label>
        {selectedPerson && (
          <div className="absence-selected-person">
            <AbsencePersonName person={selectedPerson} />
          </div>
        )}
        <input
          id="matrix-absence-person-search"
          placeholder="Person suchen..."
          value={personQuery}
          aria-activedescendant={highlightedIndex >= 0 ? `matrix-absence-person-suggestion-${suggestions[highlightedIndex]?.id}` : undefined}
          aria-controls="matrix-absence-person-suggestions"
          aria-expanded={suggestions.length > 0}
          role="combobox"
          onChange={(event) => setPersonQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && suggestions.length > 0) {
              event.preventDefault();
              setHighlightedIndex((current) => (current + 1) % suggestions.length);
              return;
            }
            if (event.key === "ArrowUp" && suggestions.length > 0) {
              event.preventDefault();
              setHighlightedIndex((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
              return;
            }
            if (event.key === "Enter") {
              const selectedSuggestion = highlightedIndex >= 0 ? suggestions[highlightedIndex] : suggestions[0];
              if (selectedSuggestion) {
                event.preventDefault();
                choosePerson(selectedSuggestion);
              }
              return;
            }
            if (event.key === "Escape" && (personQuery || suggestions.length > 0)) {
              event.preventDefault();
              event.stopPropagation();
              setPersonQuery("");
              setHighlightedIndex(-1);
            }
          }}
        />
        {personQuery && suggestions.length === 0 && (
          <p className="cell-editor-empty">Keine passende Person gefunden</p>
        )}
        {suggestions.length > 0 && (
          <div
            className="cell-editor-suggestions"
            id="matrix-absence-person-suggestions"
            role="listbox"
            aria-label="Personenvorschlaege Fehlzeiten"
          >
            {suggestions.map((person, index) => (
              <button
                aria-selected={highlightedIndex === index}
                className={highlightedIndex === index ? "is-highlighted" : ""}
                id={`matrix-absence-person-suggestion-${person.id}`}
                key={person.id}
                ref={(element) => {
                  suggestionRefs.current[index] = element;
                }}
                role="option"
                type="button"
                onClick={() => choosePerson(person)}
                onMouseEnter={() => setHighlightedIndex(index)}
              >
                <AbsencePersonName person={person} />
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="cell-editor-section absence-editor-grid">
        <label className="cell-editor-label" htmlFor="matrix-absence-type">Typ</label>
        <select
          id="matrix-absence-type"
          value={absenceType}
          onChange={(event) => onAbsenceTypeChange(event.target.value as AbsenceType)}
        >
          {Object.entries(absenceTypeLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        <label className="cell-editor-label" htmlFor="matrix-absence-end-date">Bis Datum</label>
        <input
          id="matrix-absence-end-date"
          min={activeCell.date}
          type="date"
          value={activeCell.endDate}
          onChange={(event) => onEndDateChange(event.target.value)}
        />
      </section>

      <footer className="cell-editor-actions">
        <button className="cell-editor-secondary" type="button" onClick={onClose}>Abbrechen</button>
        <button className="cell-editor-primary" disabled={!selectedPersonId || isSaving} type="button" onClick={onSave}>
          {isSaving ? "Speichert..." : "Speichern"}
        </button>
      </footer>
    </div>
  );
}

type MatrixTableProps = {
  showAbsences: boolean;
  absences: Absence[];
  absenceOverflowDetail: AbsenceOverflowDetailState | null;
  operationalAbsences: OperationalAbsence[];
  canCreateSites: boolean;
  cellMessage: Record<CellKey, string>;
  dayColumnWidth: number;
  highlightedCellRange: CellRange | null;
  isCompactView: boolean;
  isMobileView: boolean;
  isEditable: boolean;
  assignmentDragTarget: AssignmentDragTarget | null;
  assignmentResize: AssignmentResizeState | null;
  assignmentResizeRange: CellRange | null;
  matrix: MatrixResponse;
  matrixScrollRef: RefObject<HTMLDivElement | null>;
  noteInteractionContext: MatrixNoteInteractionContext;
  peopleById: Map<number, Person>;
  onDeleteAbsence: (absence: Absence, date: string) => void;
  onDeleteOperationalAbsence: (absence: OperationalAbsence) => void;
  onCloseAbsenceOverflow: () => void;
  onOpenOperationalAbsence: (absence: OperationalAbsence, anchor: EditorAnchor) => void;
  onToggleAbsenceOverflow: (date: string, anchor: EditorAnchor) => void;
  onDeleteAssignment: (row: MatrixRow, cell: MatrixCell, assignment: MatrixAssignment) => void;
  onClearCellMark: (row: MatrixRow, cell: MatrixCell) => void;
  onCreateSiteForGroup: (projectManagerPersonId: number | null) => void;
  onCycleCellMark: (row: MatrixRow, cell: MatrixCell) => void;
  onInfoChange: (siteId: number, value: string) => void;
  onInfoSave: (siteId: number) => void;
  onMatrixContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMatrixFirstInteraction: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onMatrixKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onStatusChange: (siteId: number, status: SiteStatus) => void;
  onStartAssignmentDrag: (row: MatrixRow, cell: MatrixCell, assignment: MatrixAssignment, segmentStartDate: string, segmentEndDate: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onStartAssignmentResize: (row: MatrixRow, assignment: MatrixAssignment, edge: AssignmentResizeEdge, event: ReactPointerEvent<HTMLSpanElement>) => void;
  onCellMouseDown: (row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) => void;
  onCellMouseEnter: (row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) => void;
  onCellMouseUp: (row: MatrixRow, cell: MatrixCell, cellIndex: number, event: MatrixCellMouseEvent) => void;
  onOpenAbsenceCell: (date: string, anchor: EditorAnchor) => void;
  saveStatus: Record<CellKey, SaveStatus>;
  savingInfoSiteId: number | null;
  savingStatusSiteId: number | null;
  siteInfoDrafts: Record<number, string>;
  today: string;
  typingPreview: CellTypingPreview | null;
  visibleRowGroups: MatrixRowGroup[];
};

function MatrixTable(props: MatrixTableProps) {
  const headerRef = useRef<HTMLTableSectionElement>(null);
  const [headerHeights, setHeaderHeights] = useState<{ week: number; total: number } | null>(null);

  useLayoutEffect(() => {
    const header = headerRef.current;
    const weekRow = header?.rows[0];
    if (!header || !weekRow) return;

    // Wrapped day labels can exceed the CSS minimum, including fractional pixels.
    // Use the rendered heights so the absence row is pinned from the first scroll pixel.
    const updateHeaderHeights = () => {
      const week = weekRow.getBoundingClientRect().height;
      const total = header.getBoundingClientRect().height;
      setHeaderHeights((current) => current?.week === week && current.total === total ? current : { week, total });
    };
    updateHeaderHeights();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateHeaderHeights);
    observer.observe(header);
    observer.observe(weekRow);
    return () => observer.disconnect();
  }, [props.isCompactView]);

  const tableWidth = matrixTableWidth(props.matrix.days, props.isCompactView);
  useLayoutEffect(() => {
    const scroll = props.matrixScrollRef.current;
    if (!scroll || typeof ResizeObserver === "undefined") return;
    // Keep the first visible day in place when a column stops or starts being pinned.
    let detailsWidth = matrixScrollableDetailsWidth(scroll);
    const observer = new ResizeObserver(() => {
      const nextWidth = matrixScrollableDetailsWidth(scroll);
      if (nextWidth !== detailsWidth && scroll.scrollLeft > detailsWidth) {
        scroll.scrollLeft += nextWidth - detailsWidth;
      }
      detailsWidth = nextWidth;
    });
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [props.isCompactView, props.matrixScrollRef]);

  const holidayMap = useMemo(() => matrixHolidayMap(props.matrix.days), [props.matrix.days]);
  const weekGroups = useMemo(
    () => matrixWeekGroups(props.matrix.days, props.isCompactView),
    [props.isCompactView, props.matrix.days],
  );
  const matrixCssVars = {
    "--day-column-width": `${props.dayColumnWidth}px`,
    "--weekend-column-width": `${matrixWeekendColumnWidth(props.isCompactView)}px`,
    "--fixed-columns-width": `${props.isCompactView ? COMPACT_FIXED_MATRIX_COLUMNS_WIDTH : FIXED_MATRIX_COLUMNS_WIDTH}px`,
  } as CSSProperties;
  const tableStyle = {
    ...matrixCssVars,
    ...(headerHeights ? {
      "--matrix-week-header-offset": `${headerHeights.week}px`,
      "--matrix-sticky-header-height": `${headerHeights.total}px`,
    } : {}),
    width: tableWidth,
    minWidth: tableWidth,
  } as CSSProperties;

  return (
    <div
      className="matrix-scroll"
      ref={props.matrixScrollRef}
      role="region"
      aria-label="Planmatrix"
      style={matrixCssVars}
      tabIndex={0}
      onContextMenu={props.isMobileView ? undefined : props.onMatrixContextMenu}
      onKeyDown={props.isEditable ? props.onMatrixKeyDown : undefined}
      onPointerDownCapture={props.isMobileView ? undefined : props.onMatrixFirstInteraction}
    >
      <table className="matrix-table" style={tableStyle}>
        <colgroup>
          <col className="site-number-col-width" />
          <col className="site-col-width" />
          <col className="pm-col-width" />
          <col className="info-col-width" />
          <col className="status-col-width" />
          {props.matrix.days.map((day) => (
            <col className={dayColumnWidthClassName(day.date)} key={day.date} />
          ))}
        </colgroup>
        <thead ref={headerRef}>
          <tr className="matrix-week-row">
            <th className="sticky-col site-number-col matrix-week-fixed" aria-hidden="true" />
            <th className="sticky-col site-col matrix-week-fixed" aria-hidden="true" />
            <th className="sticky-col pm-col matrix-week-fixed" aria-hidden="true" />
            <th className="sticky-col info-col matrix-week-fixed" aria-hidden="true" />
            <th className="sticky-col status-col matrix-week-fixed" aria-hidden="true" />
            {weekGroups.map((group) => (
              <th
                className="matrix-week-cell"
                colSpan={group.dayCount}
                key={String(group.isoYear) + "-" + String(group.week)}
                scope="colgroup"
                style={matrixWeekCellStyle(group.width)}
              >
                KW {group.week}
              </th>
            ))}
          </tr>
          <tr className="matrix-day-row">
            <th className="sticky-col site-number-col">Nummer</th>
            <th className="sticky-col site-col">Baustelle</th>
            <th className="sticky-col pm-col">PL</th>
            <th className="sticky-col info-col">Info</th>
            <th className="sticky-col status-col">Status</th>
            {props.matrix.days.map((day) => {
              const holiday = holidayMap.get(day.date) ?? null;
              return (
                <th
                  className={dayHeaderClassName(day.date, props.today, holiday)}
                  key={day.date}
                  title={holiday?.name}
                >
                  <strong>{formatDayHeader(day.date)} {formatDayNumber(day.date)}</strong>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {props.showAbsences && <MatrixAbsencePlanningRow {...props} holidayMap={holidayMap} />}
          {props.visibleRowGroups.map((group) => (
            <MatrixTableGroup group={group} holidayMap={holidayMap} key={group.key} {...props} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

type MatrixTableCalendarProps = MatrixTableProps & { holidayMap: ReadonlyMap<string, HolidayInfo> };

function MatrixAbsencePlanningRow(props: MatrixTableCalendarProps) {
  const { absenceOverflowDetail, onCloseAbsenceOverflow } = props;
  const overflowCloseTimerRef = useRef<number | null>(null);
  const absencePlanning = useMemo(() => {
    const itemsByDate = buildAbsencePlanningItemsByDate(
      props.absences,
      props.operationalAbsences,
      props.matrix.days,
      props.peopleById,
    );
    const rowCount = Math.max(
      1,
      ...Array.from(itemsByDate.values()).map((items) => {
        if (items.length > MAX_VISIBLE_ABSENCES_PER_DAY) {
          return MAX_VISIBLE_ABSENCES_PER_DAY + 1;
        }
        return items.length;
      }),
    );
    return { itemsByDate, rowCount };
  }, [props.absences, props.matrix.days, props.operationalAbsences, props.peopleById]);
  const rowStyle = { "--absence-rows": absencePlanning.rowCount } as CSSProperties;

  useEffect(() => {
    const openDate = absenceOverflowDetail?.date;
    if (
      openDate
      && (absencePlanning.itemsByDate.get(openDate)?.length ?? 0) <= MAX_VISIBLE_ABSENCES_PER_DAY
    ) {
      onCloseAbsenceOverflow();
    }
  }, [absenceOverflowDetail?.date, absencePlanning.itemsByDate, onCloseAbsenceOverflow]);

  useEffect(() => () => {
    if (overflowCloseTimerRef.current !== null) {
      window.clearTimeout(overflowCloseTimerRef.current);
    }
  }, []);

  function cancelOverflowClose(): void {
    if (overflowCloseTimerRef.current === null) {
      return;
    }
    window.clearTimeout(overflowCloseTimerRef.current);
    overflowCloseTimerRef.current = null;
  }

  function scheduleOverflowClose(): void {
    if (props.isMobileView) return;
    cancelOverflowClose();
    overflowCloseTimerRef.current = window.setTimeout(() => {
      overflowCloseTimerRef.current = null;
      onCloseAbsenceOverflow();
    }, ABSENCE_OVERFLOW_HOVER_CLOSE_DELAY_MS);
  }

  function openOverflowFromTrigger(date: string, trigger: HTMLButtonElement): void {
    cancelOverflowClose();
    if (absenceOverflowDetail?.date !== date) {
      props.onToggleAbsenceOverflow(date, anchorFromRect(trigger.getBoundingClientRect()));
    }
  }

  return (
    <tr className="matrix-absence-row" style={rowStyle}>
      <td className="sticky-col site-number-col matrix-absence-empty" />
      <th className="sticky-col site-col row-heading matrix-absence-heading" scope="row">
        <div className="row-heading-content">
          <span className="matrix-absence-icon" />
          <strong>Fehlzeiten</strong>
        </div>
      </th>
      <td className="sticky-col pm-col matrix-absence-empty" />
      <td className="sticky-col info-col matrix-absence-empty" />
      <td className="sticky-col status-col matrix-absence-empty" />
      {props.matrix.days.map((day, cellIndex) => {
        const date = day.date;
        const dayAbsenceItems = absencePlanning.itemsByDate.get(date) ?? [];
        const visibleAbsenceItems = dayAbsenceItems.slice(0, MAX_VISIBLE_ABSENCES_PER_DAY);
        const hiddenAbsenceCount = Math.max(0, dayAbsenceItems.length - visibleAbsenceItems.length);
        const hasOverflow = hiddenAbsenceCount > 0;
        return (
          <td
            className={matrixAbsenceCellClassName(date, props.today, props.holidayMap.get(date) ?? null)}
            data-matrix-date={date}
            data-matrix-day-index={cellIndex}
            key={`absence-${date}`}
            onClick={(event) => {
              if (!props.isEditable) {
                return;
              }
              props.onOpenAbsenceCell(date, anchorFromRect(event.currentTarget.getBoundingClientRect()));
            }}
          >
            <div className="absence-planning-stack">
              {visibleAbsenceItems.map((item) => {
                return (
                  <button
                    className={absencePlanningBlockClassName(item)}
                    key={planningAbsenceItemKey(item)}
                    title={absencePlanningTitle(item)}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (item.kind === "operational") {
                        props.onOpenOperationalAbsence(
                          item.operationalAbsence,
                          anchorFromRect(event.currentTarget.getBoundingClientRect()),
                        );
                      }
                    }}
                    onContextMenu={(event) => {
                      if (props.isMobileView || (item.kind === "classic" && !props.isEditable)) {
                        return;
                      }
                      event.preventDefault();
                      event.stopPropagation();
                      if (item.kind === "operational") {
                        props.onDeleteOperationalAbsence(item.operationalAbsence);
                      } else if (props.isEditable) {
                        props.onDeleteAbsence(item.absence, date);
                      }
                    }}
                  >
                    <span>{item.personLabel}</span>
                  </button>
                );
              })}
              {hasOverflow && (
                <>
                  <button
                    aria-controls={props.absenceOverflowDetail?.date === date ? `absence-overflow-${date}` : undefined}
                    aria-expanded={props.absenceOverflowDetail?.date === date}
                    aria-haspopup="dialog"
                    className="absence-planning-more"
                    type="button"
                    onMouseEnter={props.isMobileView ? undefined : (event) => openOverflowFromTrigger(date, event.currentTarget)}
                    onMouseLeave={scheduleOverflowClose}
                    onClick={(event) => {
                      event.stopPropagation();
                      openOverflowFromTrigger(date, event.currentTarget);
                    }}
                  >
                    +{hiddenAbsenceCount} mehr
                  </button>
                  {props.absenceOverflowDetail?.date === date && (
                    <AbsenceOverflowPopover
                      anchor={props.absenceOverflowDetail.anchor}
                      date={date}
                      isEditable={props.isEditable}
                      isMobileView={props.isMobileView}
                      items={dayAbsenceItems}
                      onClose={props.onCloseAbsenceOverflow}
                      onMouseEnter={cancelOverflowClose}
                      onMouseLeave={scheduleOverflowClose}
                      onDeleteAbsence={props.onDeleteAbsence}
                      onDeleteOperationalAbsence={props.onDeleteOperationalAbsence}
                      onOpenOperationalAbsence={props.onOpenOperationalAbsence}
                    />
                  )}
                </>
              )}
            </div>
          </td>
        );
      })}
    </tr>
  );
}

function AbsenceOverflowPopover({
  anchor,
  date,
  isEditable,
  isMobileView,
  items,
  onClose,
  onMouseEnter,
  onMouseLeave,
  onDeleteAbsence,
  onDeleteOperationalAbsence,
  onOpenOperationalAbsence,
}: {
  anchor: EditorAnchor;
  date: string;
  isEditable: boolean;
  isMobileView: boolean;
  items: PlanningAbsenceItem[];
  onClose: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onDeleteAbsence: (absence: Absence, date: string) => void;
  onDeleteOperationalAbsence: (absence: OperationalAbsence) => void;
  onOpenOperationalAbsence: (absence: OperationalAbsence, anchor: EditorAnchor) => void;
}) {
  const popupId = `absence-overflow-${date}`;
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState(() => ({ left: anchor.left, top: anchor.bottom + 6 }));

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup) {
      return;
    }
    const gap = 6;
    const viewportPadding = 8;
    const bounds = popup.getBoundingClientRect();
    const left = Math.min(
      Math.max(viewportPadding, anchor.left),
      Math.max(viewportPadding, window.innerWidth - bounds.width - viewportPadding),
    );
    const preferredTop = anchor.bottom + gap;
    const top = preferredTop + bounds.height <= window.innerHeight - viewportPadding
      ? preferredTop
      : Math.max(viewportPadding, anchor.top - bounds.height - gap);
    setPosition({ left, top });
  }, [anchor]);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (
        (target instanceof Node && popupRef.current?.contains(target))
        || (target instanceof Element && target.closest(`[aria-controls="${popupId}"]`))
      ) {
        return;
      }
      onClose();
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    function handleViewportChange() {
      onClose();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [onClose, popupId]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      aria-label={`Fehlzeiten ${formatDayNumber(date)}`}
      className="absence-overflow-popover"
      id={popupId}
      ref={popupRef}
      role="dialog"
      style={position}
      onClick={(event) => event.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <strong>Fehlzeiten {formatDayNumber(date)}</strong>
      <div className="absence-overflow-list">
        {items.map((item) => (
          <button
            className={absenceOverflowItemClassName(item)}
            key={planningAbsenceItemKey(item)}
            type="button"
            title={isMobileView ? absencePlanningTitle(item) : item.kind === "operational" ? "Linksklick zeigt Details, Rechtsklick löscht den Eintrag" : "Rechtsklick entfernt nur diesen Tag"}
            onClick={(event) => {
              event.stopPropagation();
              if (item.kind === "operational") {
                const itemAnchor = anchorFromRect(event.currentTarget.getBoundingClientRect());
                onClose();
                onOpenOperationalAbsence(item.operationalAbsence, itemAnchor);
              }
            }}
            onContextMenu={(event) => {
              if (isMobileView || (item.kind === "classic" && !isEditable)) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              if (item.kind === "operational") {
                onDeleteOperationalAbsence(item.operationalAbsence);
              } else if (isEditable) {
                onDeleteAbsence(item.absence, date);
              }
            }}
          >
            <span>{item.personName}</span>
            <em>{item.kind === "operational" ? "Betriebliche Abwesenheit" : absenceTypeLabels[item.absence.absence_type]}</em>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

function MatrixTableGroup({ group, ...props }: MatrixTableCalendarProps & { group: MatrixRowGroup }) {
  const projectManagerPersonId = matrixGroupProjectManagerPersonId(group);

  return (
    <>
      {group.showHeading && (
        <tr className={`matrix-group-row${!group.label && props.showAbsences ? " is-absence-spacer" : ""}`}>
          <th colSpan={5 + props.matrix.days.length}><span className="matrix-group-label">{group.label}</span></th>
        </tr>
      )}
      {group.rows.map((row) => (
        <MatrixTableRow key={row.site.id} row={row} {...props} />
      ))}
      {props.canCreateSites && (
        <MatrixAddSiteRow
          days={props.matrix.days}
          holidayMap={props.holidayMap}
          projectManagerPersonId={projectManagerPersonId}
          today={props.today}
          onCreateSite={props.onCreateSiteForGroup}
        />
      )}
    </>
  );
}

type MatrixAddSiteRowProps = {
  days: MatrixResponse["days"];
  holidayMap: ReadonlyMap<string, HolidayInfo>;
  projectManagerPersonId: number | null;
  today: string;
  onCreateSite: (projectManagerPersonId: number | null) => void;
};

function MatrixAddSiteRow({
  days,
  holidayMap,
  projectManagerPersonId,
  today,
  onCreateSite,
}: MatrixAddSiteRowProps) {
  return (
    <tr className="matrix-add-site-row">
      <td className="sticky-col site-number-col matrix-add-site-empty" />
      <th className="sticky-col site-col row-heading" scope="row">
        <button
          className="matrix-add-site-button"
          type="button"
          onClick={() => onCreateSite(projectManagerPersonId)}
        >
          Baustelle hinzufügen
        </button>
      </th>
      <td className="sticky-col pm-col matrix-add-site-empty" />
      <td className="sticky-col info-col matrix-add-site-empty" />
      <td className="sticky-col status-col matrix-add-site-empty" />
      {days.map((day) => (
        <td
          aria-hidden="true"
          className={matrixAddSiteCellClassName(day.date, today, holidayMap.get(day.date) ?? null)}
          key={`add-site-${day.date}`}
        />
      ))}
    </tr>
  );
}

type MatrixTableRowProps = MatrixTableCalendarProps & { row: MatrixRow };

function MatrixTableRow({ row, ...props }: MatrixTableRowProps) {
  const assignmentRunLayout = useMemo(() => buildAssignmentRunLayout(row.cells), [row.cells]);
  const hasSiteAddress = matrixSiteHasAddress(row.site);

  return (
    <tr className="matrix-site-row" data-matrix-row-site-id={row.site.id}>
      <td className="sticky-col site-number-col matrix-site-number-cell" title={row.site.site_number ?? undefined}>
        {row.site.site_number || "-"}
      </td>
      <th className="sticky-col site-col row-heading" scope="row">
        <div className="row-heading-content">
          <span
            aria-hidden="true"
            className="site-color"
            style={{ backgroundColor: getSiteColorDisplayValue(row.site.color) }}
          />
          <Link className="matrix-site-link" to={`/sites/${row.site.id}`} state={{ returnTo: "matrix" }}>
            <strong title={row.site.name}>{row.site.name}</strong>
            {!hasSiteAddress && (
              <small className="matrix-site-number">
                <span className="matrix-site-missing-address">Keine Adresse hinterlegt</span>
              </small>
            )}
            {row.site.location && <span className="matrix-site-location">{row.site.location}</span>}
            <span className={`matrix-site-compact-meta${!hasSiteAddress ? " is-missing-address" : ""}`}>
              {siteCompactMeta(row.site.site_number, row.site.location)}
            </span>
          </Link>
        </div>
      </th>
      <td className="sticky-col pm-col compact-text">
        {projectManagerCode(row.site.project_manager)}
      </td>
      <td className="sticky-col info-col compact-text matrix-info-cell">
        <MatrixInfoEditor
          disabled={!props.isEditable}
          isSaving={props.savingInfoSiteId === row.site.id}
          value={props.siteInfoDrafts[row.site.id] ?? row.site.info ?? ""}
          onChange={(value) => props.onInfoChange(row.site.id, value)}
          onSave={() => props.onInfoSave(row.site.id)}
        />
      </td>
      <td className="sticky-col status-col matrix-status-cell">
        <MatrixStatusPicker
          disabled={!props.isEditable || props.savingStatusSiteId === row.site.id}
          status={row.site.status}
          onChange={(status) => props.onStatusChange(row.site.id, status)}
        />
        <MatrixNoteBadge
          interactionContext={props.noteInteractionContext}
          readOnly={props.isMobileView}
          key={`${props.noteInteractionContext.currentUserId ?? "anonymous"}-${row.site.id}`}
          site={row.site}
        />
      </td>
      {row.cells.map((cell, cellIndex) => {
        const key = cellKey(row.site.id, cell.date);
        return (
          <td
            className={matrixCellClassName(
              cell,
              props.today,
              isCellInCellRange(row.site.id, cellIndex, props.highlightedCellRange),
              isAssignmentDragTarget(row.site.id, cellIndex, props.assignmentDragTarget),
              props.holidayMap.get(cell.date) ?? null,
              isCellInCellRange(row.site.id, cellIndex, props.assignmentResizeRange),
            )}
            data-matrix-date={cell.date}
            data-matrix-day-index={cellIndex}
            data-matrix-site-id={row.site.id}
            key={cell.date}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
              }
            }}
            onMouseDown={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                event.stopPropagation();
                props.onCycleCellMark(row, cell);
                return;
              }
              props.onCellMouseDown(row, cell, cellIndex, event);
            }}
            onMouseEnter={(event) => props.onCellMouseEnter(row, cell, cellIndex, event)}
            onMouseUp={(event) => props.onCellMouseUp(row, cell, cellIndex, event)}
            onContextMenu={(event) => {
              if (!props.isEditable || !cell.mark) {
                return;
              }
              event.preventDefault();
              props.onClearCellMark(row, cell);
            }}
          >
            <CellDisplay
              cell={cell}
              cellIndex={cellIndex}
              assignmentRunLayout={assignmentRunLayout}
              isCompactView={props.isCompactView}
              isEditable={props.isEditable}
              rowCells={row.cells}
              assignmentResize={props.assignmentResize}
              typingPreviewText={typingPreviewTextForCell(props.typingPreview, row.site.id, cell.date)}
              onDeleteAssignment={(assignment) => props.onDeleteAssignment(row, cell, assignment)}
              onStartAssignmentDrag={(assignment, segmentStartDate, segmentEndDate, event) => props.onStartAssignmentDrag(row, cell, assignment, segmentStartDate, segmentEndDate, event)}
              onStartAssignmentResize={(assignment, edge, event) => props.onStartAssignmentResize(row, assignment, edge, event)}
            />
            {props.saveStatus[key] && <span className={`save-dot ${props.saveStatus[key]}`} />}
            {props.saveStatus[key] === "error" && props.cellMessage[key] && (
              <small className="cell-message">{props.cellMessage[key]}</small>
            )}
          </td>
        );
      })}
    </tr>
  );
}

function MatrixStatusPicker({
  disabled,
  status,
  onChange,
}: {
  disabled: boolean;
  status: SiteStatus;
  onChange: (status: SiteStatus) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<EditorAnchor | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    function closeMenu() {
      setIsOpen(false);
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target instanceof Node ? event.target : null;
      if (!target || pickerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeMenu();
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", closeMenu, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", closeMenu, true);
    };
  }, [isOpen]);

  function toggleMenu(event: ReactMouseEvent<HTMLButtonElement>) {
    if (disabled) {
      return;
    }
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    setMenuAnchor(anchorFromRect(event.currentTarget.getBoundingClientRect()));
    setIsOpen(true);
  }

  function chooseStatus(nextStatus: SiteStatus) {
    setIsOpen(false);
    if (nextStatus !== status) {
      onChange(nextStatus);
    }
  }

  return (
    <div
      className={`matrix-status-picker ${isOpen ? "is-open" : ""}`}
      ref={pickerRef}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setIsOpen(false);
        }
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <button
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={`Baustellenstatus: ${siteStatusLabels[status]}`}
        className={`matrix-status-chip status-${status}`}
        disabled={disabled}
        type="button"
        onClick={toggleMenu}
      >
        <span className="matrix-status-dot" aria-hidden="true" />
        <span>{siteStatusLabels[status]}</span>
      </button>
      {isOpen && !disabled && menuAnchor && createPortal(
        <div
          className="matrix-status-menu"
          ref={menuRef}
          role="menu"
          style={statusMenuPosition(menuAnchor)}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {SITE_STATUS_OPTIONS.map((option) => (
            <button
              className={`matrix-status-menu-item status-${option}`}
              key={option}
              role="menuitemradio"
              aria-checked={option === status}
              type="button"
              onClick={() => chooseStatus(option)}
            >
              <span className="matrix-status-dot" aria-hidden="true" />
              <span>{siteStatusLabels[option]}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

function CellDisplay({
  assignmentRunLayout,
  assignmentResize,
  cell,
  cellIndex,
  isCompactView,
  isEditable,
  rowCells,
  typingPreviewText,
  onDeleteAssignment,
  onStartAssignmentDrag,
  onStartAssignmentResize,
}: {
  assignmentRunLayout: AssignmentRunLayout;
  assignmentResize: AssignmentResizeState | null;
  cell: MatrixCell;
  cellIndex: number;
  isCompactView: boolean;
  isEditable: boolean;
  rowCells: MatrixCell[];
  typingPreviewText?: string;
  onDeleteAssignment: (assignment: MatrixAssignment) => void;
  onStartAssignmentDrag: (assignment: MatrixAssignment, segmentStartDate: string, segmentEndDate: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onStartAssignmentResize: (assignment: MatrixAssignment, edge: AssignmentResizeEdge, event: ReactPointerEvent<HTMLSpanElement>) => void;
}) {
  const stackLayerCount = assignmentRunLayout.maxLayers + (typingPreviewText ? 1 : 0);

  return (
    <div
      className="cell-stack"
      style={{
        "--assignment-layers": stackLayerCount,
        "--typing-layer": assignmentRunLayout.maxLayers,
      } as CSSProperties}
    >
      {cell.assignments.map((assignment) => {
        const runKey = assignmentRunKey(assignment.id, cellIndex);
        const span = assignmentRunLayout.spansByRunKey.get(runKey) ?? 0;
        if (span === 0) {
          return null;
        }
        const layer = assignmentRunLayout.layersByRunKey.get(runKey) ?? 0;
        const segmentStartDate = cell.date;
        const segmentEndDate = rowCells[cellIndex + span - 1]?.date ?? cell.date;
        const absenceConflict = assignmentAbsenceConflict(cell, assignment);
        const isResizing = assignmentResize?.assignment.id === assignment.id;
        const canResizeStart = isEditable && isAssignmentResizeEdgeVisible(rowCells, cellIndex, assignment, span, "start");
        const canResizeEnd = isEditable && isAssignmentResizeEdgeVisible(rowCells, cellIndex, assignment, span, "end");
        return (
          <button
            className={assignmentChipClassName(
              span,
              absenceConflict !== null,
              isResizing,
              assignment.person.person_type !== "internal",
              assignment.assignment_type === "self_planned",
            )}
            key={assignment.id}
            style={{
              "--assignment-layer": layer,
              "--assignment-span": span,
              width: span > 1 ? `${assignmentRunWidth(rowCells, cellIndex, span, isCompactView) - 8}px` : undefined,
            } as CSSProperties}
            title={assignmentChipTitle(assignment, absenceConflict, isEditable)}
            type="button"
            disabled={!isEditable}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={isEditable ? (event) => onStartAssignmentDrag(assignment, segmentStartDate, segmentEndDate, event) : undefined}
            onContextMenu={(event) => {
              if (!isEditable) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              onDeleteAssignment(assignment);
            }}
          >
            {canResizeStart && (
              <span
                className="assignment-resize-handle left"
                title="Start ziehen"
                onPointerDown={(event) => onStartAssignmentResize(assignment, "start", event)}
              />
            )}
            <span className="person-chip-label">{calendarPersonCode(assignment.person)}</span>
            {canResizeEnd && (
              <span
                className="assignment-resize-handle right"
                title="Ende ziehen"
                onPointerDown={(event) => onStartAssignmentResize(assignment, "end", event)}
              />
            )}
          </button>
        );
      })}
      {typingPreviewText && (
        <span className="matrix-cell-typing-preview" title={typingPreviewText}>
          {typingPreviewText}
        </span>
      )}
    </div>
  );
}

function MatrixInfoEditor({
  disabled,
  isSaving,
  value,
  onChange,
  onSave,
}: {
  disabled: boolean;
  isSaving: boolean;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
}) {
  const containerRef = useRef<HTMLLabelElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [textareaHeight, setTextareaHeight] = useState<number | null>(null);
  const displayValue = matrixInfoDisplayValue(value);

  useEffect(() => {
    const container = containerRef.current;
    const textarea = textareaRef.current;
    if (!container || !textarea || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const updateTextareaHeight = () => {
      const containerHeight = container.clientHeight;
      const styles = window.getComputedStyle(textarea);
      const lineHeight = Number.parseFloat(styles.lineHeight);
      const parsePixelValue = (value: string) => {
        const parsed = Number.parseFloat(value);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      const verticalSpacing =
        parsePixelValue(styles.paddingTop) +
        parsePixelValue(styles.paddingBottom) +
        parsePixelValue(styles.borderTopWidth) +
        parsePixelValue(styles.borderBottomWidth);

      if (!Number.isFinite(containerHeight) || !Number.isFinite(lineHeight) || lineHeight <= 0) {
        setTextareaHeight(null);
        return;
      }

      const availableTextHeight = Math.max(0, containerHeight - verticalSpacing);
      const visibleRows = Math.max(1, Math.floor(availableTextHeight / lineHeight));
      // Preserve fractional line heights so the last complete line is not clipped.
      const nextHeight = Math.min(containerHeight, visibleRows * lineHeight + verticalSpacing);
      setTextareaHeight((current) => (current === nextHeight ? current : nextHeight));
    };

    updateTextareaHeight();
    const resizeObserver = new ResizeObserver(updateTextareaHeight);
    resizeObserver.observe(container);
    return () => resizeObserver.disconnect();
  }, [displayValue]);

  return (
    <label className="matrix-info-editor" ref={containerRef}>
      <span className="sr-only">Info</span>
      <textarea
        className={matrixInfoTextClassName(displayValue)}
        disabled={disabled || isSaving}
        ref={textareaRef}
        style={textareaHeight ? { height: `${textareaHeight}px` } : undefined}
        title={displayValue || undefined}
        value={displayValue}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          // Return the unfocused preview to a full first line after editing/scrolling.
          event.currentTarget.scrollTop = 0;
          onSave();
        }}
        onClick={(event) => event.stopPropagation()}
      />
    </label>
  );
}

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const DAY_COLUMN_WIDTH = 124;
const COMPACT_DAY_COLUMN_WIDTH = 88;
const WEEKEND_DAY_COLUMN_WIDTH = 70;
const COMPACT_WEEKEND_DAY_COLUMN_WIDTH = 53;
const ABSENCE_EDITOR_POPUP_HEIGHT = 420;
const ABSENCE_EDITOR_POPUP_WIDTH = 360;
const ASSIGNMENT_AUTOCOMPLETE_HEIGHT = 240;
const ASSIGNMENT_AUTOCOMPLETE_WIDTH = 280;
const STATUS_MENU_HEIGHT = 142;
const STATUS_MENU_WIDTH = 128;
const FIXED_MATRIX_COLUMNS_WIDTH = 614;
const COMPACT_FIXED_MATRIX_COLUMNS_WIDTH = 476;
const SITE_STATUS_OPTIONS: SiteStatus[] = ["active", "paused", "planned", "completed", "deleted"];

function isMatrixVisibleSiteStatus(status: SiteStatus, yearView = false, hasPlanning = false): boolean {
  return status !== "deleted" && (status !== "completed" || (yearView && hasPlanning));
}

type ProjectManagerOption = {
  id: number;
  name: string;
  shortCode: string;
};
type MatrixRowGroup = {
  key: string;
  label: string;
  rows: MatrixRow[];
  showHeading: boolean;
};

function anchorFromRect(rect: DOMRect): EditorAnchor {
  return {
    bottom: rect.bottom,
    left: rect.left,
    top: rect.top,
    width: rect.width,
  };
}

function fallbackEditorAnchor(container: HTMLElement | null): EditorAnchor {
  const rect = container?.getBoundingClientRect();
  if (!rect) {
    return { bottom: 160, left: 24, top: 120, width: 280 };
  }
  return {
    bottom: rect.top + 104,
    left: rect.left + 24,
    top: rect.top + 72,
    width: 280,
  };
}

function isSearchStartKey(event: MatrixKeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  return event.key.length === 1 && event.key.trim().length > 0;
}

function isKeyboardEventFromFormControl(event: MatrixKeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) {
    return false;
  }
  return Boolean(target.closest("input, textarea, select, button, a, [contenteditable='true'], .matrix-cell-editor-popup, .absence-cell-editor-popup"));
}

function absenceEditorPopupPosition(anchor: EditorAnchor): { left: number; top: number } {
  const gap = 6;
  const margin = 8;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(ABSENCE_EDITOR_POPUP_WIDTH, viewportWidth - margin * 2);
  const left = Math.max(margin, Math.min(anchor.left, viewportWidth - width - margin));
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - ABSENCE_EDITOR_POPUP_HEIGHT - gap;
  const top = belowTop + ABSENCE_EDITOR_POPUP_HEIGHT > viewportHeight - margin
    ? Math.max(margin, aboveTop)
    : belowTop;

  return { left, top };
}

function autocompleteDropdownPosition(anchor: EditorAnchor): CSSProperties {
  const gap = 5;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.max(220, Math.min(ASSIGNMENT_AUTOCOMPLETE_WIDTH, viewportWidth - 16));
  const left = Math.max(8, Math.min(anchor.left, viewportWidth - width - 8));
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - ASSIGNMENT_AUTOCOMPLETE_HEIGHT - gap;
  const top = belowTop + ASSIGNMENT_AUTOCOMPLETE_HEIGHT > viewportHeight
    ? Math.max(8, aboveTop)
    : belowTop;

  return { left, top, width };
}

function statusMenuPosition(anchor: EditorAnchor): CSSProperties {
  const gap = 6;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const preferredLeft = anchor.left + anchor.width - STATUS_MENU_WIDTH;
  const left = Math.max(8, Math.min(preferredLeft, viewportWidth - STATUS_MENU_WIDTH - 8));
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - STATUS_MENU_HEIGHT - gap;
  const top = belowTop + STATUS_MENU_HEIGHT > viewportHeight
    ? Math.max(8, aboveTop)
    : belowTop;

  return { left, top };
}

function matrixNoteHoverPreviewStyle(anchor: MatrixNotePreviewAnchor): CSSProperties {
  const gap = 8;
  const margin = 8;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(340, Math.max(0, viewportWidth - margin * 2));
  const maxHeight = Math.min(300, Math.max(0, viewportHeight - margin * 2));
  const spaceRight = viewportWidth - anchor.right - gap - margin;
  const spaceLeft = anchor.left - gap - margin;
  let left: number;
  let top: number;

  if (spaceRight >= width) {
    left = anchor.right + gap;
    top = Math.max(margin, Math.min(anchor.top - 6, viewportHeight - maxHeight - margin));
  } else if (spaceLeft >= width) {
    left = anchor.left - width - gap;
    top = Math.max(margin, Math.min(anchor.top - 6, viewportHeight - maxHeight - margin));
  } else {
    left = Math.max(margin, Math.min(
      anchor.left + (anchor.width - width) / 2,
      viewportWidth - width - margin,
    ));
    const spaceBelow = viewportHeight - anchor.bottom - gap - margin;
    const spaceAbove = anchor.top - gap - margin;
    top = spaceBelow >= Math.min(160, maxHeight) || spaceBelow >= spaceAbove
      ? Math.min(anchor.bottom + gap, viewportHeight - maxHeight - margin)
      : Math.max(margin, anchor.top - maxHeight - gap);
  }

  return { left, maxHeight, top, width };
}

function uniqueAddedPersonIds(nextEntries: DraftEntry[], previousEntries: DraftEntry[]): number[] {
  const previousPersonIds = new Set(uniquePersonIds(previousEntries));
  return uniquePersonIds(nextEntries).filter((personId) => !previousPersonIds.has(personId));
}

function uniquePersonIds(entries: DraftEntry[]): number[] {
  return Array.from(new Set(
    entries
      .map((entry) => entry.person_id)
      .filter((personId): personId is number => typeof personId === "number"),
  ));
}

function collisionSiteLabel(siteNumber: string | null, siteName: string): string {
  return siteNumber ? `${siteNumber} - ${siteName}` : siteName;
}

function matrixDayColumnWidth(isCompactView: boolean): number {
  return isCompactView ? COMPACT_DAY_COLUMN_WIDTH : DAY_COLUMN_WIDTH;
}

function matrixWeekendColumnWidth(isCompactView: boolean): number {
  return isCompactView ? COMPACT_WEEKEND_DAY_COLUMN_WIDTH : WEEKEND_DAY_COLUMN_WIDTH;
}

function matrixColumnWidthForDate(date: string, isCompactView: boolean): number {
  return isWeekendDate(date) ? matrixWeekendColumnWidth(isCompactView) : matrixDayColumnWidth(isCompactView);
}

function matrixTableWidth(days: MatrixResponse["days"], isCompactView: boolean): string {
  return `${matrixNumericTableWidth(days, isCompactView)}px`;
}

function matrixNumericTableWidth(days: MatrixResponse["days"], isCompactView: boolean): number {
  const fixedWidth = isCompactView ? COMPACT_FIXED_MATRIX_COLUMNS_WIDTH : FIXED_MATRIX_COLUMNS_WIDTH;
  const daysWidth = days.reduce((total, day) => total + matrixColumnWidthForDate(day.date, isCompactView), 0);
  return fixedWidth + daysWidth;
}

function matrixHolidayMap(days: MatrixResponse["days"]): Map<string, HolidayInfo> {
  return getLowerSaxonyPublicHolidayMap(days.map((day) => Number(day.date.slice(0, 4))));
}

function matrixWeekGroups(days: MatrixResponse["days"], isCompactView: boolean): CalendarWeekGroup[] {
  return days.reduce<CalendarWeekGroup[]>((groups, day) => {
    const isoWeek = getIsoWeekInfo(day.date);
    const width = matrixColumnWidthForDate(day.date, isCompactView);
    const currentGroup = groups[groups.length - 1];
    if (currentGroup && currentGroup.isoYear === isoWeek.isoYear && currentGroup.week === isoWeek.week) {
      currentGroup.dayCount += 1;
      currentGroup.width += width;
      return groups;
    }
    groups.push({ isoYear: isoWeek.isoYear, week: isoWeek.week, dayCount: 1, width });
    return groups;
  }, []);
}

function matrixWeekCellStyle(width: number): CSSProperties {
  return { width: `${width}px`, minWidth: `${width}px`, maxWidth: `${width}px` };
}

function matrixScrollableDetailsWidth(container: HTMLDivElement): number {
  const styles = window.getComputedStyle(container);
  const total = Number.parseFloat(styles.getPropertyValue("--fixed-columns-width"));
  const pinned = Number.parseFloat(styles.getPropertyValue("--pinned-columns-width"));
  return Number.isFinite(total - pinned) ? Math.max(0, total - pinned) : 0;
}

function matrixScrollOffsetForDate(days: MatrixResponse["days"], targetDate: string, isCompactView: boolean): number {
  return days.reduce((offset, day) => {
    if (day.date >= targetDate) {
      return offset;
    }
    return offset + matrixColumnWidthForDate(day.date, isCompactView);
  }, 0);
}

function matrixDateAtScrollOffset(days: MatrixResponse["days"], scrollLeft: number, isCompactView: boolean): string | null {
  let offset = 0;
  for (const day of days) {
    const width = matrixColumnWidthForDate(day.date, isCompactView);
    if (offset + width > scrollLeft + 1) {
      return day.date;
    }
    offset += width;
  }
  const lastDay = days[days.length - 1];
  return lastDay ? lastDay.date : null;
}

function matrixWeekStartDate(dateValue: string): string {
  return getIsoWeekStartDate(dateValue);
}

function assignmentRunWidth(cells: MatrixCell[], startIndex: number, span: number, isCompactView: boolean): number {
  return cells.slice(startIndex, startIndex + span)
    .reduce((width, cell) => width + matrixColumnWidthForDate(cell.date, isCompactView), 0);
}

function matrixCompactPreferenceKey(userId: number): string {
  return `kb_matrix_compact_view_${userId}`;
}

function formatMatrixOpenNoteBadgeCount(count: number): string {
  return count > 9 ? "9+" : String(count);
}

function formatMatrixOpenNoteBadgeLabel(siteName: string, count: number): string {
  return `${count} ${count === 1 ? "offene Notiz" : "offene Notizen"} für ${siteName} anzeigen`;
}

function formatMatrixNoteSiteLabel(site: MatrixRow["site"]): string {
  return site.site_number ? `${site.site_number} · ${site.name}` : site.name;
}

function readFreshMatrixSiteNoteCache(
  siteId: number,
  cacheRef: RefObject<Map<number, MatrixNoteCacheEntry>>,
): DashboardNote[] | null {
  const cached = cacheRef.current.get(siteId);
  if (!cached) {
    return null;
  }
  if (Date.now() - cached.loadedAt > MATRIX_NOTE_CACHE_TTL_MS) {
    cacheRef.current.delete(siteId);
    return null;
  }
  return cached.notes;
}

function writeMatrixSiteNoteCache(
  siteId: number,
  notes: DashboardNote[],
  cacheRef: RefObject<Map<number, MatrixNoteCacheEntry>>,
): void {
  cacheRef.current.set(siteId, { loadedAt: Date.now(), notes });
}

function loadMatrixSiteNotesCached(
  siteId: number,
  interactionContext: MatrixNoteInteractionContext,
): Promise<DashboardNote[]> {
  const cached = readFreshMatrixSiteNoteCache(siteId, interactionContext.cacheRef);
  if (cached) {
    return Promise.resolve(cached);
  }
  const pending = interactionContext.requestsRef.current.get(siteId);
  if (pending) {
    return pending;
  }
  const requestUserId = interactionContext.userIdRef.current;
  const request = api.matrixSiteNotes(siteId)
    .then((notes) => {
      if (interactionContext.userIdRef.current === requestUserId) {
        writeMatrixSiteNoteCache(siteId, notes, interactionContext.cacheRef);
      }
      return notes;
    })
    .finally(() => {
      if (interactionContext.requestsRef.current.get(siteId) === request) {
        interactionContext.requestsRef.current.delete(siteId);
      }
    });
  interactionContext.requestsRef.current.set(siteId, request);
  return request;
}

function formatMatrixNotePreviewDueLabel(note: DashboardNote, today: string): string {
  if (note.due_date === null) {
    return "Keine Fälligkeit";
  }
  const dueDate = formatMatrixNotePreviewDate(note.due_date);
  if (note.due_date < today) {
    return `Überfällig · ${dueDate}`;
  }
  if (note.due_date === today) {
    return "Heute fällig";
  }
  return `Fällig: ${dueDate}`;
}

function formatMatrixNotePreviewDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : value;
}

function upsertMatrixSiteNote(notes: DashboardNote[], note: DashboardNote): DashboardNote[] {
  return notes.some((entry) => entry.id === note.id)
    ? notes.map((entry) => entry.id === note.id ? note : entry)
    : [...notes, note];
}

function sortMatrixSiteNotes(notes: DashboardNote[], mode: MatrixNoteMode): DashboardNote[] {
  return notes.slice().sort((first, second) => {
    if (mode === "completed") {
      return compareNullableMatrixNoteDateTimeDesc(
        first.completed_at ?? first.updated_at,
        second.completed_at ?? second.updated_at,
      ) || second.id - first.id;
    }
    if (first.due_date === null && second.due_date !== null) {
      return 1;
    }
    if (second.due_date === null && first.due_date !== null) {
      return -1;
    }
    if (first.due_date !== null && second.due_date !== null) {
      return first.due_date.localeCompare(second.due_date)
        || compareNullableMatrixNoteDateTimeDesc(first.updated_at, second.updated_at);
    }
    return compareNullableMatrixNoteDateTimeDesc(first.updated_at, second.updated_at) || second.id - first.id;
  });
}

function compareNullableMatrixNoteDateTimeDesc(first: string | null, second: string | null): number {
  if (first === null && second !== null) {
    return 1;
  }
  if (second === null && first !== null) {
    return -1;
  }
  if (first === null || second === null) {
    return 0;
  }
  return new Date(second).getTime() - new Date(first).getTime();
}

function getMatrixSiteNoteDueState(note: DashboardNote, today: string): "none" | "today" | "overdue" {
  if (note.completed || note.due_date === null) {
    return "none";
  }
  if (note.due_date < today) {
    return "overdue";
  }
  return note.due_date === today ? "today" : "none";
}

function formatMatrixSiteNoteDueLabel(note: DashboardNote, today: string): string {
  if (note.completed) {
    return note.completed_at
      ? `Erledigt ${new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" }).format(new Date(note.completed_at))}`
      : "Erledigt";
  }
  if (note.due_date === null) {
    return "Ohne Fälligkeitsdatum";
  }
  if (note.due_date < today) {
    return `Überfällig seit ${formatShortDate(note.due_date)}`;
  }
  if (note.due_date === today) {
    return "Heute fällig";
  }
  return `Fällig ${formatShortDate(note.due_date)}`;
}

function resolveInitialMatrixProjectManagerFilter(
  user: CurrentUser,
  projectManagers: MatrixPerson[],
  people: Person[],
): string {
  if (user.role !== "project_manager") {
    return "all";
  }
  if (user.person_id !== null && projectManagers.some((manager) => manager.id === user.person_id)) {
    return String(user.person_id);
  }

  const linkedPerson = user.person_id === null
    ? null
    : people.find((person) => person.id === user.person_id) ?? null;
  const identityCandidates = [
    linkedPerson?.short_code,
    linkedPerson ? calendarPersonCode(linkedPerson) : null,
    linkedPerson?.display_name,
    user.display_name,
    user.username,
  ];
  for (const identityCandidate of identityCandidates) {
    const identity = normalizeProjectManagerIdentity(identityCandidate);
    if (!identity) {
      continue;
    }
    const matchingManagers = projectManagers.filter((manager) => (
      projectManagerIdentityValues(manager).some((value) => normalizeProjectManagerIdentity(value) === identity)
    ));
    if (matchingManagers.length === 1) {
      return String(matchingManagers[0].id);
    }
  }
  return "all";
}

function initialMatrixProjectManagerFilterFromUser(user: CurrentUser | null): string {
  return user?.role === "project_manager" && user.person_id !== null
    ? String(user.person_id)
    : "all";
}

function projectManagerIdentityValues(manager: MatrixPerson): string[] {
  const calendarCode = calendarPersonCode(manager);
  return [manager.short_code, calendarCode, compactCodeFromText(calendarCode), manager.display_name];
}

function normalizeProjectManagerIdentity(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("de-DE")
    .replace(/[^a-z0-9]/g, "");
}

function getYearPlanningRange(referenceDate: string): PlanningRange {
  const year = Number(referenceDate.slice(0, 4));
  return {
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    label: `01.01.${year} - 31.12.${year}`,
  };
}

function siteCompactMeta(siteNumber: string | null, location: string | null): string {
  return [siteNumber, location || "Keine Adresse hinterlegt"].filter(Boolean).join(" · ");
}

function matrixSiteHasAddress(site: MatrixRow["site"]): boolean {
  return Boolean(site.location?.trim());
}

function projectManagerOptionsFromPeople(people: MatrixPerson[]): ProjectManagerOption[] {
  return people
    .map((person) => ({
      id: person.id,
      name: person.display_name,
      shortCode: calendarPersonCode(person),
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "de"));
}

function matrixProjectManagerPersonIdFromFilter(projectManagerFilter: string): number | undefined {
  if (projectManagerFilter === "all") {
    return undefined;
  }
  const personId = Number(projectManagerFilter);
  return Number.isFinite(personId) ? personId : undefined;
}

function groupMatrixRows(rows: MatrixRow[], projectManagerFilter: string): MatrixRowGroup[] {
  const filteredRows = projectManagerFilter === "all"
    ? rows
    : rows.filter((row) => String(row.site.project_manager_person_id ?? "") === projectManagerFilter);
  const sortedRows = filteredRows.slice().sort(compareMatrixRowsByNumber);
  if (projectManagerFilter !== "all") {
    return sortedRows.length
      ? [{ key: projectManagerFilter, label: "", rows: sortedRows, showHeading: true }]
      : [];
  }
  const groups = new Map<string, MatrixRowGroup>();
  sortedRows.forEach((row) => {
    const key = row.site.project_manager_person_id ? String(row.site.project_manager_person_id) : "unassigned";
    const label = row.site.project_manager?.display_name ?? "Ohne Projektleiter";
    const existing = groups.get(key);
    if (existing) {
      existing.rows.push(row);
      return;
    }
    groups.set(key, { key, label, rows: [row], showHeading: true });
  });
  return [...groups.values()].sort((left, right) => left.label.localeCompare(right.label, "de"));
}

function matrixGroupProjectManagerPersonId(group: MatrixRowGroup): number | null {
  const firstProjectManagerPersonId = group.rows[0]?.site.project_manager_person_id ?? null;
  if (firstProjectManagerPersonId === null) {
    return null;
  }
  return group.rows.every((row) => row.site.project_manager_person_id === firstProjectManagerPersonId)
    ? firstProjectManagerPersonId
    : null;
}

function compareMatrixRowsByNumber(left: MatrixRow, right: MatrixRow): number {
  return compareSiteNumbers(left.site.site_number, right.site.site_number)
    || left.site.name.localeCompare(right.site.name, "de")
    || left.site.id - right.site.id;
}

function compareSiteNumbers(left: string | null, right: string | null): number {
  const leftNumber = parseSiteNumber(left);
  const rightNumber = parseSiteNumber(right);
  if (leftNumber !== null && rightNumber !== null) {
    return leftNumber - rightNumber;
  }
  if (leftNumber !== null) {
    return -1;
  }
  if (rightNumber !== null) {
    return 1;
  }
  return (left ?? "").localeCompare(right ?? "", "de");
}

function parseSiteNumber(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const matches = value.match(/\d+/g);
  return matches?.length ? Number(matches[matches.length - 1]) : null;
}

function siteInfoDraftsFromRows(rows: MatrixRow[]): Record<number, string> {
  return Object.fromEntries(rows.map((row) => [row.site.id, row.site.info ?? ""]));
}

function dayColumnWidthClassName(date: string): string {
  return [
    "day-col-width",
    isWeekendDate(date) ? "weekend" : "",
  ].filter(Boolean).join(" ");
}

function typingPreviewTextForCell(preview: CellTypingPreview | null, siteId: number, date: string): string {
  return preview && preview.siteId === siteId && preview.date === date ? preview.text : "";
}

function dayHeaderClassName(date: string, today: string, holiday: HolidayInfo | null): string {
  return [
    "day-col",
    isWeekendDate(date) ? "weekend" : "",
    holiday ? "is-holiday" : "",
    isWeekStartDate(date) ? "is-week-start" : "",
    date === today ? "today" : "",
  ].filter(Boolean).join(" ");
}

function matrixCellClassName(
  cell: MatrixCell,
  today: string,
  isRangeSelected: boolean,
  isDragTarget: boolean,
  holiday: HolidayInfo | null,
  isResizePreview: boolean,
): string {
  return [
    "matrix-cell",
    isWeekendDate(cell.date) ? "weekend" : "",
    holiday ? "is-holiday" : "",
    isWeekStartDate(cell.date) ? "is-week-start" : "",
    cell.date === today ? "today" : "",
    cell.mark === "orange" ? "mark-orange" : "",
    isRangeSelected ? "is-range-selected" : "",
    isDragTarget ? "is-drag-target" : "",
    isResizePreview ? "is-resize-preview" : "",
  ].filter(Boolean).join(" ");
}

function matrixAddSiteCellClassName(date: string, today: string, holiday: HolidayInfo | null): string {
  return [
    "matrix-cell",
    "matrix-add-site-day",
    isWeekendDate(date) ? "weekend" : "",
    holiday ? "is-holiday" : "",
    isWeekStartDate(date) ? "is-week-start" : "",
    date === today ? "today" : "",
  ].filter(Boolean).join(" ");
}

function isWeekStartDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).getDay() === 1;
}

function nextMatrixCellMark(current: MatrixCellMark | null): MatrixCellMark | null {
  return current === "orange" ? null : "orange";
}

function matrixCellMarkTargets(row: MatrixRow, cell: MatrixCell, range: CellRange | null): MatrixCell[] {
  if (!range || range.siteId !== row.site.id || cell.date < range.startDate || cell.date > range.endDate) {
    return [cell];
  }
  return row.cells.filter((target) => target.date >= range.startDate && target.date <= range.endDate);
}

function isCellInCellRange(siteId: number, dayIndex: number, range: CellRange | null): boolean {
  return Boolean(range && range.siteId === siteId && dayIndex >= range.startIndex && dayIndex <= range.endIndex);
}

function isAssignmentDragTarget(siteId: number, dayIndex: number, target: AssignmentDragTarget | null): boolean {
  return Boolean(target && target.siteId === siteId && target.dayIndex === dayIndex);
}

function buildCellRange(start: SelectionCell, end: SelectionCell, visibleDays: MatrixResponse["days"]): CellRange {
  const startIndex = Math.min(start.dayIndex, end.dayIndex);
  const endIndex = Math.max(start.dayIndex, end.dayIndex);
  const dates = visibleDays.slice(startIndex, endIndex + 1).map((day) => day.date);
  return {
    siteId: start.siteId,
    startDate: dates[0] ?? start.date,
    endDate: dates.at(-1) ?? end.date,
    startIndex,
    endIndex,
    dates,
  };
}

function rangeFromDates(siteId: number, startDate: string, endDate: string, visibleDays: MatrixResponse["days"]): CellRange {
  const [sortedStartDate, sortedEndDate] = sortDates(startDate, endDate);
  const startIndex = Math.max(0, visibleDays.findIndex((day) => day.date === sortedStartDate));
  const endIndex = Math.max(startIndex, visibleDays.findIndex((day) => day.date === sortedEndDate));
  return {
    siteId,
    startDate: sortedStartDate,
    endDate: sortedEndDate,
    startIndex,
    endIndex,
    dates: visibleDays.slice(startIndex, endIndex + 1).map((day) => day.date),
  };
}

function sortDates(left: string, right: string): [string, string] {
  return left <= right ? [left, right] : [right, left];
}

function assignmentRunSpan(cells: MatrixCell[], cellIndex: number, assignmentId: number): number {
  const cell = cells[cellIndex];
  const assignment = cell?.assignments.find((item) => item.id === assignmentId);
  if (!cell || !assignment) {
    return 0;
  }
  const signature = assignmentVisualSignature(cell, assignment);
  const previousCell = cells[cellIndex - 1];
  const previousAssignment = previousCell?.assignments.find((item) => item.id === assignmentId);
  if (previousCell && previousAssignment && assignmentVisualSignature(previousCell, previousAssignment) === signature) {
    return 0;
  }
  let span = 1;
  for (let index = cellIndex + 1; index < cells.length; index += 1) {
    const nextCell = cells[index];
    const nextAssignment = nextCell.assignments.find((item) => item.id === assignmentId);
    if (!nextAssignment || assignmentVisualSignature(nextCell, nextAssignment) !== signature) {
      break;
    }
    span += 1;
  }
  return span;
}

type AssignmentRunLayout = {
  layersByRunKey: Map<string, number>;
  maxLayers: number;
  spansByRunKey: Map<string, number>;
};

function buildAssignmentRunLayout(cells: MatrixCell[]): AssignmentRunLayout {
  const layerEndIndexes: number[] = [];
  const layersByRunKey = new Map<string, number>();
  const spansByRunKey = new Map<string, number>();

  cells.forEach((cell, cellIndex) => {
    cell.assignments.forEach((assignment) => {
      const span = assignmentRunSpan(cells, cellIndex, assignment.id);
      if (span === 0) {
        return;
      }

      const endIndex = cellIndex + span - 1;
      let layer = 0;
      while (layerEndIndexes[layer] !== undefined && layerEndIndexes[layer] >= cellIndex) {
        layer += 1;
      }
      layerEndIndexes[layer] = endIndex;
      const runKey = assignmentRunKey(assignment.id, cellIndex);
      layersByRunKey.set(runKey, layer);
      spansByRunKey.set(runKey, span);
    });
  });

  return {
    layersByRunKey,
    maxLayers: Math.max(1, layerEndIndexes.length),
    spansByRunKey,
  };
}

function assignmentRunKey(assignmentId: number, cellIndex: number): string {
  return `${assignmentId}:${cellIndex}`;
}

function isFullAssignmentDrag(drag: AssignmentDragState): boolean {
  return drag.segmentStartDate === drag.assignment.start_date && drag.segmentEndDate === drag.assignment.end_date;
}

function resizeStateForTarget(resize: AssignmentResizeState, target: AssignmentDragTarget | null): AssignmentResizeState {
  if (!target || target.siteId !== resize.siteId) {
    return resize;
  }
  if (resize.edge === "start") {
    return {
      ...resize,
      previewStartDate: target.date <= resize.originalEndDate ? target.date : resize.originalEndDate,
    };
  }
  return {
    ...resize,
    previewEndDate: target.date >= resize.originalStartDate ? target.date : resize.originalStartDate,
  };
}

function assignmentAbsenceConflict(cell: MatrixCell, assignment: MatrixAssignment): MatrixCell["absences"][number] | null {
  if (cell.conflict_level === "none") {
    return null;
  }
  const matchingAbsences = cell.absences
    .filter((absence) => absence.person.id === assignment.person.id)
    .sort((left, right) => matrixAbsenceTypePriority(left.absence_type) - matrixAbsenceTypePriority(right.absence_type));
  return matchingAbsences[0] ?? null;
}

function assignmentVisualSignature(cell: MatrixCell, assignment: MatrixAssignment): string {
  const absenceConflict = assignmentAbsenceConflict(cell, assignment);
  return absenceConflict ? "absence-" + absenceConflict.absence_type : "normal";
}

function matrixAbsenceTypePriority(absenceType: AbsenceType): number {
  if (absenceType === "sick" || absenceType === "vacation") {
    return 0;
  }
  if (absenceType === "school" || absenceType === "free") {
    return 1;
  }
  return 2;
}

function assignmentChipClassName(
  span: number,
  hasAbsenceConflict: boolean,
  isResizing: boolean,
  isExternalPerson: boolean,
  isSelfPlanned: boolean,
): string {
  return [
    "person-chip",
    span > 1 ? "is-assignment-run" : "",
    isSelfPlanned ? "is-self-planned" : "",
    isExternalPerson ? "is-external-person" : "",
    hasAbsenceConflict ? "is-absence-conflict" : "",
    isResizing ? "is-resizing" : "",
  ].filter(Boolean).join(" ");
}

function isAssignmentResizeEdgeVisible(
  cells: MatrixCell[],
  cellIndex: number,
  assignment: MatrixAssignment,
  span: number,
  edge: AssignmentResizeEdge,
): boolean {
  if (edge === "start") {
    return cells[cellIndex]?.date === assignment.start_date;
  }
  return cells[cellIndex + span - 1]?.date === assignment.end_date;
}

function assignmentChipTitle(assignment: MatrixAssignment, absenceConflict: MatrixCell["absences"][number] | null, isEditable: boolean): string {
  const actionHint = isEditable ? " - ziehen zum Verschieben, Shift+Ziehen kopiert, Rechtsklick entfernt den ganzen Einsatz" : "";
  const selfPlannedHint = assignment.assignment_type === "self_planned" ? " - vom Monteur selbst nachgetragen" : "";
  if (!absenceConflict) {
    return `${assignment.person.display_name}${selfPlannedHint}${actionHint}`;
  }
  return `${assignment.person.display_name}${selfPlannedHint} - Konflikt: ${absenceTypeLabels[absenceConflict.absence_type]} am Einsatztag${actionHint}`;
}

function projectManagerCode(person: MatrixPerson | null): string {
  if (!person) {
    return "";
  }
  return person.display_name.trim() || compactCodeFromText(calendarPersonCode(person));
}

function projectManagerFilterLabel(manager: ProjectManagerOption): string {
  return manager.name.trim() || compactCodeFromText(manager.shortCode);
}

function compactCodeFromText(value: string): string {
  const parts = value.split(/[.\s-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 1)}${parts[1].slice(0, 1)}`.toUpperCase();
  }
  const letters = value.replace(/[^A-Za-zÄÖÜäöüß]/g, "");
  return letters.slice(0, 2).toUpperCase();
}

function matrixInfoDisplayValue(value: string): string {
  return value.trim().toLowerCase() === "info" ? "" : value;
}

function matrixInfoTextClassName(value: string): string {
  const length = value.trim().length;
  if (length > 130) {
    return "info-text-extreme";
  }
  if (length > 90) {
    return "info-text-very-long";
  }
  if (length > 55) {
    return "info-text-long";
  }
  return "";
}

function findMatrixCellAtPoint(x: number, y: number): AssignmentDragTarget | null {
  const element = document.elementsFromPoint(x, y).find((item): item is HTMLElement => {
    return item instanceof HTMLElement && Boolean(item.dataset.matrixSiteId && item.dataset.matrixDate);
  });
  if (!element?.dataset.matrixSiteId || !element.dataset.matrixDate) {
    return null;
  }
  return {
    siteId: Number(element.dataset.matrixSiteId),
    date: element.dataset.matrixDate,
    dayIndex: Number(element.dataset.matrixDayIndex ?? 0),
  };
}

function inclusiveDateDistance(startDate: string, endDate: string): number {
  return Math.max(1, Math.round((isoDateToTime(endDate) - isoDateToTime(startDate)) / DAY_IN_MS) + 1);
}

function addIsoDays(value: string, days: number): string {
  const date = new Date(isoDateToTime(value));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function activeAbsencesForDay(absences: Absence[], date: string): Absence[] {
  return absences
    .filter((absence) => absence.status === "active" && absence.start_date <= date && absence.end_date >= date)
    .sort(comparePlanningAbsences);
}

function activeAbsencesForPersonOnDay(absences: Absence[], personId: number, date: string): Absence[] {
  return activeAbsencesForDay(absences, date).filter((absence) => absence.person_id === personId);
}

function buildAbsencePlanningItemsByDate(
  absences: Absence[],
  operationalAbsences: OperationalAbsence[],
  days: MatrixDay[],
  peopleById: ReadonlyMap<number, Person>,
): Map<string, PlanningAbsenceItem[]> {
  const bestAbsencesByDate = new Map<string, Map<number, Absence>>();
  days.forEach((day) => bestAbsencesByDate.set(day.date, new Map()));

  absences.forEach((absence) => {
    if (absence.status !== "active") {
      return;
    }
    days.forEach((day) => {
      if (absence.start_date > day.date || absence.end_date < day.date) {
        return;
      }
      const bestAbsenceByPerson = bestAbsencesByDate.get(day.date);
      if (!bestAbsenceByPerson) {
        return;
      }
      const current = bestAbsenceByPerson.get(absence.person_id);
      if (!current || absenceTypeSortPriority(absence) < absenceTypeSortPriority(current)) {
        bestAbsenceByPerson.set(absence.person_id, absence);
      }
    });
  });

  const operationalAbsencesByDate = new Map<string, OperationalAbsence[]>();
  operationalAbsences.forEach((absence) => {
    if (!bestAbsencesByDate.has(absence.date)) {
      return;
    }
    operationalAbsencesByDate.set(absence.date, [
      ...(operationalAbsencesByDate.get(absence.date) ?? []),
      absence,
    ]);
  });

  return new Map(days.map((day) => {
    const classicItems: PlanningClassicAbsenceItem[] = Array.from(bestAbsencesByDate.get(day.date)?.values() ?? [])
      .map((absence) => {
        const person = peopleById.get(absence.person_id);
        return {
          kind: "classic",
          absence,
          personLabel: absencePersonLabel(person),
          personName: person?.display_name ?? "Person",
        };
      });
    const operationalItems: PlanningOperationalAbsenceItem[] = (operationalAbsencesByDate.get(day.date) ?? [])
      .map((absence) => ({
        kind: "operational",
        operationalAbsence: absence,
        personLabel: absence.project_manager.display_name,
        personName: absence.project_manager.display_name,
      }));
    const items = sortPlanningAbsenceEntries([...operationalItems, ...classicItems]);
    return [day.date, items];
  }));
}

function absenceTypeSortPriority(absence: Absence): number {
  return planningAbsenceTypePriority(absence.absence_type);
}

function absencePersonLabel(person: Person | undefined): string {
  if (person?.user_roles?.includes("project_manager")) {
    return projectManagerCode(person);
  }
  return person ? calendarPersonCode(person) : "Person";
}

function absencePlanningTitle(item: PlanningAbsenceItem): string {
  if (item.kind === "operational") {
    const timeRange = formatOperationalAbsenceTimeRange(item.operationalAbsence);
    return `${item.personName}: Betriebliche Abwesenheit ${formatOperationalAbsenceDate(item.operationalAbsence.date)} · ${timeRange}`;
  }
  return `${item.personName}: ${absenceTypeLabels[item.absence.absence_type]} ${formatAbsenceDateRange(item.absence)}`;
}

function absencePlanningBlockClassName(item: PlanningAbsenceItem): string {
  if (item.kind === "operational") {
    return "absence-planning-chip operational-absence-chip";
  }
  return [
    "absence-planning-chip",
    `absence-block-${item.absence.absence_type}`,
    item.absence.status === "cancelled" ? "is-cancelled" : "",
  ].filter(Boolean).join(" ");
}

function absenceOverflowItemClassName(item: PlanningAbsenceItem): string {
  if (item.kind === "operational") {
    return "absence-overflow-item operational-absence-overflow";
  }
  return [
    "absence-overflow-item",
    `absence-overflow-${item.absence.absence_type}`,
    item.absence.status === "cancelled" ? "is-cancelled" : "",
  ].filter(Boolean).join(" ");
}

function matrixAbsenceCellClassName(date: string, today: string, holiday: HolidayInfo | null): string {
  return [
    "matrix-cell",
    "matrix-absence-cell",
    isWeekendDate(date) ? "weekend" : "",
    holiday ? "is-holiday" : "",
    isWeekStartDate(date) ? "is-week-start" : "",
    date === today ? "today" : "",
  ].filter(Boolean).join(" ");
}

function comparePlanningAbsences(left: Absence, right: Absence): number {
  return left.start_date.localeCompare(right.start_date)
    || left.end_date.localeCompare(right.end_date)
    || left.person_id - right.person_id
    || left.id - right.id;
}

function planningAbsenceItemKey(item: PlanningAbsenceItem): string {
  return item.kind === "operational"
    ? `operational-${item.operationalAbsence.id}`
    : `absence-${item.absence.id}`;
}

function formatOperationalAbsenceTimeRange(absence: OperationalAbsence): string {
  if (!absence.start_time || !absence.end_time) {
    return "Keine Angabe";
  }
  return `${absence.start_time.slice(0, 5)} – ${absence.end_time.slice(0, 5)}`;
}

function formatOperationalAbsenceDate(value: string): string {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}.${month}.${year}` : value;
}

function formatOperationalAbsenceSite(absence: OperationalAbsence): string {
  if (!absence.site) {
    return "Keine Angabe";
  }
  return absence.site.site_number
    ? `${absence.site.site_number} – ${absence.site.name}`
    : absence.site.name;
}

function formatAbsenceDateRange(absence: Absence): string {
  if (absence.start_date === absence.end_date) {
    return formatShortDate(absence.start_date);
  }
  return `${formatShortDate(absence.start_date)} - ${formatShortDate(absence.end_date)}`;
}

function formatShortDate(value: string): string {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "short" }).format(new Date(`${value}T00:00:00`));
}

function isoDateToTime(value: string): number {
  const [year, month, day] = value.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function entriesFromCell(cell: MatrixCell): DraftEntry[] {
  return cell.assignments.map((assignment) => ({
    key: `p-${assignment.person.id}`,
    label: calendarPersonCode(assignment.person),
    person_id: assignment.person.id,
  }));
}

function addDraftEntry(entries: DraftEntry[], entry: DraftEntry): DraftEntry[] {
  if (entries.some((item) => item.key === entry.key)) {
    return entries;
  }
  return [...entries, entry];
}

function upsertPerson(people: Person[], person: Person): Person[] {
  const exists = people.some((item) => item.id === person.id);
  const next = exists
    ? people.map((item) => item.id === person.id ? person : item)
    : [...people, person];
  return next.sort(compareAssignmentPeople);
}

function isAssignmentSuggestionPerson(person: Person): boolean {
  if (!person.is_active || person.deleted_at) return false;
  if (person.person_type !== "internal") return true;
  // Match the employee directory: internal people without a login are workers too.
  const roles = person.user_roles ?? [];
  return !roles.some((role) => role === "project_manager" || role === "office" || role === "admin");
}

function personMatchesQuery(person: Person, query: string): boolean {
  return [
    person.display_name,
    person.first_name,
    person.last_name,
    person.short_code,
    calendarPersonCode(person),
  ].some((value) => value.toLowerCase().includes(query));
}

function compareAssignmentPeople(left: Person, right: Person): number {
  const typePriority = personTypePriority(left.person_type) - personTypePriority(right.person_type);
  return typePriority || left.display_name.localeCompare(right.display_name);
}

function personTypePriority(personType: Person["person_type"]): number {
  return personType === "internal" ? 0 : 1;
}

function toMatrixEntryInput(entry: DraftEntry): MatrixEntryInput {
  return entry.person_id ? { person_id: entry.person_id } : { external_name: entry.external_name };
}

function sameEntries(left: DraftEntry[], right: DraftEntry[]): boolean {
  return (
    JSON.stringify(left.map(toMatrixEntryInput))
    === JSON.stringify(right.map(toMatrixEntryInput))
  );
}

function cellKey(siteId: number, date: string): CellKey {
  return `${siteId}-${date}`;
}

function readApiError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) {
    return fallback;
  }
  if (typeof error.detail === "string") {
    return error.detail;
  }
  const conflictMessage = readConflictDetail(error.detail);
  if (conflictMessage) {
    return conflictMessage;
  }
  return error.message;
}

function readConflictDetail(detail: unknown): string | null {
  if (!isRecord(detail)) {
    return null;
  }
  const blockers = Array.isArray(detail.blockers) ? detail.blockers : [];
  const warnings = Array.isArray(detail.warnings) ? detail.warnings : [];
  const messages = [...blockers, ...warnings]
    .map(formatConflictMessage)
    .filter(Boolean);
  if (messages.length > 0) {
    return `Nicht gespeichert: ${messages.slice(0, 2).join(" ")}`;
  }
  return typeof detail.message === "string" ? detail.message : null;
}

function formatConflictMessage(item: unknown): string {
  if (!isRecord(item) || typeof item.message !== "string") {
    return "";
  }
  const date = typeof item.date === "string" ? ` (${formatConflictDate(item.date)})` : "";
  return `${humanConflictMessage(item)}${date}`;
}

function humanConflictMessage(item: Record<string, unknown>): string {
  if (item.code === "absence_vacation") {
    return "Die Person hat Urlaub und kann nicht eingeplant werden.";
  }
  if (item.code === "absence_sick") {
    return "Die Person ist krankgemeldet und kann nicht eingeplant werden.";
  }
  if (item.code === "too_many_assignments") {
    return "Die Person hat an diesem Tag bereits zwei Einsaetze.";
  }
  if (item.code === "person_inactive") {
    return "Diese Person ist deaktiviert und darf nicht eingeplant werden.";
  }
  if (item.code === "site_completed_or_deleted") {
    return "Diese Baustelle ist abgeschlossen oder geloescht.";
  }
  return String(item.message);
}

function formatConflictDate(value: string): string {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "short" }).format(new Date(`${value}T00:00:00`));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
