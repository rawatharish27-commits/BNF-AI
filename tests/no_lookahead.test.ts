import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
} from "../src/engines_core.js";
import { runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { runAdaptiveHistoricalReplay } from "../src/replay_harness.js";
import { runWalkForwardThresholdCalibration } from "../src/threshold_profiles.js";
import type { RawRow } from "../src/types.js";

function buildDeterministicTrendAndReversalBars(count: number, startPrice = 52000): RawRow[] {
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  const rows: RawRow[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 4) * 55 + (i % 9 === 0 ? 95 : i % 7 === 0 ? -85 : 12);
    const open = Math.round(price * 100) / 100;
    const close = Math.round((open + wave) * 100) / 100;
    const high = Math.round((Math.max(open, close) + 28 + (i % 5) * 6) * 100) / 100;
    const low = Math.round((Math.min(open, close) - 26 - (i % 4) * 5) * 100) / 100;
    rows.push({
      instrument: "BANKNIFTY-FUT-TEST",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 4200 + (i % 6) * 650,
      oi: 1_500_000 + i * 1200,
    });
    price = close;
  }
  return rows;
}

test("No-lookahead: E07 structure, E08/E09 zones, and E10 sweeps are invariant to future bar perturbations", () => {
  const full = buildDeterministicTrendAndReversalBars(140);
  const cutoff = 90;
  const truncated = full.slice(0, cutoff);

  const alteredFuture = full.map((b, idx) =>
    idx >= cutoff + 5
      ? {
          ...b,
          open: b.open + 2500,
          high: (b.high ?? b.close) + 2800,
          low: (b.low ?? b.close) + 2400,
          close: b.close + 2700,
        }
      : { ...b }
  );

  const lookback = 3;
  const safeConfirmTime = full[cutoff - lookback - 2].timestamp;

  const sTrunc = evaluateStructureWithProtectedSwings(truncated, lookback);
  const sAlt = evaluateStructureWithProtectedSwings(alteredFuture, lookback);
  const truncBreaksBefore = sTrunc.breaks.filter((b) => b.time <= safeConfirmTime);
  const altBreaksBefore = sAlt.breaks.filter((b) => b.time <= safeConfirmTime);
  assert.deepEqual(
    truncBreaksBefore.map((b) => ({ type: b.type, direction: b.direction, time: b.time, level: b.level })),
    altBreaksBefore.map((b) => ({ type: b.type, direction: b.direction, time: b.time, level: b.level })),
    "Confirmed BOS/CHoCH breaks before cutoff must not change when future bars spike"
  );

  const zTrunc = evaluateZoneLifecycles(truncated, lookback);
  const zAlt = evaluateZoneLifecycles(alteredFuture, lookback);
  const truncZonesBefore = zTrunc.filter((z) => z.created_at <= safeConfirmTime);
  const altZonesBefore = zAlt.filter((z) => z.created_at <= safeConfirmTime);
  assert.deepEqual(
    truncZonesBefore.map((z) => ({ kind: z.kind, direction: z.direction, low: z.low, high: z.high, created_at: z.created_at })),
    altZonesBefore.map((z) => ({ kind: z.kind, direction: z.direction, low: z.low, high: z.high, created_at: z.created_at })),
    "Zone detections before cutoff must not depend on future bars"
  );

  const swTrunc = evaluateSweepLifecycle(truncated, lookback);
  const swAlt = evaluateSweepLifecycle(alteredFuture, lookback);
  const truncSweepsBefore = swTrunc.filter((s) => s.swept_at <= safeConfirmTime);
  const altSweepsBefore = swAlt.filter((s) => s.swept_at <= safeConfirmTime);
  assert.deepEqual(
    truncSweepsBefore.map((s) => ({ side: s.side, swept_level: s.swept_level, swept_at: s.swept_at })),
    altSweepsBefore.map((s) => ({ side: s.side, swept_level: s.swept_level, swept_at: s.swept_at })),
    "Liquidity sweeps before cutoff must not change when future bars change"
  );
});

test("No-lookahead: Chronological paper simulation trades before embargo boundary are unaffected by future bars", () => {
  const full = buildDeterministicTrendAndReversalBars(160);
  const horizon = 10;
  const cutoffIdx = 100;
  const cutoffSignalIso = full[cutoffIdx - horizon - 3].timestamp;

  const mutatedFuture = full.map((b, idx) =>
    idx >= cutoffIdx
      ? {
          ...b,
          open: b.open - 3500,
          high: (b.high ?? b.close) - 3400,
          low: (b.low ?? b.close) - 3700,
          close: b.close - 3600,
        }
      : { ...b }
  );

  const simOrig = runChronologicalPaperSimulation(full, {
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-TEST",
    timeframe: "5m",
    horizon_bars: horizon,
    variant: "CLOSE_CONFIRMATION",
  });
  const simMut = runChronologicalPaperSimulation(mutatedFuture, {
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-TEST",
    timeframe: "5m",
    horizon_bars: horizon,
    variant: "CLOSE_CONFIRMATION",
  });

  assert.equal(simOrig.assumptions.no_backfill_enforced, true);
  assert.equal(simOrig.cost_model.future_price_leakage_removed, true);
  assert.equal(simMut.assumptions.no_backfill_enforced, true);

  const earlyOrig = simOrig.trades.filter((t) => t.signal_time <= cutoffSignalIso);
  const earlyMut = simMut.trades.filter((t) => t.signal_time <= cutoffSignalIso);
  assert.deepEqual(
    earlyOrig.map((t) => ({
      signal_time: t.signal_time,
      direction: t.direction,
      simulated_fill_price: t.simulated_fill_price,
      exit_price: t.exit_price,
      net_points: t.net_points,
    })),
    earlyMut.map((t) => ({
      signal_time: t.signal_time,
      direction: t.direction,
      simulated_fill_price: t.simulated_fill_price,
      exit_price: t.exit_price,
      net_points: t.net_points,
    })),
    "Early chronological paper simulation trades must remain strictly invariant when future bars beyond exit horizon mutate"
  );
});

test("No-lookahead: Adaptive historical replay and walk-forward calibration strictly isolate future test split", () => {
  const full = buildDeterministicTrendAndReversalBars(140);
  const replay = runAdaptiveHistoricalReplay({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-TEST",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: full,
    maxBars: 140,
    warmupBars: 22,
  });

  assert.equal(replay.deterministic, true, "Adaptive replay passes must be byte-identical");
  assert.equal(replay.lookahead_violations, 0, "Zero lookahead violations allowed in causal adaptive replay");

  const splitValEnd = Math.floor(full.length * 0.75);
  const testPerturbed = full.map((b, idx) =>
    idx >= splitValEnd + 15
      ? {
          ...b,
          open: b.open + 4000,
          high: (b.high ?? b.close) + 4100,
          low: (b.low ?? b.close) + 3900,
          close: b.close + 4050,
        }
      : { ...b }
  );

  const wfOrig = runWalkForwardThresholdCalibration(full, "BANKNIFTY", "BANKNIFTY-FUT-TEST", "5m");
  const wfPert = runWalkForwardThresholdCalibration(testPerturbed, "BANKNIFTY", "BANKNIFTY-FUT-TEST", "5m");

  assert.equal(
    wfOrig.selected_displacement_mult,
    wfPert.selected_displacement_mult,
    "Walk-forward threshold selection must use Train+Validation only and never inspect Test split bars"
  );
  assert.equal(wfOrig.train_trades, wfPert.train_trades);
  assert.equal(wfOrig.validation_trades, wfPert.validation_trades);
  assert.ok(wfOrig.embargo_bars >= 6);
});
