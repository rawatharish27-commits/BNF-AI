import assert from "node:assert/strict";
import test from "node:test";
import { recordQuoteSample, validateExchangeTimestampIntegrity } from "../src/smartapi.js";
import { store } from "../src/store.js";
import type { InstrumentMeta, RawRow } from "../src/types.js";

test("Phase 2.1: Invalid or skewed exchange timestamps never coerce to valid OBSERVED ticks", () => {
  const nowMs = Date.parse("2026-12-16T09:15:00.000Z");

  const zeroCheck = validateExchangeTimestampIntegrity(0, nowMs, 30_000);
  assert.equal(zeroCheck.valid, false);
  assert.equal(zeroCheck.normalizedExMs, null);

  const nanCheck = validateExchangeTimestampIntegrity(Number.NaN, nowMs, 30_000);
  assert.equal(nanCheck.valid, false);

  const skewedCheck = validateExchangeTimestampIntegrity(nowMs - 600_000, nowMs, 30_000);
  assert.equal(skewedCheck.valid, false);
  assert.ok(skewedCheck.reason && skewedCheck.reason.includes("SKEW"));

  const validUtc = validateExchangeTimestampIntegrity(nowMs - 2_000, nowMs, 30_000);
  assert.equal(validUtc.valid, true);
  assert.equal(validUtc.normalizedExMs, nowMs - 2_000);
});

test("Phase 2.2: Out-of-order packets and duplicates do not regress accepted quote price and reconcile tick counters", () => {
  const inst = "BANKNIFTY-TEST-PHASE2";
  const meta: InstrumentMeta = {
    exchange: "NFO",
    instrument: inst,
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
  };
  const snapAccepted = store.tickTelemetry.accepted_ticks;
  const snapRejected = store.tickTelemetry.rejected_ticks;
  const snapOoo = store.tickTelemetry.out_of_order_ticks;
  const snapDup = store.tickTelemetry.duplicate_ticks;
  const snapDropped = store.tickTelemetry.dropped_records;

  try {
    const t2 = new Date(Date.now() - 10_000).toISOString();
    const t1Older = new Date(Date.now() - 25_000).toISOString();

    const rowNewer: RawRow = {
      event_id: `phase2:${inst}:2`,
      instrument: inst,
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      timestamp: t2,
      exchange_time: t2,
      receive_time: new Date().toISOString(),
      open: 52100,
      high: 52100,
      low: 52100,
      close: 52100,
      exchange_sequence: 102,
      local_sequence: 1,
      method: "WS_MODE_2",
      quality: "HEALTHY",
      raw_ref: `smartapi:ws:2:${inst}`,
    };
    const r1 = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_2", rowNewer, [], [], 5000);
    assert.equal(r1.accepted, true);
    assert.equal(store.tickTelemetry.accepted_ticks, snapAccepted + 1);

    // Exact duplicate (same exchange time, sequence <= prev, same price) must drop
    const rDup = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_2", rowNewer, [], [], 5000);
    assert.equal(rDup.accepted, false);
    assert.equal(rDup.reason, "DUPLICATE_TICK");
    assert.equal(store.tickTelemetry.duplicate_ticks, snapDup + 1);

    // Older packet arriving after reconnect must be rejected as OUT_OF_ORDER without overwriting price 52100
    const rowOlder: RawRow = {
      ...rowNewer,
      event_id: `phase2:${inst}:1`,
      timestamp: t1Older,
      exchange_time: t1Older,
      close: 51850,
      exchange_sequence: 90,
      local_sequence: 2,
    };
    const rOoo = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_2", rowOlder, [], [], 4900);
    assert.equal(rOoo.accepted, false);
    assert.equal(rOoo.reason, "OUT_OF_ORDER_PACKET_REGRESSION");
    assert.equal(store.tickTelemetry.out_of_order_ticks, snapOoo + 1);
    assert.equal(store.tickTelemetry.rejected_ticks, snapRejected + 1);

    const latest = store.liveLatest.find((q) => q.instrument === inst);
    assert.equal(latest?.last_price, 52100, "Latest quote price must not regress to older packet price 51850");
    assert.equal(latest?.interval, "WS_MODE_2", "Mode metadata must preserve actual WS_MODE_2 instead of hardcoding WS_MODE_3");
  } finally {
    store.lastAcceptedQuoteStateByInstrument.delete(inst);
    store.liveLatest = store.liveLatest.filter((q) => q.instrument !== inst);
    store.liveSeries = store.liveSeries.filter((s) => s.instrument !== inst);
    store.rawEvents = store.rawEvents.filter((r) => r.instrument !== inst);
    store.tickTelemetry.accepted_ticks = snapAccepted;
    store.tickTelemetry.rejected_ticks = snapRejected;
    store.tickTelemetry.out_of_order_ticks = snapOoo;
    store.tickTelemetry.duplicate_ticks = snapDup;
    store.tickTelemetry.dropped_records = snapDropped;
  }
});

