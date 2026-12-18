import type {
  DataQualityIssue,
  FieldQualityEntry,
  FieldQualityStatus,
  InstrumentDuplicateFinding,
  InstrumentIdentity,
  InstrumentMeta,
  RawRow,
  ScopedDataContract,
  TimeframeKey,
} from "./types.js";

export type AssetClassType = "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";

export interface AssetFieldCapability {
  required: string[];
  optional: string[];
  notSupported: string[];
}

export const ASSET_FIELD_CAPABILITIES: Record<AssetClassType, AssetFieldCapability> = {
  SPOT: {
    required: ["open", "high", "low", "close", "timestamp"],
    optional: [],
    notSupported: ["volume", "oi", "bid", "ask", "bid_size", "ask_size", "depth", "greeks", "iv"],
  },
  FUTURES: {
    required: ["open", "high", "low", "close", "timestamp"],
    optional: ["volume", "oi", "bid", "ask", "bid_size", "ask_size", "depth"],
    notSupported: ["greeks", "iv"],
  },
  OPTIONS: {
    required: ["open", "high", "low", "close", "timestamp"],
    optional: ["volume", "oi", "iv", "greeks", "bid", "ask", "bid_size", "ask_size", "depth"],
    notSupported: ["rho"],
  },
  EQUITY: {
    required: ["open", "high", "low", "close", "timestamp"],
    optional: ["volume", "bid", "ask", "bid_size", "ask_size", "depth"],
    notSupported: ["oi", "greeks", "iv"],
  },
  COMMODITY: {
    required: ["open", "high", "low", "close", "timestamp"],
    optional: ["volume", "oi", "bid", "ask", "bid_size", "ask_size", "depth"],
    notSupported: ["greeks", "iv"],
  },
};

export function normalizeAssetClass(raw: string): AssetClassType {
  const up = String(raw || "").toUpperCase();
  if (up === "FUTURES" || up === "OPTIONS" || up === "EQUITY" || up === "COMMODITY") return up;
  return "SPOT";
}

export function safeFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function normalizeInstrumentIdentity(
  meta: InstrumentMeta,
  mapKey?: string,
  opts?: { masterVersion?: string; sourceProvenance?: string }
): InstrumentIdentity {
  const assetClass = normalizeAssetClass(meta.asset_class);
  const [keyExch, keyToken] = String(mapKey || "").includes(":")
    ? String(mapKey || "").split(":", 2)
    : ["", ""];
  const exchange = String(
    meta.exchange ||
      keyExch ||
      (assetClass === "COMMODITY"
        ? "MCX"
        : assetClass === "FUTURES" || assetClass === "OPTIONS"
        ? "NFO"
        : "NSE")
  )
    .trim()
    .toUpperCase();
  const segment = String(
    meta.segment ||
      (exchange === "MCX"
        ? "MCX"
        : exchange === "NFO"
        ? "FO"
        : assetClass === "SPOT"
        ? "INDICES"
        : "CM")
  )
    .trim()
    .toUpperCase();
  const instrumentType = String(
    meta.instrument_type ||
      (assetClass === "SPOT"
        ? "AMXIDX"
        : assetClass === "EQUITY"
        ? "EQ"
        : assetClass === "OPTIONS"
        ? "OPTIDX"
        : assetClass === "COMMODITY"
        ? "FUTCOM"
        : "FUTIDX")
  )
    .trim()
    .toUpperCase();
  const canonical = String(meta.instrument || "").trim().toUpperCase();
  const symbol = String(meta.symbol || canonical).trim().toUpperCase();
  const tradingSymbol = String(meta.trading_symbol || canonical).trim().toUpperCase();
  const token = String(meta.token || keyToken || "").trim();
  const strikeVal = meta.strike != null ? safeFiniteNumber(meta.strike) : null;
  const optRaw = meta.option_type ? String(meta.option_type).trim().toUpperCase() : null;
  const optionType: "CE" | "PE" | null = optRaw === "CE" || optRaw === "PE" ? optRaw : null;

  return {
    exchange,
    segment,
    assetClass,
    underlying: String(meta.underlying || "").trim().toUpperCase(),
    symbol,
    tradingSymbol,
    token,
    instrumentType,
    expiry: meta.expiry ? String(meta.expiry).trim().slice(0, 10) : null,
    strike: assetClass === "OPTIONS" ? strikeVal : null,
    optionType: assetClass === "OPTIONS" ? optionType : null,
    tickSize: meta.tick_size != null ? safeFiniteNumber(meta.tick_size) : null,
    lotSize: meta.lot_size != null ? safeFiniteNumber(meta.lot_size) : null,
    masterVersion: String(opts?.masterVersion || meta.master_version || "UNVERSIONED"),
    canonicalInstrument: canonical,
    sourceProvenance: String(opts?.sourceProvenance || meta.source_provenance || "REGISTRY"),
  };
}

