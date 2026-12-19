import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appPaths, ensureAppDirectories } from "./app_paths.js";
import { ensureAndMigrateConfig, getConfigHealthReport } from "./config_manager.js";
import { db, type ResearchDatabase } from "./db.js";
import { secretsStore, type SecretKeyName } from "./secrets_store.js";
import {
  ALL_ENGINE_CONTRACTS,
  assessBarCompleteness,
  buildCandleAttributions,
  buildCapabilityMatrix,
  buildTransitionId,
  CODE_VERSION,
  computeConstituentBreadth,
  computeDevelopingPocSeries,
  computeGapClassification,
  computeMarketImpactRecords,
  computeTrueRangeAtr,
  detectOverlappingOpposingZones,
  emitBarRevisionEvent,
  evaluateBehaviourHypotheses,
  evaluateDepthResiliency,
  evaluateFourFamilies,
  evaluateLiquidityLevels,
  evaluateOrderFlowExtras,
  evaluateQualityGate,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  ingestWithQuarantine,
  runDeterministicReplayCheck,
  runReplayVersionComparison,
  splitSeparatedZones,
} from "./engines_core.js";
import { getRecentLogs, logEvent } from "./logger.js";
import { runChronologicalPaperSimulation } from "./paper_sim.js";
import {
  assertProvisionalCannotAutoPromote,
  attributeCaseOutcome,
  buildDefaultInbuiltConditionPack,
  buildEventRelationships,
  computeProbabilityCalibrations,
  detectRegimeTransitions,
  discoverProvisionalPatterns,
  evaluateVisualObservationReconciliations,
  matchScenariosAndCompete,
  runComprehensiveScenarioMatrix,
  runNoLookaheadAudit,
  SCENARIO_CATALOGUE,
  validateProvisionalPattern,
  type ScenarioMatrixBatchResult,
} from "./scenario_engine.js";
import {
  buildExternalFeedsSnapshot,
  createEmptyExternalPayload,
  sanitizeExternalIngestPayload,
  type ExternalFeedsIngestPayload,
  type ExternalFeedsSnapshot,
} from "./external_feeds.js";
import {
  ASSET_FRESHNESS_POLICIES,
  assessScopedDataContract,
  computeObservationLatency,
  detectDuplicateInstrumentIdentities,
  evaluateCrossFeedDependencies,
  evaluateSessionAwareFreshness,
  normalizeInstrumentIdentity,
  safeFiniteNumber,
  TIMEFRAME_FRESHNESS_POLICIES,
  validateInstrumentIdentityRecord,
  validateMarketObservation,
} from "./data_contract.js";
import { detectAdaptiveMarketRegime } from "./regime_engine.js";
import { runAdaptiveDecisionEngine } from "./decision_engine.js";
import { runWalkForwardThresholdCalibration } from "./threshold_profiles.js";
import {
  compareBaselineVsPsychologyReplay,
  runAdaptiveHistoricalReplay,
} from "./replay_harness.js";
import { PSYCHOLOGY_METHOD_VERSIONS } from "./psychology_engines.js";
import {
  attributeSetupFailure,
  evaluatePsychologyLayer,
} from "./psychology_governance.js";
import {
  buildDailyVsIntradayContext,
  reconcileUnderlyingPrices,
} from "./reconciliation.js";
import {
  buildNifty500CoverageAndBreadth,
  loadConfiguredNifty500Universe,
  validateAndNormalizeNifty500Members,
} from "./universe_master.js";
import {
  analyzeMcxContract,
  buildMcxMarketReport,
  loadConfiguredMcxContracts,
} from "./mcx_commodities.js";
import {
  buildSignalDuplicateIdentity,
  isValidSignalLifecycleTransition,
  runCandidateSelectionLayer,
  validateAssetResearchPath,
  type CandidateEvaluationEntry,
} from "./candidate_selection.js";
import { centralSupervisor } from "./supervisor.js";
import type {
  AdaptiveDecisionReport,
  BarRevisionEvent,
  CalibrationCohort,
  CandidateSelectionReport,
  CommoditySessionMetadataRecord,
  CompiledDecision,
  ConstituentBreadthSummary,
  ConstituentStockSnapshot,
  CredentialsMap,
  CrossAssetSyncAuditRecord,
  DailyVsIntradayContext,
  DecisionPillar,
  DepthSnapshot,
  EngineAssetCoverageSummary,
  EngineCategory,
  EngineEntry,
  EngineExecutionLedgerRecord,
  EngineExecutionState,
  EngineReport,
  EngineStatus,
  FeedEntitlementRecord,
  IngestionGapRecord,
  InstrumentDuplicateFinding,
  InstrumentFreshnessReport,
  InstrumentIdentity,
  InstrumentMasterVersionRecord,
  InstrumentMeta,
  LifecycleTransitionRecord,
  MarketConditionSeed,
  MarketSeries,
  McxContractMeta,
  McxMarketReport,
  MultiTimeframeRow,
  Nifty500BatchRunSummary,
  Nifty500MemberRecord,
  Nifty500MembershipHistoryRecord,
  Nifty500UniverseBreadthReport,
  Nifty500UniverseValidation,
  OptionExpiryStatus,
  OptionLiquidityStatus,
  OptionProvenanceTag,
  OptionsChainValidationSummary,
  OptionsRiskSummary,
  OptionSpreadQuality,
  PerInstrumentFreshnessState,
  BaselineVsPsychologyComparison,
  CrossFeedDependencyReport,
  FailureAttributionReport,
  ProvisionalDiscoveryCandidate,
  ProvisionalReviewStatus,
  PsychologyEmpiricalMetrics,
  PsychologyIntelligenceReport,
  QuarantinedRecord,
  RawPacketCaptureRecord,
  RawRow,
  RegimeTransitionRecord,
  ResearchConfig,
  ResearchEvent,
  ResearchExecutionVariant,
  RiskSettings,
  SavedBacktestRun,
  SectorIndexWeightRecord,
  SessionAwareFreshnessResult,
  SharedRiskSizingResult,
  SharedRiskSizingStatus,
  SignalAnalytics,
  SignalEligibilityStatus,
  SignalLifecycleStage,
  SubscriptionConfirmationRecord,
  SupervisorProposalRecord,
  SupervisorStatusReport,
  SignalRecord,
  SignalStopTransition,
  StoragePolicyConfig,
  SubscriptionCoverageSummary,
  TelegramRegressionRecord,
  TickRejectionRecord,
  TickTelemetryCounters,
  TimeframeKey,
  TokenGroup,
  UnderlyingPriceReconciliation,
  UnderlyingSymbol,
  VolatilitySkewPoint,
} from "./types.js";

export const ROOT = appPaths.root;
export const DATA_DIR = appPaths.data;
export const EXPORTS_DIR = appPaths.exports;
export const DOTENV_FILE = appPaths.dotenv;
export const CREDENTIALS_FILE = appPaths.credentialsEnv;

function hydrateProcessEnvFromFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) {
        out[key] = val;
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  } catch {
    // ignore read errors
  }
  return out;
}

hydrateProcessEnvFromFile(DOTENV_FILE);
hydrateProcessEnvFromFile(CREDENTIALS_FILE);

export const RISK_SETTINGS_FILE = appPaths.riskSettings;

export const MAX_RAW_EVENTS = 15000;
export const MAX_DEPTH_EVENTS = 1000;
export const MAX_RESEARCH_EVENTS = 5000;
export const DISK_WARN_MB = 256;
export const RSS_WARN_MB = 400;

export const RESEARCH_SECTIONS = [
  "opening_range",
  "liquidity",
  "sweep_observations",
  "sweep_resolutions",
  "structure",
  "structure_labels",
  "structure_breaks",
  "zones",
  "displacement",
  "volatility",
  "auction",
  "microstructure",
  "market_impact",
  "positioning",
  "options",
  "options_expiry_summary",
  "basis",
  "participant_hypotheses",
  "evidence_summary",
  "coverage_report",
] as const;

export const RESEARCH_ROW_LIMIT = 60;
export const MAX_POINTS = 180;
export const STALE_AFTER_SECONDS = 120;

export const ENV_KEYS: (keyof CredentialsMap)[] = [
  "ANGEL_API_KEY",
  "ANGEL_CLIENT_CODE",
  "ANGEL_PIN",
  "ANGEL_TOTP_SECRET",
  "BNF_TELEGRAM_BOT_TOKEN",
  "BNF_TELEGRAM_CHAT_ID",
];

const DEFAULT_CONFIG: ResearchConfig = {
  version: "2.3.3-starter",
  equal_level_tolerance: 0.0005,
  equal_level_min_touches: 2,
  swing_lookback: 3,
  fvg_min_gap: 0.0,
  ob_lookback: 3,
  ob_minimum_body: 0.0,
  displacement_range_multiple: 1.5,
  auction_bins: 20,
  max_timestamp_skew_seconds: 60,
  sweep_followup_bars: 6,
  session_timezone: "Asia/Kolkata",
  session_open: "09:15",
  session_close: "15:30",
  session_holidays: [],
  opening_range_minutes: 15,
  opening_range_start: "09:15",
  session_calendar: "NOT_CONFIGURED",
  session_holidays_file: null,
  event_calendar_file: null,
  classification_labels_file: null,
  underlying_map_file: null,
  classification_mode: "MANUAL_LABEL_ARCHIVE",
  source_field_map: "USER_SUPPLIED",
  threshold_profile: "STARTER_DEFAULTS_REVIEW_REQUIRED",
  nifty500_universe_file: "config/nifty500_universe.example.json",
  mcx_contracts_file: "config/mcx_contracts.example.json",
  mcx_holidays_file: "config/mcx_holidays_2026.json",
  storage_policy: {
    spot_fut_raw_tick_ms: 1000,
    options_raw_tick_ms: 5000,
    equity_raw_tick_ms: 5000,
    commodity_raw_tick_ms: 2000,
    depth_save_ms: 5000,
    persist_every_raw_tick_audit: true,
    raw_events_memory_cap: 15000,
    live_series_max_points: 1200,
  },
};

const ENGINE_SPECS: Array<[string, string, string, string | null]> = [
  ["E00", "Instrument registry", "src/engines_core.ts#ingestWithQuarantine", null],
  ["E01", "Ingestion and normalization", "src/smartapi.ts#recordQuoteSample", "source_coverage"],
  ["E02", "Quality and synchronization", "src/engines_core.ts#evaluateQualityGate", "quality_issues"],
  ["E03", "Multi-timeframe bars", "src/store.ts#resampleBars", "bars"],
  ["E04", "Liquidity references", "src/engines_core.ts#evaluateLiquidityLevels", "liquidity"],
  ["E05", "Liquidity depth and resiliency", "src/engines_core.ts#evaluateDepthResiliency", "depth_snapshots"],
  ["E06", "Sweep research", "src/engines_core.ts#evaluateSweepLifecycle", "sweep_observations"],
  ["E07", "Market structure", "src/engines_core.ts#evaluateStructureWithProtectedSwings", "structure"],
  ["E08", "FVG and order-block zones", "src/engines_core.ts#evaluateZoneLifecycles", "zones"],
  ["E09", "Displacement", "src/store.ts#displacementSeries", "displacement"],
  ["E10", "Auction context", "src/store.ts#auctionContext", "auction"],
  ["E11", "Futures execution/orderflow", "src/engines_core.ts#evaluateOrderFlowExtras", "execution_observations"],
  ["E12", "Microstructure", "src/store.ts#microstructureSeries", "microstructure"],
  ["E13", "Market impact", "src/engines_core.ts#computeMarketImpactRecords", "market_impact"],
  ["E14", "Volatility regime", "src/store.ts#volRegimeState", "volatility"],
  ["E15", "Futures positioning", "src/store.ts#ingestCandlesToPipeline", "positioning"],
  ["E16", "Options context", "src/store.ts#getIndexAnalytics", "options"],
  ["E17", "Cross-market basis", "src/store.ts#getIndexAnalytics", "basis"],
  ["E18", "Session/event context", "src/store.ts#marketState", "session_states"],
  ["E19", "Participant behaviour research", "src/engines_core.ts#evaluateBehaviourHypotheses", "participant_hypotheses"],
  ["E20", "Evidence governance", "src/store.ts#ingestCandlesToPipeline", "evidence_summary"],
  ["E21", "Research classification", "src/engines_core.ts#evaluateFourFamilies", "classification"],
  ["E22", "Lifecycle and alert ledger", "src/store.ts#recordLifecycleTransition", "lifecycle"],
  ["E23", "Candle/event attribution", "src/engines_core.ts#buildCandleAttributions", "attribution"],
  ["E24", "Dashboard/API", "server.ts + src/dashboard.html", null],
  ["E25", "Replay and analytics", "src/engines_core.ts#runDeterministicReplayCheck", "events"],
  ["E26", "Storage/audit/configuration", "src/db.ts", "config"],
  ["E27", "Scenario registry", "src/scenario_engine.ts#SCENARIO_CATALOGUE", "scenario_registry"],
  ["E28", "Event relationship", "src/scenario_engine.ts#buildEventRelationships", "scenario_registry"],
  ["E29", "Scenario matcher", "src/scenario_engine.ts#matchScenariosAndCompete", "scenario_registry"],
  ["E30", "Scenario discovery", "src/scenario_engine.ts#discoverProvisionalPatterns", "scenario_registry"],
  ["E31", "Scenario competition", "src/scenario_engine.ts#matchScenariosAndCompete", "scenario_registry"],
  ["E32", "Regime transition", "src/scenario_engine.ts#detectRegimeTransitions", "scenario_registry"],
  ["E33", "Outcome attribution", "src/scenario_engine.ts#attributeCaseOutcome", "scenario_registry"],
  ["E34", "Probability calibration", "src/scenario_engine.ts#computeProbabilityCalibrations", "scenario_registry"],
  ["E35", "No-lookahead auditor", "src/scenario_engine.ts#runNoLookaheadAudit", "scenario_registry"],
  ["E36", "Scenario dashboard", "src/dashboard.html#view-scenarios", null],
];

function safeReadJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
  } catch {
    return null;
  }
}

function safePrivateWrite(filePath: string, content: string): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, content, { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore chmod failures on restricted filesystems
    }
  } catch {
    // non-fatal in ephemeral containers; in-memory state remains authoritative
  }
}

function parseLocalEnvFile(filePath: string): Partial<CredentialsMap> {
  const parsed = hydrateProcessEnvFromFile(filePath);
  const out: Partial<CredentialsMap> = {};
  for (const key of ENV_KEYS) {
    if (parsed[key]) out[key] = parsed[key];
  }
  return out;
}

export const INBUILT_PACK_FILE = path.join(DATA_DIR, "inbuilt_scenario_pack.json");

const STARTER_CONSTITUENT_STOCKS = [
  { symbol: "HDFCBANK", instrument: "HDFCBANK-EQ", bnfWeight: 28.5, niftyWeight: 11.4 },
  { symbol: "ICICIBANK", instrument: "ICICIBANK-EQ", bnfWeight: 23.2, niftyWeight: 8.1 },
  { symbol: "SBIN", instrument: "SBIN-EQ", bnfWeight: 10.6, niftyWeight: 3.1 },
  { symbol: "KOTAKBANK", instrument: "KOTAKBANK-EQ", bnfWeight: 9.8, niftyWeight: 2.5 },
  { symbol: "AXISBANK", instrument: "AXISBANK-EQ", bnfWeight: 9.4, niftyWeight: 3.0 },
  { symbol: "INDUSINDBK", instrument: "INDUSINDBK-EQ", bnfWeight: 5.5, niftyWeight: 0.9 },
  { symbol: "RELIANCE", instrument: "RELIANCE-EQ", bnfWeight: 0, niftyWeight: 9.2 },
  { symbol: "INFY", instrument: "INFY-EQ", bnfWeight: 0, niftyWeight: 6.1 },
  { symbol: "TCS", instrument: "TCS-EQ", bnfWeight: 0, niftyWeight: 3.9 },
  { symbol: "LT", instrument: "LT-EQ", bnfWeight: 0, niftyWeight: 4.1 },
];

export function loadConfig(): ResearchConfig {
  const cfgPath = appPaths.researchConfig;
  const isCustomFile = path.resolve(cfgPath) !== path.resolve(ROOT, "config/research.json");
  const loaded = safeReadJson<Partial<ResearchConfig>>(cfgPath);
  const autoBase = !isCustomFile ? ensureAndMigrateConfig(appPaths).config : DEFAULT_CONFIG;
  const override = db.getKv<Partial<ResearchConfig>>("research_config_override") || {};
  const prelim = { ...autoBase, ...(loaded || {}), ...override };
  const { configured } = loadHolidays(prelim);
  const merged: ResearchConfig = {
    ...prelim,
    session_calendar: configured ? "NSE_FO_2026" : (prelim.session_calendar || DEFAULT_CONFIG.session_calendar),
  };
  const sortedKeys = Object.keys(merged).sort();
  const canonical: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    canonical[k] = merged[k as keyof ResearchConfig];
  }
  const hash = crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
  return { ...merged, config_hash: hash };
}

export function updateResearchConfig(input: Record<string, unknown>): ResearchConfig {
  const current = loadConfig();
  const nextOverride: Record<string, unknown> = {
    ...(db.getKv<Record<string, unknown>>("research_config_override") || {}),
  };

  const numRules: Array<[keyof ResearchConfig, number, number]> = [
    ["equal_level_tolerance", 0.00001, 0.05],
    ["equal_level_min_touches", 2, 10],
    ["swing_lookback", 2, 15],
    ["fvg_min_gap", 0, 500],
    ["ob_lookback", 1, 15],
    ["ob_minimum_body", 0, 500],
    ["displacement_range_multiple", 1.0, 5.0],
    ["auction_bins", 8, 60],
    ["max_timestamp_skew_seconds", 5, 600],
    ["sweep_followup_bars", 2, 30],
    ["opening_range_minutes", 5, 60],
  ];
  for (const [key, minVal, maxVal] of numRules) {
    if (input[key] !== undefined) {
      const val = Number(input[key]);
      if (!Number.isFinite(val) || val < minVal || val > maxVal) {
        throw new Error(`${String(key)} must be between ${minVal} and ${maxVal}.`);
      }
      nextOverride[key] = key === "swing_lookback" || key === "equal_level_min_touches" || key === "ob_lookback" || key === "auction_bins" || key === "sweep_followup_bars" || key === "opening_range_minutes"
        ? Math.round(val)
        : val;
    }
  }
  if (typeof input.threshold_profile === "string" && input.threshold_profile.trim()) {
    nextOverride.threshold_profile = input.threshold_profile.trim().slice(0, 80);
  }
  if (typeof input.classification_mode === "string" && input.classification_mode.trim()) {
    nextOverride.classification_mode = input.classification_mode.trim().slice(0, 80);
  }
  if (typeof input.version === "string" && input.version.trim()) {
    nextOverride.version = input.version.trim().slice(0, 40);
  } else {
    const baseVer = String(current.version || "2.3.3").split("-mod")[0];
    nextOverride.version = `${baseVer}-mod${Date.now().toString().slice(-4)}`;
  }

  db.setKv("research_config_override", nextOverride);
  if (path.resolve(appPaths.researchConfig) === path.resolve(ROOT, "config/research.json")) {
    try {
      const cfgPath = appPaths.researchConfig;
      const existingFileCfg = safeReadJson<Record<string, unknown>>(cfgPath) || {};
      const mergedFileCfg = { ...existingFileCfg, ...nextOverride };
      safePrivateWrite(cfgPath, JSON.stringify(mergedFileCfg, null, 2) + "\n");
    } catch {
      // non-fatal; SQLite kv_state remains persisted
    }
  }
  const updated = loadConfig();
  if (updated.config_hash) {
    db.saveConfigVersion(updated.version, updated.config_hash);
  }
  db.appendAuditLog({
    engine_id: "E26_CONFIG",
    action: "UPDATE_RESEARCH_CONFIG",
    code_version: CODE_VERSION,
    config_version: updated.version,
    detail: JSON.stringify(nextOverride),
  });
  logEvent("AUDIT", "E26_CONFIG", "Updated ResearchConfig overrides", {
    version: updated.version,
    keys: Object.keys(nextOverride),
  });
  return updated;
}

export function loadHolidays(cfg?: Partial<ResearchConfig>): {
  configured: boolean;
  holidays: string[];
  coveredYears: number[];
  invalid?: string;
} {
  const inlineHolidays = Array.isArray(cfg?.session_holidays) ? cfg!.session_holidays.filter((d) => typeof d === "string") : [];
  const candidatePaths = [
    cfg?.session_holidays_file ? path.resolve(ROOT, cfg.session_holidays_file) : null,
    path.join(ROOT, "config/nse_fo_holidays_2026.json"),
  ].filter((p): p is string => Boolean(p));

  const extractYears = (dates: string[]): number[] => {
    const yrs = new Set<number>();
    for (const d of dates) {
      const m = /^(\d{4})-\d{2}-\d{2}$/.exec(d.trim());
      if (m) yrs.add(Number(m[1]));
    }
    return Array.from(yrs).sort((a, b) => a - b);
  };

  for (const holidaysFile of candidatePaths) {
    if (!fs.existsSync(holidaysFile)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(holidaysFile, "utf-8"));
      if (!Array.isArray(parsed) || parsed.some((d) => typeof d !== "string")) {
        return {
          configured: true,
          holidays: inlineHolidays,
          coveredYears: extractYears(inlineHolidays),
          invalid: "NSE holiday calendar has an invalid format.",
        };
      }
      const merged = Array.from(new Set([...parsed, ...inlineHolidays])).sort();
      return { configured: true, holidays: merged, coveredYears: extractYears(merged) };
    } catch {
      return {
        configured: true,
        holidays: inlineHolidays,
        coveredYears: extractYears(inlineHolidays),
        invalid: "Unable to read the configured NSE holiday calendar.",
      };
    }
  }
  if (inlineHolidays.length) {
    const merged = Array.from(new Set(inlineHolidays)).sort();
    return { configured: true, holidays: merged, coveredYears: extractYears(merged) };
  }
  return { configured: false, holidays: [], coveredYears: [] };
}

function loadOptionalJsonConfig(filePath: string | null | undefined, label: string): {
  configured: boolean;
  status: "OK" | "NOT_CONFIGURED" | "INVALID";
  path: string | null;
  count: number;
  entries: unknown[];
} {
  if (!filePath) {
    return { configured: false, status: "NOT_CONFIGURED", path: null, count: 0, entries: [] };
  }
  const resolved = path.resolve(ROOT, filePath);
  if (!fs.existsSync(resolved)) {
    return { configured: false, status: "NOT_CONFIGURED", path: filePath, count: 0, entries: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(resolved, "utf-8"));
    const entries = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
      ? Object.entries(parsed as Record<string, unknown>).map(([k, v]) => ({ key: k, value: v }))
      : [];
    return { configured: true, status: "OK", path: filePath, count: entries.length, entries: entries.slice(0, 50) };
  } catch {
    logEvent("WARN", "CONFIG", `Failed to parse ${label}`, { filePath });
    return { configured: true, status: "INVALID", path: filePath, count: 0, entries: [] };
  }
}

export function loadEventCalendar(cfg: Partial<ResearchConfig> = {}) {
  return loadOptionalJsonConfig(cfg.event_calendar_file, "event_calendar_file");
}

export function loadClassificationLabels(cfg: Partial<ResearchConfig> = {}) {
  return loadOptionalJsonConfig(cfg.classification_labels_file, "classification_labels_file");
}

export function loadUnderlyingMapFile(cfg: Partial<ResearchConfig> = {}) {
  return loadOptionalJsonConfig(cfg.underlying_map_file, "underlying_map_file");
}

export function marketState(
  now = new Date(),
  holidays: string[] = [],
  options?: { coveredYears?: number[] }
): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const weekday = map.weekday;
  if (weekday === "Sat" || weekday === "Sun") {
    return "CLOSED_WEEKEND";
  }
  const isoDate = `${map.year}-${map.month}-${map.day}`;
  const currentYear = Number(map.year);
  const coveredYears =
    options?.coveredYears ??
    Array.from(
      new Set(
        holidays
          .map((d) => /^(\d{4})-\d{2}-\d{2}$/.exec(String(d).trim()))
          .filter((m): m is RegExpExecArray => Boolean(m))
          .map((m) => Number(m[1]))
      )
    );
  if (holidays.includes(isoDate)) {
    return "CLOSED_HOLIDAY";
  }
  if (coveredYears.length > 0 && Number.isFinite(currentYear) && !coveredYears.includes(currentYear)) {
    return "UNKNOWN";
  }
  const hhmm = `${map.hour}:${map.minute}`;
  if (hhmm < "09:15") return "PRE_OPEN";
  if (hhmm >= "15:30") return "CLOSED_AFTER_HOURS";
  return "OPEN";
}

export function auctionReadiness(auction: Record<string, unknown>): [EngineStatus, string] {
  if (auction?.status !== "OK") {
    return ["NOT_CONFIGURED", "Auction profile bin configuration is missing."];
  }
  const profiles = Array.isArray(auction.profiles) ? auction.profiles : [];
  if (!profiles.length) {
    return ["PARTIAL", "No usable volume profiles were produced."];
  }
  const hasPositiveVol = profiles.some(
    (x) =>
      x &&
      typeof x === "object" &&
      typeof (x as Record<string, unknown>).total_volume === "number" &&
      ((x as Record<string, unknown>).total_volume as number) > 0
  );
  if (!hasPositiveVol) {
    return [
      "PARTIAL",
      "All supplied auction-profile volume is zero; volume-based auction context is unusable.",
    ];
  }
  return [
    "PASS",
    "Positive supplied volume supports a bar-close allocation proxy; not tick-level volume-at-price.",
  ];
}

function engineStatusFor(code: string, d: Record<string, unknown>): [EngineStatus, string] {
  const coverage = (d.coverage as Record<string, Record<string, number>>) || {};
  const fut = Object.entries(coverage)
    .filter(([k]) => k.startsWith("FUTURES:"))
    .map(([, v]) => v);
  const src = (d.source_coverage as Record<string, number>) || {};
  const cfg = (d.config as Record<string, unknown>) || {};

  if (code === "E21") {
    const cls = (d.classification as Array<Record<string, unknown>>) || [];
    if (cls.length) {
      return ["PASS", `4 research families evaluated (${cls.length} cases); evidence governance active.`];
    }
    if (cfg.classification_mode === "MANUAL_LABEL_ARCHIVE") {
      return [
        "PARTIAL",
        "Manual label archiving is configured; automatic family inference is intentionally not enabled.",
      ];
    }
    return ["NOT_CONFIGURED", "Classification mode is not configured."];
  }
  if (code === "E05" && !d.depth_input_records) {
    return ["PARTIAL", "No displayed-depth snapshots supplied."];
  }
  if (code === "E11" && !(Array.isArray(d.execution_observations) && d.execution_observations.length)) {
    return ["PARTIAL", "No futures trade_price + trade_size records."];
  }
  if (
    code === "E12" &&
    !((d.microstructure as Array<Record<string, unknown>>) || []).some((x) => x.spread != null)
  ) {
    return ["PARTIAL", "No usable bid/ask quotes; spread coverage is zero."];
  }
  if (code === "E15" && fut.reduce((acc, x) => acc + (x.oi_count || 0), 0) === 0) {
    return ["PARTIAL", "Futures open-interest coverage is zero."];
  }
  if (code === "E16" && !src.options_records) {
    return ["PARTIAL", "No options contract records supplied."];
  }
  if (code === "E17") {
    const b = (d.basis as Record<string, unknown>) || {};
    if (
      !src.spot_records ||
      b.status !== "OK" ||
      !(Array.isArray(b.observations) && b.observations.length)
    ) {
      return ["PARTIAL", "Mapped, time-aligned Spot/Futures observations unavailable."];
    }
  }
  if (code === "E18" && cfg.session_calendar === "NOT_CONFIGURED") {
    return ["PARTIAL", "Session clock ran; holiday/event calendar is not configured."];
  }
  if (code === "E04" && ((d.liquidity as Record<string, unknown>) || {}).status !== "OK") {
    return ["NOT_CONFIGURED", "Liquidity reference thresholds are not configured."];
  }
  if (code === "E07" && ((d.structure as Record<string, unknown>) || {}).status !== "OK") {
    return ["NOT_CONFIGURED", "Structure lookback is not configured."];
  }
  if (
    code === "E08" &&
    (((d.fvg as Record<string, unknown>) || {}).status !== "OK" ||
      ((d.order_blocks as Record<string, unknown>) || {}).status !== "OK")
  ) {
    return ["PARTIAL", "FVG/order-block configuration is incomplete."];
  }
  if (code === "E10") {
    return auctionReadiness((d.auction as Record<string, unknown>) || {});
  }
  if (code === "E14" && !(Array.isArray(d.volatility) && d.volatility.length)) {
    return ["PARTIAL", "Insufficient completed bars for volatility window."];
  }
  if (code === "E13" && !(Array.isArray(d.market_impact) && d.market_impact.length)) {
    return ["PARTIAL", "No descriptive price-response observations were produced."];
  }
  if (code === "E19") {
    const hypotheses = (d.participant_hypotheses as Array<Record<string, unknown>>) || [];
    const hasFacts = hypotheses.some((x) => {
      const facts = (x.observable_facts as Record<string, unknown>) || {};
      return Object.values(facts).some((v) => v != null);
    });
    if (!hypotheses.length || !hasFacts) {
      return ["PARTIAL", "No usable quote/depth activity fields; participant attribution remains unsupported."];
    }
  }
  if (code === "E00") return ["PASS", "Instrument registry module is active."];
  if (code === "E24") return ["PASS", "Express API server is active; server health reported separately."];
  if (code === "E01") {
    if (!src.primary_records) return ["NOT_RUN", "No primary source records."];
    if (Array.isArray(d.parse_errors) && d.parse_errors.length) {
      return ["PARTIAL", `${d.parse_errors.length} primary CSV parse errors.`];
    }
  }
  if (
    code === "E02" &&
    ((d.quality_issues as Array<Record<string, unknown>>) || []).some((x) => x.severity === "ERROR")
  ) {
    return ["PARTIAL", "Validation errors found."];
  }
  if (code === "E03" && !(Array.isArray(d.bars) && d.bars.length)) return ["PARTIAL", "No bars produced."];
  if (code === "E06" && !(Array.isArray(d.sweep_observations) && d.sweep_observations.length)) {
    return ["PARTIAL", "No sweep observations produced."];
  }
  if (code === "E09" && !(Array.isArray(d.displacement) && d.displacement.length)) {
    return ["PARTIAL", "No displacement observations produced."];
  }
  if (code === "E22" && !(Array.isArray(d.lifecycle) && d.lifecycle.length)) {
    return ["PARTIAL", "No lifecycle transitions generated."];
  }
  if (code === "E23" && !(Array.isArray(d.attribution) && d.attribution.length)) {
    return ["PARTIAL", "No event attribution generated."];
  }
  if (code === "E25" && !(Array.isArray(d.events) && d.events.length)) {
    return ["PARTIAL", "No research events available for replay."];
  }
  if (code === "E36") {
    return ["PASS", `Scenario intelligence dashboard active (${SCENARIO_CATALOGUE.length} definitions across 10 families).`];
  }
  if (["E27", "E28", "E29", "E30", "E31", "E32", "E33", "E34", "E35"].includes(code)) {
    const hasBars = Array.isArray(d.bars) && d.bars.length > 0;
    const hasEvents = Array.isArray(d.events) && d.events.length > 0;
    if (code === "E27") {
      return ["PASS", `Scenario registry active (${SCENARIO_CATALOGUE.length} canonical versioned definitions).`];
    }
    if (!hasBars && !hasEvents) {
      return ["PARTIAL", `Implemented extension ${code} standing by (awaiting bars/events).`];
    }
    return ["PASS", `Implemented extension ${code} active on ${Array.isArray(d.bars) ? d.bars.length : 0} bars (${SCENARIO_CATALOGUE.length} scenarios).`];
  }
  return ["PASS", "Pipeline output present; inspect source coverage and engine limitations."];
}

export interface EngineTelemetryState {
  executions: number;
  failures: number;
  cache_hits: number;
  retries: number;
  lastSuccess: string | null;
  lastRunAt: string | null;
  lastStartTime: string | null;
  lastEndTime: string | null;
  lastDurationMs: number | null;
  lastError: string | null;
  lastInvocationId: string | null;
  lastInstrumentId: string | null;
  lastAssetClass: string | null;
  lastTimeframe: string | null;
  lastOutcome: "EXECUTED" | "CACHE_HIT" | "SKIPPED_NO_DATA" | "FAILED" | "NOT_EXECUTED";
}

export function buildEngineReport(data?: Record<string, unknown>): EngineReport {
  const d = data || {};
  const nowIso = new Date().toISOString();
  const cfg = (d.config as Record<string, unknown>) || {};
  const cfgVersion = typeof cfg.version === "string" && cfg.version ? cfg.version : "1.0.0";
  const bars = Array.isArray(d.bars) ? (d.bars as Array<Record<string, unknown>>) : [];
  const lastBarTs = bars.length ? Date.parse(String(bars[bars.length - 1]?.timestamp || "")) : NaN;
  const barAgeSec = Number.isFinite(lastBarTs) ? Math.max(0, Math.round((Date.now() - lastBarTs) / 1000)) : null;

  const mapExecState = (st: EngineStatus): EngineExecutionState => {
    if (st === "PASS") return "IMPLEMENTED";
    if (st === "PARTIAL") return "PARTIAL";
    if (st === "NOT_CONFIGURED") return "NOT_CONFIGURED";
    if (st === "FAILED") return "BLOCKED";
    return "UNKNOWN";
  };

  const executionCounts: Record<EngineExecutionState, number> & {
    core_total?: number;
    extension_total?: number;
  } = {
    IMPLEMENTED: 0,
    PARTIAL: 0,
    BLOCKED: 0,
    UNKNOWN: 0,
    NOT_CONFIGURED: 0,
    core_total: 27,
    extension_total: 10,
  };

  const engTelemetry = (d.engine_telemetry as Record<string, Partial<EngineTelemetryState>>) || {};

  const engines: EngineEntry[] = ENGINE_SPECS.map(([id, engine, module, key]) => {
    const num = Number(id.slice(1));
    const category: EngineCategory = num <= 26 ? "CORE_E00_E26" : "IMPLEMENTED_EXTENSION_E27_E36";
    const contract = ALL_ENGINE_CONTRACTS.find((c) => c.id === id);
    let status: EngineStatus;
    let detail: string;
    if (category === "IMPLEMENTED_EXTENSION_E27_E36") {
      [status, detail] = engineStatusFor(id, d);
    } else if (key !== null && !(key in d)) {
      status = "NOT_RUN";
      detail = "No successful pipeline result recorded.";
    } else {
      [status, detail] = engineStatusFor(id, d);
    }

    const telem = engTelemetry[id];
    const execCount = typeof telem?.executions === "number" ? telem.executions : 0;
    const failCount = typeof telem?.failures === "number" ? telem.failures : 0;
    const cacheHits = typeof telem?.cache_hits === "number" ? telem.cache_hits : 0;
    const retryCount = typeof telem?.retries === "number" ? telem.retries : 0;
    const executed = execCount > 0 || failCount > 0;

    if (telem?.lastOutcome === "FAILED") {
      status = "FAILED";
      detail = telem.lastError || detail || `${id} execution failed.`;
    }

    const executionState = mapExecState(status);
    executionCounts[executionState]++;

    const inputFreshness: EngineEntry["input_freshness"] =
      status === "NOT_CONFIGURED"
        ? "UNKNOWN"
        : bars.length > 0 && barAgeSec !== null
        ? barAgeSec <= 180
          ? "LIVE_FRESH"
          : "HISTORICAL_RESEARCH"
        : executed && status === "PASS"
        ? "LIVE_FRESH"
        : "UNAVAILABLE";

    return {
      id,
      engine: contract?.engine || engine,
      status,
      module,
      detail,
      category,
      registration_state: category,
      execution_state: executionState,
      input_availability: status === "PASS" ? "AVAILABLE" : status === "PARTIAL" ? "PARTIAL" : "MISSING",
      input_freshness: inputFreshness,
      dependencies: contract?.dependencies || [],
      output_availability: status === "PASS" ? "AVAILABLE" : status === "PARTIAL" ? "PARTIAL" : "NONE",
      error_or_blocker: status === "PASS" ? "" : detail,
      last_successful_execution: telem?.lastSuccess ?? null,
      source_and_config_version: `${CODE_VERSION}@${cfgVersion}`,
      execution_count: execCount,
      failure_count: failCount,
      executed,
      cache_hits: cacheHits,
      retry_count: retryCount,
      last_duration_ms: telem?.lastDurationMs ?? null,
      last_outcome: telem?.lastOutcome ?? (executed ? (status === "FAILED" ? "FAILED" : "EXECUTED") : "NOT_EXECUTED"),
      last_invocation_id: telem?.lastInvocationId ?? null,
      last_instrument_id: telem?.lastInstrumentId ?? null,
    };
  });

  const counts: Record<EngineStatus, number> = {
    PASS: 0,
    PARTIAL: 0,
    NOT_CONFIGURED: 0,
    NOT_RUN: 0,
    FAILED: 0,
  };
  for (const e of engines) {
    counts[e.status]++;
  }
  const registeredCount = engines.length;
  const executedCount = engines.filter((e) => e.executed).length;
  const failedCount = engines.filter((e) => (e.failure_count ?? 0) > 0 || e.status === "FAILED").length;
  return {
    generated_at: nowIso,
    engine_count: registeredCount,
    registered_engines_count: registeredCount,
    executed_engines_count: executedCount,
    unexecuted_engines_count: registeredCount - executedCount,
    failed_engines_count: failedCount,
    counts,
    execution_counts: executionCounts,
    engines,
    data_coverage: (d.coverage as Record<string, unknown>) || {},
    source_coverage: (d.source_coverage as Record<string, number>) || {},
    asset_coverage: (d.asset_coverage as EngineReport["asset_coverage"]) || undefined,
  };
}

export function validateRows(rows: RawRow[], maxSkewSeconds: number | null = null) {
  const issues: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const last = new Map<string, string>();
  const nonNeg = ["volume", "bid_size", "ask_size", "trade_size", "oi"] as const;

  for (const r of rows) {
    const n = r.row_number;
    if (!["SPOT", "FUTURES", "OPTIONS", "EQUITY", "COMMODITY"].includes(r.asset_class)) {
      issues.push({ row: n, code: "BAD_ASSET_CLASS", severity: "ERROR" });
    }
    const key = JSON.stringify([r.asset_class, r.instrument, r.timestamp, r.sequence ?? null]);
    if (seen.has(key)) {
      issues.push({ row: n, code: "DUPLICATE", severity: "WARNING" });
    }
    seen.add(key);

    const { open: o, high: h, low: l, close: c } = r;
    if (o != null && h != null && l != null && c != null) {
      if (!(l <= Math.min(o, c) && Math.max(o, c) <= h)) {
        issues.push({ row: n, code: "INVALID_OHLC", severity: "ERROR" });
      }
    }
    if (
      r.asset_class === "SPOT" &&
      [r.bid, r.ask, r.bid_size, r.ask_size, r.volume, r.oi].some((v) => v != null)
    ) {
      issues.push({ row: n, code: "SPOT_HAS_NON_INDEX_FIELDS", severity: "WARNING" });
    }
    if (r.bid != null && r.ask != null && r.bid > r.ask) {
      issues.push({ row: n, code: "CROSSED_QUOTE", severity: "WARNING" });
    }
    for (const k of nonNeg) {
      const val = r[k];
      if (val != null && val < 0) {
        issues.push({ row: n, code: `NEGATIVE_${k.toUpperCase()}`, severity: "ERROR" });
      }
    }
    const streamKey = `${r.asset_class}:${r.instrument}`;
    const prevTs = last.get(streamKey);
    const curMs = Date.parse(r.timestamp);
    const prevMs = prevTs ? Date.parse(prevTs) : NaN;
    if (prevTs && (Number.isFinite(curMs) && Number.isFinite(prevMs) ? curMs < prevMs : r.timestamp < prevTs)) {
      issues.push({ row: n, code: "OUT_OF_ORDER", severity: "WARNING" });
    }
    if (!prevTs || (Number.isFinite(curMs) && Number.isFinite(prevMs) ? curMs > prevMs : r.timestamp > prevTs)) {
      last.set(streamKey, r.timestamp);
    }
    if (maxSkewSeconds != null && r.receive_time) {
      const a = Date.parse(r.timestamp);
      const b = Date.parse(r.receive_time);
      if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) / 1000 > maxSkewSeconds) {
        issues.push({ row: n, code: "EVENT_RECEIVE_SKEW", severity: "WARNING" });
      }
    }
  }
  return issues;
}

export function computeCoverage(rows: RawRow[]) {
  const fields = [
    "volume",
    "bid",
    "ask",
    "bid_size",
    "ask_size",
    "trade_price",
    "trade_size",
    "oi",
    "iv",
  ] as const;
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    const k = `${r.asset_class}:${r.instrument}`;
    if (!out[k]) {
      out[k] = { records: 0 };
      for (const f of fields) out[k][`${f}_count`] = 0;
    }
    out[k].records += 1;
    for (const f of fields) {
      if (r[f] != null) out[k][`${f}_count`] += 1;
    }
  }
  return out;
}

export function limitResearchRows(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.slice(-RESEARCH_ROW_LIMIT);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = Array.isArray(v) ? v.slice(-RESEARCH_ROW_LIMIT) : v;
    }
    return out;
  }
  return value;
}

function parseAmount(value: unknown, name: string, optional: boolean, allowZero = false): number | null {
  if (value === null || value === undefined || value === "") {
    if (optional) return null;
    throw new Error(`${name} is required.`);
  }
  if (typeof value === "boolean") {
    throw new Error(`${name} must be a number.`);
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`${name} must be a valid number.`);
  }
  if (num < 0 || (num === 0 && !allowZero)) {
    throw new Error(`${name} must be ${allowZero ? "non-negative" : "greater than zero"}.`);
  }
  return num;
}

export function formatPublicRisk(settings: Partial<RiskSettings>): RiskSettings {
  const capital = parseAmount(settings.capital, "capital", true, false);
  const costs = parseAmount(settings.estimated_cost_per_lot, "estimated_cost_per_lot", true, true);
  const slippage = parseAmount(settings.slippage_per_unit, "slippage_per_unit", true, true);
  let riskPercent = 0.5;
  if (settings.risk_percent !== undefined && settings.risk_percent !== null) {
    const rp = parseAmount(settings.risk_percent, "risk_percent", false, false)!;
    if (rp > 100) {
      throw new Error("risk_percent must be <= 100.");
    }
    riskPercent = rp;
  }
  const enabled = capital !== null && costs !== null && slippage !== null && riskPercent > 0;
  return {
    capital,
    risk_percent: riskPercent,
    estimated_cost_per_lot: costs,
    slippage_per_unit: slippage,
    quantity_sizing: enabled ? "ENABLED" : "DISABLED",
  };
}

export function calculateRiskSizing(params: {
  settings: RiskSettings;
  assetClass: "EQUITY" | "FUTURES" | "OPTIONS";
  entry: number;
  stopLoss: number;
  lotSize: number | null;
  instrumentMetadataAvailable?: boolean;
}): SharedRiskSizingResult {
  const { settings, assetClass, entry, stopLoss, lotSize, instrumentMetadataAvailable } = params;
  const riskPercent =
    typeof settings.risk_percent === "number" && Number.isFinite(settings.risk_percent) && settings.risk_percent > 0
      ? settings.risk_percent
      : null;
  if (
    settings.quantity_sizing !== "ENABLED" ||
    settings.capital === null ||
    settings.capital <= 0 ||
    riskPercent === null
  ) {
    return {
      status: "DISABLED_SETTINGS_INCOMPLETE",
      asset_class: assetClass,
      quantity: null,
      lots: null,
      units: null,
      lot_size: lotSize ?? null,
      risk_budget: null,
      per_unit_price_risk: null,
      gross_risk_amount: null,
      estimated_cost_amount: null,
      estimated_net_risk_amount: null,
      per_lot_gross_risk: null,
      per_lot_estimated_net_risk: null,
    };
  }
  if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || entry <= 0 || stopLoss <= 0 || Math.abs(entry - stopLoss) <= 0) {
    return {
      status: "DISABLED_INVALID_PRICE_GEOMETRY",
      asset_class: assetClass,
      quantity: null,
      lots: null,
      units: null,
      lot_size: lotSize ?? null,
      risk_budget: round2(settings.capital * (riskPercent / 100)),
      per_unit_price_risk: null,
      gross_risk_amount: null,
      estimated_cost_amount: null,
      estimated_net_risk_amount: null,
      per_lot_gross_risk: null,
      per_lot_estimated_net_risk: null,
    };
  }
  const effectiveLotSize =
    assetClass === "EQUITY"
      ? lotSize != null && Number.isFinite(lotSize) && lotSize > 0
        ? Math.floor(lotSize)
        : 1
      : lotSize != null && Number.isFinite(lotSize) && lotSize > 0
      ? Math.floor(lotSize)
      : null;

  if (
    assetClass !== "EQUITY" &&
    (instrumentMetadataAvailable === false || effectiveLotSize === null || effectiveLotSize <= 0)
  ) {
    return {
      status: "DISABLED_LOT_SIZE_UNAVAILABLE",
      asset_class: assetClass,
      quantity: null,
      lots: null,
      units: null,
      lot_size: null,
      risk_budget: round2(settings.capital * (riskPercent / 100)),
      per_unit_price_risk: round2(Math.abs(entry - stopLoss)),
      gross_risk_amount: null,
      estimated_cost_amount: null,
      estimated_net_risk_amount: null,
      per_lot_gross_risk: null,
      per_lot_estimated_net_risk: null,
    };
  }

  const mult = effectiveLotSize!;
  const riskBudget = round2(settings.capital * (riskPercent / 100));
  const perUnitPriceRisk = Math.abs(entry - stopLoss);
  const perLotGrossRisk = round2(perUnitPriceRisk * mult);
  const perLotCost = round2(
    (settings.slippage_per_unit || 0) * mult +
      (assetClass === "EQUITY" ? 0 : settings.estimated_cost_per_lot || 0)
  );
  const perLotNetRisk = round2(perLotGrossRisk + perLotCost);

  if (!Number.isFinite(perLotNetRisk) || perLotNetRisk <= 0) {
    return {
      status: "DISABLED_INVALID_COST_BASIS",
      asset_class: assetClass,
      quantity: null,
      lots: null,
      units: null,
      lot_size: mult,
      risk_budget: riskBudget,
      per_unit_price_risk: round2(perUnitPriceRisk),
      gross_risk_amount: null,
      estimated_cost_amount: null,
      estimated_net_risk_amount: null,
      per_lot_gross_risk: perLotGrossRisk,
      per_lot_estimated_net_risk: perLotNetRisk,
    };
  }

  const qty = Math.floor(riskBudget / perLotNetRisk);
  if (qty < 1) {
    return {
      status: "RISK_LIMIT_TOO_SMALL",
      asset_class: assetClass,
      quantity: 0,
      lots: assetClass === "EQUITY" ? null : 0,
      units: 0,
      lot_size: mult,
      risk_budget: riskBudget,
      per_unit_price_risk: round2(perUnitPriceRisk),
      gross_risk_amount: 0,
      estimated_cost_amount: 0,
      estimated_net_risk_amount: 0,
      per_lot_gross_risk: perLotGrossRisk,
      per_lot_estimated_net_risk: perLotNetRisk,
    };
  }

  const grossRiskAmount = round2(qty * perLotGrossRisk);
  const estimatedCostAmount = round2(qty * perLotCost);
  const estimatedNetRiskAmount = round2(grossRiskAmount + estimatedCostAmount);

  return {
    status: "SIZED",
    asset_class: assetClass,
    quantity: qty,
    lots: assetClass === "EQUITY" ? null : qty,
    units: qty * mult,
    lot_size: mult,
    risk_budget: riskBudget,
    per_unit_price_risk: round2(perUnitPriceRisk),
    gross_risk_amount: grossRiskAmount,
    estimated_cost_amount: estimatedCostAmount,
    estimated_net_risk_amount: estimatedNetRiskAmount,
    per_lot_gross_risk: perLotGrossRisk,
    per_lot_estimated_net_risk: perLotNetRisk,
  };
}

export function sizeFuturesLots(
  settings: RiskSettings,
  entry: number,
  stopLoss: number,
  lotSize: number | null
): {
  status: SharedRiskSizingStatus;
  lots: number | null;
  gross_risk_amount: number | null;
  estimated_cost_amount: number | null;
  estimated_net_risk_amount: number | null;
  risk_budget: number | null;
} {
  const res = calculateRiskSizing({
    settings,
    assetClass: "FUTURES",
    entry,
    stopLoss,
    lotSize,
    instrumentMetadataAvailable: lotSize != null && lotSize > 0,
  });
  return {
    status: res.status,
    lots: res.lots,
    gross_risk_amount: res.gross_risk_amount,
    estimated_cost_amount: res.estimated_cost_amount,
    estimated_net_risk_amount: res.estimated_net_risk_amount,
    risk_budget: res.risk_budget,
  };
}

export function evaluateSignalEligibility(params: {
  hasSetup: boolean;
  direction: "BULLISH" | "BEARISH" | null;
  entry: number | null;
  stopLoss: number | null;
  target1: number | null;
  freshness: PerInstrumentFreshnessState;
  marketOpenOrStreamConfirmed: boolean;
  instrumentMetadataValid: boolean;
  sizing: SharedRiskSizingResult;
  extraReasons?: string[];
}): { status: SignalEligibilityStatus; reasons: string[] } {
  const reasons: string[] = [...(params.extraReasons || [])];
  if (!params.hasSetup || !params.direction || params.entry == null || params.stopLoss == null || params.target1 == null) {
    reasons.push("NO_CONFIRMED_SETUP");
    return { status: "NOT_ELIGIBLE", reasons };
  }
  const geometryValid =
    params.direction === "BULLISH"
      ? params.stopLoss < params.entry && params.target1 > params.entry
      : params.stopLoss > params.entry && params.target1 < params.entry;
  if (!geometryValid) {
    reasons.push("INVALID_ENTRY_SL_TARGET_GEOMETRY");
    return { status: "NOT_ELIGIBLE", reasons };
  }
  if (params.freshness !== "LIVE_FRESH") {
    reasons.push(
      params.freshness === "LIVE_STALE"
        ? "STALE_INSTRUMENT_QUOTE"
        : params.freshness === "HISTORICAL_RESEARCH"
        ? "HISTORICAL_RESEARCH_DATA_ONLY"
        : "QUOTE_UNAVAILABLE"
    );
  }
  if (!params.marketOpenOrStreamConfirmed) {
    reasons.push("NOT_LIVE_SESSION_CONFIRMED");
  }
  if (!params.instrumentMetadataValid) {
    reasons.push("INSTRUMENT_METADATA_OR_LOT_UNAVAILABLE");
  }
  if (params.sizing.status !== "SIZED" || (params.sizing.quantity ?? 0) < 1) {
    reasons.push(`RISK_SIZING_${params.sizing.status}`);
  }
  if (reasons.length === 0) {
    return { status: "PAPER_SIMULATION_ELIGIBLE", reasons: [] };
  }
  return { status: "RESEARCH_SIGNAL", reasons };
}

export const GREEKS_STALE_AFTER_SECONDS = 900;

export function normalizeExpiryIso(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim().toUpperCase();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const dmyMatch = trimmed.match(/^(\d{2})([A-Z]{3})(\d{4})$/);
  if (dmyMatch) {
    const months: Record<string, string> = {
      JAN: "01",
      FEB: "02",
      MAR: "03",
      APR: "04",
      MAY: "05",
      JUN: "06",
      JUL: "07",
      AUG: "08",
      SEP: "09",
      OCT: "10",
      NOV: "11",
      DEC: "12",
    };
    const mm = months[dmyMatch[2]];
    if (mm) return `${dmyMatch[3]}-${mm}-${dmyMatch[1]}`;
  }
  return null;
}

export function resolveInstrumentToken(
  instrumentMap: Record<string, InstrumentMeta>,
  instrumentName: string,
  meta?: InstrumentMeta | null
): string | null {
  if (meta?.token && String(meta.token).trim()) return String(meta.token).trim();
  for (const [key, entry] of Object.entries(instrumentMap)) {
    if (entry.instrument === instrumentName) {
      if (entry.token && String(entry.token).trim()) return String(entry.token).trim();
      const parts = key.split(":", 2);
      if (parts.length === 2 && parts[1].trim()) return parts[1].trim();
    }
  }
  return null;
}

export function classifyQuoteProvenance(value: unknown, source: unknown): OptionProvenanceTag {
  if (typeof value !== "number" || !Number.isFinite(value)) return "UNKNOWN";
  const src = String(source || "").toUpperCase();
  if (!src) return "UNVERIFIED";
  if (src.includes("SYNTHETIC")) return "SYNTHETIC";
  if (src.includes("ANGEL_ONE") || src.includes("BROKER")) return "BROKER_OBSERVED";
  return "UNVERIFIED";
}

export function classifyOptionSpreadAndLiquidity(params: {
  ltp: number | null;
  bid: number | null;
  ask: number | null;
  oi: number | null;
  vol: number | null;
  minPremium?: number;
}): {
  bid: number | null;
  ask: number | null;
  bid_ask_available: boolean;
  spread_points: number | null;
  spread_pct: number | null;
  spread_quality: OptionSpreadQuality;
  liquidity_status: OptionLiquidityStatus;
} {
  const minPremium = params.minPremium ?? 20;
  const bid = params.bid != null && Number.isFinite(params.bid) && params.bid > 0 ? round2(params.bid) : null;
  const ask = params.ask != null && Number.isFinite(params.ask) && params.ask > 0 ? round2(params.ask) : null;
  let bidAskAvailable = false;
  let spreadPoints: number | null = null;
  let spreadPct: number | null = null;
  let spreadQuality: OptionSpreadQuality = "UNAVAILABLE";

  if (bid !== null && ask !== null) {
    bidAskAvailable = true;
    spreadPoints = round2(ask - bid);
    if (ask < bid) {
      spreadQuality = "INVALID_CROSSED";
    } else {
      const mid = (bid + ask) / 2;
      spreadPct = mid > 0 ? round2((spreadPoints / mid) * 100) : null;
      if (spreadPct == null) spreadQuality = "UNAVAILABLE";
      else if (spreadPct <= 1.5) spreadQuality = "TIGHT";
      else if (spreadPct <= 3.5) spreadQuality = "MODERATE";
      else spreadQuality = "WIDE";
    }
  }

  let liquidityStatus: OptionLiquidityStatus = "UNKNOWN";
  if (params.ltp != null && Number.isFinite(params.ltp) && params.ltp > 0) {
    const hasTurnover = (params.vol != null && params.vol > 0) || (params.oi != null && params.oi > 0);
    if (params.ltp < minPremium) {
      liquidityStatus = "THIN_PREMIUM";
    } else if (!hasTurnover) {
      liquidityStatus = "ILLIQUID_ZERO_VOL_OI";
    } else if (spreadQuality === "WIDE" || spreadQuality === "INVALID_CROSSED") {
      liquidityStatus = "ILLIQUID_WIDE_SPREAD";
    } else {
      liquidityStatus = "LIQUID";
    }
  }

  return {
    bid,
    ask,
    bid_ask_available: bidAskAvailable,
    spread_points: spreadPoints,
    spread_pct: spreadPct,
    spread_quality: spreadQuality,
    liquidity_status: liquidityStatus,
  };
}

function roundToTick(price: number, tickSize = 0.05): number {
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.05;
  return Math.round(price / safeTick) * safeTick;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

// Determine bar completion status strictly by wall-clock bucket close (never treat forming bars as confirmed)
export function getBarCompletionStatus(
  barTimestamp: string,
  tf: TimeframeKey,
  nowMs = Date.now()
): "CONFIRMED" | "PARTIAL" {
  const t = Date.parse(barTimestamp);
  if (!Number.isFinite(t)) return "PARTIAL";
  const istOffset = 19_800_000;
  if (tf === "1M") {
    const d = new Date(t + istOffset);
    const nextMonthIst = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0, 0);
    return nowMs >= nextMonthIst - istOffset ? "CONFIRMED" : "PARTIAL";
  }
  if (tf === "1W") {
    return nowMs >= t + 7 * 86_400_000 ? "CONFIRMED" : "PARTIAL";
  }
  if (tf === "1D") {
    const dBar = new Date(t + istOffset);
    const dNow = new Date(nowMs + istOffset);
    const barDay = `${dBar.getUTCFullYear()}-${dBar.getUTCMonth()}-${dBar.getUTCDate()}`;
    const nowDay = `${dNow.getUTCFullYear()}-${dNow.getUTCMonth()}-${dNow.getUTCDate()}`;
    if (barDay !== nowDay) return t < nowMs ? "CONFIRMED" : "PARTIAL";
    const istMin = dNow.getUTCHours() * 60 + dNow.getUTCMinutes();
    return istMin >= 15 * 60 + 30 ? "CONFIRMED" : "PARTIAL";
  }
  const stepMin =
    tf === "4h" ? 240 : tf === "1h" ? 60 : tf === "30m" ? 30 : tf === "15m" ? 15 : tf === "5m" ? 5 : tf === "3m" ? 3 : 1;
  return nowMs >= t + stepMin * 60_000 ? "CONFIRMED" : "PARTIAL";
}

// Resample ticks or sub-bars into N-minute / Daily / Weekly / Monthly OHLC bars cleanly with tick dedup
export function resampleBars(rows: RawRow[], minutes: number): RawRow[] {
  if (!rows.length) return [];
  const msStep = minutes * 60 * 1000;
  const deduped = new Map<string, RawRow>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    const seq = (r as any).sequence ?? "";
    const k = `${r.instrument || ""}|${r.asset_class || ""}|${t}|${r.close}|${r.volume ?? "null"}|${seq}`;
    if (!deduped.has(k)) {
      deduped.set(k, r);
    }
  }
  const ordered = Array.from(deduped.values()).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const buckets = new Map<number, RawRow>();
  for (const r of ordered) {
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    let b: number;
    if (minutes >= 43200) {
      // Monthly bucket aligned to 1st of month 00:00 IST
      const istMs = t + 19_800_000;
      const d = new Date(istMs);
      d.setUTCDate(1);
      d.setUTCHours(0, 0, 0, 0);
      b = d.getTime() - 19_800_000;
    } else if (minutes >= 10080) {
      // Weekly bucket aligned to Monday 00:00 IST
      const istMs = t + 19_800_000;
      const d = new Date(istMs);
      const day = d.getUTCDay(); // 0=Sun..6=Sat
      const diffToMon = (day + 6) % 7;
      d.setUTCDate(d.getUTCDate() - diffToMon);
      d.setUTCHours(0, 0, 0, 0);
      b = d.getTime() - 19_800_000;
    } else if (minutes >= 1440) {
      // Daily bucket aligned to IST trading day
      const istMs = t + 19_800_000;
      const d = new Date(istMs);
      d.setUTCHours(0, 0, 0, 0);
      b = d.getTime() - 19_800_000;
    } else if (minutes >= 30) {
      // Intraday 30m/60m/4h buckets aligned to NSE session anchor 09:15 IST when >= 09:15 IST
      const istMs = t + 19_800_000;
      const d = new Date(istMs);
      d.setUTCHours(9, 15, 0, 0);
      const sessionOpenUtc = d.getTime() - 19_800_000;
      if (t >= sessionOpenUtc) {
        b = sessionOpenUtc + Math.floor((t - sessionOpenUtc) / msStep) * msStep;
      } else {
        b = Math.floor(t / msStep) * msStep;
      }
    } else {
      b = Math.floor(t / msStep) * msStep;
    }
    const hi = r.high ?? r.close;
    const lo = r.low ?? r.close;
    const op = r.open ?? r.close;
    const isSpot = String(r.asset_class || "").toUpperCase() === "SPOT";
    const incomingVol = isSpot ? null : safeFiniteNumber(r.volume);
    const incomingOi = isSpot ? null : safeFiniteNumber(r.oi);
    const incomingBid = isSpot ? null : safeFiniteNumber(r.bid);
    const incomingAsk = isSpot ? null : safeFiniteNumber(r.ask);
    const existing = buckets.get(b);
    if (!existing) {
      buckets.set(b, {
        ...r,
        timestamp: new Date(b).toISOString(),
        open: op,
        high: hi,
        low: lo,
        close: r.close,
        volume: incomingVol,
        oi: incomingOi,
        bid: incomingBid,
        ask: incomingAsk,
      });
    } else {
      existing.high = Math.max(existing.high ?? existing.close, hi);
      existing.low = Math.min(existing.low ?? existing.close, lo);
      existing.close = r.close;
      if (isSpot) {
        existing.volume = null;
        existing.oi = null;
        existing.bid = null;
        existing.ask = null;
      } else {
        if (incomingVol !== null) {
          existing.volume = existing.volume == null ? incomingVol : existing.volume + incomingVol;
        }
        if (incomingOi !== null) existing.oi = incomingOi;
        if (incomingBid !== null) existing.bid = incomingBid;
        if (incomingAsk !== null) existing.ask = incomingAsk;
      }
    }
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);
}

export function buildDeterministicCandles(
  rows: RawRow[],
  tf: TimeframeKey,
  nowMs = Date.now()
): { candles: RawRow[]; revisions: BarRevisionEvent[]; duplicates_dropped: number } {
  const tfMin: Record<TimeframeKey, number> = {
    "1m": 1,
    "3m": 3,
    "5m": 5,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "4h": 240,
    "1D": 1440,
    "1W": 10080,
    "1M": 43200,
  };
  const seen = new Set<string>();
  let duplicatesDropped = 0;
  let lastSeenTs = -Infinity;
  const revisions: BarRevisionEvent[] = [];
  const priorBarClose = new Map<string, number>();

  for (const r of rows) {
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    const seq = (r as any).sequence ?? "";
    const dk = `${r.instrument || ""}|${r.asset_class || ""}|${t}|${r.close}|${r.volume ?? "null"}|${seq}`;
    if (seen.has(dk)) {
      duplicatesDropped++;
      continue;
    }
    seen.add(dk);
    if (t < lastSeenTs) {
      const barBucket = resampleBars([r], tfMin[tf])[0];
      if (barBucket) {
        const prev = priorBarClose.get(barBucket.timestamp) ?? r.close;
        revisions.push(
          emitBarRevisionEvent({
            instrument: r.instrument,
            assetClass: r.asset_class,
            timeframe: tf,
            barTime: barBucket.timestamp,
            prevClose: prev,
            nextClose: r.close,
            receivedAt: r.receive_time || new Date(nowMs).toISOString(),
          })
        );
      }
    } else {
      lastSeenTs = t;
    }
    const bucket = resampleBars([r], tfMin[tf])[0];
    if (bucket) priorBarClose.set(bucket.timestamp, r.close);
  }

  const revisedSet = new Set(revisions.map((rev) => rev.bar_time));
  const candles = resampleBars(rows, tfMin[tf]).map((c) => ({
    ...c,
    bar_status: getBarCompletionStatus(c.timestamp, tf, nowMs),
    revised_from_late_tick: revisedSet.has(c.timestamp) ? true : undefined,
  }));
  return { candles, revisions, duplicates_dropped: duplicatesDropped };
}

class MemoryStore {
  rawEvents: RawRow[] = [];
  researchEvents: ResearchEvent[] = [];
  lifecycle: Array<Record<string, unknown>> = [];
  depthEvents: DepthSnapshot[] = [];
  configVersions: Array<Record<string, unknown>> = [];
  activeSignals: Array<Record<string, unknown>> = [];
  sentSignalIds = new Set<string>();
  private psychologyVersionsRegistered = false;
  private lastTrapStates = new Map<string, string>();

  riskSettings: RiskSettings = {
    capital: 500000,
    risk_percent: 0.5,
    estimated_cost_per_lot: 40,
    slippage_per_unit: 2,
    quantity_sizing: "ENABLED",
  };

  credentials: Partial<CredentialsMap> = {};
  session: {
    jwt?: string;
    refresh?: string;
    feed?: string;
    client_code?: string;
    created_at?: string;
  } | null = null;

  connectionStatus: Record<string, unknown> = {
    state: "NOT_STARTED",
    message: "No dashboard connection attempt yet.",
  };

  streamStatus: Record<string, unknown> = {
    state: "NOT_CONFIGURED",
    ws_lifecycle_state: "DISCONNECTED",
  };

  liveStatus: Record<string, unknown> = {
    state: "NOT_STARTED",
  };

  historyStatus: Record<string, unknown> = {
    state: "NO_HISTORY",
    message: "Historical candles have not been synced yet.",
  };

  historyPayload: {
    source?: string;
    instrument?: string;
    interval?: string;
    fromdate?: string;
    todate?: string;
    fetched_at?: string;
    candles: RawRow[];
  } | null = null;

  futuresHistoryCandles: RawRow[] = [];
  mtfHistory: Record<string, Partial<Record<TimeframeKey, RawRow[]>>> = {};

  greeksSnapshot: Record<string, unknown> = {
    state: "NOT_REQUESTED",
    contracts: [],
  };

  instrumentMap: Record<string, InstrumentMeta> = {};
  instrumentIdentities: Record<string, InstrumentIdentity> = {};
  activeMasterVersion = "UNVERSIONED";
  activeMasterProvenance = "REGISTRY";
  tokensList: TokenGroup[] = [];

  liveSeries: MarketSeries[] = [];
  liveLatest: Array<Record<string, unknown>> = [];
  liveDepth: Array<{ instrument: string; snapshots: DepthSnapshot[] }> = [];

  researchExports: Record<string, unknown> = {};
  historyResearchExports: Record<string, unknown> = {};
  engineReport: EngineReport | null = null;
  historyEngineReport: EngineReport | null = null;

  brokerOperationInFlight = false;
  connectionWorkerInFlight = false;
  historyWorkerInFlight = false;
  streamRunning = false;
  userStopped = false;

  lifecycleTransitions: LifecycleTransitionRecord[] = [];
  provisionalPatterns: ProvisionalDiscoveryCandidate[] = [];
  regimeTransitions: RegimeTransitionRecord[] = [];
  lastRegimeSnapshot: Record<string, { trend: string; range: string; volatility: string; session: string }> = {};
  quarantinedRecords: QuarantinedRecord[] = [];
  barRevisions: BarRevisionEvent[] = [];
  alertsPaused = false;
  externalFeedPayload: ExternalFeedsIngestPayload = createEmptyExternalPayload();
  nifty500Members: Nifty500MemberRecord[] = [];
  nifty500UniverseVersion = "2026.12-bundled-500";
  nifty500UniverseSource = "BUNDLED_NIFTY_500_UNIVERSE";
  nifty500WeightDisclosure = "";
  nifty500Validation: Nifty500UniverseValidation | undefined = undefined;
  mcxContracts: McxContractMeta[] = [];
  mcxContractsSource = "BUNDLED_MCX_DEFAULT_SPECS";
  tickTelemetry: TickTelemetryCounters = {
    received_packets: 0,
    decoded_packets: 0,
    recognized_instrument_packets: 0,
    valid_price_ticks: 0,
    valid_ticks: 0,
    accepted_ticks: 0,
    rejected_ticks: 0,
    duplicate_ticks: 0,
    out_of_order_ticks: 0,
    persistence_attempted: 0,
    persisted_ticks: 0,
    persisted_raw_ticks: 0,
    failed_writes: 0,
    reconnect_count: 0,
    sampled_records: 0,
    dropped_records: 0,
    sequence_gaps_detected: 0,
    raw_packets_captured: 0,
    last_packet_at: null,
    last_valid_tick_time: null,
    last_accepted_at: null,
    last_persisted_tick_time: null,
    last_rejected_at: null,
  };
  tickRejections: TickRejectionRecord[] = [];
  rawPacketCaptures: RawPacketCaptureRecord[] = [];
  ingestionGaps: IngestionGapRecord[] = [];
  subscriptionConfirmations: SubscriptionConfirmationRecord[] = [];
  subscriptionCoverage: SubscriptionCoverageSummary = {
    generated_at: new Date().toISOString(),
    broker_session_active: false,
    ws_connected: false,
    tier1_core_subscribed: 0,
    tier2_priority_subscribed: 0,
    tier3_universe_subscribed: 0,
    total_subscribed_tokens: 0,
    unresolved_tokens_count: 500,
    missing_symbols_sample: [],
    backfill_queue_depth: 0,
    backfill_completed_count: 0,
    backfill_failed_count: 0,
    rate_limit_throttle_events: 0,
    depth_entitlement_claimed: false,
    note: "Awaiting SmartAPI token resolution and subscription activation.",
  };
  engineExecutionCounts: Record<string, EngineTelemetryState> = {};
  private pendingEngineLedgerQueue: EngineExecutionLedgerRecord[] = [];
  nifty500MembershipHistory: Nifty500MembershipHistoryRecord[] = [];
  sectorIndexWeights: SectorIndexWeightRecord[] = [];
  commoditySessionMetadata: CommoditySessionMetadataRecord[] = [];
  crossAssetSyncAudits: CrossAssetSyncAuditRecord[] = [];
  feedEntitlementStatuses: FeedEntitlementRecord[] = [];
  engineExecutionLedger: EngineExecutionLedgerRecord[] = [];
  telegramRegressionLedger: TelegramRegressionRecord[] = [];
  nifty500BatchCursor = 0;
  nifty500EvaluatedByInstrument = new Map<string, { evaluated_at: string; snapshot: ConstituentStockSnapshot }>();
  nifty500LastBatchRun: Nifty500BatchRunSummary | null = null;
  private lastCrossAssetAuditByUnderlying = new Map<string, { tsMs: number; key: string }>();
  lastAcceptedQuoteStateByInstrument = new Map<
    string,
    { epochMs: number; seq: number | null; price: number; volume?: number | null; oi?: number | null }
  >();
  greeksHistoryBySym: Record<
    string,
    Array<{
      updated_at: string;
      atm_strike: number | null;
      atm_iv: number | null;
      max_ce_strike: number | null;
      max_pe_strike: number | null;
    }>
  > = {};
  private lastObjectState = new Map<string, string>();
  private historicalScenariosSynced = new Set<string>();
  private dataMutationVersion = 0;
  private lastCpuSample = process.cpuUsage();
  private lastCpuWallMs = Date.now();
  private lastCpuPct = 0;
  private integrityDiskCache: {
    checkedAtMs: number;
    integrity: { ok: boolean; result: string; size_bytes: number };
    diskBytes: number;
  } | null = null;
  private calibrationCache = new Map<
    string,
    { key: string; value: ReturnType<typeof runWalkForwardThresholdCalibration> }
  >();
  private decisionCache = new Map<
    string,
    { key: string; cachedAtMs: number; value: CompiledDecision }
  >();
  private scenarioIntelCache = new Map<
    string,
    { key: string; cachedAtMs: number; value: Record<string, unknown> }
  >();
  prevOptionChainBySym: Record<
    string,
    {
      map: Map<number, { ce_oi: number | null; pe_oi: number | null }>;
      max_ce_strike: number | null;
      max_pe_strike: number | null;
      atm_iv: number | null;
    }
  > = {};
  ivHistoryBySym: Record<string, number[]> = {};

  invalidateEngineCaches(clearDiskCache = false): void {
    this.dataMutationVersion += 1;
    this.decisionCache.clear();
    this.scenarioIntelCache.clear();
    if (clearDiskCache) {
      this.integrityDiskCache = null;
    }
  }

  constructor() {
    this.hydrateFromEnvAndFiles();
  }

  private hydrateFromEnvAndFiles() {
    ensureAppDirectories(appPaths);
    const dotEnv = parseLocalEnvFile(DOTENV_FILE);
    const fileEnv = parseLocalEnvFile(CREDENTIALS_FILE);
    const legacyDbCreds = db.getKv<Partial<CredentialsMap>>("credentials_local") || {};
    secretsStore.migrateLegacyCredentials({
      legacyKvCredentials: legacyDbCreds,
      purgeLegacyKv: () => db.deleteKv("credentials_local"),
    });
    for (const key of ENV_KEYS) {
      const val =
        secretsStore.getSecret(key as SecretKeyName) ||
        process.env[key] ||
        dotEnv[key] ||
        fileEnv[key] ||
        legacyDbCreds[key];
      if (val) {
        this.credentials[key] = val;
        process.env[key] = val;
      }
    }
    const savedRisk =
      db.getKv<Partial<RiskSettings>>("risk_settings") ||
      safeReadJson<Partial<RiskSettings>>(RISK_SETTINGS_FILE);
    if (savedRisk) {
      try {
        this.riskSettings = formatPublicRisk(savedRisk);
      } catch {
        // ignore malformed file
      }
    }

    // Hydrate persisted raw events, depth events, research events, active signals, quarantine, and alert pause
    this.rawEvents = db.loadRecentRawEvents(5000);
    this.depthEvents = db.loadRecentDepthEvents(500);
    this.researchEvents = db.loadRecentResearchEvents(1000);
    this.quarantinedRecords = db.loadQuarantinedRecords(100);
    this.lifecycleTransitions = db.loadLifecycleTransitions(200);
    for (const tr of this.lifecycleTransitions) {
      this.lastObjectState.set(`${tr.object_type}:${tr.object_id}`, tr.next_state);
    }
    this.regimeTransitions = db.loadRegimeTransitions(100);
    this.barRevisions = db.loadBarRevisions(100);
    this.provisionalPatterns = db.loadProvisionalDiscoveries(50);
    this.alertsPaused = Boolean(db.getKv<boolean>("alerts_paused"));
    this.hydrateAlertAndSignalState();

    const savedFutHist = db.getKv<RawRow[]>("futures_history_candles");
    if (Array.isArray(savedFutHist) && savedFutHist.length) {
      this.futuresHistoryCandles = savedFutHist;
    }

    const savedHistory =
      db.loadHistoryCandles("BANKNIFTY-SPOT", "FIVE_MINUTE") ||
      safeReadJson<typeof this.historyPayload>(path.join(DATA_DIR, "history/banknifty_5minute.json"));
    if (savedHistory && Array.isArray(savedHistory.candles) && savedHistory.candles.length) {
      this.historyPayload = savedHistory;
      this.setMtfHistory("BANKNIFTY-SPOT", "5m", savedHistory.candles);
      this.setMtfHistory("BANKNIFTY-SPOT", "15m", resampleBars(savedHistory.candles, 15));
      this.setMtfHistory("BANKNIFTY-SPOT", "30m", resampleBars(savedHistory.candles, 30));
      this.setMtfHistory("BANKNIFTY-SPOT", "1h", resampleBars(savedHistory.candles, 60));
      this.setMtfHistory("BANKNIFTY-SPOT", "4h", resampleBars(savedHistory.candles, 240));
      this.ingestCandlesToPipeline(savedHistory.candles, true);
    }

    const savedHistoryStatus =
      db.getKv<Record<string, unknown>>("history_status") ||
      safeReadJson<Record<string, unknown>>(path.join(DATA_DIR, "history/history_status.json"));
    if (savedHistoryStatus) {
      this.historyStatus = savedHistoryStatus;
    }
    const savedMap = safeReadJson<Record<string, InstrumentMeta>>(
      path.join(ROOT, "config/smartapi_instruments.json")
    );
    if (savedMap) {
      this.instrumentMap = savedMap;
    }
    const savedTokens = safeReadJson<TokenGroup[]>(
      path.join(ROOT, "config/smartapi_tokens.json")
    );
    if (savedTokens) {
      this.tokensList = savedTokens;
    }

    // Hydrate ALL persisted historical series (Spot, Near/Next Futures, Options & Equities)
    const seriesIndex = db.listAvailableHistorySeries();
    const hydrateSet = new Set<string>(["BANKNIFTY-SPOT", "NIFTY-SPOT"]);
    for (const meta of Object.values(this.instrumentMap)) {
      hydrateSet.add(meta.instrument);
    }
    for (const s of seriesIndex) {
      hydrateSet.add(s.instrument);
    }
    for (const inst of hydrateSet) {
      const c1 = db.loadHistoryCandles(inst, "ONE_MINUTE")?.candles;
      if (c1?.length) this.setMtfHistory(inst, "1m", c1);
      const c3 = db.loadHistoryCandles(inst, "THREE_MINUTE")?.candles;
      if (c3?.length) this.setMtfHistory(inst, "3m", c3);
      const c5 = db.loadHistoryCandles(inst, "FIVE_MINUTE")?.candles;
      if (c5?.length) {
        this.setMtfHistory(inst, "5m", c5);
        this.setMtfHistory(inst, "15m", resampleBars(c5, 15));
        this.setMtfHistory(inst, "30m", resampleBars(c5, 30));
        this.setMtfHistory(inst, "1h", resampleBars(c5, 60));
        this.setMtfHistory(inst, "4h", resampleBars(c5, 240));
      }
      const c1d = db.loadHistoryCandles(inst, "ONE_DAY")?.candles;
      if (c1d?.length) {
        this.setMtfHistory(inst, "1D", c1d);
        this.setMtfHistory(inst, "1W", resampleBars(c1d, 7 * 24 * 60));
      }
    }

    const savedGreeks =
      db.getKv<Record<string, unknown>>("greeks_snapshot") ||
      safeReadJson<Record<string, unknown>>(path.join(DATA_DIR, "live/option_greeks.json"));
    if (savedGreeks && Array.isArray(savedGreeks.contracts)) {
      this.greeksSnapshot = { state: "AVAILABLE", ...savedGreeks };
    }

    const savedIvHist = db.getKv<Record<string, number[]>>("iv_history_by_sym");
    if (savedIvHist && typeof savedIvHist === "object") {
      this.ivHistoryBySym = savedIvHist;
    }
    const savedGreeksHist = db.getKv<typeof this.greeksHistoryBySym>("greeks_history_by_sym");
    if (savedGreeksHist && typeof savedGreeksHist === "object") {
      this.greeksHistoryBySym = savedGreeksHist;
    }
    const savedExternalFeeds = db.getKv<ExternalFeedsIngestPayload>("external_feeds_payload");
    if (savedExternalFeeds && typeof savedExternalFeeds === "object") {
      this.externalFeedPayload = sanitizeExternalIngestPayload(savedExternalFeeds);
    }
    const savedPrevChain = db.getKv<
      Record<
        string,
        {
          rows: Array<[number, { ce_oi: number | null; pe_oi: number | null }]>;
          max_ce_strike: number | null;
          max_pe_strike: number | null;
          atm_iv: number | null;
        }
      >
    >("prev_option_chain_by_sym");
    if (savedPrevChain && typeof savedPrevChain === "object") {
      for (const [symKey, val] of Object.entries(savedPrevChain)) {
        if (val && Array.isArray(val.rows)) {
          this.prevOptionChainBySym[symKey] = {
            map: new Map(val.rows),
            max_ce_strike: val.max_ce_strike ?? null,
            max_pe_strike: val.max_pe_strike ?? null,
            atm_iv: val.atm_iv ?? null,
          };
        }
      }
    }

    // Rehydrate recent live ticks & latest quotes from SQLite raw_events for immediate tick/candle continuity
    this.rehydrateLiveSeriesFromRawEvents();

    // Auto-seed portable inbuilt market condition library if empty on fresh install
    if (db.loadMarketConditions(false).length === 0) {
      this.seedInbuiltMarketConditions(false);
    }

    // Ensure 300+ multi-regime tested & confirmed scenario benchmarks exist in SQLite
    this.ensureMinimumScenarioSuite(320);

    // Hydrate Phase 2 tick rejections, Phase 3 NIFTY 500 universe master, Phase 4 MCX contracts & all 8 ledger tables
    this.tickRejections = db.loadTickRejections(200);
    this.nifty500MembershipHistory = db.loadNifty500MembershipHistory(600);
    this.sectorIndexWeights = db.loadSectorIndexWeights();
    this.commoditySessionMetadata = db.loadCommoditySessionMetadata();
    const persistedSubCov = db.loadLatestSubscriptionCoverage();
    if (persistedSubCov) {
      this.subscriptionCoverage = persistedSubCov;
    } else {
      db.saveSubscriptionCoverage(this.subscriptionCoverage);
    }
    this.crossAssetSyncAudits = db.loadCrossAssetSyncAudits(100);
    this.feedEntitlementStatuses = db.loadFeedEntitlementStatuses();
    this.engineExecutionLedger = db.loadEngineExecutionLedger(200);
    this.telegramRegressionLedger = db.loadTelegramRegressionLedger(100);
    const savedBatchMeta = db.getKv<{ next_cursor?: number; last_batch_run?: Nifty500BatchRunSummary | null }>("nifty500_batch_status");
    if (savedBatchMeta) {
      if (typeof savedBatchMeta.next_cursor === "number" && Number.isFinite(savedBatchMeta.next_cursor)) {
        this.nifty500BatchCursor = Math.max(0, savedBatchMeta.next_cursor);
      }
      if (savedBatchMeta.last_batch_run) {
        this.nifty500LastBatchRun = savedBatchMeta.last_batch_run;
      }
    }

    const cfgForUniverse = loadConfig();
    const uLoad = loadConfiguredNifty500Universe(ROOT, cfgForUniverse.nifty500_universe_file);
    this.nifty500Members = uLoad.members;
    this.nifty500UniverseVersion = uLoad.version;
    this.nifty500UniverseSource = uLoad.source;
    this.nifty500WeightDisclosure = uLoad.weight_disclosure;
    this.nifty500Validation = uLoad.validation;
    db.saveUniverseMembers(this.nifty500Members, this.nifty500UniverseVersion, {
      source: this.nifty500UniverseSource,
      checksum_sha256: uLoad.validation.checksum_sha256,
      source_timestamp: uLoad.validation.source_timestamp,
      imported_at: uLoad.validation.imported_at,
      official_source_verified: uLoad.validation.official_source_verified,
    });
    this.persistNifty500MembershipAndSectorWeights("INITIAL");

    const mcxLoad = loadConfiguredMcxContracts(ROOT, cfgForUniverse.mcx_contracts_file);
    this.mcxContracts = mcxLoad.contracts;
    this.mcxContractsSource = mcxLoad.source;
    db.saveMcxContracts(this.mcxContracts);
    this.persistCommoditySessionsMetadata();
    this.refreshFeedEntitlements();

    this.noteEngineExecution("E00", true, {
      instrument_id: `${Object.keys(this.instrumentMap).length}_CONTRACTS|N500:${this.nifty500Members.length}|MCX:${this.mcxContracts.length}`,
      asset_class: "SYSTEM",
      timeframe: "INIT",
      dependency_status: "ACTIVE",
    });
    const initIntegrity = db.integrityCheck();
    this.noteEngineExecution("E26", initIntegrity.ok, {
      instrument_id: cfgForUniverse.version,
      asset_class: "SYSTEM",
      timeframe: "INIT",
      dependency_status: initIntegrity.ok ? "SQLITE_OK" : "SQLITE_ERROR",
      error: initIntegrity.ok ? undefined : initIntegrity.result,
    });

    // Populate initial E00-E36 engine registry & persist ONLY genuinely executed ledger records
    this.refreshStartupEngineReport();
  }

  getStoragePolicy(): StoragePolicyConfig {
    const cfg = loadConfig();
    const sp: Partial<StoragePolicyConfig> = cfg.storage_policy || {};
    return {
      spot_fut_raw_tick_ms: sp.spot_fut_raw_tick_ms ?? 1000,
      options_raw_tick_ms: sp.options_raw_tick_ms ?? 5000,
      equity_raw_tick_ms: sp.equity_raw_tick_ms ?? 5000,
      commodity_raw_tick_ms: sp.commodity_raw_tick_ms ?? 2000,
      depth_save_ms: sp.depth_save_ms ?? 5000,
      persist_every_raw_tick_audit: sp.persist_every_raw_tick_audit !== false,
      raw_events_memory_cap: sp.raw_events_memory_cap ?? 15000,
      live_series_max_points: sp.live_series_max_points ?? 1200,
    };
  }

  updateStoragePolicy(patch: Partial<StoragePolicyConfig>): StoragePolicyConfig {
    const cur = this.getStoragePolicy();
    const next: StoragePolicyConfig = {
      spot_fut_raw_tick_ms: Math.max(0, Math.min(60_000, Number(patch.spot_fut_raw_tick_ms ?? cur.spot_fut_raw_tick_ms))),
      options_raw_tick_ms: Math.max(0, Math.min(60_000, Number(patch.options_raw_tick_ms ?? cur.options_raw_tick_ms))),
      equity_raw_tick_ms: Math.max(0, Math.min(60_000, Number(patch.equity_raw_tick_ms ?? cur.equity_raw_tick_ms))),
      commodity_raw_tick_ms: Math.max(0, Math.min(60_000, Number(patch.commodity_raw_tick_ms ?? cur.commodity_raw_tick_ms))),
      depth_save_ms: Math.max(0, Math.min(60_000, Number(patch.depth_save_ms ?? cur.depth_save_ms))),
      persist_every_raw_tick_audit:
        typeof patch.persist_every_raw_tick_audit === "boolean"
          ? patch.persist_every_raw_tick_audit
          : cur.persist_every_raw_tick_audit,
      raw_events_memory_cap: Math.max(1000, Math.min(100_000, Number(patch.raw_events_memory_cap ?? cur.raw_events_memory_cap))),
      live_series_max_points: Math.max(120, Math.min(10_000, Number(patch.live_series_max_points ?? cur.live_series_max_points))),
    };
    const nextOverride: Record<string, unknown> = {
      ...(db.getKv<Record<string, unknown>>("research_config_override") || {}),
      storage_policy: next,
    };
    db.setKv("research_config_override", nextOverride);
    this.invalidateEngineCaches(false);
    return this.getStoragePolicy();
  }

  recordTickRejection(rec: TickRejectionRecord): void {
    this.tickRejections.unshift(rec);
    if (this.tickRejections.length > 500) {
      this.tickRejections.length = 500;
    }
    this.tickTelemetry.last_rejected_at = rec.received_at || rec.timestamp;
    db.recordTickRejection({
      rejection_id: rec.rejection_id,
      timestamp: rec.timestamp,
      exchange: rec.exchange || "UNKNOWN",
      symbol_token: rec.symbol_token || rec.token || "",
      instrument: rec.instrument,
      reason: rec.reason,
      classification: rec.classification,
      exchange_timestamp_raw: rec.exchange_timestamp_raw ?? rec.raw_exchange_ts ?? null,
      local_sequence: rec.local_sequence,
    });
  }

  updateSubscriptionCoverage(summary: SubscriptionCoverageSummary): void {
    this.subscriptionCoverage = summary;
    db.saveSubscriptionCoverage(summary);
  }

  recordRawPacketCapture(rec: RawPacketCaptureRecord): void {
    this.rawPacketCaptures.unshift(rec);
    if (this.rawPacketCaptures.length > 500) {
      this.rawPacketCaptures.length = 500;
    }
    this.tickTelemetry.raw_packets_captured += 1;
  }

  recordIngestionGap(gap: IngestionGapRecord): void {
    this.ingestionGaps.unshift(gap);
    if (this.ingestionGaps.length > 500) {
      this.ingestionGaps.length = 500;
    }
    this.tickTelemetry.sequence_gaps_detected += 1;
  }

  markIngestionGapsRecovered(instrument: string, backfillSource: string): number {
    let recovered = 0;
    for (const g of this.ingestionGaps) {
      if (g.instrument === instrument && !g.recovered) {
        g.recovered = true;
        g.backfill_source = backfillSource;
        g.verified_complete = true;
        recovered += 1;
      }
    }
    return recovered;
  }

  recordSubscriptionConfirmation(rec: SubscriptionConfirmationRecord): void {
    const idx = this.subscriptionConfirmations.findIndex((c) => c.correlation_id === rec.correlation_id);
    if (idx >= 0) {
      this.subscriptionConfirmations[idx] = rec;
    } else {
      this.subscriptionConfirmations.unshift(rec);
    }
    if (this.subscriptionConfirmations.length > 100) {
      this.subscriptionConfirmations.length = 100;
    }
  }

  private persistNifty500MembershipAndSectorWeights(defaultAction: "INITIAL" | "ADDED" | "UPDATED" = "INITIAL"): void {
    const nowIso = new Date().toISOString();
    const existingKeys = new Set(
      this.nifty500MembershipHistory.map((h) => `${h.index_id}:${h.nse_symbol}:${h.effective_date}:${h.action}`)
    );
    const historyToAdd: Nifty500MembershipHistoryRecord[] = [];
    for (const m of this.nifty500Members) {
      const eff = m.membership_effective_date || nowIso.slice(0, 10);
      const act = this.nifty500MembershipHistory.length === 0 ? defaultAction : "UPDATED";
      const k = `${m.index_id}:${m.nse_symbol}:${eff}:${act}`;
      if (!existingKeys.has(k) && (this.nifty500MembershipHistory.length === 0 || defaultAction !== "INITIAL")) {
        historyToAdd.push({
          event_id: `MEM_${m.index_id}_${m.nse_symbol}_${eff}_${act}`,
          index_id: m.index_id,
          nse_symbol: m.nse_symbol,
          action: act,
          effective_date: eff,
          source: m.source || this.nifty500UniverseSource,
          recorded_at: nowIso,
        });
      }
    }
    if (historyToAdd.length) {
      db.saveNifty500MembershipHistory(historyToAdd);
      this.nifty500MembershipHistory = db.loadNifty500MembershipHistory(600);
    }

    const bySector = new Map<string, { count: number; totalWeight: number; hasWeight: boolean; source: SectorIndexWeightRecord["weight_source"] }>();
    for (const m of this.nifty500Members) {
      const sec = m.sector || "UNCLASSIFIED";
      const cur = bySector.get(sec) || { count: 0, totalWeight: 0, hasWeight: false, source: m.weight_source };
      cur.count += 1;
      if (typeof m.index_weight === "number" && Number.isFinite(m.index_weight)) {
        cur.totalWeight += m.index_weight;
        cur.hasWeight = true;
      }
      if (m.weight_source === "OFFICIAL") cur.source = "OFFICIAL";
      bySector.set(sec, cur);
    }
    const sectorWeights: SectorIndexWeightRecord[] = Array.from(bySector.entries()).map(([sector, info]) => ({
      sector,
      index_id: "NIFTY_500",
      member_count: info.count,
      total_weight: info.hasWeight ? round2(info.totalWeight) : null,
      weight_source: info.source,
      updated_at: nowIso,
    }));
    if (sectorWeights.length) {
      db.saveSectorIndexWeights(sectorWeights);
      this.sectorIndexWeights = db.loadSectorIndexWeights();
    }
  }

  private persistCommoditySessionsMetadata(): void {
    if (!this.mcxContracts.length) return;
    const nowIso = new Date().toISOString();
    const seen = new Set<string>();
    const sessions: CommoditySessionMetadataRecord[] = [];
    for (const c of this.mcxContracts) {
      const key = c.base_commodity || c.symbol;
      if (seen.has(key)) continue;
      seen.add(key);
      const sess = c.trading_session || "09:00-23:30 IST";
      const m = sess.match(/(\d{2}:\d{2})\s*[-–]\s*(\d{2}:\d{2})/);
      sessions.push({
        commodity: key,
        trading_session: sess,
        morning_open: m?.[1] || "09:00",
        evening_close: m?.[2] || "23:30",
        timezone: "Asia/Kolkata",
        updated_at: nowIso,
      });
    }
    db.saveCommoditySessionMetadata(sessions);
    this.commoditySessionMetadata = db.loadCommoditySessionMetadata();
  }

  getSubscriptionCoverageReport(): SubscriptionCoverageSummary {
    return {
      ...this.subscriptionCoverage,
      broker_session_active: Boolean(this.session?.jwt),
      ws_connected: this.streamStatus.state === "CONNECTED",
    };
  }

  getNifty500UniverseReport(): {
    report: Nifty500UniverseBreadthReport;
    snapshots: ReturnType<typeof buildNifty500CoverageAndBreadth>["snapshots"];
  } {
    const tokenByInst = new Map<string, string>();
    for (const [k, meta] of Object.entries(this.instrumentMap)) {
      const tok = k.includes(":") ? k.split(":", 2)[1] : k;
      if (meta.instrument && tok) tokenByInst.set(meta.instrument, tok);
    }
    const { snapshots, report } = buildNifty500CoverageAndBreadth({
      members: this.nifty500Members,
      universeVersion: this.nifty500UniverseVersion,
      universeSource: this.nifty500UniverseSource,
      weightDisclosure: this.nifty500WeightDisclosure,
      validation: this.nifty500Validation,
      liveLatest: this.liveLatest,
      mtfHistory: this.mtfHistory as Record<string, Record<string, RawRow[]>>,
      instrumentTokensByInstrument: tokenByInst,
      subscriptionCoverage: this.getSubscriptionCoverageReport(),
      staleAfterSeconds: STALE_AFTER_SECONDS,
    });
    return { report, snapshots };
  }

  importNifty500Universe(
    rawOrNormalizedMembers: Array<Record<string, unknown>> | Nifty500MemberRecord[],
    meta?: {
      version?: string;
      source?: string;
      weight_disclosure?: string;
      source_timestamp?: string;
      official_verified?: boolean;
    }
  ): {
    count: number;
    version: string;
    source: string;
    weight_source: Nifty500UniverseBreadthReport["weight_source"];
    validation: Nifty500UniverseValidation;
  } {
    const version = meta?.version || `imported-${new Date().toISOString().slice(0, 10)}`;
    const source = meta?.source || "USER_IMPORTED_NIFTY500";
    const { members, validation } = validateAndNormalizeNifty500Members(
      rawOrNormalizedMembers as Array<Record<string, unknown>>,
      {
        version,
        source,
        source_timestamp: meta?.source_timestamp,
        official_verified: meta?.official_verified,
      }
    );
    this.nifty500Members = members;
    this.nifty500UniverseVersion = version;
    this.nifty500UniverseSource = source;
    this.nifty500Validation = validation;
    const hasProxy = members.some((m) => m.weight_source === "PROXY");
    const hasUnknown = members.some((m) => m.weight_source === "UNKNOWN");
    this.nifty500WeightDisclosure =
      meta?.weight_disclosure ||
      (validation.official_source_verified
        ? `Verified OFFICIAL NIFTY 500 weights active (sum=${validation.total_weight_sum ?? "--"}%).`
        : hasProxy
        ? "Contains PROXY weights; supply verified official NSE NIFTY 500 weights for exact index contribution."
        : hasUnknown
        ? "Weight provenance is UNKNOWN/unverified; weighted breadth cannot be treated as OFFICIAL."
        : "Imported NIFTY 500 universe active.");
    db.saveUniverseMembers(this.nifty500Members, this.nifty500UniverseVersion, {
      replaceExisting: true,
      source: this.nifty500UniverseSource,
      checksum_sha256: validation.checksum_sha256,
      source_timestamp: validation.source_timestamp,
      imported_at: validation.imported_at,
      official_source_verified: validation.official_source_verified,
    });
    this.persistNifty500MembershipAndSectorWeights("UPDATED");
    this.nifty500BatchCursor = 0;
    this.nifty500EvaluatedByInstrument.clear();
    this.invalidateEngineCaches(false);
    const weightSource: Nifty500UniverseBreadthReport["weight_source"] = validation.official_source_verified
      ? "OFFICIAL"
      : hasProxy && !members.some((m) => m.weight_source === "OFFICIAL")
      ? "PROXY"
      : members.some((m) => m.weight_source === "OFFICIAL")
      ? "MIXED"
      : hasProxy
      ? "PROXY"
      : "UNKNOWN";
    return {
      count: this.nifty500Members.length,
      version: this.nifty500UniverseVersion,
      source: this.nifty500UniverseSource,
      weight_source: weightSource,
      validation,
    };
  }

  getMcxMarketReport(): McxMarketReport {
    const cfg = loadConfig();
    return buildMcxMarketReport({
      contracts: this.mcxContracts,
      liveLatest: this.liveLatest,
      mtfHistory: this.mtfHistory as Record<string, Record<string, RawRow[]>>,
      externalMacro: (this.externalFeedPayload?.macro || null) as Record<string, unknown> | null,
      staleAfterSeconds: STALE_AFTER_SECONDS,
      calendarFile: cfg.mcx_holidays_file,
      rootDir: ROOT,
    });
  }

  getMcxContractAnalytics(symbolOrInstrument: string) {
    const clean = symbolOrInstrument.trim().toUpperCase();
    const contract =
      this.mcxContracts.find(
        (c) => c.instrument.toUpperCase() === clean || c.symbol.toUpperCase() === clean
      ) || null;
    if (!contract) return null;
    const cfg = loadConfig();
    const snap = analyzeMcxContract({
      contract,
      liveLatest: this.liveLatest,
      mtfHistory: this.mtfHistory as Record<string, Record<string, RawRow[]>>,
      staleAfterSeconds: STALE_AFTER_SECONDS,
      calendarFile: cfg.mcx_holidays_file,
      rootDir: ROOT,
    });
    const hist5m = this.mtfHistory[contract.instrument]?.["5m"] || [];
    const hist1d = this.mtfHistory[contract.instrument]?.["1D"] || [];
    return {
      contract,
      snapshot: snap,
      bars_5m: hist5m.slice(-140),
      bars_1d: hist1d.slice(-90),
    };
  }

  getPriceReconciliation(underlying: UnderlyingSymbol = "BANKNIFTY", tf: TimeframeKey = "5m"): {
    reconciliation: UnderlyingPriceReconciliation;
    daily_vs_intraday: DailyVsIntradayContext;
  } {
    const cfg = loadConfig();
    const nearFutResolved = this.resolveNearFuturesContract(underlying);
    const nearFutMeta = nearFutResolved.meta;
    const futBars = this.getBarsForTimeframe(underlying, "FUTURES", tf, nearFutResolved.instrument);
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const spot1dBars = this.getBarsForTimeframe(underlying, "SPOT", "1D");
    const fut1dBars = this.getBarsForTimeframe(underlying, "FUTURES", "1D", nearFutResolved.instrument);
    const spotQuote =
      this.liveLatest.find(
        (q) => q.asset_class === "SPOT" && String(q.instrument || "") === `${underlying}-SPOT`
      ) ?? null;
    const futQuote =
      this.liveLatest.find(
        (q) => q.asset_class === "FUTURES" && String(q.instrument || "") === nearFutResolved.instrument
      ) ??
      (nearFutResolved.instrument === `${underlying}-FUT`
        ? this.liveLatest.find(
            (q) =>
              q.asset_class === "FUTURES" &&
              String(q.instrument || "").startsWith(`${underlying}-FUT`) &&
              !String(q.instrument || "").includes("-FUT-NEXT-")
          ) ?? null
        : null);
    const nextFutMeta =
      Object.values(this.instrumentMap).find(
        (m) => m.asset_class === "FUTURES" && m.underlying === underlying && m.instrument.includes("-FUT-NEXT-")
      ) ?? null;
    const nextFutQuote =
      (nextFutMeta
        ? this.liveLatest.find(
            (q) => q.asset_class === "FUTURES" && String(q.instrument || "") === nextFutMeta.instrument
          )
        : this.liveLatest.find(
            (q) => q.asset_class === "FUTURES" && String(q.instrument || "").startsWith(`${underlying}-FUT-NEXT-`)
          )) ?? null;
    const reconciliation = reconcileUnderlyingPrices({
      underlying,
      spotQuote,
      futQuote,
      nextFutQuote,
      spotBars,
      futBars,
      nearFutMeta,
      nextFutMeta,
      maxSkewSeconds: cfg.max_timestamp_skew_seconds,
      staleAfterSeconds: STALE_AFTER_SECONDS,
    });
    const { holidays } = loadHolidays();
    const mStateReconcile = marketState(new Date(), holidays);
    const preferredIntradayAsset = !nearFutResolved.expired && futBars.length >= 6 ? "FUTURES" : "SPOT";
    const daily_vs_intraday = buildDailyVsIntradayContext({
      underlying,
      dailySpotBars: spot1dBars,
      dailyFuturesBars: fut1dBars,
      spotLtp: reconciliation.spot_ltp,
      futuresLtp: reconciliation.futures_ltp,
      intradaySpotBars: spotBars,
      intradayFuturesBars: futBars,
      selectedAsset: preferredIntradayAsset,
      selectedAssetBars: preferredIntradayAsset === "FUTURES" ? futBars : spotBars,
      intradayTimeframe: tf,
      marketState: mStateReconcile,
      maxSkewSeconds: Math.max(cfg.max_timestamp_skew_seconds, 900),
    });
    const nowMs = Date.now();
    const auditKey = `${reconciliation.basis_classification}|${reconciliation.basis_status}|${reconciliation.spot_ltp ?? "null"}|${reconciliation.futures_ltp ?? "null"}`;
    const prevAudit = this.lastCrossAssetAuditByUnderlying.get(`${underlying}:${tf}`);
    if (!prevAudit || prevAudit.key !== auditKey || nowMs - prevAudit.tsMs >= 5000) {
      this.lastCrossAssetAuditByUnderlying.set(`${underlying}:${tf}`, { tsMs: nowMs, key: auditKey });
      db.saveCrossAssetSyncAudit(reconciliation);
      this.crossAssetSyncAudits = db.loadCrossAssetSyncAudits(100);
    }
    return { reconciliation, daily_vs_intraday };
  }

  noteEngineExecution(
    engineId: string,
    succeeded: boolean,
    meta?: {
      instrument_id?: string;
      asset_class?: string;
      timeframe?: string;
      asset_universe?: string;
      duration_ms?: number;
      start_time?: string;
      end_time?: string;
      invocation_id?: string;
      input_event_ids?: string[];
      output_event_ids?: string[];
      dependency_status?: string;
      error?: string;
      cache_hit?: boolean;
      is_retry?: boolean;
      outcome?: "EXECUTED" | "CACHE_HIT" | "SKIPPED_NO_DATA" | "FAILED";
      persist?: boolean;
    }
  ): void {
    const endIso = meta?.end_time || new Date().toISOString();
    const startIso = meta?.start_time || endIso;
    const prev: EngineTelemetryState = this.engineExecutionCounts[engineId] || {
      executions: 0,
      failures: 0,
      cache_hits: 0,
      retries: 0,
      lastSuccess: null,
      lastRunAt: null,
      lastStartTime: null,
      lastEndTime: null,
      lastDurationMs: null,
      lastError: null,
      lastInvocationId: null,
      lastInstrumentId: null,
      lastAssetClass: null,
      lastTimeframe: null,
      lastOutcome: "NOT_EXECUTED",
    };

    if (meta?.cache_hit) {
      prev.cache_hits += 1;
      prev.lastRunAt = endIso;
      prev.lastOutcome = "CACHE_HIT";
    } else if (meta?.is_retry) {
      prev.retries += 1;
      if (!succeeded) {
        prev.failures += 1;
        prev.lastError = meta?.error || "Retry failed";
        prev.lastOutcome = "FAILED";
      } else {
        prev.lastSuccess = endIso;
        prev.lastError = null;
        prev.lastOutcome = meta?.outcome || "EXECUTED";
      }
    } else {
      prev.executions += 1;
      prev.lastRunAt = endIso;
      prev.lastStartTime = startIso;
      prev.lastEndTime = endIso;
      if (typeof meta?.duration_ms === "number" && Number.isFinite(meta.duration_ms)) {
        prev.lastDurationMs = Math.max(0, Math.round(meta.duration_ms));
      }
      if (meta?.instrument_id) prev.lastInstrumentId = meta.instrument_id;
      if (meta?.asset_class) prev.lastAssetClass = meta.asset_class;
      if (meta?.timeframe) prev.lastTimeframe = meta.timeframe;
      const invId = meta?.invocation_id || `${engineId}@${endIso}#${prev.executions}`;
      prev.lastInvocationId = invId;
      if (succeeded) {
        prev.lastSuccess = endIso;
        prev.lastError = null;
        prev.lastOutcome = meta?.outcome || "EXECUTED";
      } else {
        prev.failures += 1;
        prev.lastError = meta?.error || `${engineId} execution failed`;
        prev.lastOutcome = "FAILED";
      }

      const cfg = loadConfig();
      const rec: EngineExecutionLedgerRecord = {
        ledger_id: invId,
        recorded_at: endIso,
        engine_id: engineId,
        asset_universe:
          meta?.asset_universe ||
          (meta?.asset_class === "COMMODITY"
            ? "MCX_COMMODITY"
            : meta?.asset_class === "EQUITY"
            ? "NIFTY_500"
            : "INDEX"),
        execution_state: succeeded ? "IMPLEMENTED" : "BLOCKED",
        execution_count: prev.executions,
        failure_count: prev.failures,
        error_or_blocker: succeeded ? "" : (prev.lastError || ""),
        instrument_id: meta?.instrument_id,
        asset_class: meta?.asset_class,
        timeframe: meta?.timeframe,
        invocation_id: invId,
        input_event_ids: meta?.input_event_ids || [],
        output_event_ids: meta?.output_event_ids || [],
        start_time: startIso,
        end_time: endIso,
        duration_ms: prev.lastDurationMs,
        cache_hit: false,
        retry_count: prev.retries,
        executed: true,
        dependency_status: meta?.dependency_status || (succeeded ? "AVAILABLE" : "FAILED"),
        configuration_version: cfg.version,
        code_version: CODE_VERSION,
      };
      this.pendingEngineLedgerQueue.push(rec);
      if (this.pendingEngineLedgerQueue.length > 300) {
        this.pendingEngineLedgerQueue = this.pendingEngineLedgerQueue.slice(-300);
      }
      if (!succeeded || meta?.persist) {
        db.saveEngineExecutionLedger([rec]);
        this.engineExecutionLedger = db.loadEngineExecutionLedger(200);
      }
    }
    this.engineExecutionCounts[engineId] = prev;
  }

  runTrackedEngine<T>(
    engineId: string,
    ctx: {
      instrument_id?: string;
      asset_class?: string;
      timeframe?: string;
      asset_universe?: string;
      dependency_status?: string;
      persist?: boolean;
    },
    fn: () => T
  ): T {
    const t0 = Date.now();
    const startIso = new Date(t0).toISOString();
    try {
      const result = fn();
      const t1 = Date.now();
      this.noteEngineExecution(engineId, true, {
        ...ctx,
        start_time: startIso,
        end_time: new Date(t1).toISOString(),
        duration_ms: t1 - t0,
      });
      return result;
    } catch (err) {
      const t1 = Date.now();
      this.noteEngineExecution(engineId, false, {
        ...ctx,
        start_time: startIso,
        end_time: new Date(t1).toISOString(),
        duration_ms: t1 - t0,
        error: err instanceof Error ? err.message : String(err),
        persist: true,
      });
      throw err;
    }
  }

  flushEngineExecutionLedger(): number {
    if (!this.pendingEngineLedgerQueue.length) return 0;
    const batch = this.pendingEngineLedgerQueue.splice(0, this.pendingEngineLedgerQueue.length);
    const saved = db.saveEngineExecutionLedger(batch);
    this.engineExecutionLedger = db.loadEngineExecutionLedger(200);
    return saved;
  }

  getMultiAssetEngineCoverage(): {
    index: EngineAssetCoverageSummary;
    nifty_500: EngineAssetCoverageSummary;
    mcx_commodity: EngineAssetCoverageSummary;
  } {
    const spotEvents = this.rawEvents.filter((r) => r.asset_class === "SPOT" || r.asset_class === "FUTURES").length;
    const idxLive = this.liveLatest.filter((q) => q.asset_class === "SPOT" || q.asset_class === "FUTURES").length;
    const idxHist = ["BANKNIFTY-SPOT", "NIFTY-SPOT"].filter((i) => (this.mtfHistory[i]?.["5m"]?.length || 0) > 0).length;
    const eqHistoryCount = Object.keys(this.mtfHistory).filter((k) => k.endsWith("-EQ")).length;
    const eqLiveCount = this.liveLatest.filter((q) => q.asset_class === "EQUITY").length;
    const mcxReport = this.getMcxMarketReport();
    return {
      index: {
        asset_universe: "INDEX",
        asset_cohort: "INDEX",
        registered_instruments: 2,
        instruments_configured: 2,
        active_feeds: idxLive,
        instruments_with_live: idxLive,
        historical_series: idxHist,
        instruments_with_history: idxHist,
        fresh_quotes_count: idxLive,
        coverage_status: spotEvents > 0 || (this.historyPayload?.candles?.length || 0) > 0 ? "AVAILABLE" : "UNAVAILABLE",
        status: spotEvents > 0 || (this.historyPayload?.candles?.length || 0) > 0 ? "IMPLEMENTED" : "NOT_CONFIGURED",
        note: "BANKNIFTY & NIFTY Spot, Futures, Options coverage",
      },
      nifty_500: {
        asset_universe: "NIFTY_500",
        asset_cohort: "NIFTY_500_EQUITY",
        registered_instruments: this.nifty500Members.length,
        instruments_configured: this.nifty500Members.length,
        active_feeds: eqLiveCount,
        instruments_with_live: eqLiveCount,
        historical_series: eqHistoryCount,
        instruments_with_history: eqHistoryCount,
        fresh_quotes_count: eqLiveCount,
        coverage_status: eqLiveCount > 0 || eqHistoryCount > 0 ? "PARTIAL" : "UNAVAILABLE",
        status: eqLiveCount > 0 || eqHistoryCount > 0 ? "PARTIAL" : this.nifty500Members.length === 500 ? "PARTIAL" : "UNKNOWN",
        note: `${this.nifty500Members.length} members cataloged; ${eqLiveCount} live / ${eqHistoryCount} historical synced`,
      },
      mcx_commodity: {
        asset_universe: "MCX_COMMODITY",
        asset_cohort: "MCX_COMMODITY",
        registered_instruments: mcxReport.total_contracts,
        instruments_configured: mcxReport.total_contracts,
        active_feeds: mcxReport.live_fresh_count,
        instruments_with_live: mcxReport.live_fresh_count,
        historical_series: mcxReport.historical_count,
        instruments_with_history: mcxReport.historical_count,
        fresh_quotes_count: mcxReport.live_fresh_count,
        coverage_status: mcxReport.live_fresh_count > 0 ? "AVAILABLE" : mcxReport.historical_count > 0 ? "PARTIAL" : "UNAVAILABLE",
        status: mcxReport.live_fresh_count > 0 ? "IMPLEMENTED" : mcxReport.historical_count > 0 ? "PARTIAL" : "NOT_CONFIGURED",
        note: `${mcxReport.total_contracts} MCX contracts configured; ${mcxReport.live_fresh_count} live / ${mcxReport.historical_count} historical`,
      },
    };
  }

  private rehydrateLiveSeriesFromRawEvents(): void {
    const cutoffMs = Date.now() - 16 * 3600 * 1000;
    const liveRows = this.rawEvents
      .filter((r) => {
        if (!r || !r.instrument || !Number.isFinite(r.close) || r.close <= 0) return false;
        if (r.method === "BROKER_HISTORICAL_CANDLE" || String(r.raw_ref || "").includes(":hist:")) return false;
        const ms = Date.parse(r.timestamp);
        return Number.isFinite(ms) && ms >= cutoffMs;
      })
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    if (!liveRows.length) return;
    const byInst = new Map<string, RawRow[]>();
    for (const r of liveRows) {
      const list = byInst.get(r.instrument) || [];
      list.push(r);
      byInst.set(r.instrument, list);
    }
    for (const [inst, pts] of byInst.entries()) {
      const lastPt = pts[pts.length - 1];
      const source =
        lastPt.method === "REST_FULL_QUOTE" ? "ANGEL_ONE_SMARTAPI_FULL" : "ANGEL_ONE_SMARTAPI_WEBSOCKET";
      const existingSeries = this.liveSeries.find((s) => s.instrument === inst && s.source === source);
      const sliced = pts.slice(-1200);
      if (existingSeries) {
        existingSeries.points = sliced;
      } else {
        this.liveSeries.push({
          id: `live:rehydrate:${lastPt.asset_class}:${inst}`,
          asset_class: lastPt.asset_class,
          instrument: inst,
          source,
          evidence: "BROKER_OBSERVED",
          interval: "Tick-by-tick stream (rehydrated)",
          points: sliced,
        });
      }
      if (!this.liveLatest.some((q) => q.instrument === inst)) {
        this.liveLatest.push({
          asset_class: lastPt.asset_class,
          instrument: inst,
          source,
          interval: "Tick-by-tick stream (rehydrated)",
          timestamp: lastPt.timestamp,
          receive_time: lastPt.receive_time || lastPt.timestamp,
          last_price: lastPt.close,
          volume: lastPt.volume ?? null,
          oi: lastPt.oi ?? null,
          bid: lastPt.bid ?? null,
          ask: lastPt.ask ?? null,
          bid_size: lastPt.bid_size ?? null,
          ask_size: lastPt.ask_size ?? null,
        });
      }
    }
  }

  setAlertsPaused(paused: boolean): boolean {
    const prev = this.alertsPaused ? "PAUSED" : "ACTIVE";
    this.alertsPaused = paused;
    const next = this.alertsPaused ? "PAUSED" : "ACTIVE";
    db.setKv("alerts_paused", this.alertsPaused);
    this.recordLifecycleTransition(
      "ALERT",
      "TELEGRAM_DISPATCH",
      prev,
      next,
      paused ? "Operator paused Telegram alert dispatch" : "Operator resumed Telegram alert dispatch",
      new Date().toISOString()
    );
    db.appendAuditLog({
      engine_id: "E22_ALERTS",
      action: paused ? "ALERTS_PAUSED" : "ALERTS_RESUMED",
      code_version: CODE_VERSION,
      config_version: loadConfig().version,
      detail: JSON.stringify({ target: "TELEGRAM_DISPATCH", paused: this.alertsPaused }),
    });
    logEvent("INFO", "E22_ALERTS", `Telegram alerts ${next}`, { paused: this.alertsPaused });
    this.invalidateEngineCaches();
    return this.alertsPaused;
  }

  setMtfHistory(instrument: string, tf: TimeframeKey, rows: RawRow[]): void {
    if (!this.mtfHistory[instrument]) this.mtfHistory[instrument] = {};
    const byMs = new Map<number, RawRow>();
    for (const r of rows) {
      const ms = Date.parse(r.timestamp);
      if (Number.isFinite(ms)) byMs.set(ms, r);
    }
    const sorted = byMs.size
      ? Array.from(byMs.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v)
      : rows;
    this.mtfHistory[instrument][tf] = sorted.slice(-600);
    this.invalidateEngineCaches();
  }

  hasBrokerIdentity(): boolean {
    return Boolean(this.getCred("ANGEL_API_KEY") && this.getCred("ANGEL_CLIENT_CODE"));
  }

  hasAutomaticLogin(): boolean {
    return Boolean(this.getCred("ANGEL_PIN") && this.getCred("ANGEL_TOTP_SECRET"));
  }

  hasActiveSession(): boolean {
    return Boolean(this.session?.jwt && this.session?.feed);
  }

  credentialsConfigured(): boolean {
    return this.hasBrokerIdentity() && (this.hasAutomaticLogin() || this.hasActiveSession());
  }

  telegramConfigured(): boolean {
    return Boolean(
      this.getCred("BNF_TELEGRAM_BOT_TOKEN") && this.getCred("BNF_TELEGRAM_CHAT_ID")
    );
  }

  getCred(key: keyof CredentialsMap): string {
    return this.credentials[key] || process.env[key] || "";
  }

  saveCredentials(input: Partial<CredentialsMap>): void {
    const secretUpdates: Partial<Record<SecretKeyName, string | null>> = {};
    for (const k of ENV_KEYS) {
      if (input[k] !== undefined && input[k] !== "") {
        this.credentials[k] = input[k];
        process.env[k] = input[k];
        secretUpdates[k as SecretKeyName] = input[k]!;
      } else if (input[k] === "" && (k === "BNF_TELEGRAM_BOT_TOKEN" || k === "BNF_TELEGRAM_CHAT_ID")) {
        delete this.credentials[k];
        delete process.env[k];
        secretUpdates[k as SecretKeyName] = "";
      }
    }
    secretsStore.saveSecrets(secretUpdates);
    // Security policy: never store plaintext credentials in SQLite kv_state
    db.deleteKv("credentials_local");
  }

  getConfigHealth() {
    return getConfigHealthReport(appPaths, this.riskSettings);
  }

  updateRiskSettings(payload: unknown): RiskSettings {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error(
        "Risk settings must contain only capital, estimated_cost_per_lot, slippage_per_unit, and optional risk_percent."
      );
    }
    const allowed = new Set(["capital", "risk_percent", "estimated_cost_per_lot", "slippage_per_unit"]);
    const keys = Object.keys(payload);
    if (keys.some((k) => !allowed.has(k))) {
      throw new Error(
        "Risk settings must contain only capital, estimated_cost_per_lot, slippage_per_unit, and optional risk_percent."
      );
    }
    const obj = payload as Record<string, unknown>;
    const updated = formatPublicRisk({
      capital: obj.capital as number | null,
      risk_percent:
        obj.risk_percent !== undefined
          ? (obj.risk_percent as number)
          : this.riskSettings?.risk_percent ?? 0.5,
      estimated_cost_per_lot: obj.estimated_cost_per_lot as number | null,
      slippage_per_unit: obj.slippage_per_unit as number | null,
    });
    this.riskSettings = updated;
    safePrivateWrite(RISK_SETTINGS_FILE, JSON.stringify(updated));
    db.setKv("risk_settings", updated);
    this.invalidateEngineCaches();
    db.appendAuditLog({
      engine_id: "E26_CONFIG",
      action: "UPDATE_RISK_SETTINGS",
      code_version: CODE_VERSION,
      config_version: loadConfig().version,
      detail: JSON.stringify({ ...updated }),
    });
    return updated;
  }

  getLiveMarketData() {
    const historicalSeries: MarketSeries[] = [];
    if (this.historyPayload && this.historyPayload.candles.length) {
      const instr = this.historyPayload.instrument || "BANKNIFTY-SPOT";
      historicalSeries.push({
        id: `history:SPOT:${instr}`,
        asset_class: "SPOT",
        instrument: instr,
        source: this.historyPayload.source || "ANGEL_ONE_HISTORICAL",
        evidence: "BROKER_HISTORICAL_CANDLE",
        interval: "5-minute historical OHLC",
        points: this.historyPayload.candles.slice(-MAX_POINTS),
      });
    }

    const sourcePriority = (src: string) =>
      src === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? 0 : src === "ANGEL_ONE_SMARTAPI_FULL" ? 1 : 2;
    const sortedLive = [...this.liveSeries].sort(
      (a, b) => sourcePriority(a.source) - sourcePriority(b.source) || b.points.length - a.points.length
    );

    const allSeries = [...sortedLive, ...historicalSeries];
    const latest = [...this.liveLatest];
    for (const item of historicalSeries) {
      const point = item.points[item.points.length - 1];
      latest.push({
        asset_class: "SPOT",
        instrument: item.instrument,
        source: item.source,
        interval: item.interval,
        timestamp: point.timestamp,
        receive_time: point.receive_time || null,
        last_price: point.close,
        volume: point.volume ?? null,
        oi: point.oi ?? null,
        bid: point.bid ?? null,
        ask: point.ask ?? null,
        bid_size: point.bid_size ?? null,
        ask_size: point.ask_size ?? null,
      });
    }

    const counts: Record<string, { series: number; contracts: number }> = {};
    for (const asset of ["SPOT", "FUTURES", "OPTIONS", "EQUITY", "COMMODITY"]) {
      const matching = allSeries.filter((s) => s.asset_class === asset);
      counts[asset] = {
        series: matching.length,
        contracts: new Set(matching.map((s) => s.instrument)).size,
      };
    }

    let newestMs = -Infinity;
    let newestIso: string | null = null;
    let liveNewestMs = -Infinity;
    let liveNewestIso: string | null = null;

    for (const item of allSeries) {
      for (const pt of item.points) {
        const val = pt.receive_time || pt.timestamp;
        if (!val) continue;
        const ms = Date.parse(val);
        if (!Number.isFinite(ms)) continue;
        if (ms > newestMs) {
          newestMs = ms;
          newestIso = val;
        }
        if (
          (item.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ||
            item.source === "ANGEL_ONE_SMARTAPI_FULL") &&
          ms > liveNewestMs
        ) {
          liveNewestMs = ms;
          liveNewestIso = val;
        }
      }
    }

    const ageSeconds =
      liveNewestIso && Number.isFinite(liveNewestMs)
        ? Math.max(0, Math.floor((Date.now() - liveNewestMs) / 1000))
        : null;

    let depthNewestMs = -Infinity;
    for (const dEntry of this.liveDepth) {
      const lastSnap = dEntry.snapshots[dEntry.snapshots.length - 1];
      const ts = lastSnap?.receive_time || lastSnap?.timestamp;
      if (ts && Number.isFinite(Date.parse(ts))) {
        depthNewestMs = Math.max(depthNewestMs, Date.parse(ts));
      }
    }
    const depthAgeSeconds = Number.isFinite(depthNewestMs)
      ? Math.max(0, Math.floor((Date.now() - depthNewestMs) / 1000))
      : null;

    const seenInstruments = new Set<string>();
    const quotes: Array<Record<string, unknown>> = [];
    for (const q of latest) {
      const instName = String(q.instrument || "");
      if (!instName) continue;
      seenInstruments.add(instName);
      const qTs = String(q.receive_time || q.timestamp || "");
      const qMs = qTs ? Date.parse(qTs) : NaN;
      const qAgeSec = Number.isFinite(qMs) ? Math.max(0, Math.floor((Date.now() - qMs) / 1000)) : null;
      const isHistOnly = String(q.source || "").includes("HISTORICAL");
      const qFreshness: PerInstrumentFreshnessState | "HISTORICAL_RESEARCH" =
        qAgeSec == null
          ? "UNAVAILABLE"
          : isHistOnly && qAgeSec > STALE_AFTER_SECONDS
          ? "HISTORICAL_RESEARCH"
          : qAgeSec <= STALE_AFTER_SECONDS
          ? "LIVE_FRESH"
          : "LIVE_STALE";
      const dEntry = this.liveDepth.find((d) => d.instrument === instName);
      const dSnap = dEntry?.snapshots[dEntry.snapshots.length - 1];
      const dTs = dSnap?.receive_time || dSnap?.timestamp || null;
      const dAgeSec = dTs && Number.isFinite(Date.parse(dTs)) ? Math.max(0, Math.floor((Date.now() - Date.parse(dTs)) / 1000)) : null;
      const isSpot = String(q.asset_class || "") === "SPOT";
      const mapped = Object.values(this.instrumentMap).some((m) => m.instrument === instName);
      quotes.push({
        ...q,
        volume_display: isSpot ? "N/A (Spot Index)" : q.volume ?? null,
        oi_display: isSpot ? "N/A (Spot Index)" : q.oi ?? null,
        quote_age_seconds: qAgeSec,
        depth_age_seconds: isSpot ? null : dAgeSec,
        freshness_status: qFreshness,
        normalization_status: mapped ? "SYMBOL_MAPPED" : "RAW",
      });
    }

    for (const meta of Object.values(this.instrumentMap)) {
      if (!meta.instrument || seenInstruments.has(meta.instrument)) continue;
      if (meta.asset_class === "OPTIONS") continue;
      seenInstruments.add(meta.instrument);
      quotes.push({
        asset_class: meta.asset_class,
        instrument: meta.instrument,
        underlying: meta.underlying || null,
        source: "SUBSCRIBED_NO_TICKS",
        interval: "live",
        timestamp: null,
        receive_time: null,
        last_price: null,
        volume: null,
        oi: null,
        volume_display: meta.asset_class === "SPOT" ? "N/A (Spot Index)" : null,
        oi_display: meta.asset_class === "SPOT" ? "N/A (Spot Index)" : null,
        bid: null,
        ask: null,
        quote_age_seconds: null,
        depth_age_seconds: null,
        freshness_status: "UNAVAILABLE",
        normalization_status: "SYMBOL_MAPPED",
      });
    }

    return {
      generated_at: new Date().toISOString(),
      source_as_of: newestIso,
      live_as_of: liveNewestIso,
      age_seconds: ageSeconds,
      quote_age_seconds: ageSeconds,
      depth_age_seconds: depthAgeSeconds,
      stale_after_seconds: STALE_AFTER_SECONDS,
      has_live_data: this.liveSeries.length > 0,
      is_stale: ageSeconds === null || ageSeconds > STALE_AFTER_SECONDS,
      series: allSeries,
      latest,
      quotes,
      depth: this.liveDepth,
      coverage: counts,
      limitations: {
        spot: "BANKNIFTY/NIFTY Spot index feed is LTP/OHLC only; index volume, OI, bid/ask and depth are N/A (not supplied by exchange).",
        derivatives: "Futures/options are broker WebSocket samples; volume is the cumulative-volume delta per sample.",
        depth: "Displayed five-level book is a snapshot proxy, not executed flow or hidden liquidity.",
        greeks: "Greeks are available only after an explicit Angel One option-Greeks refresh.",
      },
      warnings: [] as string[],
    };
  }

  getInstrumentFreshness(instrumentId: string, nowMs = Date.now()): InstrumentFreshnessReport {
    const targetId = String(instrumentId || "").trim();
    const liveMatches = this.liveLatest.filter((q) => String(q.instrument || "") === targetId);
    const wsSeries = this.liveSeries
      .filter((s) => s.instrument === targetId && s.points.length > 0)
      .sort(
        (a, b) =>
          (a.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? 0 : a.source === "ANGEL_ONE_SMARTAPI_FULL" ? 1 : 2) -
          (b.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? 0 : b.source === "ANGEL_ONE_SMARTAPI_FULL" ? 1 : 2)
      );
    const primarySeries = wsSeries[0] ?? null;
    const latestLiveQuote = liveMatches[0] ?? null;
    const lastSeriesPt = primarySeries ? primarySeries.points[primarySeries.points.length - 1] : null;
    const rawPersisted = this.rawEvents.filter((r) => r.instrument === targetId);
    const lastPersisted = rawPersisted.length ? rawPersisted[rawPersisted.length - 1] : null;
    const histBars =
      this.historyPayload && this.historyPayload.instrument === targetId
        ? this.historyPayload.candles
        : [];
    const lastHistPt = histBars.length ? histBars[histBars.length - 1] : null;

    const exTs =
      (typeof latestLiveQuote?.timestamp === "string" && latestLiveQuote.timestamp) ||
      lastSeriesPt?.timestamp ||
      lastPersisted?.timestamp ||
      lastHistPt?.timestamp ||
      null;
    const recTs =
      (typeof latestLiveQuote?.receive_time === "string" && latestLiveQuote.receive_time) ||
      lastSeriesPt?.receive_time ||
      lastPersisted?.receive_time ||
      null;
    const lastValidTick = recTs || exTs;
    const lastPersistedTick = lastPersisted?.receive_time || lastPersisted?.timestamp || null;

    const sourceRaw = String(latestLiveQuote?.source || primarySeries?.source || lastPersisted?.source || "");
    const sourceStatus: InstrumentFreshnessReport["source_status"] =
      sourceRaw === "ANGEL_ONE_SMARTAPI_WEBSOCKET"
        ? "LIVE_WS"
        : sourceRaw === "ANGEL_ONE_SMARTAPI_FULL"
        ? "LIVE_REST"
        : exTs
        ? "HISTORICAL"
        : "UNAVAILABLE";

    const meta =
      this.instrumentMap[targetId] ||
      Object.values(this.instrumentMap).find((m) => m.instrument === targetId) ||
      null;
    const assetClass = meta?.asset_class || (targetId.includes("-FUT") ? "FUTURES" : targetId.includes("-CE") || targetId.includes("-PE") ? "OPTIONS" : targetId.includes("-EQ") ? "EQUITY" : "SPOT");
    const exchange = meta?.exchange || (assetClass === "COMMODITY" ? "MCX" : assetClass === "EQUITY" || assetClass === "SPOT" ? "NSE" : "NFO");

    const { holidays } = loadHolidays();
    const sessionRes = evaluateSessionAwareFreshness({
      instrumentId: targetId,
      assetClass,
      exchange,
      lastExchangeTimestamp: exTs,
      lastReceiveTimestamp: recTs,
      now: new Date(nowMs),
      holidays,
    });

    const latency = computeObservationLatency({
      exchange_time: exTs,
      receive_time: recTs,
      process_time: lastSeriesPt?.process_time || latestLiveQuote?.timestamp || null,
      persist_time: lastPersistedTick,
    });

    let freshness: PerInstrumentFreshnessState = sessionRes.freshness;
    if (sourceStatus === "UNAVAILABLE" && !exTs) {
      freshness = "UNAVAILABLE";
    }

    return {
      instrument_id: targetId,
      last_exchange_timestamp: exTs,
      last_receive_timestamp: recTs,
      last_valid_tick: lastValidTick,
      last_persisted_tick: lastPersistedTick,
      age_ms: sessionRes.age_seconds !== null ? sessionRes.age_seconds * 1000 : null,
      source_status: sourceStatus,
      data_quality_status: sessionRes.data_quality_status,
      freshness,
      session_state: sessionRes.session_state,
      max_allowed_stale_seconds: sessionRes.max_allowed_stale_seconds,
      policy_basis: sessionRes.policy_basis,
      latency,
    };
  }

  getCrossFeedDependencies(underlyingSymbol: string, nowMs = Date.now()): CrossFeedDependencyReport {
    const sym = underlyingSymbol.toUpperCase() === "NIFTY" ? "NIFTY" : "BANKNIFTY";
    const spotId = `${sym}-SPOT`;
    const nearFut = this.resolveNearFuturesContract(sym as UnderlyingSymbol);
    const futId = nearFut?.instrument || `${sym}-FUT`;

    const spotFresh = this.getInstrumentFreshness(spotId, nowMs);
    const futFresh = this.getInstrumentFreshness(futId, nowMs);

    const feeds: Array<{
      instrument: string;
      assetClass: string;
      role: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | "MACRO";
      freshnessResult: SessionAwareFreshnessResult;
      requiredForDecision?: boolean;
    }> = [
      {
        instrument: spotId,
        assetClass: "SPOT",
        role: "SPOT",
        freshnessResult: {
          instrument_id: spotId,
          asset_class: "SPOT",
          exchange: "NSE",
          session_state: spotFresh.session_state || "OPEN",
          age_seconds: spotFresh.age_ms !== null ? Math.round(spotFresh.age_ms / 1000) : null,
          max_allowed_stale_seconds: spotFresh.max_allowed_stale_seconds || 30,
          freshness: spotFresh.freshness,
          data_quality_status: spotFresh.data_quality_status,
          policy_basis: spotFresh.policy_basis || "",
          evaluated_at: new Date(nowMs).toISOString(),
        },
        requiredForDecision: true,
      },
      {
        instrument: futId,
        assetClass: "FUTURES",
        role: "FUTURES",
        freshnessResult: {
          instrument_id: futId,
          asset_class: "FUTURES",
          exchange: "NFO",
          session_state: futFresh.session_state || "OPEN",
          age_seconds: futFresh.age_ms !== null ? Math.round(futFresh.age_ms / 1000) : null,
          max_allowed_stale_seconds: futFresh.max_allowed_stale_seconds || 20,
          freshness: futFresh.freshness,
          data_quality_status: futFresh.data_quality_status,
          policy_basis: futFresh.policy_basis || "",
          evaluated_at: new Date(nowMs).toISOString(),
        },
        requiredForDecision: true,
      },
    ];

    const optDec = this.compileOptionsTradeDecision(sym as UnderlyingSymbol);
    if (optDec.instrument) {
      const optFresh = this.getInstrumentFreshness(optDec.instrument, nowMs);
      feeds.push({
        instrument: optDec.instrument,
        assetClass: "OPTIONS",
        role: "OPTIONS",
        freshnessResult: {
          instrument_id: optDec.instrument,
          asset_class: "OPTIONS",
          exchange: "NFO",
          session_state: optFresh.session_state || "OPEN",
          age_seconds: optFresh.age_ms !== null ? Math.round(optFresh.age_ms / 1000) : null,
          max_allowed_stale_seconds: optFresh.max_allowed_stale_seconds || 120,
          freshness: optFresh.freshness,
          data_quality_status: optFresh.data_quality_status,
          policy_basis: optFresh.policy_basis || "",
          evaluated_at: new Date(nowMs).toISOString(),
        },
        requiredForDecision: false,
      });
    }

    return evaluateCrossFeedDependencies({
      targetUnderlying: sym,
      feeds,
      decisionType: "DIRECTIONAL_FUTURES",
    });
  }

  ingestCandlesToPipeline(rows: RawRow[], isHistory: boolean): void {
    const cfg = loadConfig();
    const rawNumbered: RawRow[] = rows.map((r, i) => ({
      ...r,
      row_number: i + 1,
    }));

    // E01 Quarantine malformed or contract-rejected rows before entering research pipeline
    const { valid: numbered, quarantined } = ingestWithQuarantine(rawNumbered, this.instrumentMap);
    if (quarantined.length) {
      db.insertQuarantinedRecords(quarantined);
      this.quarantinedRecords.push(...quarantined);
      if (this.quarantinedRecords.length > 500) {
        this.quarantinedRecords = this.quarantinedRecords.slice(-500);
      }
    }
    if (!numbered.length) return;
    this.invalidateEngineCaches();

    const existingMap = new Map<string, RawRow>();
    const latestTsByInst = new Map<string, string>();
    for (const r of this.rawEvents) {
      existingMap.set(`${r.asset_class}:${r.instrument}:${r.timestamp}`, r);
      const prevTs = latestTsByInst.get(r.instrument);
      if (!prevTs || r.timestamp > prevTs) latestTsByInst.set(r.instrument, r.timestamp);
    }

    const newlyAdded: RawRow[] = [];
    const newRevisions: BarRevisionEvent[] = [];
    for (const r of numbered) {
      const k = `${r.asset_class}:${r.instrument}:${r.timestamp}`;
      const existing = existingMap.get(k);
      if (!existing) {
        const prevTs = latestTsByInst.get(r.instrument);
        if (!isHistory && prevTs && r.timestamp < prevTs) {
          const rev = emitBarRevisionEvent({
            instrument: r.instrument,
            assetClass: r.asset_class,
            timeframe: "5m",
            barTime: r.timestamp,
            prevClose: r.close,
            nextClose: r.close,
            receivedAt: r.receive_time,
          });
          this.barRevisions.push(rev);
          newRevisions.push(rev);
        }
        this.rawEvents.push(r);
        newlyAdded.push(r);
        existingMap.set(k, r);
        if (!prevTs || r.timestamp > prevTs) latestTsByInst.set(r.instrument, r.timestamp);
      } else if (!isHistory && Math.abs(existing.close - r.close) > 0.001) {
        const rev = emitBarRevisionEvent({
          instrument: r.instrument,
          assetClass: r.asset_class,
          timeframe: "5m",
          barTime: r.timestamp,
          prevClose: existing.close,
          nextClose: r.close,
          receivedAt: r.receive_time,
        });
        this.barRevisions.push(rev);
        newRevisions.push(rev);
      }
    }
    if (newRevisions.length) {
      db.saveBarRevisions(newRevisions);
    }
    if (this.barRevisions.length > 100) {
      this.barRevisions = this.barRevisions.slice(-100);
    }
    if (newlyAdded.length) {
      this.tickTelemetry.persistence_attempted += newlyAdded.length;
      const writeRes = db.insertRawEvents(newlyAdded);
      if (writeRes.failed > 0) {
        this.tickTelemetry.failed_writes += writeRes.failed;
      } else if (writeRes.persisted > 0) {
        this.tickTelemetry.persisted_ticks += writeRes.persisted;
        this.tickTelemetry.last_persisted_tick_time = writeRes.persist_time || new Date().toISOString();
      }
    }
    if (this.rawEvents.length > MAX_RAW_EVENTS) {
      this.rawEvents = this.rawEvents.slice(-MAX_RAW_EVENTS);
    }
    if (this.depthEvents.length > MAX_DEPTH_EVENTS) {
      this.depthEvents = this.depthEvents.slice(-MAX_DEPTH_EVENTS);
    }
    if (this.configVersions.length === 0 || isHistory) {
      this.configVersions.push({
        version: cfg.version,
        config_hash: cfg.config_hash,
        recorded_at: new Date().toISOString(),
      });
      if (cfg.config_hash) {
        db.saveConfigVersion(cfg.version, cfg.config_hash);
      }
    }

    const issues = validateRows(numbered, cfg.max_timestamp_skew_seconds);
    const cov = computeCoverage(numbered);
    const spotCount = numbered.filter((r) => r.asset_class === "SPOT").length;
    const futuresCount = numbered.filter((r) => r.asset_class === "FUTURES").length;
    const optionsCount = numbered.filter((r) => r.asset_class === "OPTIONS").length;

    // Group primary bars for structure/liquidity/zones/sweep analysis (strictly keep Futures & Spot separate)
    const primaryRows =
      futuresCount > 0
        ? numbered.filter((r) => r.asset_class === "FUTURES")
        : numbered.filter((r) => r.asset_class === "SPOT");

    const liveResampled = isHistory ? primaryRows : resampleBars(primaryRows, 5);
    let analysisBars = liveResampled;
    if (!isHistory && futuresCount > 0 && this.futuresHistoryCandles.length) {
      // Combine persisted 5m Futures historical bars with live 5m resampled Futures bars
      const liveFirstMs = liveResampled.length ? Date.parse(liveResampled[0].timestamp) : Number.POSITIVE_INFINITY;
      const histPrior = this.futuresHistoryCandles.filter((c) => {
        const ms = Date.parse(c.timestamp);
        return Number.isFinite(ms) && ms < liveFirstMs;
      });
      analysisBars = [...histPrior, ...liveResampled]
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
        .slice(-400);
    } else if (analysisBars.length < 6 && primaryRows.length > analysisBars.length) {
      analysisBars = primaryRows;
    }

    // Liquidity references (PDH, PDL, Equal Highs / Equal Lows)
    const liquidityRefs: Array<Record<string, unknown>> = [];
    if (analysisBars.length >= 2) {
      let maxHigh = -Infinity;
      let minLow = Infinity;
      let maxTs = "";
      let minTs = "";
      for (const r of analysisBars) {
        const h = r.high ?? r.close;
        const l = r.low ?? r.close;
        if (h > maxHigh) {
          maxHigh = h;
          maxTs = r.timestamp;
        }
        if (l < minLow) {
          minLow = l;
          minTs = r.timestamp;
        }
      }
      if (Number.isFinite(maxHigh)) {
        liquidityRefs.push({
          kind: "PDH",
          instrument: analysisBars[0].instrument,
          asset_class: analysisBars[0].asset_class,
          level: maxHigh,
          touches: 1,
          time: maxTs,
          evidence: "DERIVED",
        });
      }
      if (Number.isFinite(minLow)) {
        liquidityRefs.push({
          kind: "PDL",
          instrument: analysisBars[0].instrument,
          asset_class: analysisBars[0].asset_class,
          level: minLow,
          touches: 1,
          time: minTs,
          evidence: "DERIVED",
        });
      }
    }

    // Confirmed swings & sweeps
    const lookback = cfg.swing_lookback || 3;
    const structureEvents: Array<Record<string, unknown>> = [];
    const swingHighs: Array<{ idx: number; price: number; time: string }> = [];
    const swingLows: Array<{ idx: number; price: number; time: string }> = [];

    for (let i = lookback; i < analysisBars.length - lookback; i++) {
      const curr = analysisBars[i];
      const hi = curr.high ?? curr.close;
      const lo = curr.low ?? curr.close;
      let isHigh = true;
      let isLow = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if ((analysisBars[j].high ?? analysisBars[j].close) >= hi) isHigh = false;
        if ((analysisBars[j].low ?? analysisBars[j].close) <= lo) isLow = false;
      }
      if (isHigh) {
        swingHighs.push({ idx: i, price: hi, time: curr.timestamp });
        structureEvents.push({
          event: "SWING_HIGH",
          instrument: curr.instrument,
          asset_class: curr.asset_class,
          time: curr.timestamp,
          price: hi,
          evidence: "DERIVED",
        });
      }
      if (isLow) {
        swingLows.push({ idx: i, price: lo, time: curr.timestamp });
        structureEvents.push({
          event: "SWING_LOW",
          instrument: curr.instrument,
          asset_class: curr.asset_class,
          time: curr.timestamp,
          price: lo,
          evidence: "DERIVED",
        });
      }
    }

    // Equal Highs / Equal Lows + Sweep Observations
    const sweepObservations: Array<Record<string, unknown>> = [];
    const tol = cfg.equal_level_tolerance || 0.0005;
    for (let i = 1; i < swingHighs.length; i++) {
      const prev = swingHighs[i - 1];
      const curr = swingHighs[i];
      if (Math.abs(curr.price - prev.price) / prev.price <= tol) {
        liquidityRefs.push({
          kind: "EQH",
          instrument: analysisBars[0].instrument,
          asset_class: analysisBars[0].asset_class,
          level: curr.price,
          touches: 2,
          time: curr.time,
          evidence: "DERIVED",
        });
      }
    }
    for (let i = 1; i < swingLows.length; i++) {
      const prev = swingLows[i - 1];
      const curr = swingLows[i];
      if (Math.abs(curr.price - prev.price) / prev.price <= tol) {
        liquidityRefs.push({
          kind: "EQL",
          instrument: analysisBars[0].instrument,
          asset_class: analysisBars[0].asset_class,
          level: curr.price,
          touches: 2,
          time: curr.time,
          evidence: "DERIVED",
        });
      }
    }

    // Detect close-back sweeps of recent swing highs (BSL) / swing lows (SSL)
    for (let i = lookback * 2; i < analysisBars.length; i++) {
      const bar = analysisBars[i];
      const hi = bar.high ?? bar.close;
      const lo = bar.low ?? bar.close;
      const priorLow = swingLows.filter((s) => s.idx < i - 1).slice(-1)[0];
      if (priorLow && lo < priorLow.price && bar.close > priorLow.price) {
        sweepObservations.push({
          event: "SSL_SWEEP",
          direction: "BULLISH",
          bar_start: bar.timestamp,
          sweep_extreme: lo,
          reference: {
            kind: "SSL",
            instrument: bar.instrument,
            level: priorLow.price,
          },
          evidence: "OBSERVED",
        });
      }
      const priorHigh = swingHighs.filter((s) => s.idx < i - 1).slice(-1)[0];
      if (priorHigh && hi > priorHigh.price && bar.close < priorHigh.price) {
        sweepObservations.push({
          event: "BSL_SWEEP",
          direction: "BEARISH",
          bar_start: bar.timestamp,
          sweep_extreme: hi,
          reference: {
            kind: "BSL",
            instrument: bar.instrument,
            level: priorHigh.price,
          },
          evidence: "OBSERVED",
        });
      }
    }

    // Structure breaks (BOS / CHoCH, Internal / External) & Protected Swings (E07)
    const structAnalysis = evaluateStructureWithProtectedSwings(analysisBars, lookback);
    const structureBreaks: Array<Record<string, unknown>> = structAnalysis.breaks.map((b) => ({
      event: b.event,
      break_kind: b.break_kind,
      hierarchy: b.hierarchy,
      instrument: analysisBars[0]?.instrument || "UNKNOWN",
      asset_class: analysisBars[0]?.asset_class || "SPOT",
      time: b.time,
      price: b.price,
      reference: b.reference,
      evidence: "DERIVED",
    }));

    // FVG + Order Block zones
    const zones: Array<Record<string, unknown>> = [];
    for (let i = 2; i < analysisBars.length; i++) {
      const a = analysisBars[i - 2];
      const b = analysisBars[i - 1];
      const c = analysisBars[i];
      const aHigh = a.high ?? a.close;
      const aLow = a.low ?? a.close;
      const cHigh = c.high ?? c.close;
      const cLow = c.low ?? c.close;
      if (cLow - aHigh > cfg.fvg_min_gap) {
        zones.push({
          zone_type: "BULLISH_FVG",
          instrument: c.instrument,
          asset_class: c.asset_class,
          timeframe: "5m",
          lower: aHigh,
          upper: cLow,
          time: c.timestamp,
          state: "OPEN",
          evidence: "DERIVED",
        });
      } else if (aLow - cHigh > cfg.fvg_min_gap) {
        zones.push({
          zone_type: "BEARISH_FVG",
          instrument: c.instrument,
          asset_class: c.asset_class,
          timeframe: "5m",
          lower: cHigh,
          upper: aLow,
          time: c.timestamp,
          state: "OPEN",
          evidence: "DERIVED",
        });
      }
      const bOpen = b.open ?? b.close;
      const bHigh = b.high ?? b.close;
      const bLow = b.low ?? b.close;
      const bBody = Math.abs(b.close - bOpen);
      const cBody = Math.abs(c.close - (c.open ?? c.close));
      if (b.close < bOpen && c.close > bHigh && cBody > bBody * 1.4 && bBody > cfg.ob_minimum_body) {
        zones.push({
          zone_type: "BULLISH_OB",
          instrument: b.instrument,
          asset_class: b.asset_class,
          timeframe: "5m",
          lower: bLow,
          upper: bHigh,
          time: b.timestamp,
          state: "OPEN",
          evidence: "DERIVED",
        });
      } else if (b.close > bOpen && c.close < bLow && cBody > bBody * 1.4 && bBody > cfg.ob_minimum_body) {
        zones.push({
          zone_type: "BEARISH_OB",
          instrument: b.instrument,
          asset_class: b.asset_class,
          timeframe: "5m",
          lower: bLow,
          upper: bHigh,
          time: b.timestamp,
          state: "OPEN",
          evidence: "DERIVED",
        });
      }
    }

    // Volatility & displacement
    const ranges = analysisBars.map((r) => (r.high ?? r.close) - (r.low ?? r.close));
    const meanRange = ranges.length
      ? ranges.reduce((a, b) => a + b, 0) / ranges.length
      : 0;
    const volatility = analysisBars.length
      ? [
          {
            instrument: analysisBars[0].instrument,
            timeframe: "5m",
            time: analysisBars[analysisBars.length - 1].timestamp,
            mean_range: meanRange,
          },
        ]
      : [];
    const displacementEvents = analysisBars
      .filter((r) => (r.high ?? r.close) - (r.low ?? r.close) > meanRange * cfg.displacement_range_multiple)
      .slice(-20)
      .map((r) => ({
        event: r.close >= (r.open ?? r.close) ? "BULLISH_DISPLACEMENT" : "BEARISH_DISPLACEMENT",
        instrument: r.instrument,
        time: r.timestamp,
        range: (r.high ?? r.close) - (r.low ?? r.close),
        baseline_range: meanRange,
        evidence: "DERIVED",
      }));

    // Opening range (09:15 - 09:30 IST)
    const orByDay = new Map<string, { instrument: string; asset_class: string; high: number; low: number; start: string }>();
    for (const r of analysisBars) {
      const ms = Date.parse(r.timestamp);
      if (!Number.isFinite(ms)) continue;
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(ms));
      const m: Record<string, string> = {};
      for (const p of parts) m[p.type] = p.value;
      const day = `${m.year}-${m.month}-${m.day}`;
      const hhmm = `${m.hour}:${m.minute}`;
      if (hhmm >= "09:15" && hhmm < "09:30") {
        const hi = r.high ?? r.close;
        const lo = r.low ?? r.close;
        const cur = orByDay.get(day);
        if (!cur) {
          orByDay.set(day, { instrument: r.instrument, asset_class: r.asset_class, high: hi, low: lo, start: r.timestamp });
        } else {
          cur.high = Math.max(cur.high, hi);
          cur.low = Math.min(cur.low, lo);
        }
      }
    }
    const openingRanges = Array.from(orByDay.entries()).map(([date, val]) => ({
      date,
      ...val,
      evidence: "OBSERVED",
    }));
    const openingRangeSection = {
      status: openingRanges.length ? "OK" : "UNAVAILABLE",
      ranges: openingRanges,
    };

    // Auction profile
    const minP = analysisBars.length ? Math.min(...analysisBars.map((r) => r.low ?? r.close)) : 0;
    const maxP = analysisBars.length ? Math.max(...analysisBars.map((r) => r.high ?? r.close)) : 0;
    const bins = new Array<number>(cfg.auction_bins || 20).fill(0);
    let totalVolume = 0;
    for (const r of analysisBars) {
      const vol = typeof r.volume === "number" && r.volume > 0 ? r.volume : 0;
      totalVolume += vol;
      if (maxP > minP && vol > 0) {
        const idx = Math.min(
          bins.length - 1,
          Math.max(0, Math.floor(((r.close - minP) / (maxP - minP)) * bins.length))
        );
        bins[idx] += vol;
      }
    }
    const pocBin = bins.indexOf(Math.max(...bins));
    const pocPrice = maxP > minP ? minP + ((pocBin + 0.5) / bins.length) * (maxP - minP) : null;
    const auction = {
      status: "OK",
      profiles: analysisBars.length
        ? [
            {
              instrument: analysisBars[0].instrument,
              asset_class: analysisBars[0].asset_class,
              low: minP,
              high: maxP,
              total_volume: totalVolume,
              volume_by_close_bin: bins,
              poc_bin: pocBin,
              poc_price: pocPrice,
              evidence: "PROXY",
            },
          ]
        : [],
    };

    // Microstructure, Execution Orderflow, Positioning & Market Impact from Futures rows
    const futRows = numbered.filter((r) => r.asset_class === "FUTURES");
    const microstructure = futRows
      .filter((r) => r.bid != null && r.ask != null)
      .slice(-20)
      .map((r) => ({
        instrument: r.instrument,
        time: r.timestamp,
        spread: round2((r.ask as number) - (r.bid as number)),
        mid: round2(((r.ask as number) + (r.bid as number)) / 2),
        depth_imbalance:
          r.bid_size != null && r.ask_size != null && r.bid_size + r.ask_size > 0
            ? round2((r.bid_size - r.ask_size) / (r.bid_size + r.ask_size))
            : null,
        evidence: "OBSERVED",
      }));

    const executionObservations = futRows
      .filter((r) => r.trade_price != null && r.trade_size != null && r.trade_size > 0)
      .slice(-25)
      .map((r) => ({
        instrument: r.instrument,
        time: r.timestamp,
        trade_price: r.trade_price,
        trade_size: r.trade_size,
        evidence: "OBSERVED",
      }));

    const positioning = futRows
      .filter((r) => r.oi != null)
      .slice(-20)
      .map((r, i, arr) => ({
        instrument: r.instrument,
        time: r.timestamp,
        oi: r.oi,
        oi_change: i > 0 && arr[i - 1].oi != null ? (r.oi as number) - (arr[i - 1].oi as number) : null,
        volume: r.volume ?? null,
        price: r.close,
        price_change: i > 0 ? round2(r.close - arr[i - 1].close) : null,
        evidence: "OBSERVED",
      }));

    const marketImpact = analysisBars
      .filter((r) => typeof r.volume === "number" && r.volume > 0)
      .slice(-15)
      .map((r) => ({
        instrument: r.instrument,
        time: r.timestamp,
        range: round2((r.high ?? r.close) - (r.low ?? r.close)),
        volume: r.volume,
        impact_per_1k_vol: round2((((r.high ?? r.close) - (r.low ?? r.close)) / (r.volume as number)) * 1000),
        evidence: "DERIVED",
      }));

    // Participant hypotheses from observable Futures OI + price changes
    const participantHypotheses = positioning
      .filter((p) => p.oi_change != null && p.price_change != null && (p.oi_change !== 0 || p.price_change !== 0))
      .slice(-5)
      .map((p) => {
        const regime =
          (p.price_change as number) >= 0 && (p.oi_change as number) >= 0
            ? "LONG_BUILDUP"
            : (p.price_change as number) < 0 && (p.oi_change as number) >= 0
            ? "SHORT_BUILDUP"
            : (p.price_change as number) >= 0 && (p.oi_change as number) < 0
            ? "SHORT_COVERING"
            : "LONG_UNWINDING";
        return {
          instrument: p.instrument,
          time: p.time,
          regime,
          observable_facts: {
            oi_change: p.oi_change,
            price_change: p.price_change,
            volume: p.volume,
          },
          evidence: "DERIVED",
        };
      });

    // Options context from latest OPTIONS snapshots + strict underlying/expiry-matched Angel One Greeks IV
    const greekContracts = Array.isArray(this.greeksSnapshot?.contracts)
      ? (this.greeksSnapshot.contracts as Array<Record<string, unknown>>)
      : [];
    const snapUnderlying =
      typeof this.greeksSnapshot?.underlying === "string" && !this.greeksSnapshot.underlying.includes("&")
        ? this.greeksSnapshot.underlying.trim().toUpperCase()
        : "";
    const snapExpiries = (this.greeksSnapshot?.expiries as Record<string, unknown> | undefined) || {};
    const optLatest = this.liveLatest.filter((x) => x.asset_class === "OPTIONS");
    const optionsRows = optLatest.map((x) => {
      const meta = Object.values(this.instrumentMap).find((m) => m.instrument === x.instrument);
      const rowUnderlying = (
        meta?.underlying ||
        (String(x.instrument || "").startsWith("BANKNIFTY-")
          ? "BANKNIFTY"
          : String(x.instrument || "").startsWith("NIFTY-")
          ? "NIFTY"
          : "")
      ).toUpperCase();
      const rowExpiryIso = normalizeExpiryIso(meta?.expiry || x.expiry);
      const gk =
        meta?.strike && meta?.option_type && rowUnderlying
          ? greekContracts.find((g) => {
              const gUnderlying = (typeof g.underlying === "string" ? g.underlying.trim().toUpperCase() : snapUnderlying);
              if (!gUnderlying || gUnderlying !== rowUnderlying) return false;
              if (Number(g.strike) !== meta.strike || String(g.option_type).toUpperCase() !== meta.option_type) {
                return false;
              }
              const gExpIso = normalizeExpiryIso(
                g.expiry ?? snapExpiries[rowUnderlying] ?? (gUnderlying === snapUnderlying ? this.greeksSnapshot?.expiry : null)
              );
              if (gExpIso && (!rowExpiryIso || gExpIso !== rowExpiryIso)) return false;
              return true;
            })
          : undefined;
      return {
        instrument: x.instrument,
        token: resolveInstrumentToken(this.instrumentMap, String(x.instrument || ""), meta),
        underlying: rowUnderlying || null,
        expiry: rowExpiryIso || meta?.expiry || null,
        strike: meta?.strike || null,
        option_type: meta?.option_type || null,
        premium: x.last_price,
        bid: x.bid ?? null,
        ask: x.ask ?? null,
        volume: x.volume,
        oi: x.oi,
        oi_provenance: classifyQuoteProvenance(x.oi, x.source),
        volume_provenance: classifyQuoteProvenance(x.volume, x.source),
        iv: gk?.implied_volatility ?? null,
        iv_source: gk?.implied_volatility != null ? String(this.greeksSnapshot?.source || "ANGEL_ONE_OPTION_GREEKS_API") : "UNAVAILABLE",
        evidence: "OBSERVED",
      };
    });

    // Cross-market Spot / Futures basis with expiry & timestamp skew tracking
    const spotLatest = this.liveLatest.find((x) => x.asset_class === "SPOT");
    const futLatest = this.liveLatest.find((x) => x.asset_class === "FUTURES");
    const futMeta = futLatest
      ? Object.values(this.instrumentMap).find((m) => m.instrument === futLatest.instrument)
      : undefined;
    const spotMs = spotLatest ? Date.parse(String(spotLatest.timestamp || "")) : NaN;
    const futMs = futLatest ? Date.parse(String(futLatest.timestamp || "")) : NaN;
    const timestampSkewSec =
      Number.isFinite(spotMs) && Number.isFinite(futMs)
        ? round2(Math.abs(spotMs - futMs) / 1000)
        : null;
    const basisObservations =
      spotLatest && futLatest && Number.isFinite(Number(spotLatest.last_price)) && Number.isFinite(Number(futLatest.last_price))
        ? [
            {
              spot: spotLatest.instrument,
              future: futLatest.instrument,
              expiry: futMeta?.expiry || null,
              spot_time: spotLatest.timestamp,
              future_time: futLatest.timestamp,
              timestamp_skew_seconds: timestampSkewSec,
              skew_exceeded:
                timestampSkewSec !== null && timestampSkewSec > cfg.max_timestamp_skew_seconds,
              spot_price: Number(spotLatest.last_price),
              future_price: Number(futLatest.last_price),
              basis: round2(Number(futLatest.last_price) - Number(spotLatest.last_price)),
              evidence: "DERIVED",
            },
          ]
        : [];
    const basisSection = {
      status: basisObservations.length ? "OK" : "NOT_CONFIGURED",
      observations: basisObservations,
    };

    const newEvents: ResearchEvent[] = [
      ...sweepObservations.slice(-10).map((d, idx) => ({
        event_id: `sweep-${String(d.bar_start)}-${String(d.event)}-${idx}`,
        event_type: String(d.event),
        payload: { section: "sweep_observations", data: d },
      })),
      ...structureBreaks.slice(-15).map((d, idx) => ({
        event_id: `brk-${String(d.time)}-${String(d.event)}-${idx}`,
        event_type: String(d.event),
        payload: { section: "structure_breaks", data: d },
      })),
      ...structureEvents.slice(-20).map((d, idx) => ({
        event_id: `struct-${String(d.time)}-${String(d.event)}-${idx}`,
        event_type: String(d.event),
        payload: { section: "structure", data: d },
      })),
      ...displacementEvents.slice(-15).map((d, idx) => ({
        event_id: `disp-${String(d.time)}-${String(d.event)}-${idx}`,
        event_type: String(d.event),
        payload: { section: "displacement", data: d },
      })),
    ];

    const existingEventIds = new Set(this.researchEvents.map((e) => e.event_id));
    const uniqueNewEvents = newEvents.filter((e) => !existingEventIds.has(e.event_id));
    if (uniqueNewEvents.length) {
      this.researchEvents.push(...uniqueNewEvents);
      db.insertResearchEvents(uniqueNewEvents);
      if (this.researchEvents.length > MAX_RESEARCH_EVENTS) {
        this.researchEvents = this.researchEvents.slice(-MAX_RESEARCH_EVENTS);
      }
    }

    // Selective E08 zone lifecycle persistence to append-only transition log
    const evaluatedZones = evaluateZoneLifecycles(analysisBars.slice(-120), 60, {
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
    });
    const knownTids = new Set(this.lifecycleTransitions.map((t) => t.transition_id));
    for (const ez of evaluatedZones.slice(-8)) {
      const lastT = ez.transitions[ez.transitions.length - 1];
      if (!lastT) continue;
      const tid = buildTransitionId("ZONE", ez.zone_id, lastT.from, lastT.to, lastT.time);
      if (!knownTids.has(tid)) {
        this.recordLifecycleTransition(
          "ZONE",
          ez.zone_id,
          lastT.from,
          lastT.to,
          lastT.reason,
          lastT.time,
          ez.source_candle_ids
        );
        knownTids.add(tid);
      }
    }

    // E22 lifecycle transitions for LIQUIDITY and SWEEP objects (deduped via lastObjectState)
    const pipeLiquidityLevels = evaluateLiquidityLevels(analysisBars.slice(-120), cfg.equal_level_tolerance, "SPOT");
    for (const lvl of pipeLiquidityLevels.slice(-6)) {
      this.emitStateChangeTransition(
        "LIQUIDITY",
        lvl.level_id,
        lvl.state,
        `${lvl.liquidity_type} ${lvl.state} at ${lvl.price}`,
        lvl.source_bar_time,
        [lvl.level_id]
      );
    }
    const pipeSweepLifecycles = evaluateSweepLifecycle(analysisBars.slice(-120), cfg.swing_lookback, cfg.sweep_followup_bars);
    for (const sw of pipeSweepLifecycles.slice(-4)) {
      this.emitStateChangeTransition(
        "SWEEP",
        sw.sweep_id,
        sw.lifecycle_state,
        sw.detail,
        sw.breach_time,
        [sw.sweep_id]
      );
    }

    // Lifecycle & Attribution records for E22 / E23
    const lifecycleRecords = [
      ...this.lifecycle,
      ...sweepObservations.slice(-5).map((s) => ({
        state: "SWEEP_OBSERVED",
        event: s.event,
        time: s.bar_start,
      })),
    ].slice(-100);
    const attributionRecords = structureBreaks.slice(-10).map((b) => ({
      event: b.event,
      instrument: b.instrument,
      time: b.time,
      price: b.price,
      reference: b.reference,
    }));

    // 4 Research Families (E21): Bullish/Bearish Reversal & Continuation
    const lastSweep = sweepObservations[sweepObservations.length - 1];
    const lastBrk = structureBreaks[structureBreaks.length - 1];
    const lastDispEv = displacementEvents[displacementEvents.length - 1];
    const classificationFamilies = [
      {
        family: "BULLISH_REVERSAL",
        state:
          lastSweep?.direction === "BULLISH" && lastBrk?.event === "BULLISH_CHOCH"
            ? "CONFIRMED-AS-RESEARCH"
            : lastSweep?.direction === "BULLISH" || lastBrk?.event === "BULLISH_CHOCH"
            ? "WATCH"
            : "UNRESOLVED",
        supporting: [lastSweep?.direction === "BULLISH" ? "SSL_SWEEP" : null, lastBrk?.event === "BULLISH_CHOCH" ? "BULLISH_CHOCH" : null].filter(Boolean),
        evidence: "HYPOTHESIS",
      },
      {
        family: "BEARISH_REVERSAL",
        state:
          lastSweep?.direction === "BEARISH" && lastBrk?.event === "BEARISH_CHOCH"
            ? "CONFIRMED-AS-RESEARCH"
            : lastSweep?.direction === "BEARISH" || lastBrk?.event === "BEARISH_CHOCH"
            ? "WATCH"
            : "UNRESOLVED",
        supporting: [lastSweep?.direction === "BEARISH" ? "BSL_SWEEP" : null, lastBrk?.event === "BEARISH_CHOCH" ? "BEARISH_CHOCH" : null].filter(Boolean),
        evidence: "HYPOTHESIS",
      },
      {
        family: "BULLISH_CONTINUATION",
        state: lastDispEv?.event === "BULLISH_DISPLACEMENT" && lastBrk?.event === "BULLISH_CHOCH" ? "OBSERVED" : "WATCH",
        supporting: [lastDispEv?.event === "BULLISH_DISPLACEMENT" ? "BULLISH_DISPLACEMENT" : null].filter(Boolean),
        evidence: "HYPOTHESIS",
      },
      {
        family: "BEARISH_CONTINUATION",
        state: lastDispEv?.event === "BEARISH_DISPLACEMENT" && lastBrk?.event === "BEARISH_CHOCH" ? "OBSERVED" : "WATCH",
        supporting: [lastDispEv?.event === "BEARISH_DISPLACEMENT" ? "BEARISH_DISPLACEMENT" : null].filter(Boolean),
        evidence: "HYPOTHESIS",
      },
    ];

    const separatedPipelineZones = splitSeparatedZones(zones);
    const { holidays } = loadHolidays(cfg);
    const sessionStates = {
      status: "OK",
      market_state: marketState(new Date(), holidays),
      session_calendar: cfg.session_calendar,
      opening_ranges: openingRanges.length,
      updated_at: new Date().toISOString(),
    };
    const depthSnapshots = this.depthEvents.slice(-50);

    // Populate options_expiry_summary grouped by expiry
    const expiryGroups = new Map<string, { expiry: string; contracts: number; total_ce_oi: number | null; total_pe_oi: number | null; total_ce_vol: number | null; total_pe_vol: number | null }>();
    for (const opt of optionsRows) {
      const exp = String(opt.expiry || "UNKNOWN");
      const g = expiryGroups.get(exp) || { expiry: exp, contracts: 0, total_ce_oi: null, total_pe_oi: null, total_ce_vol: null, total_pe_vol: null };
      g.contracts += 1;
      const oiVal = safeFiniteNumber(opt.oi);
      const volVal = safeFiniteNumber(opt.volume);
      if (opt.option_type === "CE") {
        if (oiVal !== null) g.total_ce_oi = (g.total_ce_oi ?? 0) + oiVal;
        if (volVal !== null) g.total_ce_vol = (g.total_ce_vol ?? 0) + volVal;
      } else if (opt.option_type === "PE") {
        if (oiVal !== null) g.total_pe_oi = (g.total_pe_oi ?? 0) + oiVal;
        if (volVal !== null) g.total_pe_vol = (g.total_pe_vol ?? 0) + volVal;
      }
      expiryGroups.set(exp, g);
    }
    const optionsExpirySummary = Array.from(expiryGroups.values()).map((g) => ({
      ...g,
      oi_pcr: g.total_ce_oi != null && g.total_pe_oi != null && g.total_ce_oi > 0 ? round2(g.total_pe_oi / g.total_ce_oi) : null,
      rho_status: "NOT_SUPPORTED — not supplied by Angel One Greeks API",
      evidence: "OBSERVED",
    }));

    const sections: Record<string, unknown> = {
      opening_range: openingRangeSection,
      session_states: sessionStates,
      liquidity: { status: "OK", references: liquidityRefs },
      depth_snapshots: depthSnapshots,
      sweep_observations: sweepObservations,
      sweep_resolutions: {
        resolutions: pipeSweepLifecycles.slice(-20).map((s) => ({
          sweep_id: s.sweep_id,
          direction: s.direction,
          level: s.reference_level,
          state: s.lifecycle_state,
          breach_time: s.breach_time,
          detail: s.detail,
          evidence_class: s.evidence_class,
        })),
      },
      structure: {
        status: "OK",
        events: structureEvents,
        protected_swings: structAnalysis.protected_swings.slice(-20),
        latest_protected_high: structAnalysis.latest_protected_high,
        latest_protected_low: structAnalysis.latest_protected_low,
      },
      structure_labels: structAnalysis.external_swings.slice(-30).map((s) => ({
        time: s.time,
        label: s.type,
        price: s.price,
        hierarchy: "EXTERNAL",
        protected_reference: structAnalysis.protected_swings.some((p) => p.time === s.time && p.price === s.price),
        evidence: "DERIVED",
      })),
      structure_breaks: structureBreaks,
      zones,
      fvg_zones: separatedPipelineZones.fvg_zones,
      ob_zones: separatedPipelineZones.ob_zones,
      displacement: { status: "OK", events: displacementEvents },
      volatility,
      auction,
      execution_observations: executionObservations,
      microstructure,
      market_impact: marketImpact,
      positioning,
      options: optionsRows,
      options_expiry_summary: optionsExpirySummary,
      basis: basisSection,
      participant_hypotheses: participantHypotheses,
      classification: classificationFamilies,
      evidence_summary: { observed: numbered.length, derived: newEvents.length },
      coverage_report: cov,
    };

    const pipelineData: Record<string, unknown> = {
      config: cfg,
      coverage: cov,
      source_coverage: {
        primary_records: numbered.length,
        spot_records: spotCount,
        futures_records: futuresCount,
        options_records: optionsCount,
      },
      quality_issues: issues,
      bars: analysisBars,
      liquidity: sections.liquidity,
      depth_snapshots: depthSnapshots,
      depth_input_records: this.depthEvents.length,
      structure: sections.structure,
      fvg: { status: "OK", zones: separatedPipelineZones.fvg_zones },
      order_blocks: { status: "OK", zones: separatedPipelineZones.ob_zones },
      zones,
      displacement: displacementEvents,
      volatility,
      auction,
      sweep_observations: sweepObservations,
      execution_observations: executionObservations,
      microstructure,
      market_impact: marketImpact,
      positioning,
      options: optionsRows,
      basis: basisSection,
      session_states: sessionStates,
      participant_hypotheses: participantHypotheses,
      evidence_summary: sections.evidence_summary,
      classification: classificationFamilies,
      lifecycle: lifecycleRecords,
      attribution: attributionRecords,
      events: this.researchEvents.length ? this.researchEvents : newEvents,
      scenario_registry: { status: "OK", count: SCENARIO_CATALOGUE.length },
    };

    const report = buildEngineReport({
      ...pipelineData,
      engine_telemetry: this.engineExecutionCounts,
    });
    const pipeInst = analysisBars[0]?.instrument || numbered[0]?.instrument || "UNKNOWN";
    const pipeAsset = analysisBars[0]?.asset_class || numbered[0]?.asset_class || "SPOT";
    const pipeTf = isHistory ? "5m" : "5m";
    const pipeNow = new Date().toISOString();
    const recordPipeEngine = (id: string, cond: boolean) => {
      if (cond) {
        this.noteEngineExecution(id, true, {
          instrument_id: pipeInst,
          asset_class: pipeAsset,
          timeframe: pipeTf,
          end_time: pipeNow,
          dependency_status: "PIPELINE_INPUT_AVAILABLE",
        });
      }
    };
    recordPipeEngine("E01", numbered.length > 0);
    recordPipeEngine("E02", numbered.length > 0);
    recordPipeEngine("E03", analysisBars.length > 0);
    recordPipeEngine("E04", analysisBars.length >= 2);
    recordPipeEngine("E05", depthSnapshots.length > 0);
    recordPipeEngine("E06", analysisBars.length >= 4);
    recordPipeEngine("E07", analysisBars.length >= 3);
    recordPipeEngine("E08", analysisBars.length >= 3);
    recordPipeEngine("E09", analysisBars.length >= 2);
    recordPipeEngine("E10", analysisBars.length > 0);
    recordPipeEngine("E11", executionObservations.length > 0);
    recordPipeEngine("E12", microstructure.length > 0);
    recordPipeEngine("E13", marketImpact.length > 0);
    recordPipeEngine("E14", analysisBars.length > 0);
    recordPipeEngine("E15", positioning.length > 0);
    recordPipeEngine("E16", optionsRows.length > 0);
    recordPipeEngine("E17", basisObservations.length > 0);
    recordPipeEngine("E18", true);
    recordPipeEngine("E19", participantHypotheses.length > 0);
    recordPipeEngine("E20", numbered.length > 0);
    recordPipeEngine("E21", analysisBars.length >= 4);
    recordPipeEngine("E23", attributionRecords.length > 0);

    const updatedReport = buildEngineReport({
      ...pipelineData,
      engine_telemetry: this.engineExecutionCounts,
    });
    if (isHistory) {
      this.historyResearchExports = sections;
      this.historyEngineReport = updatedReport;
    } else {
      this.researchExports = sections;
      this.engineReport = updatedReport;
    }
  }

  resolveTickSizeForInstrument(instrument?: string | null, assetClass?: string): number {
    if (instrument) {
      const meta = Object.values(this.instrumentMap).find((m) => m.instrument === instrument);
      if (meta?.tick_size != null && Number.isFinite(meta.tick_size) && meta.tick_size > 0) {
        return meta.tick_size;
      }
      const mcx = this.mcxContracts.find((c) => c.instrument === instrument || c.symbol === instrument);
      if (mcx?.tick_size != null && Number.isFinite(mcx.tick_size) && mcx.tick_size > 0) {
        return mcx.tick_size;
      }
    }
    if (assetClass === "COMMODITY") return 1;
    return 0.05;
  }

  resolveNearFuturesContract(
    underlying: UnderlyingSymbol,
    customInstrument?: string
  ): {
    meta: InstrumentMeta | null;
    instrument: string;
    expiry: string | null;
    expired: boolean;
    expiry_status: "VALID" | "EXPIRED" | "MISSING_EXPIRY" | "UNVERIFIED";
    dte: number | null;
  } {
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const computeDte = (expIso: string | null): number | null => {
      if (!expIso) return null;
      const expMs = Date.parse(expIso);
      const todayMs = Date.parse(todayIst);
      if (!Number.isFinite(expMs) || !Number.isFinite(todayMs)) return null;
      return Math.round((expMs - todayMs) / 86_400_000);
    };
    if (customInstrument) {
      const customMeta =
        Object.values(this.instrumentMap).find((m) => m.instrument === customInstrument) ?? null;
      const customExp = normalizeExpiryIso(customMeta?.expiry);
      const expired = Boolean(customExp && customExp < todayIst);
      const expiryStatus: "VALID" | "EXPIRED" | "MISSING_EXPIRY" | "UNVERIFIED" = !customMeta
        ? "UNVERIFIED"
        : !customExp
        ? "MISSING_EXPIRY"
        : expired
        ? "EXPIRED"
        : "VALID";
      return {
        meta: customMeta,
        instrument: customInstrument,
        expiry: customMeta?.expiry ?? null,
        expired,
        expiry_status: expiryStatus,
        dte: computeDte(customExp),
      };
    }
    const candidates = Object.values(this.instrumentMap).filter(
      (m) => m.asset_class === "FUTURES" && m.underlying === underlying && !m.instrument.includes("-FUT-NEXT-")
    );
    if (!candidates.length) {
      return {
        meta: null,
        instrument: `${underlying}-FUT`,
        expiry: null,
        expired: false,
        expiry_status: "UNVERIFIED",
        dte: null,
      };
    }
    const sorted = [...candidates].sort((a, b) => {
      const expA = normalizeExpiryIso(a.expiry);
      const expB = normalizeExpiryIso(b.expiry);
      const activeA = !expA || expA >= todayIst ? 0 : 1;
      const activeB = !expB || expB >= todayIst ? 0 : 1;
      if (activeA !== activeB) return activeA - activeB;
      if (activeA === 0) {
        if (expA && expB) return expA.localeCompare(expB);
        return expA ? -1 : expB ? 1 : 0;
      }
      if (expA && expB) return expB.localeCompare(expA);
      return expA ? -1 : expB ? 1 : 0;
    });
    const best = sorted[0];
    const bestExp = normalizeExpiryIso(best.expiry);
    const expired = Boolean(bestExp && bestExp < todayIst);
    const expiryStatus: "VALID" | "EXPIRED" | "MISSING_EXPIRY" | "UNVERIFIED" = !bestExp
      ? "MISSING_EXPIRY"
      : expired
      ? "EXPIRED"
      : "VALID";
    return {
      meta: best,
      instrument: best.instrument,
      expiry: best.expiry ?? null,
      expired,
      expiry_status: expiryStatus,
      dte: computeDte(bestExp),
    };
  }

  resolveTargetInstrument(
    underlying: UnderlyingSymbol,
    assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY",
    customInstrument?: string
  ): string {
    if (customInstrument) return customInstrument;
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    if (assetClass === "FUTURES") {
      return this.resolveNearFuturesContract(underlying).instrument;
    } else if (assetClass === "OPTIONS") {
      const spotQuote = this.liveLatest.find(
        (q) => q.instrument === `${underlying}-SPOT` && (!q.asset_class || q.asset_class === "SPOT")
      );
      const spotBars = this.mtfHistory[`${underlying}-SPOT`]?.["5m"] || [];
      const spotRef =
        typeof spotQuote?.last_price === "number" && spotQuote.last_price > 0
          ? spotQuote.last_price
          : spotBars.length
          ? spotBars[spotBars.length - 1].close
          : null;

      const optCandidates = Object.values(this.instrumentMap).filter(
        (m) => m.asset_class === "OPTIONS" && m.underlying === underlying
      );
      if (optCandidates.length) {
        const sortedOpts = [...optCandidates].sort((a, b) => {
          const expA = normalizeExpiryIso(a.expiry);
          const expB = normalizeExpiryIso(b.expiry);
          const activeA = !expA || expA >= todayIst ? 0 : 1;
          const activeB = !expB || expB >= todayIst ? 0 : 1;
          if (activeA !== activeB) return activeA - activeB;
          if (expA && expB && expA !== expB) return expA.localeCompare(expB);
          const hasDataA = (this.mtfHistory[a.instrument]?.["5m"]?.length || 0) > 0 ? 0 : 1;
          const hasDataB = (this.mtfHistory[b.instrument]?.["5m"]?.length || 0) > 0 ? 0 : 1;
          if (hasDataA !== hasDataB) return hasDataA - hasDataB;
          if (spotRef != null && a.strike != null && b.strike != null) {
            return Math.abs(a.strike - spotRef) - Math.abs(b.strike - spotRef);
          }
          return a.instrument.localeCompare(b.instrument);
        });
        return sortedOpts[0].instrument;
      }
      const optInst = Object.keys(this.mtfHistory).find(
        (k) => k.startsWith(`${underlying}-`) && (k.includes("-CE-") || k.includes("-PE-"))
      );
      if (optInst) return optInst;
    } else if (assetClass === "EQUITY") {
      const preferred = underlying === "NIFTY" ? "RELIANCE-EQ" : "HDFCBANK-EQ";
      if ((this.mtfHistory[preferred]?.["5m"]?.length || 0) > 0) return preferred;
      const activeEq = Object.keys(this.mtfHistory).find(
        (k) => k.endsWith("-EQ") && (this.mtfHistory[k]?.["5m"]?.length || 0) > 0
      );
      if (activeEq) return activeEq;
      const liveEq = this.liveLatest.find((q) => q.asset_class === "EQUITY" && typeof q.instrument === "string");
      if (liveEq) return String(liveEq.instrument);
      return preferred;
    } else if (assetClass === "COMMODITY") {
      const activeContracts = this.mcxContracts.filter((c) => {
        const expIso = normalizeExpiryIso(c.expiry);
        return !c.is_next_expiry && (!expIso || expIso >= todayIst);
      });
      const mcxWithHistory = activeContracts.find((c) => (this.mtfHistory[c.instrument]?.["5m"]?.length || 0) > 0);
      if (mcxWithHistory) return mcxWithHistory.instrument;
      const mcxLive = this.liveLatest.find((q) => {
        if (q.asset_class !== "COMMODITY" || typeof q.instrument !== "string") return false;
        const expMeta = this.mcxContracts.find((c) => c.instrument === q.instrument);
        const expIso = normalizeExpiryIso(expMeta?.expiry);
        return !expIso || expIso >= todayIst;
      });
      if (mcxLive) return String(mcxLive.instrument);
      if (activeContracts.length) return activeContracts[0].instrument;
      if (this.mcxContracts.length) return this.mcxContracts[0].instrument;
      return "MCX-GOLD-FUT";
    }
    return `${underlying}-SPOT`;
  }

  private collectLiveTicksForInstrument(
    underlying: UnderlyingSymbol,
    assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY",
    targetInst: string,
    customInstrument?: string
  ): RawRow[] {
    const isSpecificFuturesContract =
      assetClass === "FUTURES" && targetInst !== `${underlying}-FUT`;
    const matchesInst = (inst: string, asset: string) => {
      if (asset !== assetClass) return false;
      if (customInstrument) return inst === customInstrument;
      if (assetClass === "SPOT") return inst === `${underlying}-SPOT`;
      if (assetClass === "FUTURES") {
        if (isSpecificFuturesContract) return inst === targetInst;
        return inst === targetInst || (inst.startsWith(`${underlying}-FUT`) && !inst.includes("-FUT-NEXT-"));
      }
      return inst === targetInst;
    };

    const seriesPoints = this.liveSeries
      .filter((s) => matchesInst(s.instrument, s.asset_class))
      .sort(
        (a, b) =>
          (a.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) -
            (b.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) ||
          b.points.length - a.points.length
      )
      .flatMap((s) => s.points);

    const seenKeys = new Set<string>();
    const combined: RawRow[] = [];
    for (const p of seriesPoints) {
      const k = p.event_id || `${p.instrument}:${p.timestamp}`;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      combined.push(p);
    }
    for (const r of this.rawEvents) {
      if (r.method === "BROKER_HISTORICAL_CANDLE") continue;
      if (!matchesInst(r.instrument, r.asset_class)) continue;
      const k = r.event_id || `${r.instrument}:${r.timestamp}`;
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      combined.push(r);
    }
    return combined.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  }

  getTickSeries(
    underlying: UnderlyingSymbol,
    assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" = "SPOT",
    customInstrument?: string,
    limit = 250
  ): { instrument: string; ticks: RawRow[] } {
    const targetInst = this.resolveTargetInstrument(underlying, assetClass, customInstrument);
    return {
      instrument: targetInst,
      ticks: this.collectLiveTicksForInstrument(underlying, assetClass, targetInst, customInstrument).slice(-limit),
    };
  }

  getBarsForTimeframe(
    underlying: UnderlyingSymbol,
    assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY",
    tf: TimeframeKey,
    customInstrument?: string
  ): RawRow[] {
    const tfMinutes: Record<TimeframeKey, number> = {
      "1m": 1,
      "3m": 3,
      "5m": 5,
      "15m": 15,
      "30m": 30,
      "1h": 60,
      "4h": 240,
      "1D": 1440,
      "1W": 10080,
      "1M": 43200,
    };
    const targetInst = this.resolveTargetInstrument(underlying, assetClass, customInstrument);

    let histBars: RawRow[] = this.mtfHistory[targetInst]?.[tf] || [];
    if (!histBars.length) {
      if (tf === "1D" || tf === "1W" || tf === "1M") {
        const d1 = db.loadHistoryCandles(targetInst, "ONE_DAY")?.candles || [];
        if (d1.length) histBars = tf === "1M" ? resampleBars(d1, 43200) : tf === "1W" ? resampleBars(d1, 7 * 24 * 60) : d1;
      }
      if (!histBars.length && tf !== "1m") {
        // Only aggregate from strictly finer verified observations (never down-resample 5m -> 3m)
        const base1 =
          this.mtfHistory[targetInst]?.["1m"] ||
          db.loadHistoryCandles(targetInst, "ONE_MINUTE")?.candles ||
          [];
        if (base1.length && (tf === "3m" || tf === "5m" || tf === "15m" || tf === "30m" || tf === "1h" || tf === "4h")) {
          histBars = resampleBars(base1, tfMinutes[tf]);
        } else if (tf === "5m" || tf === "15m" || tf === "30m" || tf === "1h" || tf === "4h") {
          const matchingFuturesHistory =
            underlying === "BANKNIFTY" && assetClass === "FUTURES" && !targetInst.includes("-FUT-NEXT-")
              ? this.futuresHistoryCandles.filter((c) => !c.instrument || c.instrument === targetInst)
              : [];
          const base5 =
            this.mtfHistory[targetInst]?.["5m"] ||
            db.loadHistoryCandles(targetInst, "FIVE_MINUTE")?.candles ||
            (underlying === "BANKNIFTY" && assetClass === "SPOT" ? this.historyPayload?.candles : undefined) ||
            (matchingFuturesHistory.length ? matchingFuturesHistory : undefined) ||
            [];
          if (base5.length) {
            histBars = tf === "5m" ? base5 : resampleBars(base5, tfMinutes[tf]);
          }
        }
      }
    }

    const livePoints = this.collectLiveTicksForInstrument(underlying, assetClass, targetInst, customInstrument);
    const liveBars = resampleBars(livePoints, tfMinutes[tf]);
    if (!histBars.length) return liveBars.slice(-300);
    if (!liveBars.length) return histBars.slice(-300);

    // Bucket-accurate union: overlay live forming/completed bars onto historical candles without losing earlier bars
    const resampledHist = resampleBars(histBars, tfMinutes[tf]);
    const bucketMap = new Map<number, RawRow>();
    for (const h of resampledHist) {
      const ms = Date.parse(h.timestamp);
      if (Number.isFinite(ms)) bucketMap.set(ms, { ...h });
    }
    for (const lv of liveBars) {
      const ms = Date.parse(lv.timestamp);
      if (!Number.isFinite(ms)) continue;
      const existing = bucketMap.get(ms);
      if (!existing) {
        bucketMap.set(ms, { ...lv });
      } else {
        bucketMap.set(ms, {
          ...existing,
          high: Math.max(existing.high ?? existing.close, lv.high ?? lv.close),
          low: Math.min(existing.low ?? existing.close, lv.low ?? lv.close),
          close: lv.close,
          volume:
            assetClass === "SPOT"
              ? null
              : existing.volume == null && lv.volume == null
              ? null
              : Math.max(existing.volume ?? 0, lv.volume ?? 0),
          oi: assetClass === "SPOT" ? null : (lv.oi ?? existing.oi),
          bid: assetClass === "SPOT" ? null : (lv.bid ?? existing.bid),
          ask: assetClass === "SPOT" ? null : (lv.ask ?? existing.ask),
          receive_time: lv.receive_time || existing.receive_time,
        });
      }
    }
    return Array.from(bucketMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .slice(-300);
  }

  flushLiveCandlesToDb(): number {
    let flushed = 0;
    const nowIso = new Date().toISOString();
    const activeOptTargets = Array.from(
      new Set(
        this.liveSeries
          .filter((s) => s.asset_class === "OPTIONS" && s.points.length > 0)
          .sort((a, b) => b.points.length - a.points.length)
          .map((s) => s.instrument)
      )
    )
      .slice(0, 8)
      .map((inst) => ({
        sym: (inst.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY") as UnderlyingSymbol,
        asset: "OPTIONS" as const,
        inst,
      }));

    const targets: Array<{ sym: UnderlyingSymbol; asset: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY"; inst?: string }> = [
      { sym: "BANKNIFTY", asset: "SPOT" },
      { sym: "NIFTY", asset: "SPOT" },
      { sym: "BANKNIFTY", asset: "FUTURES" },
      { sym: "NIFTY", asset: "FUTURES" },
      ...activeOptTargets,
      ...STARTER_CONSTITUENT_STOCKS.map((s) => ({
        sym: "BANKNIFTY" as UnderlyingSymbol,
        asset: "EQUITY" as const,
        inst: s.instrument,
      })),
    ];

    for (const t of targets) {
      const resolved = this.resolveTargetInstrument(t.sym, t.asset, t.inst);
      const ticks = this.collectLiveTicksForInstrument(t.sym, t.asset, resolved, t.inst);
      if (!ticks.length) continue;

      for (const [tf, intervalName] of [
        ["5m", "FIVE_MINUTE"],
        ["1m", "ONE_MINUTE"],
      ] as Array<[TimeframeKey, string]>) {
        const merged = this.getBarsForTimeframe(t.sym, t.asset, tf, resolved);
        if (!merged.length) continue;
        const sourceName =
          t.asset === "SPOT"
            ? "ANGEL_ONE_HISTORICAL"
            : t.asset === "FUTURES"
            ? "ANGEL_ONE_HISTORICAL_FUTURES"
            : t.asset === "OPTIONS"
            ? "ANGEL_ONE_HISTORICAL_OPTIONS"
            : "ANGEL_ONE_HISTORICAL_EQUITY";
        const saveRes = db.saveHistoryCandles(resolved, intervalName, sourceName, nowIso, merged.slice(-600));
        this.setMtfHistory(resolved, tf, merged);
        if (tf === "5m") {
          this.setMtfHistory(resolved, "15m", resampleBars(merged, 15));
          this.setMtfHistory(resolved, "30m", resampleBars(merged, 30));
          this.setMtfHistory(resolved, "1h", resampleBars(merged, 60));
        }
        if (saveRes.failed === 0 && saveRes.persisted > 0) {
          flushed++;
        }
      }
    }
    return flushed;
  }

  evaluateMtfMatrix(underlying: UnderlyingSymbol, assetClass: "SPOT" | "FUTURES"): MultiTimeframeRow[] {
    const tfs: Array<{ tf: TimeframeKey; role: MultiTimeframeRow["role"]; maxFreshSec: number }> = [
      { tf: "1m", role: "EXECUTION", maxFreshSec: Math.max(STALE_AFTER_SECONDS, 180) },
      { tf: "3m", role: "EXECUTION", maxFreshSec: Math.max(STALE_AFTER_SECONDS, 360) },
      { tf: "5m", role: "CORE_SETUP", maxFreshSec: Math.max(STALE_AFTER_SECONDS, 600) },
      { tf: "15m", role: "CORE_SETUP", maxFreshSec: Math.max(STALE_AFTER_SECONDS, 1200) },
      { tf: "30m", role: "HTF_CONFIRMATION", maxFreshSec: 3600 },
      { tf: "1h", role: "HTF_CONFIRMATION", maxFreshSec: 7200 },
      { tf: "4h", role: "HTF_CONFIRMATION", maxFreshSec: 28800 },
      { tf: "1D", role: "HTF_CONFIRMATION", maxFreshSec: 172800 },
      { tf: "1W", role: "HTF_CONFIRMATION", maxFreshSec: 691200 },
      { tf: "1M", role: "HTF_CONFIRMATION", maxFreshSec: 2678400 },
    ];
    const nowMs = Date.now();
    const streamConnected = this.streamStatus.state === "CONNECTED";
    const rows: MultiTimeframeRow[] = tfs.map(({ tf, role, maxFreshSec }) => {
      const rawBars = this.getBarsForTimeframe(underlying, assetClass, tf);
      const lastBarTime = rawBars.length ? rawBars[rawBars.length - 1].timestamp : null;
      const barStatus: "CONFIRMED" | "PARTIAL" = lastBarTime
        ? getBarCompletionStatus(lastBarTime, tf, nowMs)
        : "PARTIAL";
      const confirmedHtfBars =
        role === "HTF_CONFIRMATION"
          ? rawBars.filter((b) => getBarCompletionStatus(b.timestamp, tf, nowMs) === "CONFIRMED")
          : rawBars;
      const bars = role === "HTF_CONFIRMATION" && confirmedHtfBars.length >= 4 ? confirmedHtfBars : rawBars;

      const barAgeSec =
        lastBarTime && Number.isFinite(Date.parse(lastBarTime))
          ? Math.max(0, Math.floor((nowMs - Date.parse(lastBarTime)) / 1000))
          : null;
      const computeFreshness = (): MultiTimeframeRow["freshness"] => {
        if (!rawBars.length || barAgeSec == null) return "UNAVAILABLE";
        if (barAgeSec <= maxFreshSec) return "LIVE_FRESH";
        return streamConnected ? "LIVE_STALE" : "HISTORICAL_RESEARCH";
      };

      if (bars.length < 4 || (role === "HTF_CONFIRMATION" && confirmedHtfBars.length < 4 && barStatus === "PARTIAL" && rawBars.length <= 4)) {
        return {
          timeframe: tf,
          role,
          trend: "UNAVAILABLE",
          structure: barStatus === "PARTIAL" && rawBars.length ? "Forming partial candle excluded" : "Awaiting candles",
          last_break: barStatus === "PARTIAL" && rawBars.length ? "Forming partial candle excluded" : "Awaiting candles",
          last_close: rawBars.length ? rawBars[rawBars.length - 1].close : null,
          change_pct: null,
          bars_count: rawBars.length,
          last_bar_time: lastBarTime,
          bar_age_seconds: barAgeSec,
          bar_status: barStatus,
          freshness: rawBars.length ? computeFreshness() : "UNAVAILABLE",
          htf_conflict_with_ltf: false,
          support_zone: null,
          resistance_zone: null,
        };
      }
      const recent = bars.slice(-40);
      const last = recent[recent.length - 1];
      const first = recent[0];
      const closes = recent.map((b) => b.close);
      const fastLen = Math.min(8, closes.length);
      const slowLen = Math.min(21, closes.length);
      const fastSma = closes.slice(-fastLen).reduce((a, b) => a + b, 0) / fastLen;
      const slowSma = closes.slice(-slowLen).reduce((a, b) => a + b, 0) / slowLen;

      const highs = recent.map((b) => b.high ?? b.close);
      const lows = recent.map((b) => b.low ?? b.close);
      const maxH = Math.max(...highs);
      const minL = Math.min(...lows);
      const midIdx = Math.floor(recent.length / 2);
      const earlyH = Math.max(...highs.slice(0, midIdx));
      const lateH = Math.max(...highs.slice(midIdx));
      const earlyL = Math.min(...lows.slice(0, midIdx));
      const lateL = Math.min(...lows.slice(midIdx));

      let trend: MultiTimeframeRow["trend"] = "NEUTRAL";
      let structure = "Range / Consolidation";
      if (lateH > earlyH && lateL >= earlyL && last.close >= fastSma) {
        trend = "BULLISH";
        structure = "HH / HL · Bullish BOS";
      } else if (lateL < earlyL && lateH <= earlyH && last.close <= fastSma) {
        trend = "BEARISH";
        structure = "LH / LL · Bearish BOS";
      } else if (last.close > fastSma && fastSma > slowSma) {
        trend = "BULLISH";
        structure = "Bullish CHoCH / Momentum";
      } else if (last.close < fastSma && fastSma < slowSma) {
        trend = "BEARISH";
        structure = "Bearish CHoCH / Momentum";
      }

      const chgPct = first.close > 0 ? round2(((last.close - first.close) / first.close) * 100) : null;
      return {
        timeframe: tf,
        role,
        trend,
        structure,
        last_break: structure,
        last_close: round2(last.close),
        change_pct: chgPct,
        bars_count: rawBars.length,
        last_bar_time: lastBarTime,
        bar_age_seconds: barAgeSec,
        bar_status: barStatus,
        freshness: computeFreshness(),
        htf_conflict_with_ltf: false,
        support_zone: `${round2(minL)}`,
        resistance_zone: `${round2(maxH)}`,
      };
    });

    const coreTrends = rows
      .filter((r) => (r.timeframe === "5m" || r.timeframe === "15m") && (r.trend === "BULLISH" || r.trend === "BEARISH"))
      .map((r) => r.trend);
    const ltfBull = coreTrends.filter((t) => t === "BULLISH").length;
    const ltfBear = coreTrends.filter((t) => t === "BEARISH").length;
    const ltfDir = ltfBull > ltfBear ? "BULLISH" : ltfBear > ltfBull ? "BEARISH" : null;
    if (ltfDir) {
      for (const r of rows) {
        if (r.role === "HTF_CONFIRMATION" && (r.trend === "BULLISH" || r.trend === "BEARISH") && r.trend !== ltfDir) {
          r.htf_conflict_with_ltf = true;
        }
      }
    }
    return rows;
  }

  private computeChartOverlaysForBars(
    overlayBars: RawRow[],
    assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY",
    instrument: string,
    tf: TimeframeKey,
    cfg: ResearchConfig
  ) {
    const bars = overlayBars.slice(-220);
    const lb = cfg.swing_lookback || 3;
    const swings: Array<{
      type: "HH" | "HL" | "LH" | "LL";
      price: number;
      time: string;
      idx: number;
      source_event_id: string;
      source_candle_ids: string[];
      ruleset_version: string;
      config_version: string;
      evidence_class: "DERIVED";
    }> = [];
    const swingHighs: Array<{ idx: number; price: number; time: string }> = [];
    const swingLows: Array<{ idx: number; price: number; time: string }> = [];
    for (let i = lb; i < bars.length - lb; i++) {
      const hi = bars[i].high ?? bars[i].close;
      const lo = bars[i].low ?? bars[i].close;
      let isH = true;
      let isL = true;
      for (let j = i - lb; j <= i + lb; j++) {
        if (j === i) continue;
        if ((bars[j].high ?? bars[j].close) >= hi) isH = false;
        if ((bars[j].low ?? bars[j].close) <= lo) isL = false;
      }
      if (isH) {
        const prev = swingHighs[swingHighs.length - 1];
        const typ = !prev || hi >= prev.price ? "HH" : "LH";
        swingHighs.push({ idx: i, price: hi, time: bars[i].timestamp });
        swings.push({
          type: typ,
          price: round2(hi),
          time: bars[i].timestamp,
          idx: i,
          source_event_id: `SWING_${typ}_${bars[i].timestamp}`,
          source_candle_ids: [`${instrument}:${bars[i].timestamp}`],
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED",
        });
      }
      if (isL) {
        const prev = swingLows[swingLows.length - 1];
        const typ = !prev || lo >= prev.price ? "HL" : "LL";
        swingLows.push({ idx: i, price: lo, time: bars[i].timestamp });
        swings.push({
          type: typ,
          price: round2(lo),
          time: bars[i].timestamp,
          idx: i,
          source_event_id: `SWING_${typ}_${bars[i].timestamp}`,
          source_candle_ids: [`${instrument}:${bars[i].timestamp}`],
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED",
        });
      }
    }

    const overlayLiquidity = evaluateLiquidityLevels(
      bars,
      cfg.equal_level_tolerance || 0.0005,
      assetClass === "SPOT" ? "SPOT" : "FUTURES"
    ).map((l) => ({
      ...l,
      asset_class: assetClass,
      source_event_id: l.level_id,
      source_candle_ids: [`${instrument}:${l.source_bar_time}`],
      ruleset_version: CODE_VERSION,
      config_version: cfg.version,
    }));

    const findMatchedLiq = (dir: "BULLISH" | "BEARISH", lvl: number) => {
      const allowed = dir === "BULLISH" ? new Set(["SSL", "EQL", "PDL"]) : new Set(["BSL", "EQH", "PDH"]);
      return overlayLiquidity
        .filter((lv) => allowed.has(lv.liquidity_type) && Math.abs(lv.price - lvl) <= Math.max(lvl * 0.004, 1))
        .sort((a, b) => Math.abs(a.price - lvl) - Math.abs(b.price - lvl))[0] || null;
    };

    const lifecycleSweeps = evaluateSweepLifecycle(bars, Math.max(6, lb * 2), 4, overlayLiquidity);
    const sweeps: Array<Record<string, unknown>> = [];
    const seenSweepIds = new Set<string>();
    for (let i = lb * 2; i < bars.length; i++) {
      const b = bars[i];
      const hi = b.high ?? b.close;
      const lo = b.low ?? b.close;
      const pL = swingLows.filter((s) => s.idx < i - 1).slice(-1)[0];
      const pH = swingHighs.filter((s) => s.idx < i - 1).slice(-1)[0];
      if (pL && lo < pL.price && b.close > pL.price) {
        const refLvl = round2(pL.price);
        const liq = findMatchedLiq("BULLISH", refLvl);
        const lc = lifecycleSweeps.find((s) => s.breach_time === b.timestamp && s.direction === "BULLISH");
        const swpId = lc?.sweep_id || `SWP_SSL_${b.timestamp}_${Math.round(refLvl * 100)}`;
        seenSweepIds.add(swpId);
        sweeps.push({
          sweep_id: swpId,
          liquidity_id: liq?.level_id ?? lc?.liquidity_id ?? `SSL_SWING_${pL.time}`,
          event: "SSL_SWEEP",
          direction: "BULLISH",
          time: b.timestamp,
          breach_time: b.timestamp,
          level: refLvl,
          reference_level: refLvl,
          reference_price: refLvl,
          extreme: round2(lo),
          touches: liq ? Math.max(1, liq.touches) : 1,
          lifecycle_state: lc?.lifecycle_state ?? "RECLAIM_OR_REJECTION",
          idx: i,
          source_event_id: swpId,
          source_candles: [`${instrument}:${pL.time}`, `${instrument}:${b.timestamp}`],
          source_candle_ids: [`${instrument}:${pL.time}`, `${instrument}:${b.timestamp}`],
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED",
          detail: lc?.detail ?? `SSL breach below ${refLvl} & reclaim`,
        });
      }
      if (pH && hi > pH.price && b.close < pH.price) {
        const refLvl = round2(pH.price);
        const liq = findMatchedLiq("BEARISH", refLvl);
        const lc = lifecycleSweeps.find((s) => s.breach_time === b.timestamp && s.direction === "BEARISH");
        const swpId = lc?.sweep_id || `SWP_BSL_${b.timestamp}_${Math.round(refLvl * 100)}`;
        seenSweepIds.add(swpId);
        sweeps.push({
          sweep_id: swpId,
          liquidity_id: liq?.level_id ?? lc?.liquidity_id ?? `BSL_SWING_${pH.time}`,
          event: "BSL_SWEEP",
          direction: "BEARISH",
          time: b.timestamp,
          breach_time: b.timestamp,
          level: refLvl,
          reference_level: refLvl,
          reference_price: refLvl,
          extreme: round2(hi),
          touches: liq ? Math.max(1, liq.touches) : 1,
          lifecycle_state: lc?.lifecycle_state ?? "RECLAIM_OR_REJECTION",
          idx: i,
          source_event_id: swpId,
          source_candles: [`${instrument}:${pH.time}`, `${instrument}:${b.timestamp}`],
          source_candle_ids: [`${instrument}:${pH.time}`, `${instrument}:${b.timestamp}`],
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED",
          detail: lc?.detail ?? `BSL breach above ${refLvl} & rejection`,
        });
      }
    }
    for (const lc of lifecycleSweeps) {
      if (seenSweepIds.has(lc.sweep_id)) continue;
      sweeps.push({
        ...lc,
        source_event_id: lc.sweep_id,
        source_candle_ids: lc.source_candles.map((t) => `${instrument}:${t}`),
        ruleset_version: CODE_VERSION,
        config_version: cfg.version,
      });
    }
    sweeps.sort((a, b) => Date.parse(String(a.time || "")) - Date.parse(String(b.time || "")));

    const structRes = evaluateStructureWithProtectedSwings(bars, lb);
    const breaks = structRes.breaks.map((b) => ({
      ...b,
      source_event_id: `BRK_${b.event}_${b.time}`,
      source_candle_ids: [
        ...(b.reference_time ? [`${instrument}:${b.reference_time}`] : []),
        `${instrument}:${b.time}`,
      ],
      ruleset_version: CODE_VERSION,
      config_version: cfg.version,
    }));
    const zoneLifecycles = evaluateZoneLifecycles(bars, 60, {
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
    });
    const zones = zoneLifecycles.map((z) => ({
      zone_id: z.zone_id,
      zone_type: z.zone_type,
      lower: z.lower,
      upper: z.upper,
      midpoint: z.midpoint,
      time: z.origin_time,
      origin_time: z.origin_time,
      status: z.lifecycle_state,
      lifecycle_state: z.lifecycle_state,
      zone_freshness: z.zone_freshness,
      touches: z.touches,
      first_tested_time: z.first_tested_time,
      invalidated_time: z.invalidated_time,
      transitions: z.transitions,
      source_event_id: z.zone_id,
      source_candle_ids: z.source_candle_ids,
      ruleset_version: CODE_VERSION,
      config_version: cfg.version,
      evidence_class: z.evidence_class,
    }));
    const overlappingOpposingZones = detectOverlappingOpposingZones(zones);
    const separatedZones = splitSeparatedZones(zones);

    const rangeBars = bars.slice(-60);
    const dealHigh = rangeBars.length ? Math.max(...rangeBars.map((r) => r.high ?? r.close)) : 0;
    const dealLow = rangeBars.length ? Math.min(...rangeBars.map((r) => r.low ?? r.close)) : 0;
    const lastPrice = bars.length ? bars[bars.length - 1].close : 0;
    const eqPct = dealHigh > dealLow ? round2(((lastPrice - dealLow) / (dealHigh - dealLow)) * 100) : 50;
    const premiumDiscount = eqPct >= 55 ? "PREMIUM" : eqPct <= 45 ? "DISCOUNT" : "EQUILIBRIUM";

    // IST session day grouping for Opening Range (09:15-09:30), Initial Balance (09:15-10:15), and Daily-Reset VWAP
    const istFmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    const getIstDayAndTime = (ts: string) => {
      const ms = Date.parse(ts);
      if (!Number.isFinite(ms)) return null;
      const pm: Record<string, string> = {};
      for (const p of istFmt.formatToParts(new Date(ms))) pm[p.type] = p.value;
      return { day: `${pm.year}-${pm.month}-${pm.day}`, hhmm: `${pm.hour}:${pm.minute}` };
    };

    const daySessionMap = new Map<
      string,
      {
        orHigh: number | null;
        orLow: number | null;
        orStart: string | null;
        orEnd: string | null;
        ibHigh: number | null;
        ibLow: number | null;
        ibStart: string | null;
        ibEnd: string | null;
        dayHigh: number;
        dayLow: number;
        dayOpen: number;
        dayClose: number;
        dayStartTime: string;
      }
    >();

    const hasRealVolume =
      assetClass !== "SPOT" &&
      bars.some((b) => typeof b.volume === "number" && Number.isFinite(b.volume) && b.volume > 0);
    const vwapSeries: Array<{ time: string; price: number; vwap: number; cvd: number; volume: number; session_date: string }> = [];
    const volumeSeries: Array<{ time: string; volume: number; is_up: boolean }> = [];
    let currentVwapDay = "";
    let pvSum = 0;
    let vSum = 0;
    let cvd = 0;

    for (const b of bars) {
      const ist = getIstDayAndTime(b.timestamp);
      const dayKey = ist?.day || b.timestamp.slice(0, 10);
      const hhmm = ist?.hhmm || "";
      const hi = b.high ?? b.close;
      const lo = b.low ?? b.close;

      const cur = daySessionMap.get(dayKey) || {
        orHigh: null,
        orLow: null,
        orStart: null,
        orEnd: null,
        ibHigh: null,
        ibLow: null,
        ibStart: null,
        ibEnd: null,
        dayHigh: hi,
        dayLow: lo,
        dayOpen: b.open ?? b.close,
        dayClose: b.close,
        dayStartTime: b.timestamp,
      };
      cur.dayHigh = Math.max(cur.dayHigh, hi);
      cur.dayLow = Math.min(cur.dayLow, lo);
      cur.dayClose = b.close;
      if (hhmm >= "09:15" && hhmm < "09:30") {
        cur.orHigh = cur.orHigh == null ? hi : Math.max(cur.orHigh, hi);
        cur.orLow = cur.orLow == null ? lo : Math.min(cur.orLow, lo);
        cur.orStart = cur.orStart || b.timestamp;
        cur.orEnd = b.timestamp;
      }
      if (hhmm >= "09:15" && hhmm < "10:15") {
        cur.ibHigh = cur.ibHigh == null ? hi : Math.max(cur.ibHigh, hi);
        cur.ibLow = cur.ibLow == null ? lo : Math.min(cur.ibLow, lo);
        cur.ibStart = cur.ibStart || b.timestamp;
        cur.ibEnd = b.timestamp;
      }
      daySessionMap.set(dayKey, cur);

      if (hasRealVolume) {
        if (dayKey !== currentVwapDay) {
          currentVwapDay = dayKey;
          pvSum = 0;
          vSum = 0;
          cvd = 0;
        }
        const vol = typeof b.volume === "number" && b.volume > 0 ? b.volume : 0;
        const typical = (hi + lo + b.close) / 3;
        pvSum += typical * vol;
        vSum += vol;
        const barDir = b.close >= (b.open ?? b.close) ? 1 : -1;
        cvd += barDir * vol;
        vwapSeries.push({
          time: b.timestamp,
          price: round2(b.close),
          vwap: vSum > 0 ? round2(pvSum / vSum) : round2(b.close),
          cvd: Math.round(cvd),
          volume: Math.round(vol),
          session_date: dayKey,
        });
        volumeSeries.push({
          time: b.timestamp,
          volume: Math.round(vol),
          is_up: b.close >= (b.open ?? b.close),
        });
      }
    }

    const sortedDayKeys = Array.from(daySessionMap.keys()).sort();
    const latestDayKey = sortedDayKeys.slice(-1)[0] || null;
    const prevDayKey = sortedDayKeys.length >= 2 ? sortedDayKeys[sortedDayKeys.length - 2] : null;
    const latestDay = latestDayKey ? daySessionMap.get(latestDayKey)! : null;
    const prevDaySession = prevDayKey ? daySessionMap.get(prevDayKey)! : null;
    const pdhPdl = prevDaySession
      ? {
          prev_date: prevDayKey,
          pdh: round2(prevDaySession.dayHigh),
          pdl: round2(prevDaySession.dayLow),
          pdc: round2(prevDaySession.dayClose),
          active_from_time: latestDay?.dayStartTime ?? null,
          source_event_id: `PDH_PDL_${prevDayKey}`,
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED" as const,
        }
      : {
          prev_date: null,
          pdh: null,
          pdl: null,
          pdc: null,
          active_from_time: null,
          source_event_id: null,
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "UNKNOWN" as const,
        };

    // (overlayLiquidity computed above to enrich sweeps cleanly)

    const dispWindow = bars.slice(-140);
    const atrSlice = dispWindow.slice(-15);
    let atrVal = 0;
    for (let i = 1; i < atrSlice.length; i++) {
      const hi = atrSlice[i].high ?? atrSlice[i].close;
      const lo = atrSlice[i].low ?? atrSlice[i].close;
      const pc = atrSlice[i - 1].close;
      atrVal += Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
    }
    const overlayAtr = atrSlice.length > 1 ? atrVal / (atrSlice.length - 1) : 0;
    const dispMult = cfg.displacement_range_multiple || 1.5;
    const displacementBars = dispWindow
      .map((b, idx) => {
        const rng = round2((b.high ?? b.close) - (b.low ?? b.close));
        const ratio = overlayAtr > 0 ? round2(rng / overlayAtr) : 0;
        if (!(overlayAtr > 0 && rng > overlayAtr * dispMult)) return null;
        return {
          time: b.timestamp,
          idx,
          dir: b.close >= (b.open ?? b.close) ? 1 : -1,
          ratio,
          range: rng,
          atr: round2(overlayAtr),
          price: round2(b.close),
          source_event_id: `DISP_${b.timestamp}`,
          source_candle_ids: [`${instrument}:${b.timestamp}`],
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
          evidence_class: "DERIVED" as const,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // Asset-isolated Volume Profile on visible tail (never synthesized for SPOT index)
    const vpBars = bars.slice(-80);
    const vpMin = vpBars.length ? Math.min(...vpBars.map((r) => r.low ?? r.close)) : 0;
    const vpMax = vpBars.length ? Math.max(...vpBars.map((r) => r.high ?? r.close)) : 0;
    const binCount = cfg.auction_bins || 20;
    const vpBins = new Array<number>(binCount).fill(0);
    let vpTotalVol = 0;
    if (hasRealVolume && vpMax > vpMin) {
      for (const r of vpBars) {
        const vol = typeof r.volume === "number" && r.volume > 0 ? r.volume : 0;
        if (vol <= 0) continue;
        vpTotalVol += vol;
        const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((r.close - vpMin) / (vpMax - vpMin)) * binCount)));
        vpBins[idx] += vol;
      }
    }
    const pocBin = vpBins.indexOf(Math.max(...vpBins));
    const binStep = vpTotalVol > 0 && vpMax > vpMin ? (vpMax - vpMin) / binCount : 0;
    const pocPrice = binStep > 0 ? round2(vpMin + (pocBin + 0.5) * binStep) : null;
    let vaLowBin = pocBin;
    let vaHighBin = pocBin;
    let vaVol = vpBins[pocBin] || 0;
    const vaTarget = vpTotalVol * 0.7;
    if (binStep > 0) {
      while (vaVol < vaTarget && (vaLowBin > 0 || vaHighBin < binCount - 1)) {
        const leftV = vaLowBin > 0 ? vpBins[vaLowBin - 1] : -1;
        const rightV = vaHighBin < binCount - 1 ? vpBins[vaHighBin + 1] : -1;
        if (rightV >= leftV && vaHighBin < binCount - 1) {
          vaHighBin++;
          vaVol += vpBins[vaHighBin];
        } else if (vaLowBin > 0) {
          vaLowBin--;
          vaVol += vpBins[vaLowBin];
        } else {
          break;
        }
      }
    }
    const valPrice = binStep > 0 ? round2(vpMin + vaLowBin * binStep) : null;
    const vahPrice = binStep > 0 ? round2(vpMin + (vaHighBin + 1) * binStep) : null;

    return {
      asset_class: assetClass,
      instrument,
      timeframe: tf,
      ruleset_version: CODE_VERSION,
      config_version: cfg.version,
      candles: bars.slice(-140),
      swings: swings.slice(-28),
      protected_swings: structRes.protected_swings.slice(-20),
      latest_protected_high: structRes.latest_protected_high,
      latest_protected_low: structRes.latest_protected_low,
      sweeps: sweeps.slice(-14),
      breaks: breaks.slice(-16),
      zones: zones.slice(-18),
      fvg_zones: separatedZones.fvg_zones.slice(-12),
      ob_zones: separatedZones.ob_zones.slice(-12),
      overlapping_opposing_zones: overlappingOpposingZones,
      liquidity_levels: overlayLiquidity.slice(-24),
      displacement_bars: displacementBars.slice(-20),
      pdh_pdl: pdhPdl,
      deal_high: round2(dealHigh),
      deal_low: round2(dealLow),
      equilibrium: round2((dealHigh + dealLow) / 2),
      position_pct: eqPct,
      premium_discount: premiumDiscount,
      opening_range: {
        date: latestDayKey,
        or_high: latestDay?.orHigh != null ? round2(latestDay.orHigh) : null,
        or_low: latestDay?.orLow != null ? round2(latestDay.orLow) : null,
        start_time: latestDay?.orStart ?? null,
        end_time: latestDay?.orEnd ?? null,
      },
      initial_balance: {
        date: latestDayKey,
        ib_high: latestDay?.ibHigh != null ? round2(latestDay.ibHigh) : null,
        ib_low: latestDay?.ibLow != null ? round2(latestDay.ibLow) : null,
        start_time: latestDay?.ibStart ?? null,
        end_time: latestDay?.ibEnd ?? null,
      },
      volume_available: hasRealVolume && volumeSeries.length > 0,
      volume_series: hasRealVolume ? volumeSeries.slice(-140) : [],
      vwap_available: hasRealVolume && vwapSeries.length > 0,
      vwap_note:
        assetClass === "SPOT"
          ? "SPOT index has no exchange-traded volume (VWAP isolated to FUTURES/OPTIONS/EQUITY)"
          : hasRealVolume
          ? "IST 09:15 session-reset VWAP"
          : "Awaiting bar volume for VWAP",
      vwap_series: vwapSeries.slice(-140),
      volume_profile: {
        available: binStep > 0 && vpTotalVol > 0,
        note:
          assetClass === "SPOT"
            ? "SPOT index has no exchange-traded volume (POC/VAH/VAL isolated)"
            : vpTotalVol > 0
            ? "Computed strictly on active chart asset bars"
            : "Awaiting bar volume",
        low: round2(vpMin),
        high: round2(vpMax),
        poc: pocPrice,
        vah: vahPrice,
        val: valPrice,
        window_start_time: vpBars.length ? vpBars[0].timestamp : null,
        window_end_time: vpBars.length ? vpBars[vpBars.length - 1].timestamp : null,
        total_volume: Math.round(vpTotalVol),
        bins: vpBins,
        poc_bin: pocBin,
      },
    };
  }

  getIndexAnalytics(
    underlying: UnderlyingSymbol,
    tf: TimeframeKey = "5m",
    chartAsset?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY",
    customInstrument?: string,
    options?: { researchFallback?: boolean }
  ) {
    const cfg = loadConfig();
    const nearFutResolved = this.resolveNearFuturesContract(
      underlying,
      chartAsset === "FUTURES" ? customInstrument : undefined
    );
    const futBars = this.getBarsForTimeframe(
      underlying,
      "FUTURES",
      tf,
      chartAsset === "FUTURES" ? customInstrument : nearFutResolved.instrument
    );
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const selectionExplicit = Boolean(chartAsset);
    const researchFallbackAllowed = options?.researchFallback === true;
    let researchFallbackUsed = false;
    let selectionReason = selectionExplicit ? `EXPLICIT_${chartAsset}` : "AUTO_ACTIVE_FUTURES_OR_SPOT";

    let requestedAsset: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
    let isolatedAssetBars: RawRow[];
    if (chartAsset === "SPOT") {
      requestedAsset = "SPOT";
      isolatedAssetBars = spotBars;
    } else if (chartAsset === "FUTURES") {
      requestedAsset = "FUTURES";
      if (futBars.length > 0) {
        isolatedAssetBars = futBars;
      } else if (researchFallbackAllowed && spotBars.length > 0) {
        isolatedAssetBars = spotBars;
        researchFallbackUsed = true;
        selectionReason = "RESEARCH_FALLBACK_FUTURES_TO_SPOT";
      } else {
        isolatedAssetBars = [];
      }
    } else if (chartAsset) {
      requestedAsset = chartAsset;
      isolatedAssetBars = this.getBarsForTimeframe(underlying, requestedAsset, tf, customInstrument);
    } else {
      if (futBars.length >= 6 && !nearFutResolved.expired) {
        requestedAsset = "FUTURES";
        isolatedAssetBars = futBars;
        selectionReason = "AUTO_ACTIVE_FUTURES";
      } else if (spotBars.length > 0) {
        requestedAsset = "SPOT";
        isolatedAssetBars = spotBars;
        selectionReason = nearFutResolved.expired ? "AUTO_SPOT_FUTURES_EXPIRED" : "AUTO_SPOT_DEFAULT";
      } else {
        requestedAsset = futBars.length >= 6 ? "FUTURES" : "SPOT";
        isolatedAssetBars = requestedAsset === "FUTURES" ? futBars : spotBars;
        selectionReason = requestedAsset === "FUTURES" ? "AUTO_FUTURES_AVAILABLE" : "AUTO_SPOT_DEFAULT";
      }
    }

    const primaryAsset: "FUTURES" | "SPOT" =
      requestedAsset === "SPOT"
        ? "SPOT"
        : requestedAsset === "FUTURES"
        ? "FUTURES"
        : futBars.length >= 6 && !nearFutResolved.expired
        ? "FUTURES"
        : "SPOT";
    const analyticsSourceStatus: "AVAILABLE" | "UNKNOWN" =
      isolatedAssetBars.length > 0 ? "AVAILABLE" : "UNKNOWN";
    const analyticsMissingReason =
      isolatedAssetBars.length > 0
        ? null
        : requestedAsset === "SPOT"
        ? "SPOT_BARS_UNAVAILABLE"
        : requestedAsset === "FUTURES"
        ? "FUTURES_BARS_UNAVAILABLE"
        : `${requestedAsset}_BARS_UNAVAILABLE`;
    const bars = isolatedAssetBars.slice(-220);

    // Swings, BOS/CHoCH, Sweeps, FVG, OB, Premium/Discount
    const swings: Array<{ type: "HH" | "HL" | "LH" | "LL"; price: number; time: string; idx: number }> = [];
    const swingHighs: Array<{ idx: number; price: number; time: string }> = [];
    const swingLows: Array<{ idx: number; price: number; time: string }> = [];
    const lb = cfg.swing_lookback || 3;
    for (let i = lb; i < bars.length - lb; i++) {
      const hi = bars[i].high ?? bars[i].close;
      const lo = bars[i].low ?? bars[i].close;
      let isH = true;
      let isL = true;
      for (let j = i - lb; j <= i + lb; j++) {
        if (j === i) continue;
        if ((bars[j].high ?? bars[j].close) >= hi) isH = false;
        if ((bars[j].low ?? bars[j].close) <= lo) isL = false;
      }
      if (isH) {
        const prev = swingHighs[swingHighs.length - 1];
        const typ = !prev || hi >= prev.price ? "HH" : "LH";
        swingHighs.push({ idx: i, price: hi, time: bars[i].timestamp });
        swings.push({ type: typ, price: round2(hi), time: bars[i].timestamp, idx: i });
      }
      if (isL) {
        const prev = swingLows[swingLows.length - 1];
        const typ = !prev || lo >= prev.price ? "HL" : "LL";
        swingLows.push({ idx: i, price: lo, time: bars[i].timestamp });
        swings.push({ type: typ, price: round2(lo), time: bars[i].timestamp, idx: i });
      }
    }

    const analyticsLiquidity = evaluateLiquidityLevels(
      bars,
      cfg.equal_level_tolerance || 0.0005,
      primaryAsset
    );
    const matchAnalyticsLiq = (dir: "BULLISH" | "BEARISH", lvl: number) => {
      const allowed = dir === "BULLISH" ? new Set(["SSL", "EQL", "PDL"]) : new Set(["BSL", "EQH", "PDH"]);
      return analyticsLiquidity
        .filter((lv) => allowed.has(lv.liquidity_type) && Math.abs(lv.price - lvl) <= Math.max(lvl * 0.004, 1))
        .sort((a, b) => Math.abs(a.price - lvl) - Math.abs(b.price - lvl))[0] || null;
    };
    const analyticsLifecycleSweeps = evaluateSweepLifecycle(bars, Math.max(6, lb * 2), 4, analyticsLiquidity);
    const sweeps: Array<Record<string, unknown>> = [];
    const seenAnalyticsSweepIds = new Set<string>();
    for (let i = lb * 2; i < bars.length; i++) {
      const b = bars[i];
      const hi = b.high ?? b.close;
      const lo = b.low ?? b.close;
      const pL = swingLows.filter((s) => s.idx < i - 1).slice(-1)[0];
      const pH = swingHighs.filter((s) => s.idx < i - 1).slice(-1)[0];
      if (pL && lo < pL.price && b.close > pL.price) {
        const refLvl = round2(pL.price);
        const liq = matchAnalyticsLiq("BULLISH", refLvl);
        const lc = analyticsLifecycleSweeps.find((s) => s.breach_time === b.timestamp && s.direction === "BULLISH");
        const swpId = lc?.sweep_id || `SWP_SSL_${b.timestamp}_${Math.round(refLvl * 100)}`;
        seenAnalyticsSweepIds.add(swpId);
        sweeps.push({
          sweep_id: swpId,
          liquidity_id: liq?.level_id ?? lc?.liquidity_id ?? `SSL_SWING_${pL.time}`,
          event: "SSL_SWEEP",
          direction: "BULLISH",
          time: b.timestamp,
          breach_time: b.timestamp,
          level: refLvl,
          reference_level: refLvl,
          reference_price: refLvl,
          extreme: round2(lo),
          touches: liq ? Math.max(1, liq.touches) : 1,
          lifecycle_state: lc?.lifecycle_state ?? "RECLAIM_OR_REJECTION",
          source_candles: [pL.time, b.timestamp],
          idx: i,
          evidence_class: "DERIVED",
          detail: lc?.detail ?? `SSL breach below ${refLvl} & reclaim`,
        });
      }
      if (pH && hi > pH.price && b.close < pH.price) {
        const refLvl = round2(pH.price);
        const liq = matchAnalyticsLiq("BEARISH", refLvl);
        const lc = analyticsLifecycleSweeps.find((s) => s.breach_time === b.timestamp && s.direction === "BEARISH");
        const swpId = lc?.sweep_id || `SWP_BSL_${b.timestamp}_${Math.round(refLvl * 100)}`;
        seenAnalyticsSweepIds.add(swpId);
        sweeps.push({
          sweep_id: swpId,
          liquidity_id: liq?.level_id ?? lc?.liquidity_id ?? `BSL_SWING_${pH.time}`,
          event: "BSL_SWEEP",
          direction: "BEARISH",
          time: b.timestamp,
          breach_time: b.timestamp,
          level: refLvl,
          reference_level: refLvl,
          reference_price: refLvl,
          extreme: round2(hi),
          touches: liq ? Math.max(1, liq.touches) : 1,
          lifecycle_state: lc?.lifecycle_state ?? "RECLAIM_OR_REJECTION",
          source_candles: [pH.time, b.timestamp],
          idx: i,
          evidence_class: "DERIVED",
          detail: lc?.detail ?? `BSL breach above ${refLvl} & rejection`,
        });
      }
    }
    for (const lc of analyticsLifecycleSweeps) {
      if (seenAnalyticsSweepIds.has(lc.sweep_id)) continue;
      sweeps.push({ ...lc });
    }
    sweeps.sort((a, b) => Date.parse(String(a.time || "")) - Date.parse(String(b.time || "")));

    const structRes = evaluateStructureWithProtectedSwings(bars, lb);
    const breaks: Array<Record<string, unknown>> = structRes.breaks.map((b) => ({ ...b }));

    const analyticsZoneLifecycles = evaluateZoneLifecycles(bars, 60, {
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
    });
    const zones: Array<Record<string, unknown>> = analyticsZoneLifecycles.map((z) => ({
      zone_id: z.zone_id,
      zone_type: z.zone_type,
      lower: z.lower,
      upper: z.upper,
      midpoint: z.midpoint,
      time: z.origin_time,
      origin_time: z.origin_time,
      status: z.lifecycle_state,
      lifecycle_state: z.lifecycle_state,
      zone_freshness: z.zone_freshness,
      touches: z.touches,
      first_tested_time: z.first_tested_time,
      invalidated_time: z.invalidated_time,
      transitions: z.transitions,
      source_candle_ids: z.source_candle_ids,
      evidence_class: z.evidence_class,
    }));
    const analyticsOverlappingZones = detectOverlappingOpposingZones(
      zones as Array<{ zone_id: string; zone_type: string; lower: number; upper: number; lifecycle_state?: string }>
    );

    // Dealing range & Premium/Discount
    const rangeBars = bars.slice(-60);
    const dealHigh = rangeBars.length ? Math.max(...rangeBars.map((r) => r.high ?? r.close)) : 0;
    const dealLow = rangeBars.length ? Math.min(...rangeBars.map((r) => r.low ?? r.close)) : 0;
    const lastPrice = bars.length ? bars[bars.length - 1].close : 0;
    const eqPct = dealHigh > dealLow ? round2(((lastPrice - dealLow) / (dealHigh - dealLow)) * 100) : 50;
    const premiumDiscount = eqPct >= 55 ? "PREMIUM" : eqPct <= 45 ? "DISCOUNT" : "EQUILIBRIUM";

    // Isolated Volume Profile & VWAP: strictly omitted for SPOT index (never mix Futures volume into Spot view)
    const vpBars = requestedAsset === "SPOT" ? [] : (requestedAsset === "FUTURES" ? futBars : isolatedAssetBars).slice(-80);
    const vpMin = vpBars.length ? Math.min(...vpBars.map((r) => r.low ?? r.close)) : 0;
    const vpMax = vpBars.length ? Math.max(...vpBars.map((r) => r.high ?? r.close)) : 0;
    const binCount = 20;
    const vpBins = new Array<number>(binCount).fill(0);
    let vpTotalVol = 0;
    let pvSum = 0;
    let vSum = 0;
    let cvd = 0;
    let vwapResetDay = "";
    const vwapIstFmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const vwapSeries: Array<{ time: string; price: number; vwap: number; cvd: number; volume: number }> = [];

    for (const r of vpBars) {
      const rMs = Date.parse(r.timestamp);
      const istDay = Number.isFinite(rMs) ? vwapIstFmt.format(new Date(rMs)) : r.timestamp.slice(0, 10);
      if (istDay !== vwapResetDay) {
        vwapResetDay = istDay;
        pvSum = 0;
        vSum = 0;
        cvd = 0;
      }
      const vol = typeof r.volume === "number" && r.volume > 0 ? r.volume : 0;
      const typical = ((r.high ?? r.close) + (r.low ?? r.close) + r.close) / 3;
      pvSum += typical * vol;
      vSum += vol;
      vpTotalVol += vol;
      const barDir = r.close >= (r.open ?? r.close) ? 1 : -1;
      cvd += barDir * vol;
      if (vpMax > vpMin && vol > 0) {
        const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((r.close - vpMin) / (vpMax - vpMin)) * binCount)));
        vpBins[idx] += vol;
      }
      vwapSeries.push({
        time: r.timestamp,
        price: round2(r.close),
        vwap: vSum > 0 ? round2(pvSum / vSum) : round2(r.close),
        cvd: Math.round(cvd),
        volume: Math.round(vol),
      });
    }
    const pocBin = vpBins.indexOf(Math.max(...vpBins));
    const binStep = vpMax > vpMin ? (vpMax - vpMin) / binCount : 0;
    const pocPrice = binStep > 0 ? round2(vpMin + (pocBin + 0.5) * binStep) : null;
    // Value area (70% around POC)
    let vaLowBin = pocBin;
    let vaHighBin = pocBin;
    let vaVol = vpBins[pocBin] || 0;
    const vaTarget = vpTotalVol * 0.7;
    while (vaVol < vaTarget && (vaLowBin > 0 || vaHighBin < binCount - 1)) {
      const leftV = vaLowBin > 0 ? vpBins[vaLowBin - 1] : -1;
      const rightV = vaHighBin < binCount - 1 ? vpBins[vaHighBin + 1] : -1;
      if (rightV >= leftV && vaHighBin < binCount - 1) {
        vaHighBin++;
        vaVol += vpBins[vaHighBin];
      } else if (vaLowBin > 0) {
        vaLowBin--;
        vaVol += vpBins[vaLowBin];
      } else {
        break;
      }
    }
    const valPrice = binStep > 0 ? round2(vpMin + vaLowBin * binStep) : null;
    const vahPrice = binStep > 0 ? round2(vpMin + (vaHighBin + 1) * binStep) : null;

    // Developing POC tracking across first 50% vs current 100% of profile window
    const halfBins = new Array<number>(binCount).fill(0);
    const halfCount = Math.max(1, Math.floor(vpBars.length / 2));
    for (const r of vpBars.slice(0, halfCount)) {
      const vol = typeof r.volume === "number" && r.volume > 0 ? r.volume : 0;
      if (vpMax > vpMin && vol > 0) {
        const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((r.close - vpMin) / (vpMax - vpMin)) * binCount)));
        halfBins[idx] += vol;
      }
    }
    const halfPocBin = halfBins.indexOf(Math.max(...halfBins));
    const priorDevelopingPoc = binStep > 0 && vpTotalVol > 0 ? round2(vpMin + (halfPocBin + 0.5) * binStep) : null;
    const developingPocDelta = priorDevelopingPoc !== null && pocPrice !== null ? round2(pocPrice - priorDevelopingPoc) : null;

    // HVN / LVN zones & Relative Volume (RVOL)
    const meanBinVol = vpTotalVol > 0 ? vpTotalVol / binCount : 0;
    const hvnZones: Array<{ bin_idx: number; low: number; high: number; volume: number }> = [];
    const lvnZones: Array<{ bin_idx: number; low: number; high: number; volume: number }> = [];
    if (binStep > 0 && meanBinVol > 0) {
      for (let idx = 0; idx < binCount; idx++) {
        const vol = vpBins[idx];
        const low = round2(vpMin + idx * binStep);
        const high = round2(vpMin + (idx + 1) * binStep);
        if (vol >= meanBinVol * 1.35) {
          hvnZones.push({ bin_idx: idx, low, high, volume: Math.round(vol) });
        } else if (vol > 0 && vol <= meanBinVol * 0.65) {
          lvnZones.push({ bin_idx: idx, low, high, volume: Math.round(vol) });
        }
      }
    }
    const rvolSlice = vpBars.slice(-21);
    const prev20Vols = rvolSlice
      .slice(0, -1)
      .map((b) => (typeof b.volume === "number" && b.volume > 0 ? b.volume : 0))
      .filter((v) => v > 0);
    const latestBarVol =
      rvolSlice.length && typeof rvolSlice[rvolSlice.length - 1].volume === "number"
        ? (rvolSlice[rvolSlice.length - 1].volume as number)
        : null;
    const avgVol20 = prev20Vols.length
      ? Math.round(prev20Vols.reduce((a, b) => a + b, 0) / prev20Vols.length)
      : null;
    const rvol =
      latestBarVol != null && avgVol20 != null && avgVol20 > 0
        ? round2(latestBarVol / avgVol20)
        : null;
    const volumeSpike = rvol != null && rvol >= 1.5;

    // Spot, Futures, Next-Month Calendar Spread & Central Price Reconciliation
    const nearFutMeta = nearFutResolved.meta;
    const nearFutTargetInst = nearFutResolved.instrument;
    const nextFutMeta =
      Object.values(this.instrumentMap).find(
        (m) => m.asset_class === "FUTURES" && m.underlying === underlying && m.instrument.includes("-FUT-NEXT-")
      ) ?? null;
    const spotQuote = this.liveLatest.find((q) => q.asset_class === "SPOT" && String(q.instrument || "") === `${underlying}-SPOT`);
    const futQuote =
      this.liveLatest.find((q) => q.asset_class === "FUTURES" && String(q.instrument || "") === nearFutTargetInst) ??
      (nearFutTargetInst === `${underlying}-FUT`
        ? this.liveLatest.find(
            (q) =>
              q.asset_class === "FUTURES" &&
              String(q.instrument || "").startsWith(`${underlying}-FUT`) &&
              !String(q.instrument || "").includes("-FUT-NEXT-")
          )
        : undefined);
    const nextFutQuote = nextFutMeta
      ? this.liveLatest.find((q) => q.asset_class === "FUTURES" && String(q.instrument || "") === nextFutMeta.instrument)
      : this.liveLatest.find(
          (q) => q.asset_class === "FUTURES" && String(q.instrument || "").startsWith(`${underlying}-FUT-NEXT-`)
        );
    const vixQuote = this.liveLatest.find((q) => String(q.instrument || "") === "INDIA-VIX");
    const reconciliation = reconcileUnderlyingPrices({
      underlying,
      spotQuote: spotQuote ?? null,
      futQuote: futQuote ?? null,
      nextFutQuote: nextFutQuote ?? null,
      spotBars,
      futBars,
      nearFutMeta,
      nextFutMeta,
      maxSkewSeconds: cfg.max_timestamp_skew_seconds,
      staleAfterSeconds: STALE_AFTER_SECONDS,
    });
    const spotLtp = reconciliation.spot_ltp;
    const futLtp = reconciliation.futures_ltp;
    const nextFutLtp = reconciliation.next_futures_ltp;
    const basis = reconciliation.basis;
    const calendarSpread = reconciliation.calendar_spread;
    const spotQuoteTime = reconciliation.spot_timestamp;
    const futQuoteTime = reconciliation.futures_timestamp;
    const basisSkewSec = reconciliation.timestamp_skew_seconds;
    const basisContext = {
      spot_instrument: reconciliation.spot_instrument,
      futures_instrument: reconciliation.futures_instrument,
      expiry: reconciliation.futures_expiry,
      spot_time: spotQuoteTime,
      future_time: futQuoteTime,
      timestamp_skew_seconds: basisSkewSec,
      skew_exceeded: reconciliation.reconciliation_status === "SKEW_EXCEEDED",
      basis,
      basis_status: reconciliation.basis_status,
      reconciliation_status: reconciliation.reconciliation_status,
      reconciliation_reason: reconciliation.reconciliation_reason,
      calendar_spread: calendarSpread,
    };

    // Options Chain & PCR & Max Pain & Greeks + Per-Contract Research Integrity Validation
    const todayIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const allConfigOptExpiries = Array.from(
      new Set(
        Object.values(this.instrumentMap)
          .filter((m) => m.asset_class === "OPTIONS" && (!m.underlying || m.underlying.toUpperCase() === underlying) && m.expiry)
          .map((m) => normalizeExpiryIso(m.expiry))
          .filter((e): e is string => Boolean(e))
      )
    ).sort();
    const activeOptExpiries = allConfigOptExpiries.filter((e) => e >= todayIst);
    const nearestExpiry = (activeOptExpiries[0] || allConfigOptExpiries[0]) ?? null;

    const greekContracts = Array.isArray(this.greeksSnapshot?.contracts)
      ? (this.greeksSnapshot.contracts as Array<Record<string, unknown>>)
      : [];
    const greeksSource =
      typeof this.greeksSnapshot?.source === "string" && this.greeksSnapshot.source
        ? this.greeksSnapshot.source
        : null;
    const greeksTimestamp =
      typeof this.greeksSnapshot?.received_at === "string"
        ? this.greeksSnapshot.received_at
        : typeof this.greeksSnapshot?.updated_at === "string"
        ? this.greeksSnapshot.updated_at
        : null;
    const greeksAgeSec =
      greeksTimestamp && Number.isFinite(Date.parse(greeksTimestamp))
        ? Math.max(0, Math.round((Date.now() - Date.parse(greeksTimestamp)) / 1000))
        : null;
    const greeksFresh = greeksAgeSec !== null && greeksAgeSec <= GREEKS_STALE_AFTER_SECONDS;
    const snapUnderlyingSingle =
      typeof this.greeksSnapshot?.underlying === "string" && !this.greeksSnapshot.underlying.includes("&")
        ? this.greeksSnapshot.underlying.trim().toUpperCase()
        : "";
    const snapExpiriesMap = (this.greeksSnapshot?.expiries as Record<string, unknown> | undefined) || {};
    const greeksUnderlyingMatched = greekContracts.some(
      (g) => (typeof g.underlying === "string" ? g.underlying.trim().toUpperCase() : snapUnderlyingSingle) === underlying
    );
    let greeksExpiryMatchedAny = false;

    const optQuotes = this.liveLatest.filter(
      (q) => q.asset_class === "OPTIONS" && String(q.instrument || "").startsWith(`${underlying}-`)
    );
    interface OptionStrikeLegMeta {
      instrument: string | null;
      token: string | null;
      expiry: string | null;
      expiry_status: OptionExpiryStatus;
      quote_timestamp: string | null;
      quote_age_seconds: number | null;
      quote_freshness: PerInstrumentFreshnessState;
      bid: number | null;
      ask: number | null;
      bid_ask_available: boolean;
      spread_points: number | null;
      spread_pct: number | null;
      spread_quality: OptionSpreadQuality;
      liquidity_status: OptionLiquidityStatus;
      oi_provenance: OptionProvenanceTag;
      volume_provenance: OptionProvenanceTag;
      greeks_source: string | null;
      greeks_timestamp: string | null;
      greeks_fresh: boolean;
      iv_source: string;
      iv_available: boolean;
    }
    const emptyLegMeta = (): OptionStrikeLegMeta => ({
      instrument: null,
      token: null,
      expiry: null,
      expiry_status: "MISSING_EXPIRY",
      quote_timestamp: null,
      quote_age_seconds: null,
      quote_freshness: "UNAVAILABLE",
      bid: null,
      ask: null,
      bid_ask_available: false,
      spread_points: null,
      spread_pct: null,
      spread_quality: "UNAVAILABLE",
      liquidity_status: "UNKNOWN",
      oi_provenance: "UNKNOWN",
      volume_provenance: "UNKNOWN",
      greeks_source: null,
      greeks_timestamp: null,
      greeks_fresh: false,
      iv_source: "UNAVAILABLE",
      iv_available: false,
    });
    const strikeMap = new Map<
      number,
      {
        strike: number;
        ce_instrument: string | null;
        pe_instrument: string | null;
        ce_ltp: number | null;
        pe_ltp: number | null;
        ce_oi: number | null;
        pe_oi: number | null;
        ce_vol: number | null;
        pe_vol: number | null;
        ce_iv: number | null;
        pe_iv: number | null;
        ce_delta: number | null;
        pe_delta: number | null;
        ce_gamma: number | null;
        pe_gamma: number | null;
        ce_theta: number | null;
        pe_theta: number | null;
        ce_vega: number | null;
        pe_vega: number | null;
        ce_validation: OptionStrikeLegMeta;
        pe_validation: OptionStrikeLegMeta;
      }
    >();
    let totalCeOi: number | null = null;
    let totalPeOi: number | null = null;
    let totalCeVol: number | null = null;
    let totalPeVol: number | null = null;
    const rejectedContracts: Array<{ instrument: string; reason: string }> = [];
    let validContractsCount = 0;
    let tokenMissingCount = 0;
    let expiryMissingCount = 0;
    let expiryMismatchCount = 0;
    let expiredCount = 0;
    let freshQuotesCount = 0;
    let staleQuotesCount = 0;
    let unavailableQuotesCount = 0;
    let bidAskAvailableCount = 0;
    let wideOrCrossedSpreadCount = 0;
    let liquidContractsCount = 0;
    let oiObservedCount = 0;
    let volumeObservedCount = 0;
    let ivAvailableCount = 0;

    for (const q of optQuotes) {
      const instName = String(q.instrument || "");
      const meta = Object.values(this.instrumentMap).find((m) => m.instrument === instName);
      if (!meta) {
        rejectedContracts.push({ instrument: instName, reason: "INSTRUMENT_METADATA_MISSING" });
        continue;
      }
      if (meta.asset_class !== "OPTIONS") {
        rejectedContracts.push({ instrument: instName, reason: "ASSET_CLASS_MISMATCH" });
        continue;
      }
      if (meta.underlying && meta.underlying.toUpperCase() !== underlying) {
        rejectedContracts.push({ instrument: instName, reason: `UNDERLYING_MISMATCH:${meta.underlying}` });
        continue;
      }
      if (!meta.strike || !Number.isFinite(meta.strike) || meta.strike <= 0) {
        rejectedContracts.push({ instrument: instName, reason: "STRIKE_MISSING_OR_INVALID" });
        continue;
      }
      if (meta.option_type !== "CE" && meta.option_type !== "PE") {
        rejectedContracts.push({ instrument: instName, reason: `OPTION_TYPE_INVALID:${String(meta.option_type || "NONE")}` });
        continue;
      }

      validContractsCount++;
      const token = resolveInstrumentToken(this.instrumentMap, instName, meta);
      if (!token) tokenMissingCount++;

      const contractExpiryIso = normalizeExpiryIso(meta.expiry || q.expiry);
      let expiryStatus: OptionExpiryStatus;
      if (!contractExpiryIso) {
        expiryStatus = "MISSING_EXPIRY";
        expiryMissingCount++;
      } else if (contractExpiryIso < todayIst) {
        expiryStatus = "EXPIRED";
        expiredCount++;
      } else if (nearestExpiry && contractExpiryIso !== nearestExpiry) {
        expiryStatus = "MISMATCH_NEAREST";
        expiryMismatchCount++;
      } else {
        expiryStatus = "MATCHED_NEAREST";
      }

      const quoteTsRaw = q.receive_time || q.timestamp;
      const quoteTs = quoteTsRaw ? String(quoteTsRaw) : null;
      const quoteAgeSec =
        quoteTs && Number.isFinite(Date.parse(quoteTs))
          ? Math.max(0, Math.round((Date.now() - Date.parse(quoteTs)) / 1000))
          : null;
      const quoteFreshness: PerInstrumentFreshnessState =
        quoteAgeSec != null
          ? quoteAgeSec <= STALE_AFTER_SECONDS
            ? "LIVE_FRESH"
            : "LIVE_STALE"
          : "UNAVAILABLE";
      if (quoteFreshness === "LIVE_FRESH") freshQuotesCount++;
      else if (quoteFreshness === "LIVE_STALE") staleQuotesCount++;
      else unavailableQuotesCount++;

      const depthEntry = this.liveDepth.find((d) => d.instrument === instName);
      const latestOptDepth = depthEntry?.snapshots[depthEntry.snapshots.length - 1];
      const rawBid = safeFiniteNumber(q.bid) ?? latestOptDepth?.bids[0]?.price ?? null;
      const rawAsk = safeFiniteNumber(q.ask) ?? latestOptDepth?.asks[0]?.price ?? null;

      const oi = safeFiniteNumber(q.oi);
      const vol = safeFiniteNumber(q.volume);
      const ltp = safeFiniteNumber(q.last_price);
      const oiProv = classifyQuoteProvenance(oi, q.source);
      const volProv = classifyQuoteProvenance(vol, q.source);
      if (oiProv !== "UNKNOWN") oiObservedCount++;
      if (volProv !== "UNKNOWN") volumeObservedCount++;

      const spreadLiq = classifyOptionSpreadAndLiquidity({
        ltp,
        bid: rawBid,
        ask: rawAsk,
        oi,
        vol,
      });
      if (spreadLiq.bid_ask_available) bidAskAvailableCount++;
      if (spreadLiq.spread_quality === "WIDE" || spreadLiq.spread_quality === "INVALID_CROSSED") {
        wideOrCrossedSpreadCount++;
      }
      if (spreadLiq.liquidity_status === "LIQUID") liquidContractsCount++;

      const gk = greekContracts.find((g) => {
        const gUnderlying = (typeof g.underlying === "string" ? g.underlying.trim().toUpperCase() : snapUnderlyingSingle);
        if (!gUnderlying || gUnderlying !== underlying) return false;
        if (Number(g.strike) !== meta.strike || String(g.option_type).toUpperCase() !== meta.option_type) {
          return false;
        }
        const gExpIso = normalizeExpiryIso(
          g.expiry ?? snapExpiriesMap[underlying] ?? (gUnderlying === snapUnderlyingSingle ? this.greeksSnapshot?.expiry : null)
        );
        if (gExpIso) {
          if (!contractExpiryIso || gExpIso !== contractExpiryIso) return false;
          greeksExpiryMatchedAny = true;
        }
        return true;
      });
      const quoteIv = safeFiniteNumber(q.iv);
      const gkIv = gk?.implied_volatility != null ? safeFiniteNumber(gk.implied_volatility) : null;
      const resolvedIv = gkIv ?? quoteIv;
      const ivSource = gkIv != null ? (greeksSource || "ANGEL_ONE_OPTION_GREEKS_API") : quoteIv != null ? "QUOTE_IV" : "UNAVAILABLE";
      if (resolvedIv != null) ivAvailableCount++;

      const legMeta: OptionStrikeLegMeta = {
        instrument: instName,
        token,
        expiry: contractExpiryIso || meta.expiry || null,
        expiry_status: expiryStatus,
        quote_timestamp: quoteTs,
        quote_age_seconds: quoteAgeSec,
        quote_freshness: quoteFreshness,
        bid: spreadLiq.bid,
        ask: spreadLiq.ask,
        bid_ask_available: spreadLiq.bid_ask_available,
        spread_points: spreadLiq.spread_points,
        spread_pct: spreadLiq.spread_pct,
        spread_quality: spreadLiq.spread_quality,
        liquidity_status: spreadLiq.liquidity_status,
        oi_provenance: oiProv,
        volume_provenance: volProv,
        greeks_source: gk ? greeksSource : null,
        greeks_timestamp: gk ? greeksTimestamp : null,
        greeks_fresh: gk ? greeksFresh : false,
        iv_source: ivSource,
        iv_available: resolvedIv != null,
      };

      const row = strikeMap.get(meta.strike) || {
        strike: meta.strike,
        ce_instrument: null,
        pe_instrument: null,
        ce_ltp: null,
        pe_ltp: null,
        ce_oi: null,
        pe_oi: null,
        ce_vol: null,
        pe_vol: null,
        ce_iv: null,
        pe_iv: null,
        ce_delta: null,
        pe_delta: null,
        ce_gamma: null,
        pe_gamma: null,
        ce_theta: null,
        pe_theta: null,
        ce_vega: null,
        pe_vega: null,
        ce_validation: emptyLegMeta(),
        pe_validation: emptyLegMeta(),
      };
      if (meta.option_type === "CE") {
        row.ce_instrument = instName;
        row.ce_ltp = ltp;
        row.ce_oi = oi;
        row.ce_vol = vol;
        row.ce_iv = resolvedIv;
        row.ce_delta = gk?.delta != null ? Number(gk.delta) : null;
        row.ce_gamma = gk?.gamma != null ? Number(gk.gamma) : null;
        row.ce_theta = gk?.theta != null ? Number(gk.theta) : null;
        row.ce_vega = gk?.vega != null ? Number(gk.vega) : null;
        row.ce_validation = legMeta;
        if (oi !== null) totalCeOi = (totalCeOi ?? 0) + oi;
        if (vol !== null) totalCeVol = (totalCeVol ?? 0) + vol;
      } else {
        row.pe_instrument = instName;
        row.pe_ltp = ltp;
        row.pe_oi = oi;
        row.pe_vol = vol;
        row.pe_iv = resolvedIv;
        row.pe_delta = gk?.delta != null ? Number(gk.delta) : null;
        row.pe_gamma = gk?.gamma != null ? Number(gk.gamma) : null;
        row.pe_theta = gk?.theta != null ? Number(gk.theta) : null;
        row.pe_vega = gk?.vega != null ? Number(gk.vega) : null;
        row.pe_validation = legMeta;
        if (oi !== null) totalPeOi = (totalPeOi ?? 0) + oi;
        if (vol !== null) totalPeVol = (totalPeVol ?? 0) + vol;
      }
      strikeMap.set(meta.strike, row);
    }

    const rawOptionChain = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const maxCeStrike = rawOptionChain.reduce((best, r) => ((r.ce_oi || 0) > (best?.ce_oi || 0) ? r : best), rawOptionChain[0]);
    const maxPeStrike = rawOptionChain.reduce((best, r) => ((r.pe_oi || 0) > (best?.pe_oi || 0) ? r : best), rawOptionChain[0]);
    const atmStrike =
      spotLtp && rawOptionChain.length
        ? rawOptionChain.reduce((best, r) => (Math.abs(r.strike - spotLtp) < Math.abs(best.strike - spotLtp) ? r : best), rawOptionChain[0]).strike
        : null;
    const prevChainSnap = this.prevOptionChainBySym[underlying];
    const optionChain = rawOptionChain.map((r) => {
      const prevRow = prevChainSnap?.map.get(r.strike);
      const distPts = spotLtp != null ? round2(r.strike - spotLtp) : null;
      const distPct = spotLtp != null && spotLtp > 0 ? round2(((r.strike - spotLtp) / spotLtp) * 100) : null;
      const ceMoneyness: "ATM" | "ITM" | "OTM" | "UNKNOWN" =
        atmStrike == null ? "UNKNOWN" : r.strike === atmStrike ? "ATM" : r.strike < atmStrike ? "ITM" : "OTM";
      const peMoneyness: "ATM" | "ITM" | "OTM" | "UNKNOWN" =
        atmStrike == null ? "UNKNOWN" : r.strike === atmStrike ? "ATM" : r.strike > atmStrike ? "ITM" : "OTM";
      const ceOiChg = prevRow?.ce_oi != null && r.ce_oi != null ? Math.round(r.ce_oi - prevRow.ce_oi) : null;
      const peOiChg = prevRow?.pe_oi != null && r.pe_oi != null ? Math.round(r.pe_oi - prevRow.pe_oi) : null;
      return {
        ...r,
        ce_moneyness: ceMoneyness,
        pe_moneyness: peMoneyness,
        strike_distance_pts: distPts,
        strike_distance_pct: distPct,
        ce_oi_change: ceOiChg,
        pe_oi_change: peOiChg,
        ce_rho: null as number | null,
        pe_rho: null as number | null,
      };
    });
    const maxCeStrikeVal = maxCeStrike?.strike ?? null;
    const maxPeStrikeVal = maxPeStrike?.strike ?? null;
    const ceShiftPts =
      prevChainSnap?.max_ce_strike != null && maxCeStrikeVal != null
        ? round2(maxCeStrikeVal - prevChainSnap.max_ce_strike)
        : null;
    const peShiftPts =
      prevChainSnap?.max_pe_strike != null && maxPeStrikeVal != null
        ? round2(maxPeStrikeVal - prevChainSnap.max_pe_strike)
        : null;
    const strikeMigration = {
      prev_max_ce_strike: prevChainSnap?.max_ce_strike ?? null,
      current_max_ce_strike: maxCeStrikeVal,
      ce_shift_pts: ceShiftPts,
      prev_max_pe_strike: prevChainSnap?.max_pe_strike ?? null,
      current_max_pe_strike: maxPeStrikeVal,
      pe_shift_pts: peShiftPts,
      status: prevChainSnap ? "OBSERVED" : "UNKNOWN (awaiting >=2 chain snapshots)",
    };

    const oiPcr = totalCeOi != null && totalPeOi != null && totalCeOi > 0 ? round2(totalPeOi / totalCeOi) : null;
    const volPcr = totalCeVol != null && totalPeVol != null && totalCeVol > 0 ? round2(totalPeVol / totalCeVol) : null;
    let maxPainStrike: number | null = null;
    const oiRows = optionChain.filter((r) => (r.ce_oi ?? 0) > 0 || (r.pe_oi ?? 0) > 0);
    if (oiRows.length >= 2) {
      let minPainVal = Number.POSITIVE_INFINITY;
      for (const cand of oiRows) {
        let totalPayoff = 0;
        for (const r of oiRows) {
          if (cand.strike > r.strike && r.ce_oi) totalPayoff += (cand.strike - r.strike) * r.ce_oi;
          if (cand.strike < r.strike && r.pe_oi) totalPayoff += (r.strike - cand.strike) * r.pe_oi;
        }
        if (totalPayoff < minPainVal) {
          minPainVal = totalPayoff;
          maxPainStrike = cand.strike;
        }
      }
    }

    // Volatility, Expansion/Compression & Realized Volatility & Expected Move
    const rawAtr20 = bars.length ? computeTrueRangeAtr(bars, 20, bars.length - 1) : 0;
    const atr = bars.length && rawAtr20 > 0 ? round2(rawAtr20) : bars.length ? 0 : null;
    const rawAtr5 = bars.length >= 5 ? computeTrueRangeAtr(bars, 5, bars.length - 1) : 0;
    const atr5 = bars.length >= 5 ? round2(rawAtr5) : null;
    const atrRatio = atr != null && atr > 0 && atr5 != null ? round2(atr5 / atr) : null;
    const volRegimeState: "EXPANSION" | "COMPRESSION" | "NORMAL" | "UNKNOWN" =
      atrRatio == null || bars.length < 20
        ? "UNKNOWN"
        : atrRatio >= 1.25
        ? "EXPANSION"
        : atrRatio <= 0.78
        ? "COMPRESSION"
        : "NORMAL";
    const logRets: number[] = [];
    const rvSlice = bars.slice(-30);
    for (let i = 1; i < rvSlice.length; i++) {
      if (rvSlice[i - 1].close > 0 && rvSlice[i].close > 0) {
        logRets.push(Math.log(rvSlice[i].close / rvSlice[i - 1].close));
      }
    }
    let realizedVolPct: number | null = null;
    if (logRets.length >= 5) {
      const meanR = logRets.reduce((a, b) => a + b, 0) / logRets.length;
      const variance = logRets.reduce((a, r) => a + (r - meanR) ** 2, 0) / logRets.length;
      const periodsPerYear =
        tf === "1M" ? 12 : tf === "1W" ? 52 : tf === "1D" ? 252 : tf === "4h" ? 252 * 2 : tf === "1h" ? 252 * 6.25 : tf === "30m" ? 252 * 12.5 : tf === "15m" ? 252 * 25 : tf === "3m" ? 252 * 125 : tf === "1m" ? 252 * 375 : 252 * 75;
      realizedVolPct = round2(Math.sqrt(variance * periodsPerYear) * 100);
    }
    const atmRow = optionChain.find((r) => r.strike === atmStrike);
    const atmIv = atmRow?.ce_iv || atmRow?.pe_iv || null;
    const atmIvChange =
      atmIv != null && prevChainSnap?.atm_iv != null ? round2(atmIv - prevChainSnap.atm_iv) : null;
    if (atmIv != null) {
      const hist = this.ivHistoryBySym[underlying] || [];
      if (!hist.length || hist[hist.length - 1] !== atmIv) {
        hist.push(atmIv);
        if (hist.length > 120) hist.shift();
        this.ivHistoryBySym[underlying] = hist;
      }
    }
    const ivHist = this.ivHistoryBySym[underlying] || [];
    const ivPercentile =
      atmIv != null && ivHist.length >= 5
        ? round2((ivHist.filter((v) => v <= atmIv).length / ivHist.length) * 100)
        : null;
    const ivPercentileStatus =
      ivPercentile != null ? "DERIVED" : `UNKNOWN (${ivHist.length}/5 ATM IV samples)`;
    if (optionChain.length) {
      const nextSnap = new Map<number, { ce_oi: number | null; pe_oi: number | null }>();
      for (const r of optionChain) {
        nextSnap.set(r.strike, { ce_oi: r.ce_oi, pe_oi: r.pe_oi });
      }
      this.prevOptionChainBySym[underlying] = {
        map: nextSnap,
        max_ce_strike: maxCeStrikeVal,
        max_pe_strike: maxPeStrikeVal,
        atm_iv: atmIv,
      };
      // Persist option chain baseline + IV history cleanly so iv_percentile & strike_migration survive restarts
      db.setKv("iv_history_by_sym", this.ivHistoryBySym);
      const serializedChains: Record<string, unknown> = {};
      for (const [kSym, vSnap] of Object.entries(this.prevOptionChainBySym)) {
        serializedChains[kSym] = {
          rows: Array.from(vSnap.map.entries()),
          max_ce_strike: vSnap.max_ce_strike,
          max_pe_strike: vSnap.max_pe_strike,
          atm_iv: vSnap.atm_iv,
        };
      }
      db.setKv("prev_option_chain_by_sym", serializedChains);
      const gkSnapHist = this.greeksHistoryBySym[underlying] || [];
      const gkTs =
        typeof this.greeksSnapshot?.updated_at === "string"
          ? this.greeksSnapshot.updated_at
          : typeof this.greeksSnapshot?.received_at === "string"
          ? this.greeksSnapshot.received_at
          : "";
      const prevEntry = gkSnapHist[gkSnapHist.length - 1];
      if (
        gkTs &&
        (!prevEntry ||
          prevEntry.atm_iv !== atmIv ||
          prevEntry.max_ce_strike !== maxCeStrikeVal ||
          prevEntry.max_pe_strike !== maxPeStrikeVal)
      ) {
        gkSnapHist.push({
          updated_at: gkTs,
          atm_strike: atmStrike,
          atm_iv: atmIv,
          max_ce_strike: maxCeStrikeVal,
          max_pe_strike: maxPeStrikeVal,
        });
        if (gkSnapHist.length > 120) gkSnapHist.shift();
        this.greeksHistoryBySym[underlying] = gkSnapHist;
        db.setKv("greeks_history_by_sym", this.greeksHistoryBySym);
      }
    }
    const expectedMoveDaily = spotLtp && atmIv ? round2(spotLtp * (atmIv / 100) * Math.sqrt(1 / 252)) : null;
    const expectedMovePct = spotLtp && expectedMoveDaily ? round2((expectedMoveDaily / spotLtp) * 100) : null;

    // Checklist §10 Options Risk Summary (never invent fallback lot sizes when metadata is unavailable)
    const expiryProximityDays =
      nearestExpiry && Number.isFinite(Date.parse(nearestExpiry))
        ? Math.max(0, Math.round((Date.parse(nearestExpiry) - Date.now()) / 86_400_000))
        : null;
    const matchedOptLotMeta = Object.values(this.instrumentMap).find(
      (m) =>
        m.asset_class === "OPTIONS" &&
        (!m.underlying || m.underlying.toUpperCase() === underlying) &&
        typeof m.lot_size === "number" &&
        m.lot_size > 0
    );
    const optLotSize = matchedOptLotMeta?.lot_size ?? null;
    const optUnitCost =
      optLotSize != null && optLotSize > 0
        ? (this.riskSettings.slippage_per_unit ?? 2) +
          ((this.riskSettings.estimated_cost_per_lot ?? 40) / optLotSize)
        : null;
    const expectedMoveExpiry =
      spotLtp && atmIv
        ? round2(spotLtp * (atmIv / 100) * Math.sqrt(Math.max(1, expiryProximityDays ?? 1) / 252))
        : null;
    const volatilitySkewCurve: VolatilitySkewPoint[] = optionChain.map((r) => ({
      strike: r.strike,
      ce_iv: r.ce_iv,
      pe_iv: r.pe_iv,
      skew_diff: r.pe_iv != null && r.ce_iv != null ? round2(r.pe_iv - r.ce_iv) : null,
    }));

    const optionsWarnings: string[] = [];
    if (rejectedContracts.length) optionsWarnings.push(`${rejectedContracts.length} option quote(s) rejected for invalid metadata`);
    if (tokenMissingCount > 0) optionsWarnings.push(`${tokenMissingCount} contract(s) missing instrument token`);
    if (expiryMissingCount > 0) optionsWarnings.push(`${expiryMissingCount} contract(s) missing expiry metadata`);
    if (expiryMismatchCount > 0) optionsWarnings.push(`${expiryMismatchCount} contract(s) do not match nearest expiry ${nearestExpiry}`);
    if (expiredCount > 0) optionsWarnings.push(`${expiredCount} expired contract(s) detected`);
    if (staleQuotesCount > 0) optionsWarnings.push(`${staleQuotesCount} contract quote(s) stale (>${STALE_AFTER_SECONDS}s)`);
    if (validContractsCount > 0 && bidAskAvailableCount === 0) optionsWarnings.push("Bid/ask quotes unavailable for options chain");
    if (wideOrCrossedSpreadCount > 0) optionsWarnings.push(`${wideOrCrossedSpreadCount} contract(s) have wide (>3.5%) or crossed bid-ask spread`);
    if (!greeksFresh && greekContracts.length > 0) optionsWarnings.push("Option Greeks snapshot is stale or missing timestamp");
    if (greekContracts.length > 0 && !greeksUnderlyingMatched) optionsWarnings.push(`Option Greeks snapshot has no contracts matching ${underlying}`);
    if (optLotSize == null) optionsWarnings.push(`Options lot size unavailable in ${underlying} instrument metadata`);

    const optionsValidationSummary: OptionsChainValidationSummary = {
      underlying,
      nearest_expiry: nearestExpiry,
      total_quotes_seen: optQuotes.length,
      valid_contracts_count: validContractsCount,
      rejected_contracts_count: rejectedContracts.length,
      rejected_contracts: rejectedContracts,
      token_missing_count: tokenMissingCount,
      expiry_missing_count: expiryMissingCount,
      expiry_mismatch_count: expiryMismatchCount,
      expired_count: expiredCount,
      fresh_quotes_count: freshQuotesCount,
      stale_quotes_count: staleQuotesCount,
      unavailable_quotes_count: unavailableQuotesCount,
      bid_ask_available_count: bidAskAvailableCount,
      wide_or_crossed_spread_count: wideOrCrossedSpreadCount,
      liquid_contracts_count: liquidContractsCount,
      oi_observed_count: oiObservedCount,
      volume_observed_count: volumeObservedCount,
      greeks_source: greeksSource,
      greeks_timestamp: greeksTimestamp,
      greeks_age_seconds: greeksAgeSec,
      greeks_fresh: greeksFresh,
      greeks_underlying_matched: greeksUnderlyingMatched,
      greeks_expiry_matched: greeksExpiryMatchedAny,
      iv_available_count: ivAvailableCount,
      lot_size_available: optLotSize != null,
      lot_size: optLotSize,
      warnings: optionsWarnings,
    };

    const optionsRisk: OptionsRiskSummary = {
      expiry: nearestExpiry,
      expiry_proximity_days: expiryProximityDays,
      atm_strike: atmStrike,
      atm_breakeven_ce:
        atmStrike != null && atmRow?.ce_ltp != null && optUnitCost != null
          ? round2(atmStrike + atmRow.ce_ltp + optUnitCost)
          : null,
      atm_breakeven_pe:
        atmStrike != null && atmRow?.pe_ltp != null && optUnitCost != null
          ? round2(atmStrike - atmRow.pe_ltp - optUnitCost)
          : null,
      iv_crush_risk:
        atmIv == null || realizedVolPct == null
          ? "UNKNOWN"
          : atmIv - realizedVolPct > 3
          ? "HIGH"
          : atmIv - realizedVolPct > 1
          ? "MODERATE"
          : "LOW",
      gamma_delta_exposure:
        atmRow?.ce_gamma != null && atmRow?.ce_delta != null
          ? `ATM CE Δ ${atmRow.ce_delta}, Γ ${atmRow.ce_gamma}${greeksFresh ? "" : " (STALE GREEKS)"}`
          : "UNKNOWN (Refresh Option Greeks)",
      theta_decay_note:
        atmRow?.ce_theta != null || atmRow?.pe_theta != null
          ? `CE θ ${atmRow?.ce_theta ?? "--"} / PE θ ${atmRow?.pe_theta ?? "--"} per day`
          : "Theta decay unavailable until Option Greeks refresh.",
      spread_liquidity_note:
        atmRow?.ce_ltp != null && atmRow?.pe_ltp != null
          ? `ATM straddle ₹${round2(atmRow.ce_ltp + atmRow.pe_ltp)}${expectedMoveExpiry ? ` · Expiry EM ±${expectedMoveExpiry} pts` : ""}${optUnitCost != null ? ` · Cost adj ${round2(optUnitCost)}/unit` : " · Cost basis UNKNOWN (lot size unavailable)"}`
          : "Option spread/liquidity unavailable until chain quotes stream.",
      lot_size: optLotSize,
      lot_size_available: optLotSize != null,
      cost_basis_status: optLotSize != null ? "CONFIGURED" : "LOT_SIZE_UNAVAILABLE",
      validation_summary: optionsValidationSummary,
    };

    // Cross-market relative strength (BANKNIFTY vs NIFTY intraday %)
    const bnfDay = this.getBarsForTimeframe("BANKNIFTY", "SPOT", "1D");
    const ntyDay = this.getBarsForTimeframe("NIFTY", "SPOT", "1D");
    const bnfDayRet = bnfDay.length >= 2 && bnfDay[bnfDay.length - 2].close > 0
      ? round2(((bnfDay[bnfDay.length - 1].close - bnfDay[bnfDay.length - 2].close) / bnfDay[bnfDay.length - 2].close) * 100)
      : null;
    const ntyDayRet = ntyDay.length >= 2 && ntyDay[ntyDay.length - 2].close > 0
      ? round2(((ntyDay[ntyDay.length - 1].close - ntyDay[ntyDay.length - 2].close) / ntyDay[ntyDay.length - 2].close) * 100)
      : null;

    // Futures Depth & Imbalance
    const futDepthEntry =
      this.liveDepth.find((d) => d.instrument === nearFutTargetInst) ||
      (nearFutTargetInst === `${underlying}-FUT`
        ? this.liveDepth.find(
            (d) => d.instrument.startsWith(`${underlying}-FUT`) && !d.instrument.includes("-FUT-NEXT-")
          )
        : undefined);
    const latestDepth = futDepthEntry?.snapshots[futDepthEntry.snapshots.length - 1] || null;
    const bidSum = latestDepth ? latestDepth.bids.reduce((a, b) => a + b.quantity, 0) : 0;
    const askSum = latestDepth ? latestDepth.asks.reduce((a, b) => a + b.quantity, 0) : 0;
    const depthImbalance = bidSum + askSum > 0 ? round2((bidSum - askSum) / (bidSum + askSum)) : null;

    // Futures Price + OI Regime & Time Series
    const futOiSeries =
      this.liveSeries.find((s) => s.asset_class === "FUTURES" && s.instrument === nearFutTargetInst)?.points ||
      (nearFutTargetInst === `${underlying}-FUT`
        ? this.liveSeries.find(
            (s) => s.asset_class === "FUTURES" && s.instrument.startsWith(`${underlying}-FUT`) && !s.instrument.includes("-FUT-NEXT-")
          )?.points
        : undefined) ||
      [];
    let oiRegime = "NEUTRAL";
    let oiDelta = 0;
    if (futOiSeries.length >= 2) {
      const firstP = futOiSeries[0];
      const lastP = futOiSeries[futOiSeries.length - 1];
      const pChg = lastP.close - firstP.close;
      oiDelta = (lastP.oi || 0) - (firstP.oi || 0);
      if (pChg >= 0 && oiDelta > 0) oiRegime = "LONG_BUILDUP";
      else if (pChg < 0 && oiDelta > 0) oiRegime = "SHORT_BUILDUP";
      else if (pChg >= 0 && oiDelta < 0) oiRegime = "SHORT_COVERING";
      else if (pChg < 0 && oiDelta < 0) oiRegime = "LONG_UNWINDING";
    }
    const oiHistory = futOiSeries
      .filter((p) => p.oi != null)
      .slice(-50)
      .map((p, i, arr) => ({
        time: p.timestamp,
        price: round2(p.close),
        oi: Number(p.oi),
        oi_delta: i > 0 ? Number(p.oi) - Number(arr[i - 1].oi) : 0,
        volume: p.volume ?? 0,
      }));

    // Dealing range oscillator series (0-100%) & Displacement vs 1.5x ATR series
    const rangeSeries = rangeBars.slice(-45).map((b) => ({
      time: b.timestamp,
      close: round2(b.close),
      pos_pct: dealHigh > dealLow ? round2(((b.close - dealLow) / (dealHigh - dealLow)) * 100) : 50,
    }));

    const dispBars = bars.slice(-40);
    const displacementSeries = dispBars.map((b) => {
      const rng = round2((b.high ?? b.close) - (b.low ?? b.close));
      const dir = b.close >= (b.open ?? b.close) ? 1 : -1;
      const ratio = atr && atr > 0 ? round2(rng / atr) : 0;
      return {
        time: b.timestamp,
        range: rng,
        atr: atr || 0,
        ratio,
        dir,
        is_displacement: atr ? rng > atr * 1.5 : false,
      };
    });

    // Opening Range (09:15 - 09:30 IST), Initial Balance (09:15 - 10:15 IST), & Failed Auction Proxy
    const orSourceBars = (futBars.length >= 10 ? futBars : spotBars).slice(-250);
    const dayMap = new Map<
      string,
      { high: number; low: number; open: number; close: number; orHigh: number | null; orLow: number | null; ibHigh: number | null; ibLow: number | null }
    >();
    for (const b of orSourceBars) {
      const ms = Date.parse(b.timestamp);
      if (!Number.isFinite(ms)) continue;
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(ms));
      const pm: Record<string, string> = {};
      for (const p of parts) pm[p.type] = p.value;
      const day = `${pm.year}-${pm.month}-${pm.day}`;
      const hhmm = `${pm.hour}:${pm.minute}`;
      const hi = b.high ?? b.close;
      const lo = b.low ?? b.close;
      const cur = dayMap.get(day) || {
        high: hi,
        low: lo,
        open: b.open ?? b.close,
        close: b.close,
        orHigh: null,
        orLow: null,
        ibHigh: null,
        ibLow: null,
      };
      cur.high = Math.max(cur.high, hi);
      cur.low = Math.min(cur.low, lo);
      cur.close = b.close;
      if (hhmm >= "09:15" && hhmm < "09:30") {
        cur.orHigh = cur.orHigh == null ? hi : Math.max(cur.orHigh, hi);
        cur.orLow = cur.orLow == null ? lo : Math.min(cur.orLow, lo);
      }
      if (hhmm >= "09:15" && hhmm < "10:15") {
        cur.ibHigh = cur.ibHigh == null ? hi : Math.max(cur.ibHigh, hi);
        cur.ibLow = cur.ibLow == null ? lo : Math.min(cur.ibLow, lo);
      }
      dayMap.set(day, cur);
    }
    const dayKeys = Array.from(dayMap.keys()).sort();
    const latestDayKey = dayKeys[dayKeys.length - 1] || null;
    const prevDayKey = dayKeys.length >= 2 ? dayKeys[dayKeys.length - 2] : null;
    const latestDayInfo = latestDayKey ? dayMap.get(latestDayKey)! : null;
    const prevDayInfo = prevDayKey ? dayMap.get(prevDayKey)! : null;
    const openingGap = latestDayInfo && prevDayInfo ? round2(latestDayInfo.open - prevDayInfo.close) : null;
    const openingGapPct = latestDayInfo && prevDayInfo && prevDayInfo.close > 0 ? round2((openingGap! / prevDayInfo.close) * 100) : null;
    const ibHigh = latestDayInfo?.ibHigh != null ? round2(latestDayInfo.ibHigh) : null;
    const ibLow = latestDayInfo?.ibLow != null ? round2(latestDayInfo.ibLow) : null;
    const ibRange = ibHigh != null && ibLow != null ? round2(ibHigh - ibLow) : null;
    const failedHigh = Boolean(
      latestDayInfo &&
        ((ibHigh != null && latestDayInfo.high > ibHigh && latestDayInfo.close < ibHigh) ||
          (vahPrice != null && latestDayInfo.high > vahPrice && latestDayInfo.close < vahPrice))
    );
    const failedLow = Boolean(
      latestDayInfo &&
        ((ibLow != null && latestDayInfo.low < ibLow && latestDayInfo.close > ibLow) ||
          (valPrice != null && latestDayInfo.low < valPrice && latestDayInfo.close > valPrice))
    );
    const dayRanges = dayKeys.map((k) => dayMap.get(k)!).map((d) => round2(d.high - d.low)).filter((r) => r > 0);
    const avgDailyRange = dayRanges.length ? round2(dayRanges.reduce((a, b) => a + b, 0) / dayRanges.length) : null;
    const todayRange = latestDayInfo ? round2(latestDayInfo.high - latestDayInfo.low) : null;
    const rangeExpansionRatio = todayRange != null && avgDailyRange != null && avgDailyRange > 0 ? round2(todayRange / avgDailyRange) : null;
    const gapRangeExpansion = {
      today_range: todayRange,
      avg_daily_range: avgDailyRange,
      range_expansion_ratio: rangeExpansionRatio,
      gap_pts: openingGap,
      gap_pct: openingGapPct,
      state:
        rangeExpansionRatio == null
          ? "UNKNOWN"
          : rangeExpansionRatio >= 1.25
          ? "RANGE_EXPANSION"
          : rangeExpansionRatio <= 0.75
          ? "RANGE_COMPRESSION"
          : "NORMAL_RANGE",
    };
    const auctionContext = {
      initial_balance: { date: latestDayKey, ib_high: ibHigh, ib_low: ibLow, ib_range: ibRange },
      developing_poc: { current: pocPrice, prior_half: priorDevelopingPoc, shift_pts: developingPocDelta },
      failed_auction: {
        failed_high: failedHigh,
        failed_low: failedLow,
        evidence_class: "PROXY" as const,
        detail: failedHigh
          ? "High exceeded IBH/VAH but closed back inside range (PROXY failed-auction hypothesis)"
          : failedLow
          ? "Low breached IBL/VAL but closed back inside range (PROXY failed-auction hypothesis)"
          : "No failed auction extreme rejection observed in latest session",
      },
    };

    // Spot-Futures Basis time series (time-aligned by timestamp)
    const spotByTs = new Map<string, number>();
    for (const s of spotBars.slice(-140)) {
      spotByTs.set(s.timestamp, s.close);
    }
    const basisSeries: Array<{ time: string; spot: number; future: number; basis: number }> = [];
    for (const f of futBars.slice(-140)) {
      const sp = spotByTs.get(f.timestamp);
      if (sp != null) {
        basisSeries.push({
          time: f.timestamp,
          spot: round2(sp),
          future: round2(f.close),
          basis: round2(f.close - sp),
        });
      }
    }

    // Microstructure Spread & Market Impact time series from live Futures ticks
    const microstructureSeries = futOiSeries
      .filter((p) => p.bid != null && p.ask != null && p.ask >= p.bid)
      .slice(-45)
      .map((p) => {
        const spread = round2((p.ask as number) - (p.bid as number));
        const mid = round2(((p.ask as number) + (p.bid as number)) / 2);
        const imb =
          p.bid_size != null && p.ask_size != null && p.bid_size + p.ask_size > 0
            ? round2((p.bid_size - p.ask_size) / (p.bid_size + p.ask_size))
            : 0;
        return {
          time: p.timestamp,
          spread,
          mid,
          imbalance: imb,
        };
      });

    // Deterministic Mathematical Biases (BULLISH / BEARISH / NEUTRAL) for every chart
    type MathBias = { bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE"; metric: string; rule: string };

    // 1. Price & SMC Structure bias
    const lastSwingH = swings.filter((s) => s.type === "HH" || s.type === "LH").slice(-1)[0];
    const lastSwingL = swings.filter((s) => s.type === "HL" || s.type === "LL").slice(-1)[0];
    const lastBrk = breaks[breaks.length - 1] as Record<string, unknown> | undefined;
    const lastSwp = sweeps[sweeps.length - 1] as Record<string, unknown> | undefined;
    let smcScore = 0;
    if (lastSwingH?.type === "HH") smcScore += 1;
    else if (lastSwingH?.type === "LH") smcScore -= 1;
    if (lastSwingL?.type === "HL") smcScore += 1;
    else if (lastSwingL?.type === "LL") smcScore -= 1;
    if (lastBrk?.event === "BULLISH_CHOCH") smcScore += 2;
    else if (lastBrk?.event === "BEARISH_CHOCH") smcScore -= 2;
    else if (lastBrk?.event === "BULLISH_BOS") smcScore += 1;
    else if (lastBrk?.event === "BEARISH_BOS") smcScore -= 1;
    if (lastSwp?.direction === "BULLISH") smcScore += 1;
    else if (lastSwp?.direction === "BEARISH") smcScore -= 1;
    const smcBias: MathBias = !bars.length
      ? { bias: "UNAVAILABLE", metric: "No bars", rule: "Score = Swings(±1) + CHoCH(±2)/BOS(±1) + Sweep(±1); >= +2 BULLISH, <= -2 BEARISH" }
      : {
          bias: smcScore >= 2 ? "BULLISH" : smcScore <= -2 ? "BEARISH" : "NEUTRAL",
          metric: `SMC Score ${smcScore >= 0 ? "+" : ""}${smcScore} (${lastSwingH?.type || "--"}/${lastSwingL?.type || "--"}${lastBrk ? ", " + String(lastBrk.event).replace("_", " ") : ""})`,
          rule: "Bullish if Score >= +2 (HH/HL + Bull CHoCH/BOS/SSL); Bearish if <= -2 (LH/LL + Bear CHoCH/BOS/BSL); -1..+1 Neutral",
        };

    // 2. Dealing Range & Premium/Discount bias
    const rangeBias: MathBias = !bars.length
      ? { bias: "UNAVAILABLE", metric: "No bars", rule: "Pos% <= 45% Discount (Bullish Value), >= 55% Premium (Bearish Value)" }
      : {
          bias: eqPct <= 45 ? "BULLISH" : eqPct >= 55 ? "BEARISH" : "NEUTRAL",
          metric: `${eqPct}% (${premiumDiscount})`,
          rule: "Bullish Value Zone <= 45% (Discount); Bearish Value Zone >= 55% (Premium); 45–55% Neutral Equilibrium",
        };

    // 3. Displacement & Momentum bias
    const latestDisp = [...displacementSeries].reverse().find((d) => d.is_displacement);
    const dispBias: MathBias = !displacementSeries.length
      ? { bias: "UNAVAILABLE", metric: "No bars", rule: "Range > 1.5x ATR20: Close>=Open Bullish, Close<Open Bearish" }
      : {
          bias: latestDisp ? (latestDisp.dir > 0 ? "BULLISH" : "BEARISH") : "NEUTRAL",
          metric: latestDisp ? `${latestDisp.ratio}x ATR (${latestDisp.dir > 0 ? "Bull" : "Bear"})` : `Max ${Math.max(...displacementSeries.slice(-5).map((d) => d.ratio), 0)}x ATR`,
          rule: "Bullish if bar Range > 1.5x ATR & Close >= Open; Bearish if > 1.5x ATR & Close < Open; <= 1.5x ATR Neutral",
        };

    // 4. Opening Range & Session Gap bias
    const orHigh = latestDayInfo?.orHigh ?? null;
    const orLow = latestDayInfo?.orLow ?? null;
    const orRefPrice = futLtp ?? spotLtp ?? lastPrice;
    const orBias: MathBias =
      orHigh == null || orLow == null
        ? { bias: "UNAVAILABLE", metric: "No 09:15-09:30 bars", rule: "Price > ORH Bullish; Price < ORL Bearish; Inside Neutral" }
        : {
            bias: orRefPrice > orHigh ? "BULLISH" : orRefPrice < orLow ? "BEARISH" : "NEUTRAL",
            metric: `OR ${round2(orLow)}–${round2(orHigh)} | LTP ${round2(orRefPrice)}`,
            rule: "Bullish if Price > OR High; Bearish if Price < OR Low; Inside [OR Low, OR High] Neutral",
          };

    // 5. Futures VWAP bias
    const lastVwap = vwapSeries.length ? vwapSeries[vwapSeries.length - 1].vwap : null;
    const lastFutVwapP = vwapSeries.length ? vwapSeries[vwapSeries.length - 1].price : null;
    const vwapDiffPct = lastVwap && lastFutVwapP ? round2(((lastFutVwapP - lastVwap) / lastVwap) * 100) : null;
    const vwapBias: MathBias =
      vwapDiffPct == null
        ? { bias: "UNAVAILABLE", metric: "No Futures volume", rule: "(Price-VWAP)/VWAP > +0.05% Bullish; < -0.05% Bearish" }
        : {
            bias: vwapDiffPct > 0.05 ? "BULLISH" : vwapDiffPct < -0.05 ? "BEARISH" : "NEUTRAL",
            metric: `Diff ${vwapDiffPct >= 0 ? "+" : ""}${vwapDiffPct}% (VWAP ${lastVwap})`,
            rule: "Bullish if Price > VWAP by > +0.05%; Bearish if < VWAP by < -0.05%; within ±0.05% Neutral",
          };

    // 6. Volume Profile (POC / VAH / VAL) bias
    const vpRef = lastFutVwapP ?? futLtp;
    const vpBias: MathBias =
      vpRef == null || vahPrice == null || valPrice == null || vpTotalVol <= 0
        ? { bias: "UNAVAILABLE", metric: "No volume profile", rule: "Price > VAH Bullish; Price < VAL Bearish; Inside VA Neutral" }
        : {
            bias: vpRef > vahPrice ? "BULLISH" : vpRef < valPrice ? "BEARISH" : "NEUTRAL",
            metric: `LTP ${round2(vpRef)} vs VAL ${valPrice}–VAH ${vahPrice}`,
            rule: "Bullish Breakout above VAH; Bearish Breakdown below VAL; Between VAL–VAH Neutral Acceptance",
          };

    // 7. CVD Proxy bias
    const cvdPrev = vwapSeries.length >= 6 ? vwapSeries[vwapSeries.length - 6].cvd : vwapSeries[0]?.cvd ?? 0;
    const cvdSlope = vwapSeries.length ? cvd - cvdPrev : 0;
    const cvdBias: MathBias = !vwapSeries.length || vpTotalVol <= 0
      ? { bias: "UNAVAILABLE", metric: "No volume", rule: "5-bar CVD Delta > 0 Bullish; < 0 Bearish; 0 Neutral" }
      : {
          bias: cvdSlope > 0 ? "BULLISH" : cvdSlope < 0 ? "BEARISH" : "NEUTRAL",
          metric: `CVD ${cvd >= 0 ? "+" : ""}${Math.round(cvd)} (Δ5: ${cvdSlope >= 0 ? "+" : ""}${Math.round(cvdSlope)})`,
          rule: "Bullish if 5-bar CVD Slope > 0 (net buying); Bearish if < 0 (net selling); 0 Neutral",
        };

    // 8. Market Depth Imbalance bias
    const depthBias: MathBias =
      depthImbalance == null
        ? { bias: "UNAVAILABLE", metric: "No Mode 3 depth", rule: "(BidQty-AskQty)/(BidQty+AskQty) > +0.12 Bullish; < -0.12 Bearish" }
        : {
            bias: depthImbalance > 0.12 ? "BULLISH" : depthImbalance < -0.12 ? "BEARISH" : "NEUTRAL",
            metric: `Imbalance ${depthImbalance >= 0 ? "+" : ""}${round2(depthImbalance * 100)}%`,
            rule: "Bullish if Bid-Ask Imbalance > +12%; Bearish if < -12%; -12%..+12% Neutral",
          };

    // 9. Futures OI Regime bias
    const oiBias: MathBias =
      futOiSeries.length < 2 && futQuote?.oi == null
        ? { bias: "UNAVAILABLE", metric: "No live Futures OI", rule: "Long Buildup/Short Covering Bullish; Short Buildup/Long Unwinding Bearish" }
        : {
            bias: oiRegime === "LONG_BUILDUP" || oiRegime === "SHORT_COVERING" ? "BULLISH" : oiRegime === "SHORT_BUILDUP" || oiRegime === "LONG_UNWINDING" ? "BEARISH" : "NEUTRAL",
            metric: `${oiRegime.replace(/_/g, " ")} (ΔOI ${oiDelta >= 0 ? "+" : ""}${Math.round(oiDelta)})`,
            rule: "Bullish: Long Buildup (P↑ OI↑) or Short Covering (P↑ OI↓); Bearish: Short Buildup (P↓ OI↑) or Unwinding",
          };

    // 10. Spot-Futures Basis bias (strictly obeys central Price Reconciliation)
    const basisPct = reconciliation.basis_pct;
    const basisBias: MathBias =
      basis == null || basisPct == null
        ? {
            bias: "UNAVAILABLE",
            metric: reconciliation.reconciliation_reason,
            rule: "Basis > +0.15% Bullish Premium; Basis < 0% Bearish Discount; 0..0.15% Neutral",
          }
        : {
            bias: basisPct > 0.15 ? "BULLISH" : basis < 0 ? "BEARISH" : "NEUTRAL",
            metric: `${basis >= 0 ? "+" : ""}${basis} pts (${basisPct >= 0 ? "+" : ""}${basisPct}%)`,
            rule: "Bullish if Basis > +0.15% (Futures demand); Bearish if Basis < 0 (Discount); 0–0.15% Neutral Carry",
          };

    // 11. Microstructure Spread & Liquidity bias
    const lastMicro = microstructureSeries[microstructureSeries.length - 1];
    const microBias: MathBias = !lastMicro
      ? { bias: "UNAVAILABLE", metric: "No live Bid/Ask quotes", rule: "Spread <= 0.05% & Imb > +12% Bullish; < -12% Bearish; Wide Spread Neutral/Caution" }
      : {
          bias:
            lastMicro.mid > 0 && lastMicro.spread / lastMicro.mid <= 0.0005 && lastMicro.imbalance > 0.12
              ? "BULLISH"
              : lastMicro.mid > 0 && lastMicro.spread / lastMicro.mid <= 0.0005 && lastMicro.imbalance < -0.12
              ? "BEARISH"
              : "NEUTRAL",
          metric: `Spread ${lastMicro.spread} pts | Imb ${round2(lastMicro.imbalance * 100)}%`,
          rule: "Bullish if Spread <= 0.05% & Bid Imb > +12%; Bearish if Ask Imb < -12%; Wide/Balanced Neutral",
        };

    // 12. Options OI PCR bias
    const oiPcrBias: MathBias =
      oiPcr == null
        ? { bias: "UNAVAILABLE", metric: "No Options OI", rule: "OI PCR >= 1.15 Bullish; <= 0.85 Bearish; 0.85–1.15 Neutral" }
        : {
            bias: oiPcr >= 1.15 ? "BULLISH" : oiPcr <= 0.85 ? "BEARISH" : "NEUTRAL",
            metric: `OI PCR ${oiPcr} (PE ${Math.round(totalPeOi ?? 0)} / CE ${Math.round(totalCeOi ?? 0)})`,
            rule: "Bullish if OI PCR >= 1.15 (Put Support); Bearish if <= 0.85 (Call Wall); 0.85–1.15 Neutral",
          };

    // 13. Options Volume PCR bias
    const volPcrBias: MathBias =
      volPcr == null
        ? { bias: "UNAVAILABLE", metric: "No Options Vol", rule: "Vol PCR >= 1.15 Bullish; <= 0.85 Bearish; 0.85–1.15 Neutral" }
        : {
            bias: volPcr >= 1.15 ? "BULLISH" : volPcr <= 0.85 ? "BEARISH" : "NEUTRAL",
            metric: `Vol PCR ${volPcr} (PE Vol / CE Vol)`,
            rule: "Bullish if Vol PCR >= 1.15; Bearish if <= 0.85; 0.85–1.15 Neutral",
          };

    // 14. Options IV Skew bias
    const atmCeIv = atmRow?.ce_iv ?? null;
    const atmPeIv = atmRow?.pe_iv ?? null;
    const ivSkewDiff = atmPeIv != null && atmCeIv != null ? round2(atmPeIv - atmCeIv) : null;
    const ivSkewBias: MathBias =
      ivSkewDiff == null
        ? { bias: "UNAVAILABLE", metric: "Refresh Option Greeks", rule: "PE_IV - CE_IV > +2% Bearish Fear; < -2% Bullish Call Chase; ±2% Neutral" }
        : {
            bias: ivSkewDiff > 2.0 ? "BEARISH" : ivSkewDiff < -2.0 ? "BULLISH" : "NEUTRAL",
            metric: `PE-CE IV Skew ${ivSkewDiff >= 0 ? "+" : ""}${ivSkewDiff}%`,
            rule: "Bearish if PE IV - CE IV > +2% (Put Fear); Bullish if < -2% (Call Demand); ±2% Neutral",
          };

    // 15. Options Greeks Exposure (ATM Net Delta & Gamma) bias
    const atmCeDelta = atmRow?.ce_delta ?? null;
    const atmPeDelta = atmRow?.pe_delta ?? null;
    const netAtmDelta = atmCeDelta != null && atmPeDelta != null ? round2(atmCeDelta + atmPeDelta) : null;
    const greeksBias: MathBias =
      netAtmDelta == null
        ? { bias: "UNAVAILABLE", metric: "Refresh Option Greeks", rule: "Net ATM Delta (CE+PE) > +0.10 Bullish; < -0.10 Bearish; ±0.10 Pin Neutral" }
        : {
            bias: netAtmDelta > 0.1 ? "BULLISH" : netAtmDelta < -0.1 ? "BEARISH" : "NEUTRAL",
            metric: `Net ATM Δ ${netAtmDelta >= 0 ? "+" : ""}${netAtmDelta} (CE ${atmCeDelta} / PE ${atmPeDelta})`,
            rule: "Bullish if Net ATM Delta > +0.10; Bearish if < -0.10; -0.10..+0.10 Neutral Gamma Pin",
          };

    // 16. Cross-Market Relative Strength bias
    const rsDiff = bnfDayRet !== null && ntyDayRet !== null ? round2(bnfDayRet - ntyDayRet) : null;
    const rsBias: MathBias =
      bnfDayRet == null || ntyDayRet == null
        ? { bias: "UNAVAILABLE", metric: "Sync 1D History", rule: "Both >0 & BNF-NIFTY >= -0.15% Bullish; Both <0 or Lag < -0.25% Bearish" }
        : {
            bias:
              bnfDayRet > 0.15 && ntyDayRet > 0.15
                ? "BULLISH"
                : bnfDayRet < -0.15 && ntyDayRet < -0.15
                ? "BEARISH"
                : rsDiff != null && Math.abs(rsDiff) > 0.35
                ? rsDiff > 0
                  ? "BULLISH"
                  : "BEARISH"
                : "NEUTRAL",
            metric: `BNF ${bnfDayRet >= 0 ? "+" : ""}${bnfDayRet}% | NIFTY ${ntyDayRet >= 0 ? "+" : ""}${ntyDayRet}%`,
            rule: "Bullish if both > +0.15% or RS > +0.35%; Bearish if both < -0.15% or RS < -0.35%; Mixed Neutral",
          };

    // 17. Volatility Regime (IV-RV & India VIX) bias
    const vixVal = vixQuote ? Number(vixQuote.last_price) : null;
    const ivRvSpread = atmIv !== null && realizedVolPct !== null ? round2(atmIv - realizedVolPct) : null;
    const volBias: MathBias =
      realizedVolPct == null && vixVal == null
        ? { bias: "UNAVAILABLE", metric: "No Volatility data", rule: "VIX > 18 or IV-RV > +3% Bearish Stress; VIX < 14 Calm Bullish; Else Neutral" }
        : {
            bias:
              (vixVal != null && vixVal > 18) || (ivRvSpread != null && ivRvSpread > 3.0)
                ? "BEARISH"
                : vixVal != null && vixVal < 14 && (ivRvSpread == null || ivRvSpread <= 1.5)
                ? "BULLISH"
                : "NEUTRAL",
            metric: `RV ${realizedVolPct ?? "--"}% | VIX ${vixVal ?? "--"} | IV-RV ${ivRvSpread != null ? (ivRvSpread >= 0 ? "+" : "") + ivRvSpread + "%" : "--"}`,
            rule: "Bearish Risk if VIX > 18 or IV-RV > +3%; Bullish Calm if VIX < 14 & IV-RV <= 1.5%; Else Neutral",
          };

    const separatedAnalyticsZones = splitSeparatedZones(zones);
    const nearFutInst = this.resolveTargetInstrument(underlying, "FUTURES");
    const futQuoteTicks = this.collectLiveTicksForInstrument(underlying, "FUTURES", nearFutInst);
    const orderFlowExtras = evaluateOrderFlowExtras({
      futBars,
      latestDepth,
      vwapSeries,
      liveQuoteTicks: futQuoteTicks,
      bins: vpBins.length,
    });
    const effectiveCvd =
      orderFlowExtras.trade_side_method === "DERIVED" && orderFlowExtras.derived_cvd != null
        ? orderFlowExtras.derived_cvd
        : cvd;
    const depthResiliencyAnalytics = evaluateDepthResiliency(
      (futDepthEntry?.snapshots || this.depthEvents).slice(-50)
    );
    const developingPocSeries = computeDevelopingPocSeries(vpBars, binCount);
    const gapClassification = computeGapClassification(
      latestDayInfo ? latestDayInfo.open : null,
      prevDayInfo ? prevDayInfo.close : null,
      latestDayInfo ? latestDayInfo.high : null,
      latestDayInfo ? latestDayInfo.low : null
    );
    const auctionState = failedHigh
      ? "FAILED_AUCTION_HIGH"
      : failedLow
      ? "FAILED_AUCTION_LOW"
      : vpRef != null && vahPrice != null && vpRef > vahPrice
      ? "IMBALANCED_UP"
      : vpRef != null && valPrice != null && vpRef < valPrice
      ? "IMBALANCED_DOWN"
      : "BALANCED";

    const nextFutBars = nextFutMeta ? this.getBarsForTimeframe(underlying, "FUTURES", tf, nextFutMeta.instrument) : [];
    const nextFutByTs = new Map<string, number>();
    for (const nb of nextFutBars.slice(-140)) {
      nextFutByTs.set(nb.timestamp, nb.close);
    }
    const calendarSpreadSeries: Array<{ time: string; near: number; next: number; calendar_spread: number }> = [];
    for (const fb of futBars.slice(-140)) {
      const np = nextFutByTs.get(fb.timestamp);
      if (np != null) {
        calendarSpreadSeries.push({
          time: fb.timestamp,
          near: round2(fb.close),
          next: round2(np),
          calendar_spread: round2(np - fb.close),
        });
      }
    }
    const constituentBreadth = this.getConstituentStocksReport();

    const activeOverlayAsset = chartAsset || primaryAsset;
    const activeOverlayInst = customInstrument || this.resolveTargetInstrument(underlying, activeOverlayAsset);
    const activeOverlayBars =
      activeOverlayAsset === requestedAsset && !customInstrument
        ? bars
        : this.getBarsForTimeframe(underlying, activeOverlayAsset, tf, activeOverlayInst);
    const chartOverlays = this.computeChartOverlaysForBars(
      activeOverlayBars,
      activeOverlayAsset,
      activeOverlayInst,
      tf,
      cfg
    );
    const spot1dBars = this.getBarsForTimeframe(underlying, "SPOT", "1D");
    const fut1dBars = this.getBarsForTimeframe(underlying, "FUTURES", "1D", nearFutTargetInst);
    const { holidays: idxHolidays } = loadHolidays();
    const idxMarketState = marketState(new Date(), idxHolidays);
    const dailyVsIntraday = buildDailyVsIntradayContext({
      underlying,
      dailySpotBars: spot1dBars,
      dailyFuturesBars: fut1dBars,
      spotLtp,
      futuresLtp: futLtp,
      intradaySpotBars: spotBars,
      intradayFuturesBars: futBars,
      selectedAsset: requestedAsset,
      selectedAssetBars: bars,
      intradayTimeframe: tf,
      marketState: idxMarketState,
      maxSkewSeconds: Math.max(cfg.max_timestamp_skew_seconds, 900),
    });
    const resolvedInstrument =
      requestedAsset === "SPOT"
        ? `${underlying}-SPOT`
        : requestedAsset === "FUTURES"
        ? nearFutMeta?.instrument || nearFutTargetInst || `${underlying}-FUT`
        : bars[0]?.instrument || customInstrument || `${underlying}-${requestedAsset}`;
    const futuresContractStatus: "VALID" | "EXPIRED" | "UNAVAILABLE" = nearFutResolved.expired
      ? "EXPIRED"
      : futBars.length > 0 || Boolean(futQuote)
      ? "VALID"
      : "UNAVAILABLE";

    return {
      underlying,
      timeframe: tf,
      primary_asset: primaryAsset,
      requested_asset: requestedAsset,
      selected_asset: requestedAsset,
      selection_explicit: selectionExplicit,
      selection_reason: selectionReason,
      research_fallback_used: researchFallbackUsed,
      analytics_source_status: analyticsSourceStatus,
      analytics_missing_reason: analyticsMissingReason,
      spot_instrument: `${underlying}-SPOT`,
      futures_instrument: nearFutMeta?.instrument || nearFutTargetInst,
      futures_expiry: nearFutResolved.expiry,
      futures_contract_status: futuresContractStatus,
      data_availability: {
        spot_bars: spotBars.length,
        futures_bars: futBars.length,
        selected_bars: bars.length,
      },
      instrument: resolvedInstrument,
      candles: bars.slice(-140),
      chart_overlays: chartOverlays,
      spot_ltp: spotLtp,
      futures_ltp: futLtp,
      next_futures_ltp: nextFutLtp ?? (nextFutBars.length ? nextFutBars[nextFutBars.length - 1].close : null),
      basis,
      basis_pct: basisPct,
      basis_status: reconciliation.basis_status,
      basis_context: basisContext,
      reconciliation,
      daily_vs_intraday: dailyVsIntraday,
      calendar_spread:
        calendarSpread ??
        (calendarSpreadSeries.length ? calendarSpreadSeries[calendarSpreadSeries.length - 1].calendar_spread : null),
      india_vix: vixVal,
      structure: {
        swings: swings.slice(-24),
        protected_swings: structRes.protected_swings.slice(-20),
        latest_protected_high: structRes.latest_protected_high,
        latest_protected_low: structRes.latest_protected_low,
        sweeps: sweeps.slice(-12),
        breaks: breaks.slice(-12),
        liquidity_levels: analyticsLiquidity.slice(-24),
        zones: zones.slice(-16),
        fvg_zones: separatedAnalyticsZones.fvg_zones.slice(-10),
        ob_zones: separatedAnalyticsZones.ob_zones.slice(-10),
        overlapping_opposing_zones: analyticsOverlappingZones,
        deal_high: round2(dealHigh),
        deal_low: round2(dealLow),
        equilibrium: round2((dealHigh + dealLow) / 2),
        position_pct: eqPct,
        premium_discount: premiumDiscount,
        range_series: rangeSeries,
        displacement_series: displacementSeries,
        opening_range: {
          date: latestDayKey,
          or_high: orHigh != null ? round2(orHigh) : null,
          or_low: orLow != null ? round2(orLow) : null,
          day_high: latestDayInfo ? round2(latestDayInfo.high) : null,
          day_low: latestDayInfo ? round2(latestDayInfo.low) : null,
          prev_close: prevDayInfo ? round2(prevDayInfo.close) : null,
          gap: openingGap,
          gap_pct: openingGapPct,
        },
        gap_classification: gapClassification,
        gap_range_expansion: gapRangeExpansion,
        auction_context: auctionContext,
      },
      futures_flow: {
        vwap: lastVwap,
        cvd: effectiveCvd,
        oi: futQuote?.oi ?? null,
        oi_delta: oiDelta,
        oi_regime: oiRegime,
        oi_series: oiHistory,
        basis_series: basisSeries.slice(-50),
        calendar_spread_series: calendarSpreadSeries.slice(-50),
        basis_context: basisContext,
        microstructure_series: microstructureSeries,
        depth_imbalance: depthImbalance,
        depth: latestDepth,
        depth_resiliency: depthResiliencyAnalytics,
        auction_state: auctionState,
        trade_side_method: orderFlowExtras.trade_side_method,
        footprint_proxy: orderFlowExtras.footprint_proxy,
        stacked_imbalance: orderFlowExtras.stacked_imbalance,
        order_flow_divergence: orderFlowExtras.order_flow_divergence,
        vwap_series: vwapSeries.slice(-60),
        volume_profile: {
          low: round2(vpMin),
          high: round2(vpMax),
          poc: pocPrice,
          developing_poc: priorDevelopingPoc,
          developing_poc_series: developingPocSeries,
          vah: vahPrice,
          val: valPrice,
          total_volume: Math.round(vpTotalVol),
          bins: vpBins,
          poc_bin: pocBin,
          hvn_zones: hvnZones,
          lvn_zones: lvnZones,
          rvol,
          avg_vol_20: avgVol20,
          volume_spike: volumeSpike,
        },
      },
      options: {
        atm_strike: atmStrike,
        total_ce_oi: totalCeOi,
        total_pe_oi: totalPeOi,
        total_ce_vol: totalCeVol,
        total_pe_vol: totalPeVol,
        oi_pcr: oiPcr,
        vol_pcr: volPcr,
        max_pain_strike: maxPainStrike,
        max_ce_oi_strike: maxCeStrikeVal,
        max_pe_oi_strike: maxPeStrikeVal,
        rho_status: "UNKNOWN — not supplied by Angel One Greeks API",
        strike_migration: strikeMigration,
        atm_iv_change: atmIvChange,
        iv_percentile: ivPercentile,
        iv_percentile_status: ivPercentileStatus,
        volatility_skew_curve: volatilitySkewCurve,
        spot_reference_note: "Option strikes & ATM referenced strictly against Spot LTP (isolated from Futures LTP)",
        chain: optionChain,
      },
      options_risk: optionsRisk,
      volatility: {
        atr,
        atr_5: atr5,
        atr_ratio: atrRatio,
        volatility_regime_state: volRegimeState,
        realized_vol_pct: realizedVolPct,
        atm_iv: atmIv,
        iv_rv_spread: ivRvSpread,
        expected_move_daily: expectedMoveDaily,
        expected_move_expiry: expectedMoveExpiry,
        expected_move_pct: expectedMovePct,
        gap_range_expansion: gapRangeExpansion,
      },
      cross_market: (() => {
        const extFeeds = this.getExternalFeedsStatus();
        const dynUnknowns: string[] = [];
        if (!extFeeds.gift_nifty.available) dynUnknowns.push("GIFT_NIFTY");
        for (const [mk, mv] of Object.entries(extFeeds.macro)) {
          if (!mv.available) dynUnknowns.push(mk);
        }
        dynUnknowns.push("BROKER_RHO");
        return {
          banknifty_day_pct: bnfDayRet,
          nifty_day_pct: ntyDayRet,
          relative_strength_diff: rsDiff,
          constituent_breadth: constituentBreadth,
          external_feeds: extFeeds,
          unknown_feeds: dynUnknowns,
        };
      })(),
      chart_biases: {
        smc_structure: smcBias,
        dealing_range: rangeBias,
        displacement: dispBias,
        opening_range: orBias,
        vwap: vwapBias,
        volume_profile: vpBias,
        cvd: cvdBias,
        depth: depthBias,
        oi_regime: oiBias,
        basis: basisBias,
        microstructure: microBias,
        oi_pcr: oiPcrBias,
        vol_pcr: volPcrBias,
        iv_skew: ivSkewBias,
        greeks: greeksBias,
        relative_strength: rsBias,
        volatility: volBias,
      },
      multi_timeframe: this.evaluateMtfMatrix(underlying, primaryAsset),
      freshness: (() => {
        let liveNewestMs = -Infinity;
        let liveNewestIso: string | null = null;
        const scopedQuotes = this.liveLatest.filter(
          (q) =>
            String(q.underlying || "") === underlying ||
            String(q.instrument || "").startsWith(`${underlying}-`)
        );
        for (const q of scopedQuotes) {
          const val = String(q.receive_time || q.timestamp || "");
          const ms = val ? Date.parse(val) : NaN;
          if (Number.isFinite(ms) && ms > liveNewestMs) {
            liveNewestMs = ms;
            liveNewestIso = val;
          }
        }
        const quoteAgeSec =
          liveNewestIso && Number.isFinite(liveNewestMs)
            ? Math.max(0, Math.floor((Date.now() - liveNewestMs) / 1000))
            : null;
        const isStale = quoteAgeSec === null || quoteAgeSec > STALE_AFTER_SECONDS;
        return {
          mode_tag:
            this.streamStatus.state === "CONNECTED" && !isStale
              ? "LIVE"
              : bars.length
              ? "HISTORICAL"
              : "UNKNOWN",
          live_as_of: liveNewestIso ?? (bars.length ? bars[bars.length - 1].timestamp : null),
          quote_age_sec: quoteAgeSec,
          depth_age_sec: latestDepth?.timestamp
            ? Math.max(0, Math.round((Date.now() - Date.parse(latestDepth.receive_time || latestDepth.timestamp)) / 1000))
            : null,
          history_as_of: bars.length ? bars[bars.length - 1].timestamp : null,
          is_stale: isStale,
          spot_source: spotQuote?.source ?? (spotBars.length ? spotBars[spotBars.length - 1].source || "HISTORICAL_DB" : "UNAVAILABLE"),
          futures_source: futQuote?.source ?? (futBars.length ? futBars[futBars.length - 1].source || "HISTORICAL_DB" : "UNAVAILABLE"),
          ruleset_version: CODE_VERSION,
          config_version: cfg.version,
        };
      })(),
      data_contract: (() => {
        const isOfflineRehydratedOnly = this.streamStatus.state !== "CONNECTED" && this.liveSeries.length === 0;
        const isRehy = (q: Record<string, unknown> | undefined) => Boolean(q && String(q.interval || "").includes("rehydrated"));
        const activeQuote =
          primaryAsset === "FUTURES"
            ? isOfflineRehydratedOnly && isRehy(futQuote)
              ? undefined
              : futQuote
            : isOfflineRehydratedOnly && isRehy(spotQuote)
            ? undefined
            : spotQuote;
        return assessScopedDataContract({
          instrument: bars[0]?.instrument || (primaryAsset === "FUTURES" ? nearFutMeta?.instrument || `${underlying}-FUT` : `${underlying}-SPOT`),
          assetClass: primaryAsset,
          timeframe: tf,
          bars,
          liveQuote: activeQuote,
          mode: activeQuote ? "LIVE" : bars.length > 0 ? "HISTORICAL" : "UNKNOWN",
          hasDepth: Boolean(latestDepth),
          depthTimestamp: latestDepth?.receive_time || latestDepth?.timestamp || null,
          hasGreeks: greekContracts.length > 0,
          greeksTimestamp: typeof this.greeksSnapshot?.updated_at === "string" ? this.greeksSnapshot.updated_at : null,
          staleAfterSeconds: STALE_AFTER_SECONDS,
          maxClockSkewSeconds: cfg.max_timestamp_skew_seconds,
          instrumentMeta: primaryAsset === "FUTURES" ? nearFutMeta : undefined,
        });
      })(),
      scoped_contracts: (() => {
        const isOfflineRehydratedOnly = this.streamStatus.state !== "CONNECTED" && this.liveSeries.length === 0;
        const isRehy = (q: Record<string, unknown> | undefined) => Boolean(q && String(q.interval || "").includes("rehydrated"));
        const activeSpotQuote = isOfflineRehydratedOnly && isRehy(spotQuote) ? undefined : spotQuote;
        const activeFutQuote = isOfflineRehydratedOnly && isRehy(futQuote) ? undefined : futQuote;
        return {
          spot: assessScopedDataContract({
            instrument: `${underlying}-SPOT`,
            assetClass: "SPOT",
            timeframe: tf,
            bars: spotBars.slice(-220),
            liveQuote: activeSpotQuote,
            mode: activeSpotQuote ? "LIVE" : spotBars.length > 0 ? "HISTORICAL" : "UNKNOWN",
            staleAfterSeconds: STALE_AFTER_SECONDS,
            maxClockSkewSeconds: cfg.max_timestamp_skew_seconds,
          }),
          futures: assessScopedDataContract({
            instrument: nearFutMeta?.instrument || `${underlying}-FUT`,
            assetClass: "FUTURES",
            timeframe: tf,
            bars: futBars.slice(-220),
            liveQuote: activeFutQuote,
            mode: activeFutQuote ? "LIVE" : futBars.length > 0 ? "HISTORICAL" : "UNKNOWN",
            hasDepth: Boolean(latestDepth),
            depthTimestamp: latestDepth?.receive_time || latestDepth?.timestamp || null,
            staleAfterSeconds: STALE_AFTER_SECONDS,
            maxClockSkewSeconds: cfg.max_timestamp_skew_seconds,
            instrumentMeta: nearFutMeta,
          }),
        };
      })(),
      market_regime: detectAdaptiveMarketRegime({
        instrument: bars[0]?.instrument || (primaryAsset === "FUTURES" ? nearFutMeta?.instrument || `${underlying}-FUT` : `${underlying}-SPOT`),
        timeframe: tf,
        bars,
        thresholds: { swing_lookback: cfg.swing_lookback || 3 },
        vwap: lastVwap,
        poc: pocPrice,
        vah: vahPrice,
        val: valPrice,
        indiaVix: vixVal,
        oiRegime: primaryAsset === "FUTURES" ? oiRegime : null,
      }),
      snapshot_meta: {
        snapshot_version: `${CODE_VERSION}@${cfg.version}#v${this.dataMutationVersion}`,
        snapshot_generated_at: new Date().toISOString(),
        underlying,
        timeframe: tf,
        last_bar_time: bars.length ? bars[bars.length - 1].timestamp : null,
        engine_version: CODE_VERSION,
        config_version: cfg.version,
      },
    };
  }

  private inferSignalAssetClass(sig: Pick<SignalRecord, "instrument" | "asset_class">): "FUTURES" | "OPTIONS" | "EQUITY" {
    if (sig.asset_class === "FUTURES" || sig.asset_class === "OPTIONS" || sig.asset_class === "EQUITY") {
      return sig.asset_class;
    }
    const inst = String(sig.instrument || "");
    if (inst.endsWith("-EQ")) return "EQUITY";
    if (/-CE($|-)|-PE($|-)/.test(inst)) return "OPTIONS";
    return "FUTURES";
  }

  private isSignalClosed(sig: Pick<SignalRecord, "state" | "outcome" | "exit_time">): boolean {
    return (
      sig.state === "SL_HIT" ||
      sig.state === "INITIAL_SL_HIT" ||
      sig.state === "TRAILED_STOP_HIT" ||
      sig.state === "GAP_EXIT" ||
      sig.state === "TARGET_3_HIT" ||
      sig.state === "EXPIRED" ||
      Boolean(sig.exit_time && sig.outcome !== "PENDING")
    );
  }

  hasOpenSignal(
    instrument: string,
    underlying?: string,
    assetClass?: "FUTURES" | "OPTIONS" | "EQUITY"
  ): boolean {
    return (this.activeSignals as unknown as SignalRecord[]).some((sig) => {
      if (this.isSignalClosed(sig)) return false;
      if (sig.instrument === instrument) return true;
      if (underlying && assetClass && assetClass !== "EQUITY") {
        return sig.underlying === underlying && this.inferSignalAssetClass(sig) === assetClass;
      }
      return false;
    });
  }

  hydrateAlertAndSignalState(): void {
    this.activeSignals = db.loadActiveSignals();
    this.sentSignalIds.clear();
    for (const sig of this.activeSignals) {
      if (typeof sig.signal_id === "string" && sig.signal_id.trim()) {
        this.sentSignalIds.add(sig.signal_id);
      }
    }
    for (const sigId of db.loadPersistedAlertSignalIds()) {
      this.sentSignalIds.add(sigId);
    }
  }

  inSignalCooldown(
    instrument: string,
    cooldownMs = 15 * 60_000,
    underlying?: string,
    assetClass?: "FUTURES" | "OPTIONS" | "EQUITY"
  ): boolean {
    const nowMs = Date.now();
    const matching = (this.activeSignals as unknown as SignalRecord[]).filter((sig) => {
      if (!this.isSignalClosed(sig)) return false;
      if (sig.instrument === instrument) return true;
      if (underlying && assetClass && assetClass !== "EQUITY") {
        return sig.underlying === underlying && this.inferSignalAssetClass(sig) === assetClass;
      }
      return false;
    });
    if (!matching.length) return false;
    const latestRefMs = matching.reduce((maxMs, sig) => {
      const refMs = Date.parse(sig.exit_time || sig.signal_time || "");
      return Number.isFinite(refMs) && refMs > maxMs ? refMs : maxMs;
    }, Number.NEGATIVE_INFINITY);
    return Number.isFinite(latestRefMs) && nowMs - latestRefMs >= 0 && nowMs - latestRefMs < cooldownMs;
  }

  private estimateSignalCostPoints(sig: Pick<SignalRecord, "instrument" | "asset_class">): number {
    const assetClass = this.inferSignalAssetClass(sig);
    const slip = Math.max(0, Number(this.riskSettings.slippage_per_unit || 0));
    const meta = this.instrumentMap[sig.instrument] || Object.values(this.instrumentMap).find((m) => m.instrument === sig.instrument);
    const lotSz = meta?.lot_size && meta.lot_size > 0 ? meta.lot_size : null;
    const feePerLot = Math.max(0, Number(this.riskSettings.estimated_cost_per_lot || 0));
    const feePts = assetClass !== "EQUITY" && lotSz ? feePerLot / lotSz : 0;
    return round2(slip * 2 + feePts);
  }

  private computeSignalInrAccounting(
    sig: SignalRecord,
    grossPoints: number,
    estCostPoints: number
  ): {
    lot_size: number | null;
    quantity: number | null;
    gross_pnl_inr: number | null;
    estimated_cost_inr: number | null;
    net_pnl_inr: number | null;
  } {
    const meta =
      this.instrumentMap[sig.instrument] ||
      Object.values(this.instrumentMap).find((m) => m.instrument === sig.instrument);
    const assetClass = this.inferSignalAssetClass(sig);
    const resolvedLot =
      sig.lot_size != null && sig.lot_size > 0
        ? sig.lot_size
        : meta?.lot_size && meta.lot_size > 0
        ? meta.lot_size
        : assetClass === "EQUITY"
        ? 1
        : null;
    const resolvedQty =
      sig.quantity != null && sig.quantity > 0
        ? sig.quantity
        : resolvedLot != null && resolvedLot > 0
        ? resolvedLot
        : null;
    if (resolvedQty == null || resolvedQty <= 0) {
      return {
        lot_size: resolvedLot,
        quantity: resolvedQty,
        gross_pnl_inr: null,
        estimated_cost_inr: null,
        net_pnl_inr: null,
      };
    }
    const netPoints = round2(grossPoints - estCostPoints);
    return {
      lot_size: resolvedLot,
      quantity: resolvedQty,
      gross_pnl_inr: round2(grossPoints * resolvedQty),
      estimated_cost_inr: round2(estCostPoints * resolvedQty),
      net_pnl_inr: round2(netPoints * resolvedQty),
    };
  }

  expireActiveSignal(signalId: string, reason = "SESSION_OR_TIME_EXPIRY"): SignalRecord | null {
    const sig = (this.activeSignals as unknown as SignalRecord[]).find((s) => s.signal_id === signalId);
    if (!sig || this.isSignalClosed(sig)) return null;
    const processed = Array.isArray(sig.processed_lifecycle_events) ? sig.processed_lifecycle_events : [];
    if (processed.includes("EXPIRED")) return { ...sig };
    const nowIso = new Date().toISOString();
    const latestQ = this.liveLatest.find((q) => q.instrument === sig.instrument);
    const exitPrice =
      latestQ?.last_price != null && Number.isFinite(Number(latestQ.last_price)) && Number(latestQ.last_price) > 0
        ? round2(Number(latestQ.last_price))
        : sig.entry;
    const isBull = sig.direction === "BULLISH";
    const grossPnl = round2(isBull ? exitPrice - sig.entry : sig.entry - exitPrice);
    const estCost = this.estimateSignalCostPoints(sig);
    const netPnl = round2(grossPnl - estCost);
    const inr = this.computeSignalInrAccounting(sig, grossPnl, estCost);
    sig.research_reference_price = sig.research_reference_price ?? sig.entry;
    sig.simulated_fill_price = sig.simulated_fill_price ?? sig.entry;
    sig.initial_stop_loss = sig.initial_stop_loss ?? sig.stop_loss;
    sig.stop_transitions = Array.isArray(sig.stop_transitions) ? sig.stop_transitions : [];
    sig.processed_lifecycle_events = [...processed, "EXPIRED"];
    sig.state = "EXPIRED";
    sig.outcome = "EXPIRED";
    sig.exit_classification = "EXPIRED";
    sig.exit_reason = reason;
    sig.exit_price = exitPrice;
    sig.exit_time = nowIso;
    sig.exit_quote_time =
      (typeof latestQ?.receive_time === "string" && latestQ.receive_time) ||
      (typeof latestQ?.timestamp === "string" && latestQ.timestamp) ||
      nowIso;
    sig.exit_quote_price = exitPrice;
    sig.slippage_points = 0;
    sig.lot_size = inr.lot_size;
    sig.quantity = inr.quantity;
    sig.gross_pnl_points = grossPnl;
    sig.estimated_cost_points = estCost;
    sig.net_pnl_points = netPnl;
    sig.gross_pnl_inr = inr.gross_pnl_inr;
    sig.estimated_cost_inr = inr.estimated_cost_inr;
    sig.net_pnl_inr = inr.net_pnl_inr;
    sig.pnl_points = grossPnl;
    sig.unrealized_pnl_points = 0;
    sig.rationale = `${sig.rationale ? sig.rationale + " " : ""}[EXPIRED: ${reason}]`;
    db.saveActiveSignal(sig as unknown as Record<string, unknown>);
    return { ...sig };
  }

  evaluateSignalsOnTick(
    instrumentOverride?: string,
    priceOverride?: number
  ): Array<{ signal: SignalRecord; event: string }> {
    const events: Array<{ signal: SignalRecord; event: string }> = [];
    for (const raw of this.activeSignals) {
      const sig = raw as unknown as SignalRecord;
      if (this.isSignalClosed(sig)) continue;
      if (instrumentOverride && sig.instrument !== instrumentOverride) continue;

      const latestQ = this.liveLatest.find((q) => q.instrument === sig.instrument);
      const price =
        instrumentOverride && typeof priceOverride === "number" && Number.isFinite(priceOverride)
          ? priceOverride
          : latestQ
          ? Number(latestQ.last_price)
          : NaN;
      if (!Number.isFinite(price) || price <= 0) continue;

      if (sig.initial_stop_loss == null) {
        sig.initial_stop_loss = sig.stop_loss;
      }
      if (!Array.isArray(sig.stop_transitions)) {
        sig.stop_transitions = [];
      }
      if (!Array.isArray(sig.processed_lifecycle_events)) {
        sig.processed_lifecycle_events = [];
      }
      sig.research_reference_price = sig.research_reference_price ?? sig.entry;
      sig.simulated_fill_price = sig.simulated_fill_price ?? sig.entry;

      const targets = Array.isArray(sig.targets) ? sig.targets : [];
      const t1 = targets[0] ?? null;
      const t2 = targets[1] ?? null;
      const t3 = targets[2] ?? null;
      const dirUpper = String(sig.direction || "").toUpperCase();
      const isBull = dirUpper === "BULLISH" || dirUpper === "BUY";
      const nowIso = new Date().toISOString();
      const quoteTime = String(latestQ?.receive_time || latestQ?.timestamp || nowIso);
      const estCost = this.estimateSignalCostPoints(sig);
      const simulatedExit = round2(price);
      const grossAtTick = round2(isBull ? simulatedExit - sig.entry : sig.entry - simulatedExit);
      const netAtTick = round2(grossAtTick - estCost);
      const baseRisk = Math.max(
        1,
        sig.risk_points || Math.abs(sig.entry - (sig.initial_stop_loss ?? sig.stop_loss))
      );

      let nextEvent: string | null = null;
      const applyClose = (
        state: SignalRecord["state"],
        outcome: SignalRecord["outcome"],
        exitClass: NonNullable<SignalRecord["exit_classification"]>,
        eventName: string,
        exitReason: string,
        expectedStop: number | null = null,
        slippagePts = 0
      ) => {
        if (sig.processed_lifecycle_events!.includes(eventName)) return;
        sig.processed_lifecycle_events!.push(eventName);
        const inr = this.computeSignalInrAccounting(sig, grossAtTick, estCost);
        sig.state = state;
        sig.outcome = outcome;
        sig.exit_classification = exitClass;
        sig.exit_reason = exitReason;
        sig.expected_stop_price = expectedStop;
        sig.exit_price = simulatedExit;
        sig.exit_time = nowIso;
        sig.exit_quote_time = quoteTime;
        sig.exit_quote_price = simulatedExit;
        sig.slippage_points = round2(slippagePts);
        sig.lot_size = inr.lot_size;
        sig.quantity = inr.quantity;
        sig.gross_pnl_points = grossAtTick;
        sig.estimated_cost_points = estCost;
        sig.net_pnl_points = netAtTick;
        sig.gross_pnl_inr = inr.gross_pnl_inr;
        sig.estimated_cost_inr = inr.estimated_cost_inr;
        sig.net_pnl_inr = inr.net_pnl_inr;
        sig.pnl_points = grossAtTick;
        sig.unrealized_pnl_points = 0;
        nextEvent = eventName;
      };

      const detectGapStop = (trailed: boolean, overshoot: number): boolean => {
        if (overshoot <= 0) return false;
        const openGapBeyondStop =
          latestQ?.open != null &&
          Number.isFinite(Number(latestQ.open)) &&
          (isBull
            ? Number(latestQ.open) <= sig.stop_loss - Math.max(5, baseRisk * 0.15)
            : Number(latestQ.open) >= sig.stop_loss + Math.max(5, baseRisk * 0.15));
        if (openGapBeyondStop) return true;
        if (trailed && grossAtTick <= 0 && overshoot >= Math.max(10, baseRisk * 0.25)) return true;
        return overshoot >= Math.max(25, baseRisk * 0.5);
      };

      if (isBull) {
        if (price <= sig.stop_loss) {
          const trailed = sig.state === "TARGET_1_HIT" || sig.state === "TARGET_2_HIT";
          const expectedStop = round2(sig.stop_loss);
          const overshoot = round2(Math.max(0, sig.stop_loss - price));
          const isGap = detectGapStop(trailed, overshoot);
          const exitReason = isGap
            ? "GAP_EXIT"
            : overshoot > 0
            ? "SL_SLIPPAGE_EXIT"
            : trailed
            ? "TRAILING_STOP_EXIT"
            : "INITIAL_SL_EXIT";
          if (isGap) {
            applyClose("GAP_EXIT", "GAP_EXIT", "GAP_EXIT", "GAP_EXIT", exitReason, expectedStop, overshoot);
          } else if (trailed) {
            applyClose("TRAILED_STOP_HIT", "TRAILED_STOP_HIT", "TRAILED_STOP_HIT", "TRAILED_STOP_HIT", exitReason, expectedStop, overshoot);
          } else {
            applyClose("INITIAL_SL_HIT", "INITIAL_SL_HIT", "INITIAL_SL_HIT", "INITIAL_SL_HIT", exitReason, expectedStop, overshoot);
          }
        } else if (t3 && price >= t3 && !sig.processed_lifecycle_events.includes("TARGET_3_HIT")) {
          applyClose("TARGET_3_HIT", "TARGET_HIT", "TARGET_HIT", "TARGET_3_HIT", "TARGET_3_FILL", null, 0);
        } else if (
          t2 &&
          price >= t2 &&
          (sig.state === "ACTIVE" || sig.state === "TARGET_1_HIT") &&
          !sig.processed_lifecycle_events.includes("TARGET_2_HIT")
        ) {
          const prevSl = sig.stop_loss;
          const nextSl = round2(t1 ?? sig.entry);
          sig.state = "TARGET_2_HIT";
          sig.outcome = "PENDING";
          sig.stop_loss = nextSl;
          sig.trailing_stop_active = true;
          sig.processed_lifecycle_events.push("TARGET_2_HIT");
          if (!sig.processed_lifecycle_events.includes("TARGET_1_HIT")) {
            sig.processed_lifecycle_events.push("TARGET_1_HIT");
          }
          sig.stop_transitions.push({
            timestamp: nowIso,
            from_sl: prevSl,
            to_sl: nextSl,
            reason: "TARGET_2_HIT_TRAIL_TO_T1",
            price: simulatedExit,
          });
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
          sig.pnl_points = grossAtTick;
          nextEvent = "TARGET_2_HIT";
        } else if (
          t1 &&
          price >= t1 &&
          sig.state === "ACTIVE" &&
          !sig.processed_lifecycle_events.includes("TARGET_1_HIT")
        ) {
          const prevSl = sig.stop_loss;
          const nextSl = round2(sig.entry);
          sig.state = "TARGET_1_HIT";
          sig.outcome = "PENDING";
          sig.stop_loss = nextSl;
          sig.trailing_stop_active = true;
          sig.processed_lifecycle_events.push("TARGET_1_HIT");
          sig.stop_transitions.push({
            timestamp: nowIso,
            from_sl: prevSl,
            to_sl: nextSl,
            reason: "TARGET_1_HIT_TRAIL_TO_ENTRY",
            price: simulatedExit,
          });
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
          sig.pnl_points = grossAtTick;
          nextEvent = "TARGET_1_HIT";
        } else {
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
        }
      } else {
        if (price >= sig.stop_loss) {
          const trailed = sig.state === "TARGET_1_HIT" || sig.state === "TARGET_2_HIT";
          const expectedStop = round2(sig.stop_loss);
          const overshoot = round2(Math.max(0, price - sig.stop_loss));
          const isGap = detectGapStop(trailed, overshoot);
          const exitReason = isGap
            ? "GAP_EXIT"
            : overshoot > 0
            ? "SL_SLIPPAGE_EXIT"
            : trailed
            ? "TRAILING_STOP_EXIT"
            : "INITIAL_SL_EXIT";
          if (isGap) {
            applyClose("GAP_EXIT", "GAP_EXIT", "GAP_EXIT", "GAP_EXIT", exitReason, expectedStop, overshoot);
          } else if (trailed) {
            applyClose("TRAILED_STOP_HIT", "TRAILED_STOP_HIT", "TRAILED_STOP_HIT", "TRAILED_STOP_HIT", exitReason, expectedStop, overshoot);
          } else {
            applyClose("INITIAL_SL_HIT", "INITIAL_SL_HIT", "INITIAL_SL_HIT", "INITIAL_SL_HIT", exitReason, expectedStop, overshoot);
          }
        } else if (t3 && price <= t3 && !sig.processed_lifecycle_events.includes("TARGET_3_HIT")) {
          applyClose("TARGET_3_HIT", "TARGET_HIT", "TARGET_HIT", "TARGET_3_HIT", "TARGET_3_FILL", null, 0);
        } else if (
          t2 &&
          price <= t2 &&
          (sig.state === "ACTIVE" || sig.state === "TARGET_1_HIT") &&
          !sig.processed_lifecycle_events.includes("TARGET_2_HIT")
        ) {
          const prevSl = sig.stop_loss;
          const nextSl = round2(t1 ?? sig.entry);
          sig.state = "TARGET_2_HIT";
          sig.outcome = "PENDING";
          sig.stop_loss = nextSl;
          sig.trailing_stop_active = true;
          sig.processed_lifecycle_events.push("TARGET_2_HIT");
          if (!sig.processed_lifecycle_events.includes("TARGET_1_HIT")) {
            sig.processed_lifecycle_events.push("TARGET_1_HIT");
          }
          sig.stop_transitions.push({
            timestamp: nowIso,
            from_sl: prevSl,
            to_sl: nextSl,
            reason: "TARGET_2_HIT_TRAIL_TO_T1",
            price: simulatedExit,
          });
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
          sig.pnl_points = grossAtTick;
          nextEvent = "TARGET_2_HIT";
        } else if (
          t1 &&
          price <= t1 &&
          sig.state === "ACTIVE" &&
          !sig.processed_lifecycle_events.includes("TARGET_1_HIT")
        ) {
          const prevSl = sig.stop_loss;
          const nextSl = round2(sig.entry);
          sig.state = "TARGET_1_HIT";
          sig.outcome = "PENDING";
          sig.stop_loss = nextSl;
          sig.trailing_stop_active = true;
          sig.processed_lifecycle_events.push("TARGET_1_HIT");
          sig.stop_transitions.push({
            timestamp: nowIso,
            from_sl: prevSl,
            to_sl: nextSl,
            reason: "TARGET_1_HIT_TRAIL_TO_ENTRY",
            price: simulatedExit,
          });
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
          sig.pnl_points = grossAtTick;
          nextEvent = "TARGET_1_HIT";
        } else {
          sig.estimated_cost_points = estCost;
          sig.unrealized_pnl_points = netAtTick;
        }
      }

      if (nextEvent) {
        db.saveActiveSignal(sig as unknown as Record<string, unknown>);
        events.push({
          signal: {
            ...sig,
            stop_transitions: [...(sig.stop_transitions || [])],
            processed_lifecycle_events: [...(sig.processed_lifecycle_events || [])],
          },
          event: nextEvent,
        });
      }
    }
    return events;
  }

  getSignalAnalytics(): { signals: SignalRecord[]; analytics: SignalAnalytics } {
    const signals = (this.activeSignals as unknown as SignalRecord[])
      .map((s) => ({ ...s, asset_class: this.inferSignalAssetClass(s) }))
      .reverse();
    const targetHits = signals.filter(
      (s) =>
        s.outcome === "TARGET_HIT" ||
        s.state === "TARGET_1_HIT" ||
        s.state === "TARGET_2_HIT" ||
        s.state === "TARGET_3_HIT"
    ).length;
    const t1Hits = signals.filter(
      (s) =>
        s.state === "TARGET_1_HIT" ||
        s.state === "TARGET_2_HIT" ||
        s.state === "TARGET_3_HIT" ||
        (Array.isArray(s.stop_transitions) && s.stop_transitions.some((t) => t.reason.includes("TARGET_1_HIT")))
    ).length;
    const t2Hits = signals.filter(
      (s) =>
        s.state === "TARGET_2_HIT" ||
        s.state === "TARGET_3_HIT" ||
        (Array.isArray(s.stop_transitions) && s.stop_transitions.some((t) => t.reason.includes("TARGET_2_HIT")))
    ).length;
    const t3Hits = signals.filter((s) => s.state === "TARGET_3_HIT").length;
    const initialSlHits = signals.filter(
      (s) =>
        s.exit_classification === "INITIAL_SL_HIT" ||
        s.state === "INITIAL_SL_HIT" ||
        s.state === "SL_HIT" ||
        s.outcome === "INITIAL_SL_HIT" ||
        s.outcome === "SL_HIT"
    ).length;
    const trailedStopHits = signals.filter(
      (s) => s.exit_classification === "TRAILED_STOP_HIT" || s.state === "TRAILED_STOP_HIT"
    ).length;
    const gapExits = signals.filter(
      (s) => s.exit_classification === "GAP_EXIT" || s.state === "GAP_EXIT"
    ).length;
    const expiredCount = signals.filter(
      (s) => s.exit_classification === "EXPIRED" || s.state === "EXPIRED"
    ).length;
    const slHits = initialSlHits + gapExits;
    const activeList = signals.filter((s) => !this.isSignalClosed(s));
    const closedList = signals.filter((s) => this.isSignalClosed(s));
    const closedWins = closedList.filter(
      (s) =>
        (s.outcome === "TARGET_HIT" || s.outcome === "TRAILED_STOP_HIT") &&
        (s.net_pnl_points ?? s.pnl_points ?? 0) > 0
    ).length;
    const active = activeList.length;
    const closed = closedList.length;
    const winRatePct = closed > 0 ? round2((closedWins / closed) * 100) : null;
    const realizedGrossPoints = round2(
      closedList.reduce((acc, s) => {
        const g = s.gross_pnl_points ?? s.pnl_points ?? 0;
        return acc + (typeof g === "number" ? g : 0);
      }, 0)
    );
    const totalEstimatedCostPoints = round2(
      closedList.reduce((acc, s) => acc + (typeof s.estimated_cost_points === "number" ? s.estimated_cost_points : 0), 0)
    );
    const realizedNetPoints = round2(
      closedList.reduce((acc, s) => {
        const n = s.net_pnl_points ?? ((s.gross_pnl_points ?? s.pnl_points ?? 0) - (s.estimated_cost_points ?? 0));
        return acc + (typeof n === "number" ? n : 0);
      }, 0)
    );
    const unrealizedMtmPoints = round2(
      activeList.reduce((acc, s) => {
        const m = s.unrealized_pnl_points ?? s.pnl_points ?? 0;
        return acc + (typeof m === "number" ? m : 0);
      }, 0)
    );
    const rrValues = signals.map((s) => s.reward_ratio).filter((v): v is number => typeof v === "number" && v > 0);
    const avgRr = rrValues.length ? round2(rrValues.reduce((a, b) => a + b, 0) / rrValues.length) : null;

    return {
      signals,
      analytics: {
        total_signals: signals.length,
        active,
        closed,
        target_hits: targetHits,
        t1_hits: t1Hits,
        t2_hits: t2Hits,
        t3_hits: t3Hits,
        sl_hits: slHits,
        initial_sl_hits: initialSlHits,
        trailed_stop_hits: trailedStopHits,
        gap_exits: gapExits,
        expired_count: expiredCount,
        win_rate_pct: winRatePct,
        net_points: realizedNetPoints,
        realized_gross_points: realizedGrossPoints,
        realized_net_points: realizedNetPoints,
        total_estimated_cost_points: totalEstimatedCostPoints,
        unrealized_mtm_points: unrealizedMtmPoints,
        avg_rr: avgRr,
      },
    };
  }

  compileTradeDecision(underlying: UnderlyingSymbol = "BANKNIFTY"): CompiledDecision {
    const cfg = loadConfig();
    const { holidays } = loadHolidays();
    const now = new Date();
    const mState = marketState(now, holidays);
    const liveData = this.getLiveMarketData();
    const fut5mEarly = this.getBarsForTimeframe(underlying, "FUTURES", "5m");
    const spot5mEarly = this.getBarsForTimeframe(underlying, "SPOT", "5m");
    const futLastTs = fut5mEarly.length ? fut5mEarly[fut5mEarly.length - 1].timestamp : "";
    const spotLastTs = spot5mEarly.length ? spot5mEarly[spot5mEarly.length - 1].timestamp : "";
    const nearFutEarly = this.resolveNearFuturesContract(underlying);
    const decCacheKey = [
      underlying,
      mState,
      this.dataMutationVersion,
      cfg.config_hash,
      this.streamStatus.state,
      liveData.live_as_of ?? "",
      fut5mEarly.length,
      futLastTs,
      spot5mEarly.length,
      spotLastTs,
      nearFutEarly.instrument,
      nearFutEarly.expiry ?? "",
      this.activeSignals.map((s) => `${s.signal_id}:${s.state}`).join(","),
      this.alertsPaused ? "1" : "0",
      this.riskSettings.slippage_per_unit ?? "",
      this.riskSettings.capital ?? "",
      this.riskSettings.risk_percent ?? "",
      this.riskSettings.quantity_sizing ?? "",
      Object.keys(this.instrumentMap).length,
    ].join("|");
    const cachedDec = this.decisionCache.get(underlying);
    if (cachedDec && cachedDec.key === decCacheKey && now.getTime() - cachedDec.cachedAtMs < 2000) {
      this.noteEngineExecution("E20", true, {
        instrument_id: cachedDec.value.instrument ?? undefined,
        asset_class: cachedDec.value.selected_asset || "SPOT",
        timeframe: "5m",
        cache_hit: true,
      });
      return cachedDec.value;
    }

    // Pick primary Futures live series for requested underlying (strictly matched to active near-month contract)
    const nearFutResolved = this.resolveNearFuturesContract(underlying);
    const futLiveSeries = this.liveSeries
      .filter(
        (s) =>
          s.asset_class === "FUTURES" &&
          (nearFutResolved.meta
            ? s.instrument === nearFutResolved.instrument
            : s.instrument.startsWith(`${underlying}-FUT`) && !s.instrument.includes("-FUT-NEXT-")) &&
          s.points.length > 0
      )
      .sort(
        (a, b) =>
          (a.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) -
            (b.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) ||
          b.points.length - a.points.length
      )[0];

    const hasLiveFutures = Boolean(futLiveSeries && futLiveSeries.points.length >= 1 && !nearFutResolved.expired);
    const scopedFutFreshness = futLiveSeries ? this.getInstrumentFreshness(futLiveSeries.instrument, now.getTime()) : null;
    const hasFreshLive =
      this.streamStatus.state === "CONNECTED" &&
      !nearFutResolved.expired &&
      scopedFutFreshness?.freshness === "LIVE_FRESH";
    const fut5m = this.getBarsForTimeframe(underlying, "FUTURES", "5m", nearFutResolved.instrument);
    const spot5m = this.getBarsForTimeframe(underlying, "SPOT", "5m");
    const hasHistory = (!nearFutResolved.expired && fut5m.length >= 6) || spot5m.length >= 6;

    const activeMode: CompiledDecision["execution_mode"] =
      mState === "OPEN" && hasFreshLive && hasLiveFutures
        ? "LIVE_FUTURES_CONFIRMED"
        : hasHistory
        ? mState === "OPEN"
          ? "HISTORICAL_RESEARCH_ONLY"
          : "MARKET_CLOSED_RESEARCH"
        : "AWAITING_DATA";

    const useHistory = activeMode !== "LIVE_FUTURES_CONFIRMED";
    const assetClass: "FUTURES" | "SPOT" =
      !useHistory || (!nearFutResolved.expired && fut5m.length >= 6) ? "FUTURES" : "SPOT";
    const decisionSelectionReason = !useHistory
      ? "LIVE_ACTIVE_FUTURES"
      : assetClass === "FUTURES"
      ? "HISTORICAL_ACTIVE_FUTURES"
      : nearFutResolved.expired
      ? "FUTURES_CONTRACT_EXPIRED_FALLBACK_SPOT"
      : "FUTURES_UNAVAILABLE_USE_SPOT";
    const mtfRows = this.evaluateMtfMatrix(underlying, assetClass);

    // Higher-Timeframe Trend Confirmation (30m, 1h, 1D, 1W — excluding 1M macro row from intraday HTF vote)
    const htfRows = mtfRows.filter((r) => r.role === "HTF_CONFIRMATION" && r.timeframe !== "1M" && r.trend !== "UNAVAILABLE");
    const htfBull = htfRows.filter((r) => r.trend === "BULLISH").length;
    const htfBear = htfRows.filter((r) => r.trend === "BEARISH").length;
    const htfTrend: CompiledDecision["htf_trend"] = !htfRows.length
      ? "UNAVAILABLE"
      : htfBull > htfBear
      ? "BULLISH"
      : htfBear > htfBull
      ? "BEARISH"
      : "NEUTRAL";

    // Core 15m & 5m & 3m analytics directly from underlying's explicitly selected asset
    const explicitFutCustom = assetClass === "FUTURES" ? nearFutResolved.instrument : undefined;
    const analytics15m = this.getIndexAnalytics(underlying, "15m", assetClass, explicitFutCustom);
    const analytics5m = this.getIndexAnalytics(underlying, "5m", assetClass, explicitFutCustom);
    const analytics3m = this.getIndexAnalytics(underlying, "3m", assetClass, explicitFutCustom);

    const sourceSeries =
      !useHistory && futLiveSeries
        ? futLiveSeries.points
        : assetClass === "FUTURES" && fut5m.length
        ? fut5m
        : spot5m;
    const activeInstrument =
      !useHistory && futLiveSeries
        ? futLiveSeries.instrument
        : assetClass === "FUTURES" && fut5m.length
        ? nearFutResolved.instrument
        : `${underlying}-SPOT`;

    if (!sourceSeries.length) {
      const emptyReasons: string[] = ["NO_MARKET_DATA"];
      if (nearFutResolved.expired) {
        emptyReasons.push("EXPIRY_CONTRACT_EXPIRED");
      } else if (nearFutResolved.expiry_status === "MISSING_EXPIRY") {
        emptyReasons.push("MISSING_EXPIRY");
      }
      const emptyExpiryDayGammaWarning =
        nearFutResolved.dte === 0
          ? "EXPIRY_DAY_0DTE: DTE 0 expiry-day gamma & basis pin risk active; elevated intraday whipsaw probability."
          : null;
      const emptyOpenSameUnderlying = this.activeSignals.filter(
        (s) =>
          (s.state === "ACTIVE" || s.state === "TARGET_1_HIT" || s.state === "TARGET_2_HIT") &&
          (s.underlying === underlying ||
            (underlying === "BANKNIFTY" &&
              ["HDFCBANK-EQ", "ICICIBANK-EQ", "SBIN-EQ", "KOTAKBANK-EQ", "AXISBANK-EQ"].includes(String(s.instrument))))
      );
      const emptyCorrelatedExposureWarnings = emptyOpenSameUnderlying.length
        ? [
            `Correlated exposure warning: ${emptyOpenSameUnderlying.length} active signal(s) already tracked on ${underlying}/constituents (${emptyOpenSameUnderlying.map((s) => `${s.instrument}:${s.direction}`).join(", ")}).`,
          ]
        : [];
      return {
        generated_at: new Date().toISOString(),
        underlying,
        verdict: "UNAVAILABLE",
        verdict_label: "AWAITING DATA",
        execution_mode: "AWAITING_DATA",
        instrument: null,
        selected_asset: assetClass,
        selected_instrument: null,
        spot_instrument: `${underlying}-SPOT`,
        futures_instrument: nearFutResolved.instrument,
        futures_expiry: nearFutResolved.expiry,
        futures_contract_status: nearFutResolved.expired ? "EXPIRED" : "UNAVAILABLE",
        source_label: `No live ${underlying} Futures ticks or Spot candles loaded`,
        confidence_score: 0,
        confirmed_pillars: 0,
        total_pillars: 6,
        consensus: { bullish: 0, bearish: 0, neutral: 0, unavailable: 6 },
        htf_trend: htfTrend,
        entry_timeframe: "5m / 3m",
        multi_timeframe: mtfRows,
        trade_plan: {
          direction: null,
          entry: null,
          stop_loss: null,
          target_1: null,
          target_2: null,
          target_3: null,
          risk_points: null,
          reward_ratio: null,
          atr_buffer: null,
          quantity_status: "UNAVAILABLE",
          lots: null,
        },
        pillars: [
          { id: "P1", name: "15m Liquidity Sweep & CHoCH", timeframe: "15m", bias: "UNAVAILABLE", status: "UNAVAILABLE", summary: "Connect Angel One or sync history to evaluate liquidity & structure." },
          { id: "P2", name: "5m Directional Displacement", timeframe: "5m", bias: "UNAVAILABLE", status: "UNAVAILABLE", summary: "Awaiting completed 5-minute OHLC bars." },
          { id: "P3", name: "3m Zone Retest (FVG / OB)", timeframe: "3m", bias: "UNAVAILABLE", status: "UNAVAILABLE", summary: "Awaiting 3m/5m FVG & OB detection." },
          { id: "P4", name: "HTF Trend & Auction Profile", timeframe: "30m–1W", bias: "UNAVAILABLE", status: "UNAVAILABLE", summary: "Awaiting 30m/1h/1D/1W confirmation & POC/VAH/VAL." },
          { id: "P5", name: "Futures OI, Depth & Options PCR", timeframe: "Tick", bias: "UNAVAILABLE", status: "UNAVAILABLE", summary: "Requires live Futures & Options chain stream." },
          { id: "P6", name: "Session, Freshness & R:R (1:2–1:3)", timeframe: "Live", bias: "NEUTRAL", status: mState === "OPEN" ? "PENDING" : "BLOCKED", summary: `Exchange state: ${mState.replace(/_/g, " ")}.` },
        ],
        rationale: `Connect Angel One or click Sync History to load multi-timeframe ${underlying} candles.`,
        signal_eligibility: "NOT_ELIGIBLE",
        eligibility_reasons: emptyReasons,
        expiry_day_gamma_warning: emptyExpiryDayGammaWarning,
        correlated_exposure_warnings: emptyCorrelatedExposureWarnings,
        telegram_eligible: false,
      };
    }

    const lastBar = sourceSeries[sourceSeries.length - 1];
    const lastPrice = lastBar.close;

    // P1: 15m Sweep + CHoCH (Reversal) OR 15m BOS/CHoCH aligned with HTF (Trend Continuation)
    const p1Source = analytics15m.candles.length >= 10 ? analytics15m : analytics5m;
    const lastP1Bar = p1Source.candles[p1Source.candles.length - 1];
    const lastP1Ms = lastP1Bar ? Date.parse(lastP1Bar.timestamp) : Date.now();
    const recentSweep = p1Source.structure.sweeps[p1Source.structure.sweeps.length - 1] as Record<string, unknown> | undefined;
    const recentBreak = p1Source.structure.breaks[p1Source.structure.breaks.length - 1] as Record<string, unknown> | undefined;

    const sweepAgeMs = recentSweep?.time && Number.isFinite(lastP1Ms) ? lastP1Ms - Date.parse(String(recentSweep.time)) : Infinity;
    const breakAgeMs = recentBreak?.time && Number.isFinite(lastP1Ms) ? lastP1Ms - Date.parse(String(recentBreak.time)) : Infinity;
    const isFreshSweep = sweepAgeMs >= 0 && sweepAgeMs <= 4 * 3600_000;
    const isFreshBreak = breakAgeMs >= 0 && breakAgeMs <= 4 * 3600_000;

    const breakEventStr = String(recentBreak?.event || "");
    const breakBias: "BULLISH" | "BEARISH" | null =
      breakEventStr === "BULLISH_CHOCH" || breakEventStr === "BULLISH_BOS"
        ? "BULLISH"
        : breakEventStr === "BEARISH_CHOCH" || breakEventStr === "BEARISH_BOS"
        ? "BEARISH"
        : null;
    const sweepBias: "BULLISH" | "BEARISH" | null =
      isFreshSweep && (recentSweep?.direction === "BULLISH" || recentSweep?.direction === "BEARISH")
        ? (recentSweep.direction as "BULLISH" | "BEARISH")
        : null;

    let p1Bias: DecisionPillar["bias"] = "NEUTRAL";
    let p1Status: DecisionPillar["status"] = "PENDING";
    let p1Summary = "No recent 15m liquidity sweep or trend break detected.";
    if (breakBias && sweepBias && breakBias === sweepBias && isFreshBreak) {
      p1Bias = breakBias;
      p1Status = "CONFIRMED";
      p1Summary = `${sweepBias === "BULLISH" ? "SSL sweep" : "BSL sweep"} + ${breakEventStr.replace(/_/g, " ")} near ${round2(Number(recentBreak?.reference || lastPrice))}`;
    } else if (breakBias && isFreshBreak && (htfTrend === breakBias || htfTrend === "NEUTRAL")) {
      p1Bias = breakBias;
      p1Status = "CONFIRMED";
      p1Summary = `${breakEventStr.replace(/_/g, " ")} on ${p1Source.timeframe} aligned with ${htfTrend} HTF (Continuation) near ${round2(Number(recentBreak?.reference || lastPrice))}`;
    } else if (breakBias) {
      p1Bias = breakBias;
      p1Status = "PENDING";
      p1Summary = `${breakEventStr.replace(/_/g, " ")} observed on ${p1Source.timeframe}; awaiting sweep/HTF alignment.`;
    } else if (sweepBias) {
      p1Bias = sweepBias;
      p1Status = "PENDING";
      p1Summary = `${String(recentSweep?.event).replace(/_/g, " ")} observed on ${p1Source.timeframe}; awaiting CHoCH/BOS confirmation.`;
    }

    // P2: 5m Directional Displacement (single-bar >1.45x ATR OR 2-bar consecutive impulse >1.8x ATR)
    const bars5 = analytics5m.candles;
    const avgRange5 = analytics5m.volatility.atr || 0;
    let p2Bias: DecisionPillar["bias"] = "NEUTRAL";
    let p2Status: DecisionPillar["status"] = "PENDING";
    let p2Summary = "No 5m displacement expansion (>1.45x ATR) in recent bars.";
    const recentTail5 = [...bars5].reverse().slice(0, 8);
    const dispBar = recentTail5.find((b) => avgRange5 > 0 && ((b.high ?? b.close) - (b.low ?? b.close)) > avgRange5 * 1.45);
    let twoBarBias: "BULLISH" | "BEARISH" | null = null;
    let twoBarMove = 0;
    if (!dispBar && avgRange5 > 0 && bars5.length >= 2) {
      for (let i = bars5.length - 1; i >= Math.max(1, bars5.length - 6); i--) {
        const b1 = bars5[i - 1];
        const b2 = bars5[i];
        const move = (b2.close ?? 0) - (b1.open ?? b1.close ?? 0);
        if (Math.abs(move) >= avgRange5 * 1.8 && Math.sign((b2.close ?? 0) - (b2.open ?? b2.close ?? 0)) === Math.sign(move)) {
          twoBarBias = move >= 0 ? "BULLISH" : "BEARISH";
          twoBarMove = round2(Math.abs(move));
          break;
        }
      }
    }
    if (dispBar) {
      const r = round2((dispBar.high ?? dispBar.close) - (dispBar.low ?? dispBar.close));
      p2Bias = dispBar.close >= (dispBar.open ?? dispBar.close) ? "BULLISH" : "BEARISH";
      p2Status = "CONFIRMED";
      p2Summary = `${p2Bias === "BULLISH" ? "Bullish" : "Bearish"} 5m expansion (${r} pts vs ${avgRange5} avg).`;
    } else if (twoBarBias) {
      p2Bias = twoBarBias;
      p2Status = "CONFIRMED";
      p2Summary = `${twoBarBias === "BULLISH" ? "Bullish" : "Bearish"} 2-bar 5m impulse (${twoBarMove} pts vs ${avgRange5} ATR).`;
    }

    // P3: 3m / 5m Zone Retest (FVG / OB)
    const zoneSource = analytics3m.structure.zones.length ? analytics3m.structure.zones : analytics5m.structure.zones;
    const openZones = (zoneSource as Array<Record<string, unknown>>).filter((z) => z.status !== "INVALIDATED");
    const bullZone = [...openZones].reverse().find((z) => z.zone_type === "BULLISH_FVG" || z.zone_type === "BULLISH_OB");
    const bearZone = [...openZones].reverse().find((z) => z.zone_type === "BEARISH_FVG" || z.zone_type === "BEARISH_OB");
    let p3Bias: DecisionPillar["bias"] = "NEUTRAL";
    let p3Status: DecisionPillar["status"] = "PENDING";
    let p3Summary = "Price is not actively retesting an open 3m/5m FVG/OB zone.";
    let activeZoneLabel: string | null = null;
    if (bullZone && lastPrice >= Number(bullZone.lower) * 0.998 && lastPrice <= Number(bullZone.upper) * 1.003) {
      p3Bias = "BULLISH";
      p3Status = "CONFIRMED";
      activeZoneLabel = `${String(bullZone.zone_type).replace(/_/g, " ")} ${bullZone.lower}–${bullZone.upper}`;
      p3Summary = `Testing ${activeZoneLabel}`;
    } else if (bearZone && lastPrice <= Number(bearZone.upper) * 1.002 && lastPrice >= Number(bearZone.lower) * 0.997) {
      p3Bias = "BEARISH";
      p3Status = "CONFIRMED";
      activeZoneLabel = `${String(bearZone.zone_type).replace(/_/g, " ")} ${bearZone.lower}–${bearZone.upper}`;
      p3Summary = `Testing ${activeZoneLabel}`;
    } else if (bullZone || bearZone) {
      const z = bullZone && (!bearZone || Date.parse(String(bullZone.time)) >= Date.parse(String(bearZone.time))) ? bullZone : bearZone!;
      p3Bias = String(z.zone_type).startsWith("BULLISH") ? "BULLISH" : "BEARISH";
      p3Summary = `Nearest zone: ${String(z.zone_type).replace(/_/g, " ")} (${z.lower}–${z.upper}).`;
    }

    // P4: Higher Timeframe Trend (30m/1h/1D/1W) + Auction Profile (POC / VAH / VAL)
    const vp = analytics5m.futures_flow.volume_profile;
    const p4Bias: DecisionPillar["bias"] = htfTrend;
    const p4Status: DecisionPillar["status"] = htfTrend === "BULLISH" || htfTrend === "BEARISH" ? "CONFIRMED" : "PENDING";
    const p4Summary =
      `HTF (${htfBull}↑ / ${htfBear}↓) ${htfTrend} · ` +
      (vp.poc ? `POC ${vp.poc} (VAL ${vp.val} – VAH ${vp.vah})` : `Range ${analytics5m.structure.premium_discount} (${analytics5m.structure.position_pct}%)`);

    // P5: Futures OI, Depth & Options PCR
    let p5Bias: DecisionPillar["bias"] = "UNAVAILABLE";
    let p5Status: DecisionPillar["status"] = "UNAVAILABLE";
    let p5Summary = "Awaiting live Futures OI, Depth & Options chain.";
    const imb = analytics5m.futures_flow.depth_imbalance;
    const pcr = analytics5m.options.oi_pcr;
    const oiRegime = analytics5m.futures_flow.oi_regime;
    if (!useHistory && (imb !== null || analytics5m.futures_flow.oi !== null || pcr !== null)) {
      const bullSig = (imb !== null && imb > 0.12) || oiRegime === "LONG_BUILDUP" || (pcr !== null && pcr >= 1.15);
      const bearSig = (imb !== null && imb < -0.12) || oiRegime === "SHORT_BUILDUP" || (pcr !== null && pcr <= 0.85);
      p5Bias = bullSig && !bearSig ? "BULLISH" : bearSig && !bullSig ? "BEARISH" : "NEUTRAL";
      p5Status = bullSig || bearSig ? "CONFIRMED" : "PENDING";
      p5Summary = `${oiRegime.replace(/_/g, " ")}${imb !== null ? ` · Depth ${imb}` : ""}${pcr !== null ? ` · PCR ${pcr}` : ""}`;
    }

    // Candidate direction: smaller TF (15m/5m) setup must align with HTF Trend
    const instTick = this.resolveTickSizeForInstrument(activeInstrument, assetClass);
    const atrBuffer = avgRange5 && avgRange5 > 0 ? roundToTick(avgRange5 * 0.5, instTick) : roundToTick(lastPrice * 0.001, instTick);
    const dealHigh = analytics5m.structure.deal_high || lastPrice + atrBuffer * 6;
    const dealLow = analytics5m.structure.deal_low || lastPrice - atrBuffer * 6;

    const ltfBullVotes = [p1Bias, p2Bias, p3Bias].filter((b) => b === "BULLISH").length;
    const ltfBearVotes = [p1Bias, p2Bias, p3Bias].filter((b) => b === "BEARISH").length;

    let direction: "BULLISH" | "BEARISH" | null = null;
    if (p1Status === "CONFIRMED" && p1Bias === "BULLISH" && (ltfBullVotes >= 2 || p5Bias === "BULLISH") && (htfTrend === "BULLISH" || htfTrend === "NEUTRAL" || htfTrend === "UNAVAILABLE")) {
      direction = "BULLISH";
    } else if (p1Status === "CONFIRMED" && p1Bias === "BEARISH" && (ltfBearVotes >= 2 || p5Bias === "BEARISH") && (htfTrend === "BEARISH" || htfTrend === "NEUTRAL" || htfTrend === "UNAVAILABLE")) {
      direction = "BEARISH";
    } else if (ltfBullVotes >= 2 && ltfBearVotes === 0 && htfTrend === "BULLISH") {
      direction = "BULLISH";
    } else if (ltfBearVotes >= 2 && ltfBullVotes === 0 && htfTrend === "BEARISH") {
      direction = "BEARISH";
    }

    let entry: number | null = null;
    let stopLoss: number | null = null;
    let t1: number | null = null;
    let t2: number | null = null;
    let t3: number | null = null;
    let riskPoints: number | null = null;
    let rewardRatio: number | null = null;
    let rrValid = false;

    // Intraday bounded Entry / SL / Targets (anchored to last 12 5m bars + ATR cap; R:R 1:1.5 / 1:2.0 / 1:2.5)
    const intradayWindow = bars5.slice(-12);
    const intradayAtr =
      analytics5m.volatility.atr_5 ??
      (avgRange5 > 0 ? avgRange5 : null) ??
      Math.max(20, round2(lastPrice * 0.0012));
    const minIntradayRisk =
      underlying === "BANKNIFTY"
        ? Math.max(25, roundToTick(intradayAtr * 0.7, instTick))
        : Math.max(12, roundToTick(intradayAtr * 0.7, instTick));
    const maxIntradayRisk =
      underlying === "BANKNIFTY"
        ? Math.min(180, Math.max(70, roundToTick(intradayAtr * 2.2, instTick)))
        : Math.min(75, Math.max(30, roundToTick(intradayAtr * 2.2, instTick)));

    if (direction === "BULLISH") {
      entry = round2(lastPrice);
      const recentIntradayLow = intradayWindow.length
        ? Math.min(...intradayWindow.map((b) => b.low ?? b.close))
        : (lastBar.low ?? lastPrice - atrBuffer * 2);
      const candidateSl = round2(roundToTick(Math.min(recentIntradayLow, lastPrice - atrBuffer) - atrBuffer * 0.35, instTick));
      const rawRisk = round2(entry - candidateSl);
      riskPoints = round2(
        Math.min(maxIntradayRisk, Math.max(minIntradayRisk, Number.isFinite(rawRisk) && rawRisk > 0 ? rawRisk : minIntradayRisk))
      );
      stopLoss = round2(roundToTick(entry - riskPoints, instTick));
      if (riskPoints > 0) {
        t1 = round2(roundToTick(entry + riskPoints * 1.5, instTick));
        t2 = round2(roundToTick(entry + riskPoints * 2.0, instTick));
        t3 = round2(roundToTick(entry + riskPoints * 2.5, instTick));
        rewardRatio = round2((t1 - entry) / riskPoints);
        rrValid = rewardRatio >= 1.5;
      }
    } else if (direction === "BEARISH") {
      entry = round2(lastPrice);
      const recentIntradayHigh = intradayWindow.length
        ? Math.max(...intradayWindow.map((b) => b.high ?? b.close))
        : (lastBar.high ?? lastPrice + atrBuffer * 2);
      const candidateSl = round2(roundToTick(Math.max(recentIntradayHigh, lastPrice + atrBuffer) + atrBuffer * 0.35, instTick));
      const rawRisk = round2(candidateSl - entry);
      riskPoints = round2(
        Math.min(maxIntradayRisk, Math.max(minIntradayRisk, Number.isFinite(rawRisk) && rawRisk > 0 ? rawRisk : minIntradayRisk))
      );
      stopLoss = round2(roundToTick(entry + riskPoints, instTick));
      if (riskPoints > 0) {
        t1 = round2(roundToTick(entry - riskPoints * 1.5, instTick));
        t2 = round2(roundToTick(entry - riskPoints * 2.0, instTick));
        t3 = round2(roundToTick(entry - riskPoints * 2.5, instTick));
        rewardRatio = round2((entry - t1) / riskPoints);
        rrValid = rewardRatio >= 1.5;
      }
    }

    const futMeta = nearFutResolved.meta;
    const futLotSize = futMeta?.lot_size != null && futMeta.lot_size > 0 ? futMeta.lot_size : null;
    const sizing =
      entry && stopLoss
        ? calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "FUTURES",
            entry,
            stopLoss,
            lotSize: futLotSize,
            instrumentMetadataAvailable: Boolean(futMeta && futLotSize != null),
          })
        : calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "FUTURES",
            entry: NaN,
            stopLoss: NaN,
            lotSize: futLotSize,
            instrumentMetadataAvailable: Boolean(futMeta && futLotSize != null),
          });

    const p6Status: DecisionPillar["status"] =
      mState === "OPEN" && hasFreshLive && rrValid
        ? "CONFIRMED"
        : mState !== "OPEN"
        ? "BLOCKED"
        : "PENDING";
    const p6Bias: DecisionPillar["bias"] = direction || "NEUTRAL";
    const p6Summary =
      mState !== "OPEN"
        ? `Market ${mState.replace(/_/g, " ")}; research mode active.`
        : !hasFreshLive
        ? "Awaiting fresh live stream ticks."
        : rrValid
        ? `Live stream fresh · Intraday R:R 1:${rewardRatio} (T2 1:2.0, T3 1:2.5)`
        : "R:R gate requires >= 1:1.5 intraday target.";

    const pillars: DecisionPillar[] = [
      { id: "P1", name: "15m Liquidity Sweep & CHoCH", timeframe: p1Source.timeframe, bias: p1Bias, status: p1Status, summary: p1Summary },
      { id: "P2", name: "5m Directional Displacement", timeframe: "5m", bias: p2Bias, status: p2Status, summary: p2Summary },
      { id: "P3", name: "3m Zone Retest (FVG / OB)", timeframe: "3m / 5m", bias: p3Bias, status: p3Status, summary: p3Summary },
      { id: "P4", name: "HTF Trend & Auction Profile", timeframe: "30m–1W", bias: p4Bias, status: p4Status, summary: p4Summary },
      { id: "P5", name: "Futures OI, Depth & Options PCR", timeframe: "Tick", bias: p5Bias, status: p5Status, summary: p5Summary },
      { id: "P6", name: "Session, Freshness & R:R (1:1.5–1:2.5)", timeframe: "Live", bias: p6Bias, status: p6Status, summary: p6Summary },
    ];

    const confirmedCount = pillars.filter((p) => p.status === "CONFIRMED").length;
    const consensus = {
      bullish: pillars.filter((p) => p.bias === "BULLISH").length,
      bearish: pillars.filter((p) => p.bias === "BEARISH").length,
      neutral: pillars.filter((p) => p.bias === "NEUTRAL").length,
      unavailable: pillars.filter((p) => p.bias === "UNAVAILABLE").length,
    };

    const htfCompatible = htfTrend === "UNAVAILABLE" || htfTrend === "NEUTRAL" || htfTrend === direction;
    const executionConfirmation =
      (p2Status === "CONFIRMED" && p2Bias === direction) ||
      (p3Status === "CONFIRMED" && p3Bias === direction && (p5Bias === direction || p2Bias === direction));
    const coreSmcAligned =
      direction !== null &&
      p1Status === "CONFIRMED" &&
      p1Bias === direction &&
      executionConfirmation &&
      htfCompatible &&
      rrValid;

    // E27-E34 Scenario Intelligence Integration into Decision & Setup Validation
    const nowIsoDecision = bars5.length ? bars5[bars5.length - 1].timestamp : new Date().toISOString();
    const nowMsDecision = Date.parse(nowIsoDecision);
    const dbAttribs = db
      .loadOutcomeAttributions(600)
      .filter((a) => {
        if (String(a.regime_tag || "").startsWith("SYNTHETIC_BENCHMARK")) return false;
        const rMs = Date.parse(a.resolved_at);
        return Number.isFinite(rMs) && (!Number.isFinite(nowMsDecision) || rMs <= nowMsDecision);
      });
    const calMap = new Map(
      computeProbabilityCalibrations(dbAttribs, 10, { includeSynthetic: false }).map((c) => [c.scenario_id, c])
    );
    const cvdSeries = analytics5m.futures_flow.vwap_series;
    const cvdSlope =
      cvdSeries.length >= 2
        ? cvdSeries[cvdSeries.length - 1].cvd - cvdSeries[Math.max(0, cvdSeries.length - 6)].cvd
        : 0;
    const scenEval = matchScenariosAndCompete({
      underlying,
      timeframe: "5m",
      nowIso: nowIsoDecision,
      htfTrend,
      quality: evaluateQualityGate({
        rows: this.rawEvents.slice(-200),
        lastQuoteIso: liveData.live_as_of ?? liveData.source_as_of ?? (bars5.length ? bars5[bars5.length - 1].timestamp : null),
        lastDepthIso: this.depthEvents[this.depthEvents.length - 1]?.timestamp || null,
        hasGreeks: Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0,
        instrumentMap: this.instrumentMap,
        maxSkewSeconds: cfg.max_timestamp_skew_seconds,
      }),
      sweeps: analytics5m.structure.sweeps as Array<{ time: string; event: string; direction: string; level: number }>,
      breaks: analytics5m.structure.breaks as Array<{ time: string; event: string; reference: number; price: number }>,
      zones: analytics5m.structure.zones as Array<{ time: string; zone_type: string; lower: number; upper: number; status: string }>,
      displacements: analytics5m.structure.displacement_series,
      lastPrice,
      hasDepth: analytics5m.futures_flow.depth !== null,
      hasGreeks: Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0,
      oiPcr: analytics5m.options.oi_pcr,
      volPcr: analytics5m.options.vol_pcr,
      cvdSlope,
      priceChangeWindow: bars5.length >= 6 ? round2(bars5[bars5.length - 1].close - bars5[bars5.length - 6].close) : 0,
      rangePosPct: analytics5m.structure.position_pct,
      attributions: dbAttribs,
      includeSynthetic: false,
      protectedHigh: analytics5m.structure.latest_protected_high?.price ?? null,
      protectedLow: analytics5m.structure.latest_protected_low?.price ?? null,
      vah: analytics5m.futures_flow.volume_profile.vah,
      val: analytics5m.futures_flow.volume_profile.val,
      ibHigh: analytics5m.structure.auction_context.initial_balance.ib_high,
      ibLow: analytics5m.structure.auction_context.initial_balance.ib_low,
      volRegimeState: analytics5m.volatility.volatility_regime_state,
      oiRegime: analytics5m.futures_flow.oi_regime,
      oiDelta: analytics5m.futures_flow.oi_delta,
      basisPct: analytics5m.basis_pct,
      basisSkewExceeded: analytics5m.basis_context.skew_exceeded,
      depthImbalance: analytics5m.futures_flow.depth_imbalance,
      tradeSideMethod: analytics5m.futures_flow.trade_side_method,
    });

    const activeConfirmedScenarios = scenEval.candidates
      .filter((c) => c.lifecycle_state === "CONFIRMED-AS-RESEARCH" || c.lifecycle_state === "OBSERVED" || c.lifecycle_state === "CANDIDATE")
      .map((c) => {
        const cal = calMap.get(c.scenario_id);
        const sampleSize = cal?.sample_size ?? 0;
        const probStatus: "CALIBRATED" | "UNKNOWN" =
          sampleSize >= 10 && cal?.probability_status === "CALIBRATED" ? "CALIBRATED" : "UNKNOWN";
        return {
          scenario_id: c.scenario_id,
          name: c.name,
          direction: c.direction,
          lifecycle_state: c.lifecycle_state,
          evidence_completeness: c.evidence_completeness,
          probability_status: probStatus,
          calibrated_probability:
            probStatus === "CALIBRATED" ? (cal?.calibrated_probability ?? cal?.empirical_frequency ?? null) : null,
          sample_size: sampleSize,
          wilson_ci_95: probStatus === "CALIBRATED" ? (cal?.uncertainty_interval_95 ?? null) : null,
        };
      });

    const alignedScenarios = direction
      ? activeConfirmedScenarios.filter((s) => s.direction === direction)
      : activeConfirmedScenarios.slice(0, 4);
    const conflictingScenarios = direction
      ? activeConfirmedScenarios
          .filter((s) => s.direction !== "NEUTRAL" && s.direction !== "CONFLICT" && s.direction !== direction && s.lifecycle_state === "CONFIRMED-AS-RESEARCH")
          .map((s) => ({
            scenario_id: s.scenario_id,
            name: s.name,
            direction: s.direction,
            lifecycle_state: s.lifecycle_state,
            calibrated_probability: s.calibrated_probability,
            sample_size: s.sample_size,
          }))
      : [];

    const blockingConflicts = conflictingScenarios.filter(
      (c) => c.calibrated_probability == null || c.calibrated_probability >= 40
    );
    const topCalibratedMatch = alignedScenarios.find(
      (s) => s.lifecycle_state === "CONFIRMED-AS-RESEARCH" && s.probability_status === "CALIBRATED" && (s.calibrated_probability ?? 0) >= 50
    );

    let gateAdjustment: NonNullable<CompiledDecision["scenario_context"]>["gate_adjustment"] = "NEUTRAL";
    const scenarioBlocked = false; // Phase 5: No global conflict lock permitted for ordinary analytical disagreement
    let scenarioNote = `${activeConfirmedScenarios.length} active research scenario(s) evaluated`;
    if (blockingConflicts.length > 0 || conflictingScenarios.length > 0) {
      gateAdjustment = "CONFLICT_WARNING";
      const topC = blockingConflicts[0] || conflictingScenarios[0];
      scenarioNote = `Warning: competing ${topC.direction} scenario ${topC.scenario_id} (${topC.calibrated_probability ?? "UNKNOWN"}%) coexists without global lock.`;
    } else if (topCalibratedMatch) {
      gateAdjustment = "BOOSTED";
      const ci = topCalibratedMatch.wilson_ci_95;
      scenarioNote = `Confirmed ${topCalibratedMatch.scenario_id} (${topCalibratedMatch.calibrated_probability}% calibrated hit, n=${topCalibratedMatch.sample_size}${ci ? `, CI ${ci[0]}–${ci[1]}%` : ""})`;
    } else if (alignedScenarios.length > 0) {
      scenarioNote = `Matched ${alignedScenarios[0].scenario_id} (sample_size=${alignedScenarios[0].sample_size}, prob=${alignedScenarios[0].probability_status})`;
    }

    let verdict: CompiledDecision["verdict"] = "WAIT";
    let verdictLabel = "WAIT / NO CONFIRMED SETUP";
    if (coreSmcAligned && !scenarioBlocked && direction === "BULLISH") {
      verdict = "BUY";
      verdictLabel = activeMode === "LIVE_FUTURES_CONFIRMED" ? `BUY ${underlying} (LIVE)` : `BUY BIAS (${underlying})`;
    } else if (coreSmcAligned && !scenarioBlocked && direction === "BEARISH") {
      verdict = "SELL";
      verdictLabel = activeMode === "LIVE_FUTURES_CONFIRMED" ? `SELL ${underlying} (LIVE)` : `SELL BIAS (${underlying})`;
    }

    const baseConf = Math.round((confirmedCount / 6) * 100);
    const confidenceScore =
      gateAdjustment === "BOOSTED"
        ? Math.min(100, baseConf + 10)
        : gateAdjustment === "CONFLICT_WARNING"
        ? Math.max(0, baseConf - 10)
        : baseConf;

    const rationale =
      verdict === "BUY"
        ? `${underlying} Bullish MTF SMC aligned (HTF ${htfTrend}): ${p1Summary}. ${p2Summary}${activeZoneLabel ? ` Zone: ${activeZoneLabel}.` : ""} Scenario: ${scenarioNote}.`
        : verdict === "SELL"
        ? `${underlying} Bearish MTF SMC aligned (HTF ${htfTrend}): ${p1Summary}. ${p2Summary}${activeZoneLabel ? ` Zone: ${activeZoneLabel}.` : ""} Scenario: ${scenarioNote}.`
        : `${underlying}: ${confirmedCount}/6 pillars confirmed (HTF Trend: ${htfTrend}). ${scenarioNote}. Requires 15m Sweep+CHoCH, 5m Displacement, HTF agreement & R:R >= 1:1.5.`;

    const adaptiveDecision = runAdaptiveDecisionEngine({
      underlying,
      instrument: activeInstrument,
      assetClass,
      timeframe: "5m",
      bars: bars5,
      ltfBars: analytics3m.candles,
      ltfTimeframe: "3m",
      mtfRows,
      dataContract: analytics5m.data_contract,
      marketState: mState,
      configVersion: cfg.version,
      swingLookback: cfg.swing_lookback,
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
      vwap: analytics5m.futures_flow.vwap,
      poc: analytics5m.futures_flow.volume_profile.poc,
      vah: analytics5m.futures_flow.volume_profile.vah,
      val: analytics5m.futures_flow.volume_profile.val,
      ibHigh: analytics5m.structure.auction_context.initial_balance.ib_high,
      ibLow: analytics5m.structure.auction_context.initial_balance.ib_low,
      orHigh: analytics5m.structure.opening_range.or_high,
      orLow: analytics5m.structure.opening_range.or_low,
      futOi: safeFiniteNumber(analytics5m.futures_flow.oi),
      oiDelta: analytics5m.futures_flow.oi_delta,
      oiRegime: analytics5m.futures_flow.oi_regime,
      oiPcr: analytics5m.options.oi_pcr,
      volPcr: analytics5m.options.vol_pcr,
      depthImbalance: analytics5m.futures_flow.depth_imbalance,
      hasDepth: analytics5m.futures_flow.depth !== null,
      depthAgeSec: analytics5m.freshness.depth_age_sec,
      hasGreeks: Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0,
      atmIv: analytics5m.volatility.atm_iv,
      indiaVix: analytics5m.india_vix,
      basis: analytics5m.basis,
      cvdSlope,
      quoteAgeSec: analytics5m.freshness.quote_age_sec,
      staleAfterSec: STALE_AFTER_SECONDS,
      streamConnected: this.streamStatus.state === "CONNECTED",
      modeTag: analytics5m.freshness.mode_tag as "LIVE" | "HISTORICAL" | "UNKNOWN",
      calibrations: calMap,
      slippagePoints: this.riskSettings.slippage_per_unit ?? 2,
      rrCandidate: rewardRatio,
      marketRegimeOverride: analytics5m.market_regime,
      depthSnapshots: this.depthEvents.slice(-20),
      lotSize: this.instrumentMap[activeInstrument]?.lot_size ?? (underlying === "BANKNIFTY" ? 15 : 75),
      capital: this.riskSettings.capital ?? 500000,
      riskPercent: this.riskSettings.risk_percent ?? 0.5,
      estimatedCostPerLot: this.riskSettings.estimated_cost_per_lot ?? 40,
      isContractExpired: assetClass === "FUTURES" ? nearFutResolved.expired : false,
    });
    this.persistDecisionArtifacts(underlying, adaptiveDecision);

    const legacyDirection = direction;
    const legacyVerdictBeforeReconcile = verdict;
    const legacyConfidenceScore = confidenceScore;
    const legacyRationale = rationale;

    const adaptiveReport: AdaptiveDecisionReport = adaptiveDecision;
    const adaptivePrimary = adaptiveReport.primary_signal;
    const adaptivePrimaryEval = adaptiveReport.ranked_scenarios.find(
      (s) => s.scenario_id === adaptivePrimary?.scenario_id
    );
    const adaptiveDir: "BULLISH" | "BEARISH" | null =
      adaptivePrimary && (adaptivePrimary.direction === "BULLISH" || adaptivePrimary.direction === "BEARISH")
        ? adaptivePrimary.direction
        : null;
    const conflictNotes: string[] = [];

    let reconciliationState: NonNullable<CompiledDecision["decision_reconciliation"]>["reconciliation_state"] = "BOTH_WAIT";
    const pipelineExtraReasons: string[] = [];

    // Canonical Adaptive Authority: only Adaptive Multi-Scenario Decision Engine governs primary verdict & direction.
    const adaptiveIsActionable =
      adaptiveReport.overall_status !== "BLOCKED" &&
      adaptiveReport.overall_status !== "CONFLICTED" &&
      adaptiveReport.overall_status !== "NO_VALID_SIGNAL" &&
      adaptiveReport.overall_status !== "WATCH" &&
      adaptivePrimary != null &&
      adaptiveDir != null &&
      (adaptivePrimary.status === "CONFIRMED_AS_RESEARCH" || adaptivePrimary.status === "CANDIDATE") &&
      (adaptivePrimaryEval?.policy_result ? adaptivePrimaryEval.policy_result.passed : true);

    let canonicalDirection: "BULLISH" | "BEARISH" | null = null;
    let canonicalVerdict: CompiledDecision["verdict"] = "WAIT";
    let canonicalVerdictLabel = "WAIT / NO CONFIRMED SCENARIO";

    if (adaptiveReport.overall_status === "BLOCKED") {
      reconciliationState = "ADAPTIVE_WAIT_OR_BLOCKED";
      canonicalVerdict = "WAIT";
      canonicalVerdictLabel = "WAIT / DATA INTEGRITY BLOCKED";
      pipelineExtraReasons.push("ADAPTIVE_ENGINE_DATA_BLOCKED");
      if (legacyVerdictBeforeReconcile === "BUY" || legacyVerdictBeforeReconcile === "SELL") {
        conflictNotes.push(
          `Adaptive engine BLOCKED (${adaptiveReport.explanation}); legacy ${legacyVerdictBeforeReconcile} isolated and suppressed.`
        );
      }
    } else if (adaptiveReport.overall_status === "CONFLICTED") {
      reconciliationState = "CONFLICTING_DIRECTION";
      canonicalVerdict = "WAIT";
      canonicalVerdictLabel = "WAIT / CONFLICTING SCENARIOS";
      pipelineExtraReasons.push("ADAPTIVE_COMPETING_SCENARIOS_CONFLICT");
      conflictNotes.push(adaptiveReport.explanation);
    } else if (adaptiveIsActionable && adaptiveDir) {
      canonicalDirection = adaptiveDir;
      canonicalVerdict = adaptiveDir === "BULLISH" ? "BUY" : "SELL";
      canonicalVerdictLabel =
        activeMode === "LIVE_FUTURES_CONFIRMED"
          ? `${canonicalVerdict} ${underlying} (LIVE)`
          : `${canonicalVerdict} BIAS (${underlying})`;
      if (legacyDirection !== null && legacyDirection !== adaptiveDir) {
        reconciliationState = "CONFLICTING_DIRECTION";
        conflictNotes.push(
          `Canonical Adaptive ${adaptivePrimary!.scenario_id} (${adaptiveDir}) overrides conflicting legacy 6-pillar (${legacyDirection}).`
        );
      } else if (legacyDirection === null) {
        reconciliationState = "LEGACY_WAIT_ADAPTIVE_ACTIVE";
        conflictNotes.push(
          `Adaptive ${adaptivePrimary!.scenario_id} (${adaptivePrimary!.scenario_name}, ${adaptiveDir}) active while legacy 6-pillar was ${confirmedCount}/6.`
        );
      } else {
        reconciliationState = "ALIGNED";
      }
    } else {
      canonicalVerdict = "WAIT";
      canonicalVerdictLabel =
        adaptiveReport.overall_status === "WATCH"
          ? "WAIT / WATCHING SCENARIO DEVELOP"
          : "WAIT / NO CONFIRMED SCENARIO";
      if (legacyVerdictBeforeReconcile === "BUY" || legacyVerdictBeforeReconcile === "SELL") {
        reconciliationState = "ADAPTIVE_WAIT_OR_BLOCKED";
        conflictNotes.push(
          `Legacy 6-pillar (${legacyVerdictBeforeReconcile}) suppressed because canonical Adaptive overall_status=${adaptiveReport.overall_status}.`
        );
      }
    }

    // Build canonical trade plan aligned strictly with canonicalDirection (never mix opposite legacy trade plan)
    let canEntry: number | null = null;
    let canStopLoss: number | null = null;
    let canT1: number | null = null;
    let canT2: number | null = null;
    let canT3: number | null = null;
    let canRiskPoints: number | null = null;
    let canRewardRatio: number | null = null;

    if (canonicalDirection === "BULLISH") {
      canEntry = round2(lastPrice);
      const recentIntradayLow = intradayWindow.length
        ? Math.min(...intradayWindow.map((b) => b.low ?? b.close))
        : (lastBar.low ?? lastPrice - atrBuffer * 2);
      const candidateSl = round2(roundToTick(Math.min(recentIntradayLow, lastPrice - atrBuffer) - atrBuffer * 0.35, instTick));
      const rawRisk = round2(canEntry - candidateSl);
      canRiskPoints = round2(
        Math.min(maxIntradayRisk, Math.max(minIntradayRisk, Number.isFinite(rawRisk) && rawRisk > 0 ? rawRisk : minIntradayRisk))
      );
      canStopLoss = round2(roundToTick(canEntry - canRiskPoints, instTick));
      if (canRiskPoints > 0) {
        canT1 = round2(roundToTick(canEntry + canRiskPoints * 1.5, instTick));
        canT2 = round2(roundToTick(canEntry + canRiskPoints * 2.0, instTick));
        canT3 = round2(roundToTick(canEntry + canRiskPoints * 2.5, instTick));
        canRewardRatio = round2((canT1 - canEntry) / canRiskPoints);
      }
    } else if (canonicalDirection === "BEARISH") {
      canEntry = round2(lastPrice);
      const recentIntradayHigh = intradayWindow.length
        ? Math.max(...intradayWindow.map((b) => b.high ?? b.close))
        : (lastBar.high ?? lastPrice + atrBuffer * 2);
      const candidateSl = round2(roundToTick(Math.max(recentIntradayHigh, lastPrice + atrBuffer) + atrBuffer * 0.35, instTick));
      const rawRisk = round2(candidateSl - canEntry);
      canRiskPoints = round2(
        Math.min(maxIntradayRisk, Math.max(minIntradayRisk, Number.isFinite(rawRisk) && rawRisk > 0 ? rawRisk : minIntradayRisk))
      );
      canStopLoss = round2(roundToTick(canEntry + canRiskPoints, instTick));
      if (canRiskPoints > 0) {
        canT1 = round2(roundToTick(canEntry - canRiskPoints * 1.5, instTick));
        canT2 = round2(roundToTick(canEntry - canRiskPoints * 2.0, instTick));
        canT3 = round2(roundToTick(canEntry - canRiskPoints * 2.5, instTick));
        canRewardRatio = round2((canEntry - canT1) / canRiskPoints);
      }
    }

    const canSizing =
      canEntry && canStopLoss
        ? calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "FUTURES",
            entry: canEntry,
            stopLoss: canStopLoss,
            lotSize: futLotSize,
            instrumentMetadataAvailable: Boolean(futMeta && futLotSize != null),
          })
        : calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "FUTURES",
            entry: NaN,
            stopLoss: NaN,
            lotSize: futLotSize,
            instrumentMetadataAvailable: Boolean(futMeta && futLotSize != null),
          });

    const decisionReconciliation: NonNullable<CompiledDecision["decision_reconciliation"]> = {
      legacy_verdict: legacyVerdictBeforeReconcile,
      legacy_direction: legacyDirection,
      adaptive_status: adaptiveReport.overall_status,
      adaptive_primary_scenario: adaptivePrimary?.scenario_id ?? null,
      adaptive_primary_direction: adaptivePrimary?.direction ?? null,
      adaptive_threshold_profile_id:
        adaptivePrimary?.threshold_profile_id || adaptiveReport.threshold_profile.profile_id,
      reconciliation_state: reconciliationState,
      aligned: reconciliationState === "ALIGNED" || reconciliationState === "BOTH_WAIT",
      reconciled_verdict: canonicalVerdict,
      conflict_notes: conflictNotes,
    };

    const canonicalRationale =
      adaptiveIsActionable && adaptivePrimary
        ? `${underlying} ${adaptivePrimary.scenario_id} (${adaptivePrimary.scenario_name}, ${canonicalDirection}) [${adaptivePrimary.status}] under regime ${adaptiveReport.market_regime.primary_regime}: ${adaptivePrimary.explanation}${adaptivePrimaryEval?.policy_result ? ` Policy: ${adaptivePrimaryEval.policy_result.summary}.` : ""}`
        : `${underlying} WAIT (${adaptiveReport.overall_status}): ${adaptiveReport.explanation}`;

    const canonicalConfidence =
      adaptiveIsActionable && adaptivePrimary
        ? Math.min(100, Math.max(0, Math.round(adaptivePrimary.evidence_score)))
        : Math.min(55, Math.max(0, Math.round(adaptivePrimary?.evidence_score ?? 0)));

    const futFreshness: PerInstrumentFreshnessState =
      activeMode === "LIVE_FUTURES_CONFIRMED"
        ? "LIVE_FRESH"
        : liveData.is_stale && hasLiveFutures
        ? "LIVE_STALE"
        : hasHistory
        ? "HISTORICAL_RESEARCH"
        : "UNAVAILABLE";
    if (nearFutResolved.expired) {
      pipelineExtraReasons.push("EXPIRY_CONTRACT_EXPIRED");
    }
    const expiryDayGammaWarning =
      nearFutResolved.dte === 0
        ? "EXPIRY_DAY_0DTE: DTE 0 expiry-day gamma & basis pin risk active; elevated intraday whipsaw probability."
        : null;
    const openSameUnderlying = this.activeSignals.filter(
      (s) =>
        (s.state === "ACTIVE" || s.state === "TARGET_1_HIT" || s.state === "TARGET_2_HIT") &&
        (s.underlying === underlying ||
          (underlying === "BANKNIFTY" &&
            ["HDFCBANK-EQ", "ICICIBANK-EQ", "SBIN-EQ", "KOTAKBANK-EQ", "AXISBANK-EQ"].includes(String(s.instrument))))
    );
    const correlatedExposureWarnings = openSameUnderlying.length
      ? [
          `Correlated exposure warning: ${openSameUnderlying.length} active signal(s) already tracked on ${underlying}/constituents (${openSameUnderlying.map((s) => `${s.instrument}:${s.direction}`).join(", ")}).`,
        ]
      : [];
    const futEligibility = evaluateSignalEligibility({
      hasSetup: canonicalVerdict === "BUY" || canonicalVerdict === "SELL",
      direction: canonicalDirection,
      entry: canEntry,
      stopLoss: canStopLoss,
      target1: canT1,
      freshness: futFreshness,
      marketOpenOrStreamConfirmed: activeMode === "LIVE_FUTURES_CONFIRMED",
      instrumentMetadataValid: Boolean(
        futMeta && futLotSize != null && futLotSize > 0 && !nearFutResolved.expired
      ),
      sizing: canSizing,
      extraReasons: pipelineExtraReasons,
    });

    const compiledGeneratedAt = new Date().toISOString();
    const compiledOut: CompiledDecision = {
      generated_at: compiledGeneratedAt,
      underlying,
      verdict: canonicalVerdict,
      verdict_label: canonicalVerdictLabel,
      execution_mode: activeMode,
      instrument: activeInstrument,
      selected_asset: assetClass,
      selected_instrument: activeInstrument,
      spot_instrument: `${underlying}-SPOT`,
      futures_instrument: nearFutResolved.instrument,
      futures_expiry: nearFutResolved.expiry,
      futures_contract_status: nearFutResolved.expired
        ? "EXPIRED"
        : fut5m.length > 0 || hasLiveFutures
        ? "VALID"
        : "UNAVAILABLE",
      selection_reason: decisionSelectionReason,
      source_label: useHistory
        ? `Angel One Historical · ${underlying} ${assetClass === "FUTURES" ? "Futures" : "Spot"}`
        : `Angel One Live · ${underlying} Futures`,
      confidence_score: canonicalConfidence,
      confirmed_pillars: confirmedCount,
      total_pillars: 6,
      consensus,
      htf_trend: htfTrend,
      entry_timeframe: "5m / 3m",
      multi_timeframe: mtfRows,
      trade_plan: {
        direction: canonicalDirection,
        entry: canEntry,
        stop_loss: canStopLoss,
        target_1: canT1,
        target_2: canT2,
        target_3: canT3,
        risk_points: canRiskPoints,
        reward_ratio: canRewardRatio,
        atr_buffer: atrBuffer,
        quantity_status:
          canEntry && canStopLoss
            ? canSizing.status === "SIZED"
              ? `${canSizing.lots} lot(s)`
              : canSizing.status
            : "NO_ACTIVE_PLAN",
        lots: canEntry && canStopLoss ? canSizing.lots : null,
        lot_size: futLotSize ?? null,
        quantity:
          canEntry && canStopLoss && canSizing.lots != null && futLotSize != null
            ? canSizing.lots * futLotSize
            : null,
        gross_risk_amount: canEntry && canStopLoss ? canSizing.gross_risk_amount : null,
        estimated_cost_amount: canEntry && canStopLoss ? canSizing.estimated_cost_amount : null,
        estimated_net_risk_amount: canEntry && canStopLoss ? canSizing.estimated_net_risk_amount : null,
      },
      pillars,
      scenario_context: {
        source_version: `${CODE_VERSION}/${cfg.version}`,
        matched_count: scenEval.candidates.length,
        confirmed_scenarios: alignedScenarios.slice(0, 6),
        competing_conflicts: conflictingScenarios.slice(0, 4),
        gate_adjustment: gateAdjustment,
        summary: scenarioNote,
      },
      signal_eligibility: futEligibility.status,
      eligibility_reasons: futEligibility.reasons,
      expiry_day_gamma_warning: expiryDayGammaWarning,
      correlated_exposure_warnings: correlatedExposureWarnings,
      rationale: canonicalRationale,
      telegram_eligible:
        (canonicalVerdict === "BUY" || canonicalVerdict === "SELL") &&
        decisionReconciliation.reconciled_verdict === canonicalVerdict &&
        futEligibility.status === "PAPER_SIMULATION_ELIGIBLE" &&
        this.telegramConfigured(),
      adaptive_decision: adaptiveReport,
      decision_reconciliation: decisionReconciliation,
      legacy_decision: {
        verdict: legacyVerdictBeforeReconcile,
        direction: legacyDirection,
        confirmed_pillars: confirmedCount,
        confidence_score: legacyConfidenceScore,
        rationale: legacyRationale,
      },
      canonical_source: "ADAPTIVE_MULTI_SCENARIO_ENGINE",
      active_scenario: adaptivePrimary
        ? {
            scenario_id: adaptivePrimary.scenario_id,
            name: adaptivePrimary.scenario_name,
            direction: adaptivePrimary.direction,
            status: adaptivePrimary.status,
            evidence_score: adaptivePrimary.evidence_score,
            policy_summary: adaptivePrimaryEval?.policy_result?.summary ?? null,
          }
        : null,
      snapshot_meta: {
        snapshot_version: `${CODE_VERSION}@${cfg.version}#v${this.dataMutationVersion}`,
        snapshot_generated_at: compiledGeneratedAt,
        canonical_verdict: canonicalVerdict,
        canonical_direction: canonicalDirection,
        canonical_status: adaptiveReport.overall_status,
        canonical_scenario_id: adaptivePrimary?.scenario_id ?? null,
        last_bar_time: lastBar?.timestamp ?? null,
        mode_tag: useHistory ? "HISTORICAL" : "LIVE",
        freshness: futFreshness,
      },
    };
    this.noteEngineExecution("E20", true, {
      instrument_id: activeInstrument,
      asset_class: assetClass,
      timeframe: "5m",
      dependency_status: adaptiveReport.overall_status,
    });
    this.decisionCache.set(underlying, {
      key: decCacheKey,
      cachedAtMs: Date.now(),
      value: compiledOut,
    });
    return compiledOut;
  }

  getAdaptiveDecision(
    underlying: UnderlyingSymbol = "BANKNIFTY",
    tf: TimeframeKey = "5m",
    preferredAsset?: "SPOT" | "FUTURES"
  ): AdaptiveDecisionReport {
    const resolvedAsset: "SPOT" | "FUTURES" =
      preferredAsset ??
      (this.getBarsForTimeframe(underlying, "FUTURES", tf).length >= 6 ? "FUTURES" : "SPOT");
    const an = this.getIndexAnalytics(underlying, tf, resolvedAsset);
    const { holidays } = loadHolidays();
    const mState = marketState(new Date(), holidays);
    const cfg = loadConfig();
    const bars = this.getBarsForTimeframe(underlying, an.primary_asset, tf);
    const ltfTf: TimeframeKey = tf === "15m" ? "5m" : "3m";
    const ltfBars = this.getBarsForTimeframe(underlying, an.primary_asset, ltfTf);
    const mtfRows = this.evaluateMtfMatrix(underlying, an.primary_asset);
    const adaptNowIso = bars.length ? bars[bars.length - 1].timestamp : new Date().toISOString();
    const adaptNowMs = Date.parse(adaptNowIso);
    const dbAttribs = db
      .loadOutcomeAttributions(600)
      .filter((a) => {
        if (String(a.regime_tag || "").startsWith("SYNTHETIC_BENCHMARK")) return false;
        const inst = String(a.instrument || "");
        // Phase 11 Cohort isolation: INDEX calibration strictly excludes -EQ and MCX commodity cohorts
        if (inst.endsWith("-EQ") || inst.startsWith("MCX-")) return false;
        const rMs = Date.parse(a.resolved_at);
        return Number.isFinite(rMs) && (!Number.isFinite(adaptNowMs) || rMs <= adaptNowMs);
      });
    const calMap = new Map(
      computeProbabilityCalibrations(dbAttribs, 10, { includeSynthetic: false }).map((c) => [c.scenario_id, c])
    );
    const cvdSeries = an.futures_flow.vwap_series;
    const cvdSlope =
      cvdSeries.length >= 2
        ? cvdSeries[cvdSeries.length - 1].cvd - cvdSeries[Math.max(0, cvdSeries.length - 6)].cvd
        : 0;
    const hasGreeks =
      Array.isArray(this.greeksSnapshot?.contracts) &&
      (this.greeksSnapshot.contracts as unknown[]).length > 0;
    const adaptiveOut = runAdaptiveDecisionEngine({
      underlying,
      instrument: an.instrument,
      assetClass: an.primary_asset,
      timeframe: tf,
      bars,
      ltfBars,
      ltfTimeframe: ltfTf,
      mtfRows,
      dataContract: an.data_contract,
      marketState: mState,
      configVersion: cfg.version,
      swingLookback: cfg.swing_lookback,
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
      vwap: an.futures_flow.vwap,
      poc: an.futures_flow.volume_profile.poc,
      vah: an.futures_flow.volume_profile.vah,
      val: an.futures_flow.volume_profile.val,
      ibHigh: an.structure.auction_context.initial_balance.ib_high,
      ibLow: an.structure.auction_context.initial_balance.ib_low,
      orHigh: an.structure.opening_range.or_high,
      orLow: an.structure.opening_range.or_low,
      futOi: safeFiniteNumber(an.futures_flow.oi),
      oiDelta: an.futures_flow.oi_delta,
      oiRegime: an.futures_flow.oi_regime,
      oiPcr: an.options.oi_pcr,
      volPcr: an.options.vol_pcr,
      depthImbalance: an.futures_flow.depth_imbalance,
      hasDepth: an.futures_flow.depth !== null,
      depthAgeSec: an.freshness.depth_age_sec,
      hasGreeks,
      atmIv: an.volatility.atm_iv,
      indiaVix: an.india_vix,
      basis: an.basis,
      cvdSlope,
      quoteAgeSec: an.freshness.quote_age_sec,
      staleAfterSec: STALE_AFTER_SECONDS,
      streamConnected: this.streamStatus.state === "CONNECTED",
      modeTag: an.freshness.mode_tag as "LIVE" | "HISTORICAL" | "UNKNOWN",
      calibrations: calMap,
      slippagePoints: this.riskSettings.slippage_per_unit ?? 2,
      marketRegimeOverride: an.market_regime,
      depthSnapshots: this.depthEvents.slice(-20),
      lotSize: this.instrumentMap[an.instrument]?.lot_size ?? (underlying === "BANKNIFTY" ? 15 : 75),
      capital: this.riskSettings.capital ?? 500000,
      riskPercent: this.riskSettings.risk_percent ?? 0.5,
      estimatedCostPerLot: this.riskSettings.estimated_cost_per_lot ?? 40,
    });
    this.persistDecisionArtifacts(underlying, adaptiveOut);
    return adaptiveOut;
  }

  getWalkForwardCalibration(
    underlying: UnderlyingSymbol = "BANKNIFTY",
    tf: TimeframeKey = "5m",
    cohort?: "INDEX" | "NIFTY_500_EQUITY" | "MCX_COMMODITY",
    customInstrument?: string
  ) {
    const cfg = loadConfig();
    const effectiveCohort =
      cohort ||
      (customInstrument?.startsWith("MCX-")
        ? "MCX_COMMODITY"
        : customInstrument?.endsWith("-EQ")
        ? "NIFTY_500_EQUITY"
        : "INDEX");
    const nearFutCal = effectiveCohort === "INDEX" ? this.resolveNearFuturesContract(underlying) : null;
    const targetAsset: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY" =
      effectiveCohort === "MCX_COMMODITY"
        ? "COMMODITY"
        : effectiveCohort === "NIFTY_500_EQUITY"
        ? "EQUITY"
        : customInstrument?.includes("-SPOT")
        ? "SPOT"
        : customInstrument?.includes("-FUT")
        ? "FUTURES"
        : !nearFutCal?.expired &&
          this.getBarsForTimeframe(underlying, "FUTURES", tf, nearFutCal?.instrument).length >= 6
        ? "FUTURES"
        : "SPOT";
    const defaultInstrument =
      effectiveCohort === "MCX_COMMODITY"
        ? this.mcxContracts[0]?.instrument || "MCX-GOLD"
        : effectiveCohort === "NIFTY_500_EQUITY"
        ? `${this.nifty500Members[0]?.nse_symbol || "RELIANCE"}-EQ`
        : targetAsset === "FUTURES"
        ? nearFutCal?.instrument
        : `${underlying}-SPOT`;
    const resolvedInst = customInstrument || defaultInstrument;
    const an = this.getIndexAnalytics(underlying, tf, targetAsset, resolvedInst);
    const bars = this.getBarsForTimeframe(
      underlying,
      targetAsset,
      tf,
      resolvedInst
    );
    const slice = bars.slice(-300);
    const lastTs = slice.length ? slice[slice.length - 1].timestamp : "";
    const cacheKey = `${underlying}:${tf}:${effectiveCohort}:${an.instrument}:${slice.length}:${lastTs}:${cfg.config_hash}:${this.dataMutationVersion}`;
    const cached = this.calibrationCache.get(`${underlying}:${tf}:${effectiveCohort}:${resolvedInst || ""}`);
    if (cached && cached.key === cacheKey) {
      return cached.value;
    }
    const result = runWalkForwardThresholdCalibration(slice, underlying, an.instrument, tf, effectiveCohort);
    this.calibrationCache.set(`${underlying}:${tf}:${effectiveCohort}:${resolvedInst || ""}`, {
      key: cacheKey,
      value: result,
    });
    return result;
  }

  compileOptionsTradeDecision(underlying: UnderlyingSymbol = "BANKNIFTY") {
    const baseDecision = this.compileTradeDecision(underlying);
    const an = this.getIndexAnalytics(underlying, "5m", "SPOT");
    const chain = an.options.chain;
    const spotRef = an.spot_ltp;
    const atmStrike = an.options.atm_strike;
    const wantSide: "CE" | "PE" | null =
      baseDecision.verdict === "BUY" ? "CE" : baseDecision.verdict === "SELL" ? "PE" : null;

    if (!chain.length) {
      return {
        generated_at: new Date().toISOString(),
        underlying,
        asset_class: "OPTIONS" as const,
        option_type: wantSide,
        strike: atmStrike,
        expiry: an.options_risk.expiry,
        token: null as string | null,
        instrument: null as string | null,
        verdict: "UNAVAILABLE" as const,
        execution_mode: baseDecision.execution_mode,
        spot_ltp: spotRef,
        ltp: null as number | null,
        bid: null as number | null,
        ask: null as number | null,
        spread_points: null as number | null,
        spread_pct: null as number | null,
        spread_quality: "UNAVAILABLE" as OptionSpreadQuality,
        liquidity_status: "UNKNOWN" as OptionLiquidityStatus,
        oi_provenance: "UNKNOWN" as OptionProvenanceTag,
        volume_provenance: "UNKNOWN" as OptionProvenanceTag,
        greeks_source: an.options_risk.validation_summary?.greeks_source ?? null,
        greeks_fresh: an.options_risk.validation_summary?.greeks_fresh ?? false,
        iv_source: "UNAVAILABLE",
        delta: null as number | null,
        iv: null as number | null,
        entry: null as number | null,
        stop_loss: null as number | null,
        target_1: null as number | null,
        target_2: null as number | null,
        target_3: null as number | null,
        risk_points: null as number | null,
        reward_ratio: null as number | null,
        lots: null as number | null,
        quantity_status: "AWAITING_OPTIONS_CHAIN",
        signal_eligibility: "NOT_ELIGIBLE" as SignalEligibilityStatus,
        eligibility_reasons: ["AWAITING_OPTIONS_CHAIN"],
        options_validation: an.options_risk.validation_summary ?? null,
        rationale: `Awaiting live ${underlying} Options chain & ATM strikes.`,
        telegram_eligible: false,
      };
    }

    const pickSide: "CE" | "PE" = wantSide || (baseDecision.htf_trend === "BEARISH" ? "PE" : "CE");
    const candidates = chain
      .map((row) => {
        const inst = pickSide === "CE" ? row.ce_instrument : row.pe_instrument;
        const ltp = pickSide === "CE" ? row.ce_ltp : row.pe_ltp;
        const oi = pickSide === "CE" ? row.ce_oi ?? 0 : row.pe_oi ?? 0;
        const vol = pickSide === "CE" ? row.ce_vol ?? 0 : row.pe_vol ?? 0;
        const delta = pickSide === "CE" ? row.ce_delta : row.pe_delta;
        const iv = pickSide === "CE" ? row.ce_iv : row.pe_iv;
        const moneyness = pickSide === "CE" ? row.ce_moneyness : row.pe_moneyness;
        const legVal = pickSide === "CE" ? row.ce_validation : row.pe_validation;
        const dist = atmStrike != null ? Math.abs(row.strike - atmStrike) : Math.abs(row.strike - (spotRef || row.strike));
        const qualityScore =
          (legVal?.token ? 4 : 0) +
          (legVal?.expiry_status === "MATCHED_NEAREST" ? 4 : 0) +
          (legVal?.quote_freshness === "LIVE_FRESH" ? 3 : 0) +
          (legVal?.bid_ask_available ? 3 : 0) +
          (legVal?.spread_quality === "TIGHT" ? 3 : legVal?.spread_quality === "MODERATE" ? 2 : 0) +
          (legVal?.liquidity_status === "LIQUID" ? 3 : 0);
        return { strike: row.strike, inst, ltp, oi, vol, delta, iv, moneyness, legVal, dist, qualityScore };
      })
      .filter((c) => Boolean(c.inst) && c.ltp != null && (c.ltp as number) >= 20);

    const chosen = candidates.sort((a, b) => {
      if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore;
      const aPrefer = a.moneyness === "ATM" || a.moneyness === "ITM" ? 0 : 1;
      const bPrefer = b.moneyness === "ATM" || b.moneyness === "ITM" ? 0 : 1;
      if (aPrefer !== bPrefer) return aPrefer - bPrefer;
      if (a.delta != null && b.delta != null) {
        return Math.abs(Math.abs(a.delta) - 0.52) - Math.abs(Math.abs(b.delta) - 0.52);
      }
      return a.dist - b.dist || b.oi + b.vol - (a.oi + a.vol);
    })[0];

    if (!chosen || !chosen.inst || chosen.ltp == null) {
      return {
        generated_at: new Date().toISOString(),
        underlying,
        asset_class: "OPTIONS" as const,
        option_type: pickSide,
        strike: atmStrike,
        expiry: an.options_risk.expiry,
        token: null as string | null,
        instrument: null as string | null,
        verdict: "WAIT" as const,
        execution_mode: baseDecision.execution_mode,
        spot_ltp: spotRef,
        ltp: null as number | null,
        bid: null as number | null,
        ask: null as number | null,
        spread_points: null as number | null,
        spread_pct: null as number | null,
        spread_quality: "UNAVAILABLE" as OptionSpreadQuality,
        liquidity_status: "UNKNOWN" as OptionLiquidityStatus,
        oi_provenance: "UNKNOWN" as OptionProvenanceTag,
        volume_provenance: "UNKNOWN" as OptionProvenanceTag,
        greeks_source: an.options_risk.validation_summary?.greeks_source ?? null,
        greeks_fresh: an.options_risk.validation_summary?.greeks_fresh ?? false,
        iv_source: "UNAVAILABLE",
        delta: null as number | null,
        iv: null as number | null,
        entry: null as number | null,
        stop_loss: null as number | null,
        target_1: null as number | null,
        target_2: null as number | null,
        target_3: null as number | null,
        risk_points: null as number | null,
        reward_ratio: null as number | null,
        lots: null as number | null,
        quantity_status: "NO_LIQUID_STRIKE",
        signal_eligibility: "NOT_ELIGIBLE" as SignalEligibilityStatus,
        eligibility_reasons: ["NO_LIQUID_STRIKE"],
        options_validation: an.options_risk.validation_summary ?? null,
        rationale: `No liquid ${underlying} ${pickSide} strike with premium >= ₹20 available yet.`,
        telegram_eligible: false,
      };
    }

    const optTick = this.resolveTickSizeForInstrument(chosen.inst, "OPTIONS");
    const ltp = round2(chosen.ltp);
    const optRisk = round2(Math.min(75, Math.max(10, roundToTick(ltp * 0.18, optTick))));
    const optSl = round2(roundToTick(Math.max(1, ltp - optRisk), optTick));
    const actualRisk = round2(Math.max(1, ltp - optSl));
    const optT1 = round2(roundToTick(ltp + actualRisk * 1.5, optTick));
    const optT2 = round2(roundToTick(ltp + actualRisk * 2.0, optTick));
    const optT3 = round2(roundToTick(ltp + actualRisk * 2.5, optTick));
    const optMeta = Object.values(this.instrumentMap).find((m) => m.instrument === chosen.inst);
    const optToken = chosen.legVal?.token ?? resolveInstrumentToken(this.instrumentMap, chosen.inst, optMeta);
    const optExpiry = normalizeExpiryIso(optMeta?.expiry) || (chosen.legVal?.expiry ? normalizeExpiryIso(chosen.legVal.expiry) : null);
    const optLotSize = optMeta?.lot_size != null && optMeta.lot_size > 0 ? optMeta.lot_size : null;
    const sizing = calculateRiskSizing({
      settings: this.riskSettings,
      assetClass: "OPTIONS",
      entry: ltp,
      stopLoss: optSl,
      lotSize: optLotSize,
      instrumentMetadataAvailable: Boolean(optMeta && optLotSize != null),
    });
    const confirmed = baseDecision.verdict === "BUY" || baseDecision.verdict === "SELL";
    const optFreshness: PerInstrumentFreshnessState = chosen.legVal?.quote_freshness ?? "UNAVAILABLE";
    const underlyingValid = Boolean(optMeta && (!optMeta.underlying || optMeta.underlying.toUpperCase() === underlying));
    const optionTypeValid = Boolean(optMeta && optMeta.option_type === pickSide);
    const expiryStatus = chosen.legVal?.expiry_status ?? (optExpiry ? "MATCHED_NEAREST" : "MISSING_EXPIRY");

    const optExtraReasons: string[] = [];
    if (!underlyingValid) optExtraReasons.push("OPTIONS_UNDERLYING_MISMATCH");
    if (!optionTypeValid) optExtraReasons.push("OPTIONS_TYPE_MISMATCH");
    if (!optToken) optExtraReasons.push("OPTIONS_TOKEN_MISSING");
    if (!optExpiry) optExtraReasons.push("OPTIONS_EXPIRY_MISSING");
    else if (expiryStatus === "EXPIRED") optExtraReasons.push("OPTIONS_CONTRACT_EXPIRED");
    else if (expiryStatus === "MISMATCH_NEAREST") optExtraReasons.push("OPTIONS_NEAREST_EXPIRY_MISMATCH");
    if (!chosen.legVal?.bid_ask_available) optExtraReasons.push("OPTIONS_BID_ASK_UNAVAILABLE");
    else if (chosen.legVal.spread_quality === "INVALID_CROSSED") optExtraReasons.push("OPTIONS_CROSSED_BID_ASK");
    else if (chosen.legVal.spread_quality === "WIDE") optExtraReasons.push("OPTIONS_WIDE_SPREAD");
    if (chosen.legVal?.liquidity_status === "THIN_PREMIUM") optExtraReasons.push("OPTIONS_THIN_PREMIUM");
    else if (chosen.legVal?.liquidity_status === "ILLIQUID_ZERO_VOL_OI") optExtraReasons.push("OPTIONS_ZERO_VOL_OI");
    else if (chosen.legVal?.liquidity_status === "ILLIQUID_WIDE_SPREAD") optExtraReasons.push("OPTIONS_ILLIQUID_SPREAD");
    if (chosen.legVal?.oi_provenance === "UNKNOWN" && chosen.legVal?.volume_provenance === "UNKNOWN") {
      optExtraReasons.push("OPTIONS_OI_VOLUME_UNAVAILABLE");
    }

    const contractMetadataValid = Boolean(
      optMeta &&
        optLotSize != null &&
        optLotSize > 0 &&
        underlyingValid &&
        optionTypeValid &&
        optToken &&
        optExpiry &&
        expiryStatus === "MATCHED_NEAREST"
    );

    const optEligibility = evaluateSignalEligibility({
      hasSetup: confirmed,
      direction: confirmed ? "BULLISH" : null,
      entry: ltp,
      stopLoss: optSl,
      target1: optT1,
      freshness: optFreshness,
      marketOpenOrStreamConfirmed:
        baseDecision.execution_mode === "LIVE_FUTURES_CONFIRMED" && this.streamStatus.state === "CONNECTED",
      instrumentMetadataValid: contractMetadataValid,
      sizing,
      extraReasons: optExtraReasons,
    });

    return {
      generated_at: new Date().toISOString(),
      underlying,
      asset_class: "OPTIONS" as const,
      option_type: pickSide,
      strike: chosen.strike,
      expiry: optExpiry || optMeta?.expiry || null,
      expiry_status: expiryStatus,
      token: optToken,
      instrument: chosen.inst,
      verdict: confirmed ? ("BUY" as const) : ("WAIT" as const),
      market_direction: confirmed ? baseDecision.verdict : "WAIT",
      execution_mode: baseDecision.execution_mode,
      spot_ltp: spotRef,
      ltp,
      bid: chosen.legVal?.bid ?? null,
      ask: chosen.legVal?.ask ?? null,
      spread_points: chosen.legVal?.spread_points ?? null,
      spread_pct: chosen.legVal?.spread_pct ?? null,
      spread_quality: chosen.legVal?.spread_quality ?? ("UNAVAILABLE" as OptionSpreadQuality),
      liquidity_status: chosen.legVal?.liquidity_status ?? ("UNKNOWN" as OptionLiquidityStatus),
      oi_provenance: chosen.legVal?.oi_provenance ?? ("UNKNOWN" as OptionProvenanceTag),
      volume_provenance: chosen.legVal?.volume_provenance ?? ("UNKNOWN" as OptionProvenanceTag),
      greeks_source: chosen.legVal?.greeks_source ?? null,
      greeks_timestamp: chosen.legVal?.greeks_timestamp ?? null,
      greeks_fresh: chosen.legVal?.greeks_fresh ?? false,
      iv_source: chosen.legVal?.iv_source ?? "UNAVAILABLE",
      delta: chosen.delta,
      iv: chosen.iv,
      entry: ltp,
      stop_loss: optSl,
      target_1: optT1,
      target_2: optT2,
      target_3: optT3,
      risk_points: actualRisk,
      reward_ratio: 1.5,
      lots: sizing.lots,
      lot_size: optLotSize ?? null,
      quantity: sizing.lots != null && optLotSize != null ? sizing.lots * optLotSize : null,
      quantity_status: sizing.status === "SIZED" ? `${sizing.lots} lot(s)` : sizing.status,
      gross_risk_amount: sizing.gross_risk_amount,
      estimated_cost_amount: sizing.estimated_cost_amount,
      estimated_net_risk_amount: sizing.estimated_net_risk_amount,
      quote_timestamp: chosen.legVal?.quote_timestamp ?? null,
      quote_age_seconds: chosen.legVal?.quote_age_seconds ?? null,
      quote_freshness: optFreshness,
      signal_eligibility: optEligibility.status,
      eligibility_reasons: optEligibility.reasons,
      options_validation: {
        underlying_valid: underlyingValid,
        option_type_valid: optionTypeValid,
        token_valid: Boolean(optToken),
        expiry_valid: Boolean(optExpiry) && expiryStatus !== "EXPIRED",
        nearest_expiry_matched: expiryStatus === "MATCHED_NEAREST",
        quote_fresh: optFreshness === "LIVE_FRESH",
        bid_ask_available: Boolean(chosen.legVal?.bid_ask_available),
        spread_acceptable: chosen.legVal?.spread_quality === "TIGHT" || chosen.legVal?.spread_quality === "MODERATE",
        liquidity_ok: chosen.legVal?.liquidity_status === "LIQUID",
        greeks_fresh: Boolean(chosen.legVal?.greeks_fresh),
        iv_available: chosen.iv != null,
        lot_size_available: optLotSize != null,
        chain_summary: an.options_risk.validation_summary ?? null,
      },
      rationale: confirmed
        ? `${underlying} ${baseDecision.verdict} alignment -> Buy ${chosen.strike} ${pickSide} (${chosen.moneyness}${chosen.delta != null ? `, Δ ${chosen.delta}` : ""}${chosen.iv != null ? `, IV ${chosen.iv}%` : ""}). ${baseDecision.rationale}`
        : `Monitoring ${chosen.inst} (${chosen.moneyness} · LTP ₹${ltp}); awaiting MTF Futures SMC confirmation.`,
      telegram_eligible:
        confirmed && optEligibility.status === "PAPER_SIMULATION_ELIGIBLE" && this.telegramConfigured(),
    };
  }

  recordLifecycleTransition(
    objectType: LifecycleTransitionRecord["object_type"],
    objectId: string,
    previousState: string | null,
    nextState: string,
    reason: string,
    eventTime: string,
    evidenceIds: string[] = []
  ): void {
    if (previousState === nextState) return;
    const cfg = loadConfig();
    const nowIso = new Date().toISOString();
    const rec: LifecycleTransitionRecord = {
      transition_id: buildTransitionId(objectType, objectId, previousState, nextState, eventTime),
      object_type: objectType,
      object_id: objectId,
      previous_state: previousState,
      next_state: nextState,
      reason,
      event_time: eventTime,
      receive_time: nowIso,
      detection_time: nowIso,
      recording_time: nowIso,
      confirmation_time: nextState === "CONFIRMED-AS-RESEARCH" ? nowIso : null,
      evidence_ids: evidenceIds,
      code_version: CODE_VERSION,
      config_version: cfg.version,
    };
    this.lifecycleTransitions.push(rec);
    if (this.lifecycleTransitions.length > 500) {
      this.lifecycleTransitions = this.lifecycleTransitions.slice(-500);
    }
    this.lastObjectState.set(`${objectType}:${objectId}`, nextState);
    db.appendLifecycleTransitions([rec]);
    this.noteEngineExecution("E22", true, {
      instrument_id: objectId,
      asset_class: objectType,
      timeframe: "EVENT",
      end_time: nowIso,
      output_event_ids: [rec.transition_id],
    });
  }

  emitStateChangeTransition(
    objectType: LifecycleTransitionRecord["object_type"],
    objectId: string,
    nextState: string,
    reason: string,
    eventTime: string,
    evidenceIds: string[] = []
  ): void {
    const key = `${objectType}:${objectId}`;
    const prevState = this.lastObjectState.get(key) ?? null;
    if (prevState === nextState) return;
    this.recordLifecycleTransition(objectType, objectId, prevState, nextState, reason, eventTime, evidenceIds);
  }

  getScenarioIntelligence(underlying: UnderlyingSymbol = "BANKNIFTY", tf: TimeframeKey = "5m") {
    const cfg = loadConfig();
    const liveDataSnap = this.getLiveMarketData();
    const barsEarly = this.getBarsForTimeframe(underlying, "FUTURES", tf);
    const spotBarsEarly = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const barsCheck = barsEarly.length >= 6 ? barsEarly : spotBarsEarly;
    const lastBarTs = barsCheck.length ? barsCheck[barsCheck.length - 1].timestamp : "";
    const intelKey = [
      underlying,
      tf,
      barsCheck.length,
      lastBarTs,
      this.dataMutationVersion,
      cfg.config_hash,
      this.streamStatus.state,
      liveDataSnap.live_as_of ?? "",
      this.alertsPaused ? "1" : "0",
      this.provisionalPatterns.length,
    ].join("|");
    const cachedIntel = this.scenarioIntelCache.get(`${underlying}:${tf}`);
    if (cachedIntel && cachedIntel.key === intelKey && Date.now() - cachedIntel.cachedAtMs < 2500) {
      this.noteEngineExecution("E36", true, {
        instrument_id: underlying,
        asset_class: "INDEX",
        timeframe: tf,
        cache_hit: true,
      });
      return cachedIntel.value as never;
    }
    const dec = this.compileTradeDecision(underlying);
    const intelTargetAsset: "SPOT" | "FUTURES" =
      dec.selected_asset === "SPOT" || dec.instrument?.endsWith("-SPOT")
        ? "SPOT"
        : barsEarly.length >= 6
        ? "FUTURES"
        : "SPOT";
    const an = this.getIndexAnalytics(underlying, tf, intelTargetAsset);
    const bars = this.getBarsForTimeframe(underlying, an.primary_asset, tf);
    const liveData = liveDataSnap;
    const lastDepth = this.depthEvents[this.depthEvents.length - 1];
    const hasGreeks = Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0;

    // E02 Quality Gate + E22 QUALITY transition tracking
    const quality = evaluateQualityGate({
      rows: this.rawEvents.slice(-500),
      lastQuoteIso: liveData.live_as_of ?? liveData.source_as_of ?? (bars.length ? bars[bars.length - 1].timestamp : null),
      lastDepthIso: lastDepth?.receive_time || lastDepth?.timestamp || null,
      hasGreeks,
      instrumentMap: this.instrumentMap,
      maxSkewSeconds: cfg.max_timestamp_skew_seconds,
      staleThresholdSeconds: 120,
    });
    this.emitStateChangeTransition(
      "QUALITY",
      `${underlying}:${tf}:GATE`,
      quality.overall_state,
      String(quality.issues[0]?.detail || quality.issues[0]?.type || `Quality gate evaluated as ${quality.overall_state}`),
      new Date().toISOString()
    );

    // E06 Sweep & E08 Zone 7-stage Lifecycles
    const liquidityLevels = evaluateLiquidityLevels(bars.slice(-140), cfg.equal_level_tolerance, an.primary_asset);
    const sweepLifecycles = evaluateSweepLifecycle(bars.slice(-140), 12, cfg.sweep_followup_bars, liquidityLevels);
    const zoneLifecycles = evaluateZoneLifecycles(bars.slice(-140), 60, {
      fvgMinGap: cfg.fvg_min_gap,
      obMinimumBody: cfg.ob_minimum_body,
    });
    const overlappingOpposingZones = detectOverlappingOpposingZones(zoneLifecycles);

    // E21 4 Independent Research Families
    const lastSweep = an.structure.sweeps[an.structure.sweeps.length - 1] as Record<string, unknown> | undefined;
    const lastBreak = an.structure.breaks[an.structure.breaks.length - 1] as Record<string, unknown> | undefined;
    const latestDisp = [...an.structure.displacement_series].reverse().find((d) => d.is_displacement);
    const sweepStateLatest = sweepLifecycles[sweepLifecycles.length - 1];
    const fourFamilies = evaluateFourFamilies({
      htfTrend: dec.htf_trend,
      hasSslSweep: lastSweep?.direction === "BULLISH",
      hasBslSweep: lastSweep?.direction === "BEARISH",
      sweepFollowsContinuationBreakDown: Boolean(
        lastSweep?.direction === "BULLISH" && sweepStateLatest?.lifecycle_state === "FAILED"
      ),
      sweepFollowsContinuationBreakUp: Boolean(
        lastSweep?.direction === "BEARISH" && sweepStateLatest?.lifecycle_state === "FAILED"
      ),
      hasBullChoch: lastBreak?.event === "BULLISH_CHOCH",
      hasBearChoch: lastBreak?.event === "BEARISH_CHOCH",
      hasBullDisplacement: Boolean(latestDisp && latestDisp.dir > 0),
      hasBearDisplacement: Boolean(latestDisp && latestDisp.dir < 0),
      hasBullZoneRetest: Boolean(an.structure.zones.some((z) => String((z as Record<string, unknown>).zone_type || "").startsWith("BULLISH") && (z as Record<string, unknown>).status !== "INVALIDATED")),
      hasBearZoneRetest: Boolean(an.structure.zones.some((z) => String((z as Record<string, unknown>).zone_type || "").startsWith("BEARISH") && (z as Record<string, unknown>).status !== "INVALIDATED")),
      qualityState: quality.overall_state,
    });

    // E28 Event Relationships across sweeps & breaks (filters INVALID & future events)
    const rawRelEvents = [
      ...an.structure.sweeps.map((s: Record<string, unknown>, idx: number) => ({
        event_id: `SWP_${idx}_${String(s.time)}`,
        event_type: String(s.event || "SWEEP"),
        time: String(s.time),
        price: Number(s.level || 0),
        timeframe: tf,
        instrument: an.instrument,
        quality: "HEALTHY" as const,
      })),
      ...an.structure.breaks.map((b: Record<string, unknown>, idx: number) => ({
        event_id: `BRK_${idx}_${String(b.time)}`,
        event_type: String(b.event || "BREAK"),
        time: String(b.time),
        price: Number(b.price || 0),
        timeframe: tf,
        instrument: an.instrument,
        quality: "HEALTHY" as const,
      })),
    ];
    const relationships = buildEventRelationships(
      rawRelEvents,
      tf === "15m" ? 15 : tf === "3m" ? 3 : 5,
      bars.length ? bars[bars.length - 1].timestamp : new Date().toISOString()
    );

    // E30 Provisional Pattern Discovery + SQLite persistence
    this.provisionalPatterns = discoverProvisionalPatterns(rawRelEvents, this.provisionalPatterns);
    if (this.provisionalPatterns.length) {
      db.saveProvisionalDiscoveries(this.provisionalPatterns);
    }

    // E32 Regime Transitions + SQLite persistence
    const { holidays } = loadHolidays();
    const curRegime = {
      trend: dec.htf_trend,
      range: an.structure.premium_discount,
      volatility: an.volatility.volatility_regime_state,
      session: marketState(new Date(), holidays),
    };
    const prevRegime = this.lastRegimeSnapshot[underlying] || null;
    const newTransitions = detectRegimeTransitions(
      prevRegime,
      curRegime,
      new Date().toISOString(),
      tf
    );
    if (newTransitions.length) {
      this.regimeTransitions.push(...newTransitions);
      if (this.regimeTransitions.length > 200) {
        this.regimeTransitions = this.regimeTransitions.slice(-200);
      }
      db.saveRegimeTransitions(newTransitions);
      this.lastRegimeSnapshot[underlying] = curRegime;
    } else if (!prevRegime) {
      this.lastRegimeSnapshot[underlying] = curRegime;
    }

    // Precompute Depth Resiliency & No-Lookahead Audit (liquidityLevels already built above)
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const futBars = this.getBarsForTimeframe(underlying, "FUTURES", tf);
    const depthResiliency = evaluateDepthResiliency(this.depthEvents.slice(-50));
    const dbTransitions = this.lifecycleTransitions.length
      ? this.lifecycleTransitions
      : db.loadLifecycleTransitions(100);
    const firstAuditBarMs = bars.length ? Date.parse(bars.slice(-140)[0].timestamp) : Number.NEGATIVE_INFINITY;
    const lastAuditBarMs = bars.length ? Date.parse(bars[bars.length - 1].timestamp) : Number.POSITIVE_INFINITY;
    const existingAttribs = db.loadOutcomeAttributions(600);
    const sliceAttribs = bars.length
      ? existingAttribs.filter((a) => {
          const sMs = Date.parse(a.signal_time);
          return Number.isFinite(sMs) && sMs >= firstAuditBarMs && sMs <= lastAuditBarMs;
        })
      : [];
    const simPaper = runChronologicalPaperSimulation(bars.slice(-140), {
      underlying,
      timeframe: tf,
      variant: "CLOSE_CONFIRMATION",
      slippage_points: this.riskSettings.slippage_per_unit ?? (underlying === "BANKNIFTY" ? 2.0 : 1.0),
      swing_lookback: cfg.swing_lookback,
    });
    const audit = runNoLookaheadAudit({
      bars: bars.slice(-140),
      swings: an.structure.swings as Array<{ time: string; price: number; type: string }>,
      transitions: dbTransitions,
      swingLookback: cfg.swing_lookback,
      attributions: sliceAttribs,
      paperTrades: simPaper.trades,
    });
    const alertLedger = db.loadAlertLedger(30);
    const duplicateAlertCount = alertLedger.filter((a) => a.state === "SUPPRESSED_DUPLICATE").length;

    // E29 Matcher + E31 Competing Hypotheses + E33 Attribution + E34 Calibration
    const cvdSeries = an.futures_flow.vwap_series;
    const cvdSlope = cvdSeries.length >= 2 ? cvdSeries[cvdSeries.length - 1].cvd - cvdSeries[Math.max(0, cvdSeries.length - 6)].cvd : 0;
    const priceChangeWindow =
      bars.length >= 2
        ? round2(bars[bars.length - 1].close - bars[Math.max(0, bars.length - 6)].close)
        : 0;
    const holidayInfo = loadHolidays(cfg);
    const lastPriceVal = an.futures_ltp ?? an.spot_ltp ?? (bars.length ? bars[bars.length - 1].close : null);
    const atmOptionRow = an.options.chain.find((r) => r.strike === an.options.atm_strike);
    const netAtmDeltaVal =
      atmOptionRow?.ce_delta != null && atmOptionRow?.pe_delta != null
        ? round2(atmOptionRow.ce_delta + atmOptionRow.pe_delta)
        : null;
    const atmGammaVal = atmOptionRow?.ce_gamma ?? atmOptionRow?.pe_gamma ?? null;
    const maxCeDistOk =
      lastPriceVal != null && an.options.max_ce_oi_strike != null && lastPriceVal > 0
        ? Math.abs(an.options.max_ce_oi_strike - lastPriceVal) / lastPriceVal <= 0.01
        : false;
    const maxPeDistOk =
      lastPriceVal != null && an.options.max_pe_oi_strike != null && lastPriceVal > 0
        ? Math.abs(an.options.max_pe_oi_strike - lastPriceVal) / lastPriceVal <= 0.01
        : false;

    this.syncScenariosFromHistoryAndLive(underlying, tf);

    const extFeeds = this.getExternalFeedsStatus();
    const constituentSnapshot = this.getConstituentStocksReport();
    const strikeMigEvents =
      (an.options.strike_migration.ce_shift_pts != null && an.options.strike_migration.ce_shift_pts !== 0 ? 1 : 0) +
      (an.options.strike_migration.pe_shift_pts != null && an.options.strike_migration.pe_shift_pts !== 0 ? 1 : 0);
    const obsConstituents = constituentSnapshot.stocks.filter((s) => s.status === "OBSERVED").length;
    const macroObsCount = Object.values(extFeeds.macro).filter((m) => m.available).length;

    const intelNowIso = bars.length ? bars[bars.length - 1].timestamp : new Date().toISOString();
    const intelNowMs = Date.parse(intelNowIso);
    const causalIntelAttribs = db
      .loadOutcomeAttributions(500)
      .filter((a) => {
        if (String(a.regime_tag || "").startsWith("SYNTHETIC_BENCHMARK")) return false;
        const rMs = Date.parse(a.resolved_at);
        return Number.isFinite(rMs) && (!Number.isFinite(intelNowMs) || rMs <= intelNowMs);
      });
    const matched = matchScenariosAndCompete({
      underlying,
      timeframe: tf,
      nowIso: intelNowIso,
      htfTrend: dec.htf_trend,
      quality,
      sweeps: an.structure.sweeps as Array<{ time: string; event: string; direction: string; level: number }>,
      breaks: an.structure.breaks as Array<{ time: string; event: string; reference: number; price: number }>,
      zones: an.structure.zones as Array<{ time: string; zone_type: string; lower: number; upper: number; status: string }>,
      displacements: an.structure.displacement_series,
      lastPrice: lastPriceVal,
      hasDepth: an.futures_flow.depth !== null,
      hasGreeks,
      oiPcr: an.options.oi_pcr,
      volPcr: an.options.vol_pcr,
      cvdSlope,
      priceChangeWindow,
      rangePosPct: an.structure.position_pct,
      attributions: causalIntelAttribs,
      includeSynthetic: false,
      protectedHigh: an.structure.latest_protected_high?.price ?? null,
      protectedLow: an.structure.latest_protected_low?.price ?? null,
      vah: an.futures_flow.volume_profile.vah,
      val: an.futures_flow.volume_profile.val,
      ibHigh: an.structure.auction_context.initial_balance.ib_high,
      ibLow: an.structure.auction_context.initial_balance.ib_low,
      volRegimeState: an.volatility.volatility_regime_state,
      oiRegime: an.futures_flow.oi_regime,
      oiDelta: an.futures_flow.oi_delta,
      basisPct: an.basis_pct,
      basisSkewExceeded: an.basis_context.skew_exceeded,
      depthImbalance: an.futures_flow.depth_imbalance,
      depthWithdrawals: depthResiliency.withdrawal_events,
      depthReplenishments: depthResiliency.replenishment_events,
      failedAuctionHigh: an.structure.auction_context.failed_auction.failed_high,
      failedAuctionLow: an.structure.auction_context.failed_auction.failed_low,
      atmIv: an.volatility.atm_iv,
      ivChange: an.options.atm_iv_change,
      ivRvSpread: an.volatility.iv_rv_spread,
      netAtmDelta: netAtmDeltaVal,
      atmGamma: atmGammaVal,
      expiryProximityDays: an.options_risk.expiry_proximity_days,
      hasMaxOiProximity: maxCeDistOk || maxPeDistOk,
      indiaVix: an.india_vix,
      relativeStrengthDiff: an.cross_market.relative_strength_diff,
      openingGapPct: an.structure.opening_range.gap_pct,
      orHigh: an.structure.opening_range.or_high,
      orLow: an.structure.opening_range.or_low,
      marketState: marketState(new Date(), holidayInfo.holidays),
      holidayConfigured: holidayInfo.configured,
      quarantineCount: this.quarantinedRecords.length,
      noLookaheadViolations: audit.violations.length,
      duplicateAlertCount,
      regimeTransitionCount: this.regimeTransitions.length,
      swingLabels: an.structure.swings as Array<{ type: string }>,
      eqhCount: liquidityLevels.filter((l) => l.liquidity_type === "EQH").length,
      eqlCount: liquidityLevels.filter((l) => l.liquidity_type === "EQL").length,
      maxLevelTouches: liquidityLevels.reduce((m, l) => Math.max(m, l.touches || 0), 0),
      tradeSideMethod: an.futures_flow.trade_side_method,
      calendarSpreadPts: an.calendar_spread,
      strikeMigrationEvents: strikeMigEvents,
      constituentObservedCount: obsConstituents,
      constituentBreadthScore:
        underlying === "NIFTY"
          ? constituentSnapshot.weighted_nifty_score_pct
          : constituentSnapshot.weighted_bnf_score_pct,
      externalGiftNiftyDeltaPct: extFeeds.gift_nifty.available ? extFeeds.gift_nifty.change_pct : null,
      activeCalendarEventsCount: extFeeds.event_calendar.upcoming_24h_count,
      macroObservedCount: macroObsCount,
    });

    for (const c of matched.candidates.slice(0, 12)) {
      this.emitStateChangeTransition(
        "RESEARCH_CASE",
        `${c.scenario_id}:${underlying}:${tf}`,
        c.lifecycle_state,
        `Scenario ${c.scenario_id} transitioned to ${c.lifecycle_state}`,
        c.detected_at,
        c.supporting_evidence.map((e) => e.label)
      );
    }

    const regimeTag = `${curRegime.trend}_${curRegime.volatility}_${tf}`;
    if (matched.candidates.length) {
      db.saveScenarioCases(matched.candidates);
      const newAttribs = matched.candidates
        .map((c) => attributeCaseOutcome(c, bars, 12, regimeTag))
        .filter((x): x is NonNullable<typeof x> => x !== null && x.outcome_label !== "UNRESOLVED");
      if (newAttribs.length) {
        db.saveOutcomeAttributions(newAttribs);
      }
    }
    const refreshedAttribs = db.loadOutcomeAttributions(600);
    const savedCases = db.loadScenarioCases(500);
    const scenarioDbSummary = db.getScenarioSummary();
    const savedCaseByScenario = new Map<string, typeof savedCases[number]>();
    for (const sc of savedCases) {
      if (!savedCaseByScenario.has(sc.scenario_id)) {
        savedCaseByScenario.set(sc.scenario_id, sc);
      }
    }
    const invalidatedHistory = matched.candidates
      .filter((c) => c.lifecycle_state === "INVALIDATED" || c.lifecycle_state === "EXPIRED")
      .concat(
        dbTransitions
          .filter((t) => (t.next_state === "INVALIDATED" || t.next_state === "EXPIRED") && (t.object_type === "ZONE" || t.object_type === "RESEARCH_CASE" || t.object_type === "SWEEP"))
          .map((t) => {
            const baseScenarioId = String(t.object_id || "").split(":")[0];
            const priorCase = savedCaseByScenario.get(baseScenarioId);
            const fallbackComp = priorCase && priorCase.evidence_completeness > 0 ? priorCase.evidence_completeness : 0.35;
            return {
              case_id: t.transition_id,
              scenario_id: t.object_id,
              semantic_version: CODE_VERSION,
              name: priorCase?.name || `${t.object_type} ${t.object_id}`,
              family: priorCase?.family || ("FAILURE_SPECIAL" as const),
              direction: priorCase?.direction || ("NEUTRAL" as const),
              lifecycle_state: t.next_state as "INVALIDATED" | "EXPIRED",
              supporting_evidence: priorCase?.supporting_evidence || [],
              contradictory_evidence: [{ label: t.object_type, evidence_class: "DERIVED" as const, reason: t.reason }],
              missing_evidence: priorCase?.missing_evidence || [],
              evidence_completeness: fallbackComp,
              confirmation_count: Math.max(1, priorCase?.confirmation_count ?? 1),
              probability_status: priorCase?.probability_status || ("UNKNOWN" as const),
              calibrated_probability: priorCase?.calibrated_probability ?? null,
              invalidation_ref: priorCase?.invalidation_ref ?? null,
              detected_at: t.event_time,
              limitations: [t.reason],
            };
          })
      )
      .slice(-25);

    const openDecisions = [
      { id: "OD-01", decision: "Source capability/entitlements", status: "OPEN", resolution: "Verify SmartAPI historical depth/footprint entitlements & macro feeds" },
      { id: "OD-02", decision: "Swing/pivot confirmation", status: "STARTER_PROFILE", resolution: "Versioned swing_lookback=3 with delayed-confirmation test" },
      { id: "OD-03", decision: "EQH/EQL tolerance", status: "STARTER_PROFILE", resolution: "equal_level_tolerance=0.0005 requires historical sensitivity calibration" },
      { id: "OD-04", decision: "Sweep/reclaim/rejection", status: "STARTER_PROFILE", resolution: "sweep_followup_bars=6 with explicit UNRESOLVED state" },
      { id: "OD-05", decision: "FVG/OB lifecycle thresholds", status: "STARTER_PROFILE", resolution: "fvg_min_gap=0 / ob_minimum_body=0 require fixture sign-off" },
      { id: "OD-06", decision: "Displacement thresholds", status: "STARTER_PROFILE", resolution: "displacement_range_multiple=1.5 vs normalized ATR regimes" },
      { id: "OD-07", decision: "Auction acceptance/rejection", status: "PROXY", resolution: "Bar-close vs VAH/VAL/IB proxy; L3 volume-at-price requires tick feed" },
      { id: "OD-08", decision: "Aggressor-side classification", status: "PROXY", resolution: "Labeled PROXY (BAR_DIRECTION) until true trade-side tick flag available" },
      { id: "OD-09", decision: "OI interpretation", status: "DESCRIPTIVE_ONLY", resolution: "No participant/institutional identity inference from OI" },
      { id: "OD-10", decision: "Greeks source/formula", status: "OBSERVED_NO_RHO", resolution: "Angel One optionGreek Delta/Gamma/Theta/Vega/IV; Rho stays UNKNOWN" },
      { id: "OD-11", decision: "Outcome horizon", status: "STARTER_PROFILE", resolution: "12-bar evaluation horizon requires per-scenario sensitivity study" },
      { id: "OD-12", decision: "Fill/cost model", status: "DOCUMENTED", resolution: "20 INR/lot commission + slippage + spread + bar-open gaps modeled" },
      { id: "OD-13", decision: "Retention/resource budget", status: "MONITORED", resolution: "SQLite bounded retention + bnf-ops compact/benchmark" },
      {
        id: "OD-14",
        decision: "Calendar/macro sources",
        status: extFeeds.summary_status === "OBSERVED" ? "OBSERVED_EXTERNAL" : extFeeds.summary_status === "PARTIAL_OBSERVED" ? "PARTIAL_EXTERNAL" : "UNKNOWN_EXTERNAL",
        resolution:
          extFeeds.observed_count > 0 || obsConstituents > 0
            ? `External feed adapters active (${extFeeds.observed_count}/7 external streams observed, ${obsConstituents} constituents observed); remaining unconfigured feeds stay UNKNOWN`
            : "Adapters ready (/external-feeds); unconfigured GIFT NIFTY, USD/INR, DXY, US Yields, Crude, FII/DII & Calendar stay UNKNOWN until supplied",
      },
    ];

    // Original P1-P5 Implementation Priorities (strictly distinguished from Strategy P1-P6)
    const implementationPriorities = [
      { priority: "P1", title: "Live Spot + Futures + Options Data Foundation", status: bars.length ? "ACTIVE" : "AWAITING_DATA", reason: "Isolated contracts, typed ingestion, SQLite WAL & timestamped bars." },
      { priority: "P2", title: "OI + Greeks + IV", status: an.futures_flow.oi != null || hasGreeks ? "ACTIVE" : "PARTIAL", reason: "Futures OI context + Angel One observed Option Greeks." },
      { priority: "P3", title: "Market Structure + Liquidity", status: an.structure.swings.length ? "ACTIVE" : "AWAITING_DATA", reason: "EQH/EQL, Sweeps, HH/HL/LH/LL, BOS/CHoCH, protected swings, FVG/OB separation & Auction." },
      { priority: "P4", title: "Order Flow + Footprint + Delta", status: an.futures_flow.depth ? "PROXY_ACTIVE" : "DISABLED_MISSING_DEPTH", reason: "CVD/footprint labeled PROXY; Mode 3 depth labeled OBSERVED; missing depth disables stacked imbalance." },
      {
        priority: "P5",
        title: "Intermarket + Volatility + Risk",
        status: an.india_vix != null || an.cross_market.relative_strength_diff != null ? "PARTIAL" : "AWAITING_DATA",
        reason:
          extFeeds.observed_count > 0
            ? `BNF-NIFTY RS, VIX & volatility active; ${extFeeds.observed_count}/7 external adapters OBSERVED (${extFeeds.unknown_count} UNKNOWN).`
            : "BNF-NIFTY RS, VIX & volatility expansion/compression active; unconfigured GIFT NIFTY/Macro/FII stay UNKNOWN.",
      },
    ];

    const tfSecMap: Record<TimeframeKey, number> = {
      "1m": 60,
      "3m": 180,
      "5m": 300,
      "15m": 900,
      "30m": 1800,
      "1h": 3600,
      "4h": 14400,
      "1D": 86400,
      "1W": 604800,
      "1M": 2592000,
    };
    const expectedSec = tfSecMap[tf] || 300;
    const barCompleteness = [
      assessBarCompleteness({
        bars: spotBars,
        timeframe: tf,
        assetClass: "SPOT",
        expectedIntervalSec: expectedSec,
        lateRevisions: this.barRevisions.filter((r) => r.asset_class === "SPOT").length,
      }),
      assessBarCompleteness({
        bars: futBars,
        timeframe: tf,
        assetClass: "FUTURES",
        expectedIntervalSec: expectedSec,
        lateRevisions: this.barRevisions.filter((r) => r.asset_class === "FUTURES").length,
      }),
    ];

    const capabilityMatrix = buildCapabilityMatrix({
      spotCount: liveData.coverage.SPOT?.contracts || (spotBars.length ? 1 : 0),
      futCount: liveData.coverage.FUTURES?.contracts || (futBars.length ? 1 : 0),
      optCount: liveData.coverage.OPTIONS?.contracts || an.options.chain.length,
      equityCount: liveData.coverage.EQUITY?.contracts || constituentSnapshot.stocks.filter((s) => s.status === "OBSERVED").length,
      depthCount: this.depthEvents.length,
      hasGreeks,
      hasIntermarket: an.cross_market.relative_strength_diff !== null,
      hasVix: an.india_vix !== null,
    });
    const marketImpactRecords = computeMarketImpactRecords(futBars.slice(-50), 5);
    const behaviourHypotheses = evaluateBehaviourHypotheses({
      sweeps: an.structure.sweeps as Array<{ direction: string; time?: string; bar_start?: string; level?: number }>,
      cvdSlope,
      depthResiliency,
      rangePosPct: an.structure.position_pct,
      displacements: an.structure.displacement_series,
      nowIso: bars.length ? bars[bars.length - 1].timestamp : new Date().toISOString(),
    });
    const candleAttributions = buildCandleAttributions({
      bars: bars.slice(-140),
      swings: an.structure.swings as Array<{ time: string; type: string; price: number }>,
      sweeps: an.structure.sweeps as Array<{ time?: string; bar_start?: string; event: string; level?: number }>,
      breaks: an.structure.breaks as Array<{ time: string; event: string; price: number }>,
      zones: zoneLifecycles.slice(-12),
      nowIso: new Date().toISOString(),
    });
    const holdoutValidations = this.provisionalPatterns.map((p) =>
      validateProvisionalPattern(p, rawRelEvents.slice(-20), rawRelEvents)
    );
    const separatedZoneLifecycles = splitSeparatedZones(zoneLifecycles);
    const unknownReasons: string[] = [
      ...(an.cross_market.unknown_feeds || []),
      ...(!hasGreeks ? ["OPTION_GREEKS"] : []),
      ...(an.futures_flow.depth === null ? ["FUTURES_MODE3_DEPTH"] : []),
      ...(an.options.iv_percentile == null ? ["IV_PERCENTILE_HISTORY"] : []),
      ...(!extFeeds.event_calendar.available ? ["EVENT_CALENDAR"] : []),
      ...(matched.calibrations.some((c) => c.probability_status === "UNKNOWN")
        ? ["UNSPECIFIED_OR_SMALL_SAMPLE_SCENARIO_PROBS"]
        : []),
    ];
    const evidenceSummary = {
      observed:
        (an.spot_ltp != null ? 1 : 0) +
        (an.futures_ltp != null ? 1 : 0) +
        (an.futures_flow.oi != null ? 1 : 0) +
        (an.futures_flow.depth !== null ? 1 : 0) +
        an.options.chain.length +
        extFeeds.observed_count +
        obsConstituents,
      derived:
        an.structure.swings.length +
        an.structure.breaks.length +
        an.structure.sweeps.length +
        zoneLifecycles.length +
        liquidityLevels.length +
        (an.futures_flow.vwap != null ? 1 : 0) +
        (an.volatility.atr != null ? 1 : 0),
      proxy:
        (an.futures_flow.trade_side_method === "PROXY" ? 1 : 0) +
        (an.futures_flow.footprint_proxy.length > 0 ? 1 : 0) +
        (an.futures_flow.volume_profile.total_volume > 0 ? 1 : 0),
      hypothesis:
        matched.competing_hypotheses.length +
        fourFamilies.filter((f) => f.state !== "UNRESOLVED").length,
      unknown: unknownReasons.length,
      unknown_reasons: unknownReasons,
    };

    const intelPayload = {
      generated_at: new Date().toISOString(),
      snapshot_meta: dec.snapshot_meta || {
        snapshot_version: `${CODE_VERSION}@${cfg.version}#v${this.dataMutationVersion}`,
        snapshot_generated_at: new Date().toISOString(),
        underlying,
        timeframe: tf,
      },
      underlying,
      timeframe: tf,
      scoped_contracts: an.scoped_contracts,
      implementation_priorities: implementationPriorities,
      quality_gate: quality,
      capability_matrix: capabilityMatrix,
      quarantine: {
        count: this.quarantinedRecords.length,
        recent: this.quarantinedRecords.slice(-20),
      },
      bar_completeness: barCompleteness,
      late_revisions: this.barRevisions.slice(-15),
      liquidity_levels: liquidityLevels.slice(-16),
      protected_swings: an.structure.protected_swings,
      depth_resiliency: depthResiliency,
      order_flow_extras: {
        trade_side_method: an.futures_flow.trade_side_method,
        stacked_imbalance: an.futures_flow.stacked_imbalance,
        order_flow_divergence: an.futures_flow.order_flow_divergence,
      },
      market_impact: marketImpactRecords.slice(-10),
      behaviour_hypotheses: behaviourHypotheses,
      candle_attributions: candleAttributions.slice(-18),
      options_risk: an.options_risk,
      auction_context: an.structure.auction_context,
      volatility_regime: {
        state: an.volatility.volatility_regime_state,
        atr: an.volatility.atr,
        atr_5: an.volatility.atr_5,
        atr_ratio: an.volatility.atr_ratio,
        gap_range_expansion: an.volatility.gap_range_expansion,
      },
      expected_move: {
        pts: an.volatility.expected_move_daily,
        pct: an.volatility.expected_move_pct,
        status: an.volatility.expected_move_daily != null ? "DERIVED" : "UNKNOWN",
      },
      optional_configs: {
        event_calendar: loadEventCalendar(cfg),
        manual_labels: loadClassificationLabels(cfg),
        underlying_map: loadUnderlyingMapFile(cfg),
      },
      alert_ledger: alertLedger,
      alerts_paused: this.alertsPaused,
      four_families: fourFamilies,
      sweep_lifecycles: sweepLifecycles.slice(-10),
      zone_lifecycles: zoneLifecycles.slice(-12),
      fvg_lifecycles: separatedZoneLifecycles.fvg_zones.slice(-8),
      ob_lifecycles: separatedZoneLifecycles.ob_zones.slice(-8),
      overlapping_opposing_zones: overlappingOpposingZones,
      scenario_catalogue_count: SCENARIO_CATALOGUE.length,
      scenario_catalogue: SCENARIO_CATALOGUE,
      visual_reconciliations: evaluateVisualObservationReconciliations(matched.candidates, this.regimeTransitions.length),
      external_feeds: extFeeds,
      scenario_summary: scenarioDbSummary,
      saved_cases_count: scenarioDbSummary.total_cases,
      confirmed_cases_count: scenarioDbSummary.confirmed_count,
      active_candidates: matched.candidates,
      competing_hypotheses: matched.competing_hypotheses,
      adaptive_decision: tf === "5m" ? (dec.adaptive_decision ?? null) : this.getAdaptiveDecision(underlying, tf),
      threshold_calibration: this.getWalkForwardCalibration(underlying, tf),
      invalidated_history: invalidatedHistory,
      outcome_attributions: refreshedAttribs.slice(0, 40),
      provisional_discoveries: this.provisionalPatterns,
      holdout_validations: holdoutValidations,
      event_relationships: relationships.slice(-20),
      regime_transitions: this.regimeTransitions.slice(-20),
      probability_calibrations: matched.calibrations,
      no_lookahead_audit: audit,
      lifecycle_transitions: dbTransitions.slice(-25),
      audit_logs: db.loadAuditLogs(30),
      open_decisions: openDecisions,
      engine_contracts: ALL_ENGINE_CONTRACTS,
      evidence_summary: evidenceSummary,
      evidence_taxonomy: {
        OBSERVED: "Direct source field (Spot LTP, Futures Price/OI, Mode 3 Depth, Angel Greeks, Observed External Feeds)",
        DERIVED: "Deterministic mathematical output (Swings, CHoCH, ATR, RV, Basis, Outcomes)",
        PROXY: "Approximation when L3 tick aggressor is unavailable (Bar-close CVD & Volume Profile)",
        HYPOTHESIS: "Competing research interpretation (4 Families, Scenario Candidates)",
        UNKNOWN: "Missing/unentitled data (Unconfigured GIFT NIFTY/Macro/Calendar, Rho, small-sample IV%/probability)",
      },
    };
    const intelInst = an.instrument || `${underlying}-${an.primary_asset}`;
    const intelEndIso = new Date().toISOString();
    this.noteEngineExecution("E02", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E21", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E28", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E29", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    if (this.provisionalPatterns.length > 0) {
      this.noteEngineExecution("E30", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    }
    this.noteEngineExecution("E31", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E32", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E33", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E34", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });
    this.noteEngineExecution("E35", audit.passed, {
      instrument_id: intelInst,
      asset_class: an.primary_asset,
      timeframe: tf,
      end_time: intelEndIso,
      error: audit.passed ? undefined : `No-lookahead violations: ${audit.violations.length}`,
    });
    this.noteEngineExecution("E36", true, { instrument_id: intelInst, asset_class: an.primary_asset, timeframe: tf, end_time: intelEndIso });

    this.scenarioIntelCache.set(`${underlying}:${tf}`, {
      key: intelKey,
      cachedAtMs: Date.now(),
      value: intelPayload,
    });
    return intelPayload;
  }

  getPaperSimulation(
    underlying: UnderlyingSymbol = "BANKNIFTY",
    tf: TimeframeKey = "5m",
    variant: ResearchExecutionVariant = "CLOSE_CONFIRMATION",
    includeVariantComparison = false
  ) {
    const cfg = loadConfig();
    const nearFut = this.resolveNearFuturesContract(underlying);
    const futBars = !nearFut.expired
      ? this.getBarsForTimeframe(underlying, "FUTURES", tf, nearFut.instrument)
      : [];
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const useFut = !nearFut.expired && futBars.length > 0;
    const bars = useFut ? futBars : spotBars;
    const expStr = nearFut.expiry;
    const dte = nearFut.dte;
    const simReport = runChronologicalPaperSimulation(bars, {
      underlying,
      instrument: useFut ? nearFut.instrument : `${underlying}-SPOT`,
      asset_class: useFut ? "FUTURES" : "SPOT",
      timeframe: tf,
      variant,
      lot_size: useFut ? nearFut.meta?.lot_size ?? null : null,
      slippage_points: this.riskSettings.slippage_per_unit ?? (underlying === "BANKNIFTY" ? 2.0 : 1.0),
      swing_lookback: cfg.swing_lookback,
      expiry_context: useFut && expStr
        ? `${expStr}${dte != null ? ` (DTE ${dte}${dte === 0 ? ", EXPIRY_DAY" : ""})` : ""}`
        : nearFut.expired
        ? `SPOT_FALLBACK (FUTURES ${nearFut.instrument} EXPIRED)`
        : "SPOT_FALLBACK (NO_FUTURES_BARS)",
      include_variant_comparison: includeVariantComparison,
    });

    // Idempotently persist resolved simulated paper trades into Phase 5/22 paper_ledger
    const resolvedTrades = (simReport.trades || []).slice(-25);
    for (const tr of resolvedTrades) {
      const tradeHash = crypto
        .createHash("sha1")
        .update(`${simReport.instrument}|${tf}|${variant}|${tr.signal_time}|${tr.direction}`)
        .digest("hex")
        .slice(0, 14);
      const lotMult = useFut ? (nearFut.meta?.lot_size ?? 1) : 1;
      db.insertPaperLedger({
        trade_id: `PPR_${tradeHash}`,
        signal_id: `SIG_${tradeHash}`,
        instrument: simReport.instrument || (useFut ? nearFut.instrument : `${underlying}-SPOT`),
        asset_class: simReport.asset_class || (useFut ? "FUTURES" : "SPOT"),
        direction: tr.direction,
        entry_time: tr.signal_time,
        entry_price: tr.simulated_fill_price,
        exit_time: tr.exit_time,
        exit_price: tr.exit_price,
        pnl_points: tr.net_points,
        pnl_amount: Math.round(tr.net_points * lotMult * 100) / 100,
        outcome: tr.outcome,
        lifecycle_state:
          tr.outcome === "TARGET"
            ? "CLOSED_WIN"
            : tr.outcome === "INVALIDATED"
            ? "CLOSED_LOSS"
            : "EXPIRED",
        metadata_json: JSON.stringify({
          timeframe: tf,
          variant,
          split: tr.split,
          signal_price: tr.signal_price,
          reference_entry_price: tr.reference_entry_price,
          simulated_fill_price: tr.simulated_fill_price,
          spread_cost: tr.spread_cost,
          fee_cost: tr.fee_cost,
          slippage_cost: tr.slippage_cost,
        }),
      });
    }

    return simReport;
  }

  runReplayAndAudit(underlying: UnderlyingSymbol = "BANKNIFTY", tf: TimeframeKey = "5m") {
    const cfg = loadConfig();
    const nearFut = this.resolveNearFuturesContract(underlying);
    const futBars = !nearFut.expired
      ? this.getBarsForTimeframe(underlying, "FUTURES", tf, nearFut.instrument)
      : [];
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const useFut = !nearFut.expired && futBars.length > 0;
    const bars = useFut ? futBars : spotBars;
    const replaySlice = bars.slice(-500);
    const replay = runDeterministicReplayCheck(replaySlice, cfg);
    const versionComparison = runReplayVersionComparison(replaySlice, cfg, {
      ...cfg,
      version: `${cfg.version}-alt`,
      sweep_followup_bars: Math.max(2, cfg.sweep_followup_bars + 2),
    });
    const replayAsset: "FUTURES" | "SPOT" = useFut ? "FUTURES" : "SPOT";
    const an = this.getIndexAnalytics(underlying, tf, replayAsset, replayAsset === "FUTURES" ? nearFut.instrument : undefined);
    const simPaper = runChronologicalPaperSimulation(replaySlice, {
      underlying,
      instrument: replayAsset === "FUTURES" ? nearFut.instrument : `${underlying}-SPOT`,
      asset_class: replayAsset,
      timeframe: tf,
      variant: "CLOSE_CONFIRMATION",
      lot_size: replayAsset === "FUTURES" ? nearFut.meta?.lot_size ?? null : null,
      slippage_points: this.riskSettings.slippage_per_unit ?? (underlying === "BANKNIFTY" ? 2.0 : 1.0),
      swing_lookback: cfg.swing_lookback,
    });
    const auditBars = replaySlice;
    const firstBarMs = auditBars.length ? Date.parse(auditBars[0].timestamp) : Number.NEGATIVE_INFINITY;
    const lastBarMs = auditBars.length ? Date.parse(auditBars[auditBars.length - 1].timestamp) : Number.POSITIVE_INFINITY;
    const allAttribs = db.loadOutcomeAttributions(400);
    const scopedAttribs = auditBars.length
      ? allAttribs.filter((a) => {
          const sMs = Date.parse(a.signal_time);
          return Number.isFinite(sMs) && sMs >= firstBarMs && sMs <= lastBarMs;
        })
      : [];
    const audit = runNoLookaheadAudit({
      bars: auditBars,
      swings: an.structure.swings as Array<{ time: string; price: number; type: string }>,
      transitions: this.lifecycleTransitions.length ? this.lifecycleTransitions : db.loadLifecycleTransitions(100),
      swingLookback: cfg.swing_lookback,
      attributions: scopedAttribs,
      paperTrades: simPaper.trades,
    });
    db.appendAuditLog({
      engine_id: "E25_E35_REPLAY_AUDIT",
      action: "REPLAY_AND_AUDIT",
      code_version: CODE_VERSION,
      config_version: cfg.version,
      detail: JSON.stringify({ target: `${underlying}:${tf}`, deterministic: replay.deterministic, audit_passed: audit.passed, violations: audit.violations.length }),
    });
    logEvent("AUDIT", "E25_E35", "Executed deterministic replay and no-lookahead audit", {
      underlying,
      tf,
      deterministic: replay.deterministic,
      audit_passed: audit.passed,
    });
    const replayInst = useFut ? nearFut.instrument : `${underlying}-SPOT`;
    const adaptiveReplay = runAdaptiveHistoricalReplay({
      underlying,
      instrument: replayInst,
      assetClass: replayAsset,
      timeframe: tf,
      bars: bars.slice(-300),
      mtfRows: an.multi_timeframe,
      configVersion: cfg.version,
      swingLookback: cfg.swing_lookback,
      slippagePoints: this.riskSettings.slippage_per_unit ?? (underlying === "BANKNIFTY" ? 2.0 : 1.0),
    });
    const replayAssetCls = replayAsset;
    if (bars.length > 0) {
      this.noteEngineExecution("E25", replay.deterministic, {
        instrument_id: replayInst,
        asset_class: replayAssetCls,
        timeframe: tf,
        error: replay.deterministic ? undefined : "Non-deterministic replay divergence",
      });
      this.noteEngineExecution("E35", audit.passed, {
        instrument_id: replayInst,
        asset_class: replayAssetCls,
        timeframe: tf,
        error: audit.passed ? undefined : `No-lookahead audit violations (${audit.violations.length})`,
      });
    }
    return {
      generated_at: new Date().toISOString(),
      underlying,
      timeframe: tf,
      config_version: cfg.version,
      config_hash: cfg.config_hash,
      audit_status:
        replay.bars_replayed === 0
          ? "INCOMPLETE"
          : replay.audit_status === "PASS" && audit.passed
          ? "PASS"
          : "FAILED",
      bars_replayed: replay.bars_replayed,
      data_range: replay.data_range,
      replay,
      version_comparison: versionComparison,
      no_lookahead_audit: audit,
      adaptive_replay: adaptiveReplay,
    };
  }

  exportDatasetBundle(underlying: UnderlyingSymbol = "BANKNIFTY", tf: TimeframeKey = "5m") {
    const cfg = loadConfig();
    fs.mkdirSync(EXPORTS_DIR, { recursive: true });
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const futBars = this.getBarsForTimeframe(underlying, "FUTURES", tf);
    const bars = futBars.length ? futBars : spotBars;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const bundleName = `bnf_bundle_${underlying}_${tf}_${stamp}.json`;
    const bundlePath = path.join(EXPORTS_DIR, bundleName);
    const payload = {
      schema_version: "1.0.0",
      exported_at: new Date().toISOString(),
      underlying,
      timeframe: tf,
      config_version: cfg.version,
      config_hash: cfg.config_hash,
      source: futBars.length ? "FUTURES_AND_SPOT" : spotBars.length ? "SPOT_ONLY" : "EMPTY",
      spot_bars: spotBars,
      futures_bars: futBars,
      research_events: this.researchEvents.slice(-500),
      lifecycle_transitions: this.lifecycleTransitions.slice(-200),
      evidence_taxonomy: ["OBSERVED", "DERIVED", "PROXY", "HYPOTHESIS", "UNKNOWN"],
    };
    const serialized = JSON.stringify(payload, null, 2);
    const sha256 = crypto.createHash("sha256").update(serialized).digest("hex");
    fs.writeFileSync(bundlePath, serialized, { encoding: "utf-8", mode: 0o600 });
    const manifest = {
      bundle_file: bundleName,
      bundle_path: bundlePath,
      manifest_path: `${bundlePath}.manifest.json`,
      sha256,
      source: payload.source,
      underlying,
      timeframe: tf,
      row_count: {
        spot_bars: spotBars.length,
        futures_bars: futBars.length,
        research_events: payload.research_events.length,
      },
      date_range: {
        from: bars.length ? bars[0].timestamp : null,
        to: bars.length ? bars[bars.length - 1].timestamp : null,
      },
      size_bytes: Buffer.byteLength(serialized, "utf-8"),
      created_at: payload.exported_at,
    };
    fs.writeFileSync(manifest.manifest_path, JSON.stringify(manifest, null, 2), { encoding: "utf-8", mode: 0o600 });
    logEvent("INFO", "E26_EXPORT", "Exported signed dataset replay bundle", {
      bundle: bundleName,
      sha256,
      size_bytes: manifest.size_bytes,
    });
    return manifest;
  }

  listExportBundles() {
    if (!fs.existsSync(EXPORTS_DIR)) return [];
    try {
      const files = fs.readdirSync(EXPORTS_DIR).filter((f) => f.endsWith(".manifest.json")).sort().reverse();
      return files.slice(0, 20).map((f) => safeReadJson<Record<string, unknown>>(path.join(EXPORTS_DIR, f))).filter(Boolean);
    } catch {
      return [];
    }
  }

  private getDirectorySizeBytes(dirPath: string): number {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    try {
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) total += this.getDirectorySizeBytes(full);
        else if (entry.isFile()) total += fs.statSync(full).size;
      }
    } catch {
      // ignore
    }
    return total;
  }

  getSystemResources(forceRefresh = false) {
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const nowMs = Date.now();
    const cpuCores = Math.max(1, os.cpus().length);

    // Cache SQLite integrity_check + recursive storage tree walk for 30s to avoid burning CPU on every UI poll
    if (!forceRefresh && this.integrityDiskCache && nowMs - this.integrityDiskCache.checkedAtMs < 30_000) {
      // keep cached integrity & diskBytes
    } else {
      const integrity = db.integrityCheck();
      const diskBytes =
        this.getDirectorySizeBytes(DATA_DIR) +
        this.getDirectorySizeBytes(path.join(ROOT, "logs")) +
        this.getDirectorySizeBytes(EXPORTS_DIR);
      this.integrityDiskCache = {
        checkedAtMs: nowMs,
        integrity,
        diskBytes,
      };
    }

    const integrity = this.integrityDiskCache.integrity;
    const rssMb = Math.round((mem.rss / 1024 / 1024) * 100) / 100;
    const diskBytes = this.integrityDiskCache.diskBytes;
    const diskMb = Math.round((diskBytes / 1024 / 1024) * 100) / 100;
    const rawPct = Math.round((this.rawEvents.length / MAX_RAW_EVENTS) * 100);
    const depthPct = Math.round((this.depthEvents.length / MAX_DEPTH_EVENTS) * 100);
    const researchPct = Math.round((this.researchEvents.length / MAX_RESEARCH_EVENTS) * 100);

    // Real interval-delta process CPU% normalized across CPU cores (avoids permanent 100% lock from startup burst)
    const elapsedWallMs = nowMs - this.lastCpuWallMs;
    if (elapsedWallMs >= 250) {
      const deltaCpu = process.cpuUsage(this.lastCpuSample);
      const deltaUs = deltaCpu.user + deltaCpu.system;
      const capacityUs = elapsedWallMs * 1000 * cpuCores;
      const pct = capacityUs > 0 ? (deltaUs / capacityUs) * 100 : 0;
      this.lastCpuPct = Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
      this.lastCpuSample = cpu;
      this.lastCpuWallMs = nowMs;
    }

    const uptimeSec = Math.max(1, process.uptime());
    const cpuPct = this.lastCpuPct;
    const loadAvg = os.loadavg().map((v) => Math.round(v * 100) / 100);

    return {
      checked_at: new Date(nowMs).toISOString(),
      node_version: process.version,
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      uptime_seconds: Math.round(uptimeSec),
      memory_mb: {
        rss: rssMb,
        heap_used: Math.round((mem.heapUsed / 1024 / 1024) * 100) / 100,
        heap_total: Math.round((mem.heapTotal / 1024 / 1024) * 100) / 100,
        system_total: Math.round((os.totalmem() / 1024 / 1024) * 100) / 100,
        system_free: Math.round((os.freemem() / 1024 / 1024) * 100) / 100,
      },
      cpu_ms: {
        user: Math.round(cpu.user / 1000),
        system: Math.round(cpu.system / 1000),
      },
      cpu_metrics: {
        process_cpu_pct: cpuPct,
        load_avg_1m: loadAvg[0] ?? 0,
        load_avg_5m: loadAvg[1] ?? 0,
        cpu_cores: cpuCores,
        sampling_window_ms: Math.max(250, elapsedWallMs),
      },
      sqlite_integrity: integrity,
      queues: {
        raw_events: this.rawEvents.length,
        research_events: this.researchEvents.length,
        depth_events: this.depthEvents.length,
        active_signals: this.activeSignals.length,
        lifecycle_transitions: this.lifecycleTransitions.length,
      },
      queue_bounds: {
        raw_events: { count: this.rawEvents.length, limit: MAX_RAW_EVENTS, pct: rawPct },
        depth_events: { count: this.depthEvents.length, limit: MAX_DEPTH_EVENTS, pct: depthPct },
        research_events: { count: this.researchEvents.length, limit: MAX_RESEARCH_EVENTS, pct: researchPct },
      },
      quarantined_count: this.quarantinedRecords.length,
      late_bar_revisions: this.barRevisions.length,
      watermarks: {
        rss_mb: rssMb,
        rss_warn_mb: RSS_WARN_MB,
        ram_budget_target_mb: 4096,
        windows_host_ram_budget_mb: 8192,
        ram_within_4gb_target: rssMb < 2048,
        ram_within_8gb_target: rssMb < 6144,
        disk_used_mb: diskMb,
        disk_warn_mb: DISK_WARN_MB,
        max_replay_batch_bars: 2000,
        backpressure_status: rawPct >= 90 || depthPct >= 90 ? "BACKPRESSURE_ACTIVE" : "NORMAL",
        status: rssMb > RSS_WARN_MB || diskMb > DISK_WARN_MB ? "WARN" : "OK",
      },
      sqlite_storage: db.getStorageStats(),
      recent_logs: getRecentLogs(30),
    };
  }

  private runScenarioScanOnBars(
    label: string,
    underlying: UnderlyingSymbol,
    tf: TimeframeKey,
    bars: RawRow[],
    force = false
  ): { casesSaved: number; attributionsSaved: number } {
    if (bars.length < 38) return { casesSaved: 0, attributionsSaved: 0 };
    const cacheKey = `${label}:${tf}:${bars.length}:${bars[bars.length - 1]?.timestamp || ""}`;
    if (!force && this.historicalScenariosSynced.has(cacheKey)) {
      return { casesSaved: 0, attributionsSaved: 0 };
    }
    this.historicalScenariosSynced.add(cacheKey);
    if (this.historicalScenariosSynced.size > 120) {
      this.historicalScenariosSynced.clear();
    }

    const cfg = loadConfig();
    const lb = cfg.swing_lookback || 3;
    const horizon = 12;
    const scanSlice = bars.slice(-220);
    const maxEnd = scanSlice.length - horizon - 1;
    if (maxEnd <= 25) return { casesSaved: 0, attributionsSaved: 0 };

    const step = Math.max(4, Math.floor((maxEnd - 25) / 22));
    const qualityHealthy = evaluateQualityGate({
      rows: [],
      lastQuoteIso: scanSlice[scanSlice.length - 1].timestamp,
      lastDepthIso: null,
      hasGreeks: false,
      nowMs: Date.parse(scanSlice[scanSlice.length - 1].timestamp),
    });

    const casesToSave: ReturnType<typeof matchScenariosAndCompete>["candidates"] = [];
    const attribsToSave: NonNullable<ReturnType<typeof attributeCaseOutcome>>[] = [];
    const runningAttribs = db
      .loadOutcomeAttributions(400)
      .filter((a) => !String(a.regime_tag || "").startsWith("SYNTHETIC_BENCHMARK"));
    const lastAttrBarByScenario = new Map<string, number>();

    for (let idx = 25; idx <= maxEnd; idx += step) {
      const prefix = scanSlice.slice(Math.max(0, idx - 80), idx + 1);
      const st = evaluateStructureWithProtectedSwings(prefix, lb);
      const swp = evaluateSweepLifecycle(prefix, lb, cfg.sweep_followup_bars);
      const zns = evaluateZoneLifecycles(prefix, 60, {
        fvgMinGap: cfg.fvg_min_gap,
        obMinimumBody: cfg.ob_minimum_body,
      });
      const atrLocal = computeTrueRangeAtr(prefix, 20, prefix.length - 1);
      const disp = prefix.slice(-10).map((b) => {
        const r = (b.high ?? b.close) - (b.low ?? b.close);
        return {
          ratio: atrLocal > 0 ? round2(r / atrLocal) : 0,
          dir: b.close >= (b.open ?? b.close) ? 1 : -1,
          is_displacement: atrLocal > 0 && r > atrLocal * cfg.displacement_range_multiple,
        };
      });
      const hi = Math.max(...prefix.map((b) => b.high ?? b.close));
      const lo = Math.min(...prefix.map((b) => b.low ?? b.close));
      const lastC = prefix[prefix.length - 1];
      const lastCMs = Date.parse(lastC.timestamp);
      const posPct = hi > lo ? round2(((lastC.close - lo) / (hi - lo)) * 100) : 50;
      const earlyClose = prefix[Math.max(0, prefix.length - 15)].close;
      const htfGuess: "BULLISH" | "BEARISH" | "NEUTRAL" =
        lastC.close > earlyClose * 1.0015 ? "BULLISH" : lastC.close < earlyClose * 0.9985 ? "BEARISH" : "NEUTRAL";

      const causalAttribs = runningAttribs
        .filter((a) => {
          const rMs = Date.parse(a.resolved_at);
          return Number.isFinite(rMs) && Number.isFinite(lastCMs) && rMs <= lastCMs;
        })
        .slice(-400);

      const matched = matchScenariosAndCompete({
        underlying,
        timeframe: tf,
        nowIso: lastC.timestamp,
        htfTrend: htfGuess,
        quality: qualityHealthy,
        sweeps: swp.map((s) => ({
          time: s.breach_time,
          event: s.direction === "BULLISH" ? "SSL_SWEEP" : "BSL_SWEEP",
          direction: s.direction,
          level: s.reference_level,
        })),
        breaks: st.breaks.map((b) => ({
          time: b.time,
          event: b.event,
          reference: b.reference,
          price: b.price,
        })),
        zones: zns.map((z) => ({
          time: z.origin_time,
          zone_type: z.zone_type,
          lower: z.lower,
          upper: z.upper,
          status: z.lifecycle_state,
        })),
        displacements: disp,
        lastPrice: lastC.close,
        hasDepth: false,
        hasGreeks: false,
        oiPcr: null,
        cvdSlope: 0,
        priceChangeWindow: round2(lastC.close - prefix[Math.max(0, prefix.length - 6)].close),
        rangePosPct: posPct,
        attributions: causalAttribs,
        includeSynthetic: false,
        protectedHigh: st.latest_protected_high?.price ?? null,
        protectedLow: st.latest_protected_low?.price ?? null,
      });

      const regimeTag = `${htfGuess}_${label}_${tf}`;
      for (const c of matched.candidates.slice(0, 6)) {
        casesToSave.push(c);
        const prevIdx = lastAttrBarByScenario.get(c.scenario_id) ?? Number.NEGATIVE_INFINITY;
        if (idx - prevIdx >= horizon) {
          const attr = attributeCaseOutcome(c, scanSlice, horizon, regimeTag);
          if (attr && attr.outcome_label !== "UNRESOLVED") {
            lastAttrBarByScenario.set(c.scenario_id, idx);
            attribsToSave.push(attr);
            runningAttribs.push(attr);
          }
        }
      }
    }

    if (casesToSave.length) {
      db.saveScenarioCases(casesToSave);
    }
    if (attribsToSave.length) {
      db.saveOutcomeAttributions(attribsToSave);
    }
    return { casesSaved: casesToSave.length, attributionsSaved: attribsToSave.length };
  }

  syncScenariosFromHistoryAndLive(underlying: UnderlyingSymbol = "BANKNIFTY", tf: TimeframeKey = "5m", force = false): void {
    const futBars = this.getBarsForTimeframe(underlying, "FUTURES", tf);
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const primaryBars = futBars.length >= 38 ? futBars : spotBars;
    if (primaryBars.length >= 38) {
      this.runScenarioScanOnBars(primaryBars[0]?.instrument || `${underlying}-SPOT`, underlying, tf, primaryBars, force);
    }
    // Also detect and persist scenarios for loaded Cash Equity stocks (starter + queued NIFTY 500 batch)
    for (const s of STARTER_CONSTITUENT_STOCKS) {
      const eqSym: UnderlyingSymbol = s.bnfWeight > 0 ? "BANKNIFTY" : "NIFTY";
      const eqBars = this.getBarsForTimeframe(eqSym, "EQUITY", "5m", s.instrument);
      if (eqBars.length >= 38) {
        this.runScenarioScanOnBars(s.instrument, eqSym, "5m", eqBars, force);
      }
    }
    const extraEqCount = Object.keys(this.mtfHistory).filter((k) => k.endsWith("-EQ")).length;
    if (force || extraEqCount > STARTER_CONSTITUENT_STOCKS.length) {
      this.runNifty500QueuedBatch({ batchSize: 25, syncScenarios: true });
    }
  }

  private analyzeSingleEquityStock(cfg: typeof STARTER_CONSTITUENT_STOCKS[number]): {
    snapshot: ConstituentStockSnapshot;
    lastPrice: number | null;
    atr5m: number | null;
  } {
    const nowMs = Date.now();
    const liveQ = this.liveLatest.find((q) => q.instrument === cfg.instrument);
    const eqSym: UnderlyingSymbol = cfg.bnfWeight > 0 ? "BANKNIFTY" : "NIFTY";
    const bars5m = this.getBarsForTimeframe(eqSym, "EQUITY", "5m", cfg.instrument);
    const bars1d =
      this.mtfHistory[cfg.instrument]?.["1D"] ||
      db.loadHistoryCandles(cfg.instrument, "ONE_DAY")?.candles ||
      [];

    const last5 = bars5m.length ? bars5m[bars5m.length - 1] : null;
    const last1d = bars1d.length ? bars1d[bars1d.length - 1] : null;
    const prev1d = bars1d.length >= 2 ? bars1d[bars1d.length - 2] : null;

    // B2: Independent per-instrument freshness validation
    const liveQuoteIso = liveQ ? String(liveQ.receive_time || liveQ.timestamp || "") : "";
    const liveQuoteMs = liveQuoteIso ? Date.parse(liveQuoteIso) : NaN;
    const quoteAgeSeconds =
      liveQ && Number.isFinite(liveQuoteMs)
        ? Math.max(0, Math.round((nowMs - liveQuoteMs) / 1000))
        : null;
    const hasHistoricalBars = bars5m.length > 0 || bars1d.length > 0;
    const quoteFreshness: PerInstrumentFreshnessState =
      liveQ && quoteAgeSeconds != null
        ? quoteAgeSeconds <= STALE_AFTER_SECONDS
          ? "LIVE_FRESH"
          : "LIVE_STALE"
        : liveQ
        ? "LIVE_STALE"
        : hasHistoricalBars
        ? "HISTORICAL_RESEARCH"
        : "UNAVAILABLE";
    const researchMode: "LIVE" | "HISTORICAL" | "UNAVAILABLE" =
      quoteFreshness === "LIVE_FRESH"
        ? "LIVE"
        : quoteFreshness === "LIVE_STALE" || quoteFreshness === "HISTORICAL_RESEARCH"
        ? "HISTORICAL"
        : "UNAVAILABLE";

    const lastPrice =
      liveQ?.last_price != null && Number.isFinite(Number(liveQ.last_price))
        ? round2(Number(liveQ.last_price))
        : last5?.close != null
        ? round2(last5.close)
        : last1d?.close != null
        ? round2(last1d.close)
        : null;
    const prevClose = prev1d?.close != null ? round2(prev1d.close) : null;
    const sessionStartBar =
      bars5m.length >= 2
        ? bars5m.find((b) => {
            const dPrev = bars5m[bars5m.length - 1]?.timestamp?.slice(0, 10);
            return dPrev ? String(b.timestamp).startsWith(dPrev) : false;
          }) || bars5m[0]
        : null;
    const refClose = prevClose ?? (sessionStartBar?.open != null ? round2(sessionStartBar.open) : null);
    const dayChangePct =
      lastPrice != null && refClose != null && refClose > 0
        ? round2(((lastPrice - refClose) / refClose) * 100)
        : null;
    const trendBias: ConstituentStockSnapshot["trend_bias"] =
      dayChangePct == null
        ? "UNKNOWN"
        : dayChangePct > 0.15
        ? "BULLISH"
        : dayChangePct < -0.15
        ? "BEARISH"
        : "NEUTRAL";

    let atr5m: number | null = null;
    let activeScenario: string | null = null;
    let scenarioState: string | null = null;
    let signalVerdict: ConstituentStockSnapshot["signal_verdict"] = lastPrice != null ? "WATCH" : "UNAVAILABLE";
    let signalPlan: ConstituentStockSnapshot["signal_plan"] = null;
    const qualifyingEvidence: NonNullable<ConstituentStockSnapshot["qualifying_evidence"]> = [];
    const contradictoryEvidence: NonNullable<ConstituentStockSnapshot["contradictory_evidence"]> = [];
    let signalEligibility: SignalEligibilityStatus = "NOT_ELIGIBLE";
    let eligibilityReasons: string[] = lastPrice != null ? ["NO_CONFIRMED_SETUP"] : ["NO_PRICE_DATA"];

    if (bars5m.length >= 12 && lastPrice != null && lastPrice > 0) {
      const rawAtr5m = computeTrueRangeAtr(bars5m, 14, bars5m.length - 1);
      atr5m = rawAtr5m > 0 ? round2(rawAtr5m) : null;

      const st = evaluateStructureWithProtectedSwings(bars5m.slice(-80), 3);
      const swp = evaluateSweepLifecycle(bars5m.slice(-80), 3, 6);
      const zns = evaluateZoneLifecycles(bars5m.slice(-80), 40);
      const recentBreaks = st.breaks.slice(-5);
      const recentSweeps = swp.slice(-5);
      const latestBrk = recentBreaks[recentBreaks.length - 1];
      const latestBullBrk = [...recentBreaks].reverse().find((b) => b.direction === "BULLISH");
      const latestBearBrk = [...recentBreaks].reverse().find((b) => b.direction === "BEARISH");
      const latestBullSwp = [...recentSweeps].reverse().find((s) => s.direction === "BULLISH");
      const latestBearSwp = [...recentSweeps].reverse().find((s) => s.direction === "BEARISH");

      const lastBar5 = bars5m[bars5m.length - 1];
      const prevBar5 = bars5m.length >= 2 ? bars5m[bars5m.length - 2] : null;
      const candleOpen = lastBar5.open ?? lastBar5.close;
      const isBullCandle =
        lastBar5.close > candleOpen ||
        (lastBar5.close === candleOpen && prevBar5 != null && lastBar5.close > prevBar5.close);
      const isBearCandle =
        lastBar5.close < candleOpen ||
        (lastBar5.close === candleOpen && prevBar5 != null && lastBar5.close < prevBar5.close);
      const dispMultiple = atr5m && atr5m > 0 ? ((lastBar5.high ?? lastBar5.close) - (lastBar5.low ?? lastBar5.close)) / atr5m : 0;

      // B2: Only pass the instrument's actual quote timestamp (never fabricate nowIso)
      const qOk = evaluateQualityGate({
        rows: [],
        lastQuoteIso: quoteFreshness === "LIVE_FRESH" || quoteFreshness === "LIVE_STALE" ? (liveQuoteIso || null) : (last5?.timestamp || null),
        lastDepthIso: null,
        hasGreeks: false,
      });
      const sc = matchScenariosAndCompete({
        underlying: cfg.bnfWeight > 0 ? "BANKNIFTY" : "NIFTY",
        timeframe: "5m",
        nowIso: last5?.timestamp || liveQuoteIso || new Date().toISOString(),
        htfTrend: trendBias === "UNKNOWN" ? "NEUTRAL" : trendBias,
        quality: qOk,
        sweeps: recentSweeps.map((s) => ({
          time: s.breach_time,
          event: s.direction === "BULLISH" ? "SSL_SWEEP" : "BSL_SWEEP",
          direction: s.direction,
          level: s.reference_level,
        })),
        breaks: recentBreaks.map((b) => ({
          time: b.time,
          event: b.event,
          reference: b.reference,
          price: b.price,
        })),
        zones: zns.slice(-6).map((z) => ({
          time: z.origin_time,
          zone_type: z.zone_type,
          lower: z.lower,
          upper: z.upper,
          status: z.lifecycle_state,
        })),
        displacements: [{ ratio: round2(dispMultiple), dir: isBullCandle ? 1 : isBearCandle ? -1 : 0, is_displacement: dispMultiple >= 1.35 }],
        lastPrice,
        hasDepth: false,
        hasGreeks: false,
        oiPcr: null,
        cvdSlope: 0,
        rangePosPct: 50,
        attributions: [],
      });
      const topSc = sc.candidates[0];
      if (topSc) {
        activeScenario = `${topSc.scenario_id} · ${topSc.name}`;
        scenarioState = topSc.lifecycle_state;
      }

      // B1: Separate qualifying bullish & bearish evidence; preserve contradictory evidence; never justify a bullish signal with bearish BOS/CHoCH
      const timeOf = (ts: string | undefined): number => {
        const ms = ts ? Date.parse(ts) : NaN;
        return Number.isFinite(ms) ? ms : 0;
      };
      const bullBrkRecencyOk =
        Boolean(latestBullBrk) && (!latestBearBrk || timeOf(latestBullBrk!.time) >= timeOf(latestBearBrk.time));
      const bearBrkRecencyOk =
        Boolean(latestBearBrk) && (!latestBullBrk || timeOf(latestBearBrk!.time) >= timeOf(latestBullBrk.time));

      const bullSwpTime = latestBullSwp ? latestBullSwp.breach_time : undefined;
      const bearSwpTime = latestBearSwp ? latestBearSwp.breach_time : undefined;
      const bullSwpRecencyOk =
        Boolean(latestBullSwp) &&
        (!latestBearSwp || timeOf(bullSwpTime) >= timeOf(bearSwpTime)) &&
        (!latestBearBrk || timeOf(bullSwpTime) >= timeOf(latestBearBrk.time));
      const bearSwpRecencyOk =
        Boolean(latestBearSwp) &&
        (!latestBullSwp || timeOf(bearSwpTime) >= timeOf(bullSwpTime)) &&
        (!latestBullBrk || timeOf(bearSwpTime) >= timeOf(latestBullBrk.time));

      const bullEvidenceItems: NonNullable<ConstituentStockSnapshot["qualifying_evidence"]> = [];
      if (bullBrkRecencyOk && latestBullBrk) {
        bullEvidenceItems.push({
          type: latestBullBrk.event,
          direction: "BULLISH",
          timeframe: "5m",
          time: latestBullBrk.time,
          price: latestBullBrk.price,
        });
      }
      if (bullSwpRecencyOk && latestBullSwp && bullSwpTime) {
        bullEvidenceItems.push({
          type: "SSL_SWEEP",
          direction: "BULLISH",
          timeframe: "5m",
          time: bullSwpTime,
          price: latestBullSwp.reference_level,
        });
      }

      const bearEvidenceItems: NonNullable<ConstituentStockSnapshot["qualifying_evidence"]> = [];
      if (bearBrkRecencyOk && latestBearBrk) {
        bearEvidenceItems.push({
          type: latestBearBrk.event,
          direction: "BEARISH",
          timeframe: "5m",
          time: latestBearBrk.time,
          price: latestBearBrk.price,
        });
      }
      if (bearSwpRecencyOk && latestBearSwp && bearSwpTime) {
        bearEvidenceItems.push({
          type: "BSL_SWEEP",
          direction: "BEARISH",
          timeframe: "5m",
          time: bearSwpTime,
          price: latestBearSwp.reference_level,
        });
      }

      const latestBrkIsBear = latestBrk?.direction === "BEARISH";
      const latestBrkIsBull = latestBrk?.direction === "BULLISH";
      const bullHasContradiction = latestBrkIsBear || isBearCandle;
      const bearHasContradiction = latestBrkIsBull || isBullCandle;

      const bullConfirm =
        (trendBias === "BULLISH" || (dayChangePct != null && dayChangePct >= 0)) &&
        bullEvidenceItems.length > 0 &&
        isBullCandle &&
        !latestBrkIsBear;
      const bearConfirm =
        (trendBias === "BEARISH" || (dayChangePct != null && dayChangePct <= 0)) &&
        bearEvidenceItems.length > 0 &&
        isBearCandle &&
        !latestBrkIsBull;

      if (latestBullBrk && (bearConfirm || bullHasContradiction)) {
        contradictoryEvidence.push({
          type: latestBullBrk.event,
          direction: "BULLISH",
          timeframe: "5m",
          time: latestBullBrk.time,
          reason: `Latest bullish structure event (${latestBullBrk.event}) at ${latestBullBrk.time}`,
        });
      }
      if (latestBearBrk && (bullConfirm || bearHasContradiction)) {
        contradictoryEvidence.push({
          type: latestBearBrk.event,
          direction: "BEARISH",
          timeframe: "5m",
          time: latestBearBrk.time,
          reason: `Latest bearish structure event (${latestBearBrk.event}) at ${latestBearBrk.time}`,
        });
      }
      if (latestBullSwp && bearConfirm && bullSwpTime) {
        contradictoryEvidence.push({
          type: "SSL_SWEEP",
          direction: "BULLISH",
          timeframe: "5m",
          time: bullSwpTime,
          reason: `Opposing bullish sweep at ${bullSwpTime}`,
        });
      }
      if (latestBearSwp && bullConfirm && bearSwpTime) {
        contradictoryEvidence.push({
          type: "BSL_SWEEP",
          direction: "BEARISH",
          timeframe: "5m",
          time: bearSwpTime,
          reason: `Opposing bearish sweep at ${bearSwpTime}`,
        });
      }
      if (isBearCandle && bullEvidenceItems.length > 0 && !bearConfirm) {
        contradictoryEvidence.push({
          type: "BEARISH_CANDLE",
          direction: "BEARISH",
          timeframe: "5m",
          time: lastBar5.timestamp,
          reason: `Latest 5m bar closed bearish (${lastBar5.close} < ${candleOpen}), contradicting bullish confirmation`,
        });
      }
      if (isBullCandle && bearEvidenceItems.length > 0 && !bullConfirm) {
        contradictoryEvidence.push({
          type: "BULLISH_CANDLE",
          direction: "BULLISH",
          timeframe: "5m",
          time: lastBar5.timestamp,
          reason: `Latest 5m bar closed bullish (${lastBar5.close} > ${candleOpen}), contradicting bearish confirmation`,
        });
      }

      const eqTick = this.resolveTickSizeForInstrument(cfg.instrument, "EQUITY");
      const rawRisk = (atr5m ?? lastPrice * 0.004) * 1.4;
      const minEqRisk = Math.max(0.5, roundToTick(lastPrice * 0.0035, eqTick));
      const maxEqRisk = Math.max(minEqRisk + 1, roundToTick(lastPrice * 0.014, eqTick));
      const riskPts = round2(roundToTick(Math.min(maxEqRisk, Math.max(minEqRisk, rawRisk)), eqTick));

      if (bullConfirm && !bearConfirm) {
        const alignedBullSc = sc.candidates.find(
          (c) =>
            (c.direction === "BULLISH" || c.direction === "NEUTRAL") &&
            (c.lifecycle_state === "CONFIRMED-AS-RESEARCH" || c.lifecycle_state === "CANDIDATE")
        );
        const opposingBearSc = sc.candidates.find(
          (c) =>
            c.direction === "BEARISH" &&
            c.lifecycle_state === "CONFIRMED-AS-RESEARCH" &&
            !alignedBullSc
        );
        if (opposingBearSc) {
          contradictoryEvidence.push({
            type: opposingBearSc.scenario_id,
            direction: "BEARISH",
            timeframe: "5m",
            time: lastBar5.timestamp,
            reason: `Opposing ${opposingBearSc.scenario_id} (${opposingBearSc.name}) active against BUY setup`,
          });
          signalVerdict = "WATCH";
          signalEligibility = "NOT_ELIGIBLE";
          eligibilityReasons = ["OPPOSING_SCENARIO_CONFLICT"];
        } else {
          if (alignedBullSc) {
            activeScenario = `${alignedBullSc.scenario_id} · ${alignedBullSc.name}`;
            scenarioState = alignedBullSc.lifecycle_state;
          }
          signalVerdict = "BUY";
          qualifyingEvidence.push(...bullEvidenceItems);
          const primaryEv = bullEvidenceItems[0];
          const evTs = primaryEv?.time || lastBar5.timestamp;
          const sl = round2(roundToTick(lastPrice - riskPts, eqTick));
          const t1 = round2(roundToTick(lastPrice + riskPts * 1.5, eqTick));
          const sizing = calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "EQUITY",
            entry: lastPrice,
            stopLoss: sl,
            lotSize: 1,
            instrumentMetadataAvailable: true,
          });
          const eqMetaKnown = Boolean(
            this.instrumentMap[cfg.instrument] ||
              Object.values(this.instrumentMap).find((m) => m.instrument === cfg.instrument) ||
              liveQ
          );
          const elig = evaluateSignalEligibility({
            hasSetup: true,
            direction: "BULLISH",
            entry: lastPrice,
            stopLoss: sl,
            target1: t1,
            freshness: quoteFreshness,
            marketOpenOrStreamConfirmed: this.streamStatus.state === "CONNECTED" && quoteFreshness === "LIVE_FRESH",
            instrumentMetadataValid: eqMetaKnown,
            sizing,
          });
          signalEligibility = elig.status;
          eligibilityReasons = elig.reasons;
          const evLabel = bullEvidenceItems.map((e) => `${e.type.replace(/_/g, " ")} [${e.timeframe} @ ${e.time}]`).join(" + ");
          signalPlan = {
            direction: "BULLISH",
            entry: lastPrice,
            stop_loss: sl,
            target_1: t1,
            target_2: round2(roundToTick(lastPrice + riskPts * 2.0, eqTick)),
            target_3: round2(roundToTick(lastPrice + riskPts * 2.5, eqTick)),
            risk_points: riskPts,
            reward_ratio: 1.5,
            shares: sizing.quantity ?? 0,
            quantity_status: sizing.status,
            gross_risk_amount: sizing.gross_risk_amount,
            estimated_cost_amount: sizing.estimated_cost_amount,
            estimated_net_risk_amount: sizing.estimated_net_risk_amount,
            evidence_timestamp: evTs,
            evidence_timeframe: "5m",
            rationale: `${cfg.instrument} Cash Bullish (${evLabel}${activeScenario ? ` · ${activeScenario}` : ""}, Day ${dayChangePct != null ? `${dayChangePct >= 0 ? "+" : ""}${dayChangePct}%` : "--"}).`,
          };
        }
      } else if (bearConfirm && !bullConfirm) {
        const alignedBearSc = sc.candidates.find(
          (c) =>
            (c.direction === "BEARISH" || c.direction === "NEUTRAL") &&
            (c.lifecycle_state === "CONFIRMED-AS-RESEARCH" || c.lifecycle_state === "CANDIDATE")
        );
        const opposingBullSc = sc.candidates.find(
          (c) =>
            c.direction === "BULLISH" &&
            c.lifecycle_state === "CONFIRMED-AS-RESEARCH" &&
            !alignedBearSc
        );
        if (opposingBullSc) {
          contradictoryEvidence.push({
            type: opposingBullSc.scenario_id,
            direction: "BULLISH",
            timeframe: "5m",
            time: lastBar5.timestamp,
            reason: `Opposing ${opposingBullSc.scenario_id} (${opposingBullSc.name}) active against SELL setup`,
          });
          signalVerdict = "WATCH";
          signalEligibility = "NOT_ELIGIBLE";
          eligibilityReasons = ["OPPOSING_SCENARIO_CONFLICT"];
        } else {
          if (alignedBearSc) {
            activeScenario = `${alignedBearSc.scenario_id} · ${alignedBearSc.name}`;
            scenarioState = alignedBearSc.lifecycle_state;
          }
          signalVerdict = "SELL";
          qualifyingEvidence.push(...bearEvidenceItems);
          const primaryEv = bearEvidenceItems[0];
          const evTs = primaryEv?.time || lastBar5.timestamp;
          const sl = round2(roundToTick(lastPrice + riskPts, eqTick));
          const t1 = round2(roundToTick(lastPrice - riskPts * 1.5, eqTick));
          const sizing = calculateRiskSizing({
            settings: this.riskSettings,
            assetClass: "EQUITY",
            entry: lastPrice,
            stopLoss: sl,
            lotSize: 1,
            instrumentMetadataAvailable: true,
          });
          const eqMetaKnown = Boolean(
            this.instrumentMap[cfg.instrument] ||
              Object.values(this.instrumentMap).find((m) => m.instrument === cfg.instrument) ||
              liveQ
          );
          const elig = evaluateSignalEligibility({
            hasSetup: true,
            direction: "BEARISH",
            entry: lastPrice,
            stopLoss: sl,
            target1: t1,
            freshness: quoteFreshness,
            marketOpenOrStreamConfirmed: this.streamStatus.state === "CONNECTED" && quoteFreshness === "LIVE_FRESH",
            instrumentMetadataValid: eqMetaKnown,
            sizing,
          });
          signalEligibility = elig.status;
          eligibilityReasons = elig.reasons;
          const evLabel = bearEvidenceItems.map((e) => `${e.type.replace(/_/g, " ")} [${e.timeframe} @ ${e.time}]`).join(" + ");
          signalPlan = {
            direction: "BEARISH",
            entry: lastPrice,
            stop_loss: sl,
            target_1: t1,
            target_2: round2(roundToTick(lastPrice - riskPts * 2.0, eqTick)),
            target_3: round2(roundToTick(lastPrice - riskPts * 2.5, eqTick)),
            risk_points: riskPts,
            reward_ratio: 1.5,
            shares: sizing.quantity ?? 0,
            quantity_status: sizing.status,
            gross_risk_amount: sizing.gross_risk_amount,
            estimated_cost_amount: sizing.estimated_cost_amount,
            estimated_net_risk_amount: sizing.estimated_net_risk_amount,
            evidence_timestamp: evTs,
            evidence_timeframe: "5m",
            rationale: `${cfg.instrument} Cash Bearish (${evLabel}${activeScenario ? ` · ${activeScenario}` : ""}, Day ${dayChangePct != null ? `${dayChangePct >= 0 ? "+" : ""}${dayChangePct}%` : "--"}).`,
          };
        }
      } else {
        signalEligibility = "NOT_ELIGIBLE";
        eligibilityReasons = contradictoryEvidence.length
          ? ["CONTRADICTORY_STRUCTURE_OR_CANDLE_EVIDENCE"]
          : ["NO_QUALIFYING_DIRECTIONAL_EVIDENCE"];
      }
    }

    return {
      lastPrice,
      atr5m,
      snapshot: {
        symbol: cfg.symbol,
        instrument: cfg.instrument,
        exchange: "NSE",
        starter_weight_bnf_pct: cfg.bnfWeight,
        starter_weight_nifty_pct: cfg.niftyWeight,
        weight_method: "STARTER_WEIGHT_APPROX",
        last_price: lastPrice,
        prev_close: prevClose,
        day_change_pct: dayChangePct,
        volume:
          liveQ?.volume != null
            ? Number(liveQ.volume)
            : last5?.volume != null
            ? Number(last5.volume)
            : last1d?.volume != null
            ? Number(last1d.volume)
            : null,
        bars_5m_count: bars5m.length,
        bars_1d_count: bars1d.length,
        last_bar_time: liveQ?.timestamp ? String(liveQ.timestamp) : last5?.timestamp || last1d?.timestamp || null,
        trend_bias: trendBias,
        atr_5m: atr5m,
        active_scenario: activeScenario,
        scenario_state: scenarioState,
        signal_verdict: signalVerdict,
        quote_freshness: quoteFreshness,
        research_mode: researchMode,
        quote_timestamp: liveQuoteIso || last5?.timestamp || last1d?.timestamp || null,
        quote_age_seconds: quoteAgeSeconds,
        signal_eligibility: signalEligibility,
        eligibility_reasons: eligibilityReasons,
        qualifying_evidence: qualifyingEvidence,
        contradictory_evidence: contradictoryEvidence,
        signal_plan: signalPlan,
        status: lastPrice != null ? "OBSERVED" : "UNKNOWN",
      },
    };
  }

  private getEquityEvalConfigForMember(member: Nifty500MemberRecord): typeof STARTER_CONSTITUENT_STOCKS[number] {
    const starter = STARTER_CONSTITUENT_STOCKS.find((s) => s.symbol === member.nse_symbol || s.instrument === member.instrument);
    if (starter) return starter;
    return {
      symbol: member.nse_symbol,
      instrument: member.instrument || `${member.nse_symbol}-EQ`,
      bnfWeight: 0,
      niftyWeight: member.index_weight ?? 0,
    };
  }

  runNifty500QueuedBatch(opts?: {
    batchSize?: number;
    cursor?: number;
    syncScenarios?: boolean;
    reset?: boolean;
  }): Nifty500BatchRunSummary {
    const total = this.nifty500Members.length;
    const nowIso = new Date().toISOString();
    if (!total) {
      const empty: Nifty500BatchRunSummary = {
        run_at: nowIso,
        batch_size: 0,
        processed: 0,
        processed_symbols: [],
        start_cursor: 0,
        next_cursor: 0,
        total_universe: 0,
        evaluated_total: 0,
        coverage_pct: 0,
        actionable_signals: 0,
        scenarios_synced: 0,
      };
      this.nifty500LastBatchRun = empty;
      return empty;
    }

    const batchSize = Math.max(1, Math.min(500, Math.trunc(Number(opts?.batchSize ?? 25))));
    const startCursor = opts?.reset
      ? 0
      : typeof opts?.cursor === "number" && Number.isFinite(opts.cursor)
      ? Math.max(0, Math.trunc(opts.cursor) % total)
      : this.nifty500BatchCursor % total;

    const processedSymbols: string[] = [];
    let scenariosSynced = 0;
    const countToProcess = Math.min(batchSize, total);

    for (let offset = 0; offset < countToProcess; offset++) {
      const idx = (startCursor + offset) % total;
      const member = this.nifty500Members[idx];
      const cfg = this.getEquityEvalConfigForMember(member);
      const res = this.analyzeSingleEquityStock(cfg);
      this.nifty500EvaluatedByInstrument.set(cfg.instrument, {
        evaluated_at: nowIso,
        snapshot: res.snapshot,
      });
      processedSymbols.push(cfg.symbol);

      if (opts?.syncScenarios !== false) {
        const eqSym: UnderlyingSymbol = cfg.bnfWeight > 0 ? "BANKNIFTY" : "NIFTY";
        const eqBars = this.getBarsForTimeframe(eqSym, "EQUITY", "5m", cfg.instrument);
        if (eqBars.length >= 38) {
          this.runScenarioScanOnBars(cfg.instrument, eqSym, "5m", eqBars, false);
          scenariosSynced++;
        }
      }
    }

    const nextCursor = (startCursor + countToProcess) % total;
    this.nifty500BatchCursor = nextCursor;
    const actionableSignals = Array.from(this.nifty500EvaluatedByInstrument.values()).filter(
      (v) => (v.snapshot.signal_verdict === "BUY" || v.snapshot.signal_verdict === "SELL") && v.snapshot.signal_plan != null
    ).length;

    const summary: Nifty500BatchRunSummary = {
      run_at: nowIso,
      batch_size: countToProcess,
      processed: processedSymbols.length,
      processed_symbols: processedSymbols,
      start_cursor: startCursor,
      next_cursor: nextCursor,
      total_universe: total,
      evaluated_total: this.nifty500EvaluatedByInstrument.size,
      coverage_pct: round2((this.nifty500EvaluatedByInstrument.size / total) * 100),
      actionable_signals: actionableSignals,
      scenarios_synced: scenariosSynced,
    };
    this.nifty500LastBatchRun = summary;
    db.setKv("nifty500_batch_status", {
      next_cursor: nextCursor,
      last_batch_run: summary,
    });
    return summary;
  }

  getNifty500BatchStatus(): {
    total_universe: number;
    evaluated_count: number;
    coverage_pct: number;
    next_cursor: number;
    actionable_count: number;
    last_batch_run: Nifty500BatchRunSummary | null;
  } {
    const total = this.nifty500Members.length;
    const evaluatedCount = this.nifty500EvaluatedByInstrument.size;
    const actionableCount = Array.from(this.nifty500EvaluatedByInstrument.values()).filter(
      (v) => (v.snapshot.signal_verdict === "BUY" || v.snapshot.signal_verdict === "SELL") && v.snapshot.signal_plan != null
    ).length;
    return {
      total_universe: total,
      evaluated_count: evaluatedCount,
      coverage_pct: total > 0 ? round2((evaluatedCount / total) * 100) : 0,
      next_cursor: this.nifty500BatchCursor,
      actionable_count: actionableCount,
      last_batch_run: this.nifty500LastBatchRun,
    };
  }

  compileEquityDecisions(opts?: { scope?: "starter" | "evaluated" | "all" }): ConstituentStockSnapshot[] {
    const scope = opts?.scope || "evaluated";
    const byInst = new Map<string, ConstituentStockSnapshot>();
    for (const cfg of STARTER_CONSTITUENT_STOCKS) {
      const snap = this.analyzeSingleEquityStock(cfg).snapshot;
      byInst.set(snap.instrument, snap);
    }
    if (scope === "evaluated") {
      for (const [inst, entry] of this.nifty500EvaluatedByInstrument.entries()) {
        if (!byInst.has(inst)) {
          byInst.set(inst, entry.snapshot);
        }
      }
    } else if (scope === "all") {
      for (const member of this.nifty500Members) {
        const cfg = this.getEquityEvalConfigForMember(member);
        if (!byInst.has(cfg.instrument)) {
          byInst.set(cfg.instrument, this.analyzeSingleEquityStock(cfg).snapshot);
        }
      }
    }
    return Array.from(byInst.values()).filter(
      (s) => (s.signal_verdict === "BUY" || s.signal_verdict === "SELL") && s.signal_plan != null
    );
  }

  getConstituentStocksReport(opts?: { scope?: "starter" | "evaluated" | "all" }): ConstituentBreadthSummary & {
    nifty500_batch_status?: ReturnType<MemoryStore["getNifty500BatchStatus"]>;
  } {
    const scope = opts?.scope || "starter";
    let stocks: ConstituentStockSnapshot[];
    if (scope === "all") {
      stocks = this.nifty500Members.map((m) => this.analyzeSingleEquityStock(this.getEquityEvalConfigForMember(m)).snapshot);
    } else if (scope === "evaluated") {
      const byInst = new Map<string, ConstituentStockSnapshot>();
      for (const cfg of STARTER_CONSTITUENT_STOCKS) {
        const s = this.analyzeSingleEquityStock(cfg).snapshot;
        byInst.set(s.instrument, s);
      }
      for (const [inst, entry] of this.nifty500EvaluatedByInstrument.entries()) {
        if (!byInst.has(inst)) byInst.set(inst, entry.snapshot);
      }
      stocks = Array.from(byInst.values());
    } else {
      stocks = STARTER_CONSTITUENT_STOCKS.map((cfg) => this.analyzeSingleEquityStock(cfg).snapshot);
    }
    return {
      ...computeConstituentBreadth(stocks),
      nifty500_batch_status: this.getNifty500BatchStatus(),
    };
  }

  runStrategyAndSave(params: {
    underlying?: UnderlyingSymbol;
    asset_class?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
    instrument?: string;
    timeframe?: TimeframeKey;
    variant?: ResearchExecutionVariant;
    spread_points?: number;
    fee_points_roundtrip?: number;
    slippage_points?: number;
    horizon_bars?: number;
    include_variant_comparison?: boolean;
    save?: boolean;
  }): SavedBacktestRun {
    const cfg = loadConfig();
    const underlying = params.underlying || "BANKNIFTY";
    const assetClass = params.asset_class || "FUTURES";
    const tf = params.timeframe || "5m";
    const variant = params.variant || "CLOSE_CONFIRMATION";
    const nearFut =
      assetClass === "FUTURES" && !params.instrument ? this.resolveNearFuturesContract(underlying) : null;
    const effectiveInstrumentParam = params.instrument || nearFut?.instrument;
    const bars = this.getBarsForTimeframe(underlying, assetClass, tf, effectiveInstrumentParam);
    const resolvedInst = effectiveInstrumentParam || bars[0]?.instrument || `${underlying}-${assetClass}`;

    const mcxMeta =
      assetClass === "COMMODITY"
        ? this.mcxContracts.find((c) => c.instrument === resolvedInst || c.symbol === resolvedInst) ?? null
        : null;
    const futMeta =
      Object.values(this.instrumentMap).find((m) => m.instrument === resolvedInst) ?? nearFut?.meta ?? null;
    const expStr = mcxMeta?.expiry || futMeta?.expiry || nearFut?.expiry || null;
    const expIso = normalizeExpiryIso(expStr);
    const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const dte =
      expIso && Number.isFinite(Date.parse(expIso)) && Number.isFinite(Date.parse(todayIst))
        ? Math.round((Date.parse(expIso) - Date.parse(todayIst)) / 86_400_000)
        : null;

    const report = runChronologicalPaperSimulation(bars, {
      underlying,
      instrument: resolvedInst,
      asset_class: assetClass,
      timeframe: tf,
      variant,
      lot_size: futMeta?.lot_size ?? mcxMeta?.lot_size ?? null,
      spread_points: params.spread_points,
      fee_points_roundtrip: params.fee_points_roundtrip,
      slippage_points: params.slippage_points ?? this.riskSettings.slippage_per_unit ?? undefined,
      horizon_bars: params.horizon_bars,
      swing_lookback: cfg.swing_lookback,
      expiry_context: expStr
        ? `${expStr}${dte != null ? ` (DTE ${dte}${dte === 0 ? ", EXPIRY_DAY" : ""})` : ""}`
        : undefined,
      include_variant_comparison: Boolean(params.include_variant_comparison),
    });

    const createdAt = new Date().toISOString();
    const runId = `RUN_${crypto
      .createHash("sha1")
      .update(`${resolvedInst}|${tf}|${variant}|${bars.length}|${createdAt}`)
      .digest("hex")
      .slice(0, 14)}`;
    const closedCount = report.trades.length;
    const winsCount = report.trades.filter((t) => t.net_points > 0).length;
    const computedWinRate = report.win_rate_pct ?? (closedCount > 0 ? round2((winsCount / closedCount) * 100) : null);
    const runUnderlying =
      assetClass === "COMMODITY"
        ? mcxMeta?.base_commodity || resolvedInst.split("-")[1] || resolvedInst
        : underlying;
    const run: SavedBacktestRun = {
      run_id: runId,
      created_at: createdAt,
      underlying: runUnderlying,
      asset_class: assetClass,
      instrument: resolvedInst,
      timeframe: tf,
      variant,
      sample_size: report.sample_size,
      expectancy_pts: report.expectancy_pts,
      win_rate_pct: computedWinRate,
      max_drawdown_pts: report.max_drawdown_pts,
      calibration_status: report.calibration_status,
      report,
    };

    if (params.save !== false) {
      db.saveBacktestRun(run);
      db.appendAuditLog({
        engine_id: "PHASE14_STRATEGY",
        action: "SAVE_BACKTEST_RUN",
        code_version: CODE_VERSION,
        config_version: cfg.version,
        detail: JSON.stringify({
          run_id: run.run_id,
          instrument: run.instrument,
          tf,
          variant,
          sample_size: run.sample_size,
          expectancy_pts: run.expectancy_pts,
        }),
      });
    }
    return run;
  }

  runFullStrategySuiteAndSave(opts?: { maxEquities?: number; maxCommodities?: number }): {
    runs: SavedBacktestRun[];
    summary: { total_runs: number; avg_expectancy_pts: number; total_trades: number };
  } {
    const runs: SavedBacktestRun[] = [];
    const variants: ResearchExecutionVariant[] = ["CLOSE_CONFIRMATION", "RETEST_ZONE", "ZONE_RESPONSE"];
    const targets: Array<{ underlying: UnderlyingSymbol; asset_class: "SPOT" | "FUTURES"; tf: TimeframeKey }> = [
      { underlying: "BANKNIFTY", asset_class: "SPOT", tf: "5m" },
      { underlying: "BANKNIFTY", asset_class: "SPOT", tf: "15m" },
      { underlying: "BANKNIFTY", asset_class: "FUTURES", tf: "5m" },
      { underlying: "NIFTY", asset_class: "SPOT", tf: "5m" },
      { underlying: "NIFTY", asset_class: "SPOT", tf: "15m" },
      { underlying: "NIFTY", asset_class: "FUTURES", tf: "5m" },
    ];

    for (const t of targets) {
      const bars = this.getBarsForTimeframe(t.underlying, t.asset_class, t.tf);
      if (bars.length < 30) continue;
      for (const variant of variants) {
        runs.push(
          this.runStrategyAndSave({
            underlying: t.underlying,
            asset_class: t.asset_class,
            timeframe: t.tf,
            variant,
            include_variant_comparison: variant === "CLOSE_CONFIRMATION",
            save: true,
          })
        );
      }
    }

    // Evaluate all available Option contracts with >= 30 bars
    const optInsts = Object.keys(this.mtfHistory).filter(
      (k) => (k.includes("-CE-") || k.includes("-PE-")) && (this.mtfHistory[k]?.["5m"]?.length || 0) >= 30
    );
    for (const optInst of optInsts.slice(0, 6)) {
      const u: UnderlyingSymbol = optInst.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY";
      runs.push(
        this.runStrategyAndSave({
          underlying: u,
          asset_class: "OPTIONS",
          instrument: optInst,
          timeframe: "5m",
          variant: "CLOSE_CONFIRMATION",
          save: true,
        })
      );
    }

    // Task 5.4: Remove single-stock / 10-stock starter bottleneck — iterate all loaded/evaluated NIFTY 500 equities
    const maxEq = opts?.maxEquities ?? Number.POSITIVE_INFINITY;
    const eqInsts = Object.keys(this.mtfHistory).filter(
      (k) => k.endsWith("-EQ") && (this.mtfHistory[k]?.["5m"]?.length || 0) >= 30
    );
    for (const eqInst of eqInsts.slice(0, maxEq)) {
      runs.push(
        this.runStrategyAndSave({
          underlying: "BANKNIFTY",
          asset_class: "EQUITY",
          instrument: eqInst,
          timeframe: "5m",
          variant: "CLOSE_CONFIRMATION",
          save: true,
        })
      );
    }

    // Also include MCX commodities that have >= 30 historical bars on 5m
    const maxMcx = opts?.maxCommodities ?? Number.POSITIVE_INFINITY;
    const mcxInsts = Object.keys(this.mtfHistory).filter(
      (k) =>
        (k.startsWith("MCX-") || k.startsWith("MCX:") || k.endsWith("-MCX")) &&
        !k.includes("-FUT-NEXT-") &&
        (this.mtfHistory[k]?.["5m"]?.length || 0) >= 30
    );
    for (const mcxInst of mcxInsts.slice(0, maxMcx)) {
      runs.push(
        this.runStrategyAndSave({
          underlying: "BANKNIFTY",
          asset_class: "COMMODITY",
          instrument: mcxInst,
          timeframe: "5m",
          variant: "CLOSE_CONFIRMATION",
          save: true,
        })
      );
    }

    const totalTrades = runs.reduce((acc, r) => acc + r.sample_size, 0);
    const avgExp = runs.length ? round2(runs.reduce((acc, r) => acc + r.expectancy_pts, 0) / runs.length) : 0;
    return {
      runs,
      summary: {
        total_runs: runs.length,
        avg_expectancy_pts: avgExp,
        total_trades: totalTrades,
      },
    };
  }

  listSavedBacktestRuns(limit = 50): SavedBacktestRun[] {
    return db.loadBacktestRuns(limit);
  }

  seedInbuiltMarketConditions(force = false): {
    seeded: number;
    total: number;
    pack_path: string;
    source: "SYNTHETIC_BENCHMARK";
  } {
    let seeds: MarketConditionSeed[] | null = null;
    if (!force && fs.existsSync(INBUILT_PACK_FILE)) {
      const parsed = safeReadJson<{ conditions?: MarketConditionSeed[] }>(INBUILT_PACK_FILE);
      if (parsed && Array.isArray(parsed.conditions) && parsed.conditions.length > 0) {
        seeds = parsed.conditions;
      }
    }
    if (!seeds) {
      seeds = buildDefaultInbuiltConditionPack();
      safePrivateWrite(
        INBUILT_PACK_FILE,
        JSON.stringify(
          {
            schema_version: "1.0.0",
            source: "SYNTHETIC_BENCHMARK",
            note: "Portable inbuilt BNF-AI market-condition library across Scenarios A-J & Core Families. Never presented as live exchange data.",
            generated_at: new Date().toISOString(),
            conditions: seeds,
          },
          null,
          2
        )
      );
    }
    const seeded = db.saveMarketConditions(seeds);
    return {
      seeded,
      total: db.loadMarketConditions(false).length,
      pack_path: INBUILT_PACK_FILE,
      source: "SYNTHETIC_BENCHMARK",
    };
  }

  listMarketConditions(includeBars = false): MarketConditionSeed[] {
    const existing = db.loadMarketConditions(includeBars);
    if (!existing.length) {
      this.seedInbuiltMarketConditions(false);
      return db.loadMarketConditions(includeBars);
    }
    return existing;
  }

  getMarketConditionDetail(conditionId: string): MarketConditionSeed | null {
    return db.getMarketConditionById(conditionId);
  }

  runComprehensiveScenarioSuite(_force = false): {
    total_tested: number;
    confirmed_count: number;
    calibrated_scenarios: number;
    no_lookahead_passed: boolean;
    historical_live_cases: number;
    synthetic_benchmark_cases: number;
    database_summary: ReturnType<typeof db.getScenarioSummary>;
  } {
    const cfg = loadConfig();
    const realSeriesList: Array<{
      label: string;
      underlying: UnderlyingSymbol;
      timeframe: string;
      bars: RawRow[];
      sourceType: "HISTORICAL_OBSERVED" | "LIVE_OBSERVED";
    }> = [];

    for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
      for (const asset of ["FUTURES", "SPOT"] as const) {
        for (const tf of ["5m", "15m"] as TimeframeKey[]) {
          const bars = this.getBarsForTimeframe(sym, asset, tf);
          if (bars.length >= 38) {
            const hasLive = this.collectLiveTicksForInstrument(sym, asset, this.resolveTargetInstrument(sym, asset)).length > 0;
            realSeriesList.push({
              label: `${sym}_${asset}_${tf}`,
              underlying: sym,
              timeframe: tf,
              bars,
              sourceType: hasLive ? "LIVE_OBSERVED" : "HISTORICAL_OBSERVED",
            });
          }
        }
      }
    }

    const loadedOptions = Object.keys(this.mtfHistory)
      .filter((k) => k.includes("-CE-") || k.includes("-PE-"))
      .slice(0, 4);
    for (const optInst of loadedOptions) {
      const optBars = this.getBarsForTimeframe(optInst.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY", "OPTIONS", "5m", optInst);
      if (optBars.length >= 38) {
        realSeriesList.push({
          label: optInst,
          underlying: optInst.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY",
          timeframe: "5m",
          bars: optBars,
          sourceType: "HISTORICAL_OBSERVED",
        });
      }
    }

    const seenEq = new Set<string>();
    for (const st of STARTER_CONSTITUENT_STOCKS) {
      seenEq.add(st.instrument);
      const eqBars = this.getBarsForTimeframe("BANKNIFTY", "EQUITY", "5m", st.instrument);
      if (eqBars.length >= 38) {
        realSeriesList.push({
          label: st.instrument,
          underlying: st.bnfWeight > 0 ? "BANKNIFTY" : "NIFTY",
          timeframe: "5m",
          bars: eqBars,
          sourceType: "HISTORICAL_OBSERVED",
        });
      }
    }
    const extraEqSeries = Object.keys(this.mtfHistory)
      .filter((k) => k.endsWith("-EQ") && !seenEq.has(k))
      .slice(0, 40);
    for (const eqInst of extraEqSeries) {
      const eqBars = this.getBarsForTimeframe("NIFTY", "EQUITY", "5m", eqInst);
      if (eqBars.length >= 38) {
        realSeriesList.push({
          label: eqInst,
          underlying: "NIFTY",
          timeframe: "5m",
          bars: eqBars,
          sourceType: "HISTORICAL_OBSERVED",
        });
      }
    }

    const batch: ScenarioMatrixBatchResult = runComprehensiveScenarioMatrix({
      realSeriesList,
      swingLookback: cfg.swing_lookback,
      sweepFollowupBars: cfg.sweep_followup_bars,
      displacementMultiple: cfg.displacement_range_multiple,
      equalLevelTolerance: cfg.equal_level_tolerance,
      existingAttributions: db.loadOutcomeAttributions(800),
    });

    if (batch.cases.length) {
      db.saveScenarioCases(batch.cases);
    }
    if (batch.attributions.length) {
      db.saveOutcomeAttributions(batch.attributions);
    }
    const dbSummary = db.getScenarioSummary();
    db.appendAuditLog({
      engine_id: "E27_E35_SCENARIO_MATRIX",
      action: "RUN_COMPREHENSIVE_SCENARIO_SUITE",
      code_version: CODE_VERSION,
      config_version: cfg.version,
      detail: JSON.stringify({
        batch_cases: batch.total_tested,
        batch_confirmed: batch.confirmed_count,
        db_total_cases: dbSummary.total_cases,
        db_confirmed_count: dbSummary.confirmed_count,
        calibrated_scenarios: batch.calibrated_scenarios,
        no_lookahead_passed: batch.no_lookahead_passed,
      }),
    });
    logEvent("AUDIT", "E27_E35", "Completed comprehensive 300+ scenario matrix verification", {
      total_cases: dbSummary.total_cases,
      confirmed_count: dbSummary.confirmed_count,
      no_lookahead_passed: batch.no_lookahead_passed,
    });
    const suiteNow = new Date().toISOString();
    for (const eid of ["E23", "E27", "E28", "E29", "E30", "E31", "E32", "E33", "E34", "E35"]) {
      this.noteEngineExecution(eid, eid === "E35" ? batch.no_lookahead_passed : true, {
        instrument_id: "SCENARIO_MATRIX",
        asset_class: "MULTI_ASSET",
        timeframe: "5m",
        end_time: suiteNow,
      });
    }
    return {
      total_tested: dbSummary.total_cases,
      confirmed_count: dbSummary.confirmed_count,
      calibrated_scenarios: batch.calibrated_scenarios,
      no_lookahead_passed: batch.no_lookahead_passed,
      historical_live_cases: dbSummary.historical_live_cases,
      synthetic_benchmark_cases: dbSummary.synthetic_benchmark_cases,
      database_summary: dbSummary,
    };
  }

  ensureMinimumScenarioSuite(minCases = 320): void {
    const summary = db.getScenarioSummary();
    this.noteEngineExecution("E27", true, {
      instrument_id: `CATALOGUE_${SCENARIO_CATALOGUE.length}`,
      asset_class: "SYSTEM",
      timeframe: "INIT",
    });
    if (summary.total_cases < minCases || summary.confirmed_count < 80) {
      this.runComprehensiveScenarioSuite(true);
    }
  }

  refreshFeedEntitlements(): FeedEntitlementRecord[] {
    const nowIso = new Date().toISOString();
    const credsReady = this.credentialsConfigured();
    const ext = buildExternalFeedsSnapshot({
      rootDir: ROOT,
      config: loadConfig(),
      inMemoryPayload: this.externalFeedPayload,
    });
    const items: FeedEntitlementRecord[] = [
      {
        feed_name: "SMARTAPI_NSE_SPOT_WS",
        status: credsReady ? "IMPLEMENTED" : "NOT_CONFIGURED",
        source: "ANGEL_ONE_SMARTAPI",
        entitlement_note: credsReady ? "NSE Spot Mode 1 LTP stream configured" : "Awaiting Angel One API credentials",
        updated_at: nowIso,
      },
      {
        feed_name: "SMARTAPI_NFO_FUTURES_OPTIONS_WS",
        status: credsReady ? "IMPLEMENTED" : "NOT_CONFIGURED",
        source: "ANGEL_ONE_SMARTAPI",
        entitlement_note: credsReady ? "NFO Futures & ATM Options Mode 3 Snap Quote configured" : "Awaiting Angel One API credentials",
        updated_at: nowIso,
      },
      {
        feed_name: "SMARTAPI_NSE_EQUITY_QUOTE_MODE2",
        status: credsReady ? "PARTIAL" : "NOT_CONFIGURED",
        source: "ANGEL_ONE_SMARTAPI",
        entitlement_note: "Quote Mode 2 only; equity L2 depth entitlement NOT claimed",
        updated_at: nowIso,
      },
      {
        feed_name: "SMARTAPI_MCX_COMMODITY_WS",
        status: credsReady ? "IMPLEMENTED" : "NOT_CONFIGURED",
        source: "ANGEL_ONE_SMARTAPI",
        entitlement_note: "MCX Mode 3 commodity futures stream when SmartAPI session active",
        updated_at: nowIso,
      },
      {
        feed_name: "SMARTAPI_OPTION_GREEKS_REST",
        status: Array.isArray(this.greeksSnapshot?.contracts) && this.greeksSnapshot.contracts.length > 0 ? "AVAILABLE" : credsReady ? "PARTIAL" : "NOT_CONFIGURED",
        source: "ANGEL_ONE_OPTION_GREEKS_API",
        entitlement_note: "Delta/Gamma/Theta/Vega/IV from broker REST API; Rho remains UNKNOWN unless supplied",
        updated_at: nowIso,
      },
      {
        feed_name: "EXTERNAL_GIFT_NIFTY_FEED",
        status: ext.gift_nifty.status === "OBSERVED" ? "AVAILABLE" : ext.gift_nifty.status === "STALE" ? "PARTIAL" : "NOT_CONFIGURED",
        source: ext.gift_nifty.source || "BNF_GIFT_NIFTY_FILE",
        entitlement_note: ext.gift_nifty.note || "No fabricated GIFT NIFTY values",
        updated_at: nowIso,
      },
      {
        feed_name: "EXTERNAL_MACRO_EVENT_CALENDAR",
        status:
          Object.values(ext.macro).some((m) => m.status === "OBSERVED") || ext.event_calendar.status === "OBSERVED"
            ? "AVAILABLE"
            : "NOT_CONFIGURED",
        source: "BNF_MACRO_FEED_FILE",
        entitlement_note: "External macro & event calendar ingest; UNKNOWN when unconfigured",
        updated_at: nowIso,
      },
      {
        feed_name: "SEBI_EXCHANGE_L3_ORDERBOOK",
        status: "NOT_IMPLEMENTED",
        source: "EXCHANGE_L3_FEED",
        entitlement_note: "Retail Angel One SmartAPI exposes up to top-5 depth only; L3 exchange orderbook not available",
        updated_at: nowIso,
      },
    ];
    db.saveFeedEntitlementStatuses(items);
    this.feedEntitlementStatuses = db.loadFeedEntitlementStatuses();
    return this.feedEntitlementStatuses;
  }

  recordTelegramRegressionCase(entry: Omit<TelegramRegressionRecord, "recorded_at">): TelegramRegressionRecord {
    const rec: TelegramRegressionRecord = {
      ...entry,
      recorded_at: new Date().toISOString(),
    };
    db.recordTelegramRegression(rec);
    this.telegramRegressionLedger = db.loadTelegramRegressionLedger(100);
    return rec;
  }

  getAllPersistedLedgers() {
    return {
      generated_at: new Date().toISOString(),
      nifty500_membership_history: this.nifty500MembershipHistory,
      sector_index_weights: this.sectorIndexWeights,
      commodity_session_metadata: this.commoditySessionMetadata,
      subscription_coverage: this.getSubscriptionCoverageReport(),
      cross_asset_sync_audits: this.crossAssetSyncAudits,
      feed_entitlement_statuses: this.feedEntitlementStatuses,
      engine_execution_ledger: this.engineExecutionLedger,
      telegram_regression_ledger: this.telegramRegressionLedger,
    };
  }

  refreshStartupEngineReport(): EngineReport {
    const bars5m = this.getBarsForTimeframe("BANKNIFTY", "FUTURES", "5m").length >= 10
      ? this.getBarsForTimeframe("BANKNIFTY", "FUTURES", "5m")
      : this.getBarsForTimeframe("BANKNIFTY", "SPOT", "5m");
    if (!this.engineReport && bars5m.length >= 10) {
      this.ingestCandlesToPipeline(bars5m, false);
    }
    const cfg = loadConfig();
    const summary = db.getScenarioSummary();
    const assetCoverage = this.getMultiAssetEngineCoverage();
    this.engineReport = buildEngineReport({
      config: cfg,
      bars: bars5m,
      events: this.researchEvents,
      scenario_registry: { status: "OK", count: SCENARIO_CATALOGUE.length },
      evidence_summary: { observed: this.rawEvents.length, derived: summary.total_cases },
      engine_telemetry: this.engineExecutionCounts,
      asset_coverage: assetCoverage,
    });
    // Persist ONLY genuinely executed or failed engine invocations to SQLite execution ledger
    this.flushEngineExecutionLedger();
    this.engineExecutionLedger = db.loadEngineExecutionLedger(200);
    return this.engineReport;
  }

  getExternalFeedsStatus(): ExternalFeedsSnapshot {
    const cfg = loadConfig();
    return buildExternalFeedsSnapshot({
      rootDir: ROOT,
      config: cfg,
      inMemoryPayload: this.externalFeedPayload,
      instrumentMap: this.instrumentMap,
    });
  }

  ingestExternalFeeds(rawPayload: unknown): ExternalFeedsSnapshot {
    const sanitized = sanitizeExternalIngestPayload(rawPayload);
    this.externalFeedPayload = {
      gift_nifty: sanitized.gift_nifty ?? this.externalFeedPayload.gift_nifty ?? null,
      macro:
        sanitized.macro || this.externalFeedPayload.macro
          ? { ...(this.externalFeedPayload.macro || {}), ...(sanitized.macro || {}) }
          : null,
      event_calendar: sanitized.event_calendar ?? this.externalFeedPayload.event_calendar ?? null,
    };
    db.setKv("external_feeds_payload", this.externalFeedPayload);
    this.refreshFeedEntitlements();
    this.invalidateEngineCaches(false);
    return this.getExternalFeedsStatus();
  }

  clearExternalFeeds(): ExternalFeedsSnapshot {
    this.externalFeedPayload = createEmptyExternalPayload();
    db.setKv("external_feeds_payload", this.externalFeedPayload);
    this.refreshFeedEntitlements();
    this.invalidateEngineCaches(false);
    return this.getExternalFeedsStatus();
  }

  reviewProvisionalDiscovery(
    candidateId: string,
    reviewStatus: ProvisionalReviewStatus,
    note?: string
  ): ProvisionalDiscoveryCandidate | null {
    const guard = assertProvisionalCannotAutoPromote("MANUAL_OPERATOR_REVIEW", reviewStatus);
    if (!guard.allowed) return null;
    const updated = db.updateProvisionalReviewStatus(candidateId, reviewStatus, note);
    if (!updated) return null;
    const idx = this.provisionalPatterns.findIndex((p) => p.candidate_id === candidateId);
    if (idx >= 0) {
      this.provisionalPatterns[idx] = updated;
    }
    const cfg = loadConfig();
    this.recordLifecycleTransition(
      "RESEARCH_CASE",
      candidateId,
      "PROVISIONAL",
      reviewStatus,
      note || `Operator reviewed provisional pattern as ${reviewStatus}`,
      new Date().toISOString(),
      updated.event_refs
    );
    db.appendAuditLog({
      engine_id: "E30_DISCOVERY",
      action: "PROVISIONAL_PATTERN_REVIEW",
      code_version: CODE_VERSION,
      config_version: cfg.version,
      detail: JSON.stringify({ candidate_id: candidateId, review_status: reviewStatus, note: note || "" }),
    });
    this.invalidateEngineCaches();
    return updated;
  }

  private ensurePsychologyMethodVersions(): void {
    if (this.psychologyVersionsRegistered) return;
    const nowIso = new Date().toISOString();
    const notes: Record<keyof typeof PSYCHOLOGY_METHOD_VERSIONS, string> = {
      CandlePsychologyEngine: "Deterministic candle wick/body geometry, zero-range safety, and trend/S&R context gating.",
      BigPlayerBehaviourEngine: "Strict hypothesis/proxy inference for absorption, sweep-without-reclaim, and depth imbalance.",
      ChartPsychologyEngine: "10-step auction narrative, HTF/LTF conflict preservation, and BOS freshness decay.",
      TrapPsychologyEngine: "Retail stop-cluster trap lifecycle with reclaim-before-confirmation and invalidation tracking.",
    };
    (Object.keys(PSYCHOLOGY_METHOD_VERSIONS) as Array<keyof typeof PSYCHOLOGY_METHOD_VERSIONS>).forEach(
      (engineId) => {
        db.upsertPsychologyMethodVersion({
          engine_id: engineId,
          methodology_version: PSYCHOLOGY_METHOD_VERSIONS[engineId],
          description: notes[engineId],
          recorded_at: nowIso,
        });
      }
    );
    this.psychologyVersionsRegistered = true;
  }

  getPsychologyIntelligence(
    underlying: UnderlyingSymbol = "BANKNIFTY",
    tf: TimeframeKey = "5m",
    preferredAsset?: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY",
    customInstrument?: string
  ): PsychologyIntelligenceReport {
    this.ensurePsychologyMethodVersions();
    const resolvedAsset: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY" =
      preferredAsset ??
      (customInstrument?.startsWith("MCX-")
        ? "COMMODITY"
        : customInstrument?.endsWith("-EQ")
        ? "EQUITY"
        : this.getBarsForTimeframe(underlying, "FUTURES", tf).length >= 6
        ? "FUTURES"
        : "SPOT");
    const an = this.getIndexAnalytics(underlying, tf, resolvedAsset, customInstrument, {
      researchFallback: true,
    });
    const cfg = loadConfig();
    const bars = this.getBarsForTimeframe(
      underlying,
      an.primary_asset,
      tf,
      customInstrument || an.instrument
    );
    const ltfTf: TimeframeKey = tf === "15m" ? "5m" : "3m";
    const ltfBars = this.getBarsForTimeframe(
      underlying,
      an.primary_asset,
      ltfTf,
      customInstrument || an.instrument
    );
    const mtfRows = this.evaluateMtfMatrix(underlying, an.primary_asset);
    const cvdSeries = an.futures_flow.vwap_series;
    const cvdSlope =
      cvdSeries.length >= 2
        ? cvdSeries[cvdSeries.length - 1].cvd - cvdSeries[Math.max(0, cvdSeries.length - 6)].cvd
        : 0;

    const latestReplayRows = db.loadPsychologyReplayResults(an.instrument, 5);
    const matchingCal = latestReplayRows.find((r) => r.timeframe === tf);
    let parsedReplay: {
      comparison?: BaselineVsPsychologyComparison;
      empirical_metrics?: PsychologyEmpiricalMetrics;
    } | null = null;
    if (matchingCal?.payload_json) {
      try {
        parsedReplay = JSON.parse(matchingCal.payload_json) as {
          comparison?: BaselineVsPsychologyComparison;
          empirical_metrics?: PsychologyEmpiricalMetrics;
        };
      } catch {
        parsedReplay = null;
      }
    }
    const empiricalCalibration: PsychologyEmpiricalMetrics | null = parsedReplay?.empirical_metrics ?? null;

    const report = evaluatePsychologyLayer(
      {
        instrument: an.instrument,
        assetClass: an.primary_asset,
        timeframe: tf,
        bars,
        ltfBars,
        ltfTimeframe: ltfTf,
        mtfRows,
        dataContract: an.data_contract,
        marketRegime: an.market_regime,
        replayMode: an.freshness.mode_tag === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY",
        swingLookback: cfg.swing_lookback,
        depthSnapshots: this.depthEvents.slice(-20),
        depthImbalance: an.futures_flow.depth_imbalance,
        hasDepth: an.futures_flow.depth !== null,
        depthAgeSec: an.freshness.depth_age_sec,
        cvdSlope,
        futOi: safeFiniteNumber(an.futures_flow.oi),
        oiDelta: an.futures_flow.oi_delta,
        oiRegime: an.futures_flow.oi_regime,
        oiPcr: an.options.oi_pcr,
        atmIv: an.volatility.atm_iv,
        basis: an.basis,
        vwap: an.futures_flow.vwap,
        poc: an.futures_flow.volume_profile.poc,
        vah: an.futures_flow.volume_profile.vah,
        val: an.futures_flow.volume_profile.val,
        orHigh: an.structure.opening_range.or_high,
        orLow: an.structure.opening_range.or_low,
      },
      {
        enablePsychology: true,
        empiricalCalibration,
        baselineComparison: parsedReplay?.comparison ?? null,
      }
    );

    // Non-destructive append-only persistence
    const allObs = [
      ...report.candle_psychology.evidence_items,
      ...report.big_player_behaviour.evidence_items,
      ...report.chart_psychology.evidence_items,
      ...report.trap_psychology.evidence_items,
    ];
    if (allObs.length > 0) {
      db.savePsychologyObservations(allObs);
    }
    const allTraps = [
      ...report.trap_psychology.active_traps,
      ...report.trap_psychology.invalidated_or_expired_traps,
    ];
    for (const tr of allTraps) {
      const stateKey = `${an.instrument}:${tf}:${tr.trap_id}`;
      const prev = this.lastTrapStates.get(stateKey) ?? null;
      if (prev !== tr.lifecycle_stage) {
        const lastTrans = tr.state_transitions[tr.state_transitions.length - 1];
        const trHash = crypto
          .createHash("sha1")
          .update(`${tr.trap_id}:${tr.lifecycle_stage}:${lastTrans?.timestamp || report.generated_at}`)
          .digest("hex")
          .slice(0, 12);
        db.recordPsychologyStateTransition({
          transition_id: `PSY_TR_${trHash}`,
          evidence_id: tr.trap_id,
          engine_id: "TrapPsychologyEngine",
          instrument_id: an.instrument,
          previous_state: prev,
          next_state: tr.lifecycle_stage,
          reason: lastTrans?.reason || `${tr.trap_type} transitioned to ${tr.lifecycle_stage}`,
          event_time: lastTrans?.timestamp || report.generated_at,
          recorded_at: new Date().toISOString(),
          methodology_version: PSYCHOLOGY_METHOD_VERSIONS.TrapPsychologyEngine,
        });
        this.lastTrapStates.set(stateKey, tr.lifecycle_stage);
      }
    }

    return report;
  }

  getPsychologyComparison(
    underlying: UnderlyingSymbol = "BANKNIFTY",
    tf: TimeframeKey = "5m",
    preferredAsset?: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY",
    customInstrument?: string
  ): {
    comparison: BaselineVsPsychologyComparison;
    empirical_metrics: PsychologyEmpiricalMetrics;
  } {
    this.ensurePsychologyMethodVersions();
    const resolvedAsset: "SPOT" | "FUTURES" | "EQUITY" | "COMMODITY" =
      preferredAsset ??
      (customInstrument?.startsWith("MCX-")
        ? "COMMODITY"
        : customInstrument?.endsWith("-EQ")
        ? "EQUITY"
        : this.getBarsForTimeframe(underlying, "FUTURES", tf).length >= 6
        ? "FUTURES"
        : "SPOT");
    const an = this.getIndexAnalytics(underlying, tf, resolvedAsset, customInstrument, {
      researchFallback: true,
    });
    const cfg = loadConfig();
    const bars = this.getBarsForTimeframe(
      underlying,
      an.primary_asset,
      tf,
      customInstrument || an.instrument
    );

    const out = compareBaselineVsPsychologyReplay({
      underlying,
      instrument: an.instrument,
      assetClass: an.primary_asset,
      timeframe: tf,
      bars: bars.slice(-140),
      configVersion: cfg.version,
      spreadPoints: an.primary_asset === "SPOT" ? 2.0 : 2.5,
      slippagePoints: this.riskSettings.slippage_per_unit ?? 2.0,
    });

    const runId = `PSY_CMP_${crypto.createHash("sha1").update(`${an.instrument}:${tf}:${bars.length}:${out.comparison.bars_evaluated}`).digest("hex").slice(0, 10)}`;
    db.savePsychologyReplayResult({
      replay_id: runId,
      instrument_id: an.instrument,
      timeframe: tf,
      evaluated_at: new Date().toISOString(),
      bars_evaluated: out.comparison.bars_evaluated,
      baseline_expectancy: out.comparison.baseline.expectancy_pts,
      psychology_expectancy: out.comparison.psychology_enhanced.expectancy_pts,
      false_positive_reduction: out.comparison.incremental_value.false_positive_reduction,
      verdict: out.comparison.incremental_value.verdict,
      payload_json: JSON.stringify(out),
    });

    if (out.empirical_metrics.sample_size > 0) {
      db.savePsychologyCalibration({
        calibration_id: `${an.instrument}:${tf}:ALL`,
        engine_id: "CandlePsychologyEngine",
        label: "ALL",
        regime: "ALL",
        timeframe: tf,
        sample_size: out.empirical_metrics.sample_size,
        precision_val: out.empirical_metrics.detection_precision,
        recall_val: out.empirical_metrics.detection_recall,
        invalidation_rate: out.empirical_metrics.invalidation_rate,
        updated_at: new Date().toISOString(),
      });
    }

    if (out.comparison.six_arm_comparison) {
      db.insertCalibrationStore({
        calibration_id: `CAL_6ARM_${an.instrument}_${tf}`,
        method_name: "SIX_ARM_PSYCHOLOGY",
        sample_size: out.empirical_metrics.sample_size,
        win_rate: out.comparison.psychology_enhanced.win_rate_pct,
        expectancy: out.comparison.psychology_enhanced.expectancy_pts,
        sharpe_ratio: null,
        calibrated_at: new Date().toISOString(),
        parameters_json: JSON.stringify({
          cohort: an.instrument.startsWith("MCX-") ? "MCX_COMMODITY" : an.instrument.endsWith("-EQ") ? "NIFTY_500_EQUITY" : "INDEX",
          timeframe: tf,
          calibration_status: out.empirical_metrics.calibration_status,
          six_arm_comparison: out.comparison.six_arm_comparison,
        }),
      });
    }

    return out;
  }

  runFailureAttribution(params: {
    signalId: string;
    outcome?: string;
    pnlPoints?: number | null;
    entrySlippagePoints?: number | null;
    duplicateSignalDetected?: boolean;
    scenarioPassed?: boolean;
    underlying?: UnderlyingSymbol;
    tf?: TimeframeKey;
  }): FailureAttributionReport {
    const matched = (this.activeSignals as Array<Record<string, unknown>>).find(
      (s) => String(s.signal_id || "") === params.signalId
    );
    const underlying: UnderlyingSymbol =
      params.underlying ||
      (String(matched?.underlying || "").toUpperCase() === "NIFTY" ? "NIFTY" : "BANKNIFTY");
    const tf: TimeframeKey = params.tf || ((matched?.timeframe as TimeframeKey) || "5m");
    const instrument = String(matched?.instrument || `${underlying}-SPOT`);
    const psyReport = this.getPsychologyIntelligence(underlying, tf, undefined, instrument.includes("-EQ") || instrument.startsWith("MCX-") ? instrument : undefined);

    return attributeSetupFailure({
      signalId: params.signalId,
      instrument,
      timeframe: tf,
      outcome: params.outcome || String(matched?.outcome || "LOSS"),
      pnlPoints: params.pnlPoints ?? (matched?.pnl_points != null ? Number(matched.pnl_points) : null),
      dataQualityStatus: psyReport ? undefined : "UNKNOWN",
      entrySlippagePoints: params.entrySlippagePoints ?? null,
      riskPoints: matched?.risk_points != null ? Number(matched.risk_points) : null,
      rewardRatio: matched?.reward_ratio != null ? Number(matched.reward_ratio) : null,
      duplicateSignalDetected: params.duplicateSignalDetected ?? false,
      psychologyReport: psyReport,
      scenarioPassed: params.scenarioPassed,
    });
  }

  registerInstrumentMaster(
    entries: Record<string, InstrumentMeta>,
    opts?: {
      sourceProvenance?: string;
      sourceRef?: string | null;
      masterVersion?: string;
      referenceDateIso?: string;
      capturedAt?: string;
      requireToken?: boolean;
      database?: ResearchDatabase;
    }
  ): {
    masterVersion: string;
    sourceProvenance: string;
    acceptedCount: number;
    rejectedCount: number;
    duplicateFindings: InstrumentDuplicateFinding[];
    quarantined: QuarantinedRecord[];
    acceptedIdentities: Record<string, InstrumentIdentity>;
  } {
    const targetDb = opts?.database || db;
    const capturedAt = opts?.capturedAt || new Date().toISOString();
    const sourceProvenance = opts?.sourceProvenance || "ANGEL_ONE_OPENAPI_SCRIPMASTER";
    const duplicateFindings = detectDuplicateInstrumentIdentities(entries);
    const conflictKeyReasons = new Map<string, string>();
    for (const dup of duplicateFindings) {
      if (!conflictKeyReasons.has(dup.key_b)) {
        conflictKeyReasons.set(dup.key_b, `${dup.kind}: ${dup.detail}`);
      }
    }

    const tempPairs: Array<{ key: string; meta: InstrumentMeta; identity: InstrumentIdentity }> = [];
    const quarantined: QuarantinedRecord[] = [];
    const referenceDateIso = opts?.referenceDateIso || capturedAt;

    for (const [key, rawMeta] of Object.entries(entries)) {
      const identity = normalizeInstrumentIdentity(rawMeta, key, {
        sourceProvenance: rawMeta.source_provenance || sourceProvenance,
      });
      const dupReason = conflictKeyReasons.get(key);
      if (dupReason) {
        quarantined.push({
          quarantine_id: crypto.createHash("sha1").update(`MASTER|${capturedAt}|${key}|${dupReason}`).digest("hex").slice(0, 16),
          quarantined_at: capturedAt,
          asset_class: identity.assetClass,
          instrument: identity.canonicalInstrument || rawMeta.instrument || key,
          timestamp: capturedAt,
          reason: dupReason,
          raw_ref: `MASTER:${sourceProvenance}:${key}`,
        });
        continue;
      }

      const check = validateInstrumentIdentityRecord(identity, {
        referenceDateIso,
        requireToken: opts?.requireToken,
      });
      if (!check.valid) {
        quarantined.push({
          quarantine_id: crypto.createHash("sha1").update(`MASTER|${capturedAt}|${key}|${check.reason}`).digest("hex").slice(0, 16),
          quarantined_at: capturedAt,
          asset_class: identity.assetClass,
          instrument: identity.canonicalInstrument || rawMeta.instrument || key,
          timestamp: capturedAt,
          reason: `${check.code}: ${check.reason}`,
          raw_ref: `MASTER:${sourceProvenance}:${key}`,
        });
        continue;
      }
      tempPairs.push({ key, meta: rawMeta, identity });
    }

    const checksumInput = tempPairs
      .map(
        (p) =>
          `${p.key}|${p.identity.exchange}|${p.identity.token}|${p.identity.canonicalInstrument}|${p.identity.symbol}|${p.identity.tradingSymbol}|${p.identity.expiry || ""}|${p.identity.strike ?? ""}|${p.identity.optionType || ""}`
      )
      .sort()
      .join("\n");
    const checksum = crypto.createHash("sha256").update(checksumInput).digest("hex").slice(0, 16);
    const masterVersion =
      opts?.masterVersion || `IM-${capturedAt.slice(0, 10).replace(/-/g, "")}-${checksum.slice(0, 8)}`;

    const nextMap: Record<string, InstrumentMeta> = {};
    const acceptedIdentities: Record<string, InstrumentIdentity> = {};
    const snapshotItems: Array<{ mapKey: string; identity: InstrumentIdentity; capturedAt: string }> = [];

    for (const pair of tempPairs) {
      const stampedIdentity: InstrumentIdentity = {
        ...pair.identity,
        masterVersion,
        sourceProvenance: pair.meta.source_provenance || sourceProvenance,
      };
      nextMap[pair.key] = {
        ...pair.meta,
        token: stampedIdentity.token || pair.meta.token,
        exchange: stampedIdentity.exchange,
        segment: stampedIdentity.segment,
        symbol: stampedIdentity.symbol,
        trading_symbol: stampedIdentity.tradingSymbol,
        instrument_type: stampedIdentity.instrumentType,
        master_version: masterVersion,
        source_provenance: stampedIdentity.sourceProvenance,
      };
      acceptedIdentities[pair.key] = stampedIdentity;
      snapshotItems.push({ mapKey: pair.key, identity: stampedIdentity, capturedAt });
    }

    if (quarantined.length) {
      targetDb.insertQuarantinedRecords(quarantined);
      this.quarantinedRecords.push(...quarantined);
      if (this.quarantinedRecords.length > 500) {
        this.quarantinedRecords = this.quarantinedRecords.slice(-500);
      }
    }

    const versionRecord: InstrumentMasterVersionRecord = {
      master_version: masterVersion,
      source_provenance: sourceProvenance,
      source_ref: opts?.sourceRef ?? null,
      contract_count: tempPairs.length,
      duplicate_count: duplicateFindings.length,
      rejected_count: quarantined.length,
      created_at: capturedAt,
      checksum,
    };
    targetDb.saveInstrumentMasterSnapshot({
      versionRecord,
      identities: snapshotItems,
    });

    this.instrumentMap = nextMap;
    this.instrumentIdentities = acceptedIdentities;
    this.activeMasterVersion = masterVersion;
    this.activeMasterProvenance = sourceProvenance;

    return {
      masterVersion,
      sourceProvenance,
      acceptedCount: tempPairs.length,
      rejectedCount: quarantined.length,
      duplicateFindings,
      quarantined,
      acceptedIdentities,
    };
  }

  resolveHistoricalInstrumentIdentity(params: {
    instrument?: string;
    token?: string;
    exchange?: string;
    asOfTimestamp?: string;
    masterVersion?: string;
    database?: ResearchDatabase;
  }): InstrumentIdentity | null {
    return (params.database || db).resolveHistoricalInstrumentIdentity(params);
  }

  getInstrumentMasterVersions(limit = 50, database?: ResearchDatabase): InstrumentMasterVersionRecord[] {
    return (database || db).listInstrumentMasterVersions(limit);
  }

  private lastPersistedDecisionId = new Map<string, string>();

  persistDecisionArtifacts(underlying: UnderlyingSymbol, report: AdaptiveDecisionReport): void {
    const dec = report.research_decision;
    if (!dec) return;
    const dedupeKey = `${underlying}:${report.instrument}:${report.timeframe}`;
    if (this.lastPersistedDecisionId.get(dedupeKey) === dec.decision_id) return;
    this.lastPersistedDecisionId.set(dedupeKey, dec.decision_id);

    db.insertDecisionLedger({
      decision_id: dec.decision_id,
      underlying,
      timeframe: report.timeframe,
      verdict: dec.decision_state,
      bias: dec.direction,
      regime: dec.regime,
      confidence: dec.confidence_raw,
      generated_at: report.generated_at,
      payload_json: JSON.stringify({
        research_decision: dec,
        validated_trade_plan: report.validated_trade_plan ?? null,
        decision_trace: report.decision_trace ?? [],
      }),
    });

    const sig = report.primary_signal;
    const evRecords = report.evidence_modules.map((m) => ({
      evidence_id: `EV_${dec.decision_id}_${m.id}`,
      signal_id: sig?.signal_id ?? null,
      module_id: m.id,
      group_id: m.name,
      direction: m.direction,
      status: m.status,
      weight: m.score,
      evaluated_at: report.generated_at,
      detail: m.reasons.join("; ") || m.missing_data_reason || m.methodology,
      payload_json: JSON.stringify(m.value),
    }));
    db.insertEvidenceLedger(evRecords);

    if (sig && (sig.direction === "BULLISH" || sig.direction === "BEARISH")) {
      const dup = buildSignalDuplicateIdentity({
        instrument: report.instrument,
        asset_class: report.asset_class,
        timeframe: report.timeframe,
        scenario_id: sig.scenario_id,
        direction: sig.direction,
        candle_timestamp: sig.timestamp,
      });
      const existing = db.loadSignalLedger(100);
      const isDuplicate = existing.some((row) => row.dedupe_hash === dup.dedupe_hash && row.signal_id !== sig.signal_id);
      const mathPassed = Boolean(report.validated_trade_plan?.validation.passed);
      const stage: SignalLifecycleStage = isDuplicate
        ? "SUPPRESSED_DUPLICATE"
        : mathPassed
        ? "MATH_VALIDATED"
        : "INVALIDATED";

      db.insertSignalLedger({
        signal_id: sig.signal_id,
        underlying,
        instrument: report.instrument,
        asset_class: report.asset_class,
        direction: sig.direction,
        timeframe: report.timeframe,
        signal_time: sig.timestamp,
        methodology_version: report.engine_version || "v2.7.4",
        state: stage,
        target_prices_json: JSON.stringify(
          report.validated_trade_plan?.targets.map((t) => t.target_price) ??
            sig.target_reference_levels_if_supported ??
            []
        ),
        stop_loss: report.validated_trade_plan?.stop_loss ?? sig.invalidation_reference ?? null,
        risk_points: report.validated_trade_plan?.actual_risk ?? null,
        quantity: report.validated_trade_plan?.quantity ?? null,
        payload_json: JSON.stringify({
          duplicate_identity: dup,
          validated_trade_plan: report.validated_trade_plan ?? null,
          updated_at: report.generated_at,
        }),
      });
    }
  }

  transitionSignalLifecycle(
    signalId: string,
    nextStage: SignalLifecycleStage
  ): { ok: boolean; from_stage: string | null; to_stage: SignalLifecycleStage; reason: string } {
    const existing = db.loadSignalLedger(250).find((r) => r.signal_id === signalId);
    if (!existing) {
      return { ok: false, from_stage: null, to_stage: nextStage, reason: "SIGNAL_NOT_FOUND" };
    }
    const curStage = (existing.lifecycle_stage || existing.state || "GENERATED") as SignalLifecycleStage;
    if (!isValidSignalLifecycleTransition(curStage, nextStage)) {
      return {
        ok: false,
        from_stage: curStage,
        to_stage: nextStage,
        reason: `INVALID_TRANSITION (${curStage} -> ${nextStage})`,
      };
    }
    db.updateSignalLedgerState(signalId, nextStage, { updated_at: new Date().toISOString() });
    return { ok: true, from_stage: curStage, to_stage: nextStage, reason: "TRANSITION_APPLIED" };
  }

  getCandidateSelectionReport(
    tf: TimeframeKey = "5m",
    maxPositions = 3,
    maxSectorExposure = 2
  ): CandidateSelectionReport {
    const entries: CandidateEvaluationEntry[] = [];
    const existingSignals = db.loadSignalLedger(200);
    const existingHashes = new Set(
      existingSignals
        .filter((s) => (s.lifecycle_stage || s.state) !== "SUPPRESSED_DUPLICATE" && s.dedupe_hash)
        .map((s) => String(s.dedupe_hash))
    );
    const cfg = loadConfig();
    const seenInstruments = new Set<string>();

    // 1. Core Indices (Spot / Futures isolated per resolved near-month contract)
    for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
      const report = this.getAdaptiveDecision(sym, tf);
      if (seenInstruments.has(report.instrument)) continue;
      seenInstruments.add(report.instrument);
      const nearFut = this.resolveNearFuturesContract(sym);
      const assetPath = validateAssetResearchPath({
        instrument: report.instrument,
        assetClass: report.asset_class,
        isExpired: report.asset_class === "FUTURES" ? nearFut.expired : false,
        hasPriceBars: this.getBarsForTimeframe(sym, report.asset_class === "FUTURES" ? "FUTURES" : "SPOT", tf).length > 0,
        lotSize: this.instrumentMap[report.instrument]?.lot_size ?? (sym === "BANKNIFTY" ? 15 : 75),
        tickSize: 0.05,
        hasOi: report.evidence_modules.some((m) => m.id === "P5" && m.status !== "UNKNOWN" && m.status !== "NOT_SUPPORTED"),
        hasGreeks: Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0,
      });
      entries.push({
        report,
        sector: "INDEX_FINANCIALS",
        spreadPct: 0.05,
        assetPath,
      });
    }

    // 2. Full Registered Cash Equity Universe (all loaded NIFTY 500 + starter equities without artificial slice(0,5) cap)
    const sectorBySymbol = new Map<string, string>();
    for (const m of this.nifty500Members) {
      sectorBySymbol.set(m.nse_symbol.toUpperCase(), m.sector || "BROAD_MARKET");
    }
    const equityCandidates = new Set<string>();
    for (const eq of STARTER_CONSTITUENT_STOCKS) {
      equityCandidates.add(eq.instrument);
    }
    for (const m of this.nifty500Members) {
      const inst = `${m.nse_symbol}-EQ`;
      if (this.mtfHistory[inst]?.[tf]?.length || this.mtfHistory[inst]?.["5m"]?.length || this.mtfHistory[inst]?.["1D"]?.length) {
        equityCandidates.add(inst);
      }
    }
    for (const inst of Object.keys(this.instrumentMap)) {
      const meta = this.instrumentMap[inst];
      if (meta?.asset_class === "EQUITY" && meta.instrument) {
        equityCandidates.add(meta.instrument);
      }
    }

    for (const inst of equityCandidates) {
      if (seenInstruments.has(inst)) continue;
      const eqBars = this.getBarsForTimeframe("BANKNIFTY", "EQUITY", tf, inst);
      if (eqBars.length < 10) continue;
      seenInstruments.add(inst);
      const baseSym = inst.replace(/-EQ$/i, "").toUpperCase();
      const sector = sectorBySymbol.get(baseSym) || "BANKING";
      const an = this.getIndexAnalytics("BANKNIFTY", tf, "EQUITY", inst, { researchFallback: true });
      const report = runAdaptiveDecisionEngine({
        underlying: "BANKNIFTY",
        instrument: inst,
        assetClass: "EQUITY",
        timeframe: tf,
        bars: eqBars,
        mtfRows: [],
        dataContract: an.data_contract,
        marketState: "CLOSED",
        configVersion: cfg.version,
        lotSize: 1,
        capital: this.riskSettings.capital ?? 500000,
        riskPercent: this.riskSettings.risk_percent ?? 0.5,
      });
      const assetPath = validateAssetResearchPath({
        instrument: inst,
        assetClass: "EQUITY",
        hasPriceBars: eqBars.length > 0,
        lotSize: 1,
        tickSize: 0.05,
      });
      entries.push({
        report,
        sector,
        spreadPct: 0.08,
        assetPath,
      });
    }

    // 3. Active Options Contracts (ATM/loaded CE/PE contracts verified on Options path)
    const optionCandidates = Object.values(this.instrumentMap)
      .filter((m) => m.asset_class === "OPTIONS" && m.instrument)
      .slice(0, 20);
    for (const opt of optionCandidates) {
      if (seenInstruments.has(opt.instrument)) continue;
      const optUnderlying: UnderlyingSymbol = opt.underlying === "NIFTY" ? "NIFTY" : "BANKNIFTY";
      const optBars = this.getBarsForTimeframe(optUnderlying, "OPTIONS", tf, opt.instrument);
      if (optBars.length < 10) continue;
      seenInstruments.add(opt.instrument);
      const optAn = this.getIndexAnalytics(optUnderlying, tf, "OPTIONS", opt.instrument, { researchFallback: true });
      const hasGreeks = Array.isArray(this.greeksSnapshot?.contracts) && (this.greeksSnapshot.contracts as unknown[]).length > 0;
      const report = runAdaptiveDecisionEngine({
        underlying: optUnderlying,
        instrument: opt.instrument,
        assetClass: "OPTIONS",
        timeframe: tf,
        bars: optBars,
        mtfRows: [],
        dataContract: optAn.data_contract,
        marketState: "CLOSED",
        configVersion: cfg.version,
        lotSize: opt.lot_size ?? (optUnderlying === "BANKNIFTY" ? 15 : 75),
        tickSize: 0.05,
        capital: this.riskSettings.capital ?? 500000,
        riskPercent: this.riskSettings.risk_percent ?? 0.5,
      });
      const assetPath = validateAssetResearchPath({
        instrument: opt.instrument,
        assetClass: "OPTIONS",
        isExpired: opt.expiry ? Date.parse(`${opt.expiry}T15:30:00+05:30`) < Date.now() : false,
        hasPriceBars: optBars.length > 0,
        lotSize: opt.lot_size ?? (optUnderlying === "BANKNIFTY" ? 15 : 75),
        tickSize: 0.05,
        hasGreeks,
      });
      entries.push({
        report,
        sector: `${optUnderlying}_OPTIONS`,
        spreadPct: 0.2,
        assetPath,
      });
    }

    // 4. MCX Commodity Contracts (isolated MCX cohort with session & expiry validation)
    const mcxReport = this.getMcxMarketReport();
    const mcxSessionValid =
      mcxReport.calendar_status === "CONFIGURED" &&
      mcxReport.session_phase !== "HOLIDAY" &&
      mcxReport.session_phase !== "CLOSED";
    for (const mcxSnap of mcxReport.contracts) {
      if (seenInstruments.has(mcxSnap.instrument)) continue;
      const mcxBars = this.getBarsForTimeframe("BANKNIFTY", "COMMODITY", tf, mcxSnap.instrument);
      if (mcxBars.length < 10) continue;
      seenInstruments.add(mcxSnap.instrument);
      const mcxContractMeta = this.mcxContracts.find((c) => c.instrument === mcxSnap.instrument);
      const mcxAn = this.getIndexAnalytics("BANKNIFTY", tf, "COMMODITY", mcxSnap.instrument, { researchFallback: true });
      const report = runAdaptiveDecisionEngine({
        underlying: "BANKNIFTY",
        instrument: mcxSnap.instrument,
        assetClass: "COMMODITY",
        timeframe: tf,
        bars: mcxBars,
        mtfRows: [],
        dataContract: mcxAn.data_contract,
        marketState: mcxSessionValid ? "OPEN" : "CLOSED",
        configVersion: cfg.version,
        isContractExpired: mcxSnap.contract_status === "EXPIRED",
        lotSize: mcxContractMeta?.lot_size ?? 1,
        tickSize: mcxContractMeta?.tick_size ?? 1,
        capital: this.riskSettings.capital ?? 500000,
        riskPercent: this.riskSettings.risk_percent ?? 0.5,
      });
      const assetPath = validateAssetResearchPath({
        instrument: mcxSnap.instrument,
        assetClass: "COMMODITY",
        isExpired: mcxSnap.contract_status === "EXPIRED",
        hasPriceBars: mcxBars.length > 0,
        lotSize: mcxContractMeta?.lot_size ?? 1,
        tickSize: mcxContractMeta?.tick_size ?? 1,
        mcxSessionValid,
      });
      entries.push({
        report,
        sector: `MCX_${mcxSnap.category}`,
        spreadPct: 0.1,
        assetPath,
      });
    }

    const totalRegisteredUniverse = Math.max(
      entries.length,
      2 + this.nifty500Members.length + this.mcxContracts.length
    );
    return runCandidateSelectionLayer({
      entries,
      universeSize: totalRegisteredUniverse,
      existingDedupeHashes: existingHashes,
      maxPositions,
      maxSectorExposure,
    });
  }

  getSupervisorStatus(underlying: UnderlyingSymbol = "BANKNIFTY"): SupervisorStatusReport {
    const res = this.getSystemResources();
    const health = db.ping();
    const dec = this.getAdaptiveDecision(underlying, "5m");
    const cands = this.getCandidateSelectionReport("5m");
    const engineCount = this.engineReport?.engines.length ?? 37;
    const ctx = {
      underlying,
      dataHealthy: dec.data_contract.overall_status === "AVAILABLE",
      expiredContractsCount: this.resolveNearFuturesContract(underlying).expired ? 1 : 0,
      enginesActiveCount: engineCount,
      sqliteOk: res.sqlite_integrity.ok,
      rssMb: res.memory_mb.rss,
      ramBudgetMb: res.watermarks.windows_host_ram_budget_mb ?? 8192,
      quarantinedCount: this.quarantinedRecords.length,
      dbWriteErrors: health.write_error_count ?? 0,
      decisionReport: dec,
      candidateSelectedCount: cands.selected_count,
      candidateDuplicateCount: cands.duplicate_count,
      calibratedScenariosCount: dec.ranked_scenarios.filter((s) => s.calibration_status === "CALIBRATED").length,
    };
    const { agents } = centralSupervisor.evaluateAgents(ctx);
    return centralSupervisor.getStatusReport(agents);
  }

  async diagnoseSupervisor(underlying: UnderlyingSymbol = "BANKNIFTY"): Promise<SupervisorStatusReport> {
    const res = this.getSystemResources();
    const health = db.ping();
    const dec = this.getAdaptiveDecision(underlying, "5m");
    const cands = this.getCandidateSelectionReport("5m");
    const engineCount = this.engineReport?.engines.length ?? 37;
    return centralSupervisor.runDiagnose({
      underlying,
      dataHealthy: dec.data_contract.overall_status === "AVAILABLE",
      expiredContractsCount: this.resolveNearFuturesContract(underlying).expired ? 1 : 0,
      enginesActiveCount: engineCount,
      sqliteOk: res.sqlite_integrity.ok,
      rssMb: res.memory_mb.rss,
      ramBudgetMb: res.watermarks.windows_host_ram_budget_mb ?? 8192,
      quarantinedCount: this.quarantinedRecords.length,
      dbWriteErrors: health.write_error_count ?? 0,
      decisionReport: dec,
      candidateSelectedCount: cands.selected_count,
      candidateDuplicateCount: cands.duplicate_count,
      calibratedScenariosCount: dec.ranked_scenarios.filter((s) => s.calibration_status === "CALIBRATED").length,
    });
  }

  selfHealSupervisor(
    action:
      | "REBUILD_DERIVED_CACHE"
      | "RUN_RETENTION_POLICY"
      | "VERIFY_BACKUP_INTEGRITY"
      | "SAFE_RETRY_ALERTS"
      | "SAFE_RECONNECT_STREAM"
      | "ALL" = "ALL",
    onSafeReconnect?: () => { triggered: boolean; status: string }
  ) {
    return centralSupervisor.runSelfHeal(action, {
      onCacheRebuild: () => this.invalidateEngineCaches(true),
      onSafeRetryAlerts: () => {
        const retryable = db
          .loadAlertLedger(50)
          .filter((a) => a.state === "RETRYING" || a.state === "FAILED");
        if (!retryable.length) {
          return { attempted: 0, retried: 0, skipped_reason: "NO_RETRYABLE_ALERTS" };
        }
        if (!this.telegramConfigured()) {
          return { attempted: retryable.length, retried: 0, skipped_reason: "NOT_CONFIGURED" };
        }
        if (this.alertsPaused) {
          return { attempted: retryable.length, retried: 0, skipped_reason: "ALERTS_PAUSED" };
        }
        return { attempted: retryable.length, retried: 0, skipped_reason: "QUEUED_FOR_NEXT_VERIFIED_SIGNAL" };
      },
      onSafeReconnectStream: () => {
        if (onSafeReconnect) return onSafeReconnect();
        if (!this.credentialsConfigured()) {
          return { triggered: false, status: "SKIPPED_NOT_CONFIGURED" };
        }
        if (this.userStopped) {
          return { triggered: false, status: "SKIPPED_USER_STOPPED" };
        }
        if (this.streamRunning) {
          return { triggered: false, status: "ALREADY_CONNECTED" };
        }
        return { triggered: false, status: "RECONNECT_READY_VIA_SERVER" };
      },
    });
  }

  verifySupervisorProposalSandbox(proposalId: string, underlying: UnderlyingSymbol = "BANKNIFTY"): SupervisorProposalRecord | null {
    const dec = this.getAdaptiveDecision(underlying, "5m");
    return centralSupervisor.verifyProposalInSandbox(proposalId, { decisionReport: dec });
  }

  approveSupervisorProposal(proposalId: string, reviewer?: string, note?: string): SupervisorProposalRecord | null {
    return centralSupervisor.approveProposal(proposalId, reviewer, note);
  }

  rejectSupervisorProposal(proposalId: string, reviewer?: string, note?: string): SupervisorProposalRecord | null {
    return centralSupervisor.rejectProposal(proposalId, reviewer, note);
  }
}

export const store = new MemoryStore();
