import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../src/db.js";
import {
  calculateRiskSizing,
  evaluateSignalEligibility,
  formatPublicRisk,
  sizeFuturesLots,
  store,
} from "../src/store.js";
import type { RawRow } from "../src/types.js";

function makeEqBars(count: number, builder: (idx: number, baseMs: number) => Partial<RawRow>): RawRow[] {
  const baseMs = Date.parse("2026-12-16T04:00:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const ts = new Date(baseMs + i * 300_000).toISOString();
    const patch = builder(i, baseMs + i * 300_000);
    const open = patch.open ?? 1700 + i * 0.5;
    const close = patch.close ?? open + 0.4;
    const high = patch.high ?? Math.max(open, close) + 1.5;
    const low = patch.low ?? Math.min(open, close) - 1.5;
    rows.push({
      instrument: "HDFCBANK-EQ",
      asset_class: "EQUITY",
      underlying: "BANKNIFTY",
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: patch.volume ?? 5000,
    });
  }
  return rows;
}

test("Phase B1: Cash Equity separates bullish vs bearish evidence and blocks contradictory breaks/candles", () => {
  const prevHdfc = store.mtfHistory["HDFCBANK-EQ"] ? { ...store.mtfHistory["HDFCBANK-EQ"] } : undefined;
  const prevLiveLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];

  try {
    store.liveSeries = store.liveSeries.filter((s) => s.instrument !== "HDFCBANK-EQ");
    store.rawEvents = store.rawEvents.filter((r) => r.instrument !== "HDFCBANK-EQ");
    // Construct bars with an earlier bullish BOS (i=20) + SSL sweep, followed by a recent BEARISH_CHOCH at i=38 and a small green bounce candle at i=39
    const barsWithBearContradiction = makeEqBars(40, (i) => {
      if (i < 15) {
        const px = 1710 + i * 1.0;
        return { open: px, high: px + 1.0, low: px - 1.0, close: px + 0.5 };
      }
      if (i === 15) return { open: 1724, high: 1725, low: 1716, close: 1718 }; // swing low
      if (i < 25) {
        const px = 1719 + (i - 15) * 1.5;
        return { open: px, high: px + 1.5, low: px - 0.5, close: px + 1.0 };
      }
      if (i === 25) return { open: 1733, high: 1742, low: 1732, close: 1740 }; // swing high
      if (i < 30) {
        const px = 1738 - (i - 25) * 2.0;
        return { open: px, high: px + 0.5, low: px - 1.5, close: px - 1.0 };
      }
      if (i === 30) return { open: 1728, high: 1729, low: 1722, close: 1724 }; // swing low
      if (i <= 34) {
        const px = 1724 + (i - 30) * 1.5;
        return { open: px, high: px + 1.5, low: px - 0.5, close: px + 1.0 };
      }
      if (i <= 37) {
        const px = 1730 - (i - 34) * 1.5;
        return { open: px + 0.5, high: px + 1.0, low: 1723, close: px };
      }
      if (i === 38) return { open: 1724, high: 1725, low: 1715, close: 1716 }; // breaks below 1722 swing low -> BEARISH_CHOCH
      return { open: 1716, high: 1720, low: 1715, close: 1719 }; // green bounce candle after BEARISH_CHOCH
    });

    const dailyBars: RawRow[] = [
      { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", timestamp: "2026-12-15T09:15:00Z", open: 1690, high: 1700, low: 1685, close: 1695 },
      { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", timestamp: "2026-12-16T09:15:00Z", open: 1700, high: 1742, low: 1710, close: 1719 },
    ];

    store.mtfHistory["HDFCBANK-EQ"] = { "5m": barsWithBearContradiction, "1D": dailyBars };
    store.liveLatest = [
      {
        asset_class: "EQUITY",
        instrument: "HDFCBANK-EQ",
        source: "TEST_WS",
        interval: "Tick",
        timestamp: new Date().toISOString(),
        receive_time: new Date().toISOString(),
        last_price: 1719,
      },
    ];

    const rep = store.getConstituentStocksReport();
    const hdfc = rep.stocks.find((s) => s.instrument === "HDFCBANK-EQ");
    assert.ok(hdfc);
    // Even though dayChangePct > 0 (+1.4%) and last candle is green, latest structure break is BEARISH -> must NOT emit BUY
    assert.notEqual(hdfc.signal_verdict, "BUY");
    assert.ok(
      (hdfc.contradictory_evidence || []).some((e) => e.direction === "BEARISH"),
      "Must preserve contradictory bearish evidence on HDFCBANK-EQ"
    );

    // Pure bullish trend with clear lookback=3 swing high at i=25, pullback, and fresh bullish BOS + bullish closing candle
    const pureBullBars = makeEqBars(40, (i) => {
      if (i < 25) {
        const px = 1700 + i * 0.8;
        return { open: px - 0.3, high: px + 1.0, low: px - 1.0, close: px + 0.4 };
      }
      if (i === 25) return { open: 1720, high: 1726, low: 1719, close: 1724 }; // swing high
      if (i >= 26 && i <= 35) {
        const px = 1720 - (i - 26) * 0.8;
        return { open: px + 0.3, high: px + 1.0, low: px - 1.0, close: px - 0.4 }; // pullback
      }
      if (i === 36) return { open: 1713, high: 1718, low: 1712, close: 1717 };
      if (i === 37) return { open: 1717, high: 1723, low: 1716, close: 1722 };
      if (i === 38) return { open: 1722, high: 1732, low: 1721, close: 1731 }; // breaks above 1726 swing high -> BULLISH_BOS
      return { open: 1731, high: 1738, low: 1730, close: 1737 };
    });
    store.mtfHistory["HDFCBANK-EQ"] = { "5m": pureBullBars, "1D": dailyBars };
    store.liveLatest[0].last_price = 1737;

    const bullRep = store.getConstituentStocksReport();
    const bullHdfc = bullRep.stocks.find((s) => s.instrument === "HDFCBANK-EQ");
    assert.ok(bullHdfc);
    assert.equal(bullHdfc.signal_verdict, "BUY");
    assert.ok(bullHdfc.signal_plan);
    assert.equal(bullHdfc.signal_plan.evidence_timeframe, "5m");
    assert.ok(bullHdfc.signal_plan.evidence_timestamp);
    assert.ok(
      !bullHdfc.signal_plan.rationale.includes("BEARISH"),
      "Bullish rationale must never cite bearish BOS/CHoCH"
    );
    assert.ok((bullHdfc.qualifying_evidence || []).every((e) => e.direction === "BULLISH"));
  } finally {
    store.rawEvents = prevRawEvents;
    store.liveSeries = prevLiveSeries;
    store.liveLatest = prevLiveLatest;
    if (prevHdfc) store.mtfHistory["HDFCBANK-EQ"] = prevHdfc;
    else delete store.mtfHistory["HDFCBANK-EQ"];
  }
});

test("Phase B2: Per-instrument quote freshness does not let one fresh stock qualify stale or historical instruments", () => {
  const prevLiveLatest = [...store.liveLatest];
  const prevHdfc = store.mtfHistory["HDFCBANK-EQ"] ? { ...store.mtfHistory["HDFCBANK-EQ"] } : undefined;
  const prevIcici = store.mtfHistory["ICICIBANK-EQ"] ? { ...store.mtfHistory["ICICIBANK-EQ"] } : undefined;
  const prevSbin = store.mtfHistory["SBIN-EQ"] ? { ...store.mtfHistory["SBIN-EQ"] } : undefined;

  try {
    const nowIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 10 * 60_000).toISOString(); // 600s old (> 180s)
    const eqBars = makeEqBars(40, (i) => ({
      open: 1700 + i,
      high: 1703 + i,
      low: 1699 + i,
      close: 1702 + i,
    }));
    store.mtfHistory["HDFCBANK-EQ"] = { "5m": eqBars };
    store.mtfHistory["ICICIBANK-EQ"] = { "5m": eqBars.map((b) => ({ ...b, instrument: "ICICIBANK-EQ" })) };
    store.mtfHistory["SBIN-EQ"] = { "5m": eqBars.map((b) => ({ ...b, instrument: "SBIN-EQ" })) };

    store.liveLatest = [
      {
        asset_class: "EQUITY",
        instrument: "HDFCBANK-EQ",
        source: "TEST_WS",
        interval: "Tick",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 1742,
      },
      {
        asset_class: "EQUITY",
        instrument: "ICICIBANK-EQ",
        source: "TEST_WS",
        interval: "Tick",
        timestamp: staleIso,
        receive_time: staleIso,
        last_price: 1742,
      },
      // SBIN-EQ has NO live quote at all -> HISTORICAL_RESEARCH only
    ];

    const rep = store.getConstituentStocksReport();
    const hdfc = rep.stocks.find((s) => s.instrument === "HDFCBANK-EQ")!;
    const icici = rep.stocks.find((s) => s.instrument === "ICICIBANK-EQ")!;
    const sbin = rep.stocks.find((s) => s.instrument === "SBIN-EQ")!;

    assert.equal(hdfc.quote_freshness, "LIVE_FRESH");
    assert.equal(hdfc.research_mode, "LIVE");

    assert.equal(icici.quote_freshness, "LIVE_STALE");
    assert.equal(icici.research_mode, "HISTORICAL");
    assert.notEqual(icici.signal_eligibility, "PAPER_SIMULATION_ELIGIBLE");

    assert.equal(sbin.quote_freshness, "HISTORICAL_RESEARCH");
    assert.equal(sbin.research_mode, "HISTORICAL");
    assert.equal(sbin.status, "OBSERVED", "Historical analysis remains observable with explicit historical mode");
    assert.notEqual(sbin.signal_eligibility, "PAPER_SIMULATION_ELIGIBLE");
  } finally {
    store.liveLatest = prevLiveLatest;
    if (prevHdfc) store.mtfHistory["HDFCBANK-EQ"] = prevHdfc;
    else delete store.mtfHistory["HDFCBANK-EQ"];
    if (prevIcici) store.mtfHistory["ICICIBANK-EQ"] = prevIcici;
    else delete store.mtfHistory["ICICIBANK-EQ"];
    if (prevSbin) store.mtfHistory["SBIN-EQ"] = prevSbin;
    else delete store.mtfHistory["SBIN-EQ"];
  }
});

