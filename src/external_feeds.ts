import fs from "node:fs";
import path from "node:path";
import { checkAngelOneGiftNiftyCapability, type BrokerGiftNiftyCapability } from "./external/gift_nifty_provider.js";
import { evaluateMacroProviderHealth } from "./external/macro_provider.js";
import { buildProviderObservationHealth, type ProviderObservationHealth } from "./external/provider_health.js";
import { getExternalProviderRegistryList, type ExternalProviderDescriptor } from "./external/provider_registry.js";
import type { EvidenceLabel, InstrumentMeta, ResearchConfig } from "./types.js";

export type ExternalMacroKey = "USDINR" | "DXY" | "US10Y" | "CRUDE" | "FII_DII";

export interface GiftNiftyFeedState {
  feed_id: "GIFT_NIFTY";
  available: boolean;
  status: "OBSERVED" | "STALE" | "UNKNOWN";
  evidence_class: Extract<EvidenceLabel, "OBSERVED" | "UNKNOWN">;
  ltp: number | null;
  prev_close: number | null;
  change_pct: number | null;
  updated_at: string | null;
  source: string | null;
  stale_after_seconds: number;
  note: string;
}

export interface MacroIndicatorEntry {
  key: ExternalMacroKey;
  label: string;
  available: boolean;
  status: "OBSERVED" | "STALE" | "UNKNOWN";
  evidence_class: Extract<EvidenceLabel, "OBSERVED" | "UNKNOWN">;
  value: number | null;
  change_pct: number | null;
  unit: string;
  updated_at: string | null;
  source: string | null;
  note: string;
}

export interface ExternalCalendarEvent {
  event_id: string;
  timestamp: string;
  title: string;
  source: string;
  impact: "HIGH" | "MEDIUM" | "LOW" | "UNKNOWN";
  evidence_class: "OBSERVED";
}

export interface EventCalendarFeedState {
  feed_id: "EVENT_CALENDAR";
  available: boolean;
  status: "OBSERVED" | "UNKNOWN" | "INVALID";
  evidence_class: Extract<EvidenceLabel, "OBSERVED" | "UNKNOWN">;
  source_path: string | null;
  total_events: number;
  upcoming_24h_count: number;
  upcoming_24h_events: ExternalCalendarEvent[];
  note: string;
}

export interface ExternalFeedsSnapshot {
  checked_at: string;
  gift_nifty: GiftNiftyFeedState;
  macro: Record<ExternalMacroKey, MacroIndicatorEntry>;
  event_calendar: EventCalendarFeedState;
  observed_count: number;
  unknown_count: number;
  summary_status: "ALL_UNKNOWN" | "PARTIAL_OBSERVED" | "OBSERVED";
  non_fabrication_policy: string;
  angel_one_gift_nifty_capability?: BrokerGiftNiftyCapability;
  provider_registry?: ExternalProviderDescriptor[];
  provider_health?: {
    gift_nifty: ProviderObservationHealth;
    macro: Record<ExternalMacroKey, ProviderObservationHealth>;
  };
}

export interface ExternalFeedsIngestPayload {
  gift_nifty?: {
    ltp?: unknown;
    prev_close?: unknown;
    change_pct?: unknown;
    updated_at?: unknown;
    source?: unknown;
  } | null;
  macro?: Partial<
    Record<
      ExternalMacroKey,
      {
        value?: unknown;
        change_pct?: unknown;
        unit?: unknown;
        updated_at?: unknown;
        source?: unknown;
      }
    >
  > | null;
  event_calendar?: Array<{
    timestamp?: unknown;
    title?: unknown;
    source?: unknown;
    impact?: unknown;
  }> | null;
}

const MACRO_DEFAULTS: Record<ExternalMacroKey, { label: string; unit: string }> = {
  USDINR: { label: "USD/INR Spot", unit: "INR" },
  DXY: { label: "US Dollar Index (DXY)", unit: "INDEX" },
  US10Y: { label: "US 10Y Treasury Yield", unit: "%" },
  CRUDE: { label: "Brent Crude Oil", unit: "USD/bbl" },
  FII_DII: { label: "FII / DII Net Flow", unit: "INR Cr" },
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function finiteNum(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val * 10000) / 10000;
  return null;
}

function validIso(val: unknown): string | null {
  if (typeof val !== "string" || !val.trim()) return null;
  const ms = Date.parse(val.trim());
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function cleanText(val: unknown, maxLen = 120): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.replace(/[\r\n\0]/g, " ").trim().slice(0, maxLen);
  return trimmed.length ? trimmed : null;
}

