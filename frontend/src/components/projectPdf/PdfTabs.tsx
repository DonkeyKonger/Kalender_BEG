import { InvoiceShield } from "../ProjectPdfIcon";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { FileText, Plus, X } from "lucide-react";
import { documentKey, tabChanged, tabLocation, type PdfWindowState } from "./pdfWindow";
import { Popover } from "./PdfToolbar";

type Props = {
  state: PdfWindowState;
  dirty: boolean;
  activeInvoice?: boolean | null;
  onSelect: (index: number, keyboard?: boolean) => void;
  onClose: (index: number, keyboard?: boolean) => void;
  onAdd: () => void;
};

export function PdfTabs({ state: { tabs, active }, activeInvoice, dirty, onSelect, onClose, onAdd }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const strip = list.current!;
    const observer = new ResizeObserver(() => {
      setOverflow(strip.scrollWidth > strip.clientWidth + 1);
      strip.children[active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active, tabs.length]);

  function isInvoice(index: number) {
    const snapshot = tabs[index].snapshot;
    return index === active ? activeInvoice : (snapshot?.preview?.file ?? snapshot?.source)?.isEinvoice;
  }

  function icon(index: number, dark = false) {
    const status = isInvoice(index);
    return status === true || status === null ? <InvoiceShield status={status} dark={dark} /> : <FileText />;
  }

  function keyDown(event: KeyboardEvent, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      case "Delete": next = index; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Delete") onClose(index, true);
    else onSelect(next, true);
  }

  return <div className="pp-tabs">
    <div ref={list} role="tablist" aria-label="Geöffnete PDFs" className="pp-tab-list"
      onWheel={event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.deltaX) return;
        event.currentTarget.scrollLeft += event.deltaY;
      }}>
      {tabs.map((tab, index) => {
        const { item } = tab.document;
        const selected = index === active;
        const changed = selected ? dirty : tabChanged(tab);
        const description = [
          isInvoice(index) && "E-Rechnung",
          changed && "Ungespeicherte Änderungen",
        ].filter(Boolean).join(", ");
        const title = tabLocation(tab.document) + " / " + item.name;
        return <div key={documentKey(tab.document)} className={"pp-tab" + (selected ? " is-current" : "")}
          onAuxClick={event => { if (event.button === 1) onClose(index); }}>
          <button type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1}
            title={title} aria-label={item.name} aria-description={description || undefined}
            onKeyDown={event => keyDown(event, index)} onClick={() => onSelect(index)}>
            {icon(index, true)}<span className="pp-tab-name">{item.name}</span>
            {changed && <span className="pp-edited" title="Ungespeicherte Änderungen" />}
          </button>
          <button type="button" className="pp-tab-close" title="Tab schließen"
            aria-label={`Tab „${item.name}“ schließen`} onClick={() => onClose(index)}><X /></button>
        </div>;
      })}
    </div>
    <button type="button" title="PDF in neuem Tab öffnen" aria-label="PDF in neuem Tab öffnen" onClick={onAdd}><Plus /></button>
    {overflow && <Popover name="tab-menu" label="Alle offenen PDFs" content={null}>
      {tabs.map((tab, index) => <button key={documentKey(tab.document)} type="button" aria-current={index === active}
        onClick={() => onSelect(index)}>
        {icon(index)}
        <span>{tab.document.item.name}<small>{tabLocation(tab.document)}</small></span>
        {(index === active ? dirty : tabChanged(tab)) && <span className="pp-edited" title="Ungespeicherte Änderungen" />}
      </button>)}
    </Popover>}
  </div>;
}
