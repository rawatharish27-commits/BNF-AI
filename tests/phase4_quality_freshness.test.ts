import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSET_FRESHNESS_POLICIES,
  TIMEFRAME_FRESHNESS_POLICIES,
  computeObservationLatency,
  evaluateCrossFeedDependencies,
  evaluateSessionAwareFreshness,
  getExchangeSessionState,
  validateMarketObservation,
} from "../src/data_contract.js";
import { store } from "../src/store.js";
import type { InstrumentMeta, MarketObservation, RawRow } from "../src/types.js";

test("Phase 4.1: 3-stage latency calculations and UNKNOWN event-receive delay when exchange time is missing", () => {
  // Case A: Full observation with all timestamps measured
  const obsComplete: MarketObservation = {
    observationId: "OBS_LAT_01",
    instrumentId: "BANKNIFTY-FUT-TEST",
    source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
    sourceMode: "WEBSOCKET_LIVE",
    eventTime: "2026-12-18T05:00:00.000Z",
    receiveTime: "2026-12-18T05:00:00.045Z",
    processTime: "2026-12-18T05:00:00.055Z",
    persistTime: "2026-12-18T05:00:00.070Z",
    sequence: 101,
    connectionGeneration: "WS-GEN-1",
    timeframe: "TICK",
    open: 52100,
    high: 52100,
    low: 52100,
    close: 52100,
    volume: 30,
    qualityStatus: "HEALTHY",
    provenance: "WS:NFO:999",
    rejectionReason: null,
  };

  const latComplete = computeObservationLatency(obsComplete);
  assert.equal(latComplete.receive_delay_status, "MEASURED");
  assert.equal(latComplete.receive_delay_ms, 45); // 0.045s = 45ms
  assert.equal(latComplete.processing_delay_status, "MEASURED");
  assert.equal(latComplete.processing_delay_ms, 10); // 0.055 - 0.045 = 10ms
  assert.equal(latComplete.persistence_delay_status, "MEASURED");
  assert.equal(latComplete.persistence_delay_ms, 15); // 0.070 - 0.055 = 15ms

  // Case B: Exchange event timestamp is MISSING or null
  // Contract rule: "यदि exchange event timestamp उपलब्ध नहीं है, तो receive delay UNKNOWN होगा। उसे अनुमान से zero नहीं करना।"
  const obsMissingEventTime = {
    observationId: "OBS_LAT_02",
    instrumentId: "BANKNIFTY-SPOT-TEST",
    receiveTime: "2026-12-18T05:00:00.050Z",
    processTime: "2026-12-18T05:00:00.060Z",
    persistTime: null,
  };

  const latMissing = computeObservationLatency(obsMissingEventTime);
  assert.equal(latMissing.receive_delay_status, "UNKNOWN", "Missing eventTime must result in receive_delay_status UNKNOWN");
  assert.equal(latMissing.receive_delay_ms, null, "Missing eventTime must NEVER coerce receive_delay_ms to 0");
  assert.notEqual(latMissing.receive_delay_ms, 0, "Must NEVER coerce to 0");
  assert.equal(latMissing.processing_delay_status, "MEASURED");
  assert.equal(latMissing.processing_delay_ms, 10);
  assert.equal(latMissing.persistence_delay_status, "UNKNOWN");
  assert.equal(latMissing.persistence_delay_ms, null);
});

