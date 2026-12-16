import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Plus } from "lucide-react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { LoadedPdf, PdfAttachment } from "./pdfAttachments";
import { OcrTextLayer } from "./OcrTextLayer";
import { ocrKey, type OcrPage, type OcrTarget } from "./ocrLayout";
import { MIN_ZOOM, MAX_ZOOM, type PdfZoom } from "./zoom";
import { loadCompatiblePdfJs } from "../../lib/pdfJsCompatibility";

import "./PdfPages.css";

const CSS_PIXELS_PER_PDF_POINT = 96 / 72;
const PAGE_GAP = 16;
const PAGE_HORIZONTAL_PADDING = 44;
const PAGE_VERTICAL_PADDING = 32;
const MAX_CANVAS_PIXELS = 16_000_000;

type PdfJsModule = Awaited<ReturnType<typeof loadCompatiblePdfJs>>;

type PageSize = {
  width: number;
  height: number;
};

export type PdfPagesNavigation = {
  goTo: (page: number) => void;
  anchorZoom: () => void;
  pages: OcrTarget[];
};

export type PdfPagesProps = {
  data: Uint8Array;
  attachments?: PdfAttachment[];
  ocrLayers?: Map<string, OcrPage>;
  onOcrReady?: (pages: OcrTarget[]) => void;
  onAppend?: (files: File[]) => void;
  busy: boolean;
  showThumbnails: boolean;
  zoom: PdfZoom;
  hand: boolean;
  onZoom: (zoom: number) => void;
  onScale: (actualZoom: number) => void;
  onPage: (page: number) => void;
  onCount: (count: number) => void;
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

function useElementSize(ref: RefObject<HTMLElement | null>): PageSize {
  const [size, setSize] = useState<PageSize>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const update = () => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      setSize((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
    };
    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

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
  pageNumber: number;
  size: PageSize;
  scale: number;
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
  pageNumber,
  size,
  scale,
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
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [rendered, setRendered] = useState(false);
  const [isNear, setIsNear] = useState(false);
  useEffect(() => observe(surfaceRef.current!, setIsNear), [observe]);

  const setSurfaceRef = useCallback(
    (element: HTMLDivElement | null) => {
      surfaceRef.current = element;
      registerElement?.(pageNumber, element);
    },
    [pageNumber, registerElement],
  );

  useEffect(() => {
    if (!isNear) {
      setRendered(false);
      return;
    }

    const canvas = canvasRef.current;
    const textContainer = textLayerRef.current;
    if (!canvas || (!thumbnail && !textContainer)) return;

    let cancelled = false;
    let renderTask: ReturnType<PDFPageProxy["render"]> | null = null;
    let textLayer: { cancel: () => void; render: () => Promise<unknown> } | null = null;
    setRendered(false);

    const render = async () => {
      const page = await loadedPdf.document.getPage(sourcePage);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1 });
      onGeometry(pageNumber, {
        width: baseViewport.width,
        height: baseViewport.height,
      });

      const viewport = page.getViewport({ scale });
      const cssPixels = Math.max(1, viewport.width * viewport.height);
      const deviceScale = Math.max(1, window.devicePixelRatio || 1);
      const outputScale = Math.min(deviceScale, Math.sqrt(MAX_CANVAS_PIXELS / cssPixels));
      const pixelScale = Math.min(outputScale, 8192 / Math.max(viewport.width, viewport.height));

      canvas.width = Math.max(1, Math.floor(viewport.width * pixelScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * pixelScale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Canvas konnte nicht initialisiert werden.");

      renderTask = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: pixelScale === 1 ? undefined : [pixelScale, 0, 0, pixelScale, 0, 0],
        // The API separates only our own annotations. Keep existing PDF appearances visible.
        annotationMode: loadedPdf.pdfjs.AnnotationMode.ENABLE,
      });

      let textPromise: Promise<unknown> = Promise.resolve();
      if (!thumbnail && textContainer) {
        textContainer.replaceChildren();
        textLayer = new loadedPdf.pdfjs.TextLayer({
          container: textContainer,
          textContentSource: page.streamTextContent({ includeMarkedContent: true }),
          viewport,
        });
        textPromise = textLayer.render();
      }

      await Promise.all([renderTask.promise, textPromise]);
      if (!cancelled) setRendered(true);
    };

    void render().catch((error: unknown) => {
      if (cancelled || error instanceof loadedPdf.pdfjs.RenderingCancelledException) return;
      onError(`PDF-Seite ${pageNumber} konnte nicht angezeigt werden.`);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      textContainer?.replaceChildren();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [isNear, loadedPdf, onError, onGeometry, pageNumber, sourcePage, scale, thumbnail]);

  const style = {
    width: `${size.width * scale}px`,
    height: `${size.height * scale}px`,
    "--total-scale-factor": String(scale),
  } as CSSProperties;

  return (
    <div
      ref={setSurfaceRef}
      className={`pdf-pages__surface ${
        thumbnail ? "pdf-pages__thumbnail-surface" : "pdf-pages__page"
      }${active ? " is-active" : ""}${rendered ? " is-rendered" : ""}`}
      data-pdf-page={pageNumber}
      data-pdf-thumb={thumbnail ? "" : undefined}
      style={style}
    >
      <canvas ref={canvasRef} className="pdf-pages__canvas" aria-hidden="true" />
      {!thumbnail ? <div ref={textLayerRef} className="textLayer" hidden={!!ocr} /> : null}
      {isNear && ocr && <OcrTextLayer layer={ocr} width={size.width * scale} height={size.height * scale} />}
      {isNear ? renderOverlay(pageNumber, size.width, size.height, scale, thumbnail) : null}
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

function ThumbnailRail({ railRef, onAppend, busy, children }: Pick<PdfPagesProps, "onAppend" | "busy"> & {
  railRef: RefObject<HTMLElement | null>; children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const enabled = !!onAppend && !busy;
  function dragOver(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = enabled ? "copy" : "none";
    setOver(enabled);
  }
  return (
    <aside ref={railRef} className={"pdf-pages__thumbnail-rail" + (over && enabled ? " is-file-over" : "")}
      aria-label="Seitenvorschau" onDragEnter={dragOver} onDragOver={dragOver}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOver(false);
      }}
      onDrop={event => {
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        if (enabled && event.dataTransfer.files.length) onAppend(Array.from(event.dataTransfer.files));
      }}>
      {children}
      {onAppend && <>
        <input ref={input} hidden type="file" accept=".pdf,application/pdf" multiple disabled={busy}
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length) onAppend(files);
          }} />
        <button type="button" className="pdf-pages__append" disabled={busy} onClick={() => input.current?.click()}
          title="PDF auswählen oder hierher ziehen">
          <span><Plus aria-hidden="true" /></span>PDF anhängen
        </button>
      </>}
    </aside>
  );
}

export function PdfPages({
  data,
  attachments,
  ocrLayers,
  onOcrReady,
  onAppend,
  busy,
  showThumbnails,
  zoom,
  hand,
  onZoom,
  onScale,
  onPage,
  onCount,
  onError,
  renderOverlay,
  navigationRef,
}: PdfPagesProps) {
  const [loadedPdf, setLoadedPdf] = useState<LoadedPdf | null>(null);
  const [pageSizes, setPageSizes] = useState<PageSize[]>([]);
  // PDF.js addresses pages per file. Navigation and annotations always use the
  // continuous page numbers of the combined document.
  const pages = useMemo(() => {
    if (!loadedPdf) return [];
    return [loadedPdf, ...(attachments ?? [])].flatMap(pdf =>
      Array.from({ length: pdf.document.numPages }, (_, index) => ({ pdf, sourcePage: index + 1 })),
    );
  }, [loadedPdf, attachments]);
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
  const onCountRef = useLatest(onCount);
  const onOcrReadyRef = useLatest(onOcrReady);
  const onErrorRef = useLatest(onError);
  const renderOverlayRef = useLatest(renderOverlay);
  const viewportSize = useElementSize(viewportRef);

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

  const firstSize = loadedPdf?.firstSize ?? { width: 595, height: 842 };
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

  const goTo = useCallback(
    (requestedPage: number) => {
      if (pageCount <= 0) return;
      const page = clamp(Number.isFinite(requestedPage) ? Math.round(requestedPage) : 1, 1, pageCount);
      const element = pageElementsRef.current.get(page);
      const viewport = viewportRef.current;
      if (!element || !viewport) return;
      setActivePage(page);
      viewport.scrollTo({
        top: Math.max(0, element.offsetTop - PAGE_GAP),
        left: Math.max(0, element.offsetLeft + element.offsetWidth / 2 - viewport.clientWidth / 2),
        behavior: "instant",
      });
    },
    [pageCount],
  );

  const previousCount = useRef(0);
  useLayoutEffect(() => {
    if (pages.length) onOcrReadyRef.current?.(pages);
  }, [pages, onOcrReadyRef]);

  useLayoutEffect(() => {
    const previous = previousCount.current;
    if (previous === pageCount && pageCount > 0) return;
    previousCount.current = pageCount;
    onCountRef.current(pageCount);
    if (previous && pageCount > previous) goTo(previous + 1);
    if (pageCount < previous) {
      setPageSizes(sizes => sizes.slice(0, pageCount));
      if (pageCount && activePage > pageCount) goTo(pageCount);
    }
  }, [activePage, goTo, onCountRef, pageCount]);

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
        if (visible.size === 0) return;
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
  }, [loadedPdf, pageCount]);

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

  useEffect(() => {
    const navigation: PdfPagesNavigation = { goTo, anchorZoom, pages };
    navigationRef.current = navigation;
    return () => {
      if (navigationRef.current === navigation) navigationRef.current = null;
    };
  }, [anchorZoom, goTo, navigationRef, pages]);

  const handleWheel = useCallback(
    (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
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

  const finishDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  }, []);

  return (
    <div
      className={`pdf-pages${hand ? " is-hand" : ""}${dragging ? " is-dragging" : ""}`}
      aria-busy={loading}
    >
      {showThumbnails && loadedPdf ? (
        <ThumbnailRail railRef={thumbnailRailRef} onAppend={onAppend} busy={busy}>
          <div className="pdf-pages__thumbnail-heading">
            <strong>Seiten</strong>
            <span>{pageCount}</span>
          </div>
          {pages.map(({ pdf, sourcePage }, index) => {
            const pageNumber = index + 1;
            const size = pageSizes[index] ?? pdf.firstSize;
            const thumbnailScale = Math.min(104 / size.width, 138 / size.height);
            return (
              <button
                key={pageNumber}
                type="button"
                className="pdf-pages__thumbnail"
                aria-label={`Seite ${pageNumber}`}
                aria-current={activePage === pageNumber ? "page" : undefined}
                onClick={() => goTo(pageNumber)}
              >
                <PdfSurface
                  loadedPdf={pdf}
                  sourcePage={sourcePage}
                  pageNumber={pageNumber}
                  size={size}
                  scale={thumbnailScale}
                  thumbnail
                  observe={observeThumbnail}
                  active={activePage === pageNumber}
                  onGeometry={updateGeometry}
                  onError={reportRenderError}
                  renderOverlay={renderCurrentOverlay}
                  registerElement={registerThumbnailElement}
                />
                <span>{pageNumber}</span>
              </button>
            );
          })}
        </ThumbnailRail>
      ) : null}

      <div
        ref={viewportRef}
        className="pdf-pages__viewport"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        {loadedPdf ? (
          <div className="pdf-pages__sheets">
            {pages.map(({ pdf, sourcePage }, index) => (
              <PdfSurface
                key={index + 1}
                loadedPdf={pdf}
                sourcePage={sourcePage}
                pageNumber={index + 1}
                size={pageSizes[index] ?? pdf.firstSize}
                scale={pageScale}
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
