import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyVsIntradayContext, reconcileUnderlyingPrices } from "../src/reconciliation.js";
import type { InstrumentMeta, RawRow } from "../src/types.js";

function makeSeries(
  instrument: string,
  asset_class: "SPOT" | "FUTURES",
  closes: number[],
  stepMs = 300_000,
  startIso = "2026-12-16T03:45:00.000Z"
): RawRow[] {
  const t0 = Date.parse(startIso);
  return closes.map((c, idx) => {
    const prev = idx === 0 ? c - 5 : closes[idx - 1];
    return {
      instrument,
      asset_class,
      underlying: instrument.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY",
      timestamp: new Date(t0 + idx * stepMs).toISOString(),
      open: prev,
      high: Math.max(prev, c) + 12,
      low: Math.min(prev, c) - 12,
      close: c,
      volume: asset_class === "SPOT" ? null : 4200 + idx * 100,
    };
  });
}

const nearMeta: InstrumentMeta = {
  exchange: "NFO",
  instrument: "BANKNIFTY-FUT-30DEC2026",
  asset_class: "FUTURES",
  underlying: "BANKNIFTY",
  expiry: "2026-12-30",
  lot_size: 30,
};

test("Phase 1.1: Reconciled Spot & Futures quotes produce valid basis while preserving independent prices", () => {
  const nowMs = Date.parse("2026-12-16T09:15:00.000Z");
  const spotBars = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52040, 52080]);
  const futBars = makeSeries("BANKNIFTY-FUT-30DEC2026", "FUTURES", [52120, 52160, 52210]);
  const res = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    spotQuote: { last_price: 52080, timestamp: "2026-12-16T09:14:55.000Z", receive_time: "2026-12-16T09:14:56.000Z" },
    futQuote: { last_price: 52210, timestamp: "2026-12-16T09:14:57.000Z", receive_time: "2026-12-16T09:14:58.000Z" },
    spotBars,
    futBars,
    nearFutMeta: nearMeta,
    maxSkewSeconds: 15,
    staleAfterSeconds: 120,
    nowMs,
  });

  assert.equal(res.spot_ltp, 52080);
  assert.equal(res.futures_ltp, 52210);
  assert.equal(res.futures_contract_id, "BANKNIFTY-FUT-30DEC2026");
  assert.equal(res.futures_expiry, "2026-12-30");
  assert.equal(res.basis, 130);
  assert.equal(res.basis_status, "VALID");
  assert.equal(res.reconciliation_status, "RECONCILED");
  assert.equal(res.spot_freshness, "LIVE_FRESH");
  assert.equal(res.futures_freshness, "LIVE_FRESH");
});

test("Phase 1.2: Stale Spot + Fresh Futures OR Stale Futures + Fresh Spot forces basis UNKNOWN", () => {
  const nowMs = Date.parse("2026-12-16T09:15:00.000Z");
  const spotBars = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52020]);
  const futBars = makeSeries("BANKNIFTY-FUT-30DEC2026", "FUTURES", [52120, 52150]);

  const spotStale = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    spotQuote: { last_price: 52020, timestamp: "2026-12-16T09:05:00.000Z", receive_time: "2026-12-16T09:05:00.000Z" },
    futQuote: { last_price: 52150, timestamp: "2026-12-16T09:14:55.000Z", receive_time: "2026-12-16T09:14:56.000Z" },
    spotBars,
    futBars,
    nearFutMeta: nearMeta,
    maxSkewSeconds: 15,
    staleAfterSeconds: 120,
    nowMs,
  });
  assert.equal(spotStale.spot_freshness, "LIVE_STALE");
  assert.equal(spotStale.futures_freshness, "LIVE_FRESH");
  assert.equal(spotStale.basis, null);
  assert.equal(spotStale.basis_status, "UNKNOWN");

  const futStale = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    spotQuote: { last_price: 52020, timestamp: "2026-12-16T09:14:55.000Z", receive_time: "2026-12-16T09:14:56.000Z" },
    futQuote: { last_price: 52150, timestamp: "2026-12-16T09:05:00.000Z", receive_time: "2026-12-16T09:05:00.000Z" },
    spotBars,
    futBars,
    nearFutMeta: nearMeta,
    maxSkewSeconds: 15,
    staleAfterSeconds: 120,
    nowMs,
  });
  assert.equal(futStale.spot_freshness, "LIVE_FRESH");
  assert.equal(futStale.futures_freshness, "LIVE_STALE");
  assert.equal(futStale.basis, null);
  assert.equal(futStale.basis_status, "UNKNOWN");
});

