import assert from "node:assert/strict";
import test from "node:test";
import { runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { runAdaptiveHistoricalReplay } from "../src/replay_harness.js";
import type { MultiTimeframeRow, RawRow } from "../src/types.js";

function makeReplayBars(count: number): RawRow[] {
  const startMs = Date.parse("2026-12-10T03:45:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    // Alternating legs with periodic sweep+reclaim displacement spikes so paper sim triggers trades
    let open = 52000 + i * 18 + Math.sin(i * 0.45) * 45;
    let close = open + (i % 6 === 0 ? 55 : i % 6 === 3 ? -35 : 16);
    let high = Math.max(open, close) + 18;
    let low = Math.min(open, close) - 18;
    if (i % 18 === 10) {
      // Sharp SSL sweep below prior bars and close strong up
      low = open - 140;
      close = open + 65;
      high = close + 15;
    } else if (i % 18 === 17) {
      // Sharp BSL sweep above prior bars and close weak down
      high = open + 145;
      close = open - 65;
      low = close - 15;
    }
    rows.push({
      instrument: "BANKNIFTY-FUT-I",
      asset_class: "FUTURES",
      timestamp: new Date(startMs + i * 5 * 60_000).toISOString(),
      open: Math.round(open * 100) / 100,
      high: Math.round(high * 100) / 100,
      low: Math.round(low * 100) / 100,
      close: Math.round(close * 100) / 100,
      volume: 4200 + (i % 5) * 350,
    });
  }
  return rows;
}

test("Phase F1: Replay enforces HTF causality, deterministic hashes, cost/latency sensitivity monotonicity & benchmarks", () => {
  const bars = makeReplayBars(110);
  const futureTime = bars[bars.length - 1].timestamp;
  const pastTime = bars[0].timestamp;
  const mtfRows: MultiTimeframeRow[] = [
    {
      timeframe: "15m",
      role: "HTF_CONFIRMATION",
      trend: "BULLISH",
      sw_high: 54000,
      sw_low: 51800,
      last_close: bars[bars.length - 1].close,
      last_bar_time: futureTime,
      last_event: "BULLISH_BOS",
    },
    {
      timeframe: "1h",
      role: "HTF_CONFIRMATION",
      trend: "BULLISH",
      sw_high: 54000,
      sw_low: 51800,
      last_close: bars[0].close,
      last_bar_time: pastTime,
      last_event: "BULLISH_BOS",
    },
  ];

  const report = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows,
    configVersion: "2.8.0-phase-f",
    horizonBars: 8,
    latencyBars: 1,
    spreadPoints: 2.5,
    slippagePoints: 2.0,
    feePointsRoundtrip: 3.5,
  });

  assert.equal(report.deterministic, true);
  assert.equal(report.pass_a_hash, report.pass_b_hash);
  assert.equal(report.lookahead_violations, 0);

  assert.ok(report.causal_checks, "causal_checks must be populated");
  assert.equal(report.causal_checks.bar_prefix_causal, true);
  assert.ok(
    report.causal_checks.htf_future_filtered_count > 0,
    `Expected future HTF bar rows to be filtered causally across early bars, got ${report.causal_checks.htf_future_filtered_count}`
  );
  const splitSum =
    report.causal_checks.train_val_test_splits.train_bars +
    report.causal_checks.train_val_test_splits.validation_bars +
    report.causal_checks.train_val_test_splits.test_bars;
  assert.equal(splitSum, report.bars_evaluated);

  assert.ok(Array.isArray(report.sensitivity_matrix) && report.sensitivity_matrix.length === 3);
  const [baseProf, elevProf, stressedProf] = report.sensitivity_matrix;
  assert.equal(baseProf.profile_id, "BASE_1X");
  assert.equal(elevProf.profile_id, "ELEVATED_1_5X");
  assert.equal(stressedProf.profile_id, "STRESSED_2X_LATENCY");
  assert.ok(baseProf.trades > 0, "Expected synthetic sweep pattern to trigger paper trades");
  assert.equal(baseProf.trades, elevProf.trades, "Same latency must trigger identical fills");
  assert.ok(
    elevProf.expectancy_pts <= baseProf.expectancy_pts,
    `Elevated cost expectancy (${elevProf.expectancy_pts}) must not exceed base (${baseProf.expectancy_pts})`
  );
  assert.equal(stressedProf.latency_bars, baseProf.latency_bars + 1);

  assert.ok(Array.isArray(report.benchmark_comparison) && report.benchmark_comparison.length === 3);
  const buyBench = report.benchmark_comparison.find((b) => b.benchmark_id === "BUY_AND_HOLD")!;
  const shortBench = report.benchmark_comparison.find((b) => b.benchmark_id === "SHORT_AND_HOLD")!;
  const flatBench = report.benchmark_comparison.find((b) => b.benchmark_id === "FLAT_CASH")!;
  assert.ok(buyBench && shortBench && flatBench);
  assert.equal(flatBench.gross_points, 0);
  assert.equal(flatBench.net_points, 0);
  assert.equal(flatBench.max_drawdown_pts, 0);
  assert.ok(buyBench.net_points < buyBench.gross_points, "Buy&hold net must subtract transaction costs");
  assert.ok(buyBench.max_drawdown_pts >= 0 && shortBench.max_drawdown_pts >= 0);
});

test("Phase F2: Paper simulation strictly separates signal/reference/fill prices and compares execution variants", () => {
  const bars = makeReplayBars(95);
  const sim = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    asset_class: "FUTURES",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    include_variant_comparison: true,
    latency_bars: 1,
    horizon_bars: 8,
  });

  assert.equal(sim.assumptions.no_backfill_enforced, true);
  assert.ok(sim.sample_size > 0);
  assert.ok(Array.isArray(sim.variant_comparison) && sim.variant_comparison.length === 3);
  for (const t of sim.trades) {
    assert.ok(Date.parse(t.fill_time) > Date.parse(t.signal_time), "Fill time must strictly follow signal time");
    assert.notEqual(t.simulated_fill_price, t.signal_price, "Fill must include causal bar open + spread/slippage");
  }
});
