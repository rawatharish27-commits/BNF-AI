import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import express, { type Request, type Response } from "express";
import { mcxCalendarManager } from "./src/calendar/calendar_manager.js";
import { db } from "./src/db.js";
import {
  ALL_ENGINE_CONTRACTS,
  buildSourceCapabilityRegister,
  CODE_VERSION,
  evaluateQualityGate,
} from "./src/engines_core.js";
import { fetchUpstoxGiftNiftyQuote } from "./src/external/gift_nifty_provider.js";
import { llmRouter } from "./src/llm/llm_router.js";
import { LLM_PROVIDER_REGISTRY, normalizeLlmProviderId } from "./src/llm/provider_registry.js";
import { setupWizard } from "./src/setup_wizard.js";
import {
  ASSET_FRESHNESS_POLICIES,
  TIMEFRAME_FRESHNESS_POLICIES,
  validateMarketObservation,
} from "./src/data_contract.js";
import { getRecentLogs, logEvent } from "./src/logger.js";
import { buildScenarioFixtures } from "./src/scenario_engine.js";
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
  updateResearchConfig,
  validateRows,
} from "./src/store.js";
import {
  ensureSession,
  refreshAllOptionGreeks,
  restLifecycleMachine,
  sendTelegramAlert,
  SmartAPIError,
  startConnectionWorker,
  startHistorySyncWorker,
  startMcxSyncWorker,
  startStockSyncWorker,
  stopLiveCollector,
  wsLifecycleMachine,
  type HistorySyncScope,
} from "./src/smartapi.js";
import { validateAndNormalizeNifty500Members } from "./src/universe_master.js";
import type {
  CalibrationCohort,
  CredentialsMap,
  Nifty500MemberRecord,
  ProvisionalReviewStatus,
  RawRow,
  ResearchExecutionVariant,
  SignalLifecycleStage,
  TimeframeKey,
  UnderlyingSymbol,
} from "./src/types.js";

const app = express();
app.set("trust proxy", true);
const defaultJsonParser = express.json({ limit: "64kb" });
const largeImportJsonParser = express.json({ limit: "1mb" });
app.use((req, res, next) => {
  if (req.path === "/universe/nifty500/import") {
    return largeImportJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});
app.use(express.static(path.join(ROOT, "public")));
app.use("/public", express.static(path.join(ROOT, "public")));

const DASHBOARD_HTML_PATH = path.join(ROOT, "src", "dashboard.html");

function getDashboardHtml(): string {
  return fs.readFileSync(DASHBOARD_HTML_PATH, "utf-8");
}

const mutationRateBuckets = new Map<string, number[]>();

function isLoopbackIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, "");
  return clean === "127.0.0.1" || clean === "::1" || clean === "localhost";
}

function isAllowedOrigin(origin: string, hostHeader?: string): boolean {
  if (!origin || origin === "null") return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]") {
      return true;
    }
    if (hostHeader) {
      const reqHostname = hostHeader.replace(/:\d+$/, "").toLowerCase();
      if (reqHostname && hostname === reqHostname) return true;
    }
    const appUrl = String(process.env.APP_URL || "").trim();
    if (appUrl) {
      try {
        if (new URL(appUrl).hostname.toLowerCase() === hostname) return true;
      } catch {
        // ignore invalid APP_URL
      }
    }
    if (hostname.endsWith(".run.app") || hostname.endsWith(".googleusercontent.com")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function requireDashboardRequest(req: Request, res: Response): boolean {
  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (!isAllowedOrigin(String(origin), req.headers.host)) {
      res.status(403).json({ detail: "Forbidden cross-origin request." });
      return false;
    }
  }
  const fetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (fetchSite === "cross-site" && !isLoopbackIp(req.ip || "")) {
    if (origin === undefined || !isAllowedOrigin(String(origin), req.headers.host)) {
      res.status(403).json({ detail: "Forbidden cross-site mutation request." });
      return false;
    }
  }

  const configuredToken = String(process.env.BNF_API_TOKEN || "").trim();
  if (configuredToken) {
    const authHeader = String(req.headers.authorization || "");
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const altToken = String(req.headers["x-bnf-token"] || "").trim();
    if (bearerToken !== configuredToken && altToken !== configuredToken) {
      res.status(401).json({ detail: "Valid bearer token required for mutating operation." });
      return false;
    }
  }

  if (process.env.BNF_DISABLE_RATE_LIMIT !== "1") {
    const clientKey = `${req.ip || "local"}:${req.path}`;
    const now = Date.now();
    const recent = (mutationRateBuckets.get(clientKey) || []).filter((ts) => now - ts < 10_000);
    if (recent.length >= 60) {
      res.status(429).json({ detail: "Rate limit exceeded for dashboard mutations. Retry shortly." });
      return false;
    }
    recent.push(now);
    mutationRateBuckets.set(clientKey, recent);
  }
  return true;
}

app.get(["/", "/index.html"], (_req, res) => {
  res.type("html").send(getDashboardHtml());
});

app.get("/firebase-applet-config.json", (_req, res) => {
  const cfgPath = path.join(ROOT, "firebase-applet-config.json");
  if (!fs.existsSync(cfgPath)) {
    return res.status(404).json({ detail: "Firebase configuration not provisioned." });
  }
  return res.type("application/json").send(fs.readFileSync(cfgPath, "utf-8"));
});

function parseUnderlying(value: unknown): UnderlyingSymbol {
  return String(value || "").toUpperCase() === "NIFTY" ? "NIFTY" : "BANKNIFTY";
}

function parseTimeframe(value: unknown): TimeframeKey {
  const valid: TimeframeKey[] = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"];
  const raw = String(value || "5m") as TimeframeKey;
  return valid.includes(raw) ? raw : "5m";
}

function parseAsset(value: unknown): "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" {
  const v = String(value || "").toUpperCase();
  if (v === "FUTURES") return "FUTURES";
  if (v === "OPTIONS") return "OPTIONS";
  if (v === "EQUITY") return "EQUITY";
  if (v === "COMMODITY") return "COMMODITY";
  return "SPOT";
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
  const capabilities = buildSourceCapabilityRegister({
    hasSpot: store.getBarsForTimeframe("BANKNIFTY", "SPOT", "5m").length > 0,
    hasFutures: store.getBarsForTimeframe("BANKNIFTY", "FUTURES", "5m").length > 0,
    hasEquity: store.nifty500Members.length > 0,
    hasCommodity: store.mcxContracts.length > 0,
    hasGreeks:
      Array.isArray(store.greeksSnapshot?.contracts) &&
      (store.greeksSnapshot.contracts as unknown[]).length > 0,
    hasDepth: store.depthEvents.length > 0,
    hasVix: store.liveLatest.some((q) => String(q.instrument || "") === "INDIA-VIX"),
  });
  res.json({
    status: dbHealth.connected && integrity.ok ? "ok" : "degraded",
    mode: "read-only-research",
    blueprint_engines: "E00-E36",
    registered_engines_count: ALL_ENGINE_CONTRACTS.length,
    database: dbHealth.connected ? "sqlite" : "sqlite-error",
    database_connected: dbHealth.connected,
    sqlite_integrity: integrity,
    db_write_error_count: dbHealth.write_error_count ?? 0,
    db_last_error: dbHealth.last_error ?? null,
    db_last_error_at: dbHealth.last_error_at ?? null,
    database_counts: dbHealth.counts || null,
    schema_migrations_count: db.listSchemaMigrations().length,
    indices: ["BANKNIFTY", "NIFTY"],
    timeframes: ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"],
    signal_analytics: store.getSignalAnalytics().analytics,
    market_stream: store.streamStatus.state === "NOT_CONFIGURED" ? null : store.streamStatus,
    ws_lifecycle_state: wsLifecycleMachine.getState(),
    rest_lifecycle_state: restLifecycleMachine.getState(),
    tick_telemetry: store.tickTelemetry,
    subscription_coverage: store.getSubscriptionCoverageReport(),
    storage_policy: store.getStoragePolicy(),
    multi_asset_coverage: store.getMultiAssetEngineCoverage(),
    nifty500_batch_status: store.getNifty500BatchStatus(),
    feed_entitlements: store.feedEntitlementStatuses,
    source_capabilities: capabilities,
    order_execution: false,
  });
});

