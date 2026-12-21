import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const page = new URL("../src/pages/MatrixPage.tsx", import.meta.url);
const compiled = await build({
  stdin: {
    contents: readFileSync(page, "utf8") + "\nexport { MatrixTable, matrixScrollableDetailsWidth, MobilePlanMatrix };",
    resolveDir: fileURLToPath(new URL(".", page)), loader: "tsx",
  },
  loader: { ".css": "empty" },
  bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic",
  external: ["./SitesPage", "../auth/AuthContext", "../lib/api", "../components/DashboardNotePickers"],
});
const require = createRequire(import.meta.url);
const module = { exports: {} };
new Function("require", "module", "window", compiled.outputFiles[0].text)(
  name => name.startsWith(".") ? {} : require(name), module, { getComputedStyle: element => element.style },
);
const { MatrixTable, matrixScrollableDetailsWidth, MobilePlanMatrix } = module.exports;

test("the normal matrix keeps a dedicated site number, site color and one-line day label", () => {
  const site = { id: 1, site_number: "8007", name: "Klinik", location: "Bremen", color: "#60A5FA", status: "active", open_note_count: 0 };
  const props = {
    matrix: { days: [{ date: "2026-12-14" }] }, isCompactView: false, dayColumnWidth: 124,
    visibleRowGroups: [{ key: "all", rows: [{ site, cells: [] }] }],
    siteInfoDrafts: {}, noteInteractionContext: {}, matrixScrollRef: { current: null },
  };
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MatrixTable, props)));
  assert.match(html, /site-number-col">Nummer<\/th>/);
  assert.match(html, /<td [^>]*matrix-site-number-cell[^>]*>8007<\/td><th [^>]*site-col/);
  assert.match(html, /class="site-color" style="background-color:#60A5FA"/);
  assert.match(html, /class="matrix-site-location">Bremen<\/span>/);
  assert.match(html, /<strong>Mo 14\.12\.<\/strong>/);
});

test("vacation chips use the project manager's displayed code and keep employee labels", () => {
  const date = "2026-12-23";
  const people = [
    { id: 1, display_name: "CE", first_name: "Christopher", last_name: "CE", short_code: "C.CE", user_roles: ["project_manager"] },
    { id: 2, display_name: "Max Muster", first_name: "Max", last_name: "Muster", short_code: "M.Muster", user_roles: ["monteur"] },
  ];
  const props = {
    matrix: { days: [{ date }] }, visibleRowGroups: [], showAbsences: true, dayColumnWidth: 124,
    peopleById: new Map(people.map(person => [person.id, { ...person, person_type: "internal" }])),
    operationalAbsences: [],
    absences: people.map(({ id }) => ({
      id, person_id: id, absence_type: "vacation", start_date: date, end_date: date, status: "active",
    })),
    matrixScrollRef: { current: null },
  };
  const html = renderToStaticMarkup(createElement(MatrixTable, props));
  assert.doesNotMatch(html, /C\.CE/);
  assert.match(html, /absence-block-vacation"[^>]*><span>CE<\/span>/);
  assert.match(html, /<span>M\.Muster<\/span>/);
});

test("the mobile matrix keeps assignments and notes visible without editing controls", () => {
  const date = "2026-12-14";
  const site = { id: 1, site_number: "8007", name: "Klinik", status: "active", open_note_count: 2 };
  const person = { id: 3, display_name: "Max Muster", short_code: "M.Muster", person_type: "internal" };
  const assignment = { id: 4, person, start_date: date, end_date: date, assignment_type: "regular" };
  const cells = [{ date, assignments: [assignment], absences: [], conflict_level: "none" }];
  const render = (isMobileView, isCompactView) => {
    const props = {
      matrix: { days: [{ date }] }, isMobileView, isCompactView, dayColumnWidth: isCompactView ? 88 : 124,
      isEditable: !isMobileView, canCreateSites: !isMobileView,
      visibleRowGroups: [{ key: "all", rows: [{ site, cells }] }],
      siteInfoDrafts: {}, noteInteractionContext: {}, matrixScrollRef: { current: null },
      cellMessage: {}, saveStatus: {},
    };
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MatrixTable, props)));
  };
  for (const compact of [false, true]) {
    const mobile = render(true, compact);
    assert.match(mobile, /<button [^>]*person-chip[^>]*title="Max Muster"[^>]*disabled/);
    assert.match(mobile, /<textarea [^>]*disabled/);
    assert.match(mobile, /matrix-status-chip[^>]*disabled/);
    assert.match(mobile, /matrix-open-note-badge/);
    assert.doesNotMatch(mobile, /assignment-resize-handle|matrix-add-site-button|ziehen zum Verschieben/);
    const desktop = render(false, compact);
    assert.match(desktop, /assignment-resize-handle/);
    assert.match(desktop, /matrix-add-site-button/);
  }
});

test("only unpinned site columns count towards horizontal date offsets", () => {
  for (const [total, pinned, offset] of [[614, 614, 0], [614, 336, 278], [614, 76, 538], [476, 476, 0], [476, 232, 244], [476, 136, 340]]) {
    const values = { "--fixed-columns-width": total, "--pinned-columns-width": pinned };
    const style = { getPropertyValue: key => values[key] + "px" };
    assert.equal(matrixScrollableDetailsWidth({ style }), offset);
  }
});

test("mobile starts with daily sites, uses separate site numbers and keeps the week read-only", () => {
  const day = "2026-12-16";
  const person = { id: 8, display_name: "Monika Klein", person_type: "internal" };
  const site = { id: 5, site_number: "8007", name: "Klinik", location: "Bremen", color: "#60A5FA" };
  const props = {
    day, manager: "all", people: new Map(), loading: false, error: null,
    matrix: { project_managers: [], rows: [{ site, cells: [{ date: day, assignments: [{ person }] }] }] },
    absences: new Map([[day, [{ personId: 1, type: "vacation", name: "CE" }]]]),
  };
  const daily = renderToStaticMarkup(createElement(MobilePlanMatrix, props));
  assert.match(daily, /aria-pressed="true">Baustellen/);
  assert.match(daily, /aria-pressed="false">Monteure/);
  assert.match(daily, /Nur Ansicht/);
  assert.match(daily, /mp-number"[^>]*>8007<\/span><span><strong>Klinik/);
  assert.match(daily, /M\.Klein/);
  assert.match(daily, /Urlaub<\/b> CE/);
  assert.equal((daily.match(/aria-pressed="(?:true|false)" aria-(?:current="date" aria-)?label=/g) ?? []).length, 7);
  const detail = renderToStaticMarkup(createElement(MobilePlanMatrix, { ...props, initialSiteId: site.id }));
  assert.equal((detail.match(/class="mp-detail"/g) ?? []).length, 7);
  assert.equal((detail.match(/Kein Einsatz/g) ?? []).length, 6);
  assert.doesNotMatch(daily + detail, /textarea|contenteditable|draggable|Baustelle hinzufügen|Speichern/i);
});
