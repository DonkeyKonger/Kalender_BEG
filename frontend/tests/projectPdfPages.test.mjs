import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { bufferedArea, clearDetail, covers, rasterScale, visibleArea, watchPdfDetail } from "../src/components/projectPdf/pdfDetail.ts";
import { isPdfZoomWheel } from "../src/components/projectPdf/zoom.ts";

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
  assert.match(componentSource, /raster\.current\?\.task\.cancel\(\)/);
  assert.match(componentSource, /stopDetail\?\.\(\)/);
  assert.match(componentSource, /canvas\.width = 0;\s*canvas\.height = 0;/);
  assert.match(componentSource, /data-pdf-page=\{pageNumber\}/);
  assert.match(componentSource, /data-pdf-thumb=\{thumbnail \? "" : undefined\}/);
});

test("selectable PDF.js text and viewer overlays share the page coordinate system", () => {
  assert.match(componentSource, /new loadedPdf\.pdfjs\.TextLayer/);
  assert.match(componentSource, /className="textLayer"/);
  assert.match(componentSource, /"--total-scale-factor", String\(TEXT_LAYER_SCALE \* page\.userUnit\)/);
  assert.match(componentSource, /textContainer\.style\.transform = .*scale\(\$\{scale \/ TEXT_LAYER_SCALE\}\)/);
  assert.match(componentSource, /renderOverlay\(pageNumber, size\.width, size\.height, scale, thumbnail\)/);
  assert.match(styles, /\.pdf-pages \.textLayer :is\(span, br\)[\s\S]*user-select:\s*text;/);
  assert.match(styles, /\.pdf-pages \.textLayer ::selection[\s\S]*background:/);
});

test("A4 renders at display resolution and large zooms reuse a bounded A0 overview", () => {
  const normal = { width: 595, height: 842 };
  const plan = { width: 3370, height: 2384 };
  assert.equal(rasterScale(normal, 8 / 3), 8 / 3);
  assert.equal(rasterScale(plan, 1), 1);
  const capped = rasterScale(plan, 16 / 3);
  assert.equal(capped, rasterScale(plan, 32 / 3));
  assert.ok(capped * capped * plan.width * plan.height <= 4_000_001);
  assert.equal(rasterScale({ width: 10000, height: 50 }, 1), 4096 / 10000);
});

test("detail only draws the visible region in device pixels, including fractional and rotated page edges", () => {
  const size = { width: 12000.3, height: 18000.2 };
  const visible = clip => visibleArea(size, clip, 2);
  assert.equal(visible({ left: 0, top: -1100, right: 950, bottom: -1 }), null);
  assert.equal(visible({ left: 12001, top: 0, right: 13000, bottom: 240 }), null);
  const first = visible({ left: -22, top: -16, right: 982.4, bottom: 700 });
  assert.deepEqual(first, { x: 0, y: 0, width: 1965, height: 1400, scale: 2 });
  const edge = visible({ left: 11200.1, top: 17410.7, right: 13000, bottom: 19000 });
  assert.deepEqual(edge, { x: 22400, y: 34821, width: 1601, height: 1180, scale: 2 });
  const buffer = bufferedArea(size, edge);
  assert.equal(buffer.x + buffer.width, Math.ceil(size.width * 2));
  assert.equal(buffer.y + buffer.height, Math.ceil(size.height * 2));
  assert.ok(covers(buffer, edge));
  assert.ok(!covers(buffer, first));
});

test("small pans reuse the full-resolution buffer and new device ratios invalidate it", () => {
  const size = { width: 17975, height: 12714 };
  const at = (x, ratio = 2) => visibleArea(size, { left: x, top: 1500, right: x + 1200, bottom: 2300 }, ratio);
  const buffer = bufferedArea(size, at(3400));
  assert.equal(buffer.scale, 2);
  assert.ok(covers(buffer, at(3430)));
  assert.ok(!covers(buffer, at(4100)));
  assert.ok(!covers(buffer, at(3400, 1)));
});

test("the detail never exceeds the area or edge limit, even with very wide high-DPI screens", () => {
  const size = { width: 60000, height: 60000 };
  for (const [width, height] of [[5600, 2920], [12000, 640], [800, 14000], [4000, 4000], [1900, 1180]]) {
    const clip = { left: 50.7, top: 55.1, right: width + 50.7, bottom: height + 55.1 };
    const visible = visibleArea(size, clip, 2);
    const buffer = bufferedArea(size, visible);
    assert.ok(covers(buffer, visible));
    assert.ok(buffer.width * buffer.height <= 16_000_000);
    assert.ok(Math.max(buffer.width, buffer.height) <= 8192);
    assert.ok(buffer.width / buffer.scale >= width && buffer.height / buffer.scale >= height);
  }
});

