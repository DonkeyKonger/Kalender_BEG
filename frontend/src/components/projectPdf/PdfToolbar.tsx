import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowUpRight, Bold, Check, ChevronDown, Circle, Eraser, ExternalLink, FileText, Hand,
  FolderOpen, Highlighter, History, Italic, LoaderCircle, MessageSquare, Minus, MousePointer2,
  PaintBucket, PanelLeft, Pencil, Printer, Redo2, Ruler, Save, ScanText, Slash, Square, Type, Underline, Undo2, X,
} from "lucide-react";
import { inks, markers, type Preferences, type Tool } from "./annotations";
import type { PdfZoom } from "./zoom";
import { parsePlanScale, planScales, scaleLabel } from "./measurement";
import type { OcrProgress } from "./ocrLayout";

type Props = {
  fileName: string; dirty: boolean; busy: boolean; ready: boolean;
  canUndo: boolean; canRedo: boolean; versionsOpen: boolean; preview: boolean;
  onClose: () => void; onSave: (flatten: boolean) => void; onVersions: () => void;
  printing: boolean; onPrint: () => void;
  openingWindow: boolean; onDetach?: () => void;
  onUndo: () => void; onRedo: () => void;
  thumbnails: boolean; onThumbnails: () => void;
  filesOpen: boolean; onFiles: () => void;
  scale: number; zoom: PdfZoom; onZoom: (zoom: PdfZoom) => void;
  measureRatio: number | null; selectedRatio?: number; onMeasure: (ratio: number) => void;
  ocrProgress: OcrProgress | null; hasOcr: boolean; onOcr: () => void; onCancelOcr: () => void;
  tool: Tool; mode: Tool; onTool: (tool: Tool) => void;
  prefs: Preferences; onStyle: (change: Partial<Preferences>) => void;
};

const shapes = [
  ["pen", "Freihand", Pencil], ["line", "Gerade Linie", Minus], ["arrow", "Pfeil", ArrowUpRight],
  ["rectangle", "Rechteck", Square], ["ellipse", "Kreis", Circle], ["callout", "Sprechblase mit Pfeil", MessageSquare],
] as const;
const paper = [["Transparent", null], ["Weiß", "#ffffff"], ...markers] as const;
const colors = [["Schwarz", "#000000"], ["Weiß", "#ffffff"], ...inks, ...markers.slice(0, 4)] as const;

function Popover({ name, label, title, content, active, disabled, children, align = "left" }: {
  name: string; label: string; title?: string; content: ReactNode; active?: boolean; disabled?: boolean;
  children: ReactNode; align?: "left" | "right";
}) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return <div ref={box} className={"pp-popup pp-" + name}>
    <button type="button" aria-expanded={open} aria-label={label} title={title ?? label} disabled={disabled}
      className={active ? "pp-active" : ""} onClick={() => setOpen(!open)}>{content}<ChevronDown size={14} /></button>
    {open && !disabled && <div className={"pp-menu pp-" + align} onClick={e => {
      if ((e.target as Element).closest("button")) setOpen(false);
    }}>{children}</div>}
  </div>;
}

function ScalePicker({ ratio, onChoose }: { ratio: number | null; onChoose: (ratio: number) => void }) {
  const [custom, setCustom] = useState("");
  const apply = useRef<HTMLButtonElement>(null);
  const value = parsePlanScale(custom);
  const invalid = !!custom && value === null;
  return <div className="pp-plan-scales">
    <strong>Maßstab festlegen</strong>
    <div className="pp-scale-choices">
      {planScales.map(n => <button key={n} type="button" aria-pressed={ratio === n}
        onClick={() => onChoose(n)}>{scaleLabel(n)}</button>)}
    </div>
    <label htmlFor="pp-custom-scale">Eigener Maßstab</label>
    <div className="pp-scale-entry">
      <span>1 :</span>
      <input id="pp-custom-scale" type="text" inputMode="decimal" placeholder="z. B. 125"
        value={custom} aria-invalid={invalid} onChange={event => setCustom(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            apply.current?.click();
          }
        }} />
      <button ref={apply} type="button" disabled={value === null}
        onClick={() => { if (value !== null) onChoose(value); }}>Übernehmen</button>
    </div>
    {invalid ? <small role="alert">Bitte eine Zahl zwischen 0,001 und 1000000 eingeben.</small>
      : <small>{ratio ? "Der neue Maßstab gilt für weitere Messungen." : "Wähle den Maßstab des Plans vor der ersten Messung."}</small>}
  </div>;
}

