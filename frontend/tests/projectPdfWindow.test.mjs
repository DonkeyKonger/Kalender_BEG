import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closeTab, documentKey, hasChanges, mapAttachments, openPdfWindow, pdfFolderChannel, PDF_WINDOW_READY,
  forwardPdfToWindow, receivePdfRequests, rememberTab, restoreEditor, tabChanged,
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

function exampleTab(id, siteId = 1) {
  const annotations = [];
  return {
    document: { userId: 7, siteId, folderKey: "aufmass", item: { id, name: "Plan.pdf" } },
    snapshot: {
      page: 2, zoom: 1.25, center: { x: 0.6, y: 0.3 },
      source: { annotations, etag: id, data: new Uint8Array([37, 80]) },
      edit: { items: annotations, draft: null, attachments: [], undo: [], redo: [] },
    },
  };
}

test("tab identity uses the project, root folder and item ID, independent of title", () => {
  const a = exampleTab("a").document;
  assert.equal(documentKey(a), documentKey({ ...a, item: { id: "a", name: "Neu.pdf" } }));
  for (const other of [exampleTab("b").document, exampleTab("a", 2).document, { ...a, folderKey: "fotos" }]) {
    assert.notEqual(documentKey(a), documentKey(other));
  }
});

test("inactive tabs keep their own dirty baseline, draft, OCR, page, zoom and position across window transfer", () => {
  const state = { tabs: [exampleTab("a"), exampleTab("b")], active: 1, userId: 7 };
  const original = state.tabs[1].snapshot;
  const changed = rememberTab(state, {
    ...original, edit: { ...original.edit, draft: { value: { text: "Entwurf" } } },
    ocrPages: [{ words: ["Text"] }], page: 4, zoom: 2,
  });
  assert.equal(changed.tabs[0], state.tabs[0]);
  assert.equal(changed.tabs[1].snapshot.source, original.source);
  assert.equal(state.tabs.some(tabChanged), false);
  const transfer = structuredClone({ ...changed, active: 0 });
  assert.deepEqual(transfer.tabs.map(tabChanged), [false, true]);
  assert.deepEqual(transfer.tabs[1].snapshot, changed.tabs[1].snapshot);
  assert.equal(closeTab(transfer, 1).tabs.some(tabChanged), false);
});

test("page changes, pending attachments and undo relative to the saved state all count as edits", () => {
  const { source, edit } = exampleTab("a").snapshot;
  assert.equal(hasChanges(source, edit), false);
  for (const part of [{ items: [] }, { layout: [] }, { attachments: [{}] }]) {
    assert.equal(hasChanges(source, { ...edit, ...part }), true);
  }
  const layout = [{ page: 1, rotation: 90 }];
  const saved = { ...source, savedAttachments: 1, savedLayout: layout };
  assert.equal(hasChanges(saved, { ...edit, attachments: [{}], layout }), false);
});

test("closing other tabs keeps the live editor, closing the active one picks its nearest neighbor", () => {
  const tabs = [exampleTab("a"), exampleTab("b"), exampleTab("c")];
  const state = { tabs, active: 1, userId: 7 };
  const left = closeTab(state, 0);
  const right = closeTab(state, 2);
  assert.equal(left.tabs[left.active], tabs[1]);
  assert.equal(right.tabs[right.active], tabs[1]);
  const middle = closeTab(state, 1);
  assert.equal(middle.tabs[middle.active], tabs[2]);
  const last = closeTab(middle, middle.active);
  assert.equal(last.tabs[last.active], tabs[0]);
  assert.equal(closeTab(last, 0), null);
});

