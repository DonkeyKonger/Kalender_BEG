import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mapAttachments, openPdfWindow, pdfFolderChannel, PDF_WINDOW_READY, restoreEditor,
} from "../src/components/projectPdf/pdfWindow.ts";

test("one clone retains saved references, draft, history and reused PDFs without copying PDF.js workers", async () => {
  const part = name => ({ file: new File(["PDF"], name), document: { destroy() {} } });
  const a = part("a.pdf");
  const b = part("b.pdf");
  const source = { annotations: [], savedLayout: [{ page: 1, rotation: 90 }], data: new Uint8Array([37, 80]) };
  const saved = { items: source.annotations, layout: source.savedLayout, attachments: [a] };
  const edit = { ...saved, draft: { value: { text: "Notiz" } }, selected: 1,
    undo: [{ items: [], attachments: [] }], redo: [{ ...saved, attachments: [a, b] }] };
  const state = structuredClone({ source, edit: mapAttachments(edit, attachment => attachment.file) });
  const restored = await restoreEditor(state.edit, async files => {
    assert.deepEqual(files.map(f => f.name), ["a.pdf", "b.pdf"]);
    return files.map(file => ({ file }));
  });
  assert.equal(restored.items, state.source.annotations);
  assert.equal(restored.layout, state.source.savedLayout);
  assert.equal(restored.attachments[0], restored.redo[0].attachments[0]);
  assert.equal(restored.redo[0].attachments[1].file.name, "b.pdf");
  assert.deepEqual(restored.undo, edit.undo);
  assert.deepEqual(restored.draft, edit.draft);
  assert.equal(source.data.byteLength, 2);
});

function calendar(t) {
  const previous = globalThis.window;
  const popup = { closed: false, close() { this.closed = true; } };
  const origin = "https://calendar.test";
  const win = Object.assign(new EventTarget(), {
    location: { origin }, setInterval, clearInterval, open: t.mock.fn(() => popup),
  });
  globalThis.window = win;
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const state = { userId: 7, item: { name: "Plan.pdf" }, source: { data: new Uint8Array([37, 80]) } };
  function connect(overrides = {}) {
    const port = { postMessage: t.mock.fn(), close: t.mock.fn() };
    win.dispatchEvent(Object.assign(new Event("message"), {
      origin, source: popup, data: { type: PDF_WINDOW_READY, userId: 7 }, ports: [port], ...overrides,
    }));
    return port;
  }
  return { win, popup, connect, controller, state };
}

test("only the correct same-origin window receives the document and must acknowledge it", async t => {
  const { win, popup, connect, controller, state } = calendar(t);
  const pending = openPdfWindow(state, controller.signal);
  const [url, target, features] = win.open.mock.calls[0].arguments;
  assert.equal(url, "/pdf-viewer");
  assert.equal(target, "_blank");
  assert.match(features, /popup=yes/);
  for (const other of [{ source: {} }, { origin: "https://other.test" }, { data: {} }, { ports: [] }]) {
    assert.equal(connect(other).postMessage.mock.callCount(), 0);
  }
  const port = connect();
  assert.deepEqual(port.postMessage.mock.calls[0].arguments, [state]);
  assert.equal(connect().postMessage.mock.callCount(), 0);
  port.onmessage({ data: "opened" });
  await pending;
  controller.abort();
  assert.equal(port.close.mock.callCount(), 1);
  assert.equal(popup.closed, false);
  assert.equal(connect().postMessage.mock.callCount(), 0);
});

for (const reason of ["blocked", "different user", "failed", "aborted", "closed"]) {
  test("keep the calendar viewer on " + reason + " pop-up", async t => {
    const { win, popup, connect, controller, state } = calendar(t);
    if (reason === "blocked") win.open = () => null;
    const pending = openPdfWindow(state, controller.signal);
    if (reason === "different user") {
      const wrongUser = connect({ data: { type: PDF_WINDOW_READY, userId: 22 } });
      assert.equal(wrongUser.postMessage.mock.callCount(), 0);
    }
    if (reason === "failed") connect().onmessage({ data: "failed" });
    if (reason === "aborted") controller.abort();
    if (reason === "closed") popup.closed = true;
    await assert.rejects(pending, reason === "blocked" ? /Pop-ups/ : /bleibt hier geöffnet/);
    assert.equal(connect().postMessage.mock.callCount(), 0);
    assert.equal(state.source.data.byteLength, 2);
  });
}

test("save notifications are scoped to this user, project and root folder", t => {
  const location = { userId: 7, siteId: 8044, folderKey: "aufmass" };
  const name = changes => {
    const channel = pdfFolderChannel({ ...location, ...changes });
    t.after(() => channel.close());
    return channel.name;
  };
  assert.equal(name({ parentId: "a" }), name({ parentId: "b" }));
  for (const changed of [{ userId: 8 }, { siteId: 8014 }, { folderKey: "fotos" }]) {
    assert.notEqual(name({}), name(changed));
  }
});
