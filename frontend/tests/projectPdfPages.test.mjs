import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [componentSource, styles, viewerSource, viewerStyles] = await Promise.all([
  readFile(new URL("../src/components/projectPdf/PdfPages.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/projectPdf/PdfPages.css", import.meta.url), "utf8"),
  readFile(new URL("../src/components/projectPdf/ProjectPdfViewer.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/projectPdf/ProjectPdfViewer.css", import.meta.url), "utf8"),
]);

test("project PDF pages use the compatible worker without transferring caller-owned version data", () => {
  assert.match(componentSource, /loadCompatiblePdfJs\(\)/);
  assert.match(componentSource, /const privateData = data\.slice\(\)/);
  assert.match(componentSource, /getDocument\(\{ data: privateData \}\)/);
  assert.match(componentSource, /loadingTask\?\.destroy\(\)/);
});

test("the viewer ignores a cancel event bubbling from the PDF attachment picker", () => {
  const cancel = viewerSource.match(/onCancel=\{event => \{([^}]*)\}/)?.[1] ?? "";
  assert.match(cancel, /if \(event\.target !== event\.currentTarget\) return;\s*event\.preventDefault\(\)/);
});

test("right-click uses the usual tool switch and leaves the pointer's native context menu available", () => {
  const menu = viewerSource.match(/onContextMenu=\{event => \{([^}]*)\}/)?.[1] ?? "";
  assert.match(menu, /tool === "select".*return;/);
  assert.match(menu, /event\.preventDefault\(\)[\s\S]*selectTool\("select"\)/);
  assert.match(viewerSource, /onPointerDownCapture=.*macControlClick\(event\).*stopPropagation\(\)/);
  assert.match(viewerSource, /if \(!marking \|\| event\.button !== 0 \|\| macControlClick\(event\)\) return;/);
});

test("continuous pages and thumbnails render only near their scroll viewport", () => {
  assert.match(componentSource, /new IntersectionObserver/);
  assert.match(componentSource, /usePageObserver\(thumbnailRailRef, "450px 0px"\)/);
  assert.match(componentSource, /usePageObserver\(viewportRef, "1400px 700px"\)/);
  assert.match(componentSource, /behavior: "instant"/);
  assert.match(componentSource, /renderTask\?\.cancel\(\)/);
  assert.match(componentSource, /canvas\.width = 0;\s*canvas\.height = 0;/);
  assert.match(componentSource, /data-pdf-page=\{pageNumber\}/);
  assert.match(componentSource, /data-pdf-thumb=\{thumbnail \? "" : undefined\}/);
});

test("selectable PDF.js text and viewer overlays share the page coordinate system", () => {
  assert.match(componentSource, /new loadedPdf\.pdfjs\.TextLayer/);
  assert.match(componentSource, /className="textLayer"/);
  assert.match(componentSource, /"--total-scale-factor": String\(scale\)/);
  assert.match(componentSource, /renderOverlay\(pageNumber, size\.width, size\.height, scale, thumbnail\)/);
  assert.match(styles, /\.pdf-pages \.textLayer :is\(span, br\)[\s\S]*user-select:\s*text;/);
  assert.match(styles, /\.pdf-pages \.textLayer ::selection[\s\S]*background:/);
});

test("live text selection uses the active marker and the same opacity as the saved overlay", () => {
  assert.match(viewerSource, /marking = canEdit && tool === "highlight"/);
  assert.match(viewerSource, /marking \? "pp-body is-marking" : "pp-body"/);
  assert.match(viewerSource, /"--pp-marker": prefs\.marker/);
  assert.match(viewerStyles, /\.is-marking \.textLayer ::selection\s*\{[^}]*var\(--pp-marker\) var\(--pp-marker-opacity\)/);
  assert.match(viewerStyles, /\.pp-marks \[data-kind=highlight\]\s*\{\s*opacity: var\(--pp-marker-opacity\)/);
});

test("hand panning and modified-wheel zoom remain explicit viewer interactions", () => {
  assert.match(componentSource, /if \(!event\.ctrlKey && !event\.metaKey\) return;/);
  assert.match(componentSource, /event\.preventDefault\(\)/);
  assert.match(componentSource, /onZoomRef\.current/);
  assert.match(componentSource, /setPointerCapture\(event\.pointerId\)/);
  assert.match(componentSource, /scrollLeft = drag\.left/);
  assert.match(styles, /\.pdf-pages\.is-hand \.pdf-pages__viewport[\s\S]*cursor:\s*grab;/);
});
