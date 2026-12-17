import assert from "node:assert/strict";
import test from "node:test";
import { assessScopedDataContract } from "../src/data_contract.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import { runAdaptiveHistoricalReplay } from "../src/replay_harness.js";
import { computeProbabilityCalibrations } from "../src/scenario_engine.js";
import { runWalkForwardThresholdCalibration } from "../src/threshold_profiles.js";
import type {
  MultiTimeframeRow,
  OutcomeAttributionRecord,
  ProbabilityCalibrationSummary,
  RawRow,
} from "../src/types.js";

function makeBars(
  count: number,
  builder: (i: number) => Partial<RawRow> & { close: number }
): RawRow[] {
  const startMs = Date.parse("2026-12-10T04:00:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const partial = builder(i);
    const close = partial.close;
    const open = partial.open ?? close;
    const high = partial.high ?? Math.max(open, close) + 8;
    const low = partial.low ?? Math.min(open, close) - 8;
    rows.push({
      instrument: partial.instrument ?? "BANKNIFTY-FUT-I",
      asset_class: partial.asset_class ?? "FUTURES",
      timestamp: partial.timestamp ?? new Date(startMs + i * 5 * 60_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: partial.volume === undefined ? 4500 : partial.volume,
    });
  }
  return rows;
}

function makeBearTrendBars(count = 48): RawRow[] {
  return makeBars(count, (i) => {
    const step = i % 8;
    const base = 60000 - Math.floor(i / 8) * 180;
    const offsets = [0, -35, -80, -45, -15, -55, -120, -170];
    const close = base + offsets[step];
    const prev = i === 0 ? close + 10 : base + offsets[(step + 7) % 8];
    return {
      open: prev,
      close,
      high: Math.max(prev, close) + 12,
      low: Math.min(prev, close) - 12,
      volume: 5000 + i * 20,
    };
  });
}

test("Phase C Regression 1 & 2: Stale live feed yields DATA_WARNING (never CONFIRMED_AS_RESEARCH), while HISTORICAL research confirms cleanly", () => {
  const bearBars = makeBearTrendBars(48);
  const lastTs = bearBars[bearBars.length - 1].timestamp;
  const staleTime = new Date(Date.parse(lastTs) - 600_000).toISOString();
  const bearHtfRows: MultiTimeframeRow[] = [
    {
      timeframe: "15m",
      role: "CORE_SETUP",
      trend: "BEARISH",
      structure: "LH / LL · Bearish BOS",
      last_break: "LH / LL · Bearish BOS",
      last_close: bearBars[bearBars.length - 1].close,
      change_pct: -1.2,
      bars_count: 40,
      last_bar_time: lastTs,
      freshness: "HISTORICAL_RESEARCH",
      support_zone: "58800",
      resistance_zone: "60100",
    },
    {
      timeframe: "1h",
      role: "HTF_CONFIRMATION",
      trend: "BEARISH",
      structure: "LH / LL · Bearish BOS",
      last_break: "LH / LL · Bearish BOS",
      last_close: bearBars[bearBars.length - 1].close,
      change_pct: -1.8,
      bars_count: 40,
      last_bar_time: lastTs,
      freshness: "HISTORICAL_RESEARCH",
      support_zone: "58800",
      resistance_zone: "60400",
    },
    {
      timeframe: "1D",
      role: "HTF_CONFIRMATION",
      trend: "BEARISH",
      structure: "LH / LL · Bearish BOS",
      last_break: "LH / LL · Bearish BOS",
      last_close: bearBars[bearBars.length - 1].close,
      change_pct: -2.1,
      bars_count: 30,
      last_bar_time: lastTs,
      freshness: "HISTORICAL_RESEARCH",
      support_zone: "58500",
      resistance_zone: "60800",
    },
  ];

  // 1. LIVE mode with stale feed
  const liveStaleContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mode: "LIVE",
    liveQuote: { ltp: bearBars[bearBars.length - 1].close, timestamp: staleTime, receive_time: staleTime },
    staleAfterSeconds: 120,
    nowMs: Date.parse(lastTs),
  });
  const liveStaleRep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: bearHtfRows,
    dataContract: liveStaleContract,
    marketState: "OPEN",
    configVersion: "2.8.0-reg",
    modeTag: "LIVE",
    quoteAgeSec: 600,
    streamConnected: false,
  });

  const s04Live = liveStaleRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.equal(s04Live.status, "DATA_WARNING", `Expected DATA_WARNING on stale live feed, got ${s04Live.status}`);
  assert.notEqual(liveStaleRep.overall_status, "CONFIRMED_AS_RESEARCH");
  assert.equal(liveStaleRep.governance?.data_integrity.live_freshness_state, "LIVE_STALE");

  // 2. HISTORICAL research mode on same bars
  const histContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(lastTs),
  });
  const histRep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: bearHtfRows,
    dataContract: histContract,
    marketState: "CLOSED",
    configVersion: "2.8.0-reg",
    modeTag: "HISTORICAL",
  });
  const s04Hist = histRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.equal(s04Hist.status, "CONFIRMED_AS_RESEARCH");
  assert.equal(histRep.governance?.data_integrity.live_freshness_state, "HISTORICAL_RESEARCH");
});

