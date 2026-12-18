import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assessScopedDataContract } from "../src/data_contract.js";
import { ResearchDatabase } from "../src/db.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import {
  evaluateBigPlayerBehaviour,
  evaluateCandlePsychology,
  evaluateChartPsychology,
  evaluateTrapPsychology,
  PSYCHOLOGY_METHOD_VERSIONS,
  type PsychologyEvaluationInput,
} from "../src/psychology_engines.js";
import {
  ALL_14_SUPERVISOR_DOMAINS,
  attributeSetupFailure,
  auditEvidenceIndependence,
  evaluatePsychologyLayer,
  runValidatorAMath,
  runValidatorBEventBehaviour,
} from "../src/psychology_governance.js";
import { compareBaselineVsPsychologyReplay } from "../src/replay_harness.js";
import { store } from "../src/store.js";
import type { MarketRegimeState, MultiTimeframeRow, RawRow, TimeframeKey } from "../src/types.js";

function makeBars(
  count: number,
  builder: (i: number) => Partial<RawRow> & { close: number }
): RawRow[] {
  const startMs = Date.parse("2026-12-10T04:00:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const p = builder(i);
    const close = p.close;
    const open = p.open ?? close;
    const high = p.high ?? Math.max(open, close) + 8;
    const low = p.low ?? Math.min(open, close) - 8;
    rows.push({
      instrument: p.instrument ?? "BANKNIFTY-FUT-I",
      asset_class: p.asset_class ?? "FUTURES",
      timestamp: p.timestamp ?? new Date(startMs + i * 5 * 60_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: p.volume === undefined ? 5000 : p.volume,
    });
  }
  return rows;
}

function makeRegime(primary: MarketRegimeState["primary_regime"]): MarketRegimeState {
  return {
    instrument: "BANKNIFTY-FUT-I",
    timeframe: "5m",
    primary_regime: primary,
    all_regimes: [primary],
    regime_confidence_note: "Test fixture regime",
    metrics: {
      atr_20: 30,
      atr_percentile: 50,
      adx_14: primary.startsWith("TRENDING") ? 32 : 14,
      er_10: 0.6,
      bb_width_pct: 1.1,
      vwap_slope_pct: 0.1,
      range_compression_ratio: 1,
    },
    evaluated_at: "2026-12-10T06:00:00.000Z",
  };
}

function buildInput(overrides: Partial<PsychologyEvaluationInput> & { bars: RawRow[] }): PsychologyEvaluationInput {
  const tf: TimeframeKey = overrides.timeframe ?? "5m";
  const inst = overrides.instrument ?? "BANKNIFTY-FUT-I";
  const asset = overrides.assetClass ?? "FUTURES";
  const dc =
    overrides.dataContract ??
    assessScopedDataContract({
      instrument: inst,
      assetClass: asset,
      timeframe: tf,
      bars: overrides.bars,
      mode: "HISTORICAL",
      nowMs: overrides.bars.length ? Date.parse(overrides.bars[overrides.bars.length - 1].timestamp) : Date.now(),
    });
  return {
    instrument: inst,
    assetClass: asset,
    timeframe: tf,
    bars: overrides.bars,
    dataContract: dc,
    marketRegime: overrides.marketRegime ?? makeRegime("TRENDING_UP"),
    ...overrides,
  };
}

test("Psy Test 1: Long upper wick in strong uptrend is NOT an automatic bearish signal", () => {
  const bars = makeBars(24, (i) => {
    const base = 51000 + i * 25;
    if (i === 23) {
      // Long upper wick pushing into new highs without breaking prior bar open -> acceptance/neutral
      return { open: 51545, high: 51690, low: 51540, close: 51575 };
    }
    return { open: base - 10, high: base + 15, low: base - 15, close: base };
  });
  const res = evaluateCandlePsychology(buildInput({ bars, marketRegime: makeRegime("TRENDING_UP") }));
  assert.notEqual(res.direction, "BEARISH", "Long upper wick in strong uptrend must not emit automatic bearish signal");
  assert.equal(res.signal_authority, false);
});

test("Psy Test 2: Hammer in middle of range has context_supported === false (weak evidence)", () => {
  const bars = makeBars(25, (i) => {
    if (i < 10) return { open: 51000, high: 51200, low: 50800, close: 51000 };
    if (i === 24) {
      // Hammer strictly in middle of 50800..51200 range (~51010)
      return { open: 50995, high: 51015, low: 50910, close: 51010 };
    }
    return { open: 50990, high: 51040, low: 50960, close: 51005 };
  });
  const res = evaluateCandlePsychology(buildInput({ bars, marketRegime: makeRegime("RANGING") }));
  assert.equal(res.pattern_context.pattern, "HAMMER");
  assert.equal(res.pattern_context.sr_context, "MIDDLE_OF_RANGE");
  assert.equal(res.pattern_context.context_supported, false);
  assert.equal(res.pattern_context.standalone_signal_blocked, true);
});

test("Psy Test 3: Heavy volume without price progress is ABSORPTION_CANDIDATE with HYPOTHESIS provenance", () => {
  const bars = makeBars(24, (i) => {
    if (i === 23) {
      // Narrow range/body bar with 3.5x relative volume
      return { open: 51200, high: 51207, low: 51199, close: 51202, volume: 18000 };
    }
    return { open: 51180 + i, high: 51220 + i, low: 51160 + i, close: 51195 + i, volume: 4500 };
  });
  const inp = buildInput({ bars, marketRegime: makeRegime("RANGING") });
  const candle = evaluateCandlePsychology(inp);
  const bigPlayer = evaluateBigPlayerBehaviour(inp, candle);

  assert.equal(candle.classification, "ABSORPTION_CANDIDATE");
  const absObs = bigPlayer.observations.find((o) => o.signal_type === "ABSORPTION_CANDIDATE");
  assert.ok(absObs, "Expected ABSORPTION_CANDIDATE observation");
  assert.equal(absObs.provenance, "HYPOTHESIS");
  assert.equal(bigPlayer.provenance, "HYPOTHESIS");
  assert.equal(bigPlayer.signal_authority, false);
});

test("Psy Test 4: Liquidity sweep without reclaim stays LEVEL_BREACHED_UNCONFIRMED (trap confirmation blocked)", () => {
  const bars = makeBars(18, (i) => {
    if (i === 6) return { open: 51000, high: 51120, low: 50980, close: 51020 }; // clear prior swing high 51120
    if (i < 16) return { open: 51000, high: 51040, low: 50960, close: 51010 };
    if (i === 16) return { open: 51080, high: 51145, low: 51075, close: 51130 }; // breaches above 51120
    return { open: 51130, high: 51150, low: 51125, close: 51132 }; // stays above without reclaim? wait check sustainedOutside (2 bars outside!)
  });
  // Make only 1 bar breach at the very end so reclaim has not occurred and sustainedOutside is false
  const singleBreachBars = bars.slice(0, 17);
  const inp = buildInput({ bars: singleBreachBars, swingLookback: 2 });
  const candle = evaluateCandlePsychology(inp);
  const trap = evaluateTrapPsychology(inp, candle);

  assert.ok(trap.sweep_without_reclaim_blocked_count >= 1);
  const unconfirmed = trap.active_traps.find((t) => t.lifecycle_stage === "LEVEL_BREACHED_UNCONFIRMED");
  assert.ok(unconfirmed, "Sweep without reclaim must stay LEVEL_BREACHED_UNCONFIRMED");
  assert.equal(trap.signal_authority, false);
});

test("Psy Test 5: Breakout followed by sustained acceptance is CONTINUATION_ACCEPTANCE, NOT false breakout", () => {
  const bars = makeBars(20, (i) => {
    if (i === 6) return { open: 51000, high: 51100, low: 50980, close: 51010 }; // prior swing high at 51100
    if (i < 15) return { open: 51000, high: 51050, low: 50960, close: 51015 };
    // Bars 15..19 break out cleanly above 51100 and stay accepted above it
    const p = 51120 + (i - 15) * 15;
    return { open: p - 8, high: p + 12, low: 51110, close: p };
  });
  const inp = buildInput({ bars, swingLookback: 2 });
  const candle = evaluateCandlePsychology(inp);
  const trap = evaluateTrapPsychology(inp, candle);

  assert.ok(trap.acceptance_not_labeled_false_breakout_count >= 1);
  assert.equal(trap.active_traps.filter((t) => t.trap_type === "BULL_TRAP_CANDIDATE").length, 0);
});

test("Psy Test 6: HTF bullish + LTF bearish preserves conflict_detected = true", () => {
  const bars = makeBars(24, (i) => {
    const p = 51000 + i * 20;
    return { open: p - 5, high: p + 10, low: p - 10, close: p + 5 };
  });
  const mtfRows: MultiTimeframeRow[] = [
    {
      timeframe: "1h",
      role: "HTF_CONFIRMATION",
      trend: "BULLISH",
      structure: "HH/HL",
      last_close: 51480,
      change_pct: 0.8,
      bars_count: 50,
      last_bar_time: "2026-12-10T06:00:00.000Z",
      support_zone: "51100",
      resistance_zone: "51700",
    },
    {
      timeframe: "15m",
      role: "HTF_CONFIRMATION",
      trend: "BULLISH",
      structure: "HH/HL",
      last_close: 51480,
      change_pct: 0.5,
      bars_count: 50,
      last_bar_time: "2026-12-10T06:00:00.000Z",
      support_zone: "51200",
      resistance_zone: "51600",
    },
    {
      timeframe: "3m",
      role: "EXECUTION",
      trend: "BEARISH",
      structure: "LH/LL",
      last_close: 51480,
      change_pct: -0.2,
      bars_count: 50,
      last_bar_time: "2026-12-10T06:00:00.000Z",
      support_zone: "51300",
      resistance_zone: "51520",
    },
  ];
  const ltfBars = makeBars(12, (i) => {
    const p = 51600 - i * 18;
    return { open: p + 8, high: p + 12, low: p - 10, close: p - 6 };
  });
  const inp = buildInput({ bars, ltfBars, mtfRows, marketRegime: makeRegime("TRENDING_UP") });
  const candle = evaluateCandlePsychology(inp);
  const chart = evaluateChartPsychology(inp, candle);

  assert.equal(chart.htf_context.conflict_detected, true);
  assert.equal(chart.htf_context.alignment, "CONFLICTED");
  assert.ok(chart.htf_context.conflict_detail);
});

test("Psy Test 7: Old BOS without freshness proof expires cleanly to EXPIRED", () => {
  // Build a clear swing low -> swing high -> pullback -> old BOS break at bar 12, then flat sideways bars 13..39
  const bars = makeBars(40, (i) => {
    if (i < 4) return { open: 50900, high: 50940, low: 50880, close: 50920 };
    if (i === 5) return { open: 51000, high: 51080, low: 50980, close: 51030 }; // swing high 51080
    if (i >= 6 && i <= 9) return { open: 50960, high: 50990, low: 50930, close: 50950 }; // pullback
    if (i === 12) return { open: 51040, high: 51150, low: 51030, close: 51130 }; // BOS above 51080
    return { open: 51110, high: 51125, low: 51095, close: 51112 }; // flat 27 bars inside 51095..51125
  });
  const inp = buildInput({ bars, swingLookback: 2, bosMaxAgeBars: 10 });
  const candle = evaluateCandlePsychology(inp);
  const chart = evaluateChartPsychology(inp, candle);

  assert.equal(chart.swing_structure.bos_freshness, "EXPIRED");
  const staleEv = chart.evidence_items.find((e) => e.label === "STALE_BOS_EXPIRED");
  assert.ok(staleEv);
  assert.equal(staleEv.state, "EXPIRED");
});

test("Psy Test 8 & 9: Missing bid/ask keeps delta UNKNOWN; proxy feed preserves PROXY provenance", () => {
  const bars = makeBars(20, (i) => ({ open: 51000 + i * 5, high: 51020 + i * 5, low: 50990 + i * 5, close: 51010 + i * 5 }));
  const missingInp = buildInput({ bars });
  const missingCandle = evaluateCandlePsychology(missingInp);
  const missingBp = evaluateBigPlayerBehaviour(missingInp, missingCandle);

  assert.equal(missingBp.aggressor_classification_status, "UNKNOWN");
  assert.equal(missingBp.delta_status, "UNKNOWN");

  const proxyInp = buildInput({
    bars,
    aggressorSource: "PROXY",
    cvdSlope: 185,
  });
  const proxyBp = evaluateBigPlayerBehaviour(proxyInp, evaluateCandlePsychology(proxyInp));
  assert.equal(proxyBp.aggressor_classification_status, "PROXY");
  assert.equal(proxyBp.delta_status, "PROXY");
  assert.ok(proxyBp.evidence_items.some((e) => e.provenance === "PROXY"));
});

test("Psy Test 10: Correlated outputs from same OHLC candle collapse to 1 independent group", () => {
  const ts = "2026-12-10T05:30:00.000Z";
  const baseEv = {
    instrumentId: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m" as TimeframeKey,
    eventTime: ts,
    observationTime: ts,
    direction: "BULLISH" as const,
    provenance: "DERIVED" as const,
    quality: "AVAILABLE" as const,
    state: "ACTIVE" as const,
    isProvisional: false,
    replayMode: "HISTORICAL_REPLAY" as const,
    supportingEvidenceIds: [],
    contradictingEvidenceIds: [],
    invalidationCondition: "test",
    expiryCondition: "test",
    methodologyVersion: "test",
    summary: "test",
  };
  const audit = auditEvidenceIndependence([
    { ...baseEv, evidenceId: "E1", engineId: "CandlePsychologyEngine", category: "CANDLE", label: "INITIATIVE_BUYING", independenceGroup: `CANDLE_RESPONSE_5m_${ts}` },
    { ...baseEv, evidenceId: "E2", engineId: "ChartPsychologyEngine", category: "CHART_CONTEXT", label: "SWING_BULLISH", independenceGroup: `PRICE_STRUCTURE_5m_${ts}` },
    { ...baseEv, evidenceId: "E3", engineId: "BigPlayerBehaviourEngine", category: "BIG_PLAYER_HYPOTHESIS", label: "VOLUME_SPIKE", independenceGroup: `VOLUME_ACTIVITY_5m_${ts}` },
  ]);

  assert.equal(audit.raw_evidence_count, 3);
  assert.equal(audit.independent_group_count, 2);
  assert.equal(audit.collapsed_duplicate_count, 1);
  assert.equal(audit.same_candle_multi_signal_prevented, true);
});

test("Psy Test 11: Trap invalidation updates lifecycle_stage to INVALIDATED and persists state transition", () => {
  const bars = makeBars(22, (i) => {
    if (i === 5) return { open: 51000, high: 51100, low: 50980, close: 51020 }; // prior swing high 51100
    if (i < 13) return { open: 51000, high: 51050, low: 50970, close: 51010 };
    if (i === 13) return { open: 51050, high: 51130, low: 51040, close: 51115 }; // sweep above 51100 (extreme 51130)
    if (i === 14) return { open: 51115, high: 51120, low: 51040, close: 51055 }; // reclaim back below 51100
    if (i === 19) return { open: 51100, high: 51210, low: 51090, close: 51200 }; // close > 51130 + buffer invalidates trap
    return { open: 51060, high: 51095, low: 51035, close: 51070 };
  });
  const inp = buildInput({ bars, swingLookback: 2 });
  const trap = evaluateTrapPsychology(inp, evaluateCandlePsychology(inp));

  const invalidated = trap.invalidated_or_expired_traps.find((t) => t.lifecycle_stage === "INVALIDATED");
  assert.ok(invalidated, "Expected invalidated trap after close breached trap extreme");
  assert.ok(invalidated.state_transitions.some((tr) => tr.to_stage === "RECLAIM_OR_REJECTION_OBSERVED"));
  assert.ok(invalidated.state_transitions.some((tr) => tr.to_stage === "INVALIDATED"));

  // Persist into isolated temp SQLite DB and verify no historical overwrite
  const tmpDbPath = path.join(os.tmpdir(), `bnf_psy_test_${Date.now()}.sqlite`);
  const testDb = new ResearchDatabase(tmpDbPath);
  try {
    const saved1 = testDb.savePsychologyObservations(trap.evidence_items);
    const saved2 = testDb.savePsychologyObservations(trap.evidence_items);
    assert.equal(saved1.inserted, trap.evidence_items.length);
    assert.equal(saved2.skipped_duplicates, trap.evidence_items.length);

    testDb.recordPsychologyStateTransition({
      transition_id: "TR_TEST_1",
      evidence_id: invalidated.trap_id,
      engine_id: "TrapPsychologyEngine",
      instrument_id: inp.instrument,
      previous_state: "RECLAIM_OR_REJECTION_OBSERVED",
      next_state: "INVALIDATED",
      reason: "Test invalidation persistence",
      event_time: invalidated.invalidation_time || bars[bars.length - 1].timestamp,
      recorded_at: new Date().toISOString(),
      methodology_version: PSYCHOLOGY_METHOD_VERSIONS.TrapPsychologyEngine,
    });
    const hist = testDb.loadPsychologyStateHistory(inp.instrument, 10);
    assert.equal(hist.length, 1);
    assert.equal(hist[0].next_state, "INVALIDATED");
  } finally {
    fs.rmSync(tmpDbPath, { force: true });
    fs.rmSync(`${tmpDbPath}-wal`, { force: true });
    fs.rmSync(`${tmpDbPath}-shm`, { force: true });
  }
});

test("Psy Test 12: Incomplete candle stays PROVISIONAL_FORMING and ignored by decision governance", () => {
  const bars = makeBars(15, (i) => ({ open: 51000 + i * 10, high: 51025 + i * 10, low: 50990 + i * 10, close: 51020 + i * 10 }));
  const report = evaluatePsychologyLayer(buildInput({ bars, isCompletedBar: false }));

  assert.equal(report.candle_psychology.is_completed_bar, false);
  assert.equal(report.candle_psychology.classification, "PROVISIONAL_FORMING");
  assert.ok(report.governance.provisional_count >= 1);
  const candleRole = report.governance.decision_roles.find((r) => r.label === "PROVISIONAL_FORMING");
  assert.ok(candleRole);
  assert.equal(candleRole.role, "PROVISIONAL_IGNORED");
  assert.equal(report.validators.validator_b.provisional_leak_count, 0);
});

test("Psy Test 13: Zero-range bar and SPOT/missing volume handled safely by Validator A", () => {
  const bars = makeBars(15, (i) => {
    if (i === 14) {
      return {
        instrument: "BANKNIFTY-SPOT",
        asset_class: "SPOT",
        open: 51200,
        high: 51200,
        low: 51200,
        close: 51200,
        volume: null,
      };
    }
    return { instrument: "BANKNIFTY-SPOT", asset_class: "SPOT", open: 51100 + i * 5, high: 51115 + i * 5, low: 51090 + i * 5, close: 51110 + i * 5, volume: null };
  });
  const inp = buildInput({ instrument: "BANKNIFTY-SPOT", assetClass: "SPOT", bars });
  const candle = evaluateCandlePsychology(inp);
  const valA = runValidatorAMath(inp, candle);

  assert.equal(candle.metrics.zero_range_bar, true);
  assert.equal(candle.metrics.body_ratio, null);
  assert.equal(candle.metrics.upper_wick_ratio, null);
  assert.equal(candle.metrics.lower_wick_ratio, null);
  assert.equal(candle.metrics.relative_volume, null);
  assert.equal(valA.passed, true);
});

test("Psy Test 14: Lookahead violation caught by Validator B & enablePsychology=false preserves baseline identically", () => {
  const bars = makeBars(26, (i) => {
    const p = 51000 + i * 18;
    return { open: p - 6, high: p + 12, low: p - 8, close: p + 6 };
  });
  const inp = buildInput({ bars });
  const candle = evaluateCandlePsychology(inp);
  const trap = evaluateTrapPsychology(inp, candle);

  const futureEv = {
    ...candle.evidence_items[0],
    evidenceId: "FUTURE_LEAK",
    eventTime: "2027-01-01T00:00:00.000Z",
  };
  const valB = runValidatorBEventBehaviour(inp, [futureEv], candle, trap);
  assert.equal(valB.passed, false);
  assert.equal(valB.lookahead_violations, 1);

  // Baseline toggle parity
  const baseDisabled = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: [],
    dataContract: inp.dataContract,
    marketState: "CLOSED",
    configVersion: "test-1",
    enablePsychology: false,
  });
  const baseEnabled = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: [],
    dataContract: inp.dataContract,
    marketState: "CLOSED",
    configVersion: "test-1",
    enablePsychology: true,
  });

  assert.equal(baseDisabled.psychology_intelligence?.enabled, false);
  assert.equal(baseEnabled.psychology_intelligence?.enabled, true);
  assert.equal(baseDisabled.overall_status, baseEnabled.overall_status);
  assert.equal(baseDisabled.primary_signal?.scenario_id ?? null, baseEnabled.primary_signal?.scenario_id ?? null);
  assert.equal(baseEnabled.psychology_intelligence?.governance.direct_signal_authority, false);
  assert.equal(baseEnabled.psychology_intelligence?.governance.confidence_breakdown.empirical_status, "UNKNOWN");
  assert.equal(ALL_14_SUPERVISOR_DOMAINS.length, 14);
  assert.equal(baseEnabled.psychology_intelligence?.supervisor_audit.production_mutation_blocked, true);
});

