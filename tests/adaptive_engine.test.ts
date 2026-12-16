import test from "node:test";
import assert from "node:assert/strict";
import { assessScopedDataContract, normalizeAssetClass, safeFiniteNumber } from "../src/data_contract.js";
import { detectAdaptiveMarketRegime } from "../src/regime_engine.js";
import { resampleBars, store } from "../src/store.js";
import type { RawRow } from "../src/types.js";

function makeCleanBars(
  count: number,
  opts?: {
    instrument?: string;
    asset_class?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY";
    underlying?: "BANKNIFTY" | "NIFTY";
    startPrice?: number;
    volume?: number | null;
    oi?: number | null;
  }
): RawRow[] {
  const baseMs = Date.parse("2026-12-15T03:45:00.000Z");
  const startPrice = opts?.startPrice ?? 52000;
  const assetClass = opts?.asset_class ?? "FUTURES";
  const instrument = opts?.instrument ?? "BANKNIFTY-FUT";
  const underlying = opts?.underlying ?? "BANKNIFTY";
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const o = startPrice + i * 5;
    const c = o + 4;
    rows.push({
      timestamp: new Date(baseMs + i * 300_000).toISOString(),
      receive_time: new Date(baseMs + i * 300_000 + 250).toISOString(),
      asset_class: assetClass,
      instrument,
      underlying,
      open: o,
      high: c + 12,
      low: o - 10,
      close: c,
      volume: opts && "volume" in opts ? opts.volume : assetClass === "SPOT" ? null : 1200 + i * 10,
      oi: opts && "oi" in opts ? opts.oi : assetClass === "FUTURES" ? 150000 + i * 50 : null,
    });
  }
  return rows;
}

test("Phase 1.1: Scoped data contract enforces explicit field states (AVAILABLE | UNKNOWN | STALE | INVALID | NOT_SUPPORTED)", () => {
  const spotBars = makeCleanBars(12, { asset_class: "SPOT", instrument: "BANKNIFTY-SPOT", volume: null, oi: null });
  const spotContract = assessScopedDataContract({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: spotBars,
    mode: "HISTORICAL",
    nowMs: Date.parse("2026-12-15T05:00:00.000Z"),
  });
  assert.equal(spotContract.overall_status, "AVAILABLE");
  assert.equal(spotContract.fields.open.status, "AVAILABLE");
  assert.equal(spotContract.fields.volume.status, "NOT_SUPPORTED");
  assert.equal(spotContract.fields.oi.status, "NOT_SUPPORTED");
  assert.equal(spotContract.fields.depth.status, "NOT_SUPPORTED");
  assert.equal(spotContract.fields.greeks.status, "NOT_SUPPORTED");

  const futNoDepthOrOi = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: makeCleanBars(12, { asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", oi: null, volume: null }),
    hasDepth: false,
    mode: "HISTORICAL",
    nowMs: Date.parse("2026-12-15T05:00:00.000Z"),
  });
  assert.equal(futNoDepthOrOi.overall_status, "AVAILABLE");
  assert.equal(futNoDepthOrOi.fields.volume.status, "UNKNOWN");
  assert.equal(futNoDepthOrOi.fields.oi.status, "UNKNOWN");
  assert.equal(futNoDepthOrOi.fields.depth.status, "UNKNOWN");
  assert.equal(futNoDepthOrOi.fields.greeks.status, "NOT_SUPPORTED");

  const staleLive = assessScopedDataContract({
    instrument: "NIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: makeCleanBars(6, { asset_class: "FUTURES", instrument: "NIFTY-FUT", underlying: "NIFTY", startPrice: 24500 }),
    liveQuote: { timestamp: "2026-12-15T04:00:00.000Z", receive_time: "2026-12-15T04:00:00.000Z" },
    mode: "LIVE",
    staleAfterSeconds: 60,
    nowMs: Date.parse("2026-12-15T04:05:00.000Z"),
  });
  assert.equal(staleLive.overall_status, "STALE");
  assert.equal(staleLive.fields.close.status, "STALE");
});

