import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { assessScopedDataContract } from "../src/data_contract.js";
import { db, ResearchDatabase } from "../src/db.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import { buildSourceCapabilityRegister, executeEngineContract } from "../src/engines_core.js";
import { evaluateReusableEvidenceModules } from "../src/evidence_modules.js";
import { normalizeMcxTickSize } from "../src/mcx_commodities.js";
import {
  getSmartApiErrorStats,
  sendTelegramAlert,
  validateSmartApiCandle,
  validateSmartApiOhlcQuote,
} from "../src/smartapi.js";
import { store } from "../src/store.js";
import type { RawRow } from "../src/types.js";

const ROOT = process.cwd();

function makeBars(count: number, opts?: { instrument?: string; asset_class?: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY"; underlying?: string; startPrice?: number }): RawRow[] {
  const startMs = Date.parse("2026-12-10T03:45:00.000Z");
  const rows: RawRow[] = [];
  let px = opts?.startPrice ?? 52000;
  for (let i = 0; i < count; i++) {
    const open = px;
    const close = open + (i % 3 === 0 ? 22 : -9);
    const high = Math.max(open, close) + 15;
    const low = Math.min(open, close) - 14;
    rows.push({
      instrument: opts?.instrument ?? "BANKNIFTY-SPOT",
      asset_class: opts?.asset_class ?? "SPOT",
      underlying: opts?.underlying ?? "BANKNIFTY",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: opts?.asset_class === "SPOT" ? null : 3000 + i * 100,
      oi: opts?.asset_class === "SPOT" || opts?.asset_class === "EQUITY" ? null : 1_200_000 + i * 500,
    });
    px = close;
  }
  return rows;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

test("Audit Regression 1: Expired / missing-expiry futures blocked; 0-DTE gamma warning and correlated exposure warnings emitted", () => {
  const prevMap = { ...store.instrumentMap };
  const prevActive = [...store.activeSignals];
  try {
    store.instrumentMap = {
      "NFO:999001": {
        instrument: "BANKNIFTY-FUT-20250130",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: "2025-01-30",
        lot_size: 30,
        tick_size: 0.05,
      },
    };
    const expiredRes = store.resolveNearFuturesContract("BANKNIFTY");
    assert.equal(expiredRes.expired, true);
    assert.equal(expiredRes.expiry_status, "EXPIRED");

    const decision = store.compileTradeDecision("BANKNIFTY");
    assert.ok(
      decision.eligibility_reasons.includes("EXPIRY_CONTRACT_EXPIRED"),
      "Expired near-futures contract must add EXPIRY_CONTRACT_EXPIRED eligibility block"
    );
    assert.notEqual(decision.signal_eligibility, "PAPER_SIMULATION_ELIGIBLE");

    // Missing expiry
    store.instrumentMap = {
      "NFO:999002": {
        instrument: "BANKNIFTY-FUT-MISSINGEXP",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: null,
        lot_size: 30,
        tick_size: 0.05,
      },
    };
    const missingRes = store.resolveNearFuturesContract("BANKNIFTY");
    assert.equal(missingRes.expiry_status, "MISSING_EXPIRY");

    // Today's 0-DTE expiry in IST + correlated open signals
    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    store.instrumentMap = {
      "NFO:999003": {
        instrument: `BANKNIFTY-FUT-${todayIst.replace(/-/g, "")}`,
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: todayIst,
        lot_size: 30,
        tick_size: 0.05,
      },
    };
    const todayRes = store.resolveNearFuturesContract("BANKNIFTY");
    assert.equal(todayRes.expired, false);
    assert.equal(todayRes.dte, 0);

    store.activeSignals = [
      {
        signal_id: "CORR_1",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-TEST",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: new Date().toISOString(),
        entry: 52000,
        stop_loss: 51900,
        targets: [52150],
        state: "ACTIVE",
        outcome: "PENDING",
      },
      {
        signal_id: "CORR_2",
        underlying: "BANKNIFTY",
        asset_class: "OPTIONS",
        instrument: "BANKNIFTY-52000-CE-TEST",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: new Date().toISOString(),
        entry: 300,
        stop_loss: 250,
        targets: [375],
        state: "ACTIVE",
        outcome: "PENDING",
      },
    ];
    const decToday = store.compileTradeDecision("BANKNIFTY");
    assert.ok(decToday.expiry_day_gamma_warning && decToday.expiry_day_gamma_warning.includes("EXPIRY_DAY_0DTE"));
    assert.ok((decToday.correlated_exposure_warnings?.length ?? 0) > 0);
  } finally {
    store.instrumentMap = prevMap;
    store.activeSignals = prevActive;
  }
});

test("Audit Regression 2: Invalid / duplicate / out-of-order / inverted OHLC data quarantined or flagged deterministically", () => {
  const qNeg = validateSmartApiOhlcQuote({
    instrument: "RELIANCE-EQ",
    last_price: -10,
    open: 100,
    high: 105,
    low: 95,
    close: 102,
  });
  assert.equal(qNeg.valid, false);

  const qInverted = validateSmartApiOhlcQuote({
    instrument: "RELIANCE-EQ",
    last_price: 100,
    open: 100,
    high: 98, // invalid: high < open
    low: 95,
    close: 100,
  });
  assert.equal(qInverted.valid, false);

  const cNan = validateSmartApiCandle({
    open: 100,
    high: 105,
    low: Number.NaN,
    close: 102,
    volume: 100,
  });
  assert.equal(cNan.valid, false);

  const badBars = makeBars(25, { asset_class: "SPOT" });
  badBars[10] = { ...badBars[10], high: badBars[10].low! - 10 }; // inverted bar
  badBars[12] = { ...badBars[12], timestamp: badBars[5].timestamp }; // out-of-order duplicate timestamp

  const scContract = assessScopedDataContract({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: badBars,
    mode: "HISTORICAL",
  });
  assert.equal(scContract.ohlc_valid, false);
  assert.equal(scContract.timestamps_monotonic, false);
  assert.ok(scContract.issues.some((i) => i.code === "INVALID_OHLC"));

  // Verify evaluateReusableEvidenceModules computes dataContract internally when omitted
  const evRes = evaluateReusableEvidenceModules({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: badBars,
  });
  const p6 = evRes.modules.find((m) => m.id === "P6");
  assert.ok(p6 && p6.reasons.some((r) => r.includes("INVALID") || r.includes("OHLC") || r.includes("TIMESTAMP") || r.includes("UNAVAILABLE")));
});

test("Audit Regression 3: Asset-class honesty (SPOT, EQUITY, COMMODITY) and capability truthfulness", () => {
  const spotRes = evaluateReusableEvidenceModules({
    instrument: "NIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: makeBars(40, { asset_class: "SPOT", underlying: "NIFTY" }),
  });
  const p5Spot = spotRes.modules.find((m) => m.id === "P5");
  assert.equal(p5Spot?.status, "NOT_SUPPORTED");

  const eqNoDepthRes = evaluateReusableEvidenceModules({
    instrument: "HDFCBANK-EQ",
    assetClass: "EQUITY",
    timeframe: "5m",
    bars: makeBars(40, { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", underlying: "HDFCBANK" }),
  });
  const p5Eq = eqNoDepthRes.modules.find((m) => m.id === "P5");
  assert.equal(p5Eq?.status, "NOT_SUPPORTED");

  const mcxRes = evaluateReusableEvidenceModules({
    instrument: "MCX-GOLD-FUT",
    assetClass: "COMMODITY",
    timeframe: "5m",
    bars: makeBars(40, { instrument: "MCX-GOLD-FUT", asset_class: "COMMODITY", underlying: "GOLD" }),
    hasDepth: true,
    depthImbalance: 0.4,
    futOi: 12000,
    oiDelta: 500,
  });
  const p5Mcx = mcxRes.modules.find((m) => m.id === "P5");
  assert.ok(p5Mcx && p5Mcx.status !== "NOT_SUPPORTED");

  const caps = buildSourceCapabilityRegister();
  assert.equal(caps.read_only, true);
  assert.equal(caps.capabilities.order_execution.supported, false);
  assert.ok(caps.capabilities.options_greeks_oi.unavailable_fields.includes("rho"));
  assert.equal(caps.capabilities.participant_identity.supported, false);
  assert.equal(caps.capabilities.exchange_aggressor_flag.supported, false);
});

test("Audit Regression 4: MCX tick size scaling, suite routing to COMMODITY, and OPTIONS nearest ATM + active expiry selection", () => {
  assert.equal(normalizeMcxTickSize("100", 1), 1);
  assert.equal(normalizeMcxTickSize("10", 0.05), 0.1);
  assert.equal(normalizeMcxTickSize("5", 0.05), 0.05);
  assert.equal(normalizeMcxTickSize(0.05, 0.05), 0.05);
  assert.equal(normalizeMcxTickSize(1, 1), 1);

  const prevMap = { ...store.instrumentMap };
  const prevLatest = [...store.liveLatest];
  try {
    store.instrumentMap = {
      "NFO:100": {
        instrument: "BANKNIFTY-FUT-20271230",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: "2027-12-30",
        lot_size: 30,
        tick_size: 0.05,
      },
      "NFO:101": {
        instrument: "BANKNIFTY-52000-CE-20240101", // expired
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: "2024-01-01",
        strike: 52000,
        option_type: "CE",
        lot_size: 30,
        tick_size: 0.05,
      },
      "NFO:102": {
        instrument: "BANKNIFTY-55000-CE-20271230", // far OTM
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: "2027-12-30",
        strike: 55000,
        option_type: "CE",
        lot_size: 30,
        tick_size: 0.05,
      },
      "NFO:103": {
        instrument: "BANKNIFTY-52100-CE-20271230", // active & closest to spot 52050
        asset_class: "OPTIONS",
        underlying: "BANKNIFTY",
        expiry: "2027-12-30",
        strike: 52100,
        option_type: "CE",
        lot_size: 30,
        tick_size: 0.05,
      },
    };
    store.liveLatest = [
      {
        instrument: "BANKNIFTY-SPOT",
        last_price: 52050,
        open: 52000,
        high: 52080,
        low: 51980,
        close: 52050,
        volume: null,
        oi: null,
        source: "LIVE",
        received_at: new Date().toISOString(),
      },
    ];
    const target = store.resolveTargetInstrument("BANKNIFTY", "OPTIONS");
    assert.equal(target, "BANKNIFTY-52100-CE-20271230");

    // Verify COMMODITY strategy suite routing on MCX futures series
    store.mtfHistory["MCX-GOLD-FUT-TEST"] = {
      "5m": makeBars(90, { instrument: "MCX-GOLD-FUT-TEST", asset_class: "COMMODITY", underlying: "GOLD", startPrice: 78000 }),
    };
    const suite = store.runFullStrategySuiteAndSave({ maxEquities: 0, maxCommodities: 5 });
    assert.ok(suite.summary.total_runs >= 1);
    assert.ok(suite.runs.some((r) => r.instrument === "MCX-GOLD-FUT-TEST" && r.asset_class === "COMMODITY"));
  } finally {
    delete store.mtfHistory["MCX-GOLD-FUT-TEST"];
    store.instrumentMap = prevMap;
    store.liveLatest = prevLatest;
  }
});

test("Audit Regression 5: Unified runtime engine contracts E00..E36 execute with real outputs & reject unknown IDs", () => {
  const ctx = {
    instrument: "BANKNIFTY-SPOT",
    underlying: "BANKNIFTY",
    assetClass: "SPOT" as const,
    timeframe: "5m" as const,
    bars: makeBars(50, { asset_class: "SPOT" }),
  };
  for (let i = 0; i <= 36; i++) {
    const id = `E${String(i).padStart(2, "0")}`;
    const res = executeEngineContract(id, ctx);
    assert.equal(res.engine_id, id);
    assert.ok(res.provenance.executed_at);
    assert.notEqual(res.execution_state, "NOT_IMPLEMENTED");
  }
  assert.throws(() => executeEngineContract("E99", ctx), /Unknown engine contract/);
});

test("Audit Regression 6: Conflicting HTF/LTF & competing scenarios hold cleanly at WAIT/CONFLICTED", () => {
  const bullBars = makeBars(60, { asset_class: "FUTURES", instrument: "BANKNIFTY-FUT-TEST", startPrice: 52000 }).map((b, i) => ({
    ...b,
    open: 52000 + i * 25,
    high: 52035 + i * 25,
    low: 51990 + i * 25,
    close: 52025 + i * 25,
  }));
  const dataContract = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-TEST",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bullBars,
    mode: "HISTORICAL",
  });
  const dec = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-TEST",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: bullBars,
    mtfRows: [
      { timeframe: "5m", role: "PRIMARY_ENTRY", trend: "BULLISH", candles_count: 60, note: "Bullish LTF" },
      { timeframe: "15m", role: "HTF_CONFIRMATION", trend: "BEARISH", candles_count: 30, note: "Bearish 15m" },
      { timeframe: "1h", role: "HTF_CONFIRMATION", trend: "BEARISH", candles_count: 20, note: "Bearish 1h" },
    ],
    dataContract,
    marketState: "CLOSED",
    configVersion: "2.7.2",
  });
  assert.notEqual(dec.overall_status, "CONFIRMED_AS_RESEARCH");
  assert.ok(dec.conflicts.length > 0 || dec.warnings.length > 0 || dec.blockers.length > 0);
});