export function extractOptionPartsFromSymbol(
  instrument: string
): { strike: number | null; optionType: "CE" | "PE" | null } {
  const up = String(instrument || "").trim().toUpperCase();
  const cePeMatch = up.match(/-(\d+(?:\.\d+)?)-(CE|PE)(?:-|$)/);
  if (cePeMatch) {
    const k = Number(cePeMatch[1]);
    return {
      strike: Number.isFinite(k) ? k : null,
      optionType: cePeMatch[2] as "CE" | "PE",
    };
  }
  const suffixMatch = up.match(/(\d+(?:\.\d+)?)(CE|PE)$/);
  if (suffixMatch) {
    const k = Number(suffixMatch[1]);
    return {
      strike: Number.isFinite(k) ? k : null,
      optionType: suffixMatch[2] as "CE" | "PE",
    };
  }
  return { strike: null, optionType: null };
}

export function validateInstrumentIdentityRecord(
  identity: InstrumentIdentity,
  opts?: { referenceDateIso?: string; requireToken?: boolean }
): { valid: boolean; reason: string; code: string } {
  const canonical = String(identity.canonicalInstrument || identity.tradingSymbol || identity.symbol || "").trim().toUpperCase();
  if (!canonical) {
    return { valid: false, reason: "Missing canonical instrument symbol", code: "EMPTY_INSTRUMENT" };
  }
  if (!identity.underlying) {
    return { valid: false, reason: `Missing underlying for ${canonical}`, code: "MISSING_UNDERLYING" };
  }
  if (opts?.requireToken && !identity.token) {
    return { valid: false, reason: `Missing exchange token for ${canonical}`, code: "MISSING_TOKEN" };
  }
  if (identity.assetClass === "SPOT") {
    if (canonical.includes("-FUT") || canonical.includes("-CE") || canonical.includes("-PE") || canonical.endsWith("-EQ")) {
      return { valid: false, reason: `Spot identity ${canonical} contaminated with derivative/equity suffix`, code: "SPOT_CONTAMINATION" };
    }
    if (identity.expiry || identity.strike !== null || identity.optionType !== null) {
      return { valid: false, reason: `Spot identity ${canonical} must not carry expiry/strike/optionType`, code: "SPOT_DERIVATIVE_FIELDS" };
    }
  } else if (identity.assetClass === "EQUITY") {
    if (canonical.includes("-FUT") || canonical.includes("-CE") || canonical.includes("-PE") || canonical.endsWith("-SPOT")) {
      return { valid: false, reason: `Cash Equity identity ${canonical} contaminated with derivative/spot suffix`, code: "EQUITY_CONTAMINATION" };
    }
    if (identity.expiry || identity.strike !== null || identity.optionType !== null) {
      return { valid: false, reason: `Cash Equity identity ${canonical} must not carry derivative metadata`, code: "EQUITY_DERIVATIVE_FIELDS" };
    }
  } else if (identity.assetClass === "FUTURES") {
    if (canonical.endsWith("-SPOT") || canonical.endsWith("-EQ") || canonical.includes("-CE-") || canonical.includes("-PE-")) {
      return { valid: false, reason: `Futures identity ${canonical} contaminated with non-futures suffix`, code: "FUTURES_CONTAMINATION" };
    }
    if (!identity.expiry || !/^\d{4}-\d{2}-\d{2}$/.test(identity.expiry)) {
      return { valid: false, reason: `Missing or invalid expiry on Futures contract ${canonical}`, code: "MISSING_EXPIRY" };
    }
  } else if (identity.assetClass === "OPTIONS") {
    if (!identity.expiry || !/^\d{4}-\d{2}-\d{2}$/.test(identity.expiry)) {
      return { valid: false, reason: `Missing or invalid expiry on Options contract ${canonical}`, code: "MISSING_EXPIRY" };
    }
    if (identity.strike === null || !Number.isFinite(identity.strike) || identity.strike <= 0) {
      return { valid: false, reason: `Invalid or missing strike on Options contract ${canonical}`, code: "INVALID_OPTION_STRIKE" };
    }
    if (identity.optionType !== "CE" && identity.optionType !== "PE") {
      return { valid: false, reason: `Missing or invalid CE/PE optionType on ${canonical}`, code: "INVALID_OPTION_TYPE" };
    }
    const parsedSym = extractOptionPartsFromSymbol(canonical);
    if (parsedSym.optionType && parsedSym.optionType !== identity.optionType) {
      return {
        valid: false,
        reason: `Option CE/PE mismatch on ${canonical}: symbol indicates ${parsedSym.optionType} vs ${identity.optionType}`,
        code: "OPTION_TYPE_MISMATCH",
      };
    }
    if (parsedSym.strike !== null && Math.abs(parsedSym.strike - identity.strike) > 1e-6) {
      return {
        valid: false,
        reason: `Option strike mismatch on ${canonical}: symbol indicates ${parsedSym.strike} vs ${identity.strike}`,
        code: "OPTION_STRIKE_MISMATCH",
      };
    }
  } else if (identity.assetClass === "COMMODITY") {
    if (canonical.endsWith("-SPOT") || canonical.endsWith("-EQ") || canonical.includes("-CE-") || canonical.includes("-PE-")) {
      return { valid: false, reason: `MCX Commodity identity ${canonical} contaminated with non-commodity suffix`, code: "COMMODITY_CONTAMINATION" };
    }
    if (!identity.expiry || !/^\d{4}-\d{2}-\d{2}$/.test(identity.expiry)) {
      return { valid: false, reason: `Missing or invalid expiry on MCX contract ${canonical}`, code: "MISSING_EXPIRY" };
    }
  }

  if (identity.tickSize !== null && identity.tickSize <= 0) {
    return { valid: false, reason: `Invalid non-positive tickSize on ${canonical}`, code: "INVALID_TICK_SIZE" };
  }
  if (identity.lotSize !== null && identity.lotSize <= 0) {
    return { valid: false, reason: `Invalid non-positive lotSize on ${canonical}`, code: "INVALID_LOT_SIZE" };
  }
  if (
    identity.expiry &&
    opts?.referenceDateIso &&
    (identity.assetClass === "FUTURES" || identity.assetClass === "OPTIONS" || identity.assetClass === "COMMODITY")
  ) {
    const refDay = opts.referenceDateIso.slice(0, 10);
    if (identity.expiry < refDay) {
      return {
        valid: false,
        reason: `Expired contract ${canonical}: expiry ${identity.expiry} < ${refDay}`,
        code: "EXPIRED_CONTRACT",
      };
    }
  }

  return { valid: true, reason: "Valid instrument identity", code: "OK" };
}

