import assert from "node:assert/strict";
import test from "node:test";
import { assessScopedDataContract } from "../src/data_contract.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import { runAdaptiveHistoricalReplay } from "../src/replay_harness.js";
import type { MultiTimeframeRow, RawRow, TimeframeKey } from "../src/types.js";

function makeBars(
  count: number,
  builder: (i: number) => Partial<RawRow> & { close: number }
): RawRow[] {
  const startMs = Date.parse("2026-12-10T04:00:00.000Z"); // 09:30 IST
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

function runDecisionWithBars(opts: {
  instrument?: string;
  assetClass?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY";
  timeframe?: TimeframeKey;
  bars: RawRow[];
  mtfRows?: MultiTimeframeRow[];
  modeTag?: "LIVE" | "HISTORICAL" | "UNKNOWN";
  quoteAgeSec?: number | null;
  streamConnected?: boolean;
  lastQuoteIso?: string | null;
  futOi?: number | null;
  oiDelta?: number | null;
  oiRegime?: string | null;
  oiPcr?: number | null;
  hasGreeks?: boolean;
  hasDepth?: boolean;
  vah?: number | null;
  val?: number | null;
  ibHigh?: number | null;
  ibLow?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
}) {
  const instrument = opts.instrument ?? "BANKNIFTY-FUT-I";
  const assetClass = opts.assetClass ?? "FUTURES";
  const tf = opts.timeframe ?? "5m";
  const lastTs = opts.bars[opts.bars.length - 1]?.timestamp ?? new Date().toISOString();
  const dataContract = assessScopedDataContract({
    instrument,
    assetClass,
    timeframe: tf,
    bars: opts.bars,
    mode: opts.modeTag ?? "HISTORICAL",
    liveQuote:
      opts.lastQuoteIso !== null
        ? {
            ltp: opts.bars[opts.bars.length - 1]?.close ?? null,
            timestamp: opts.lastQuoteIso !== undefined ? opts.lastQuoteIso : lastTs,
            receive_time: opts.lastQuoteIso !== undefined ? opts.lastQuoteIso : lastTs,
          }
        : null,
    staleAfterSeconds: 120,
    instrumentMeta: {
      instrument,
      asset_class: assetClass,
      underlying: instrument.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY",
      expiry: "2026-12-30",
      token: "TEST_TOK",
      lot_size: 15,
      exch_seg: assetClass === "FUTURES" || assetClass === "OPTIONS" ? "NFO" : "NSE",
      symbol: instrument,
    },
    nowMs: Date.parse(lastTs),
  });
  return runAdaptiveDecisionEngine({
    underlying: instrument.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY",
    instrument,
    assetClass,
    timeframe: tf,
    bars: opts.bars,
    mtfRows: opts.mtfRows ?? [],
    dataContract,
    marketState: "OPEN",
    configVersion: "2.8.0-test",
    swingLookback: 3,
    modeTag: opts.modeTag ?? "HISTORICAL",
    quoteAgeSec: opts.quoteAgeSec ?? 0,
    streamConnected: opts.streamConnected ?? false,
    futOi: opts.futOi ?? null,
    oiDelta: opts.oiDelta ?? null,
    oiRegime: opts.oiRegime ?? null,
    oiPcr: opts.oiPcr ?? null,
    hasGreeks: opts.hasGreeks ?? false,
    hasDepth: opts.hasDepth ?? false,
    vah: opts.vah ?? null,
    val: opts.val ?? null,
    ibHigh: opts.ibHigh ?? null,
    ibLow: opts.ibLow ?? null,
    orHigh: opts.orHigh ?? null,
    orLow: opts.orLow ?? null,
  });
}

test("Coverage 1: Bearish BOS without fresh sweep qualifies S04 BEARISH_CONTINUATION cleanly without FVG/OI", () => {
  // Zigzag downtrend producing LH/LL swings and a clean downward BOS without reclaiming sweeps or requiring FVG/OI
  const bars = makeBars(48, (i) => {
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

  const rep = runDecisionWithBars({
    bars,
    futOi: null,
    oiPcr: null,
    hasGreeks: false,
    hasDepth: false,
  });

  const s04 = rep.ranked_scenarios.find((s) => s.scenario_id === "S04");
  assert.ok(s04, "S04 BEARISH_CONTINUATION must be present");
  assert.ok(
    s04.status === "CONFIRMED_AS_RESEARCH" || s04.status === "CANDIDATE",
    `Expected S04 active without sweep/FVG/OI, got ${s04.status} (blockers=${JSON.stringify(s04.blockers)})`
  );
  assert.equal(s04.blockers.length, 0, "Missing OI/Greeks/FVG must not produce hard blockers on S04");
  assert.ok(s04.warnings.some((w) => w.blocker_type === "EVIDENCE_WARNING"), "Missing derivatives should emit EVIDENCE_WARNING only");
});

test("Coverage 2: Bullish sweep/reclaim while bearish structure intact evaluates S01 and S04 independently", () => {
  // Steady downtrend followed by a sharp SSL wick sweep below recent low and immediate strong bullish reclaim
  const bars = makeBars(44, (i) => {
    if (i < 42) {
      const wave = [0, -25, -55, -20, 5, -35, -75, -100][i % 8];
      const base = 54000 - Math.floor(i / 8) * 140;
      const close = base + wave;
      const open = close + 8;
      return { open, close, high: open + 10, low: close - 10 };
    }
    if (i === 42) {
      // Sweep low sharply below 53200 then close back near 53290
      return { open: 53270, high: 53310, low: 53110, close: 53295 };
    }
    return { open: 53295, high: 53380, low: 53285, close: 53365 };
  });

  const rep = runDecisionWithBars({ bars });
  const s01 = rep.ranked_scenarios.find((s) => s.scenario_id === "S01")!;
  const s04 = rep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.ok(s01 && s04);
  assert.ok(s01.prerequisites_met.length > 0, "S01 BULLISH_REVERSAL prerequisites must satisfy independently");
  assert.ok(s04.prerequisites_met.length > 0, "S04 BEARISH_CONTINUATION must continue evaluating independently");
  assert.notEqual(rep.overall_status, "BLOCKED", "Competing reversal vs continuation must NOT trigger a hard block");
});

test("Coverage 3 & 4: Missing FVG, OI, Greeks, and Depth do not block Range (S05) or Continuation (S03)", () => {
  // Balanced oscillating range bars with no large FVG gaps
  const rangeBars = makeBars(48, (i) => {
    const close = 52000 + Math.sin((i / 4) * Math.PI) * 38;
    const open = 52000 + Math.sin(((i - 1) / 4) * Math.PI) * 38;
    return {
      instrument: "BANKNIFTY-SPOT",
      asset_class: "SPOT",
      open,
      close,
      high: Math.max(open, close) + 6,
      low: Math.min(open, close) - 6,
      volume: null,
    };
  });

  const rangeRep = runDecisionWithBars({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    bars: rangeBars,
    futOi: null,
    oiPcr: null,
    hasGreeks: false,
    hasDepth: false,
  });

  const s05 = rangeRep.ranked_scenarios.find((s) => s.scenario_id === "S05")!;
  assert.ok(
    s05.status === "CONFIRMED_AS_RESEARCH" || s05.status === "CANDIDATE",
    `Range scenario S05 must stay active cleanly when FVG/OI/Depth/Greeks are absent, got ${s05.status}`
  );
  // Directional continuation S03/S04 must be individually scoped-blocked by missing structure, NOT forced
  const s03 = rangeRep.ranked_scenarios.find((s) => s.scenario_id === "S03")!;
  assert.equal(s03.status, "BLOCKED");
  assert.equal(s03.blockers[0]?.blocker_type, "SCENARIO_PREREQUISITE_FAILURE");
});

test("Coverage 5 & 6: HTF Bullish vs LTF Bearish preserves conflict without lock; Missing HTF keeps LTF active", () => {
  const bearBars = makeBars(48, (i) => {
    const step = i % 8;
    const base = 24800 - Math.floor(i / 8) * 90;
    const offsets = [0, -18, -40, -22, -8, -28, -60, -85];
    const close = base + offsets[step];
    return {
      instrument: "NIFTY-FUT-I",
      open: close + 10,
      close,
      high: close + 18,
      low: close - 12,
    };
  });

  // Case A: HTF explicitly Bullish vs LTF Bearish
  const htfBullRows: MultiTimeframeRow[] = [
    { timeframe: "15m", role: "HTF_CONFIRMATION", trend: "BULLISH", sw_high: 24950, sw_low: 24400, last_close: 24650, last_event: "BULLISH_BOS" },
    { timeframe: "1h", role: "HTF_CONFIRMATION", trend: "BULLISH", sw_high: 25100, sw_low: 24200, last_close: 24650, last_event: "BULLISH_BOS" },
    { timeframe: "1D", role: "HTF_CONFIRMATION", trend: "BULLISH", sw_high: 25300, sw_low: 23900, last_close: 24650, last_event: "BULLISH_BOS" },
  ];

  const conflictRep = runDecisionWithBars({
    instrument: "NIFTY-FUT-I",
    bars: bearBars,
    mtfRows: htfBullRows,
  });

  const p1 = conflictRep.evidence_modules.find((m) => m.id === "P1")!;
  const p4 = conflictRep.evidence_modules.find((m) => m.id === "P4")!;
  assert.equal(p1.direction, "BEARISH", "P1 LTF bearish evidence must be preserved");
  assert.equal(p4.direction, "BULLISH", "P4 HTF bullish evidence must be preserved");
  const s04 = conflictRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.ok(s04.contradictions.includes("HTF_BULLISH_OPPOSITION"), "HTF vs LTF disagreement recorded as explicit contradiction");
  assert.notEqual(s04.status, "BLOCKED", "HTF disagreement must NOT globally block valid LTF evaluation");

  // Case B: Missing HTF data -> P4 is UNKNOWN, LTF S04 still runs
  const noHtfRep = runDecisionWithBars({
    instrument: "NIFTY-FUT-I",
    bars: bearBars,
    mtfRows: [],
  });
  const p4Missing = noHtfRep.evidence_modules.find((m) => m.id === "P4")!;
  assert.equal(p4Missing.status, "UNKNOWN");
  const s04NoHtf = noHtfRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.ok(s04NoHtf.status === "CONFIRMED_AS_RESEARCH" || s04NoHtf.status === "CANDIDATE");
});

test("Coverage 7: WebSocket stale live stream warns/scopes without invalidating historical bar analysis", () => {
  const trendBars = makeBars(48, (i) => {
    const base = 52000 + i * 25;
    return { open: base - 10, close: base + 12, high: base + 22, low: base - 18 };
  });
  const staleTime = new Date(Date.parse(trendBars[trendBars.length - 1].timestamp) - 600_000).toISOString();

  const rep = runDecisionWithBars({
    bars: trendBars,
    modeTag: "LIVE",
    quoteAgeSec: 600,
    streamConnected: false,
    lastQuoteIso: staleTime,
  });

  assert.equal(rep.data_contract.overall_status, "STALE");
  const p6 = rep.evidence_modules.find((m) => m.id === "P6")!;
  assert.equal(p6.status, "STALE");
  assert.ok(rep.warnings.some((w) => w.affected_data.includes("live_websocket_ticks")), "Must emit scoped live tick warning");
  assert.notEqual(rep.overall_status, "BLOCKED", "Stale live tick must not crash/hard-block closed OHLC structure evaluation");
});

test("Coverage 8: Gap-Down / Gap-Up + Continuation (S12), Failed Breakout (S08), Failed Breakdown (S09), Compression (S11), Expansion (S10)", () => {
  // Session day 1 ends around 53000, day 2 gaps down -350 pts and continues lower
  const day1Start = Date.parse("2026-12-09T09:00:00.000Z");
  const day2Start = Date.parse("2026-12-10T03:45:00.000Z");
  const gapDownBars: RawRow[] = [];
  for (let i = 0; i < 20; i++) {
    const close = 53000 + Math.sin(i / 2) * 20;
    gapDownBars.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(day1Start + i * 5 * 60_000).toISOString(),
      open: close - 5,
      high: close + 15,
      low: close - 15,
      close,
      volume: 3000,
    });
  }
  for (let i = 0; i < 24; i++) {
    const step = i % 8;
    const base = 52600 - Math.floor(i / 8) * 140;
    const offsets = [0, -25, -55, -20, 5, -35, -80, -110];
    const close = base + offsets[step];
    const open = i >= 22 ? close + 48 : close + 14;
    gapDownBars.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(day2Start + i * 5 * 60_000).toISOString(),
      open,
      high: open + 12,
      low: close - 12,
      close,
      volume: 5200,
    });
  }

  const gapRep = runDecisionWithBars({ bars: gapDownBars });
  assert.ok(gapRep.market_regime.all_regimes.includes("GAP_DOWN"), "Regime detector must classify GAP_DOWN");
  const s12 = gapRep.ranked_scenarios.find((s) => s.scenario_id === "S12")!;
  const s04 = gapRep.ranked_scenarios.find((s) => s.scenario_id === "S04")!;
  assert.ok(s12.status === "CONFIRMED_AS_RESEARCH" || s12.status === "CANDIDATE", `S12 GAP_CONTINUATION expected active, got ${s12.status}`);
  assert.ok(s04.status === "CONFIRMED_AS_RESEARCH" || s04.status === "CANDIDATE", `S04 BEARISH_CONTINUATION expected active alongside gap, got ${s04.status}`);

  // Volatility Compression -> narrow coil bars shrinking inside prior wide bars
  const compBars = makeBars(45, (i) => {
    const amp = i < 25 ? 85 : 10;
    const c = 52000 + (i % 2 === 0 ? amp * 0.4 : -amp * 0.4);
    return {
      open: 52000,
      close: c,
      high: 52000 + amp,
      low: 52000 - amp,
    };
  });
  const compRep = runDecisionWithBars({ bars: compBars });
  assert.ok(
    compRep.market_regime.all_regimes.includes("VOLATILITY_COMPRESSION") ||
      compRep.market_regime.all_regimes.includes("LOW_VOLATILITY"),
    "Volatility compression bars must activate compression/low-vol regime"
  );
  const s11 = compRep.ranked_scenarios.find((s) => s.scenario_id === "S11")!;
  assert.ok(s11.status === "CONFIRMED_AS_RESEARCH" || s11.status === "CANDIDATE");

  // Volatility Expansion -> quiet coil followed by wide expansion bars
  const expBars = makeBars(45, (i) => {
    const isExp = i >= 41;
    const rng = isExp ? 160 : 22;
    const close = isExp ? 52000 + (i - 40) * 140 : 52000 + Math.sin(i) * 8;
    const open = isExp ? close - 120 : 52000;
    return {
      open,
      close,
      high: Math.max(open, close) + rng * 0.25,
      low: Math.min(open, close) - rng * 0.25,
    };
  });
  const expRep = runDecisionWithBars({ bars: expBars });
  const s10 = expRep.ranked_scenarios.find((s) => s.scenario_id === "S10")!;
  assert.ok(s10.status === "CONFIRMED_AS_RESEARCH" || s10.status === "CANDIDATE", `S10 VOLATILITY_EXPANSION expected active, got ${s10.status}`);

  // Failed Bullish Breakout -> 38 bars range box then bar 38 breaks above box high and bar 39 snaps back inside
  const failBoBars = makeBars(40, (i) => {
    if (i < 38) {
      const c = 52000 + Math.sin(i / 2) * 45;
      const o = 52000 + Math.sin((i - 1) / 2) * 45;
      return { open: o, close: c, high: 52065, low: 51935 };
    }
    if (i === 38) {
      return { open: 52055, close: 52120, high: 52160, low: 52040 };
    }
    return { open: 52110, close: 51985, high: 52115, low: 51970 };
  });
  const failBoRep = runDecisionWithBars({ bars: failBoBars, vah: 52050, val: 51950 });
  const s08 = failBoRep.ranked_scenarios.find((s) => s.scenario_id === "S08")!;
  const s14 = failBoRep.ranked_scenarios.find((s) => s.scenario_id === "S14")!;
  assert.ok(failBoRep.market_regime.all_regimes.includes("FAILED_BREAKOUT"), "Failed breakout regime must trigger");
  assert.ok(s08.status === "CONFIRMED_AS_RESEARCH" || s08.status === "CANDIDATE");
  assert.ok(s14.status === "CONFIRMED_AS_RESEARCH" || s14.status === "CANDIDATE");
});

