import type { Block } from "tesseract.js";
import type { LoadedPdf } from "./pdfAttachments";

export type OcrTarget = { pdf: LoadedPdf; sourcePage: number };
export type OcrWord = { text: string; x: number; y: number; width: number; height: number; startsRun?: boolean };
export type OcrPage = { words: OcrWord[]; width: number; height: number };
export type OcrAction = "page" | "missing" | "reset" | "cancel";
export type OcrProgress = { completed: number; total: number };

export function ocrKey({ pdf, sourcePage }: OcrTarget) {
  // Undoing an append may put a different document at the same viewer page number.
  return pdf.document.loadingTask.docId + ":" + sourcePage;
}

// One worker owns a complete high-resolution canvas and a WASM heap. Reserve
// CPU capacity for the viewer, cap memory use on smaller devices.
export function ocrConcurrency(cores: number, memoryGB?: number) {
  const cpuLimit = Math.max(1, Math.floor((cores || 2) / 2));
  const memoryLimit = memoryGB == null ? 4 : memoryGB <= 2 ? 1 : memoryGB <= 4 ? 2 : 4;
  return Math.min(cpuLimit, memoryLimit);
}

// An async generator serializes page acquisition even with concurrent readers.
// No pending canvases or OCR workers are needed for pages that get skipped.
export async function* pagesForOcr(
  pages: OcrTarget[], current: number, missingOnly: boolean,
  layers: ReadonlyMap<string, OcrPage>, signal: AbortSignal, skipped: () => void,
) {
  const first = Math.max(1, Math.min(current, pages.length));
  const order = [first];
  if (missingOnly) {
    for (let i = 1; i <= pages.length; i++) if (i !== first) order.push(i);
  }
  for (const number of order) {
    signal.throwIfAborted();
    const target = pages[number - 1];
    if (!target) continue;
    const key = ocrKey(target);
    if (missingOnly && layers.has(key)) { skipped(); continue; }
    const page = await target.pdf.document.getPage(target.sourcePage);
    signal.throwIfAborted();
    if (missingOnly) {
      const content = await page.getTextContent();
      signal.throwIfAborted();
      if (content.items.some(item => "str" in item && item.str.trim())) { skipped(); continue; }
    }
    yield { page, key };
  }
}

type Scanner = Awaited<ReturnType<typeof import("./pdfOcrEngine").openScanner>>;

export async function scanOcrPages(
  candidates: ReturnType<typeof pagesForOcr>, limit: number, signal: AbortSignal,
  open: (signal: AbortSignal) => Promise<Scanner>,
  result: (key: string, layer: OcrPage) => void,
) {
  // Keep the scanner private to its loop: DPI and recognition parameters on a
  // Tesseract worker must not be changed while it is processing another page.
  async function consume() {
    let scan: Scanner | undefined;
    while (!signal.aborted) {
      const next = await candidates.next();
      if (next.done) return;
      signal.throwIfAborted();
      scan ??= await open(signal);
      signal.throwIfAborted();
      const layer = await scan(next.value.page);
      signal.throwIfAborted();
      result(next.value.key, layer);
    }
  }
  await Promise.all(Array.from({ length: limit }, consume));
}

export function scanScale(width: number, height: number) {
  // Aim for 260 dpi, including small type. Bound both canvas area and longest edge on plans.
  return Math.min(260 / 72, Math.sqrt(9_000_000 / (width * height)), 8192 / Math.max(width, height));
}

// Coordinates are in the OCR raster itself, which has the same rotation, crop and
// aspect ratio as the displayed PDF.js viewport. No deskew or screen-pixel offsets.
export function layoutWords(blocks: Block[], width: number, height: number): OcrPage {
  const words: OcrWord[] = [];
  for (const block of blocks) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
    const top = Math.max(0, line.bbox.y0);
    const bottom = Math.min(height, line.bbox.y1);
    let previous: OcrWord | undefined;
    for (const word of line.words) {
      const text = word.text.trim();
      const x = Math.max(0, word.bbox.x0);
      const right = Math.min(width, word.bbox.x1);
      const h = word.bbox.y1 - word.bbox.y0;
      if (!text || right <= x || h <= 0 || bottom <= top) continue;
      // Give words in a normal line a common height including descenders. On skewed
      // lines follow the individual words instead of filling the entire line box.
      const sameLine = bottom - top <= h * 1.65;
      const y = sameLine ? top : Math.max(0, word.bbox.y0);
      const end = sameLine ? bottom : Math.min(height, word.bbox.y1);
      if (end <= y) continue;
      let startsRun = !previous;
      if (previous) {
        const left = previous.x + previous.width;
        const gap = x - left;
        // Never paint across wide table gutters.
        startsRun = gap > Math.max(previous.height, h);
        if (gap > 0 && !startsRun) {
          words.push({ text: " ", x: left, y, width: gap, height: end - y });
        }
      }
      previous = { text, x, y, width: right - x, height: end - y, startsRun };
      words.push(previous);
    }
  }
  return { words, width, height };
}