test("Phase 4.2: 14-point Observation Validation Report identifies healthy, invalid, degraded, and rejected data", () => {
  const testMap: Record<string, InstrumentMeta> = {
    "NFO:9001": {
      exchange: "NFO",
      token: "9001",
      instrument: "BANKNIFTY-2026-12-31-FUT-P4",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
      lot_size: 30,
      tick_size: 0.05,
    },
  };

  // Case 1: Healthy tick observation
  const healthyObs: Partial<MarketObservation> = {
    observationId: "OBS_VAL_01",
    instrumentId: "BANKNIFTY-2026-12-31-FUT-P4",
    source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
    sourceMode: "WEBSOCKET_LIVE",
    eventTime: "2026-12-18T05:10:00.000Z",
    receiveTime: "2026-12-18T05:10:00.050Z",
    processTime: "2026-12-18T05:10:00.060Z",
    open: 52200,
    high: 52200,
    low: 52200,
    close: 52200,
    volume: 150,
  };
  const repHealthy = validateMarketObservation(healthyObs, testMap, {
    referenceDateIso: "2026-12-18",
  });
  assert.equal(repHealthy.valid, true);
  assert.equal(repHealthy.quality_state, "HEALTHY");
  assert.equal(repHealthy.checks.instrument_identity_valid, true);
  assert.equal(repHealthy.checks.source_allowed, true);
  assert.equal(repHealthy.checks.price_finite_and_positive, true);
  assert.equal(repHealthy.checks.ohlc_consistency, true);
  assert.equal(repHealthy.checks.volume_validity, true);
  assert.equal(repHealthy.checks.duplicate, false);

  // Case 2: Unrecognized instrument
  const repUnknownInst = validateMarketObservation(
    { ...healthyObs, instrumentId: "UNKNOWN-SYMBOL" },
    testMap
  );
  assert.equal(repUnknownInst.checks.instrument_identity_valid, false);
  assert.equal(repUnknownInst.quality_state, "INVALID");

  // Case 3: Invalid price (0 or negative)
  const repBadPrice = validateMarketObservation(
    { ...healthyObs, close: 0, open: 0 },
    testMap
  );
  assert.equal(repBadPrice.checks.price_finite_and_positive, false);
  assert.equal(repBadPrice.quality_state, "INVALID");

  // Case 4: OHLC geometry violation (high < low)
  const repBadOhlc = validateMarketObservation(
    { ...healthyObs, open: 52200, high: 52100, low: 52300, close: 52150 },
    testMap
  );
  assert.equal(repBadOhlc.checks.ohlc_consistency, false);
  assert.equal(repBadOhlc.quality_state, "INVALID");

  // Case 5: Negative volume
  const repBadVol = validateMarketObservation(
    { ...healthyObs, volume: -50 },
    testMap
  );
  assert.equal(repBadVol.checks.volume_validity, false);
  assert.equal(repBadVol.quality_state, "INVALID");

  // Case 6: Duplicate observation
  const repDup = validateMarketObservation(
    { ...healthyObs, rejectionReason: "DUPLICATE_TICK" },
    testMap
  );
  assert.equal(repDup.checks.duplicate, true);
  assert.equal(repDup.quality_state, "REJECTED");

  // Case 7: Expired contract
  const repExpired = validateMarketObservation(
    {
      ...healthyObs,
      asset_class: "FUTURES",
      expiry: "2020-01-30",
    },
    testMap,
    { referenceDateIso: "2026-12-18" }
  );
  assert.equal(repExpired.checks.contract_expiry_valid, false);
  assert.equal(repExpired.quality_state, "INVALID");

  // Case 8: Disallowed data source
  const repBadSource = validateMarketObservation(
    { ...healthyObs, source: "UNTRUSTED_SCRAPER_BOT" },
    testMap
  );
  assert.equal(repBadSource.checks.source_allowed, false);
  assert.equal(repBadSource.quality_state, "DEGRADED");
});

test("Phase 4.3: Asset-specific and timeframe-specific freshness policies without arbitrary universal 10s rule", () => {
  // Verify policies exist and differ per asset class
  assert.equal(ASSET_FRESHNESS_POLICIES.SPOT.live_open_stale_seconds, 30);
  assert.equal(ASSET_FRESHNESS_POLICIES.FUTURES.live_open_stale_seconds, 20);
  assert.equal(ASSET_FRESHNESS_POLICIES.OPTIONS.live_open_stale_seconds, 120);
  assert.equal(ASSET_FRESHNESS_POLICIES.EQUITY.live_open_stale_seconds, 90);
  assert.equal(ASSET_FRESHNESS_POLICIES.COMMODITY.live_open_stale_seconds, 60);

  // During active market hours: 10:30 AM IST on Friday 2026-12-18
  const activeSessionNow = new Date("2026-12-18T05:00:00.000Z"); // 10:30 AM IST
  const quoteTime25sAgo = new Date(activeSessionNow.getTime() - 25_000).toISOString();

  // 25s old quote on SPOT (threshold 30s) -> LIVE_FRESH
  const spotFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    exchange: "NSE",
    lastReceiveTimestamp: quoteTime25sAgo,
    now: activeSessionNow,
  });
  assert.equal(spotFresh.session_state, "OPEN");
  assert.equal(spotFresh.freshness, "LIVE_FRESH");
  assert.equal(spotFresh.data_quality_status, "HEALTHY");

  // 25s old quote on FUTURES (threshold 20s) -> LIVE_STALE (proves no 10s universal blanket rule)
  const futFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    exchange: "NFO",
    lastReceiveTimestamp: quoteTime25sAgo,
    now: activeSessionNow,
  });
  assert.equal(futFresh.session_state, "OPEN");
  assert.equal(futFresh.freshness, "LIVE_STALE");
  assert.equal(futFresh.data_quality_status, "DEGRADED");

  // 60s old quote on OPTIONS (threshold 120s) -> LIVE_FRESH
  const quoteTime60sAgo = new Date(activeSessionNow.getTime() - 60_000).toISOString();
  const optFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-52000-CE",
    assetClass: "OPTIONS",
    exchange: "NFO",
    lastReceiveTimestamp: quoteTime60sAgo,
    now: activeSessionNow,
  });
  assert.equal(optFresh.freshness, "LIVE_FRESH");
  assert.equal(optFresh.data_quality_status, "HEALTHY");

  // Timeframe policies verified
  assert.equal(TIMEFRAME_FRESHNESS_POLICIES["1m"].max_age_seconds_during_session, 120);
  assert.equal(TIMEFRAME_FRESHNESS_POLICIES["5m"].max_age_seconds_during_session, 360);
  assert.equal(TIMEFRAME_FRESHNESS_POLICIES["1D"].max_age_seconds_during_session, 86400);
});