test("Audit Regression 7: DB write error counter tracking & restoreBackup symlink confinement", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-db-audit-"));
  const backupRoot = path.join(tmpDir, "data");
  const outsideDir = path.join(tmpDir, "outside");
  fs.mkdirSync(backupRoot, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const outsideDbPath = path.join(outsideDir, "evil.sqlite");
  const outsideDb = new DatabaseSync(outsideDbPath);
  outsideDb.exec("CREATE TABLE kv_store (key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT);");
  outsideDb.close();

  const symLinkPath = path.join(backupRoot, "symlink_escape.sqlite");
  fs.symlinkSync(outsideDbPath, symLinkPath);

  const testDb = new ResearchDatabase(path.join(tmpDir, "main.sqlite"));
  try {
    assert.throws(() => testDb.restoreBackup(symLinkPath, backupRoot), /outside/);

    // Simulate failed write after closing SQLite while handle remains assigned -> verify error counter increments cleanly
    const rawHandle = (testDb as unknown as { db: { close: () => void } }).db;
    rawHandle.close();
    testDb.setKv("force_err", { x: 1 });
    const ping = testDb.ping();
    assert.ok((ping.write_error_count ?? 0) >= 1, "Failed DB write must increment write_error_count");
    assert.ok(ping.last_error && ping.last_error.includes("setKv"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Audit Regression 8: Telegram timeout, HTTP 429 retry_after queue, and FAILED alert never marks sentSignalIds", async () => {
  const prevFetch = globalThis.fetch;
  const prevPause = store.alertsPaused;
  const prevEnvToken = process.env.BNF_TELEGRAM_BOT_TOKEN;
  const prevEnvChat = process.env.BNF_TELEGRAM_CHAT_ID;
  const prevSent = new Set(store.sentSignalIds);

  try {
    store.setAlertsPaused(false);
    process.env.BNF_TELEGRAM_BOT_TOKEN = "tg-test-token";
    process.env.BNF_TELEGRAM_CHAT_ID = "tg-test-chat";

    // Case A: HTTP 429 with retry_after followed by 200 OK on retry
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 1 } }),
          { status: 429, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const sigRetryOk = `TG_RETRY_429_${Date.now()}`;
    const res429 = await sendTelegramAlert("Test 429 retry", sigRetryOk, {
      max_attempts: 3,
      retry_base_delay_ms: 20,
      max_retry_wait_ms: 60,
    });
    assert.equal(res429.status, "SENT");
    assert.equal(res429.attempts, 2);
    assert.equal(store.sentSignalIds.has(sigRetryOk), true);

    // Case B: Persistent timeout -> FAILED -> NOT in sentSignalIds, smartApiErrorStats incremented
    const errBefore = getSmartApiErrorStats().background_errors;
    globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    }) as typeof fetch;

    const sigFail = `TG_TIMEOUT_FAIL_${Date.now()}`;
    const resFail = await sendTelegramAlert("Test timeout", sigFail, {
      timeout_ms: 30,
      max_attempts: 2,
      retry_base_delay_ms: 15,
      max_retry_wait_ms: 30,
    });
    assert.equal(resFail.status, "FAILED");
    assert.equal(resFail.attempts, 2);
    assert.equal(store.sentSignalIds.has(sigFail), false, "FAILED delivery must NEVER add signalId to sentSignalIds");
    assert.ok(getSmartApiErrorStats().background_errors > errBefore);
  } finally {
    globalThis.fetch = prevFetch;
    store.setAlertsPaused(prevPause);
    if (prevEnvToken === undefined) delete process.env.BNF_TELEGRAM_BOT_TOKEN;
    else process.env.BNF_TELEGRAM_BOT_TOKEN = prevEnvToken;
    if (prevEnvChat === undefined) delete process.env.BNF_TELEGRAM_CHAT_ID;
    else process.env.BNF_TELEGRAM_CHAT_ID = prevEnvChat;
    store.sentSignalIds = prevSent;
  }
});