app.get("/decision", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  res.json(store.compileTradeDecision(sym));
});

app.get("/instrument-freshness", (req, res) => {
  const instrument = String(req.query.instrument || "BANKNIFTY-SPOT").trim();
  res.json(store.getInstrumentFreshness(instrument));
});

app.get("/freshness/policies", (_req, res) => {
  res.json({
    assets: ASSET_FRESHNESS_POLICIES,
    timeframes: TIMEFRAME_FRESHNESS_POLICIES,
  });
});

app.get("/freshness/dependencies", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  res.json(store.getCrossFeedDependencies(sym));
});

app.post("/observations/validate", (req, res) => {
  const obs = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const report = validateMarketObservation(obs, store.instrumentMap);
  res.json(report);
});

app.get("/decisions", (_req, res) => {
  res.json({
    generated_at: new Date().toISOString(),
    BANKNIFTY: store.compileTradeDecision("BANKNIFTY"),
    NIFTY: store.compileTradeDecision("NIFTY"),
    OPTIONS: {
      BANKNIFTY: store.compileOptionsTradeDecision("BANKNIFTY"),
      NIFTY: store.compileOptionsTradeDecision("NIFTY"),
    },
    EQUITIES: store.compileEquityDecisions(),
  });
});

app.get("/adaptive-decision", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  res.json(store.getAdaptiveDecision(sym, tf));
});

app.get("/psychology", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const asset = req.query.asset ? parseAsset(req.query.asset) : undefined;
  const normalizedAsset = asset === "OPTIONS" ? undefined : asset;
  const customInstrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  res.json(store.getPsychologyIntelligence(sym, tf, normalizedAsset, customInstrument));
});

app.get("/psychology/validators", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const asset = req.query.asset ? parseAsset(req.query.asset) : undefined;
  const normalizedAsset = asset === "OPTIONS" ? undefined : asset;
  const customInstrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  const report = store.getPsychologyIntelligence(sym, tf, normalizedAsset, customInstrument);
  res.json({
    instrument: report.instrument,
    timeframe: report.timeframe,
    validators: report.validators,
    supervisor_audit: report.supervisor_audit,
    method_versions: db.loadPsychologyMethodVersions(),
  });
});

app.get("/psychology/compare", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const asset = req.query.asset ? parseAsset(req.query.asset) : undefined;
  const normalizedAsset = asset === "OPTIONS" ? undefined : asset;
  const customInstrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  res.json(store.getPsychologyComparison(sym, tf, normalizedAsset, customInstrument));
});

app.get("/psychology/history", (req, res) => {
  const instrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  const limitRaw = Number(req.query.limit || 50);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
  res.json({
    instrument: instrument ?? "ALL",
    observations: db.loadPsychologyObservations(instrument, limit),
    state_history: db.loadPsychologyStateHistory(instrument, limit),
    replay_results: db.loadPsychologyReplayResults(instrument, Math.min(30, limit)),
    method_versions: db.loadPsychologyMethodVersions(),
  });
});

app.get("/psychology/failure-attribution", (req, res) => {
  const signalId = String(req.query.signal_id || req.query.signalId || "SIG_CHECK").trim() || "SIG_CHECK";
  const sym = req.query.underlying ? parseUnderlying(req.query.underlying) : undefined;
  const tf = req.query.tf ? parseTimeframe(req.query.tf) : undefined;
  const pnlRaw = req.query.pnl_points != null ? Number(req.query.pnl_points) : null;
  res.json(
    store.runFailureAttribution({
      signalId,
      outcome: typeof req.query.outcome === "string" ? req.query.outcome : undefined,
      pnlPoints: pnlRaw !== null && Number.isFinite(pnlRaw) ? pnlRaw : null,
      underlying: sym,
      tf,
    })
  );
});

app.post("/psychology/failure-attribution", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const body = (req.body || {}) as Record<string, unknown>;
  const signalId = String(body.signal_id || body.signalId || "").trim();
  if (!signalId) {
    return res.status(400).json({ detail: "signal_id is required." });
  }
  const sym = body.underlying ? parseUnderlying(body.underlying) : undefined;
  const tf = body.tf ? parseTimeframe(body.tf) : undefined;
  const out = store.runFailureAttribution({
    signalId,
    outcome: typeof body.outcome === "string" ? body.outcome : undefined,
    pnlPoints: body.pnl_points != null && Number.isFinite(Number(body.pnl_points)) ? Number(body.pnl_points) : null,
    entrySlippagePoints:
      body.entry_slippage_points != null && Number.isFinite(Number(body.entry_slippage_points))
        ? Number(body.entry_slippage_points)
        : null,
    duplicateSignalDetected: Boolean(body.duplicate_signal_detected),
    scenarioPassed: typeof body.scenario_passed === "boolean" ? body.scenario_passed : undefined,
    underlying: sym,
    tf,
  });
  return res.json(out);
});

app.get("/thresholds/calibrate", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const rawCohort = String(req.query.cohort || "").toUpperCase();
  const cohort: CalibrationCohort | undefined =
    rawCohort === "INDEX" || rawCohort === "NIFTY_500_EQUITY" || rawCohort === "MCX_COMMODITY"
      ? (rawCohort as CalibrationCohort)
      : undefined;
  const instrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  res.json(store.getWalkForwardCalibration(sym, tf, cohort, instrument));
});

