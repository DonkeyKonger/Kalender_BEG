import { useRef, useState, type PointerEvent } from "react";
import {
  arrowPath, bounds, calloutPath, clamp, enclosingBox, isNote, move, newNote, noteFont, noteInputStyle, round,
  NOTE_LINE_HEIGHT, NOTE_PADDING,
  type Annotation, type Measurement, type Note, type Point, type Preferences, type Shape, type Tool,
} from "./annotations";
import type { Draft } from "./editor";
import { DimensionGrip, MeasurementInput, MeasurementMark } from "./MeasurementLayer";
import { measureEnd, moveDimension } from "./measurement";
import { turnedSize, turnStyle, turnTransform, unturnPoint } from "./pageLayout";

export type Entry = { index: number; value: Annotation };
type Props = {
  page: number; width: number; height: number; scale: number; thumbnail: boolean;
  entries: Entry[]; tool: Tool; prefs: Preferences; selected: number;
  measureRatio: number | null;
  draft: Draft | null; onDraft: (draft: Draft | null) => void; onDone: () => void;
  onSelect: (index: number) => void; onChange: (value: Annotation, index: number) => void;
  onDelete: (index: number) => void;
};
type Gesture = {
  id: number; start: Point; index: number; original: Annotation;
  action: "draw" | "move" | "resize" | "tip" | "first" | "last" | "label" | "offset";
};

