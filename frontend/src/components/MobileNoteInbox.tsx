import { CheckCircle2, MessageCircleMore, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api } from "../lib/api";
import { MOBILE_NOTE_RECEIVED } from "../lib/pushNotifications";
import { useMobileModalStack } from "../lib/useMobileModalStack";
import type { MobileNote } from "../types/mobile";
import "../pages/MobileProjectFile.css";
import "../pages/MobileSiteOverview.css";
import "./MobileNoteInbox.css";

export function MobileNoteInbox() {
  const [params, setParams] = useSearchParams();
  const open = params.get("messages") === "1";
  const [count, setCount] = useState(0);
  const [notes, setNotes] = useState<MobileNote[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const isTopModal = useMobileModalStack(open);

  function showMessages(show: boolean) {
    const next = new URLSearchParams(params);
    if (show) next.set("messages", "1");
    else next.delete("messages");
    setParams(next, { replace: true });
    setNotes(null);
    setError("");
  }

  useEffect(() => {
    const element = dialog.current;
    if (!isTopModal || !element) return;
    element.showModal();
    return () => element.close();
  }, [isTopModal]);

  useEffect(() => {
    if (open && !isTopModal) return;
    let request = 0;
    async function refresh() {
      const current = ++request;
      if (document.hidden) return;
      const active = () => current === request && !document.hidden;
      try {
        if (!open) {
          const result = await api.myUnreadNoteCount();
          if (active()) setCount(result.count);
          return;
        }
        const messages = await api.myNotes();
        if (!active()) return;
        setNotes(messages);
        setError("");
        const ids = messages.filter((note) => note.unread && !note.completed).map((note) => note.id);
        setCount(ids.length);
        // Only acknowledge the deliveries in this response, never a later arrival.
        for (let i = 0; i < ids.length && active(); i += 500) {
          const result = await api.markMyNotesRead(ids.slice(i, i + 500));
          if (active()) setCount(result.count);
        }
      } catch {
        if (active() && open) setError("Nachrichten konnten nicht aktualisiert werden.");
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener(MOBILE_NOTE_RECEIVED, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request++;
      window.clearInterval(timer);
      window.removeEventListener(MOBILE_NOTE_RECEIVED, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isTopModal, open, retry]);

  return (
    <>
      <button
        type="button"
        className="mobile-inbox-trigger"
        aria-haspopup="dialog"
        aria-label={count ? `Nachrichten öffnen, ${count} ungelesen` : "Nachrichten öffnen"}
        onClick={() => showMessages(true)}
      >
        <MessageCircleMore aria-hidden="true" size={22} />
        {count > 0 && <span className="mobile-project-information-count">{count}</span>}
      </button>
      {open && (
        <dialog
          className="mobile-bottom-sheet mobile-inbox-sheet mobile-modal-layer"
          ref={dialog}
          aria-labelledby="mobile-inbox-title"
          data-mobile-modal-active={isTopModal}
          onCancel={(event) => { event.preventDefault(); showMessages(false); }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right
              || event.clientY < rect.top || event.clientY > rect.bottom) showMessages(false);
          }}
        >
          <header className="mobile-bottom-sheet-head">
            <h2 id="mobile-inbox-title">Nachrichten</h2>
            <button type="button" className="mobile-team-sheet-close" aria-label="Nachrichten schließen" onClick={() => showMessages(false)}>
              <X aria-hidden="true" size={22} />
            </button>
          </header>
          <div className="mobile-inbox-list mobile-modal-scroll-region" tabIndex={0}>
            {error && (
              <div role="alert" className="mobile-site-notes-error">
                {error}
                <button type="button" onClick={() => setRetry((value) => value + 1)}>Erneut laden</button>
              </div>
            )}
            {!notes && !error && <p role="status" className="mobile-site-notes-status">Nachrichten werden geladen…</p>}
            {notes?.length === 0 && !error && <p className="mobile-site-notes-status">Noch keine Nachrichten.</p>}
            {notes?.map((note) => <MobileNoteBubble key={note.id} note={note} />)}
          </div>
        </dialog>
      )}
    </>
  );
}

const sentDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" });

export function MobileNoteBubble({ note }: { note: MobileNote }) {
  const site = [note.site_number, note.site_name].filter(Boolean).join(" · ");
  return (
    <article className={`mobile-site-note-bubble ${note.completed ? "is-completed" : "is-general"}`}>
      <div className="mobile-inbox-sender">
        <strong>{note.sender}</strong>
        <time dateTime={note.assigned_at}>{sentDate.format(new Date(note.assigned_at))}</time>
      </div>
      {site && <div className="mobile-inbox-site">{site}</div>}
      <p>{note.text}</p>
      {note.completed ? (
        <small><CheckCircle2 size={14} aria-hidden="true" />Abgeschlossen</small>
      ) : note.due_date && (
        <small>Fällig am {note.due_date.split("-").reverse().join(".")}</small>
      )}
    </article>
  );
}
