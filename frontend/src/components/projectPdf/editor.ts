import type { Annotation, Note } from "./annotations";
import { fitNote, noteFont, NOTE_PADDING, wrapText } from "./annotations";

export type Draft = { index: number; value: Note; width: number; height: number };
export type Editor = {
  items: Annotation[];
  undo: Annotation[][];
  redo: Annotation[][];
  selected: number;
  draft: Draft | null;
};

export function editor(items: Annotation[]): Editor {
  return { items, undo: [], redo: [], selected: -1, draft: null };
}

export function record(e: Editor, items: Annotation[], selected = -1): Editor {
  return { items, undo: [...e.undo.slice(-59), e.items], redo: [], selected, draft: null };
}

export function replace(e: Editor, index: number, value: Annotation): Editor {
  const next = e.items.slice();
  next[index] = value;
  return record(e, next, index);
}

export function remove(e: Editor, index: number) {
  return record(e, e.items.filter((_, n) => n !== index));
}

export function historyStep(e: Editor, direction: "undo" | "redo"): Editor {
  const source = e[direction];
  if (!source.length || e.draft) return e;
  const other = direction === "undo" ? "redo" : "undo";
  return { ...editor(source[source.length - 1]), [direction]: source.slice(0, -1), [other]: [...e[other], e.items] };
}

export function changeDraft(e: Editor, value: Note): Editor {
  if (!e.draft) return e;
  const { width, height } = e.draft;
  return { ...e, draft: { ...e.draft, value: fitNote(value, width, height) } };
}

export const NOTE_OVERFLOW_MESSAGE = "Der Text passt nicht auf die Seite. Bitte kürzen oder die Schrift verkleinern.";

export function finishDraft(e: Editor): Editor {
  if (!e.draft) return e;
  const { index, value, height } = e.draft;
  if (!value.text.trim()) return { ...e, draft: null, selected: -1 };
  if (value.box.height > height) throw new Error(NOTE_OVERFLOW_MESSAGE);
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = noteFont(value);
  const text = wrapText(value.text, value.box.width - 2 * NOTE_PADDING, line => ctx.measureText(line).width);
  const item = { ...value, text };
  if (index < 0) return record(e, [...e.items, item]);
  if (JSON.stringify(e.items[index]) === JSON.stringify(item)) return { ...e, draft: null, selected: -1 };
  return { ...replace(e, index, item), selected: -1 };
}
