import { useEffect, useRef, useState } from "react";
import { projectPdfOcrCache } from "../../lib/projectPdfOcrCache";
import {
  ocrConcurrency, ocrKey, pagesForOcr, scanOcrPages,
  type OcrAction, type OcrPage, type OcrProgress, type OcrTarget,
} from "./ocrLayout";

type DocumentScope = { userId: number; siteId: number; folderKey: string; itemId: string };

export function usePdfOcr(
  scope: DocumentScope, notify: (message: string) => void, reportError: (message: string) => void,
) {
  const [layers, setLayers] = useState(new Map<string, OcrPage>());
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const job = useRef<AbortController | null>(null);
  const stored = useRef<{
    cache: ReturnType<typeof projectPdfOcrCache.open>;
    pageNumbers: Map<string, number>;
    layers: Map<string, OcrPage>;
  } | null>(null);
  useEffect(() => () => {
    job.current?.abort();
    stored.current = null;
  }, []);

  function stop() {
    job.current?.abort();
    job.current = null;
    setProgress(null);
  }

  function reset() {
    stop();
    stored.current = null;
    setLayers(new Map());
  }

  // Bind only after an authorized read or a confirmed, non-flattening save.
  // Unsaved attachments use PDF.js identities until their page order is stored.
  function bind(etag: string, pages: OcrTarget[], saved = false) {
    if (!pages.length || (!saved && stored.current)) return;
    if (saved && !stored.current) return;
    const cache = projectPdfOcrCache.open(scope.userId, scope.siteId, scope.folderKey, scope.itemId, etag);
    const pageNumbers = new Map(pages.map((target, i) => [ocrKey(target), i + 1]));
    const current = new Map<string, OcrPage>();
    if (saved) {
      // The server separates editable annotations from the unchanged page content.
      // Carry over just the committed pages, including any newly appended files.
      for (const [key, number] of pageNumbers) {
        const layer = stored.current?.layers.get(key);
        if (layer) {
          current.set(key, layer);
          cache.write(number, layer);
        }
      }
    } else {
      for (const [number, layer] of cache.read() ?? []) {
        const target = pages[number - 1];
        if (target) current.set(ocrKey(target), layer);
      }
    }
    stored.current = { cache, pageNumbers, layers: current };
    setLayers(current);
  }

  async function run(action: OcrAction, pages: OcrTarget[], current: number) {
    if (action === "cancel") return stop();
    if (action === "reset") {
      stop();
      stored.current?.cache.forget();
      const cleared = new Map<string, OcrPage>();
      if (stored.current) stored.current.layers = cleared;
      setLayers(cleared);
      return;
    }
    if (!pages.length || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    const bulk = action === "missing";
    const total = bulk ? pages.length : 1;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const limit = Math.min(total, ocrConcurrency(navigator.hardwareConcurrency, memory));
    let scanned = 0, empty = 0, completed = 0;
    const advance = () => setProgress({ completed: ++completed, total });
    setProgress({ completed, total });
    try {
      const candidates = pagesForOcr(pages, current, bulk, layers, signal, advance);
      await scanOcrPages(candidates, limit, signal,
        async token => (await import("./pdfOcrEngine")).openScanner(token),
        (key, layer) => {
          advance();
          if (!layer.words.length) { empty++; return; }
          const version = stored.current;
          if (!version) return;
          const number = version.pageNumbers.get(key);
          if (number) version.cache.write(number, layer);
          version.layers = new Map(version.layers).set(key, layer);
          setLayers(version.layers);
          scanned++;
        });
      if (!signal.aborted) {
        if (scanned) {
          const summary = scanned === 1 ? "Text auf einer Seite erkannt." : "Text auf " + scanned + " Seiten erkannt.";
          notify(summary + (empty ? ` Seiten ohne erkannten Text: ${empty}.` : ""));
        } else notify(empty ? "Kein Text erkannt. Die Ansicht bleibt unverändert." : "Alle Seiten enthalten bereits Text.");
      }
    } catch {
      if (!signal.aborted) reportError("Texterkennung fehlgeschlagen. Bitte die Seite erneut scannen.");
    } finally {
      if (job.current === controller) stop();
    }
  }

  return { layers, progress, run, reset, bind };
}
