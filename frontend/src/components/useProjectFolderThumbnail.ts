import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { ProjectFolderDocumentItem } from "../types/site";

export function useProjectFolderThumbnail(siteId: number, folderKey: string, item: ProjectFolderDocumentItem) {
  const element = useRef<HTMLButtonElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let started = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    async function load() {
      if (started) return;
      started = true;
      try {
        const blob = await api.projectFolderDocumentThumbnail(siteId, folderKey, item.id, item.last_modified_date_time);
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (active) setFailed(true);
      }
    }
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer?.disconnect();
        void load();
      }
    }, { rootMargin: "200px" });
    if (observer && element.current) observer.observe(element.current);
    else void load();
    return () => {
      active = false;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [siteId, folderKey, item.id, item.last_modified_date_time]);

  return { element, url, failed, onError: () => setFailed(true) };
}
