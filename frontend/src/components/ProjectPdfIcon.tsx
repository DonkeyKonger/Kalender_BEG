import { useEffect, useRef, useState, type ReactNode } from "react";
import { ShieldCheck, ShieldQuestion } from "lucide-react";
import { api } from "../lib/api";
import { getProjectDocumentKind } from "../lib/projectFiles";
import type { ProjectFolderDocumentItem } from "../types/site";

const invoiceHint = "E-Rechnung erkannt\nEingebettete Rechnungsdaten werden beim Speichern geschützt.";
const unknownHint = "E-Rechnungsstatus konnte nicht geprüft werden";

export function InvoiceShield({ status, size = 16, dark = false }: {
  status: true | null;
  size?: number;
  dark?: boolean;
}) {
  const Icon = status ? ShieldCheck : ShieldQuestion;
  const color = status ? (dark ? "#73efbd" : "#08764b") : (dark ? "#dae4f1" : "#65748a");
  return <span role="img" aria-label={status ? "E-Rechnung erkannt" : unknownHint}
    title={status ? invoiceHint : unknownHint} style={{ display: "inline-flex", flex: "none" }}>
    <Icon aria-hidden="true" size={size} style={{ color }} />
  </span>;
}

// Keep the first scan while a list entry is reused (e.g. after filtering or opening a preview).
const scanned = new WeakMap<ProjectFolderDocumentItem, boolean>();

// Avoid a burst of Graph downloads when opening a large folder.
const pending = new Set<() => Promise<void>>();
let running = 0;

function pump() {
  for (const load of pending) {
    if (running >= 2) break;
    pending.delete(load);
    running++;
    void load().finally(() => { running--; pump(); });
  }
}

type Props = {
  siteId: number;
  folderKey: string;
  item: ProjectFolderDocumentItem;
  size?: number;
  children?: ReactNode;
};

export function ProjectPdfIcon(props: Props) {
  const { siteId, folderKey, item, children } = props;
  if (item.is_folder || !item.id || (getProjectDocumentKind(item) !== "pdf" && !/\.pdf$/i.test(item.name))) {
    return <>{children}</>;
  }
  const known = item.is_einvoice ?? scanned.get(item);
  if (known === true) return <InvoiceShield status size={props.size} />;
  if (known === false) return <>{children}</>;
  const key = JSON.stringify([
    siteId, folderKey, item.id, item.invoice_version, item.last_modified_date_time, item.size,
  ]);
  return <VisiblePdfIcon key={key} {...props} />;
}

function VisiblePdfIcon({ siteId, folderKey, item, size = 16, children }: Props) {
  const anchor = useRef<HTMLElement>(null);
  const [invoice, setInvoice] = useState<boolean | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (signal.aborted) return;
      observer?.disconnect();
      try {
        const result = await api.projectPdfInvoiceStatus(siteId, folderKey, item.id, signal, item.invoice_version);
        if (signal.aborted) return;
        if (typeof result.is_einvoice === "boolean") scanned.set(item, result.is_einvoice);
        setInvoice(result.is_einvoice);
      } catch {
        if (!signal.aborted) setInvoice(null);
      }
    }
    function enqueue() {
      pending.add(load);
      pump();
    }
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        enqueue();
      } else {
        pending.delete(load);
      }
    });
    if (observer && anchor.current) observer.observe(anchor.current);
    else enqueue();
    return () => {
      observer?.disconnect();
      pending.delete(load);
      controller.abort();
    };
  }, [siteId, folderKey, item]);

  if (invoice === true || invoice === null) return <InvoiceShield status={invoice} size={size} />;
  if (invoice === false) return <>{children}</>;
  return <span ref={anchor} style={{ display: "inline-flex", flex: "none" }}>{children}</span>;
}