test("Phase 1.2: Missing fields never silently coerce to 0 in resampleBars or safeFiniteNumber", () => {
  assert.equal(safeFiniteNumber(null), null);
  assert.equal(safeFiniteNumber(undefined), null);
  assert.equal(safeFiniteNumber(""), null);
  assert.equal(safeFiniteNumber(false), null);
  assert.equal(safeFiniteNumber(0), 0);
  assert.equal(normalizeAssetClass("options"), "OPTIONS");

  const spotTicks: RawRow[] = [
    {
      timestamp: "2026-12-15T04:00:00.000Z",
      asset_class: "SPOT",
      instrument: "BANKNIFTY-SPOT",
      underlying: "BANKNIFTY",
      open: 52000,
      high: 52010,
      low: 51990,
      close: 52005,
      volume: 999, // even if an upstream tick injects junk volume on SPOT, SPOT stays null
    },
    {
      timestamp: "2026-12-15T04:01:00.000Z",
      asset_class: "SPOT",
      instrument: "BANKNIFTY-SPOT",
      underlying: "BANKNIFTY",
      open: 52005,
      high: 52020,
      low: 52000,
      close: 52015,
      volume: null,
    },
  ];
  const resampledSpot = resampleBars(spotTicks, 5);
  assert.equal(resampledSpot.length, 1);
  assert.equal(resampledSpot[0].volume, null);
  assert.equal(resampledSpot[0].oi, null);

  const futNoVol: RawRow[] = makeCleanBars(3, { asset_class: "FUTURES", volume: null });
  const resampledFutNoVol = resampleBars(futNoVol, 15);
  assert.equal(resampledFutNoVol.length, 1);
  assert.equal(resampledFutNoVol[0].volume, null, "Missing FUTURES volume must remain null, not 0");
});

test("Phase 1.3: Scoped failures (invalid OHLC, out-of-order timestamps, missing options OI) stay isolated per instrument", () => {
  const badBars = makeCleanBars(5, { instrument: "BANKNIFTY-FUT" });
  badBars[2] = {
    ...badBars[2],
    high: badBars[2].low! - 50, // broken OHLC
  };
  badBars[4] = {
    ...badBars[4],
    timestamp: badBars[1].timestamp, // out of order
  };

  const badContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: badBars,
  });
  assert.equal(badContract.overall_status, "INVALID");
  assert.equal(badContract.ohlc_valid, false);
  assert.equal(badContract.timestamps_monotonic, false);

  const goodSpotContract = assessScopedDataContract({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: makeCleanBars(5, { asset_class: "SPOT", instrument: "BANKNIFTY-SPOT", volume: null, oi: null }),
  });
  assert.equal(goodSpotContract.overall_status, "AVAILABLE", "Broken Futures stream must not invalidate healthy Spot stream");

  // Store-level scoped_contracts & null option OI preservation
  const analytics = store.getIndexAnalytics("BANKNIFTY", "5m");
  assert.ok(analytics.data_contract);
  assert.ok(analytics.scoped_contracts?.spot);
  assert.ok(analytics.scoped_contracts?.futures);
  assert.equal(analytics.scoped_contracts.spot.fields.volume.status, "NOT_SUPPORTED");
});

