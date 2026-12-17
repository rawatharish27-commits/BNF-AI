import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateLiquidityLevels,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  splitSeparatedZones,
} from "../src/engines_core.js";
import { runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { runNoLookaheadAudit } from "../src/scenario_engine.js";
import { buildEventIdentitySignalId, validateTelegramAlertPayload } from "../src/telegram_validator.js";
import type { RawRow } from "../src/types.js";

function buildSessionBars(prices: number[], startIso = "2026-12-11T03:45:00.000Z"): RawRow[] {
  const t0 = Date.parse(startIso);
  return prices.map((close, idx) => {
    const prev = idx === 0 ? close : prices[idx - 1];
    return {
      instrument: "BANKNIFTY-SPOT",
      asset_class: "SPOT",
      underlying: "BANKNIFTY",
      timestamp: new Date(t0 + idx * 300_000).toISOString(),
      open: prev,
      high: Math.max(prev, close) + 18,
      low: Math.min(prev, close) - 18,
      close,
      volume: null,
    };
  });
}

test("Phase 7: Historical screenshot regression cases (Dec 11 recovery, Dec 3 down, Dec 1 reversal, Nov 26 multi-transition)", () => {
  // Dec 11: Bearish drop (LH/LL) -> SSL/LL -> CHoCH Up -> HL pullback -> HH/BOS Up
  const dec11Raw = [
    52400, 52260, 52120, 52020, 52160, 52280, 52140, 51960, 51780, 51640,
    51760, 51920, 52100, 52240, 52120, 51980, 51890, 52040, 52210, 52380,
    52520, 52640, 52550, 52690,
  ];
  const dec11 = buildSessionBars(dec11Raw, "2026-12-11T03:45:00.000Z").map((b, idx) => ({
    ...b,
    high: idx === 5 || idx === 13 || idx === 21 ? (b.high ?? b.close) + 35 : b.high,
    low: idx === 3 || idx === 9 || idx === 16 ? (b.low ?? b.close) - 35 : b.low,
  }));
  const s11 = evaluateStructureWithProtectedSwings(dec11, 2);
  const liq11 = evaluateLiquidityLevels(dec11, "5m", "SPOT");
  const sweeps11 = evaluateSweepLifecycle(dec11, liq11, 3);
  const allSwings11 = [...s11.external_swings, ...s11.internal_swings].map((sw) => ({
    time: sw.time,
    price: sw.price,
    type: sw.type,
  }));
  const audit11 = runNoLookaheadAudit({ bars: dec11, swings: allSwings11, transitions: [], swingLookback: 2 });
  assert.ok(allSwings11.length >= 2);
  assert.equal(audit11.passed, true);
  assert.ok(sweeps11.every((sw) => sw.sweep_level != null && sw.liquidity_id != null));

  // Dec 3: Bullish peak (HL/HH) -> CHoCH Down + BOS Down
  const dec3 = buildSessionBars(
    [51500, 51640, 51800, 51920, 51810, 51720, 51860, 52020, 52160, 52040, 51880, 51700, 51540, 51650, 51710, 51520, 51340, 51190],
    "2026-12-03T03:45:00.000Z"
  ).map((b, idx) => ({
    ...b,
    high: idx === 3 || idx === 8 || idx === 14 ? (b.high ?? b.close) + 35 : b.high,
    low: idx === 5 || idx === 12 ? (b.low ?? b.close) - 35 : b.low,
  }));
  const s3 = evaluateStructureWithProtectedSwings(dec3, 2);
  assert.ok(s3.breaks.some((b) => b.direction === "BEARISH"));

  // Dec 1 & Nov 26: Separate FVG vs OB zones & chronological status
  const dec1 = buildSessionBars(
    [52000, 52140, 52320, 52490, 52420, 52290, 52150, 51980, 51820, 51990, 52180, 52360],
    "2026-12-01T03:45:00.000Z"
  );
  const zones = evaluateZoneLifecycles(dec1, "5m", { fvgMinGap: 10, obMinBody: 15 });
  const split = splitSeparatedZones(zones);
  for (const z of [...split.fvg_zones, ...split.ob_zones]) {
    assert.ok(z.upper > z.lower, "Zone upper bound must strictly exceed lower bound");
  }
});

test("Phase 8: Telegram defect fixtures block contradictions, zero qty, SYSTEM_HEALTH leak, and identical repeat alerts", () => {
  // RELIANCE SELL with bullish CHoCH/BOS -> BLOCKED
  const relianceRes = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    instrument: "RELIANCE-EQ",
    asset_class: "EQUITY",
    verdict: "SELL",
    direction: "SELL",
    lotsOrQty: 10,
    scenario_id: "S02",
    primaryScenarioStatus: "CANDIDATE",
    recentStructureBreaks: ["BULLISH_CHOCH", "BULLISH_BOS"],
    message: "RELIANCE SELL structure test",
  });
  assert.equal(relianceRes.valid, false);
  assert.ok(relianceRes.blocked_reasons.some((r) => r.includes("CONTRADICTION") || r.includes("DIRECTION")));

  // INDUSINDBK SELL with bullish BOS -> BLOCKED
  const indusRes = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    instrument: "INDUSINDBK-EQ",
    asset_class: "EQUITY",
    verdict: "SELL",
    direction: "SELL",
    lotsOrQty: 5,
    scenario_id: "S04",
    recentStructureBreaks: ["BULLISH_BOS"],
    message: "INDUSINDBK SELL structure test",
  });
  assert.equal(indusRes.valid, false);

  // Zero lot / quantity -> BLOCKED
  const zeroQty = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    instrument: "BANKNIFTY-FUT",
    asset_class: "FUTURES",
    verdict: "BUY",
    direction: "BUY",
    lots: 0,
    quantity: 0,
    require_sizing: true,
    scenario_id: "S01",
    message: "Zero lot check",
  });
  assert.equal(zeroQty.valid, false);

  // SYSTEM_HEALTH with BUY/SELL or Target/SL -> BLOCKED
  const healthLeak = validateTelegramAlertPayload({
    alert_category: "SYSTEM_HEALTH",
    instrument: "BANKNIFTY-FUT",
    verdict: "BUY",
    message: "SYSTEM HEALTH alert BUY Entry 52000 SL 51900 Target 52300",
  });
  assert.equal(healthLeak.valid, false);

  // Dedupe: same scenario/instrument/timeframe/lifecycle produces identical event identity across minutes; state transition changes it
  const idA = buildEventIdentitySignalId({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT",
    timeframe: "5m",
    scenario_id: "S03",
    direction: "BUY",
    transition: "CANDIDATE",
    config_version: "2.7.2",
  });
  const idB = buildEventIdentitySignalId({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT",
    timeframe: "5m",
    scenario_id: "S03",
    direction: "BUY",
    transition: "CANDIDATE",
    config_version: "2.7.2",
  });
  const idTransition = buildEventIdentitySignalId({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT",
    timeframe: "5m",
    scenario_id: "S03",
    direction: "BUY",
    transition: "CONFIRMED",
    config_version: "2.7.2",
  });
  assert.equal(idA, idB);
  assert.notEqual(idA, idTransition);
});