function calendar(t) {
  const previous = globalThis.window;
  const popup = { closed: false, close() { this.closed = true; }, focus: t.mock.fn() };
  const origin = "https://calendar.test";
  const storage = new Map();
  const win = Object.assign(new EventTarget(), {
    location: { origin }, setInterval, clearInterval, setTimeout, clearTimeout,
    open: t.mock.fn(() => popup), focus: t.mock.fn(),
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  globalThis.window = win;
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    win.dispatchEvent(new Event("pagehide"));
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  const state = { userId: 7, tabs: [exampleTab("a"), exampleTab("b")], active: 1 };
  function connect(overrides = {}) {
    const port = { postMessage: t.mock.fn(), close: t.mock.fn() };
    win.dispatchEvent(Object.assign(new Event("message"), {
      origin, source: popup, data: { type: PDF_WINDOW_READY, userId: 7 }, ports: [port], ...overrides,
    }));
    return port;
  }
  return { win, popup, connect, controller, state, storage };
}

test("calendar forwards multiple documents to the detached viewer and falls back when it closes", async t => {
  const { win, popup, connect, controller, state, storage } = calendar(t);
  const received = [];
  const first = exampleTab("third").document;
  const second = { ...exampleTab("fourth", 2).document, parentId: "level2", folderPath: [{ id: "level2", name: "Pläne" }] };
  assert.equal(await forwardPdfToWindow(first), false);
  const pending = openPdfWindow(state, controller.signal);
  const port = connect();
  receivePdfRequests(7, doc => received.push(doc));
  port.onmessage({ data: "opened" });
  await pending;
  controller.abort();
  assert.deepEqual(await Promise.all([forwardPdfToWindow(first), forwardPdfToWindow(second)]), [true, true]);
  assert.deepEqual(received, [first, second]);
  assert.equal(popup.focus.mock.callCount(), 2);
  assert.equal(win.open.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify([...storage]), /third|fourth|level2|Plan.pdf/);
  popup.close();
  assert.equal(await forwardPdfToWindow(first), false);
  assert.equal(storage.size, 0);
});

test("only the current viewer of this user receives requests, even without an opener reference", async t => {
  const { win, storage } = calendar(t);
  const doc = exampleTab("c").document;
  const older = t.mock.fn();
  const current = t.mock.fn();
  const oldDispose = receivePdfRequests(7, older);
  receivePdfRequests(7, current);
  oldDispose();
  assert.equal(await forwardPdfToWindow({ ...doc, userId: 99 }), false);
  assert.equal(await forwardPdfToWindow(doc), true);
  assert.equal(current.mock.callCount(), 1);
  assert.equal(older.mock.callCount(), 0);
  win.dispatchEvent(new Event("pagehide"));
  assert.equal(storage.size, 0);
  assert.equal(await forwardPdfToWindow(doc), false);
});

test("the viewer ignores expired requests and documents from another account", async t => {
  const { storage } = calendar(t);
  const doc = exampleTab("a").document;
  const received = [];
  receivePdfRequests(7, next => received.push(next));
  const channel = new BroadcastChannel([...storage.values()][0]);
  t.after(() => channel.close());
  const send = (document, expires) => channel.postMessage({ type: "open", request: "test", document, expires });
  send(doc, Date.now() - 1);
  send({ ...doc, userId: 99 }, Date.now() + 5000);
  const next = exampleTab("b").document;
  assert.equal(await forwardPdfToWindow(next), true);
  assert.deepEqual(received, [next]);
});

test("the calendar keeps its built-in viewer if storage is blocked", async t => {
  const { win } = calendar(t);
  Object.defineProperty(win, "localStorage", { get() { throw new Error("blocked"); } });
  assert.equal(receivePdfRequests(7, () => {}), undefined);
  assert.equal(await forwardPdfToWindow(exampleTab("a").document), false);
});

test("an unresponsive viewer cannot swallow an open request or unregister a replacement", async t => {
  const { win, storage } = calendar(t);
  const doc = exampleTab("c").document;
  let expire;
  win.setTimeout = cb => { expire = cb; return 1; };
  const dispose = receivePdfRequests(7, () => {});
  const [key, address] = [...storage][0];
  dispose();
  storage.set(key, address);
  const stale = forwardPdfToWindow(doc);
  receivePdfRequests(7, () => {});
  expire();
  assert.equal(await stale, false);
  assert.notEqual(storage.get(key), address);
  assert.equal(storage.size, 1);
});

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
    assert.deepEqual(state.tabs.map(tab => tab.snapshot.source.data.byteLength), [2, 2]);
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
