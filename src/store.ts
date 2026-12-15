import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { db } from "./db.js";
import type {
  CompiledDecision,
  CredentialsMap,
  DecisionPillar,
  DepthSnapshot,
  EngineEntry,
  EngineReport,
  EngineStatus,
  InstrumentMeta,
  MarketSeries,
  MultiTimeframeRow,
  RawRow,
  ResearchConfig,
  ResearchEvent,
  RiskSettings,
  SignalAnalytics,
  SignalRecord,
  TimeframeKey,
  TokenGroup,
  UnderlyingSymbol,
} from "./types.js";

export const ROOT = process.cwd();
export const DATA_DIR = path.join(ROOT, "data");
export const CREDENTIALS_FILE = path.join(ROOT, "credentials.env");
export const RISK_SETTINGS_FILE = process.env.BNF_RISK_SETTINGS
  ? path.resolve(ROOT, process.env.BNF_RISK_SETTINGS)
  : path.join(DATA_DIR, "risk_settings.json");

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
};

const ENGINE_SPECS: Array<[string, string, string, string | null]> = [
  ["E00", "Instrument registry", "bnf_agent.instruments.registry", null],
  ["E01", "Ingestion and normalization", "bnf_agent.ingestion.csv_reader", "source_coverage"],
  ["E02", "Quality and synchronization", "bnf_agent.quality.validator", "quality_issues"],
  ["E03", "Multi-timeframe bars", "bnf_agent.bars.builder", "bars"],
  ["E04", "Liquidity references", "bnf_agent.liquidity.references", "liquidity"],
  ["E05", "Liquidity depth and resiliency", "bnf_agent.liquidity_depth.engine", "depth_snapshots"],
  ["E06", "Sweep research", "bnf_agent.sweep_research.engine", "sweep_observations"],
  ["E07", "Market structure", "bnf_agent.structure.engine", "structure"],
  ["E08", "FVG and order-block zones", "bnf_agent.zones.engine", "zones"],
  ["E09", "Displacement", "bnf_agent.displacement.engine", "displacement"],
  ["E10", "Auction context", "bnf_agent.auction.engine", "auction"],
  ["E11", "Futures execution/orderflow", "bnf_agent.execution.engine", "execution_observations"],
  ["E12", "Microstructure", "bnf_agent.microstructure.engine", "microstructure"],
  ["E13", "Market impact", "bnf_agent.market_impact.engine", "market_impact"],
  ["E14", "Volatility regime", "bnf_agent.volatility.engine", "volatility"],
  ["E15", "Futures positioning", "bnf_agent.positioning.engine", "positioning"],
  ["E16", "Options context", "bnf_agent.options_context.engine", "options"],
  ["E17", "Cross-market basis", "bnf_agent.cross_market.engine", "basis"],
  ["E18", "Session/event context", "bnf_agent.app.session", "session_states"],
  ["E19", "Participant behaviour research", "bnf_agent.participant_research.engine", "participant_hypotheses"],
  ["E20", "Evidence governance", "bnf_agent.evidence.governance", "evidence_summary"],
  ["E21", "Research classification", "bnf_agent.classification.engine", "classification"],
  ["E22", "Lifecycle and alert ledger", "bnf_agent.lifecycle.state", "lifecycle"],
  ["E23", "Candle/event attribution", "bnf_agent.analytics.attribution", "attribution"],
  ["E24", "Dashboard/API", "bnf_agent.api", null],
  ["E25", "Replay and analytics", "bnf_agent.analytics.replay", "events"],
  ["E26", "Storage/audit/configuration", "bnf_agent.storage.sqlite_store", "config"],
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
  const out: Partial<CredentialsMap> = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim() as keyof CredentialsMap;
      if (!ENV_KEYS.includes(key)) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) out[key] = val;
    }
  } catch {
    // ignore read errors
  }
  return out;
}