app.get("/analytics", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  const chartAsset = req.query.asset ? parseAsset(req.query.asset) : undefined;
  const customInstrument =
    typeof req.query.instrument === "string" && req.query.instrument.trim()
      ? req.query.instrument.trim()
      : undefined;
  const data = store.getIndexAnalytics(sym, tf, chartAsset, customInstrument);
  const cfg = loadConfig();
  const liveData = store.getLiveMarketData();
  const lastDepth = store.depthEvents[store.depthEvents.length - 1];
  const hasGreeks =
    Array.isArray(store.greeksSnapshot?.contracts) &&
    (store.greeksSnapshot.contracts as unknown[]).length > 0;
  const qualityGate = evaluateQualityGate({
    rows: store.rawEvents.slice(-250),
    lastQuoteIso: liveData.live_as_of ?? liveData.source_as_of ?? data.freshness?.history_as_of ?? null,
    lastDepthIso: lastDepth?.receive_time || lastDepth?.timestamp || null,
    hasGreeks,
    instrumentMap: store.instrumentMap,
    maxSkewSeconds: cfg.max_timestamp_skew_seconds,
    staleThresholdSeconds: 120,
  });
  res.json({
    ...data,
    stream: store.streamStatus,
    live_ticks: store.liveStatus?.ticks ?? null,
    market_state: marketState(new Date(), loadHolidays().holidays),
    quality_gate: qualityGate,
    decision: store.compileTradeDecision(sym),
    signal_analytics: store.getSignalAnalytics().analytics,
  });
});

app.get("/ticks", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const asset = parseAsset(req.query.asset);
  const customInstrument = req.query.instrument ? String(req.query.instrument).trim() : undefined;
  const limit = Math.max(20, Math.min(800, Number(req.query.limit) || 240));
  const data = store.getTickSeries(sym, asset, customInstrument, limit);
  res.json({
    underlying: sym,
    asset_class: asset,
    instrument: data.instrument,
    count: data.ticks.length,
    ticks: data.ticks,
  });
});

app.get("/candles", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const asset = parseAsset(req.query.asset);
  const tf = parseTimeframe(req.query.tf);
  const customInstrument = req.query.instrument ? String(req.query.instrument).trim() : undefined;
  const bars = store.getBarsForTimeframe(sym, asset, tf, customInstrument);
  res.json({
    underlying: sym,
    asset_class: asset,
    instrument: customInstrument || bars[0]?.instrument || `${sym}-${asset}`,
    timeframe: tf,
    count: bars.length,
    candles: bars.slice(-400),
  });
});

app.get("/engines", (_req, res) => {
  store.noteEngineExecution("E24", true, {
    instrument_id: "API_SERVER",
    asset_class: "SYSTEM",
    timeframe: "LIVE",
    dependency_status: "EXPRESS_ACTIVE",
  });
  return res.json(store.refreshStartupEngineReport() || buildEngineReport());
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

app.get("/config", (_req, res) => {
  res.json(loadConfig());
});

app.post("/config", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const updated = updateResearchConfig((req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>);
    store.invalidateEngineCaches(false);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : "Invalid research configuration." });
  }
});

app.get("/stocks", (req, res) => {
  const rawScope = String(req.query.scope || "starter").toLowerCase();
  const scope = rawScope === "all" || rawScope === "evaluated" ? rawScope : "starter";
  res.json(store.getConstituentStocksReport({ scope }));
});

app.post("/stocks/sync", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    return res.status(202).json(startStockSyncWorker());
  } catch (err) {
    if (err instanceof Error && err.name === "ValidationError") {
      return res.status(400).json({ detail: err.message });
    }
    return res.status(409).json({
      detail: err instanceof Error ? err.message : "Unable to start constituent stocks sync.",
    });
  }
});

app.get("/reconciliation", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  const tf = parseTimeframe(req.query.tf);
  res.json(store.getPriceReconciliation(sym, tf));
});

app.get("/ticks/telemetry", (_req, res) => {
  res.json({
    generated_at: new Date().toISOString(),
    counters: store.tickTelemetry,
    rejection_count: store.tickRejections.length,
    storage_policy: store.getStoragePolicy(),
    ws_lifecycle: wsLifecycleMachine.getSnapshot(),
    rest_lifecycle: restLifecycleMachine.getSnapshot(),
    gaps_count: store.ingestionGaps.length,
    recent_gaps: store.ingestionGaps.slice(0, 20),
    raw_packets_captured: store.rawPacketCaptures.length,
    recent_raw_packets: store.rawPacketCaptures.slice(0, 20),
    subscription_confirmations: store.subscriptionConfirmations.slice(0, 20),
  });
});

app.get("/ingestion/state", (_req, res) => {
  res.json({
    generated_at: new Date().toISOString(),
    counters: store.tickTelemetry,
    ws_lifecycle: wsLifecycleMachine.getSnapshot(),
    rest_lifecycle: restLifecycleMachine.getSnapshot(),
    gaps_count: store.ingestionGaps.length,
    recent_gaps: store.ingestionGaps.slice(0, 50),
    raw_packets_captured: store.rawPacketCaptures.length,
    recent_raw_packets: store.rawPacketCaptures.slice(0, 50),
    subscription_confirmations: store.subscriptionConfirmations.slice(0, 30),
  });
});

app.get("/ticks/rejections", (req, res) => {
  const limit = Math.max(10, Math.min(500, Number(req.query.limit) || 100));
  const recent = store.tickRejections.slice(-limit).reverse();
  res.json({
    count: recent.length,
    total_recorded: store.tickRejections.length,
    rejections: recent,
  });
});

app.get("/storage-policy", (_req, res) => {
  res.json(store.getStoragePolicy());
});

app.post("/storage-policy", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const patch = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    res.json(store.updateStoragePolicy(patch));
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : "Invalid storage policy." });
  }
});

app.get("/universe/nifty500", (req, res) => {
  const sectorFilter = String(req.query.sector || "").trim().toUpperCase();
  const search = String(req.query.search || "").trim().toUpperCase();
  const limit = Math.max(1, Math.min(600, Number(req.query.limit) || 500));
  const { report, snapshots } = store.getNifty500UniverseReport();
  const filtered = snapshots.filter((row) => {
    if (sectorFilter && row.sector.toUpperCase() !== sectorFilter) return false;
    if (
      search &&
      !row.nse_symbol.toUpperCase().includes(search) &&
      !row.company_name.toUpperCase().includes(search) &&
      !row.sector.toUpperCase().includes(search)
    ) {
      return false;
    }
    return true;
  });
  res.json({
    generated_at: report.generated_at,
    universe_version: report.universe_version,
    universe_source: report.source,
    weight_source: report.weight_source,
    weighted_breadth_label: report.weighted_breadth_label,
    weight_disclosure: report.weight_disclosure,
    validation: report.validation,
    configured_members: report.configured_members,
    total_members: report.total_members,
    active_members: report.active_members,
    filtered_count: filtered.length,
    sectors: report.sectors.map((s) => s.sector),
    members: filtered.slice(0, limit),
  });
});

app.get("/universe/nifty500/breadth", (_req, res) => {
  const { report } = store.getNifty500UniverseReport();
  res.json(report);
});

app.get("/universe/nifty500/coverage", (_req, res) => {
  const { report, snapshots } = store.getNifty500UniverseReport();
  const subscription = store.getSubscriptionCoverageReport();
  const missingTokens = snapshots
    .filter((s) => !s.exchange_token)
    .map((s) => ({ symbol: s.nse_symbol, sector: s.sector, reason: "UNRESOLVED_NSE_EQUITY_TOKEN" }));
  res.json({
    generated_at: report.generated_at,
    universe_version: report.universe_version,
    universe_source: report.source,
    weight_source: report.weight_source,
    configured_members: report.configured_members,
    total_members: report.total_members,
    active_members: report.active_members,
    mapped_tokens_count: report.resolved_tokens,
    missing_tokens_count: report.missing_tokens,
    live_fresh_count: report.live_fresh_count,
    historical_synced_count: report.historical_count,
    stale_count: report.stale_count,
    evaluated_count: report.evaluated_count,
    unknown_count: report.unknown_count,
    validation: report.validation,
    subscription,
    missing_tokens_sample: missingTokens.slice(0, 60),
    sectors_summary: report.sectors,
  });
});

