import { ApiError, authenticatedFetch } from "../../lib/api";
import type { ProjectFolderDocumentItem } from "../../types/site";
import type { Annotation } from "./annotations";
import type { PageEntry } from "./pageLayout";
import type { PdfAttachment } from "./pdfAttachments";

export type PdfSource = { isEinvoice?: boolean | null; data: Uint8Array<ArrayBuffer>; etag: string; annotations: Annotation[] };
export type Version = { id: string; modified: string | null; author: string | null; current: boolean };
type Saved = { etag: string; item: ProjectFolderDocumentItem };
type PageChanges = { basePages: number; files: PdfAttachment[]; pageLayout?: PageEntry[]; deletedPages?: number[] };

function pdfForm(payload: object, changes?: PageChanges) {
  const page_counts = changes?.files.length
    ? [changes.basePages, ...changes.files.map(part => part.document.numPages)]
    : undefined;
  const metadata = new Blob([JSON.stringify({ ...payload, page_counts })], { type: "application/json" });
  const body = new FormData();
  body.append("metadata", metadata, "metadata.json");
  for (const part of changes?.files ?? []) body.append("files", part.file);
  return body;
}

async function send(path: string, method: "GET" | "POST" | "PUT", signal?: AbortSignal, payload?: object) {
  const response = await authenticatedFetch(path, {
    method, signal, cache: "no-store",
    ...(payload instanceof FormData ? { body: payload }
      : payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.detail ?? "Die PDF-Anfrage ist fehlgeschlagen.");
  }
  return response;
}

// The one-line metadata prefix keeps the file binary and avoids a second storage request or base64.
export function decodeSource(bytes: Uint8Array<ArrayBuffer>): PdfSource {
  const separator = bytes.indexOf(10);
  if (separator <= 0 || separator === bytes.length - 1) throw new Error("Die PDF-Antwort ist unvollständig.");
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(0, separator)));
  if (!Array.isArray(meta.annotations) || typeof meta.etag !== "string") {
    throw new Error("Die PDF-Version konnte nicht bestimmt werden.");
  }
  return {
    data: bytes.subarray(separator + 1), etag: meta.etag, annotations: meta.annotations,
    isEinvoice: meta.is_einvoice === null ? null : meta.is_einvoice === true,
  };
}

export function projectPdfApi(siteId: number, folderKey: string, itemId: string) {
  const base = "/sites/" + siteId + "/documents/folders/" + encodeURIComponent(folderKey) +
    "/items/" + encodeURIComponent(itemId) + "/pdf";
  const versionPath = (id: string) => base + "/versions/" + encodeURIComponent(id);
  return {
    async read(signal: AbortSignal, version?: string) {
      const response = await send(version ? versionPath(version) : base, "GET", signal);
      return decodeSource(new Uint8Array(await response.arrayBuffer()));
    },
    async save(etag: string, annotations: Annotation[], flatten: boolean, additions?: PageChanges): Promise<Saved> {
      const payload = { etag, annotations, flatten, page_layout: additions?.pageLayout, deleted_pages: additions?.deletedPages };
      if (!additions?.files.length) return (await send(base, "PUT", undefined, payload)).json();
      return (await send(base + "/append", "PUT", undefined, pdfForm(payload, additions))).json();
    },
    async printFile(etag: string, annotations: Annotation[], signal: AbortSignal, changes?: PageChanges, version?: string) {
      const path = base + "/print" + (version ? "?version_id=" + encodeURIComponent(version) : "");
      const payload = { etag, annotations, flatten: false, page_layout: changes?.pageLayout, deleted_pages: changes?.deletedPages };
      const response = await send(path, "POST", signal, pdfForm(payload, changes));
      const file = await response.blob();
      if (!file.size || file.type.split(";")[0] !== "application/pdf") {
        throw new Error("Die Druckfassung ist keine gültige PDF.");
      }
      return file;
    },
    async versions(signal: AbortSignal): Promise<Version[]> {
      return (await send(base + "/versions", "GET", signal)).json();
    },
    async restore(etag: string, id: string): Promise<Saved> {
      return (await send(versionPath(id) + "/restore", "POST", undefined, { etag })).json();
    },
  };
}
