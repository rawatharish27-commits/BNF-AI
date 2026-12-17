import test from "node:test";
import assert from "node:assert/strict";
import { evaluateParallelScenarios } from "../src/scenario_evaluators.js";
import { evaluateAllEvidenceModules } from "../src/evidence_modules.js";
import { detectAdaptiveMarketRegime } from "../src/regime_engine.js";
import { resolveThresholdProfile } from "../src/threshold_profiles.js";
import { assessScopedDataContract } from "../src/data_contract.js";
import { store } from "../src/store.js";
import type { RawRow, ThresholdProfile } from "../src/types.js";

function makeTrendBars(count: number, startPrice = 52000, step = 18): RawRow[] {
  const t0 = Date.now() - count * 5 * 60_000;
  return Array.from({ length: count }, (_, i) => {
    const close = startPrice + i * step;
    return {
      instrument: "BANKNIFTY-FUT",
      asset_class: "FUTURES",
      timestamp: new Date(t0 + i * 5 * 60_000).toISOString(),
      open: close - step * 0.4,
      high: close + 25,
      low: close - 20,
      close,
      volume: 15000,
    };
  });
}

test("Phase D: Scenario evaluators use per-scenario expiry_bars overrides in expiry_condition", () => {
  const bars = makeTrendBars(45, 52000, 15);
  const dc = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
  });
  const regime = detectAdaptiveMarketRegime({
    instrument: "BANKNIFTY-FUT",
    timeframe: "5m",
    bars,
  });
  const baseProfile: ThresholdProfile = {
    ...resolveThresholdProfile({
      instrument: "BANKNIFTY-FUT",
      timeframe: "5m",
      volatility_regime: "NORMAL",
      market_regime: regime.primary_regime,
      session_phase: "MID_SESSION",
    }),
    expiry_bars: 12,
  };
  const s01Override: ThresholdProfile = { ...baseProfile, profile_id: "S01_CUSTOM", expiry_bars: 7 };
  const s03Override: ThresholdProfile = { ...baseProfile, profile_id: "S03_CUSTOM", expiry_bars: 19 };
  const s06Override: ThresholdProfile = { ...baseProfile, profile_id: "S06_CUSTOM", expiry_bars: 9 };

  const evModules = evaluateAllEvidenceModules({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: [],
    dataContract: dc,
    thresholdProfile: baseProfile,
    marketRegime: regime,
    marketState: "OPEN",
  });

  const evals = evaluateParallelScenarios({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT",
    timeframe: "5m",
    bars,
    dataContract: dc,
    marketRegime: regime,
    evidenceModules: evModules,
    thresholdProfile: baseProfile,
    scenarioThresholdProfiles: {
      S01: s01Override,
      S03: s03Override,
      S06: s06Override,
    },
  });

  const s01 = evals.find((s) => s.scenario_id === "S01")!;
  const s03 = evals.find((s) => s.scenario_id === "S03")!;
  const s06 = evals.find((s) => s.scenario_id === "S06")!;
  const s07 = evals.find((s) => s.scenario_id === "S07")!;

  assert.equal(s01.expiry_condition, "7 bars without follow-through break higher");
  assert.equal(s03.expiry_condition, "38 bars or HL structural break");
  assert.equal(s06.expiry_condition, "9 bars");
  assert.equal(s07.expiry_condition, "12 bars", "Unoverridden S07 keeps base expiry_bars=12");
});

test("Phase D: compileTradeDecision attaches decision_reconciliation and blocks invalid-OHLC decisions", () => {
  const prevFutHist = [...store.futuresHistoryCandles];
  const prevLiveSeries = [...store.liveSeries];
  const prevMtf = { ...store.mtfHistory };
  const prevRawEvents = [...store.rawEvents];
  const prevMap = { ...store.instrumentMap };

  try {
    const futTarget = store.resolveTargetInstrument("BANKNIFTY", "FUTURES");
    store.liveSeries = [];
    store.rawEvents = [];
    store.futuresHistoryCandles = [];

    const badBars = makeTrendBars(35, 52000, -10);
    // Corrupt OHLC on the latest bar so data_contract is INVALID -> Adaptive overall_status BLOCKED
    badBars[badBars.length - 1] = {
      ...badBars[badBars.length - 1],
      high: 51000,
      low: 52500, // high < low!
    };
    store.mtfHistory[futTarget] = { "5m": badBars, "15m": badBars, "1h": badBars, "1D": badBars };

    const dec = store.compileTradeDecision("BANKNIFTY");
    assert.ok(dec.decision_reconciliation, "decision_reconciliation must be populated");
    assert.equal(dec.adaptive_decision?.overall_status, "BLOCKED");
    assert.equal(dec.decision_reconciliation.reconciled_verdict, "WAIT");
    assert.notEqual(dec.verdict, "BUY");
    assert.notEqual(dec.verdict, "SELL");
    assert.notEqual(dec.signal_eligibility, "PAPER_SIMULATION_ELIGIBLE");
    assert.ok(dec.eligibility_reasons?.includes("ADAPTIVE_ENGINE_DATA_BLOCKED"));
  } finally {
    store.futuresHistoryCandles = prevFutHist;
    store.liveSeries = prevLiveSeries;
    store.mtfHistory = prevMtf;
    store.rawEvents = prevRawEvents;
    store.instrumentMap = prevMap;
  }
});
