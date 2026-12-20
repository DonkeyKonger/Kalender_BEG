import assert from "node:assert/strict";
import test from "node:test";
import { bindMobileKiloViewport } from "../src/lib/mobileKiloViewport.ts";

test("the keyboard only moves a covered field and the results use the free side of the input", t => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  let resize;
  const frames = new Map();
  const overrides = {
    window: { visualViewport: viewport },
    requestAnimationFrame: callback => { frames.set(1, callback); return 1; },
    cancelAnimationFrame: id => frames.delete(id),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect() { resize = null; }
    },
  };
  for (const [key, value] of Object.entries(overrides)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
    globalThis[key] = value;
  }

  const backdrop = { style: {} };
  let above, available;
  const combo = {
    classList: { toggle: (_, value) => { above = value; } },
    style: { setProperty: (_, value) => { available = parseFloat(value); } },
  };
  const input = {
    getBoundingClientRect: () => ({ top: 320 - workspace.scrollTop, bottom: 364 - workspace.scrollTop }),
    closest: () => combo,
  };
  const workspace = Object.assign(new EventTarget(), {
    scrollTop: 0,
    querySelector: () => input,
    getBoundingClientRect: () => ({ top: 56, bottom: viewport.height - 60 }),
  });
  const release = bindMobileKiloViewport({ parentElement: backdrop, querySelector: () => workspace });
  workspace.dispatchEvent(new Event("focusin"));
  assert.equal(above, false);
  assert.equal(workspace.scrollTop, 0);

  viewport.height = 460;
  viewport.offsetTop = 42;
  viewport.dispatchEvent(new Event("resize"));
  viewport.dispatchEvent(new Event("scroll"));
  frames.get(1)();
  assert.deepEqual(backdrop.style, { top: "42px", height: "460px" });
  resize();
  assert.equal(above, true);
  assert.equal(workspace.scrollTop, 0, "an already visible input stays in place");

  viewport.height = 380;
  resize();
  assert.equal(workspace.scrollTop, 50, "only compensate for the overlap and 6px gap");
  assert.equal(available, 208);
  resize();
  workspace.dispatchEvent(new Event("input"));
  assert.equal(workspace.scrollTop, 50, "repeated layout and typing do not shift the form");

  workspace.scrollTop = 300;
  workspace.dispatchEvent(new Event("focusin"));
  assert.equal(input.getBoundingClientRect().top, 62);
  assert.equal(above, false);
  viewport.dispatchEvent(new Event("resize"));
  release();
  assert.equal(resize, null);
  assert.equal(frames.size, 0);
  viewport.dispatchEvent(new Event("scroll"));
  assert.equal(frames.size, 0);
});