test("Phase C Regression 3: Scenario-specific threshold profile routing applies per-scenario overrides without bleeding across scenarios", () => {
  const bearBars = makeBearTrendBars(48);
  const lastTs = bearBars[bearBars.length - 1].timestamp;
  const bearHtfRows: MultiTimeframeRow[] = [
    {
      timeframe: "1h",
      role: "HTF_CONFIRMATION",
      trend: "BEARISH",
      structure: "LH / LL · Bearish BOS",
      last_break: "LH / LL · Bearish BOS",
      last_close: bearBars[bearBars.length - 1].close,
      change_pct: -1.8,
      bars_count: 40,
      last_bar_time: lastTs,
      freshness: "HISTORICAL_RESEARCH",
      support_zone: "58800",
      resistance_zone: "60400",
    },
  ];
  const dc = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(lastTs),
  });

  const rep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: bearHtfRows,
    dataContract: dc,
    marketState: "OPEN",
    configVersion: "2.8.0-reg",
    modeTag: "HISTORICAL",
    customThresholdOverrides: [
      { scenario_id: "S04", min_confirm_score: 99 },
    ],
  });

  const s04 = rep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.equal(s04.status, "CANDIDATE", `S04 override min_confirm_score=99 must demote S04 (score=${s04.evidence_score}) from CONFIRMED_AS_RESEARCH to CANDIDATE`);
  assert.equal(rep.governance?.threshold_governance.scenario_profiles_count, 15);
  assert.ok(rep.threshold_profile.scenario_id === "ANY", "Base profile remains ANY while per-scenario routing handles S01-S15");
});

test("Phase C Regression 4: Walk-forward threshold calibration strictly rejects empty validation split instead of falling back to Train", () => {
  // 360 bars: Train (0..179) and Test (270..359) generate >=10 total & >=2 test trades, while Validation (180..269) is flat (0 trades)
  const bars = makeBars(360, (i) => {
    if (i >= 180 && i < 270) {
      return { open: 52000, high: 52005, low: 51995, close: 52000, volume: 1000 };
    }
    const phase = i % 15;
    const base = 52000;
    if (i >= 20 && phase === 0) {
      // Crisp SSL sweep below recent 8-bar low followed by immediate bullish close reclaim & large range
      return {
        open: base - 5,
        high: base + 140,
        low: base - 160,
        close: base + 115,
        volume: 6500,
      };
    }
    const drift = phase * 4;
    return {
      open: base + drift - 4,
      high: base + drift + 10,
      low: base + drift - 10,
      close: base + drift + 4,
      volume: 4200,
    };
  });

  const wf = runWalkForwardThresholdCalibration(bars, "BANKNIFTY", "BANKNIFTY-FUT-I", "5m");
  assert.ok(wf.train_trades + wf.test_trades >= 10, `Expected >=10 total trades, got ${wf.train_trades + wf.test_trades}`);
  assert.ok(wf.test_trades >= 2, `Expected >=2 OOS test trades, got ${wf.test_trades}`);
  assert.equal(wf.validation_trades, 0, "Expected 0 validation trades on flat validation window");
  assert.equal(wf.calibrated, false, "Must NOT mark calibrated=true when validation_trades < 2");
  assert.equal(wf.profile.calibration_source, "DEFAULT");
});

test("Phase C Regression 5: Replay harness strictly filters future-dated HTF mtfRows causally", () => {
  const bars = makeBearTrendBars(40);
  const futureTime = new Date(Date.parse(bars[bars.length - 1].timestamp) + 86_400_000).toISOString();

  const noMtfReplay = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: [],
    configVersion: "2.8.0-reg",
    warmupBars: 22,
    horizonBars: 6,
  });

  const futureMtfRows: MultiTimeframeRow[] = [
    {
      timeframe: "1h",
      role: "HTF_CONFIRMATION",
      trend: "BULLISH",
      structure: "HH/HL",
      last_close: 61500,
      change_pct: 2.5,
      bars_count: 30,
      last_bar_time: futureTime,
      support_zone: "59000",
      resistance_zone: "62000",
    },
  ];

  const withFutureMtfReplay = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: futureMtfRows,
    configVersion: "2.8.0-reg",
    warmupBars: 22,
    horizonBars: 6,
  });

  assert.equal(
    withFutureMtfReplay.pass_a_hash,
    noMtfReplay.pass_a_hash,
    "Future-dated HTF rows must be causally excluded and yield identical replay hash to empty HTF"
  );
});

