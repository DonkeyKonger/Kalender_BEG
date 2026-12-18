import type { Annotation, Note } from "./annotations";
import { initialLayout, type PageEntry } from "./pageLayout";
import type { PdfAttachment } from "./pdfAttachments";
import { fitNote, noteFont, NOTE_PADDING, wrapText } from "./annotations";

export type Draft = { index: number; value: Note; width: number; height: number };
type Snapshot<A = PdfAttachment> = {
  items: Annotation[];
  attachments: A[];
  layout?: PageEntry[];
};
export type Editor<A = PdfAttachment> = Snapshot<A> & {
  undo: Snapshot<A>[];
  redo: Snapshot<A>[];
  selected: number;
  draft: Draft | null;
};

export function editor<A = PdfAttachment>(items: Annotation[], attachments: A[] = [], layout?: PageEntry[]): Editor<A> {
  return { items, attachments, layout, undo: [], redo: [], selected: -1, draft: null };
}

function snapshot({ items, attachments, layout }: Editor): Snapshot {
  return layout ? { items, attachments, layout } : { items, attachments };
}

export function record(e: Editor, items: Annotation[], selected = -1): Editor {
  return { items, attachments: e.attachments, layout: e.layout, undo: [...e.undo.slice(-59), snapshot(e)], redo: [], selected, draft: null };
}

export function appendPdfs(e: Editor, files: PdfAttachment[], sourceCount: number): Editor {
  // Deleted sheets still occupy their original slots in the loaded PDF.js files.
  const layout = e.layout && e.layout.concat(initialLayout(
    files.reduce((total, file) => total + file.document.numPages, 0), sourceCount,
  ));
  return { ...record(e, e.items), attachments: [...e.attachments, ...files], layout };
}

export type PageChange = { kind: "move"; from: number; to: number } | { kind: "rotate" | "delete"; page: number };

export function changePage(e: Editor, count: number, change: PageChange): Editor {
  const before = e.layout ?? initialLayout(count);
  const layout = before.slice();
  if (change.kind === "move") {
    const { from, to } = change;
    if (from === to || !layout[from - 1] || !layout[to - 1]) return e;
    layout.splice(to - 1, 0, ...layout.splice(from - 1, 1));
  } else if (change.kind === "delete") {
    if (layout.length <= 1 || !layout[change.page - 1]) return e;
    layout.splice(change.page - 1, 1);
  } else {
    const entry = layout[change.page - 1];
    if (!entry) return e;
    layout[change.page - 1] = { ...entry, rotation: (entry.rotation + 90) % 360 };
  }

  const positions = new Map(layout.map(({ page }, i) => [page, i + 1]));
  const kept = change.kind === "delete" ? e.items.filter(item => item.page !== change.page) : e.items;
  const items = kept.map(item => {
    if (change.kind === "rotate" && item.page === change.page) {
      // Preserve the annotation's own drawing coordinates, including text and
      // measurement labels. New annotations start in the new orientation.
      const { viewRotation = 0, ...rest } = item;
      return viewRotation === 270 ? rest : { ...item, viewRotation: viewRotation + 90 };
    }
    const page = positions.get(before[item.page - 1].page)!;
    return item.page === page ? item : { ...item, page };
  });
  return { ...record(e, items), layout };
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
  return { ...source[source.length - 1], draft: null, selected: -1, undo: e.undo, redo: e.redo,
    [direction]: source.slice(0, -1), [other]: [...e[other], snapshot(e)] };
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
