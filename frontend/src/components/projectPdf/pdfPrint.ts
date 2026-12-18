// Print the complete vector PDF in its own frame. The viewer only mounts the
// visible pages and its canvases are scaled for the screen, not for printing.
export function printPdf(file: Blob, dialog: HTMLDialogElement, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // Sandboxed calendars can print HTML, but cannot load the PDF plugin.
    // The local pop-up inherits the calendar sandbox even outside the iframe.
    const renderPages = import.meta.env?.VITE_LOCAL_TEST_MODE === "isolated" ||
      navigator.pdfViewerEnabled === false || window.frameElement?.hasAttribute("sandbox");
    const frame = document.createElement("iframe");
    frame.title = "PDF-Druckansicht";
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;inset:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0";
    const urls: string[] = [];
    function objectUrl(blob: Blob) {
      signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      urls.push(url);
      return url;
    }
    const timeout = window.setTimeout(fail, 60000);

    function dispose() {
      window.clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      dialog.removeEventListener("pointerdown", dispose, true);
      dialog.removeEventListener("keydown", dispose, true);
      frame.remove();
      for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    }
    function cancel() {
      dispose();
      reject(signal.reason);
    }
    function fail() {
      dispose();
      reject(new Error("Die PDF-Druckansicht konnte nicht geöffnet werden. Bitte versuche es erneut."));
    }

    signal.addEventListener("abort", cancel, { once: true });
    frame.addEventListener("error", fail, { once: true });
    frame.addEventListener("load", async () => {
      window.clearTimeout(timeout);
      const target = frame.contentWindow;
      if (!target || signal.aborted) return fail();
      try {
        if (renderPages) {
          const { preparePrintPages } = await import("./preparePrintPages");
          await preparePrintPages(file, target.document, objectUrl, signal);
          signal.throwIfAborted();
        }
        // Firefox allows print() on its protected PDF viewer but blocks access
        // to its events. In that case the next editor interaction cleans up.
        if (frame.contentDocument) target.addEventListener("afterprint", dispose, { once: true });
        dialog.addEventListener("pointerdown", dispose, { capture: true, once: true });
        dialog.addEventListener("keydown", dispose, { capture: true, once: true });
        target.print();
        resolve();
      } catch {
        fail();
      }
    }, { once: true });
    frame.src = renderPages ? "about:blank" : objectUrl(file);
    dialog.append(frame);
  });
}
