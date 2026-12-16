export type PdfZoom = number | "width" | "fit";
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

const storageKey = (userId: number) => `kb_project_pdf_zoom:${userId}`;

export function readPdfZoom(userId: number): PdfZoom {
  try {
    const stored = window.localStorage.getItem(storageKey(userId));
    if (stored === "width" || stored === "fit") return stored;
    const zoom = Number(stored);
    if (zoom >= MIN_ZOOM && zoom <= MAX_ZOOM) return zoom;
  } catch {
    // The browser may block access to local storage.
  }
  return "width";
}

export function writePdfZoom(userId: number, zoom: PdfZoom) {
  try {
    window.localStorage.setItem(storageKey(userId), String(zoom));
  } catch {
    // Zooming still works in this viewer when storage is unavailable.
  }
}

type ZoomKey = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "isComposing">;

export function pdfZoomShortcut(event: ZoomKey, scale: number): number | undefined {
  if ((!event.metaKey && !event.ctrlKey) || event.altKey || event.isComposing) return;
  if (event.key === "0") return 1;
  if (event.key === "+" || event.key === "=") return Math.min(MAX_ZOOM, Math.round(scale * 1.2 * 100) / 100);
  if (event.key === "-") return Math.max(MIN_ZOOM, Math.round(scale / 1.2 * 100) / 100);
}
