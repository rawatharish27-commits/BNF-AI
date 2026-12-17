import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOptionSpreadAndLiquidity,
  classifyQuoteProvenance,
  normalizeExpiryIso,
  store,
} from "../src/store.js";

test("Phase C: Options spread quality, liquidity classification, provenance & expiry normalization", () => {
  assert.equal(normalizeExpiryIso("26MAR2026"), "2026-03-26");
  assert.equal(normalizeExpiryIso("2026-12-24"), "2026-12-24");
  assert.equal(normalizeExpiryIso(""), null);

  const tight = classifyOptionSpreadAndLiquidity({
    ltp: 320,
    bid: 319.5,
    ask: 320.5,
    oi: 120000,
    vol: 45000,
  });
  assert.equal(tight.bid_ask_available, true);
  assert.equal(tight.spread_quality, "TIGHT");
  assert.equal(tight.liquidity_status, "LIQUID");

  const wide = classifyOptionSpreadAndLiquidity({
    ltp: 100,
    bid: 95,
    ask: 105,
    oi: 1000,
    vol: 500,
  });
  assert.equal(wide.spread_quality, "WIDE");
  assert.equal(wide.liquidity_status, "ILLIQUID_WIDE_SPREAD");

  const crossed = classifyOptionSpreadAndLiquidity({
    ltp: 100,
    bid: 102,
    ask: 99,
    oi: 1000,
    vol: 500,
  });
  assert.equal(crossed.spread_quality, "INVALID_CROSSED");

  const thin = classifyOptionSpreadAndLiquidity({
    ltp: 12,
    bid: 11.9,
    ask: 12.1,
    oi: 5000,
    vol: 5000,
  });
  assert.equal(thin.liquidity_status, "THIN_PREMIUM");

  const zeroTurnover = classifyOptionSpreadAndLiquidity({
    ltp: 150,
    bid: 149.5,
    ask: 150.5,
    oi: 0,
    vol: 0,
  });
  assert.equal(zeroTurnover.liquidity_status, "ILLIQUID_ZERO_VOL_OI");

  assert.equal(classifyQuoteProvenance(1500, "ANGEL_ONE_SMARTAPI_WEBSOCKET"), "BROKER_OBSERVED");
  assert.equal(classifyQuoteProvenance(1500, "SYNTHETIC_FIXTURE"), "SYNTHETIC");
  assert.equal(classifyQuoteProvenance(null, "ANGEL_ONE_SMARTAPI_WEBSOCKET"), "UNKNOWN");
});