test("Phase 1.3: Skewed exchange timestamps or expired contracts invalidate basis reconciliation", () => {
  const nowMs = Date.parse("2026-12-16T09:15:00.000Z");
  const spotBars = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52050]);
  const futBars = makeSeries("BANKNIFTY-FUT-26NOV2026", "FUTURES", [52150, 52200]);

  const skewed = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    spotQuote: { last_price: 52050, timestamp: "2026-12-16T09:14:10.000Z", receive_time: "2026-12-16T09:14:56.000Z" },
    futQuote: { last_price: 52200, timestamp: "2026-12-16T09:14:56.000Z", receive_time: "2026-12-16T09:14:56.000Z" },
    spotBars,
    futBars,
    nearFutMeta: { ...nearMeta, instrument: "BANKNIFTY-FUT-26NOV2026", expiry: "2026-11-26" },
    maxSkewSeconds: 15,
    staleAfterSeconds: 120,
    nowMs,
  });

  assert.equal(skewed.basis, null);
  assert.equal(skewed.basis_status, "UNKNOWN");
  assert.ok(skewed.timestamp_skew_seconds !== null && skewed.timestamp_skew_seconds > 15);
  assert.ok(["MISMATCH", "SKEW_EXCEEDED", "STALE"].includes(skewed.reconciliation_status));
  assert.ok(skewed.stale_or_mismatch_reasons.some((r) => r.includes("expiry") || r.includes("skew") || r.includes("expired")));
});

test("Phase 1.4: Daily bullish close vs Intraday bearish structure AND Daily bearish vs Intraday bullish recovery emit explicit conflict", () => {
  const dailyUp = makeSeries("NIFTY-SPOT", "SPOT", [24000, 24120, 24280], 86_400_000, "2026-12-14T03:45:00.000Z");
  const intradayDown = makeSeries(
    "NIFTY-FUT-30DEC2026",
    "FUTURES",
    [24420, 24390, 24350, 24310, 24260, 24220, 24180, 24140, 24090, 24050]
  );

  const conflict1 = buildDailyVsIntradayContext({
    underlying: "NIFTY",
    dailySpotBars: dailyUp,
    spotLtp: 24310,
    intradayBars: intradayDown,
    intradayTimeframe: "5m",
    marketState: "OPEN",
    nowMs: Date.parse("2026-12-16T10:30:00.000Z"),
  });
  assert.equal(conflict1.daily_direction, "BULLISH");
  assert.equal(conflict1.intraday_futures_structure, "BEARISH");
  assert.equal(conflict1.cross_timeframe_conflict, true);
  assert.ok(conflict1.combined_label.includes("DAILY BULLISH") && conflict1.combined_label.includes("INTRADAY BEARISH"));

  const dailyDown = makeSeries("NIFTY-SPOT", "SPOT", [24400, 24250, 24050], 86_400_000, "2026-12-14T03:45:00.000Z");
  const intradayUp = makeSeries(
    "NIFTY-FUT-30DEC2026",
    "FUTURES",
    [23980, 24010, 24050, 24090, 24130, 24180, 24220, 24270, 24320, 24370]
  );
  const conflict2 = buildDailyVsIntradayContext({
    underlying: "NIFTY",
    dailySpotBars: dailyDown,
    spotLtp: 24020,
    intradayBars: intradayUp,
    intradayTimeframe: "5m",
    marketState: "OPEN",
    nowMs: Date.parse("2026-12-16T10:30:00.000Z"),
  });
  assert.equal(conflict2.daily_direction, "BEARISH");
  assert.equal(conflict2.intraday_futures_structure, "BULLISH");
  assert.equal(conflict2.cross_timeframe_conflict, true);
  assert.ok(conflict2.combined_label.includes("DAILY BEARISH") && conflict2.combined_label.includes("INTRADAY BULLISH"));
});
