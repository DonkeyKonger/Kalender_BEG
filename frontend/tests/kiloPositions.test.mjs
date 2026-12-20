import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundled = await build({
  entryPoints: [resolve(frontendRoot, "src/lib/kiloPositions.ts")],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
});
const runtimeModule = { exports: {} };
new Function("require", "module", "exports", bundled.outputFiles[0].text)(
  createRequire(import.meta.url),
  runtimeModule,
  runtimeModule.exports,
);
const {
  KILO_POSITION_ROW_COUNT,
  buildKiloPositionSubmissionRows,
  calculateKiloPositionWeights,
  createEmptyKiloPositionRows,
  formatExactWeight,
  prepareKiloPositionCatalog,
  searchKiloPositionCatalog,
} = runtimeModule.exports;

const sitePageSource = await readFile(new URL("../src/pages/SiteDetailPage.tsx", import.meta.url), "utf8");
const dialogSource = await readFile(new URL("../src/components/KiloPositionDialog.tsx", import.meta.url), "utf8");
const dialogStyles = await readFile(new URL("../src/components/KiloPositionDialog.css", import.meta.url), "utf8");
const apiSource = await readFile(new URL("../src/lib/api.ts", import.meta.url), "utf8");

function catalog(rows) {
  return {
    revision: "revision-1",
    casefold: { A: "a", B: "b", S: "s", R: "r", K: "k", M: "m", "ß": "ss" },
    rows,
  };
}

function article(articleNumber, description, options = {}) {
  return {
    article_number: articleNumber,
    description,
    search_text: options.searchText ?? description.toLowerCase(),
    unit: options.unit ?? "MTR",
    weight_kg: "weight" in options ? options.weight : "1",
    weight_basis: "basis" in options ? options.basis : "1",
  };
}

test("kilo catalog search reuses casefolded literal matching and a prepared local index", () => {
  const source = catalog([
    article("A-01", "Rinne", { searchText: "rinne sonderwert [a+b]" }),
    article("B-02", "Maßband", { searchText: "massband" }),
  ]);
  const prepared = prepareKiloPositionCatalog(source);

  assert.equal(prepared.searchRows.length, 2);
  assert.deepEqual(searchKiloPositionCatalog(prepared, "Sonderwert [A+B]").map((row) => row.article_number), ["A-01"]);
  assert.deepEqual(searchKiloPositionCatalog(prepared, "A-01").map((row) => row.description), ["Rinne"]);
  assert.deepEqual(searchKiloPositionCatalog(prepared, "", 1).map((row) => row.article_number), ["A-01"]);
});

test("kilo weights stay exact until commercial two-place display rounding", () => {
  const source = prepareKiloPositionCatalog(catalog([
    article("TINY", "Kleinteil", { weight: "0.0000004", basis: "1" }),
    article("HALF-UP", "Aufrunden", { weight: "0.005", basis: "1" }),
    article("HALF-DOWN", "Abrunden", { weight: "0.004", basis: "1" }),
    article("KNOWN", "Kabelrinne", { weight: "132.131", basis: "100" }),
    article("UNKNOWN", "Ohne Gewicht", { weight: null, basis: null }),
  ]));
  const tinyRows = [
    { articleNumber: "TINY", description: "Kleinteil", quantity: "1" },
    { articleNumber: "TINY", description: "Kleinteil", quantity: "1" },
  ];
  const tiny = calculateKiloPositionWeights(tinyRows, source);

  assert.equal(formatExactWeight(tiny.lineWeights[0]), "0,00");
  assert.equal(formatExactWeight(tiny.lineWeights[1]), "0,00");
  assert.equal(formatExactWeight(tiny.total), "0,00", "the total uses unrounded line weights");

  const rounding = calculateKiloPositionWeights([
    { articleNumber: "HALF-UP", description: "Aufrunden", quantity: "1" },
    { articleNumber: "HALF-DOWN", description: "Abrunden", quantity: "1" },
  ], source);
  assert.equal(formatExactWeight(rounding.lineWeights[0]), "0,01");
  assert.equal(formatExactWeight(rounding.lineWeights[1]), "0,00");
  assert.equal(formatExactWeight(rounding.total), "0,01", "the total rounds only after summing exact values");

  const mixed = calculateKiloPositionWeights([
    { articleNumber: "KNOWN", description: "Kabelrinne", quantity: "10" },
    { articleNumber: "UNKNOWN", description: "Ohne Gewicht", quantity: "2" },
  ], source);
  assert.equal(formatExactWeight(mixed.lineWeights[0]), "13,21");
  assert.equal(formatExactWeight(mixed.lineWeights[1]), "-");
  assert.equal(formatExactWeight(mixed.total), "13,21");
  assert.equal(mixed.unknownCount, 1);
  assert.equal(formatExactWeight(null), "-");
});

