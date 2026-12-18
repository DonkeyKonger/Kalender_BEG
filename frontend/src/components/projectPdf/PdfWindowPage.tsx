import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import { PDF_WINDOW_READY, pdfFolderChannel, type PdfWindowState } from "./pdfWindow";
import ProjectPdfViewer from "./ProjectPdfViewer";

export default function PdfWindowPage() {
  const { user } = useAuth();
  const userId = user?.id;
  const [state, setState] = useState<PdfWindowState | null>(null);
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
        if (data.userId !== userId) return;
        window.clearTimeout(timeout);
        window.opener = null;
        port1.onmessage = null;
        reply.current = port1;
        document.title = data.item.name;
        setState(data);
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
  if (!state) return <div className="screen-state" role="status">
    {missing ? "Bitte öffne die PDF erneut über die Projektdateien im Kalender." : "PDF wird übernommen …"}
  </div>;

  return <ProjectPdfViewer userId={state.userId} siteId={state.siteId} folderKey={state.folderKey}
    parentId={state.parentId} folderPath={state.folderPath} item={state.item} initial={state}
    onWindowReady={success => {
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