export function resolveConfinedWorkspaceFile(rootDir: string, relOrAbsPath: string | null | undefined): string | null {
  if (!relOrAbsPath || typeof relOrAbsPath !== "string") return null;
  const trimmed = relOrAbsPath.trim();
  if (!trimmed || trimmed.includes("\0")) return null;
  const base = path.resolve(rootDir);
  const resolved = path.resolve(base, trimmed);
  if (!resolved.startsWith(base + path.sep) && resolved !== base) {
    return null;
  }
  try {
    const realBase = fs.existsSync(base) ? fs.realpathSync(base) : base;
    if (fs.existsSync(resolved)) {
      const realResolved = fs.realpathSync(resolved);
      if (!realResolved.startsWith(realBase + path.sep) && realResolved !== realBase) {
        return null;
      }
      return realResolved;
    }
    const parent = path.dirname(resolved);
    if (fs.existsSync(parent)) {
      const realParent = fs.realpathSync(parent);
      if (!realParent.startsWith(realBase + path.sep) && realParent !== realBase) {
        return null;
      }
    }
  } catch {
    return null;
  }
  return resolved;
}

function readConfinedJson(rootDir: string, filePath: string | null | undefined): unknown | null {
  const resolved = resolveConfinedWorkspaceFile(rootDir, filePath);
  if (!resolved || !fs.existsSync(resolved)) return null;
  try {
    return JSON.parse(fs.readFileSync(resolved, "utf-8"));
  } catch {
    return null;
  }
}

export function createEmptyExternalPayload(): ExternalFeedsIngestPayload {
  return {
    gift_nifty: null,
    macro: null,
    event_calendar: null,
  };
}

export function sanitizeExternalIngestPayload(raw: unknown): ExternalFeedsIngestPayload {
  const clean: ExternalFeedsIngestPayload = createEmptyExternalPayload();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return clean;
  const obj = raw as Record<string, unknown>;

  if (obj.gift_nifty && typeof obj.gift_nifty === "object" && !Array.isArray(obj.gift_nifty)) {
    const gn = obj.gift_nifty as Record<string, unknown>;
    const ltp = finiteNum(gn.ltp);
    const prev = finiteNum(gn.prev_close);
    const pct = finiteNum(gn.change_pct);
    const ts = validIso(gn.updated_at);
    const src = cleanText(gn.source, 64);
    if (ltp !== null || pct !== null) {
      clean.gift_nifty = {
        ltp,
        prev_close: prev,
        change_pct:
          pct !== null
            ? pct
            : ltp !== null && prev !== null && prev > 0
            ? Math.round(((ltp - prev) / prev) * 10000) / 100
            : null,
        updated_at: ts || new Date().toISOString(),
        source: src || "EXTERNAL_ADAPTER",
      };
    }
  }

  if (obj.macro && typeof obj.macro === "object" && !Array.isArray(obj.macro)) {
    const macroIn = obj.macro as Record<string, unknown>;
    const outMacro: NonNullable<ExternalFeedsIngestPayload["macro"]> = {};
    for (const key of Object.keys(MACRO_DEFAULTS) as ExternalMacroKey[]) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const item = macroIn[key];
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const value = finiteNum(rec.value);
      if (value === null) continue;
      outMacro[key] = {
        value,
        change_pct: finiteNum(rec.change_pct),
        unit: cleanText(rec.unit, 24) || MACRO_DEFAULTS[key].unit,
        updated_at: validIso(rec.updated_at) || new Date().toISOString(),
        source: cleanText(rec.source, 64) || "EXTERNAL_MACRO_ADAPTER",
      };
    }
    if (Object.keys(outMacro).length > 0) {
      clean.macro = outMacro;
    }
  }

  if (Array.isArray(obj.event_calendar)) {
    const list: NonNullable<ExternalFeedsIngestPayload["event_calendar"]> = [];
    for (const row of obj.event_calendar.slice(0, 100)) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const rec = row as Record<string, unknown>;
      const ts = validIso(rec.timestamp);
      const title = cleanText(rec.title, 120);
      const src = cleanText(rec.source, 64);
      if (!ts || !title || !src) continue;
      const impactRaw = String(rec.impact || "UNKNOWN").toUpperCase();
      const impact =
        impactRaw === "HIGH" || impactRaw === "MEDIUM" || impactRaw === "LOW" ? impactRaw : "UNKNOWN";
      list.push({ timestamp: ts, title, source: src, impact });
    }
    clean.event_calendar = list;
  }

  return clean;
}

