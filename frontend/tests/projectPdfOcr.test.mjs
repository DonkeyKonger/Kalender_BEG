import assert from "node:assert/strict";
import { test } from "node:test";
import {
  layoutWords, ocrConcurrency, ocrKey, pagesForOcr, scanOcrPages, scanScale,
} from "../src/components/projectPdf/ocrLayout.ts";
import { createProjectPdfOcrCache } from "../src/lib/projectPdfOcrCache.ts";

const word = (text, x0, y0, x1, y1) => ({ text, bbox: { x0, y0, x1, y1 } });
const line = (y0, y1, ...words) => ({ bbox: { y0, y1 }, words });
const blocks = (...lines) => [{ paragraphs: [{ lines }] }];

test("OCR raster preserves proportions and bounds memory even for large plans", () => {
  assert.equal(scanScale(612, 792), 260 / 72);
  for (const [width, height] of [[612, 792], [2400, 3400], [20000, 300]]) {
    const scale = scanScale(width, height);
    assert.equal(scanScale(height, width), scale);
    assert.ok(scale > 0 && scale * Math.max(width, height) <= 8192);
    assert.ok(width * height * scale ** 2 <= 9_000_001);
  }
});

test("OCR positions are independent of recognized text length, browser zoom and display density", () => {
  const scale = scanScale(612, 792);
  const { words, width, height } = layoutWords(blocks(line(185, 214,
    word("Leistungsverzeichnis", 559, 185, 867, 214), word("Blankett", 880, 185, 999, 209),
  )), 612 * scale, 792 * scale);
  assert.equal(words.map(w => w.text).join(""), "Leistungsverzeichnis Blankett");
  assert.equal(words[1].width, 13);
  assert.equal(words[2].height, 29);
  for (const zoom of [0.75, 1, 2, 4]) {
    const x = words[2].x * (612 * zoom / width);
    const y = words[2].y * (792 * zoom / height);
    assert.ok(Math.abs(x / zoom - 243.69) < 0.01);
    assert.ok(Math.abs(y / zoom - 51.23) < 0.01);
  }
});

test("Gaps between columns and separate lines never become highlightable space", () => {
  const { words } = layoutWords(blocks(
    line(10, 26, word("01.01.05", 4, 10, 60, 26), word("KG", 160, 10, 175, 26)),
    line(30, 48, word("444.3", 180, 30, 225, 48)),
  ), 400, 800);
  assert.deepEqual(words.map(w => w.text), ["01.01.05", "KG", "444.3"]);
  assert.ok(words.every(w => w.startsRun));
});

test("Skewed lines follow each word, clipping to the page and skipping empty boxes", () => {
  const { words } = layoutWords(blocks(line(-4, 83,
    word("Links", -5, -2, 30, 10), word(" ", 40, 10, 80, 20),
    word("leer", 50, 5, 50, 24), word("Rechts", 95, 62, 121, 84),
  )), 120, 80);
  assert.deepEqual(words.map(w => [w.x, w.y, w.width, w.height]), [[0, 0, 30, 10], [95, 62, 25, 18]]);
  assert.deepEqual(layoutWords([], 100, 100).words, []);
});

function documentPages(docId, contents, fetched) {
  const document = {
    loadingTask: { docId },
    async getPage(number) {
      fetched.push([docId, number]);
      return { number, getTextContent: async () => ({ items: [{ str: contents[number - 1] }] }) };
    },
  };
  return contents.map((_, i) => ({ pdf: { document }, sourcePage: i + 1 }));
}

test("Bulk OCR prioritizes the active page and skips native and previously scanned text across attachments", async () => {
  const fetched = [];
  let skipped = 0;
  const pages = [...documentPages("base", ["", "Text", ""], fetched), ...documentPages("extra", ["  "], fetched)];
  const cached = new Map([[ocrKey(pages[2]), {}]]);
  const candidates = pagesForOcr(pages, 4, true, cached, new AbortController().signal, () => skipped++);
  assert.deepEqual(fetched, []);
  const selected = [];
  for await (const { key } of candidates) selected.push(key);
  assert.deepEqual(selected, ["extra:1", "base:1"]);
  assert.equal(skipped, 2);
  assert.deepEqual(fetched, [["extra", 1], ["base", 1], ["base", 2]]);
});

test("Manual OCR can replace a bad text layer, cancellation prevents any further page access", async () => {
  const fetched = [];
  const pages = documentPages("scan", ["misaligned", "", ""], fetched);
  const controller = new AbortController();
  const manual = pagesForOcr(pages, 1, false, new Map(), controller.signal, () => {});
  assert.equal((await manual.next()).value.key, "scan:1");
  assert.equal((await manual.next()).done, true);
  const batch = pagesForOcr(pages, 3, true, new Map(), controller.signal, () => {});
  assert.equal((await batch.next()).value.key, "scan:3");
  controller.abort();
  await assert.rejects(batch.next(), { name: "AbortError" });
  assert.deepEqual(fetched, [["scan", 1], ["scan", 3]]);
});

