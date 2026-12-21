import assert from "node:assert/strict";
import { after, test } from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { printPdf } from "../src/components/projectPdf/pdfPrint.ts";
import { pdfZoomShortcut, readPdfZoom, writePdfZoom } from "../src/components/projectPdf/zoom.ts";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let bundleNumber = 0;

async function importBundle(relativeEntry, plugins = []) {
  const result = await build({
    entryPoints: [resolve(frontendRoot, relativeEntry)],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    jsx: "automatic",
    write: false,
    plugins,
  });
  const source = result.outputFiles[0].text;
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${bundleNumber++}`;
  return import(url);
}

const apiMockPlugin = {
  name: "project-pdf-api-mock",
  setup(esbuild) {
    esbuild.onResolve({ filter: /^\.\.\/(?:\.\.\/)?lib\/api$/ }, () => ({
      path: "project-pdf-api-mock",
      namespace: "project-pdf-test",
    }));
    esbuild.onLoad({ filter: /.*/, namespace: "project-pdf-test" }, () => ({
      contents: `
        export class ApiError extends Error {
          constructor(status, detail) {
            super(typeof detail === "string" ? detail : JSON.stringify(detail));
            this.name = "ApiError";
            this.status = status;
            this.detail = detail;
          }
        }
        export const authenticatedFetch = (...args) => globalThis.__projectPdfAuthenticatedFetch(...args);
        export const api = new Proxy({}, { get: (_, name) => globalThis.__projectPdfFolders[name] });
      `,
      loader: "js",
    }));
  },
};

const previousDocument = globalThis.document;
const previousNodeFilter = globalThis.NodeFilter;
globalThis.document = {
  createElement(name) {
    assert.equal(name, "canvas");
    return {
      getContext(kind) {
        assert.equal(kind, "2d");
        return {
          font: "",
          measureText: (text) => ({ width: text.length * 5 }),
        };
      },
    };
  },
};
globalThis.NodeFilter = { SHOW_TEXT: 4 };

after(() => {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
  if (previousNodeFilter === undefined) delete globalThis.NodeFilter;
  else globalThis.NodeFilter = previousNodeFilter;
  delete globalThis.__projectPdfAuthenticatedFetch;
});

const annotations = await importBundle("src/components/projectPdf/annotations.ts");
const measurement = await importBundle("src/components/projectPdf/measurement.ts");
const editorModule = await importBundle("src/components/projectPdf/editor.ts");
const apiModule = await importBundle("src/components/projectPdf/projectPdfApi.ts", [apiMockPlugin]);
const { formatProjectDocumentUploaded } = await importBundle("src/lib/projectFiles.ts");
const { ProjectPdfIcon, InvoiceShield } = await importBundle("src/components/ProjectPdfIcon.tsx", [apiMockPlugin]);
const folders = await importBundle("src/components/projectPdf/pdfFolders.ts", [apiMockPlugin]);
const { PdfToolbar } = await importBundle("src/components/projectPdf/PdfToolbar.tsx");
const eventTestPlugin = {
  name: "annotation-event-test",
  setup(builder) {
    builder.onResolve({ filter: /^lucide-react$/ }, () => ({ path: "icons", namespace: "icons" }));
    builder.onLoad({ filter: /.*/, namespace: "icons" }, () => ({ contents: 'export const Plus="plus", RotateCw="rotate", Trash2="trash";' }));
    builder.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: "react", namespace: "layer" }));
    builder.onLoad({ filter: /.*/, namespace: "layer" }, () => ({
      contents: `
        export const useEffect = () => {};
        export const useRef = current => ({ current });
        export const useState = value => [value, () => {}];
        export const Fragment = "fragment";
        export const jsx = (type, props) => ({ type, props });
        export const jsxs = jsx;
      `,
    }));
  },
};
const { AnnotationLayer } = await importBundle("src/components/projectPdf/AnnotationLayer.tsx", [eventTestPlugin]);
const { PageRail } = await importBundle("src/components/projectPdf/PageRail.tsx", [eventTestPlugin]);

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  return node?.props ? [node, ...elements(node.props.children)] : [];
}

function layerElements(props) {
  return elements(AnnotationLayer({ page: 1, scale: 2, width: 400, height: 600, entries: [], ...props }));
}

function note(overrides = {}) {
  return {
    kind: "text",
    page: 1,
    color: "#123456",
    background: null,
    fontSize: 12,
    bold: false,
    italic: false,
    underline: false,
    box: { x: 10, y: 20, width: 80, height: 28 },
    text: "Notiz",
    ...overrides,
  };
}

function binaryResponse(bytes) {
  return {
    ok: true,
    status: 200,
    async arrayBuffer() {
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function jsonResponse(value, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return value;
    },
  };
}

function encodedSource(meta, body = [37, 80, 68, 70, 45, 49, 46, 55]) {
  const prefix = new TextEncoder().encode(`${JSON.stringify(meta)}\n`);
  return new Uint8Array([...prefix, ...body]);
}

test("Drucken sits beside Speichern and is available for clean files, drafts and version previews", () => {
  let prints = 0;
  for (const props of [{}, { dirty: true }, { preview: true }, { ready: false }, { busy: true }]) {
    const header = elements(PdfToolbar({
      tool: "select", mode: "select", prefs: annotations.defaults, ready: true, busy: false,
      onPrint: () => prints++, ...props,
    })).find(node => node.type === "header");
    const children = header.props.children.filter(child => child?.props);
    const save = children.findIndex(node => node.props.className === "pp-save");
    const print = children[save - 1];
    assert.equal(print.props["aria-label"], "Drucken");
    assert.equal(print.props.disabled, props.ready === false || !!props.busy);
    if (!print.props.disabled) print.props.onClick();
  }
  assert.equal(prints, 3);
});

test("the PDF save menu keeps the two short labels and their distinct save actions", () => {
  const saves = [];
  for (const dirty of [false, true]) {
    const menu = elements(PdfToolbar({
      tool: "select", mode: "select", prefs: annotations.defaults, ready: true, dirty,
      onSave: flatten => saves.push(flatten),
    })).find(node => node.props.name === "save-menu");
    const buttons = elements(menu).filter(node => node.type === "button");
    assert.deepEqual(buttons.map(button => button.props.children.filter(child => typeof child === "string").join("")),
      ["Speichern", "Sicherheitskopie Speichern"]);
    assert.equal(buttons[0].props.disabled, !dirty);
    assert.ok(!buttons[1].props.disabled);
    for (const button of buttons) if (!button.props.disabled) button.props.onClick();
  }
  assert.deepEqual(saves, [true, false, true]);
});

test("file upload times use the creation minute and never substitute a later edit", () => {
  const file = {
    created_date_time: "2026-12-21T09:27:59",
    last_modified_date_time: "2026-12-22T14:18:00",
  };
  assert.equal(formatProjectDocumentUploaded(file), "21.12.26, 09:27");
  for (const created_date_time of [null, "", "invalid"]) {
    assert.equal(formatProjectDocumentUploaded({ ...file, created_date_time }), null);
  }
});

test("the browser requests only the active site's selected folder, including arbitrary nesting", async t => {
  const signal = new AbortController().signal;
  const calls = [];
  const file = { id: "pdf", name: "Plan 10.pdf" };
  const child = { id: "sub", name: "Pläne", is_folder: true };
  globalThis.__projectPdfFolders = {
    siteSummaries: async options => {
      assert.equal(options.signal, signal);
      return ["planned", "completed", "active", "paused", "deleted"].map((status, id) => ({ id, status, name: "Test" }));
    },
    projectFolders: async (...args) => {
      calls.push(args);
      return [
        { sort_order: 8, name: "Zeichnungen", is_active: true, folder_key: "drawings" },
        { sort_order: 2, name: "Alt", is_active: false, folder_key: "old" },
        { sort_order: 1, name: "Angebote", is_active: true, folder_key: "offers" },
      ];
    },
    projectFolderDocuments: async (...args) => {
      calls.push(args);
      return { items: [file, child, { id: "pdf2", name: "Plan 2.pdf" }] };
    },
    projectFolderItemChildren: async (...args) => { calls.push(args); return { items: [file] }; },
  };
  t.after(() => { delete globalThis.__projectPdfFolders; });
  assert.deepEqual((await folders.readActiveSites(signal)).map(s => s.id), [2]);
  const roots = await folders.readFolder(2, [], signal);
  assert.deepEqual(roots, [{ id: "offers", name: "1. Angebote" }, { id: "drawings", name: "8. Zeichnungen" }]);
  assert.deepEqual(calls, [[2, signal]]);
  const entries = await folders.readFolder(2, [roots[1]], signal);
  assert.deepEqual(entries.map(row => row.id), ["sub", "pdf2", "pdf"]);
  const path = [roots[1], child, { id: "deep", name: "Details" }];
  const [entry] = await folders.readFolder(2, path, signal);
  assert.deepEqual(calls.slice(1), [[2, "drawings", signal], [2, "drawings", "deep", signal]]);
  const site = { id: 2, site_number: "8007", name: "Klinik" };
  assert.deepEqual(folders.browserDocument(5, site, path, entry.file), {
    userId: 5, siteId: 2, projectLabel: "8007 · Klinik", folderKey: "drawings", folderPath: path, parentId: "deep", item: file,
  });
  assert.equal(folders.browserDocument(5, site, [roots[1]], file).parentId, null);
});

test("the browser copies the stored PDF from the selected project and only saves to the active document", async t => {
  const { signal } = new AbortController();
  const bytes = new Uint8Array([37, 80, 68, 70, 45, 0, 255, 128]);
  const reads = [];
  globalThis.__projectPdfFolders = {
    downloadProjectFolderDocument: async (...args) => {
      reads.push(args);
      return new Blob([bytes]);
    },
  };
  t.after(() => { delete globalThis.__projectPdfFolders; });
  const source = { siteId: 2, folderKey: "drawings", file: { id: "plan", name: "Plan.PDF" } };
  const copy = await folders.readPdfCopy(source, signal);
  assert.deepEqual(reads, [[2, "drawings", "plan", signal]]);
  assert.equal(copy.name, "Plan.PDF");
  assert.equal(copy.type, "application/pdf");
  const saved = [];
  globalThis.__projectPdfAuthenticatedFetch = async (path, options) => {
    saved.push([options.method, path, options.body]);
    return jsonResponse({ etag: "new" });
  };
  await apiModule.projectPdfApi(1, "offers", "target").save("original", [], false,
    { basePages: 3, files: [{ file: copy, document: { numPages: 2 } }] });
  assert.equal(saved.length, 1);
  const [[method, path, body]] = saved;
  assert.equal(method, "PUT");
  assert.equal(path, "/sites/1/documents/folders/offers/items/target/pdf/append");
  assert.deepEqual(new Uint8Array(await body.get("files").arrayBuffer()), bytes);
  assert.deepEqual(JSON.parse(await body.get("metadata").text()).page_counts, [3, 2]);
});

test("PDF copies support extensionless files and propagate aborted reads", async t => {
  const controller = new AbortController();
  globalThis.__projectPdfFolders = {
    downloadProjectFolderDocument: async (_site, _folder, _id, signal) => {
      signal.throwIfAborted();
      return new Blob(["%PDF-1.7"]);
    },
  };
  t.after(() => { delete globalThis.__projectPdfFolders; });
  const source = { siteId: 1, folderKey: "offers", file: { id: "a", name: "Anlage", mime_type: "application/pdf" } };
  assert.equal((await folders.readPdfCopy(source, controller.signal)).name, "Anlage.pdf");
  assert.equal(source.file.name, "Anlage");
  controller.abort();
  await assert.rejects(folders.readPdfCopy(source, controller.signal), { name: "AbortError" });
});

test("file browser sits immediately left of pages and the two panels are mutually exclusive", () => {
  const calls = [];
  for (const filesOpen of [false, true]) {
    const buttons = elements(PdfToolbar({
      tool: "select", mode: "select", prefs: annotations.defaults, thumbnails: true, filesOpen,
      onFiles: () => calls.push("files"), onThumbnails: () => calls.push("pages"),
    })).filter(node => node.type === "button");
    const index = buttons.findIndex(node => node.props["aria-label"] === "Dateibrowser");
    assert.ok(index >= 0);
    assert.equal(buttons[index].props["aria-expanded"], filesOpen);
    assert.equal(buttons[index + 1].props["aria-label"], "Seitenübersicht");
    assert.equal(buttons[index + 1].props["aria-pressed"], !filesOpen);
    buttons[index].props.onClick();
    buttons[index + 1].props.onClick();
  }
  assert.deepEqual(calls, ["files", "pages", "files", "pages"]);
});

test("detach sits between save and close and is only available in a ready calendar viewer", () => {
  let opened = 0;
  const props = { tool: "select", mode: "select", prefs: annotations.defaults, ready: true, busy: false,
    onDetach: () => opened++ };
  const buttons = changes => elements(PdfToolbar({ ...props, ...changes }))
    .find(node => node.type === "header").props.children.filter(child => child?.props);
  const button = changes => buttons(changes).find(node => node.props["aria-label"] === "In eigenem Fenster öffnen");
  assert.equal(button().props.disabled, false);
  assert.deepEqual(buttons().slice(-3).map(node => node.props["aria-label"] ?? node.props.className),
    ["pp-save", "In eigenem Fenster öffnen", "PDF schließen"]);
  for (const change of [{ ready: false }, { busy: true }, { ocrProgress: { page: 1 } }]) {
    assert.equal(button(change).props.disabled, true);
  }
  assert.equal(button({ onDetach: undefined }), undefined);
  button({ dirty: true }).props.onClick();
  assert.equal(opened, 1);
});

test("the print frame retains the PDF until afterprint, next interaction, failure or close", async t => {
  const previousWindow = globalThis.window;
  globalThis.window = globalThis;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  let frame;
  const dialog = Object.assign(new EventTarget(), { append: child => { frame = child; } });
  const print = t.mock.fn();
  const revoke = t.mock.method(URL, "revokeObjectURL");
  t.mock.method(document, "createElement", tag => {
    assert.equal(tag, "iframe");
    return Object.assign(new EventTarget(), {
      style: {}, setAttribute() {}, remove: t.mock.fn(), contentDocument: {},
      contentWindow: Object.assign(new EventTarget(), { print }),
    });
  });
  for (const end of ["afterprint", "pointerdown", "error", "abort"]) {
    const controller = new AbortController();
    const job = printPdf(new Blob(["%PDF-"], { type: "application/pdf" }), dialog, controller.signal);
    if (end === "abort") controller.abort();
    else frame.dispatchEvent(new Event(end === "error" ? "error" : "load"));
    if (end === "abort" || end === "error") await assert.rejects(job);
    else {
      await job;
      assert.equal(frame.remove.mock.callCount(), 0);
      (end === "afterprint" ? frame.contentWindow : dialog).dispatchEvent(new Event(end));
    }
    controller.abort();
    assert.equal(frame.remove.mock.callCount(), 1);
    assert.equal(revoke.mock.calls.at(-1).arguments[0], frame.src);
  }
  assert.equal(print.mock.callCount(), 2);
});

test("Firefox can print a protected PDF frame without exposing afterprint events", async t => {
  const previousWindow = globalThis.window;
  globalThis.window = globalThis;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  const print = t.mock.fn();
  const revoke = t.mock.method(URL, "revokeObjectURL");
  const dialog = Object.assign(new EventTarget(), { append: frame => frame.dispatchEvent(new Event("load")) });
  const frame = Object.assign(new EventTarget(), {
    style: {}, setAttribute() {}, remove: t.mock.fn(), contentDocument: null,
    contentWindow: {
      print,
      get addEventListener() { throw new DOMException("Permission denied", "SecurityError"); },
    },
  });
  t.mock.method(document, "createElement", () => frame);
  const controller = new AbortController();
  await printPdf(new Blob(["%PDF-"], { type: "application/pdf" }), dialog, controller.signal);
  assert.equal(print.mock.callCount(), 1);
  assert.match(frame.src, /^blob:/);
  assert.equal(frame.remove.mock.callCount(), 0);
  dialog.dispatchEvent(new Event("keydown"));
  controller.abort();
  assert.equal(frame.remove.mock.callCount(), 1);
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), [frame.src]);
});

test("the PDF toolbar has a single zoom dropdown with both adaptive and percentage options", () => {
  const calls = [];
  const nodes = elements(PdfToolbar({ tool: "select", mode: "select", prefs: annotations.defaults,
    scale: 1.25, zoom: 1.25, onZoom: value => calls.push(value) }));
  const menus = nodes.filter(node => node.props.name === "zoom");
  assert.equal(menus.length, 1);
  assert.equal(menus[0].props.content, "125 %");
  for (const label of ["Verkleinern", "Vergrößern", "Seitenbreite"]) {
    assert.ok(!nodes.some(node => node.props["aria-label"] === label));
  }
  const options = elements(menus[0].props.children);
  for (const option of options) {
    option.props.onClick();
    assert.equal(option.props["aria-pressed"], calls.at(-1) === 1.25);
  }
  assert.deepEqual(calls, ["width", "fit", 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]);
});

test("PDF zoom is shared across documents per user and preserves fit modes and precise wheel zoom", t => {
  const previous = globalThis.window;
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const stored = new Map();
  globalThis.window = { localStorage: {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  } };
  assert.equal(readPdfZoom(31), "width");
  writePdfZoom(31, 1.813);
  assert.equal(readPdfZoom(41), "width");
  writePdfZoom(41, "fit");
  assert.equal(readPdfZoom(31), 1.813);
  assert.equal(readPdfZoom(41), "fit");
  writePdfZoom(31, "width");
  assert.equal(readPdfZoom(31), "width");
  assert.equal(stored.size, 2);
  for (const invalid of ["", "NaN", "Infinity", "-1", "0.001", "8.01", "fit-old"]) {
    stored.set(stored.keys().next().value, invalid);
    assert.equal(readPdfZoom(31), "width");
  }
  globalThis.window = { get localStorage() { throw new Error("storage disabled"); } };
  assert.doesNotThrow(() => writePdfZoom(31, 2));
  assert.equal(readPdfZoom(31), "width");
});

test("PDF zoom shortcuts support Ctrl and Command without interfering with text or other commands", () => {
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const zoom = (key, scale = 1) => pdfZoomShortcut({ key, ...modifier }, scale);
    assert.equal(zoom("+"), 1.2);
    assert.equal(zoom("="), 1.2);
    assert.equal(zoom("-", 1.2), 1);
    assert.equal(zoom("0", 1.83), 1);
    assert.equal(zoom("+", 7.9), 8);
    assert.equal(zoom("-", 0.1), 0.1);
    assert.equal(zoom("s"), undefined);
  }
  for (const key of ["+", "-", "=", "0"]) {
    assert.equal(pdfZoomShortcut({ key }, 1), undefined);
    assert.equal(pdfZoomShortcut({ key, altKey: true, ctrlKey: true }, 1), undefined);
    assert.equal(pdfZoomShortcut({ key, metaKey: true, isComposing: true }, 1), undefined);
  }
});

test("the ruler requires a scale before the first measurement and can be toggled off", () => {
  const calls = [];
  const toolbar = (tool, measureRatio) => elements(PdfToolbar({
    tool, mode: tool, measureRatio, prefs: annotations.defaults, ready: true,
    onTool: key => calls.push(key),
  }));
  const initial = toolbar("select", null);
  assert.ok(initial.find(node => node.props.name === "measure" && node.props.label === "Messen"));
  assert.ok(!initial.find(node => node.props["aria-label"] === "Messen"));
  const active = toolbar("measure", 37.5);
  assert.equal(active.find(node => node.props.name === "measure").props.content, "1:37,5");
  active.find(node => node.props["aria-label"] === "Messen").props.onClick();
  assert.deepEqual(calls, ["select"]);
  assert.ok(!layerElements({ tool: "measure", measureRatio: null }).some(node => node.props.onFinish));
  assert.ok(!layerElements({ tool: "measure", measureRatio: 50, thumbnail: true }).some(node => node.props.onFinish));
  assert.ok(layerElements({ tool: "measure", measureRatio: 50 }).some(node => node.props.onFinish));
});

test("plan scales accept German decimal input or an explicit 1:n ratio", () => {
  assert.deepEqual(measurement.planScales, [25, 50, 75, 100, 200]);
  for (const ratio of [...measurement.planScales, 37.5, 0.001, 1000000]) {
    assert.equal(measurement.parsePlanScale(measurement.scaleLabel(ratio)), ratio);
    assert.equal(measurement.parsePlanScale(String(ratio)), ratio);
  }
  assert.equal(measurement.parsePlanScale(" 1 : 12,5 "), 12.5);
  for (const text of ["", "0", "1:0", "-2", "2:50", "NaN", "1e2", "1,5,0", "1:", "0.0001", "1000001"]) {
    assert.equal(measurement.parsePlanScale(text), null);
  }
});

test("measurements use physical points, round directly to tenths of a metre and stay stable at every zoom", () => {
  const start = { x: 90, y: 120 };
  const length = 100 * 72 / 25.4;
  const value = { page: 1, kind: "measure", color: "#07834d", ratio: 50,
    points: [start, { x: start.x + length * 0.6, y: start.y + length * 0.8 }] };
  const label = (v, factor = 1) => measurement.measureLayout(v, 600, 800, factor).label;
  for (const [ratio, text] of [[25, "2,5 m"], [50, "5,0 m"], [75, "7,5 m"], [100, "10,0 m"], [200, "20,0 m"]]) {
    assert.equal(label({ ...value, ratio }), text);
  }
  for (const [metres, expected] of [[6.302, "6,3 m"], [6.3499, "6,3 m"], [6.3501, "6,4 m"], [3.83, "3,8 m"]]) {
    const end = { x: start.x + metres * 72000 / (25.4 * value.ratio), y: start.y };
    for (const factor of [1, 1.5, 4]) assert.equal(label({ ...value, points: [start, end] }, factor), expected);
  }
  assert.equal(label(annotations.move(value, -300, 180.255, 600, 800)), "5,0 m");
  assert.equal(annotations.preferencesFor(value, annotations.defaults), annotations.defaults);
  const withLine = editorModule.record(editorModule.editor([]), [value]);
  const undone = editorModule.historyStep(withLine, "undo");
  assert.deepEqual(undone.items, []);
  assert.deepEqual(editorModule.historyStep(undone, "redo").items, [value]);
});

test("Shift locks a distance to the dominant axis and short labels stay inside the page", () => {
  const start = { x: 95, y: 5 }, end = { x: 94, y: 18 };
  assert.deepEqual(measurement.measureEnd(start, end, false), end);
  assert.deepEqual(measurement.measureEnd(start, end, true), { x: 95, y: 18 });
  assert.deepEqual(measurement.measureEnd(start, { x: 82, y: 4 }, true), { x: 82, y: 5 });
  const layout = measurement.measureLayout({ ratio: 25, points: [start, end] }, 100, 200);
  assert.ok(layout.x + layout.boxWidth / 2 < 95);
  assert.ok(layout.y >= 9);
  assert.ok(!layout.line.includes("NaN"));
});

test("moving a dimension starts at its displayed label and preserves the anchors and measured length", () => {
  const short = { kind: "measure", ratio: 50, points: [{ x: 70, y: 80 }, { x: 80, y: 80 }] };
  for (const scale of [0.8, 2, 4]) {
    const layout = v => measurement.measureLayout(v, 200, 300, measurement.measureFactor(scale));
    const move = (v, dy) => measurement.moveDimension(v, 0, dy, 200, 300, scale, true);
    const original = layout(short);
    const above = move(short, -10);
    assert.equal(layout(above).y, original.y - 10);
    assert.equal(layout(above).label, original.label);
    assert.ok(layout(above).line.startsWith(`M70 ${layout(above).y} L80 ${layout(above).y} `));
    assert.strictEqual(above.points, short.points);
    const below = move(above, 50);
    assert.equal(layout(below).y, original.y + 40);
    assert.equal(layout(below).extensions, `M70 80 L70 ${layout(below).y} M80 80 L80 ${layout(below).y}`);
    assert.equal(layout({ ...below, dimensionOffset: 0 }).y, 80);
    const margin = 1 + 8 * measurement.measureFactor(scale);
    assert.ok(Math.abs(layout(move(short, -1000)).y - margin) < 1e-8);
    assert.equal(layout(move(short, 1000)).y, 300 - margin);
  }
});

test("ruler and pointer move the dimension line with the label and edit the actual endpoints independently", () => {
  const value = { page: 1, kind: "measure", ratio: 50, color: "#07834d",
    points: [{ x: 50, y: 100 }, { x: 250, y: 100 }] };
  for (const tool of ["select", "measure"]) {
    const changes = [], selections = [];
    const props = { tool, measureRatio: 50, selected: -1, entries: [{ index: 0, value }],
      onSelect: index => selections.push(index), onChange: (item, index) => changes.push([item, index]) };
    const [root] = layerElements(props);
    const bind = node => { node.props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {},
    }; };
    bind(root);
    const pointer = (x, y, label = false) => ({
      button: 0, pointerId: 7, clientX: x * 2, clientY: y * 2, preventDefault() {}, stopPropagation() {},
      target: { closest: s => s === "[data-annotation]" ? { dataset: { annotation: "0" } } : s === ".pp-measure-label" && label },
    });
    root.props.onPointerDown(pointer(152, 103, true));
    root.props.onPointerMove(pointer(185, 87));
    assert.equal(changes.length, 0);
    root.props.onPointerUp(pointer(180, 73));
    assert.deepEqual(selections, [0]);
    const moved = { ...value, dimensionOffset: -30 };
    assert.deepEqual(changes, [[moved, 0]]);
    const layout = measurement.measureLayout(moved, 400, 600);
    assert.equal(layout.extensions, "M50 100 L50 70 M250 100 L250 70");
    assert.ok(layout.line.startsWith("M50 70 L250 70 "));
    assert.deepEqual([layout.x, layout.y], [150, 70]);
    root.props.onPointerDown(pointer(52, 100));
    root.props.onPointerUp(pointer(52, 100));
    assert.equal(changes.length, 1, "clicking a tick must not change the measurement");
    const selected = layerElements({ ...props, selected: 0, entries: [{ index: 0, value: moved }] });
    bind(selected[0]);
    const handles = selected.filter(node => node.type === "circle");
    assert.equal(handles.length, 2);
    for (const [i, handle] of handles.entries()) {
      const { x, y } = value.points[i];
      handle.props.onPointerDown(pointer(x + 1, y + 1));
      selected[0].props.onPointerUp({ ...pointer(x + 21, y + 4), shiftKey: true });
      const adjusted = changes.at(-1)[0];
      assert.deepEqual(adjusted.points[i], { x: x + 20, y });
      assert.deepEqual(adjusted.points[1 - i], value.points[1 - i]);
      assert.equal(adjusted.dimensionOffset, -30);
      assert.equal(measurement.measureLayout(adjusted, 400, 600).label, i === 0 ? "3,2 m" : "3,9 m");
    }
    assert.equal(changes.length, 3);
    const grip = selected.find(node => node.props.onStart);
    grip.props.onStart(pointer(256, 70));
    selected[0].props.onPointerMove(pointer(260, 100));
    assert.equal(changes.length, 3, "the grip drag creates a single undo entry at pointer up");
    selected[0].props.onPointerUp(pointer(266, 120));
    assert.deepEqual(changes[3], [{ ...value, dimensionOffset: 20 }, 0]);
    const thumbnail = layerElements({ ...props, selected: 0, thumbnail: true });
    assert.ok(!thumbnail.some(node => node.type === "circle" || node.props.onStart));
  }
});

test("normal projection handles vertical, reversed, diagonal and rotated dimensions", () => {
  const horizontal = { kind: "measure", ratio: 50, points: [{ x: 50, y: 80 }, { x: 200, y: 80 }] };
  const drag = (m, dx, dy) => measurement.moveDimension(m, dx, dy, 400, 300, 2, true);
  const layout = m => measurement.measureLayout(m, 400, 300);
  const reversed = { ...horizontal, points: [...horizontal.points].reverse() };
  const vertical = { ...horizontal, points: [{ x: 100, y: 80 }, { x: 100, y: 230 }] };
  assert.strictEqual(drag(vertical, 0, 60), vertical, "dragging along the measured segment has no effect");
  assert.equal(layout(drag(vertical, 42, 60)).extensions, "M100 80 L142 80 M100 230 L142 230");
  assert.equal(layout(drag(reversed, 72, 15)).extensions, "M200 80 L200 95 M50 80 L50 95");
  assert.equal(measurement.dimensionCursor(vertical), "ew-resize");
  assert.equal(measurement.dimensionCursor({ ...vertical, viewRotation: 90 }), "ns-resize");
  const diagonal = { ...horizontal, points: [{ x: 50, y: 100 }, { x: 250, y: 250 }] };
  const moved = drag(diagonal, -30, 40);
  assert.equal(moved.dimensionOffset, 50);
  assert.equal(layout(moved).extensions, "M50 100 L20 140 M250 250 L220 290");
  assert.equal(layout(moved).label, layout(diagonal).label);
  const limited = drag(diagonal, -120, 160);
  assert.equal(limited.dimensionOffset, 62.5);
  assert.equal(layout(limited).extensions, "M50 100 L12.5 150 M250 250 L212.5 300");
});

test("old labels stay unchanged until dragged, and the grip starts on the dimension line", () => {
  const old = { kind: "measure", ratio: 50, labelOffsetY: 24, points: [{ x: 30, y: 60 }, { x: 208, y: 60 }] };
  const original = measurement.measureLayout(old, 400, 300);
  assert.equal(original.y, 84);
  assert.ok(original.line.startsWith("M30 60 L208 60 "));
  assert.equal(original.extensions, "");
  const moved = measurement.moveDimension(old, 0, 20, 400, 300, 2, true);
  assert.equal(moved.dimensionOffset, 44);
  assert.ok(!("labelOffsetY" in moved));
  assert.equal(old.labelOffsetY, 24);
  assert.equal(measurement.moveDimension(old, 0, 20, 400, 300, 2, false).dimensionOffset, 20);
  assert.strictEqual(measurement.moveDimension(old, 300, 0, 400, 300, 2, true), old);
});

test("clicking any active PDF tool returns to the pointer, including the drawing button and menu", () => {
  const tools = {
    select: "Auswählen", hand: "Verschieben", highlight: "Markieren", text: "Text", erase: "Anmerkung entfernen",
    pen: "Freihand", line: "Gerade Linie", arrow: "Pfeil", rectangle: "Rechteck", ellipse: "Kreis", callout: "Sprechblase",
  };
  for (const [tool, label] of Object.entries(tools)) {
    const calls = [];
    const nodes = elements(PdfToolbar({ tool, mode: tool, prefs: annotations.defaults, onTool: key => calls.push(key) }));
    const active = nodes.find(n => n.props["aria-label"] === label);
    assert.equal(active.props["aria-pressed"], true, tool);
    active.props.onClick();
    assert.deepEqual(calls, ["select"], tool);

    const menu = nodes.find(n => n.props.name === "draw").props.children;
    for (const button of menu) {
      button.props.onClick();
      assert.equal(calls.at(-1), button.key === tool ? "select" : button.key);
    }
  }
});

test("a right-click during drawing cancels the stroke before the primary button is released", () => {
  for (const tool of ["pen", "line", "arrow", "rectangle", "ellipse", "callout"]) {
    const changes = [];
    const [root] = layerElements({ tool, prefs: annotations.defaults, selected: -1,
      onDraft: draft => changes.push(draft), onChange: item => changes.push(item) });
    root.props.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} };
    const pointer = { button: 0, pointerId: 1, clientX: 20, clientY: 20, target: { closest: () => null },
      preventDefault() {}, stopPropagation() {} };
    root.props.onPointerDown(pointer);
    root.props.onPointerMove({ ...pointer, clientX: 80, clientY: 90 });
    root.props.onContextMenu({ button: 2, buttons: 3 });
    root.props.onPointerUp({ ...pointer, clientX: 120, clientY: 100 });
    assert.deepEqual(changes, [], tool);
  }
});

test("editing a selected annotation does not make its style mode the active tool", () => {
  const calls = [];
  const nodes = elements(PdfToolbar({ tool: "select", mode: "text", prefs: annotations.defaults, onTool: key => calls.push(key) }));
  nodes.find(n => n.props.title === "Text").props.onClick();
  assert.deepEqual(calls, ["text"]);
});

test("annotation preferences preserve unrelated tool choices", () => {
  const previous = { ...annotations.defaults, color: "#old", marker: "#marker", strokeWidth: 3 };
  const highlight = { kind: "highlight", page: 1, color: "#yellow", rects: [] };
  const line = { kind: "line", page: 1, color: "#blue", strokeWidth: 7, points: [] };
  const text = note({ color: "#ink", background: "#paper", fontSize: 18, bold: true });

  assert.deepEqual(annotations.preferencesFor(undefined, previous), previous);
  assert.deepEqual(annotations.preferencesFor(highlight, previous), { ...previous, marker: "#yellow" });
  assert.deepEqual(annotations.preferencesFor(line, previous), {
    ...previous,
    color: "#blue",
    strokeWidth: 7,
  });
  assert.deepEqual(annotations.preferencesFor(text, previous), {
    ...previous,
    color: "#ink",
    background: "#paper",
    fontSize: 18,
    bold: true,
    italic: false,
    underline: false,
  });
});

test("annotation bounds and moves stay inside the rotated page coordinate system", () => {
  const shape = {
    kind: "rectangle",
    page: 2,
    color: "#111",
    strokeWidth: 2,
    points: [{ x: 10, y: 15 }, { x: 40, y: 55 }],
  };
  assert.deepEqual(annotations.bounds(shape.points), { x: 10, y: 15, width: 30, height: 40 });
  assert.deepEqual(annotations.enclosingBox(shape), { x: 10, y: 15, width: 30, height: 40 });
  assert.deepEqual(annotations.move(shape, 100, -100, 80, 90).points, [
    { x: 50, y: 0 },
    { x: 80, y: 40 },
  ]);

  const callout = note({
    kind: "callout",
    tip: { x: 5, y: 6 },
    box: { x: 10, y: 20, width: 30, height: 20 },
  });
  const moved = annotations.move(callout, -50, 80, 100, 70);
  assert.deepEqual(moved.box, { x: 0, y: 50, width: 30, height: 20 });
  assert.deepEqual(moved.tip, { x: 5, y: 6 }, "moving the text must retain the callout reference point");
});

test("Enter confirms a note while Shift+Enter and input composition stay in the editor", () => {
  let confirmed = 0;
  const nodes = layerElements({ tool: "text", draft: { index: -1, value: note() }, onDone: () => confirmed++ });
  const input = nodes.find(n => n.type === "textarea");
  assert.ok(!nodes.some(n => n.props.className === "pp-grip"));
  const press = (shiftKey, nativeEvent = {}) => {
    let prevented = false;
    input.props.onKeyDown({ key: "Enter", shiftKey, nativeEvent, preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(press(true), false);
  assert.equal(press(false, { isComposing: true }), false);
  assert.equal(press(false, { keyCode: 229 }), false);
  assert.equal(confirmed, 0);
  assert.equal(press(false), true);
  assert.equal(confirmed, 1);
});

test("only the note outline starts a drag in selection mode and in a draft", () => {
  for (const draft of [null, { index: 0, value: note() }]) {
    const nodes = layerElements({ tool: "select", entries: [{ index: 0, value: note() }], draft, onSelect() {} });
    const [layer] = nodes;
    let captures = 0;
    layer.props.ref.current = {
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() { captures++; },
    };
    const event = {
      button: 0, pointerId: 1, clientX: 30, clientY: 50, preventDefault() {}, stopPropagation() {},
      target: { closest: selector => selector === "[data-annotation]" ? { dataset: { annotation: "0" } } : null },
    };
    if (!draft) layer.props.onPointerDown(event);
    assert.equal(captures, 0);
    const edge = nodes.find(n => n.props.className === "pp-note-edge");
    assert.equal(edge.props.pointerEvents, "stroke");
    edge.props.onPointerDown(event);
    assert.equal(captures, 1);
  }
});

test("the text editor lays out PDF points at screen resolution without scaling a bitmap", () => {
  const original = note({ bold: true, italic: true, underline: true });
  for (const zoom of [0.75, 1, 1.25, 3]) {
    const scale = zoom * 96 / 72;
    const style = annotations.noteInputStyle(original, scale);
    assert.equal(style.transform, undefined);
    assert.equal(style.font, undefined, "a font shorthand would reset line height on size changes");
    assert.equal(style.fontSize, 16 * zoom, "12 pt at 100% is 16 CSS pixels");
    assert.equal(style.lineHeight * style.fontSize, 20 * zoom);
    assert.equal(style.fontWeight, "bold");
    assert.equal(style.fontStyle, "italic");
    assert.equal(style.textDecoration, "underline");
    assert.equal(style.left, 10 * scale);
    assert.equal(style.top, 20 * scale);
    assert.equal(style.width, 80 * scale);
    assert.equal(style.height, 28 * scale);
    assert.equal(style.paddingInline, 4 * scale);
    assert.equal(style.paddingTop + style.paddingBottom, 8 * scale);
  }
  assert.equal(original.fontSize, 12);
});

test("resizing text in a callout keeps PDF line spacing and saved point size at high zoom", () => {
  const value = note({ kind: "callout", tip: { x: 2, y: 3 }, text: "eins\nzwei" });
  const draft = { index: -1, value, width: 200, height: 200 };
  const changed = editorModule.changeDraft({ ...editorModule.editor([]), draft }, { ...value, fontSize: 16 });
  const style = annotations.noteInputStyle(changed.draft.value, 4);
  assert.equal(style.fontSize, 64);
  assert.equal(style.height, style.paddingTop + style.paddingBottom + 2 * style.fontSize * style.lineHeight);
  const [saved] = editorModule.finishDraft(changed).items;
  assert.equal(saved.fontSize, 16);
  assert.equal(saved.box.height, 48);
  assert.equal(saved.text, value.text);
});

test("a tool switch can finish a corrected draft after an oversized paste", () => {
  const value = note({ text: "Zeile\n".repeat(20) });
  const draft = { index: -1, value, width: 200, height: 200 };
  const oversized = editorModule.changeDraft({ ...editorModule.editor([]), draft }, value);
  assert.throws(() => editorModule.finishDraft(oversized), /Text passt nicht/);
  const corrected = editorModule.changeDraft(oversized, { ...oversized.draft.value, text: "Passt" });
  const finished = editorModule.finishDraft(corrected);
  assert.equal(finished.items[0].text, "Passt");
  assert.equal(finished.undo.length, 1);
});

test("text wrapping, note placement and vector paths are deterministic", () => {
  assert.equal(annotations.wrapText("alpha beta\ngamma", 31, (text) => text.length * 5), "alpha\nbeta\ngamma");
  assert.equal(annotations.wrapText("alpha beta", 27, (text) => text.length * 5), "alpha\nbeta");
  assert.equal(annotations.noteFont(note({ italic: true, bold: true, fontSize: 18 })), "italic bold 18px Arial, sans-serif");

  const callout = annotations.newNote(
    "callout",
    3,
    { x: 190, y: 100 },
    { x: 190, y: 100 },
    200,
    160,
    annotations.defaults,
  );
  assert.equal(callout.page, 3);
  assert.deepEqual(callout.tip, { x: 190, y: 100 });
  assert.ok(callout.box.x >= 0 && callout.box.x + callout.box.width <= 200);
  assert.ok(callout.box.y >= 0 && callout.box.y + callout.box.height <= 160);
  assert.equal(annotations.calloutPath(callout.box, { x: callout.box.x + 1, y: callout.box.y + 1 }), "");
  assert.match(annotations.arrowPath({ x: 0, y: 0 }, { x: 20, y: 0 }, 2), /^M0 0 L20 0 M/);
});

test("PDF highlights keep individual letters and spaces, including whitespace-only PDF.js spans", () => {
  const textNode = { textContent: "hello" };
  const selectionRange = {
    commonAncestorContainer: textNode,
    startContainer: textNode,
    startOffset: 1,
    endContainer: textNode,
    endOffset: 4,
    intersectsNode: () => true,
  };
  let cleared = false;
  const selection = {
    isCollapsed: false,
    rangeCount: 1,
    getRangeAt: () => selectionRange,
    removeAllRanges: () => { cleared = true; },
  };
  const surface = {
    dataset: { scale: "2" },
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 100 }),
  };
  const page = {
    dataset: { pdfPage: "4" },
    querySelector: (selector) => selector === ".pp-annotations" ? surface : null,
  };
  const layer = { closest: () => page };
  const viewer = {
    ownerDocument: { getSelection: () => selection },
    contains: () => true,
    querySelectorAll: () => [layer],
  };

  const originalWalker = globalThis.document.createTreeWalker;
  const originalRange = globalThis.document.createRange;
  globalThis.document.createTreeWalker = () => {
    let returned = false;
    return { nextNode: () => returned ? null : (returned = true, textNode) };
  };
  globalThis.document.createRange = () => {
    let start = 0;
    let end = textNode.textContent.length;
    return {
      selectNodeContents() {},
      setStart(_node, value) { start = value; },
      setEnd(_node, value) { end = value; },
      toString: () => textNode.textContent.slice(start, end),
      get collapsed() { return start === end; },
      getClientRects: () => [{ left: 12, top: 24, right: 52, bottom: 44 }],
    };
  };
  try {
    assert.deepEqual(annotations.selectedTextMarks(viewer, "#ff0"), [{
      kind: "highlight",
      color: "#ff0",
      page: 4,
      rects: [{ x: 1, y: 2, width: 20, height: 10 }],
    }]);
    assert.equal(cleared, true);

    for (const [text, start, end] of [["Bau", 1, 2], ["A B", 1, 2], [" ", 0, 1], ["\u00a0", 0, 1]]) {
      textNode.textContent = text;
      selectionRange.startOffset = start;
      selectionRange.endOffset = end;
      cleared = false;
      const [mark] = annotations.selectedTextMarks(viewer, "#00efa6");
      assert.equal(mark.color, "#00efa6");
      assert.equal(mark.rects.length, 1);
      assert.equal(cleared, true);
    }
    selectionRange.endOffset = selectionRange.startOffset;
    cleared = false;
    assert.deepEqual(annotations.selectedTextMarks(viewer, "#00efa6"), []);
    assert.equal(cleared, false);
  } finally {
    globalThis.document.createTreeWalker = originalWalker;
    globalThis.document.createRange = originalRange;
  }
});

test("editor history is bounded, reversible and blocked while text is being edited", () => {
  const first = note({ text: "first" });
  const second = note({ text: "second", box: { x: 10, y: 60, width: 80, height: 28 } });
  let state = editorModule.editor([first]);
  state = editorModule.record(state, [first, second], 1);
  assert.deepEqual(state.items, [first, second]);
  assert.deepEqual(state.undo, [{ items: [first], attachments: [] }]);
  assert.deepEqual(state.redo, []);

  const undone = editorModule.historyStep(state, "undo");
  assert.deepEqual(undone.items, [first]);
  assert.deepEqual(undone.redo, [{ items: [first, second], attachments: [] }]);
  assert.deepEqual(editorModule.historyStep(undone, "redo").items, [first, second]);

  const editing = { ...state, draft: { index: 1, value: second, width: 200, height: 200 } };
  assert.strictEqual(editorModule.historyStep(editing, "undo"), editing);

  let longHistory = editorModule.editor([]);
  for (let index = 0; index < 70; index += 1) {
    longHistory = editorModule.record(longHistory, [note({ text: String(index) })]);
  }
  assert.equal(longHistory.undo.length, 60);
});

test("appending PDFs is one reversible edit, independent of notes on the new pages", () => {
  const first = note();
  const existing = editorModule.editor([first]);
  const a = { file: "a.pdf" }, b = { file: "b.pdf" };
  const added = editorModule.appendPdfs(existing, [a, b], 1);
  assert.strictEqual(added.items, existing.items);
  assert.deepEqual(added.attachments, [a, b]);
  const annotated = editorModule.record(added, [first, note({ page: 4 })]);
  const noNote = editorModule.historyStep(annotated, "undo");
  assert.strictEqual(noNote.attachments, added.attachments);
  const noFiles = editorModule.historyStep(noNote, "undo");
  assert.deepEqual(noFiles.attachments, []);
  assert.strictEqual(noFiles.items, existing.items);
  const restored = editorModule.historyStep(editorModule.historyStep(noFiles, "redo"), "redo");
  assert.deepEqual(restored.attachments, [a, b]);
  assert.strictEqual(restored.items, annotated.items);
  const different = editorModule.appendPdfs(noFiles, [b], 1);
  assert.deepEqual(different.redo, []);
  assert.deepEqual(different.attachments, [b]);
});

test("draft completion adds, edits and rejects overflowing notes without corrupting history", () => {
  const original = note({ text: "original", box: { x: 10, y: 20, width: 80, height: 40 } });
  const createdDraft = note({ text: "alpha beta", box: { x: 10, y: 20, width: 40, height: 40 } });
  const created = editorModule.finishDraft({
    ...editorModule.editor([]),
    draft: { index: -1, value: createdDraft, width: 200, height: 200 },
  });
  assert.equal(created.items[0].text, "alpha\nbeta");
  assert.equal(created.undo.length, 1);

  const unchanged = editorModule.finishDraft({
    ...editorModule.editor([original]),
    selected: 0,
    draft: { index: 0, value: original, width: 200, height: 200 },
  });
  assert.deepEqual(unchanged.items, [original]);
  assert.equal(unchanged.undo.length, 0);
  assert.equal(unchanged.selected, -1);

  const changed = editorModule.finishDraft({
    ...editorModule.editor([original]),
    draft: { index: 0, value: { ...original, text: "changed" }, width: 200, height: 200 },
  });
  assert.equal(changed.items[0].text, "changed");
  assert.deepEqual(changed.undo, [{ items: [original], attachments: [] }]);

  assert.throws(
    () => editorModule.finishDraft({
      ...editorModule.editor([]),
      draft: { index: -1, value: note({ box: { x: 0, y: 0, width: 40, height: 220 } }), width: 200, height: 200 },
    }),
    /Text passt nicht auf die Seite/,
  );
});

test("folder entries render known PDF status immediately and only scan unclassified versions", () => {
  function icon(is_einvoice, invoice_version = "v1") {
    return ProjectPdfIcon({
      siteId: 7, folderKey: "rechnungen", children: "PDF", size: 20,
      item: { id: "doc", name: "Rechnung.pdf", file_extension: "pdf", invoice_version, is_einvoice },
    });
  }
  assert.equal(icon(true).type, InvoiceShield);
  assert.equal(icon(true).props.status, true);
  assert.equal(icon(true).props.size, 20);
  assert.equal(icon(false).props.children, "PDF");
  for (const unknown of [null, undefined, "true"]) {
    assert.notEqual(icon(unknown).type, InvoiceShield);
    assert.notEqual(icon(unknown).type, icon(false).type);
    assert.notEqual(icon(unknown).key, icon(unknown, "v2").key);
  }
});

test("only explicit invoice detection marks the opened PDF version", () => {
  for (const flag of [true, false, undefined, "true", null]) {
    const source = apiModule.decodeSource(encodedSource({ etag: "v", annotations: [], is_einvoice: flag }));
    assert.equal(Boolean(source.isEinvoice), flag === true);
  }
});

test("PDF source decoding retains binary bytes and rejects incomplete metadata", () => {
  const annotation = { kind: "highlight", page: 1, color: "#ff0", rects: [] };
  const bytes = encodedSource({ etag: "etag-7", annotations: [annotation] }, [1, 2, 3, 4]);
  const decoded = apiModule.decodeSource(bytes);
  assert.equal(decoded.etag, "etag-7");
  assert.deepEqual(decoded.annotations, [annotation]);
  assert.deepEqual([...decoded.data], [1, 2, 3, 4]);
  assert.strictEqual(decoded.data.buffer, bytes.buffer, "the binary PDF body should remain a zero-copy view");

  assert.throws(() => apiModule.decodeSource(new TextEncoder().encode("{}\n")), /unvollständig/);
  assert.throws(() => apiModule.decodeSource(encodedSource({ etag: 12, annotations: [] })), /nicht bestimmt/);
  assert.throws(() => apiModule.decodeSource(encodedSource({ etag: "ok", annotations: null })), /nicht bestimmt/);
});

test("project PDF API encodes paths and sends the exact read/save/version/restore contracts", async () => {
  const calls = [];
  const queue = [
    binaryResponse(encodedSource({ etag: "read-etag", annotations: [] }, [9, 8, 7])),
    jsonResponse({ etag: "saved-etag", item: { id: "item" } }),
    jsonResponse([{ id: "v1", modified: null, author: null, current: true }]),
    jsonResponse({ etag: "restored-etag", item: { id: "item" } }),
  ];
  globalThis.__projectPdfAuthenticatedFetch = async (path, options) => {
    calls.push({ path, options });
    return queue.shift();
  };

  const client = apiModule.projectPdfApi(42, "3. LV/A&B", "item ?#");
  const controller = new AbortController();
  const source = await client.read(controller.signal, "v/1 ?");
  assert.deepEqual([...source.data], [9, 8, 7]);

  const annotation = { kind: "highlight", page: 1, color: "#ff0", rects: [] };
  assert.equal((await client.save("etag-old", [annotation], true)).etag, "saved-etag");
  assert.equal((await client.versions(controller.signal))[0].id, "v1");
  assert.equal((await client.restore("etag-new", "v/1 ?")).etag, "restored-etag");

  const base = "/sites/42/documents/folders/3.%20LV%2FA%26B/items/item%20%3F%23/pdf";
  assert.equal(calls[0].path, `${base}/versions/v%2F1%20%3F`);
  assert.deepEqual(calls[0].options, {
    method: "GET",
    signal: controller.signal,
    cache: "no-store",
  });
  assert.equal(calls[1].path, base);
  assert.equal(calls[1].options.method, "PUT");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    etag: "etag-old",
    annotations: [annotation],
    flatten: true,
  });
  assert.equal(calls[1].options.headers["Content-Type"], "application/json");
  assert.equal(calls[2].path, `${base}/versions`);
  assert.equal(calls[2].options.signal, controller.signal);
  assert.equal(calls[3].path, `${base}/versions/v%2F1%20%3F/restore`);
  assert.deepEqual(JSON.parse(calls[3].options.body), { etag: "etag-new" });
});

test("saving appended pages sends ordered binary PDFs, page counts, annotations and original version together", async () => {
  const calls = [];
  globalThis.__projectPdfAuthenticatedFetch = async (path, options) => {
    calls.push({ path, options });
    return jsonResponse({ etag: "new", item: { id: "doc" } });
  };
  const client = apiModule.projectPdfApi(7, "folder", "doc");
  const files = [2, 1].map(numPages => ({
    file: new File(["%PDF-", String(numPages)], numPages + ".pdf", { type: "application/pdf" }),
    document: { numPages },
  }));
  const annotations = [note({ page: 6 })];
  for (const flatten of [true, false]) {
    await client.save("old", annotations, flatten, { basePages: 3, files });
    const { path, options } = calls.at(-1);
    assert.equal(path, "/sites/7/documents/folders/folder/items/doc/pdf/append");
    assert.equal(options.method, "PUT");
    assert.equal(options.headers, undefined, "the browser supplies the multipart boundary");
    const metadata = options.body.get("metadata");
    assert.equal(metadata.name, "metadata.json");
    assert.equal(metadata.type, "application/json");
    assert.deepEqual(JSON.parse(await metadata.text()), { etag: "old", annotations, flatten, page_counts: [3, 2, 1] });
    const sent = options.body.getAll("files");
    assert.deepEqual(sent.map(file => file.name), ["2.pdf", "1.pdf"]);
    assert.deepEqual(await Promise.all(sent.map(file => file.text())), ["%PDF-2", "%PDF-1"]);
  }
  await client.save("new", annotations, false, { basePages: 6, files: [] });
  assert.equal(calls.at(-1).path, "/sites/7/documents/folders/folder/items/doc/pdf");
});

test("printing uses a read-only snapshot of the editor or the requested historical file", async () => {
  const calls = [];
  globalThis.__projectPdfAuthenticatedFetch = async (path, options) => {
    calls.push({ path, options });
    return new Response("%PDF-print", { headers: { "Content-Type": "application/pdf" } });
  };
  const client = apiModule.projectPdfApi(7, "folder", "doc");
  const { signal } = new AbortController();
  const file = new File(["%PDF-append"], "Plan.pdf", { type: "application/pdf" });
  const pageLayout = [{ page: 2, rotation: 90 }, { page: 1, rotation: 0 }];
  const print = await client.printFile("tag", [note()], signal, {
    basePages: 1, files: [{ file, document: { numPages: 1 } }], pageLayout,
  });
  assert.equal(await print.text(), "%PDF-print");
  await client.printFile("tag", [], signal, undefined, "1/2 ?");
  const path = "/sites/7/documents/folders/folder/items/doc/pdf/print";
  assert.deepEqual(calls.map(c => c.path), [path, path + "?version_id=1%2F2%20%3F"]);
  for (const { options } of calls) {
    assert.equal(options.method, "POST");
    assert.equal(options.signal, signal);
    assert.equal(options.cache, "no-store");
    assert.equal(options.body.get("metadata").name, "metadata.json");
  }
  const [current, version] = calls.map(c => c.options.body);
  assert.deepEqual(JSON.parse(await current.get("metadata").text()), {
    etag: "tag", annotations: [note()], flatten: false, page_counts: [1, 1], page_layout: pageLayout,
  });
  assert.equal(await current.get("files").text(), "%PDF-append");
  assert.deepEqual(JSON.parse(await version.get("metadata").text()), { etag: "tag", annotations: [], flatten: false });
  assert.equal(version.has("files"), false);
  globalThis.__projectPdfAuthenticatedFetch = async () => new Response("<html>Login</html>");
  await assert.rejects(client.printFile("tag", [], signal), /Druckfassung/);
});

test("project PDF API exposes server details and a stable fallback for non-JSON failures", async () => {
  const responses = [
    jsonResponse({ detail: "Versionskonflikt" }, { ok: false, status: 409 }),
    {
      ok: false,
      status: 502,
      async json() { throw new Error("not json"); },
    },
  ];
  globalThis.__projectPdfAuthenticatedFetch = async () => responses.shift();
  const client = apiModule.projectPdfApi(1, "folder", "item");

  await assert.rejects(client.save("old", [], false), (error) => {
    assert.equal(error.name, "ApiError");
    assert.equal(error.status, 409);
    assert.equal(error.detail, "Versionskonflikt");
    return true;
  });
  await assert.rejects(client.restore("old", "v1"), (error) => {
    assert.equal(error.status, 502);
    assert.equal(error.detail, "Die PDF-Anfrage ist fehlgeschlagen.");
    return true;
  });
});

test("moving a sheet remaps affected annotations in one reversible step", () => {
  const { editor, changePage, historyStep } = editorModule;
  const initial = editor([1, 2, 3, 4].map(page => note({ page, text: "Sheet " + page })));
  const moved = changePage(initial, 4, { kind: "move", from: 3, to: 1 });
  assert.deepEqual(moved.layout.map(entry => entry.page), [3, 1, 2, 4]);
  assert.deepEqual(moved.items.map(item => item.page), [2, 3, 1, 4]);
  assert.strictEqual(moved.items[3], initial.items[3]);
  assert.strictEqual(changePage(moved, 4, { kind: "move", from: 1, to: 1 }), moved);
  assert.strictEqual(changePage(moved, 4, { kind: "move", from: 1, to: 5 }), moved);
  const back = historyStep(moved, "undo");
  assert.strictEqual(back.items, initial.items);
  assert.equal(back.layout, undefined);
  assert.strictEqual(historyStep(back, "redo").layout, moved.layout);
  assert.deepEqual(changePage(moved, 4, { kind: "move", from: 1, to: 3 }).items, initial.items);
});

test("deletion follows the displayed sheet, removes its marks and restores all page assignments on undo", () => {
  const { editor, changePage, historyStep } = editorModule;
  const marks = [1, 2, 2, 3].map(page => note({ page, text: String(page) }));
  const moved = changePage(editor(marks), 3, { kind: "move", from: 3, to: 1 });
  const turned = changePage(moved, 3, { kind: "rotate", page: 3 });
  const removed = changePage(turned, 3, { kind: "delete", page: 2 });
  assert.deepEqual(removed.layout, [{ page: 3, rotation: 0 }, { page: 2, rotation: 90 }]);
  assert.deepEqual(removed.items.map(i => [i.page, i.text, i.viewRotation]), [[2, "2", 90], [2, "2", 90], [1, "3", undefined]]);
  const restored = historyStep(removed, "undo");
  assert.strictEqual(restored.items, turned.items);
  assert.strictEqual(restored.layout, turned.layout);
  assert.strictEqual(historyStep(restored, "redo").items, removed.items);
  const last = changePage(removed, 2, { kind: "delete", page: 2 });
  assert.deepEqual(last.items, [removed.items[2]]);
  assert.strictEqual(changePage(last, 1, { kind: "delete", page: 1 }), last);
  for (const page of [0, -1, 1.5, 3]) assert.strictEqual(changePage(removed, 2, { kind: "delete", page }), removed);
});

test("deleted tail sheets never share IDs with attachments and saved deletions are not sent twice", async () => {
  const { pageUpdate } = await importBundle("src/components/projectPdf/pageLayout.ts");
  const { editor, changePage, appendPdfs } = editorModule;
  const file = { document: { numPages: 2 } };
  const tail = changePage(editor([]), 3, { kind: "delete", page: 3 });
  assert.deepEqual(pageUpdate(3, 0, tail.layout), { basePages: 3, pageLayout: tail.layout, deletedPages: [3] });
  const attached = appendPdfs(tail, [file], 3);
  assert.deepEqual(attached.layout.map(p => p.page), [1, 2, 4, 5]);
  const firstSave = changePage(attached, 4, { kind: "delete", page: 3 });
  assert.deepEqual(pageUpdate(5, 2, firstSave.layout), { basePages: 3, pageLayout: firstSave.layout, deletedPages: [3, 4] });
  assert.deepEqual(pageUpdate(5, 0, firstSave.layout, firstSave.layout), { basePages: 3, pageLayout: undefined });
  const next = appendPdfs(firstSave, [file], 5);
  assert.deepEqual(pageUpdate(7, 2, next.layout, firstSave.layout), { basePages: 3, pageLayout: undefined });
  const reordered = changePage(next, 5, { kind: "move", from: 5, to: 1 });
  const result = changePage(reordered, 5, { kind: "delete", page: 4 });
  assert.deepEqual(pageUpdate(7, 2, result.layout, firstSave.layout), {
    basePages: 3, deletedPages: [3], pageLayout: [5, 1, 2, 4].map(page => ({ page, rotation: 0 })),
  });
});

test("rotations preserve the creation frame for old, new and previously rotated notes", () => {
  const { editor, changePage, record, historyStep } = editorModule;
  const initial = editor([note(), note({ viewRotation: 270 }), note({ page: 2 })]);
  const rotate = state => changePage(state, 2, { kind: "rotate", page: 1 });
  const first = rotate(initial);
  assert.deepEqual(first.items.map(item => item.viewRotation), [90, undefined, undefined]);
  assert.strictEqual(first.items[0].box, initial.items[0].box);
  const annotated = record(first, [...first.items, note({ text: "added after rotating" })]);
  assert.strictEqual(annotated.layout, first.layout);
  const fourth = rotate(rotate(rotate(annotated)));
  assert.deepEqual(fourth.layout.map(entry => entry.rotation), [0, 0]);
  assert.deepEqual(fourth.items.slice(0, 3), initial.items);
  assert.equal(fourth.items[3].viewRotation, 270);
  assert.equal(historyStep(fourth, "undo").layout[0].rotation, 270);
});

test("subsequent saves reference the saved PDF, including undo and interleaved appended pages", async () => {
  const { relativeLayout } = await importBundle("src/components/projectPdf/pageLayout.ts");
  const { editor, changePage, appendPdfs } = editorModule;
  const reordered = changePage(editor([]), 2, { kind: "move", from: 1, to: 2 });
  const saved = changePage(reordered, 2, { kind: "rotate", page: 2 });
  assert.deepEqual(relativeLayout(2, saved.layout), [{ page: 2, rotation: 0 }, { page: 1, rotation: 90 }]);
  assert.equal(relativeLayout(2, saved.layout, saved.layout), undefined);
  assert.deepEqual(relativeLayout(2, undefined, saved.layout), [{ page: 2, rotation: 270 }, { page: 1, rotation: 0 }]);
  const extended = appendPdfs(saved, [{ document: { numPages: 2 } }], 2);
  assert.equal(relativeLayout(4, extended.layout, saved.layout), undefined);
  const moved = changePage(extended, 4, { kind: "move", from: 4, to: 2 });
  const result = changePage(moved, 4, { kind: "rotate", page: 3 });
  assert.deepEqual(relativeLayout(4, result.layout, saved.layout), [
    { page: 1, rotation: 0 }, { page: 4, rotation: 0 },
    { page: 2, rotation: 90 }, { page: 3, rotation: 0 },
  ]);
});

test("quarter turns round-trip non-square page coordinates for artwork, text and pointer input", async () => {
  const { turnedSize, turnStyle, unturnPoint } = await importBundle("src/components/projectPdf/pageLayout.ts");
  for (const [rotation, x, y] of [[0, 55, 197], [90, 603, 55], [180, 445, 603], [270, 197, 445]]) {
    const { width, height } = turnedSize(500, 800, rotation);
    const style = turnStyle(width, height, rotation);
    assert.deepEqual([style.width, style.height], [500, 800]);
    const [a, b, c, d, tx, ty] = style.transform
      ? style.transform.slice(7, -1).split(",").map(Number) : [1, 0, 0, 1, 0, 0];
    assert.deepEqual([55 * a + 197 * c + tx, 55 * b + 197 * d + ty], [x, y]);
    assert.deepEqual(unturnPoint({ x, y }, width, height, rotation), { x: 55, y: 197 });
  }
});

test("ordinary saves, fixed copies and multipart saves send page_layout alongside final annotations", async () => {
  const calls = [];
  globalThis.__projectPdfAuthenticatedFetch = async (_, { body }) => {
    calls.push(JSON.parse(body instanceof FormData ? await body.get("metadata").text() : body));
    return jsonResponse({ etag: "new", item: { id: "doc" } });
  };
  const client = apiModule.projectPdfApi(7, "folder", "doc");
  const pageLayout = [{ page: 2, rotation: 0 }, { page: 1, rotation: 90 }];
  const items = [note({ page: 2, viewRotation: 90 })];
  const attachment = { file: new File(["%PDF-"], "new.pdf"), document: { numPages: 1 } };
  for (const files of [[], [attachment]]) for (const flatten of [true, false]) {
    await client.save("tag", items, flatten, { basePages: 2 - files.length, files, pageLayout });
    assert.deepEqual(calls.at(-1), {
      etag: "tag", annotations: items, flatten, page_layout: pageLayout, ...(files.length && { page_counts: [1, 1] }),
    });
  }
});

test("print, save and fixed copies pass the exact same explicit page deletions", async () => {
  const calls = [];
  globalThis.__projectPdfAuthenticatedFetch = async (_, { body, method }) => {
    calls.push(JSON.parse(body instanceof FormData ? await body.get("metadata").text() : body));
    if (method === "POST") return new Response("%PDF-print", { headers: { "Content-Type": "application/pdf" } });
    return jsonResponse({ etag: "new", item: { id: "doc" } });
  };
  const client = apiModule.projectPdfApi(7, "folder", "doc");
  const pageLayout = [{ page: 2, rotation: 90 }];
  const attachment = { file: new File(["%PDF-"], "new.pdf"), document: { numPages: 1 } };
  for (const files of [[], [attachment]]) {
    const changes = { basePages: 2 - files.length, files, pageLayout, deletedPages: [1] };
    for (const flatten of [true, false]) await client.save("tag", [], flatten, changes);
    await client.printFile("tag", [], new AbortController().signal, changes);
    for (const payload of calls.splice(0)) {
      assert.deepEqual(payload.deleted_pages, [1]);
      assert.deepEqual(payload.page_layout, pageLayout);
      assert.deepEqual(payload.page_counts, files.length ? [1, 1] : undefined);
    }
  }
});

test("only deliberate Delete or Backspace on an editable thumbnail removes one page", t => {
  const previous = globalThis.window;
  globalThis.window = { requestAnimationFrame: callback => callback() };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const deleted = [];
  const props = {
    railRef: { current: null }, pageCount: 3, activePage: 1, pageKey: n => n, renderThumbnail: () => null,
    onDelete: n => { deleted.push(n); return true; },
  };
  const press = (key, options = {}, overrides = {}) => {
    const button = elements(PageRail({ ...props, ...overrides })).filter(n => n.props["data-page-number"]).at(-1);
    let prevented = false, stopped = false;
    button.props.onKeyDown({ key, ...options, preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
    assert.ok(prevented && stopped);
  };
  for (const key of ["Delete", "Backspace"]) {
    press(key);
    press(key, { repeat: true });
    press(key, { metaKey: true });
    press(key, {}, { pageCount: 1 });
    press(key, {}, { busy: true });
    press(key, {}, { onDelete: undefined });
  }
  assert.deepEqual(deleted, [3, 3]);
});

test("the sidebar distinguishes page moves, rotation, read-only previews and external PDF drops", () => {
  const calls = [];
  const props = {
    railRef: { current: null }, pageCount: 4, activePage: 1, pageKey: n => n, renderThumbnail: () => null,
    onMove: (from, to) => calls.push(["move", from, to]), onAppend: files => calls.push(["append", ...files]),
    onRotate: page => calls.push(["rotate", page]),
  };
  const nodes = elements(PageRail(props));
  const buttons = nodes.filter(node => node.props["data-page-number"]);
  const rotate = nodes.filter(node => node.props.className === "pdf-pages__thumbnail-rotate");
  assert.equal(rotate.length, 4);
  rotate[1].props.onClick();
  const dataTransfer = { types: [], setData(type) { this.types = [type]; } };
  const rail = { contains: () => true, getBoundingClientRect: () => ({ left: 0, width: 140 }) };
  const event = { preventDefault() {}, stopPropagation() {}, currentTarget: rail, dataTransfer };
  function drop(from, target, clientY) {
    globalThis.document.elementFromPoint = () => ({ closest: () => ({
      dataset: { pageRailItem: String(target) }, getBoundingClientRect: () => ({ top: 0, height: 100 }),
    }) });
    buttons[from - 1].props.onDragStart(event);
    nodes[0].props.onDrop({ ...event, clientY });
  }
  try {
    drop(1, 4, 50);
    drop(4, 1, 50);
    drop(1, 4, 5);
    drop(4, 1, 95);
    drop(3, 3, 50);
    nodes[0].props.onDrop({ ...event, dataTransfer: { types: ["Files"], files: ["sample.pdf"] } });
  } finally {
    delete globalThis.document.elementFromPoint;
  }
  assert.deepEqual(calls, [
    ["rotate", 2], ["move", 1, 4], ["move", 4, 1], ["move", 1, 3], ["move", 4, 2], ["append", "sample.pdf"],
  ]);
  const preview = elements(PageRail({ ...props, onMove: undefined, onRotate: undefined, onAppend: undefined }));
  assert.ok(!preview.some(node => node.props.draggable || node.props.className === "pdf-pages__thumbnail-rotate"));
  const busy = elements(PageRail({ ...props, busy: true }));
  assert.ok(!busy.some(node => node.props.draggable || (node.props.className === "pdf-pages__thumbnail-rotate" && !node.props.disabled)));
});