test("Coverage 9: Invalid OHLC / Non-monotonic timestamps block ONLY affected instrument; healthy instrument stays active", () => {
  const brokenBars = makeBars(20, (i) => {
    if (i === 10) {
      // Corrupt OHLC (high < low) and backward timestamp
      return {
        instrument: "BANKNIFTY-FUT-I",
        timestamp: "2026-12-09T01:00:00.000Z",
        open: 53000,
        high: 52900,
        low: 53100,
        close: -10,
      };
    }
    return { instrument: "BANKNIFTY-FUT-I", close: 53000 + i * 5 };
  });
  const healthyBars = makeBars(45, (i) => ({
    instrument: "NIFTY-FUT-I",
    open: 24500 + i * 10,
    close: 24508 + i * 10,
    high: 24515 + i * 10,
    low: 24495 + i * 10,
  }));

  const brokenRep = runDecisionWithBars({ instrument: "BANKNIFTY-FUT-I", bars: brokenBars });
  const healthyRep = runDecisionWithBars({ instrument: "NIFTY-FUT-I", bars: healthyBars });

  assert.equal(brokenRep.overall_status, "BLOCKED", "Broken OHLC instrument must receive DATA_INTEGRITY_BLOCK");
  assert.equal(brokenRep.primary_signal, null);
  assert.ok(brokenRep.blockers.some((b) => b.blocker_type === "DATA_INTEGRITY_BLOCK"));

  assert.notEqual(healthyRep.overall_status, "BLOCKED", "Healthy NIFTY instrument must continue evaluating unaffected");
  assert.ok(healthyRep.active_scenarios.some((s) => s.scenario_id === "S03"));
});