function Drawing({ shape }: { shape: Shape }) {
  const { points, color, kind, strokeWidth } = shape;
  const [a, b] = points;
  const style = { stroke: color, strokeWidth, fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  if (kind === "rectangle") return <rect {...bounds(points)} {...style} />;
  if (kind === "ellipse") {
    const box = bounds(points);
    return <ellipse cx={box.x + box.width / 2} cy={box.y + box.height / 2} rx={box.width / 2} ry={box.height / 2} {...style} />;
  }
  if (kind === "arrow") return <path d={arrowPath(a, b, strokeWidth)} {...style} />;
  return <polyline points={points.map(p => p.x + "," + p.y).join(" ")} {...style} />;
}

function Artwork({ value, editing }: { value: Exclude<Annotation, Measurement>; editing: boolean }) {
  if (value.kind === "highlight") return <g fill={value.color}>
    {value.rects.map((rect, i) => <rect key={i} {...rect} />)}
  </g>;
  if ("points" in value) return <Drawing shape={value} />;
  const { box, tip, fontSize, color, text } = value;
  const x = box.x + NOTE_PADDING, baseline = box.y + NOTE_PADDING + fontSize;
  return <>
    {tip && <path d={calloutPath(box, tip)} stroke={color} fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />}
    <rect {...box} fill={value.background ?? "transparent"} stroke={tip ? color : "none"} strokeWidth={1.5} />
    {!editing && <text x={x} y={baseline} fill={color}
      style={{ font: noteFont(value), textDecoration: value.underline ? "underline" : "none", whiteSpace: "pre" }}>
      {text.split("\n").map((line, i) => <tspan key={i} x={x} y={baseline + i * fontSize * NOTE_LINE_HEIGHT}>{line}</tspan>)}
    </text>}
  </>;
}

function endPoint(a: Point, b: Point, shape: Shape, width: number, height: number, constrain: boolean) {
  if (!constrain) return b;
  const x = b.x - a.x, y = b.y - a.y;
  if (shape.kind === "rectangle" || shape.kind === "ellipse") {
    const length = Math.min(Math.max(Math.abs(x), Math.abs(y)), x < 0 ? a.x : width - a.x, y < 0 ? a.y : height - a.y);
    return { x: a.x + (x < 0 ? -length : length), y: a.y + (y < 0 ? -length : length) };
  }
  return Math.abs(x) > Math.abs(y) ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

export function AnnotationLayer(props: Props) {
  const { page, width, height, scale, tool, prefs, entries, thumbnail, selected, draft, onDraft } = props;
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Entry | null>(null);
  const writing = draft?.value.page === page && !thumbnail ? draft : null;
  const visibleMouse = (event: PointerEvent): Point => {
    const rect = root.current!.getBoundingClientRect();
    return {
      x: clamp(round((event.clientX - rect.left) / scale), 0, width),
      y: clamp(round((event.clientY - rect.top) / scale), 0, height),
    };
  };
  const mouse = (event: PointerEvent, rotation = 0) =>
    unturnPoint(visibleMouse(event), width, height, rotation);
  const pageSize = (value: Annotation) => turnedSize(width, height, value.viewRotation);

  function start(event: PointerEvent, original: Annotation, index: number, action: Gesture["action"]) {
    event.preventDefault();
    event.stopPropagation();
    root.current!.setPointerCapture(event.pointerId);
    gesture.current = { id: event.pointerId, start: mouse(event, original.viewRotation), original, index, action };
  }

  function begin(event: PointerEvent) {
    if (event.button !== 0 || thumbnail || tool === "hand" || tool === "highlight") return;
    if ((event.target as Element).closest("textarea,button")) return;
    // Keep the focus React gives the new textarea. The browser's default
    // pointer action would otherwise move it back to the dialog after mount.
    event.preventDefault();
    if (draft) { props.onDone(); return; }
    const hit = (event.target as Element).closest<SVGGElement>("[data-annotation]");
    const index = hit ? Number(hit.dataset.annotation) : -1;
    const value = index < 0 ? null : entries.find(a => a.index === index)?.value;
    if (tool === "erase") {
      if (value) props.onDelete(index);
      return;
    }
    if (value && isNote(value) && (tool === "text" || tool === "callout")) {
      onDraft({ value, index, ...pageSize(value) });
      return;
    }
    if (tool === "select" || tool === "measure") {
      if (tool === "measure" && !value && selected < 0) return;
      props.onSelect(index);
      if (value?.kind === "measure") {
        if ((event.target as Element).closest(".pp-measure-label")) {
          start(event, value, index, "label");
          return;
        }
        // The end ticks can be grabbed directly, before the handles appear.
        const point = mouse(event, value.viewRotation);
        const [first, last] = value.points.map(p => Math.hypot(p.x - point.x, p.y - point.y));
        if (Math.min(first, last) <= 4 + 5 / scale) {
          start(event, value, index, first <= last ? "first" : "last");
          return;
        }
      }
      if (tool === "select" && value && !isNote(value)) start(event, value, index, "move");
      return;
    }
    const a = mouse(event);
    if (tool === "text" || tool === "callout") {
      const note = newNote(tool, page, a, a, width, height, prefs);
      if (tool === "text") onDraft({ index: -1, value: note, width, height });
      else start(event, note, -1, "draw");
      return;
    }
    start(event, { page, kind: tool, color: prefs.color, strokeWidth: prefs.strokeWidth, points: [a, a] }, -1, "draw");
  }

  function update(event: PointerEvent, final: boolean) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const { start: a, original: item, index, action } = g;
    const b = mouse(event, item.viewRotation), dx = b.x - a.x, dy = b.y - a.y;
    const { width: itemWidth, height: itemHeight } = pageSize(item);
    const distance = Math.hypot(dx, dy);
    let next: Annotation = item;
    if (action === "move") next = move(item, dx, dy, itemWidth, itemHeight);
    else if (item.kind === "measure" && (action === "label" || action === "offset")) {
      next = moveDimension(item, dx, dy, itemWidth, itemHeight, scale, action === "label");
    } else if (item.kind === "measure") {
      const first = action === "first";
      const fixed = item.points[first ? 1 : 0];
      const handle = item.points[first ? 0 : 1];
      const end = measureEnd(fixed, {
        x: clamp(handle.x + dx, 0, itemWidth), y: clamp(handle.y + dy, 0, itemHeight),
      }, event.shiftKey);
      next = { ...item, points: first ? [end, fixed] : [fixed, end] };
    } else if (isNote(item)) {
      if (action === "resize") next = { ...item, box: { ...item.box,
        width: clamp(item.box.width + dx, 32, itemWidth - item.box.x),
        height: clamp(item.box.height + dy, item.fontSize * NOTE_LINE_HEIGHT + 2 * NOTE_PADDING, itemHeight - item.box.y),
      } };
      else if (action === "tip") next = { ...item, tip: b };
      else next = newNote("callout", page, a, b, itemWidth, itemHeight, prefs);
    } else if ("points" in item) {
      if (item.kind === "pen") {
        const last = item.points[item.points.length - 1];
        if (Math.hypot(last.x - b.x, last.y - b.y) > .35 / scale) {
          item.points.push(b);
        }
        next = item;
      } else next = { ...item, points: [a, endPoint(a, b, item, itemWidth, itemHeight, item.kind === "ellipse" || event.shiftKey)] };
    }
    if (!final) { setPreview({ value: next, index }); return; }
    gesture.current = null;
    setPreview(null);
    if ((action === "label" || action === "offset") && next === item) return;
    if (next.kind === "measure" && (action === "first" || action === "last")) {
      const [p, q] = next.points;
      if (Math.hypot(q.x - p.x, q.y - p.y) * scale < 1) return;
    }
    if (isNote(next) && (writing || action === "draw")) {
      onDraft({ value: next, index, ...pageSize(next) });
    } else if (distance * scale > 1 || ("points" in next && next.kind === "pen" && action === "draw" && next.points.length > 3)) {
      if ("points" in next && next.kind === "pen" && action === "draw") next = { ...next, points: next.points.slice(1) };
      props.onChange(next, index);
    }
  }

  function cancelGesture() {
    gesture.current = null;
    setPreview(null);
  }

  const editing = writing && preview && isNote(preview.value) ? preview.value : writing?.value;
  const display = preview || (writing ? { index: writing.index, value: writing.value } : null);
  const shown = display ? [...entries.filter(a => a.index !== display.index), display] : entries;
  const focused = !thumbnail && !draft && selected >= 0 && (tool === "select" || tool === "measure")
    ? shown.find(a => a.index === selected)?.value : null;
  const canMoveNotes = !thumbnail && !draft && (tool === "select" || tool === "text" || tool === "callout");
  const editingSize = editing ? pageSize(editing) : { width, height };
  // Only the stroke catches a drag. Keep the centre available for text selection even at low zoom.
  const noteEdge = (note: Note, index: number) => (
    <rect {...note.box} className="pp-note-edge" fill="none" stroke="transparent"
      strokeWidth={Math.min(8, Math.min(note.box.width, note.box.height) * scale * 0.4)}
      vectorEffect="non-scaling-stroke" pointerEvents="stroke"
      onPointerDown={event => {
        if (event.button !== 0) return;
        if (!writing && tool === "select") props.onSelect(index);
        start(event, note, index, "move");
      }} />
  );
  const editingGesture = (event: PointerEvent, action: Gesture["action"]) => {
    if (editing && writing && event.button === 0) start(event, editing, writing.index, action);
  };
  return <div ref={root} className="pp-annotations" data-mode={thumbnail ? "hand" : tool} data-scale={scale}
    onPointerDown={begin} onPointerMove={event => update(event, false)} onPointerUp={event => update(event, true)}
    onPointerCancel={cancelGesture}
    onContextMenu={tool === "select" ? undefined : cancelGesture}
    onDoubleClick={event => {
      if (tool !== "select" || thumbnail || writing) return;
      const hit = (event.target as Element).closest<SVGGElement>("[data-annotation]");
      const found = entries.find(a => a.index === (hit ? Number(hit.dataset.annotation) : selected));
      if (found && isNote(found.value)) onDraft({ index: found.index, value: found.value, ...pageSize(found.value) });
    }}>
    {shown.some(a => a.value.kind === "highlight") &&
      <svg className="pp-marks" viewBox={"0 0 " + width + " " + height} preserveAspectRatio="none" aria-hidden="true">
        {shown.map(({ index, value }) => value.kind === "highlight" && <g key={index} data-annotation={index} data-kind={value.kind}
          transform={turnTransform(width, height, value.viewRotation)}>
          <Artwork value={value} editing={false} />
        </g>)}
      </svg>}
    <svg className="pp-artwork" viewBox={"0 0 " + width + " " + height} preserveAspectRatio="none" aria-hidden="true">
      {shown.map(({ index, value }) => value.kind !== "highlight" && <g key={index} data-annotation={index} data-kind={value.kind}
        transform={turnTransform(width, height, value.viewRotation)}>
        {value.kind === "measure"
          ? <MeasurementMark value={value} {...pageSize(value)} scale={thumbnail ? 1 : scale} />
          : <Artwork value={value} editing={Boolean(writing && writing.index === index)} />}
        {canMoveNotes && isNote(value) && noteEdge(value, index)}
      </g>)}
      {focused && <g transform={turnTransform(width, height, focused.viewRotation)}>
        {focused.kind === "measure" && <DimensionGrip value={focused} {...pageSize(focused)} scale={scale}
          onStart={event => start(event, focused, selected, "offset")} />}
        {focused.kind === "measure" ? focused.points.map((p, i) => <circle key={i} cx={p.x} cy={p.y}
          r={5 / scale} pointerEvents="all" fill="white" stroke="#168ced" strokeWidth={1.5 / scale}
          cursor="crosshair" onPointerDown={event => {
            if (event.button === 0) start(event, focused, selected, i === 0 ? "first" : "last");
          }}><title>{i === 0 ? "Startpunkt verschieben" : "Endpunkt verschieben"}</title></circle>)
          : !preview && <rect {...enclosingBox(focused)} fill="none" stroke="#1564b9" strokeDasharray="4 3"
            strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
      </g>}
    </svg>
    {!thumbnail && tool === "measure" && props.measureRatio !== null &&
      <MeasurementInput key={props.measureRatio} page={page} width={width} height={height} scale={scale} ratio={props.measureRatio}
        onFinish={value => props.onChange(value, -1)} />}
    {editing && writing && <div className="pp-edit-turned"
      style={turnStyle(width * scale, height * scale, editing.viewRotation)}>
      <textarea className="pp-text-input" aria-label="Anmerkung" autoFocus spellCheck={false}
        aria-description="Enter übernimmt den Text, Umschalt+Enter fügt eine neue Zeile ein, Escape bricht ab."
        maxLength={3000} placeholder="Text" value={editing.text}
        style={noteInputStyle(editing, scale)}
        onChange={event => onDraft({ ...writing, value: { ...editing, text: event.target.value } })}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          props.onDone();
        }} />
      <svg className="pp-edit-frame" viewBox={"0 0 " + editingSize.width + " " + editingSize.height} preserveAspectRatio="none"
        tabIndex={0} role="group" aria-label="Textfeld mit den Pfeiltasten verschieben"
        onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); props.onDone(); return; }
          if (!event.key.startsWith("Arrow")) return;
          event.preventDefault();
          const visibleDx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
          const visibleDy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
          const { x: dx, y: dy } = unturnPoint({ x: visibleDx, y: visibleDy }, 0, 0, editing.viewRotation);
          onDraft({ ...writing, value: move(editing, dx, dy, editingSize.width, editingSize.height) as Note });
        }}>
        {noteEdge(editing, writing.index)}
      </svg>
      <button type="button" className="pp-handle pp-resize" title="Größe ändern" aria-label="Größe ändern"
        style={{ left: (editing.box.x + editing.box.width) * scale, top: (editing.box.y + editing.box.height) * scale }}
        onPointerDown={event => editingGesture(event, "resize")} />
      {editing.tip && <button type="button" className="pp-handle pp-tip" title="Pfeilspitze verschieben" aria-label="Pfeilspitze verschieben"
        style={{ left: editing.tip.x * scale, top: editing.tip.y * scale }}
        onPointerDown={event => editingGesture(event, "tip")} />}
    </div>}
  </div>;
}