test("Psy Test 15: Failure attribution separates data, system, model, sim, and adverse market outcomes", () => {
  const dataFail = attributeSetupFailure({ signalId: "S1", instrument: "BANKNIFTY-FUT-I", timeframe: "5m", outcome: "LOSS", quoteStale: true });
  assert.equal(dataFail.root_cause_class, "DATA_FAILURE");

  const sysFail = attributeSetupFailure({ signalId: "S2", instrument: "BANKNIFTY-FUT-I", timeframe: "5m", outcome: "LOSS", riskPoints: 0 });
  assert.equal(sysFail.root_cause_class, "SYSTEM_DEFECT");

  const simFail = attributeSetupFailure({ signalId: "S3", instrument: "BANKNIFTY-FUT-I", timeframe: "5m", outcome: "LOSS", entrySlippagePoints: 25 });
  assert.equal(simFail.root_cause_class, "SIMULATION_ARTIFACT");

  const mktLoss = attributeSetupFailure({ signalId: "S4", instrument: "BANKNIFTY-FUT-I", timeframe: "5m", outcome: "SL_HIT", pnlPoints: -45 });
  assert.equal(mktLoss.root_cause_class, "MARKET_ADVERSE_OUTCOME");
});

test("Psy Test 16: Baseline vs Psychology replay OOS comparison & store integration return structured output", () => {
  const bars = makeBars(45, (i) => {
    const p = 51000 + Math.sin(i / 4) * 90 + i * 8;
    return { open: p - 8, high: p + 18, low: p - 16, close: p + (i % 2 === 0 ? 6 : -5) };
  });
  const cmp = compareBaselineVsPsychologyReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    configVersion: "test-1",
  });
  assert.ok(cmp.comparison.bars_evaluated > 0);
  assert.ok(["ADDED_VALUE", "NO_MEASURABLE_GAIN", "INSUFFICIENT_SAMPLE_UNKNOWN"].includes(cmp.comparison.incremental_value.verdict));

  const storeReport = store.getPsychologyIntelligence("BANKNIFTY", "5m");
  assert.equal(storeReport.governance.direct_signal_authority, false);
  assert.deepEqual(storeReport.governance.methodology_versions, PSYCHOLOGY_METHOD_VERSIONS);
});