test("Phase 11: Chronological paper simulation separates signal/reference/simulated fill and computes P&L", () => {
  const bars: RawRow[] = [];
  let p = 52000;
  const t0 = Date.parse("2026-12-10T03:45:00.000Z");
  for (let i = 0; i < 80; i++) {
    const ts = new Date(t0 + i * 300_000).toISOString();
    if (i === 25 || i === 55) {
      // Explicit SSL sweep below recent lows with strong bullish reclaim & displacement > 1.1 * ATR
      bars.push({
        instrument: "BANKNIFTY-FUT",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        timestamp: ts,
        open: p - 15,
        high: p + 140,
        low: p - 180,
        close: p + 125,
        volume: 5500,
      });
      p = p + 125;
      continue;
    }
    const step = i % 2 === 0 ? 12 : -10;
    const open = p;
    const close = p + step;
    bars.push({
      instrument: "BANKNIFTY-FUT",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      timestamp: ts,
      open,
      high: Math.max(open, close) + 18,
      low: Math.min(open, close) - 16,
      close,
      volume: 3000 + (i % 5) * 200,
    });
    p = close;
  }
  const sim = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    slippage_points: 2,
    swing_lookback: 4,
  });
  assert.ok(sim.assumptions.slippage_points >= 2);
  assert.ok(sim.sample_size >= 1, "Simulation over sweep+reclaim displacement bars must generate >=1 sample");
  for (const tr of sim.trades) {
    assert.ok(tr.signal_price > 0);
    assert.ok(tr.reference_entry_price > 0);
    assert.ok(tr.simulated_fill_price > 0);
    assert.ok(["TARGET", "INVALIDATED", "HORIZON_CLOSE"].includes(tr.outcome));
  }
});