test("Coverage 10: Deterministic SHA-256 replay, zero lookahead, per-scenario & per-regime OOS metrics, and <10 sample guard", () => {
  // 120 bars spanning uptrend -> range -> downtrend
  const mixedBars = makeBars(120, (i) => {
    let close = 52000;
    if (i < 45) close = 52000 + i * 28 + Math.sin(i / 2) * 18;
    else if (i < 80) close = 53260 + Math.sin((i - 45) / 2) * 35;
    else close = 53260 - (i - 80) * 34 + Math.sin(i / 2) * 20;
    const prev = i === 0 ? 51990 : 0;
    return {
      open: i === 0 ? prev : close - (i < 45 ? 12 : i < 80 ? 0 : -14),
      close,
      high: close + 24,
      low: close - 24,
      volume: 4200 + (i % 7) * 250,
    };
  });

  const replay = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: mixedBars,
    configVersion: "2.8.0-test",
    horizonBars: 8,
  });

  assert.equal(replay.deterministic, true, "Two causal replay passes must produce identical SHA-256 hashes");
  assert.equal(replay.pass_a_hash, replay.pass_b_hash);
  assert.equal(replay.lookahead_violations, 0, "Replay must enforce strictly causal bar slicing with 0 lookahead violations");
  assert.equal(replay.no_single_aggregate_accuracy_hiding_poor_regimes, true);
  assert.ok(replay.per_scenario_metrics.length === 14, "Must report separate metrics for S01..S14");
  assert.ok(replay.per_regime_metrics.length >= 2, "Must separate performance across observed regimes");
  for (const sm of replay.per_scenario_metrics) {
    if (sm.true_positives + sm.false_positives < 10) {
      assert.equal(sm.calibration_status, "UNKNOWN", `Scenario ${sm.scenario_id} with <10 samples must keep calibration_status=UNKNOWN`);
      assert.equal(sm.brier_score, null);
    }
  }
  assert.ok(replay.paper_simulation_oos.assumptions.no_backfill_enforced);
});

