import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutWords, ocrKey, pagesForOcr, scanScale } from "../src/components/projectPdf/ocrLayout.ts";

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
      return { getTextContent: async () => ({ items: [{ str: contents[number - 1] }] }) };
    },
  };
  return contents.map((_, i) => ({ pdf: { document }, sourcePage: i + 1 }));
}

test("Bulk OCR prioritizes the active page and skips native and previously scanned text across attachments", async () => {
  const fetched = [], progress = [];
  const pages = [...documentPages("base", ["", "Text", ""], fetched), ...documentPages("extra", ["  "], fetched)];
  const cached = new Map([[ocrKey(pages[2]), {}]]);
  const candidates = pagesForOcr(pages, 4, true, cached, new AbortController().signal, p => progress.push(p.page));
  assert.deepEqual(fetched, []);
  const selected = [];
  for await (const { key } of candidates) selected.push(key);
  assert.deepEqual(selected, ["extra:1", "base:1"]);
  assert.deepEqual(progress, [4, 1, 2]);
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