app.post("/universe/nifty500/import", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  if (!Array.isArray(body.members) || !body.members.length) {
    return res.status(400).json({ detail: "Expected non-empty members array in NIFTY 500 import payload." });
  }
  const rawList = body.members.filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"));
  const { members, validation } = validateAndNormalizeNifty500Members(rawList, {
    version: typeof body.version === "string" ? body.version : undefined,
    source: typeof body.source === "string" ? body.source : undefined,
    source_timestamp: typeof body.source_timestamp === "string" ? body.source_timestamp : undefined,
    official_verified: body.official_verified === true,
  });
  if (!members.length) {
    return res.status(400).json({ detail: "No valid symbols found in NIFTY 500 import payload." });
  }
  const result = store.importNifty500Universe(members, {
    version: typeof body.version === "string" ? body.version : undefined,
    source: typeof body.source === "string" ? body.source : undefined,
    source_timestamp: typeof body.source_timestamp === "string" ? body.source_timestamp : undefined,
    official_verified: body.official_verified === true,
    weight_disclosure: typeof body.weight_disclosure === "string" ? body.weight_disclosure : undefined,
  });
  return res.json({ ok: true, ...result, validation });
});

app.get("/universe/nifty500/batch-status", (_req, res) => {
  res.json(store.getNifty500BatchStatus());
});

app.post("/universe/nifty500/evaluate-batch", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const batchSize =
      body.batch_size != null
        ? Number(body.batch_size)
        : req.query.batch_size != null
        ? Number(req.query.batch_size)
        : 25;
    const cursor = body.cursor != null ? Number(body.cursor) : undefined;
    const syncScenarios = body.sync_scenarios !== false;
    const reset = Boolean(body.reset);
    const result = store.runNifty500QueuedBatch({
      batchSize: Number.isFinite(batchSize) ? batchSize : 25,
      cursor: typeof cursor === "number" && Number.isFinite(cursor) ? cursor : undefined,
      syncScenarios,
      reset,
    });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "NIFTY 500 batch evaluation failed." });
  }
});

app.get("/commodities", (_req, res) => {
  res.json(store.getMcxMarketReport());
});

app.get("/commodities/coverage", (_req, res) => {
  const report = store.getMcxMarketReport();
  res.json({
    generated_at: report.generated_at,
    session_phase: report.session_phase,
    calendar_status: report.calendar_status,
    calendar_source: report.calendar_source,
    holiday_name: report.holiday_name,
    special_session_name: report.special_session_name,
    calendar_note: report.calendar_note,
    configured_contracts: report.total_contracts,
    resolved_tokens: report.resolved_tokens,
    active_contracts_count: report.active_contracts_count,
    expired_contracts_count: report.expired_contracts_count,
    unresolved_contracts_count: report.unresolved_contracts_count,
    live_fresh_count: report.live_fresh_count,
    historical_count: report.historical_count,
    unknown_count: report.unknown_count,
    categories: report.categories,
    contracts: store.mcxContracts,
    sessions: report.contracts.map((s) => ({
      instrument: s.instrument,
      symbol: s.base_commodity,
      category: s.category,
      session_phase: s.session_phase,
      calendar_status: s.calendar_status,
      contract_status: s.contract_status,
      is_expired: s.is_expired,
      is_tradable_contract: s.is_tradable_contract,
      session_hours: s.trading_session,
      data_status: s.feed_quality,
      price_source: s.quote_freshness,
      expiry: s.expiry,
      tick_size: s.tick_size,
      lot_size: s.lot_size,
      multiplier: s.contract_multiplier,
      unit: s.price_unit,
    })),
  });
});

app.get("/commodities/:symbol/analytics", (req, res) => {
  const detail = store.getMcxContractAnalytics(req.params.symbol);
  if (!detail) {
    return res.status(404).json({ detail: `MCX commodity contract ${req.params.symbol} not found.` });
  }
  return res.json(detail);
});

app.post("/commodities/sync", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    return res.status(202).json(startMcxSyncWorker());
  } catch (err) {
    if (err instanceof Error && err.name === "ValidationError") {
      return res.status(400).json({ detail: err.message });
    }
    return res.status(409).json({
      detail: err instanceof Error ? err.message : "Unable to start MCX commodities sync.",
    });
  }
});

app.get("/db/migrations", (_req, res) => {
  res.json({
    migrations: db.listSchemaMigrations(),
    integrity: db.integrityCheck(),
    counts: db.ping().counts || null,
  });
});

app.get("/db/ledgers", (_req, res) => {
  res.json(store.getAllPersistedLedgers());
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
  const activeSignals = signals.filter(
    (row) =>
      row.state !== "SL_HIT" &&
      row.state !== "INITIAL_SL_HIT" &&
      row.state !== "TRAILED_STOP_HIT" &&
      row.state !== "GAP_EXIT" &&
      row.state !== "TARGET_3_HIT" &&
      row.state !== "EXPIRED" &&
      !(row.exit_time && row.outcome !== "PENDING")
  );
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
  const opt = store.compileOptionsTradeDecision(sym);
  const plan = decision.trade_plan;
  const ad = decision.adaptive_decision;
  const adRegime = ad?.market_regime?.primary_regime || "UNKNOWN_REGIME";
  const adSig = ad?.primary_signal || null;
  const adConflict = ad?.conflicts?.[0]?.summary || null;
  const lines = [
    `📊 ${sym} BNF-AI ADAPTIVE STATUS SNAPSHOT`,
    `Verdict: ${decision.verdict_label} (${decision.confirmed_pillars}/${decision.total_pillars} pillars) | Status: ${ad?.overall_status || decision.scenario_context?.gate_adjustment || "NEUTRAL"}`,
    `Regime: ${adRegime}${adSig ? ` | Top Scenario: ${adSig.scenario_id} (${adSig.scenario_name})` : ""}`,
    `HTF Trend: ${decision.htf_trend} | Entry TF: ${decision.entry_timeframe}`,
    `Instrument: ${decision.instrument || `${sym}-SPOT`}`,
  ];
  if (adConflict) {
    lines.push(`⚠️ Competing Conflict: ${adConflict}`);
  }
  if (plan.entry != null && plan.stop_loss != null && plan.target_1 != null) {
    lines.push(
      `Chart Reference Price: ₹${plan.entry.toFixed(2)} (research ref, not an execution fill)`,
      `SL: ₹${plan.stop_loss.toFixed(2)} (Risk ${plan.risk_points} pts)`,
      `T1 (1:1.5): ₹${plan.target_1.toFixed(2)}`,
      `T2 (1:2.0): ₹${plan.target_2?.toFixed(2) ?? "--"}`,
      `T3 (1:2.5): ₹${plan.target_3?.toFixed(2) ?? "--"}`,
      `R:R: 1:${plan.reward_ratio ?? "--"}`
    );
  }
  if (opt.instrument && opt.entry != null && opt.stop_loss != null && opt.target_1 != null) {
    lines.push(
      `Options (${opt.verdict}): ${opt.instrument} · Ref ₹${opt.entry.toFixed(2)} · SL ₹${opt.stop_loss.toFixed(2)} · T1 ₹${opt.target_1.toFixed(2)}`
    );
  }
  lines.push(`Note: ${decision.rationale}`, `⚠️ Read-only research terminal; zero broker order placed.`);
  const delivery = await sendTelegramAlert(lines.join("\n"), "MANUAL", {
    alert_category: "RESEARCH_EVENT",
    validation: {
      alert_category: "RESEARCH_EVENT",
      verdict: decision.verdict,
      direction: decision.trade_plan.direction ?? null,
      asset_class: decision.instrument?.includes("-FUT") ? "FUTURES" : "SPOT",
      instrument: decision.instrument || `${sym}-SPOT`,
      require_sizing: false,
      rationale: decision.rationale,
      scenario_id: adSig?.scenario_id ?? null,
      scenario_name: adSig?.scenario_name ?? null,
      primary_score: adSig?.evidence_score ?? null,
      competing_scenarios: (ad?.ranked_scenarios || [])
        .filter((r) => r.scenario_id !== adSig?.scenario_id)
        .slice(0, 3)
        .map((r) => ({ scenario_id: r.scenario_id, score: r.evidence_score, status: r.status, direction: r.direction })),
    },
  });
  if (delivery.status === "BLOCKED_VALIDATOR") {
    return res.status(422).json({
      detail: delivery.error || "Pre-send Telegram validator blocked summary.",
      blocked_reasons: delivery.blocked_reasons || [],
    });
  }
  if (delivery.status === "PAUSED") {
    return res.status(409).json({ detail: delivery.error || "Telegram alerts are paused by operator." });
  }
  if (delivery.status !== "SENT") {
    return res.status(502).json({ detail: delivery.error || "Telegram delivery failed." });
  }
  return res.json({ status: "SENT", underlying: sym });
});

