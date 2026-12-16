import type { Block } from "tesseract.js";
import type { LoadedPdf } from "./pdfAttachments";

export type OcrTarget = { pdf: LoadedPdf; sourcePage: number };
export type OcrWord = { text: string; x: number; y: number; width: number; height: number; startsRun?: boolean };
export type OcrPage = { words: OcrWord[]; width: number; height: number };
export type OcrAction = "page" | "missing" | "reset" | "cancel";
export type OcrProgress = { page: number; total: number };

export function ocrKey({ pdf, sourcePage }: OcrTarget) {
  // Undoing an append may put a different document at the same viewer page number.
  return pdf.document.loadingTask.docId + ":" + sourcePage;
}

// Yield one page at a time, starting where the user is reading. A manual scan
// can replace a broken text layer. Bulk scans leave all selectable pages alone.
export async function* pagesForOcr(
  pages: OcrTarget[], current: number, missingOnly: boolean,
  layers: ReadonlyMap<string, OcrPage>, signal: AbortSignal, progress: (value: OcrProgress) => void,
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
    if (missingOnly && layers.has(key)) continue;
    progress({ page: number, total: pages.length });
    const page = await target.pdf.document.getPage(target.sourcePage);
    signal.throwIfAborted();
    if (missingOnly) {
      const content = await page.getTextContent();
      signal.throwIfAborted();
      if (content.items.some(item => "str" in item && item.str.trim())) continue;
    }
    yield { page, key };
  }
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