test("Phase C: Options chain validates underlying, token, expiry mismatch, Greeks/IV provenance & rejects lot fallbacks", () => {
  const prevMap = { ...store.instrumentMap };
  const prevLatest = [...store.liveLatest];
  const prevGreeks = { ...store.greeksSnapshot };
  const prevMtf = { ...store.mtfHistory };
  const prevChain = { ...store.prevOptionChainBySym };
  const prevIv = { ...store.ivHistoryBySym };

  try {
    const nowIso = new Date().toISOString();
    const staleIso = new Date(Date.now() - 25 * 60_000).toISOString();
    const futureNear = "2099-01-25";
    const futureFar = "2099-02-25";

    store.instrumentMap = {
      "NSE:99926009": {
        token: "99926009",
        instrument: "BANKNIFTY-SPOT",
        asset_class: "SPOT",
        underlying: "BANKNIFTY",
      },
      "NFO:50001": {
        token: "50001",
        instrument: "BANKNIFTY-52000CE",
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: futureNear,
        strike: 52000,
        option_type: "CE",
        lot_size: 30,
      },
      "NFO:50002": {
        token: "50002",
        instrument: "BANKNIFTY-52000PE",
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: futureFar, // nearest-expiry mismatch
        strike: 52000,
        option_type: "PE",
        lot_size: 30,
      },
      "NFO:BAD_UND": {
        token: "50003",
        instrument: "BANKNIFTY-52100CE",
        asset_class: "OPTIONS",
        underlying: "NIFTY", // underlying mismatch!
        expiry: futureNear,
        strike: 52100,
        option_type: "CE",
        lot_size: 75,
      },
      "NFO:": {
        // missing token, missing lot_size
        instrument: "BANKNIFTY-52200CE",
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        strike: 52200,
        option_type: "CE",
      },
    };

    store.mtfHistory["BANKNIFTY-SPOT"] = {
      "5m": [
        {
          timestamp: nowIso,
          instrument: "BANKNIFTY-SPOT",
          asset_class: "SPOT",
          open: 52000,
          high: 52050,
          low: 51980,
          close: 52010,
          volume: 0,
        },
      ],
    };

    store.liveLatest = [
      {
        asset_class: "SPOT",
        instrument: "BANKNIFTY-SPOT",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 52010,
      },
      {
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52000CE",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 350,
        bid: 349,
        ask: 351,
        oi: 90000,
        volume: 120000,
      },
      {
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52000PE",
        source: "ANGEL_ONE_SMARTAPI_REST",
        timestamp: staleIso,
        receive_time: staleIso,
        last_price: 280,
        bid: 260,
        ask: 300, // wide spread
        oi: 40000,
        volume: 10000,
      },
      {
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52100CE",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 210,
        bid: 209,
        ask: 211,
        oi: 5000,
        volume: 5000,
      },
      {
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52200CE",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 180,
        oi: null,
        volume: null,
      },
    ];

    // Greeks snapshot includes NIFTY (wrong underlying) + wrong expiry BANKNIFTY + valid near expiry BANKNIFTY
    store.greeksSnapshot = {
      state: "AVAILABLE",
      source: "ANGEL_ONE_OPTION_GREEKS_API",
      received_at: nowIso,
      contracts: [
        {
          underlying: "NIFTY",
          expiry: futureNear,
          strike: 52000,
          option_type: "CE",
          delta: 0.99,
          gamma: 0.01,
          theta: -1,
          vega: 1,
          implied_volatility: 99.9,
        },
        {
          underlying: "BANKNIFTY",
          expiry: futureNear,
          strike: 52000,
          option_type: "CE",
          delta: 0.51,
          gamma: 0.002,
          theta: -12,
          vega: 18,
          implied_volatility: 16.4,
        },
        {
          underlying: "BANKNIFTY",
          expiry: futureNear, // does NOT match PE's futureFar expiry!
          strike: 52000,
          option_type: "PE",
          delta: -0.49,
          gamma: 0.002,
          theta: -11,
          vega: 18,
          implied_volatility: 25.0,
        },
      ],
    };

    const an = store.getIndexAnalytics("BANKNIFTY", "5m");
    const vs = an.options_risk.validation_summary!;
    assert.ok(vs, "validation_summary must be present");
    assert.equal(vs.rejected_contracts_count, 1, "NIFTY underlying quote under BANKNIFTY prefix rejected");
    assert.equal(vs.rejected_contracts[0]?.instrument, "BANKNIFTY-52100CE");
    assert.equal(vs.nearest_expiry, futureNear);
    assert.equal(vs.expiry_mismatch_count, 1, "futureFar PE flagged as MISMATCH_NEAREST");
    assert.equal(vs.expiry_missing_count, 1, "52200CE missing expiry flagged");
    assert.equal(vs.token_missing_count, 1, "52200CE missing token flagged");
    assert.equal(vs.stale_quotes_count, 1, "52000PE stale quote flagged");
    assert.equal(vs.wide_or_crossed_spread_count, 1, "52000PE wide spread flagged");
    assert.equal(vs.greeks_fresh, true);
    assert.equal(vs.greeks_underlying_matched, true);
    assert.equal(vs.greeks_expiry_matched, true);

    const row52000 = an.options.chain.find((r) => r.strike === 52000)!;
    assert.ok(row52000);
    // Strict Greeks matching: CE gets BANKNIFTY 16.4 (NOT NIFTY 99.9); PE gets null (expiry mismatch!)
    assert.equal(row52000.ce_iv, 16.4);
    assert.equal(row52000.ce_delta, 0.51);
    assert.equal(row52000.ce_validation.quote_freshness, "LIVE_FRESH");
    assert.equal(row52000.ce_validation.spread_quality, "TIGHT");
    assert.equal(row52000.ce_validation.liquidity_status, "LIQUID");
    assert.equal(row52000.ce_validation.oi_provenance, "BROKER_OBSERVED");
    assert.equal(row52000.ce_validation.greeks_source, "ANGEL_ONE_OPTION_GREEKS_API");

    assert.equal(row52000.pe_iv, null, "Greeks with mismatched expiry must NOT attach to PE");
    assert.equal(row52000.pe_validation.expiry_status, "MISMATCH_NEAREST");
    assert.equal(row52000.pe_validation.quote_freshness, "LIVE_STALE");
    assert.equal(row52000.pe_validation.spread_quality, "WIDE");

    // Verify no invented 30/75 fallback when lot_size is stripped from instrumentMap
    delete store.instrumentMap["NFO:50001"].lot_size;
    delete store.instrumentMap["NFO:50002"].lot_size;
    const anNoLot = store.getIndexAnalytics("BANKNIFTY", "5m");
    assert.equal(anNoLot.options_risk.lot_size_available, false);
    assert.equal(anNoLot.options_risk.lot_size, null);
    assert.equal(anNoLot.options_risk.cost_basis_status, "LOT_SIZE_UNAVAILABLE");
    assert.equal(anNoLot.options_risk.atm_breakeven_ce, null);
    assert.equal(anNoLot.options_risk.atm_breakeven_pe, null);
  } finally {
    store.instrumentMap = prevMap;
    store.liveLatest = prevLatest;
    store.greeksSnapshot = prevGreeks;
    store.mtfHistory = prevMtf;
    store.prevOptionChainBySym = prevChain;
    store.ivHistoryBySym = prevIv;
  }
});

