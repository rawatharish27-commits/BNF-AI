import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureAppDirectories, resolveAppPaths, type AppPaths } from "./app_paths.js";
import type { ResearchConfig, RiskSettings } from "./types.js";

export const CURRENT_CONFIG_SCHEMA_VERSION = "2.6.0-starter";

export const DEFAULT_RESEARCH_CONFIG: ResearchConfig = {
  version: CURRENT_CONFIG_SCHEMA_VERSION,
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
  session_calendar: "NSE_FO_2026",
  session_holidays_file: "config/nse_fo_holidays_2026.json",
  event_calendar_file: null,
  classification_labels_file: null,
  underlying_map_file: "config/underlying_map.example.json",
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

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  starter_thresholds_unvalidated: boolean;
}

export interface ConfigHealthReport {
  checked_at: string;
  status: "HEALTHY" | "DEGRADED" | "INVALID";
  research_config_path: string;
  research_config_exists: boolean;
  schema_version: string;
  config_hash: string;
  provenance: string;
  starter_thresholds_unvalidated: boolean;
  starter_notice: string;
  migrated_fields: string[];
  preserved_user_overrides: boolean;
  directories: {
    ok: boolean;
    created_count: number;
    errors: string[];
  };
  validation: ConfigValidationResult;
  risk_settings: {
    configured: boolean;
    valid: boolean;
    errors: string[];
  };
  calendars: {
    nse_2026: { valid: boolean; count: number; warnings: string[]; errors: string[] };
    mcx_2026: { valid: boolean; count: number; warnings: string[]; errors: string[] };
  };
  instruments: {
    nifty500_universe: { valid: boolean; count: number; errors: string[] };
    mcx_contracts: { valid: boolean; count: number; errors: string[] };
  };
}

function readJsonSafe<T>(filePath: string): { ok: boolean; data: T | null; error?: string } {
  if (!fs.existsSync(filePath)) return { ok: false, data: null, error: "FILE_NOT_FOUND" };
  try {
    return { ok: true, data: JSON.parse(fs.readFileSync(filePath, "utf-8")) as T };
  } catch (err) {
    return { ok: false, data: null, error: err instanceof Error ? err.message : "INVALID_JSON" };
  }
}

export function validateResearchConfigSchema(cfg: Partial<ResearchConfig>): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!cfg.version || typeof cfg.version !== "string") {
    errors.push("Missing or invalid config version.");
  }
  const numericBounds: Array<[keyof ResearchConfig, number, number]> = [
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
  for (const [k, minVal, maxVal] of numericBounds) {
    const val = Number(cfg[k]);
    if (!Number.isFinite(val) || val < minVal || val > maxVal) {
      errors.push(`${String(k)} must be within [${minVal}, ${maxVal}].`);
    }
  }
  const starterUnvalidated =
    !cfg.threshold_profile ||
    cfg.threshold_profile.includes("STARTER") ||
    cfg.threshold_profile.includes("REVIEW_REQUIRED");
  if (starterUnvalidated) {
    warnings.push(
      "Threshold profile remains STARTER_DEFAULTS_REVIEW_REQUIRED (unvalidated starter values must not be auto-promoted)."
    );
  }
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    starter_thresholds_unvalidated: starterUnvalidated,
  };
}

export function validateRiskSettingsSchema(
  risk: Partial<RiskSettings> | null | undefined
): { configured: boolean; valid: boolean; errors: string[] } {
  if (!risk) return { configured: false, valid: true, errors: [] };
  const errors: string[] = [];
  if (risk.capital !== null && risk.capital !== undefined && (!Number.isFinite(risk.capital) || risk.capital <= 0)) {
    errors.push("capital must be a positive finite number or null.");
  }
  if (risk.risk_percent !== undefined && (!Number.isFinite(risk.risk_percent) || risk.risk_percent <= 0 || risk.risk_percent > 10)) {
    errors.push("risk_percent must be > 0 and <= 10.");
  }
  return {
    configured: Boolean(risk.capital && risk.capital > 0),
    valid: errors.length === 0,
    errors,
  };
}

export function validateCalendarFile(
  filePath: string,
  kind: "NSE" | "MCX"
): { valid: boolean; count: number; warnings: string[]; errors: string[] } {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (!fs.existsSync(filePath)) {
    return { valid: false, count: 0, warnings, errors: [`Missing ${kind} calendar file: ${path.basename(filePath)}`] };
  }
  const read = readJsonSafe<unknown>(filePath);
  if (!read.ok || !read.data) {
    return { valid: false, count: 0, warnings, errors: [`Invalid ${kind} calendar JSON: ${read.error}`] };
  }
  if (kind === "NSE") {
    if (!Array.isArray(read.data)) {
      return { valid: false, count: 0, warnings, errors: ["NSE holiday calendar must be an array of YYYY-MM-DD strings."] };
    }
    const invalidDates = read.data.filter((d) => typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d));
    if (invalidDates.length > 0) errors.push(`NSE calendar contains ${invalidDates.length} invalid date strings.`);
    return { valid: errors.length === 0, count: read.data.length, warnings, errors };
  }

  const obj = read.data as { holidays?: Array<{ date?: string }>; note?: string; official_verified?: boolean };
  if (!Array.isArray(obj.holidays)) {
    return { valid: false, count: 0, warnings, errors: ["MCX holiday calendar missing holidays array."] };
  }
  const invalidDates = obj.holidays.filter((h) => !h?.date || !/^\d{4}-\d{2}-\d{2}$/.test(h.date));
  if (invalidDates.length > 0) errors.push(`MCX calendar contains ${invalidDates.length} malformed holiday entries.`);
  if (!obj.official_verified) {
    warnings.push("MCX 2026 holiday calendar requires comparison/verification against official MCX circular.");
  }
  return { valid: errors.length === 0, count: obj.holidays.length, warnings, errors };
}

