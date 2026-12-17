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

test("Phase 2 & 3 Plan: getIndexAnalytics never cross-substitutes Spot/Futures and buildDailyVsIntradayContext isolates structures & rejects stale daily bars", async () => {
  const { store } = await import("../src/store.js");
  const { db } = await import("../src/db.js");
  const prevMtf = { ...store.mtfHistory };
  const prevLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  const prevHistPayload = store.historyPayload;
  const prevFutHist = [...store.futuresHistoryCandles];
  const prevLoadHistoryCandles = db.loadHistoryCandles.bind(db);

  try {
    const futInst = store.resolveTargetInstrument("BANKNIFTY", "FUTURES");
    const spot5m = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52020, 52040, 52060, 52080, 52100, 52120, 52140]);
    const fut5m = makeSeries(futInst, "FUTURES", [52200, 52180, 52160, 52140, 52120, 52100, 52080, 52060]);
    store.liveLatest = [];
    store.liveSeries = [];
    store.rawEvents = [];
    store.historyPayload = null;
    store.futuresHistoryCandles = [];
    (db as unknown as { loadHistoryCandles: () => null }).loadHistoryCandles = () => null;

    // Case 1: SPOT requested when SPOT missing & FUTURES present -> UNKNOWN, never Futures data
    store.mtfHistory = {
      [futInst]: { "5m": fut5m },
    };
    const spotMissing = store.getIndexAnalytics("BANKNIFTY", "5m", "SPOT");
    assert.equal(spotMissing.requested_asset, "SPOT");
    assert.equal(spotMissing.selected_asset, "SPOT");
    assert.equal(spotMissing.analytics_source_status, "UNKNOWN");
    assert.equal(spotMissing.analytics_missing_reason, "SPOT_BARS_UNAVAILABLE");
    assert.equal(spotMissing.candles.length, 0);
    assert.equal(spotMissing.instrument, "BANKNIFTY-SPOT");

    // Case 2: FUTURES requested when FUTURES missing & SPOT present -> UNKNOWN unless researchFallback: true
    store.mtfHistory = {
      "BANKNIFTY-SPOT": { "5m": spot5m },
    };
    const futMissing = store.getIndexAnalytics("BANKNIFTY", "5m", "FUTURES");
    assert.equal(futMissing.selected_asset, "FUTURES");
    assert.equal(futMissing.analytics_source_status, "UNKNOWN");
    assert.equal(futMissing.candles.length, 0);
    assert.equal(futMissing.research_fallback_used, false);

    const futFallback = store.getIndexAnalytics("BANKNIFTY", "5m", "FUTURES", undefined, { researchFallback: true });
    assert.equal(futFallback.research_fallback_used, true);
    assert.equal(futFallback.analytics_source_status, "AVAILABLE");
    assert.ok(futFallback.candles.length > 0);

    // Case 3: Both present -> explicit Spot vs Futures stay independent
    store.mtfHistory = {
      "BANKNIFTY-SPOT": { "5m": spot5m },
      [futInst]: { "5m": fut5m },
    };
    const anSpot = store.getIndexAnalytics("BANKNIFTY", "5m", "SPOT");
    const anFut = store.getIndexAnalytics("BANKNIFTY", "5m", "FUTURES");
    assert.equal(anSpot.instrument, "BANKNIFTY-SPOT");
    assert.equal(anSpot.candles[anSpot.candles.length - 1].close, 52140);
    assert.equal(anFut.instrument, futInst);
    assert.equal(anFut.candles[anFut.candles.length - 1].close, 52060);

    // Case 4: buildDailyVsIntradayContext never copies Futures close as Spot LTP or Futures bars as intraday Spot structure
    const dailyUp = makeSeries("BANKNIFTY-SPOT", "SPOT", [51800, 51950, 52000], 86_400_000, "2026-12-14T03:45:00.000Z");
    const futOnlyCtx = buildDailyVsIntradayContext({
      underlying: "BANKNIFTY",
      dailySpotBars: dailyUp,
      intradayFuturesBars: fut5m,
      selectedAsset: "FUTURES",
      selectedAssetBars: fut5m,
      intradayTimeframe: "5m",
      marketState: "OPEN",
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
    });
    assert.equal(futOnlyCtx.intraday_spot_structure, "UNAVAILABLE");
    assert.equal(futOnlyCtx.intraday_futures_structure, "BEARISH");
    assert.equal(futOnlyCtx.daily_source_asset, "SPOT");
    assert.equal(futOnlyCtx.intraday_source_asset, "FUTURES");
    assert.ok(futOnlyCtx.missing_data_reasons?.includes("INTRADAY_SPOT_BARS_MISSING"));

    // Case 5: Conflicting intraday Spot vs Futures structures flagged explicitly
    const spotBull = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52030, 52060, 52100, 52140, 52180, 52220, 52260]);
    const futBear = makeSeries("BANKNIFTY-FUT-30DEC2026", "FUTURES", [52300, 52260, 52220, 52180, 52140, 52100, 52060, 52020]);
    const clashCtx = buildDailyVsIntradayContext({
      underlying: "BANKNIFTY",
      dailySpotBars: dailyUp,
      spotLtp: 52260,
      intradaySpotBars: spotBull,
      intradayFuturesBars: futBear,
      selectedAsset: "FUTURES",
      selectedAssetBars: futBear,
      intradayTimeframe: "5m",
      marketState: "OPEN",
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
    });
    assert.equal(clashCtx.spot_futures_intraday_conflict, true);
    assert.equal(clashCtx.cross_timeframe_conflict, true);

    // Case 6: Stale daily bars (>7d older than intraday) -> daily_direction = UNKNOWN
    const oldDaily = makeSeries("BANKNIFTY-SPOT", "SPOT", [51000, 51200, 51400], 86_400_000, "2026-11-01T03:45:00.000Z");
    const staleCtx = buildDailyVsIntradayContext({
      underlying: "BANKNIFTY",
      dailySpotBars: oldDaily,
      spotLtp: 52260,
      intradaySpotBars: spotBull,
      intradayFuturesBars: futBear,
      selectedAsset: "SPOT",
      selectedAssetBars: spotBull,
      intradayTimeframe: "5m",
      marketState: "OPEN",
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
    });
    assert.equal(staleCtx.daily_direction, "UNKNOWN");
    assert.equal(staleCtx.daily_candle_status, "UNKNOWN");
    assert.ok(staleCtx.missing_data_reasons?.includes("DAILY_BARS_STALE"));

    // Case 7: Forming today's daily bar with no prior completed daily bar -> daily_direction = UNKNOWN
    const singleFormingDay = makeSeries("BANKNIFTY-SPOT", "SPOT", [52200], 86_400_000, "2026-12-16T03:45:00.000Z");
    const formingOnlyCtx = buildDailyVsIntradayContext({
      underlying: "BANKNIFTY",
      dailySpotBars: singleFormingDay,
      spotLtp: 52350,
      intradaySpotBars: spotBull,
      intradayFuturesBars: futBear,
      selectedAsset: "SPOT",
      selectedAssetBars: spotBull,
      intradayTimeframe: "5m",
      marketState: "OPEN",
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
    });
    assert.equal(formingOnlyCtx.daily_candle_status, "FORMING");
    assert.equal(formingOnlyCtx.daily_direction, "UNKNOWN");
    assert.ok(formingOnlyCtx.missing_data_reasons?.includes("PREVIOUS_COMPLETED_DAILY_BAR_MISSING"));

    // Case 8: Skewed intraday Spot vs Futures timestamps flagged explicitly
    const oldSpotIntraday = makeSeries("BANKNIFTY-SPOT", "SPOT", [52000, 52020, 52040, 52060, 52080, 52100], 300_000, "2026-12-15T04:00:00.000Z");
    const newFutIntraday = makeSeries("BANKNIFTY-FUT-30DEC2026", "FUTURES", [52200, 52220, 52240, 52260, 52280, 52300], 300_000, "2026-12-16T04:00:00.000Z");
    const skewCtx = buildDailyVsIntradayContext({
      underlying: "BANKNIFTY",
      dailySpotBars: dailyUp,
      spotLtp: 52100,
      futuresLtp: 52300,
      intradaySpotBars: oldSpotIntraday,
      intradayFuturesBars: newFutIntraday,
      selectedAsset: "FUTURES",
      selectedAssetBars: newFutIntraday,
      intradayTimeframe: "5m",
      marketState: "OPEN",
      maxSkewSeconds: 300,
      nowMs: Date.parse("2026-12-16T09:00:00.000Z"),
    });
    assert.ok((skewCtx.intraday_skew_seconds ?? 0) > 300);
    assert.ok(skewCtx.missing_data_reasons?.some((r) => r.includes("INTRADAY_SPOT_FUTURES_SKEW_EXCEEDED")));
  } finally {
    store.mtfHistory = prevMtf;
    store.liveLatest = prevLatest;
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    store.historyPayload = prevHistPayload;
    store.futuresHistoryCandles = prevFutHist;
    db.loadHistoryCandles = prevLoadHistoryCandles;
  }
});

