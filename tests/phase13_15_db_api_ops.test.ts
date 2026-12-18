import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { db, ResearchDatabase } from "../src/db.js";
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

test("Phase 12 & 14: Dashboard contains 7 workspaces / 52 pages, safeStatus guard, canonical endpoints, and zero execution buttons", async () => {
  const html = fs.readFileSync(path.join(ROOT, "src", "dashboard.html"), "utf-8");
  const uiFiles = ["core.js", "chart.js", "ws_command.js", "ws_market.js", "ws_research.js", "ws_validation_universe.js", "ws_ops_control.js", "app.js"]
    .map((f) => fs.readFileSync(path.join(ROOT, "public", "ui", f), "utf-8"))
    .join("\n");
  const combined = html + "\n" + uiFiles;

  const { WORKSPACES } = await import("../public/ui/nav_registry.js");
  assert.equal(WORKSPACES.length, 7, "Terminal must contain 7 workspaces");
  const requiredPages = WORKSPACES.flatMap((w: { pages: Array<{ id: string }> }) => w.pages.map((p) => p.id));
  assert.equal(requiredPages.length, 52, "Terminal must contain 52 views");
  for (const page of requiredPages) {
    assert.ok(html.includes(`data-nav-page="${page}"`), `Missing dashboard nav page ${page}`);
    assert.ok(html.includes(`id="page-${page}"`), `Missing dashboard page view page-${page}`);
  }

  assert.ok(combined.includes("function safeStatus("), "Dashboard must include safeStatus() so undefined never renders as PASS");
  assert.ok(combined.includes("NO SAMPLE"), "Dashboard must enforce NO SAMPLE when sample size is zero");
  assert.ok(combined.includes("/market-data"), "Dashboard must fetch canonical /market-data endpoint");
  assert.ok(combined.includes("/ticks/telemetry"), "Dashboard must fetch canonical /ticks/telemetry endpoint");
  assert.ok(combined.includes("/engines"), "Dashboard must fetch canonical /engines endpoint");
  assert.ok(combined.includes("/scenarios"), "Dashboard must fetch canonical /scenarios endpoint");
  assert.ok(combined.includes("/psychology"), "Dashboard must fetch canonical /psychology endpoint");
  assert.equal(/placeOrder|\/orders\b|modifyOrder|cancelOrder/i.test(combined), false, "Read-only terminal must contain zero order execution logic");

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

test("Phase 8: Fresh SQLite initialization, legacy schema upgrade, and null/UNKNOWN round-trip preservation", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-phase8-db-"));
  try {
    // 1. Brand-new empty DB initialization
    const freshPath = path.join(tmpDir, "fresh.sqlite");
    const freshDb = new ResearchDatabase(freshPath);
    try {
      assert.equal(freshDb.integrityCheck().ok, true);
      assert.equal(freshDb.getLastError(), null);
      const migrations = freshDb.listSchemaMigrations();
      assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-001-universe-mcx"));
      assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-002-raw-timestamps"));
      assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-003-engine-ledger-provenance"));
      assert.ok(migrations.some((m) => m.migration_id === "2026-12-17-004-purge-unexecuted-engine-ledger"));

      // Verify null / UNKNOWN roundtrip preservation
      freshDb.insertRawEvents([
        {
          event_id: "raw_null_test_1",
          asset_class: "SPOT",
          instrument: "BANKNIFTY-SPOT",
          timestamp: "2026-12-17T09:15:00.000Z",
          open: 52000,
          high: 52010,
          low: 51990,
          close: 52005,
          volume: null,
          oi: null,
          bid: null,
          ask: null,
          quality: "UNKNOWN",
          source: "TEST_ROUNDTRIP",
        },
      ]);
      const loadedRaw = freshDb.loadRecentRawEvents(10);
      assert.equal(loadedRaw.length, 1);
      assert.equal(loadedRaw[0].volume, null, "Null volume must stay null on round-trip");
      assert.equal(loadedRaw[0].oi, null, "Null OI must stay null on round-trip");
      assert.equal(loadedRaw[0].quality, "UNKNOWN", "UNKNOWN quality must stay UNKNOWN on round-trip");

      freshDb.saveSectorIndexWeights([
        {
          sector: "TEST_UNKNOWN_SECTOR",
          index_id: "NIFTY_500",
          member_count: 5,
          total_weight: null,
          weight_source: "UNKNOWN",
          updated_at: "2026-12-17T09:15:00.000Z",
        },
      ]);
      const loadedWeights = freshDb.loadSectorIndexWeights();
      assert.equal(loadedWeights[0].total_weight, null);
      assert.equal(loadedWeights[0].weight_source, "UNKNOWN");
    } finally {
      freshDb.close();
    }

    // 2. Legacy pre-migration schema DB upgrade (preserves real rows, purges legacy 0/0 fake rows)
    const legacyPath = path.join(tmpDir, "legacy.sqlite");
    const rawConn = new DatabaseSync(legacyPath);
    rawConn.exec(`
      CREATE TABLE raw_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        asset_class TEXT NOT NULL,
        instrument TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        receive_time TEXT,
        open REAL, high REAL, low REAL, close REAL NOT NULL,
        volume REAL, oi REAL, bid REAL, ask REAL,
        bid_size REAL, ask_size REAL, trade_price REAL, trade_size REAL,
        source TEXT, evidence TEXT,
        UNIQUE(asset_class, instrument, timestamp)
      );
      CREATE TABLE active_signals (
        signal_id TEXT PRIMARY KEY,
        instrument TEXT NOT NULL,
        direction TEXT NOT NULL,
        signal_time TEXT NOT NULL,
        entry REAL NOT NULL,
        stop_loss REAL NOT NULL,
        targets_json TEXT NOT NULL,
        zone TEXT, depth_status TEXT,
        state TEXT NOT NULL
      );
      CREATE TABLE engine_execution_ledger (
        ledger_id TEXT PRIMARY KEY,
        recorded_at TEXT NOT NULL,
        engine_id TEXT NOT NULL,
        asset_universe TEXT NOT NULL,
        execution_state TEXT NOT NULL,
        execution_count INTEGER NOT NULL,
        failure_count INTEGER NOT NULL,
        error_or_blocker TEXT
      );
      INSERT INTO raw_events (asset_class, instrument, timestamp, close) VALUES ('SPOT', 'NIFTY-SPOT', '2026-12-16T09:15:00.000Z', 24000);
      INSERT INTO active_signals (signal_id, instrument, direction, signal_time, entry, stop_loss, targets_json, state)
        VALUES ('SIG_LEGACY_1', 'BANKNIFTY-FUT', 'BULLISH', '2026-12-16T09:20:00.000Z', 52000, 51900, '[52100]', 'ACTIVE');
      INSERT INTO engine_execution_ledger VALUES ('FAKE_0_0', '2026-12-16T09:00:00.000Z', 'E04', 'INDEX', 'IMPLEMENTED', 0, 0, '');
      INSERT INTO engine_execution_ledger VALUES ('REAL_3_0', '2026-12-16T09:15:00.000Z', 'E01', 'INDEX', 'IMPLEMENTED', 3, 0, '');
    `);
    rawConn.close();

    const upgradedDb = new ResearchDatabase(legacyPath);
    try {
      assert.equal(upgradedDb.integrityCheck().ok, true);
      assert.equal(upgradedDb.getLastError(), null);
      assert.equal(upgradedDb.loadRecentRawEvents(10).length, 1);
      assert.equal(upgradedDb.loadActiveSignals().length, 1);
      const ledger = upgradedDb.loadEngineExecutionLedger(50);
      assert.equal(ledger.some((r) => r.ledger_id === "FAKE_0_0"), false, "Legacy 0/0 fake row must be purged by migration 004");
      assert.equal(ledger.some((r) => r.ledger_id === "REAL_3_0"), true, "Real legacy engine execution row must survive migration");
    } finally {
      upgradedDb.close();
    }

    // Re-open idempotently
    const reopenedDb = new ResearchDatabase(legacyPath);
    try {
      assert.equal(reopenedDb.integrityCheck().ok, true);
      const migs = reopenedDb.listSchemaMigrations();
      assert.ok(migs.length >= 5);
      assert.ok(migs.some((m) => m.migration_id === "2026-12-18-005-psychology-intelligence-tables"));
    } finally {
      reopenedDb.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

