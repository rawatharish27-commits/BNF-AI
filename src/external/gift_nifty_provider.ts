import type { InstrumentMeta } from "../types.js";
import { buildProviderObservationHealth, type ProviderObservationHealth } from "./provider_health.js";

export interface BrokerGiftNiftyCapability {
  broker: "ANGEL_ONE_SMARTAPI";
  supported: boolean;
  matched_instrument: string | null;
  reason: string;
}

export interface NormalizedGiftNiftyQuote {
  ltp: number;
  prev_close: number | null;
  change_pct: number | null;
  updated_at: string;
  source: string;
  health: ProviderObservationHealth;
}

export function checkAngelOneGiftNiftyCapability(
  instrumentMap: Record<string, InstrumentMeta> | null | undefined
): BrokerGiftNiftyCapability {
  const entries = instrumentMap ? Object.values(instrumentMap) : [];
  const found = entries.find((m) => {
    const text = `${m.instrument || ""} ${m.symbol || ""} ${m.trading_symbol || ""} ${m.underlying || ""}`.toUpperCase();
    return text.includes("GIFTNIFTY") || text.includes("GIFT NIFTY") || text.includes("IX_GIFT");
  });
  if (found) {
    return {
      broker: "ANGEL_ONE_SMARTAPI",
      supported: true,
      matched_instrument: found.instrument,
      reason: `Matched GIFT NIFTY instrument ${found.instrument} in Angel One instrument map.`,
    };
  }
  return {
    broker: "ANGEL_ONE_SMARTAPI",
    supported: false,
    matched_instrument: null,
    reason:
      "Angel One instrument master does not include an authorized GIFT NIFTY live feed; requires authorized external adapter or file feed.",
  };
}

export async function fetchUpstoxGiftNiftyQuote(params: {
  accessToken: string;
  instrumentKey?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  quote: NormalizedGiftNiftyQuote | null;
  health: ProviderObservationHealth;
}> {
  const instrumentKey = params.instrumentKey || "NSE_INDEX|GIFT Nifty";
  const token = String(params.accessToken || "").trim();
  const nowIso = new Date().toISOString();
  if (!token) {
    return {
      ok: false,
      quote: null,
      health: buildProviderObservationHealth({
        provider: "UPSTOX_MARKET_DATA",
        instrument: "GIFT_NIFTY",
        availability: "NOT_CONFIGURED",
        error: "UPSTOX_ACCESS_TOKEN is not configured.",
      }),
    };
  }
  const fetchFn = params.fetchFn ?? fetch;
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 4500);
  try {
    const url = `https://api.upstox.com/v2/market-quote/quotes?instrument_key=${encodeURIComponent(instrumentKey)}`;
    const res = await fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        quote: null,
        health: buildProviderObservationHealth({
          provider: "UPSTOX_MARKET_DATA",
          instrument: "GIFT_NIFTY",
          receiveTimestamp: new Date().toISOString(),
          latencyMs: latency,
          availability: "FAILED",
          error: `Upstox returned HTTP ${res.status}.`,
        }),
      };
    }
    const json = (await res.json()) as {
      data?: Record<string, { last_price?: number; ohlc?: { close?: number }; timestamp?: string }>;
    };
    const first = json.data ? Object.values(json.data)[0] : undefined;
    const ltp = typeof first?.last_price === "number" && Number.isFinite(first.last_price) ? first.last_price : null;
    if (ltp === null || ltp <= 0) {
      return {
        ok: false,
        quote: null,
        health: buildProviderObservationHealth({
          provider: "UPSTOX_MARKET_DATA",
          instrument: "GIFT_NIFTY",
          receiveTimestamp: new Date().toISOString(),
          latencyMs: latency,
          availability: "FAILED",
          error: "Upstox response did not contain a valid positive GIFT NIFTY price.",
        }),
      };
    }
    const prevClose = typeof first?.ohlc?.close === "number" && first.ohlc.close > 0 ? first.ohlc.close : null;
    const srcTs = first?.timestamp && Number.isFinite(Date.parse(first.timestamp))
      ? new Date(first.timestamp).toISOString()
      : nowIso;
    const rcvTs = new Date().toISOString();
    const health = buildProviderObservationHealth({
      provider: "UPSTOX_MARKET_DATA",
      instrument: "GIFT_NIFTY",
      sourceTimestamp: srcTs,
      receiveTimestamp: rcvTs,
      latencyMs: latency,
      availability: "AVAILABLE",
    });
    return {
      ok: true,
      quote: {
        ltp,
        prev_close: prevClose,
        change_pct: prevClose ? Math.round(((ltp - prevClose) / prevClose) * 10000) / 100 : null,
        updated_at: srcTs,
        source: "UPSTOX_MARKET_DATA",
        health,
      },
      health,
    };
  } catch (err) {
    return {
      ok: false,
      quote: null,
      health: buildProviderObservationHealth({
        provider: "UPSTOX_MARKET_DATA",
        instrument: "GIFT_NIFTY",
        receiveTimestamp: new Date().toISOString(),
        latencyMs: Date.now() - started,
        availability: "FAILED",
        error: err instanceof Error ? err.message : String(err),
      }),
    };
  } finally {
    clearTimeout(timer);
  }
}
