import { useCallback, useEffect, useRef } from "react";
import type { PDFDocumentProxy, PDFWorker } from "pdfjs-dist";
import { loadCompatiblePdfJs } from "../../lib/pdfJsCompatibility";
import type { Editor } from "./editor";

type PdfJs = Awaited<ReturnType<typeof loadCompatiblePdfJs>>;
export type LoadedPdf = {
  document: PDFDocumentProxy;
  pdfjs: PdfJs;
  firstSize: { width: number; height: number };
};
export type PdfAttachment = LoadedPdf & { file: File };

export function checkAttachments(files: File[], pending: PdfAttachment[]) {
  if (!files.length || files.some(file => !/\.pdf$/i.test(file.name) || !file.size)) {
    throw new Error("Bitte nur PDF-Dateien mit Inhalt anhängen.");
  }
  checkAttachmentLimits(files, pending);
}

export function checkAttachmentLimits(files: { size: number | null }[], pending: PdfAttachment[]) {
  const all = [...pending.map(part => part.file), ...files];
  if (all.length > 20 || all.reduce((bytes, file) => bytes + (file.size ?? 0), 0) > 100 * 1024 * 1024) {
    throw new Error("Pro Speichervorgang sind bis zu 20 PDFs mit zusammen höchstens 100 MiB möglich.");
  }
}

async function openFile(file: File, pdfjs: PdfJs, worker: PDFWorker): Promise<PdfAttachment> {
  const data = new Uint8Array(await file.arrayBuffer());
  if (!new TextDecoder().decode(data.subarray(0, 1024)).includes("%PDF-")) {
    throw new Error("„" + file.name + "“ ist keine gültige PDF-Datei.");
  }
  const task = pdfjs.getDocument({ data, worker });
  const embedded = new Error("„" + file.name + "“ enthält eingebettete Dateien. Bitte diese PDF zuerst öffnen und die andere PDF anhängen.");
  const encrypted = new Error("„" + file.name + "“ ist verschlüsselt und kann nicht angehängt werden.");
  try {
    const document = await task.promise;
    const { info, metadata } = await document.getMetadata();
    if ("EncryptFilterName" in info && info.EncryptFilterName) throw encrypted;
    const files = await document.getAttachments();
    if ((files && Object.keys(files).length) || metadata?.get("fx:documentfilename") ||
        metadata?.get("zf:documentfilename")) throw embedded;
    const first = await document.getPage(1);
    const { width, height } = first.getViewport({ scale: 1 });
    return { file, document, pdfjs, firstSize: { width, height } };
  } catch (error) {
    void task.destroy();
    if (error === embedded) throw embedded;
    if (error === encrypted || (error instanceof Error && error.name === "PasswordException")) throw encrypted;
    throw new Error("„" + file.name + "“ konnte nicht als PDF gelesen werden.");
  }
}

// All attachments share one worker. Keep the original File objects for the
// multipart save and let PDF.js transfer only the preview buffers.
export function usePdfAttachments({ attachments, redo }: Editor) {
  const worker = useRef<PDFWorker | null>(null);
  const retained = useRef(new Set<PdfAttachment>());

  useEffect(() => {
    // Pages are only appended, so all undo states are prefixes of the current list.
    const keep = new Set([...attachments, ...redo.flatMap(state => state.attachments)]);
    for (const part of retained.current) {
      if (!keep.has(part)) void part.document.loadingTask.destroy();
    }
    retained.current = keep;
  }, [attachments, redo]);

  useEffect(() => () => {
    const current = worker.current;
    worker.current = null;
    const tasks = [...retained.current].map(part => part.document.loadingTask.destroy());
    void Promise.allSettled(tasks).then(() => current?.destroy());
  }, []);

  return useCallback(async (files: File[], signal?: AbortSignal) => {
    const pdfjs = await loadCompatiblePdfJs();
    signal?.throwIfAborted();
    const current = worker.current ??= new pdfjs.PDFWorker();
    const added: PdfAttachment[] = [];
    try {
      for (const file of files) {
        added.push(await openFile(file, pdfjs, current));
        signal?.throwIfAborted();
      }
      return added;
    } catch (error) {
      for (const part of added) void part.document.loadingTask.destroy();
      throw error;
    }
  }, []);
}