export function validateInstrumentFile(
  filePath: string,
  expectedArrayKey: "members" | "contracts"
): { valid: boolean; count: number; errors: string[] } {
  if (!fs.existsSync(filePath)) {
    return { valid: false, count: 0, errors: [`Missing instrument map: ${path.basename(filePath)}`] };
  }
  const read = readJsonSafe<Record<string, unknown>>(filePath);
  if (!read.ok || !read.data) {
    return { valid: false, count: 0, errors: [`Invalid JSON in ${path.basename(filePath)}: ${read.error}`] };
  }
  const list = read.data[expectedArrayKey];
  if (!Array.isArray(list) || list.length === 0) {
    return { valid: false, count: 0, errors: [`${path.basename(filePath)} missing non-empty ${expectedArrayKey} array.`] };
  }
  return { valid: true, count: list.length, errors: [] };
}

export function computeConfigHash(cfg: ResearchConfig): string {
  const canonical: Record<string, unknown> = {};
  for (const key of Object.keys(cfg).sort()) {
    if (key === "config_hash") continue;
    canonical[key] = cfg[key as keyof ResearchConfig];
  }
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function ensureAndMigrateConfig(
  paths: AppPaths = resolveAppPaths()
): {
  config: ResearchConfig;
  migratedFields: string[];
  createdDefault: boolean;
  preservedUserOverrides: boolean;
  provenance: string;
} {
  ensureAppDirectories(paths);
  const cfgPath = paths.researchConfig;
  const exists = fs.existsSync(cfgPath);
  const read = exists ? readJsonSafe<Partial<ResearchConfig>>(cfgPath) : { ok: false, data: null };
  const existingData = read.ok && read.data ? read.data : {};

  const migratedFields: string[] = [];
  const merged: ResearchConfig = { ...DEFAULT_RESEARCH_CONFIG };
  for (const key of Object.keys(DEFAULT_RESEARCH_CONFIG) as (keyof ResearchConfig)[]) {
    if (existingData[key] !== undefined && existingData[key] !== null) {
      (merged as unknown as Record<string, unknown>)[key] = existingData[key];
    } else if (exists) {
      migratedFields.push(String(key));
    }
  }

  // Merge nested storage_policy safely without dropping user overrides
  merged.storage_policy = {
    ...DEFAULT_RESEARCH_CONFIG.storage_policy!,
    ...(existingData.storage_policy || {}),
  };

  // Never silently promote starter thresholds
  if (!existingData.threshold_profile) {
    merged.threshold_profile = "STARTER_DEFAULTS_REVIEW_REQUIRED";
  }

  if (!exists) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(merged, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  } else if (migratedFields.length > 0 && read.ok) {
    fs.writeFileSync(cfgPath, JSON.stringify(merged, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  }

  return {
    config: { ...merged, config_hash: computeConfigHash(merged) },
    migratedFields,
    createdDefault: !exists,
    preservedUserOverrides: exists && Boolean(read.ok),
    provenance: !exists ? "CREATED_STARTER_DEFAULT" : "LOADED_AND_VALIDATED",
  };
}

export function getConfigHealthReport(
  paths: AppPaths = resolveAppPaths(),
  kvRisk?: Partial<RiskSettings> | null
): ConfigHealthReport {
  const dirInit = ensureAppDirectories(paths);
  const { config, migratedFields, preservedUserOverrides, provenance } = ensureAndMigrateConfig(paths);
  const validation = validateResearchConfigSchema(config);

  const fileRisk = readJsonSafe<Partial<RiskSettings>>(paths.riskSettings).data;
  const riskCheck = validateRiskSettingsSchema(kvRisk ?? fileRisk);

  const nseCal = validateCalendarFile(paths.nseHolidays2026, "NSE");
  const mcxCal = validateCalendarFile(paths.mcxHolidays2026, "MCX");
  const niftyUni = validateInstrumentFile(
    path.resolve(paths.root, config.nifty500_universe_file || "config/nifty500_universe.example.json"),
    "members"
  );
  const mcxUni = validateInstrumentFile(
    path.resolve(paths.root, config.mcx_contracts_file || "config/mcx_contracts.example.json"),
    "contracts"
  );

  const status: ConfigHealthReport["status"] =
    !validation.valid || !riskCheck.valid || !dirInit.ok
      ? "INVALID"
      : validation.warnings.length > 0 || !nseCal.valid || !mcxCal.valid || !niftyUni.valid || !mcxUni.valid
      ? "DEGRADED"
      : "HEALTHY";

  return {
    checked_at: new Date().toISOString(),
    status,
    research_config_path: paths.researchConfig,
    research_config_exists: fs.existsSync(paths.researchConfig),
    schema_version: config.version,
    config_hash: config.config_hash || computeConfigHash(config),
    provenance,
    starter_thresholds_unvalidated: validation.starter_thresholds_unvalidated,
    starter_notice: validation.starter_thresholds_unvalidated
      ? "Starter thresholds remain explicitly marked as STARTER_DEFAULTS_REVIEW_REQUIRED until empirical walk-forward OOS validation passes."
      : "Validated threshold profile active.",
    migrated_fields: migratedFields,
    preserved_user_overrides: preservedUserOverrides,
    directories: {
      ok: dirInit.ok,
      created_count: dirInit.created.length,
      errors: dirInit.errors,
    },
    validation,
    risk_settings: riskCheck,
    calendars: {
      nse_2026: nseCal,
      mcx_2026: mcxCal,
    },
    instruments: {
      nifty500_universe: niftyUni,
      mcx_contracts: mcxUni,
    },
  };
}
