import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { clamp, type Measurement } from "./annotations";
import { dimensionCursor, dimensionLine, measureEnd, measureFactor, measureLayout, measurementColor, scaleLabel } from "./measurement";

type Surface = { width: number; height: number; scale: number };

export function MeasurementMark({ value, width, height, scale }: Surface & { value: Measurement }) {
  const factor = measureFactor(scale);
  const { line, extensions, label, x, y, boxWidth } = measureLayout(value, width, height, factor);
  return <>
    <title>{label} · {scaleLabel(value.ratio)}</title>
    <path d={line + " " + extensions} fill="none" stroke="transparent" strokeWidth={10} vectorEffect="non-scaling-stroke" />
    {extensions && <path className="pp-measure-extensions" d={extensions} fill="none" stroke={value.color}
      strokeWidth={0.45 * factor} />}
    <path className="pp-measure-line" d={line} fill="none" stroke={value.color}
      strokeWidth={(value.dimensionOffset === undefined ? 1.1 : 0.65) * factor} strokeLinecap="round" />
    <g className="pp-measure-label" style={{ "--measure-cursor": dimensionCursor(value) } as CSSProperties}>
      <rect x={x - boxWidth / 2} y={y - 8 * factor} width={boxWidth} height={16 * factor} fill="#fff" />
      <text x={x} y={y + 4 * factor} textAnchor="middle" fill={value.color}
        style={{ font: `bold ${11 * factor}px Arial, sans-serif` }}>{label}</text>
    </g>
  </>;
}

// Only the selected measurement gets a grip. The two circular anchors
// remain on the actual measured points and are edited independently.
export function DimensionGrip({ value, width, height, scale, onStart }: Surface & {
  value: Measurement; onStart: (event: PointerEvent) => void;
}) {
  const { first, last, nx, ny, length } = dimensionLine(value, width, height);
  if (!length) return null;
  const gap = 13 / scale;
  const margin = 7 / scale;
  const positions = [
    { x: last.x + ny * gap, y: last.y - nx * gap },
    { x: first.x - ny * gap, y: first.y + nx * gap },
    { x: last.x - ny * gap, y: last.y + nx * gap },
  ];
  const grip = positions.find(p => p.x >= margin && p.x <= width - margin && p.y >= margin && p.y <= height - margin);
  if (!grip) return null;
  return <g className="pp-dimension-grip" pointerEvents="all" cursor={dimensionCursor(value)}
    transform={`translate(${grip.x} ${grip.y}) scale(${1 / scale}) rotate(${Math.atan2(-nx, ny) * 180 / Math.PI})`}
    onPointerDown={event => { if (event.button === 0) onStart(event); }}>
    <title>Maßlinie parallel verschieben</title>
    <rect x={-8} y={-8} width={16} height={16} fill="transparent" />
    <rect x={-6} y={-6} width={12} height={12} rx={2} fill="#168ced" stroke="white" />
    <path d="M-3 -1.5H3 M-3 1.5H3" stroke="white" strokeWidth={1.2} />
  </g>;
}

// Keep the live line local to its page. Only a completed measurement enters undo history.
export function MeasurementInput({ width, height, scale, page, ratio, onFinish }: Surface & {
  page: number; ratio: number; onFinish: (value: Measurement) => void;
}) {
  const pointer = useRef<number | null>(null);
  const [line, setLine] = useState<Measurement | null>(null);
  function point(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: clamp((event.clientX - rect.left) * width / rect.width, 0, width),
      y: clamp((event.clientY - rect.top) * height / rect.height, 0, height),
    };
  }
  function update(event: PointerEvent<SVGSVGElement>, finish: boolean) {
    if (!line || (pointer.current !== null && event.pointerId !== pointer.current)) return;
    const start = line.points[0];
    const end = measureEnd(start, point(event), event.shiftKey);
    const value = { ...line, points: [start, end] };
    if (!finish) { setLine(value); return; }
    pointer.current = null;
    // A click without dragging sets the first point. The next click sets the second.
    if (Math.hypot(end.x - start.x, end.y - start.y) * scale < 1) {
      setLine({ ...line, points: [start, start] });
      return;
    }
    setLine(null);
    onFinish(value);
  }
  return <svg className="pp-measure-input" data-drawing={!!line} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
    aria-label="Messstrecke" onPointerDown={event => {
      if (event.button !== 0 || pointer.current !== null) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = event.pointerId;
      if (!line) {
        const start = point(event);
        setLine({ kind: "measure", page, ratio, points: [start, start], color: measurementColor });
      }
    }}
    onPointerMove={event => update(event, false)}
    onPointerUp={event => { if (pointer.current === event.pointerId) update(event, true); }}
    onPointerCancel={() => { pointer.current = null; setLine(null); }}
    onPointerLeave={() => { if (pointer.current === null) setLine(null); }}>
    {line && <g pointerEvents="none">
      {line.points[0] !== line.points[1] && <MeasurementMark value={line} width={width} height={height} scale={scale} />}
      {line.points.map((p, index) => <circle key={index} cx={p.x} cy={p.y} r={3 / scale} fill={line.color} />)}
    </g>}
  </svg>;
}
