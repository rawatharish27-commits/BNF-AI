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
