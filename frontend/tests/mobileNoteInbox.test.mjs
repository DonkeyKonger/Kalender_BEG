import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { build } from "esbuild";

// Execute the real Capacitor listeners without registering or messaging a real device.
async function harness() {
  const calls = { actions: [], events: [], listeners: {}, registered: [], stopped: 0 };
  const plugin = {
    addListener(event, callback) { calls.listeners[event] = callback; },
    checkPermissions: async () => ({ receive: "granted" }),
    requestPermissions: async () => ({ receive: "granted" }),
    register() { calls.listeners.registration({ value: "fake-device" }); },
    unregister() { calls.stopped++; },
  };
  const mocks = {
    "@capacitor/core": { Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" } },
    "@capacitor/push-notifications": { PushNotifications: plugin },
    "./api": {
      getApiBaseUrl: () => "/api",
      api: { registerPushDevice: async (data) => { calls.registered.push(data); return {}; } },
    },
  };
  const compiled = await build({
    stdin: {
      contents: `
        import { renderToStaticMarkup } from "react-dom/server";
        import { MobileNoteBubble } from "./src/components/MobileNoteInbox";
        export * from "./src/lib/pushNotifications";
        export const render = (note) => renderToStaticMarkup(<MobileNoteBubble note={note} />);
      `,
      resolveDir: process.cwd(), loader: "tsx",
    },
    bundle: true, write: false, format: "cjs", platform: "node", packages: "external",
    jsx: "automatic", loader: { ".css": "empty" }, external: ["./api", "../lib/api"],
  });
  const require = createRequire(import.meta.url);
  const module = { exports: {} };
  const window = {
    dispatchEvent: (event) => calls.events.push(event.type),
    location: { assign: (target) => calls.actions.push(target) },
  };
  new Function("require", "module", "exports", "window", "console", compiled.outputFiles[0].text)(
    (name) => name === "../lib/api" ? mocks["./api"] : mocks[name] ?? require(name),
    module, module.exports, window, { info() {}, warn() {} },
  );
  return { calls, ...module.exports };
}

test("Android routes note pushes to the inbox and refreshes the foreground badge", async () => {
  const { calls, initializePushNotifications, stopPushNotifications, MOBILE_NOTE_RECEIVED } = await harness();
  await Promise.all([initializePushNotifications({ id: 21 }), initializePushNotifications({ id: 21 })]);
  assert.deepEqual(calls.registered, [{ platform: "android", token: "fake-device" }]);
  for (const type of ["dashboard_note", "plan_update", "measurement_reviewed"]) {
    calls.listeners.pushNotificationReceived({ data: { type } });
    calls.listeners.pushNotificationActionPerformed({ notification: { data: { type } } });
  }
  assert.deepEqual(calls.events, [MOBILE_NOTE_RECEIVED]);
  assert.deepEqual(calls.actions, ["/me/assignments?messages=1", "/me/assignments", "/me/assignments"]);
  await stopPushNotifications();
  calls.listeners.registration({ value: "late-token" });
  assert.equal(calls.stopped, 1);
  assert.equal(calls.registered.length, 1);
  await initializePushNotifications({ id: 22 });
  assert.equal(calls.registered.length, 2);
});

test("mobile notes retain context and paragraphs and completed messages remain legible", async () => {
  const { render } = await harness();
  const note = {
    text: "Zeile 1\n<test>", sender: "Büro", site_number: "8048", site_name: "Museum",
    assigned_at: "2026-12-20T18:45:00Z", due_date: "2026-12-24", completed: false,
  };
  const html = render(note);
  assert.match(html, /Büro/);
  assert.match(html, /8048 · Museum/);
  assert.match(html, /Zeile 1\n&lt;test&gt;/);
  assert.match(html, /Fällig am 24\.12\.2026/);
  const completed = render({ ...note, completed: true });
  assert.match(completed, /mobile-site-note-bubble is-completed/);
  assert.match(completed, /Abgeschlossen/);
  assert.match(completed, /Zeile 1/);
  assert.doesNotMatch(completed, /Fällig am/);
});
