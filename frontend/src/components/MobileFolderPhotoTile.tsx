import { Images } from "lucide-react";
import { useProjectFolderThumbnail } from "./useProjectFolderThumbnail";
import type { ProjectFolderDocumentItem } from "../types/site";

export function MobileFolderPhotoTile({ siteId, folderKey, item, isOpening, onOpen, className = "mobile-folder-photo-tile" }: {
  siteId: number;
  folderKey: string;
  item: ProjectFolderDocumentItem;
  isOpening: boolean;
  onOpen: () => void;
  className?: string;
}) {
  const { element, url, failed, onError } = useProjectFolderThumbnail(siteId, folderKey, item);

  return <button ref={element} type="button" className={className}
    onClick={onOpen} disabled={isOpening} aria-label={`Foto öffnen: ${item.name}`} title={item.name}>
    {url && !failed ? <img src={url} alt="" decoding="async" onError={onError} /> :
      <span className="mobile-folder-photo-placeholder"><Images size={26} aria-hidden="true" />
        <small>{failed ? "Vorschau nicht verfügbar" : "Vorschau lädt…"}</small></span>}
    {isOpening && <span className="mobile-folder-photo-loading">Öffnen…</span>}
  </button>;
}
