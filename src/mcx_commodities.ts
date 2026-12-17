import fs from "node:fs";
import path from "node:path";
import {
  evaluateLiquidityLevels,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  splitSeparatedZones,
} from "./engines_core.js";
import { computeFreshness, todayIstDate } from "./reconciliation.js";
import type {
  InstrumentMeta,
  McxCommodityAnalyticsSnapshot,
  McxCommodityCategory,
  McxContractMeta,
  McxCrossCommodityContext,
  McxMarketReport,
  RawRow,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const MCX_COMMODITY_SPECS: Array<{
  base: string;
  category: McxCommodityCategory;
  multiplier: number;
  lot_size: number;
  tick_size: number;
  price_unit: string;
  session: string;
  settlement_meta: string;
}> = [
  { base: "GOLD", category: "BULLION", multiplier: 100, lot_size: 1, tick_size: 1, price_unit: "INR / 10g", session: "09:00-23:30 IST", settlement_meta: "Physical/Compulsory Delivery" },
  { base: "GOLDM", category: "BULLION", multiplier: 10, lot_size: 1, tick_size: 1, price_unit: "INR / 10g", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "SILVER", category: "BULLION", multiplier: 30, lot_size: 1, tick_size: 1, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical/Compulsory Delivery" },
  { base: "SILVERM", category: "BULLION", multiplier: 5, lot_size: 1, tick_size: 1, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "CRUDEOIL", category: "ENERGY", multiplier: 100, lot_size: 1, tick_size: 1, price_unit: "INR / bbl", session: "09:00-23:30 IST", settlement_meta: "Cash Settled (NYMEX WTI linked)" },
  { base: "CRUDEOILM", category: "ENERGY", multiplier: 10, lot_size: 1, tick_size: 1, price_unit: "INR / bbl", session: "09:00-23:30 IST", settlement_meta: "Cash Settled" },
  { base: "NATURALGAS", category: "ENERGY", multiplier: 1250, lot_size: 1, tick_size: 0.1, price_unit: "INR / mmBtu", session: "09:00-23:30 IST", settlement_meta: "Cash Settled (Henry Hub linked)" },
  { base: "COPPER", category: "BASE_METALS", multiplier: 2500, lot_size: 1, tick_size: 0.05, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "ZINC", category: "BASE_METALS", multiplier: 5000, lot_size: 1, tick_size: 0.05, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "ALUMINIUM", category: "BASE_METALS", multiplier: 5000, lot_size: 1, tick_size: 0.05, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "LEAD", category: "BASE_METALS", multiplier: 5000, lot_size: 1, tick_size: 0.05, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "NICKEL", category: "BASE_METALS", multiplier: 1500, lot_size: 1, tick_size: 0.1, price_unit: "INR / 1kg", session: "09:00-23:30 IST", settlement_meta: "Physical Delivery" },
  { base: "COTTONCNDY", category: "OTHER", multiplier: 1, lot_size: 1, tick_size: 20, price_unit: "INR / candy", session: "09:00-21:00 IST", settlement_meta: "Physical Delivery" },
  { base: "MENTHAOIL", category: "OTHER", multiplier: 360, lot_size: 1, tick_size: 0.1, price_unit: "INR / 1kg", session: "09:00-17:00 IST", settlement_meta: "Physical Delivery" },
];

export function buildDefaultMcxContracts(nowIso = new Date().toISOString()): McxContractMeta[] {
  const effective = nowIso.slice(0, 10);
  return MCX_COMMODITY_SPECS.map((spec) => ({
    exchange: "MCX",
    symbol: spec.base,
    base_commodity: spec.base,
    instrument: `MCX-${spec.base}-FUT`,
    token: null,
    commodity_category: spec.category,
    expiry: null,
    contract_multiplier: spec.multiplier,
    lot_size: spec.lot_size,
    tick_size: spec.tick_size,
    price_unit: spec.price_unit,
    trading_session: spec.session,
    settlement_meta: spec.settlement_meta,
    source: "MCX_SPEC_REGISTRY_AWAITING_BROKER_MASTER",
    effective_date: effective,
  }));
}

export function loadConfiguredMcxContracts(
  rootDir: string,
  configFile?: string | null
): { contracts: McxContractMeta[]; source: string } {
  const candidates = [
    configFile ? path.resolve(rootDir, configFile) : null,
    path.join(rootDir, "config", "mcx_contracts.json"),
  ].filter((p): p is string => Boolean(p));

  for (const fp of candidates) {
    try {
      if (fp.endsWith(".example.json")) continue;
      if (!fs.existsSync(fp)) continue;
      const parsed = JSON.parse(fs.readFileSync(fp, "utf-8")) as { contracts?: Partial<McxContractMeta>[]; source?: string };
      if (Array.isArray(parsed.contracts) && parsed.contracts.length > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const mapped = parsed.contracts
          .filter((c) => c.symbol || c.instrument)
          .map((c) => ({
            exchange: "MCX" as const,
            symbol: String(c.symbol || c.base_commodity || c.instrument).toUpperCase(),
            base_commodity: String(c.base_commodity || c.symbol || "UNKNOWN").toUpperCase(),
            instrument: String(c.instrument || `MCX-${c.symbol}-FUT`).toUpperCase(),
            token: c.token ?? null,
            commodity_category: c.commodity_category || "OTHER",
            expiry: c.expiry ?? null,
            contract_multiplier: Number(c.contract_multiplier) || 1,
            lot_size: Number(c.lot_size) || 1,
            tick_size: Number(c.tick_size) || 0.05,
            price_unit: c.price_unit || "INR / unit",
            trading_session: c.trading_session || "09:00-23:30 IST",
            settlement_meta: c.settlement_meta ?? null,
            source: c.source || path.basename(fp),
            effective_date: c.effective_date || today,
            is_next_expiry: Boolean(c.is_next_expiry),
          }));
        return { contracts: mapped, source: parsed.source || path.basename(fp) };
      }
    } catch {
      // fall through
    }
  }
  return { contracts: buildDefaultMcxContracts(), source: "BUNDLED_MCX_DEFAULT_SPECS" };
}

function parseMcxMasterDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const s = raw.trim().toUpperCase();
  const months: Record<string, string> = {
    JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06",
    JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12",
  };
  const m = s.match(/^(\d{2})([A-Z]{3})(\d{4})$/);
  if (!m || !months[m[2]]) return null;
  return `${m[3]}-${months[m[2]]}-${m[1]}`;
}

export function resolveMcxContractsFromMaster(
  master: Array<Record<string, unknown>>,
  existingOrNowIso?: McxContractMeta[] | string
): {
  contracts: McxContractMeta[];
  mcxEntries: Record<string, InstrumentMeta>;
  mcxTokens: string[];
} {
  const nowIso = typeof existingOrNowIso === "string" ? existingOrNowIso : new Date().toISOString();
  const todayIst = todayIstDate(Date.parse(nowIso) || Date.now());
  const resolved: McxContractMeta[] = [];
  const mcxEntries: Record<string, InstrumentMeta> = {};
  const mcxTokens: string[] = [];

  for (const spec of MCX_COMMODITY_SPECS) {
    const matches = master
      .filter((row) => {
        if (String(row.exch_seg || "").toUpperCase() !== "MCX") return false;
        const name = String(row.name || "").toUpperCase();
        const instType = String(row.instrumenttype || "").toUpperCase();
        return name === spec.base && (instType === "FUTCOM" || instType === "FUTIDX" || !instType.startsWith("OPT"));
      })
      .map((row) => ({
        row,
        expiryIso: parseMcxMasterDate(row.expiry),
      }))
      .filter((x) => x.expiryIso && x.expiryIso >= todayIst)
      .sort((a, b) => String(a.expiryIso).localeCompare(String(b.expiryIso)));

    if (!matches.length) {
      resolved.push({
        exchange: "MCX",
        symbol: spec.base,
        base_commodity: spec.base,
        instrument: `MCX-${spec.base}-FUT`,
        token: null,
        commodity_category: spec.category,
        expiry: null,
        contract_multiplier: spec.multiplier,
        lot_size: spec.lot_size,
        tick_size: spec.tick_size,
        price_unit: spec.price_unit,
        trading_session: spec.session,
        settlement_meta: spec.settlement_meta,
        source: "ANGEL_ONE_MCX_UNRESOLVED",
        effective_date: todayIst,
      });
      continue;
    }

    const near = matches[0];
    const next = matches[1];
    const nearTick = Number(near.row.tick_size) ? Number(near.row.tick_size) / 100 : spec.tick_size;
    const nearLot = Number(near.row.lotsize) || spec.lot_size;
    const nearToken = String(near.row.token || "");
    const nearInst = `MCX-${spec.base}-FUT-${String(near.expiryIso).replace(/-/g, "")}`;

    resolved.push({
      exchange: "MCX",
      symbol: String(near.row.symbol || spec.base),
      base_commodity: spec.base,
      instrument: nearInst,
      token: nearToken || null,
      commodity_category: spec.category,
      expiry: near.expiryIso,
      contract_multiplier: spec.multiplier,
      lot_size: nearLot,
      tick_size: nearTick,
      price_unit: spec.price_unit,
      trading_session: spec.session,
      settlement_meta: spec.settlement_meta,
      source: "ANGEL_ONE_OPENAPI_SCRIPMASTER_MCX",
      effective_date: todayIst,
      is_next_expiry: false,
    });
    if (nearToken) {
      mcxTokens.push(nearToken);
      mcxEntries[`MCX:${nearToken}`] = {
        token: nearToken,
        exchange: "MCX",
        instrument: nearInst,
        asset_class: "COMMODITY",
        underlying: spec.base,
        expiry: near.expiryIso ?? undefined,
        tick_size: nearTick,
        lot_size: nearLot,
        contract_multiplier: spec.multiplier,
        price_unit: spec.price_unit,
        commodity_category: spec.category,
        trading_session: spec.session,
      };
    }

    if (next) {
      const nextTick = Number(next.row.tick_size) ? Number(next.row.tick_size) / 100 : spec.tick_size;
      const nextLot = Number(next.row.lotsize) || spec.lot_size;
      const nextToken = String(next.row.token || "");
      const nextInst = `MCX-${spec.base}-FUT-NEXT-${String(next.expiryIso).replace(/-/g, "")}`;
      resolved.push({
        exchange: "MCX",
        symbol: String(next.row.symbol || spec.base),
        base_commodity: spec.base,
        instrument: nextInst,
        token: nextToken || null,
        commodity_category: spec.category,
        expiry: next.expiryIso,
        contract_multiplier: spec.multiplier,
        lot_size: nextLot,
        tick_size: nextTick,
        price_unit: spec.price_unit,
        trading_session: spec.session,
        settlement_meta: spec.settlement_meta,
        source: "ANGEL_ONE_OPENAPI_SCRIPMASTER_MCX",
        effective_date: todayIst,
        is_next_expiry: true,
      });
      if (nextToken) {
        mcxTokens.push(nextToken);
        mcxEntries[`MCX:${nextToken}`] = {
          token: nextToken,
          exchange: "MCX",
          instrument: nextInst,
          asset_class: "COMMODITY",
          underlying: spec.base,
          expiry: next.expiryIso ?? undefined,
          tick_size: nextTick,
          lot_size: nextLot,
          contract_multiplier: spec.multiplier,
          price_unit: spec.price_unit,
          commodity_category: spec.category,
          trading_session: spec.session,
        };
      }
    }
  }

  return { contracts: resolved, mcxEntries, mcxTokens };
}

export function getMcxSessionPhase(nowMs = Date.now()): McxCommodityAnalyticsSnapshot["session_phase"] {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  if (map.weekday === "Sat" || map.weekday === "Sun") return "CLOSED";
  const mins = Number(map.hour || 0) * 60 + Number(map.minute || 0);
  if (mins >= 9 * 60 && mins < 17 * 60) return "MORNING_IST";
  if (mins >= 17 * 60 && mins < 21 * 60 + 30) return "US_OVERLAP_IST";
  if (mins >= 21 * 60 + 30 && mins <= 23 * 60 + 55) return "LATE_EVENING_IST";
  return "CLOSED";
}

export function analyzeMcxContract(params: {
  contract: McxContractMeta;
  nextContract?: McxContractMeta | null;
  bars?: RawRow[];
  nextBars?: RawRow[];
  liveQuote?: Record<string, unknown> | null;
  nextLiveQuote?: Record<string, unknown> | null;
  liveLatest?: Array<Record<string, unknown>>;
  mtfHistory?: Record<string, Record<string, RawRow[]>>;
  hasDepth?: boolean;
  staleAfterSeconds?: number;
  nowMs?: number;
}): McxCommodityAnalyticsSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const staleAfter = params.staleAfterSeconds ?? 120;
  const c = params.contract;
  const bars = params.bars ?? (params.mtfHistory?.[c.instrument]?.["5m"] || params.mtfHistory?.[c.instrument]?.["1D"] || []);
  const liveQuote =
    params.liveQuote ??
    params.liveLatest?.find((q) => String(q.instrument || "").toUpperCase() === c.instrument.toUpperCase()) ??
    null;
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const prevBar = bars.length >= 2 ? bars[bars.length - 2] : null;

  const liveTs = liveQuote ? String(liveQuote.receive_time || liveQuote.timestamp || "") : null;
  const fresh = computeFreshness(liveTs, bars.length > 0, staleAfter, nowMs);

  const ltpRaw = liveQuote?.last_price ?? lastBar?.close ?? null;
  const ltp = typeof ltpRaw === "number" && Number.isFinite(ltpRaw) && ltpRaw > 0 ? round2(ltpRaw) : null;

  const nextBars = params.nextBars ?? (params.nextContract ? params.mtfHistory?.[params.nextContract.instrument]?.["5m"] || [] : []);
  const nextLiveQuote =
    params.nextLiveQuote ??
    (params.nextContract
      ? params.liveLatest?.find((q) => String(q.instrument || "").toUpperCase() === params.nextContract!.instrument.toUpperCase()) ?? null
      : null);
  const nextLtpRaw = nextLiveQuote?.last_price ?? (nextBars.length ? nextBars[nextBars.length - 1].close : null);
  const nextLtp = typeof nextLtpRaw === "number" && Number.isFinite(nextLtpRaw) && nextLtpRaw > 0 ? round2(nextLtpRaw) : null;
  const calendarSpread = ltp !== null && nextLtp !== null ? round2(nextLtp - ltp) : null;

  const rolloverDays =
    c.expiry && Number.isFinite(Date.parse(c.expiry))
      ? Math.max(0, Math.round((Date.parse(c.expiry) - nowMs) / 86_400_000))
      : null;

  let atr: number | null = null;
  let realizedVolPct: number | null = null;
  let vwap: number | null = null;
  let poc: number | null = null;
  let swingsCount = 0;
  let breaks: Array<Record<string, unknown>> = [];
  let sweeps: Array<Record<string, unknown>> = [];
  let fvgCount = 0;
  let obCount = 0;
  let structureBias: McxCommodityAnalyticsSnapshot["structure_bias"] = "UNKNOWN";

  if (bars.length >= 8) {
    const recent = bars.slice(-140);
    const ranges = recent.slice(-20).map((b) => (b.high ?? b.close) - (b.low ?? b.close));
    atr = ranges.length ? round2(ranges.reduce((a, b) => a + b, 0) / ranges.length) : null;

    const rets: number[] = [];
    for (let i = 1; i < Math.min(recent.length, 30); i++) {
      if (recent[i - 1].close > 0 && recent[i].close > 0) {
        rets.push(Math.log(recent[i].close / recent[i - 1].close));
      }
    }
    if (rets.length >= 5) {
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
      const v = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length;
      realizedVolPct = round2(Math.sqrt(v * 252 * 165) * 100);
    }

    // Volume profile & VWAP only where volume source supports it
    let pv = 0;
    let vv = 0;
    const minP = Math.min(...recent.map((b) => b.low ?? b.close));
    const maxP = Math.max(...recent.map((b) => b.high ?? b.close));
    const bins = new Array<number>(16).fill(0);
    for (const b of recent) {
      const vol = typeof b.volume === "number" && b.volume > 0 ? b.volume : 0;
      if (vol <= 0) continue;
      const typ = ((b.high ?? b.close) + (b.low ?? b.close) + b.close) / 3;
      pv += typ * vol;
      vv += vol;
      if (maxP > minP) {
        const idx = Math.min(15, Math.max(0, Math.floor(((b.close - minP) / (maxP - minP)) * 16)));
        bins[idx] += vol;
      }
    }
    if (vv > 0) {
      vwap = round2(pv / vv);
      if (maxP > minP) {
        const pocIdx = bins.indexOf(Math.max(...bins));
        poc = round2(minP + (pocIdx + 0.5) * ((maxP - minP) / 16));
      }
    }

    const struct = evaluateStructureWithProtectedSwings(recent, 3);
    const liq = evaluateLiquidityLevels(recent, 0.0008, "COMMODITY");
    const swp = evaluateSweepLifecycle(recent, 6, 4, liq);
    const zns = splitSeparatedZones(evaluateZoneLifecycles(recent, 40));
    swingsCount = struct.protected_swings.length;
    breaks = struct.breaks.slice(-6).map((b) => ({ ...b }));
    sweeps = swp.slice(-6).map((s) => ({ ...s }));
    fvgCount = zns.fvg_zones.length;
    obCount = zns.ob_zones.length;
    const lastBrk = breaks[breaks.length - 1];
    if (lastBrk?.event === "BULLISH_BOS" || lastBrk?.event === "BULLISH_CHOCH") structureBias = "BULLISH";
    else if (lastBrk?.event === "BEARISH_BOS" || lastBrk?.event === "BEARISH_CHOCH") structureBias = "BEARISH";
    else structureBias = "NEUTRAL";
  }

  const oiNow = liveQuote?.oi != null ? Number(liveQuote.oi) : lastBar?.oi ?? null;
  const oiPrev = prevBar?.oi ?? null;
  const oiDelta = oiNow != null && oiPrev != null ? round2(oiNow - oiPrev) : null;

  return {
    instrument: c.instrument,
    base_commodity: c.base_commodity,
    category: c.commodity_category,
    exchange: "MCX",
    token: c.token,
    expiry: c.expiry,
    contract_multiplier: c.contract_multiplier,
    lot_size: c.lot_size,
    tick_size: c.tick_size,
    price_unit: c.price_unit,
    trading_session: c.trading_session,
    session_phase: getMcxSessionPhase(nowMs),
    ltp,
    open: lastBar?.open ?? null,
    high: lastBar?.high ?? null,
    low: lastBar?.low ?? null,
    prev_close: prevBar?.close ?? null,
    volume: liveQuote?.volume != null ? Number(liveQuote.volume) : lastBar?.volume ?? null,
    oi: oiNow,
    oi_delta: oiDelta,
    bid: liveQuote?.bid != null ? Number(liveQuote.bid) : null,
    ask: liveQuote?.ask != null ? Number(liveQuote.ask) : null,
    depth_available: Boolean(params.hasDepth),
    quote_freshness: fresh.freshness,
    last_event_timestamp: liveTs || lastBar?.timestamp || null,
    history_bars_count: bars.length,
    feed_quality:
      fresh.freshness === "LIVE_FRESH" || fresh.freshness === "HISTORICAL_RESEARCH"
        ? "HEALTHY"
        : fresh.freshness === "LIVE_STALE"
        ? "DEGRADED"
        : "UNKNOWN",
    structure_bias: structureBias,
    swings_count: swingsCount,
    breaks,
    sweeps,
    fvg_zones_count: fvgCount,
    ob_zones_count: obCount,
    atr,
    realized_vol_pct: realizedVolPct,
    vwap,
    poc,
    calendar_spread_next: calendarSpread,
    rollover_days_remaining: rolloverDays,
    threshold_profile_note: `Commodity-isolated profile (${c.base_commodity} tick ${c.tick_size}, unit ${c.price_unit}); NIFTY/BANKNIFTY index thresholds are NOT applied.`,
  };
}

