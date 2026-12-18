import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ResearchDatabase } from "../src/db.js";
import {
  buildMarketObservation,
  captureRawPacket,
  createRestLifecycleMachine,
  createWsLifecycleMachine,
  decodePacket,
  processIncomingWsFrame,
  processRestQuoteFetchedPayload,
  recordQuoteSample,
  tagBackfillBars,
  verifyRecoveredBackfillCompleteness,
} from "../src/smartapi.js";
import { store } from "../src/store.js";
import type { InstrumentMeta, RawRow } from "../src/types.js";

function buildMode2Packet(params: {
  exchangeType: number;
  token: string;
  sequenceNumber: number;
  exchangeTimestampMs: number;
  lastPrice: number;
  lastTradedQty?: number;
  dayVolume?: number;
}): Buffer {
  const buf = Buffer.alloc(123);
  buf[0] = 2;
  buf[1] = params.exchangeType;
  const tokBuf = Buffer.from(params.token, "ascii");
  tokBuf.copy(buf, 2, 0, Math.min(tokBuf.length, 25));
  buf.writeBigInt64LE(BigInt(params.sequenceNumber), 27);
  buf.writeBigInt64LE(BigInt(Math.round(params.exchangeTimestampMs)), 35);
  buf.writeBigInt64LE(BigInt(Math.round(params.lastPrice * 100)), 43);
  buf.writeBigInt64LE(BigInt(params.lastTradedQty ?? 25), 51);
  buf.writeBigInt64LE(BigInt(params.dayVolume ?? 1500), 67);
  return buf;
}

test("Phase 3 Acceptance: WS auth OK + 0 ticks, subscription failure, connection break, and reconnect generation", () => {
  const wsMachine = createWsLifecycleMachine();
  const t0 = "2026-12-18T04:00:00.000Z";

  // 1. Connecting -> generation WS-GEN-1
  const c1 = wsMachine.markConnecting("Initial WS handshake", t0);
  assert.equal(c1.connection_generation, "WS-GEN-1");
  assert.equal(wsMachine.getState(), "CONNECTING");

  // Authenticate -> separate auth_state
  wsMachine.markAuthenticated("JWT + feedToken verified", t0);
  assert.equal(wsMachine.getAuthState(), "AUTHENTICATED");
  assert.equal(wsMachine.getSubscriptionState(), "IDLE");

  // Subscribe -> Subscribed with confirmation record, zero ticks received -> NOT FIRST_VALID_TICK or LIVE_CONFIRMED
  const sub1 = wsMachine.markSubscribing("Sending mode 2 batch", t0);
  assert.equal(sub1.ok, true);
  assert.equal(wsMachine.getSubscriptionState(), "SUBSCRIBING");

  const subAck = wsMachine.markSubscribed("Subscribed 2 tokens", "2026-12-18T04:00:01.000Z", {
    correlationId: "CORR_01",
    modes: [2],
    exchangeTokensCount: 2,
  });
  assert.equal(subAck.ok, true);
  assert.equal(wsMachine.getState(), "SUBSCRIBED");
  assert.equal(wsMachine.getSubscriptionState(), "SUBSCRIBED");
  assert.notEqual(wsMachine.getState(), "FIRST_VALID_TICK");
  assert.notEqual(wsMachine.getState(), "LIVE_CONFIRMED");
  const snap1 = wsMachine.getSnapshot();
  assert.equal(snap1.first_valid_tick_at, null);
  assert.equal(snap1.live_confirmed_at, null);
  assert.equal(snap1.subscription_confirmations.length, 1);
  assert.equal(snap1.subscription_confirmations[0]?.status, "CONFIRMED");
  assert.equal(snap1.subscription_confirmations[0]?.correlation_id, "CORR_01");
  assert.equal(snap1.subscription_confirmations[0]?.connection_generation, "WS-GEN-1");

  // 2. Subscription failure via JSON error frame
  const errFrameRes = processIncomingWsFrame(
    JSON.stringify({ status: false, errorCode: "AB4001", message: "Subscription rejected", correlationID: "CORR_ERR" }),
    "2026-12-18T04:00:02.000Z",
    { isBinary: false, machine: wsMachine, syncStatus: false }
  );
  assert.equal(errFrameRes.control_frame, true);
  assert.equal(errFrameRes.accepted, false);
  assert.equal(errFrameRes.capture.decode_status, "CONTROL_FRAME");
  assert.equal(wsMachine.getSubscriptionState(), "SUBSCRIPTION_FAILED");
  assert.equal(wsMachine.getState(), "SUBSCRIPTION_FAILED");

  // Tick cannot promote when subscription failed
  const blockedTick = wsMachine.onValidMappedWsTick({
    exchangeTimestampValid: true,
    mappedInstrument: "BANKNIFTY-FUT",
  });
  assert.equal(blockedTick.ok, false);
  assert.equal(blockedTick.blocked_reason, "NOT_SUBSCRIBED");

  // 3. Connection break -> reconnect_attempts increments cleanly
  const recRes = wsMachine.markReconnecting("Socket closed", "2026-12-18T04:00:05.000Z");
  assert.equal(recRes.state, "RECONNECTING");
  assert.equal(wsMachine.getSnapshot().reconnect_attempts, 1);

  // 4. Reconnect -> new connection generation WS-GEN-2 and isolated subscription cycle
  const c2 = wsMachine.markConnecting("Reconnecting socket", "2026-12-18T04:00:08.000Z");
  assert.equal(c2.connection_generation, "WS-GEN-2");
  assert.equal(wsMachine.getSubscriptionState(), "IDLE");
  wsMachine.markSubscribing("Re-subscribing tokens", "2026-12-18T04:00:09.000Z");
  wsMachine.markSubscribed("Re-subscribed OK", "2026-12-18T04:00:09.500Z", {
    correlationId: "CORR_02",
    modes: [2],
    exchangeTokensCount: 2,
  });
  assert.equal(wsMachine.getConnectionGeneration(), "WS-GEN-2");
  assert.equal(wsMachine.getState(), "SUBSCRIBED");
});

