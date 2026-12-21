import { createContext, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ChevronDown, ChevronUp, History, LoaderCircle, RotateCcw, X } from "lucide-react";
import { loadCompatiblePdfJs } from "../../lib/pdfJsCompatibility";
import type { ProjectFolderDocumentItem } from "../../types/site";
import { defaults, isNote, preferencesFor, selectedTextMarks, type Preferences, type Tool } from "./annotations";
import { appendPdfs, changeDraft, changePage, editor, finishDraft, historyStep, NOTE_OVERFLOW_MESSAGE, record, remove, replace, type Draft, type Editor, type PageChange } from "./editor";
import { pageUpdate } from "./pageLayout";
import {
  closeTab, documentKey, hasChanges, mapAttachments, openPdfWindow, receivePdfRequests, rememberTab, restoreEditor,
  tabChanged, tabLocation, type PdfDocument, type PdfWindowState, type ViewerSource,
} from "./pdfWindow";
import { PdfFileBrowser } from "./PdfFileBrowser";
import { readPdfCopy, type PdfCopy } from "./pdfFolders";
import { PdfTabs } from "./PdfTabs";
import { checkAttachmentLimits, checkAttachments, usePdfAttachments } from "./pdfAttachments";
import { ocrKey, type OcrPage, type OcrTarget } from "./ocrLayout";
import { usePdfOcr } from "./usePdfOcr";
import { AnnotationLayer, type Entry } from "./AnnotationLayer";
import { PdfPages, type PdfPagesNavigation, type PdfPagesProps } from "./PdfPages";
import { PdfToolbar } from "./PdfToolbar";
import { printPdf } from "./pdfPrint";
import { projectPdfApi, type PdfSource, type Version } from "./projectPdfApi";
import { pdfZoomShortcut, readPdfZoom, writePdfZoom, type PdfZoom } from "./zoom";
import "./ProjectPdfViewer.css";

// Only visible annotations subscribe to editor changes. Typing in a long document
// must not rebuild every page and thumbnail placeholder on each keystroke.
const Pages = memo(PdfPages);
const Overlay = createContext<PdfPagesProps["renderOverlay"]>(() => null);
const renderPage: PdfPagesProps["renderOverlay"] = (...args) => (
  <Overlay.Consumer>{render => render(...args)}</Overlay.Consumer>
);

type ViewerProps = PdfDocument & {
  initial?: PdfWindowState;
  onWindowReady?: (success: boolean) => void;
  onClose: () => void;
  onSaved: (item: ProjectFolderDocumentItem, active: PdfDocument) => void;
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Die PDF-Anfrage ist fehlgeschlagen.";
}

// On macOS Control-click starts with a primary pointerdown, before contextmenu.
// In particular, the eraser must never act on that first event.
function macControlClick(event: MouseEvent) {
  return event.button === 0 && event.ctrlKey && navigator.platform.startsWith("Mac");
}

// Portal events otherwise reach the upload target of the project folder underneath.
function blockFolderDrop(event: DragEvent) {
  event.stopPropagation();
  if (event.dataTransfer.types.includes("Files")) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  }
}

function formatVersion(v: Version) {
  return v.modified ? new Date(v.modified).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" }) : "Version " + v.id;
}

export default function ProjectPdfViewer({ initial, onWindowReady, onSaved, onClose, ...origin }: ViewerProps) {
  const [state, setState] = useState<PdfWindowState>(() => initial ?? {
    userId: origin.userId, tabs: [{ document: origin }], active: 0,
  });
  const active = state.tabs[state.active].document;
  const [focusTab, setFocusTab] = useState(false);
  // Keep the inbox alive while switching between keyed editors.
  const [requests, setRequests] = useState<PdfDocument[]>([]);
  const detached = !!onWindowReady;
  useLayoutEffect(() => {
    if (detached) return receivePdfRequests(state.userId, next => setRequests(queue => [...queue, next]));
  }, [detached, state.userId]);
  useEffect(() => {
    if (detached) document.title = active.item.name;
  }, [detached, active.item.name]);

  return <PdfEditor key={documentKey(active)} state={state} focusTab={focusTab}
    requested={requests[0]} onConsume={() => setRequests(queue => queue.slice(1))}
    onChange={(next, keyboard = false) => { setFocusTab(keyboard); setState(next); }}
    onWindowReady={onWindowReady} onClose={onClose} onSaved={saved => onSaved(saved, active)} />;
}