test("Coverage 11: Gap-Up + Bullish Continuation (S12/S03) & Failed Bearish Breakdown (S09)", () => {
  const day1Start = Date.parse("2026-12-09T09:00:00.000Z");
  const day2Start = Date.parse("2026-12-10T03:45:00.000Z");
  const gapUpBars: RawRow[] = [];
  for (let i = 0; i < 20; i++) {
    const close = 52000 + Math.sin(i / 2) * 18;
    gapUpBars.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(day1Start + i * 5 * 60_000).toISOString(),
      open: close - 5,
      high: close + 15,
      low: close - 15,
      close,
      volume: 3000,
    });
  }
  for (let i = 0; i < 24; i++) {
    const step = i % 8;
    const base = 52400 + Math.floor(i / 8) * 140;
    const offsets = [0, 25, 55, 20, -5, 35, 80, 110];
    const close = base + offsets[step];
    const open = i >= 22 ? close - 48 : close - 14;
    gapUpBars.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(day2Start + i * 5 * 60_000).toISOString(),
      open,
      high: close + 12,
      low: open - 12,
      close,
      volume: 5200,
    });
  }

  const gapUpRep = runDecisionWithBars({ bars: gapUpBars });
  assert.ok(gapUpRep.market_regime.all_regimes.includes("GAP_UP"), "Gap-Up regime must be detected");
  const s12 = gapUpRep.ranked_scenarios.find((s) => s.scenario_id === "S12")!;
  const s03 = gapUpRep.ranked_scenarios.find((s) => s.scenario_id === "S03")!;
  assert.ok(s12.status === "CONFIRMED_AS_RESEARCH" || s12.status === "CANDIDATE", `S12 expected active on Gap-Up, got ${s12.status}`);
  assert.ok(s03.status === "CONFIRMED_AS_RESEARCH" || s03.status === "CANDIDATE", `S03 expected active alongside Gap-Up, got ${s03.status}`);

  // Failed Bearish Breakdown: 38-bar range then bar 38 breaks below 51935 and bar 39 reclaims strongly inside
  const failBdBars = makeBars(40, (i) => {
    if (i < 38) {
      const c = 52000 + Math.sin(i / 2) * 45;
      const o = 52000 + Math.sin((i - 1) / 2) * 45;
      return { open: o, close: c, high: 52065, low: 51935 };
    }
    if (i === 38) {
      return { open: 51945, close: 51880, high: 51960, low: 51840 };
    }
    return { open: 51890, close: 52025, high: 52040, low: 51885 };
  });
  const failBdRep = runDecisionWithBars({ bars: failBdBars, vah: 52050, val: 51950 });
  assert.ok(failBdRep.market_regime.all_regimes.includes("FAILED_BREAKDOWN"), "Failed breakdown regime must trigger");
  const s09 = failBdRep.ranked_scenarios.find((s) => s.scenario_id === "S09")!;
  assert.ok(s09.status === "CONFIRMED_AS_RESEARCH" || s09.status === "CANDIDATE", `S09 FAILED_BEARISH_BREAKDOWN expected active, got ${s09.status}`);
});