test("Phase 2 Plan: Old expired Futures contract ticks/bars never contaminate active near-month Futures analytics", async () => {
  const { store } = await import("../src/store.js");
  const { db } = await import("../src/db.js");
  const prevMap = { ...store.instrumentMap };
  const prevMtf = { ...store.mtfHistory };
  const prevLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  const prevFutHist = [...store.futuresHistoryCandles];
  const prevLoadHistoryCandles = db.loadHistoryCandles.bind(db);

  try {
    store.instrumentMap = {
      "NFO:99001": {
        token: "99001",
        exchange: "NFO",
        instrument: "BANKNIFTY-FUT-20261126",
        symbol: "BANKNIFTY26NOVFUT",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: "2026-11-26",
        lot_size: 30,
      },
      "NFO:99002": {
        token: "99002",
        exchange: "NFO",
        instrument: "BANKNIFTY-FUT-20271230",
        symbol: "BANKNIFTY27DECFUT",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: "2027-12-30",
        lot_size: 30,
      },
    };
    const expiredBars = makeSeries("BANKNIFTY-FUT-20261126", "FUTURES", [48000, 48020, 48040, 48060, 48080, 48100, 48120, 48140]);
    const activeBars = makeSeries("BANKNIFTY-FUT-20271230", "FUTURES", [54000, 54020, 54040, 54060, 54080, 54100, 54120, 54140]);
    store.mtfHistory = {
      "BANKNIFTY-FUT-20261126": { "5m": expiredBars },
      "BANKNIFTY-FUT-20271230": { "5m": activeBars },
    };
    store.liveSeries = [
      {
        id: "live:ws:FUT:BANKNIFTY-FUT-20261126",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-20261126",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        evidence: "BROKER_OBSERVED",
        interval: "Tick",
        points: [
          {
            instrument: "BANKNIFTY-FUT-20261126",
            asset_class: "FUTURES",
            underlying: "BANKNIFTY",
            timestamp: new Date(Date.now() - 2000).toISOString(),
            open: 48150,
            high: 48150,
            low: 48150,
            close: 48150,
            volume: 100,
          },
        ],
      },
    ];
    store.rawEvents = [];
    store.futuresHistoryCandles = expiredBars;
    store.liveLatest = [];
    (db as unknown as { loadHistoryCandles: () => null }).loadHistoryCandles = () => null;

    const nearFut = store.resolveNearFuturesContract("BANKNIFTY");
    assert.equal(nearFut.instrument, "BANKNIFTY-FUT-20271230");
    assert.equal(nearFut.expired, false);

    const anFut = store.getIndexAnalytics("BANKNIFTY", "5m", "FUTURES");
    assert.equal(anFut.instrument, "BANKNIFTY-FUT-20271230");
    assert.equal(anFut.futures_contract_status, "VALID");
    assert.ok(anFut.candles.every((c) => c.close >= 54000), "Expired Nov contract price must never contaminate active Dec contract bars");
  } finally {
    store.instrumentMap = prevMap;
    store.mtfHistory = prevMtf;
    store.liveLatest = prevLatest;
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    store.futuresHistoryCandles = prevFutHist;
    db.loadHistoryCandles = prevLoadHistoryCandles;
  }
});