test("Audit Regression 9: Server HTTP security, path-aware payload limit, capabilities endpoint, and read-only enforcement", async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      BNF_DISABLE_AUTOSTART: "1",
      BNF_DISABLE_RATE_LIMIT: "1",
    },
    stdio: "ignore",
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Poll until server is ready (max 12s)
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${baseUrl}/health`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(ready, true, "Ephemeral server instance must respond on /health");

    const health = (await (await fetch(`${baseUrl}/health`)).json()) as Record<string, unknown>;
    assert.equal(health.order_execution, false);
    assert.equal(health.registered_engines_count, 37);
    assert.ok("db_write_error_count" in health);
    assert.ok("source_capabilities" in health);

    const capsResp = await fetch(`${baseUrl}/system/capabilities`);
    assert.equal(capsResp.status, 200);
    const caps = (await capsResp.json()) as {
      source_capabilities: { read_only: boolean; capabilities: { order_execution: { supported: boolean } } };
    };
    assert.equal(caps.source_capabilities.read_only, true);
    assert.equal(caps.source_capabilities.capabilities.order_execution.supported, false);

    // Cross-origin blocked 403
    const evilResp = await fetch(`${baseUrl}/strategy/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ underlying: "BANKNIFTY" }),
    });
    assert.equal(evilResp.status, 403);

    // >64kb JSON rejected on standard route
    const bigPad = "x".repeat(75 * 1024);
    const over64 = await fetch(`${baseUrl}/strategy/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({ underlying: "BANKNIFTY", note: bigPad }),
    });
    assert.equal(over64.status, 413);

    // >64kb (<1MB) accepted on /universe/nifty500/import
    const bigUniverse = Array.from({ length: 650 }, (_, idx) => ({
      nse_symbol: `TESTSYM${idx}`,
      company_name: `Test Company ${idx} Ltd`,
      sector: "FINANCIALS",
    }));
    const n500Import = await fetch(`${baseUrl}/universe/nifty500/import`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({ members: bigUniverse }),
    });
    assert.notEqual(n500Import.status, 413, "NIFTY 500 import >64KB must not be blocked by 64KB cap");

    // Zero order execution routes
    const orderResp = await fetch(`${baseUrl}/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ symbol: "BANKNIFTY", qty: 1 }),
    });
    assert.equal(orderResp.status, 404);
  } finally {
    child.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 200));
  }
});

test("Audit Regression 10: Governance control documents exist and are populated", () => {
  for (const relPath of [
    "docs/MASTER_REQUIREMENTS.md",
    "docs/REQUIREMENTS_TRACEABILITY.csv",
    "docs/OPEN_DECISIONS.md",
    "docs/IMPLEMENTATION_LEDGER.md",
    "docs/PHASE_ACCEPTANCE_REPORTS/PHASE_0_1_BASELINE_AND_TRACEABILITY.md",
  ]) {
    const abs = path.join(ROOT, relPath);
    assert.equal(fs.existsSync(abs), true, `Missing governance artifact ${relPath}`);
    assert.ok(fs.readFileSync(abs, "utf-8").trim().length > 100, `Governance artifact ${relPath} must not be empty`);
  }
});