app.post("/alerts/send-health", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  if (!store.telegramConfigured()) {
    return res.status(409).json({ detail: "Save Telegram Bot Token & Chat ID in Settings first." });
  }
  const dbHealth = db.ping();
  const integrity = db.integrityCheck();
  const ticks = store.tickTelemetry;
  const sub = store.getSubscriptionCoverageReport();
  const msg = [
    `🛠️ BNF-AI SYSTEM HEALTH REPORT`,
    `DB Integrity: ${integrity.ok ? "OK" : "DEGRADED"} | Stream: ${store.streamStatus.state} (${store.streamStatus.method || "NONE"})`,
    `Ticks: Received ${ticks.received_packets} | Valid ${ticks.valid_price_ticks} | Accepted ${ticks.accepted_ticks} | Rejected ${ticks.rejected_ticks} | Persisted Raw ${ticks.persisted_raw_ticks}`,
    `Subscriptions: ${sub.total_subscribed_tokens} active | Tier1 ${sub.tier1_core_subscribed} | Tier2 ${sub.tier2_priority_subscribed} | Tier3 ${sub.tier3_universe_subscribed}`,
    `Database Rows: Raw ${dbHealth.counts?.raw_events ?? 0} | Scenarios ${dbHealth.counts?.scenario_cases ?? 0}`,
  ].join("\n");
  const delivery = await sendTelegramAlert(msg, "MANUAL", {
    alert_category: "SYSTEM_HEALTH",
    validation: {
      alert_category: "SYSTEM_HEALTH",
      instrument: "SYSTEM_HEALTH",
      rationale: "System telemetry and stream health digest.",
    },
  });
  if (delivery.status === "BLOCKED_VALIDATOR") {
    return res.status(422).json({
      detail: delivery.error || "Pre-send validator blocked system health alert.",
      blocked_reasons: delivery.blocked_reasons || [],
    });
  }
  if (delivery.status === "PAUSED") {
    return res.status(409).json({ detail: delivery.error || "Telegram alerts are paused by operator." });
  }
  if (delivery.status !== "SENT") {
    return res.status(502).json({ detail: delivery.error || "Telegram delivery failed." });
  }
  return res.json({ status: "SENT", alert_category: "SYSTEM_HEALTH" });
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

app.get("/instruments/versions", (req, res) => {
  const limitRaw = Number(req.query.limit ?? 50);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
  res.json({
    active_master_version: store.activeMasterVersion,
    active_source_provenance: store.activeMasterProvenance,
    registered_count: Object.keys(store.instrumentMap).length,
    versions: store.getInstrumentMasterVersions(limit),
  });
});

app.get("/instruments/resolve-historical", (req, res) => {
  const instrument = typeof req.query.instrument === "string" ? req.query.instrument : undefined;
  const token = typeof req.query.token === "string" ? req.query.token : undefined;
  const exchange = typeof req.query.exchange === "string" ? req.query.exchange : undefined;
  const asOfTimestamp = typeof req.query.as_of === "string" ? req.query.as_of : undefined;
  const masterVersion = typeof req.query.master_version === "string" ? req.query.master_version : undefined;
  const identity = store.resolveHistoricalInstrumentIdentity({
    instrument,
    token,
    exchange,
    asOfTimestamp,
    masterVersion,
  });
  res.json({
    found: Boolean(identity),
    identity,
  });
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

app.post("/scenarios/run-batch", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const result = store.runComprehensiveScenarioSuite(true);
    return res.json({ ok: true, ...result });
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Scenario batch verification failed." });
  }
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

app.get("/scenarios/fixtures", (req, res) => {
  const includeBars = req.query.include_bars === "1" || req.query.include_bars === "true";
  const fixtures = buildScenarioFixtures();
  res.json({
    source: "SYNTHETIC",
    note: "Synthetic test fixtures only; never presented as live market data.",
    count: fixtures.length,
    fixtures: fixtures.map((f) => ({
      fixture_id: f.fixture_id,
      family: f.family,
      scenario_id: f.scenario_id,
      source: f.source,
      bars_count: f.bars.length,
      bars: includeBars ? f.bars : undefined,
      description: f.description,
    })),
  });
});

app.get("/external-feeds", (_req, res) => {
  res.json(store.getExternalFeedsStatus());
});

app.get("/external-feeds/providers", (_req, res) => {
  const snap = store.getExternalFeedsStatus();
  res.json({
    checked_at: snap.checked_at,
    angel_one_gift_nifty_capability: snap.angel_one_gift_nifty_capability,
    providers: snap.provider_registry || [],
    health: snap.provider_health || null,
    gift_nifty: snap.gift_nifty,
  });
});

app.post("/external-feeds/upstox/refresh", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const token = String(req.body?.access_token || process.env.UPSTOX_ACCESS_TOKEN || "").trim();
  const result = await fetchUpstoxGiftNiftyQuote({ accessToken: token });
  if (!result.ok || !result.quote) {
    return res.status(400).json({ ok: false, health: result.health, error: result.health.error });
  }
  const snap = store.ingestExternalFeeds({
    gift_nifty: {
      ltp: result.quote.ltp,
      prev_close: result.quote.prev_close,
      change_pct: result.quote.change_pct,
      updated_at: result.quote.updated_at,
      source: result.quote.source,
    },
  });
  return res.json({ ok: true, health: result.health, external_feeds: snap });
});

app.post("/external-feeds/ingest", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  res.json(store.ingestExternalFeeds(req.body));
});

app.post("/external-feeds/clear", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  res.json(store.clearExternalFeeds());
});