test("submission preserves visual row positions across gaps and enforces the API decimal limits", () => {
  const source = prepareKiloPositionCatalog(catalog([
    article("A-01", "Rinne"),
    article("B-02", "Bogen"),
  ]));
  const rows = createEmptyKiloPositionRows();
  rows[2] = { articleNumber: "A-01", description: "Rinne", quantity: "1,250000" };
  rows[8] = { articleNumber: "B-02", description: "Bogen", quantity: "9999999999.123456" };

  assert.equal(rows.length, KILO_POSITION_ROW_COUNT);
  assert.deepEqual(buildKiloPositionSubmissionRows(rows, source), {
    ok: true,
    rows: [
      { position: 3, article_number: "A-01", quantity: "1.250000" },
      { position: 9, article_number: "B-02", quantity: "9999999999.123456" },
    ],
  });

  for (const quantity of ["0", "1.1234567", "10000000000", "1.2.3"]) {
    const invalid = createEmptyKiloPositionRows();
    invalid[0] = { articleNumber: "A-01", description: "Rinne", quantity };
    const result = buildKiloPositionSubmissionRows(invalid, source);
    assert.equal(result.ok, false, quantity);
    assert.match(result.error, /10 Vorkomma- und 6 Nachkommastellen/);
  }
});

test("desktop entry is limited to the semantic v2 standard child and refreshes that listing", () => {
  assert.match(sitePageSource, /standardFolderKey: item\.standard_folder_key \?\? null/);
  assert.match(sitePageSource, /folder\.folder_key === "aufmass"\s*&& currentLevel\?\.standardFolderKey === "kilopositionen"/);
  assert.match(sitePageSource, /<span>Kilopositionen erfassen<\/span>/);
  assert.match(sitePageSource, /projectLabel=\{site\.name\}/);
  assert.match(sitePageSource, /refreshKiloPositionListing\(currentLevel\.itemId\)/);
});

test("dialog loads the price-free catalog once, supports keyboard search and refreshes only on conflict", () => {
  assert.match(apiSource, /kiloPositionPath\(target\)\}\/catalog\$\{refresh\}/);
  assert.match(apiSource, /\/me\/assignments\/.*target\.assignmentId.*\/kilo-positions/);
  assert.match(apiSource, /\/sites\/.*target\.siteId.*\/kilo-positions/);
  assert.match(apiSource, /const refresh = options\.refresh \? "\?refresh=true" : ""/);
  assert.match(dialogSource, /api\.kiloPositionCatalog\(target, \{ signal: controller\.signal \}\)/);
  assert.match(dialogSource, /api\.kiloPositionCatalog\(target, \{ refresh: true \}\)/);
  assert.match(dialogSource, /api\.createKiloPosition\(target,/);
  assert.match(dialogSource, /event\.key === "ArrowDown" \|\| event\.key === "ArrowUp"/);
  assert.match(dialogSource, /event\.key === "Enter"/);
  assert.match(
    dialogSource,
    /description: exactArticle\?\.description \?\? ""/,
    "an exactly typed article number immediately fills its visible short description",
  );
  assert.match(
    dialogSource,
    /suggestions\.length === 1[\s\S]*?suggestions\[0\]/,
    "Enter selects an unambiguous search result without requiring an arrow key first",
  );
  assert.match(dialogSource, /role="combobox"/);
  assert.match(dialogSource, /maxLength=\{80\}/);
  assert.match(dialogSource, /maxLength=\{17\}/);
  assert.doesNotMatch(dialogSource, /net_price|Preis/);
});

test("kilo sheet has a narrow card layout without a fixed paper width", () => {
  assert.match(dialogStyles, /@media \(max-width: 720px\)[\s\S]*?\.kilo-position-paper \{[\s\S]*?min-width: 0;/);
  assert.match(dialogStyles, /\.kilo-position-table tbody tr \{[\s\S]*?display: grid;/);
  assert.match(dialogStyles, /\.kilo-position-suggestions \{[\s\S]*?position: fixed;/);
  assert.match(dialogStyles, /\.kilo-position-paper-heading \{[\s\S]*?display: grid;/);
});
