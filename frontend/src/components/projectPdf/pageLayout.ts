import type { CSSProperties } from "react";
import type { Point } from "./annotations";

// page is the stable, 1-based position in the originally loaded PDF followed by
// its attachments. Entries are stored in display order. Angles are clockwise.
export type PageEntry = { page: number; rotation: number };

export function initialLayout(count: number, offset = 0): PageEntry[] {
  return Array.from({ length: count }, (_, i) => ({ page: offset + i + 1, rotation: 0 }));
}

// PDF.js keeps the original files open across saves. The server, however,
// starts with the latest saved order and rotation, then appends any new files.
export function relativeLayout(count: number, current?: PageEntry[], saved?: PageEntry[], alreadyDeleted = 0) {
  if (current === saved) return undefined;
  const previous = new Map(saved?.map(({ page, rotation }, i) => [page, { page: i + 1, rotation }]));
  const result = (current ?? initialLayout(count)).map(({ page, rotation }) => {
    const before = previous.get(page);
    return { page: before?.page ?? page - alreadyDeleted, rotation: (rotation - (before?.rotation ?? 0) + 360) % 360 };
  });
  return result.length !== count || result.some(({ page, rotation }, i) => page !== i + 1 || rotation) ? result : undefined;
}

export function pageUpdate(sourceCount: number, added: number, current?: PageEntry[], saved?: PageEntry[]) {
  const basePages = saved?.length ?? sourceCount - added;
  const count = basePages + added;
  const pageLayout = relativeLayout(count, current, saved, sourceCount - count);
  if (!pageLayout || pageLayout.length === count) return { basePages, pageLayout };

  // Explicitly authorize each deletion in the server's numbering, even when
  // only the last page was removed and the remaining order is unchanged.
  const kept = new Set(pageLayout.map(entry => entry.page));
  const deletedPages = [];
  for (let page = 1; page <= count; page++) {
    if (!kept.has(page)) deletedPages.push(page);
  }
  return { basePages, pageLayout, deletedPages };
}

// All helpers take the dimensions of the *visible* page, after rotation.
export function turnedSize(width: number, height: number, rotation = 0) {
  return rotation % 180 ? { width: height, height: width } : { width, height };
}

export function turnTransform(width: number, height: number, rotation = 0) {
  switch (rotation) {
    case 90: return `matrix(0,1,-1,0,${width},0)`;
    case 180: return `matrix(-1,0,0,-1,${width},${height})`;
    case 270: return `matrix(0,-1,1,0,0,${height})`;
  }
}

export function turnStyle(width: number, height: number, rotation = 0): CSSProperties {
  return {
    position: "absolute", left: 0, top: 0, transformOrigin: "0 0",
    ...turnedSize(width, height, rotation), transform: turnTransform(width, height, rotation),
  };
}

export function unturnPoint({ x, y }: Point, width: number, height: number, rotation = 0): Point {
  switch (rotation) {
    case 90: return { x: y, y: width - x };
    case 180: return { x: width - x, y: height - y };
    case 270: return { x: height - y, y: x };
    default: return { x, y };
  }
}
