import { ApiError, authenticatedFetch } from "../../lib/api";
import type { ProjectFolderDocumentItem } from "../../types/site";
import type { Annotation } from "./annotations";
import type { PageEntry } from "./pageLayout";
import type { PdfAttachment } from "./pdfAttachments";

export type PdfSource = { data: Uint8Array; etag: string; annotations: Annotation[] };
export type Version = { id: string; modified: string | null; author: string | null; current: boolean };
type Saved = { etag: string; item: ProjectFolderDocumentItem };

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
export function decodeSource(bytes: Uint8Array): PdfSource {
  const separator = bytes.indexOf(10);
  if (separator <= 0 || separator === bytes.length - 1) throw new Error("Die PDF-Antwort ist unvollständig.");
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(0, separator)));
  if (!Array.isArray(meta.annotations) || typeof meta.etag !== "string") {
    throw new Error("Die PDF-Version konnte nicht bestimmt werden.");
  }
  return { data: bytes.subarray(separator + 1), etag: meta.etag, annotations: meta.annotations };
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
    async save(etag: string, annotations: Annotation[], flatten: boolean,
      additions?: { basePages: number; files: PdfAttachment[]; pageLayout?: PageEntry[] }): Promise<Saved> {
      const payload = { etag, annotations, flatten, page_layout: additions?.pageLayout };
      if (!additions?.files.length) return (await send(base, "PUT", undefined, payload)).json();

      const page_counts = [additions.basePages, ...additions.files.map(part => part.document.numPages)];
      const metadata = new Blob([JSON.stringify({ ...payload, page_counts })], { type: "application/json" });
      const body = new FormData();
      body.append("metadata", metadata, "metadata.json");
      for (const part of additions.files) body.append("files", part.file);
      return (await send(base + "/append", "PUT", undefined, body)).json();
    },
    async versions(signal: AbortSignal): Promise<Version[]> {
      return (await send(base + "/versions", "GET", signal)).json();
    },
    async restore(etag: string, id: string): Promise<Saved> {
      return (await send(versionPath(id) + "/restore", "POST", undefined, { etag })).json();
    },
  };
}
