import test from "node:test";
import assert from "node:assert/strict";
import { runAdaptiveSignalsPaperSimulation, runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { runAdaptiveHistoricalReplay } from "../src/replay_harness.js";
import type { RawRow } from "../src/types.js";

function makeAmbiguousBarSeries(): RawRow[] {
  const startMs = Date.parse("2026-12-10T03:45:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < 36; i++) {
    const base = 52000;
    let open = base;
    let high = base + 20;
    let low = base - 20;
    let close = base + 5;
    if (i === 24) {
      // Strong SSL sweep + reclaim triggers BULLISH signal
      open = 51990;
      low = 51850;
      close = 52040;
      high = 52055;
    } else if (i === 25) {
      // Next fill bar opens inside safe range, then spikes wide enough to hit BOTH SL (<51820) and 2R Target (>52520) intrabar
      open = 52045;
      low = 51750;
      high = 52700;
      close = 52550;
    }
    rows.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 3000,
    });
  }
  return rows;
}

function makeTrendReplaySeries(count = 110): RawRow[] {
  const startMs = Date.parse("2026-12-10T03:45:00.000Z");
  const rows: RawRow[] = [];
  let px = 52000;
  for (let i = 0; i < count; i++) {
    const phase = i % 12;
    const open = Math.round((px + (phase === 0 ? 4 : -2)) * 100) / 100;
    let step = 28;
    if (phase === 5) step = -32;
    else if (phase === 6) step = -36;
    else if (phase === 7) step = -24;
    else if (phase === 8) step = 45;
    else if (phase === 9) step = 65;
    const close = Math.round((open + step) * 100) / 100;
    const high = Math.round((Math.max(open, close) + (phase === 4 ? 24 : 8)) * 100) / 100;
    const low = Math.round((Math.min(open, close) - (phase === 7 ? 24 : 8)) * 100) / 100;
    px = close;
    rows.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 4000 + (phase >= 8 ? 3500 : (i % 4) * 300),
    });
  }
  return rows;
}

test("Phase G: runChronologicalPaperSimulation detects intrabar SL/target collisions and resolves CONSERVATIVE_SL_FIRST", () => {
  const bars = makeAmbiguousBarSeries();
  const sim = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    asset_class: "FUTURES",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    latency_bars: 1,
    horizon_bars: 8,
    swing_lookback: 5,
  });

  assert.equal(sim.intrabar_tie_breaker, "CONSERVATIVE_SL_FIRST");
  assert.equal(sim.assumptions.intrabar_tie_breaker, "CONSERVATIVE_SL_FIRST");
  assert.ok((sim.ambiguous_bars_count ?? 0) >= 1, `Expected ambiguous_bars_count >= 1, got ${sim.ambiguous_bars_count}`);
  const ambigTrade = sim.trades.find((t) => t.intrabar_ambiguous);
  assert.ok(ambigTrade, "Expected trade flagged intrabar_ambiguous");
  assert.equal(ambigTrade.outcome, "INVALIDATED", "Ambiguous SL+Target bar must resolve conservatively to INVALIDATED");
});

test("Phase G: runAdaptiveSignalsPaperSimulation honors BLOCKED bars and integrates into runAdaptiveHistoricalReplay", () => {
  const bars = makeTrendReplaySeries(110);
  const blockedSim = runAdaptiveSignalsPaperSimulation({
    sortedBars: bars,
    signalSnapshots: [
      {
        index: 30,
        timestamp: bars[30].timestamp,
        atr20: 45,
        overall_status: "BLOCKED",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: bars[30].close - 50,
        reference_high: bars[30].high ?? bars[30].close,
        reference_low: bars[30].low ?? bars[30].close,
      },
    ],
    opts: {
      underlying: "BANKNIFTY",
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timeframe: "5m",
    },
  });
  assert.equal(blockedSim.blocked_bars_count, 1);
  assert.equal(blockedSim.sample_size, 0, "BLOCKED adaptive snapshot must not generate simulated fills");

  const replay = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    configVersion: "2.9.0-phase-g",
    horizonBars: 8,
    latencyBars: 1,
  });
  assert.ok(replay.adaptive_oos_simulation, "adaptive_oos_simulation must be populated on AdaptiveReplayReport");
  assert.equal(replay.adaptive_oos_simulation.intrabar_tie_breaker, "CONSERVATIVE_SL_FIRST");
  assert.ok(Array.isArray(replay.adaptive_oos_simulation.scenarios_traded));
  assert.ok(replay.adaptive_oos_simulation.sample_size > 0, "Trend series must trigger S01-S14 adaptive simulated trades");
  for (const t of replay.adaptive_oos_simulation.trades) {
    assert.ok(t.scenario_id && t.scenario_id !== "S15");
    assert.ok(Date.parse(t.fill_time) > Date.parse(t.signal_time));
  }
});
