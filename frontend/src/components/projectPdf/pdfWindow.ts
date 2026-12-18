import type { ProjectFolderDocumentItem } from "../../types/site";
import type { Preferences, Tool } from "./annotations";
import type { Editor } from "./editor";
import type { OcrPage } from "./ocrLayout";
import type { PageEntry } from "./pageLayout";
import type { PdfAttachment } from "./pdfAttachments";
import type { PageCenter } from "./PdfPages";
import type { PdfSource, Version } from "./projectPdfApi";
import type { PdfZoom } from "./zoom";

export type ViewerSource = PdfSource & { savedAttachments?: number; savedLayout?: PageEntry[] };
export type PdfLocation = { userId: number; siteId: number; folderKey: string; parentId: string | null };
export type PdfDocument = PdfLocation & {
  item: Pick<ProjectFolderDocumentItem, "id" | "name">;
  projectLabel: string;
  folderPath: { id: string; name: string }[];
};
export type PdfSnapshot = {
  source: ViewerSource;
  preview: { file: PdfSource; version: Version } | null;
  edit: Editor<File>;
  page: number;
  center?: PageCenter;
  ocrPages?: (OcrPage | undefined)[];
  zoom: PdfZoom;
  thumbnails: boolean;
  measureRatio: number | null;
  tool: Tool;
  prefs: Preferences;
};

export type PdfTab = { document: PdfDocument; snapshot?: PdfSnapshot };
export type PdfWindowState = { userId: number; tabs: PdfTab[]; active: number };

export function documentKey({ siteId, folderKey, item }: PdfDocument) {
  return JSON.stringify([siteId, folderKey, item.id]);
}

export function tabLocation({ projectLabel, folderPath }: PdfDocument) {
  return [projectLabel, ...folderPath.map(level => level.name)].join(" / ");
}

export function hasChanges(source: ViewerSource, edit: Editor<unknown>) {
  return edit.attachments.length > (source.savedAttachments ?? 0) || edit.layout !== source.savedLayout ||
    source.annotations !== edit.items || !!edit.draft;
}

export function tabChanged({ snapshot }: PdfTab) {
  return !!snapshot && hasChanges(snapshot.source, snapshot.edit);
}

// Keep the original buffers and shared undo baselines. Only the active editor
// owns PDF.js workers, canvases and listeners.
export function rememberTab(state: PdfWindowState, snapshot: PdfSnapshot): PdfWindowState {
  const tabs = state.tabs.slice();
  tabs[state.active] = { document: tabs[state.active].document, snapshot };
  return { ...state, tabs };
}

export function closeTab(state: PdfWindowState, index: number): PdfWindowState | null {
  if (state.tabs.length === 1) return null;
  const tabs = state.tabs.filter((_, i) => i !== index);
  const active = index < state.active ? state.active - 1 : Math.min(state.active, tabs.length - 1);
  return { ...state, tabs, active };
}

// PDF.js workers are window-specific. Pass only Files, keeping shared arrays
// intact across undo, redo and the saved baseline used for dirty checking.
export function mapAttachments<A, B>(edit: Editor<A>, convert: (part: A) => B): Editor<B> {
  const snapshot = <T extends { attachments: A[] }>(entry: T) =>
    ({ ...entry, attachments: entry.attachments.map(convert) });
  return { ...snapshot(edit), undo: edit.undo.map(snapshot), redo: edit.redo.map(snapshot) };
}

export async function restoreEditor(edit: Editor<File>, read: (files: File[]) => Promise<PdfAttachment[]>) {
  const files = [...new Set([edit, ...edit.undo, ...edit.redo].flatMap(entry => entry.attachments))];
  const parts = files.length ? await read(files) : [];
  return mapAttachments(edit, file => parts[files.indexOf(file)]);
}

export const PDF_WINDOW_READY = "project-pdf-window-ready";
const failed = "Der Fensterwechsel ist fehlgeschlagen. Die aktuelle Ansicht bleibt hier geöffnet.";

export function openPdfWindow(state: PdfWindowState, signal: AbortSignal): Promise<void> {
  // Open synchronously during the click. No project data or credentials in the URL.
  return new Promise<void>((resolve, reject) => {
    const popup = window.open("/pdf-viewer", "_blank", "popup=yes,width=1280,height=900,resizable=yes,scrollbars=yes");
    if (!popup || popup.closed) {
      reject(new Error("Fenster blockiert. Bitte erlaube Pop-ups für den Kalender und versuche es erneut."));
      return;
    }
    let port: MessagePort | undefined;
    const finish = (success: boolean) => {
      window.clearInterval(timer);
      window.removeEventListener("message", connect);
      signal.removeEventListener("abort", cancel);
      port?.close();
      if (success && !popup.closed) resolve();
      else {
        popup.close();
        reject(new Error(failed));
      }
    };
    function cancel() { finish(false); }
    function connect(event: MessageEvent) {
      if (port || event.source !== popup || event.origin !== window.location.origin ||
        event.data?.type !== PDF_WINDOW_READY || !event.ports[0]) return;
      port = event.ports[0];
      if (event.data.userId !== state.userId) return cancel();
      port.onmessage = event => finish(event.data === "opened");
      port.onmessageerror = cancel;
      try {
        // Clone once, never transfer/detach the original buffers before acknowledgement.
        port.postMessage(state);
      } catch {
        cancel();
      }
    }
    const deadline = Date.now() + 30000;
    const timer = window.setInterval(() => {
      if (popup.closed || Date.now() >= deadline) cancel();
    }, 250);
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", connect);
  });
}

// Address the folder, not the component that happened to open the PDF.
// The calendar may have navigated elsewhere by the time the user saves.
export function pdfFolderChannel({ userId, siteId, folderKey }: Omit<PdfLocation, "parentId">) {
  if (typeof BroadcastChannel === "undefined") return null;
  return new BroadcastChannel(JSON.stringify(["project-pdf-save", userId, siteId, folderKey]));
}