export function detectDuplicateInstrumentIdentities(
  instrumentMap: Record<string, InstrumentMeta>
): InstrumentDuplicateFinding[] {
  const findings: InstrumentDuplicateFinding[] = [];
  const byToken = new Map<string, { key: string; instrument: string }>();
  const byInstrument = new Map<string, { key: string; token: string }>();

  for (const [key, meta] of Object.entries(instrumentMap)) {
    const norm = normalizeInstrumentIdentity(meta, key);
    const canonical = String(norm.canonicalInstrument || norm.symbol).toUpperCase();
    const tokenKey = norm.token ? `${norm.exchange}:${norm.token}` : "";

    if (tokenKey) {
      const existingTok = byToken.get(tokenKey);
      if (existingTok) {
        findings.push({
          kind: existingTok.instrument !== canonical ? "TOKEN_SYMBOL_CONFLICT" : "DUPLICATE_TOKEN",
          key_a: existingTok.key,
          key_b: key,
          token: tokenKey,
          instrument_a: existingTok.instrument,
          instrument_b: canonical,
          detail: `Token ${tokenKey} mapped to both '${existingTok.instrument}' (${existingTok.key}) and '${canonical}' (${key})`,
        });
      } else {
        byToken.set(tokenKey, { key, instrument: canonical });
      }
    }

    if (canonical) {
      const existingInst = byInstrument.get(canonical);
      if (existingInst) {
        findings.push({
          kind: existingInst.token !== tokenKey ? "TOKEN_SYMBOL_CONFLICT" : "DUPLICATE_SYMBOL",
          key_a: existingInst.key,
          key_b: key,
          token: tokenKey || existingInst.token,
          instrument_a: canonical,
          instrument_b: canonical,
          detail: `Canonical instrument '${canonical}' duplicated across keys '${existingInst.key}' and '${key}'`,
        });
      } else {
        byInstrument.set(canonical, { key, token: tokenKey });
      }
    }
  }
  return findings;
}