test("Phase B3 & B5: Shared risk sizing never forces qty=1, never invents lot size, separates gross vs net risk, and gates eligibility", () => {
  const settings = formatPublicRisk({
    capital: 100_000,
    risk_percent: 0.5, // budget = 500
    estimated_cost_per_lot: 100,
    slippage_per_unit: 2,
  });

  // 1. Missing lot size -> DISABLED_LOT_SIZE_UNAVAILABLE (never fabricates 30 or 75)
  const missingLot = sizeFuturesLots(settings, 52000, 51920, null);
  assert.equal(missingLot.status, "DISABLED_LOT_SIZE_UNAVAILABLE");
  assert.equal(missingLot.lots, null);

  // 2. Calculated qty = 0 -> RISK_LIMIT_TOO_SMALL and lots === 0 (never forced to 1)
  const tooSmallFut = sizeFuturesLots(settings, 52000, 51950, 30); // gross/lot = 1500 > 500 budget
  assert.equal(tooSmallFut.status, "RISK_LIMIT_TOO_SMALL");
  assert.equal(tooSmallFut.lots, 0);

  const tooSmallEq = calculateRiskSizing({
    settings,
    assetClass: "EQUITY",
    entry: 2000,
    stopLoss: 1400, // 600 + 2 = 602 > 500 budget
    lotSize: 1,
    instrumentMetadataAvailable: true,
  });
  assert.equal(tooSmallEq.status, "RISK_LIMIT_TOO_SMALL");
  assert.equal(tooSmallEq.quantity, 0);

  // 3. Valid sizing separates gross risk and estimated net risk (cost + slippage included)
  const validEq = calculateRiskSizing({
    settings: formatPublicRisk({
      capital: 200_000,
      risk_percent: 1.0, // budget = 2000
      estimated_cost_per_lot: 50,
      slippage_per_unit: 2,
    }),
    assetClass: "EQUITY",
    entry: 1000,
    stopLoss: 980, // 20 risk + 2 slip = 22 net risk/share -> floor(2000 / 22) = 90 shares
    lotSize: 1,
    instrumentMetadataAvailable: true,
  });
  assert.equal(validEq.status, "SIZED");
  assert.equal(validEq.quantity, 90);
  assert.equal(validEq.gross_risk_amount, 1800);
  assert.equal(validEq.estimated_cost_amount, 180);
  assert.equal(validEq.estimated_net_risk_amount, 1980);

  // 4. B5: RESEARCH_SIGNAL vs PAPER_SIMULATION_ELIGIBLE gate
  const researchOnly = evaluateSignalEligibility({
    hasSetup: true,
    direction: "BULLISH",
    entry: 52000,
    stopLoss: 51920,
    target1: 52120,
    freshness: "HISTORICAL_RESEARCH",
    marketOpenOrStreamConfirmed: false,
    instrumentMetadataValid: false,
    sizing: {
      ...validEq,
      asset_class: "FUTURES",
      status: "DISABLED_LOT_SIZE_UNAVAILABLE",
      quantity: null,
      lots: null,
    },
  });
  assert.equal(researchOnly.status, "RESEARCH_SIGNAL");
  assert.ok(researchOnly.reasons.includes("HISTORICAL_RESEARCH_DATA_ONLY"));
  assert.ok(researchOnly.reasons.includes("INSTRUMENT_METADATA_OR_LOT_UNAVAILABLE"));

  const paperEligible = evaluateSignalEligibility({
    hasSetup: true,
    direction: "BULLISH",
    entry: 1000,
    stopLoss: 980,
    target1: 1030,
    freshness: "LIVE_FRESH",
    marketOpenOrStreamConfirmed: true,
    instrumentMetadataValid: true,
    sizing: validEq,
  });
  assert.equal(paperEligible.status, "PAPER_SIMULATION_ELIGIBLE");
  assert.deepEqual(paperEligible.reasons, []);
});

