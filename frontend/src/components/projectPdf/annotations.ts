// Geometry stays in the cropped PDF.js viewport in which an annotation was
// created. viewRotation maps it to the currently visible page orientation.
export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
type Base = { page: number; color: string; viewRotation?: number };
export type Mark = Base & { kind: "highlight"; rects: Box[] };
export type Measurement = Base & {
  kind: "measure"; ratio: number; points: Point[];
  // Signed distance normal to the two fixed measurement points, in PDF points.
  dimensionOffset?: number;
  // Older documents positioned just the label, vertically.
  labelOffsetY?: number;
};
export type Shape = Base & {
  kind: "pen" | "line" | "arrow" | "rectangle" | "ellipse";
  points: Point[];
  strokeWidth: number;
};
export type NoteStyle = {
  color: string;
  background: string | null;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
};
export type Note = Base & NoteStyle & {
  kind: "text" | "callout";
  box: Box;
  text: string;
  tip?: Point;
};
export type Annotation = Mark | Shape | Note | Measurement;
export type Tool = Annotation["kind"] | "select" | "hand" | "erase";
export type Preferences = NoteStyle & { strokeWidth: number; marker: string };

export const markers = [
  ["Gelb", "#ffea00"], ["Orange", "#ffad00"], ["Koralle", "#ff5f43"], ["Pink", "#ff5798"],
  ["Magenta", "#e559ff"], ["Violett", "#9875ff"], ["Blau", "#529cff"], ["Cyan", "#00e6ff"],
  ["Mint", "#00efa6"], ["Limette", "#9bf211"],
];
export const inks = [
  ["Dunkelblau", "#183049"], ["Blau", "#0867cb"], ["Rot", "#d22a3a"], ["Grün", "#07834d"],
  ["Violett", "#844ac2"], ["Orange", "#ed7813"],
];
export const defaults: Preferences = {
  color: inks[1][1], marker: markers[0][1], background: null, fontSize: 12, strokeWidth: 2,
  bold: false, italic: false, underline: false,
};

export function isNote(a: Annotation): a is Note {
  return a.kind === "text" || a.kind === "callout";
}

export function preferencesFor(a: Annotation | undefined, previous: Preferences): Preferences {
  if (!a || a.kind === "measure") return previous;
  if (a.kind === "highlight") return { ...previous, marker: a.color };
  if ("points" in a) return { ...previous, color: a.color, strokeWidth: a.strokeWidth };
  const { fontSize, bold, italic, underline, color, background } = a;
  return { ...previous, fontSize, bold, italic, underline, color, background };
}

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
export const round = (n: number) => Math.round(n * 100) / 100;

export function bounds(points: Point[]): Box {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function enclosingBox(a: Annotation): Box {
  if ("box" in a) return a.box;
  if ("points" in a) return bounds(a.points);
  return bounds(a.rects.flatMap(r => [r, { x: r.x + r.width, y: r.y + r.height }]));
}

export function move(a: Annotation, dx: number, dy: number, width: number, height: number): Annotation {
  const b = enclosingBox(a);
  const x = clamp(dx, -b.x, width - b.width - b.x);
  const y = clamp(dy, -b.y, height - b.height - b.y);
  // Translate both endpoints by exactly the same vector, without rounding the length.
  if (a.kind === "measure") return { ...a, points: a.points.map(p => ({ x: p.x + x, y: p.y + y })) };
  const offset = <T extends Point>(p: T) => ({ ...p, x: round(p.x + x), y: round(p.y + y) });
  // A callout stays attached to its reference even when its text is moved.
  if ("box" in a) return { ...a, box: offset(a.box) };
  if ("points" in a) return { ...a, points: a.points.map(offset) };
  return { ...a, rects: a.rects.map(offset) };
}

// Match the text geometry in project_pdf_editor._text_commands (PDF points).
export const NOTE_PADDING = 4;
export const NOTE_LINE_HEIGHT = 1.25;
const NOTE_FONT = "Arial, sans-serif";

export function noteFont(n: NoteStyle): string {
  return (n.italic ? "italic " : "") + (n.bold ? "bold " : "") + n.fontSize + "px " + NOTE_FONT;
}

export function noteInputStyle(note: Note, scale: number) {
  // Lay out native text at the page's actual CSS size. Scaling the textarea
  // as a layer can magnify a low-resolution raster of the text and caret.
  const { box, fontSize, bold, italic, underline, color } = note;
  const padding = NOTE_PADDING * scale;
  // Arial's baseline is about 0.97em down a 1.25em line. The PDF and SVG
  // place it at 1em. Shift the content without changing the usable height.
  const baselineOffset = Math.min(padding, fontSize * scale * 0.03);
  return {
    left: box.x * scale, top: box.y * scale,
    width: box.width * scale, height: box.height * scale,
    paddingInline: padding, paddingTop: padding + baselineOffset, paddingBottom: padding - baselineOffset,
    fontFamily: NOTE_FONT, fontSize: fontSize * scale, lineHeight: NOTE_LINE_HEIGHT,
    fontWeight: bold ? "bold" : "normal", fontStyle: italic ? "italic" : "normal",
    textDecoration: underline ? "underline" : "none", color,
  };
}

// Use the same explicit line breaks for the on-screen preview and the saved PDF.
export function wrapText(text: string, width: number, measure: (s: string) => number) {
  const result: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (line && measure(line + char) > width) {
        if (char === " ") {
          result.push(line);
          line = "";
          continue;
        }
        const at = line.lastIndexOf(" ");
        result.push(at > 0 ? line.slice(0, at) : line);
        line = at > 0 ? line.slice(at + 1) : "";
      }
      line += char;
    }
    result.push(line);
  }
  return result.join("\n");
}