test("Phase C: compileOptionsTradeDecision gates missing bid/ask, missing expiry, and stale contracts from PAPER_SIMULATION_ELIGIBLE", () => {
  const prevMap = { ...store.instrumentMap };
  const prevLatest = [...store.liveLatest];
  const prevGreeks = { ...store.greeksSnapshot };
  const prevChain = { ...store.prevOptionChainBySym };
  const prevIv = { ...store.ivHistoryBySym };

  try {
    const nowIso = new Date().toISOString();
    store.instrumentMap = {
      "NFO:51001": {
        token: "51001",
        instrument: "BANKNIFTY-52000CE",
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        // Missing expiry on contract metadata! Must NOT silently copy options_risk.expiry
        strike: 52000,
        option_type: "CE",
        lot_size: 30,
      },
      "NFO:51002": {
        token: "51002",
        instrument: "BANKNIFTY-52500CE",
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: "2099-01-25",
        strike: 52500,
        option_type: "CE",
        lot_size: 30,
      },
    };
    store.liveLatest = [
      {
        asset_class: "SPOT",
        instrument: "BANKNIFTY-SPOT",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 52000,
      },
      {
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52000CE",
        source: "ANGEL_ONE_SMARTAPI_REST",
        timestamp: nowIso,
        receive_time: nowIso,
        last_price: 300,
        // No bid/ask, no OI/vol -> fails bid/ask + OI/vol provenance + missing expiry
      },
    ];
    store.greeksSnapshot = { state: "NOT_REQUESTED", contracts: [] };

    const opt = store.compileOptionsTradeDecision("BANKNIFTY");
    assert.equal(opt.instrument, "BANKNIFTY-52000CE");
    assert.equal(opt.expiry, null, "Must NOT silently substitute another contract's nearest expiry");
    assert.notEqual(opt.signal_eligibility, "PAPER_SIMULATION_ELIGIBLE");
    assert.ok(opt.eligibility_reasons?.includes("OPTIONS_EXPIRY_MISSING"));
    assert.ok(opt.eligibility_reasons?.includes("OPTIONS_BID_ASK_UNAVAILABLE"));
    assert.equal(opt.telegram_eligible, false);
  } finally {
    store.instrumentMap = prevMap;
    store.liveLatest = prevLatest;
    store.greeksSnapshot = prevGreeks;
    store.prevOptionChainBySym = prevChain;
    store.ivHistoryBySym = prevIv;
  }
});