test("Phase B4: Tracker separates exit classifications, computes PnL from actual exit, blocks false PROFIT_LOCKED, and separates realized vs MTM PnL", () => {
  const prevActive = [...store.activeSignals];
  const prevLiveLatest = [...store.liveLatest];
  const prevRisk = { ...store.riskSettings };

  try {
    store.riskSettings = formatPublicRisk({
      capital: 500_000,
      risk_percent: 0.5,
      estimated_cost_per_lot: 0,
      slippage_per_unit: 3, // 6 pts roundtrip cost
    });

    const nowIso = new Date().toISOString();
    store.activeSignals = [
      {
        signal_id: "TEST-B4-TRAIL-NEG",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-B4A",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: nowIso,
        entry: 52000,
        stop_loss: 51920,
        initial_stop_loss: 51920,
        stop_transitions: [],
        targets: [52100, 52160, 52220],
        risk_points: 80,
        reward_ratio: 1.5,
        zone: "BULL FVG",
        depth_status: "OBSERVED",
        state: "ACTIVE",
        outcome: "PENDING",
      },
      {
        signal_id: "TEST-B4-GAP-EXIT",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-B4B",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: nowIso,
        entry: 52000,
        stop_loss: 51920,
        initial_stop_loss: 51920,
        stop_transitions: [],
        targets: [52120, 52160, 52200],
        risk_points: 80,
        reward_ratio: 1.5,
        zone: "BULL FVG",
        depth_status: "OBSERVED",
        state: "ACTIVE",
        outcome: "PENDING",
      },
      {
        signal_id: "TEST-B4-EXPIRE",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-B4C",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: nowIso,
        entry: 52000,
        stop_loss: 51920,
        initial_stop_loss: 51920,
        stop_transitions: [],
        targets: [52120, 52160, 52200],
        risk_points: 80,
        reward_ratio: 1.5,
        zone: "BULL FVG",
        depth_status: "OBSERVED",
        state: "ACTIVE",
        outcome: "PENDING",
      },
    ];

    // Signal A hits T1 -> SL trails to entry (52000), stop_transitions preserves transition
    store.liveLatest = [
      { asset_class: "FUTURES", instrument: "BANKNIFTY-FUT-B4A", source: "TEST", interval: "Tick", timestamp: nowIso, last_price: 52105 },
      { asset_class: "FUTURES", instrument: "BANKNIFTY-FUT-B4B", source: "TEST", interval: "Tick", timestamp: nowIso, last_price: 52030 },
      { asset_class: "FUTURES", instrument: "BANKNIFTY-FUT-B4C", source: "TEST", interval: "Tick", timestamp: nowIso, last_price: 52050 },
    ];
    const ev1 = store.evaluateSignalsOnTick();
    assert.equal(ev1.length, 1);
    assert.equal(ev1[0].event, "TARGET_1_HIT");
    const sigA = store.activeSignals[0] as unknown as {
      initial_stop_loss: number;
      stop_loss: number;
      stop_transitions: Array<{ from_sl: number; to_sl: number }>;
    };
    assert.equal(sigA.initial_stop_loss, 51920);
    assert.equal(sigA.stop_loss, 52000);
    assert.equal(sigA.stop_transitions.length, 1);
    assert.equal(sigA.stop_transitions[0].from_sl, 51920);
    assert.equal(sigA.stop_transitions[0].to_sl, 52000);

    // Check unrealized MTM while B & C remain open (+30 - 6 = +24, +50 - 6 = +44)
    const midAnalytics = store.getSignalAnalytics().analytics;
    assert.equal(midAnalytics.active, 3);
    assert.equal(midAnalytics.realized_net_points, 0);
    assert.ok((midAnalytics.unrealized_mtm_points ?? 0) > 0);

    // Signal A pulls back to 51999 -> gross -1, net -7 -> MUST NOT emit SL_TRAILED_PROFIT or TARGET_HIT
    // Signal B gaps down to 51850 (70 pts past SL 51920) -> GAP_EXIT with PnL from actual exit price (-150 gross, -156 net)
    store.liveLatest[0].last_price = 51999;
    store.liveLatest[1].last_price = 51850;
    const ev2 = store.evaluateSignalsOnTick();
    const evA = ev2.find((e) => e.signal.signal_id === "TEST-B4-TRAIL-NEG")!;
    const evB = ev2.find((e) => e.signal.signal_id === "TEST-B4-GAP-EXIT")!;

    assert.equal(evA.event, "TRAILED_STOP_HIT");
    assert.notEqual(evA.signal.outcome, "TARGET_HIT");
    assert.equal(evA.signal.exit_classification, "TRAILED_STOP_HIT");
    assert.equal(evA.signal.gross_pnl_points, -1);
    assert.equal(evA.signal.estimated_cost_points, 6);
    assert.equal(evA.signal.net_pnl_points, -7);

    assert.equal(evB.event, "GAP_EXIT");
    assert.equal(evB.signal.exit_classification, "GAP_EXIT");
    assert.equal(evB.signal.exit_price, 51850);
    assert.equal(evB.signal.gross_pnl_points, -150);
    assert.equal(evB.signal.net_pnl_points, -156);

    // Signal C expires explicitly
    const exp = store.expireActiveSignal("TEST-B4-EXPIRE", "EOD_EXPIRY");
    assert.ok(exp);
    assert.equal(exp.exit_classification, "EXPIRED");
    assert.equal(exp.state, "EXPIRED");

    const finalAnalytics = store.getSignalAnalytics().analytics;
    assert.equal(finalAnalytics.active, 0);
    assert.equal(finalAnalytics.closed, 3);
    assert.equal(finalAnalytics.trailed_stop_hits, 1);
    assert.equal(finalAnalytics.gap_exits, 1);
    assert.equal(finalAnalytics.expired_count, 1);
    assert.equal(finalAnalytics.unrealized_mtm_points, 0);
    assert.ok((finalAnalytics.total_estimated_cost_points ?? 0) >= 18);
    assert.ok((finalAnalytics.realized_net_points ?? 0) < (finalAnalytics.realized_gross_points ?? 0));
  } finally {
    db.deleteActiveSignal("TEST-B4-TRAIL-NEG");
    db.deleteActiveSignal("TEST-B4-GAP-EXIT");
    db.deleteActiveSignal("TEST-B4-EXPIRE");
    store.activeSignals = prevActive;
    store.liveLatest = prevLiveLatest;
    store.riskSettings = prevRisk;
  }
});