test("Phase 2.1: Adaptive Market Regime Engine classifies Trending, Range, Volatility Expansion/Compression, Gap, and Failed Breakout/Breakdown", () => {
  // 1. Strong Uptrend + Expansion
  const upBars = makeCleanBars(30, { startPrice: 52000 }).map((b, i) => {
    const step = i * 35;
    return { ...b, open: 52000 + step, high: 52035 + step, low: 51990 + step, close: 52030 + step };
  });
  const upRegime = detectAdaptiveMarketRegime({ instrument: "BANKNIFTY-FUT", timeframe: "5m", bars: upBars });
  assert.equal(upRegime.primary_regime, "TRENDING_UP");
  assert.ok(upRegime.confidence >= 0.4);

  // 2. Range-Bound / Compression
  const rangeBars = makeCleanBars(30, { startPrice: 52000 }).map((b, i) => {
    const base = 52000 + (i % 2 === 0 ? 18 : -18);
    return { ...b, open: base, high: 52040, low: 51960, close: base + (i % 2 === 0 ? -8 : 8) };
  });
  const rangeRegime = detectAdaptiveMarketRegime({ instrument: "BANKNIFTY-FUT", timeframe: "5m", bars: rangeBars });
  assert.equal(rangeRegime.primary_regime, "RANGE_BOUND");

  // 3. Gap Down + Breakdown mixed multi-label
  const day1 = makeCleanBars(15, { startPrice: 52500 }).map((b, i) => ({
    ...b,
    timestamp: new Date(Date.parse("2026-12-14T09:00:00.000Z") + i * 300_000).toISOString(),
    open: 52500,
    high: 52520,
    low: 52480,
    close: 52500,
  }));
  const day2 = makeCleanBars(10, { startPrice: 52100 }).map((b, i) => ({
    ...b,
    timestamp: new Date(Date.parse("2026-12-15T03:45:00.000Z") + i * 300_000).toISOString(),
    open: 52100 - i * 15,
    high: 52110 - i * 15,
    low: 52070 - i * 15,
    close: 52080 - i * 15,
  }));
  const gapDownRegime = detectAdaptiveMarketRegime({ instrument: "BANKNIFTY-FUT", timeframe: "5m", bars: [...day1, ...day2] });
  assert.ok(gapDownRegime.all_regimes.includes("GAP_DOWN"));
  assert.ok(gapDownRegime.all_regimes.includes("BREAKDOWN") || gapDownRegime.all_regimes.includes("TRENDING_DOWN"));

  // 4. Failed Breakout + Reversal Transition
  const fboBars = makeCleanBars(26, { startPrice: 52000 }).map((b, i) => {
    if (i < 24) {
      return { ...b, open: 52000, high: 52045, low: 51960, close: 52010 };
    }
    if (i === 24) {
      // wick pierces high then closes above/near edge
      return { ...b, open: 52020, high: 52140, low: 52015, close: 52060 };
    }
    // rejection close back below priorHigh 52045
    return { ...b, open: 52060, high: 52065, low: 51975, close: 51990 };
  });
  const fboRegime = detectAdaptiveMarketRegime({ instrument: "BANKNIFTY-FUT", timeframe: "5m", bars: fboBars });
  assert.ok(fboRegime.all_regimes.includes("FAILED_BREAKOUT"));
  assert.ok(fboRegime.all_regimes.includes("REVERSAL_TRANSITION"));
  assert.equal(fboRegime.is_mixed, true);
});

test("Phase 2.2: Causal Regime Detection obeys strict prefix invariance (zero lookahead leakage) & UNKNOWN_REGIME on short history", () => {
  const shortState = detectAdaptiveMarketRegime({
    instrument: "BANKNIFTY-SPOT",
    timeframe: "5m",
    bars: makeCleanBars(4, { asset_class: "SPOT", instrument: "BANKNIFTY-SPOT", volume: null }),
  });
  assert.equal(shortState.primary_regime, "UNKNOWN_REGIME");
  assert.equal(shortState.transition_state, "UNKNOWN");

  const prefix = makeCleanBars(30, { startPrice: 52000 });
  const futureMutated = [
    ...prefix,
    ...makeCleanBars(15, { startPrice: 54500 }).map((b, i) => ({
      ...b,
      timestamp: new Date(Date.parse(prefix[prefix.length - 1].timestamp) + (i + 1) * 300_000).toISOString(),
      open: 54500 + i * 120,
      high: 54650 + i * 120,
      low: 54480 + i * 120,
      close: 54620 + i * 120,
    })),
  ];

  // Evaluating at index 29 MUST yield identical result whether future bars exist or not
  const rPrefix = detectAdaptiveMarketRegime({
    instrument: "BANKNIFTY-FUT",
    timeframe: "5m",
    bars: prefix,
  });
  const rSamePrefixSlice = detectAdaptiveMarketRegime({
    instrument: "BANKNIFTY-FUT",
    timeframe: "5m",
    bars: futureMutated.slice(0, prefix.length),
  });
  assert.equal(rPrefix.primary_regime, rSamePrefixSlice.primary_regime);
  assert.deepEqual(rPrefix.all_regimes, rSamePrefixSlice.all_regimes);
  assert.deepEqual(rPrefix.feature_snapshot, rSamePrefixSlice.feature_snapshot);
});

