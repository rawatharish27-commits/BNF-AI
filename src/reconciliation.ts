import { evaluateStructureWithProtectedSwings } from "./engines_core.js";
import type {
  DailyVsIntradayContext,
  InstrumentMeta,
  PerInstrumentFreshnessState,
  RawRow,
  TimeframeKey,
  UnderlyingPriceReconciliation,
  UnderlyingSymbol,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function todayIstDate(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

export function computeFreshness(
  quoteIso: string | null | undefined,
  hasBars: boolean,
  staleAfterSeconds: number,
  nowMs: number
): { freshness: PerInstrumentFreshnessState; ageSeconds: number | null } {
  if (quoteIso) {
    const ms = Date.parse(quoteIso);
    if (Number.isFinite(ms)) {
      const age = Math.max(0, Math.round((nowMs - ms) / 1000));
      return {
        freshness: age <= staleAfterSeconds ? "LIVE_FRESH" : "LIVE_STALE",
        ageSeconds: age,
      };
    }
    return { freshness: "LIVE_STALE", ageSeconds: null };
  }
  return {
    freshness: hasBars ? "HISTORICAL_RESEARCH" : "UNAVAILABLE",
    ageSeconds: null,
  };
}

export function reconcileUnderlyingPrices(params: {
  underlying: string;
  spotQuote: Record<string, unknown> | null;
  futQuote: Record<string, unknown> | null;
  nextFutQuote?: Record<string, unknown> | null;
  spotBars: RawRow[];
  futBars: RawRow[];
  futMeta?: InstrumentMeta | null;
  nearFutMeta?: InstrumentMeta | null;
  nextFutMeta?: InstrumentMeta | null;
  maxSkewSeconds: number;
  staleAfterSeconds: number;
  nowMs?: number;
}): UnderlyingPriceReconciliation {
  const nowMs = params.nowMs ?? Date.now();
  const evaluatedAt = new Date(nowMs).toISOString();
  const reasons: string[] = [];
  const effectiveFutMeta = params.nearFutMeta ?? params.futMeta ?? null;

  const spotLastBar = params.spotBars.length ? params.spotBars[params.spotBars.length - 1] : null;
  const futLastBar = params.futBars.length ? params.futBars[params.futBars.length - 1] : null;

  const spotLtpRaw = params.spotQuote?.last_price ?? spotLastBar?.close ?? null;
  const futLtpRaw = params.futQuote?.last_price ?? futLastBar?.close ?? null;
  const nextFutLtpRaw = params.nextFutQuote?.last_price ?? null;
  const spotLtp = typeof spotLtpRaw === "number" && Number.isFinite(spotLtpRaw) && spotLtpRaw > 0 ? round2(spotLtpRaw) : null;
  const futLtp = typeof futLtpRaw === "number" && Number.isFinite(futLtpRaw) && futLtpRaw > 0 ? round2(futLtpRaw) : null;
  const nextFutLtp = typeof nextFutLtpRaw === "number" && Number.isFinite(nextFutLtpRaw) && nextFutLtpRaw > 0 ? round2(nextFutLtpRaw) : null;

  const spotExTs =
    (typeof params.spotQuote?.timestamp === "string" && params.spotQuote.timestamp) ||
    spotLastBar?.timestamp ||
    null;
  const futExTs =
    (typeof params.futQuote?.timestamp === "string" && params.futQuote.timestamp) ||
    futLastBar?.timestamp ||
    null;
  const spotRecTs =
    (typeof params.spotQuote?.receive_time === "string" && params.spotQuote.receive_time) ||
    spotLastBar?.receive_time ||
    null;
  const futRecTs =
    (typeof params.futQuote?.receive_time === "string" && params.futQuote.receive_time) ||
    futLastBar?.receive_time ||
    null;

  const spotFresh = computeFreshness(
    typeof params.spotQuote?.receive_time === "string"
      ? params.spotQuote.receive_time
      : typeof params.spotQuote?.timestamp === "string"
      ? params.spotQuote.timestamp
      : null,
    params.spotBars.length > 0,
    params.staleAfterSeconds,
    nowMs
  );
  const futFresh = computeFreshness(
    typeof params.futQuote?.receive_time === "string"
      ? params.futQuote.receive_time
      : typeof params.futQuote?.timestamp === "string"
      ? params.futQuote.timestamp
      : null,
    params.futBars.length > 0,
    params.staleAfterSeconds,
    nowMs
  );

  const spotExMs = spotExTs ? Date.parse(spotExTs) : NaN;
  const futExMs = futExTs ? Date.parse(futExTs) : NaN;
  const skewSeconds =
    Number.isFinite(spotExMs) && Number.isFinite(futExMs)
      ? round2(Math.abs(spotExMs - futExMs) / 1000)
      : null;
  const skewExceeded = skewSeconds !== null && skewSeconds > params.maxSkewSeconds;
  if (skewExceeded) {
    reasons.push(`Timestamp skew ${skewSeconds}s exceeds max ${params.maxSkewSeconds}s`);
  }

  const futContractId =
    effectiveFutMeta?.instrument ||
    (typeof params.futQuote?.instrument === "string" ? params.futQuote.instrument : null) ||
    futLastBar?.instrument ||
    null;
  const futExpiry = effectiveFutMeta?.expiry || futLastBar?.expiry || null;
  const todayIst = todayIstDate(nowMs);
  const isExpiredContract = Boolean(futExpiry && futExpiry < todayIst);
  if (isExpiredContract) {
    reasons.push(`Futures contract ${futContractId || "UNKNOWN"} expiry ${futExpiry} is expired (< ${todayIst})`);
  }

  if (spotLtp === null) reasons.push("Spot LTP unavailable");
  if (futLtp === null) reasons.push("Futures LTP unavailable");
  if (spotFresh.freshness === "LIVE_STALE") reasons.push("Spot live quote is stale");
  if (futFresh.freshness === "LIVE_STALE") reasons.push("Futures live quote is stale");

  // Mixed freshness (e.g., Spot live fresh + Futures live stale, or live + historical mismatch) invalidates synchronized basis
  const mixedLiveStale =
    (spotFresh.freshness === "LIVE_STALE" && futFresh.freshness === "LIVE_FRESH") ||
    (futFresh.freshness === "LIVE_STALE" && spotFresh.freshness === "LIVE_FRESH") ||
    (spotFresh.freshness === "LIVE_FRESH" && futFresh.freshness === "HISTORICAL_RESEARCH") ||
    (futFresh.freshness === "LIVE_FRESH" && spotFresh.freshness === "HISTORICAL_RESEARCH");
  if (mixedLiveStale) {
    reasons.push(`Mixed quote freshness (${spotFresh.freshness} vs ${futFresh.freshness}) precludes reliable basis`);
  }

  const bothLiveStale = spotFresh.freshness === "LIVE_STALE" && futFresh.freshness === "LIVE_STALE";
  if (bothLiveStale) {
    reasons.push("Both Spot and Futures live quotes are stale");
  }

  const canComputeBasis =
    spotLtp !== null &&
    futLtp !== null &&
    !skewExceeded &&
    !isExpiredContract &&
    !mixedLiveStale &&
    !bothLiveStale;

  const basis = canComputeBasis ? round2(futLtp - spotLtp) : null;
  const basisPct = canComputeBasis && spotLtp > 0 && basis !== null ? round2((basis / spotLtp) * 100) : null;

  let quoteFreshness: PerInstrumentFreshnessState = "UNAVAILABLE";
  if (spotFresh.freshness === "LIVE_FRESH" && futFresh.freshness === "LIVE_FRESH") {
    quoteFreshness = "LIVE_FRESH";
  } else if (spotFresh.freshness === "LIVE_STALE" || futFresh.freshness === "LIVE_STALE") {
    quoteFreshness = "LIVE_STALE";
  } else if (spotFresh.freshness === "HISTORICAL_RESEARCH" || futFresh.freshness === "HISTORICAL_RESEARCH") {
    quoteFreshness = "HISTORICAL_RESEARCH";
  } else if (spotFresh.freshness === "LIVE_FRESH" || futFresh.freshness === "LIVE_FRESH") {
    quoteFreshness = "LIVE_FRESH";
  }

  let sourceQuality: UnderlyingPriceReconciliation["source_quality"] = "UNKNOWN";
  if (isExpiredContract) {
    sourceQuality = "INVALID";
  } else if (spotLtp === null && futLtp === null) {
    sourceQuality = "UNKNOWN";
  } else if (skewExceeded || mixedLiveStale || bothLiveStale || spotLtp === null || futLtp === null) {
    sourceQuality = "DEGRADED";
  } else {
    sourceQuality = "HEALTHY";
  }

  const calendarSpread = futLtp !== null && nextFutLtp !== null ? round2(nextFutLtp - futLtp) : null;
  const reconciliationStatus: UnderlyingPriceReconciliation["reconciliation_status"] =
    isExpiredContract || mixedLiveStale
      ? "MISMATCH"
      : skewExceeded
      ? "SKEW_EXCEEDED"
      : bothLiveStale || spotFresh.freshness === "LIVE_STALE" || futFresh.freshness === "LIVE_STALE"
      ? "STALE"
      : canComputeBasis
      ? "RECONCILED"
      : "UNKNOWN";
  const reconciliationReason =
    reasons[0] ||
    (canComputeBasis
      ? `Spot ${params.underlying}-SPOT vs ${futContractId || "FUT"} synchronized (skew ${skewSeconds ?? 0}s)`
      : "Spot or Futures quote unavailable");

  return {
    underlying: params.underlying,
    evaluated_at: evaluatedAt,
    spot_instrument: `${params.underlying}-SPOT`,
    futures_instrument: futContractId,
    spot_ltp: spotLtp,
    futures_ltp: futLtp,
    next_futures_ltp: nextFutLtp,
    futures_contract_id: futContractId,
    futures_expiry: futExpiry,
    spot_timestamp: spotRecTs || spotExTs,
    futures_timestamp: futRecTs || futExTs,
    spot_exchange_timestamp: spotExTs,
    futures_exchange_timestamp: futExTs,
    spot_receive_timestamp: spotRecTs,
    futures_receive_timestamp: futRecTs,
    timestamp_skew_seconds: skewSeconds,
    max_allowed_skew_seconds: params.maxSkewSeconds,
    skew_exceeded: skewExceeded,
    basis,
    basis_pct: basisPct,
    calendar_spread: calendarSpread,
    basis_status: canComputeBasis ? "VALID" : "UNKNOWN",
    basis_classification:
      isExpiredContract || mixedLiveStale || skewExceeded
        ? "INVALID_BASIS"
        : bothLiveStale || spotFresh.freshness === "LIVE_STALE" || futFresh.freshness === "LIVE_STALE"
        ? "STALE_BASIS"
        : !canComputeBasis
        ? "UNKNOWN_BASIS"
        : spotFresh.freshness === "LIVE_FRESH" && futFresh.freshness === "LIVE_FRESH"
        ? "LIVE_BASIS"
        : "HISTORICAL_BASIS",
    reconciliation_status: reconciliationStatus,
    reconciliation_reason: reconciliationReason,
    spot_freshness: spotFresh.freshness,
    futures_freshness: futFresh.freshness,
    quote_freshness: quoteFreshness,
    source_quality: sourceQuality,
    stale_or_mismatch_reasons: reasons,
  };
}

export function deriveBarStructureDirection(bars: RawRow[]): "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE" {
  if (bars.length < 6) return "UNAVAILABLE";
  const recent = bars.slice(-60);
  const lookback = recent.length >= 16 ? 3 : 2;
  const structRes = evaluateStructureWithProtectedSwings(recent, lookback);

  if (structRes.breaks.length > 0) {
    const latestBreak = structRes.breaks[structRes.breaks.length - 1];
    if (latestBreak.direction === "BULLISH") return "BULLISH";
    if (latestBreak.direction === "BEARISH") return "BEARISH";
  }

  const confirmedSwings = (structRes.external_swings.length >= 2
    ? structRes.external_swings
    : structRes.internal_swings
  ).slice(-4);
  if (confirmedSwings.length >= 2) {
    const bullCount = confirmedSwings.filter((s) => s.type === "HH" || s.type === "HL").length;
    const bearCount = confirmedSwings.filter((s) => s.type === "LH" || s.type === "LL").length;
    if (bullCount > bearCount) return "BULLISH";
    if (bearCount > bullCount) return "BEARISH";
    return "NEUTRAL";
  }

  const monotonicUp = recent.every((b, i) => i === 0 || b.close >= recent[i - 1].close);
  const monotonicDown = recent.every((b, i) => i === 0 || b.close <= recent[i - 1].close);
  if (monotonicUp && recent[recent.length - 1].close > recent[0].close) return "BULLISH";
  if (monotonicDown && recent[recent.length - 1].close < recent[0].close) return "BEARISH";
  return "NEUTRAL";
}

export function buildDailyVsIntradayContext(params: {
  underlying: UnderlyingSymbol | string;
  dailySpotBars?: RawRow[];
  dailyFuturesBars?: RawRow[];
  dailyBars?: RawRow[];
  spotLtp?: number | null;
  futuresLtp?: number | null;
  intradaySpotBars?: RawRow[];
  intradayFuturesBars?: RawRow[];
  intradayBars?: RawRow[];
  selectedAssetBars?: RawRow[];
  selectedAsset?: string;
  intradayTimeframe?: TimeframeKey;
  htfMap?: Record<"15m" | "30m" | "1h" | "4h" | "1D" | "1W", RawRow[]> & Partial<Record<"1M", RawRow[]>>;
  marketState?: string;
  maxSkewSeconds?: number;
  nowMs?: number;
}): DailyVsIntradayContext {
  const nowMs = params.nowMs ?? Date.now();
  const todayIst = todayIstDate(nowMs);
  const missingReasons: string[] = [];

  // Strict Spot vs Futures daily separation: prefer Spot 1D, only use Futures 1D if Spot 1D is absent and explicitly provided
  let dailySourceAsset: "SPOT" | "FUTURES" | "UNKNOWN" = "UNKNOWN";
  let dailySource: RawRow[] = [];
  if (params.dailySpotBars && params.dailySpotBars.length > 0) {
    dailySource = params.dailySpotBars;
    dailySourceAsset = "SPOT";
  } else if (params.dailyFuturesBars && params.dailyFuturesBars.length > 0) {
    dailySource = params.dailyFuturesBars;
    dailySourceAsset = "FUTURES";
    missingReasons.push("DAILY_SPOT_BARS_MISSING_USING_FUTURES_DAILY");
  } else if (params.dailyBars && params.dailyBars.length > 0) {
    dailySource = params.dailyBars;
    const ac = String(params.dailyBars[0]?.asset_class || "").toUpperCase();
    dailySourceAsset = ac === "FUTURES" ? "FUTURES" : ac === "SPOT" ? "SPOT" : "UNKNOWN";
  } else {
    missingReasons.push("DAILY_BARS_MISSING");
  }

  const sorted1d = [...dailySource].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );
  const last1d = sorted1d.length ? sorted1d[sorted1d.length - 1] : null;
  const last1dMs = last1d ? Date.parse(last1d.timestamp) : NaN;
  const last1dIstDay =
    last1d && Number.isFinite(last1dMs)
      ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(last1dMs))
      : null;
  const isTodayForming = last1dIstDay === todayIst && (params.marketState || "CLOSED") === "OPEN";
  const prevCompleted1d = isTodayForming
    ? sorted1d.length >= 2
      ? sorted1d[sorted1d.length - 2]
      : null
    : last1d;
  if (isTodayForming && !prevCompleted1d) {
    missingReasons.push("PREVIOUS_COMPLETED_DAILY_BAR_MISSING");
  }

  // Strict Spot vs Futures intraday series isolation (never cross-substitute)
  const inferredIntradayAsset = String(params.intradayBars?.[0]?.asset_class || "").toUpperCase();
  const spotIntradaySeries =
    params.intradaySpotBars ??
    (params.selectedAsset === "SPOT" ? params.selectedAssetBars : undefined) ??
    (inferredIntradayAsset === "SPOT" ? params.intradayBars : undefined) ??
    [];
  const futIntradaySeries =
    params.intradayFuturesBars ??
    (params.selectedAsset === "FUTURES" ? params.selectedAssetBars : undefined) ??
    (inferredIntradayAsset === "FUTURES" ? params.intradayBars : undefined) ??
    [];
  const selectedSeries =
    params.selectedAssetBars ??
    params.intradayBars ??
    (params.selectedAsset === "SPOT"
      ? spotIntradaySeries
      : params.selectedAsset === "FUTURES"
      ? futIntradaySeries
      : futIntradaySeries.length > 0
      ? futIntradaySeries
      : spotIntradaySeries);

  if (spotIntradaySeries.length === 0) missingReasons.push("INTRADAY_SPOT_BARS_MISSING");
  if (futIntradaySeries.length === 0) missingReasons.push("INTRADAY_FUTURES_BARS_MISSING");

  const lastSpotBar = spotIntradaySeries.length ? spotIntradaySeries[spotIntradaySeries.length - 1] : null;
  const lastFutBar = futIntradaySeries.length ? futIntradaySeries[futIntradaySeries.length - 1] : null;
  const lastSpotMs = lastSpotBar ? Date.parse(lastSpotBar.timestamp) : NaN;
  const lastFutMs = lastFutBar ? Date.parse(lastFutBar.timestamp) : NaN;
  const intradaySkewSeconds =
    Number.isFinite(lastSpotMs) && Number.isFinite(lastFutMs)
      ? round2(Math.abs(lastSpotMs - lastFutMs) / 1000)
      : null;
  const maxSkewThreshold = params.maxSkewSeconds ?? 900;
  if (intradaySkewSeconds !== null && intradaySkewSeconds > maxSkewThreshold) {
    missingReasons.push(`INTRADAY_SPOT_FUTURES_SKEW_EXCEEDED (${intradaySkewSeconds}s > ${maxSkewThreshold}s)`);
  }

  const lastSelectedBar = selectedSeries.length ? selectedSeries[selectedSeries.length - 1] : null;
  const lastSelectedMs = lastSelectedBar ? Date.parse(lastSelectedBar.timestamp) : NaN;

  // Reject stale daily bars relative to intraday session (> 7 calendar days gap) or live market (> 7 days old when spotLtp/futuresLtp live)
  const dailyGapVsIntradayMs =
    Number.isFinite(last1dMs) && Number.isFinite(lastSelectedMs) ? lastSelectedMs - last1dMs : NaN;
  const dailyAgeMs = Number.isFinite(last1dMs) ? nowMs - last1dMs : NaN;
  const isDailyStaleRelative =
    (Number.isFinite(dailyGapVsIntradayMs) && dailyGapVsIntradayMs > 7 * 86_400_000) ||
    (params.marketState === "OPEN" &&
      (params.spotLtp != null || params.futuresLtp != null) &&
      Number.isFinite(dailyAgeMs) &&
      dailyAgeMs > 7 * 86_400_000);
  if (isDailyStaleRelative) {
    missingReasons.push("DAILY_BARS_STALE");
  }

  const prevClose =
    !isDailyStaleRelative && prevCompleted1d && Number.isFinite(prevCompleted1d.close)
      ? round2(prevCompleted1d.close)
      : null;
  const lastSpotIntraday = spotIntradaySeries.length ? spotIntradaySeries[spotIntradaySeries.length - 1] : null;
  // Strictly Spot LTP -> Spot intraday close -> Spot 1D close. NEVER substitute Futures LTP/close as Spot!
  const currentSpot =
    params.spotLtp != null && Number.isFinite(params.spotLtp)
      ? round2(params.spotLtp)
      : lastSpotIntraday && Number.isFinite(lastSpotIntraday.close)
      ? round2(lastSpotIntraday.close)
      : dailySourceAsset === "SPOT" && last1d && Number.isFinite(last1d.close) && !isDailyStaleRelative
      ? round2(last1d.close)
      : null;

  const dailyRefPrice =
    dailySourceAsset === "FUTURES"
      ? (params.futuresLtp != null && Number.isFinite(params.futuresLtp)
          ? round2(params.futuresLtp)
          : futIntradaySeries.length
          ? round2(futIntradaySeries[futIntradaySeries.length - 1].close)
          : last1d && Number.isFinite(last1d.close) && !isDailyStaleRelative
          ? round2(last1d.close)
          : null)
      : currentSpot;

  const dailyRetPct =
    prevClose != null && prevClose > 0 && dailyRefPrice != null
      ? round2(((dailyRefPrice - prevClose) / prevClose) * 100)
      : null;
  const dailyCandleStatus: DailyVsIntradayContext["daily_candle_status"] =
    !sorted1d.length || isDailyStaleRelative ? "UNKNOWN" : isTodayForming ? "FORMING" : "COMPLETED";
  const dailyDirection: DailyVsIntradayContext["daily_direction"] =
    dailyRetPct == null
      ? "UNKNOWN"
      : dailyRetPct > 0.1
      ? "BULLISH"
      : dailyRetPct < -0.1
      ? "BEARISH"
      : "NEUTRAL";

  const intradaySpotStruct = deriveBarStructureDirection(spotIntradaySeries);
  const intradayFutStruct = deriveBarStructureDirection(futIntradaySeries);
  const selectedStruct = deriveBarStructureDirection(selectedSeries);
  const selectedAssetLabel = params.selectedAsset || params.intradayTimeframe || "INTRADAY";

  const primaryIntraday = selectedStruct !== "UNAVAILABLE"
    ? selectedStruct
    : intradaySpotStruct !== "UNAVAILABLE"
    ? intradaySpotStruct
    : intradayFutStruct;

  const spotFuturesIntradayConflict =
    intradaySpotStruct !== "UNAVAILABLE" &&
    intradayFutStruct !== "UNAVAILABLE" &&
    intradaySpotStruct !== "NEUTRAL" &&
    intradayFutStruct !== "NEUTRAL" &&
    intradaySpotStruct !== intradayFutStruct;

  const conflict =
    (dailyDirection === "BULLISH" && primaryIntraday === "BEARISH") ||
    (dailyDirection === "BEARISH" && primaryIntraday === "BULLISH") ||
    spotFuturesIntradayConflict;

  const combinedLabel =
    dailyDirection !== "UNKNOWN" && primaryIntraday !== "UNAVAILABLE"
      ? `DAILY ${dailyDirection} / INTRADAY ${primaryIntraday}`
      : dailyDirection !== "UNKNOWN"
      ? `DAILY ${dailyDirection} / INTRADAY UNAVAILABLE`
      : primaryIntraday !== "UNAVAILABLE"
      ? `DAILY UNKNOWN / INTRADAY ${primaryIntraday}`
      : "DAILY UNKNOWN / INTRADAY UNAVAILABLE";

  let conflictDetail: string | null = null;
  if (dailyDirection === "BULLISH" && primaryIntraday === "BEARISH") {
    conflictDetail = `Positive daily change (${dailyRetPct ?? "--"}%) diverges from bearish intraday ${selectedAssetLabel} structure.`;
  } else if (dailyDirection === "BEARISH" && primaryIntraday === "BULLISH") {
    conflictDetail = `Negative daily change (${dailyRetPct ?? "--"}%) diverges from bullish intraday ${selectedAssetLabel} recovery.`;
  } else if (spotFuturesIntradayConflict) {
    conflictDetail = `Intraday Spot structure (${intradaySpotStruct}) differs from Futures structure (${intradayFutStruct}).`;
  }

  const htfContext = {} as DailyVsIntradayContext["htf_context"];
  for (const tfKey of ["15m", "30m", "1h", "4h", "1D", "1W", "1M"] as const) {
    const arr = (params.htfMap && params.htfMap[tfKey]) || (tfKey === "1D" ? sorted1d : []);
    if (tfKey === "1M" && !arr.length) continue;
    htfContext[tfKey] = {
      trend: deriveBarStructureDirection(arr),
      bars_count: arr.length,
      last_bar_time: arr.length ? arr[arr.length - 1].timestamp : null,
    };
  }

  const intradaySourceRaw = String(
    params.selectedAsset || lastSelectedBar?.asset_class || ""
  ).toUpperCase();
  const intradaySourceAsset: DailyVsIntradayContext["intraday_source_asset"] =
    intradaySourceRaw === "SPOT" ||
    intradaySourceRaw === "FUTURES" ||
    intradaySourceRaw === "OPTIONS" ||
    intradaySourceRaw === "EQUITY" ||
    intradaySourceRaw === "COMMODITY"
      ? (intradaySourceRaw as DailyVsIntradayContext["intraday_source_asset"])
      : "UNKNOWN";

  return {
    underlying: params.underlying,
    prev_session_close: prevClose,
    current_session_spot_ltp: currentSpot,
    daily_return_pct: dailyRetPct,
    daily_candle_status: dailyCandleStatus,
    daily_direction: dailyDirection,
    intraday_spot_structure: intradaySpotStruct,
    intraday_futures_structure: intradayFutStruct,
    selected_asset_structure: selectedStruct,
    combined_label: combinedLabel,
    cross_timeframe_conflict: conflict,
    spot_futures_intraday_conflict: spotFuturesIntradayConflict,
    conflict_detail: conflictDetail,
    daily_source_asset: dailySourceAsset,
    daily_instrument: last1d?.instrument || null,
    daily_last_bar_time: last1d?.timestamp || null,
    daily_completed_bar_time: prevCompleted1d?.timestamp || null,
    intraday_source_asset: selectedSeries.length ? intradaySourceAsset : "UNKNOWN",
    intraday_instrument: lastSelectedBar?.instrument || null,
    intraday_last_bar_time: lastSelectedBar?.timestamp || null,
    intraday_skew_seconds: intradaySkewSeconds,
    missing_data_reasons: missingReasons,
    htf_context: htfContext,
  };
}
