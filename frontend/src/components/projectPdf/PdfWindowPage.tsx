import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import { PDF_WINDOW_READY, pdfFolderChannel, type PdfDocument, type PdfWindowState } from "./pdfWindow";
import ProjectPdfViewer from "./ProjectPdfViewer";

export default function PdfWindowPage() {
  const { user } = useAuth();
  const userId = user?.id;
  const [start, setStart] = useState<{ document: PdfDocument; initial?: PdfWindowState } | null>(null);
  const [closed, setClosed] = useState(false);
  const [missing, setMissing] = useState(!window.opener);
  const reply = useRef<MessagePort | null>(null);

  useEffect(() => {
    const opener = window.opener;
    if (!opener || !userId) return;
    const { port1, port2 } = new MessageChannel();
    const timeout = window.setTimeout(() => setMissing(true), 10000);
    // StrictMode can mount twice. Only send the live port to the opening window.
    const start = window.setTimeout(() => {
      port1.onmessage = ({ data }: MessageEvent<PdfWindowState>) => {
        if (data.userId !== userId || !data.tabs?.[data.active]?.snapshot ||
            data.tabs.some(tab => tab.document.userId !== userId)) return;
        window.clearTimeout(timeout);
        window.opener = null;
        port1.onmessage = null;
        reply.current = port1;
        const active = data.tabs[data.active].document;
        document.title = active.item.name;
        setStart({ document: active, initial: data });
      };
      opener.postMessage({ type: PDF_WINDOW_READY, userId }, window.location.origin, [port2]);
    }, 0);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      port1.close();
      port2.close();
    };
  }, [userId]);

  useEffect(() => {
    function onLogout(event: StorageEvent) {
      if (!event.key || (event.key === "kb_access_token" && !event.newValue)) setClosed(true);
    }
    window.addEventListener("storage", onLogout);
    return () => window.removeEventListener("storage", onLogout);
  }, []);

  useEffect(() => {
    // Unmount first to release the viewer's beforeunload guard after confirmation.
    if (closed) window.close();
  }, [closed]);

  if (closed) return <div className="screen-state">Dieses Fenster kann geschlossen werden.</div>;
  if (!start) return <div className="screen-state" role="status">
    {missing ? "Bitte öffne die PDF erneut über die Projektdateien im Kalender." : "PDF wird übernommen …"}
  </div>;

  return <ProjectPdfViewer {...start.document} initial={start.initial}
    onWindowReady={success => {
      if (!reply.current) return;
      // Let closed tabs release their PDF buffers after the viewer takes over.
      setStart({ document: start.document });
      reply.current?.postMessage(success ? "opened" : "failed");
      reply.current?.close();
      reply.current = null;
    }}
    onClose={() => setClosed(true)}
    onSaved={(saved, active) => {
      const channel = pdfFolderChannel(active);
      channel?.postMessage({ parentId: active.parentId, originalId: active.item.id, saved });
      channel?.close();
    }} />;
}
