import type { PDFPageProxy } from "pdfjs-dist";
import type { Block } from "tesseract.js";
import type { LoadedPdf } from "./pdfAttachments";

export type OcrTarget = { pdf: LoadedPdf; sourcePage: number; rotation?: number };
export type OcrWord = { text: string; x: number; y: number; width: number; height: number; startsRun?: boolean };
export type OcrPage = { words: OcrWord[]; width: number; height: number; rasterRotation?: number };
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

// Native text may be partial or misaligned. Only reuse actual OCR results.
export function pagesForOcr(pages: OcrTarget[], layers: ReadonlyMap<string, OcrPage>) {
  return pages.filter(target => !layers.has(ocrKey(target)));
}

type Scanner = (page: PDFPageProxy, rotation?: number) => Promise<OcrPage>;

export async function scanOcrPages(
  pages: OcrTarget[], limit: number, signal: AbortSignal,
  open: (signal: AbortSignal) => Promise<Scanner>,
  result: (key: string, layer: OcrPage) => void,
) {
  // Only ready scanners request pages. A shared iterator serializes PDF.js
  // page loads so even a faster second worker always starts with page one.
  async function* inOrder() {
    for (const [index, { pdf, sourcePage }] of pages.entries()) {
      signal.throwIfAborted();
      const page = await pdf.document.getPage(sourcePage);
      signal.throwIfAborted();
      yield { index, page };
    }
  }

  const queue = inOrder();
  const ready = new Map<number, OcrPage>();
  let next = 0;
  async function consume() {
    signal.throwIfAborted();
    const scan = await open(signal);
    while (!signal.aborted) {
      const entry = await queue.next();
      if (entry.done) return;
      signal.throwIfAborted();
      const { index, page } = entry.value;
      const layer = await scan(page, pages[index].rotation);
      signal.throwIfAborted();
      // Keep results and progress in document order, including empty pages.
      ready.set(index, layer);
      while (ready.has(next)) {
        signal.throwIfAborted();
        result(ocrKey(pages[next]), ready.get(next)!);
        ready.delete(next++);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(pages.length, limit) }, consume));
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
