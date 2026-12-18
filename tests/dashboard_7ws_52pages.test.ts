import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = process.cwd();

test("7-Workspace / 52-Page Redesign Integrity, Endpoint Wiring, Zero Pill & Read-Only Guard", async () => {
  const { WORKSPACES, PAGE_MAP } = await import("../public/ui/nav_registry.js");
  assert.equal(WORKSPACES.length, 7);
  assert.equal(PAGE_MAP.size, 52);

  const html = fs.readFileSync(path.join(ROOT, "src", "dashboard.html"), "utf-8");
  const css = fs.readFileSync(path.join(ROOT, "public", "ui", "terminal.css"), "utf-8");
  const serverSrc = fs.readFileSync(path.join(ROOT, "server.ts"), "utf-8");
  const uiFiles = [
    "nav_registry.js",
    "core.js",
    "chart.js",
    "ws_command.js",
    "ws_market.js",
    "ws_research.js",
    "ws_validation_universe.js",
    "ws_ops_control.js",
    "app.js",
  ];

  // Zero static pill capsules in redesigned CSS
  assert.equal(/border-radius:\s*999/i.test(css), false, "CSS must not use pill capsules (999px)");

  // Preserved Firebase Sync anchor IDs
  for (const id of [
    "cloud-auth-status",
    "btn-cloud-signin",
    "btn-cloud-signout",
    "btn-cloud-save-ws",
    "btn-cloud-load-ws",
    "btn-cloud-save-snap",
    "cloud-snapshots-list",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing preserved Firebase cloud sync control: ${id}`);
  }

  // Extract all API endpoints called via apiGet/apiPost and ensure server.ts implements them
  const combinedJs = uiFiles
    .map((f) => fs.readFileSync(path.join(ROOT, "public", "ui", f), "utf-8"))
    .join("\n");

  const apiPaths = new Set<string>();
  for (const m of combinedJs.matchAll(/api(?:Get|Post)\(\s*["'`]([^"'`]+)["'`]/g)) {
    const clean = m[1].split("?")[0].replace(/\$\{[^}]+\}/g, ":param");
    if (clean.startsWith("/")) apiPaths.add(clean);
  }
  assert.ok(apiPaths.size >= 40, `Expected >= 40 integrated backend routes, found ${apiPaths.size}`);

  for (const p of apiPaths) {
    if (p.includes(":param")) {
      const prefix = p.split(":param")[0];
      assert.ok(serverSrc.includes(prefix), `Server route missing dynamic prefix for ${p}`);
    } else {
      const exactMatch = serverSrc.includes(`"${p}"`) || serverSrc.includes(`'${p}'`);
      const parentPrefix = p.split("/").slice(0, -1).join("/") + "/:";
      const paramMatch = parentPrefix.length > 2 && serverSrc.includes(parentPrefix);
      assert.ok(exactMatch || paramMatch, `Server route missing handler for ${p}`);
    }
  }

  // Strict zero broker execution boundary across UI + server
  assert.equal(
    /placeOrder|\/orders\b|modifyOrder|cancelOrder/i.test(html + "\n" + combinedJs),
    false,
    "UI must never reference broker order execution"
  );
});