test("Phase 4.4: Market session boundaries & holidays - closed sessions reflect SESSION_CLOSED_VALID, never false stale alerts", () => {
  // Saturday 2026-12-19 at 11:00 AM IST
  const saturdayNow = new Date("2026-12-19T05:30:00.000Z");
  const sessionSat = getExchangeSessionState("NSE", saturdayNow);
  assert.equal(sessionSat, "CLOSED_WEEKEND");

  // Friday close quote received 16 hours ago
  const fridayCloseIso = "2026-12-18T10:00:00.000Z"; // 15:30 IST Friday
  const weekendFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    exchange: "NSE",
    lastReceiveTimestamp: fridayCloseIso,
    now: saturdayNow,
  });
  assert.equal(weekendFresh.session_state, "CLOSED_WEEKEND");
  assert.equal(weekendFresh.freshness, "SESSION_CLOSED_VALID");
  assert.equal(weekendFresh.data_quality_status, "HEALTHY", "Weekend session close quote within limit must be HEALTHY, not stale alert");
  assert.ok(weekendFresh.policy_basis.includes("CLOSED_WEEKEND"));

  // After-hours: Friday 2026-12-18 at 18:00 IST (12:30 UTC)
  const afterHoursNow = new Date("2026-12-18T12:30:00.000Z");
  const sessionAfterHours = getExchangeSessionState("NSE", afterHoursNow);
  assert.equal(sessionAfterHours, "CLOSED_AFTER_HOURS");
  const afterHoursFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    exchange: "NSE",
    lastReceiveTimestamp: fridayCloseIso,
    now: afterHoursNow,
  });
  assert.equal(afterHoursFresh.freshness, "SESSION_CLOSED_VALID");
  assert.equal(afterHoursFresh.data_quality_status, "HEALTHY");

  // Holiday check
  const holidayNow = new Date("2026-01-26T05:30:00.000Z"); // Republic Day
  const holidaySession = getExchangeSessionState("NSE", holidayNow, ["2026-01-26"]);
  assert.equal(holidaySession, "CLOSED_HOLIDAY");
});

test("Phase 4.5: MCX evening session awareness - MCX active at 20:00 IST while NSE is closed", () => {
  // Friday 20:00 IST (14:30 UTC)
  const eveningNow = new Date("2026-12-18T14:30:00.000Z");
  const nseSession = getExchangeSessionState("NSE", eveningNow);
  const mcxSession = getExchangeSessionState("MCX", eveningNow);

  assert.equal(nseSession, "CLOSED_AFTER_HOURS");
  assert.equal(mcxSession, "OPEN", "MCX must be recognized as OPEN during evening session at 20:00 IST");

  // 15 seconds old quote on MCX Crude Oil at 20:00 IST is LIVE_FRESH
  const mcxQuote15sAgo = new Date(eveningNow.getTime() - 15_000).toISOString();
  const mcxFresh = evaluateSessionAwareFreshness({
    instrumentId: "CRUDEOIL-FUT",
    assetClass: "COMMODITY",
    exchange: "MCX",
    lastReceiveTimestamp: mcxQuote15sAgo,
    now: eveningNow,
  });
  assert.equal(mcxFresh.session_state, "OPEN");
  assert.equal(mcxFresh.freshness, "LIVE_FRESH");
  assert.equal(mcxFresh.data_quality_status, "HEALTHY");
});

