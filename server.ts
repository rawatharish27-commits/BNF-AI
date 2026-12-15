import fs from "node:fs";
import path from "node:path";
import express, { type Request, type Response } from "express";
import { db } from "./src/db.js";
import { evaluateQualityGate } from "./src/engines_core.js";
import { getRecentLogs, logEvent } from "./src/logger.js";
import {
  auctionReadiness,
  buildEngineReport,
  computeCoverage,
  limitResearchRows,
  loadConfig,
  loadHolidays,
  marketState,
  RESEARCH_SECTIONS,
  ROOT,
  store,
  validateRows,
} from "./src/store.js";
import {
  ensureSession,
  refreshAllOptionGreeks,
  sendTelegramAlert,
  SmartAPIError,
  startConnectionWorker,
  startHistorySyncWorker,
  stopLiveCollector,
} from "./src/smartapi.js";
import type {
  CredentialsMap,
  ResearchExecutionVariant,
  TimeframeKey,
  UnderlyingSymbol,
} from "./src/types.js";

const app = express();
app.set("trust proxy", true);
app.use(express.json({ limit: "32kb" }));

const DASHBOARD_HTML_PATH = path.join(ROOT, "src", "dashboard.html");

function getDashboardHtml(): string {
  return fs.readFileSync(DASHBOARD_HTML_PATH, "utf-8");
}

function requireDashboardRequest(req: Request, res: Response): boolean {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        res.status(403).json({ detail: "Invalid request origin." });
        return false;
      }
    } catch {
      res.status(403).json({ detail: "Invalid request origin." });
      return false;
    }
  }
  return true;
}

app.get("/", (_req, res) => {
  res.type("html").send(getDashboardHtml());
});

function parseUnderlying(value: unknown): UnderlyingSymbol {
  return String(value || "").toUpperCase() === "NIFTY" ? "NIFTY" : "BANKNIFTY";
}

function parseTimeframe(value: unknown): TimeframeKey {
  const valid: TimeframeKey[] = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];
  const raw = String(value || "5m") as TimeframeKey;
  return valid.includes(raw) ? raw : "5m";
}

function parseAsset(value: unknown): "SPOT" | "FUTURES" {
  return String(value || "").toUpperCase() === "FUTURES" ? "FUTURES" : "SPOT";
}

function parseVariant(value: unknown): ResearchExecutionVariant {
  const v = String(value || "").toUpperCase();
  if (v === "RETEST_ZONE") return "RETEST_ZONE";
  if (v === "ZONE_RESPONSE") return "ZONE_RESPONSE";
  return "CLOSE_CONFIRMATION";
}

app.get("/health", (_req, res) => {
  const dbHealth = db.ping();
  const integrity = db.integrityCheck();
  res.json({
    status: dbHealth.connected && integrity.ok ? "ok" : "degraded",
    mode: "read-only-research",
    blueprint_engines: "E00-E36",
    database: dbHealth.connected ? "sqlite" : "sqlite-error",
    database_connected: dbHealth.connected,
    sqlite_integrity: integrity,
    database_counts: dbHealth.counts || null,
    indices: ["BANKNIFTY", "NIFTY"],
    timeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"],
    signal_analytics: store.getSignalAnalytics().analytics,
    market_stream: store.streamStatus.state === "NOT_CONFIGURED" ? null : store.streamStatus,
    order_execution: false,
  });
});

app.get("/decision", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  res.json(store.compileTradeDecision(sym));
});

app.get("/decisions", (_req, res) => {
  res.json({
    generated_at: new Date().toISOString(),
    BANKNIFTY: store.compileTradeDecision("BANKNIFTY"),
    NIFTY: store.compileTradeDecision("NIFTY"),
  });
});

app.get("/analytics", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const data = store.getIndexAnalytics(sym, tf);
  res.json({
    ...data,
    decision: store.compileTradeDecision(sym),
    signal_analytics: store.getSignalAnalytics().analytics,
  });
});

app.get("/candles", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const asset = parseAsset(req.query.asset);
  const tf = parseTimeframe(req.query.tf);
  const bars = store.getBarsForTimeframe(sym, asset, tf);
  res.json({
    underlying: sym,
    asset_class: asset,
    timeframe: tf,
    count: bars.length,
    candles: bars.slice(-400),
  });
});

app.get("/engines", (_req, res) => {
  if (store.engineReport) {
    return res.json(store.engineReport);
  }
  return res.json(buildEngineReport());
});

