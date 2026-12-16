import type { OcrPage } from "../components/projectPdf/ocrLayout";

// Keep project text in the authenticated tab only. Never retain a PDF, canvas,
// worker or authentication token here. The budget counts words AND whitespace.
export function createProjectPdfOcrCache(maxBoxes = 200_000, maxDocuments = 24, ttlMs = 60 * 60_000) {
  type Entry = { pages: Map<number, OcrPage>; boxes: number; expires: number };
  const entries = new Map<string, Entry>();
  let boxes = 0;
  let owner: number | undefined;
  let generation = 0;

  function clear() {
    generation++;
    entries.clear();
    boxes = 0;
    owner = undefined;
  }

  function remove(key: string) {
    boxes -= entries.get(key)?.boxes ?? 0;
    entries.delete(key);
  }

  function open(userId: number, siteId: number, folderKey: string, itemId: string, etag: string) {
    if (owner !== userId) clear();
    owner = userId;
    const epoch = generation;
    const key = JSON.stringify([userId, siteId, folderKey, itemId, etag]);
    const active = () => generation === epoch && !!etag.trim();
    const now = Date.now();
    for (const [id, entry] of entries) if (entry.expires <= now) remove(id);
    const hit = active() && entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
    }

    return {
      read(): ReadonlyMap<number, OcrPage> | undefined {
        return active() ? entries.get(key)?.pages : undefined;
      },
      write(number: number, layer: OcrPage) {
        if (!active() || !layer.words.length || layer.words.length > maxBoxes) return;
        const entry = entries.get(key) ?? { pages: new Map<number, OcrPage>(), boxes: 0, expires: 0 };
        remove(key);
        entry.boxes += layer.words.length - (entry.pages.get(number)?.words.length ?? 0);
        entry.pages.delete(number);
        entry.pages.set(number, layer);
        entry.expires = Date.now() + ttlMs;
        while (entry.boxes > maxBoxes) {
          const first = entry.pages.keys().next().value!;
          entry.boxes -= entry.pages.get(first)!.words.length;
          entry.pages.delete(first);
        }
        entries.set(key, entry);
        boxes += entry.boxes;
        while (boxes > maxBoxes || entries.size > maxDocuments) remove(entries.keys().next().value!);
      },
      forget() {
        if (active()) remove(key);
      },
    };
  }

  return { open, clear };
}

export const projectPdfOcrCache = createProjectPdfOcrCache();
