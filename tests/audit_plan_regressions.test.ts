import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { db, ResearchDatabase } from "../src/db.js";
import { runAdaptiveSignalsPaperSimulation } from "../src/paper_sim.js";
import { loadHolidays, marketState, resampleBars, store } from "../src/store.js";
import { CentralAiSupervisor } from "../src/supervisor.js";
import { buildValidatedTradePlan, validateTradePlanMath } from "../src/trade_plan.js";
import type { RawRow } from "../src/types.js";

function makeBaseSeries(count: number, startPrice = 52000): RawRow[] {
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  const rows: RawRow[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    const open = Math.round(px * 100) / 100;
    const close = Math.round((open + (i % 2 === 0 ? 14 : -10)) * 100) / 100;
    const high = Math.round((Math.max(open, close) + 18) * 100) / 100;
    const low = Math.round((Math.min(open, close) - 18) * 100) / 100;
    rows.push({
      instrument: "NIFTY-FUT-TEST",
      asset_class: "FUTURES",
      underlying: "NIFTY",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 3000 + i * 25,
      oi: 1_000_000 + i * 100,
    });
    px = close;
  }
  return rows;
}

test("BNF-01: Supervisor proposals start NOT_RUN and cannot be approved without matching sandbox evidence", () => {
  const sup = new CentralAiSupervisor();
  const evalRes = sup.evaluateAgents({
    underlying: "NIFTY",
    dataHealthy: false,
    expiredContractsCount: 0,
    enginesActiveCount: 37,
    sqliteOk: true,
    rssMb: 200,
    ramBudgetMb: 8192,
    quarantinedCount: 0,
    dbWriteErrors: 0,
    calibratedScenariosCount: 0,
  });
  assert.ok(evalRes.proposedImprovements.length > 0);
  const prop = evalRes.proposedImprovements[0];
  assert.equal(prop.sandbox_test_status, "NOT_RUN");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-sup-"));
  const testDb = new ResearchDatabase(path.join(tmpDir, "sup.sqlite"));
  testDb.upsertSupervisorProposal(prop);
  const loaded = testDb.loadSupervisorProposals(20).find((p) => p.proposal_id === prop.proposal_id);
  assert.ok(loaded);
  assert.equal(loaded!.sandbox_test_status, "NOT_RUN", "SQLite reload must preserve NOT_RUN instead of coercing to PASSED");
  testDb.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  // Approval without verification must stay blocked
  db.upsertSupervisorProposal(prop);
  const blocked = sup.approveProposal(prop.proposal_id, "TESTER");
  assert.equal(blocked?.status, "PENDING_APPROVAL");

  // Legacy PASSED without digest must stay blocked
  db.upsertSupervisorProposal({
    ...prop,
    sandbox_test_status: "PASSED",
    sandbox_test_output: "Legacy pass without digest",
  });
  const legacyBlocked = sup.approveProposal(prop.proposal_id, "TESTER");
  assert.equal(legacyBlocked?.status, "PENDING_APPROVAL");

  // After real sandbox verification, approval succeeds
  const verified = sup.verifyProposalInSandbox(prop.proposal_id);
  assert.equal(verified?.sandbox_test_status, "PASSED");
  const approved = sup.approveProposal(prop.proposal_id, "TESTER");
  assert.equal(approved?.status, "APPROVED");
});

test("BNF-02: Trade sizing enforces fee-inclusive budget and zero risk disables sizing with zero charges", () => {
  const scenario = {
    scenario_id: "S03" as const,
    name: "BULLISH_CONTINUATION",
    category: "CONTINUATION" as const,
    status: "CONFIRMED_AS_RESEARCH" as const,
    direction: "BULLISH" as const,
    evidence_score: 75,
    ranking_score: 75,
    calibrated_probability_if_validated: null,
    calibration_status: "UNKNOWN" as const,
    sample_size: 0,
    prerequisites_met: [],
    missing_prerequisites: [],
    confirmations: [],
    missing_optional_evidence: [],
    contradictions: [],
    invalidation_level: 990,
    invalidation_condition: "Break below 990",
    expiry_condition: "12_BARS",
    blockers: [],
    warnings: [],
    explanation: "test",
    linked_blueprint_ids: [],
    regime_compatibility_score: 80,
  };

  // Budget 100, risk/lot = 10*10 = 100 + 40 fees = 140 -> 0 lots affordable, NO_SIZE, 0 charges
  const tight = buildValidatedTradePlan({
    instrument: "TEST",
    assetClass: "FUTURES",
    scenario,
    entryReferencePrice: 1000,
    atr20: 8,
    lotSize: 10,
    capital: 10000,
    riskPercent: 1,
    estimatedCostPerLot: 40,
    spreadPoints: 0,
    slippagePoints: 0,
  });
  assert.ok(tight);
  assert.equal(tight!.status, "NO_SIZE");
  assert.equal(tight!.quantity, 0);
  assert.equal(tight!.estimated_charges, 0);
  assert.equal(tight!.max_loss_amount, 0);

  // Exact budget 140 -> 1 lot affordable, VALIDATED, max_loss = 140
  const exact = buildValidatedTradePlan({
    instrument: "TEST",
    assetClass: "FUTURES",
    scenario,
    entryReferencePrice: 1000,
    atr20: 8,
    lotSize: 10,
    capital: 14000,
    riskPercent: 1,
    estimatedCostPerLot: 40,
    spreadPoints: 0,
    slippagePoints: 0,
  });
  assert.ok(exact);
  assert.equal(exact!.status, "VALIDATED");
  assert.equal(exact!.lots, 1);
  assert.equal(exact!.quantity, 10);
  assert.equal(exact!.max_loss_amount, 140);

  // Zero riskPercent disables sizing cleanly
  const zeroRisk = buildValidatedTradePlan({
    instrument: "TEST",
    assetClass: "FUTURES",
    scenario,
    entryReferencePrice: 1000,
    atr20: 8,
    lotSize: 10,
    capital: 10000,
    riskPercent: 0,
    estimatedCostPerLot: 40,
    spreadPoints: 0,
    slippagePoints: 0,
  });
  assert.ok(zeroRisk);
  assert.equal(zeroRisk!.risk_percent, 0);
  assert.equal(zeroRisk!.allowed_risk_amount, 0);
  assert.equal(zeroRisk!.quantity, 0);
  assert.equal(zeroRisk!.estimated_charges, 0);
  assert.equal(zeroRisk!.status, "NO_SIZE");

  // Validator rejects budget breach and zero-quantity charges
  assert.equal(validateTradePlanMath({ ...exact!, allowed_risk_amount: 100 }).passed, false);
  assert.equal(validateTradePlanMath({ ...zeroRisk!, estimated_charges: 40 }).passed, false);
});

