import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/pages/SiteDetailPage.tsx", import.meta.url), "utf8");
const handler = source.slice(source.indexOf("  async function handleOpenFolder("), source.indexOf("  function handleBackToParentFolder("));
const compiled = ts.transpileModule(handler, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function harness(load, folderKey = "dokumentation") {
  const state = { stack: [], errors: [], loading: [], calls: [] };
  const dependencies = {
    folderNavigationPendingRef: { current: false }, browserMountedRef: { current: true },
    isUploading: false, fileDropUploadPendingRef: { current: false },
    siteId: 7, folder: { folder_key: folderKey },
    api: { projectFolderItemChildren: (...args) => { state.calls.push(args); return load(...args); } },
    setFolderNavigationError: (value) => state.errors.push(value),
    setFolderNavigationLoading: (value) => state.loading.push(value),
    setFolderStack: (update) => { state.stack = update(state.stack); },
    setKiloPositionMessage() {}, resetFileDropState() {}, setQuery() {}, readApiError: (_error, fallback) => fallback,
  };
  return { state, dependencies, open: new Function(...Object.keys(dependencies), `${compiled}; return handleOpenFolder;`)(...Object.values(dependencies)) };
}

test("one click opens a folder row and leaves action buttons to their own handlers", () => {
  const start = source.indexOf("className={`project-document-row");
  const row = source.slice(start, source.indexOf("</tr>", start));
  assert.match(row, /onClick=\{item\.is_folder \? \(event\) =>/);
  assert.doesNotMatch(row, /onDoubleClick/);
  assert.match(row, /event\.target\.closest\("button, a, input"\)/);
  assert.match(row, /onClick=\{\(\) => void handleOpenFolder\(item\)\}/);
});

test("rapid folder opens issue one request and append exactly one level; files do nothing", async () => {
  let resolve;
  const h = harness(() => new Promise((done) => { resolve = done; }));
  await h.open({ id: "file", is_folder: false });
  assert.equal(h.state.calls.length, 0);
  const item = { id: "child", name: "Unterordner", is_folder: true };
  const first = h.open(item);
  await h.open(item);
  assert.deepEqual(h.state.calls, [[7, "dokumentation", "child"]]);
  resolve({ items: [] });
  await first;
  assert.equal(h.state.stack.length, 1);
  assert.equal(h.state.stack[0].itemId, "child");
  assert.deepEqual(h.state.errors, [null]);
  assert.deepEqual(h.state.loading, [true, false]);
});

test("failed loads leave the current folder intact and allow retry", async () => {
  const h = harness(() => Promise.reject(new Error("offline")));
  const item = { id: "child", is_folder: true };
  await h.open(item);
  await h.open(item);
  assert.equal(h.state.calls.length, 2);
  assert.deepEqual(h.state.stack, []);
  assert.match(h.state.errors.at(-1), /konnte nicht geladen/);
  assert.equal(h.dependencies.folderNavigationPendingRef.current, false);
});

test("a completed request cannot change an unmounted folder browser", async () => {
  let resolve;
  const h = harness(() => new Promise((done) => { resolve = done; }));
  const request = h.open({ id: "child", is_folder: true });
  h.dependencies.browserMountedRef.current = false;
  resolve({ items: [] });
  await request;
  assert.deepEqual(h.state.stack, []);
});

test("version-2 standard children navigate through their owning root folder", async () => {
  const children = [
    ["angebote", "nachtragsangebote", "1. Nachtragsangebote"],
    ["aufmass", "zusatzauftraege", "1. Zusatzaufträge"],
    ["aufmass", "kilopositionen", "2. Kilopositionen"],
    ["aufmass", "lieferscheine", "3. Lieferscheine"],
    ["dokumentation", "zeitenlisten", "1. Zeitenlisten"],
  ];
  for (const [folderKey, itemId, name] of children) {
    const h = harness(() => Promise.resolve({ items: [] }), folderKey);
    await h.open({ id: itemId, name, is_folder: true });
    assert.deepEqual(h.state.calls, [[7, folderKey, itemId]]);
    assert.deepEqual(h.state.stack.map(level => [level.itemId, level.name]), [[itemId, name]]);
  }
});