export function isValidOhlcBar(bar: Pick<RawRow, "open" | "high" | "low" | "close">): boolean {
  const c = safeFiniteNumber(bar.close);
  if (c === null || c <= 0) return false;
  const o = bar.open == null ? c : safeFiniteNumber(bar.open);
  const h = bar.high == null ? Math.max(o ?? c, c) : safeFiniteNumber(bar.high);
  const l = bar.low == null ? Math.min(o ?? c, c) : safeFiniteNumber(bar.low);
  if (o === null || h === null || l === null) return false;
  if (o <= 0 || h <= 0 || l <= 0) return false;
  if (l > Math.min(o, c) || h < Math.max(o, c) || l > h) return false;
  return true;
}

export interface ScopedQualityAssessmentParams {
  instrument: string;
  assetClass: string;
  timeframe: TimeframeKey | "TICK";
  bars: RawRow[];
  liveQuote?: Record<string, unknown> | null;
  hasDepth?: boolean;
  depthTimestamp?: string | null;
  hasGreeks?: boolean;
  greeksTimestamp?: string | null;
  mode?: "LIVE" | "HISTORICAL" | "UNKNOWN";
  staleAfterSeconds?: number;
  maxClockSkewSeconds?: number;
  instrumentMeta?: InstrumentMeta | null;
  nowMs?: number;
}

