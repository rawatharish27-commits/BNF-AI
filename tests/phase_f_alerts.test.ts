import test from "node:test";
import assert from "node:assert/strict";
import { db } from "../src/db.js";
import { sendTelegramAlert } from "../src/smartapi.js";
import { store } from "../src/store.js";

test("Phase F: sendTelegramAlert prevents duplicates beyond 50-row ledger cap and blocks concurrent races", async () => {
  const prevPause = store.alertsPaused;
  const prevFetch = globalThis.fetch;
  const prevEnvToken = process.env.BNF_TELEGRAM_BOT_TOKEN;
  const prevEnvChat = process.env.BNF_TELEGRAM_CHAT_ID;
  const prevActive = [...store.activeSignals];
  const prevSent = new Set(store.sentSignalIds);

  let fetchCalls = 0;
  try {
    store.setAlertsPaused(false);
    process.env.BNF_TELEGRAM_BOT_TOKEN = "test-bot-token";
    process.env.BNF_TELEGRAM_CHAT_ID = "test-chat-id";
    globalThis.fetch = (async () => {
      fetchCalls++;
      await new Promise((r) => setTimeout(r, 40));
      return new Response(JSON.stringify({ ok: true, result: { message_id: fetchCalls } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const baseSig = `PHASEF_RACE_${Date.now()}`;
    const [r1, r2] = await Promise.all([
      sendTelegramAlert("Race test 1", baseSig),
      sendTelegramAlert("Race test 2", baseSig),
    ]);
    assert.equal(fetchCalls, 1, "Concurrent calls for same signalId must only dispatch once");
    assert.deepEqual([r1.status, r2.status].sort(), ["SENT", "SUPPRESSED_DUPLICATE"]);

    // Insert 65 newer alerts into alert_ledger so baseSig is pushed past row 50
    for (let i = 0; i < 65; i++) {
      db.recordAlertAttempt({
        alert_id: `PHASEF_FILLER_${Date.now()}_${i}`,
        signal_id: `PHASEF_OTHER_${Date.now()}_${i}`,
        channel: "TELEGRAM",
        state: "SENT",
        created_at: new Date(Date.now() + 1000 + i).toISOString(),
        detail: "Filler alert",
      });
    }

    const r3 = await sendTelegramAlert("After 65 newer alerts", baseSig);
    assert.equal(r3.status, "SUPPRESSED_DUPLICATE", "Dedupe must survive beyond 50-row alert_ledger window");
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = prevFetch;
    store.setAlertsPaused(prevPause);
    if (prevEnvToken === undefined) delete process.env.BNF_TELEGRAM_BOT_TOKEN;
    else process.env.BNF_TELEGRAM_BOT_TOKEN = prevEnvToken;
    if (prevEnvChat === undefined) delete process.env.BNF_TELEGRAM_CHAT_ID;
    else process.env.BNF_TELEGRAM_CHAT_ID = prevEnvChat;
    store.activeSignals = prevActive;
    store.sentSignalIds = prevSent;
  }
});

test("Phase F: hydrateAlertAndSignalState restores sentSignalIds and inSignalCooldown handles out-of-order signals", () => {
  const prevActive = [...store.activeSignals];
  const prevSent = new Set(store.sentSignalIds);
  const sigId = `PHASEF_PERSIST_${Date.now()}`;

  try {
    db.recordAlertAttempt({
      alert_id: `ALT_${sigId}`,
      signal_id: sigId,
      channel: "TELEGRAM",
      state: "SENT",
      created_at: new Date().toISOString(),
      detail: "Persisted SENT alert",
    });

    // Simulate restart loss of in-memory Set
    store.sentSignalIds.clear();
    assert.equal(store.sentSignalIds.has(sigId), false);
    store.hydrateAlertAndSignalState();
    assert.equal(store.sentSignalIds.has(sigId), true, "hydrateAlertAndSignalState must restore SENT alert IDs from SQLite");

    // Out-of-order closed signals: older one is pushed AFTER newer one
    const now = Date.now();
    store.activeSignals = [
      {
        signal_id: "NEW_CLOSED",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-TEST",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: new Date(now - 120_000).toISOString(),
        exit_time: new Date(now - 60_000).toISOString(), // 1 minute ago -> inside 15m cooldown
        entry: 52000,
        stop_loss: 51900,
        targets: [52150],
        state: "INITIAL_SL_HIT",
        outcome: "SL_HIT",
      },
      {
        signal_id: "OLD_CLOSED",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-TEST",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: new Date(now - 7_200_000).toISOString(),
        exit_time: new Date(now - 3_600_000).toISOString(), // 1 hour ago -> outside 15m cooldown
        entry: 51800,
        stop_loss: 51700,
        targets: [51950],
        state: "INITIAL_SL_HIT",
        outcome: "SL_HIT",
      },
    ];
    assert.equal(
      store.inSignalCooldown("BANKNIFTY-FUT-TEST", 15 * 60_000, "BANKNIFTY", "FUTURES"),
      true,
      "Cooldown must use latest closed timestamp regardless of array order"
    );
  } finally {
    store.activeSignals = prevActive;
    store.sentSignalIds = prevSent;
  }
});