test("Phase 3 Acceptance: Packet decode/map/validation, duplicate, late/OOO, gap, wrong token, bad timestamp, DB unavailable, REST isolation & backfill completeness", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-phase3-test-"));
  const tmpDbPath = path.join(tmpDir, "phase3_test.sqlite");
  const testDb = new ResearchDatabase(tmpDbPath);

  const validKey = "NFO:910001";
  const expiredKey = "NFO:910002";
  const validInst = "BANKNIFTY-2026-12-31-FUT-P3TEST";
  const expiredInst = "BANKNIFTY-2020-01-30-FUT-P3TEST";

  const validMeta: InstrumentMeta = {
    exchange: "NFO",
    token: "910001",
    instrument: validInst,
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
    lot_size: 30,
    tick_size: 0.05,
    symbol_token: "910001",
  };
  const expiredMeta: InstrumentMeta = {
    exchange: "NFO",
    token: "910002",
    instrument: expiredInst,
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
    expiry: "2020-01-30",
    lot_size: 30,
    tick_size: 0.05,
    symbol_token: "910002",
  };

  const prevTel = { ...store.tickTelemetry };
  const prevMapValid = store.instrumentMap[validKey];
  const prevMapExpired = store.instrumentMap[expiredKey];
  const prevLiveLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  const prevRejections = [...store.tickRejections];
  const prevCaptures = [...store.rawPacketCaptures];
  const prevGaps = [...store.ingestionGaps];

  store.instrumentMap[validKey] = validMeta;
  store.instrumentMap[expiredKey] = expiredMeta;

  try {
    const wsMachine = createWsLifecycleMachine();
    wsMachine.markConnecting("Test handshake", "2026-12-18T05:00:00.000Z");
    wsMachine.markAuthenticated("Auth OK", "2026-12-18T05:00:00.100Z");
    wsMachine.markSubscribing("Sub", "2026-12-18T05:00:00.200Z");
    wsMachine.markSubscribed("Sub OK", "2026-12-18T05:00:00.300Z", {
      correlationId: "TEST_SUB",
      modes: [2],
      exchangeTokensCount: 2,
    });

    const baseEpoch = Date.parse("2026-12-18T05:01:00.000Z");
    const recvIso1 = "2026-12-18T05:01:00.050Z";

    // Decode check directly on binary packet
    const pkt1 = buildMode2Packet({
      exchangeType: 2,
      token: "910001",
      sequenceNumber: 10,
      exchangeTimestampMs: baseEpoch,
      lastPrice: 52340.25,
      dayVolume: 1000,
    });
    const decoded = decodePacket(pkt1);
    assert.equal(decoded.symbol_token, "910001");
    assert.equal(decoded.sequence_number, 10);
    assert.equal(decoded.last_price, 52340.25);

    // Tick 1 -> FIRST_VALID_TICK + persisted to isolated SQLite
    const res1 = processIncomingWsFrame(pkt1, recvIso1, {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 50,
      bypassRawThrottle: true,
      syncStatus: false,
    });
    assert.equal(res1.accepted, true);
    assert.equal(res1.persisted, true);
    assert.equal(res1.capture.decode_status, "DECODED");
    assert.equal(res1.observation?.sourceMode, "WEBSOCKET_LIVE");
    assert.equal(res1.observation?.connectionGeneration, "WS-GEN-1");
    assert.equal(wsMachine.getState(), "FIRST_VALID_TICK");
    assert.equal(store.tickTelemetry.valid_ticks, prevTel.valid_ticks + 1);
    assert.equal(store.tickTelemetry.accepted_ticks, prevTel.accepted_ticks + 1);
    assert.equal(store.tickTelemetry.persistence_attempted, prevTel.persistence_attempted + 1);
    assert.equal(store.tickTelemetry.persisted_ticks, prevTel.persisted_ticks + 1);

    // Tick 2 with sequence gap (10 -> 13 => missing 2 packets) -> LIVE_CONFIRMED + gap recorded
    const pkt2 = buildMode2Packet({
      exchangeType: 2,
      token: "910001",
      sequenceNumber: 13,
      exchangeTimestampMs: baseEpoch + 1000,
      lastPrice: 52355.5,
      dayVolume: 1200,
    });
    const res2 = processIncomingWsFrame(pkt2, "2026-12-18T05:01:01.050Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 1050,
      bypassRawThrottle: true,
      syncStatus: false,
    });
    assert.equal(res2.accepted, true);
    assert.equal(res2.persisted, true);
    assert.equal(res2.gap_detected, 2);
    assert.equal(wsMachine.getState(), "LIVE_CONFIRMED");
    assert.equal(store.tickTelemetry.sequence_gaps_detected, prevTel.sequence_gaps_detected + 1);
    const gapRec = store.ingestionGaps.find((g) => g.instrument === validInst && g.prev_sequence === 10 && g.current_sequence === 13);
    assert.ok(gapRec, "Sequence jump 10->13 must record an explicit IngestionGapRecord");
    assert.equal(gapRec.missing_count, 2);
    assert.equal(gapRec.recovered, false);

    // Case 5: Duplicate packet (seq 13, same exchange timestamp & price)
    const dupRes = processIncomingWsFrame(pkt2, "2026-12-18T05:01:01.200Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 1200,
      bypassRawThrottle: true,
      syncStatus: false,
    });
    assert.equal(dupRes.accepted, false);
    assert.equal(dupRes.reason, "DUPLICATE_TICK");
    assert.equal(store.tickTelemetry.duplicate_ticks, prevTel.duplicate_ticks + 1);

    // Case 6: Late / Out-of-order packet (older exchange timestamp)
    const latePkt = buildMode2Packet({
      exchangeType: 2,
      token: "910001",
      sequenceNumber: 12,
      exchangeTimestampMs: baseEpoch - 2000,
      lastPrice: 52100.0,
    });
    const lateRes = processIncomingWsFrame(latePkt, "2026-12-18T05:01:02.000Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 2000,
      bypassRawThrottle: true,
      syncStatus: false,
    });
    assert.equal(lateRes.accepted, false);
    assert.equal(lateRes.reason, "OUT_OF_ORDER_PACKET_REGRESSION");
    assert.equal(store.liveLatest.find((q) => q.instrument === validInst)?.last_price, 52355.5);

    // Case 7a: Wrong / unrecognized token
    const wrongTokPkt = buildMode2Packet({
      exchangeType: 2,
      token: "9999999",
      sequenceNumber: 1,
      exchangeTimestampMs: baseEpoch + 2500,
      lastPrice: 52000,
    });
    const wrongTokRes = processIncomingWsFrame(wrongTokPkt, "2026-12-18T05:01:02.500Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 2500,
      syncStatus: false,
    });
    assert.equal(wrongTokRes.accepted, false);
    assert.ok(wrongTokRes.reason?.includes("UNRECOGNIZED_INSTRUMENT_KEY"));

    // Case 7b: Expired / invalid contract mapped to token
    const expiredPkt = buildMode2Packet({
      exchangeType: 2,
      token: "910002",
      sequenceNumber: 1,
      exchangeTimestampMs: baseEpoch + 2600,
      lastPrice: 31000,
    });
    const expiredRes = processIncomingWsFrame(expiredPkt, "2026-12-18T05:01:02.600Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 2600,
      syncStatus: false,
    });
    assert.equal(expiredRes.accepted, false);
    assert.ok(expiredRes.reason && expiredRes.reason.length > 0);

    // Case 7c: Malformed binary frame captured as DECODE_FAILED
    const badFrameRes = processIncomingWsFrame(Buffer.from([1, 2, 3, 4]), "2026-12-18T05:01:02.700Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 2700,
      syncStatus: false,
    });
    assert.equal(badFrameRes.accepted, false);
    assert.equal(badFrameRes.capture.decode_status, "DECODE_FAILED");
    assert.ok(badFrameRes.reason?.startsWith("DECODE_ERROR:"));

    // Case 8: Invalid / skewed exchange timestamp
    const zeroTsPkt = buildMode2Packet({
      exchangeType: 2,
      token: "910001",
      sequenceNumber: 14,
      exchangeTimestampMs: 0,
      lastPrice: 52360,
    });
    const zeroTsRes = processIncomingWsFrame(zeroTsPkt, "2026-12-18T05:01:03.000Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 3000,
      syncStatus: false,
    });
    assert.equal(zeroTsRes.accepted, false);
    assert.equal(zeroTsRes.reason, "INVALID_OR_ZERO_EXCHANGE_TIMESTAMP");

    // Case 9: DB unavailable -> persistence_attempted & failed_writes increment, persisted_ticks DOES NOT increment
    testDb.close();
    const persistedBeforeDbDown = store.tickTelemetry.persisted_ticks;
    const failedBeforeDbDown = store.tickTelemetry.failed_writes;
    const attemptedBeforeDbDown = store.tickTelemetry.persistence_attempted;

    const pktDbDown = buildMode2Packet({
      exchangeType: 2,
      token: "910001",
      sequenceNumber: 14,
      exchangeTimestampMs: baseEpoch + 4000,
      lastPrice: 52370.0,
      dayVolume: 1300,
    });
    const dbDownRes = processIncomingWsFrame(pktDbDown, "2026-12-18T05:01:04.000Z", {
      isBinary: true,
      machine: wsMachine,
      database: testDb,
      nowEpochMs: baseEpoch + 4050,
      bypassRawThrottle: true,
      syncStatus: false,
    });
    assert.equal(dbDownRes.accepted, true);
    assert.equal(dbDownRes.persisted, false);
    assert.equal(dbDownRes.persist_error, "DB_UNAVAILABLE");
    assert.equal(store.tickTelemetry.persistence_attempted, attemptedBeforeDbDown + 1);
    assert.equal(store.tickTelemetry.failed_writes, failedBeforeDbDown + 1);
    assert.equal(store.tickTelemetry.persisted_ticks, persistedBeforeDbDown, "persisted_ticks MUST NOT increment when SQLite write fails");

    // Case 10: REST success with zero valid quote + REST never promotes WS state + sourceMode separation
    const testDb2 = new ResearchDatabase(path.join(tmpDir, "phase3_backfill.sqlite"));
    const restMachine = createRestLifecycleMachine();
    restMachine.markAuthenticating("Auth REST");
    restMachine.markAuthenticated("REST ready");
    restMachine.beginRequest("fetchFullQuotes");
    const emptyRest = processRestQuoteFetchedPayload([], {
      nowIso: "2026-12-18T05:01:05.000Z",
      restMachine,
      database: testDb2,
    });
    assert.equal(emptyRest.records.length, 0);
    assert.equal(restMachine.getState(), "NO_VALID_QUOTE");
    assert.equal(restMachine.getSnapshot().no_valid_quote_count, 1);

    const restInvalidQuote = processRestQuoteFetchedPayload(
      [{ exchange: "NFO", symbolToken: "910001", ltp: 0 }],
      {
        nowIso: "2026-12-18T05:01:06.000Z",
        restMachine,
        database: testDb2,
      }
    );
    assert.equal(restInvalidQuote.records.length, 0);
    assert.equal(restInvalidQuote.rejected.length, 1);
    assert.equal(restMachine.getState(), "NO_VALID_QUOTE");
    assert.equal(restMachine.getSnapshot().no_valid_quote_count, 2);

    const isolatedWs = createWsLifecycleMachine();
    isolatedWs.markConnecting();
    isolatedWs.markAuthenticated();
    isolatedWs.markSubscribing();
    isolatedWs.markSubscribed("Sub OK", undefined, { modes: [2], exchangeTokensCount: 1 });
    const restSnapWsCheck = isolatedWs.onRestSnapshot("REST poll snapshot");
    assert.equal(restSnapWsCheck.promoted_live, false);
    assert.equal(isolatedWs.getState(), "SUBSCRIBED");

    // Backfill tagging + completeness check + gap recovery
    const fromMs = Date.parse("2026-12-18T04:00:00.000Z");
    const stepMs = 60_000;
    const partialBars: RawRow[] = [0, 2].map((i) => {
      const ts = new Date(fromMs + i * stepMs).toISOString();
      return {
        timestamp: ts,
        instrument: validInst,
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        open: 52300,
        high: 52310,
        low: 52295,
        close: 52305,
        volume: 100,
      };
    });
    const incompleteCheck = verifyRecoveredBackfillCompleteness({
      instrument: validInst,
      interval: "1m",
      bars: partialBars,
      expectedStepMs: stepMs,
      fromMs,
      toMs: fromMs + 2 * stepMs,
      database: testDb2,
    });
    assert.equal(incompleteCheck.complete, false);
    assert.equal(incompleteCheck.missing_timestamps.length, 1);
    assert.equal(incompleteCheck.recovered_gaps, 0);

    const fullBars = [0, 1, 2].map((i) => {
      const ts = new Date(fromMs + i * stepMs).toISOString();
      return {
        timestamp: ts,
        instrument: validInst,
        asset_class: "FUTURES" as const,
        underlying: "BANKNIFTY" as const,
        open: 52300,
        high: 52310,
        low: 52295,
        close: 52305,
        volume: 100,
      };
    });
    const tagged = tagBackfillBars(fullBars);
    assert.equal(tagged[0]?.source_mode, "HISTORICAL_BACKFILL");
    const completeCheck = verifyRecoveredBackfillCompleteness({
      instrument: validInst,
      interval: "1m",
      bars: fullBars,
      expectedStepMs: stepMs,
      fromMs,
      toMs: fromMs + 2 * stepMs,
      database: testDb2,
    });
    assert.equal(completeCheck.complete, true);
    assert.equal(completeCheck.present_intervals, 3);
    assert.equal(completeCheck.recovered_gaps, 1);
    assert.equal(store.ingestionGaps.find((g) => g.instrument === validInst)?.verified_complete, true);

    // REST observation provenance vs WS observation provenance check
    const restObs = buildMarketObservation(
      {
        event_id: "rest-obs-1",
        timestamp: "2026-12-18T05:02:00.000Z",
        receive_time: "2026-12-18T05:02:00.100Z",
        instrument: validInst,
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        source: "ANGEL_ONE_SMARTAPI_FULL",
        source_mode: "REST_SNAPSHOT",
        open: 52350,
        high: 52350,
        low: 52350,
        close: 52350,
      },
      { timeframe: "1m" }
    );
    assert.equal(restObs.sourceMode, "REST_SNAPSHOT");
    assert.equal(res1.observation?.sourceMode, "WEBSOCKET_LIVE");

    // Verify all 12 mandatory metrics exist on store.tickTelemetry
    const mandatoryMetrics = [
      "received_packets",
      "decoded_packets",
      "valid_ticks",
      "accepted_ticks",
      "duplicate_ticks",
      "rejected_ticks",
      "persistence_attempted",
      "persisted_ticks",
      "failed_writes",
      "reconnect_count",
      "last_valid_tick_time",
      "last_persisted_tick_time",
    ] as const;
    for (const metric of mandatoryMetrics) {
      assert.ok(metric in store.tickTelemetry, `Missing mandatory metric: ${metric}`);
    }

    // Also test direct captureRawPacket + recordQuoteSample error path cleanly
    const extraCap = captureRawPacket("pong", "WS-GEN-1", "2026-12-18T05:03:00.000Z", "CONTROL_FRAME");
    assert.equal(extraCap.is_binary, false);
    const directClosedRes = recordQuoteSample(
      validMeta,
      "ANGEL_ONE_SMARTAPI_FULL",
      "REST snapshot quote",
      {
        event_id: "rest-direct-1",
        timestamp: "2026-12-18T05:03:00.000Z",
        exchange_time: "2026-12-18T05:03:00.000Z",
        receive_time: "2026-12-18T05:03:00.050Z",
        instrument: validInst,
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        source_mode: "REST_SNAPSHOT",
        open: 52380,
        high: 52380,
        low: 52380,
        close: 52380,
      },
      [],
      [],
      1400,
      { database: testDb, bypassRawThrottle: true }
    );
    assert.equal(directClosedRes.accepted, true);
    assert.equal(directClosedRes.persisted, false);
    assert.equal(directClosedRes.persist_error, "DB_UNAVAILABLE");

    testDb2.close();
  } finally {
    store.lastAcceptedQuoteStateByInstrument.delete(validInst);
    store.lastAcceptedQuoteStateByInstrument.delete(expiredInst);
    if (prevMapValid) store.instrumentMap[validKey] = prevMapValid;
    else delete store.instrumentMap[validKey];
    if (prevMapExpired) store.instrumentMap[expiredKey] = prevMapExpired;
    else delete store.instrumentMap[expiredKey];
    store.liveLatest = prevLiveLatest;
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    store.tickRejections = prevRejections;
    store.rawPacketCaptures = prevCaptures;
    store.ingestionGaps = prevGaps;
    store.tickTelemetry = prevTel;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
