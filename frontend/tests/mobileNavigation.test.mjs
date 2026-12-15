import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const require = createRequire(import.meta.url);
const compiled = await build({
  entryPoints: [fileURLToPath(new URL("../src/layout/AppShell.tsx", import.meta.url))],
  bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic",
  external: ["../auth/AuthContext", "../messages/DashboardMessageCountContext"],
});

function renderShell(user, path) {
  const module = { exports: {} };
  function load(name) {
    if (name.endsWith("/AuthContext")) return { useAuth: () => ({ user }) };
    if (name.endsWith("/DashboardMessageCountContext")) return { useDashboardMessageCount: () => ({ count: 0 }) };
    return require(name);
  }
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(load, module, module.exports);
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(module.exports.AppShell)));
}

test("project managers can open navigation from the sites list and site detail header", () => {
  for (const path of ["/sites", "/sites/201"]) {
    const html = renderShell({ role: "project_manager", display_name: "CE" }, path);
    assert.match(html, /class="mobile-appshell-actions"[^>]*><button[^>]*aria-label="Menü öffnen"[^>]*aria-haspopup="dialog"/);
    assert.match(html, /<dialog[^>]*aria-label="Hauptnavigation"/);
    assert.match(html, /aria-label="Menü schließen"/);
    assert.match(html, /Angemeldet als CE/);
  }
});

test("the mobile menu respects the separate installer workspace and office access", () => {
  for (const path of ["/me/assignments", "/me/assignments/301"]) {
    assert.doesNotMatch(renderShell({ role: "monteur" }, path), /Menü öffnen/);
  }
  assert.doesNotMatch(renderShell({ role: "office", office_page_permissions: [] }, "/no-office-pages"), /Menü öffnen/);
  assert.match(renderShell({ role: "office", office_page_permissions: ["sites"] }, "/sites"), /Menü öffnen/);
});