test("Phase 4.6: Cross-feed dependency isolation - unrelated feed stale leaves independent feeds healthy while degrading overall decision quality on dependent feeds", () => {
  const activeNow = new Date("2026-12-18T05:00:00.000Z");
  const freshTime = new Date(activeNow.getTime() - 5_000).toISOString();
  const staleTime = new Date(activeNow.getTime() - 500_000).toISOString();

  // Test Case A: Unrelated feed (e.g. MCX Commodity or constituent equity) is stale
  // Independent core feeds (Spot and Futures) are healthy
  const spotFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    exchange: "NSE",
    lastReceiveTimestamp: freshTime,
    now: activeNow,
  });
  const futFresh = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    exchange: "NFO",
    lastReceiveTimestamp: freshTime,
    now: activeNow,
  });
  const mcxStale = evaluateSessionAwareFreshness({
    instrumentId: "CRUDEOIL-FUT",
    assetClass: "COMMODITY",
    exchange: "MCX",
    lastReceiveTimestamp: staleTime,
    now: activeNow,
  });

  const repIndependent = evaluateCrossFeedDependencies({
    targetUnderlying: "BANKNIFTY",
    feeds: [
      { instrument: "BANKNIFTY-SPOT", assetClass: "SPOT", role: "SPOT", freshnessResult: spotFresh, requiredForDecision: true },
      { instrument: "BANKNIFTY-FUT", assetClass: "FUTURES", role: "FUTURES", freshnessResult: futFresh, requiredForDecision: true },
      { instrument: "CRUDEOIL-FUT", assetClass: "COMMODITY", role: "COMMODITY", freshnessResult: mcxStale, requiredForDecision: false },
    ],
    decisionType: "DIRECTIONAL_FUTURES",
  });

  // Independent feeds are healthy
  assert.equal(repIndependent.feeds["BANKNIFTY-SPOT"].freshness, "LIVE_FRESH");
  assert.equal(repIndependent.feeds["BANKNIFTY-SPOT"].data_quality, "HEALTHY");
  assert.equal(repIndependent.feeds["BANKNIFTY-FUT"].freshness, "LIVE_FRESH");
  assert.equal(repIndependent.feeds["BANKNIFTY-FUT"].data_quality, "HEALTHY");
  // Unrelated feed is shown as stale without polluting independent feeds
  assert.equal(repIndependent.feeds["CRUDEOIL-FUT"].freshness, "LIVE_STALE");
  // Overall decision quality is NOT degraded because the stale feed is not a required dependency
  assert.equal(repIndependent.decision_affected, false);
  assert.equal(repIndependent.overall_decision_quality, "HEALTHY");

  // Test Case B: Required feed (FUTURES) is stale while SPOT is fresh
  const futStale = evaluateSessionAwareFreshness({
    instrumentId: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    exchange: "NFO",
    lastReceiveTimestamp: staleTime,
    now: activeNow,
  });

  const repDependentStale = evaluateCrossFeedDependencies({
    targetUnderlying: "BANKNIFTY",
    feeds: [
      { instrument: "BANKNIFTY-SPOT", assetClass: "SPOT", role: "SPOT", freshnessResult: spotFresh, requiredForDecision: true },
      { instrument: "BANKNIFTY-FUT", assetClass: "FUTURES", role: "FUTURES", freshnessResult: futStale, requiredForDecision: true },
    ],
    decisionType: "DIRECTIONAL_FUTURES",
  });

  // SPOT is still healthy
  assert.equal(repDependentStale.feeds["BANKNIFTY-SPOT"].freshness, "LIVE_FRESH");
  assert.equal(repDependentStale.feeds["BANKNIFTY-SPOT"].data_quality, "HEALTHY");
  // But overall decision is affected and degraded because a required dependency is stale!
  assert.equal(repDependentStale.decision_affected, true);
  assert.equal(repDependentStale.overall_decision_quality, "DEGRADED");
  assert.ok(repDependentStale.stale_dependencies.includes("BANKNIFTY-FUT"));
  assert.ok(repDependentStale.blocked_reasons.length > 0);
});
