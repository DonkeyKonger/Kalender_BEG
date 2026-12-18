import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { PageRail } from "./PageRail";
import { initialLayout, turnedSize, turnTransform, type PageEntry } from "./pageLayout";
import type { PageChange } from "./editor";
import type { PDFPageProxy } from "pdfjs-dist";
import type { LoadedPdf, PdfAttachment } from "./pdfAttachments";
import { OcrTextLayer } from "./OcrTextLayer";
import { ocrKey, type OcrPage, type OcrTarget } from "./ocrLayout";
import { isPdfZoomWheel, MIN_ZOOM, MAX_ZOOM, type PdfZoom } from "./zoom";
import { clearDetail, rasterScale, watchPdfDetail } from "./pdfDetail";
import { loadCompatiblePdfJs } from "../../lib/pdfJsCompatibility";

import "./PdfPages.css";

const CSS_PIXELS_PER_PDF_POINT = 96 / 72;
// Browser selections can round a line box to whole CSS pixels. Use quarter-point
// precision for the invisible text without allocating a larger bitmap.
const TEXT_LAYER_SCALE = 4;
const PAGE_GAP = 16;
const PAGE_HORIZONTAL_PADDING = 44;
const PAGE_VERTICAL_PADDING = 32;

type PdfJsModule = Awaited<ReturnType<typeof loadCompatiblePdfJs>>;

type PageSize = {
  width: number;
  height: number;
};

export type PageCenter = { x: number; y: number };
export type PdfPagesNavigation = {
  goTo: (page: number, center?: PageCenter) => void;
  centerOfView: (page: number) => PageCenter | undefined;
  anchorZoom: () => void;
  pages: OcrTarget[];
  sourcePages: OcrTarget[];
};

export type PdfPagesProps = {
  data: Uint8Array;
  attachments?: PdfAttachment[];
  layout?: PageEntry[];
  onPageChange?: (change: PageChange) => boolean;
  ocrLayers?: Map<string, OcrPage>;
  onOcrReady?: (pages: OcrTarget[]) => void;
  onAppend?: (files: File[]) => void;
  busy: boolean;
  switching?: boolean;
  showThumbnails: boolean;
  zoom: PdfZoom;
  hand: boolean;
  onZoom: (zoom: number) => void;
  onScale: (actualZoom: number) => void;
  onPage: (page: number) => void;
  onSourceCount: (count: number) => void;
  onError: (message: string) => void;
  renderOverlay: (
    page: number,
    width: number,
    height: number,
    scale: number,
    thumbnail: boolean,
  ) => ReactNode;
  navigationRef: RefObject<PdfPagesNavigation | null>;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

function useDeviceScale() {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    const query = window.matchMedia(`(resolution: ${ratio}dppx)`);
    const update = () => setRatio(window.devicePixelRatio || 1);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [ratio]);
  return Math.max(1, ratio);
}

function useElementSize(ref: RefObject<HTMLElement | null>, beforeResize: (previous: PageSize) => void): PageSize {
  const [size, setSize] = useState<PageSize>({ width: 0, height: 0 });
  const before = useLatest(beforeResize);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    let previous: PageSize | undefined;
    const update = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      if (previous?.width === next.width && previous.height === next.height) return;
      if (previous?.width && previous.height) before.current(previous);
      previous = next;
      setSize(next);
    };
    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, before]);

  return size;
}

function usePageObserver(rootRef: RefObject<HTMLElement | null>, rootMargin: string) {
  // Share one observer per scroll area, even for several hundred sheets.
  return useMemo(() => {
    let observer: IntersectionObserver | null = null;
    const listeners = new Map<Element, (near: boolean) => void>();
    return (element: HTMLElement, notify: (near: boolean) => void) => {
      if (typeof IntersectionObserver === "undefined") {
        notify(true);
        return;
      }
      observer ??= new IntersectionObserver(entries => {
        // A fast scroll can contain both an entry and an exit for the same page.
        for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
      }, { root: rootRef.current, rootMargin });
      listeners.set(element, notify);
      observer.observe(element);
      return () => {
        listeners.delete(element);
        observer?.unobserve(element);
        if (!listeners.size) {
          observer?.disconnect();
          observer = null;
        }
      };
    };
  }, [rootRef, rootMargin]);
}

