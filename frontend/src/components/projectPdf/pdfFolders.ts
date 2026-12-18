import { api } from "../../lib/api";
import { sortProjectDocumentItems } from "../../lib/projectDocumentSort";
import type { ProjectFolderDocumentItem, SiteSummary } from "../../types/site";
import type { PdfDocument } from "./pdfWindow";

export type Path = PdfDocument["folderPath"];
export type Entry = { id: string; name: string; file?: ProjectFolderDocumentItem };

export async function readFolder(siteId: number, path: Path, signal: AbortSignal): Promise<Entry[]> {
  if (!path.length) {
    const roots = await api.projectFolders(siteId, signal);
    return roots.filter(folder => folder.is_active)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(folder => ({ id: folder.folder_key, name: `${folder.sort_order}. ${folder.name}` }));
  }
  const { items } = path.length === 1
    ? await api.projectFolderDocuments(siteId, path[0].id, signal)
    : await api.projectFolderItemChildren(siteId, path[0].id, path[path.length - 1].id, signal);
  return sortProjectDocumentItems(items, { key: "name", direction: "asc" })
    .map(item => ({ id: item.id, name: item.name, file: item.is_folder ? undefined : item }));
}

export function siteLabel(site: SiteSummary) {
  return [site.site_number, site.name].filter(Boolean).join(" · ");
}

export async function readActiveSites(signal: AbortSignal) {
  const sites = await api.siteSummaries({ signal });
  const order = new Intl.Collator("de", { numeric: true });
  return sites.filter(site => site.status === "active").sort((a, b) => order.compare(siteLabel(a), siteLabel(b)));
}

// The first level is the calendar's folder key. Only deeper levels have SharePoint item IDs.
export function browserDocument(userId: number, site: SiteSummary, path: Path, file: ProjectFolderDocumentItem): PdfDocument {
  return {
    userId, siteId: site.id, projectLabel: siteLabel(site), folderKey: path[0].id, folderPath: path,
    parentId: path.length > 1 ? path[path.length - 1].id : null,
    item: { id: file.id, name: file.name },
  };
}
