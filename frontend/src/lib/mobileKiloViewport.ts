// Only the form may scroll. The header, footer and page behind the dialog stay put.
export function bindMobileKiloViewport(dialog: HTMLElement) {
  const backdrop = dialog.parentElement;
  const workspace = dialog.querySelector<HTMLElement>(".kilo-position-workspace");
  if (!backdrop || !workspace) return;

  const viewport = window.visualViewport;
  let frame = 0;
  const updateViewport = () => {
    frame = 0;
    if (!viewport || viewport.scale !== 1) return;
    backdrop.style.top = `${Math.max(0, Math.round(viewport.offsetTop))}px`;
    backdrop.style.height = `${Math.round(viewport.height)}px`;
  };
  const scheduleUpdate = () => {
    if (!frame) frame = requestAnimationFrame(updateViewport);
  };

  // Measure just the input, never the changing list of search results.
  const revealField = () => {
    const input = workspace.querySelector<HTMLInputElement>("input:focus");
    if (!input || (viewport && viewport.scale !== 1)) return;
    const area = workspace.getBoundingClientRect();
    const field = input.getBoundingClientRect();
    const gap = 6;
    if (field.bottom > area.bottom - gap) {
      workspace.scrollTop += Math.ceil(field.bottom - area.bottom + gap);
    } else if (field.top < area.top + gap) {
      workspace.scrollTop -= Math.ceil(area.top + gap - field.top);
    }

    const combo = input.closest<HTMLElement>(".kilo-position-combobox");
    if (!combo) return;
    const anchor = input.getBoundingClientRect();
    const above = anchor.top - area.top;
    const below = area.bottom - anchor.bottom;
    const openAbove = below < 160 && above > below;
    combo.classList.toggle("opens-above", openAbove);
    combo.style.setProperty("--kilo-suggestions-space", `${Math.max(0, (openAbove ? above : below) - gap)}px`);
  };

  updateViewport();
  viewport?.addEventListener("resize", scheduleUpdate);
  viewport?.addEventListener("scroll", scheduleUpdate);
  workspace.addEventListener("focusin", revealField);
  const observer = new ResizeObserver(revealField);
  observer.observe(workspace);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    workspace.removeEventListener("focusin", revealField);
    viewport?.removeEventListener("resize", scheduleUpdate);
    viewport?.removeEventListener("scroll", scheduleUpdate);
  };
}
