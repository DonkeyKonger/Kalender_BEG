import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import type { PDFPageProxy } from "pdfjs-dist";
import { layoutWords, scanScale } from "./ocrLayout";

export async function openScanner(signal: AbortSignal) {
  // All three URLs are local build assets. Never send page data to a remote service.
  signal.throwIfAborted();
  const directory = import.meta.env.BASE_URL + import.meta.env.OCR_DIR;
  const worker = await new Promise<Worker>((resolve, reject) => {
    createWorker("deu", OEM.LSTM_ONLY, {
      langPath: directory, corePath: directory, workerPath: directory + "/worker.min.js",
      workerBlobURL: false, cacheMethod: "none", errorHandler: reject,
    }).then(resolve, reject);
  });
  const close = () => { void worker.terminate(); };
  if (signal.aborted) close();
  signal.throwIfAborted();
  signal.addEventListener("abort", close, { once: true });
  return async (page: PDFPageProxy, rotation = 0) => {
    const size = page.getViewport({ scale: 1 });
    const scale = scanScale(size.width, size.height);
    const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d", { alpha: false });
    if (!canvasContext) throw new Error("Keine Zeichenfläche für die Texterkennung.");
    const task = page.render({ canvas, canvasContext, viewport, background: "white" });
    // Terminating Tesseract does not settle an in-flight recognition promise.
    // Release the full-resolution canvas and the caller on cancellation as well.
    let rejectAbort: (reason: unknown) => void;
    const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
    const cancel = () => { task.cancel(); rejectAbort(signal.reason); };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.race([task.promise, aborted]);
      signal.throwIfAborted();
      await Promise.race([worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO, user_defined_dpi: String(Math.round(scale * 72)),
      }), aborted]);
      signal.throwIfAborted();
      const { data } = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: false }), aborted]);
      // Absolute rotation lets cached OCR follow the same sheet even after
      // the new order and rotation have been written into the PDF.
      return { ...layoutWords(data.blocks ?? [], viewport.width, viewport.height), rasterRotation: viewport.rotation };
    } finally {
      signal.removeEventListener("abort", cancel);
      canvas.width = canvas.height = 0;
    }
  };
}