app.get("/risk-settings", (_req, res) => {
  res.json(store.riskSettings);
});

app.post("/risk-settings", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const updated = store.updateRiskSettings(req.body);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : "Invalid risk settings." });
  }
});

app.get("/summary", (_req, res) => {
  res.json({
    raw_events: store.rawEvents.length,
    research_events: store.researchEvents.length,
    lifecycle: store.lifecycle.length,
    depth_events: store.depthEvents.length,
    config_versions: store.configVersions.length,
  });
});

app.get("/events", (_req, res) => {
  res.json(store.researchEvents.slice(-1000));
});

app.get("/signals", (_req, res) => {
  const { signals, analytics } = store.getSignalAnalytics();
  const activeSignals = signals.filter((row) => row.state === "ACTIVE");
  res.json({
    active_signals: activeSignals,
    signals,
    analytics,
  });
});

app.post("/alerts/send-summary", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  if (!store.telegramConfigured()) {
    return res.status(409).json({ detail: "Save Telegram Bot Token & Chat ID in Settings first." });
  }
  const sym = parseUnderlying(req.body?.underlying ?? req.query.underlying);
  const decision = store.compileTradeDecision(sym);
  const plan = decision.trade_plan;
  const lines = [
    `📊 ${sym} BNF-AI STATUS SNAPSHOT`,
    `Verdict: ${decision.verdict_label} (${decision.confirmed_pillars}/${decision.total_pillars} pillars)`,
    `HTF Trend: ${decision.htf_trend} | Entry TF: ${decision.entry_timeframe}`,
    `Instrument: ${decision.instrument || `${sym}-SPOT`}`,
  ];
  if (plan.entry != null && plan.stop_loss != null && plan.target_1 != null) {
    lines.push(
      `Entry: ₹${plan.entry.toFixed(2)}`,
      `SL: ₹${plan.stop_loss.toFixed(2)} (Risk ${plan.risk_points} pts)`,
      `T1 (1:2.0): ₹${plan.target_1.toFixed(2)}`,
      `T2 (1:2.5): ₹${plan.target_2?.toFixed(2) ?? "--"}`,
      `T3 (1:3.0): ₹${plan.target_3?.toFixed(2) ?? "--"}`,
      `R:R: 1:${plan.reward_ratio ?? "--"}`
    );
  }
  lines.push(`Note: ${decision.rationale}`, `⚠️ Research alert only; no broker order.`);
  const delivery = await sendTelegramAlert(lines.join("\n"));
  if (delivery.status === "PAUSED") {
    return res.status(409).json({ detail: delivery.error || "Telegram alerts are paused by operator." });
  }
  if (delivery.status !== "SENT") {
    return res.status(502).json({ detail: delivery.error || "Telegram delivery failed." });
  }
  return res.json({ status: "SENT", underlying: sym });
});

app.post("/alerts/pause", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const paused = Boolean(req.body?.paused);
  store.setAlertsPaused(paused);
  res.json({ ok: true, paused: store.alertsPaused });
});

app.get("/alerts/ledger", (_req, res) => {
  res.json({
    paused: store.alertsPaused,
    records: db.loadAlertLedger(50),
  });
});

app.post("/exports/bundle", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const sym = parseUnderlying(req.body?.underlying ?? req.query.underlying);
    const tf = parseTimeframe(req.body?.tf ?? req.query.tf);
    const manifest = store.exportDatasetBundle(sym, tf);
    res.json(manifest);
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : "Export bundle failed." });
  }
});

app.get("/exports/list", (_req, res) => {
  res.json({ bundles: store.listExportBundles() });
});

app.get("/research", (_req, res) => {
  const sections: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const name of RESEARCH_SECTIONS) {
    if (name in store.researchExports) {
      sections[name] = limitResearchRows(store.researchExports[name]);
    } else {
      missing.push(name);
    }
  }
  res.json({
    available: Object.keys(sections).length > 0,
    missing_sections: missing,
    sections,
  });
});

app.get("/instruments", (_req, res) => {
  const seen = new Set<string>();
  const pairs: Array<[string, string]> = [];
  for (const row of store.rawEvents) {
    const key = `${row.asset_class}::${row.instrument}`;
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push([row.asset_class, row.instrument]);
    }
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  res.json(pairs);
});

