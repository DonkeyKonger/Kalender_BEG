import { useEffect, useRef, useState } from "react";
import { pagesForOcr, type OcrAction, type OcrPage, type OcrProgress, type OcrTarget } from "./ocrLayout";
import type { openScanner } from "./pdfOcrEngine";

export function usePdfOcr(notify: (message: string) => void, reportError: (message: string) => void) {
  const [layers, setLayers] = useState(new Map<string, OcrPage>());
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => { job.current?.abort(); }, []);

  function stop() {
    job.current?.abort();
    job.current = null;
    setProgress(null);
  }

  function reset() {
    stop();
    setLayers(new Map());
  }

  async function run(action: OcrAction, pages: OcrTarget[], current: number) {
    if (action === "cancel") return stop();
    if (action === "reset") return reset();
    if (!pages.length || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    const { signal } = controller;
    let scanned = 0, empty = 0;
    let recognize: Awaited<ReturnType<typeof openScanner>> | undefined;
    try {
      for await (const { page, key } of pagesForOcr(pages, current, action === "missing", layers, signal, setProgress)) {
        signal.throwIfAborted();
        recognize ??= await (await import("./pdfOcrEngine")).openScanner(signal);
        signal.throwIfAborted();
        const layer = await recognize(page);
        signal.throwIfAborted();
        if (!layer.words.length) { empty++; continue; }
        setLayers(existing => new Map(existing).set(key, layer));
        scanned++;
      }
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

  return { layers, progress, run, reset };
}