export function buildMcxCrossCommodityContext(params: {
  contracts: McxCommodityAnalyticsSnapshot[];
  externalMacro: Record<string, unknown> | null;
  indiaVix: number | null;
  nowMs?: number;
}): McxCrossCommodityContext {
  const nowIso = new Date(params.nowMs ?? Date.now()).toISOString();
  const findLtp = (base: string) =>
    params.contracts.find((c) => c.base_commodity === base && c.ltp != null)?.ltp ?? null;

  const gold = findLtp("GOLD");
  const silver = findLtp("SILVER");
  const crude = findLtp("CRUDEOIL");
  const natgas = findLtp("NATURALGAS");

  // Gold / Silver ratio (Silver is INR/kg, Gold is INR/10g -> convert Gold to INR/kg = gold*100)
  const goldSilverRatio =
    gold != null && silver != null && silver > 0 ? round2((gold * 100) / silver) : null;

  const macroData = (params.externalMacro || {}) as Record<string, unknown>;
  const usdInr = typeof macroData.usdinr === "number" ? macroData.usdinr : null;
  const dxy = typeof macroData.dxy === "number" ? macroData.dxy : null;
  const us10y = typeof macroData.us10y_yield === "number" ? macroData.us10y_yield : null;
  const extCrude = typeof macroData.crude_brent === "number" ? macroData.crude_brent : null;

  return {
    generated_at: nowIso,
    note: "Cross-market relationships are reported strictly as observed metrics or research hypotheses — never guaranteed causation. External Brent/WTI macro feed is strictly isolated from MCX CRUDEOIL Futures.",
    relationships: [
      {
        pair: "MCX GOLD / MCX SILVER",
        metric_label: "Gold-Silver Ratio",
        value: goldSilverRatio,
        status: goldSilverRatio != null ? "OBSERVED_CORRELATION" : "UNKNOWN",
        causal_claim: false,
        detail:
          goldSilverRatio != null
            ? `Gold/Silver ratio ${goldSilverRatio} (normalized per kg).`
            : "Awaiting live/historical MCX GOLD and SILVER quotes.",
      },
      {
        pair: "MCX CRUDEOIL vs MACRO ENERGY",
        metric_label: "MCX Crude / Natural Gas / Macro Crude",
        value: crude,
        status: crude != null || natgas != null ? "HYPOTHESIS" : "UNKNOWN",
        causal_claim: false,
        detail: `MCX CRUDEOIL: ${crude ?? "UNKNOWN"} INR/bbl | MCX NATURALGAS: ${natgas ?? "UNKNOWN"} INR/mmBtu | External Macro Crude: ${extCrude ?? "UNKNOWN"} (isolated source).`,
      },
      {
        pair: "USD/INR & DXY & US 10Y & INDIA VIX",
        metric_label: "Macro Currency/Rates Context",
        value: usdInr ?? dxy ?? us10y ?? params.indiaVix ?? null,
        status: usdInr != null || dxy != null || us10y != null || params.indiaVix != null ? "HYPOTHESIS" : "UNKNOWN",
        causal_claim: false,
        detail: `USD/INR: ${usdInr ?? "UNKNOWN"} | DXY: ${dxy ?? "UNKNOWN"} | US10Y: ${us10y ?? "UNKNOWN"} | India VIX: ${params.indiaVix ?? "UNKNOWN"}.`,
      },
    ],
  };
}