app.get("/quality", (_req, res) => {
  const cfg = loadConfig();
  const liveData = store.getLiveMarketData();
  const lastDepth = store.depthEvents[store.depthEvents.length - 1];
  const hasGreeks =
    Array.isArray(store.greeksSnapshot?.contracts) &&
    (store.greeksSnapshot.contracts as unknown[]).length > 0;
  const qualityGate = evaluateQualityGate({
    rows: store.rawEvents.slice(-500),
    lastQuoteIso: liveData.live_as_of ?? liveData.source_as_of ?? null,
    lastDepthIso: lastDepth?.receive_time || lastDepth?.timestamp || null,
    hasGreeks,
    instrumentMap: store.instrumentMap,
    maxSkewSeconds: cfg.max_timestamp_skew_seconds,
    staleThresholdSeconds: 120,
  });
  res.json({
    issues: validateRows(store.rawEvents, cfg.max_timestamp_skew_seconds),
    coverage: computeCoverage(store.rawEvents),
    quality_gate: qualityGate,
    config_version: cfg.version,
    config_hash: cfg.config_hash,
  });
});

app.get("/scenarios", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  res.json(store.getScenarioIntelligence(sym, tf));
});

app.get("/scenarios/paper-eval", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const variant = parseVariant(req.query.variant);
  const includeCompare = req.query.compare === "1" || req.query.compare === "true";
  res.json(store.getPaperSimulation(sym, tf, variant, includeCompare));
});

app.get("/scenarios/replay", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  res.json(store.runReplayAndAudit(sym, tf));
});

app.get("/system/resources", (_req, res) => {
  res.json(store.getSystemResources());
});

app.get("/system/logs", (_req, res) => {
  res.json({ logs: getRecentLogs(100) });
});

app.post("/system/backup", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const result = db.createBackup();
    logEvent("AUDIT", "E26_BACKUP", "Created SQLite snapshot backup", {
      backup_path: result.backup_path,
      size_bytes: result.size_bytes,
      sha256: result.sha256,
    });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Backup failed." });
  }
});

app.post("/system/restore", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const backupPath = typeof req.body?.backup_path === "string" ? req.body.backup_path.trim() : "";
  if (!backupPath) {
    return res.status(400).json({ detail: "backup_path is required." });
  }
  const backupsDir = path.resolve(ROOT, "data", "backups");
  const resolved = path.resolve(backupPath);
  if (!resolved.startsWith(backupsDir + path.sep) && !resolved.startsWith(path.resolve(ROOT, "data") + path.sep)) {
    return res.status(403).json({ detail: "Restore path must reside inside data/ directory." });
  }
  try {
    const result = db.restoreBackup(resolved);
    logEvent("AUDIT", "E26_RESTORE", "Restored SQLite database from backup", {
      restored_from: result.restored_from,
      preserved_copy: result.preserved_copy,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : "Restore failed." });
  }
});

app.get("/verify", (_req, res) => {
  res.json({
    ok: true,
    raw_events: store.rawEvents.length,
    research_events: store.researchEvents.length,
    lifecycle: store.lifecycle.length,
    depth_events: store.depthEvents.length,
    config_versions: store.configVersions.length,
  });
});

app.get("/stream", (_req, res) => {
  res.json(store.streamStatus);
});

app.get("/live", (_req, res) => {
  res.json(store.liveStatus);
});

app.get("/market", (_req, res) => {
  const { configured, holidays, invalid } = loadHolidays();
  if (invalid) {
    return res.status(500).json({ detail: invalid });
  }
  return res.json({
    state: marketState(new Date(), holidays),
    checked_at: new Date().toISOString(),
    holiday_calendar_configured: configured,
  });
});

app.get("/connection", (_req, res) => {
  const status = store.connectionStatus;
  const picked: Record<string, unknown> = {};
  for (const k of [
    "state",
    "message",
    "updated_at",
    "stage",
    "checks",
    "subscriptions",
    "pid",
  ]) {
    if (k in status) picked[k] = status[k];
  }
  const clientCode = store.getCred("ANGEL_CLIENT_CODE");
  res.json({
    ...picked,
    credentials_configured: store.credentialsConfigured(),
    telegram_configured: store.telegramConfigured(),
    worker_running: store.streamRunning,
    client_code_hint: clientCode ? `${clientCode.slice(0, 2)}***${clientCode.slice(-2)}` : null,
  });
});

app.get("/market-data", (_req, res) => {
  try {
    res.json(store.getLiveMarketData());
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : "Market data error" });
  }
});

