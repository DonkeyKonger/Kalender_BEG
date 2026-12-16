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

test("Document OCR runs from the beginning across native text and attachments, reusing cached OCR only", async () => {
  const fetched = [], results = [];
  const pages = [...documentPages("base", ["partial text", "Text", ""], fetched), ...documentPages("extra", ["  "], fetched)];
  const cached = new Map([[ocrKey(pages[2]), {}]]);
  const candidates = pagesForOcr(pages, cached);
  assert.deepEqual(fetched, []);
  await scanOcrPages(candidates, 2, new AbortController().signal, async () =>
    async page => ({ words: page.number === 2 ? [] : ["text"] }),
  (key, layer) => results.push([key, layer.words.length]));
  assert.deepEqual(fetched, [["base", 1], ["base", 2], ["extra", 1]]);
  assert.deepEqual(results, [["base:1", 1], ["base:2", 0], ["extra:1", 1]]);
});

test("An abort discards buffered later pages and stops further page access", async () => {
  const fetched = [];
  const pages = documentPages("scan", ["", "", "", ""], fetched);
  const controller = new AbortController();
  let unblock;
  const wait = new Promise(resolve => { unblock = resolve; });
  await assert.rejects(scanOcrPages(pages, 2, controller.signal, async () => async page => {
    if (page.number === 1) await wait;
    if (page.number === 3) {
      controller.abort();
      unblock();
    }
    return page.number;
  }, assert.fail), { name: "AbortError" });
  assert.deepEqual(fetched, [["scan", 1], ["scan", 2], ["scan", 3]]);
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

test("Parallel OCR starts and publishes in page order even when page one finishes last", async () => {
  const fetched = [], result = new Map(), busy = new Set();
  const pages = documentPages("file", Array(9).fill(""), fetched);
  const { signal } = new AbortController();
  const started = [], finished = [];
  let opened = 0, peak = 0;
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  await scanOcrPages(pages, 4, signal, async () => {
    const id = ++opened;
    if (id === 1) await new Promise(resolve => setImmediate(resolve));
    return async page => {
      started.push(page.number);
      assert(!busy.has(id));
      busy.add(id);
      peak = Math.max(peak, busy.size);
      if (busy.size === 4) release();
      await wait;
      if (page.number === 1) await new Promise(resolve => setImmediate(resolve));
      finished.push(page.number);
      busy.delete(id);
      return page.number;
    };
  }, (key, value) => result.set(key, value));
  assert.equal(peak, 4);
  assert.equal(opened, 4);
  const order = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  assert.deepEqual(fetched.map(([, number]) => number), order);
  assert.deepEqual(started, order);
  assert.equal(finished.at(-1), 1);
  assert.deepEqual([...result.entries()], order.map(number => ["file:" + number, number]));
});

test("Cached pages never start scanners and a partial scan uses only the required workers", async () => {
  const pages = documentPages("doc", ["original", ""], []);
  const { signal } = new AbortController();
  const cached = new Map([["doc:1", {}], ["doc:2", {}]]);
  await scanOcrPages(pagesForOcr(pages, cached), 4, signal, assert.fail, assert.fail);
  cached.delete("doc:2");
  let opened = 0;
  await scanOcrPages(pagesForOcr(pages, cached), 4, signal, async () => {
    opened++;
    return async page => page.number;
  }, (key, number) => assert.deepEqual([key, number], ["doc:2", 2]));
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

test("OCR scans in display order at the selected angle while retaining the source page identity", async () => {
  const fetched = [], results = [];
  const [first, second] = documentPages("plan", ["", ""], fetched);
  const pages = [{ ...second, rotation: 270 }, { ...first, rotation: 90 }];
  await scanOcrPages(pages, 2, new AbortController().signal,
    async () => async (page, rotation) => [page.number, rotation],
    (key, result) => results.push([key, result]));
  assert.deepEqual(results, [["plan:2", [2, 270]], ["plan:1", [1, 90]]]);
  assert.deepEqual(pagesForOcr([first, second], new Map(results)), []);
});
