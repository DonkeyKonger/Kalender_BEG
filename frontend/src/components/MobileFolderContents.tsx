import { ProjectPdfIcon } from "./ProjectPdfIcon";
import { Fragment } from "react";
import {
  ArrowUpRight, CalendarDays, ChevronRight, ClipboardList, DraftingCompass, FileText,
  Folder, FolderOpen, Images, Ruler, type LucideIcon,
} from "lucide-react";
import { formatFileSize } from "../lib/formatters";
import { getProjectDocumentKind } from "../lib/projectFiles";
import type { ProjectFolderDocumentItem } from "../types/site";
import { useProjectFolderThumbnail } from "./useProjectFolderThumbnail";

const folderIcons: Record<string, LucideIcon> = {
  terminplan: CalendarDays,
  aufmass: Ruler,
  dokumentation: ClipboardList,
  zeichnungen: DraftingCompass,
  fotos: Images,
};

export function MobileFolderIcon({ folderKey }: { folderKey: string }) {
  const Icon = folderIcons[folderKey] ?? FolderOpen;
  return <span className="mobile-folder-icon" data-kind={folderKey}><Icon aria-hidden="true" size={21} /></span>;
}

const fileDate = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

function FileLabel({ item }: { item: ProjectFolderDocumentItem }) {
  const timestamp = Date.parse(item.last_modified_date_time || item.created_date_time || "");
  const date = Number.isFinite(timestamp) ? fileDate.format(timestamp) : null;
  const meta = [date, formatFileSize(item.size)].filter(Boolean).join(" · ");
  return (
    <span className="mobile-folder-file-label">
      <strong>{item.name.split("_").map((part, index) => (
        <Fragment key={index}>{index > 0 && <>_<wbr /></>}{part}</Fragment>
      ))}</strong>
      {meta && <small>{meta}</small>}
    </span>
  );
}

function FolderPreviewTile({ siteId, folderKey, item, kind, isOpening, onOpen }: {
  siteId: number;
  folderKey: string;
  item: ProjectFolderDocumentItem;
  kind: "image" | "pdf";
  isOpening: boolean;
  onOpen: () => void;
}) {
  const { element, url, failed, onError } = useProjectFolderThumbnail(siteId, folderKey, item);
  const Icon = kind === "image" ? Images : FileText;
  return (
    <button
      ref={element}
      className="mobile-folder-preview-tile"
      type="button"
      disabled={isOpening}
      aria-label={`${kind === "image" ? "Foto" : "PDF"} öffnen: ${item.name}`}
      onClick={onOpen}
    >
      <span className="mobile-folder-thumbnail" data-fit={folderKey === "fotos" && kind === "image" ? "cover" : "contain"}>
        {url && !failed ? <img alt="" src={url} decoding="async" onError={onError} /> : (
          <>
            <Icon size={28} aria-hidden="true" />
            <small>{failed ? "Vorschau nicht verfügbar" : "Vorschau lädt…"}</small>
          </>
        )}
      </span>
      {kind === "pdf" && <span className="mobile-pdf-tile-status">
        <ProjectPdfIcon siteId={siteId} folderKey={folderKey} item={item} size={18} />
      </span>}
      <FileLabel item={item} />
    </button>
  );
}

export function MobileFolderContents({ siteId, folderKey, items, openingItemId, onOpenFolder, onOpenDocument }: {
  siteId: number;
  folderKey: string;
  items: ProjectFolderDocumentItem[];
  openingItemId: string | null;
  onOpenFolder: (item: ProjectFolderDocumentItem) => void;
  onOpenDocument: (item: ProjectFolderDocumentItem) => void;
}) {
  const folders = items.filter(item => item.is_folder);
  const files = items.filter(item => !item.is_folder);
  const showPreviews = folderKey === "zeichnungen" || folderKey === "fotos";

  if (!items.length) {
    return <div className="mobile-folder-empty"><FolderOpen aria-hidden="true" size={21} />Noch keine Dateien in diesem Ordner.</div>;
  }

  return (
    <>
      {folders.length > 0 && (
        <section className="mobile-folder-group">
          <h2>Unterordner <small>{folders.length}</small></h2>
          <div className="mobile-folder-list">
            {folders.map(item => {
              const numbered = /^(\d+(?:\.\d+)*\.?)\s+(.+)$/.exec(item.name);
              return (
                <button className="mobile-folder-card" key={item.id} type="button" onClick={() => onOpenFolder(item)}>
                  <span className="mobile-folder-icon"><Folder aria-hidden="true" size={21} /></span>
                  {numbered && <span className="mobile-folder-number">{numbered[1]}</span>}
                  <strong>{numbered?.[2] ?? item.name}</strong>
                  <ChevronRight className="mobile-folder-chevron" aria-hidden="true" size={18} />
                </button>
              );
            })}
          </div>
        </section>
      )}
      {files.length > 0 && (
        <section className="mobile-folder-group">
          <h2>Dateien <small>{files.length}</small></h2>
          <div className={showPreviews ? "mobile-folder-preview-grid" : "mobile-folder-list"}>
            {files.map(item => {
              const kind = getProjectDocumentKind(item);
              const isOpening = item.id === openingItemId;
              if (showPreviews && (kind === "image" || kind === "pdf")) {
                return (
                  <FolderPreviewTile
                    key={item.id}
                    siteId={siteId}
                    folderKey={folderKey}
                    item={item}
                    kind={kind}
                    isOpening={isOpening}
                    onOpen={() => onOpenDocument(item)}
                  />
                );
              }
              const Icon = kind === "image" ? Images : FileText;
              return (
                <button className="mobile-folder-card mobile-folder-file" key={item.id} type="button"
                  disabled={isOpening} onClick={() => onOpenDocument(item)}>
                  <span className="mobile-folder-icon" data-kind={kind}>
                    <ProjectPdfIcon siteId={siteId} folderKey={folderKey} item={item} size={20}>
                      <Icon aria-hidden="true" size={20} />
                    </ProjectPdfIcon>
                  </span>
                  <FileLabel item={item} />
                  <ArrowUpRight className="mobile-folder-chevron" aria-hidden="true" size={17} />
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