test("Phase C Regression 6: P6 risk/reward ratio integrates into decision compiler & caps confirmation when R:R < rr_min", () => {
  const bearBars = makeBearTrendBars(48);
  const lastTs = bearBars[bearBars.length - 1].timestamp;
  const dc = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(lastTs),
  });

  const lowRrRep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: [],
    dataContract: dc,
    marketState: "OPEN",
    configVersion: "2.8.0-reg",
    modeTag: "HISTORICAL",
    rrCandidate: 0.85,
  });

  const p6 = lowRrRep.evidence_modules.find((m) => m.id === "P6")!;
  assert.equal(p6.value.rr_candidate, 0.85);
  assert.ok(p6.missing_dependencies.includes("min_risk_reward"));
  const s04 = lowRrRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.notEqual(s04.status, "CONFIRMED_AS_RESEARCH", "Directional scenario must NOT confirm when candidate R:R < rr_min");
  assert.ok(s04.warnings.some((w) => w.affected_data.includes("risk_reward_ratio")));
  assert.equal(lowRrRep.primary_signal?.risk_reward_ratio, 0.85);
});

test("Phase C Regression 7: Scenario calibration strictly isolates scenario_id samples and separates synthetic benchmark attributions", () => {
  const bearBars = makeBearTrendBars(48);
  const lastTs = bearBars[bearBars.length - 1].timestamp;
  const dc = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(lastTs),
  });

  // Only legacy/shared blueprint IDs (E02, D02, A02) are calibrated; S04 itself has 0 samples
  const calMap = new Map<string, ProbabilityCalibrationSummary>([
    [
      "D02",
      {
        scenario_id: "D02",
        sample_size: 25,
        min_required_samples: 10,
        probability_status: "CALIBRATED",
        empirical_frequency: 76,
        uncertainty_interval_95: [56, 89],
        calibration_error: 16,
        regime_coverage: ["TRENDING_5M"],
        note: "D02 only",
      },
    ],
    [
      "E02",
      {
        scenario_id: "E02",
        sample_size: 30,
        min_required_samples: 10,
        probability_status: "CALIBRATED",
        empirical_frequency: 80,
        uncertainty_interval_95: [62, 91],
        calibration_error: 14,
        regime_coverage: ["RANGE_5M"],
        note: "E02 shared blueprint",
      },
    ],
  ]);

  const rep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: [],
    dataContract: dc,
    marketState: "OPEN",
    configVersion: "2.8.0-reg",
    modeTag: "HISTORICAL",
    calibrations: calMap,
  });

  const s04 = rep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.equal(s04.calibration_status, "UNKNOWN", "S04 must NOT inherit D02 sample count/probability as its own calibration");
  assert.equal(s04.calibrated_probability_if_validated, null);
  assert.equal(s04.sample_size, 0);

  // Synthetic benchmark attributions must stay isolated when computing production calibrations
  const mixedAttribs: OutcomeAttributionRecord[] = Array.from({ length: 12 }, (_, i) => ({
    attribution_id: `SYN_${i}`,
    case_id: `SC_${i}`,
    scenario_id: "S04",
    signal_time: new Date(Date.parse("2026-12-10T04:00:00.000Z") + i * 300_000).toISOString(),
    outcome_window_bars: 12,
    resolved_at: new Date(Date.parse("2026-12-10T05:00:00.000Z") + i * 300_000).toISOString(),
    max_favorable_excursion: 90,
    max_adverse_excursion: 10,
    forward_return_pts: 80,
    outcome_label: "FAVORABLE",
    regime_tag: "SYNTHETIC_BENCHMARK|COND_D02|BEARISH_5m",
    evidence_class: "DERIVED",
  }));
  const prodCal = computeProbabilityCalibrations(mixedAttribs, 10, { includeSynthetic: false }).find(
    (c) => c.scenario_id === "S04"
  )!;
  assert.equal(prodCal.probability_status, "UNKNOWN", "Synthetic benchmark attributions must not calibrate live S04");
  assert.equal(prodCal.sample_size, 0);
});