type PdfSurfaceProps = {
  loadedPdf: LoadedPdf;
  ocr?: OcrPage;
  sourcePage: number;
  sheet: PageEntry;
  pageNumber: number;
  size: PageSize;
  scale: number;
  deviceScale: number;
  viewportRef?: RefObject<HTMLDivElement | null>;
  thumbnail: boolean;
  observe: ReturnType<typeof usePageObserver>;
  active?: boolean;
  onGeometry: (page: number, size: PageSize) => void;
  onError: (message: string) => void;
  renderOverlay: PdfPagesProps["renderOverlay"];
  registerElement?: (page: number, element: HTMLElement | null) => void;
};

const PdfSurface = memo(function PdfSurface({
  loadedPdf,
  ocr,
  sourcePage,
  sheet,
  pageNumber,
  size,
  scale,
  deviceScale,
  viewportRef,
  thumbnail,
  observe,
  active = false,
  onGeometry,
  onError,
  renderOverlay,
  registerElement,
}: PdfSurfaceProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const raster = useRef<{ scale: number; task: ReturnType<PDFPageProxy["render"]> } | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const text = useRef<{ cancel: () => void; ready: Promise<unknown> } | null>(null);
  const [renderedRotation, setRenderedRotation] = useState<number | null>(null);
  const numberRef = useLatest(pageNumber);
  const [isNear, setIsNear] = useState(false);
  useEffect(() => observe(surfaceRef.current!, setIsNear), [observe]);

  const setSurfaceRef = useCallback(
    (element: HTMLDivElement | null) => {
      surfaceRef.current = element;
      registerElement?.(pageNumber, element);
    },
    [pageNumber, registerElement],
  );

  // Zoom steps share the text layer and, above the raster limit, the overview.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const detail = detailRef.current;
    const container = textLayerRef.current;
    return () => {
      raster.current?.task.cancel();
      raster.current = null;
      clearDetail(detail);
      text.current?.cancel();
      text.current = null;
      container?.replaceChildren();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [isNear, loadedPdf, sourcePage, sheet.rotation]);

  useEffect(() => {
    if (!isNear) {
      setRenderedRotation(null);
      return;
    }

    const canvas = canvasRef.current;
    const textContainer = textLayerRef.current;
    if (!canvas || (!thumbnail && !textContainer)) return;

    let cancelled = false;
    let stopDetail: (() => void) | undefined;

    const render = async () => {
      const page = await loadedPdf.document.getPage(sourcePage);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1 });
      onGeometry(sheet.page, {
        width: baseViewport.width,
        height: baseViewport.height,
      });

      const viewport = page.getViewport({ scale, rotation: (page.rotate + sheet.rotation) % 360 });
      const requested = scale * deviceScale;
      const resolution = rasterScale(baseViewport, requested);
      // The API separates only our own annotations. Keep existing PDF appearances visible.
      const annotationMode = loadedPdf.pdfjs.AnnotationMode.ENABLE;
      if (raster.current?.scale !== resolution) {
        setRenderedRotation(null);
        raster.current?.task.cancel();
        const output = page.getViewport({ scale: resolution, rotation: viewport.rotation });
        canvas.width = Math.max(1, Math.floor(output.width));
        canvas.height = Math.max(1, Math.floor(output.height));
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas konnte nicht initialisiert werden.");
        const task = page.render({ canvas, canvasContext: context, viewport: output, annotationMode });
        raster.current = { scale: resolution, task };
      }
      const renderTask = raster.current.task;
      if (!thumbnail && resolution < requested && detailRef.current && viewportRef?.current) {
        stopDetail = watchPdfDetail(detailRef.current, viewportRef.current, page, viewport, deviceScale, annotationMode);
      } else {
        clearDetail(detailRef.current);
      }

      if (!thumbnail && textContainer) {
        if (!text.current) {
          // Lay out selectable text once in the unrotated crop box. Rebuilding
          // thousands of spans for each wheel tick stalls large drawing sheets.
          const textViewport = page.getViewport({ scale: TEXT_LAYER_SCALE });
          const layer = new loadedPdf.pdfjs.TextLayer({
            container: textContainer,
            textContentSource: page.streamTextContent({ includeMarkedContent: true }),
            viewport: textViewport,
          });
          textContainer.style.setProperty("--total-scale-factor", String(TEXT_LAYER_SCALE * page.userUnit));
          const textSize = turnedSize(textViewport.width, textViewport.height, textViewport.rotation);
          textContainer.style.width = textSize.width + "px";
          textContainer.style.height = textSize.height + "px";
          text.current = { cancel: () => layer.cancel(), ready: layer.render() };
        }
        const rotation = turnTransform(viewport.width, viewport.height, viewport.rotation);
        textContainer.style.transform = `${rotation ?? ""} scale(${scale / TEXT_LAYER_SCALE})`;
      }

      await Promise.all([renderTask.promise, text.current?.ready]);
      if (!cancelled) setRenderedRotation(viewport.rotation);
    };

    void render().catch((error: unknown) => {
      if (cancelled || error instanceof loadedPdf.pdfjs.RenderingCancelledException) return;
      onError(`PDF-Seite ${numberRef.current} konnte nicht angezeigt werden.`);
    });

    return () => {
      cancelled = true;
      stopDetail?.();
    };
  }, [isNear, loadedPdf, onError, onGeometry, numberRef, sheet.page, sheet.rotation, sourcePage, scale, thumbnail, deviceScale, viewportRef]);

  const style = {
    width: `${size.width * scale}px`,
    height: `${size.height * scale}px`,
  };

  return (
    <div
      ref={setSurfaceRef}
      className={`pdf-pages__surface ${
        thumbnail ? "pdf-pages__thumbnail-surface" : "pdf-pages__page"
      }${active ? " is-active" : ""}${renderedRotation !== null ? " is-rendered" : ""}`}
      data-pdf-page={pageNumber}
      data-pdf-thumb={thumbnail ? "" : undefined}
      style={style}
    >
      <canvas ref={canvasRef} className="pdf-pages__canvas" aria-hidden="true" />
      {!thumbnail && <div ref={detailRef} className="pdf-pages__detail-layer" aria-hidden="true" />}
      {!thumbnail ? <div ref={textLayerRef} className="textLayer" hidden={!!ocr} /> : null}
      {isNear && ocr && renderedRotation !== null && <OcrTextLayer layer={ocr} rotation={renderedRotation} width={size.width * scale} height={size.height * scale} />}
      {isNear && <Fragment key={sheet.rotation}>
        {renderOverlay(pageNumber, size.width, size.height, scale, thumbnail)}
      </Fragment>}
    </div>
  );
});