app.get("/calendar/mcx/status", (_req, res) => {
  res.json(mcxCalendarManager.getStatusReport());
});

app.post("/calendar/mcx/refresh", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const rawYear = Number(req.body?.year ?? req.query.year ?? 2026);
  const year = Number.isInteger(rawYear) && rawYear >= 2025 && rawYear <= 2035 ? rawYear : 2026;
  const out = await mcxCalendarManager.refreshFromOfficialSource({ year });
  if (out.activated) {
    store.invalidateEngineCaches(false);
  }
  return res.json({
    ...out,
    calendar_status: mcxCalendarManager.getStatusReport(),
  });
});

app.get("/config/health", (_req, res) => {
  res.json(store.getConfigHealth());
});

app.get("/setup/status", (_req, res) => {
  res.json({
    ...setupWizard.getStatusReport(),
    llm_providers: Object.values(LLM_PROVIDER_REGISTRY),
  });
});

app.post("/setup/angel-one", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const result = setupWizard.saveAngelOneConfig(req.body || {});
  if (!result.ok) {
    return res.status(400).json(result);
  }
  store.saveCredentials({
    ANGEL_API_KEY: process.env.ANGEL_API_KEY || "",
    ANGEL_CLIENT_CODE: process.env.ANGEL_CLIENT_CODE || "",
    ANGEL_PIN: process.env.ANGEL_PIN || "",
    ANGEL_TOTP_SECRET: process.env.ANGEL_TOTP_SECRET || "",
  });
  logEvent("AUDIT", "SETUP_WIZARD", "Saved encrypted Angel One credentials (secrets masked)");
  return res.json(result);
});

app.post("/setup/telegram", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const result = setupWizard.saveTelegramConfig(req.body || {});
  if (!result.ok) {
    return res.status(400).json(result);
  }
  store.saveCredentials({
    BNF_TELEGRAM_BOT_TOKEN: process.env.BNF_TELEGRAM_BOT_TOKEN || "",
    BNF_TELEGRAM_CHAT_ID: process.env.BNF_TELEGRAM_CHAT_ID || "",
  });
  logEvent("AUDIT", "SETUP_WIZARD", result.configured ? "Saved encrypted Telegram alert credentials" : "Cleared Telegram alert credentials");
  return res.json(result);
});

app.post("/setup/llm", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const result = setupWizard.saveLlmConfig(req.body || {});
  if (!result.ok) {
    return res.status(400).json(result);
  }
  logEvent("AUDIT", "SETUP_WIZARD", `Updated optional LLM provider config: ${result.settings?.provider || "NONE"}`);
  return res.json(result);
});

app.post("/setup/test/:service", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const svc = String(req.params.service || "").toLowerCase();
  if (svc === "angel_one") {
    const out = await setupWizard.testAngelOneConnection({
      loginCheckFn: req.body?.live_login === true
        ? async () => {
            try {
              const s = await ensureSession(true);
              return { ok: s.validated, message: `Angel One live SmartAPI login verified (${s.source}).`, details: s };
            } catch (err) {
              return { ok: false, message: err instanceof Error ? err.message : "Angel One login failed." };
            }
          }
        : undefined,
    });
    return res.status(out.ok ? 200 : 400).json(out);
  }
  if (svc === "telegram") {
    const out = await setupWizard.testTelegramConnection();
    return res.status(out.ok ? 200 : 400).json(out);
  }
  if (svc === "llm") {
    const out = await setupWizard.testLlmConnection();
    return res.status(out.ok ? 200 : 400).json(out);
  }
  return res.status(400).json({ detail: "Unsupported service. Expected angel_one | telegram | llm." });
});

app.post("/llm/discover", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const provider = body.provider !== undefined ? normalizeLlmProviderId(body.provider) : undefined;
  const disc = await llmRouter.discoverModels({
    provider,
    api_key: typeof body.api_key === "string" ? body.api_key : undefined,
    base_url: typeof body.base_url === "string" ? body.base_url : undefined,
    selected_model: typeof body.model === "string" ? body.model : undefined,
  });
  return res.json(disc);
});

app.post("/scenarios/provisional/review", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const candidateId = typeof req.body?.candidate_id === "string" ? req.body.candidate_id.trim() : "";
  const statusRaw = String(req.body?.review_status || "").toUpperCase();
  const validStatuses: ProvisionalReviewStatus[] = ["PROVISIONAL", "REVIEWED_APPROVED", "REJECTED_NOISE"];
  if (!candidateId || !validStatuses.includes(statusRaw as ProvisionalReviewStatus)) {
    return res.status(400).json({ detail: "candidate_id and valid review_status (PROVISIONAL | REVIEWED_APPROVED | REJECTED_NOISE) are required." });
  }
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 240) : undefined;
  const updated = store.reviewProvisionalDiscovery(candidateId, statusRaw as ProvisionalReviewStatus, note);
  if (!updated) {
    return res.status(404).json({ detail: `Provisional pattern ${candidateId} not found.` });
  }
  return res.json(updated);
});

app.get("/strategy/runs", (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
  res.json({ runs: store.listSavedBacktestRuns(limit) });
});

app.post("/strategy/run", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const sym = parseUnderlying(body.underlying ?? req.query.underlying);
    const rawStratAsset = String(body.asset_class ?? req.query.asset_class ?? "FUTURES").toUpperCase();
    const assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" =
      rawStratAsset === "SPOT" ||
      rawStratAsset === "OPTIONS" ||
      rawStratAsset === "EQUITY" ||
      rawStratAsset === "COMMODITY"
        ? (rawStratAsset as "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY")
        : "FUTURES";
    const tf = parseTimeframe(body.timeframe ?? req.query.timeframe ?? "5m");
    const variant = parseVariant(body.variant ?? req.query.variant);
    const instrument = typeof body.instrument === "string" && body.instrument.trim() ? body.instrument.trim() : undefined;
    const numOrUndef = (v: unknown) => {
      if (v === undefined || v === null || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const run = store.runStrategyAndSave({
      underlying: sym,
      asset_class: assetClass,
      instrument,
      timeframe: tf,
      variant,
      spread_points: numOrUndef(body.spread_points),
      fee_points_roundtrip: numOrUndef(body.fee_points_roundtrip),
      slippage_points: numOrUndef(body.slippage_points),
      horizon_bars: numOrUndef(body.horizon_bars),
      include_variant_comparison: Boolean(body.include_variant_comparison),
      save: body.save !== false,
    });
    res.json(run);
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : "Strategy simulation failed." });
  }
});

app.post("/strategy/run-suite", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    res.json(store.runFullStrategySuiteAndSave());
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : "Strategy suite run failed." });
  }
});

