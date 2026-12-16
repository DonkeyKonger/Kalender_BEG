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

// Coordinates already include PDF.js rotation and UserUnit. One point is 1/72 inch.
// Match the saved PDF appearance, including Helvetica Bold character widths.
export function measureLayout(value: Measurement, width: number, height: number, factor = 1) {
  const [a, b] = value.points;
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const decimetres = Math.round(length * 25.4 * value.ratio / 7200);
  const label = `${Math.floor(decimetres / 10)},${decimetres % 10} m`;
  const digits = label.length - 3; // Exclude the comma, space and unit.
  const boxWidth = (11 * (0.556 * digits + 0.278 * 2 + 0.889) + 6) * factor;
  let x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  if (length < boxWidth + 14 * factor) {
    if (Math.abs(dy) > Math.abs(dx)) x += (boxWidth / 2 + 7 * factor) * (x + boxWidth + 8 * factor > width ? -1 : 1);
    else y += y < 22 * factor ? 14 * factor : -14 * factor;
  }
  x = width < boxWidth + 2 ? width / 2 : clamp(x, boxWidth / 2 + 1, width - boxWidth / 2 - 1);
  y = height < 16 * factor + 2 ? height / 2 : clamp(y, 8 * factor + 1, height - 8 * factor - 1);
  const tickScale = 4 * factor / (length || 1);
  const nx = -dy * tickScale, ny = dx * tickScale;
  const tick = (p: Point) => `M${p.x - nx} ${p.y - ny} L${p.x + nx} ${p.y + ny}`;
  const line = `M${a.x} ${a.y} L${b.x} ${b.y} ${tick(a)} ${tick(b)}`;
  return { label, x, y, boxWidth, line };
}