function ColorPicker({ value, background, onStyle }: {
  value: string | null; background?: boolean; onStyle: Props["onStyle"];
}) {
  const label = background ? "Hintergrund" : "Farbe";
  return <Popover name="picker" label={label} align="right" content={<>
    {background && <PaintBucket size={16} />}
    <span className="pp-dot" style={{ backgroundColor: value ?? "white" }}>{!value && <Slash size={13} />}</span>
    {background && <span className="pp-caption">Hintergrund</span>}
  </>}>
    <div className="pp-palette">
      {(background ? paper : colors).map(([name, color]) => <button key={name} type="button"
        title={name} aria-label={label + " " + name} aria-pressed={value === color}
        onClick={() => onStyle(background ? { background: color } : { color: color! })}>
        <span className="pp-dot" style={{ backgroundColor: color ?? "white" }}>{!color && <Slash size={13} />}</span>
      </button>)}
    </div>
  </Popover>;
}

export function PdfToolbar(p: Props) {
  const { prefs, mode, tool, onStyle } = p;
  const shape = shapes.find(([key]) => key === tool);
  const ShapeIcon = shape?.[2] ?? Pencil;
  const text = mode === "text" || mode === "callout";
  const measureButton = <><Ruler /><span className="pp-caption">Messen</span></>;
  const toggleTool = (key: Tool) => p.onTool(tool === key ? "select" : key);
  const selectTool = (key: Tool, name: string, icon: ReactNode, caption = false) => (
    <button type="button" title={name} aria-label={name} aria-pressed={tool === key}
      onClick={() => toggleTool(key)}>{icon}{caption && <span className="pp-caption">{name}</span>}</button>
  );
  return <>
    <header className="pp-title">
      {p.onDetach && <>
        <button type="button" disabled={p.busy} onClick={p.onClose} aria-label="Zurück zu Projektdateien"><ArrowLeft />Projektdateien</button>
        <i />
      </>}
      <FileText className="pp-file" /><strong title={p.fileName}>{p.fileName}</strong>
      {p.dirty && <span className="pp-edited" title="Ungespeicherte Änderungen">Bearbeitet</span>}
      <div className="pp-spacer" />
      <button type="button" title="Rückgängig" aria-label="Rückgängig" disabled={!p.canUndo} onClick={p.onUndo}><Undo2 /></button>
      <button type="button" title="Wiederholen" aria-label="Wiederholen" disabled={!p.canRedo} onClick={p.onRedo}><Redo2 /></button>
      <i />
      <button type="button" disabled={!p.ready || p.busy} aria-pressed={p.versionsOpen} onClick={p.onVersions}><History />Verlauf</button>
      <button type="button" title="Drucken" aria-label="Drucken" disabled={!p.ready || p.busy} onClick={p.onPrint}>
        {p.printing ? <LoaderCircle className="pp-spin" /> : <Printer />}<span className="pp-caption">Drucken</span>
      </button>
      <div className="pp-save">
        <button type="button" disabled={!p.ready || !p.dirty || p.busy || p.preview} onClick={() => p.onSave(false)}>
          {p.busy && !p.printing && !p.openingWindow ? <LoaderCircle className="pp-spin" /> : <Save />}Speichern
        </button>
        <Popover name="save-menu" label="Speicheroptionen" content={null} align="right" disabled={!p.ready || p.busy || p.preview}>
          <button type="button" disabled={!p.dirty} onClick={() => p.onSave(false)}>
            <Save /><span>Speichern<small>Original aktualisieren · Anmerkungen bleiben bearbeitbar</small></span>
          </button>
          <button type="button" onClick={() => p.onSave(true)}>
            <FileText /><span>Als unveränderliche PDF speichern<small>Kopie im selben Ordner · Anmerkungen fest einbetten</small></span>
          </button>
        </Popover>
      </div>
      {p.onDetach && <button type="button" aria-label="In eigenem Fenster öffnen"
        title={p.ocrProgress ? "Nach der Texterkennung in eigenem Fenster öffnen" : "In eigenem Fenster öffnen"}
        disabled={!p.ready || p.busy || !!p.ocrProgress} onClick={p.onDetach}>
        {p.openingWindow ? <LoaderCircle className="pp-spin" /> : <ExternalLink />}
      </button>}
      <button type="button" title="Schließen" aria-label="PDF schließen" disabled={p.busy} onClick={p.onClose}><X /></button>
    </header>
    <div className="pp-tools">
      <button type="button" title="Dateibrowser" aria-label="Dateibrowser" aria-expanded={p.filesOpen}
        aria-controls={p.filesOpen ? "pp-files" : undefined} onClick={p.onFiles}><FolderOpen /></button>
      <button type="button" title="Seitenübersicht" aria-label="Seitenübersicht" aria-pressed={!p.filesOpen && p.thumbnails} onClick={p.onThumbnails}><PanelLeft /></button>
      <i />
      <Popover name="zoom" label="Zoom" title="Zoom (Strg oder ⌘ mit +, − oder 0)" content={Math.round(p.scale * 100) + " %"}>
        <button type="button" aria-pressed={p.zoom === "width"} onClick={() => p.onZoom("width")}>Seitenbreite</button>
        <button type="button" aria-pressed={p.zoom === "fit"} onClick={() => p.onZoom("fit")}>Ganze Seite</button>
        {[50, 75, 100, 125, 150, 200, 300, 400].map(v => <button type="button" key={v}
          aria-pressed={p.zoom === v / 100} onClick={() => p.onZoom(v / 100)}>{v} %</button>)}
      </Popover>
      <i />
      {selectTool("select", "Auswählen", <MousePointer2 />)}
      {selectTool("hand", "Verschieben", <Hand />)}
      {!p.preview && <>
        <i />
        {selectTool("highlight", "Markieren", <Highlighter />, true)}
        {selectTool("text", "Text", <Type />, true)}
        <div className="pp-drawing">
          {shape && selectTool(shape[0], tool === "callout" ? "Sprechblase" : shape[1], <ShapeIcon />, true)}
          <Popover name="draw" label="Zeichnen" active={!!shape}
            content={!shape && <><ShapeIcon /><span className="pp-caption">Zeichnen</span></>}>
            {shapes.map(([key, name, Icon]) => <button key={key} type="button" onClick={() => toggleTool(key)}>
              <Icon />{name}{tool === key && <Check />}</button>)}
          </Popover>
        </div>
        {p.measureRatio !== null && selectTool("measure", "Messen", <Ruler />, true)}
        {(p.measureRatio === null || tool === "measure") &&
          <Popover name="measure" label={p.measureRatio === null ? "Messen" : "Maßstab ändern"} disabled={!p.ready}
            content={p.measureRatio === null ? measureButton : scaleLabel(p.measureRatio)}>
            <ScalePicker ratio={p.measureRatio} onChoose={p.onMeasure} />
          </Popover>}
        {selectTool("erase", "Anmerkung entfernen", <Eraser />)}
        <i />
        {p.ocrProgress ?
          <button type="button" onClick={p.onCancelOcr} title="Texterkennung abbrechen" aria-label="Texterkennung abbrechen">
            <LoaderCircle className="pp-spin" /><span role="status">{p.ocrProgress.total === 1
              ? "Text wird erkannt" : `${p.ocrProgress.completed} / ${p.ocrProgress.total} Seiten`}</span><X />
          </button> :
          <button type="button" onClick={p.onOcr} disabled={!p.ready} className={p.hasOcr ? "pp-active" : ""}
            title="Text im gesamten Dokument erkennen" aria-label="Text erkennen">
            <ScanText /><span className="pp-caption">Text erkennen</span>
          </button>}
        <div className="pp-spacer" />
        <div className="pp-options">
          {tool === "measure" && !p.selectedRatio && <span className="pp-measure-hint">Strecke ziehen · ⇧ für waagerecht oder senkrecht</span>}
          {p.selectedRatio && <span className="pp-measure-hint">Maßstab {scaleLabel(p.selectedRatio)} · Zahl oder Endpunkte ziehen</span>}
          {mode === "highlight" && markers.map(([name, color]) =>
            <button type="button" key={name} title={name} aria-label={"Markierfarbe " + name} aria-pressed={prefs.marker === color}
              onClick={() => onStyle({ marker: color })}><span className="pp-dot" style={{ backgroundColor: color }} /></button>)}
          {text && <>
            <select aria-label="Schriftgröße" value={prefs.fontSize} onChange={event => onStyle({ fontSize: Number(event.target.value) })}>
              {[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72].map(v => <option key={v} value={v}>{v} pt</option>)}
            </select>
            <button type="button" aria-label="Fett" title="Fett" aria-pressed={prefs.bold} onClick={() => onStyle({ bold: !prefs.bold })}><Bold /></button>
            <button type="button" aria-label="Kursiv" title="Kursiv" aria-pressed={prefs.italic} onClick={() => onStyle({ italic: !prefs.italic })}><Italic /></button>
            <button type="button" aria-label="Unterstreichen" title="Unterstreichen" aria-pressed={prefs.underline} onClick={() => onStyle({ underline: !prefs.underline })}><Underline /></button>
            <ColorPicker value={prefs.color} onStyle={onStyle} />
            <ColorPicker value={prefs.background} background onStyle={onStyle} />
          </>}
          {shapes.some(([key]) => key === mode) && !text && <>
            <select aria-label="Strichstärke" value={prefs.strokeWidth} onChange={event => onStyle({ strokeWidth: Number(event.target.value) })}>
              {[1, 2, 3, 4, 6, 8].map(v => <option key={v} value={v}>{v} pt</option>)}
            </select>
            <ColorPicker value={prefs.color} onStyle={onStyle} />
          </>}
        </div>
      </>}
    </div>
  </>;
}