test("BNF-03 & BNF-10: Quarantined holding bars reject trade as unscorable and clean trades reconcile gross - costs = net", () => {
  const makeFixture = () => {
    const barsA = makeBaseSeries(40, 52000);
    barsA[25] = { ...barsA[25], open: 52050, high: 52320, low: 52030, close: 52040 };
    barsA[30] = { ...barsA[30], open: 52000, low: 51880, high: 52120, close: 52100 };
    return barsA;
  };
  const runFixture = (bars: RawRow[]) =>
    runAdaptiveSignalsPaperSimulation({
      sortedBars: bars,
      signalSnapshots: [
        {
          index: 30,
          timestamp: bars[30].timestamp,
          instrument: "NIFTY-FUT-TEST",
          timeframe: "5m",
          atr20: 40,
          overall_status: "CONFIRMED_AS_RESEARCH",
          top_scenario_id: "S03",
          top_direction: "BULLISH",
          top_status: "CONFIRMED_AS_RESEARCH",
          invalidation_level: bars[30].close - 80,
          reference_high: bars[30].close + 160,
          reference_low: bars[30].close - 120,
        },
      ],
      opts: {
        underlying: "NIFTY",
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        split_boundaries: { train_end: 36, val_end: 38, embargo_bars: 4 },
        horizon_bars: 4,
      },
    });

  const clean = runFixture(makeFixture());
  assert.equal(clean.trades.length, 1);
  const t = clean.trades[0];
  const itemized = t.fee_cost + t.slippage_cost + t.spread_cost;
  assert.ok(
    Math.abs(t.gross_points - itemized - t.net_points) <= 0.02,
    `Expected gross (${t.gross_points}) - costs (${itemized}) == net (${t.net_points})`
  );

  const foreignBars = makeFixture();
  foreignBars[32] = { ...foreignBars[32], instrument: "OTHER", high: 54000, low: 52000 };
  const foreignRes = runFixture(foreignBars);
  assert.equal(foreignRes.trades.length, 0, "Foreign instrument bar inside holding window must not emit trade");

  const badBars = makeFixture();
  badBars[32] = { ...badBars[32], high: 54000, low: 55000 };
  const badRes = runFixture(badBars);
  assert.equal(badRes.trades.length, 0, "Impossible OHLC bar inside holding window must not emit trade");
});

test("BNF-06, BNF-07, BNF-11, BNF-12: Resampling integrity, holiday year coverage, session anchors, and SQLite futures round trip", () => {
  const bars = makeBaseSeries(6, 52000);
  // BNF-11: 09:15 IST (03:45Z) stays anchored at 03:45Z for 30m and 60m
  assert.equal(resampleBars([bars[0]], 30)[0].timestamp, "2026-12-01T03:45:00.000Z");
  assert.equal(resampleBars([bars[0]], 60)[0].timestamp, "2026-12-01T03:45:00.000Z");

  // BNF-07: uncovered year returns UNKNOWN instead of OPEN
  const hols = loadHolidays();
  assert.ok(hols.coveredYears.includes(2026));
  assert.equal(marketState(new Date("2027-01-26T06:00:00.000Z"), hols.holidays), "UNKNOWN");

  // BNF-06: 5m-only history must never synthesize 3m candles
  const testInst = "NIFTY-FUT-NO3M-TEST";
  store.setMtfHistory(testInst, "5m", bars);
  const res3m = store.getBarsForTimeframe("NIFTY", "FUTURES", "3m", testInst);
  assert.equal(res3m.length, 0, "5m-only input must not fabricate 3m history");

  // BNF-12: Futures OI/bid/ask survive SQLite history_candles round trip
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-rt-"));
  const testDb = new ResearchDatabase(path.join(tmpDir, "rt.sqlite"));
  testDb.saveHistoryCandles(bars[0].instrument, "FIVE_MINUTE", "fixture", bars[0].timestamp, [
    { ...bars[0], oi: 1_000_000, bid: 51998, ask: 52001 },
  ]);
  const reloaded = testDb.loadHistoryCandles(bars[0].instrument, "FIVE_MINUTE")?.candles[0];
  assert.ok(reloaded);
  assert.equal(reloaded!.oi, 1_000_000);
  assert.equal(reloaded!.bid, 51998);
  assert.equal(reloaded!.ask, 52001);
  testDb.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
