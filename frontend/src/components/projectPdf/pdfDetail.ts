import type { PDFPageProxy } from "pdfjs-dist";

const MAX_PIXELS = 16_000_000;
const MAX_SIDE = 8192;

type Size = { width: number; height: number };
type Area = Size & { x: number; y: number; scale: number };

// Keep a small, zoom-independent overview underneath the sharp detail. For
// ordinary pages the single full-resolution canvas is still sufficient.
export function rasterScale(size: Size, requested: number) {
  const limit = Math.min(
    Math.sqrt(MAX_PIXELS / (size.width * size.height)),
    MAX_SIDE / Math.max(size.width, size.height),
  );
  return requested <= limit ? requested : limit / 2;
}

// The clip is relative to the already rotated page. Quantize in device pixels
// so the translation and canvas edges stay on the same pixel grid.
export function visibleArea(page: Size, clip: { left: number; top: number; right: number; bottom: number }, density: number): Area | null {
  const left = Math.max(0, clip.left), top = Math.max(0, clip.top);
  const right = Math.min(page.width, clip.right), bottom = Math.min(page.height, clip.bottom);
  const w = right - left, h = bottom - top;
  if (w <= 0 || h <= 0) return null;
  // Leave room for outward rounding, even on very large displays.
  const scale = Math.min(density, (MAX_SIDE - 2) / Math.max(w, h),
    Math.sqrt((MAX_PIXELS - 4 * MAX_SIDE) / (w * h)));
  const x = Math.floor(left * scale), y = Math.floor(top * scale);
  return { x, y, width: Math.ceil(right * scale) - x, height: Math.ceil(bottom * scale) - y, scale };
}

export function bufferedArea(page: Size, area: Area): Area {
  const { x, y, width, height, scale } = area;
  // An extra 20% on each side avoids redrawing for small pans.
  const factor = Math.min(1.4, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  const dx = Math.floor(width * (factor - 1) / 2), dy = Math.floor(height * (factor - 1) / 2);
  const startX = Math.max(0, x - dx), startY = Math.max(0, y - dy);
  return {
    x: startX, y: startY, scale,
    width: Math.min(Math.ceil(page.width * scale), x + width + dx) - startX,
    height: Math.min(Math.ceil(page.height * scale), y + height + dy) - startY,
  };
}

export function covers(area: Area, visible: Area) {
  return area.scale === visible.scale && area.x <= visible.x && area.y <= visible.y &&
    area.x + area.width >= visible.x + visible.width && area.y + area.height >= visible.y + visible.height;
}

function release(canvas?: HTMLCanvasElement | null) {
  if (!canvas) return;
  canvas.remove();
  canvas.width = canvas.height = 0;
}

export function clearDetail(host: HTMLElement | null) {
  release(host?.querySelector("canvas"));
}

// Scroll events only update this raster. The text, OCR and annotation layers
// keep their original coordinates, DOM nodes and pointer capture.
export function watchPdfDetail(
  host: HTMLElement, root: HTMLElement, page: PDFPageProxy,
  viewport: ReturnType<PDFPageProxy["getViewport"]>, density: number, annotationMode: number,
) {
  let shown: Area | null = null;
  let pending: { canvas: HTMLCanvasElement; area: Area; task: ReturnType<PDFPageProxy["render"]> } | null = null;
  let frame = 0, timer = 0;

  function cancel() {
    window.clearTimeout(timer);
    pending?.task.cancel();
    release(pending?.canvas);
    pending = null;
  }

  async function draw(area: Area) {
    const canvas = document.createElement("canvas");
    const { x, y, width, height, scale } = area;
    canvas.className = "pdf-pages__detail";
    canvas.width = width;
    canvas.height = height;
    // Keep the last complete patch aligned while the next zoom is rendering.
    const fullWidth = viewport.width * scale, fullHeight = viewport.height * scale;
    canvas.style.left = 100 * x / fullWidth + "%";
    canvas.style.top = 100 * y / fullHeight + "%";
    canvas.style.width = 100 * width / fullWidth + "%";
    canvas.style.height = 100 * height / fullHeight + "%";
    try {
      const task = page.render({
        canvas, viewport, annotationMode,
        transform: [scale, 0, 0, scale, -x, -y],
      });
      pending = { area, canvas, task };
      await task.promise;
      if (pending?.task !== task) return;
      clearDetail(host);
      host.append(canvas);
      shown = area;
      pending = null;
    } catch {
      // The overview remains usable even if the browser refuses a new canvas.
      if (pending?.canvas === canvas) pending = null;
      release(canvas);
    }
  }

  function update() {
    frame = 0;
    const sheet = host.getBoundingClientRect(), view = root.getBoundingClientRect();
    const left = view.left - sheet.left, top = view.top - sheet.top;
    const visible = visibleArea(viewport, {
      left, top, right: left + root.clientWidth, bottom: top + root.clientHeight,
    }, density);
    if (!visible) {
      cancel();
      clearDetail(host);
      shown = null;
      return;
    }
    if (shown && covers(shown, visible)) { cancel(); return; }
    if (pending && covers(pending.area, visible)) return;
    cancel();
    timer = window.setTimeout(() => void draw(bufferedArea(viewport, visible)), 60);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  root.addEventListener("scroll", schedule, { passive: true });
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
  if (observer) {
    observer.observe(root);
    observer.observe(host);
    // A neighbouring sheet can change size as its PDF geometry becomes known.
    if (root.firstElementChild) observer.observe(root.firstElementChild);
  } else {
    window.addEventListener("resize", schedule);
  }
  schedule();
  return () => {
    root.removeEventListener("scroll", schedule);
    observer?.disconnect();
    if (!observer) window.removeEventListener("resize", schedule);
    cancelAnimationFrame(frame);
    cancel();
    // The surface owns the displayed canvas across successive zoom steps.
  };
}
