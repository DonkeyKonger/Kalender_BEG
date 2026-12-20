import { LoaderCircle, Plus, Save, Search, Trash2, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";

import { ApiError, api } from "../lib/api";
import {
  buildKiloPositionSubmissionRows,
  calculateKiloPositionWeights,
  createEmptyKiloPositionRow,
  createEmptyKiloPositionRows,
  findKiloPositionArticle,
  formatExactWeight,
  getLocalIsoDate,
  KILO_POSITION_ROW_COUNT,
  prepareKiloPositionCatalog,
  searchKiloPositionCatalog,
  type KiloPositionCatalog,
  type KiloPositionCatalogRow,
  type KiloPositionDraftRow,
  type KiloPositionTarget,
} from "../lib/kiloPositions";
import { useMobileModalStack } from "../lib/useMobileModalStack";
import type { ProjectFolderDocumentItem } from "../types/site";

import "./KiloPositionDialog.css";

type KiloPositionDialogProps = KiloPositionTarget & {
  projectLabel: string;
  folderItemId: string;
  onClose: () => void;
  onCompleted: (document: ProjectFolderDocumentItem) => void;
};

type SearchField = "article" | "description";
type ActiveSearch = { rowIndex: number; field: SearchField; activeIndex: number };

export function KiloPositionDialog({
  siteId,
  assignmentId,
  projectLabel,
  folderItemId,
  onClose,
  onCompleted,
}: KiloPositionDialogProps) {
  const isMobile = assignmentId !== undefined;
  useMobileModalStack(isMobile);
  const target = useMemo<KiloPositionTarget>(
    () => assignmentId === undefined ? { siteId } : { assignmentId },
    [assignmentId, siteId],
  );
  const id = useId().replaceAll(":", "");
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const requestCloseRef = useRef<() => void>(() => undefined);
  const initialDateRef = useRef(getLocalIsoDate());
  const [catalog, setCatalog] = useState<KiloPositionCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);
  const [rows, setRows] = useState<KiloPositionDraftRow[]>(
    () => isMobile ? [createEmptyKiloPositionRow()] : createEmptyKiloPositionRows(),
  );
  const [sheet, setSheet] = useState("1");
  const [documentDate, setDocumentDate] = useState(initialDateRef.current);
  const [activeSearch, setActiveSearch] = useState<ActiveSearch | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [changedCatalogRows, setChangedCatalogRows] = useState<Set<number>>(() => new Set());
  const [isSaving, setIsSaving] = useState(false);

  const hasUserInput = useMemo(() => (
    sheet !== "1"
    || documentDate !== initialDateRef.current
    || rows.some((row) => row.articleNumber || row.description || row.quantity)
  ), [documentDate, rows, sheet]);

  const requestClose = useCallback(() => {
    if (isSaving) return;
    if (hasUserInput && !window.confirm("Eingaben verwerfen und Kilopositionen schließen?")) return;
    onClose();
  }, [hasUserInput, isSaving, onClose]);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setCatalog(null);
    setCatalogError(null);
    void api.kiloPositionCatalog(target, { signal: controller.signal }).then((response) => {
      if (active) setCatalog(response);
    }).catch((error) => {
      if (!active || error instanceof DOMException && error.name === "AbortError") return;
      if (active) setCatalogError(readKiloPositionError(error, "Artikelkatalog konnte nicht geladen werden."));
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [loadVersion, target]);

  useEffect(() => {
    const opener = openerRef.current;
    document.body.classList.add("kilo-position-dialog-open");
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        requestCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.classList.remove("kilo-position-dialog-open");
      document.removeEventListener("keydown", handleKeyDown);
      opener?.focus({ preventScroll: true });
    };
  }, []);

  // Mobile browsers can overlay the keyboard without resizing the layout viewport.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const backdrop = dialogRef.current?.parentElement;
    if (!isMobile || !viewport || !backdrop) return;
    function updateViewport() {
      if (!viewport || !backdrop || viewport.scale !== 1) return;
      backdrop.style.top = `${viewport.offsetTop}px`;
      backdrop.style.height = `${viewport.height}px`;
    }
    updateViewport();
    viewport.addEventListener("resize", updateViewport);
    viewport.addEventListener("scroll", updateViewport);
    return () => {
      viewport.removeEventListener("resize", updateViewport);
      viewport.removeEventListener("scroll", updateViewport);
    };
  }, [isMobile]);

  const preparedCatalog = useMemo(
    () => catalog ? prepareKiloPositionCatalog(catalog) : null,
    [catalog],
  );

  const activeQuery = activeSearch
    ? activeSearch.field === "article"
      ? rows[activeSearch.rowIndex]?.articleNumber ?? ""
      : rows[activeSearch.rowIndex]?.description ?? ""
    : "";
  const suggestions = useMemo(
    () => preparedCatalog && activeSearch && (!isMobile || activeQuery.trim())
      ? searchKiloPositionCatalog(preparedCatalog, activeQuery) : [],
    [activeQuery, activeSearch, isMobile, preparedCatalog],
  );
  const weightSummary = useMemo(
    () => preparedCatalog ? calculateKiloPositionWeights(rows, preparedCatalog) : null,
    [preparedCatalog, rows],
  );

  useLayoutEffect(() => {
    if (!isMobile || !activeSearch) return;
    const search = dialogRef.current?.querySelector(".kilo-position-combobox:focus-within");
    if (!search) return;
    const reveal = () => search.scrollIntoView({ block: "nearest" });
    reveal();
    window.visualViewport?.addEventListener("resize", reveal);
    return () => window.visualViewport?.removeEventListener("resize", reveal);
  }, [activeSearch, isMobile, suggestions.length]);

  function addPosition(): void {
    if (rows.length >= KILO_POSITION_ROW_COUNT) return;
    setActiveSearch(null);
    setFormError(null);
    setRows([...rows, createEmptyKiloPositionRow()]);
    requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLInputElement>(`[data-kilo-row="${rows.length}"] input`)?.focus();
    });
  }

  function removePosition(rowIndex: number): void {
    setActiveSearch(null);
    setFormError(null);
    setRows(rows.length === 1 ? [createEmptyKiloPositionRow()] : rows.filter((_, index) => index !== rowIndex));
    setChangedCatalogRows(new Set([...changedCatalogRows]
      .filter((index) => index !== rowIndex)
      .map((index) => index > rowIndex ? index - 1 : index)));
  }

  function updateSearchValue(rowIndex: number, field: SearchField, value: string): void {
    const exactArticle = field === "article" && preparedCatalog
      ? findKiloPositionArticle(preparedCatalog, value)
      : null;
    setRows((currentRows) => currentRows.map((row, index) => {
      if (index !== rowIndex) return row;
      return field === "article"
        ? { ...row, articleNumber: value, description: exactArticle?.description ?? "" }
        : { ...row, articleNumber: "", description: value };
    }));
    setActiveSearch({ rowIndex, field, activeIndex: -1 });
    setFormError(null);
  }

  function updateQuantity(rowIndex: number, event: ChangeEvent<HTMLInputElement>): void {
    const value = event.target.value;
    setRows((currentRows) => currentRows.map((row, index) => (
      index === rowIndex ? { ...row, quantity: value } : row
    )));
    setFormError(null);
  }

  function selectArticle(rowIndex: number, article: KiloPositionCatalogRow): void {
    setRows((currentRows) => currentRows.map((row, index) => index === rowIndex ? {
      ...row,
      articleNumber: article.article_number,
      description: article.description,
    } : row));
    setActiveSearch(null);
    setFormError(null);
    if (isMobile) {
      dialogRef.current?.querySelector<HTMLInputElement>(`[data-kilo-row="${rowIndex}"] input[inputmode="decimal"]`)?.focus();
    }
  }

  function handleSearchKeyDown(
    event: KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    field: SearchField,
  ): void {
    if (event.key === "Escape") {
      if (activeSearch) {
        event.preventDefault();
        event.stopPropagation();
        setActiveSearch(null);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const currentIndex = activeSearch?.rowIndex === rowIndex && activeSearch.field === field
        ? activeSearch.activeIndex
        : -1;
      const nextIndex = event.key === "ArrowDown"
        ? Math.min(Math.max(0, suggestions.length - 1), currentIndex + 1)
        : currentIndex < 0
          ? Math.max(0, suggestions.length - 1)
          : Math.max(0, currentIndex - 1);
      setActiveSearch({ rowIndex, field, activeIndex: nextIndex });
      return;
    }
    if (event.key === "Enter" && activeSearch?.rowIndex === rowIndex && activeSearch.field === field) {
      const article = suggestions[activeSearch.activeIndex]
        ?? (field === "article" && preparedCatalog
          ? findKiloPositionArticle(preparedCatalog, rows[rowIndex]?.articleNumber ?? "")
          : suggestions.length === 1
            ? suggestions[0]
            : null);
      if (article) {
        event.preventDefault();
        selectArticle(rowIndex, article);
      }
    }
  }

  async function submit(): Promise<void> {
    if (!catalog || !preparedCatalog || isSaving) return;
    const normalizedSheet = sheet.trim();
    if (!normalizedSheet) {
      setFormError("Bitte ein Aufmaßblatt eintragen.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(documentDate)) {
      setFormError("Bitte ein gültiges Datum auswählen.");
      return;
    }
    const submission = buildKiloPositionSubmissionRows(rows, preparedCatalog);
    if (!submission.ok) {
      setFormError(submission.error);
      if (submission.rowIndex !== undefined) {
        const row = rows[submission.rowIndex];
        const field = findKiloPositionArticle(preparedCatalog, row.articleNumber) ? 'input[inputmode="decimal"]' : "input";
        dialogRef.current?.querySelector<HTMLInputElement>(`[data-kilo-row="${submission.rowIndex}"] ${field}`)?.focus();
      }
      return;
    }
    setIsSaving(true);
    setFormError(null);
    try {
      const document = await api.createKiloPosition(target, {
        folder_item_id: folderItemId,
        revision: catalog.revision,
        sheet: normalizedSheet,
        date: documentDate,
        rows: submission.rows,
      });
      window.dispatchEvent(new Event("project-files-changed"));
      onCompleted(document);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try {
          const freshCatalog = await api.kiloPositionCatalog(target, { refresh: true });
          const freshPrepared = prepareKiloPositionCatalog(freshCatalog);
          const changedRows = new Set<number>();
          const reconciledRows = rows.map((row, index) => {
            const previousArticle = findKiloPositionArticle(preparedCatalog, row.articleNumber);
            const freshArticle = findKiloPositionArticle(freshPrepared, row.articleNumber);
            if (!previousArticle && !freshArticle) return row;
            if (!freshArticle || !previousArticle || hasArticleChanged(previousArticle, freshArticle)) {
              changedRows.add(index);
            }
            return freshArticle ? { ...row, description: freshArticle.description } : row;
          });
          setRows(reconciledRows);
          setCatalog(freshCatalog);
          setChangedCatalogRows(changedRows);
          if (isMobile) dialogRef.current?.querySelector(".kilo-position-workspace")?.scrollTo(0, 0);
          setCatalogNotice(changedRows.size > 0
            ? "Die Artikelstammdaten wurden aktualisiert. Geänderte Zeilen sind markiert; bitte vor dem erneuten Speichern prüfen."
            : "Die Artikelstammdaten wurden aktualisiert. Bitte die Eingaben prüfen und erneut speichern.");
          setFormError(null);
        } catch (refreshError) {
          setFormError(readKiloPositionError(
            refreshError,
            "Die Artikelstammdaten haben sich geändert, der neue Katalog konnte aber nicht geladen werden.",
          ));
        }
      } else {
        setFormError(readKiloPositionError(error, "Kilopositionen konnten nicht gespeichert werden."));
      }
    } finally {
      setIsSaving(false);
    }
  }

  return createPortal(
    <div
      className="kilo-position-dialog-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose(); }}
    >
      <section
        ref={dialogRef}
        className={`kilo-position-dialog${isMobile ? " is-mobile-entry" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <header className="kilo-position-dialog-header">
          <div>
            <span>{isMobile ? projectLabel : "Aufmaß · Kilopositionen"}</span>
            <h2 id={`${id}-title`}>Kilopositionen erfassen</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="kilo-position-icon-button"
            aria-label="Kilopositionen schließen"
            disabled={isSaving}
            onClick={requestClose}
          >
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="kilo-position-workspace">
          {!catalog && !catalogError ? (
            <div className="kilo-position-state" role="status">
              <LoaderCircle aria-hidden="true" className="is-spinning" />
              <strong>Artikelkatalog wird geladen …</strong>
              <span>Die Suche steht danach für alle {KILO_POSITION_ROW_COUNT} Zeilen lokal bereit.</span>
            </div>
          ) : catalogError ? (
            <div className="kilo-position-state is-error" role="alert">
              <strong>Artikelkatalog konnte nicht geladen werden.</strong>
              <span>{catalogError}</span>
              <button type="button" onClick={() => setLoadVersion((version) => version + 1)}>Erneut versuchen</button>
            </div>
          ) : catalog && preparedCatalog ? (
            <div className="kilo-position-paper">
              {!isMobile && <div className="kilo-position-paper-heading">
                <div>
                  <span>Kalender BEG</span>
                  <h3>Kilopositionen</h3>
                </div>
                <strong>Massenaufstellung</strong>
              </div>}

              <div className="kilo-position-meta-grid">
                {!isMobile && <label>
                  <span>Projekt</span>
                  <input value={projectLabel} readOnly aria-readonly="true" />
                </label>}
                <label>
                  <span>Aufmaßblatt</span>
                  <input
                    value={sheet}
                    maxLength={80}
                    disabled={isSaving}
                    onChange={(event) => { setSheet(event.target.value); setFormError(null); }}
                  />
                </label>
                <label>
                  <span>Datum</span>
                  <input
                    type="date"
                    value={documentDate}
                    disabled={isSaving}
                    onChange={(event) => { setDocumentDate(event.target.value); setFormError(null); }}
                  />
                </label>
              </div>

              {catalogNotice ? <p className="kilo-position-catalog-notice" role="status">{catalogNotice}</p> : null}

              <div className="kilo-position-table-scroll">
                <table className="kilo-position-table">
                  <thead>
                    <tr>
                      <th scope="col">Pos.</th>
                      <th scope="col">Artikelnummer</th>
                      <th scope="col">Kurztyp</th>
                      <th scope="col">Menge</th>
                      <th scope="col">ME</th>
                      <th scope="col">Gewicht in kg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, rowIndex) => {
                      const article = findKiloPositionArticle(preparedCatalog, row.articleNumber);
                      const isArticleSearch = activeSearch?.rowIndex === rowIndex && activeSearch.field === "article";
                      const isDescriptionSearch = activeSearch?.rowIndex === rowIndex && activeSearch.field === "description";
                      return (
                        <tr
                          key={rowIndex}
                          data-kilo-row={rowIndex}
                          className={changedCatalogRows.has(rowIndex) ? "is-catalog-changed" : undefined}
                        >
                          <th className="kilo-position-row-number" scope="row">
                            {isMobile ? (
                              <>
                                <span>Position {rowIndex + 1}</span>
                                <button
                                  type="button"
                                  className="kilo-position-icon-button"
                                  aria-label={`Position ${rowIndex + 1} entfernen`}
                                  disabled={isSaving || (rows.length === 1 && !row.articleNumber && !row.description && !row.quantity)}
                                  onClick={() => removePosition(rowIndex)}
                                >
                                  <Trash2 aria-hidden="true" />
                                </button>
                              </>
                            ) : rowIndex + 1}
                          </th>
                          <td className="kilo-position-search-cell is-article" data-label="Artikelnummer">
                            <SearchInput
                              id={`${id}-article-${rowIndex}`}
                              label={`Artikelnummer, Zeile ${rowIndex + 1}`}
                              value={row.articleNumber}
                              disabled={isSaving}
                              isOpen={isArticleSearch && (!isMobile || Boolean(activeQuery.trim()))}
                              activeIndex={isArticleSearch ? activeSearch.activeIndex : -1}
                              suggestions={suggestions}
                              onFocus={() => setActiveSearch({ rowIndex, field: "article", activeIndex: -1 })}
                              onChange={(value) => updateSearchValue(rowIndex, "article", value)}
                              onKeyDown={(event) => handleSearchKeyDown(event, rowIndex, "article")}
                              onSelect={(nextArticle) => selectArticle(rowIndex, nextArticle)}
                              onClose={() => setActiveSearch(null)}
                            />
                          </td>
                          <td className="kilo-position-search-cell is-description" data-label={isMobile ? "Artikelbegriff" : "Kurztyp"}>
                            <SearchInput
                              id={`${id}-description-${rowIndex}`}
                              label={`${isMobile ? "Artikelbegriff" : "Kurztyp"}, Zeile ${rowIndex + 1}`}
                              value={row.description}
                              disabled={isSaving}
                              isOpen={isDescriptionSearch && (!isMobile || Boolean(activeQuery.trim()))}
                              activeIndex={isDescriptionSearch ? activeSearch.activeIndex : -1}
                              suggestions={suggestions}
                              onFocus={() => setActiveSearch({ rowIndex, field: "description", activeIndex: -1 })}
                              onChange={(value) => updateSearchValue(rowIndex, "description", value)}
                              onKeyDown={(event) => handleSearchKeyDown(event, rowIndex, "description")}
                              onSelect={(nextArticle) => selectArticle(rowIndex, nextArticle)}
                              onClose={() => setActiveSearch(null)}
                            />
                          </td>
                          <td className="kilo-position-quantity-cell" data-label="Menge">
                            <input
                              aria-label={`Menge, Zeile ${rowIndex + 1}`}
                              inputMode="decimal"
                              autoComplete="off"
                              value={row.quantity}
                              maxLength={17}
                              disabled={isSaving}
                              onChange={(event) => updateQuantity(rowIndex, event)}
                            />
                          </td>
                          <td className="kilo-position-unit-cell" data-label="Einheit">{article?.unit || "-"}</td>
                          <td className="kilo-position-weight-cell" data-label="Gewicht in kg">
                            {formatExactWeight(weightSummary?.lineWeights[rowIndex] ?? null)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {isMobile && (
                <button
                  type="button"
                  className="kilo-position-secondary-button kilo-position-add"
                  disabled={isSaving || rows.length >= KILO_POSITION_ROW_COUNT}
                  onClick={addPosition}
                >
                  <Plus aria-hidden="true" />
                  Position hinzufügen ({rows.length}/{KILO_POSITION_ROW_COUNT})
                </button>
              )}

              <div className="kilo-position-total">
                <div>
                  <span>{weightSummary?.unknownCount && weightSummary.total ? "Teilsumme in kg" : "Gesamtgewicht in kg"}</span>
                  <strong>{formatExactWeight(weightSummary?.total ?? null)}</strong>
                </div>
                <p>
                  Berechnung aus den ungerundeten Einzelwerten.
                  {weightSummary?.unknownCount
                    ? weightSummary.total
                      ? " Teilsumme – Gewichte fehlen."
                      : " Gewichte fehlen."
                    : ""}
                </p>
              </div>
            </div>
          ) : null}
        </div>

        {formError ? <p className="kilo-position-form-error" role="alert">{formError}</p> : null}
        <footer className="kilo-position-dialog-footer">
          <button type="button" className="kilo-position-secondary-button" disabled={isSaving} onClick={requestClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className="kilo-position-primary-button"
            disabled={isSaving || !catalog}
            onClick={() => void submit()}
          >
            {isSaving ? <LoaderCircle aria-hidden="true" className="is-spinning" /> : <Save aria-hidden="true" />}
            {isSaving ? "Wird gespeichert …" : isMobile ? "PDF ablegen" : "Speichern und ablegen"}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

function SearchInput({
  id,
  label,
  value,
  disabled,
  isOpen,
  activeIndex,
  suggestions,
  onFocus,
  onChange,
  onKeyDown,
  onSelect,
  onClose,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  isOpen: boolean;
  activeIndex: number;
  suggestions: KiloPositionCatalogRow[];
  onFocus: () => void;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onSelect: (article: KiloPositionCatalogRow) => void;
  onClose: () => void;
}) {
  const listId = `${id}-options`;
  const activeOptionId = isOpen && suggestions[activeIndex] ? `${listId}-${activeIndex}` : undefined;
  return (
    <div className="kilo-position-combobox">
      <Search aria-hidden="true" />
      <input
        id={id}
        type="text"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={activeOptionId}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onFocus={onFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onClose}
      />
      {isOpen ? (
        <div id={listId} className="kilo-position-suggestions" role="listbox" aria-label={`${label} suchen`}>
          {suggestions.length > 0 ? suggestions.map((article, index) => (
            <button
              key={article.article_number}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? "is-active" : ""}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelect(article)}
            >
              <strong>{article.article_number}</strong>
              <span>{article.description}</span>
              <small>{article.unit || "-"}</small>
            </button>
          )) : (
            <p>Kein Artikel gefunden.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function readKiloPositionError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  return typeof error.detail === "string" ? error.detail : error.message;
}

function hasArticleChanged(previous: KiloPositionCatalogRow, fresh: KiloPositionCatalogRow): boolean {
  return previous.description !== fresh.description
    || previous.unit !== fresh.unit
    || previous.weight_kg !== fresh.weight_kg
    || previous.weight_basis !== fresh.weight_basis;
}