export function buildExternalFeedsSnapshot(params: {
  rootDir: string;
  config?: Partial<ResearchConfig>;
  inMemoryPayload?: ExternalFeedsIngestPayload | null;
  instrumentMap?: Record<string, InstrumentMeta> | null;
  nowMs?: number;
  staleAfterSeconds?: number;
}): ExternalFeedsSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const staleAfter = params.staleAfterSeconds ?? 1800; // 30m default for external pre-open/macro feeds
  const cfg = params.config || {};

  // 1. GIFT NIFTY Adapter (external config file or explicit in-memory adapter payload; NEVER fabricated)
  const rawGiftEnv = String(process.env.BNF_GIFT_NIFTY_FILE || "").trim();
  const fileGiftPath = rawGiftEnv && !["true", "false"].includes(rawGiftEnv.toLowerCase()) ? rawGiftEnv : null;
  const fileGiftRaw = fileGiftPath ? readConfinedJson(params.rootDir, fileGiftPath) : null;
  const rawMacroEnv = String(process.env.BNF_MACRO_FEED_FILE || "").trim();
  const fileMacroPath = rawMacroEnv && !["true", "false"].includes(rawMacroEnv.toLowerCase()) ? rawMacroEnv : null;
  const mergedInput = sanitizeExternalIngestPayload({
    gift_nifty: params.inMemoryPayload?.gift_nifty ?? fileGiftRaw,
    macro: params.inMemoryPayload?.macro ?? (fileMacroPath ? readConfinedJson(params.rootDir, fileMacroPath) : null),
    event_calendar: params.inMemoryPayload?.event_calendar ?? null,
  });

  let giftState: GiftNiftyFeedState = {
    feed_id: "GIFT_NIFTY",
    available: false,
    status: "UNKNOWN",
    evidence_class: "UNKNOWN",
    ltp: null,
    prev_close: null,
    change_pct: null,
    updated_at: null,
    source: null,
    stale_after_seconds: staleAfter,
    note: "No GIFT NIFTY external adapter configured; strictly UNKNOWN (never fabricated).",
  };
  if (mergedInput.gift_nifty && mergedInput.gift_nifty.ltp != null) {
    const updIso = validIso(mergedInput.gift_nifty.updated_at);
    const ageSec = updIso ? Math.max(0, (nowMs - Date.parse(updIso)) / 1000) : null;
    const isStale = ageSec !== null && ageSec > staleAfter;
    giftState = {
      feed_id: "GIFT_NIFTY",
      available: !isStale,
      status: isStale ? "STALE" : "OBSERVED",
      evidence_class: isStale ? "UNKNOWN" : "OBSERVED",
      ltp: mergedInput.gift_nifty.ltp as number,
      prev_close: (mergedInput.gift_nifty.prev_close as number | null) ?? null,
      change_pct: (mergedInput.gift_nifty.change_pct as number | null) ?? null,
      updated_at: updIso,
      source: (mergedInput.gift_nifty.source as string | null) ?? "EXTERNAL_ADAPTER",
      stale_after_seconds: staleAfter,
      note: isStale
        ? `GIFT NIFTY snapshot older than ${staleAfter}s; treated as STALE/UNKNOWN.`
        : "OBSERVED via independent GIFT NIFTY adapter.",
    };
  }

  // 2. Macro Context Adapter (USDINR, DXY, US10Y, CRUDE, FII_DII — each independently OBSERVED or UNKNOWN)
  const macro = {} as Record<ExternalMacroKey, MacroIndicatorEntry>;
  for (const key of Object.keys(MACRO_DEFAULTS) as ExternalMacroKey[]) {
    const meta = MACRO_DEFAULTS[key];
    const supplied = mergedInput.macro?.[key];
    if (supplied && typeof supplied.value === "number" && Number.isFinite(supplied.value)) {
      const updIso = validIso(supplied.updated_at);
      const ageSec = updIso ? Math.max(0, (nowMs - Date.parse(updIso)) / 1000) : null;
      const isStale = ageSec !== null && ageSec > staleAfter * 24; // 12h tolerance for macro/FII daily series
      macro[key] = {
        key,
        label: meta.label,
        available: !isStale,
        status: isStale ? "STALE" : "OBSERVED",
        evidence_class: isStale ? "UNKNOWN" : "OBSERVED",
        value: supplied.value,
        change_pct: (supplied.change_pct as number | null) ?? null,
        unit: (supplied.unit as string) || meta.unit,
        updated_at: updIso,
        source: (supplied.source as string) || "EXTERNAL_MACRO_ADAPTER",
        note: isStale ? "Macro feed snapshot stale; treated as UNKNOWN." : "OBSERVED via macro adapter.",
      };
    } else {
      macro[key] = {
        key,
        label: meta.label,
        available: false,
        status: "UNKNOWN",
        evidence_class: "UNKNOWN",
        value: null,
        change_pct: null,
        unit: meta.unit,
        updated_at: null,
        source: null,
        note: `${meta.label} feed not configured; strictly UNKNOWN.`,
      };
    }
  }

  // 3. Verified Event Calendar Adapter (user-supplied event_calendar_file or adapter payload)
  const fileCalRaw = cfg.event_calendar_file ? readConfinedJson(params.rootDir, cfg.event_calendar_file) : null;
  const calEntriesRaw = mergedInput.event_calendar?.length
    ? mergedInput.event_calendar
    : Array.isArray(fileCalRaw)
    ? sanitizeExternalIngestPayload({ event_calendar: fileCalRaw }).event_calendar || []
    : [];

  const calEvents: ExternalCalendarEvent[] = calEntriesRaw.map((ev, idx) => ({
    event_id: `CAL_${idx}_${String(ev.timestamp)}`,
    timestamp: String(ev.timestamp),
    title: String(ev.title),
    source: String(ev.source),
    impact: (ev.impact as ExternalCalendarEvent["impact"]) || "UNKNOWN",
    evidence_class: "OBSERVED",
  }));

  const upcoming = calEvents.filter((ev) => {
    const ms = Date.parse(ev.timestamp);
    return Number.isFinite(ms) && Math.abs(ms - nowMs) <= 24 * 3600_000;
  });

  const calInvalid = Boolean(cfg.event_calendar_file) && fileCalRaw === null && !(mergedInput.event_calendar?.length);
  const calState: EventCalendarFeedState = {
    feed_id: "EVENT_CALENDAR",
    available: calEvents.length > 0 && !calInvalid,
    status: calInvalid ? "INVALID" : calEvents.length > 0 ? "OBSERVED" : "UNKNOWN",
    evidence_class: calEvents.length > 0 && !calInvalid ? "OBSERVED" : "UNKNOWN",
    source_path: cfg.event_calendar_file || (mergedInput.event_calendar?.length ? "ADAPTER_INGEST" : null),
    total_events: calEvents.length,
    upcoming_24h_count: upcoming.length,
    upcoming_24h_events: upcoming.slice(0, 20),
    note: calInvalid
      ? `Configured event_calendar_file (${cfg.event_calendar_file}) could not be parsed safely.`
      : calEvents.length > 0
      ? `${calEvents.length} verified event(s) loaded (${upcoming.length} within ±24h).`
      : "No event_calendar feed supplied; scheduled events stay UNKNOWN.",
  };

  const macroVals = Object.values(macro);
  const observedCount =
    (giftState.available ? 1 : 0) +
    macroVals.filter((m) => m.available).length +
    (calState.available ? 1 : 0);
  const totalAdapters = 1 + macroVals.length + 1;

  const brokerCapability = checkAngelOneGiftNiftyCapability(params.instrumentMap);
  const giftProviderHealth = buildProviderObservationHealth({
    provider: giftState.source || (brokerCapability.supported ? "ANGEL_ONE_SMARTAPI" : "NOT_CONFIGURED"),
    instrument: "GIFT_NIFTY",
    sourceTimestamp: giftState.updated_at,
    receiveTimestamp: giftState.available ? new Date(nowMs).toISOString() : null,
    staleAfterSeconds: staleAfter,
    nowMs,
    availability: !giftState.updated_at
      ? brokerCapability.supported
        ? "NOT_CONFIGURED"
        : "UNSUPPORTED_BY_BROKER"
      : giftState.status === "STALE"
      ? "STALE"
      : "AVAILABLE",
    error: giftState.available ? null : giftState.note,
  });

  return {
    checked_at: new Date(nowMs).toISOString(),
    gift_nifty: giftState,
    macro,
    event_calendar: calState,
    observed_count: observedCount,
    unknown_count: totalAdapters - observedCount,
    summary_status:
      observedCount === totalAdapters
        ? "OBSERVED"
        : observedCount > 0
        ? "PARTIAL_OBSERVED"
        : "ALL_UNKNOWN",
    non_fabrication_policy: "Unconfigured external feeds strictly return UNKNOWN (null value); zero values fabricated.",
    angel_one_gift_nifty_capability: brokerCapability,
    provider_registry: getExternalProviderRegistryList(),
    provider_health: {
      gift_nifty: giftProviderHealth,
      macro: evaluateMacroProviderHealth(macro, nowMs, staleAfter * 24),
    },
  };
}
