import { loadCompatiblePdfJs } from "../../lib/pdfJsCompatibility";

// Only needed when the browser cannot print a PDF directly. Render one page
// at a time and keep compressed images instead of a canvas per sheet.
export async function preparePrintPages(
  file: Blob, output: Document, objectUrl: (image: Blob) => string, signal: AbortSignal,
) {
  const pdfjs = await loadCompatiblePdfJs();
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data });
  const stop = () => { void task.destroy(); };
  signal.addEventListener("abort", stop, { once: true });
  const canvas = document.createElement("canvas");
  const style = output.createElement("style");
  style.textContent = `
    @page { margin: 0; }
    body { margin: 0; }
    img { display: block; width: 100%; height: 100vh; object-fit: contain; break-inside: avoid; }
    img + img { break-before: page; }
  `;
  output.head.append(style);
  try {
    const pdf = await task.promise;
    const formats = new Map<string, string>();
    for (let n = 1; n <= pdf.numPages; n++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const format = width + "pt " + height + "pt";
      let name = formats.get(format);
      if (!name) {
        name = "sheet" + formats.size;
        formats.set(format, name);
        style.append(`@page ${name} { size: ${format}; margin: 0; }`);
      }
      // 200 dpi on ordinary documents, bounded on large drawings.
      const scale = Math.min(200 / 72, Math.sqrt(16_000_000 / (width * height)), 8192 / Math.max(width, height));
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      await page.render({ canvas, viewport, intent: "print", annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve));
      if (!png) throw new Error("Der Druck konnte nicht vorbereitet werden.");
      page.cleanup();
      const image = output.createElement("img");
      image.style.page = name;
      image.src = objectUrl(png);
      output.body.append(image);
      await image.decode();
    }
  } finally {
    canvas.width = canvas.height = 0;
    signal.removeEventListener("abort", stop);
    if (!signal.aborted) await task.destroy();
  }
}