app.get("/library/conditions", (req, res) => {
  const includeBars = req.query.include_bars === "1" || req.query.include_bars === "true";
  res.json({
    source: "SYNTHETIC_BENCHMARK",
    conditions: store.listMarketConditions(includeBars),
  });
});

app.get("/library/conditions/:id", (req, res) => {
  const cond = store.getMarketConditionDetail(req.params.id);
  if (!cond) {
    return res.status(404).json({ detail: "Market condition benchmark not found." });
  }
  return res.json(cond);
});

app.post("/library/seed", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const force = Boolean(req.body?.force);
    res.json(store.seedInbuiltMarketConditions(force));
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : "Failed to seed market condition library." });
  }
});

app.get("/system/resources", (_req, res) => {
  res.json(store.getSystemResources());
});

app.get("/system/services", (_req, res) => {
  const dbHealth = db.ping();
  const integrity = db.integrityCheck();
  const engines = buildEngineReport();
  const alertRecords = db.loadAlertLedger(50);
  const sup = store.getSupervisorStatus("BANKNIFTY");
  const histCandles = store.historyPayload?.candles?.length ?? 0;
  const firstTimestamp = store.liveLatest[0]?.timestamp;
  const qualityGate = evaluateQualityGate({
    rows: store.liveLatest as unknown as RawRow[],
    lastQuoteIso: typeof firstTimestamp === "string" ? firstTimestamp : null,
    lastDepthIso: store.depthEvents[0]?.timestamp ?? null,
    hasGreeks: Array.isArray(store.greeksSnapshot?.contracts) && (store.greeksSnapshot.contracts as unknown[]).length > 0,
  });

  res.json(
    setupWizard.evaluateServiceHealthMatrix({
      sqliteConnected: dbHealth.connected,
      sqliteIntegrityOk: integrity.ok,
      sqliteError: dbHealth.last_error,
      serverListening: true,
      angelSessionActive: store.hasActiveSession(),
      instrumentMasterCount: Object.keys(store.instrumentMap || {}).length,
      wsState: wsLifecycleMachine.getState(),
      historyAvailable: histCandles > 0 || db.listAvailableHistorySeries().length > 0,
      historyBarCount: histCandles,
      qualityGateReady: qualityGate.overall_state === "HEALTHY" && store.streamRunning,
      engineHealthyCount: engines.counts?.PASS ?? 0,
      engineTotalCount: ALL_ENGINE_CONTRACTS.length,
      paperReady: histCandles >= 30 || db.listAvailableHistorySeries().length > 0,
      telegramPaused: store.alertsPaused,
      telegramFailedCount: alertRecords.filter((a) => String(a.state || "").toUpperCase() === "FAILED").length,
      supervisorAgentsHealthy: sup.agents.filter((a) => a.status === "HEALTHY").length,
      supervisorAgentsTotal: sup.agent_count,
    })
  );
});

app.get("/system/capabilities", (_req, res) => {
  const dbHealth = db.ping();
  res.json({
    source_capabilities: buildSourceCapabilityRegister({
      hasSpot: store.getBarsForTimeframe("BANKNIFTY", "SPOT", "5m").length > 0,
      hasFutures: store.getBarsForTimeframe("BANKNIFTY", "FUTURES", "5m").length > 0,
      hasEquity: store.nifty500Members.length > 0,
      hasCommodity: store.mcxContracts.length > 0,
      hasGreeks:
        Array.isArray(store.greeksSnapshot?.contracts) &&
        (store.greeksSnapshot.contracts as unknown[]).length > 0,
      hasDepth: store.depthEvents.length > 0,
      hasVix: store.liveLatest.some((q) => String(q.instrument || "") === "INDIA-VIX"),
    }),
    engine_contracts_count: ALL_ENGINE_CONTRACTS.length,
    engine_contracts: ALL_ENGINE_CONTRACTS.map((c) => ({
      id: c.id,
      engine: c.engine,
      category: c.category,
      priority: c.implementation_priority,
      evidence_class: c.evidence_class,
    })),
    db_errors: {
      write_error_count: dbHealth.write_error_count ?? 0,
      last_error: dbHealth.last_error ?? null,
      last_error_at: dbHealth.last_error_at ?? null,
    },
    bounded_limits: {
      raw_events_memory_cap: 5000,
      research_events_memory_cap: 5000,
      depth_events_memory_cap: 1000,
      tick_rejections_cap: 2000,
      alert_ledger_db_cap: 2000,
    },
  });
});

app.get("/system/logs", (_req, res) => {
  res.json({ logs: getRecentLogs(100) });
});

app.post("/system/compact", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const result = db.compact();
    store.invalidateEngineCaches(true);
    db.appendAuditLog({
      engine_id: "E26_STORAGE",
      action: "COMPACT_SQLITE",
      code_version: CODE_VERSION,
      config_version: loadConfig().version,
      detail: JSON.stringify(result),
    });
    logEvent("AUDIT", "E26_COMPACT", "Compacted SQLite database (WAL checkpoint + VACUUM)", result);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Compaction failed." });
  }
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
  const dataRoot = path.resolve(ROOT, "data");
  const resolved = path.resolve(backupPath);
  if (!resolved.startsWith(dataRoot + path.sep)) {
    return res.status(403).json({ detail: "Restore path must reside inside data/ directory." });
  }
  try {
    const result = db.restoreBackup(resolved, dataRoot);
    store.invalidateEngineCaches(true);
    logEvent("AUDIT", "E26_RESTORE", "Restored SQLite database from backup", {
      restored_from: result.restored_from,
      preserved_copy: result.preserved_copy,
    });
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ detail: err instanceof Error ? err.message : "Restore failed." });
  }
});

// Phase 5 — SQLite Storage, Retention & Recovery Endpoints
app.get("/storage/stats", (_req, res) => {
  res.json(db.getStorageStats());
});

app.post("/storage/retention", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const rawDays = Number(req.body?.raw_events_max_age_days ?? 14);
    const auditLimit = Number(req.body?.audit_logs_max_rows ?? 5000);
    const result = db.applyRetentionPolicy({
      rawEventsMaxAgeDays: Number.isFinite(rawDays) && rawDays >= 1 ? rawDays : 14,
      auditLogsMaxRows: Number.isFinite(auditLimit) && auditLimit >= 100 ? auditLimit : 5000,
    });
    return res.json({ status: "RETENTION_APPLIED", ...result });
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Retention failed." });
  }
});

app.post("/storage/recover", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const result = db.recoverFromCorruption();
    store.invalidateEngineCaches(true);
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Recovery failed." });
  }
});

// Phase 19 — Portfolio Candidate Selection Endpoint
app.get("/candidates/selection", (req, res) => {
  const tf = parseTimeframe(req.query.tf);
  const maxPositions = Math.max(1, Math.min(20, Number(req.query.max_positions ?? 3) || 3));
  const maxSector = Math.max(1, Math.min(10, Number(req.query.max_sector ?? 2) || 2));
  res.json(store.getCandidateSelectionReport(tf, maxPositions, maxSector));
});