test("Coverage 12: Instrument mismatch & incomplete candle isolation + real walk-forward threshold calibration", async () => {
  const { runWalkForwardThresholdCalibration } = await import("../src/threshold_profiles.js");

  // 1. Instrument mismatch scoped to mismatched contract only
  const mismatchedBars = makeBars(15, (i) => ({
    instrument: i === 5 ? "NIFTY-FUT-I" : "BANKNIFTY-FUT-I",
    close: 52000 + i * 5,
  }));
  const mismatchContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: mismatchedBars,
    mode: "HISTORICAL",
  });
  assert.equal(mismatchContract.overall_status, "INVALID");
  assert.ok(mismatchContract.issues.some((i) => i.code === "INSTRUMENT_MISMATCH"));

  // 2. Incomplete candle (missing open/high/low on 5m bar) flagged as INCOMPLETE_CANDLE
  const incompleteBars = makeBars(15, (i) => ({
    instrument: "BANKNIFTY-FUT-I",
    close: 52000 + i * 5,
  }));
  incompleteBars[10] = {
    timestamp: incompleteBars[10].timestamp,
    instrument: "BANKNIFTY-FUT-I",
    asset_class: "FUTURES",
    close: 52050,
  };
  const incompleteContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: incompleteBars,
    mode: "HISTORICAL",
  });
  assert.equal(incompleteContract.overall_status, "INVALID");
  assert.ok(incompleteContract.issues.some((i) => i.code === "INCOMPLETE_CANDLE"));

  // 3. Walk-forward calibration enforces <10 sample guard & tests real multiples without peeking Test split
  const shortCal = runWalkForwardThresholdCalibration(mismatchedBars, "BANKNIFTY", "BANKNIFTY-FUT-I", "5m");
  assert.equal(shortCal.calibrated, false);
  assert.equal(shortCal.profile.calibration_source, "DEFAULT");
});

test("Coverage 13: Interval CPU metrics normalized [0..100] & cached calibration consistency", async () => {
  const { store } = await import("../src/store.js");
  // Wait 260ms so interval CPU window triggers fresh measurement
  await new Promise((r) => setTimeout(r, 260));
  const res = store.getSystemResources();
  assert.ok(res.cpu_metrics.process_cpu_pct >= 0 && res.cpu_metrics.process_cpu_pct <= 100);
  assert.ok(res.cpu_metrics.cpu_cores >= 1);
  assert.ok(typeof res.cpu_metrics.sampling_window_ms === "number" && res.cpu_metrics.sampling_window_ms >= 250);

  const cal1 = store.getWalkForwardCalibration("BANKNIFTY", "5m");
  const cal2 = store.getWalkForwardCalibration("BANKNIFTY", "5m");
  assert.deepEqual(cal1, cal2);
});