export function assessScopedDataContract(params: ScopedQualityAssessmentParams): ScopedDataContract {
  const nowMs = params.nowMs ?? Date.now();
  const staleAfter = params.staleAfterSeconds ?? 120;
  const maxSkew = params.maxClockSkewSeconds ?? 60;
  const assetClass = normalizeAssetClass(params.assetClass);
  const cap = ASSET_FIELD_CAPABILITIES[assetClass];
  const issues: DataQualityIssue[] = [];
  const fields: Record<string, FieldQualityEntry> = {};

  for (const ns of cap.notSupported) {
    fields[ns] = {
      field: ns,
      status: "NOT_SUPPORTED",
      value_present: false,
      age_seconds: null,
      reason: `${ns} is not supported for ${assetClass} instruments`,
      evidence_class: "UNKNOWN",
    };
  }

  const bars = params.bars || [];
  let ohlcValid = bars.length > 0;
  let timestampsMonotonic = true;
  let duplicatesCount = 0;
  const seenTs = new Set<number>();
  let prevMs = -Infinity;
  let hasSpotContamination = false;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const tMs = Date.parse(b.timestamp);
    if (!Number.isFinite(tMs)) {
      timestampsMonotonic = false;
      ohlcValid = false;
      issues.push({
        code: "INVALID_TIMESTAMP",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Invalid timestamp at bar index ${i}`,
      });
      continue;
    }

    if (seenTs.has(tMs)) {
      duplicatesCount++;
    } else {
      seenTs.add(tMs);
    }

    if (tMs < prevMs) {
      timestampsMonotonic = false;
      issues.push({
        code: "OUT_OF_ORDER_TIMESTAMP",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Bar ${i} timestamp ${b.timestamp} precedes previous bar`,
      });
    }
    if (tMs > prevMs) prevMs = tMs;

    if (params.instrumentMeta?.instrument && params.instrumentMeta.instrument !== params.instrument && i === 0) {
      issues.push({
        code: "INSTRUMENT_MISMATCH",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        detail: `Metadata instrument ${params.instrumentMeta.instrument} mismatches requested ${params.instrument}`,
      });
    }

    if (b.instrument && params.instrument && b.instrument !== params.instrument) {
      issues.push({
        code: "INSTRUMENT_MISMATCH",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Bar instrument ${b.instrument} mismatches contract ${params.instrument} at ${b.timestamp}`,
      });
    }

    if (
      params.timeframe !== "TICK" &&
      (safeFiniteNumber(b.open) === null || safeFiniteNumber(b.high) === null || safeFiniteNumber(b.low) === null)
    ) {
      ohlcValid = false;
      issues.push({
        code: "INCOMPLETE_CANDLE",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        timeframe: params.timeframe,
        detail: `Incomplete candle (missing open/high/low) at ${b.timestamp}`,
      });
    }

    if (!isValidOhlcBar(b)) {
      ohlcValid = false;
      issues.push({
        code: "INVALID_OHLC",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Invalid OHLC geometry or non-positive price at ${b.timestamp}`,
      });
    }

    if (b.volume != null && (!Number.isFinite(b.volume) || b.volume < 0)) {
      issues.push({
        code: "INVALID_VOLUME",
        severity: "ERROR",
        scope: "OPTIONAL",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Negative or non-finite volume at ${b.timestamp}`,
      });
    }
    if (b.oi != null && (!Number.isFinite(b.oi) || b.oi < 0)) {
      issues.push({
        code: "INVALID_OI",
        severity: "ERROR",
        scope: "OPTIONAL",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: `Negative or non-finite OI at ${b.timestamp}`,
      });
    }

    if (
      assetClass === "SPOT" &&
      !hasSpotContamination &&
      [b.volume, b.oi, b.bid, b.ask, b.bid_size, b.ask_size].some((v) => v != null)
    ) {
      hasSpotContamination = true;
      issues.push({
        code: "SPOT_NON_INDEX_FIELD",
        severity: "WARNING",
        scope: "OPTIONAL",
        instrument: params.instrument,
        timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
        detail: "Spot bar carried non-index volume/OI/depth field; isolated from derived flow.",
      });
    }

    if (b.receive_time) {
      const recMs = Date.parse(b.receive_time);
      if (Number.isFinite(recMs) && Math.abs(recMs - tMs) / 1000 > maxSkew) {
        issues.push({
          code: "CLOCK_SKEW",
          severity: "WARNING",
          scope: "OPTIONAL",
          instrument: params.instrument,
          timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
          detail: `Receive vs event clock skew exceeded ${maxSkew}s at ${b.timestamp}`,
        });
      }
    }
  }

  if (duplicatesCount > 0) {
    issues.push({
      code: "DUPLICATE_TIMESTAMP",
      severity: "WARNING",
      scope: "REQUIRED",
      instrument: params.instrument,
      timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
      detail: `${duplicatesCount} duplicate timestamp bar(s) observed for ${params.instrument}`,
    });
  }

  // Expiry check when instrumentMeta carries expiry
  if (params.instrumentMeta?.expiry && bars.length > 0) {
    const latestDay = bars[bars.length - 1].timestamp.slice(0, 10);
    if (params.instrumentMeta.expiry < latestDay) {
      issues.push({
        code: "EXPIRED_CONTRACT",
        severity: "ERROR",
        scope: "REQUIRED",
        instrument: params.instrument,
        detail: `Contract expiry ${params.instrumentMeta.expiry} precedes data date ${latestDay}`,
      });
    }
  }

  const liveTsRaw = params.liveQuote?.receive_time || params.liveQuote?.timestamp;
  const liveMs = typeof liveTsRaw === "string" ? Date.parse(liveTsRaw) : NaN;
  const lastBarMs = bars.length ? Date.parse(bars[bars.length - 1].timestamp) : NaN;
  const refMs = Number.isFinite(liveMs) ? liveMs : lastBarMs;
  const ageSeconds = Number.isFinite(refMs) ? Math.max(0, Math.round((nowMs - refMs) / 1000)) : null;

  const mode = params.mode || (Number.isFinite(liveMs) ? "LIVE" : bars.length > 0 ? "HISTORICAL" : "UNKNOWN");
  const isLiveStale = mode === "LIVE" && (ageSeconds === null || ageSeconds > staleAfter);
  if (isLiveStale) {
    issues.push({
      code: "STALE_LIVE_FEED",
      severity: "WARNING",
      scope: "REQUIRED",
      instrument: params.instrument,
      timeframe: params.timeframe === "TICK" ? undefined : params.timeframe,
      detail: `Live feed age ${ageSeconds ?? "UNKNOWN"}s exceeds ${staleAfter}s threshold`,
    });
  }

  const missingRequiredFields: string[] = [];
  if (bars.length === 0) {
    for (const req of cap.required) {
      missingRequiredFields.push(req);
      fields[req] = {
        field: req,
        status: "UNKNOWN",
        value_present: false,
        age_seconds: null,
        reason: `No bars loaded for ${params.instrument}`,
        evidence_class: "UNKNOWN",
      };
    }
  } else {
    const ohlcStatus: FieldQualityStatus = !ohlcValid
      ? "INVALID"
      : isLiveStale
      ? "STALE"
      : "AVAILABLE";
    for (const f of ["open", "high", "low", "close"]) {
      fields[f] = {
        field: f,
        status: ohlcStatus,
        value_present: true,
        age_seconds: ageSeconds,
        reason:
          ohlcStatus === "AVAILABLE"
            ? `${bars.length} valid bars (${mode})`
            : ohlcStatus === "STALE"
            ? `Feed stale (${ageSeconds}s)`
            : "Failed OHLC geometry validation",
        evidence_class: "OBSERVED",
      };
    }
    fields.timestamp = {
      field: "timestamp",
      status: !timestampsMonotonic ? "INVALID" : isLiveStale ? "STALE" : "AVAILABLE",
      value_present: true,
      age_seconds: ageSeconds,
      reason: timestampsMonotonic ? "Monotonic ISO timestamps" : "Out-of-order or invalid timestamps",
      evidence_class: "OBSERVED",
    };
  }

  // Optional fields scoped strictly to asset class capabilities
  const optionalDegradedFields: string[] = [];
  if (cap.optional.includes("volume")) {
    const hasVol = bars.some((b) => safeFiniteNumber(b.volume) !== null && (b.volume as number) >= 0);
    const volInvalid = issues.some((i) => i.code === "INVALID_VOLUME");
    const status: FieldQualityStatus = volInvalid
      ? "INVALID"
      : !hasVol
      ? "UNKNOWN"
      : isLiveStale
      ? "STALE"
      : "AVAILABLE";
    fields.volume = {
      field: "volume",
      status,
      value_present: hasVol,
      age_seconds: ageSeconds,
      reason: hasVol ? "Observed bar volume present" : "Volume unavailable (never coerced to 0)",
      evidence_class: hasVol ? "OBSERVED" : "UNKNOWN",
    };
    if (status !== "AVAILABLE") optionalDegradedFields.push("volume");
  }

  if (cap.optional.includes("oi")) {
    const liveOi = safeFiniteNumber(params.liveQuote?.oi);
    const barOi = bars.some((b) => safeFiniteNumber(b.oi) !== null);
    const hasOi = liveOi !== null || barOi;
    const oiInvalid = issues.some((i) => i.code === "INVALID_OI");
    const status: FieldQualityStatus = oiInvalid
      ? "INVALID"
      : !hasOi
      ? "UNKNOWN"
      : isLiveStale
      ? "STALE"
      : "AVAILABLE";
    fields.oi = {
      field: "oi",
      status,
      value_present: hasOi,
      age_seconds: ageSeconds,
      reason: hasOi ? "Open interest present" : "Open interest unavailable in current stream",
      evidence_class: hasOi ? "OBSERVED" : "UNKNOWN",
    };
    if (status !== "AVAILABLE") optionalDegradedFields.push("oi");
  }

  if (cap.optional.includes("bid") || cap.optional.includes("ask") || cap.optional.includes("depth")) {
    const depthMs = params.depthTimestamp ? Date.parse(params.depthTimestamp) : NaN;
    const depthAge = Number.isFinite(depthMs) ? Math.max(0, Math.round((nowMs - depthMs) / 1000)) : null;
    const depthStatus: FieldQualityStatus = !params.hasDepth
      ? "UNKNOWN"
      : depthAge !== null && depthAge > staleAfter
      ? "STALE"
      : "AVAILABLE";
    fields.depth = {
      field: "depth",
      status: depthStatus,
      value_present: Boolean(params.hasDepth),
      age_seconds: depthAge,
      reason:
        depthStatus === "AVAILABLE"
          ? "Displayed L1-L5 order book snapshot active"
          : depthStatus === "STALE"
          ? `Depth snapshot stale (${depthAge}s)`
          : "Order book depth not present",
      evidence_class: depthStatus === "AVAILABLE" ? "OBSERVED" : "UNKNOWN",
    };
    if (depthStatus !== "AVAILABLE") optionalDegradedFields.push("depth");
  }

  if (cap.optional.includes("greeks") || cap.optional.includes("iv")) {
    const gMs = params.greeksTimestamp ? Date.parse(params.greeksTimestamp) : NaN;
    const gAge = Number.isFinite(gMs) ? Math.max(0, Math.round((nowMs - gMs) / 1000)) : null;
    const gStatus: FieldQualityStatus = params.hasGreeks
      ? gAge !== null && gAge > Math.max(staleAfter, 900)
        ? "STALE"
        : "AVAILABLE"
      : "UNKNOWN";
    fields.greeks = {
      field: "greeks",
      status: gStatus,
      value_present: Boolean(params.hasGreeks),
      age_seconds: gAge,
      reason: params.hasGreeks ? "Broker Option Greeks snapshot present" : "Option Greeks/IV not fetched",
      evidence_class: params.hasGreeks ? "OBSERVED" : "UNKNOWN",
    };
    if (gStatus !== "AVAILABLE") optionalDegradedFields.push("greeks");
  }

  const hasReqError = issues.some((i) => i.severity === "ERROR" && i.scope === "REQUIRED");
  const overallStatus: FieldQualityStatus =
    bars.length === 0
      ? "UNKNOWN"
      : hasReqError || !ohlcValid || !timestampsMonotonic
      ? "INVALID"
      : isLiveStale
      ? "STALE"
      : "AVAILABLE";

  return {
    instrument: params.instrument,
    asset_class: assetClass,
    timeframe: params.timeframe,
    evaluated_at: new Date(nowMs).toISOString(),
    overall_status: overallStatus,
    mode,
    stale_after_seconds: staleAfter,
    age_seconds: ageSeconds,
    bars_count: bars.length,
    ohlc_valid: ohlcValid,
    timestamps_monotonic: timestampsMonotonic,
    duplicates_count: duplicatesCount,
    missing_required_fields: missingRequiredFields,
    optional_degraded_fields: optionalDegradedFields,
    fields,
    issues: issues.slice(-50),
  };
}
