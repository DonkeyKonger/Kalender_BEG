import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Plus, RotateCw, Trash2 } from "lucide-react";

const PAGE_DRAG_TYPE = "application/x-kalender-pdf-page";
const EDGE_SCROLL_ZONE = 48;
const MAX_EDGE_SCROLL_SPEED = 13;

type DropPosition = {
  page: number;
  edge: "before" | "after";
  boundary: number;
};

type PageRailProps = {
  railRef: RefObject<HTMLElement | null>;
  busy: boolean;
  onAppend?: (files: File[]) => void;
  onMove?: (from: number, to: number) => void;
  onRotate?: (page: number) => void;
  onDelete?: (page: number) => boolean;
  activePage: number;
  pageCount: number;
  pageKey: (pageNumber: number) => number;
  renderThumbnail: (pageNumber: number) => ReactNode;
  registerThumbnail: (page: number, element: HTMLElement | null) => void;
  goTo: (page: number) => void;
};

function finalPageForBoundary(from: number, boundary: number): number {
  const sourceIndex = from - 1;
  const finalIndex = boundary > sourceIndex ? boundary - 1 : boundary;
  return finalIndex + 1;
}

export function PageRail({
  railRef,
  busy,
  onAppend,
  onMove,
  onRotate,
  onDelete,
  activePage,
  pageCount,
  pageKey,
  renderThumbnail,
  registerThumbnail,
  goTo,
}: PageRailProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const draggedPageRef = useRef<number | null>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const scrollSpeedRef = useRef(0);
  const [fileOver, setFileOver] = useState(false);
  const [draggedPage, setDraggedPage] = useState<number | null>(null);
  const [dropPosition, setDropPosition] = useState<DropPosition | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [menu, setMenu] = useState<{ page: number; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  function focusThumbnail(page: number) {
    railRef.current?.querySelector<HTMLElement>(`[data-page-number="${page}"]`)?.focus({ preventScroll: true });
  }

  function deletePage(page: number) {
    setMenu(null);
    if (busy || !onDelete || draggedPageRef.current) return;
    if (pageCount <= 1) {
      setAnnouncement("Eine Seite muss erhalten bleiben.");
      return;
    }
    if (!onDelete(page)) return;
    setAnnouncement(`Seite ${page} gelöscht. Noch ${pageCount - 1} von ${pageCount} Seiten.`);
    window.requestAnimationFrame(() => focusThumbnail(Math.min(page, pageCount - 1)));
  }

  function stopEdgeScroll() {
    scrollSpeedRef.current = 0;
    if (scrollFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
  }

  function edgeScrollFrame() {
    const rail = railRef.current;
    if (!rail || scrollSpeedRef.current === 0) {
      scrollFrameRef.current = null;
      return;
    }
    rail.scrollTop += scrollSpeedRef.current;
    scrollFrameRef.current = window.requestAnimationFrame(edgeScrollFrame);
  }

  function updateEdgeScroll(clientY: number) {
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    let speed = 0;
    if (clientY < rect.top + EDGE_SCROLL_ZONE) {
      speed = -MAX_EDGE_SCROLL_SPEED * (1 - Math.max(0, clientY - rect.top) / EDGE_SCROLL_ZONE);
    } else if (clientY > rect.bottom - EDGE_SCROLL_ZONE) {
      speed = MAX_EDGE_SCROLL_SPEED * (1 - Math.max(0, rect.bottom - clientY) / EDGE_SCROLL_ZONE);
    }
    scrollSpeedRef.current = speed;
    if (speed !== 0 && scrollFrameRef.current === null) {
      scrollFrameRef.current = window.requestAnimationFrame(edgeScrollFrame);
    } else if (speed === 0) {
      stopEdgeScroll();
    }
  }

  function clearInternalDrag() {
    draggedPageRef.current = null;
    setDraggedPage(null);
    setDropPosition(null);
    stopEdgeScroll();
  }

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current);
  }, []);

  function movePage(from: number, to: number, focusMovedPage = false) {
    if (!onMove || busy || from === to || to < 1 || to > pageCount) return;
    onMove(from, to);
    setAnnouncement(`Seite ${from} an Position ${to} verschoben.`);
    if (focusMovedPage) {
      window.requestAnimationFrame(() => {
        railRef.current?.querySelector<HTMLElement>(`[data-page-number="${to}"]`)?.focus();
      });
    }
  }

  function handleThumbnailKeyDown(event: KeyboardEvent<HTMLElement>, page: number) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) deletePage(page);
      return;
    }
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!offset) return;
    event.preventDefault();
    event.stopPropagation();
    movePage(page, page + offset, true);
  }

  function internalDropPosition(event: DragEvent<HTMLElement>): DropPosition {
    const rail = event.currentTarget;
    const rect = rail.getBoundingClientRect();
    const target = document.elementFromPoint(rect.left + rect.width / 2, event.clientY)
      ?.closest<HTMLElement>("[data-page-rail-item]");
    if (!target || !rail.contains(target)) {
      const first = rail.querySelector(".pdf-pages__thumbnail-heading");
      if (first && event.clientY <= first.getBoundingClientRect().bottom) {
        return { page: 1, edge: "before", boundary: 0 };
      }
      return { page: pageCount, edge: "after", boundary: pageCount };
    }
    const page = Number(target.dataset.pageRailItem);
    // Dropping in the middle moves the source into the hovered slot. Near
    // either edge the insertion line controls which side it lands on.
    const itemRect = target.getBoundingClientRect();
    const fraction = (event.clientY - itemRect.top) / itemRect.height;
    const edge = fraction < (page > draggedPageRef.current! ? 0.35 : 0.65) ? "before" : "after";
    return { page, edge, boundary: edge === "before" ? page - 1 : page };
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    const types = Array.from(event.dataTransfer.types);
    if (draggedPageRef.current && types.includes(PAGE_DRAG_TYPE)) {
      if (!onMove || busy) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      setFileOver(false);
      updateEdgeScroll(event.clientY);
      const position = internalDropPosition(event);
      const from = draggedPageRef.current;
      const next = finalPageForBoundary(from, position.boundary) === from ? null : position;
      setDropPosition(previous => previous?.boundary === next?.boundary ? previous : next);
      return;
    }
    if (!types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = onAppend && !busy ? "copy" : "none";
    setFileOver(Boolean(onAppend && !busy));
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    const types = Array.from(event.dataTransfer.types);
    if (draggedPageRef.current && types.includes(PAGE_DRAG_TYPE)) {
      event.preventDefault();
      event.stopPropagation();
      const from = draggedPageRef.current;
      const position = internalDropPosition(event);
      movePage(from, finalPageForBoundary(from, position.boundary));
      clearInternalDrag();
      return;
    }
    if (!types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setFileOver(false);
    if (onAppend && !busy && event.dataTransfer.files.length) {
      onAppend(Array.from(event.dataTransfer.files));
    }
  }

  const canMove = Boolean(onMove && !busy && pageCount > 1);
  return (
    <aside
      ref={railRef}
      className={`pdf-pages__thumbnail-rail${fileOver ? " is-file-over" : ""}`}
      aria-label="Seitenvorschau"
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setFileOver(false);
          setDropPosition(null);
          stopEdgeScroll();
        }
      }}
      onDrop={handleDrop}
    >
      <div className="pdf-pages__thumbnail-heading">
        <strong>Seiten</strong>
        <span>{pageCount}</span>
      </div>
      {Array.from({ length: pageCount }, (_, index) => {
        const page = index + 1;
        const active = page === activePage;
        const dropEdge = dropPosition?.page === page ? dropPosition.edge : undefined;
        return (
          <div
            key={pageKey(page)}
            className={`pdf-pages__thumbnail-item${active ? " is-active" : ""}${draggedPage === page ? " is-dragging" : ""}`}
            data-page-rail-item={page}
            data-drop-edge={dropEdge}
            onContextMenu={event => {
              if (!onDelete || busy) return;
              event.preventDefault();
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({ page, x: event.clientX || rect.right, y: event.clientY || rect.top });
            }}
          >
            <div className="pdf-pages__thumbnail-visual">
              <button
                ref={element => registerThumbnail(page, element)}
                type="button"
                className="pdf-pages__thumbnail"
                data-page-number={page}
                aria-label={`Seite ${page}`}
                aria-current={active ? "page" : undefined}
                title={canMove ? "Ziehen oder mit Alt + ↑ / ↓ verschieben · Entf oder Rücktaste zum Löschen" : undefined}
                aria-keyshortcuts={canMove ? "Alt+ArrowUp Alt+ArrowDown Delete Backspace" : undefined}
                draggable={canMove}
                onClick={event => {
                  event.currentTarget.focus({ preventScroll: true });
                  goTo(page);
                }}
                onKeyDown={event => handleThumbnailKeyDown(event, page)}
                onDragStart={event => {
                  if (!canMove) {
                    event.preventDefault();
                    return;
                  }
                  draggedPageRef.current = page;
                  setDraggedPage(page);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(PAGE_DRAG_TYPE, String(page));
                }}
                onDragEnd={clearInternalDrag}
              >
                {renderThumbnail(page)}
                <span className="pdf-pages__thumbnail-number">{page}</span>
              </button>
              {onRotate ? (
                <button
                  type="button"
                  className="pdf-pages__thumbnail-rotate"
                  aria-label={`Seite ${page} um 90 Grad im Uhrzeigersinn drehen`}
                  title="90° im Uhrzeigersinn drehen"
                  disabled={busy}
                  onClick={() => onRotate(page)}
                >
                  <RotateCw aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        );
      })}
      {onAppend ? (
        <>
          <input
            ref={inputRef}
            hidden
            type="file"
            accept=".pdf,application/pdf"
            multiple
            disabled={busy}
            onChange={event => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length) onAppend(files);
            }}
          />
          <button
            type="button"
            className="pdf-pages__append"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            title="PDF auswählen oder hierher ziehen"
          >
            <span><Plus aria-hidden="true" /></span>
            PDF anhängen
          </button>
        </>
      ) : null}
      {menu && onDelete && !busy && (
        <div className="pdf-pages__thumbnail-menu" role="menu" aria-label={`Seite ${menu.page}`}
          style={{ left: menu.x, ...(menu.y > window.innerHeight - 60 ? { bottom: window.innerHeight - menu.y } : { top: menu.y }) }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setMenu(null);
              focusThumbnail(menu.page);
            } else if (event.key === "Delete" || event.key === "Backspace") {
              handleThumbnailKeyDown(event, menu.page);
            } else if (event.ctrlKey || event.metaKey) setMenu(null);
          }}>
          <button type="button" role="menuitem" autoFocus aria-disabled={pageCount <= 1}
            onPointerDown={event => event.preventDefault()}
            onBlur={() => setMenu(null)}
            onClick={() => deletePage(menu.page)}>
            <Trash2 aria-hidden="true" />
            {pageCount <= 1 ? "Eine Seite muss erhalten bleiben" : `Seite ${menu.page} löschen`}
          </button>
        </div>
      )}
      <span className="pdf-pages__rail-announcement" aria-live="polite">{announcement}</span>
    </aside>
  );
}