test("stale PDF draws cannot replace the last sharp patch and leaving the page releases the canvases", async t => {
  let left = -1000, shown, frame, timer;
  const tasks = [];
  const root = Object.assign(new EventTarget(), {
    clientWidth: 1000, clientHeight: 500, getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  const host = {
    getBoundingClientRect: () => ({ left, top: -600 }),
    append: canvas => { shown = canvas; }, querySelector: () => shown,
  };
  const globals = {
    document: { createElement: () => ({ style: {}, remove() { if (shown === this) shown = null; } }) },
    window: Object.assign(new EventTarget(), {
      setTimeout(fn) { timer = fn; return 1; }, clearTimeout() { timer = null; },
    }),
    requestAnimationFrame(fn) { frame = fn; return 1; }, cancelAnimationFrame() { frame = null; },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
    globalThis[key] = value;
  }
  const page = { render(options) {
    const task = { ...options, ...Promise.withResolvers(), cancel() { this.cancelled = true; } };
    tasks.push(task);
    return task;
  } };
  function pan(x) {
    left = -x;
    root.dispatchEvent(new Event("scroll"));
    frame();
    timer?.();
  }
  const stop = watchPdfDetail(host, root, page, { width: 14000, height: 9000 }, 2, 1);
  pan(1000);
  // The screen centre must show the same plan coordinates with or without overscan.
  const { canvas, transform } = tasks[0];
  assert.deepEqual(transform.slice(0, 4), [2, 0, 0, 2]);
  assert.equal((canvas.width / 2 - transform[4]) / 2, 1500);
  assert.equal((canvas.height / 2 - transform[5]) / 2, 850);
  tasks[0].resolve();
  await Promise.resolve();
  assert.equal(shown, tasks[0].canvas);
  pan(1030);
  assert.equal(tasks.length, 1);
  pan(3000);
  pan(5000);
  assert.equal(tasks[1].cancelled, true);
  tasks[1].resolve();
  await Promise.resolve();
  assert.equal(shown, tasks[0].canvas);
  tasks[2].resolve();
  await Promise.resolve();
  assert.equal(shown, tasks[2].canvas);
  assert.equal(tasks[0].canvas.width, 0);
  pan(15000);
  assert.equal(shown, null);
  assert.equal(tasks[2].canvas.width, 0);
  pan(4000);
  stop();
  clearDetail(host);
  tasks[3].resolve();
  await Promise.resolve();
  assert.equal(tasks[3].canvas.width, 0);
  assert.equal(shown, null);
});

test("live text selection uses the active marker and the same opacity as the saved overlay", () => {
  assert.match(viewerSource, /marking = canEdit && tool === "highlight"/);
  assert.match(viewerSource, /marking \? "pp-body is-marking" : "pp-body"/);
  assert.match(viewerSource, /"--pp-marker": prefs\.marker/);
  assert.match(viewerStyles, /\.is-marking \.textLayer ::selection\s*\{[^}]*var\(--pp-marker\) var\(--pp-marker-opacity\)/);
  assert.match(viewerStyles, /\.pp-marks \[data-kind=highlight\]\s*\{\s*opacity: var\(--pp-marker-opacity\)/);
});

test("Option + vertical scrolling zooms PDFs on macOS only, preserving normal scrolling and Ctrl/Command", () => {
  const mac = { platform: "MacIntel", maxTouchPoints: 0 };
  const wheel = { deltaY: 3, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  const ipad = { ...mac, maxTouchPoints: 5 };
  const windows = { platform: "Win32", maxTouchPoints: 0 };
  const linux = { platform: "Linux x86_64", maxTouchPoints: 0 };
  for (const device of [mac, ipad, windows, linux]) {
    assert.equal(isPdfZoomWheel(wheel, device), false);
    assert.equal(isPdfZoomWheel({ ...wheel, ctrlKey: true }, device), true);
    assert.equal(isPdfZoomWheel({ ...wheel, metaKey: true }, device), true);
    for (const deltaY of [-0.5, 120]) {
      assert.equal(isPdfZoomWheel({ ...wheel, altKey: true, deltaY }, device), device === mac);
    }
  }
  assert.equal(isPdfZoomWheel({ ...wheel, altKey: true, deltaY: 0 }, mac), false);
  assert.equal(isPdfZoomWheel({ ...wheel, altKey: true, shiftKey: true }, mac), false);
});

test("hand panning and modified-wheel zoom remain explicit viewer interactions", () => {
  assert.match(componentSource, /if \(!isPdfZoomWheel\(event\)\) return;\s*event\.preventDefault\(\)/);
  assert.match(componentSource, /onZoomRef\.current/);
  assert.match(componentSource, /setPointerCapture\(event\.pointerId\)/);
  assert.match(componentSource, /scrollLeft = drag\.left/);
  assert.match(styles, /\.pdf-pages\.is-hand \.pdf-pages__viewport[\s\S]*cursor:\s*grab;/);
});