function PdfEditor({ state, focusTab, requested, onConsume, onChange, onWindowReady, onSaved, onClose }: Pick<ViewerProps, "onWindowReady" | "onClose"> & {
  state: PdfWindowState; focusTab: boolean; onChange: (state: PdfWindowState, keyboard?: boolean) => void;
  requested?: PdfDocument; onConsume: () => void;
  onSaved: (saved: ProjectFolderDocumentItem) => void;
}) {
  const { document: active, snapshot: initial } = state.tabs[state.active];
  const { userId, siteId, folderKey, item } = active;
  const dialog = useRef<HTMLDialogElement>(null);
  const navigation = useRef<PdfPagesNavigation | null>(null);
  const api = useMemo(() => projectPdfApi(siteId, folderKey, item.id), [siteId, folderKey, item.id]);
  const [source, setSource] = useState<ViewerSource | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [fileRequest, setFileRequest] = useState<{ controller: AbortController; message: string } | null>(null);
  const [preview, setPreview] = useState<{ file: PdfSource; version: Version } | null>(initial?.preview ?? null);
  const [openingWindow, setOpeningWindow] = useState<AbortController | null>(null);
  const initialPage = useRef(initial?.page);
  const initialOcr = useRef(initial?.ocrPages);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [working, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const printRequest = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const restoring = !!initial && !source && !error;
  const busy = working || printing || !!openingWindow || !!fileRequest || restoring;
  const [notice, setNotice] = useState("");
  const ocr = usePdfOcr({ userId, siteId, folderKey, itemId: item.id }, setNotice, setError);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(1);
  const [sourceCount, setSourceCount] = useState(0);
  const [zoom, setZoom] = useState(() => initial?.zoom ?? readPdfZoom(userId));
  const [scale, setScale] = useState(typeof zoom === "number" ? zoom : 1);
  const changeZoom = useCallback((next: PdfZoom) => {
    setZoom(next);
    writePdfZoom(userId, next);
  }, [userId]);
  const zoomFromControls = useCallback((next: PdfZoom) => {
    if (zoom === next) return;
    navigation.current?.anchorZoom();
    changeZoom(next);
  }, [zoom, changeZoom]);
  const [thumbnails, setThumbnails] = useState(initial?.thumbnails ?? true);
  const [tool, setTool] = useState<Tool>(initial?.tool ?? "highlight");
  const [measureRatio, setMeasureRatio] = useState<number | null>(initial?.measureRatio ?? null);
  const [prefs, setPrefs] = useState(initial?.prefs ?? defaults);
  const [edit, setEdit] = useState(() => editor([]));
  const count = sourceCount && !preview && edit.layout ? edit.layout.length : sourceCount;
  const readAttachments = usePdfAttachments(edit);
  const savedAttachments = source?.savedAttachments ?? 0;
  const hasNewPages = edit.attachments.length > savedAttachments;
  const selected = edit.items[edit.selected];
  const dirty = source ? hasChanges(source, edit) : tabChanged(state.tabs[state.active]);
  const anyDirty = dirty || state.tabs.some((tab, index) => index !== state.active && tabChanged(tab));
  const canEdit = Boolean(source && !busy && !preview);
  const marking = canEdit && tool === "highlight";
  const activeItems = preview?.file.annotations ?? edit.items;
  const byPage = useMemo(() => {
    const pages = new Map<number, Entry[]>();
    activeItems.forEach((value, index) => {
      if (!pages.has(value.page)) pages.set(value.page, []);
      pages.get(value.page)!.push({ index, value });
    });
    return pages;
  }, [activeItems]);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => {
      printRequest.current?.abort();
      modal.close();
    };
  }, []);
  useEffect(() => () => openingWindow?.abort(), [openingWindow]);
  useEffect(() => () => fileRequest?.controller.abort(), [fileRequest]);
  useEffect(() => {
    if (focusTab && !restoring) dialog.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [focusTab, restoring]);
  useEffect(() => {
    // Closing a popover can put focus on the document body, outside the dialog.
    const modal = dialog.current;
    function viewerKey(event: globalThis.KeyboardEvent) {
      if (!modal?.open || event.defaultPrevented) return;
      if (event.target !== document.body && !(event.target instanceof Node && modal.contains(event.target))) return;
      // WebKit can navigate back even with a modal open. Let the focused
      // thumbnail or annotation handle the key without leaving the viewer.
      if (event.key === "Backspace") {
        const target = event.target;
        if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
          (target instanceof HTMLElement && target.isContentEditable))) event.preventDefault();
        return;
      }
      const next = pdfZoomShortcut(event, scale);
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      if (count && !busy) zoomFromControls(next);
    }
    document.addEventListener("keydown", viewerKey, true);
    return () => document.removeEventListener("keydown", viewerKey, true);
  }, [busy, count, scale, zoomFromControls]);
  useEffect(() => {
    const controller = new AbortController();
    void loadCompatiblePdfJs().catch(() => undefined);
    async function load() {
      if (initial) {
        // Let StrictMode discard its first mount before starting any PDF.js workers.
        await Promise.resolve();
        if (controller.signal.aborted) return;
        const restored = await restoreEditor(initial.edit, files => readAttachments(files, controller.signal));
        if (controller.signal.aborted) return;
        setSource(initial.source);
        setEdit(restored);
        return;
      }
      const file = await api.read(controller.signal);
      if (controller.signal.aborted) return;
      setSource(file);
      setEdit(editor(file.annotations));
    }
    void load().catch(reason => {
      if (!controller.signal.aborted) setError(errorText(reason));
    });
    return () => controller.abort();
  }, [api, reload, initial, readAttachments]);
  useLayoutEffect(() => {
    if (!initialPage.current || (!count && !error)) return;
    if (count) navigation.current?.goTo(initialPage.current, initial?.center);
    initialPage.current = undefined;
    onWindowReady?.(!!count);
  }, [count, error, initial, onWindowReady]);
  useEffect(() => {
    if (!versionsOpen) return;
    const controller = new AbortController();
    api.versions(controller.signal).then(list => {
      if (!controller.signal.aborted) setVersions(list);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      setError(errorText(reason));
      setVersionsOpen(false);
    });
    return () => controller.abort();
  }, [api, versionsOpen]);
  useEffect(() => {
    if (!anyDirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyDirty, busy]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function snapshotTabs() {
    // A rapid second switch during hydration must retain the full incoming state.
    if (!source || initialPage.current) return state;
    return rememberTab(state, {
      source, preview, edit: mapAttachments(edit, part => part.file),
      page, center: navigation.current?.centerOfView(page), zoom, thumbnails, measureRatio, prefs, tool,
      ocrPages: ocr.layers.size ? navigation.current?.sourcePages.map(target => ocr.layers.get(ocrKey(target))) : undefined,
    });
  }

  function canLeaveTab() {
    if (!ocr.progress) return true;
    if (!window.confirm("Laufende Texterkennung abbrechen und den Tab wechseln? Bereits erkannte Seiten bleiben erhalten.")) return false;
    ocr.stop();
    return true;
  }

  function selectTab(index: number, keyboard = false) {
    if (busy) return;
    if (index === state.active) {
      setFilesOpen(false);
      return;
    }
    if (canLeaveTab()) onChange({ ...snapshotTabs(), active: index }, keyboard);
  }

  function dismissTab(index: number, keyboard = false) {
    if (busy) return;
    const tab = state.tabs[index];
    if ((index === state.active ? dirty : tabChanged(tab)) &&
        !window.confirm(`Ungespeicherte Änderungen an „${tab.document.item.name}“ verwerfen und Tab schließen?\n${tabLocation(tab.document)}`)) return;
    const next = closeTab(state, index);
    if (next) onChange(next, keyboard);
    else onClose();
  }

  async function openDocument(next: PdfDocument) {
    if (busy) return;
    const key = documentKey(next);
    const existing = state.tabs.findIndex(tab => documentKey(tab.document) === key);
    if (existing >= 0) return selectTab(existing);
    if (!canLeaveTab()) return;
    const request = new AbortController();
    setFileRequest({ controller: request, message: "PDF wird geöffnet …" });
    setError("");
    setNotice("");
    try {
      const file = await projectPdfApi(next.siteId, next.folderKey, next.item.id).read(request.signal);
      if (request.signal.aborted) return;
      const current = snapshotTabs();
      const snapshot = {
        source: file, preview: null, edit: editor<File>(file.annotations), page: 1, zoom: readPdfZoom(userId),
        thumbnails: true, measureRatio: null, prefs: defaults, tool: "highlight" as const,
      };
      onChange({ ...current, tabs: [...current.tabs, { document: next, snapshot }], active: current.tabs.length });
    } catch (reason) {
      if (!request.signal.aborted) setError(errorText(reason));
    } finally {
      setFileRequest(null);
    }
  }

  useEffect(() => {
    // Let the current operation finish before capturing its edits and position.
    if (!requested || busy || (!count && !error)) return;
    onConsume();
    void openDocument(requested);
  });

  async function detach() {
    if (onWindowReady || !source || !count || busy || ocr.progress) return;
    const request = new AbortController();
    setOpeningWindow(request);
    setError("");
    setNotice("");
    try {
      await openPdfWindow(snapshotTabs(), request.signal);
      onClose();
    } catch (reason) {
      if (!request.signal.aborted) setError(errorText(reason));
    } finally {
      setOpeningWindow(null);
    }
  }

  function close() {
    if (fileRequest) {
      fileRequest.controller.abort();
      return;
    }
    if (openingWindow) {
      openingWindow.abort();
      return;
    }
    if (printing) {
      printRequest.current?.abort();
      setPrinting(false);
      return;
    }
    if (busy) return;
    if (anyDirty) {
      const files = state.tabs.filter((tab, i) => i === state.active ? dirty : tabChanged(tab));
      const names = files.map(tab => tab.document.item.name + " · " + tabLocation(tab.document)).join("\n");
      if (!window.confirm("Ungespeicherte Änderungen verwerfen und den PDF-Viewer schließen?\n\n" + names)) return;
    }
    onClose();
  }

  function complete() {
    try {
      const completed = finishDraft(edit);
      if (error === NOTE_OVERFLOW_MESSAGE) setError("");
      setEdit(completed);
      return completed;
    } catch (reason) {
      setError(errorText(reason));
      return null;
    }
  }

  function onDraft(draft: Draft | null) {
    if (!draft && error === NOTE_OVERFLOW_MESSAGE) setError("");
    if (draft && !edit.draft) setPrefs(preferencesFor(draft.value, prefs));
    const next = { ...edit, draft, selected: -1 };
    setEdit(draft ? changeDraft(next, draft.value) : next);
  }

  function setStyle(change: Partial<Preferences>) {
    setPrefs({ ...prefs, ...change });
    if (edit.draft) {
      setEdit(changeDraft(edit, { ...edit.draft.value, ...change }));
      dialog.current?.querySelector("textarea")?.focus({ preventScroll: true });
    } else if (selected) {
      if (isNote(selected) || selected.kind === "measure") return;
      const value = selected.kind === "highlight" ? { ...selected, color: change.marker ?? selected.color } : { ...selected, ...change };
      setEdit(replace(edit, edit.selected, value));
    }
  }

  function selectTool(next: Tool, ratio = measureRatio) {
    if (next === "measure" && ratio === null) return;
    const done = complete();
    if (!done) return;
    window.getSelection()?.removeAllRanges();
    setEdit({ ...done, selected: -1 });
    if (next === "measure") setMeasureRatio(ratio);
    setTool(next);
  }

  function highlight(event: MouseEvent) {
    if (!marking || event.button !== 0 || macControlClick(event)) return;
    const marks = selectedTextMarks(dialog.current!, prefs.marker);
    if (marks.length) setEdit(record(edit, [...edit.items, ...marks]));
  }

  // Keep the memoized page list independent of each keystroke in the current draft.
  const bindOcrRef = useRef<(pages: OcrTarget[]) => void>(null);
  const onOcrReady = useCallback((pages: OcrTarget[]) => bindOcrRef.current?.(pages), []);
  const pageChangeRef = useRef<(change: PageChange) => boolean>(null);
  const onPageChange = useCallback((change: PageChange) => pageChangeRef.current?.(change) ?? false, []);
  const appendRef = useRef<(input: File[] | PdfCopy) => void>(null);
  const onAppend = useCallback((input: File[] | PdfCopy) => appendRef.current?.(input), []);
  useLayoutEffect(() => {
    bindOcrRef.current = pages => {
      if (!source || preview) return;
      // On return from a version preview, cache indices belong to the last
      // save, even when extra pages have since been inserted or rearranged.
      const unsaved = edit.attachments.slice(savedAttachments).reduce((sum, pdf) => sum + pdf.document.numPages, 0);
      const savedPages = source.savedLayout?.map(entry => pages[entry.page - 1]) ?? pages.slice(0, pages.length - unsaved);
      // PDF.js assigns fresh IDs in the new window. Match physical pages before
      // applying the current order so undo and unsaved attachments still line up.
      if (initialOcr.current) {
        const layers = new Map<string, OcrPage>();
        initialOcr.current.forEach((layer, index) => {
          if (layer && pages[index]) layers.set(ocrKey(pages[index]), layer);
        });
        initialOcr.current = undefined;
        ocr.bind(source.etag, savedPages, false, layers);
      } else {
        ocr.bind(source.etag, savedPages);
      }
    };
    pageChangeRef.current = change => {
      if (!canEdit || !count) return false;
      const completed = complete();
      if (!completed) return false;
      window.getSelection()?.removeAllRanges();
      const updated = changePage(completed, count, change);
      if (updated === completed) return false;
      setEdit(updated);
      return true;
    };
    appendRef.current = async input => {
      if (!canEdit || !count) return;
      const request = new AbortController();
      const pending = edit.attachments.slice(savedAttachments);
      const local = Array.isArray(input);
      try {
        if (local) checkAttachments(input, pending);
        else checkAttachmentLimits([input.file], pending);
        const completed = complete();
        if (!completed) return;
        setFileRequest({ controller: request, message: "PDF wird angehängt …" });
        setError("");
        setNotice("");
        setVersionsOpen(false);
        const files = local ? input : [await readPdfCopy(input, request.signal)];
        if (!local) checkAttachments(files, pending);
        const added = await readAttachments(files, request.signal);
        setEdit(appendPdfs(completed, added, sourceCount));
        if (!local) {
          const pages = added[0].document.numPages;
          setNotice(`${pages} ${pages === 1 ? "Seite" : "Seiten"} als Kopie angehängt`);
        }
      } catch (reason) {
        if (!request.signal.aborted) setError(errorText(reason));
      } finally {
        setFileRequest(null);
      }
    };
  });

  function pageChanges(completed: Editor) {
    const files = completed.attachments.slice(savedAttachments);
    const added = files.reduce((total, part) => total + part.document.numPages, 0);
    return { files, ...pageUpdate(sourceCount, added, completed.layout, source?.savedLayout) };
  }

  async function printDocument() {
    const modal = dialog.current;
    if (!source || !modal || !count || busy) return;
    printRequest.current?.abort();
    const controller = new AbortController();
    printRequest.current = controller;
    const { signal } = controller;
    setPrinting(true);
    setError("");
    setNotice("");
    setVersionsOpen(false);
    try {
      // Snapshot the text being typed without committing it to the undo stack.
      const current = preview ? null : finishDraft(edit);
      const file = preview?.file ?? source;
      const items = current?.items ?? file.annotations;
      // The loaded bytes already contain all pages of a plain PDF. After a
      // save the viewer still holds the original bytes and separate attachments.
      const pdf = !items.length && !current?.layout && !current?.attachments.length
        ? new Blob([file.data], { type: "application/pdf" })
        : await api.printFile(file.etag, current?.items ?? [], signal, current ? pageChanges(current) : undefined, preview?.version.id);
      await printPdf(pdf, modal, signal);
    } catch (reason) {
      if (!signal.aborted) setError(errorText(reason));
    } finally {
      if (!signal.aborted) setPrinting(false);
    }
  }

  async function save(flatten: boolean) {
    if (!canEdit || !source || !count) return;
    const completed = complete();
    if (!completed || (!flatten && !hasNewPages && completed.layout === source.savedLayout && completed.items === source.annotations)) return;
    setBusy(true);
    setError("");
    setNotice("");
    setVersionsOpen(false);
    try {
      const savedPages = navigation.current?.pages;
      const changes = pageChanges(completed);
      const result = await api.save(source.etag, completed.items, flatten, changes);
      if (flatten) {
        setNotice("„" + result.item.name + "“ als feste Kopie gespeichert. Das Original bleibt unverändert.");
      } else {
        // Keep the already loaded pages visible without downloading the merged
        // document again. Further saves must only upload newly added files.
        if (savedPages) ocr.bind(result.etag, savedPages, true);
        setSource({ ...source, etag: result.etag, annotations: completed.items, savedLayout: completed.layout, savedAttachments: completed.attachments.length });
        // After a structural save, earlier page sets are available via version history.
        if (hasNewPages || changes.deletedPages?.length) setEdit(editor(completed.items, completed.attachments, completed.layout));
        setNotice("Änderungen gespeichert");
      }
      onSaved(result.item);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const previewRequest = useRef<AbortController | null>(null);
  useEffect(() => () => previewRequest.current?.abort(), []);
  async function showVersion(version: Version) {
    if (busy) return;
    if (version.current) { setPreview(null); setVersionsOpen(false); return; }
    setBusy(true);
    setError("");
    const controller = new AbortController();
    previewRequest.current = controller;
    try {
      const file = await api.read(controller.signal, version.id);
      ocr.reset();
      setPreview({ file, version });
      setVersionsOpen(false);
      setTool("select");
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!source || !preview || busy || dirty) return;
    if (!window.confirm("Aktuelle PDF durch die Version vom " + formatVersion(preview.version) + " ersetzen?")) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.restore(source.etag, preview.version.id);
      ocr.reset();
      setSource({ ...preview.file, etag: result.etag });
      setEdit(editor(preview.file.annotations));
      setMeasureRatio(null);
      setPreview(null);
      setVersionsOpen(false);
      setNotice("Version wiederhergestellt");
      onSaved(result.item);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function keyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (key === "escape") {
      event.preventDefault();
      if (printing || openingWindow || fileRequest) return close();
      if (busy) return;
      if (filesOpen) setFilesOpen(false);
      else if (versionsOpen) setVersionsOpen(false);
      else if (preview) setPreview(null);
      else if (edit.draft) onDraft(null);
      else if (selected) setEdit({ ...edit, selected: -1 });
      else if (tool === "measure") selectTool("select");
      else close();
    } else if (mod && key === "s") {
      event.preventDefault();
      void save(false);
    } else if (canEdit && !edit.draft && !(event.target instanceof HTMLInputElement)) {
      if (mod && (key === "z" || key === "y")) {
        event.preventDefault();
        setEdit(historyStep(edit, event.shiftKey || key === "y" ? "redo" : "undo"));
      } else if (selected && (key === "backspace" || key === "delete")) {
        event.preventDefault();
        setEdit(remove(edit, edit.selected));
      }
    }
  }

  const renderOverlay: PdfPagesProps["renderOverlay"] = (n, width, height, factor, thumbnail) => (
    <AnnotationLayer page={n} width={width} height={height} scale={factor} thumbnail={thumbnail}
      entries={byPage.get(n) ?? []} tool={canEdit ? tool : "hand"} prefs={prefs} measureRatio={measureRatio}
      selected={preview ? -1 : edit.selected} draft={preview ? null : edit.draft} onDraft={onDraft} onDone={complete}
      onSelect={index => {
        setPrefs(preferencesFor(edit.items[index], prefs));
        setEdit({ ...edit, selected: index });
      }}
      onChange={(value, index) => setEdit(index < 0 ? record(edit, [...edit.items, value]) : replace(edit, index, value))}
      onDelete={index => setEdit(remove(edit, index))} />
  );

  return <dialog ref={dialog} className="project-pdf-viewer" aria-label={"PDF " + item.name}
    onDragEnter={blockFolderDrop} onDragOver={blockFolderDrop} onDragLeave={blockFolderDrop} onDrop={blockFolderDrop}
    onContextMenu={event => {
      if (!source || busy || tool === "select" || (event.button !== 2 && !event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      selectTool("select");
    }}
    onKeyDown={keyDown} onCancel={event => {
      // Canceling the attachment picker also bubbles a cancel event to this dialog.
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (printing || openingWindow || fileRequest) close();
      else if (filesOpen) setFilesOpen(false);
      else if (tool === "measure") selectTool("select");
      else close();
    }}>
    <div inert={busy} className="pp-bars">
      <PdfToolbar dirty={dirty} busy={busy} ready={!!source && !!count} preview={!!preview}
        tabs={<PdfTabs state={state} activeInvoice={(preview?.file ?? source)?.isEinvoice} dirty={dirty} onSelect={selectTab} onClose={dismissTab}
          onAdd={() => { setVersionsOpen(false); setFilesOpen(true); }} />}
        canUndo={canEdit && !edit.draft && !!edit.undo.length} canRedo={canEdit && !edit.draft && !!edit.redo.length}
        onUndo={() => setEdit(historyStep(edit, "undo"))} onRedo={() => setEdit(historyStep(edit, "redo"))}
        onClose={close} onSave={save} printing={printing} onPrint={printDocument} versionsOpen={versionsOpen}
        openingWindow={!!openingWindow} onDetach={onWindowReady ? undefined : detach}
        onVersions={() => {
          if (!complete()) return;
          setFilesOpen(false);
          setVersions(null);
          setVersionsOpen(!versionsOpen);
        }}
        filesOpen={filesOpen} onFiles={() => { setVersionsOpen(false); setFilesOpen(!filesOpen); }}
        thumbnails={thumbnails} onThumbnails={() => { setFilesOpen(false); setThumbnails(filesOpen || !thumbnails); }}
        scale={scale} zoom={zoom} onZoom={zoomFromControls}
        measureRatio={measureRatio} onMeasure={ratio => selectTool("measure", ratio)}
        selectedRatio={selected?.kind === "measure" ? selected.ratio : undefined}
        ocrProgress={ocr.progress} hasOcr={ocr.layers.size > 0} onCancelOcr={ocr.stop} onOcr={() => {
          if (!canEdit || !navigation.current) return;
          setNotice("");
          setError("");
          void ocr.run(navigation.current.pages);
        }}
        prefs={prefs} onStyle={setStyle} tool={tool} onTool={selectTool}
        mode={edit.draft?.value.kind ?? (selected && isNote(selected) ? "select" : selected?.kind) ?? tool} />
    </div>
    {preview && <div className="pp-previous">
      Vorschau vom {formatVersion(preview.version)}
      <button type="button" disabled={busy} onClick={() => setPreview(null)}>Zur aktuellen Datei</button>
      <button type="button" disabled={busy || dirty || !count} onClick={restore}><RotateCcw />Wiederherstellen</button>
      {dirty && <span>Vor der Wiederherstellung bitte Änderungen am Original sichern oder verwerfen.</span>}
    </div>}
    <div className={marking ? "pp-body is-marking" : "pp-body"} onMouseUp={highlight}
      onPointerDownCapture={event => { if (macControlClick(event)) event.stopPropagation(); }}
      style={marking ? { "--pp-marker": prefs.marker } as CSSProperties : undefined}>
      {filesOpen && <PdfFileBrowser active={active}
        busy={busy} onOpen={openDocument} onAppend={canEdit && count ? onAppend : undefined}
        onClose={() => setFilesOpen(false)} />}
      {source ? <Overlay.Provider value={renderOverlay}><Pages key={preview ? "version" : "current"}
        data={preview?.file.data ?? source.data} showThumbnails={!filesOpen && thumbnails}
        ocrLayers={preview ? undefined : ocr.layers}
        onOcrReady={preview ? undefined : onOcrReady}
        layout={preview ? undefined : edit.layout} onPageChange={preview ? undefined : onPageChange}
        attachments={preview ? undefined : edit.attachments} onAppend={preview ? undefined : onAppend} busy={busy} switching={!!fileRequest}
        zoom={zoom} hand={tool === "hand"} navigationRef={navigation}
        onZoom={changeZoom} onScale={setScale} onPage={setPage} onSourceCount={setSourceCount}
        onError={setError} renderOverlay={renderPage} /></Overlay.Provider>
        : error ? <button type="button" className="pp-retry" onClick={() => { setError(""); setReload(reload + 1); }}>Erneut laden</button>
        : <div className="pp-loading" role="status"><LoaderCircle className="pp-spin" />PDF wird geladen …</div>}
      {count > 0 && <div className="pp-pager">
        <button type="button" aria-label="Vorherige Seite" disabled={page <= 1} onClick={() => navigation.current?.goTo(page - 1)}><ChevronUp /></button>
        <input key={page} aria-label="Seite" defaultValue={page} inputMode="numeric"
          onFocus={e => e.currentTarget.select()}
          onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
          onBlur={e => {
            const n = Number(e.currentTarget.value);
            e.currentTarget.value = String(page);
            if (Number.isInteger(n) && n > 0 && n <= count) navigation.current?.goTo(n);
          }} /> von {count}
        <button type="button" aria-label="Nächste Seite" disabled={page >= count} onClick={() => navigation.current?.goTo(page + 1)}><ChevronDown /></button>
      </div>}
      {versionsOpen && <aside className="pp-history" aria-label="Versionsverlauf">
        <div><History /><strong>Versionsverlauf</strong>
          <button type="button" aria-label="Verlauf schließen" onClick={() => setVersionsOpen(false)}><X /></button>
        </div>
        {!versions && <p>Versionen werden geladen …</p>}
        {versions?.length === 0 && <p>Keine Versionen verfügbar.</p>}
        {versions?.map(v => <button key={v.id} type="button" disabled={busy} onClick={() => void showVersion(v)}>
          <span>{formatVersion(v)}<small>{v.author}</small></span>{v.current ? "Aktuell" : "Ansehen"}
        </button>)}
      </aside>}
      {!restoring && (error || notice || busy) && <div role={error ? "alert" : "status"} className={"pp-notice" + (error ? " pp-error" : "")}>
        {busy ? <><LoaderCircle className="pp-spin" />{printing ? "Druckansicht wird vorbereitet …" : openingWindow ? "PDF wird im eigenen Fenster geöffnet …" : fileRequest?.message ?? "Bitte warten …"}</> : error || notice}
        {(printing || openingWindow || fileRequest) && <button type="button" onClick={close}>Abbrechen</button>}
        {!busy && <button type="button" aria-label="Hinweis schließen" onClick={() => { setError(""); setNotice(""); }}><X /></button>}
      </div>}
    </div>
  </dialog>;
}
