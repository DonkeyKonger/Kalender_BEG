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
    contents: readFileSync(page, "utf8") + "\nexport { MatrixTable, matrixScrollableDetailsWidth };",
    resolveDir: fileURLToPath(new URL(".", page)), loader: "tsx",
  },
  bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic",
  external: ["./SitesPage", "../auth/AuthContext", "../lib/api", "../components/DashboardNotePickers"],
});
const require = createRequire(import.meta.url);
const module = { exports: {} };
new Function("require", "module", "window", compiled.outputFiles[0].text)(
  name => name.startsWith(".") ? {} : require(name), module, { getComputedStyle: element => element.style },
);
const { MatrixTable, matrixScrollableDetailsWidth } = module.exports;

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

test("only unpinned site columns count towards horizontal date offsets", () => {
  for (const [total, pinned, offset] of [[614, 614, 0], [614, 336, 278], [614, 76, 538], [476, 476, 0]]) {
    const values = { "--fixed-columns-width": total, "--pinned-columns-width": pinned };
    const style = { getPropertyValue: key => values[key] + "px" };
    assert.equal(matrixScrollableDetailsWidth({ style }), offset);
  }
});