app.get("/market-data/greeks", (_req, res) => {
  res.json(store.greeksSnapshot);
});

app.post("/market-data/greeks/refresh", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  if (store.brokerOperationInFlight) {
    return res.status(409).json({ detail: "Another Angel One request is in progress." });
  }
  store.brokerOperationInFlight = true;
  try {
    const force = req.query.force === "1";
    const cached = store.greeksSnapshot;
    if (!force && cached.state === "AVAILABLE" && typeof cached.received_at === "string") {
      const cacheAgeSec = (Date.now() - Date.parse(cached.received_at)) / 1000;
      if (cacheAgeSec >= 0 && cacheAgeSec < 45) {
        return res.json(cached);
      }
    }

    await ensureSession();
    const result = await refreshAllOptionGreeks();
    return res.json(result);
  } catch (err) {
    if (err instanceof SmartAPIError) {
      return res.status(502).json({
        detail: `Angel One option Greeks refresh failed: ${err.message}`,
      });
    }
    return res.status(502).json({
      detail: `Angel One option Greeks refresh failed (${err instanceof Error ? err.name : "Error"}).`,
    });
  } finally {
    store.brokerOperationInFlight = false;
  }
});

app.get("/history", (_req, res) => {
  const status = store.historyStatus;
  const result: Record<string, unknown> = {};
  for (const k of [
    "state",
    "message",
    "updated_at",
    "candle_count",
    "latest_candle",
    "instrument",
    "interval",
    "stage",
  ]) {
    if (k in status) result[k] = status[k];
  }
  result.credentials_configured = store.credentialsConfigured();
  result.available = false;

  if (store.historyPayload && Array.isArray(store.historyPayload.candles)) {
    const candles = store.historyPayload.candles;
    result.available = candles.length > 0;
    result.candles = candles.slice(-3000);
    result.candle_count = candles.length;
    result.instrument = store.historyPayload.instrument;
    result.interval = store.historyPayload.interval;
    result.fetched_at = store.historyPayload.fetched_at;
    result.latest_candle = candles.length ? candles[candles.length - 1].timestamp : null;
  }
  res.json(result);
});

app.get("/history/research", (_req, res) => {
  const sections: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const name of RESEARCH_SECTIONS) {
    if (name in store.historyResearchExports) {
      sections[name] = limitResearchRows(store.historyResearchExports[name]);
    } else {
      missing.push(name);
    }
  }
  res.json({
    available: Object.keys(sections).length > 0,
    missing_sections: missing,
    sections,
  });
});

app.get("/history/engines", (_req, res) => {
  if (!store.historyEngineReport) {
    return res.json(buildEngineReport());
  }
  const report = JSON.parse(JSON.stringify(store.historyEngineReport));
  const auction = store.historyResearchExports.auction as Record<string, unknown> | undefined;
  if (auction) {
    const [status, detail] = auctionReadiness(auction);
    const engine = report.engines.find((item: { id: string }) => item.id === "E10");
    if (engine && engine.status !== status) {
      const prev = engine.status;
      report.counts[prev] = Math.max(0, (report.counts[prev] || 0) - 1);
      report.counts[status] = (report.counts[status] || 0) + 1;
      engine.status = status;
      engine.detail = detail;
    }
  }
  return res.json(report);
});

app.post("/history/sync", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    return res.status(202).json(startHistorySyncWorker());
  } catch (err) {
    if (err instanceof Error && err.name === "ValidationError") {
      return res.status(400).json({ detail: err.message });
    }
    return res.status(409).json({
      detail: err instanceof Error ? err.message : "Unable to start history sync.",
    });
  }
});

