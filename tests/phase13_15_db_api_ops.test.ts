import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { db } from "../src/db.js";
import {
  checkNodeVersion,
  checkStoragePermissions,
  ensureEnvWithoutOverwrite,
  getOpsStatusReport,
  rotateLogFiles,
} from "../scripts/bnf-ops.mjs";

const ROOT = process.cwd();

test("Phase 13: Additive SQLite migrations preserve pre-existing tables and add all multi-asset audit tables", () => {
  const integrity = db.integrityCheck();
  assert.equal(integrity.ok, true);

  const migrations = db.listSchemaMigrations();
  assert.ok(migrations.length >= 2);
  assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-001-universe-mcx"));
  assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-002-raw-timestamps"));

  const counts = db.ping().counts || {};
  for (const tbl of [
    "raw_events",
    "history_candles",
    "scenario_cases",
    "outcome_attributions",
    "lifecycle_transitions",
    "instrument_universe_master",
    "mcx_contract_master",
    "raw_tick_audit",
    "tick_quality_ledger",
    "schema_migrations",
  ]) {
    assert.ok(tbl in counts, `Expected DB table count for ${tbl}`);
  }
});

test("Phase 12 & 14: Dashboard contains all 18 sections, telemetry IDs, safeStatus guard, and zero execution buttons", () => {
  const html = fs.readFileSync(path.join(ROOT, "src", "dashboard.html"), "utf-8");

  const requiredTabs = [
    "system-overview",
    "monitor",
    "structure",
    "liquidity",
    "futures",
    "options",
    "greeks",
    "orderflow",
    "auction",
    "scenarios",
    "evidence",
    "replay",
    "paper",
    "health",
    "settings",
    "nifty500",
    "sector-breadth",
    "commodities",
  ];
  for (const tab of requiredTabs) {
    assert.ok(html.includes(`data-tab="${tab}"`), `Missing dashboard nav tab ${tab}`);
    assert.ok(html.includes(`id="ws-${tab}"`), `Missing dashboard workspace panel ws-${tab}`);
  }

  assert.ok(html.includes("function safeStatus("), "Dashboard must include safeStatus() so undefined never renders as PASS");
  assert.ok(html.includes("Missing Greeks"), "Options view must visibly track missing Greeks count");
  assert.ok(html.includes("/reconciliation"), "Dashboard must fetch canonical /reconciliation endpoint");
  assert.ok(html.includes("/ticks/telemetry"), "Dashboard must fetch canonical /ticks/telemetry endpoint");
  assert.ok(html.includes("/universe/nifty500"), "Dashboard must fetch canonical /universe/nifty500 endpoint");
  assert.ok(html.includes("/commodities"), "Dashboard must fetch canonical /commodities endpoint");
  assert.equal(/placeOrder|modifyOrder|cancelOrder/i.test(html), false, "Read-only terminal must contain zero order execution logic");

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf-8")) as {
    scripts: { test: string; dev: string; start: string };
  };
  assert.ok(pkg.scripts.test.includes("tests/master_spec_regression.test.ts"), "package.json test script must include master_spec_regression.test.ts");
  assert.ok(pkg.scripts.test.includes("tests/phase1_reconciliation.test.ts"));
  assert.ok(pkg.scripts.test.includes("tests/phase13_15_db_api_ops.test.ts"));
});

test("Phase 15: Ops helper enforces Node >=22, non-destructive .env, 5MB log rotation, permissions & 4GB RAM telemetry", async () => {
  const nodeChk = checkNodeVersion();
  assert.equal(nodeChk.ok, true);
  assert.ok(nodeChk.major >= 22);

  const permChk = checkStoragePermissions();
  assert.equal(permChk.ok, true);

  // Temporary directory checks for .env non-overwrite and log rotation
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-ops-test-"));
  try {
    const exampleEnv = path.join(tmpDir, ".env.example");
    const targetEnv = path.join(tmpDir, ".env");
    fs.writeFileSync(exampleEnv, "ANGEL_API_KEY=\n", "utf-8");
    const created = ensureEnvWithoutOverwrite(targetEnv, exampleEnv);
    assert.equal(created.created, true);

    fs.writeFileSync(targetEnv, "ANGEL_API_KEY=USER_SECRET_KEEP\n", "utf-8");
    const preserved = ensureEnvWithoutOverwrite(targetEnv, exampleEnv);
    assert.equal(preserved.created, false);
    assert.ok(fs.readFileSync(targetEnv, "utf-8").includes("USER_SECRET_KEEP"));

    const logDir = path.join(tmpDir, "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const bigLog = path.join(logDir, "bnf_daemon.log");
    fs.writeFileSync(bigLog, "x".repeat(2048), "utf-8");
    const rot = rotateLogFiles(logDir, 1024, 2);
    assert.equal(rot.rotated.length, 1);
    assert.ok(fs.existsSync(path.join(logDir, "bnf_daemon.log.1")));
    assert.equal(fs.statSync(bigLog).size, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const status = await getOpsStatusReport();
  assert.equal(status.sqlite_integrity.toLowerCase(), "ok");
  assert.equal(status.ram_budget_target_mb, 4096);
  assert.equal(status.ram_within_4gb_target, true);
  assert.equal(status.lockfile_present, true);
});
