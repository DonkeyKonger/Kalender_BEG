import { ProjectPdfIcon } from "../ProjectPdfIcon";
import { useEffect, useState } from "react";
import { ArrowLeft, Building2, Check, ChevronDown, ChevronRight, CopyPlus, Download, File, FileText, Folder, LoaderCircle, RefreshCw, Search, X } from "lucide-react";
import { api } from "../../lib/api";
import { formatProjectDocumentUploaded, formatProjectFileSize, getProjectDocumentKind, triggerBrowserDownload } from "../../lib/projectFiles";
import type { ProjectFolderDocumentItem, SiteSummary } from "../../types/site";
import { browserDocument, readActiveSites, readFolder, siteLabel, type Entry, type Path, type PdfCopy } from "./pdfFolders";
import type { PdfDocument } from "./pdfWindow";
import "./PdfFileBrowser.css";

type Props = {
  active: PdfDocument;
  busy: boolean;
  onOpen: (document: PdfDocument) => void;
  onAppend?: (source: PdfCopy) => void;
  onClose: () => void;
};

function FileLabel({ file, current = false }: { file: ProjectFolderDocumentItem; current?: boolean }) {
  const uploaded = formatProjectDocumentUploaded(file);
  const details = [formatProjectFileSize(file.size), current && "Geöffnet"].filter(Boolean).join(" · ");
  const uploadLabel = uploaded ? `Hochgeladen am ${uploaded}` : undefined;
  return <span>
    {file.name}
    {(uploaded || details) && <small>
      {uploaded && <time dateTime={file.created_date_time ?? undefined} title={uploadLabel} aria-label={uploadLabel}>
        {uploaded}
      </time>}
      {uploaded && details && " · "}{details}
    </small>}
  </span>;
}