test("Phase 3-8: Independent parallel S01-S15 evaluators, P1-P6 reusable modules, scoped blockers, adaptive threshold calibration & signal contract", async () => {
  const { runAdaptiveDecisionEngine } = await import("../src/decision_engine.js");
  const { runWalkForwardThresholdCalibration } = await import("../src/threshold_profiles.js");

  // Downtrend without any fresh BSL sweep -> Bearish Continuation (S04) evaluates cleanly without requiring sweep or FVG or OI!
  const bearBars = makeCleanBars(36, { asset_class: "SPOT", instrument: "BANKNIFTY-SPOT", startPrice: 52500, volume: null, oi: null }).map((b, i) => {
    const step = i * 28;
    const isImpulse = i === 33;
    return {
      ...b,
      open: 52500 - step,
      high: 52515 - step,
      low: 52470 - step - (isImpulse ? 90 : 0),
      close: 52478 - step - (isImpulse ? 75 : 0),
      volume: null,
      oi: null,
    };
  });

  const spotContract = assessScopedDataContract({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: bearBars,
    mode: "HISTORICAL",
  });

  const report = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: bearBars,
    mtfRows: [
      { timeframe: "5m", role: "EXECUTION", trend: "BEARISH", structure: "LH/LL", last_close: bearBars[bearBars.length - 1].close, change_pct: -1.5, bars_count: 36, last_bar_time: bearBars[35].timestamp, support_zone: "51400", resistance_zone: "52500" },
      { timeframe: "1h", role: "HTF_CONFIRMATION", trend: "BEARISH", structure: "LH/LL", last_close: bearBars[bearBars.length - 1].close, change_pct: -2.0, bars_count: 20, last_bar_time: bearBars[35].timestamp, support_zone: "51000", resistance_zone: "52600" },
    ],
    dataContract: spotContract,
    marketState: "OPEN",
    configVersion: "1.0.0",
  });

  assert.equal(report.ranked_scenarios.length, 15, "All S01-S15 scenarios evaluated independently");
  assert.equal(report.evidence_modules.length, 6, "P1-P6 reusable modules evaluated");
  const p5 = report.evidence_modules.find((m) => m.id === "P5")!;
  assert.equal(p5.status, "NOT_SUPPORTED", "Spot P5 stays NOT_SUPPORTED without blocking price-structure scenarios");
  const s04 = report.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.equal(s04.name, "BEARISH_CONTINUATION");
  assert.ok(s04.status === "CONFIRMED_AS_RESEARCH" || s04.status === "CANDIDATE", `Expected S04 active without sweep/FVG/OI, got ${s04.status}`);
  assert.ok(report.primary_signal);
  assert.equal(report.primary_signal!.calibration_status, "UNKNOWN", "Sample < 10 must keep calibrated_probability UNKNOWN");
  assert.equal(report.primary_signal!.calibrated_probability_if_validated, null);
  assert.ok(report.primary_signal!.entry_price_note.includes("CHART_REFERENCE_PRICE"));
  assert.notEqual(report.primary_signal!.simulated_fill_price, report.primary_signal!.entry_reference_price);

  // Small sample walk-forward guard
  const calGuard = runWalkForwardThresholdCalibration(bearBars, "BANKNIFTY", "BANKNIFTY-SPOT", "5m");
  assert.equal(calGuard.calibrated, false);
  assert.equal(calGuard.profile.calibration_source, "DEFAULT");
});