test("Phase 2.3: Configurable storage policy clamps bounds and preserves previous state on restore", () => {
  const prev = store.getStoragePolicy();
  try {
    const updated = store.updateStoragePolicy({
      spot_fut_raw_tick_ms: 250,
      commodity_raw_tick_ms: 500,
      raw_events_memory_cap: 20_000,
    });
    assert.equal(updated.spot_fut_raw_tick_ms, 250);
    assert.equal(updated.commodity_raw_tick_ms, 500);
    assert.equal(updated.raw_events_memory_cap, 20_000);
  } finally {
    const restored = store.updateStoragePolicy(prev);
    assert.equal(restored.spot_fut_raw_tick_ms, prev.spot_fut_raw_tick_ms);
  }
});

test("Phase 7: Null-sequence duplicate quotes are rejected and WS reconnect/resubscribe telemetry tracks cleanly without REST promotion", async () => {
  const { createWsLifecycleMachine } = await import("../src/smartapi.js");
  const inst = "NIFTY-TEST-PHASE7-NULLSEQ";
  const meta: InstrumentMeta = {
    exchange: "NFO",
    instrument: inst,
    asset_class: "FUTURES",
    underlying: "NIFTY",
  };
  const snapAccepted = store.tickTelemetry.accepted_ticks;
  const snapDup = store.tickTelemetry.duplicate_ticks;
  const snapDropped = store.tickTelemetry.dropped_records;

  try {
    const ts = new Date(Date.now() - 8_000).toISOString();
    const firstNullSeq: RawRow = {
      event_id: `phase7:${inst}:1`,
      instrument: inst,
      asset_class: "FUTURES",
      underlying: "NIFTY",
      timestamp: ts,
      exchange_time: ts,
      receive_time: new Date().toISOString(),
      open: 24500,
      high: 24500,
      low: 24500,
      close: 24500,
      exchange_sequence: null,
      sequence: null as unknown as number,
      local_sequence: 10,
      method: "WS_MODE_3",
      quality: "HEALTHY",
      raw_ref: `smartapi:ws:NFO:${inst}`,
      oi: 120000,
    };

    const r1 = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_3", firstNullSeq, [], [], 25000);
    assert.equal(r1.accepted, true);

    // Same timestamp, price, volume, oi, and null sequence -> DUPLICATE_TICK
    const rDup = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_3", { ...firstNullSeq, event_id: `phase7:${inst}:2` }, [], [], 25000);
    assert.equal(rDup.accepted, false);
    assert.equal(rDup.reason, "DUPLICATE_TICK");
    assert.equal(store.tickTelemetry.duplicate_ticks, snapDup + 1);

    // Different cumulative volume at same timestamp -> accepted as real update
    const rNewVol = recordQuoteSample(meta, "ANGEL_ONE_SMARTAPI_WEBSOCKET", "WS_MODE_3", { ...firstNullSeq, event_id: `phase7:${inst}:3` }, [], [], 25500);
    assert.equal(rNewVol.accepted, true);
    assert.equal(store.tickTelemetry.accepted_ticks, snapAccepted + 2);
  } finally {
    store.lastAcceptedQuoteStateByInstrument.delete(inst);
    store.liveLatest = store.liveLatest.filter((q) => q.instrument !== inst);
    store.liveSeries = store.liveSeries.filter((s) => s.instrument !== inst);
    store.rawEvents = store.rawEvents.filter((r) => r.instrument !== inst);
    store.tickTelemetry.accepted_ticks = snapAccepted;
    store.tickTelemetry.duplicate_ticks = snapDup;
    store.tickTelemetry.dropped_records = snapDropped;
  }

  // WsLifecycleMachine reconnect & resubscribe tracking + REST isolation
  const ws = createWsLifecycleMachine();
  assert.equal(ws.getState(), "DISCONNECTED");
  const restBefore = ws.onRestSnapshot("REST poll while disconnected");
  assert.equal(restBefore.promoted_live, false);
  assert.equal(ws.getState(), "DISCONNECTED");

  ws.markConnecting("Initial WS handshake");
  ws.markAuthenticated("Auth OK");
  ws.markSubscribing("Subscribing NFO/NSE/MCX");
  ws.markSubscribed("Subscribed batch 1");
  assert.equal(ws.getSnapshot().resubscribe_count, 1);

  ws.onValidMappedWsTick({ exchangeTimestampValid: true, mappedInstrument: "BANKNIFTY-SPOT" });
  assert.equal(ws.getState(), "FIRST_VALID_TICK");
  ws.onValidMappedWsTick({ exchangeTimestampValid: true, mappedInstrument: "BANKNIFTY-SPOT" });
  assert.equal(ws.getState(), "LIVE_CONFIRMED");

  ws.markStale("Feed stale > 10s");
  assert.equal(ws.getState(), "STALE");
  const restStale = ws.onRestSnapshot("REST poll while stale");
  assert.equal(restStale.promoted_live, false);
  assert.equal(ws.getState(), "STALE");

  ws.markReconnecting("Socket closed; reconnecting");
  assert.equal(ws.getSnapshot().reconnect_attempts, 1);
  ws.markConnecting("Reconnect attempt 1");
  ws.markAuthenticated("Session valid");
  ws.markSubscribing("Re-subscribing tokens");
  ws.markSubscribed("Re-subscribed cleanly");
  assert.equal(ws.getSnapshot().resubscribe_count, 2);
});