export function buildMcxMarketReport(params: {
  contracts: McxContractMeta[];
  barsByInstrument?: Record<string, RawRow[]>;
  mtfHistory?: Record<string, Record<string, RawRow[]>>;
  liveLatest: Array<Record<string, unknown>>;
  depthInstrumentSet?: Set<string>;
  externalMacro: Record<string, unknown> | null;
  indiaVix?: number | null;
  staleAfterSeconds?: number;
  nowMs?: number;
}): McxMarketReport {
  const nowMs = params.nowMs ?? Date.now();
  const nearContracts = params.contracts.filter((c) => !c.is_next_expiry);
  const nextByBase = new Map<string, McxContractMeta>();
  for (const c of params.contracts) {
    if (c.is_next_expiry) nextByBase.set(c.base_commodity, c);
  }
  const liveByInst = new Map<string, Record<string, unknown>>();
  for (const q of params.liveLatest) {
    if (typeof q.instrument === "string") liveByInst.set(q.instrument, q);
  }

  const getBars = (inst: string) =>
    params.barsByInstrument?.[inst] || params.mtfHistory?.[inst]?.["5m"] || params.mtfHistory?.[inst]?.["1D"] || [];

  const depthSet = params.depthInstrumentSet ?? new Set<string>();
  const snapshots: McxCommodityAnalyticsSnapshot[] = nearContracts.map((c) => {
    const nextC = nextByBase.get(c.base_commodity) || null;
    return analyzeMcxContract({
      contract: c,
      nextContract: nextC,
      bars: getBars(c.instrument),
      nextBars: nextC ? getBars(nextC.instrument) : [],
      liveQuote: liveByInst.get(c.instrument) || null,
      nextLiveQuote: nextC ? liveByInst.get(nextC.instrument) || null : null,
      hasDepth: depthSet.has(c.instrument),
      staleAfterSeconds: params.staleAfterSeconds,
      nowMs,
    });
  });

  const categories: Record<McxCommodityCategory, number> = {
    BULLION: snapshots.filter((s) => s.category === "BULLION").length,
    ENERGY: snapshots.filter((s) => s.category === "ENERGY").length,
    BASE_METALS: snapshots.filter((s) => s.category === "BASE_METALS").length,
    OTHER: snapshots.filter((s) => s.category === "OTHER").length,
  };

  const vixQuote = params.liveLatest.find((q) => String(q.instrument || "") === "INDIA-VIX");
  const indiaVix =
    params.indiaVix !== undefined
      ? params.indiaVix
      : vixQuote && typeof vixQuote.last_price === "number"
      ? vixQuote.last_price
      : null;

  return {
    generated_at: new Date(nowMs).toISOString(),
    exchange: "MCX",
    separate_coverage_note: "MCX commodity live & historical coverage is reported strictly separate from NSE Index & NIFTY 500 coverage.",
    total_contracts: snapshots.length,
    resolved_tokens: snapshots.filter((s) => Boolean(s.token)).length,
    live_fresh_count: snapshots.filter((s) => s.quote_freshness === "LIVE_FRESH").length,
    historical_count: snapshots.filter((s) => s.quote_freshness === "HISTORICAL_RESEARCH" || s.quote_freshness === "LIVE_STALE").length,
    unknown_count: snapshots.filter((s) => s.quote_freshness === "UNAVAILABLE").length,
    categories,
    contracts: snapshots,
    cross_market_context: buildMcxCrossCommodityContext({
      contracts: snapshots,
      externalMacro: params.externalMacro,
      indiaVix,
      nowMs,
    }),
  };
}