// Phase 20 — Signal & Decision Ledger Inspection & Lifecycle Transition
app.get("/signals/ledger", (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.query.limit ?? 100) || 100));
  res.json({
    signals: db.loadSignalLedger(limit),
    decisions: db.loadDecisionLedger(Math.min(100, limit)),
    evidence: db.loadEvidenceLedger(Math.min(150, limit)),
    paper_ledger: db.loadPaperLedger(Math.min(100, limit)),
  });
});

app.post("/signals/ledger/:id/transition", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const stage = String(req.body?.stage || "").toUpperCase() as SignalLifecycleStage;
  if (!stage) {
    return res.status(400).json({ detail: "Target lifecycle stage is required." });
  }
  const out = store.transitionSignalLifecycle(req.params.id, stage);
  if (!out.ok) {
    return res.status(400).json(out);
  }
  return res.json(out);
});

// Phase 25 — Central AI Supervisor (17 Agents, Self-Heal & Human-Gated Proposals)
app.get("/supervisor/status", (req, res) => {
  const sym = parseUnderlying(req.query.underlying);
  res.json(store.getSupervisorStatus(sym));
});

app.post("/supervisor/diagnose", async (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  try {
    const sym = parseUnderlying(req.body?.underlying ?? req.query.underlying);
    const report = await store.diagnoseSupervisor(sym);
    return res.json(report);
  } catch (err) {
    return res.status(500).json({ detail: err instanceof Error ? err.message : "Supervisor diagnose failed." });
  }
});

app.post("/supervisor/self-heal", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const action = String(req.body?.action || "ALL").toUpperCase();
  const validAction =
    action === "REBUILD_DERIVED_CACHE" ||
    action === "RUN_RETENTION_POLICY" ||
    action === "VERIFY_BACKUP_INTEGRITY" ||
    action === "SAFE_RETRY_ALERTS" ||
    action === "SAFE_RECONNECT_STREAM"
      ? action
      : "ALL";
  const result = store.selfHealSupervisor(validAction, () => {
    if (!store.credentialsConfigured()) {
      return { triggered: false, status: "SKIPPED_NOT_CONFIGURED" };
    }
    if (store.userStopped) {
      return { triggered: false, status: "SKIPPED_USER_STOPPED" };
    }
    if (store.streamRunning || store.connectionWorkerInFlight) {
      return { triggered: false, status: "ALREADY_ACTIVE_OR_CONNECTING" };
    }
    try {
      startConnectionWorker(store.credentials, null, 10, false);
      return { triggered: true, status: "RECONNECT_TRIGGERED" };
    } catch (err) {
      return {
        triggered: false,
        status: err instanceof Error ? err.message : "RECONNECT_SKIPPED",
      };
    }
  });
  return res.json(result);
});

app.post("/supervisor/proposals/:id/sandbox-test", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const sym = parseUnderlying(req.body?.underlying ?? req.query.underlying);
  const updated = store.verifySupervisorProposalSandbox(req.params.id, sym);
  if (!updated) {
    return res.status(404).json({ detail: "Supervisor proposal not found." });
  }
  return res.json(updated);
});

app.post("/supervisor/proposals/:id/approve", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const reviewer = typeof req.body?.reviewer === "string" && req.body.reviewer.trim() ? req.body.reviewer.trim() : "HUMAN_OPERATOR";
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : undefined;
  const updated = store.approveSupervisorProposal(req.params.id, reviewer, note);
  if (!updated) {
    return res.status(404).json({ detail: "Supervisor proposal not found." });
  }
  return res.json(updated);
});

app.post("/supervisor/proposals/:id/reject", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const reviewer = typeof req.body?.reviewer === "string" && req.body.reviewer.trim() ? req.body.reviewer.trim() : "HUMAN_OPERATOR";
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : undefined;
  const updated = store.rejectSupervisorProposal(req.params.id, reviewer, note);
  if (!updated) {
    return res.status(404).json({ detail: "Supervisor proposal not found." });
  }
  return res.json(updated);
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
  res.json({
    ...store.streamStatus,
    ws_lifecycle_state: wsLifecycleMachine.getState(),
    ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
  });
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
    ws_lifecycle_state: wsLifecycleMachine.getState(),
    ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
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

app.get("/history/catalog", (_req, res) => {
  res.json({
    series: db.listAvailableHistorySeries(),
    instruments: Object.values(store.instrumentMap),
  });
});

app.post("/history/sync", (req, res) => {
  if (!requireDashboardRequest(req, res)) return;
  const rawScope = String(req.body?.scope ?? req.query.scope ?? "ALL").toUpperCase();
  const validScopes: HistorySyncScope[] = ["ALL", "SPOT", "FUTURES", "OPTIONS", "STOCKS", "MCX"];
  const scope: HistorySyncScope = validScopes.includes(rawScope as HistorySyncScope)
    ? (rawScope as HistorySyncScope)
    : "ALL";
  try {
    return res.status(202).json(startHistorySyncWorker(scope));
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

function resolveBindHost(): string {
  const bnfHost = String(process.env.BNF_HOST || "").trim();
  if (bnfHost && (net.isIP(bnfHost) !== 0 || bnfHost.toLowerCase() === "localhost")) {
    return bnfHost;
  }
  if (process.env.BNF_LOOPBACK_ONLY === "1") {
    return "127.0.0.1";
  }
  const envHost = String(process.env.HOST || "").trim();
  if (envHost && (net.isIP(envHost) !== 0 || envHost.toLowerCase() === "localhost")) {
    return envHost;
  }
  return "0.0.0.0";
}

function parseValidPort(raw: string | undefined): number | null {
  const trimmed = String(raw || "").trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) return null;
  return parsed;
}

function resolveListenPort(): number {
  const bnfPort = parseValidPort(process.env.BNF_PORT);
  if (bnfPort !== null) return bnfPort;
  const envPortRaw = String(process.env.PORT || "").trim();
  if (envPortRaw === "8080") return 3000;
  const envPort = parseValidPort(envPortRaw);
  if (envPort !== null) return envPort;
  return 3000;
}

const PORT = resolveListenPort();
const HOST = resolveBindHost();
const server = app.listen(PORT, HOST, () => {
  const nowIso = new Date().toISOString();
  store.recordLifecycleTransition(
    "FEED",
    "SMARTAPI_WS",
    null,
    "STARTING",
    "BNF Market Terminal HTTP server listening (read-only)",
    nowIso
  );
  logEvent("INFO", "SERVER", `BNF Market Terminal listening on http://${HOST}:${PORT}`, {
    blueprint_engines: "E00-E36",
    host: HOST,
    loopback_only: HOST === "127.0.0.1",
    order_execution: false,
  });
  console.log(`BNF Market Terminal listening on http://${HOST}:${PORT}`);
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

server.on("error", (err) => {
  logEvent("ERROR", "SERVER", `HTTP server error on ${HOST}:${PORT}: ${err instanceof Error ? err.message : String(err)}`);
  console.error(`HTTP server error on ${HOST}:${PORT}:`, err);
});

let shuttingDown = false;
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logEvent("INFO", "SERVER", `Received ${signal}; flushing buffers and closing SQLite`);
  try {
    store.flushLiveCandlesToDb();
  } catch {
    // ignore
  }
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