type ZoomAnchor = {
  page: number;
  fractionX: number;
  fractionY: number;
  pointerX: number;
  pointerY: number;
  previousScale: number;
};

export function PdfPages({
  data,
  attachments,
  layout,
  onPageChange,
  ocrLayers,
  onOcrReady,
  onAppend,
  busy,
  switching,
  showThumbnails,
  zoom,
  hand,
  onZoom,
  onScale,
  onPage,
  onSourceCount,
  onError,
  renderOverlay,
  navigationRef,
}: PdfPagesProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedPdf | null>(null);
  const [pageSizes, setPageSizes] = useState<PageSize[]>([]);
  // PDF.js addresses pages per file. Navigation and annotations always use the
  // continuous page numbers of the combined document.
  const sourcePages = useMemo(() => {
    if (!loadedPdf) return [];
    return [loadedPdf, ...(attachments ?? [])].flatMap(pdf =>
      Array.from({ length: pdf.document.numPages }, (_, index) => ({ pdf, sourcePage: index + 1 })),
    );
  }, [loadedPdf, attachments]);
  const pages = useMemo(() => !sourcePages.length ? [] :
    (layout ?? initialLayout(sourcePages.length)).map(sheet => ({
      ...sourcePages[sheet.page - 1], sheet, rotation: sheet.rotation,
    })), [sourcePages, layout]);
  const sizes = useMemo(() => pages.map(({ sheet, pdf }) => {
    const size = pageSizes[sheet.page - 1] ?? pdf.firstSize;
    return sheet.rotation % 180 ? turnedSize(size.width, size.height, sheet.rotation) : size;
  }), [pages, pageSizes]);
  const pageCount = pages.length;
  const [activePage, setActivePage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const thumbnailRailRef = useRef<HTMLElement | null>(null);
  const observeThumbnail = usePageObserver(thumbnailRailRef, "450px 0px");
  const observePage = usePageObserver(viewportRef, "1400px 700px");
  const pageElementsRef = useRef(new Map<number, HTMLElement>());
  const thumbnailElementsRef = useRef(new Map<number, HTMLElement>());
  const dragRef = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(
    null,
  );
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const onZoomRef = useLatest(onZoom);
  const onScaleRef = useLatest(onScale);
  const onPageRef = useLatest(onPage);
  const onOcrReadyRef = useLatest(onOcrReady);
  const onErrorRef = useLatest(onError);
  const renderOverlayRef = useLatest(renderOverlay);
  // Opening the file browser or resizing the window can rescale every sheet.
  // Record the reading position before replacing the old page geometry.
  const resizeTarget = useRef<{ page: number; center: PageCenter } | null>(null);
  const centerOfView = useCallback((page: number, previous?: PageSize) => {
    const element = pageElementsRef.current.get(page);
    const viewport = viewportRef.current;
    if (!element || !viewport || !element.offsetWidth || !element.offsetHeight) return;
    return {
      x: clamp((viewport.scrollLeft + (previous?.width ?? viewport.clientWidth) / 2 - element.offsetLeft) / element.offsetWidth, 0, 1),
      y: clamp((viewport.scrollTop + (previous?.height ?? viewport.clientHeight) / 2 - element.offsetTop) / element.offsetHeight, 0, 1),
    };
  }, []);
  const viewportSize = useElementSize(viewportRef, previous => {
    if (typeof zoom === "number" || zoomAnchorRef.current || resizeTarget.current) return;
    const center = centerOfView(activePage, previous);
    if (center) resizeTarget.current = { page: activePage, center };
  });
  const deviceScale = useDeviceScale();

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<PdfJsModule["getDocument"]> | null = null;
    // PDF.js may transfer its typed array to the worker. Always keep the caller's
    // data reusable for version switches and React StrictMode remounts.
    const privateData = data.slice();

    setLoadedPdf(null);
    setPageSizes([]);
    setActivePage(1);
    setLoading(true);

    const load = async () => {
      const pdfjs = await loadCompatiblePdfJs();
      if (cancelled) return;
      loadingTask = pdfjs.getDocument({ data: privateData });
      const document = await loadingTask.promise;
      if (cancelled) return;
      const firstPage = await document.getPage(1);
      if (cancelled) return;
      const firstViewport = firstPage.getViewport({ scale: 1 });
      const firstSize = { width: firstViewport.width, height: firstViewport.height };
      setLoadedPdf({ document, pdfjs, firstSize });
      setLoading(false);
    };

    void load().catch(() => {
      if (cancelled) return;
      setLoading(false);
      onErrorRef.current("PDF konnte nicht angezeigt werden. Bitte erneut versuchen.");
    });

    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [data, onErrorRef]);

  const firstSize = sizes[0] ?? { width: 595, height: 842 };
  const actualZoom = useMemo(() => {
    if (typeof zoom === "number") return clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return 1;
    const widthZoom =
      Math.max(1, viewportSize.width - PAGE_HORIZONTAL_PADDING) /
      (firstSize.width * CSS_PIXELS_PER_PDF_POINT);
    if (zoom === "width") return clamp(widthZoom, MIN_ZOOM, MAX_ZOOM);
    const heightZoom =
      Math.max(1, viewportSize.height - PAGE_VERTICAL_PADDING) /
      (firstSize.height * CSS_PIXELS_PER_PDF_POINT);
    return clamp(Math.min(widthZoom, heightZoom), MIN_ZOOM, MAX_ZOOM);
  }, [firstSize.height, firstSize.width, viewportSize.height, viewportSize.width, zoom]);
  const pageScale = actualZoom * CSS_PIXELS_PER_PDF_POINT;

  useEffect(() => {
    if (loadedPdf) onScaleRef.current(actualZoom);
  }, [actualZoom, loadedPdf, onScaleRef]);

  useEffect(() => {
    if (loadedPdf) onPageRef.current(activePage);
  }, [activePage, loadedPdf, onPageRef]);

  const updateGeometry = useCallback((page: number, size: PageSize) => {
    setPageSizes((current) => {
      const existing = current[page - 1];
      if (
        existing &&
        Math.abs(existing.width - size.width) < 0.01 &&
        Math.abs(existing.height - size.height) < 0.01
      ) {
        return current;
      }
      const next = current.slice();
      next[page - 1] = size;
      return next;
    });
  }, []);

  const reportRenderError = useCallback(
    (message: string) => onErrorRef.current(message),
    [onErrorRef],
  );

  const renderCurrentOverlay = useCallback<PdfPagesProps["renderOverlay"]>(
    (page, width, height, scale, thumbnail) =>
      renderOverlayRef.current(page, width, height, scale, thumbnail),
    [renderOverlayRef],
  );

  const registerPageElement = useCallback((page: number, element: HTMLElement | null) => {
    if (element) pageElementsRef.current.set(page, element);
    else pageElementsRef.current.delete(page);
  }, []);

  const registerThumbnailElement = useCallback((page: number, element: HTMLElement | null) => {
    if (element) thumbnailElementsRef.current.set(page, element);
    else thumbnailElementsRef.current.delete(page);
  }, []);

  // At low zoom several sheets may fit. Keep an explicitly selected sheet
  // active until the user actually scrolls away from the navigation target.
  const navigationTop = useRef<number | null>(null);
  const goTo = useCallback(
    (requestedPage: number, center?: PageCenter) => {
      if (pageCount <= 0) return;
      const page = clamp(Number.isFinite(requestedPage) ? Math.round(requestedPage) : 1, 1, pageCount);
      const element = pageElementsRef.current.get(page);
      const viewport = viewportRef.current;
      if (!element || !viewport) return;
      setActivePage(page);
      viewport.scrollTo({
        top: Math.max(0, element.offsetTop + (center ? element.offsetHeight * center.y - viewport.clientHeight / 2 : -PAGE_GAP)),
        left: Math.max(0, element.offsetLeft + element.offsetWidth * (center?.x ?? 0.5) - viewport.clientWidth / 2),
        behavior: "instant",
      });
      navigationTop.current = viewport.scrollTop;
    },
    [pageCount],
  );

  useLayoutEffect(() => {
    const target = resizeTarget.current;
    resizeTarget.current = null;
    if (target) goTo(target.page, target.center);
  }, [viewportSize, goTo]);

  useLayoutEffect(() => {
    onSourceCount(sourcePages.length);
    if (sourcePages.length) onOcrReadyRef.current?.(sourcePages);
  }, [sourcePages, onOcrReadyRef, onSourceCount]);

  const requestedPage = useRef<number | null>(null);
  const previousPages = useRef(pages);
  const previousSourceCount = useRef(0);
  function applyChange(change: PageChange) {
    if (!onPageChange?.(change)) return false;
    requestedPage.current = change.kind === "move" ? change.to : change.page;
    return true;
  }

  useLayoutEffect(() => {
    const previous = previousPages.current;
    const sourceCount = previousSourceCount.current;
    previousPages.current = pages;
    previousSourceCount.current = sourcePages.length;
    if (previous === pages || !previous.length || !pageCount) return;
    // Sizes are indexed by physical sheet. Only undoing an attachment removes
    // source slots. Restoring a deleted page isn't a new attachment either.
    if (sourcePages.length < sourceCount) setPageSizes(sizes => sizes.slice(0, sourcePages.length));
    const activeId = previous[activePage - 1]?.sheet.page;
    const retained = pages.findIndex(p => p.sheet.page === activeId) + 1;
    const target = sourcePages.length > sourceCount ? previous.length + 1 : requestedPage.current ?? (retained || activePage);
    requestedPage.current = null;
    goTo(target);
  }, [pages, pageCount, sourcePages.length, activePage, goTo]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || pageCount <= 0 || typeof IntersectionObserver === "undefined") return;
    const visible = new Map<number, IntersectionObserverEntry>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (entry.isIntersecting) visible.set(page, entry);
          else visible.delete(page);
        }
        if (visible.size === 0 || navigationTop.current === viewport.scrollTop) return;
        navigationTop.current = null;
        const viewportCenter = viewport.getBoundingClientRect().top + viewport.clientHeight / 2;
        const best = [...visible.entries()].sort(([, left], [, right]) => {
          const areaDifference =
            right.intersectionRect.width * right.intersectionRect.height -
            left.intersectionRect.width * left.intersectionRect.height;
          if (Math.abs(areaDifference) > 1) return areaDifference;
          const leftDistance = Math.abs(left.boundingClientRect.top + left.boundingClientRect.height / 2 - viewportCenter);
          const rightDistance = Math.abs(
            right.boundingClientRect.top + right.boundingClientRect.height / 2 - viewportCenter,
          );
          return leftDistance - rightDistance;
        })[0]?.[0];
        if (best) setActivePage(best);
      },
      { root: viewport, threshold: [0, 0.01, 0.1, 0.25, 0.5, 0.75, 1] },
    );
    for (const element of pageElementsRef.current.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [pages, pageCount]);

  useEffect(() => {
    if (!showThumbnails) return;
    thumbnailElementsRef.current.get(activePage)?.closest("button")?.scrollIntoView({ block: "nearest" });
  }, [activePage, showThumbnails]);

  // Keep the current reading position for keyboard/menu zoom, or the cursor
  // position when zooming with the wheel.
  const anchorZoom = useCallback(
    (pointer?: WheelEvent) => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      const viewportRect = viewport.getBoundingClientRect();
      const x = pointer?.clientX ?? viewportRect.left + viewport.clientWidth / 2;
      const y = pointer?.clientY ?? viewportRect.top + viewport.clientHeight / 2;
      const pointedElement = document.elementFromPoint(x, y);
      const pointedPage = pointedElement?.closest<HTMLElement>("[data-pdf-page]:not([data-pdf-thumb])");
      const pageElement = pointedPage ?? pageElementsRef.current.get(activePage) ?? null;
      if (pageElement) {
        const pageRect = pageElement.getBoundingClientRect();
        zoomAnchorRef.current = {
          page: Number(pageElement.dataset.pdfPage),
          fractionX: clamp((x - pageRect.left) / Math.max(1, pageRect.width), 0, 1),
          fractionY: clamp((y - pageRect.top) / Math.max(1, pageRect.height), 0, 1),
          pointerX: x - viewportRect.left,
          pointerY: y - viewportRect.top,
          previousScale: pageScale,
        };
      }
    },
    [activePage, pageScale],
  );

  useLayoutEffect(() => {
    const navigation: PdfPagesNavigation = { goTo, centerOfView, anchorZoom, pages, sourcePages };
    navigationRef.current = navigation;
    return () => {
      if (navigationRef.current === navigation) navigationRef.current = null;
    };
  }, [anchorZoom, centerOfView, goTo, navigationRef, pages, sourcePages]);

  const handleWheel = useCallback(
    (event: WheelEvent) => {
      if (!isPdfZoomWheel(event)) return;
      event.preventDefault();
      const viewport = viewportRef.current;
      if (!viewport) return;
      anchorZoom(event);
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * viewport.clientHeight : event.deltaY;
      const nextZoom = clamp(actualZoom * Math.exp(-delta * 0.002), MIN_ZOOM, MAX_ZOOM);
      onZoomRef.current(Math.round(nextZoom * 1000) / 1000);
    },
    [actualZoom, anchorZoom, onZoomRef],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [handleWheel]);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const viewport = viewportRef.current;
    if (!anchor || !viewport || Math.abs(anchor.previousScale - pageScale) < 0.0001) return;
    zoomAnchorRef.current = null;
    const frame = requestAnimationFrame(() => {
      const page = pageElementsRef.current.get(anchor.page);
      if (!page) return;
      viewport.scrollLeft = Math.max(
        0,
        page.offsetLeft + page.offsetWidth * anchor.fractionX - anchor.pointerX,
      );
      viewport.scrollTop = Math.max(
        0,
        page.offsetTop + page.offsetHeight * anchor.fractionY - anchor.pointerY,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [pageScale]);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!hand || event.button !== 0) return;
      const viewport = event.currentTarget;
      event.preventDefault();
      viewport.setPointerCapture(event.pointerId);
      dragRef.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
      };
      setDragging(true);
    },
    [hand],
  );

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.currentTarget.scrollLeft = drag.left - (event.clientX - drag.x);
    event.currentTarget.scrollTop = drag.top - (event.clientY - drag.y);
  }, []);

  const finishDrag = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || ("pointerId" in event && event.pointerId !== drag.pointerId)) return;
    if (event.currentTarget.hasPointerCapture(drag.pointerId)) {
      event.currentTarget.releasePointerCapture(drag.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  }, []);

  function focusDocumentFromRail() {
    // Annotation gestures prevent the browser's normal focus change. Stop
    // targeting the last thumbnail once the user works in the document.
    if (thumbnailRailRef.current?.contains(document.activeElement)) {
      viewportRef.current?.focus({ preventScroll: true });
    }
  }

  return (
    <div
      className={`pdf-pages${hand ? " is-hand" : ""}${dragging ? " is-dragging" : ""}`}
      aria-busy={loading}
      inert={switching}
    >
      {showThumbnails && loadedPdf ? (
        <PageRail railRef={thumbnailRailRef} onAppend={onAppend} busy={busy}
          onMove={onPageChange ? (from, to) => applyChange({ kind: "move", from, to }) : undefined}
          onRotate={onPageChange ? page => applyChange({ kind: "rotate", page }) : undefined}
          onDelete={onPageChange ? page => applyChange({ kind: "delete", page }) : undefined}
          activePage={activePage} pageCount={pageCount} goTo={goTo}
          pageKey={page => pages[page - 1].sheet.page}
          registerThumbnail={registerThumbnailElement}
          renderThumbnail={pageNumber => {
            const { pdf, sourcePage, sheet } = pages[pageNumber - 1];
            const size = sizes[pageNumber - 1];
            return (
              <PdfSurface
                loadedPdf={pdf}
                sheet={sheet}
                sourcePage={sourcePage}
                pageNumber={pageNumber}
                size={size}
                scale={Math.min(104 / size.width, 138 / size.height)}
                deviceScale={deviceScale}
                thumbnail
                observe={observeThumbnail}
                active={activePage === pageNumber}
                onGeometry={updateGeometry}
                onError={reportRenderError}
                renderOverlay={renderCurrentOverlay}
              />
            );
          }}
        />
      ) : null}

      <div
        ref={viewportRef}
        className="pdf-pages__viewport"
        tabIndex={-1}
        onScroll={event => {
          if (navigationTop.current !== event.currentTarget.scrollTop) focusDocumentFromRail();
        }}
        onPointerDownCapture={focusDocumentFromRail}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onContextMenu={finishDrag}
      >
        {loadedPdf ? (
          <div className="pdf-pages__sheets">
            {pages.map(({ pdf, sourcePage, sheet }, index) => (
              <PdfSurface
                key={sheet.page}
                sheet={sheet}
                loadedPdf={pdf}
                sourcePage={sourcePage}
                pageNumber={index + 1}
                size={sizes[index]}
                scale={pageScale}
                deviceScale={deviceScale}
                viewportRef={viewportRef}
                ocr={ocrLayers?.get(ocrKey({ pdf, sourcePage }))}
                thumbnail={false}
                observe={observePage}
                active={activePage === index + 1}
                onGeometry={updateGeometry}
                onError={reportRenderError}
                renderOverlay={renderCurrentOverlay}
                registerElement={registerPageElement}
              />
            ))}
          </div>
        ) : null}
        {loading ? (
          <div className="pdf-pages__loading" role="status">
            <span className="pdf-pages__spinner" aria-hidden="true" />
            PDF wird geladen …
          </div>
        ) : null}
      </div>
    </div>
  );
}