export function PdfFileBrowser({ active, busy, onOpen, onAppend, onClose }: Props) {
  const [sites, setSites] = useState<SiteSummary[]>();
  const [siteId, setSiteId] = useState(active.siteId);
  const [path, setPath] = useState<Path>(active.folderPath);
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<Entry[]>();
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");
  const site = sites?.find(candidate => candidate.id === siteId);
  const showSites = choosing || !site;

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    if (!sites) {
      readActiveSites(signal).then(result => {
        if (!signal.aborted) setSites(result);
      }).catch(() => { if (!signal.aborted) setError("Baustellen konnten nicht geladen werden."); });
    } else if (!showSites) {
      readFolder(siteId, path, signal).then(result => {
        if (!signal.aborted) setEntries(result);
      }).catch(reason => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Ordner konnte nicht geladen werden.");
      });
    }
    return () => request.abort();
  }, [sites, showSites, siteId, path, refresh]);

  function navigate(next: Path, id = siteId, choose = false) {
    setSiteId(id);
    setChoosing(choose);
    setPath(next);
    setEntries(undefined);
    setError("");
    setQuery("");
  }

  function reload() {
    setError("");
    setEntries(undefined);
    if (showSites) setSites(undefined);
    setRefresh(n => n + 1);
  }

  async function download(file: ProjectFolderDocumentItem) {
    setDownloading(file.id);
    setError("");
    try {
      const blob = await api.downloadProjectFolderDocument(siteId, path[0].id, file.id);
      triggerBrowserDownload(blob, file.name);
    } catch {
      setError("Datei konnte nicht heruntergeladen werden.");
    } finally {
      setDownloading("");
    }
  }

  const search = query.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(search);
  const results = showSites ? sites?.filter(s => matches([siteLabel(s), s.city, s.location, s.customer].join(" "))) : undefined;
  const rows = search ? entries?.filter(row => matches(row.name)) : entries;
  const placeholder = showSites ? "Baustelle oder Nummer suchen" : "Ordner und Dateien filtern";
  const count = results?.length ?? rows?.length;
  return <aside id="pp-files" className="pp-files" aria-label="Dateibrowser" inert={busy}
    onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation(); }}
    onMouseUp={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}>
    <header>
      <strong>Dateibrowser</strong>
      <button type="button" aria-label="Aktualisieren" title="Aktualisieren" onClick={reload}><RefreshCw /></button>
      <button type="button" aria-label="Dateibrowser schließen" title="Schließen" onClick={onClose}><X /></button>
    </header>
    {showSites ? <div className="pp-files-sites">
      {site && <button type="button" aria-label="Zurück zum Ordner" onClick={() => navigate(path)}><ArrowLeft /></button>}
      <strong>Aktive Baustellen</strong><span>{results?.length}</span>
    </div> : <>
      <button className="pp-files-site" type="button" aria-label="Baustelle wechseln" title={siteLabel(site)}
        onClick={() => navigate(path, siteId, true)}>
        <Building2 /><strong>{siteLabel(site)}</strong><ChevronDown />
      </button>
      <nav aria-label="Ordnerpfad">
        {[{ id: "", name: "Ordner" }, ...path].map(({ id, name }, index) =>
          <span key={id}>{index > 0 && <ChevronRight />}
            <button type="button" title={name} disabled={index === path.length}
              onClick={() => navigate(path.slice(0, index))}>{name}</button>
          </span>)}
      </nav>
    </>}
    <label className="pp-files-search">
      <Search /><input value={query} aria-label={placeholder} placeholder={placeholder}
        onChange={event => setQuery(event.target.value)} />
      {query && <button type="button" aria-label="Suche löschen" onClick={() => setQuery("")}><X /></button>}
    </label>
    <div className="pp-files-list" key={JSON.stringify([showSites, siteId, path, search])}>
      {error ? <div role="alert">{error}<button type="button" onClick={reload}>Erneut versuchen</button></div>
        : count === undefined ? <div role="status"><LoaderCircle className="pp-spin" /> Wird geladen …</div>
        : !count && <div role="status">{search ? "Keine Treffer" : showSites ? "Keine aktiven Baustellen" : "Dieser Ordner ist leer."}</div>}
      {results?.map(s => <button key={s.id} type="button" onClick={() => navigate(s.id === siteId ? path : [], s.id)}>
        <Building2 /><span>{siteLabel(s)}</span>{s.id === siteId ? <Check /> : <ChevronRight />}
      </button>)}
      {rows?.map(({ id, name, file }) => {
        if (!file) return <button key={id} type="button" title={name} onClick={() => navigate([...path, { id, name }])}>
          <Folder /><span>{name}</span><ChevronRight />
        </button>;
        const pdf = getProjectDocumentKind(file) === "pdf" || /\.pdf$/i.test(name);
        if (!pdf) return <button key={id} type="button" title={name + " herunterladen"}
          disabled={!!downloading} onClick={() => void download(file)}>
          <File /><FileLabel file={file} />
          {downloading === id ? <LoaderCircle className="pp-spin" /> : <Download />}
        </button>;
        const folderKey = path[0].id;
        const current = siteId === active.siteId && folderKey === active.folderKey && id === active.item.id;
        return <div key={id} className="pp-files-pdf">
          <button type="button" title={name} aria-current={current ? "true" : undefined} onClick={() => {
            if (current) return onClose();
            if (site) onOpen(browserDocument(active.userId, site, path, file));
          }}>
            <ProjectPdfIcon siteId={siteId} folderKey={folderKey} item={file}><FileText /></ProjectPdfIcon>
            <FileLabel file={file} current={current} />
            {current && <Check />}
          </button>
          <button type="button" className="pp-files-append" disabled={!onAppend}
            title="Gespeicherte PDF als Kopie anhängen" aria-label={`„${name}“ als Kopie anhängen`}
            onClick={() => onAppend?.({ siteId, folderKey, file })}>
            <CopyPlus />
          </button>
        </div>;
      })}
    </div>
  </aside>;
}
