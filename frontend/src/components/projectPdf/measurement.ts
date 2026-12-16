import { clamp, type Measurement, type Point } from "./annotations";

export const planScales = [25, 50, 75, 100, 200];
export const measurementColor = "#07834d";

export function parsePlanScale(input: string): number | null {
  const match = input.trim().match(/^(?:1\s*:\s*)?(\d+(?:[.,]\d+)?)$/);
  if (!match) return null;
  const ratio = Number(match[1].replace(",", "."));
  return ratio >= 0.001 && ratio <= 1_000_000 ? ratio : null;
}

export function scaleLabel(ratio: number) {
  return "1:" + String(ratio).replace(".", ",");
}

export function measureEnd(start: Point, end: Point, constrain: boolean): Point {
  if (!constrain) return end;
  return Math.abs(end.x - start.x) > Math.abs(end.y - start.y)
    ? { x: end.x, y: start.y } : { x: start.x, y: end.y };
}

// Keep the result legible on a zoomed-out plan. The saved PDF stays at 11 pt.
export const measureFactor = (scale: number) => Math.max(1, 14 / (11 * scale));

function labelY(y: number, height: number, factor: number) {
  const margin = 8 * factor + 1;
  return height < 2 * margin ? height / 2 : clamp(y, margin, height - margin);
}

// A single signed distance keeps the dimension parallel to the measured
// segment. Limit that distance for both extension lines together at page edges.
export function dimensionLine(value: Measurement, width: number, height: number, requested = value.dimensionOffset ?? 0) {
  const [a, b] = value.points;
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const nx = -dy / (length || 1), ny = dx / (length || 1);
  let offset = requested;
  for (const point of value.points) {
    if (nx) offset = clamp(offset * nx, -point.x, width - point.x) / nx;
    if (ny) offset = clamp(offset * ny, -point.y, height - point.y) / ny;
  }
  const shift = (p: Point) => ({ x: p.x + offset * nx, y: p.y + offset * ny });
  return { first: shift(a), last: shift(b), nx, ny, length, offset };
}

export function moveDimension(value: Measurement, dx: number, dy: number, width: number, height: number,
  scale: number, fromLabel: boolean): Measurement {
  const { nx, ny, offset } = dimensionLine(value, width, height);
  const delta = nx * dx + ny * dy;
  if (Math.abs(delta) * scale <= 1) return value;
  let start = offset;
  if (fromLabel && value.dimensionOffset === undefined) {
    // When dragging an automatically placed or legacy label, start where
    // the user grabbed it. The square grip always starts on the line itself.
    const { x, y } = measureLayout(value, width, height, measureFactor(scale));
    const [a, b] = value.points;
    start = nx * (x - (a.x + b.x) / 2) + ny * (y - (a.y + b.y) / 2);
  }
  const moved = dimensionLine(value, width, height, start + delta).offset;
  if (moved === offset && value.labelOffsetY === undefined && start === offset) return value;
  const next = { ...value, dimensionOffset: moved };
  delete next.labelOffsetY;
  return next;
}

export function dimensionCursor(value: Measurement) {
  const [a, b] = value.points;
  const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI + (value.viewRotation ?? 0);
  return ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"][(Math.round(angle / 45) + 4) % 4];
}

// Coordinates already include PDF.js rotation and UserUnit. One point is 1/72 inch.
// Match the saved PDF appearance, including Helvetica Bold character widths.
export function measureLayout(value: Measurement, width: number, height: number, factor = 1) {
  const [a, b] = value.points;
  const { first, last, nx, ny, length, offset } = dimensionLine(value, width, height);
  const dimension = value.dimensionOffset !== undefined;
  const decimetres = Math.round(length * 25.4 * value.ratio / 7200);
  const label = `${Math.floor(decimetres / 10)},${decimetres % 10} m`;
  const digits = label.length - 3; // Exclude the comma, space and unit.
  const boxWidth = (11 * (0.556 * digits + 0.278 * 2 + 0.889) + 6) * factor;
  let x = (first.x + last.x) / 2, y = (first.y + last.y) / 2 + (value.labelOffsetY ?? 0);
  if (!dimension && length < boxWidth + 14 * factor) {
    if (Math.abs(nx) > Math.abs(ny)) x += (boxWidth / 2 + 7 * factor) * (x + boxWidth + 8 * factor > width ? -1 : 1);
    else if (value.labelOffsetY === undefined) y += y < 22 * factor ? 14 * factor : -14 * factor;
  }
  x = width < boxWidth + 2 ? width / 2 : clamp(x, boxWidth / 2 + 1, width - boxWidth / 2 - 1);
  y = labelY(y, height, factor);
  const tx = 4 * factor * (dimension ? (ny - nx) * Math.SQRT1_2 : nx);
  const ty = 4 * factor * (dimension ? (-nx - ny) * Math.SQRT1_2 : ny);
  const tick = (p: Point) => `M${p.x - tx} ${p.y - ty} L${p.x + tx} ${p.y + ty}`;
  const segment = (p: Point, q: Point) => `M${p.x} ${p.y} L${q.x} ${q.y}`;
  const line = `${segment(first, last)} ${tick(first)} ${tick(last)}`;
  const extensions = offset ? `${segment(a, first)} ${segment(b, last)}` : "";
  return { label, x, y, boxWidth, line, extensions };
}
