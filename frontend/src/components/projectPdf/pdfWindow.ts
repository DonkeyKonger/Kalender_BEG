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

// Only an opaque address is shared across calendar tabs and reloads. The
// Window reference lets the original calendar request focus during the click.
const viewerKey = (userId: number) => `kb_project_pdf_window:${userId}`;
let detached: { address: string; popup: WeakRef<Window> } | undefined;

function viewerAddress(userId: number) {
  try {
    const key = viewerKey(userId);
    const address = window.localStorage.getItem(key);
    return address?.startsWith(key + ":") ? address : null;
  } catch {
    return null;
  }
}

function forgetViewer(userId: number, address: string) {
  if (detached?.address === address) detached = undefined;
  if (viewerAddress(userId) === address) window.localStorage.removeItem(viewerKey(userId));
}

function viewerChannel(address: string) {
  try { return new BroadcastChannel(address); }
  catch { return null; } // Restricted browser context: keep the embedded viewer available.
}

type ViewerMessage =
  | { type: "open"; request: string; document: PdfDocument; expires: number }
  | { type: "accepted"; request: string };

export function receivePdfRequests(userId: number, enqueue: (document: PdfDocument) => void) {
  if (!globalThis.crypto?.randomUUID) return;
  const address = viewerKey(userId) + ":" + crypto.randomUUID();
  const channel = viewerChannel(address);
  if (!channel) return;
  try {
    window.localStorage.setItem(viewerKey(userId), address);
  } catch {
    channel.close();
    return;
  }
  channel.onmessage = ({ data }: MessageEvent<ViewerMessage>) => {
    if (data?.type !== "open" || data.document?.userId !== userId || !data.expires || Date.now() >= data.expires) return;
    // Acknowledge queueing immediately, even during a slow download or save.
    enqueue(data.document);
    channel.postMessage({ type: "accepted", request: data.request });
    window.focus();
  };
  const dispose = () => {
    window.removeEventListener("pagehide", dispose);
    channel.close();
    forgetViewer(userId, address);
  };
  window.addEventListener("pagehide", dispose);
  return dispose;
}

export async function forwardPdfToWindow(document: PdfDocument): Promise<boolean> {
  const address = viewerAddress(document.userId);
  if (!address || !globalThis.crypto?.randomUUID) return false;
  const popup = detached?.address === address ? detached.popup.deref() : undefined;
  if (popup) {
    if (popup.closed) {
      forgetViewer(document.userId, address);
      return false;
    }
    try { popup.focus(); }
    catch { /* The browser may refuse focus while still allowing communication. */ }
  }
  const channel = viewerChannel(address);
  if (!channel) return false;
  const request = crypto.randomUUID();
  const timeout = 1500;
  return new Promise<boolean>(resolve => {
    const timer = window.setTimeout(() => {
      channel.close();
      forgetViewer(document.userId, address);
      resolve(false);
    }, timeout);
    channel.onmessage = ({ data }: MessageEvent<ViewerMessage>) => {
      if (data?.type !== "accepted" || data.request !== request) return;
      window.clearTimeout(timer);
      channel.close();
      resolve(true);
    };
    channel.postMessage({ type: "open", request, document, expires: Date.now() + timeout });
  });
}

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
      if (success && !popup.closed) {
        const address = viewerAddress(state.userId);
        if (address) detached = { address, popup: new WeakRef(popup) };
        resolve();
      } else {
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