export function fitNote(note: Note, width: number, height: number): Note {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = noteFont(note);
  const w = Math.min(width, Math.max(note.box.width, note.fontSize + 10));
  const lines = wrapText(note.text, w - 2 * NOTE_PADDING, line => context.measureText(line).width);
  // An overflowing draft must be able to fit again after the user shortens it.
  const minHeight = note.box.height > height ? 0 : note.box.height;
  const h = Math.max(minHeight, lines.split("\n").length * note.fontSize * NOTE_LINE_HEIGHT + 2 * NOTE_PADDING);
  return { ...note, box: {
    x: clamp(note.box.x, 0, width - w), y: clamp(note.box.y, 0, height - h), width: w, height: h,
  } };
}

export function newNote(kind: Note["kind"], page: number, start: Point, end: Point,
  width: number, height: number, prefs: Preferences): Note {
  const { color, fontSize, background, bold, italic, underline } = prefs;
  const callout = kind === "callout";
  const w = Math.min(width, callout ? 154 : 185);
  const h = Math.min(height, fontSize * NOTE_LINE_HEIGHT + 2 * NOTE_PADDING);
  const left = callout && start.x > width / 2;
  const auto = callout && Math.hypot(end.x - start.x, end.y - start.y) < 10;
  const x = auto ? start.x + (left ? -w - 40 : 40) : end.x - (callout && end.x < start.x ? w : 0);
  const y = auto ? start.y - h - 24 : end.y - h / 2;
  return {
    kind, page, color, background, bold, italic, underline, fontSize, text: "",
    ...(callout ? { tip: start } : {}),
    box: { x: clamp(x, 0, width - w), y: clamp(y, 0, height - h), width: w, height: h },
  };
}

export function arrowPath(a: Point, b: Point, strokeWidth: number) {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const leg = 6 + strokeWidth * 2;
  const wing = (rad: number) => (b.x - leg * Math.cos(rad)) + " " + (b.y - leg * Math.sin(rad));
  return 'M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y + ' M' + wing(angle - .46) +
    ' L' + b.x + ' ' + b.y + ' L' + wing(angle + .46);
}

export function calloutPath(box: Box, tip: Point) {
  const a = { x: clamp(tip.x, box.x, box.x + box.width), y: clamp(tip.y, box.y, box.y + box.height) };
  return a.x === tip.x && a.y === tip.y ? "" : arrowPath(a, tip, 1.5);
}

export function selectedTextMarks(viewer: HTMLElement, color: string): Mark[] {
  const selection = viewer.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
  const range = selection.getRangeAt(0);
  if (!viewer.contains(range.commonAncestorContainer)) return [];
  const result: Mark[] = [];
  for (const layer of viewer.querySelectorAll<HTMLElement>("[data-pdf-page] .textLayer")) {
    if (!range.intersectsNode(layer)) continue;
    const page = layer.closest<HTMLElement>("[data-pdf-page]")!;
    const surface = page.querySelector<HTMLElement>(".pp-annotations");
    if (!surface) continue;
    const frame = surface.getBoundingClientRect();
    const scale = Number(surface.dataset.scale);
    const rects: Box[] = [];
    // Only collect text nodes, not the wrappers or the full-size PDF.js selection sentinel.
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      if (!range.intersectsNode(node) || !node.textContent) continue;
      const part = document.createRange();
      part.selectNodeContents(node);
      if (range.startContainer === node) part.setStart(node, range.startOffset);
      if (range.endContainer === node) part.setEnd(node, range.endOffset);
      // A selected space has a width and should remain highlighted on release.
      if (part.collapsed) continue;
      for (const r of part.getClientRects()) {
        const x = Math.max(0, r.left - frame.left), y = Math.max(0, r.top - frame.top);
        const width = Math.min(frame.width, r.right - frame.left) - x;
        const height = Math.min(frame.height, r.bottom - frame.top) - y;
        if (width > .1 && height > .1) rects.push({
          x: round(x / scale), y: round(y / scale), width: round(width / scale), height: round(height / scale),
        });
      }
    }
    if (rects.length) result.push({ kind: "highlight", color, page: Number(page.dataset.pdfPage), rects });
  }
  if (result.length) selection.removeAllRanges();
  return result;
}