test("OCR concurrency leaves room for the viewer and respects low memory devices", () => {
  assert.equal(ocrConcurrency(undefined), 1);
  assert.equal(ocrConcurrency(1), 1);
  assert.equal(ocrConcurrency(4), 2);
  assert.equal(ocrConcurrency(6), 3);
  assert.equal(ocrConcurrency(8), 4);
  assert.equal(ocrConcurrency(12, 4), 2);
  assert.equal(ocrConcurrency(16, 2), 1);
  assert.equal(ocrConcurrency(64, 32), 4);
});

test("Concurrent scanners stay exclusive and return each page under its original key", async () => {
  const fetched = [], result = new Map(), busy = new Set();
  const pages = documentPages("file", Array(9).fill(""), fetched);
  const { signal } = new AbortController();
  const candidates = pagesForOcr(pages, 7, true, new Map(), signal, () => {});
  let opened = 0, peak = 0;
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  await scanOcrPages(candidates, 4, signal, async () => {
    const id = ++opened;
    return async page => {
      assert(!busy.has(id));
      busy.add(id);
      peak = Math.max(peak, busy.size);
      if (busy.size === 4) release();
      await wait;
      if (page.number === 7) await new Promise(resolve => setImmediate(resolve));
      busy.delete(id);
      return page.number;
    };
  }, (key, value) => result.set(key, value));
  assert.equal(peak, 4);
  assert.equal(opened, 4);
  assert.equal(fetched.length, 9);
  assert.equal(fetched[0][1], 7);
  assert.equal([...result.values()].at(-1), 7);
  for (let i = 1; i <= 9; i++) assert.equal(result.get("file:" + i), i);
});

test("Cache hits and selectable pages never start a scanner. Late results after cancellation are discarded", async () => {
  const pages = documentPages("doc", ["original", ""], []);
  const controller = new AbortController();
  const { signal } = controller;
  const candidates = pagesForOcr(pages, 1, true, new Map([["doc:2", {}]]), signal, () => {});
  await scanOcrPages(candidates, 4, signal, assert.fail, assert.fail);
  let opened = 0;
  const manual = pagesForOcr(pages, 1, false, new Map(), signal, () => {});
  await assert.rejects(scanOcrPages(manual, 4, signal, async () => {
    opened++;
    return async () => { controller.abort(); return {}; };
  }, assert.fail), { name: "AbortError" });
  assert.equal(opened, 1);
});

const layer = layoutWords(blocks(line(3, 10, word("Test", 4, 3, 25, 10))), 100, 200);

test("Cached layers are scoped to a confirmed project file revision and user", () => {
  const cache = createProjectPdfOcrCache();
  const scope = [1, 3, "plans", "id", "v1"];
  const original = cache.open(...scope);
  original.write(2, layer);
  assert.equal(cache.open(...scope).read().get(2), layer);
  for (const [index, value] of [[1, 4], [2, "other"], [3, "other"], [4, "v2"]]) {
    const other = [...scope];
    other[index] = value;
    assert.equal(cache.open(...other).read(), undefined);
  }
  cache.open(...scope).forget();
  assert.equal(cache.open(...scope).read(), undefined);
  original.write(2, layer);
  assert.equal(cache.open(2, ...scope.slice(1)).read(), undefined);
  original.write(1, layer);
  assert.equal(cache.open(...scope).read(), undefined);
  const beforeLogout = cache.open(...scope);
  cache.clear();
  beforeLogout.write(1, layer);
  assert.equal(cache.open(...scope).read(), undefined);
  const noVersion = cache.open(...scope.slice(0, 4), "");
  noVersion.write(1, layer);
  assert.equal(noVersion.read(), undefined);
});

test("Cache evicts expired and least recently used files and bounds a single long document", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const cache = createProjectPdfOcrCache(3, 2, 100);
  const entry = name => cache.open(1, 2, "plans", name, "v1");
  entry("a").write(1, layer);
  entry("b").write(1, layer);
  assert.equal(entry("a").read().get(1), layer);
  entry("c").write(1, layer);
  assert.equal(entry("b").read(), undefined);
  for (let page = 1; page <= 4; page++) entry("c").write(page, layer);
  assert.deepEqual([...entry("c").read().keys()], [2, 3, 4]);
  assert.equal(entry("a").read(), undefined);
  t.mock.timers.tick(100);
  assert.equal(entry("c").read(), undefined);
});