export function loadConfig(): ResearchConfig {
  const cfgPath = process.env.BNF_CONFIG
    ? path.resolve(ROOT, process.env.BNF_CONFIG)
    : path.join(ROOT, "config/research.json");
  const loaded = safeReadJson<Partial<ResearchConfig>>(cfgPath);
  const { configured } = loadHolidays();
  const merged: ResearchConfig = {
    ...DEFAULT_CONFIG,
    ...(loaded || {}),
    session_calendar: configured ? "NSE_FO_2026" : (loaded?.session_calendar || DEFAULT_CONFIG.session_calendar),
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

export function loadHolidays(): { configured: boolean; holidays: string[]; invalid?: string } {
  const holidaysFile = path.join(ROOT, "config/nse_fo_holidays_2026.json");
  if (!fs.existsSync(holidaysFile)) {
    return { configured: false, holidays: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(holidaysFile, "utf-8"));
    if (!Array.isArray(parsed) || parsed.some((d) => typeof d !== "string")) {
      return { configured: true, holidays: [], invalid: "NSE holiday calendar has an invalid format." };
    }
    return { configured: true, holidays: parsed };
  } catch {
    return { configured: true, holidays: [], invalid: "Unable to read the configured NSE holiday calendar." };
  }
}

export function marketState(now = new Date(), holidays: string[] = []): string {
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
  if (holidays.includes(isoDate)) {
    return "CLOSED_HOLIDAY";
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
  return ["PASS", "Pipeline output present; inspect source coverage and engine limitations."];
}

export function buildEngineReport(data?: Record<string, unknown>): EngineReport {
  const d = data || {};
  const engines: EngineEntry[] = ENGINE_SPECS.map(([id, engine, module, key]) => {
    let status: EngineStatus;
    let detail: string;
    if (key !== null && !(key in d)) {
      status = "NOT_RUN";
      detail = "No successful pipeline result recorded.";
    } else {
      [status, detail] = engineStatusFor(id, d);
    }
    return { id, engine, status, module, detail };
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
  return {
    generated_at: new Date().toISOString(),
    engine_count: engines.length,
    counts,
    engines,
    data_coverage: (d.coverage as Record<string, unknown>) || {},
    source_coverage: (d.source_coverage as Record<string, number>) || {},
  };
}

export function validateRows(rows: RawRow[], maxSkewSeconds: number | null = null) {
  const issues: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const last = new Map<string, string>();
  const nonNeg = ["volume", "bid_size", "ask_size", "trade_size", "oi"] as const;

  for (const r of rows) {
    const n = r.row_number;
    if (!["SPOT", "FUTURES", "OPTIONS"].includes(r.asset_class)) {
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
    if (prevTs && r.timestamp < prevTs) {
      issues.push({ row: n, code: "OUT_OF_ORDER", severity: "WARNING" });
    }
    if (!prevTs || r.timestamp > prevTs) {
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
  const enabled = capital !== null && costs !== null && slippage !== null;
  return {
    capital,
    risk_percent: 0.5,
    estimated_cost_per_lot: costs,
    slippage_per_unit: slippage,
    quantity_sizing: enabled ? "ENABLED" : "DISABLED",
  };
}

export function sizeFuturesLots(
  settings: RiskSettings,
  entry: number,
  stopLoss: number,
  lotSize: number | null
): { status: string; lots: number | null } {
  if (settings.quantity_sizing !== "ENABLED" || settings.capital === null) {
    return { status: "DISABLED_SETTINGS_INCOMPLETE", lots: null };
  }
  if (!lotSize || lotSize <= 0) {
    return { status: "DISABLED_LOT_SIZE_UNAVAILABLE", lots: null };
  }
  const riskBudget = settings.capital * 0.005;
  const lossPerLot =
    Math.abs(entry - stopLoss) * lotSize +
    (settings.slippage_per_unit || 0) * lotSize +
    (settings.estimated_cost_per_lot || 0);
  if (lossPerLot <= 0) {
    return { status: "DISABLED_INVALID_COST_BASIS", lots: null };
  }
  const lots = Math.floor(riskBudget / lossPerLot);
  if (lots < 1) {
    return { status: "RISK_LIMIT_TOO_SMALL", lots: 0 };
  }
  return { status: "SIZED", lots };
}

function roundToTick(price: number, tickSize = 0.05): number {
  return Math.round(price / tickSize) * tickSize;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

// Resample ticks or sub-bars into N-minute / Daily / Weekly OHLC bars without altering input rows
export function resampleBars(rows: RawRow[], minutes: number): RawRow[] {
  if (!rows.length) return [];
  const msStep = minutes * 60 * 1000;
  const buckets = new Map<number, RawRow>();
  for (const r of rows) {
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t)) continue;
    let b: number;
    if (minutes >= 10080) {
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
    } else {
      b = Math.floor(t / msStep) * msStep;
    }
    const hi = r.high ?? r.close;
    const lo = r.low ?? r.close;
    const op = r.open ?? r.close;
    const existing = buckets.get(b);
    if (!existing) {
      buckets.set(b, {
        ...r,
        timestamp: new Date(b).toISOString(),
        open: op,
        high: hi,
        low: lo,
        close: r.close,
        volume: r.volume ?? 0,
      });
    } else {
      existing.high = Math.max(existing.high ?? existing.close, hi);
      existing.low = Math.min(existing.low ?? existing.close, lo);
      existing.close = r.close;
      existing.volume = (existing.volume ?? 0) + (r.volume ?? 0);
      existing.oi = r.oi ?? existing.oi;
      existing.bid = r.bid ?? existing.bid;
      existing.ask = r.ask ?? existing.ask;
    }
  }
  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => v);
}

class MemoryStore {
  rawEvents: RawRow[] = [];
  researchEvents: ResearchEvent[] = [];
  lifecycle: Array<Record<string, unknown>> = [];
  depthEvents: DepthSnapshot[] = [];
  configVersions: Array<Record<string, unknown>> = [];
  activeSignals: Array<Record<string, unknown>> = [];
  sentSignalIds = new Set<string>();

  riskSettings: RiskSettings = {
    capital: null,
    risk_percent: 0.5,
    estimated_cost_per_lot: null,
    slippage_per_unit: null,
    quantity_sizing: "DISABLED",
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

  constructor() {
    this.hydrateFromEnvAndFiles();
  }

  private hydrateFromEnvAndFiles() {
    const fileEnv = parseLocalEnvFile(CREDENTIALS_FILE);
    const dbCreds = db.getKv<Partial<CredentialsMap>>("credentials_local") || {};
    for (const key of ENV_KEYS) {
      const val = process.env[key] || fileEnv[key] || dbCreds[key];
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

    // Hydrate persisted raw events, depth events, research events, and active signals from SQLite
    this.rawEvents = db.loadRecentRawEvents(5000);
    this.depthEvents = db.loadRecentDepthEvents(500);
    this.researchEvents = db.loadRecentResearchEvents(1000);
    this.activeSignals = db.loadActiveSignals();
    for (const sig of this.activeSignals) {
      if (typeof sig.signal_id === "string") {
        this.sentSignalIds.add(sig.signal_id);
      }
    }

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

    // Hydrate persisted multi-timeframe candles for BANKNIFTY & NIFTY Spot + Futures
    const hydrateList: string[] = ["BANKNIFTY-SPOT", "NIFTY-SPOT"];
    for (const meta of Object.values(this.instrumentMap)) {
      if (meta.asset_class === "FUTURES" && !meta.instrument.includes("-FUT-NEXT-")) {
        hydrateList.push(meta.instrument);
      }
    }
    for (const inst of Array.from(new Set(hydrateList))) {
      const c5 = db.loadHistoryCandles(inst, "FIVE_MINUTE")?.candles;
      if (c5?.length) {
        this.setMtfHistory(inst, "5m", c5);
        this.setMtfHistory(inst, "15m", resampleBars(c5, 15));
        this.setMtfHistory(inst, "30m", resampleBars(c5, 30));
        this.setMtfHistory(inst, "1h", resampleBars(c5, 60));
      }
      const c3 = db.loadHistoryCandles(inst, "THREE_MINUTE")?.candles;
      if (c3?.length) this.setMtfHistory(inst, "3m", c3);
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
  }

  setMtfHistory(instrument: string, tf: TimeframeKey, rows: RawRow[]): void {
    if (!this.mtfHistory[instrument]) this.mtfHistory[instrument] = {};
    this.mtfHistory[instrument][tf] = rows.slice(-600);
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
    for (const k of ENV_KEYS) {
      if (input[k] !== undefined && input[k] !== "") {
        this.credentials[k] = input[k];
        process.env[k] = input[k];
      } else if (input[k] === "" && (k === "BNF_TELEGRAM_BOT_TOKEN" || k === "BNF_TELEGRAM_CHAT_ID")) {
        delete this.credentials[k];
        delete process.env[k];
      }
    }
    const lines = ["# Local Angel One settings; excluded from Git."];
    for (const key of ENV_KEYS) {
      const val = this.getCred(key);
      lines.push(`${key}=${JSON.stringify(val)}`);
    }
    safePrivateWrite(CREDENTIALS_FILE, lines.join("\n") + "\n");
    db.setKv("credentials_local", this.credentials);
  }

  updateRiskSettings(payload: unknown): RiskSettings {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error(
        "Risk settings must contain only capital, estimated_cost_per_lot, and slippage_per_unit."
      );
    }
    const allowed = new Set(["capital", "estimated_cost_per_lot", "slippage_per_unit"]);
    const keys = Object.keys(payload);
    if (keys.some((k) => !allowed.has(k))) {
      throw new Error(
        "Risk settings must contain only capital, estimated_cost_per_lot, and slippage_per_unit."
      );
    }
    const obj = payload as Record<string, unknown>;
    const updated = formatPublicRisk({
      capital: obj.capital as number | null,
      estimated_cost_per_lot: obj.estimated_cost_per_lot as number | null,
      slippage_per_unit: obj.slippage_per_unit as number | null,
    });
    this.riskSettings = updated;
    safePrivateWrite(RISK_SETTINGS_FILE, JSON.stringify(updated));
    db.setKv("risk_settings", updated);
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
    for (const asset of ["SPOT", "FUTURES", "OPTIONS"]) {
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

    return {
      generated_at: new Date().toISOString(),
      source_as_of: newestIso,
      live_as_of: liveNewestIso,
      age_seconds: ageSeconds,
      stale_after_seconds: STALE_AFTER_SECONDS,
      has_live_data: this.liveSeries.length > 0,
      is_stale: ageSeconds === null || ageSeconds > STALE_AFTER_SECONDS,
      series: allSeries,
      latest,
      depth: this.liveDepth,
      coverage: counts,
      limitations: {
        spot: "BANKNIFTY Spot index feed is LTP/OHLC only; index volume, OI, bid/ask and depth are not supplied.",
        derivatives: "Futures/options are broker WebSocket samples; volume is the cumulative-volume delta per sample.",
        depth: "Displayed five-level book is a snapshot proxy, not executed flow or hidden liquidity.",
        greeks: "Greeks are available only after an explicit Angel One option-Greeks refresh.",
      },
      warnings: [] as string[],
    };
  }

  ingestCandlesToPipeline(rows: RawRow[], isHistory: boolean): void {
    const cfg = loadConfig();
    const numbered: RawRow[] = rows.map((r, i) => ({
      ...r,
      row_number: i + 1,
    }));

    const existingKeys = new Set(
      this.rawEvents.map((r) => `${r.asset_class}:${r.instrument}:${r.timestamp}`)
    );
    const newlyAdded: RawRow[] = [];
    for (const r of numbered) {
      const k = `${r.asset_class}:${r.instrument}:${r.timestamp}`;
      if (!existingKeys.has(k)) {
        this.rawEvents.push(r);
        newlyAdded.push(r);
        existingKeys.add(k);
      }
    }
    if (newlyAdded.length) {
      db.insertRawEvents(newlyAdded);
    }
    if (this.rawEvents.length > 15000) {
      this.rawEvents = this.rawEvents.slice(-15000);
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

    // Structure breaks (CHoCH / BOS)
    const structureBreaks: Array<Record<string, unknown>> = [];
    for (let i = 1; i < analysisBars.length; i++) {
      const bar = analysisBars[i];
      const prevBar = analysisBars[i - 1];
      const lastHigh = swingHighs.filter((s) => s.idx < i).slice(-1)[0];
      const lastLow = swingLows.filter((s) => s.idx < i).slice(-1)[0];
      if (lastHigh && prevBar.close <= lastHigh.price && bar.close > lastHigh.price) {
        structureBreaks.push({
          event: "BULLISH_CHOCH",
          instrument: bar.instrument,
          asset_class: bar.asset_class,
          time: bar.timestamp,
          price: bar.close,
          reference: lastHigh.price,
          evidence: "DERIVED",
        });
      }
      if (lastLow && prevBar.close >= lastLow.price && bar.close < lastLow.price) {
        structureBreaks.push({
          event: "BEARISH_CHOCH",
          instrument: bar.instrument,
          asset_class: bar.asset_class,
          time: bar.timestamp,
          price: bar.close,
          reference: lastLow.price,
          evidence: "DERIVED",
        });
      }
    }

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

    // Options context from latest OPTIONS snapshots + matched Angel One Greeks IV
    const greekContracts = Array.isArray(this.greeksSnapshot?.contracts)
      ? (this.greeksSnapshot.contracts as Array<Record<string, unknown>>)
      : [];
    const optLatest = this.liveLatest.filter((x) => x.asset_class === "OPTIONS");
    const optionsRows = optLatest.map((x) => {
      const meta = Object.values(this.instrumentMap).find((m) => m.instrument === x.instrument);
      const gk = meta?.strike && meta?.option_type
        ? greekContracts.find(
            (g) => Number(g.strike) === meta.strike && String(g.option_type) === meta.option_type
          )
        : undefined;
      return {
        instrument: x.instrument,
        expiry: meta?.expiry || null,
        strike: meta?.strike || null,
        option_type: meta?.option_type || null,
        premium: x.last_price,
        volume: x.volume,
        oi: x.oi,
        iv: gk?.implied_volatility ?? null,
        evidence: "OBSERVED",
      };
    });

    // Cross-market Spot / Futures basis
    const spotLatest = this.liveLatest.find((x) => x.asset_class === "SPOT");
    const futLatest = this.liveLatest.find((x) => x.asset_class === "FUTURES");
    const basisObservations =
      spotLatest && futLatest && Number.isFinite(Number(spotLatest.last_price)) && Number.isFinite(Number(futLatest.last_price))
        ? [
            {
              spot: spotLatest.instrument,
              future: futLatest.instrument,
              spot_time: spotLatest.timestamp,
              future_time: futLatest.timestamp,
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
      if (this.researchEvents.length > 5000) {
        this.researchEvents = this.researchEvents.slice(-5000);
      }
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

    const { holidays } = loadHolidays();
    const sessionStates = {
      status: "OK",
      market_state: marketState(new Date(), holidays),
      session_calendar: cfg.session_calendar,
      opening_ranges: openingRanges.length,
      updated_at: new Date().toISOString(),
    };
    const depthSnapshots = this.depthEvents.slice(-50);

    const sections: Record<string, unknown> = {
      opening_range: openingRangeSection,
      session_states: sessionStates,
      liquidity: { status: "OK", references: liquidityRefs },
      depth_snapshots: depthSnapshots,
      sweep_observations: sweepObservations,
      sweep_resolutions: { resolutions: [] },
      structure: { status: "OK", events: structureEvents },
      structure_labels: [],
      structure_breaks: structureBreaks,
      zones,
      displacement: { status: "OK", events: displacementEvents },
      volatility,
      auction,
      execution_observations: executionObservations,
      microstructure,
      market_impact: marketImpact,
      positioning,
      options: optionsRows,
      options_expiry_summary: [],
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
      fvg: { status: "OK" },
      order_blocks: { status: "OK" },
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
    };

    const report = buildEngineReport(pipelineData);
    if (isHistory) {
      this.historyResearchExports = sections;
      this.historyEngineReport = report;
    } else {
      this.researchExports = sections;
      this.engineReport = report;
    }
  }

  getBarsForTimeframe(
    underlying: UnderlyingSymbol,
    assetClass: "SPOT" | "FUTURES",
    tf: TimeframeKey
  ): RawRow[] {
    const tfMinutes: Record<TimeframeKey, number> = {
      "3m": 3,
      "5m": 5,
      "15m": 15,
      "30m": 30,
      "1h": 60,
      "1D": 1440,
      "1W": 10080,
    };
    let targetInst = `${underlying}-SPOT`;
    if (assetClass === "FUTURES") {
      const futMeta = Object.values(this.instrumentMap).find(
        (m) => m.asset_class === "FUTURES" && m.underlying === underlying && !m.instrument.includes("-FUT-NEXT-")
      );
      if (futMeta) targetInst = futMeta.instrument;
    }

    let histBars: RawRow[] = this.mtfHistory[targetInst]?.[tf] || [];
    if (!histBars.length) {
      const base5 =
        this.mtfHistory[targetInst]?.["5m"] ||
        (underlying === "BANKNIFTY" && assetClass === "SPOT" ? this.historyPayload?.candles : undefined) ||
        (underlying === "BANKNIFTY" && assetClass === "FUTURES" ? this.futuresHistoryCandles : undefined) ||
        [];
      if (base5.length) {
        histBars = tf === "5m" ? base5 : resampleBars(base5, tfMinutes[tf]);
      }
    }

    const livePoints = this.liveSeries
      .filter((s) => {
        if (s.asset_class !== assetClass) return false;
        if (assetClass === "SPOT") return s.instrument === `${underlying}-SPOT`;
        return s.instrument.startsWith(`${underlying}-FUT`) && !s.instrument.includes("-FUT-NEXT-");
      })
      .sort((a, b) => (a.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) - (b.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) || b.points.length - a.points.length)
      .flatMap((s) => s.points);

    const liveBars = resampleBars(livePoints, tfMinutes[tf]);
    if (!histBars.length) return liveBars.slice(-300);
    if (!liveBars.length) return histBars.slice(-300);

    const liveFirstMs = Date.parse(liveBars[0].timestamp);
    const merged = [
      ...histBars.filter((c) => {
        const ms = Date.parse(c.timestamp);
        return Number.isFinite(ms) && ms < liveFirstMs;
      }),
      ...liveBars,
    ].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    return merged.slice(-300);
  }

  evaluateMtfMatrix(underlying: UnderlyingSymbol, assetClass: "SPOT" | "FUTURES"): MultiTimeframeRow[] {
    const tfs: Array<{ tf: TimeframeKey; role: MultiTimeframeRow["role"] }> = [
      { tf: "3m", role: "EXECUTION" },
      { tf: "5m", role: "CORE_SETUP" },
      { tf: "15m", role: "CORE_SETUP" },
      { tf: "30m", role: "HTF_CONFIRMATION" },
      { tf: "1h", role: "HTF_CONFIRMATION" },
      { tf: "1D", role: "HTF_CONFIRMATION" },
      { tf: "1W", role: "HTF_CONFIRMATION" },
    ];
    return tfs.map(({ tf, role }) => {
      const bars = this.getBarsForTimeframe(underlying, assetClass, tf);
      if (bars.length < 4) {
        return {
          timeframe: tf,
          role,
          trend: "UNAVAILABLE",
          structure: "Awaiting candles",
          last_close: bars.length ? bars[bars.length - 1].close : null,
          change_pct: null,
          bars_count: bars.length,
          last_bar_time: bars.length ? bars[bars.length - 1].timestamp : null,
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
        last_close: round2(last.close),
        change_pct: chgPct,
        bars_count: bars.length,
        last_bar_time: last.timestamp,
        support_zone: `${round2(minL)}`,
        resistance_zone: `${round2(maxH)}`,
      };
    });
  }

  getIndexAnalytics(underlying: UnderlyingSymbol, tf: TimeframeKey = "5m") {
    const futBars = this.getBarsForTimeframe(underlying, "FUTURES", tf);
    const spotBars = this.getBarsForTimeframe(underlying, "SPOT", tf);
    const primaryAsset: "FUTURES" | "SPOT" = futBars.length >= 6 ? "FUTURES" : "SPOT";
    const bars = (primaryAsset === "FUTURES" ? futBars : spotBars).slice(-220);

    // Swings, BOS/CHoCH, Sweeps, FVG, OB, Premium/Discount
    const swings: Array<{ type: "HH" | "HL" | "LH" | "LL"; price: number; time: string; idx: number }> = [];
    const swingHighs: Array<{ idx: number; price: number; time: string }> = [];
    const swingLows: Array<{ idx: number; price: number; time: string }> = [];
    const lb = 3;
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

    const sweeps: Array<Record<string, unknown>> = [];
    const breaks: Array<Record<string, unknown>> = [];
    for (let i = lb * 2; i < bars.length; i++) {
      const b = bars[i];
      const hi = b.high ?? b.close;
      const lo = b.low ?? b.close;
      const pL = swingLows.filter((s) => s.idx < i - 1).slice(-1)[0];
      const pH = swingHighs.filter((s) => s.idx < i - 1).slice(-1)[0];
      if (pL && lo < pL.price && b.close > pL.price) {
        sweeps.push({ event: "SSL_SWEEP", direction: "BULLISH", time: b.timestamp, level: round2(pL.price), extreme: round2(lo), idx: i });
      }
      if (pH && hi > pH.price && b.close < pH.price) {
        sweeps.push({ event: "BSL_SWEEP", direction: "BEARISH", time: b.timestamp, level: round2(pH.price), extreme: round2(hi), idx: i });
      }
      const prev = bars[i - 1];
      if (pH && prev.close <= pH.price && b.close > pH.price) {
        breaks.push({ event: "BULLISH_CHOCH", time: b.timestamp, price: round2(b.close), reference: round2(pH.price), idx: i });
      }
      if (pL && prev.close >= pL.price && b.close < pL.price) {
        breaks.push({ event: "BEARISH_CHOCH", time: b.timestamp, price: round2(b.close), reference: round2(pL.price), idx: i });
      }
    }

    const zones: Array<Record<string, unknown>> = [];
    for (let i = 2; i < bars.length; i++) {
      const a = bars[i - 2];
      const b = bars[i - 1];
      const c = bars[i];
      const aH = a.high ?? a.close;
      const aL = a.low ?? a.close;
      const cH = c.high ?? c.close;
      const cL = c.low ?? c.close;
      const subsequent = bars.slice(i + 1);
      if (cL > aH) {
        const tested = subsequent.some((x) => (x.low ?? x.close) <= cL);
        const mitigated = subsequent.some((x) => x.close < aH);
        zones.push({
          zone_type: "BULLISH_FVG",
          lower: round2(aH),
          upper: round2(cL),
          time: c.timestamp,
          status: mitigated ? "INVALIDATED" : tested ? "TESTED" : "FRESH",
        });
      } else if (aL > cH) {
        const tested = subsequent.some((x) => (x.high ?? x.close) >= cH);
        const mitigated = subsequent.some((x) => x.close > aL);
        zones.push({
          zone_type: "BEARISH_FVG",
          lower: round2(cH),
          upper: round2(aL),
          time: c.timestamp,
          status: mitigated ? "INVALIDATED" : tested ? "TESTED" : "FRESH",
        });
      }
      const bO = b.open ?? b.close;
      const bH = b.high ?? b.close;
      const bL = b.low ?? b.close;
      const bBody = Math.abs(b.close - bO);
      const cBody = Math.abs(c.close - (c.open ?? c.close));
      if (b.close < bO && c.close > bH && cBody > bBody * 1.4 && bBody > 0) {
        const tested = subsequent.some((x) => (x.low ?? x.close) <= bH);
        const mitigated = subsequent.some((x) => x.close < bL);
        zones.push({
          zone_type: "BULLISH_OB",
          lower: round2(bL),
          upper: round2(bH),
          time: b.timestamp,
          status: mitigated ? "INVALIDATED" : tested ? "TESTED" : "FRESH",
        });
      } else if (b.close > bO && c.close < bL && cBody > bBody * 1.4 && bBody > 0) {
        const tested = subsequent.some((x) => (x.high ?? x.close) >= bL);
        const mitigated = subsequent.some((x) => x.close > bH);
        zones.push({
          zone_type: "BEARISH_OB",
          lower: round2(bL),
          upper: round2(bH),
          time: b.timestamp,
          status: mitigated ? "INVALIDATED" : tested ? "TESTED" : "FRESH",
        });
      }
    }

    // Dealing range & Premium/Discount
    const rangeBars = bars.slice(-60);
    const dealHigh = rangeBars.length ? Math.max(...rangeBars.map((r) => r.high ?? r.close)) : 0;
    const dealLow = rangeBars.length ? Math.min(...rangeBars.map((r) => r.low ?? r.close)) : 0;
    const lastPrice = bars.length ? bars[bars.length - 1].close : 0;
    const eqPct = dealHigh > dealLow ? round2(((lastPrice - dealLow) / (dealHigh - dealLow)) * 100) : 50;
    const premiumDiscount = eqPct >= 55 ? "PREMIUM" : eqPct <= 45 ? "DISCOUNT" : "EQUILIBRIUM";

    // Futures Volume Profile (POC, VAH, VAL) + VWAP + CVD Proxy
    const vpBars = futBars.slice(-80);
    const vpMin = vpBars.length ? Math.min(...vpBars.map((r) => r.low ?? r.close)) : 0;
    const vpMax = vpBars.length ? Math.max(...vpBars.map((r) => r.high ?? r.close)) : 0;
    const binCount = 20;
    const vpBins = new Array<number>(binCount).fill(0);
    let vpTotalVol = 0;
    let pvSum = 0;
    let vSum = 0;
    let cvd = 0;
    const vwapSeries: Array<{ time: string; price: number; vwap: number; cvd: number; volume: number }> = [];

    for (const r of vpBars) {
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

    // Spot, Futures, Next-Month Calendar Spread & Basis
    const spotQuote = this.liveLatest.find((q) => q.asset_class === "SPOT" && String(q.instrument || "") === `${underlying}-SPOT`);
    const futQuote = this.liveLatest.find(
      (q) =>
        q.asset_class === "FUTURES" &&
        String(q.instrument || "").startsWith(`${underlying}-FUT`) &&
        !String(q.instrument || "").includes("-FUT-NEXT-")
    );
    const nextFutQuote = this.liveLatest.find(
      (q) => q.asset_class === "FUTURES" && String(q.instrument || "").startsWith(`${underlying}-FUT-NEXT-`)
    );
    const vixQuote = this.liveLatest.find((q) => String(q.instrument || "") === "INDIA-VIX");
    const spotLtp = spotQuote ? Number(spotQuote.last_price) : spotBars.length ? spotBars[spotBars.length - 1].close : null;
    const futLtp = futQuote ? Number(futQuote.last_price) : futBars.length ? futBars[futBars.length - 1].close : null;
    const nextFutLtp = nextFutQuote ? Number(nextFutQuote.last_price) : null;
    const basis = spotLtp !== null && futLtp !== null ? round2(futLtp - spotLtp) : null;
    const calendarSpread = futLtp !== null && nextFutLtp !== null ? round2(nextFutLtp - futLtp) : null;

    // Options Chain & PCR & Max Pain & Greeks
    const greekContracts = Array.isArray(this.greeksSnapshot?.contracts)
      ? (this.greeksSnapshot.contracts as Array<Record<string, unknown>>)
      : [];
    const optQuotes = this.liveLatest.filter(
      (q) => q.asset_class === "OPTIONS" && String(q.instrument || "").startsWith(`${underlying}-`)
    );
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
        ce_theta: number | null;
        ce_vega: number | null;
      }
    >();
    let totalCeOi = 0;
    let totalPeOi = 0;
    let totalCeVol = 0;
    let totalPeVol = 0;

    for (const q of optQuotes) {
      const meta = Object.values(this.instrumentMap).find((m) => m.instrument === q.instrument);
      if (!meta?.strike || !meta?.option_type) continue;
      const gk = greekContracts.find(
        (g) =>
          (!g.underlying || g.underlying === underlying) &&
          Number(g.strike) === meta.strike &&
          String(g.option_type) === meta.option_type
      );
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
        ce_theta: null,
        ce_vega: null,
      };
      const oi = q.oi != null ? Number(q.oi) : 0;
      const vol = q.volume != null ? Number(q.volume) : 0;
      if (meta.option_type === "CE") {
        row.ce_instrument = String(q.instrument);
        row.ce_ltp = Number(q.last_price);
        row.ce_oi = q.oi != null ? oi : null;
        row.ce_vol = q.volume != null ? vol : null;
        row.ce_iv = gk?.implied_volatility != null ? Number(gk.implied_volatility) : null;
        row.ce_delta = gk?.delta != null ? Number(gk.delta) : null;
        row.ce_gamma = gk?.gamma != null ? Number(gk.gamma) : null;
        row.ce_theta = gk?.theta != null ? Number(gk.theta) : null;
        row.ce_vega = gk?.vega != null ? Number(gk.vega) : null;
        totalCeOi += oi;
        totalCeVol += vol;
      } else {
        row.pe_instrument = String(q.instrument);
        row.pe_ltp = Number(q.last_price);
        row.pe_oi = q.oi != null ? oi : null;
        row.pe_vol = q.volume != null ? vol : null;
        row.pe_iv = gk?.implied_volatility != null ? Number(gk.implied_volatility) : null;
        row.pe_delta = gk?.delta != null ? Number(gk.delta) : null;
        totalPeOi += oi;
        totalPeVol += vol;
      }
      strikeMap.set(meta.strike, row);
    }

    const optionChain = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const maxCeStrike = optionChain.reduce((best, r) => ((r.ce_oi || 0) > (best?.ce_oi || 0) ? r : best), optionChain[0]);
    const maxPeStrike = optionChain.reduce((best, r) => ((r.pe_oi || 0) > (best?.pe_oi || 0) ? r : best), optionChain[0]);
    const atmStrike =
      spotLtp && optionChain.length
        ? optionChain.reduce((best, r) => (Math.abs(r.strike - spotLtp) < Math.abs(best.strike - spotLtp) ? r : best), optionChain[0]).strike
        : null;
    const oiPcr = totalCeOi > 0 ? round2(totalPeOi / totalCeOi) : null;
    const volPcr = totalCeVol > 0 ? round2(totalPeVol / totalCeVol) : null;

    // Volatility & Realized Volatility & Expected Move
    const barRanges = bars.slice(-20).map((b) => (b.high ?? b.close) - (b.low ?? b.close));
    const atr = barRanges.length ? round2(barRanges.reduce((a, b) => a + b, 0) / barRanges.length) : null;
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
      const periodsPerYear = tf === "1W" ? 52 : tf === "1D" ? 252 : tf === "1h" ? 252 * 6.25 : tf === "30m" ? 252 * 12.5 : tf === "15m" ? 252 * 25 : tf === "3m" ? 252 * 125 : 252 * 75;
      realizedVolPct = round2(Math.sqrt(variance * periodsPerYear) * 100);
    }
    const atmRow = optionChain.find((r) => r.strike === atmStrike);
    const atmIv = atmRow?.ce_iv || atmRow?.pe_iv || null;
    const expectedMoveDaily = spotLtp && atmIv ? round2(spotLtp * (atmIv / 100) * Math.sqrt(1 / 252)) : null;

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
    const futDepthEntry = this.liveDepth.find(
      (d) => d.instrument.startsWith(`${underlying}-FUT`) && !d.instrument.includes("-FUT-NEXT-")
    );
    const latestDepth = futDepthEntry?.snapshots[futDepthEntry.snapshots.length - 1] || null;
    const bidSum = latestDepth ? latestDepth.bids.reduce((a, b) => a + b.quantity, 0) : 0;
    const askSum = latestDepth ? latestDepth.asks.reduce((a, b) => a + b.quantity, 0) : 0;
    const depthImbalance = bidSum + askSum > 0 ? round2((bidSum - askSum) / (bidSum + askSum)) : null;

    // Futures Price + OI Regime
    const futOiSeries = this.liveSeries.find(
      (s) => s.asset_class === "FUTURES" && s.instrument.startsWith(`${underlying}-FUT`) && !s.instrument.includes("-FUT-NEXT-")
    )?.points || [];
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

    return {
      underlying,
      timeframe: tf,
      primary_asset: primaryAsset,
      instrument: bars[0]?.instrument || `${underlying}-${primaryAsset}`,
      candles: bars.slice(-140),
      spot_ltp: spotLtp,
      futures_ltp: futLtp,
      next_futures_ltp: nextFutLtp,
      basis,
      calendar_spread: calendarSpread,
      india_vix: vixQuote ? Number(vixQuote.last_price) : null,
      structure: {
        swings: swings.slice(-24),
        sweeps: sweeps.slice(-12),
        breaks: breaks.slice(-12),
        zones: zones.slice(-16),
        deal_high: round2(dealHigh),
        deal_low: round2(dealLow),
        equilibrium: round2((dealHigh + dealLow) / 2),
        position_pct: eqPct,
        premium_discount: premiumDiscount,
      },
      futures_flow: {
        vwap: vwapSeries.length ? vwapSeries[vwapSeries.length - 1].vwap : null,
        cvd,
        oi: futQuote?.oi ?? null,
        oi_delta: oiDelta,
        oi_regime: oiRegime,
        depth_imbalance: depthImbalance,
        depth: latestDepth,
        vwap_series: vwapSeries.slice(-60),
        volume_profile: {
          low: round2(vpMin),
          high: round2(vpMax),
          poc: pocPrice,
          vah: vahPrice,
          val: valPrice,
          total_volume: Math.round(vpTotalVol),
          bins: vpBins,
          poc_bin: pocBin,
        },
      },
      options: {
        atm_strike: atmStrike,
        total_ce_oi: totalCeOi,
        total_pe_oi: totalPeOi,
        oi_pcr: oiPcr,
        vol_pcr: volPcr,
        max_ce_oi_strike: maxCeStrike?.strike ?? null,
        max_pe_oi_strike: maxPeStrike?.strike ?? null,
        chain: optionChain,
      },
      volatility: {
        atr,
        realized_vol_pct: realizedVolPct,
        atm_iv: atmIv,
        iv_rv_spread: atmIv !== null && realizedVolPct !== null ? round2(atmIv - realizedVolPct) : null,
        expected_move_daily: expectedMoveDaily,
      },
      cross_market: {
        banknifty_day_pct: bnfDayRet,
        nifty_day_pct: ntyDayRet,
        relative_strength_diff: bnfDayRet !== null && ntyDayRet !== null ? round2(bnfDayRet - ntyDayRet) : null,
      },
      multi_timeframe: this.evaluateMtfMatrix(underlying, primaryAsset),
    };
  }

  evaluateSignalsOnTick(): Array<{ signal: SignalRecord; event: string }> {
    const events: Array<{ signal: SignalRecord; event: string }> = [];
    for (const raw of this.activeSignals) {
      const sig = raw as unknown as SignalRecord;
      if (sig.state === "SL_HIT" || sig.state === "TARGET_3_HIT" || sig.state === "EXPIRED") continue;

      const latestQ = this.liveLatest.find((q) => q.instrument === sig.instrument);
      const price = latestQ ? Number(latestQ.last_price) : NaN;
      if (!Number.isFinite(price) || price <= 0) continue;

      const targets = Array.isArray(sig.targets) ? sig.targets : [];
      const t1 = targets[0] ?? null;
      const t2 = targets[1] ?? null;
      const t3 = targets[2] ?? null;
      const isBull = sig.direction === "BULLISH";
      const nowIso = new Date().toISOString();

      let nextEvent: string | null = null;
      if (isBull) {
        if (price <= sig.stop_loss) {
          sig.state = "SL_HIT";
          sig.outcome = "SL_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(price - sig.entry);
          nextEvent = "SL_HIT";
        } else if (t3 && price >= t3) {
          sig.state = "TARGET_3_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(price - sig.entry);
          nextEvent = "TARGET_3_HIT";
        } else if (t2 && price >= t2 && (sig.state === "ACTIVE" || sig.state === "TARGET_1_HIT")) {
          sig.state = "TARGET_2_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(price - sig.entry);
          nextEvent = "TARGET_2_HIT";
        } else if (t1 && price >= t1 && sig.state === "ACTIVE") {
          sig.state = "TARGET_1_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(price - sig.entry);
          nextEvent = "TARGET_1_HIT";
        }
      } else {
        if (price >= sig.stop_loss) {
          sig.state = "SL_HIT";
          sig.outcome = "SL_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(sig.entry - price);
          nextEvent = "SL_HIT";
        } else if (t3 && price <= t3) {
          sig.state = "TARGET_3_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(sig.entry - price);
          nextEvent = "TARGET_3_HIT";
        } else if (t2 && price <= t2 && (sig.state === "ACTIVE" || sig.state === "TARGET_1_HIT")) {
          sig.state = "TARGET_2_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(sig.entry - price);
          nextEvent = "TARGET_2_HIT";
        } else if (t1 && price <= t1 && sig.state === "ACTIVE") {
          sig.state = "TARGET_1_HIT";
          sig.outcome = "TARGET_HIT";
          sig.exit_price = round2(price);
          sig.exit_time = nowIso;
          sig.pnl_points = round2(sig.entry - price);
          nextEvent = "TARGET_1_HIT";
        }
      }

      if (nextEvent) {
        db.saveActiveSignal(sig as unknown as Record<string, unknown>);
        events.push({ signal: { ...sig }, event: nextEvent });
      }
    }
    return events;
  }

  getSignalAnalytics(): { signals: SignalRecord[]; analytics: SignalAnalytics } {
    const signals = (this.activeSignals as unknown as SignalRecord[]).slice().reverse();
    const targetHits = signals.filter((s) => s.outcome === "TARGET_HIT").length;
    const t1Hits = signals.filter((s) => s.state === "TARGET_1_HIT").length;
    const t2Hits = signals.filter((s) => s.state === "TARGET_2_HIT").length;
    const t3Hits = signals.filter((s) => s.state === "TARGET_3_HIT").length;
    const slHits = signals.filter((s) => s.outcome === "SL_HIT" || s.state === "SL_HIT").length;
    const active = signals.filter((s) => s.state === "ACTIVE").length;
    const closed = targetHits + slHits;
    const winRatePct = closed > 0 ? round2((targetHits / closed) * 100) : null;
    const netPoints = round2(
      signals.reduce((acc, s) => acc + (typeof s.pnl_points === "number" ? s.pnl_points : 0), 0)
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
        win_rate_pct: winRatePct,
        net_points: netPoints,
        avg_rr: avgRr,
      },
    };
  }

  compileTradeDecision(underlying: UnderlyingSymbol = "BANKNIFTY"): CompiledDecision {
    const { holidays } = loadHolidays();
    const mState = marketState(new Date(), holidays);
    const liveData = this.getLiveMarketData();
    const hasFreshLive = this.streamStatus.state === "CONNECTED" && !liveData.is_stale;

    // Pick primary Futures live series for requested underlying (strictly separate from Spot & Next-Month)
    const futLiveSeries = this.liveSeries
      .filter(
        (s) =>
          s.asset_class === "FUTURES" &&
          s.instrument.startsWith(`${underlying}-FUT`) &&
          !s.instrument.includes("-FUT-NEXT-") &&
          s.points.length > 0
      )
      .sort(
        (a, b) =>
          (a.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) -
            (b.source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? -1 : 1) ||
          b.points.length - a.points.length
      )[0];

    const hasLiveFutures = Boolean(futLiveSeries && futLiveSeries.points.length >= 1);
    const spot5m = this.getBarsForTimeframe(underlying, "SPOT", "5m");
    const hasHistory = spot5m.length >= 6;

    const activeMode: CompiledDecision["execution_mode"] =
      mState === "OPEN" && hasFreshLive && hasLiveFutures
        ? "LIVE_FUTURES_CONFIRMED"
        : hasHistory
        ? mState === "OPEN"
          ? "HISTORICAL_RESEARCH_ONLY"
          : "MARKET_CLOSED_RESEARCH"
        : "AWAITING_DATA";

    const useHistory = activeMode !== "LIVE_FUTURES_CONFIRMED";
    const assetClass: "FUTURES" | "SPOT" = useHistory ? "SPOT" : "FUTURES";
    const mtfRows = this.evaluateMtfMatrix(underlying, assetClass);

    // Higher-Timeframe Trend Confirmation (30m, 1h, 1D, 1W)
    const htfRows = mtfRows.filter((r) => r.role === "HTF_CONFIRMATION" && r.trend !== "UNAVAILABLE");
    const htfBull = htfRows.filter((r) => r.trend === "BULLISH").length;
    const htfBear = htfRows.filter((r) => r.trend === "BEARISH").length;
    const htfTrend: CompiledDecision["htf_trend"] = !htfRows.length
      ? "UNAVAILABLE"
      : htfBull > htfBear
      ? "BULLISH"
      : htfBear > htfBull
      ? "BEARISH"
      : "NEUTRAL";

    // Core 15m & 5m & 3m analytics directly from underlying's bars
    const analytics15m = this.getIndexAnalytics(underlying, "15m");
    const analytics5m = this.getIndexAnalytics(underlying, "5m");
    const analytics3m = this.getIndexAnalytics(underlying, "3m");

    const sourceSeries =
      !useHistory && futLiveSeries
        ? futLiveSeries.points
        : spot5m;
    const activeInstrument =
      !useHistory && futLiveSeries
        ? futLiveSeries.instrument
        : `${underlying}-SPOT`;

    if (!sourceSeries.length) {
      return {
        generated_at: new Date().toISOString(),
        underlying,
        verdict: "UNAVAILABLE",
        verdict_label: "AWAITING DATA",
        execution_mode: "AWAITING_DATA",
        instrument: null,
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
        telegram_eligible: false,
      };
    }

    const lastBar = sourceSeries[sourceSeries.length - 1];
    const lastPrice = lastBar.close;

    // P1: 15m Sweep + CHoCH (fallback to 5m if 15m bars < 8)
    const p1Source = analytics15m.candles.length >= 10 ? analytics15m : analytics5m;
    const recentSweep = p1Source.structure.sweeps[p1Source.structure.sweeps.length - 1] as Record<string, unknown> | undefined;
    const recentBreak = p1Source.structure.breaks[p1Source.structure.breaks.length - 1] as Record<string, unknown> | undefined;
    const breakBias = recentBreak?.event === "BULLISH_CHOCH" ? "BULLISH" : recentBreak?.event === "BEARISH_CHOCH" ? "BEARISH" : null;
    const sweepBias = recentSweep?.direction === "BULLISH" || recentSweep?.direction === "BEARISH" ? (recentSweep.direction as "BULLISH" | "BEARISH") : null;

    let p1Bias: DecisionPillar["bias"] = "NEUTRAL";
    let p1Status: DecisionPillar["status"] = "PENDING";
    let p1Summary = "No recent 15m liquidity sweep + CHoCH alignment detected.";
    if (breakBias && sweepBias && breakBias === sweepBias) {
      p1Bias = breakBias;
      p1Status = "CONFIRMED";
      p1Summary = `${sweepBias === "BULLISH" ? "SSL sweep + Bullish CHoCH" : "BSL sweep + Bearish CHoCH"} near ${round2(Number(recentBreak?.reference || lastPrice))}`;
    } else if (breakBias) {
      p1Bias = breakBias;
      p1Status = "PENDING";
      p1Summary = `${String(recentBreak?.event).replace(/_/g, " ")} observed on ${p1Source.timeframe}; awaiting sweep alignment.`;
    } else if (sweepBias) {
      p1Bias = sweepBias;
      p1Status = "PENDING";
      p1Summary = `${String(recentSweep?.event).replace(/_/g, " ")} observed on ${p1Source.timeframe}; awaiting CHoCH confirmation.`;
    }

    // P2: 5m Directional Displacement
    const bars5 = analytics5m.candles;
    const avgRange5 = analytics5m.volatility.atr || 0;
    let p2Bias: DecisionPillar["bias"] = "NEUTRAL";
    let p2Status: DecisionPillar["status"] = "PENDING";
    let p2Summary = "No 5m displacement expansion (>1.5x ATR) in recent bars.";
    const dispBar = [...bars5].reverse().slice(0, 6).find((b) => avgRange5 > 0 && ((b.high ?? b.close) - (b.low ?? b.close)) > avgRange5 * 1.5);
    if (dispBar) {
      const r = round2((dispBar.high ?? dispBar.close) - (dispBar.low ?? dispBar.close));
      p2Bias = dispBar.close >= (dispBar.open ?? dispBar.close) ? "BULLISH" : "BEARISH";
      p2Status = "CONFIRMED";
      p2Summary = `${p2Bias === "BULLISH" ? "Bullish" : "Bearish"} 5m expansion (${r} pts vs ${avgRange5} avg).`;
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
    const atrBuffer = avgRange5 && avgRange5 > 0 ? roundToTick(avgRange5 * 0.5) : roundToTick(lastPrice * 0.001);
    const dealHigh = analytics5m.structure.deal_high || lastPrice + atrBuffer * 6;
    const dealLow = analytics5m.structure.deal_low || lastPrice - atrBuffer * 6;

    const ltfBullVotes = [p1Bias, p2Bias, p3Bias].filter((b) => b === "BULLISH").length;
    const ltfBearVotes = [p1Bias, p2Bias, p3Bias].filter((b) => b === "BEARISH").length;

    let direction: "BULLISH" | "BEARISH" | null = null;
    if (p1Status === "CONFIRMED" && p1Bias === "BULLISH" && ltfBullVotes >= 2 && (htfTrend === "BULLISH" || htfTrend === "NEUTRAL" || htfTrend === "UNAVAILABLE")) {
      direction = "BULLISH";
    } else if (p1Status === "CONFIRMED" && p1Bias === "BEARISH" && ltfBearVotes >= 2 && (htfTrend === "BEARISH" || htfTrend === "NEUTRAL" || htfTrend === "UNAVAILABLE")) {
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

    // Strict 1:2 minimum R:R (T1 = 1:2.0, T2 = 1:2.5, T3 = 1:3.0)
    if (direction === "BULLISH") {
      entry = round2(lastPrice);
      const sweepLow = Number(recentSweep?.extreme || lastBar.low || lastPrice - atrBuffer * 2);
      stopLoss = round2(roundToTick(Math.min(sweepLow, lastPrice - atrBuffer) - atrBuffer * 0.5));
      riskPoints = round2(entry - stopLoss);
      if (riskPoints > 0) {
        t1 = round2(roundToTick(entry + riskPoints * 2.0));
        t2 = round2(roundToTick(entry + riskPoints * 2.5));
        const structuralT3 = dealHigh > entry + riskPoints * 3.0 ? dealHigh : entry + riskPoints * 3.0;
        t3 = round2(roundToTick(structuralT3));
        rewardRatio = round2((t1 - entry) / riskPoints);
        rrValid = rewardRatio >= 2.0;
      }
    } else if (direction === "BEARISH") {
      entry = round2(lastPrice);
      const sweepHigh = Number(recentSweep?.extreme || lastBar.high || lastPrice + atrBuffer * 2);
      stopLoss = round2(roundToTick(Math.max(sweepHigh, lastPrice + atrBuffer) + atrBuffer * 0.5));
      riskPoints = round2(stopLoss - entry);
      if (riskPoints > 0) {
        t1 = round2(roundToTick(entry - riskPoints * 2.0));
        t2 = round2(roundToTick(entry - riskPoints * 2.5));
        const structuralT3 = dealLow < entry - riskPoints * 3.0 ? dealLow : entry - riskPoints * 3.0;
        t3 = round2(roundToTick(structuralT3));
        rewardRatio = round2((entry - t1) / riskPoints);
        rrValid = rewardRatio >= 2.0;
      }
    }

    const futMeta = Object.values(this.instrumentMap).find(
      (m) => m.asset_class === "FUTURES" && m.underlying === underlying && !m.instrument.includes("-FUT-NEXT-")
    );
    const sizing =
      entry && stopLoss
        ? sizeFuturesLots(this.riskSettings, entry, stopLoss, futMeta?.lot_size ?? null)
        : { status: "NO_ACTIVE_PLAN", lots: null };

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
        ? `Live stream fresh · Min R:R 1:${rewardRatio} (T3 up to 1:3.0)`
        : "R:R gate requires >= 1:2.0 structural target.";

    const pillars: DecisionPillar[] = [
      { id: "P1", name: "15m Liquidity Sweep & CHoCH", timeframe: "15m", bias: p1Bias, status: p1Status, summary: p1Summary },
      { id: "P2", name: "5m Directional Displacement", timeframe: "5m", bias: p2Bias, status: p2Status, summary: p2Summary },
      { id: "P3", name: "3m Zone Retest (FVG / OB)", timeframe: "3m / 5m", bias: p3Bias, status: p3Status, summary: p3Summary },
      { id: "P4", name: "HTF Trend & Auction Profile", timeframe: "30m–1W", bias: p4Bias, status: p4Status, summary: p4Summary },
      { id: "P5", name: "Futures OI, Depth & Options PCR", timeframe: "Tick", bias: p5Bias, status: p5Status, summary: p5Summary },
      { id: "P6", name: "Session, Freshness & R:R (1:2–1:3)", timeframe: "Live", bias: p6Bias, status: p6Status, summary: p6Summary },
    ];

    const confirmedCount = pillars.filter((p) => p.status === "CONFIRMED").length;
    const consensus = {
      bullish: pillars.filter((p) => p.bias === "BULLISH").length,
      bearish: pillars.filter((p) => p.bias === "BEARISH").length,
      neutral: pillars.filter((p) => p.bias === "NEUTRAL").length,
      unavailable: pillars.filter((p) => p.bias === "UNAVAILABLE").length,
    };

    const htfCompatible = htfTrend === "UNAVAILABLE" || htfTrend === "NEUTRAL" || htfTrend === direction;
    const coreSmcAligned =
      direction !== null &&
      p1Status === "CONFIRMED" &&
      p2Status === "CONFIRMED" &&
      p1Bias === direction &&
      p2Bias === direction &&
      htfCompatible &&
      rrValid;

    let verdict: CompiledDecision["verdict"] = "WAIT";
    let verdictLabel = "WAIT / NO CONFIRMED SETUP";
    if (coreSmcAligned && direction === "BULLISH") {
      verdict = "BUY";
      verdictLabel = activeMode === "LIVE_FUTURES_CONFIRMED" ? `BUY ${underlying} (LIVE)` : `BUY BIAS (${underlying})`;
    } else if (coreSmcAligned && direction === "BEARISH") {
      verdict = "SELL";
      verdictLabel = activeMode === "LIVE_FUTURES_CONFIRMED" ? `SELL ${underlying} (LIVE)` : `SELL BIAS (${underlying})`;
    }

    const confidenceScore = Math.round((confirmedCount / 6) * 100);
    const rationale =
      verdict === "BUY"
        ? `${underlying} Bullish MTF SMC aligned (HTF ${htfTrend}): ${p1Summary}. ${p2Summary}${activeZoneLabel ? ` Zone: ${activeZoneLabel}.` : ""}`
        : verdict === "SELL"
        ? `${underlying} Bearish MTF SMC aligned (HTF ${htfTrend}): ${p1Summary}. ${p2Summary}${activeZoneLabel ? ` Zone: ${activeZoneLabel}.` : ""}`
        : `${underlying}: ${confirmedCount}/6 pillars confirmed (HTF Trend: ${htfTrend}). Requires 15m Sweep+CHoCH, 5m Displacement, HTF agreement & R:R >= 1:2.0.`;

    return {
      generated_at: new Date().toISOString(),
      underlying,
      verdict,
      verdict_label: verdictLabel,
      execution_mode: activeMode,
      instrument: activeInstrument,
      source_label: useHistory
        ? `Angel One Historical · ${underlying} Spot`
        : `Angel One Live · ${underlying} Futures`,
      confidence_score: confidenceScore,
      confirmed_pillars: confirmedCount,
      total_pillars: 6,
      consensus,
      htf_trend: htfTrend,
      entry_timeframe: "5m / 3m",
      multi_timeframe: mtfRows,
      trade_plan: {
        direction,
        entry,
        stop_loss: stopLoss,
        target_1: t1,
        target_2: t2,
        target_3: t3,
        risk_points: riskPoints,
        reward_ratio: rewardRatio,
        atr_buffer: atrBuffer,
        quantity_status: sizing.status === "SIZED" ? `${sizing.lots} lot(s)` : sizing.status,
        lots: sizing.lots,
      },
      pillars,
      rationale,
      telegram_eligible:
        (verdict === "BUY" || verdict === "SELL") &&
        activeMode === "LIVE_FUTURES_CONFIRMED" &&
        this.telegramConfigured(),
    };
  }
}

export const store = new MemoryStore();
