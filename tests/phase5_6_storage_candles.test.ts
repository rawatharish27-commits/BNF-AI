import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ResearchDatabase } from "../src/db.js";
import { buildDeterministicCandles, getBarCompletionStatus, resampleBars, store } from "../src/store.js";
import type { RawRow } from "../src/types.js";

test("Phase 5: SQLite ledgers, storage stats, retention preserves immutable ledgers, and recovery check", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-phase5-"));
  const dbPath = path.join(tmpDir, "phase5_test.sqlite");
  const backupDir = path.join(tmpDir, "backups");
  fs.mkdirSync(backupDir, { recursive: true });

  const testDb = new ResearchDatabase(dbPath);
  try {
    const nowIso = new Date().toISOString();

    testDb.insertDecisionLedger({
      decision_id: "DEC_TEST_1",
      underlying: "NIFTY",
      timeframe: "5m",
      verdict: "BULLISH_BIAS",
      bias: "BULLISH",
      regime: "TRENDING_UP",
      confidence: 78,
      generated_at: nowIso,
      payload_json: JSON.stringify({ test: true }),
    });
    assert.equal(testDb.loadDecisionLedger(10).length, 1);

    testDb.insertEvidenceLedger([
      {
        evidence_id: "EV_TEST_1",
        signal_id: "SIG_TEST_1",
        module_id: "P1",
        group_id: "STRUCTURE",
        direction: "BULLISH",
        status: "OBSERVED",
        weight: 0.85,
        evaluated_at: nowIso,
        detail: "Bullish BOS observed",
        payload_json: JSON.stringify({ score: 85 }),
      },
    ]);
    assert.equal(testDb.loadEvidenceLedger(10).length, 1);

    const insertedSig = testDb.insertSignalLedger({
      signal_id: "SIG_TEST_1",
      underlying: "NIFTY",
      instrument: "NIFTY-FUT",
      asset_class: "FUTURES",
      direction: "BULLISH",
      timeframe: "5m",
      signal_time: nowIso,
      methodology_version: "2.6.0",
      state: "GENERATED",
      target_prices_json: JSON.stringify([24650, 24720]),
      stop_loss: 24420,
      risk_points: 80,
      quantity: 75,
      payload_json: JSON.stringify({
        duplicate_identity: { dedupe_hash: "abc123def456", scenario_id: "S03" },
        validated_trade_plan: { planned_entry: 24500, scenario_id: "S03", validation: { passed: true } },
      }),
    });
    assert.equal(insertedSig, true);
    testDb.updateSignalLedgerState("SIG_TEST_1", "MATH_VALIDATED", { verified_by: "TEST" });
    const sigs = testDb.loadSignalLedger(10);
    assert.equal(sigs.length, 1);
    assert.equal(sigs[0].state, "MATH_VALIDATED");
    assert.equal(sigs[0].dedupe_hash, "abc123def456");
    assert.equal(sigs[0].math_validated, true);
    assert.equal(sigs[0].entry_price, 24500);
    assert.equal(sigs[0].target_price, 24650);

    const insertedPaper = testDb.insertPaperLedger({
      trade_id: "TRD_TEST_1",
      signal_id: "SIG_TEST_1",
      instrument: "NIFTY-FUT",
      asset_class: "FUTURES",
      direction: "LONG",
      entry_time: nowIso,
      entry_price: 24502,
      exit_time: null,
      exit_price: null,
      pnl_points: null,
      pnl_amount: null,
      outcome: "PENDING",
      lifecycle_state: "PAPER_OPEN",
      metadata_json: JSON.stringify({ note: "Phase 5 test" }),
    });
    assert.equal(insertedPaper, true);
    assert.equal(testDb.loadPaperLedger(10).length, 1);

    testDb.insertCalibrationStore({
      calibration_id: "CAL_S03_NIFTY",
      method_name: "SCENARIO_S03",
      sample_size: 14,
      win_rate: 0.64,
      expectancy: 22.5,
      sharpe_ratio: 1.4,
      calibrated_at: nowIso,
      parameters_json: JSON.stringify({ scenario_id: "S03" }),
    });
    assert.equal(testDb.loadCalibrationStore(10).length, 1);

    // Insert 560 raw events so retention pruning (>500) trims oldest operational telemetry without touching immutable ledgers
    const rawBatch: RawRow[] = [];
    for (let i = 0; i < 560; i++) {
      rawBatch.push({
        asset_class: "FUTURES",
        instrument: "NIFTY-FUT",
        timestamp: new Date(Date.UTC(2026, 11, 17, 4, 0, 0) + i * 60_000).toISOString(),
        open: 24500,
        high: 24510,
        low: 24495,
        close: 24505,
        volume: 1000,
      });
    }
    const rawRes = testDb.insertRawEvents(rawBatch);
    assert.equal(rawRes.persisted, 560);

    const retention = testDb.applyRetentionPolicy({ maxRawEvents: 500, maxAuditLogs: 100 });
    assert.equal(retention.applied, true);
    assert.equal(retention.preserved_immutable_ledgers, true);
    assert.equal(retention.deleted_raw_events, 60);

    // Immutable ledgers must remain intact after retention pruning
    assert.equal(testDb.loadDecisionLedger(10).length, 1);
    assert.equal(testDb.loadEvidenceLedger(10).length, 1);
    assert.equal(testDb.loadSignalLedger(10).length, 1);
    assert.equal(testDb.loadPaperLedger(10).length, 1);
    assert.equal(testDb.loadCalibrationStore(10).length, 1);

    const stats = testDb.getStorageStats(backupDir);
    assert.equal(stats.integrity.ok, true);
    assert.ok(stats.total_sqlite_bytes > 0);

    const recHealthy = testDb.recoverFromCorruption(backupDir);
    assert.equal(recHealthy.action, "HEALTHY_NO_RECOVERY_NEEDED");
  } finally {
    testDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Phase 6: Monthly (1M) resampling, duplicate suppression, late-tick revision, and partial HTF lock", () => {
  // Multi-month bars -> resampleBars(..., 43200) must produce distinct calendar-month buckets
  const dailyRows: RawRow[] = [
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-09-10T03:45:00.000Z", open: 24000, high: 24100, low: 23950, close: 24080, volume: 10000 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-09-25T03:45:00.000Z", open: 24080, high: 24250, low: 24020, close: 24200, volume: 12000 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-10-12T03:45:00.000Z", open: 24200, high: 24350, low: 24150, close: 24310, volume: 11000 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-11-18T03:45:00.000Z", open: 24310, high: 24450, low: 24280, close: 24420, volume: 13000 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-12-08T03:45:00.000Z", open: 24420, high: 24580, low: 24390, close: 24550, volume: 14000 },
  ];
  const monthly = resampleBars(dailyRows, 43200);
  assert.equal(monthly.length, 4);
  assert.equal(monthly[0].open, 24000);
  assert.equal(monthly[0].high, 24250);
  assert.equal(monthly[0].close, 24200);
  assert.equal(monthly[0].volume, 22000);

  // Mid-December timestamp: prior months are CONFIRMED while current forming month is PARTIAL
  const nowMidDec = Date.parse("2026-12-18T06:00:00.000Z");
  assert.equal(getBarCompletionStatus(monthly[0].timestamp, "1M", nowMidDec), "CONFIRMED");
  assert.equal(getBarCompletionStatus(monthly[3].timestamp, "1M", nowMidDec), "PARTIAL");

  // Duplicate tick suppression + late-tick revision emission + bar_status annotation
  const ticksWithDupAndLate: RawRow[] = [
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-12-18T04:00:00.000Z", open: 24500, high: 24510, low: 24495, close: 24505, volume: 100 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-12-18T04:00:00.000Z", open: 24500, high: 24510, low: 24495, close: 24505, volume: 100 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-12-18T04:06:00.000Z", open: 24505, high: 24520, low: 24502, close: 24515, volume: 120 },
    { asset_class: "FUTURES", instrument: "NIFTY-FUT", timestamp: "2026-12-18T04:02:00.000Z", open: 24505, high: 24508, low: 24500, close: 24509, volume: 50 },
  ];
  const det = buildDeterministicCandles(ticksWithDupAndLate, "5m", Date.parse("2026-12-18T04:08:00.000Z"));
  assert.equal(det.duplicates_dropped, 1);
  assert.equal(det.revisions.length, 1);
  assert.equal(det.candles.length, 2);
  assert.equal(det.candles[0].bar_status, "CONFIRMED");
  assert.equal(det.candles[0].revised_from_late_tick, true);
  assert.equal(det.candles[1].bar_status, "PARTIAL");

  // evaluateMtfMatrix exposes 10 rows including 1M while excluding forming partial HTF bars
  const mtf = store.evaluateMtfMatrix("NIFTY", "FUTURES");
  assert.ok(mtf.some((r) => r.timeframe === "1M"), "MTF matrix must include 1M macro timeframe");
  assert.ok(mtf.every((r) => r.bar_status === "CONFIRMED" || r.bar_status === "PARTIAL"));
});