function parseConnectionForm(payload: unknown): {
  credentials: Partial<CredentialsMap>;
  atm: number | null;
  strikes: number;
} {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Expected a connection settings object.");
  }
  const p = payload as Record<string, unknown>;
  if (p.save_locally !== true) {
    throw new Error("Confirm local credential storage to continue.");
  }

  const credentials: Partial<CredentialsMap> = {};
  const requiredFields: Array<[keyof CredentialsMap, string, number]> = [
    ["ANGEL_API_KEY", "api_key", 256],
    ["ANGEL_CLIENT_CODE", "client_code", 64],
    ["ANGEL_PIN", "pin", 64],
    ["ANGEL_TOTP_SECRET", "totp_secret", 128],
  ];
  for (const [key, field, limit] of requiredFields) {
    const raw = p[field];
    if (typeof raw !== "string") throw new Error(`${field} is required.`);
    const val = raw.trim();
    if (!val || val.length > limit || /[\r\n\0]/.test(val)) {
      throw new Error(`${field} is empty or invalid.`);
    }
    credentials[key] = val;
  }

  const optionalFields: Array<[keyof CredentialsMap, string, number]> = [
    ["BNF_TELEGRAM_BOT_TOKEN", "telegram_bot_token", 256],
    ["BNF_TELEGRAM_CHAT_ID", "telegram_chat_id", 128],
  ];
  for (const [key, field, limit] of optionalFields) {
    const raw = p[field] ?? "";
    if (typeof raw !== "string") throw new Error(`${field} must be text.`);
    const val = raw.trim();
    if (val.length > limit || /[\r\n\0]/.test(val)) {
      throw new Error(`${field} is invalid.`);
    }
    credentials[key] = val;
  }

  let atm: number | null = null;
  if (p.atm !== null && p.atm !== undefined && p.atm !== "") {
    if (typeof p.atm !== "number" || !Number.isFinite(p.atm) || p.atm <= 0) {
      throw new Error("ATM level must be a positive number.");
    }
    atm = p.atm;
  }

  const strikes = p.strikes_each_side ?? 10;
  if (
    typeof strikes !== "number" ||
    !Number.isInteger(strikes) ||
    strikes < 1 ||
    strikes > 25
  ) {
    throw new Error("Strike range must be between 1 and 25.");
  }

  return { credentials, atm, strikes };
}

app.post("/connection/start", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  let parsed;
  try {
    parsed = parseConnectionForm(req.body);
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : "Invalid connection settings." });
  }
  try {
    const result = startConnectionWorker(parsed.credentials, parsed.atm, parsed.strikes, true);
    return res.status(202).json(result);
  } catch (err) {
    return res.status(409).json({ detail: err instanceof Error ? err.message : "Unable to start connection." });
  }
});

app.post("/services/start", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  if (!store.credentialsConfigured()) {
    return res.status(409).json({ detail: "Save Angel One credentials before starting services." });
  }
  try {
    const result = startConnectionWorker(store.credentials, null, 10, false);
    return res.status(202).json(result);
  } catch (err) {
    return res.status(409).json({ detail: err instanceof Error ? err.message : "Unable to start services." });
  }
});

app.post("/services/stop", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  store.userStopped = true;
  stopLiveCollector();
  store.recordLifecycleTransition(
    "FEED",
    "SMARTAPI_WS",
    String(store.streamStatus.state || "CONNECTED"),
    "DISCONNECTED",
    "Live research stream stopped by operator",
    new Date().toISOString()
  );
  logEvent("INFO", "FEED", "Live services stopped by operator");
  store.connectionStatus = {
    state: "STOPPED",
    message: "Live research stream stopped by user.",
    updated_at: new Date().toISOString(),
  };
  res.json({ state: "STOPPED", message: "Live services stopped." });
});

const PORT = Number(process.env.PORT || 3000);
const server = app.listen(PORT, "0.0.0.0", () => {
  const nowIso = new Date().toISOString();
  store.recordLifecycleTransition(
    "FEED",
    "SMARTAPI_WS",
    null,
    "STARTING",
    "BNF Market Terminal HTTP server listening (read-only)",
    nowIso
  );
  logEvent("INFO", "SERVER", `BNF Market Terminal listening on http://0.0.0.0:${PORT}`, {
    blueprint_engines: "E00-E36",
    order_execution: false,
  });
  console.log(`BNF Market Terminal listening on http://0.0.0.0:${PORT}`);
  if (
    store.credentialsConfigured() &&
    !store.userStopped &&
    process.env.BNF_DISABLE_AUTOSTART !== "1"
  ) {
    setTimeout(() => {
      try {
        if (!store.streamRunning && !store.connectionWorkerInFlight) {
          startConnectionWorker(store.credentials, null, 10, false);
        }
      } catch {
        // non-fatal; user can retry from dashboard
      }
    }, 400);
  }
});

let shuttingDown = false;
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logEvent("INFO", "SERVER", `Received ${signal}; flushing buffers and closing SQLite`);
  try {
    stopLiveCollector();
  } catch {
    // ignore
  }
  try {
    db.close();
  } catch {
    // ignore
  }
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
