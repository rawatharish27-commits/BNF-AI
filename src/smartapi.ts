import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { db, type ResearchDatabase } from "./db.js";
import { validateInstrumentContract } from "./engines_core.js";
import { logEvent } from "./logger.js";
import { DATA_DIR, loadConfig, loadHolidays, marketState, resampleBars, ROOT, store } from "./store.js";
import {
  buildEventIdentitySignalId,
  validateTelegramAlertPayload,
  type AlertCategory,
  type TelegramValidationInput,
} from "./telegram_validator.js";
import { normalizeMcxTickSize, resolveMcxContractsFromMaster } from "./mcx_commodities.js";
import type {
  BackfillCompletenessResult,
  CredentialsMap,
  DepthLevel,
  DepthSnapshot,
  InstrumentMeta,
  MarketObservation,
  RawPacketCaptureRecord,
  RawRow,
  RestLifecycleSnapshot,
  RestLifecycleState,
  RestLifecycleTransition,
  SubscriptionConfirmationRecord,
  TokenGroup,
  UnderlyingSymbol,
  WsLifecycleSnapshot,
  WsLifecycleState,
  WsLifecycleTransition,
} from "./types.js";

const BASE = "https://apiconnect.angelone.in";
const LOGIN_URL = `${BASE}/rest/auth/angelbroking/user/v1/loginByPassword`;
const REFRESH_URL = `${BASE}/rest/auth/angelbroking/jwt/v1/generateTokens`;
const PROFILE_URL = `${BASE}/rest/secure/angelbroking/user/v1/getProfile`;
const QUOTE_URL = `${BASE}/rest/secure/angelbroking/market/v1/quote/`;
const HISTORICAL_URL = `${BASE}/rest/secure/angelbroking/historical/v1/getCandleData`;
const GREEKS_URL = `${BASE}/rest/secure/angelbroking/marketData/v1/optionGreek`;
const INSTRUMENT_MASTER_URL =
  "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json";
const WS_URL = "wss://smartapisocket.angelone.in/smart-stream";

const EXCHANGE_TYPES: Record<string, number> = {
  NSE: 1,
  NFO: 2,
  BSE: 3,
  BFO: 4,
  MCX: 5,
  NCX: 7,
  CDS: 13,
};
const EXCH_NAME: Record<number, string> = Object.fromEntries(
  Object.entries(EXCHANGE_TYPES).map(([k, v]) => [v, k])
);

let cachedMasterList: Array<Record<string, unknown>> | null = null;
let liveWs: WebSocket | null = null;
let liveHeartbeatTimer: NodeJS.Timeout | null = null;
let liveAnalysisTimer: NodeJS.Timeout | null = null;
let liveReconnectTimer: NodeJS.Timeout | null = null;
let stopRequested = false;
const prevCumVolByInstrument = new Map<string, number>();
const lastDepthSaveMs = new Map<string, number>();
const lastTickRawSaveMs = new Map<string, number>();
const subscriptionModeByKey = new Map<string, number>();
let feedSequenceCounter = 0;
let lastLiveCandleFlushMs = 0;
let lastScenarioSyncMs = 0;
let lastRestPollMs = 0;
let lastAnalysisTickKey = "";
let lastIdleCycleMs = 0;
let liveAnalysisInFlight = false;
let currentFeedState: "STARTING" | "CONNECTED" | "DEGRADED" | "DISCONNECTED" | "RECOVERING" = "STARTING";

const smartApiErrorStats = {
  rest_quote_errors: 0,
  background_errors: 0,
  last_error: null as string | null,
  last_error_at: null as string | null,
};

function recordSmartApiError(op: string, err: unknown, kind: "REST" | "BG" = "BG"): void {
  const msg = err instanceof Error ? err.message : String(err);
  if (kind === "REST") smartApiErrorStats.rest_quote_errors += 1;
  else smartApiErrorStats.background_errors += 1;
  smartApiErrorStats.last_error = `${op}: ${msg.slice(0, 180)}`;
  smartApiErrorStats.last_error_at = new Date().toISOString();
  logEvent("WARN", "SMARTAPI_WORKER", `SmartAPI ${op} failed: ${msg.slice(0, 220)}`, { op, kind });
}

export function getSmartApiErrorStats() {
  return { ...smartApiErrorStats };
}

export function normalizeSmartApiTickSize(raw: unknown, fallback: number | null = 0.05): number | null {
  if (fallback === null) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n >= 1 ? Math.round((n / 100) * 10000) / 10000 : n;
  }
  return normalizeMcxTickSize(raw, fallback);
}

export function validateSmartApiOhlcQuote(q: {
  instrument: string;
  last_price: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}): { valid: boolean; reason?: string } {
  if (!Number.isFinite(q.last_price) || q.last_price <= 0) {
    return { valid: false, reason: `INVALID_LAST_PRICE:${String(q.last_price)}` };
  }
  const hasOhlc = [q.open, q.high, q.low, q.close].some((v) => Number.isFinite(v) && v > 0);
  if (hasOhlc) {
    if (![q.open, q.high, q.low, q.close].every((v) => Number.isFinite(v) && v > 0)) {
      return { valid: false, reason: "PARTIAL_OR_NONPOSITIVE_OHLC" };
    }
    if (q.high < q.low || q.high < Math.max(q.open, q.close) || q.low > Math.min(q.open, q.close)) {
      return { valid: false, reason: `INVALID_OHLC_GEOMETRY:H=${q.high},L=${q.low},O=${q.open},C=${q.close}` };
    }
  }
  if (q.volume != null && (!Number.isFinite(q.volume) || q.volume < 0)) {
    return { valid: false, reason: `INVALID_VOLUME:${String(q.volume)}` };
  }
  return { valid: true };
}

export function validateSmartApiCandle(c: {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}): { valid: boolean; reason?: string } {
  if (![c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0)) {
    return { valid: false, reason: "NONFINITE_OR_NONPOSITIVE_OHLC" };
  }
  if (c.high < c.low || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close)) {
    return { valid: false, reason: `INVALID_OHLC_GEOMETRY:H=${c.high},L=${c.low},O=${c.open},C=${c.close}` };
  }
  if (c.volume != null && (!Number.isFinite(c.volume) || c.volume < 0)) {
    return { valid: false, reason: `INVALID_VOLUME:${String(c.volume)}` };
  }
  return { valid: true };
}

function transitionFeedState(
  nextState: "STARTING" | "CONNECTED" | "DEGRADED" | "DISCONNECTED" | "RECOVERING",
  reason: string
) {
  if (currentFeedState === nextState) return;
  const prev = currentFeedState;
  currentFeedState = nextState;
  store.recordLifecycleTransition("FEED", "SMARTAPI_WS", prev, nextState, reason, new Date().toISOString());
}

export class WsLifecycleMachine {
  private state: WsLifecycleState = "DISCONNECTED";
  private authState: "UNAUTHENTICATED" | "AUTHENTICATED" | "AUTH_FAILED" = "UNAUTHENTICATED";
  private subscriptionState: "IDLE" | "SUBSCRIBING" | "SUBSCRIBED" | "SUBSCRIPTION_FAILED" = "IDLE";
  private generationCounter = 0;
  private connectionGeneration = "WS-GEN-0";
  private authenticated = false;
  private subscribing = false;
  private subscribed = false;
  private firstValidTickAt: string | null = null;
  private liveConfirmedAt: string | null = null;
  private lastRestSnapshotAt: string | null = null;
  private reconnectAttempts = 0;
  private resubscribeCount = 0;
  private reason = "WebSocket collector not started";
  private updatedAt = new Date().toISOString();
  private transitions: WsLifecycleTransition[] = [];
  private subscriptionConfirmations: SubscriptionConfirmationRecord[] = [];

  private move(next: WsLifecycleState, reason: string, nowIso = new Date().toISOString()): void {
    const prev = this.state;
    this.state = next;
    this.reason = reason;
    this.updatedAt = nowIso;
    if (prev !== next) {
      this.transitions.push({ from: prev, to: next, reason, timestamp: nowIso });
      if (this.transitions.length > 100) this.transitions.shift();
      try {
        store.recordLifecycleTransition("FEED", "SMARTAPI_WS_LIFECYCLE", prev, next, reason, nowIso);
      } catch {
        // ignore if store not ready
      }
    }
  }

  getState(): WsLifecycleState {
    return this.state;
  }

  getAuthState(): "UNAUTHENTICATED" | "AUTHENTICATED" | "AUTH_FAILED" {
    return this.authState;
  }

  getSubscriptionState(): "IDLE" | "SUBSCRIBING" | "SUBSCRIBED" | "SUBSCRIPTION_FAILED" {
    return this.subscriptionState;
  }

  getConnectionGeneration(): string {
    return this.connectionGeneration;
  }

  recordSubscriptionConfirmation(rec: Omit<SubscriptionConfirmationRecord, "connection_generation">): void {
    const entry: SubscriptionConfirmationRecord = {
      ...rec,
      connection_generation: this.connectionGeneration,
    };
    const idx = this.subscriptionConfirmations.findIndex((c) => c.correlation_id === entry.correlation_id);
    if (idx >= 0) {
      this.subscriptionConfirmations[idx] = entry;
    } else {
      this.subscriptionConfirmations.unshift(entry);
    }
    if (this.subscriptionConfirmations.length > 50) {
      this.subscriptionConfirmations.length = 50;
    }
    if (this === wsLifecycleMachine) {
      store.recordSubscriptionConfirmation(entry);
    }
  }

  getSnapshot(): WsLifecycleSnapshot {
    return {
      state: this.state,
      auth_state: this.authState,
      subscription_state: this.subscriptionState,
      connection_generation: this.connectionGeneration,
      authenticated: this.authenticated,
      subscribing: this.subscribing,
      subscribed: this.subscribed,
      first_valid_tick_at: this.firstValidTickAt,
      live_confirmed_at: this.liveConfirmedAt,
      last_rest_snapshot_at: this.lastRestSnapshotAt,
      reason: this.reason,
      updated_at: this.updatedAt,
      reconnect_attempts: this.reconnectAttempts,
      resubscribe_count: this.resubscribeCount,
      transitions_count: this.transitions.length,
      recent_transitions: this.transitions.slice(-15),
      subscription_confirmations: this.subscriptionConfirmations.slice(0, 20),
    };
  }

  markConnecting(reason = "Initiating SmartAPI WebSocket handshake", nowIso?: string): { ok: boolean; state: WsLifecycleState; connection_generation: string } {
    this.generationCounter += 1;
    this.connectionGeneration = `WS-GEN-${this.generationCounter}`;
    this.subscribing = false;
    this.subscribed = false;
    this.subscriptionState = "IDLE";
    this.firstValidTickAt = null;
    this.liveConfirmedAt = null;
    this.move("CONNECTING", reason, nowIso);
    return { ok: true, state: this.state, connection_generation: this.connectionGeneration };
  }

  markAuthenticated(reason = "SmartAPI session JWT & feedToken validated", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.authenticated = true;
    this.authState = "AUTHENTICATED";
    this.move("AUTHENTICATED", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markAuthFailed(reason = "SmartAPI authentication failed", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.authenticated = false;
    this.authState = "AUTH_FAILED";
    this.subscribing = false;
    this.subscribed = false;
    this.subscriptionState = "IDLE";
    this.firstValidTickAt = null;
    this.liveConfirmedAt = null;
    this.move("AUTH_FAILED", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markSubscribing(reason = "Sending WebSocket token subscription batch", nowIso?: string): { ok: boolean; state: WsLifecycleState; blocked_reason?: string } {
    if (!this.authenticated) {
      return { ok: false, state: this.state, blocked_reason: "CANNOT_SUBSCRIBE_BEFORE_AUTH" };
    }
    this.subscribing = true;
    this.subscribed = false;
    this.subscriptionState = "SUBSCRIBING";
    this.move("SUBSCRIBING", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markSubscribed(
    reason = "Token subscription acknowledged on WebSocket channel",
    nowIso?: string,
    confirmation?: { correlationId?: string; modes?: number[]; exchangeTokensCount?: number }
  ): { ok: boolean; state: WsLifecycleState; blocked_reason?: string } {
    if (!this.authenticated || !this.subscribing) {
      return { ok: false, state: this.state, blocked_reason: "CANNOT_MARK_SUBSCRIBED_WITHOUT_SUBSCRIBING_AND_AUTH" };
    }
    const ts = nowIso || new Date().toISOString();
    this.subscribing = false;
    this.subscribed = true;
    this.subscriptionState = "SUBSCRIBED";
    this.resubscribeCount += 1;
    this.recordSubscriptionConfirmation({
      confirmation_id: `SUB_${this.connectionGeneration}_${this.resubscribeCount}`,
      correlation_id: confirmation?.correlationId || `SUB_${this.resubscribeCount}`,
      modes: confirmation?.modes || [],
      exchange_tokens_count: confirmation?.exchangeTokensCount ?? 0,
      requested_at: this.updatedAt,
      confirmed_at: ts,
      status: "CONFIRMED",
      detail: reason,
    });
    this.move("SUBSCRIBED", reason, ts);
    return { ok: true, state: this.state };
  }

  markSubscriptionFailed(
    reason = "WebSocket subscription rejected or empty",
    nowIso?: string,
    correlationId?: string
  ): { ok: boolean; state: WsLifecycleState } {
    const ts = nowIso || new Date().toISOString();
    this.subscribing = false;
    this.subscribed = false;
    this.subscriptionState = "SUBSCRIPTION_FAILED";
    this.firstValidTickAt = null;
    this.liveConfirmedAt = null;
    this.recordSubscriptionConfirmation({
      confirmation_id: `SUB_FAIL_${this.connectionGeneration}_${Date.now()}`,
      correlation_id: correlationId || `SUB_FAIL_${this.connectionGeneration}`,
      modes: [],
      exchange_tokens_count: 0,
      requested_at: ts,
      confirmed_at: null,
      status: "FAILED",
      detail: reason,
    });
    this.move("SUBSCRIPTION_FAILED", reason, ts);
    return { ok: true, state: this.state };
  }

  onValidMappedWsTick(opts: {
    exchangeTimestampValid: boolean;
    mappedInstrument: string | null;
    nowIso?: string;
  }): { ok: boolean; state: WsLifecycleState; blocked_reason?: string } {
    if (!this.authenticated) {
      return { ok: false, state: this.state, blocked_reason: "NOT_AUTHENTICATED" };
    }
    if (!this.subscribed) {
      return { ok: false, state: this.state, blocked_reason: "NOT_SUBSCRIBED" };
    }
    if (!opts.mappedInstrument) {
      return { ok: false, state: this.state, blocked_reason: "UNMAPPED_INSTRUMENT_PACKET" };
    }
    if (!opts.exchangeTimestampValid) {
      return { ok: false, state: this.state, blocked_reason: "INVALID_EXCHANGE_TIMESTAMP" };
    }
    const ts = opts.nowIso || new Date().toISOString();
    if (!this.firstValidTickAt) {
      this.firstValidTickAt = ts;
      this.move("FIRST_VALID_TICK", `First valid mapped WS tick received (${opts.mappedInstrument})`, ts);
      return { ok: true, state: this.state };
    }
    if (this.state !== "LIVE_CONFIRMED") {
      this.liveConfirmedAt = ts;
      this.move("LIVE_CONFIRMED", `Continuous valid mapped WS ticks confirmed (${opts.mappedInstrument})`, ts);
    } else {
      this.updatedAt = ts;
    }
    return { ok: true, state: this.state };
  }

  confirmLive(reason = "Confirmed live WS tick cadence", nowIso?: string): { ok: boolean; state: WsLifecycleState; blocked_reason?: string } {
    if (!this.authenticated || !this.subscribed || !this.firstValidTickAt) {
      return {
        ok: false,
        state: this.state,
        blocked_reason: "LIVE_CONFIRMED_REQUIRES_AUTH_SUBSCRIBED_AND_FIRST_VALID_TICK",
      };
    }
    const ts = nowIso || new Date().toISOString();
    this.liveConfirmedAt = ts;
    this.move("LIVE_CONFIRMED", reason, ts);
    return { ok: true, state: this.state };
  }

  onRestSnapshot(reason = "REST quote snapshot fetched (cannot confirm WS live)", nowIso?: string): { ok: boolean; promoted_live: false; state: WsLifecycleState } {
    const ts = nowIso || new Date().toISOString();
    this.lastRestSnapshotAt = ts;
    this.updatedAt = ts;
    // REST snapshots MUST NEVER promote WebSocket lifecycle state to FIRST_VALID_TICK or LIVE_CONFIRMED
    if (this.state === "DISCONNECTED") {
      this.reason = reason;
    }
    return { ok: false, promoted_live: false, state: this.state };
  }

  markStale(reason = "WebSocket tick stream stale beyond threshold", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.liveConfirmedAt = null;
    this.move("STALE", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markReconnecting(reason = "Scheduling SmartAPI WebSocket reconnect", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.subscribing = false;
    this.subscribed = false;
    this.subscriptionState = "IDLE";
    this.firstValidTickAt = null;
    this.liveConfirmedAt = null;
    this.reconnectAttempts += 1;
    if (this === wsLifecycleMachine) {
      store.tickTelemetry.reconnect_count = this.reconnectAttempts;
    }
    this.move("RECONNECTING", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markDegraded(reason = "WebSocket transport error or degraded frame", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.liveConfirmedAt = null;
    this.move("DEGRADED", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markDisconnected(reason = "WebSocket disconnected", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.subscribing = false;
    this.subscribed = false;
    this.subscriptionState = "IDLE";
    this.firstValidTickAt = null;
    this.liveConfirmedAt = null;
    this.move("DISCONNECTED", reason, nowIso);
    return { ok: true, state: this.state };
  }

  markUnknown(reason = "WebSocket state unknown", nowIso?: string): { ok: boolean; state: WsLifecycleState } {
    this.move("UNKNOWN", reason, nowIso);
    return { ok: true, state: this.state };
  }
}

export class RestLifecycleMachine {
  private state: RestLifecycleState = "IDLE";
  private authenticated = false;
  private lastOperation: string | null = null;
  private lastSuccessAt: string | null = null;
  private lastNoValidQuoteAt: string | null = null;
  private lastError: string | null = null;
  private requestsTotal = 0;
  private requestsOk = 0;
  private requestsFailed = 0;
  private noValidQuoteCount = 0;
  private updatedAt = new Date().toISOString();
  private transitions: RestLifecycleTransition[] = [];

  private move(next: RestLifecycleState, reason: string, nowIso = new Date().toISOString()): void {
    const prev = this.state;
    this.state = next;
    this.updatedAt = nowIso;
    if (prev !== next) {
      this.transitions.push({ from: prev, to: next, reason, timestamp: nowIso });
      if (this.transitions.length > 100) this.transitions.shift();
      try {
        store.recordLifecycleTransition("FEED", "SMARTAPI_REST_LIFECYCLE", prev, next, reason, nowIso);
      } catch {
        // ignore if store not ready
      }
    }
  }

  getState(): RestLifecycleState {
    return this.state;
  }

  getSnapshot(): RestLifecycleSnapshot {
    return {
      state: this.state,
      authenticated: this.authenticated,
      last_operation: this.lastOperation,
      last_success_at: this.lastSuccessAt,
      last_no_valid_quote_at: this.lastNoValidQuoteAt,
      last_error: this.lastError,
      requests_total: this.requestsTotal,
      requests_ok: this.requestsOk,
      requests_failed: this.requestsFailed,
      no_valid_quote_count: this.noValidQuoteCount,
      updated_at: this.updatedAt,
      recent_transitions: this.transitions.slice(-15),
    };
  }

  markAuthenticating(reason = "Authenticating REST session", nowIso?: string): RestLifecycleState {
    this.move("AUTHENTICATING", reason, nowIso);
    return this.state;
  }

  markAuthenticated(reason = "REST session JWT active", nowIso?: string): RestLifecycleState {
    this.authenticated = true;
    this.lastError = null;
    this.move("READY", reason, nowIso);
    return this.state;
  }

  markAuthFailed(reason = "REST authentication failed", nowIso?: string): RestLifecycleState {
    this.authenticated = false;
    this.lastError = reason;
    this.move("AUTH_FAILED", reason, nowIso);
    return this.state;
  }

  beginRequest(operation: string, nowIso?: string): RestLifecycleState {
    this.lastOperation = operation;
    this.requestsTotal += 1;
    this.move("REQUESTING", `Executing REST operation: ${operation}`, nowIso);
    return this.state;
  }

  markSuccess(operation: string, validQuoteCount: number, nowIso = new Date().toISOString()): RestLifecycleState {
    this.lastOperation = operation;
    this.requestsOk += 1;
    if (validQuoteCount <= 0) {
      this.noValidQuoteCount += 1;
      this.lastNoValidQuoteAt = nowIso;
      this.move("NO_VALID_QUOTE", `${operation} succeeded with zero valid quotes`, nowIso);
      return this.state;
    }
    this.lastSuccessAt = nowIso;
    this.lastError = null;
    this.move("READY", `${operation} returned ${validQuoteCount} valid record(s)`, nowIso);
    return this.state;
  }

  markNoValidQuote(operation: string, reason = "REST call succeeded with zero valid quotes", nowIso = new Date().toISOString()): RestLifecycleState {
    this.lastOperation = operation;
    this.requestsOk += 1;
    this.noValidQuoteCount += 1;
    this.lastNoValidQuoteAt = nowIso;
    this.move("NO_VALID_QUOTE", reason, nowIso);
    return this.state;
  }

  markRateLimited(operation: string, reason = "SmartAPI REST rate limit exceeded", nowIso = new Date().toISOString()): RestLifecycleState {
    this.lastOperation = operation;
    this.requestsFailed += 1;
    this.lastError = reason;
    this.move("RATE_LIMITED", reason, nowIso);
    return this.state;
  }

  markFailed(operation: string, reason: string, nowIso = new Date().toISOString()): RestLifecycleState {
    this.lastOperation = operation;
    this.requestsFailed += 1;
    this.lastError = reason;
    this.move("DEGRADED", reason, nowIso);
    return this.state;
  }
}

export function createWsLifecycleMachine(): WsLifecycleMachine {
  return new WsLifecycleMachine();
}

export function createRestLifecycleMachine(): RestLifecycleMachine {
  return new RestLifecycleMachine();
}

export const wsLifecycleMachine = new WsLifecycleMachine();
export const restLifecycleMachine = new RestLifecycleMachine();

function mapLifecycleToLegacyStreamState(life: WsLifecycleState): string {
  switch (life) {
    case "LIVE_CONFIRMED":
    case "FIRST_VALID_TICK":
      return "CONNECTED";
    case "STALE":
      return "STALE";
    case "RECONNECTING":
      return "RECONNECT_WAIT";
    case "DEGRADED":
    case "AUTH_FAILED":
    case "SUBSCRIPTION_FAILED":
      return "ERROR";
    case "DISCONNECTED":
      return stopRequested ? "STOPPED" : "DISCONNECTED";
    default:
      return "AWAITING_FIRST_TICK";
  }
}

function syncStreamStatusLifecycle() {
  const snap = wsLifecycleMachine.getSnapshot();
  const restSnap = restLifecycleMachine.getSnapshot();
  store.streamStatus = {
    ...store.streamStatus,
    state: mapLifecycleToLegacyStreamState(snap.state),
    ws_lifecycle_state: snap.state,
    ws_lifecycle_detail: snap,
    rest_lifecycle_state: restSnap.state,
    rest_lifecycle_detail: restSnap,
  };
}

export interface ConstituentStockConfig {
  symbol: string;
  instrument: string;
  bnfWeight: number;
  niftyWeight: number;
}

export const CONSTITUENT_STOCKS: ConstituentStockConfig[] = [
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

export class SmartAPIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmartAPIError";
  }
}

function decodeBase32(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = input.replace(/\s+/g, "").toUpperCase().replace(/=+$/, "");
  if (!cleaned) {
    throw new SmartAPIError("ANGEL_TOTP_SECRET is empty");
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) {
      throw new SmartAPIError("ANGEL_TOTP_SECRET is not valid base32");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function totp(secret: string, nowMs = Date.now(), step = 30, digits = 6): string {
  const key = decodeBase32(secret);
  const counter = BigInt(Math.floor(nowMs / 1000 / step));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(counter, 0);
  const digest = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 10 ** digits).padStart(digits, "0");
}

function stripBearer(token: string): string {
  const t = (token || "").trim();
  return t.toLowerCase().startsWith("bearer ") ? t.slice(7).trim() : t;
}

function getNetworkMetadata() {
  let localIp = "127.0.0.1";
  let mac = "02:00:00:00:00:01";
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    const match = list?.find((i) => !i.internal && i.family === "IPv4");
    if (match) {
      localIp = match.address;
      if (match.mac && match.mac !== "00:00:00:00:00:00") {
        mac = match.mac;
      }
      break;
    }
  }
  return {
    ANGEL_CLIENT_LOCAL_IP: localIp,
    ANGEL_CLIENT_PUBLIC_IP: localIp,
    ANGEL_MAC_ADDRESS: mac,
  };
}

function needCred(name: keyof CredentialsMap): string {
  const val = store.getCred(name);
  if (!val) throw new SmartAPIError(`Missing credential: ${name}`);
  return val;
}

function getJwtToken(): string {
  const jwt = store.session?.jwt;
  if (!jwt) throw new SmartAPIError("No active Angel One JWT session");
  return jwt;
}

function getFeedToken(): string {
  const feed = store.session?.feed;
  if (!feed) throw new SmartAPIError("No active Angel One feed token");
  return feed;
}

function buildHeaders(jwt?: string): Record<string, string> {
  const meta = getNetworkMetadata();
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-UserType": "USER",
    "X-SourceID": "WEB",
    "X-ClientLocalIP": meta.ANGEL_CLIENT_LOCAL_IP,
    "X-ClientPublicIP": meta.ANGEL_CLIENT_PUBLIC_IP,
    "X-MACAddress": meta.ANGEL_MAC_ADDRESS,
    "X-PrivateKey": needCred("ANGEL_API_KEY"),
  };
  if (jwt) {
    h.Authorization = `Bearer ${jwt}`;
  }
  return h;
}

async function callSmartApi(
  url: string,
  body: unknown | null,
  headers: Record<string, string>,
  method: "GET" | "POST" = "POST",
  timeoutMs = 20000
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new SmartAPIError(`SmartAPI HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    const obj = JSON.parse(text) as Record<string, unknown>;
    if (!obj || obj.status !== true) {
      const msg = typeof obj?.message === "string" ? obj.message : "bad response";
      const code = typeof obj?.errorcode === "string" ? obj.errorcode : "";
      throw new SmartAPIError(`SmartAPI rejected request: ${msg}${code ? ` (${code})` : ""}`);
    }
    return obj;
  } catch (err) {
    if (err instanceof SmartAPIError) throw err;
    throw new SmartAPIError(
      `SmartAPI request failed: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function login(): Promise<void> {
  const body = {
    clientcode: needCred("ANGEL_CLIENT_CODE"),
    password: needCred("ANGEL_PIN"),
    totp: totp(needCred("ANGEL_TOTP_SECRET")),
  };
  const obj = await callSmartApi(LOGIN_URL, body, buildHeaders(), "POST");
  const d = (obj.data as Record<string, unknown>) || {};
  if (!d.jwtToken || !d.feedToken) {
    throw new SmartAPIError("Login succeeded but jwtToken/feedToken missing in response");
  }
  const jwt = stripBearer(String(d.jwtToken));
  const feed = String(d.feedToken);
  const refreshToken = d.refreshToken ? String(d.refreshToken) : undefined;
  store.session = {
    jwt,
    refresh: refreshToken,
    feed,
    client_code: store.getCred("ANGEL_CLIENT_CODE"),
    created_at: new Date().toISOString(),
  };
}

export async function refreshSession(refreshToken: string): Promise<void> {
  const obj = await callSmartApi(
    REFRESH_URL,
    { refreshToken },
    buildHeaders(getJwtToken()),
    "POST"
  );
  const d = (obj.data as Record<string, unknown>) || {};
  if (!d.jwtToken || !d.feedToken) {
    throw new SmartAPIError("Token refresh response missing jwtToken/feedToken");
  }
  store.session = {
    jwt: stripBearer(String(d.jwtToken)),
    refresh: d.refreshToken ? String(d.refreshToken) : refreshToken,
    feed: String(d.feedToken),
    client_code: store.getCred("ANGEL_CLIENT_CODE"),
    created_at: new Date().toISOString(),
  };
}

export async function getProfile(): Promise<Record<string, unknown>> {
  const obj = await callSmartApi(PROFILE_URL, null, buildHeaders(getJwtToken()), "GET");
  return (obj.data as Record<string, unknown>) || {};
}

export async function ensureSession(force = false): Promise<{ source: string; validated: boolean }> {
  restLifecycleMachine.markAuthenticating("Validating Angel One REST session");
  try {
    needCred("ANGEL_API_KEY");
    needCred("ANGEL_CLIENT_CODE");
    const canLogin = store.hasAutomaticLogin();

    if (!force && store.session?.jwt && store.session?.feed) {
      try {
        await getProfile();
        restLifecycleMachine.markAuthenticated("Validated existing SmartAPI session via getProfile");
        wsLifecycleMachine.markAuthenticated("Validated existing SmartAPI session via getProfile");
        syncStreamStatusLifecycle();
        return { source: "existing_session", validated: true };
      } catch {
        // Fall through to refresh or login
      }
    }

    if (!canLogin) {
      throw new SmartAPIError(
        "Missing Angel One PIN or TOTP secret. Enter API Key, Client Code, PIN, and TOTP Secret."
      );
    }
    if (store.session?.refresh && store.session?.jwt && !force) {
      try {
        await refreshSession(store.session.refresh);
        restLifecycleMachine.markAuthenticated("Validated SmartAPI session via refreshSession");
        wsLifecycleMachine.markAuthenticated("Validated SmartAPI session via refreshSession");
        syncStreamStatusLifecycle();
        return { source: "refresh_token", validated: true };
      } catch {
        // Fall through to login
      }
    }
    await login();
    restLifecycleMachine.markAuthenticated("Authenticated SmartAPI session via loginByPassword");
    wsLifecycleMachine.markAuthenticated("Authenticated SmartAPI session via loginByPassword");
    syncStreamStatusLifecycle();
    return { source: "login", validated: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    restLifecycleMachine.markAuthFailed(msg);
    wsLifecycleMachine.markAuthFailed(msg);
    syncStreamStatusLifecycle();
    throw err;
  }
}

export function processRestQuoteFetchedPayload(
  fetched: Array<Record<string, unknown>>,
  opts?: { nowIso?: string; restMachine?: RestLifecycleMachine; database?: ResearchDatabase }
) {
  const nowIso = opts?.nowIso || new Date().toISOString();
  const rm = opts?.restMachine || restLifecycleMachine;
  const targetDb = opts?.database || db;

  const records: Array<{
    instrument: string;
    last_price: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number | null;
    oi: number | null;
    bid: number | null;
    bid_size: number | null;
    ask: number | null;
    ask_size: number | null;
    bids: DepthLevel[];
    asks: DepthLevel[];
    symbol_token: string;
    exchange: string;
    received_at: string;
  }> = [];
  const rejected: Array<{ instrument: string; exchange: string; symbol_token: string; reason: string }> = [];

  for (const q of fetched) {
    const depth = (q.depth as Record<string, unknown>) || (q[" depth"] as Record<string, unknown>) || {};
    const rawBids = (depth.buy as Array<Record<string, unknown>>) || (depth.bids as Array<Record<string, unknown>>) || [];
    const rawAsks = (depth.sell as Array<Record<string, unknown>>) || (depth.asks as Array<Record<string, unknown>>) || [];
    const mapLevels = (arr: Array<Record<string, unknown>>): DepthLevel[] =>
      arr
        .map((x) => ({
          price: Number(x.price),
          quantity: Number(x.quantity),
          orders: x.orders != null ? Number(x.orders) : null,
        }))
        .filter((x) => Number.isFinite(x.price) && x.price > 0 && Number.isFinite(x.quantity));
    const bids = mapLevels(rawBids);
    const asks = mapLevels(rawAsks);
    const rec = {
      instrument: String(q.tradingSymbol || q.symbolToken || ""),
      last_price: Number(q.ltp),
      open: Number(q.open),
      high: Number(q.high),
      low: Number(q.low),
      close: Number(q.close),
      volume: q.tradeVolume != null ? Number(q.tradeVolume) : null,
      oi: q.opnInterest != null ? Number(q.opnInterest) : null,
      bid: bids[0]?.price ?? null,
      bid_size: bids[0]?.quantity ?? null,
      ask: asks[0]?.price ?? null,
      ask_size: asks[0]?.quantity ?? null,
      bids,
      asks,
      symbol_token: String(q.symbolToken || ""),
      exchange: String(q.exchange || ""),
      received_at: nowIso,
    };
    const check = validateSmartApiOhlcQuote(rec);
    if (!check.valid) {
      rejected.push({
        instrument: rec.instrument,
        exchange: rec.exchange || "UNKNOWN",
        symbol_token: rec.symbol_token,
        reason: check.reason || "INVALID_REST_QUOTE",
      });
      store.tickTelemetry.rejected_ticks += 1;
      store.recordTickRejection({
        rejection_id: `REJ_REST_${rec.symbol_token || rec.instrument}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        timestamp: nowIso,
        received_at: nowIso,
        exchange: rec.exchange || "UNKNOWN",
        symbol_token: rec.symbol_token,
        token: rec.symbol_token || null,
        instrument: rec.instrument || null,
        reason: check.reason || "INVALID_REST_QUOTE",
        classification: "INVALID",
        exchange_timestamp_raw: null,
        raw_price: Number.isFinite(rec.last_price) ? rec.last_price : null,
        quality_state: "INVALID",
        local_sequence: feedSequenceCounter,
      });
      continue;
    }
    records.push(rec);
  }
  if (rejected.length) {
    targetDb.insertQuarantinedRecords(
      rejected.map((r, i) => ({
        quarantine_id: `Q_REST_${r.symbol_token || i}_${Date.now()}`,
        quarantined_at: nowIso,
        asset_class: r.exchange === "MCX" ? "COMMODITY" : r.exchange === "NSE" ? "EQUITY" : "FUTURES",
        instrument: r.instrument,
        timestamp: nowIso,
        reason: r.reason,
        raw_ref: `smartapi:rest:${r.exchange}:${r.symbol_token}`,
      }))
    );
  }
  if (records.length === 0) {
    rm.markNoValidQuote("fetchFullQuotes", `REST quote response contained 0 valid records (${rejected.length} rejected)`);
  } else {
    rm.markSuccess("fetchFullQuotes", records.length, nowIso);
  }
  return { records, rejected, received: records.length, received_at: nowIso };
}

export async function fetchFullQuotes(exchangeTokens: Record<string, string[]>) {
  restLifecycleMachine.beginRequest("fetchFullQuotes");
  try {
    const obj = await callSmartApi(
      QUOTE_URL,
      { mode: "FULL", exchangeTokens },
      buildHeaders(getJwtToken()),
      "POST"
    );
    const data = (obj.data as Record<string, unknown>) || {};
    const fetched = (data.fetched as Array<Record<string, unknown>>) || [];
    const unfetched = (data.unfetched as unknown[]) || [];
    const processed = processRestQuoteFetchedPayload(fetched);
    return {
      ...processed,
      unfetched,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("429") || /rate|exceed/i.test(msg)) {
      restLifecycleMachine.markRateLimited("fetchFullQuotes", msg);
    } else {
      restLifecycleMachine.markFailed("fetchFullQuotes", msg);
    }
    throw err;
  }
}

export async function fetchHistoricalCandles(
  exchange: string,
  symbolToken: string,
  interval: string,
  fromdate: string,
  todate: string
) {
  const obj = await callSmartApi(
    HISTORICAL_URL,
    { exchange, symboltoken: symbolToken, interval, fromdate, todate },
    buildHeaders(getJwtToken()),
    "POST",
    30000
  );
  const values = obj.data;
  if (values === null || values === undefined) {
    return { candles: [], rejected_count: 0, received: 0, received_at: new Date().toISOString() };
  }
  if (!Array.isArray(values)) {
    throw new SmartAPIError("SmartAPI historical response has an invalid candle list.");
  }
  const candles: Array<{ timestamp: string; open: number; high: number; low: number; close: number; volume: number | null }> = [];
  const quarantineBatch: Array<{
    quarantine_id: string;
    quarantined_at: string;
    asset_class: string;
    instrument: string;
    timestamp: string | null;
    reason: string;
    raw_ref: string;
  }> = [];
  const nowIso = new Date().toISOString();
  for (let idx = 0; idx < values.length; idx++) {
    const row = values[idx];
    if (!Array.isArray(row) || row.length < 6) {
      throw new SmartAPIError(`Historical candle ${idx + 1} has an invalid shape.`);
    }
    const timestamp = String(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const volume = row[5] === null || row[5] === "" ? null : Number(row[5]);
    const check = validateSmartApiCandle({ open, high, low, close, volume });
    if (!check.valid) {
      quarantineBatch.push({
        quarantine_id: `Q_HIST_${exchange}_${symbolToken}_${idx}_${Date.now()}`,
        quarantined_at: nowIso,
        asset_class: exchange === "MCX" ? "COMMODITY" : exchange === "NSE" ? "EQUITY" : "FUTURES",
        instrument: `${exchange}:${symbolToken}`,
        timestamp: timestamp || null,
        reason: check.reason || "INVALID_CANDLE_OHLC",
        raw_ref: `smartapi:historical:${exchange}:${symbolToken}:${interval}`,
      });
      continue;
    }
    candles.push({ timestamp, open, high, low, close, volume });
  }
  if (quarantineBatch.length) {
    db.insertQuarantinedRecords(quarantineBatch);
    logEvent("WARN", "SMARTAPI_HISTORICAL", `Quarantined ${quarantineBatch.length} invalid historical candle(s)`, {
      exchange,
      symbolToken,
      interval,
    });
  }
  return {
    candles,
    rejected_count: quarantineBatch.length,
    received: candles.length,
    received_at: nowIso,
  };
}

export async function fetchOptionGreeks(underlying: string, expirydate: string) {
  const expiry = expirydate.trim().toUpperCase();
  if (!/^\d{2}[A-Z]{3}\d{4}$/.test(expiry)) {
    throw new Error("Expiry must use the Angel One DDMMMYYYY format.");
  }
  const name = underlying.trim().toUpperCase();
  if (!/^[A-Z0-9]+$/.test(name)) {
    throw new Error("Underlying name is invalid.");
  }
  const obj = await callSmartApi(
    GREEKS_URL,
    { name, expirydate: expiry },
    buildHeaders(getJwtToken()),
    "POST",
    20000
  );
  const data = obj.data;
  if (!Array.isArray(data)) {
    throw new SmartAPIError("Angel One option Greeks response has an invalid contract list.");
  }
  const contracts: Array<Record<string, unknown>> = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const strike = Number(r.strikePrice ?? r.strikeprice);
    const optionType = String(r.optionType ?? r.optiontype ?? "").toUpperCase();
    if (!Number.isFinite(strike) || !["CE", "PE"].includes(optionType)) continue;
    const numOrNull = (v: unknown) => {
      const n = Number(v);
      return v !== null && v !== undefined && v !== "" && Number.isFinite(n) ? n : null;
    };
    contracts.push({
      underlying: name,
      expiry,
      strike,
      option_type: optionType,
      delta: numOrNull(r.delta),
      gamma: numOrNull(r.gamma),
      theta: numOrNull(r.theta),
      vega: numOrNull(r.vega),
      implied_volatility: numOrNull(r.impliedVolatility ?? r.impliedvolatility),
    });
  }
  if (!contracts.length) {
    throw new SmartAPIError("Angel One returned no valid option-Greeks contracts for this expiry.");
  }
  return {
    source: "ANGEL_ONE_OPTION_GREEKS_API",
    evidence: "BROKER_OBSERVED_GREEKS",
    underlying: name,
    expiry,
    received_at: new Date().toISOString(),
    contracts,
  };
}

function parseMasterDate(expiryStr: unknown): Date | null {
  if (typeof expiryStr !== "string") return null;
  const m = expiryStr.trim().toUpperCase().match(/^(\d{2})([A-Z]{3})(\d{4})$/);
  if (!m) return null;
  const months: Record<string, number> = {
    JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
    JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
  };
  const mon = months[m[2]];
  if (mon === undefined) return null;
  return new Date(Date.UTC(Number(m[3]), mon, Number(m[1])));
}

function isoDateUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function getInstrumentMaster(): Promise<Array<Record<string, unknown>>> {
  if (cachedMasterList && cachedMasterList.length) {
    return cachedMasterList;
  }
  const diskCache = path.join(DATA_DIR, "OpenAPIScripMaster.json");
  try {
    if (fs.existsSync(diskCache)) {
      const stat = fs.statSync(diskCache);
      // Reuse local cache if younger than 12 hours
      if (Date.now() - stat.mtimeMs < 12 * 3600 * 1000) {
        const parsed = JSON.parse(fs.readFileSync(diskCache, "utf-8"));
        if (Array.isArray(parsed) && parsed.length) {
          cachedMasterList = parsed as Array<Record<string, unknown>>;
          return cachedMasterList;
        }
      }
    }
  } catch {
    // fallback to network
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const resp = await fetch(INSTRUMENT_MASTER_URL, {
      headers: { "User-Agent": "BNF-Agent-Research/2.6" },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Instrument master HTTP ${resp.status}`);
    }
    const text = await resp.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed) || !parsed.length) {
      throw new Error("Official instrument master response was empty or invalid.");
    }
    cachedMasterList = parsed as Array<Record<string, unknown>>;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(diskCache, text, "utf-8");
    } catch {
      // ignore disk cache error
    }
    return cachedMasterList;
  } finally {
    clearTimeout(timer);
  }
}

function formatIstQueryDate(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const m: Record<string, string> = {};
  for (const p of parts) m[p.type] = p.value;
  return `${m.year}-${m.month}-${m.day} ${m.hour}:${m.minute}`;
}

async function resolveSpotTokenOnly(underlying: UnderlyingSymbol = "BANKNIFTY"): Promise<{ token: string; instrument: string }> {
  const targetSymbol = underlying === "NIFTY" ? "Nifty 50" : "Nifty Bank";
  const targetInstrument = `${underlying}-SPOT`;
  const existing = Object.entries(store.instrumentMap).find(
    ([, meta]) => meta.asset_class === "SPOT" && meta.underlying === underlying
  );
  if (existing) {
    const [key, meta] = existing;
    const [, token] = key.split(":", 2);
    return { token, instrument: meta.instrument || targetInstrument };
  }
  const master = await getInstrumentMaster();
  const spot = master.find(
    (x) =>
      x.exch_seg === "NSE" &&
      (x.instrumenttype === "AMXIDX" || x.instrumenttype === "") &&
      x.symbol === targetSymbol
  );
  if (!spot) {
    throw new Error(`${underlying} index (NSE '${targetSymbol}') not found in instrument master`);
  }
  const key = `NSE:${spot.token}`;
  store.instrumentMap[key] = {
    instrument: targetInstrument,
    asset_class: "SPOT",
    underlying,
  };
  return { token: String(spot.token), instrument: targetInstrument };
}

async function resolveUnderlyingSuite(
  master: Array<Record<string, unknown>>,
  underlying: UnderlyingSymbol,
  atmInput: number | null,
  strikesEachSide: number,
  nowIstDate: Date
): Promise<{
  spotToken: string;
  nfoTokens: string[];
  entries: Record<string, InstrumentMeta>;
  atm: number;
}> {
  const targetSymbol = underlying === "NIFTY" ? "Nifty 50" : "Nifty Bank";
  const spot = master.find(
    (x) =>
      x.exch_seg === "NSE" &&
      (x.instrumenttype === "AMXIDX" || x.instrumenttype === "") &&
      x.symbol === targetSymbol
  );
  if (!spot) {
    throw new Error(`${underlying} index (NSE '${targetSymbol}') not found in instrument master`);
  }

  let atm = atmInput;
  if (atm === null) {
    try {
      const q = await fetchFullQuotes({ NSE: [String(spot.token)] });
      if (q.records.length && Number.isFinite(q.records[0].last_price) && q.records[0].last_price > 0) {
        atm = q.records[0].last_price;
      }
    } catch {
      // Fallback to historical last close below
    }
    if (atm === null) {
      const now = new Date();
      const from = formatIstQueryDate(new Date(now.getTime() - 7 * 86400 * 1000));
      const to = formatIstQueryDate(now);
      try {
        const hist = await fetchHistoricalCandles("NSE", String(spot.token), "FIVE_MINUTE", from, to);
        if (hist.candles.length) {
          atm = hist.candles[hist.candles.length - 1].close;
        }
      } catch {
        // Fallback below
      }
    }
    if (atm === null) {
      const cachedHist = db.loadHistoryCandles(`${underlying}-SPOT`, "FIVE_MINUTE");
      if (cachedHist?.candles?.length) {
        atm = cachedHist.candles[cachedHist.candles.length - 1].close;
      }
    }
    if (atm === null && underlying === "BANKNIFTY" && store.historyPayload?.candles?.length) {
      atm = store.historyPayload.candles[store.historyPayload.candles.length - 1].close;
    }
    if (atm === null) {
      throw new Error(
        `Could not read ${underlying} LTP via REST quote or historical candle; pass ATM level in Settings.`
      );
    }
  }

  const futs = master.filter((x) => {
    if (x.exch_seg !== "NFO" || x.instrumenttype !== "FUTIDX" || x.name !== underlying) {
      return false;
    }
    const exp = parseMasterDate(x.expiry);
    return exp !== null && exp >= nowIstDate;
  });
  if (!futs.length) throw new Error(`No live ${underlying} futures found in instrument master`);
  futs.sort((a, b) => parseMasterDate(a.expiry)!.getTime() - parseMasterDate(b.expiry)!.getTime());
  const fut = futs[0];
  const nextFut = futs.length > 1 ? futs[1] : null;

  const opts = master.filter((x) => {
    if (x.exch_seg !== "NFO" || x.instrumenttype !== "OPTIDX" || x.name !== underlying) {
      return false;
    }
    const exp = parseMasterDate(x.expiry);
    const strike = Number(x.strike) / 100;
    return exp !== null && exp >= nowIstDate && Number.isFinite(strike) && strike > 0;
  });
  if (!opts.length) throw new Error(`No live ${underlying} options found in instrument master`);
  opts.sort((a, b) => parseMasterDate(a.expiry)!.getTime() - parseMasterDate(b.expiry)!.getTime());
  const optExp = parseMasterDate(opts[0].expiry)!;
  const optExpIso = isoDateUtc(optExp);

  const chain = opts.filter((x) => isoDateUtc(parseMasterDate(x.expiry)!) === optExpIso);
  const strikes = Array.from(new Set(chain.map((x) => Number(x.strike) / 100))).sort((a, b) => a - b);
  let nearestIdx = 0;
  let minDiff = Infinity;
  strikes.forEach((s, i) => {
    const diff = Math.abs(s - atm!);
    if (diff < minDiff) {
      minDiff = diff;
      nearestIdx = i;
    }
  });
  const chosen = new Set(
    strikes.slice(
      Math.max(0, nearestIdx - strikesEachSide),
      nearestIdx + strikesEachSide + 1
    )
  );

  const entries: Record<string, InstrumentMeta> = {};
  const nfoTokens: string[] = [String(fut.token)];

  entries[`NSE:${spot.token}`] = {
    token: String(spot.token),
    exchange: "NSE",
    segment: "INDICES",
    instrument: `${underlying}-SPOT`,
    symbol: String(spot.symbol || underlying),
    trading_symbol: String(spot.symbol || underlying),
    instrument_type: String(spot.instrumenttype || "AMXIDX"),
    asset_class: "SPOT",
    underlying,
    source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
  };
  const futExpIso = isoDateUtc(parseMasterDate(fut.expiry)!);
  entries[`NFO:${fut.token}`] = {
    token: String(fut.token),
    exchange: "NFO",
    segment: "FO",
    instrument: `${underlying}-FUT-${futExpIso.replace(/-/g, "")}`,
    symbol: String(fut.symbol || fut.name || underlying),
    trading_symbol: String(fut.symbol || `${underlying}FUT`),
    instrument_type: String(fut.instrumenttype || "FUTIDX"),
    asset_class: "FUTURES",
    underlying,
    expiry: futExpIso,
    tick_size: normalizeSmartApiTickSize(fut.tick_size, null),
    lot_size: Number(fut.lotsize) || null,
    source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
  };

  if (nextFut) {
    nfoTokens.push(String(nextFut.token));
    const nextExpIso = isoDateUtc(parseMasterDate(nextFut.expiry)!);
    entries[`NFO:${nextFut.token}`] = {
      token: String(nextFut.token),
      exchange: "NFO",
      segment: "FO",
      instrument: `${underlying}-FUT-NEXT-${nextExpIso.replace(/-/g, "")}`,
      symbol: String(nextFut.symbol || nextFut.name || underlying),
      trading_symbol: String(nextFut.symbol || `${underlying}FUT`),
      instrument_type: String(nextFut.instrumenttype || "FUTIDX"),
      asset_class: "FUTURES",
      underlying,
      expiry: nextExpIso,
      tick_size: normalizeSmartApiTickSize(nextFut.tick_size, null),
      lot_size: Number(nextFut.lotsize) || null,
      source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    };
  }

  for (const x of chain) {
    const k = Number(x.strike) / 100;
    if (!chosen.has(k)) continue;
    const sym = String(x.symbol || "");
    const typ = sym.endsWith("CE") ? "CE" : sym.endsWith("PE") ? "PE" : null;
    if (!typ) continue;
    nfoTokens.push(String(x.token));
    entries[`NFO:${x.token}`] = {
      token: String(x.token),
      exchange: "NFO",
      segment: "FO",
      instrument: `${underlying}-${Math.trunc(k)}-${typ}-${optExpIso.replace(/-/g, "")}`,
      symbol: sym || underlying,
      trading_symbol: sym || `${underlying}${Math.trunc(k)}${typ}`,
      instrument_type: String(x.instrumenttype || "OPTIDX"),
      asset_class: "OPTIONS",
      underlying,
      expiry: optExpIso,
      strike: k,
      option_type: typ,
      tick_size: normalizeSmartApiTickSize(x.tick_size, null),
      lot_size: Number(x.lotsize) || null,
      source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    };
  }

  return { spotToken: String(spot.token), nfoTokens, entries, atm: atm! };
}

export function resolveEquityStocksFromMaster(
  master: Array<Record<string, unknown>>
): {
  eqTokens: string[];
  tier2Tokens: string[];
  tier3Tokens: string[];
  eqEntries: Record<string, InstrumentMeta>;
  missingSymbols: string[];
} {
  const eqTokens: string[] = [];
  const tier2Tokens: string[] = [];
  const tier3Tokens: string[] = [];
  const eqEntries: Record<string, InstrumentMeta> = {};
  const missingSymbols: string[] = [];

  const nseEqBySymbol = new Map<string, Record<string, unknown>>();
  for (const row of master) {
    if (row.exch_seg !== "NSE") continue;
    const sym = String(row.symbol || "").toUpperCase();
    const name = String(row.name || "").toUpperCase();
    if (sym.endsWith("-EQ")) {
      nseEqBySymbol.set(sym, row);
      if (name) nseEqBySymbol.set(`${name}-EQ`, row);
    }
  }

  const starterSet = new Set(CONSTITUENT_STOCKS.map((c) => c.symbol.toUpperCase()));
  const universeList = store.nifty500Members.length
    ? store.nifty500Members
    : CONSTITUENT_STOCKS.map((c) => ({ nse_symbol: c.symbol, instrument: c.instrument }));

  for (const member of universeList) {
    const cleanSym = member.nse_symbol.trim().toUpperCase();
    const targetSym = `${cleanSym}-EQ`;
    const match = nseEqBySymbol.get(targetSym);
    if (!match) {
      missingSymbols.push(cleanSym);
      continue;
    }
    const tok = String(match.token);
    if ("exchange_token" in member) {
      (member as { exchange_token: string | null }).exchange_token = tok;
    }
    eqTokens.push(tok);
    if (starterSet.has(cleanSym) || tier2Tokens.length < 30) {
      tier2Tokens.push(tok);
    } else {
      tier3Tokens.push(tok);
    }
    eqEntries[`NSE:${tok}`] = {
      token: tok,
      exchange: "NSE",
      segment: "CM",
      instrument: `${cleanSym}-EQ`,
      symbol: cleanSym,
      trading_symbol: String(match.symbol || targetSym),
      instrument_type: String(match.instrumenttype || "EQ"),
      asset_class: "EQUITY",
      underlying: cleanSym,
      tick_size: normalizeSmartApiTickSize(match.tick_size, 0.05) ?? 0.05,
      lot_size: 1,
      source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    };
  }
  return { eqTokens, tier2Tokens, tier3Tokens, eqEntries, missingSymbols };
}

async function setupInstrumentsFromMaster(
  atmInput: number | null,
  strikesEachSide: number
): Promise<number> {
  const master = await getInstrumentMaster();
  const nowIstDate = new Date(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) + "T00:00:00Z"
  );

  // Tier 1: BANKNIFTY & NIFTY Spot, Futures & ATM Options
  const sideCount = Math.min(8, Math.max(3, strikesEachSide));
  const bnf = await resolveUnderlyingSuite(master, "BANKNIFTY", atmInput, sideCount, nowIstDate);
  await new Promise((r) => setTimeout(r, 250));
  const nifty = await resolveUnderlyingSuite(master, "NIFTY", null, sideCount, nowIstDate);
  // Tier 2 & Tier 3: NIFTY 500 NSE Equities + MCX Commodities
  const eqRes = resolveEquityStocksFromMaster(master);
  const mcxRes = resolveMcxContractsFromMaster(master, store.mcxContracts);
  if (mcxRes.contracts.length) {
    store.mcxContracts = mcxRes.contracts;
    db.saveMcxContracts(mcxRes.contracts);
  }

  const imap: Record<string, InstrumentMeta> = {
    ...bnf.entries,
    ...nifty.entries,
    ...eqRes.eqEntries,
    ...mcxRes.mcxEntries,
  };
  const nseTokens: string[] = [bnf.spotToken, nifty.spotToken];
  const vix = master.find(
    (x) =>
      x.exch_seg === "NSE" &&
      (x.instrumenttype === "AMXIDX" || x.instrumenttype === "") &&
      String(x.symbol || "").toUpperCase().includes("INDIA VIX")
  );
  if (vix) {
    nseTokens.push(String(vix.token));
    imap[`NSE:${vix.token}`] = {
      token: String(vix.token),
      instrument: "INDIA-VIX",
      exchange: "NSE",
      segment: "INDICES",
      symbol: String(vix.symbol || "INDIA VIX"),
      trading_symbol: String(vix.symbol || "INDIA VIX"),
      instrument_type: String(vix.instrumenttype || "AMXIDX"),
      asset_class: "SPOT",
      underlying: "INDIAVIX",
      source_provenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    };
  }

  const nfoTokens = [...bnf.nfoTokens, ...nifty.nfoTokens];
  // SmartAPI WebSocket single-session token quota guard (keep <= 950 total WS tokens cleanly)
  const coreUsed = nseTokens.length + nfoTokens.length + mcxRes.mcxTokens.length;
  const maxEqWsBudget = Math.max(0, 950 - coreUsed);
  const subscribedEqTokens = eqRes.eqTokens.slice(0, maxEqWsBudget);
  const queuedBackfillCount = Math.max(0, eqRes.eqTokens.length - subscribedEqTokens.length);

  // Batch NIFTY 500 Quote Mode 2 subscriptions in chunks of 150 tokens cleanly
  const eqBatches: TokenGroup[] = [];
  for (let i = 0; i < subscribedEqTokens.length; i += 150) {
    eqBatches.push({
      exchangeType: 1,
      tokens: subscribedEqTokens.slice(i, i + 150),
      mode: 2,
    });
  }

  const tokens: TokenGroup[] = [
    { exchangeType: 1, tokens: nseTokens, mode: 1 },
    { exchangeType: 2, tokens: nfoTokens, mode: 3 },
    ...(mcxRes.mcxTokens.length ? [{ exchangeType: 5, tokens: mcxRes.mcxTokens, mode: 3 }] : []),
    ...eqBatches,
  ];

  subscriptionModeByKey.clear();
  for (const grp of tokens) {
    const ex = EXCH_NAME[grp.exchangeType] || "";
    const m = grp.mode || 3;
    for (const tok of grp.tokens) {
      subscriptionModeByKey.set(`${ex}:${tok}`, m);
    }
  }

  const regResult = store.registerInstrumentMaster(imap, {
    sourceProvenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    sourceRef: "OpenAPIScripMaster.json",
    requireToken: true,
    referenceDateIso: nowIstDate.toISOString(),
  });
  store.tokensList = tokens;
  const totalSubscribed = nseTokens.length + nfoTokens.length + mcxRes.mcxTokens.length + subscribedEqTokens.length;
  store.updateSubscriptionCoverage({
    generated_at: new Date().toISOString(),
    broker_session_active: Boolean(store.session?.jwt),
    ws_connected: store.streamStatus.state === "CONNECTED",
    tier1_core_subscribed: nseTokens.length + nfoTokens.length,
    tier2_priority_subscribed: Math.min(subscribedEqTokens.length, eqRes.tier2Tokens.length) + mcxRes.mcxTokens.length,
    tier3_universe_subscribed: Math.max(0, subscribedEqTokens.length - eqRes.tier2Tokens.length),
    total_subscribed_tokens: totalSubscribed,
    unresolved_tokens_count: eqRes.missingSymbols.length,
    missing_symbols_sample: eqRes.missingSymbols.slice(0, 25),
    backfill_queue_depth: queuedBackfillCount,
    backfill_completed_count: store.subscriptionCoverage.backfill_completed_count,
    backfill_failed_count: store.subscriptionCoverage.backfill_failed_count,
    rate_limit_throttle_events: store.subscriptionCoverage.rate_limit_throttle_events,
    depth_entitlement_claimed: false, // NSE Equity NIFTY 500 uses Quote Mode 2 (depth not claimed)
    note: `Tiered subscriptions (${regResult.masterVersion}, accepted=${regResult.acceptedCount}, rejected=${regResult.rejectedCount}): Tier1=${nseTokens.length + nfoTokens.length}, MCX=${mcxRes.mcxTokens.length}, NIFTY500_WS=${subscribedEqTokens.length}/${eqRes.eqTokens.length} (missing tokens=${eqRes.missingSymbols.length}, backfill queued=${queuedBackfillCount})`,
  });
  try {
    fs.mkdirSync(path.join(ROOT, "config"), { recursive: true });
    fs.writeFileSync(path.join(ROOT, "config/smartapi_tokens.json"), JSON.stringify(tokens, null, 2));
    fs.writeFileSync(path.join(ROOT, "config/smartapi_instruments.json"), JSON.stringify(store.instrumentMap, null, 2));
  } catch {
    // ignore disk cache error
  }
  return totalSubscribed;
}

export function decodePacket(buf: Buffer) {
  if (buf.length < 51) throw new Error(`packet too short: ${buf.length}`);
  const mode = buf[0];
  if (mode !== 1 && mode !== 2 && mode !== 3) {
    throw new Error(`unsupported subscription mode: ${mode}`);
  }
  const tokenRaw = buf.subarray(2, 27);
  const nullIdx = tokenRaw.indexOf(0);
  const symbolToken = tokenRaw.subarray(0, nullIdx === -1 ? tokenRaw.length : nullIdx).toString("ascii");
  const rawSeq = Number(buf.readBigInt64LE(27));
  const exchangeTimestampMs = Number(buf.readBigInt64LE(35));
  const lastPrice = Number(buf.readBigInt64LE(43)) / 100.0;

  const out: Record<string, unknown> = {
    subscription_mode: mode,
    exchange_type: buf[1],
    symbol_token: symbolToken,
    ...(Number.isFinite(rawSeq) && rawSeq > 0 ? { sequence_number: rawSeq } : {}),
    exchange_timestamp_ms: exchangeTimestampMs,
    last_price: lastPrice,
  };
  if (mode === 1) return out;
  if (buf.length < 123) throw new Error("QUOTE packet too short");
  out.last_traded_quantity = Number(buf.readBigInt64LE(51));
  out.volume_trade_for_day = Number(buf.readBigInt64LE(67));
  if (mode === 2) return out;
  if (buf.length < 379) throw new Error("SNAP_QUOTE packet too short");
  out.open_interest = Number(buf.readBigInt64LE(131));
  const buys: DepthLevel[] = [];
  const sells: DepthLevel[] = [];
  for (let i = 0; i < 10; i++) {
    const off = 147 + i * 20;
    const qty = Number(buf.readBigInt64LE(off + 2));
    const price = Number(buf.readBigInt64LE(off + 10)) / 100.0;
    const orders = buf.readInt16LE(off + 18);
    const level: DepthLevel = { price, quantity: qty, orders };
    if (i < 5) buys.push(level);
    else sells.push(level);
  }
  out.best_five_buy = buys;
  out.best_five_sell = sells;
  return out;
}

export function captureRawPacket(
  data: Buffer | string,
  connectionGeneration: string,
  receiveTimeIso: string,
  decodeStatus: "DECODED" | "DECODE_FAILED" | "CONTROL_FRAME" = "DECODED",
  decodeError: string | null = null
): RawPacketCaptureRecord {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf-8");
  const rec: RawPacketCaptureRecord = {
    capture_id: `PKT_${crypto.createHash("sha1").update(`${connectionGeneration}|${receiveTimeIso}|${buf.length}|${buf.subarray(0, 32).toString("hex")}`).digest("hex").slice(0, 14)}`,
    connection_generation: connectionGeneration,
    receive_time: receiveTimeIso,
    is_binary: Buffer.isBuffer(data),
    byte_length: buf.length,
    raw_hex_preview: buf.subarray(0, 64).toString("hex"),
    decode_status: decodeStatus,
    decode_error: decodeError,
  };
  store.recordRawPacketCapture(rec);
  return rec;
}

export function buildMarketObservation(point: RawRow, opts?: { timeframe?: string | null; qualityStatus?: string }): MarketObservation {
  return {
    observationId: point.event_id || `${point.instrument}:${point.timestamp}`,
    instrumentId: point.instrument,
    source: point.source || "ANGEL_ONE_SMARTAPI",
    sourceMode: point.source_mode || "WEBSOCKET_LIVE",
    eventTime: point.exchange_time ?? point.timestamp ?? null,
    receiveTime: point.receive_time || point.timestamp,
    processTime: point.process_time || new Date().toISOString(),
    persistTime: point.persist_time ?? null,
    sequence: typeof point.sequence === "number" ? point.sequence : point.sequence != null && Number.isFinite(Number(point.sequence)) ? Number(point.sequence) : null,
    connectionGeneration: point.connection_generation ?? null,
    timeframe: opts?.timeframe ?? point.method ?? null,
    open: point.open ?? null,
    high: point.high ?? null,
    low: point.low ?? null,
    close: point.close ?? null,
    volume: point.volume ?? null,
    qualityStatus: opts?.qualityStatus || String(point.quality || "HEALTHY"),
    provenance: point.raw_ref || `${point.source_mode || "STREAM"}:${point.instrument}`,
    rejectionReason: point.rejection_reason ?? null,
  };
}

export function validateExchangeTimestampIntegrity(
  rawExMs: number,
  nowEpochMs: number,
  maxSkewMs: number
): { valid: boolean; normalizedExMs: number | null; reason: string | null } {
  if (!Number.isFinite(rawExMs) || rawExMs <= 0) {
    return { valid: false, normalizedExMs: null, reason: "INVALID_OR_ZERO_EXCHANGE_TIMESTAMP" };
  }
  if (Math.abs(nowEpochMs - rawExMs) <= maxSkewMs) {
    return { valid: true, normalizedExMs: rawExMs, reason: null };
  }
  // Adjust for IST offset when broker encodes exchange time as IST epoch without UTC shift
  const istShifted = rawExMs - 19_800_000;
  if (Math.abs(nowEpochMs - istShifted) <= maxSkewMs) {
    return { valid: true, normalizedExMs: istShifted, reason: null };
  }
  return {
    valid: false,
    normalizedExMs: null,
    reason: `EXCHANGE_TIMESTAMP_SKEW_EXCEEDED:${Math.round(Math.abs(nowEpochMs - rawExMs) / 1000)}s`,
  };
}

export function recordQuoteSample(
  meta: InstrumentMeta,
  source: string,
  intervalLabel: string,
  point: RawRow,
  bids: DepthLevel[],
  asks: DepthLevel[],
  cumulativeDayVolume: number | null = null,
  opts?: { database?: ResearchDatabase; connectionGeneration?: string; bypassRawThrottle?: boolean }
): {
  accepted: boolean;
  reason: string | null;
  gap_detected: number;
  persisted: boolean;
  persist_error: string | null;
  observation?: MarketObservation;
} {
  const targetDb = opts?.database || db;
  const connGen = opts?.connectionGeneration || point.connection_generation || wsLifecycleMachine.getConnectionGeneration();
  const sourceMode =
    point.source_mode || (source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? "WEBSOCKET_LIVE" : "REST_SNAPSHOT");
  const processIso = new Date().toISOString();
  const enrichedPoint: RawRow = {
    ...point,
    source: point.source || source,
    source_mode: sourceMode,
    connection_generation: connGen,
    process_time: processIso,
  };

  const exMs = Date.parse(enrichedPoint.exchange_time || enrichedPoint.timestamp);
  const rawSeq = enrichedPoint.exchange_sequence ?? enrichedPoint.sequence ?? null;
  const parsedSeq = typeof rawSeq === "number" ? rawSeq : rawSeq != null && rawSeq !== "" ? Number(rawSeq) : null;
  const seq: number | null = parsedSeq != null && Number.isFinite(parsedSeq) ? parsedSeq : null;
  const prevQuote = store.lastAcceptedQuoteStateByInstrument.get(meta.instrument);

  if (!Number.isFinite(exMs)) {
    const nowRej = new Date().toISOString();
    store.tickTelemetry.rejected_ticks += 1;
    store.tickTelemetry.dropped_records += 1;
    store.recordTickRejection({
      rejection_id: `REJ_${meta.instrument}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowRej,
      received_at: nowRej,
      exchange: meta.exchange || "UNKNOWN",
      symbol_token: String(enrichedPoint.raw_ref || "").split(":").pop() || "",
      token: null,
      instrument: meta.instrument,
      reason: "UNPARSEABLE_TICK_TIMESTAMP",
      classification: "INVALID",
      exchange_timestamp_raw: null,
      raw_price: enrichedPoint.close,
      raw_exchange_ts: null,
      quality_state: "INVALID",
      local_sequence: Number(enrichedPoint.local_sequence ?? enrichedPoint.sequence ?? 0),
    });
    return { accepted: false, reason: "UNPARSEABLE_TICK_TIMESTAMP", gap_detected: 0, persisted: false, persist_error: null };
  }

  let gapDetected = 0;
  if (prevQuote) {
    if (exMs < prevQuote.epochMs) {
      const nowRej = new Date().toISOString();
      store.tickTelemetry.out_of_order_ticks += 1;
      store.tickTelemetry.rejected_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      store.recordTickRejection({
        rejection_id: `REJ_${meta.instrument}_${exMs}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowRej,
        received_at: nowRej,
        exchange: meta.exchange || "UNKNOWN",
        symbol_token: String(enrichedPoint.raw_ref || "").split(":").pop() || "",
        token: null,
        instrument: meta.instrument,
        reason: `OUT_OF_ORDER_PACKET_REGRESSION:${exMs}<${prevQuote.epochMs}`,
        classification: "OUT_OF_ORDER",
        exchange_timestamp_raw: exMs,
        raw_price: enrichedPoint.close,
        raw_exchange_ts: exMs,
        quality_state: "OUT_OF_ORDER",
        local_sequence: Number(enrichedPoint.local_sequence ?? enrichedPoint.sequence ?? 0),
      });
      return {
        accepted: false,
        reason: "OUT_OF_ORDER_PACKET_REGRESSION",
        gap_detected: 0,
        persisted: false,
        persist_error: null,
      };
    }
    const sameExchangeTimeAndPrice = exMs === prevQuote.epochMs && enrichedPoint.close === prevQuote.price;
    const dupWithSeq = seq != null && prevQuote.seq != null && seq <= prevQuote.seq && sameExchangeTimeAndPrice;
    const dupWithoutSeq =
      seq == null &&
      prevQuote.seq == null &&
      sameExchangeTimeAndPrice &&
      (cumulativeDayVolume ?? enrichedPoint.volume ?? null) === (prevQuote.volume ?? null) &&
      (enrichedPoint.oi ?? null) === (prevQuote.oi ?? null);
    if (dupWithSeq || dupWithoutSeq) {
      store.tickTelemetry.duplicate_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      return { accepted: false, reason: "DUPLICATE_TICK", gap_detected: 0, persisted: false, persist_error: null };
    }
    if (
      seq != null &&
      prevQuote.seq != null &&
      seq > prevQuote.seq + 1 &&
      enrichedPoint.exchange_sequence != null
    ) {
      gapDetected = seq - prevQuote.seq - 1;
      store.recordIngestionGap({
        gap_id: `GAP_${meta.instrument}_${prevQuote.seq}_${seq}`,
        instrument: meta.instrument,
        exchange: meta.exchange || "UNKNOWN",
        connection_generation: connGen,
        prev_sequence: prevQuote.seq,
        current_sequence: seq,
        missing_count: gapDetected,
        detected_at: processIso,
        recovered: false,
        backfill_source: null,
        verified_complete: false,
      });
    }
  }

  store.lastAcceptedQuoteStateByInstrument.set(meta.instrument, {
    epochMs: exMs,
    seq,
    price: enrichedPoint.close,
    volume: cumulativeDayVolume ?? enrichedPoint.volume ?? null,
    oi: enrichedPoint.oi ?? null,
  });
  store.tickTelemetry.valid_ticks += 1;
  store.tickTelemetry.last_valid_tick_time = enrichedPoint.exchange_time || enrichedPoint.timestamp;
  store.tickTelemetry.accepted_ticks += 1;
  store.tickTelemetry.last_accepted_at = enrichedPoint.receive_time || processIso;
  store.noteEngineExecution("E01", true, {
    instrument_id: meta.instrument,
    asset_class: meta.asset_class,
    timeframe: intervalLabel,
    dependency_status: source,
  });

  const policy = store.getStoragePolicy();
  const sourceTag = source === "ANGEL_ONE_SMARTAPI_WEBSOCKET" ? "ws" : "rest";
  let series = store.liveSeries.find((s) => s.instrument === meta.instrument && s.source === source);
  if (!series) {
    series = {
      id: `live:${sourceTag}:${meta.asset_class}:${meta.instrument}`,
      asset_class: meta.asset_class,
      instrument: meta.instrument,
      source,
      evidence: "BROKER_OBSERVED",
      interval: intervalLabel,
      points: [],
    };
    store.liveSeries.push(series);
  }
  series.points.push(enrichedPoint);
  const maxKeep = meta.asset_class === "OPTIONS" ? 240 : policy.live_series_max_points;
  if (series.points.length > maxKeep) {
    series.points.splice(0, series.points.length - maxKeep);
  }

  const existingIdx = store.liveLatest.findIndex((x) => x.instrument === meta.instrument);
  const latestEntry = {
    asset_class: meta.asset_class,
    exchange: meta.exchange || (meta.asset_class === "COMMODITY" ? "MCX" : meta.asset_class === "EQUITY" || meta.asset_class === "SPOT" ? "NSE" : "NFO"),
    instrument: meta.instrument,
    source,
    source_mode: sourceMode,
    connection_generation: connGen,
    interval: intervalLabel,
    timestamp: enrichedPoint.timestamp,
    exchange_time: enrichedPoint.exchange_time || enrichedPoint.timestamp,
    receive_time: enrichedPoint.receive_time || enrichedPoint.timestamp,
    last_price: enrichedPoint.close,
    volume: cumulativeDayVolume ?? enrichedPoint.volume ?? null,
    oi: enrichedPoint.oi ?? null,
    bid: enrichedPoint.bid ?? null,
    ask: enrichedPoint.ask ?? null,
    bid_size: enrichedPoint.bid_size ?? null,
    ask_size: enrichedPoint.ask_size ?? null,
  };
  if (existingIdx >= 0) {
    store.liveLatest[existingIdx] = latestEntry;
  } else {
    store.liveLatest.push(latestEntry);
  }

  let persisted = false;
  let persistError: string | null = null;
  const nowMs = Date.now();
  const rawThrottleMs =
    meta.asset_class === "SPOT" || meta.asset_class === "FUTURES"
      ? policy.spot_fut_raw_tick_ms
      : meta.asset_class === "COMMODITY"
      ? policy.commodity_raw_tick_ms
      : meta.asset_class === "OPTIONS"
      ? policy.options_raw_tick_ms
      : policy.equity_raw_tick_ms;
  const prevRawMs = lastTickRawSaveMs.get(meta.instrument) || 0;
  if (opts?.bypassRawThrottle || nowMs - prevRawMs >= rawThrottleMs) {
    lastTickRawSaveMs.set(meta.instrument, nowMs);
    store.rawEvents.push(enrichedPoint);
    if (store.rawEvents.length > policy.raw_events_memory_cap) store.rawEvents.shift();
    store.tickTelemetry.persistence_attempted += 1;
    const writeRes = targetDb.insertRawEvents([enrichedPoint]);
    if (writeRes.failed > 0) {
      store.tickTelemetry.failed_writes += writeRes.failed;
      persistError = writeRes.error || "DB_WRITE_FAILED";
    } else if (writeRes.persisted > 0) {
      persisted = true;
      enrichedPoint.persist_time = writeRes.persist_time || new Date().toISOString();
      store.tickTelemetry.sampled_records += writeRes.persisted;
      store.tickTelemetry.persisted_raw_ticks += writeRes.persisted;
      store.tickTelemetry.persisted_ticks += writeRes.persisted;
      store.tickTelemetry.last_persisted_tick_time = enrichedPoint.persist_time;
    }
    if (persisted && policy.persist_every_raw_tick_audit) {
      targetDb.recordRawTickAudit({
        tick_id: enrichedPoint.event_id || `${meta.instrument}:${exMs}`,
        exchange: meta.exchange || "UNKNOWN",
        token: String(enrichedPoint.raw_ref || "").split(":").pop() || "",
        instrument: meta.instrument,
        method: enrichedPoint.method || source,
        quality: String(enrichedPoint.quality || "HEALTHY"),
        event_time: enrichedPoint.exchange_time || enrichedPoint.timestamp,
        receive_time: enrichedPoint.receive_time || enrichedPoint.timestamp,
        exchange_sequence: enrichedPoint.exchange_sequence ?? null,
        local_sequence: Number(enrichedPoint.local_sequence ?? enrichedPoint.sequence ?? 0),
        price: enrichedPoint.close,
        volume: enrichedPoint.volume ?? null,
        oi: enrichedPoint.oi ?? null,
      });
    }
  } else {
    store.tickTelemetry.dropped_records += 1;
  }

  if (meta.asset_class !== "SPOT" && bids.length && asks.length) {
    const snap: DepthSnapshot = {
      timestamp: enrichedPoint.timestamp,
      receive_time: enrichedPoint.receive_time,
      instrument: meta.instrument,
      asset_class: meta.asset_class,
      bids,
      asks,
    };
    let depthItem = store.liveDepth.find((d) => d.instrument === meta.instrument);
    if (!depthItem) {
      depthItem = { instrument: meta.instrument, snapshots: [] };
      store.liveDepth.push(depthItem);
    }
    depthItem.snapshots.push(snap);
    if (depthItem.snapshots.length > 180) depthItem.snapshots.shift();

    const prevDepthMs = lastDepthSaveMs.get(meta.instrument) || 0;
    if (meta.asset_class === "FUTURES" || meta.asset_class === "COMMODITY" || nowMs - prevDepthMs >= policy.depth_save_ms) {
      lastDepthSaveMs.set(meta.instrument, nowMs);
      store.depthEvents.push(snap);
      if (store.depthEvents.length > 1000) store.depthEvents.shift();
      targetDb.insertDepthEvents([snap]);
    }
  }
  return {
    accepted: true,
    reason: null,
    gap_detected: gapDetected,
    persisted,
    persist_error: persistError,
    observation: buildMarketObservation(enrichedPoint, { timeframe: intervalLabel }),
  };
}

export function tagBackfillBars(
  bars: RawRow[],
  backfillSource = "ANGEL_ONE_SMARTAPI_HISTORICAL_BACKFILL"
): RawRow[] {
  const processIso = new Date().toISOString();
  return bars.map((b) => ({
    ...b,
    source: backfillSource,
    source_mode: "HISTORICAL_BACKFILL",
    provenance: backfillSource,
    process_time: processIso,
  }));
}

export function verifyRecoveredBackfillCompleteness(params: {
  instrument: string;
  interval: string;
  bars: RawRow[];
  expectedStepMs: number;
  fromMs: number;
  toMs: number;
  source?: string;
  database?: ResearchDatabase;
}): BackfillCompletenessResult {
  const source = params.source || "ANGEL_ONE_SMARTAPI_HISTORICAL_BACKFILL";
  const tagged = tagBackfillBars(params.bars, source);
  const targetDb = params.database || db;
  const stepMs = Math.max(60_000, params.expectedStepMs);
  const barEpochs = new Set<number>();
  for (const b of tagged) {
    const ms = Date.parse(b.timestamp);
    if (Number.isFinite(ms)) {
      const bucket = Math.floor(ms / stepMs) * stepMs;
      barEpochs.add(bucket);
    }
  }
  const missingTimestamps: string[] = [];
  let expectedIntervals = 0;
  let presentIntervals = 0;
  const startBucket = Math.ceil(params.fromMs / stepMs) * stepMs;
  const endBucket = Math.floor(params.toMs / stepMs) * stepMs;
  for (let t = startBucket; t <= endBucket; t += stepMs) {
    expectedIntervals += 1;
    if (barEpochs.has(t)) {
      presentIntervals += 1;
    } else {
      missingTimestamps.push(new Date(t).toISOString());
    }
  }
  const complete = expectedIntervals > 0 && missingTimestamps.length === 0;
  if (tagged.length) {
    targetDb.saveHistoryCandles(params.instrument, params.interval, source, new Date().toISOString(), tagged);
  }
  const recoveredGaps = complete ? store.markIngestionGapsRecovered(params.instrument, source) : 0;
  return {
    instrument: params.instrument,
    interval: params.interval,
    source,
    source_mode: "HISTORICAL_BACKFILL",
    expected_intervals: expectedIntervals,
    present_intervals: presentIntervals,
    missing_timestamps: missingTimestamps,
    complete,
    recovered_gaps: recoveredGaps,
    checked_at: new Date().toISOString(),
  };
}

async function pollRestQuoteSnapshot(): Promise<number> {
  if (!store.tokensList.length) return 0;
  const pairs: Array<{ ex: string; tok: string }> = [];
  for (const g of store.tokensList) {
    const ex = EXCH_NAME[g.exchangeType];
    if (!ex) continue;
    for (const tok of g.tokens) {
      pairs.push({ ex, tok });
    }
  }
  let totalReceived = 0;
  for (let i = 0; i < pairs.length; i += 48) {
    const slice = pairs.slice(i, i + 48);
    const flat: Record<string, string[]> = {};
    for (const item of slice) {
      flat[item.ex] = [...(flat[item.ex] || []), item.tok];
    }
    if (i > 0) await new Promise((r) => setTimeout(r, 320));
    let q: Awaited<ReturnType<typeof fetchFullQuotes>>;
    try {
      q = await fetchFullQuotes(flat);
    } catch (err) {
      recordSmartApiError("pollRestQuoteSnapshot", err, "REST");
      continue;
    }
    totalReceived += q.received;
    for (const rec of q.records) {
      const key = `${rec.exchange}:${rec.symbol_token}`;
      const meta = store.instrumentMap[key];
      if (!meta || !Number.isFinite(rec.last_price) || rec.last_price <= 0) continue;
      const isSpot = meta.asset_class === "SPOT";
      let deltaVol: number | null = null;
      if (!isSpot && typeof rec.volume === "number" && Number.isFinite(rec.volume)) {
        const prev = prevCumVolByInstrument.get(meta.instrument);
        deltaVol = prev !== undefined ? Math.max(0, rec.volume - prev) : 0;
        prevCumVolByInstrument.set(meta.instrument, rec.volume);
      }
      feedSequenceCounter += 1;
      const point: RawRow = {
        event_id: `rest:${rec.exchange}:${rec.symbol_token}:${rec.received_at}`,
        timestamp: rec.received_at,
        receive_time: rec.received_at,
        raw_ref: `smartapi:rest:${rec.exchange}:${rec.symbol_token}`,
        sequence: feedSequenceCounter,
        timezone: "Asia/Kolkata",
        method: "REST_FULL_QUOTE",
        source_mode: "REST_SNAPSHOT",
        quality: "HEALTHY",
        schema_version: "1.0.0",
        exchange: rec.exchange,
        token: rec.symbol_token,
        instrument: meta.instrument,
        asset_class: meta.asset_class,
        underlying: meta.underlying,
        expiry: meta.expiry ?? null,
        strike: meta.strike ?? null,
        option_type: meta.option_type ?? null,
        open: rec.last_price,
        high: rec.last_price,
        low: rec.last_price,
        close: rec.last_price,
        volume: isSpot ? null : deltaVol,
        oi: isSpot ? null : rec.oi,
        bid: isSpot ? null : rec.bid,
        ask: isSpot ? null : rec.ask,
        bid_size: isSpot ? null : rec.bid_size,
        ask_size: isSpot ? null : rec.ask_size,
      };
      recordQuoteSample(
        meta,
        "ANGEL_ONE_SMARTAPI_FULL",
        "REST snapshot quote",
        point,
        isSpot ? [] : rec.bids,
        isSpot ? [] : rec.asks,
        isSpot ? null : rec.volume
      );
    }
  }
  if (totalReceived === 0) {
    restLifecycleMachine.markNoValidQuote("pollRestQuoteSnapshot", "REST poll completed with 0 valid quote records");
  }
  wsLifecycleMachine.onRestSnapshot(`REST FULL quote snapshot fetched (${totalReceived} instruments); WS live unchanged`);
  syncStreamStatusLifecycle();
  return totalReceived;
}

export async function sendTelegramAlert(
  message: string,
  signalId = "MANUAL",
  opts?: {
    alert_category?: AlertCategory;
    validation?: TelegramValidationInput;
    timeout_ms?: number;
    max_attempts?: number;
    retry_base_delay_ms?: number;
    max_retry_wait_ms?: number;
  }
): Promise<{ status: string; attempts?: number; error?: string; blocked_reasons?: string[] }> {
  const nowIso = new Date().toISOString();
  const alertId = `${signalId}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
  const alertCategory: AlertCategory = opts?.alert_category || "RESEARCH_EVENT";
  const timeoutMs = Math.max(25, opts?.timeout_ms ?? 10_000);
  const maxAttempts = Math.min(5, Math.max(1, opts?.max_attempts ?? 3));
  const retryBaseDelayMs = Math.max(10, opts?.retry_base_delay_ms ?? 400);
  const maxRetryWaitMs = Math.max(20, opts?.max_retry_wait_ms ?? 10_000);

  if (opts?.validation) {
    const valRes = validateTelegramAlertPayload({
      ...opts.validation,
      alert_category: alertCategory,
      message,
    });
    if (!valRes.valid) {
      const reasonText = valRes.blocked_reasons.join(" | ");
      db.recordAlertAttempt({
        alert_id: alertId,
        signal_id: signalId,
        channel: "TELEGRAM",
        alert_category: alertCategory,
        state: "BLOCKED_VALIDATOR",
        created_at: nowIso,
        detail: `Pre-send validator blocked: ${reasonText}`,
      });
      store.recordTelegramRegressionCase({
        case_id: `TG_${signalId}_${Date.now()}`,
        instrument: opts.validation.instrument || "UNKNOWN",
        expected_status: "VALIDATED_OR_BLOCKED",
        actual_status: "BLOCKED_VALIDATOR",
        passed: true,
        detail: reasonText,
      });
      store.recordLifecycleTransition(
        "ALERT",
        signalId,
        "PENDING",
        "BLOCKED_VALIDATOR",
        reasonText,
        nowIso
      );
      return {
        status: "BLOCKED_VALIDATOR",
        error: reasonText,
        blocked_reasons: valRes.blocked_reasons,
      };
    }
    store.recordTelegramRegressionCase({
      case_id: `TG_${signalId}_${Date.now()}`,
      instrument: opts.validation.instrument || "UNKNOWN",
      expected_status: "VALID",
      actual_status: "VALID",
      passed: true,
      detail: `${alertCategory} passed pre-send consistency validator`,
    });
  }

  if (store.alertsPaused) {
    db.recordAlertAttempt({
      alert_id: alertId,
      signal_id: signalId,
      channel: "TELEGRAM",
      alert_category: alertCategory,
      state: "SUPPRESSED_DUPLICATE",
      created_at: nowIso,
      detail: "Suppressed because alerts are paused by operator",
    });
    return { status: "PAUSED", error: "Alerts are currently paused by operator." };
  }
  if (signalId !== "MANUAL" && db.isAlertDuplicate(signalId)) {
    db.recordAlertAttempt({
      alert_id: alertId,
      signal_id: signalId,
      channel: "TELEGRAM",
      alert_category: alertCategory,
      state: "SUPPRESSED_DUPLICATE",
      created_at: nowIso,
      detail: `Deduplicated alert for signal ${signalId}`,
    });
    store.sentSignalIds.add(signalId);
    return { status: "SUPPRESSED_DUPLICATE" };
  }
  const token = store.getCred("BNF_TELEGRAM_BOT_TOKEN");
  const chatId = store.getCred("BNF_TELEGRAM_CHAT_ID");
  if (!token || !chatId) return { status: "NOT_CONFIGURED" };

  const reservation = db.reserveAlertDispatch(
    signalId,
    "TELEGRAM",
    alertId,
    nowIso,
    `Dispatching alert (${signalId})`,
    alertCategory
  );
  if (!reservation.reserved) {
    db.recordAlertAttempt({
      alert_id: alertId,
      signal_id: signalId,
      channel: "TELEGRAM",
      alert_category: alertCategory,
      state: "SUPPRESSED_DUPLICATE",
      created_at: nowIso,
      detail: `Deduplicated concurrent/persisted alert (${reservation.existing_state || "SENT"}) for ${signalId}`,
    });
    if (signalId !== "MANUAL") store.sentSignalIds.add(signalId);
    return { status: "SUPPRESSED_DUPLICATE" };
  }

  const attemptDispatch = async (): Promise<{ ok: boolean; statusCode?: number; retryAfterMs?: number; detail: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ chat_id: chatId, text: message }),
        signal: controller.signal,
      });
      let obj: Record<string, unknown> = {};
      try {
        obj = (await resp.json()) as Record<string, unknown>;
      } catch {
        obj = {};
      }
      const params = (obj.parameters && typeof obj.parameters === "object" ? obj.parameters : {}) as Record<string, unknown>;
      const retryAfterSec = Number(params.retry_after ?? resp.headers.get("retry-after") ?? 0);
      const retryAfterMs =
        resp.status === 429 && Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(maxRetryWaitMs, Math.max(20, Math.round(retryAfterSec * 1000)))
          : undefined;
      return {
        ok: resp.ok && obj?.ok === true,
        statusCode: resp.status,
        retryAfterMs,
        detail:
          obj?.ok === true
            ? "Delivered to Telegram"
            : String(obj?.description || `HTTP ${resp.status}${retryAfterMs ? ` (retry_after ${retryAfterSec}s)` : ""}`),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      return {
        ok: false,
        detail: isAbort ? `Telegram request timed out after ${timeoutMs}ms` : err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastDetail = "Telegram delivery failed";
  let prevState: "PENDING" | "RETRYING" = "PENDING";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await attemptDispatch();
    lastDetail = res.detail;
    if (res.ok) {
      db.finalizeAlertReservation(signalId, "TELEGRAM", "SENT", alertId, new Date().toISOString(), res.detail, alertCategory);
      store.recordLifecycleTransition("ALERT", signalId, prevState, "SENT", "Telegram alert delivered", new Date().toISOString());
      if (signalId !== "MANUAL") store.sentSignalIds.add(signalId);
      return { status: "SENT", attempts: attempt };
    }

    if (attempt < maxAttempts) {
      const backoffMs = Math.min(maxRetryWaitMs, res.retryAfterMs ?? retryBaseDelayMs * attempt);
      const retryNote = `Attempt ${attempt}/${maxAttempts} failed (${res.detail}); retrying in ${backoffMs}ms`;
      db.finalizeAlertReservation(signalId, "TELEGRAM", "RETRYING", alertId, new Date().toISOString(), retryNote, alertCategory);
      store.recordLifecycleTransition("ALERT", signalId, prevState, "RETRYING", retryNote, new Date().toISOString());
      prevState = "RETRYING";
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  db.finalizeAlertReservation(signalId, "TELEGRAM", "FAILED", alertId, new Date().toISOString(), lastDetail, alertCategory);
  store.recordLifecycleTransition("ALERT", signalId, prevState, "FAILED", lastDetail, new Date().toISOString());
  if (signalId !== "MANUAL") store.sentSignalIds.delete(signalId);
  recordSmartApiError("sendTelegramAlert", lastDetail, "BG");
  return { status: "FAILED", attempts: maxAttempts, error: lastDetail };
}

async function runLiveAnalysisCycle() {
  if (liveAnalysisInFlight) return;
  liveAnalysisInFlight = true;
  try {
  const allLivePoints = store.liveSeries.flatMap((s) => s.points);
  if (!allLivePoints.length) return;
  const nowMs = Date.now();
  const cfg = loadConfig();
  const { holidays } = loadHolidays();
  const mState = marketState(new Date(nowMs), holidays);
  const liveTickKey = `${allLivePoints.length}:${String(store.streamStatus.last_tick || "")}:${String(store.streamStatus.received || 0)}`;
  const hasNewLiveTicks = liveTickKey !== lastAnalysisTickKey;
  if (hasNewLiveTicks) {
    lastAnalysisTickKey = liveTickKey;
    store.ingestCandlesToPipeline(allLivePoints, false);
  } else if (mState !== "OPEN" && nowMs - lastIdleCycleMs < 30_000) {
    return;
  }
  lastIdleCycleMs = nowMs;

  if (nowMs - lastLiveCandleFlushMs >= 60_000) {
    lastLiveCandleFlushMs = nowMs;
    try {
      store.flushLiveCandlesToDb();
    } catch (err) {
      recordSmartApiError("flushLiveCandlesToDb", err, "BG");
    }
  }
  if (nowMs - lastScenarioSyncMs >= 120_000) {
    lastScenarioSyncMs = nowMs;
    try {
      store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m");
      store.syncScenariosFromHistoryAndLive("NIFTY", "5m");
      store.runNifty500QueuedBatch({ batchSize: 25, syncScenarios: true });
    } catch (err) {
      recordSmartApiError("scenarioAndNifty500Sync", err, "BG");
    }
  }

  const hasFreshLive = allLivePoints.some((p) => {
    const ts = Date.parse(p.receive_time || p.timestamp || "");
    return Number.isFinite(ts) && nowMs - ts <= 180_000;
  });

  let alertStatus = mState === "OPEN" ? "NO_VALID_SETUP" : "MARKET_CLOSED";
  let optionsStatus = "MONITORING_CE_PE_GREEKS";

  // Evaluate all active signals for T1/T2 trailing SL, T3 hit, SL_TRAILED_PROFIT, TRAILED_STOP_HIT, GAP_EXIT, and INITIAL_SL_HIT
  const outcomeEvents = store.evaluateSignalsOnTick();
  for (const ev of outcomeEvents) {
    if (store.telegramConfigured()) {
      const s = ev.signal;
      const actionLabel = s.asset_class === "OPTIONS" ? "BUY OPT" : s.direction === "BULLISH" ? "BUY" : "SELL";
      const realizedNet = s.net_pnl_points ?? s.pnl_points ?? 0;
      const header =
        ev.event === "SL_HIT" || ev.event === "INITIAL_SL_HIT"
          ? "🛑 INITIAL SL HIT (CLOSED)"
          : ev.event === "GAP_EXIT"
          ? "⚠️ GAP EXIT (CLOSED)"
          : ev.event === "EXPIRED"
          ? "⌛ SIGNAL EXPIRED (CLOSED)"
          : ev.event === "SL_TRAILED_PROFIT" && realizedNet > 0
          ? "🔒 TRAILED SL HIT (PROFIT LOCKED)"
          : ev.event === "TRAILED_STOP_HIT" || ev.event === "SL_TRAILED_PROFIT"
          ? "🛑 TRAILED SL HIT (CLOSED)"
          : ev.event === "TARGET_3_HIT"
          ? "🏆 TARGET 3 HIT (FULL TARGET)"
          : ev.event === "TARGET_2_HIT"
          ? "🥈 TARGET 2 HIT (SL TRAILED TO T1)"
          : "🥇 TARGET 1 HIT (SL TRAILED TO COST)";
      const latestPx =
        s.exit_price ??
        store.liveLatest.find((q) => q.instrument === s.instrument)?.last_price ??
        s.entry;
      const pnlDiff = s.direction === "BULLISH" ? Number(latestPx) - s.entry : s.entry - Number(latestPx);
      const pts = s.gross_pnl_points ?? s.pnl_points ?? Math.round(pnlDiff * 100) / 100;
      const netPts = s.net_pnl_points;
      const trailNote =
        ev.event === "TARGET_1_HIT" || ev.event === "TARGET_2_HIT"
          ? `\n🛡 New Trailed SL: ₹${s.stop_loss.toFixed(2)}`
          : `\nExit: ₹${Number(latestPx).toFixed(2)}${s.slippage_points != null ? ` (Slippage: ${s.slippage_points >= 0 ? "+" : ""}${s.slippage_points} pts)` : ""}`;
      const msg =
        `📊 BNF-AI TRADE TRACKER\n\n` +
        `${header}\n` +
        `📌 ${actionLabel} ${s.instrument} (${s.asset_class || "FUTURES"})\n` +
        `🎯 Research Ref: ₹${(s.research_reference_price ?? s.entry).toFixed(2)}${trailNote}\n` +
        `📈 Gross PnL: ${pts >= 0 ? "+" : ""}${Number(pts).toFixed(2)} pts${netPts != null ? ` | Net: ${netPts >= 0 ? "+" : ""}${Number(netPts).toFixed(2)} pts` : ""}${s.net_pnl_inr != null ? ` (₹${s.net_pnl_inr >= 0 ? "+" : ""}${s.net_pnl_inr.toFixed(0)})` : ""}\n` +
        `⚠️ Research tracker · no broker order.`;
      await sendTelegramAlert(msg, `${s.signal_id}:${ev.event}`, {
        alert_category: "PAPER_LIFECYCLE",
        validation: {
          alert_category: "PAPER_LIFECYCLE",
          instrument: s.instrument,
          asset_class: s.asset_class || "FUTURES",
          direction: s.direction,
          require_sizing: false,
        },
      });
    }
  }

  for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
    const decision = store.compileTradeDecision(sym);
    if (
      mState === "OPEN" &&
      decision.execution_mode === "LIVE_FUTURES_CONFIRMED" &&
      decision.signal_eligibility === "PAPER_SIMULATION_ELIGIBLE" &&
      (decision.verdict === "BUY" || decision.verdict === "SELL") &&
      decision.trade_plan.entry &&
      decision.trade_plan.stop_loss &&
      decision.trade_plan.target_1 &&
      decision.trade_plan.target_2 &&
      decision.trade_plan.target_3
    ) {
      const futInst = decision.instrument || sym;
      const ad = decision.adaptive_decision;
      const primaryScenId = ad?.primary_signal?.scenario_id || decision.active_scenario?.scenario_id || "CORE_SMC";
      const evidenceTs = decision.snapshot_meta?.last_bar_time || decision.generated_at;
      const dirVal = decision.trade_plan.direction || (decision.verdict === "BUY" ? "BULLISH" : "BEARISH");
      const sigId = buildEventIdentitySignalId({
        instrument: futInst,
        scenario_id: primaryScenId,
        direction: dirVal,
        evidence_timestamp: evidenceTs,
        timeframe: decision.entry_timeframe || "5m",
        config_version: cfg.version,
        transition: "NEW_SETUP",
      });
      if (
        !store.sentSignalIds.has(sigId) &&
        !db.isAlertDuplicate(sigId) &&
        !store.hasOpenSignal(futInst, sym, "FUTURES") &&
        !store.inSignalCooldown(futInst, 15 * 60_000, sym, "FUTURES")
      ) {
        const adRegime = ad?.market_regime?.primary_regime || "UNKNOWN_REGIME";
        const adScen = ad?.primary_signal ? `${ad.primary_signal.scenario_id} (${ad.primary_signal.scenario_name})` : primaryScenId;
        const dirText =
          decision.verdict === "BUY" ? `BULLISH SETUP – BUY ${sym}` : `BEARISH SETUP – SELL ${sym}`;
        const conflictNote = ad?.conflicts?.[0]?.summary ? `\n⚠️ Competing Conflict: ${ad.conflicts[0].summary}` : "";
        const msg =
          `🏛️ ${sym} ADAPTIVE RESEARCH SIGNAL\n\n` +
          `${decision.verdict === "BUY" ? "🟢" : "🔴"} ${dirText}\n\n` +
          `📌 Instrument: ${futInst} | Regime: ${adRegime} | Scenario: ${adScen}\n` +
          `🧭 HTF Trend: ${decision.htf_trend} | Entry TF: ${decision.entry_timeframe}\n` +
          `🎯 Chart Reference Price: ₹${decision.trade_plan.entry.toFixed(2)} (research ref, not an execution fill)\n` +
          `🛑 Invalidation / SL: ₹${decision.trade_plan.stop_loss.toFixed(2)} (Risk: ${decision.trade_plan.risk_points} pts)\n` +
          `🥇 Target 1 (1:1.5): ₹${decision.trade_plan.target_1.toFixed(2)}\n` +
          `🥈 Target 2 (1:2.0): ₹${decision.trade_plan.target_2.toFixed(2)}\n` +
          `🥉 Target 3 (1:2.5): ₹${decision.trade_plan.target_3.toFixed(2)}\n` +
          `⚖️ R:R Ratio: 1:${decision.trade_plan.reward_ratio}\n` +
          `📦 Lot Sizing: ${decision.trade_plan.lots != null ? `${decision.trade_plan.lots} lot(s)` : decision.trade_plan.quantity_status}\n` +
          `📝 Reason: ${decision.rationale}${conflictNote}\n` +
          `⚠️ Research & paper tracking only; zero broker order placed.`;

        const futValidation: TelegramValidationInput = {
          alert_category: "RESEARCH_EVENT",
          verdict: decision.verdict,
          direction: dirVal,
          asset_class: "FUTURES",
          instrument: futInst,
          lots: decision.trade_plan.lots,
          quantity: decision.trade_plan.quantity,
          sizing_status: decision.trade_plan.quantity_status,
          require_sizing: true,
          rationale: decision.rationale,
          scenario_id: ad?.primary_signal?.scenario_id || null,
          scenario_name: ad?.primary_signal?.scenario_name || null,
          primary_score: ad?.primary_signal?.evidence_score ?? null,
          competing_scenarios: (ad?.ranked_scenarios || [])
            .filter((r) => r.scenario_id !== ad?.primary_signal?.scenario_id)
            .slice(0, 3)
            .map((r) => ({ scenario_id: r.scenario_id, score: r.evidence_score, status: r.status, direction: r.direction })),
          is_stale: decision.snapshot_meta?.mode_tag !== "LIVE",
          mode_tag: decision.snapshot_meta?.mode_tag || "LIVE",
          freshness: decision.snapshot_meta?.freshness || "LIVE_FRESH",
        };

        let tgState = "NOT_CONFIGURED";
        if (store.telegramConfigured()) {
          const sent = await sendTelegramAlert(msg, sigId, {
            alert_category: "RESEARCH_EVENT",
            validation: futValidation,
          });
          tgState = sent.status;
          alertStatus = sent.status;
        } else {
          const preCheck = validateTelegramAlertPayload({ ...futValidation, message: msg });
          tgState = preCheck.valid ? "NOT_CONFIGURED" : "BLOCKED_VALIDATOR";
          alertStatus = tgState;
        }
        if (tgState === "BLOCKED_VALIDATOR") {
          continue;
        }
        if (tgState !== "FAILED") {
          store.sentSignalIds.add(sigId);
        }
        const sigRecord = {
          signal_id: sigId,
          underlying: sym,
          asset_class: "FUTURES" as const,
          instrument: futInst,
          direction: dirVal,
          timeframe: decision.entry_timeframe || "5m",
          signal_time: decision.generated_at,
          entry: decision.trade_plan.entry,
          research_reference_price: decision.trade_plan.entry,
          simulated_fill_price: decision.trade_plan.entry,
          stop_loss: decision.trade_plan.stop_loss,
          initial_stop_loss: decision.trade_plan.stop_loss,
          stop_transitions: [],
          processed_lifecycle_events: [],
          targets: [
            decision.trade_plan.target_1,
            decision.trade_plan.target_2,
            decision.trade_plan.target_3,
          ],
          risk_points: decision.trade_plan.risk_points,
          reward_ratio: decision.trade_plan.reward_ratio,
          zone: decision.pillars[2]?.summary || "SMC Setup",
          depth_status: decision.pillars[4]?.summary || "OBSERVED",
          lot_size: decision.trade_plan.lot_size ?? null,
          quantity: decision.trade_plan.quantity ?? null,
          state: "ACTIVE" as const,
          outcome: "PENDING" as const,
          signal_eligibility: decision.signal_eligibility,
          eligibility_reasons: decision.eligibility_reasons,
          telegram_status: tgState,
          rationale: decision.rationale,
        };
        store.activeSignals.push(sigRecord);
        db.saveActiveSignal(sigRecord);
      }
    }

    // Evaluate Options CE / PE setup for the index
    const opt = store.compileOptionsTradeDecision(sym);
    if (opt.verdict === "BUY" && opt.instrument) {
      optionsStatus = "OPTIONS_SETUP_CONFIRMED";
    } else if (opt.quantity_status === "AWAITING_OPTIONS_CHAIN") {
      optionsStatus = optionsStatus === "OPTIONS_SETUP_CONFIRMED" ? optionsStatus : "MONITORING_CE_PE_GREEKS";
    } else if (optionsStatus !== "OPTIONS_SETUP_CONFIRMED") {
      optionsStatus = "WAITING_OPTIONS_SETUP";
    }

    if (
      mState === "OPEN" &&
      opt.execution_mode === "LIVE_FUTURES_CONFIRMED" &&
      opt.signal_eligibility === "PAPER_SIMULATION_ELIGIBLE" &&
      opt.verdict === "BUY" &&
      opt.instrument &&
      opt.entry != null &&
      opt.stop_loss != null &&
      opt.target_1 != null &&
      opt.target_2 != null &&
      opt.target_3 != null
    ) {
      const optSigId = buildEventIdentitySignalId({
        instrument: opt.instrument,
        scenario_id: decision.active_scenario?.scenario_id || "OPTIONS_SETUP",
        direction: "BULLISH",
        evidence_timestamp: decision.snapshot_meta?.last_bar_time || opt.generated_at,
        timeframe: decision.entry_timeframe || "5m",
        config_version: cfg.version,
        transition: "NEW_SETUP",
      });
      if (
        !store.sentSignalIds.has(optSigId) &&
        !db.isAlertDuplicate(optSigId) &&
        !store.hasOpenSignal(opt.instrument, sym, "OPTIONS") &&
        !store.inSignalCooldown(opt.instrument, 15 * 60_000, sym, "OPTIONS")
      ) {
        const optMsg =
          `🎯 ${sym} OPTIONS (${opt.option_type}) SIGNAL\n\n` +
          `🟢 BUY ${opt.instrument} (ATM/ITM)\n\n` +
          `📌 Strike: ${opt.strike ?? "--"} ${opt.option_type || ""} | Spot: ₹${opt.spot_ltp?.toFixed(2) ?? "--"}\n` +
          `🎯 Research Ref Premium: ₹${opt.entry.toFixed(2)}\n` +
          `🛑 Stop Loss: ₹${opt.stop_loss.toFixed(2)} (Risk: ${opt.risk_points} pts)\n` +
          `🥇 Target 1 (1:1.5): ₹${opt.target_1.toFixed(2)}\n` +
          `🥈 Target 2 (1:2.0): ₹${opt.target_2.toFixed(2)}\n` +
          `🥉 Target 3 (1:2.5): ₹${opt.target_3.toFixed(2)}\n` +
          `📦 Lot Sizing: ${opt.lots != null ? `${opt.lots} lot(s)` : opt.quantity_status}\n` +
          `📝 Reason: ${opt.rationale}\n` +
          `⚠️ Signal only; no broker order is placed.`;

        const optMeta = Object.values(store.instrumentMap).find((m) => m.instrument === opt.instrument);
        const optToken = optMeta?.token || null;
        const optValidation: TelegramValidationInput = {
          alert_category: "RESEARCH_EVENT",
          verdict: opt.verdict,
          direction: "BULLISH",
          asset_class: "OPTIONS",
          instrument: opt.instrument,
          lots: opt.lots,
          quantity: opt.quantity,
          sizing_status: opt.quantity_status,
          require_sizing: true,
          rationale: opt.rationale,
          options_meta: {
            expiry: opt.expiry ?? optMeta?.expiry ?? null,
            token: optToken,
            spread_quality: opt.spread_quality ?? null,
            eligibility: opt.signal_eligibility,
          },
        };

        let tgState = "NOT_CONFIGURED";
        if (store.telegramConfigured()) {
          const sent = await sendTelegramAlert(optMsg, optSigId, {
            alert_category: "RESEARCH_EVENT",
            validation: optValidation,
          });
          tgState = sent.status;
          optionsStatus = sent.status;
        } else {
          const preCheck = validateTelegramAlertPayload({ ...optValidation, message: optMsg });
          tgState = preCheck.valid ? "NOT_CONFIGURED" : "BLOCKED_VALIDATOR";
        }
        if (tgState === "BLOCKED_VALIDATOR") {
          continue;
        }
        if (tgState !== "FAILED") {
          store.sentSignalIds.add(optSigId);
        }
        const optRecord = {
          signal_id: optSigId,
          underlying: sym,
          asset_class: "OPTIONS" as const,
          instrument: opt.instrument,
          expiry: opt.expiry ?? null,
          direction: "BULLISH" as const,
          timeframe: "5m",
          signal_time: opt.generated_at,
          entry: opt.entry,
          research_reference_price: opt.entry,
          simulated_fill_price: opt.entry,
          stop_loss: opt.stop_loss,
          initial_stop_loss: opt.stop_loss,
          stop_transitions: [],
          processed_lifecycle_events: [],
          targets: [opt.target_1, opt.target_2, opt.target_3],
          risk_points: opt.risk_points,
          reward_ratio: opt.reward_ratio,
          zone: `${opt.option_type || "OPT"} ${opt.strike ?? ""}`.trim(),
          depth_status: opt.iv != null ? `IV ${opt.iv}%` : "OPTIONS_STREAM",
          lot_size: opt.lot_size ?? null,
          quantity: opt.quantity ?? null,
          state: "ACTIVE" as const,
          outcome: "PENDING" as const,
          signal_eligibility: opt.signal_eligibility,
          eligibility_reasons: opt.eligibility_reasons,
          telegram_status: tgState,
          rationale: opt.rationale,
        };
        store.activeSignals.push(optRecord);
        db.saveActiveSignal(optRecord);
      }
    }
  }

  // Evaluate Cash Equity (*-EQ) setups using independent per-instrument freshness & PAPER_SIMULATION_ELIGIBLE gate
  if (mState === "OPEN" && hasFreshLive) {
    const eqDecisions = store.compileEquityDecisions();
    for (const eq of eqDecisions) {
      const plan = eq.signal_plan;
      if (!plan) continue;
      if (eq.quote_freshness !== "LIVE_FRESH" || eq.signal_eligibility !== "PAPER_SIMULATION_ELIGIBLE") {
        continue;
      }
      const eqSigId = buildEventIdentitySignalId({
        instrument: eq.instrument,
        scenario_id: eq.active_scenario || "EQ_SMC",
        direction: plan.direction,
        evidence_timestamp: eq.last_bar_time || new Date().toISOString(),
        timeframe: "5m",
        config_version: cfg.version,
        transition: "NEW_SETUP",
      });
      if (
        !store.sentSignalIds.has(eqSigId) &&
        !db.isAlertDuplicate(eqSigId) &&
        !store.hasOpenSignal(eq.instrument, undefined, "EQUITY") &&
        !store.inSignalCooldown(eq.instrument, 20 * 60_000, undefined, "EQUITY")
      ) {
        const eqMsg =
          `📈 NSE CASH EQUITY SIGNAL\n\n` +
          `${eq.signal_verdict === "BUY" ? "🟢 BUY" : "🔴 SELL"} ${eq.instrument} (Cash EQ)\n\n` +
          `🎯 Research Ref Price: ₹${plan.entry.toFixed(2)}\n` +
          `🛑 Stop Loss: ₹${plan.stop_loss.toFixed(2)} (Risk: ${plan.risk_points} pts)\n` +
          `🥇 Target 1 (1:1.5): ₹${plan.target_1.toFixed(2)}\n` +
          `🥈 Target 2 (1:2.0): ₹${plan.target_2.toFixed(2)}\n` +
          `🥉 Target 3 (1:2.5): ₹${plan.target_3.toFixed(2)}\n` +
          `📦 Qty Sizing: ${plan.shares} shares\n` +
          `📝 Reason: ${plan.rationale}\n` +
          `⚠️ Signal only; no broker order is placed.`;

        const eqValidation: TelegramValidationInput = {
          alert_category: "RESEARCH_EVENT",
          verdict: eq.signal_verdict,
          direction: plan.direction,
          asset_class: "EQUITY",
          instrument: eq.instrument,
          shares: plan.shares,
          quantity: plan.shares,
          sizing_status: plan.shares != null && plan.shares > 0 ? "SIZED" : "DISABLED_SETTINGS_INCOMPLETE",
          require_sizing: true,
          rationale: plan.rationale,
          scenario_id: eq.active_scenario || null,
          freshness: eq.quote_freshness,
          is_stale: eq.quote_freshness !== "LIVE_FRESH",
        };

        let tgState = "NOT_CONFIGURED";
        if (store.telegramConfigured()) {
          const sent = await sendTelegramAlert(eqMsg, eqSigId, {
            alert_category: "RESEARCH_EVENT",
            validation: eqValidation,
          });
          tgState = sent.status;
        } else {
          const preCheck = validateTelegramAlertPayload({ ...eqValidation, message: eqMsg });
          tgState = preCheck.valid ? "NOT_CONFIGURED" : "BLOCKED_VALIDATOR";
        }
        if (tgState === "BLOCKED_VALIDATOR") {
          continue;
        }
        if (tgState !== "FAILED") {
          store.sentSignalIds.add(eqSigId);
        }
        const eqRecord = {
          signal_id: eqSigId,
          underlying: eq.starter_weight_bnf_pct > 0 ? "BANKNIFTY" : "NIFTY",
          asset_class: "EQUITY" as const,
          instrument: eq.instrument,
          direction: plan.direction,
          timeframe: "5m",
          signal_time: new Date().toISOString(),
          entry: plan.entry,
          research_reference_price: plan.entry,
          simulated_fill_price: plan.entry,
          stop_loss: plan.stop_loss,
          initial_stop_loss: plan.stop_loss,
          stop_transitions: [],
          processed_lifecycle_events: [],
          targets: [plan.target_1, plan.target_2, plan.target_3],
          risk_points: plan.risk_points,
          reward_ratio: plan.reward_ratio,
          zone: eq.active_scenario || "Cash Equity SMC",
          depth_status: "EQUITY_CASH",
          lot_size: 1,
          quantity: plan.shares ?? null,
          state: "ACTIVE" as const,
          outcome: "PENDING" as const,
          signal_eligibility: eq.signal_eligibility,
          eligibility_reasons: eq.eligibility_reasons,
          telegram_status: tgState,
          rationale: plan.rationale,
        };
        store.activeSignals.push(eqRecord);
        db.saveActiveSignal(eqRecord);
      }
    }
  }

  const wsStateNow = wsLifecycleMachine.getState();
  const honestLiveState =
    wsStateNow === "LIVE_CONFIRMED" || wsStateNow === "FIRST_VALID_TICK"
      ? "LIVE_ANALYSING"
      : wsStateNow === "STALE"
      ? "WS_STALE_RESEARCH"
      : wsStateNow === "SUBSCRIBED" || wsStateNow === "SUBSCRIBING" || wsStateNow === "AUTHENTICATED"
      ? "AWAITING_FIRST_TICK"
      : wsStateNow === "RECONNECTING" || wsStateNow === "CONNECTING"
      ? wsStateNow
      : wsStateNow === "DEGRADED" || wsStateNow === "AUTH_FAILED" || wsStateNow === "SUBSCRIPTION_FAILED"
      ? "DEGRADED"
      : "HISTORICAL_RESEARCH_ONLY";

  store.liveStatus = {
    ...(store.liveStatus || {}),
    state: honestLiveState,
    ws_lifecycle_state: wsStateNow,
    updated_at: new Date().toISOString(),
    market: mState,
    trade_alert_status: alertStatus,
    options_alert_status: optionsStatus,
    last_analysis_at: new Date().toISOString(),
  };
  } finally {
    liveAnalysisInFlight = false;
  }
}

export function stopLiveCollector() {
  stopRequested = true;
  if (liveHeartbeatTimer) clearInterval(liveHeartbeatTimer);
  if (liveAnalysisTimer) clearInterval(liveAnalysisTimer);
  if (liveReconnectTimer) clearTimeout(liveReconnectTimer);
  liveHeartbeatTimer = null;
  liveAnalysisTimer = null;
  liveReconnectTimer = null;
  try {
    store.flushLiveCandlesToDb();
  } catch {
    // non-fatal
  }
  if (liveWs) {
    try {
      liveWs.close();
    } catch {
      // ignore
    }
    liveWs = null;
  }
  store.streamRunning = false;
  wsLifecycleMachine.markDisconnected("Live WebSocket collector stopped");
  store.streamStatus = {
    state: "STOPPED",
    ws_lifecycle_state: wsLifecycleMachine.getState(),
    ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
    updated_at: new Date().toISOString(),
  };
}

export function processIncomingWsFrame(
  data: Buffer | string,
  receiveTimeIso = new Date().toISOString(),
  opts?: {
    isBinary?: boolean;
    machine?: WsLifecycleMachine;
    database?: ResearchDatabase;
    nowEpochMs?: number;
    countIncrement?: () => number;
    bypassRawThrottle?: boolean;
    syncStatus?: boolean;
  }
): {
  accepted: boolean;
  control_frame: boolean;
  reason: string | null;
  persisted?: boolean;
  persist_error?: string | null;
  gap_detected?: number;
  observation?: MarketObservation;
  capture: RawPacketCaptureRecord;
} {
  const machine = opts?.machine || wsLifecycleMachine;
  const connGen = machine.getConnectionGeneration();
  const isBinary = opts?.isBinary ?? Buffer.isBuffer(data);
  if (!isBinary || !Buffer.isBuffer(data)) {
    const capture = captureRawPacket(data, connGen, receiveTimeIso, "CONTROL_FRAME", null);
    try {
      const text = typeof data === "string" ? data : Buffer.isBuffer(data) ? data.toString("utf-8") : "";
      if (text && text !== "pong" && text.trim().startsWith("{")) {
        const obj = JSON.parse(text) as Record<string, unknown>;
        if (obj.status === false || obj.errorCode || obj.error) {
          const reason = String(obj.message || obj.error || obj.errorCode || "WS JSON error frame");
          machine.markSubscriptionFailed(
            reason,
            receiveTimeIso,
            typeof obj.correlationID === "string" ? obj.correlationID : undefined
          );
          if (opts?.syncStatus !== false) syncStreamStatusLifecycle();
          return { accepted: false, control_frame: true, reason, capture };
        }
      }
    } catch {
      // ignore heartbeat/text frames
    }
    return { accepted: false, control_frame: true, reason: null, capture };
  }

  store.tickTelemetry.received_packets += 1;
  store.tickTelemetry.last_packet_at = receiveTimeIso;
  try {
    const tick = decodePacket(data);
    const capture = captureRawPacket(data, connGen, receiveTimeIso, "DECODED", null);
    store.tickTelemetry.decoded_packets += 1;
    const exch = EXCH_NAME[Number(tick.exchange_type)] || "";
    const tok = String(tick.symbol_token || "");
    const key = `${exch}:${tok}`;
    const meta = store.instrumentMap[key];
    const actualMode = Number(tick.subscription_mode || subscriptionModeByKey.get(key) || 3);
    const nextCount = opts?.countIncrement ? opts.countIncrement() : Number(store.streamStatus.received || 0) + 1;
    if (opts?.syncStatus !== false) {
      store.streamStatus = {
        state: mapLifecycleToLegacyStreamState(machine.getState()),
        ws_lifecycle_state: machine.getState(),
        ws_lifecycle_detail: machine.getSnapshot(),
        updated_at: receiveTimeIso,
        mode: actualMode,
        modes: Array.from(new Set(store.tokensList.map((g) => g.mode || 3))).sort((a, b) => a - b),
        token_groups: store.tokensList.length,
        received: nextCount,
        last_tick: receiveTimeIso,
      };
    }

    if (!meta) {
      const reason = `UNRECOGNIZED_INSTRUMENT_KEY:${key}`;
      store.tickTelemetry.rejected_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      store.recordTickRejection({
        rejection_id: `REJ_UNREC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: receiveTimeIso,
        received_at: receiveTimeIso,
        exchange: exch || "UNKNOWN",
        symbol_token: tok,
        token: tok,
        instrument: null,
        reason,
        classification: "UNRECOGNIZED",
        exchange_timestamp_raw: Number(tick.exchange_timestamp_ms) || null,
        raw_price: typeof tick.last_price === "number" ? tick.last_price : null,
        raw_exchange_ts: Number(tick.exchange_timestamp_ms) || null,
        quality_state: "UNKNOWN",
        local_sequence: feedSequenceCounter,
      });
      return { accepted: false, control_frame: false, reason, capture };
    }

    const contractCheck = validateInstrumentContract(
      {
        instrument: meta.instrument,
        asset_class: meta.asset_class,
        expiry: meta.expiry ?? null,
        strike: meta.strike ?? null,
        option_type: meta.option_type ?? null,
        underlying: meta.underlying,
        exchange: exch || meta.exchange,
        token: tok,
        timestamp: receiveTimeIso,
      },
      store.instrumentMap,
      receiveTimeIso,
      { rejectUnknown: true }
    );
    if (!contractCheck.valid) {
      const reason = contractCheck.code
        ? `${contractCheck.code}:${contractCheck.reason || "INVALID_CONTRACT"}`
        : contractCheck.reason || "INVALID_INSTRUMENT_CONTRACT";
      store.tickTelemetry.rejected_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      store.recordTickRejection({
        rejection_id: `REJ_CONTRACT_${meta.instrument}_${Date.now()}`,
        timestamp: receiveTimeIso,
        received_at: receiveTimeIso,
        exchange: exch || meta.exchange || "UNKNOWN",
        symbol_token: tok,
        token: tok,
        instrument: meta.instrument,
        reason,
        classification: "INVALID",
        exchange_timestamp_raw: Number(tick.exchange_timestamp_ms) || null,
        raw_price: typeof tick.last_price === "number" ? tick.last_price : null,
        raw_exchange_ts: Number(tick.exchange_timestamp_ms) || null,
        quality_state: "INVALID",
        local_sequence: feedSequenceCounter,
      });
      return { accepted: false, control_frame: false, reason, capture };
    }

    store.tickTelemetry.recognized_instrument_packets += 1;
    if (typeof tick.last_price !== "number" || !Number.isFinite(tick.last_price) || tick.last_price <= 0) {
      const reason = `INVALID_LAST_PRICE:${String(tick.last_price)}`;
      store.tickTelemetry.rejected_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      store.recordTickRejection({
        rejection_id: `REJ_PRICE_${meta.instrument}_${Date.now()}`,
        timestamp: receiveTimeIso,
        received_at: receiveTimeIso,
        exchange: exch || "UNKNOWN",
        symbol_token: tok,
        token: tok,
        instrument: meta.instrument,
        reason,
        classification: "INVALID",
        exchange_timestamp_raw: Number(tick.exchange_timestamp_ms) || null,
        raw_price: Number(tick.last_price) || null,
        raw_exchange_ts: Number(tick.exchange_timestamp_ms) || null,
        quality_state: "INVALID",
        local_sequence: feedSequenceCounter,
      });
      return { accepted: false, control_frame: false, reason, capture };
    }
    store.tickTelemetry.valid_price_ticks += 1;

    const exMsRaw = Number(tick.exchange_timestamp_ms);
    const nowEpoch = opts?.nowEpochMs ?? Date.now();
    const maxSkewMs = Math.max(60_000, (loadConfig().max_timestamp_skew_seconds || 60) * 1000);
    const tsCheck = validateExchangeTimestampIntegrity(exMsRaw, nowEpoch, maxSkewMs);
    if (!tsCheck.valid || tsCheck.normalizedExMs == null) {
      const reason = tsCheck.reason || "INVALID_EXCHANGE_TIMESTAMP";
      store.tickTelemetry.rejected_ticks += 1;
      store.tickTelemetry.dropped_records += 1;
      store.recordTickRejection({
        rejection_id: `REJ_TS_${meta.instrument}_${Date.now()}`,
        timestamp: receiveTimeIso,
        received_at: receiveTimeIso,
        exchange: exch || "UNKNOWN",
        symbol_token: tok,
        token: tok,
        instrument: meta.instrument,
        reason,
        classification: "INVALID",
        exchange_timestamp_raw: Number.isFinite(exMsRaw) ? exMsRaw : null,
        raw_price: tick.last_price,
        raw_exchange_ts: Number.isFinite(exMsRaw) ? exMsRaw : null,
        quality_state: "INVALID",
        local_sequence: feedSequenceCounter,
      });
      return { accepted: false, control_frame: false, reason, capture };
    }

    const normalizedExMs = tsCheck.normalizedExMs;
    const isSpot = meta.asset_class === "SPOT";
    const buys = Array.isArray(tick.best_five_buy)
      ? (tick.best_five_buy as DepthLevel[]).filter((b) => b.price > 0)
      : [];
    const sells = Array.isArray(tick.best_five_sell)
      ? (tick.best_five_sell as DepthLevel[]).filter((a) => a.price > 0)
      : [];
    const cumVol =
      !isSpot && typeof tick.volume_trade_for_day === "number" && Number.isFinite(tick.volume_trade_for_day)
        ? tick.volume_trade_for_day
        : null;
    let deltaVol: number | null = null;
    if (cumVol !== null) {
      const prev = prevCumVolByInstrument.get(meta.instrument);
      deltaVol = prev !== undefined ? Math.max(0, cumVol - prev) : 0;
      prevCumVolByInstrument.set(meta.instrument, cumVol);
    }
    const tickTimestamp = new Date(normalizedExMs).toISOString();
    feedSequenceCounter += 1;
    const exSeq =
      typeof tick.sequence_number === "number" && Number.isFinite(tick.sequence_number)
        ? tick.sequence_number
        : null;
    const point: RawRow = {
      event_id: `ws:${exch}:${tok}:${normalizedExMs}:${exSeq ?? feedSequenceCounter}`,
      timestamp: tickTimestamp,
      exchange_time: tickTimestamp,
      receive_time: receiveTimeIso,
      process_time: receiveTimeIso,
      detection_time: receiveTimeIso,
      recording_time: receiveTimeIso,
      confirmation_time: receiveTimeIso,
      raw_ref: `smartapi:ws:${exch}:${tok}`,
      source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
      source_mode: "WEBSOCKET_LIVE",
      connection_generation: connGen,
      sequence: exSeq ?? feedSequenceCounter,
      exchange_sequence: exSeq,
      local_sequence: feedSequenceCounter,
      timezone: "Asia/Kolkata",
      method: `WS_MODE_${actualMode}`,
      quality: "HEALTHY",
      schema_version: "1.1.0",
      exchange: exch || meta.exchange,
      token: tok,
      instrument: meta.instrument,
      asset_class: meta.asset_class,
      underlying: meta.underlying,
      expiry: meta.expiry ?? null,
      strike: meta.strike ?? null,
      option_type: meta.option_type ?? null,
      open: tick.last_price,
      high: tick.last_price,
      low: tick.last_price,
      close: tick.last_price,
      volume: !isSpot ? deltaVol : null,
      oi: !isSpot && typeof tick.open_interest === "number" && tick.open_interest > 0 ? tick.open_interest : null,
      bid: !isSpot && buys[0] ? buys[0].price : null,
      bid_size: !isSpot && buys[0] ? buys[0].quantity : null,
      ask: !isSpot && sells[0] ? sells[0].price : null,
      ask_size: !isSpot && sells[0] ? sells[0].quantity : null,
      trade_price: !isSpot ? tick.last_price : null,
      trade_size:
        !isSpot && typeof tick.last_traded_quantity === "number" && tick.last_traded_quantity > 0
          ? tick.last_traded_quantity
          : null,
    };

    const sampleRes = recordQuoteSample(
      meta,
      "ANGEL_ONE_SMARTAPI_WEBSOCKET",
      `WS Mode ${actualMode} stream`,
      point,
      isSpot ? [] : buys,
      isSpot ? [] : sells,
      !isSpot ? cumVol : null,
      {
        database: opts?.database,
        connectionGeneration: connGen,
        bypassRawThrottle: opts?.bypassRawThrottle,
      }
    );
    if (sampleRes.accepted) {
      const wsTickRes = machine.onValidMappedWsTick({
        exchangeTimestampValid: tsCheck.valid && tsCheck.normalizedExMs != null,
        mappedInstrument: meta.instrument,
        nowIso: receiveTimeIso,
      });
      if (opts?.syncStatus !== false) {
        syncStreamStatusLifecycle();
        if (wsTickRes.ok) {
          const { holidays } = loadHolidays();
          store.liveStatus = {
            state: "LIVE_ANALYSING",
            ws_lifecycle_state: machine.getState(),
            updated_at: receiveTimeIso,
            market: marketState(new Date(nowEpoch), holidays),
            ticks: { ticks: nextCount, last_tick_at: receiveTimeIso },
            analysis_runs: Number(store.liveStatus.analysis_runs || 0) + 1,
            trade_alert_status: store.liveStatus.trade_alert_status || "NO_VALID_SETUP",
            options_alert_status: store.liveStatus.options_alert_status || "MONITORING_CE_PE_GREEKS",
          };
        }
      }
    }
    return {
      accepted: sampleRes.accepted,
      control_frame: false,
      reason: sampleRes.reason,
      persisted: sampleRes.persisted,
      persist_error: sampleRes.persist_error,
      gap_detected: sampleRes.gap_detected,
      observation: sampleRes.observation,
      capture,
    };
  } catch (err) {
    const errMsg = safeError(err).slice(0, 120);
    const capture = captureRawPacket(data, connGen, receiveTimeIso, "DECODE_FAILED", errMsg);
    const reason = `DECODE_ERROR:${errMsg}`;
    store.tickTelemetry.rejected_ticks += 1;
    store.tickTelemetry.dropped_records += 1;
    store.recordTickRejection({
      rejection_id: `REJ_DEC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: receiveTimeIso,
      received_at: receiveTimeIso,
      exchange: "UNKNOWN",
      symbol_token: "",
      token: null,
      instrument: null,
      reason,
      classification: "INVALID",
      exchange_timestamp_raw: null,
      raw_price: null,
      raw_exchange_ts: null,
      quality_state: "INVALID",
      local_sequence: feedSequenceCounter,
    });
    return { accepted: false, control_frame: false, reason, capture };
  }
}

function connectWebSocketLoop(reconnectDelayMs = 5000) {
  if (stopRequested) return;
  const { holidays } = loadHolidays();
  const mState = marketState(new Date(), holidays);
  let count = Number(store.streamStatus.received || 0);

  const headers = {
    Authorization: getJwtToken(),
    "x-api-key": needCred("ANGEL_API_KEY"),
    "x-client-code": needCred("ANGEL_CLIENT_CODE"),
    "x-feed-token": getFeedToken(),
  };

  wsLifecycleMachine.markConnecting("Opening SmartAPI WebSocket connection");
  store.streamStatus = {
    state: "CONNECTING",
    ws_lifecycle_state: wsLifecycleMachine.getState(),
    ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
    rest_lifecycle_state: restLifecycleMachine.getState(),
    rest_lifecycle_detail: restLifecycleMachine.getSnapshot(),
    updated_at: new Date().toISOString(),
    mode: 3,
    token_groups: store.tokensList.length,
    received: count,
  };
  if (currentFeedState === "DISCONNECTED" || currentFeedState === "DEGRADED") {
    transitionFeedState("RECOVERING", "SmartAPI WebSocket reconnect attempt started");
  }

  const ws = new WebSocket(WS_URL, { headers });
  liveWs = ws;

  ws.on("open", () => {
    reconnectDelayMs = 5000;
    if (store.session?.jwt && store.session?.feed) {
      wsLifecycleMachine.markAuthenticated("Active SmartAPI JWT & feedToken present on WS open");
    }
    const subStart = wsLifecycleMachine.markSubscribing("Sending WebSocket subscription requests");
    if (!subStart.ok) {
      wsLifecycleMachine.markAuthFailed(subStart.blocked_reason || "Cannot subscribe without authentication");
      syncStreamStatusLifecycle();
      return;
    }
    const byMode = new Map<number, TokenGroup[]>();
    for (const g of store.tokensList) {
      const m = g.mode || 3;
      if (!byMode.has(m)) byMode.set(m, []);
      byMode.get(m)!.push({ exchangeType: g.exchangeType, tokens: g.tokens });
    }
    let idx = 1;
    const subscribedModes: number[] = [];
    const correlationIds: string[] = [];
    let totalTokensCount = 0;
    let sendError: string | null = null;
    for (const [m, grp] of byMode.entries()) {
      subscribedModes.push(m);
      const corrId = `BNFAGENT${String(idx++).padStart(2, "0")}`;
      correlationIds.push(corrId);
      for (const g of grp) {
        totalTokensCount += g.tokens.length;
      }
      try {
        ws.send(
          JSON.stringify({
            correlationID: corrId,
            action: 1,
            params: { mode: m, tokenList: grp },
          })
        );
      } catch (err) {
        sendError = err instanceof Error ? err.message : String(err);
      }
    }
    if (!store.tokensList.length || totalTokensCount === 0 || sendError) {
      wsLifecycleMachine.markSubscriptionFailed(
        sendError || "Empty SmartAPI token subscription list",
        undefined,
        correlationIds[0]
      );
    } else {
      wsLifecycleMachine.markSubscribed(
        `Subscribed ${subscribedModes.length} mode group(s) (${totalTokensCount} tokens); awaiting first valid mapped tick`,
        undefined,
        {
          correlationId: correlationIds.join(",") || "BNFAGENT01",
          modes: subscribedModes.sort((a, b) => a - b),
          exchangeTokensCount: totalTokensCount,
        }
      );
    }
    transitionFeedState("CONNECTED", "SmartAPI WebSocket connected & subscribed");
    store.streamStatus = {
      state: mapLifecycleToLegacyStreamState(wsLifecycleMachine.getState()),
      ws_lifecycle_state: wsLifecycleMachine.getState(),
      ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
      rest_lifecycle_state: restLifecycleMachine.getState(),
      rest_lifecycle_detail: restLifecycleMachine.getSnapshot(),
      updated_at: new Date().toISOString(),
      modes: subscribedModes.sort((a, b) => a - b),
      mode: subscribedModes.length === 1 ? subscribedModes[0] : subscribedModes,
      token_groups: store.tokensList.length,
      received: count,
      last_tick: store.streamStatus.last_tick || null,
    };
    store.liveStatus = {
      state:
        !store.tokensList.length || totalTokensCount === 0 || sendError
          ? "SUBSCRIPTION_FAILED"
          : "AWAITING_FIRST_TICK",
      ws_lifecycle_state: wsLifecycleMachine.getState(),
      updated_at: new Date().toISOString(),
      market: marketState(new Date(), holidays),
      ticks: { ticks: count, last_tick_at: store.streamStatus.last_tick || null },
      analysis_runs: 1,
      trade_alert_status: mState === "OPEN" ? "NO_VALID_SETUP" : "MARKET_CLOSED",
      options_alert_status: "MONITORING_CE_PE_GREEKS",
    };

    if (liveHeartbeatTimer) clearInterval(liveHeartbeatTimer);
    liveHeartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send("ping");
        } catch {
          // ignore
        }
      }
    }, 25000);
  });

  ws.on("message", (data, isBinary) => {
    const raw = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
      ? Buffer.concat(data)
      : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : String(data);
    processIncomingWsFrame(raw, new Date().toISOString(), {
      isBinary: Boolean(isBinary),
      machine: wsLifecycleMachine,
      database: db,
      countIncrement: () => {
        count += 1;
        return count;
      },
      syncStatus: true,
    });
  });

  ws.on("error", (err) => {
    transitionFeedState("DEGRADED", err.message.slice(0, 160));
    wsLifecycleMachine.markDegraded(err.message.slice(0, 160));
    store.streamStatus = {
      state: "ERROR",
      ws_lifecycle_state: wsLifecycleMachine.getState(),
      ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
      updated_at: new Date().toISOString(),
      error: err.message.slice(0, 200),
      received: count,
    };
  });

  ws.on("close", () => {
    if (liveHeartbeatTimer) {
      clearInterval(liveHeartbeatTimer);
      liveHeartbeatTimer = null;
    }
    transitionFeedState("DISCONNECTED", stopRequested ? "SmartAPI WebSocket stopped" : "SmartAPI WebSocket closed; scheduling reconnect");
    if (!stopRequested) {
      wsLifecycleMachine.markReconnecting(`SmartAPI WebSocket closed; reconnect in ${Math.round(reconnectDelayMs / 1000)}s`);
      store.streamStatus = {
        state: "RECONNECT_WAIT",
        ws_lifecycle_state: wsLifecycleMachine.getState(),
        ws_lifecycle_detail: wsLifecycleMachine.getSnapshot(),
        updated_at: new Date().toISOString(),
        received: count,
        delay_seconds: Math.round(reconnectDelayMs / 1000),
      };
      liveReconnectTimer = setTimeout(() => {
        transitionFeedState("RECOVERING", "Reconnecting SmartAPI WebSocket after wait");
        const nextDelay = Math.min(60000, reconnectDelayMs * 2);
        if (store.hasAutomaticLogin()) {
          ensureSession(false)
            .catch(() => undefined)
            .finally(() => {
              if (!stopRequested) connectWebSocketLoop(nextDelay);
            });
        } else {
          connectWebSocketLoop(nextDelay);
        }
      }, reconnectDelayMs);
    } else {
      wsLifecycleMachine.markDisconnected("SmartAPI WebSocket stopped cleanly");
      syncStreamStatusLifecycle();
    }
  });
}

function startLiveCollector() {
  if (store.streamRunning) return;
  stopRequested = false;
  store.streamRunning = true;

  connectWebSocketLoop(5000);

  if (liveAnalysisTimer) clearInterval(liveAnalysisTimer);
  liveAnalysisTimer = setInterval(async () => {
    if (stopRequested) return;
    try {
      const nowMs = Date.now();
      const { holidays } = loadHolidays();
      const mState = marketState(new Date(nowMs), holidays);
      const lastTickMs = store.streamStatus.last_tick
        ? Date.parse(String(store.streamStatus.last_tick))
        : 0;
      const staleGapMs = mState === "OPEN" ? 10_000 : store.liveLatest.length ? 60_000 : 15_000;
      if (
        lastTickMs > 0 &&
        nowMs - lastTickMs > staleGapMs &&
        (wsLifecycleMachine.getState() === "LIVE_CONFIRMED" || wsLifecycleMachine.getState() === "FIRST_VALID_TICK")
      ) {
        wsLifecycleMachine.markStale(`No valid WS tick for ${Math.round((nowMs - lastTickMs) / 1000)}s`);
        syncStreamStatusLifecycle();
      }
      if ((!lastTickMs || nowMs - lastTickMs > staleGapMs) && nowMs - lastRestPollMs >= staleGapMs) {
        lastRestPollMs = nowMs;
        await pollRestQuoteSnapshot();
      }
      await runLiveAnalysisCycle();
    } catch (err) {
      recordSmartApiError("liveAnalysisLoop", err, "BG");
    }
  }, 5000);
}

function setConnectionStatus(state: string, message: string, extra: Record<string, unknown> = {}) {
  store.connectionStatus = {
    state,
    message,
    updated_at: new Date().toISOString(),
    ...extra,
  };
}

function safeError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err);
  for (const k of [
    "ANGEL_API_KEY",
    "ANGEL_CLIENT_CODE",
    "ANGEL_PIN",
    "ANGEL_TOTP_SECRET",
    "BNF_TELEGRAM_BOT_TOKEN",
  ] as (keyof CredentialsMap)[]) {
    const secret = store.getCred(k);
    if (secret) {
      msg = msg.split(secret).join("[redacted]");
    }
  }
  return msg.replace(/\s+/g, " ").trim().slice(0, 240) || "Error";
}

async function fetchHistoricalWithRetry(
  exchange: string,
  token: string,
  interval: string,
  fromDate: string,
  toDate: string
) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    await new Promise((r) => setTimeout(r, attempt === 0 ? 680 : 1200 * attempt));
    try {
      return await fetchHistoricalCandles(exchange, token, interval, fromDate, toDate);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Historical fetch failed");
}

async function syncSpotHistoryInternal(): Promise<number> {
  const now = new Date();
  let primaryCount = 0;

  for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
    let resolved: { token: string; instrument: string };
    try {
      resolved = await resolveSpotTokenOnly(sym);
    } catch (err) {
      console.warn(`[smartapi] ${sym} spot token lookup skipped:`, safeError(err));
      continue;
    }
    const { token, instrument } = resolved;

    if (sym === "BANKNIFTY") {
      store.historyStatus = {
        state: "FETCHING",
        message: "Downloading multi-timeframe (3m, 5m, 15m, 30m, 1h, 1D, 1W) candles for BANKNIFTY & NIFTY.",
        stage: "historical_candles",
        instrument,
        interval: "MULTI_TIMEFRAME",
        updated_at: new Date().toISOString(),
      };
    }

    const toNow = formatIstQueryDate(now);

    // 1. Fetch 5m (30 calendar days) -> derives 5m, 15m, 30m, 1h cleanly
    try {
      const from5m = formatIstQueryDate(new Date(now.getTime() - 30 * 86400 * 1000));
      const fetched5m = await fetchHistoricalWithRetry("NSE", token, "FIVE_MINUTE", from5m, toNow);
      const rows5m: RawRow[] = fetched5m.candles
        .map((c, idx) => ({
          ...c,
          event_id: `hist:NSE:${token}:5m:${c.timestamp}`,
          raw_ref: `smartapi:hist:NSE:${token}:FIVE_MINUTE`,
          sequence: idx + 1,
          timezone: "Asia/Kolkata",
          method: "BROKER_HISTORICAL_CANDLE",
          quality: "HEALTHY" as const,
          schema_version: "1.0.0",
          instrument,
          asset_class: "SPOT" as const,
          underlying: sym,
          source: "ANGEL_ONE_HISTORICAL",
          evidence: "BROKER_HISTORICAL_CANDLE",
        }))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

      if (rows5m.length) {
        db.saveHistoryCandles(instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL", fetched5m.received_at, rows5m);
        store.setMtfHistory(instrument, "5m", rows5m);
        store.setMtfHistory(instrument, "15m", resampleBars(rows5m, 15));
        store.setMtfHistory(instrument, "30m", resampleBars(rows5m, 30));
        store.setMtfHistory(instrument, "1h", resampleBars(rows5m, 60));
        store.setMtfHistory(instrument, "4h", resampleBars(rows5m, 240));

        if (sym === "BANKNIFTY") {
          primaryCount = rows5m.length;
          store.ingestCandlesToPipeline(rows5m, true);
          store.historyPayload = {
            source: "ANGEL_ONE_HISTORICAL",
            instrument,
            interval: "FIVE_MINUTE",
            fromdate: from5m,
            todate: toNow,
            fetched_at: fetched5m.received_at,
            candles: rows5m,
          };
        }
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 5m spot history skipped:`, safeError(err));
    }

    // 1b. Fetch 1m Spot (2 calendar days) for checklist §8 1m coverage
    try {
      const from1m = formatIstQueryDate(new Date(now.getTime() - 2 * 86400 * 1000));
      const fetched1m = await fetchHistoricalWithRetry("NSE", token, "ONE_MINUTE", from1m, toNow);
      const rows1m: RawRow[] = fetched1m.candles
        .map((c, idx) => ({
          ...c,
          event_id: `hist:NSE:${token}:1m:${c.timestamp}`,
          raw_ref: `smartapi:hist:NSE:${token}:ONE_MINUTE`,
          sequence: idx + 1,
          timezone: "Asia/Kolkata",
          method: "BROKER_HISTORICAL_CANDLE",
          quality: "HEALTHY" as const,
          schema_version: "1.0.0",
          instrument,
          asset_class: "SPOT" as const,
          underlying: sym,
          source: "ANGEL_ONE_HISTORICAL",
          evidence: "BROKER_HISTORICAL_CANDLE",
        }))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      if (rows1m.length) {
        db.saveHistoryCandles(instrument, "ONE_MINUTE", "ANGEL_ONE_HISTORICAL", fetched1m.received_at, rows1m);
        store.setMtfHistory(instrument, "1m", rows1m);
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 1m spot history skipped:`, safeError(err));
    }

    // 2. Fetch 3m (10 calendar days)
    try {
      const from3m = formatIstQueryDate(new Date(now.getTime() - 10 * 86400 * 1000));
      const fetched3m = await fetchHistoricalWithRetry("NSE", token, "THREE_MINUTE", from3m, toNow);
      const rows3m: RawRow[] = fetched3m.candles
        .map((c, idx) => ({
          ...c,
          event_id: `hist:NSE:${token}:3m:${c.timestamp}`,
          raw_ref: `smartapi:hist:NSE:${token}:THREE_MINUTE`,
          sequence: idx + 1,
          timezone: "Asia/Kolkata",
          method: "BROKER_HISTORICAL_CANDLE",
          quality: "HEALTHY" as const,
          schema_version: "1.0.0",
          instrument,
          asset_class: "SPOT" as const,
          underlying: sym,
          source: "ANGEL_ONE_HISTORICAL",
          evidence: "BROKER_HISTORICAL_CANDLE",
        }))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      if (rows3m.length) {
        db.saveHistoryCandles(instrument, "THREE_MINUTE", "ANGEL_ONE_HISTORICAL", fetched3m.received_at, rows3m);
        store.setMtfHistory(instrument, "3m", rows3m);
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 3m spot history skipped:`, safeError(err));
    }

    // 3. Fetch 1D (365 calendar days) -> derives 1D and 1W
    try {
      const from1d = formatIstQueryDate(new Date(now.getTime() - 365 * 86400 * 1000));
      const fetched1d = await fetchHistoricalWithRetry("NSE", token, "ONE_DAY", from1d, toNow);
      const rows1d: RawRow[] = fetched1d.candles
        .map((c, idx) => ({
          ...c,
          event_id: `hist:NSE:${token}:1d:${c.timestamp}`,
          raw_ref: `smartapi:hist:NSE:${token}:ONE_DAY`,
          sequence: idx + 1,
          timezone: "Asia/Kolkata",
          method: "BROKER_HISTORICAL_CANDLE",
          quality: "HEALTHY" as const,
          schema_version: "1.0.0",
          instrument,
          asset_class: "SPOT" as const,
          underlying: sym,
          source: "ANGEL_ONE_HISTORICAL",
          evidence: "BROKER_HISTORICAL_CANDLE",
        }))
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      if (rows1d.length) {
        db.saveHistoryCandles(instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL", fetched1d.received_at, rows1d);
        store.setMtfHistory(instrument, "1D", rows1d);
        store.setMtfHistory(instrument, "1W", resampleBars(rows1d, 7 * 24 * 60));
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 1D spot history skipped:`, safeError(err));
    }
  }

  if (!primaryCount && !store.historyPayload?.candles?.length) {
    throw new Error("Angel One returned no historical BANKNIFTY candles for this range.");
  }

  const latest = store.historyPayload?.candles[store.historyPayload.candles.length - 1]?.timestamp || null;
  store.historyStatus = {
    state: "READY",
    message: "Multi-timeframe candles (1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W) loaded for BANKNIFTY & NIFTY.",
    stage: "complete",
    candle_count: primaryCount || store.historyPayload?.candles.length || 0,
    latest_candle: latest,
    instrument: "BANKNIFTY-SPOT",
    interval: "MULTI_TIMEFRAME",
    fetched_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  db.setKv("history_status", store.historyStatus);
  try {
    store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m", true);
    store.syncScenariosFromHistoryAndLive("NIFTY", "5m", true);
  } catch {
    // non-fatal
  }
  return primaryCount;
}

async function bootstrapFuturesHistoryInternal(): Promise<void> {
  const now = new Date();
  const toDate = formatIstQueryDate(now);
  for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
    const futEntry = Object.entries(store.instrumentMap).find(
      ([, meta]) =>
        meta.asset_class === "FUTURES" &&
        meta.underlying === sym &&
        !meta.instrument.includes("-FUT-NEXT-")
    );
    if (!futEntry) continue;
    const [key, meta] = futEntry;
    const [exchange, token] = key.split(":", 2);
    if (!exchange || !token) continue;

    // 5m Futures history (14 days -> 5m, 15m, 30m, 1h)
    try {
      const from5m = formatIstQueryDate(new Date(now.getTime() - 14 * 86400 * 1000));
      const fetched5m = await fetchHistoricalWithRetry(exchange, token, "FIVE_MINUTE", from5m, toDate);
      if (fetched5m.candles.length) {
        const rows: RawRow[] = fetched5m.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:5m:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:FIVE_MINUTE`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "FUTURES" as const,
            underlying: sym,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_FUTURES",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL_FUTURES", fetched5m.received_at, rows);
        store.setMtfHistory(meta.instrument, "5m", rows);
        store.setMtfHistory(meta.instrument, "15m", resampleBars(rows, 15));
        store.setMtfHistory(meta.instrument, "30m", resampleBars(rows, 30));
        store.setMtfHistory(meta.instrument, "1h", resampleBars(rows, 60));
        store.setMtfHistory(meta.instrument, "4h", resampleBars(rows, 240));
        if (sym === "BANKNIFTY") {
          store.futuresHistoryCandles = rows.slice(-400);
          db.setKv("futures_history_candles", store.futuresHistoryCandles);
        }
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 5m futures bootstrap skipped:`, safeError(err));
    }

    // 1m Futures history (2 days)
    try {
      const from1m = formatIstQueryDate(new Date(now.getTime() - 2 * 86400 * 1000));
      const fetched1m = await fetchHistoricalWithRetry(exchange, token, "ONE_MINUTE", from1m, toDate);
      if (fetched1m.candles.length) {
        const rows1m: RawRow[] = fetched1m.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:1m:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:ONE_MINUTE`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "FUTURES" as const,
            underlying: sym,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_FUTURES",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "ONE_MINUTE", "ANGEL_ONE_HISTORICAL_FUTURES", fetched1m.received_at, rows1m);
        store.setMtfHistory(meta.instrument, "1m", rows1m);
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 1m futures bootstrap skipped:`, safeError(err));
    }

    // 3m Futures history (7 days)
    try {
      const from3m = formatIstQueryDate(new Date(now.getTime() - 7 * 86400 * 1000));
      const fetched3m = await fetchHistoricalWithRetry(exchange, token, "THREE_MINUTE", from3m, toDate);
      if (fetched3m.candles.length) {
        const rows3: RawRow[] = fetched3m.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:3m:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:THREE_MINUTE`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "FUTURES" as const,
            underlying: sym,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_FUTURES",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "THREE_MINUTE", "ANGEL_ONE_HISTORICAL_FUTURES", fetched3m.received_at, rows3);
        store.setMtfHistory(meta.instrument, "3m", rows3);
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 3m futures bootstrap skipped:`, safeError(err));
    }

    // 1D Futures history (120 days -> 1D and 1W)
    try {
      const from1d = formatIstQueryDate(new Date(now.getTime() - 120 * 86400 * 1000));
      const fetched1d = await fetchHistoricalWithRetry(exchange, token, "ONE_DAY", from1d, toDate);
      if (fetched1d.candles.length) {
        const rows1d: RawRow[] = fetched1d.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:1d:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:ONE_DAY`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "FUTURES" as const,
            underlying: sym,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_FUTURES",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL_FUTURES", fetched1d.received_at, rows1d);
        store.setMtfHistory(meta.instrument, "1D", rows1d);
        store.setMtfHistory(meta.instrument, "1W", resampleBars(rows1d, 7 * 24 * 60));
      }
    } catch (err) {
      console.warn(`[smartapi] ${sym} 1D futures bootstrap skipped:`, safeError(err));
    }

    // Next-Month Futures contract (5m 14d + 1D 120d) for calendar spread & rollover continuity
    const nextFutEntry = Object.entries(store.instrumentMap).find(
      ([, m]) => m.asset_class === "FUTURES" && m.underlying === sym && m.instrument.includes("-FUT-NEXT-")
    );
    if (nextFutEntry) {
      const [nextKey, nextMeta] = nextFutEntry;
      const [nExch, nTok] = nextKey.split(":", 2);
      if (nExch && nTok) {
        try {
          const from5m = formatIstQueryDate(new Date(now.getTime() - 14 * 86400 * 1000));
          const nf5 = await fetchHistoricalWithRetry(nExch, nTok, "FIVE_MINUTE", from5m, toDate);
          if (nf5.candles.length) {
            const rows: RawRow[] = nf5.candles
              .map((c, idx) => ({
                ...c,
                event_id: `hist:${nExch}:${nTok}:5m:${c.timestamp}`,
                raw_ref: `smartapi:hist:${nExch}:${nTok}:FIVE_MINUTE`,
                sequence: idx + 1,
                timezone: "Asia/Kolkata",
                method: "BROKER_HISTORICAL_CANDLE",
                quality: "HEALTHY" as const,
                schema_version: "1.0.0",
                instrument: nextMeta.instrument,
                asset_class: "FUTURES" as const,
                underlying: sym,
                expiry: nextMeta.expiry ?? null,
                source: "ANGEL_ONE_HISTORICAL_FUTURES",
                evidence: "BROKER_HISTORICAL_CANDLE",
              }))
              .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
            db.saveHistoryCandles(nextMeta.instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL_FUTURES", nf5.received_at, rows);
            store.setMtfHistory(nextMeta.instrument, "5m", rows);
            store.setMtfHistory(nextMeta.instrument, "15m", resampleBars(rows, 15));
            store.setMtfHistory(nextMeta.instrument, "30m", resampleBars(rows, 30));
            store.setMtfHistory(nextMeta.instrument, "1h", resampleBars(rows, 60));
            store.setMtfHistory(nextMeta.instrument, "4h", resampleBars(rows, 240));
          }
        } catch (err) {
          console.warn(`[smartapi] ${sym} 5m next-month futures skipped:`, safeError(err));
        }
        try {
          const from1d = formatIstQueryDate(new Date(now.getTime() - 120 * 86400 * 1000));
          const nf1d = await fetchHistoricalWithRetry(nExch, nTok, "ONE_DAY", from1d, toDate);
          if (nf1d.candles.length) {
            const rows: RawRow[] = nf1d.candles
              .map((c, idx) => ({
                ...c,
                event_id: `hist:${nExch}:${nTok}:1d:${c.timestamp}`,
                raw_ref: `smartapi:hist:${nExch}:${nTok}:ONE_DAY`,
                sequence: idx + 1,
                timezone: "Asia/Kolkata",
                method: "BROKER_HISTORICAL_CANDLE",
                quality: "HEALTHY" as const,
                schema_version: "1.0.0",
                instrument: nextMeta.instrument,
                asset_class: "FUTURES" as const,
                underlying: sym,
                expiry: nextMeta.expiry ?? null,
                source: "ANGEL_ONE_HISTORICAL_FUTURES",
                evidence: "BROKER_HISTORICAL_CANDLE",
              }))
              .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
            db.saveHistoryCandles(nextMeta.instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL_FUTURES", nf1d.received_at, rows);
            store.setMtfHistory(nextMeta.instrument, "1D", rows);
            store.setMtfHistory(nextMeta.instrument, "1W", resampleBars(rows, 7 * 24 * 60));
          }
        } catch (err) {
          console.warn(`[smartapi] ${sym} 1D next-month futures skipped:`, safeError(err));
        }
      }
    }
  }
  try {
    store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m", true);
    store.syncScenariosFromHistoryAndLive("NIFTY", "5m", true);
  } catch {
    // non-fatal
  }
}

async function syncOptionsHistoryInternal(): Promise<number> {
  const now = new Date();
  const toDate = formatIstQueryDate(now);
  const from5m = formatIstQueryDate(new Date(now.getTime() - 5 * 86400 * 1000));
  const from1d = formatIstQueryDate(new Date(now.getTime() - 21 * 86400 * 1000));
  let syncedContracts = 0;

  for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
    const spotHist = store.getBarsForTimeframe(sym, "SPOT", "5m");
    const spotQuote = store.liveLatest.find((q) => q.instrument === `${sym}-SPOT`);
    const spotLtp = spotQuote ? Number(spotQuote.last_price) : spotHist.length ? spotHist[spotHist.length - 1].close : null;

    const allOptEntries = Object.entries(store.instrumentMap).filter(
      ([, m]) => m.asset_class === "OPTIONS" && m.underlying === sym && m.strike != null
    );
    const strikes = Array.from(new Set(allOptEntries.map(([, m]) => m.strike as number))).sort((a, b) => a - b);
    if (!strikes.length) continue;

    let centerIdx = Math.floor(strikes.length / 2);
    if (spotLtp != null) {
      let bestDiff = Infinity;
      strikes.forEach((s, idx) => {
        const diff = Math.abs(s - spotLtp);
        if (diff < bestDiff) {
          bestDiff = diff;
          centerIdx = idx;
        }
      });
    }
    const targetStrikes = new Set(strikes.slice(Math.max(0, centerIdx - 2), centerIdx + 3));
    const chosen = allOptEntries.filter(([, m]) => targetStrikes.has(m.strike as number));

    for (const [key, meta] of chosen) {
      const [exchange, token] = key.split(":", 2);
      if (!exchange || !token) continue;
      store.historyStatus = {
        state: "FETCHING",
        message: `Syncing options history (${meta.instrument}) for ${sym} ATM ±2 strikes.`,
        stage: "options_history",
        instrument: meta.instrument,
        interval: "FIVE_MINUTE",
        updated_at: new Date().toISOString(),
      };
      try {
        const f5 = await fetchHistoricalWithRetry(exchange, token, "FIVE_MINUTE", from5m, toDate);
        if (f5.candles.length) {
          const rows: RawRow[] = f5.candles
            .map((c, idx) => ({
              ...c,
              event_id: `hist:${exchange}:${token}:5m:${c.timestamp}`,
              raw_ref: `smartapi:hist:${exchange}:${token}:FIVE_MINUTE`,
              sequence: idx + 1,
              timezone: "Asia/Kolkata",
              method: "BROKER_HISTORICAL_CANDLE",
              quality: "HEALTHY" as const,
              schema_version: "1.0.0",
              instrument: meta.instrument,
              asset_class: "OPTIONS" as const,
              underlying: sym,
              expiry: meta.expiry ?? null,
              strike: meta.strike ?? null,
              option_type: meta.option_type ?? null,
              source: "ANGEL_ONE_HISTORICAL_OPTIONS",
              evidence: "BROKER_HISTORICAL_CANDLE",
            }))
            .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
          db.saveHistoryCandles(meta.instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL_OPTIONS", f5.received_at, rows);
          store.setMtfHistory(meta.instrument, "5m", rows);
          store.setMtfHistory(meta.instrument, "15m", resampleBars(rows, 15));
          store.setMtfHistory(meta.instrument, "30m", resampleBars(rows, 30));
          store.setMtfHistory(meta.instrument, "1h", resampleBars(rows, 60));
          syncedContracts++;
        }
      } catch (err) {
        console.warn(`[smartapi] ${meta.instrument} 5m option history skipped:`, safeError(err));
      }

      try {
        const f1d = await fetchHistoricalWithRetry(exchange, token, "ONE_DAY", from1d, toDate);
        if (f1d.candles.length) {
          const rows1d: RawRow[] = f1d.candles
            .map((c, idx) => ({
              ...c,
              event_id: `hist:${exchange}:${token}:1d:${c.timestamp}`,
              raw_ref: `smartapi:hist:${exchange}:${token}:ONE_DAY`,
              sequence: idx + 1,
              timezone: "Asia/Kolkata",
              method: "BROKER_HISTORICAL_CANDLE",
              quality: "HEALTHY" as const,
              schema_version: "1.0.0",
              instrument: meta.instrument,
              asset_class: "OPTIONS" as const,
              underlying: sym,
              expiry: meta.expiry ?? null,
              strike: meta.strike ?? null,
              option_type: meta.option_type ?? null,
              source: "ANGEL_ONE_HISTORICAL_OPTIONS",
              evidence: "BROKER_HISTORICAL_CANDLE",
            }))
            .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
          db.saveHistoryCandles(meta.instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL_OPTIONS", f1d.received_at, rows1d);
          store.setMtfHistory(meta.instrument, "1D", rows1d);
        }
      } catch (err) {
        console.warn(`[smartapi] ${meta.instrument} 1D option history skipped:`, safeError(err));
      }
    }
  }
  return syncedContracts;
}

async function syncStocksHistoryInternal(): Promise<number> {
  const hasAnyEq = Object.values(store.instrumentMap).some((m) => m.asset_class === "EQUITY");
  if (!hasAnyEq) {
    const master = await getInstrumentMaster();
    const { eqEntries } = resolveEquityStocksFromMaster(master);
    store.instrumentMap = { ...store.instrumentMap, ...eqEntries };
    try {
      fs.mkdirSync(path.join(ROOT, "config"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, "config/smartapi_instruments.json"), JSON.stringify(store.instrumentMap, null, 2));
    } catch {
      // ignore
    }
  }

  const now = new Date();
  const toDate = formatIstQueryDate(now);
  const from5m = formatIstQueryDate(new Date(now.getTime() - 10 * 86400 * 1000));
  const from1d = formatIstQueryDate(new Date(now.getTime() - 120 * 86400 * 1000));
  let syncedStocks = 0;

  const eqEntries = Object.entries(store.instrumentMap).filter(([, m]) => m.asset_class === "EQUITY");
  for (const [key, meta] of eqEntries) {
    const [exchange, token] = key.split(":", 2);
    if (!exchange || !token) continue;
    store.historyStatus = {
      state: "FETCHING",
      message: `Syncing NSE constituent equity history (${meta.instrument}).`,
      stage: "stocks_history",
      instrument: meta.instrument,
      interval: "FIVE_MINUTE",
      updated_at: new Date().toISOString(),
    };
    try {
      const f5 = await fetchHistoricalWithRetry(exchange, token, "FIVE_MINUTE", from5m, toDate);
      if (f5.candles.length) {
        const rows5: RawRow[] = f5.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:5m:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:FIVE_MINUTE`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "EQUITY" as const,
            underlying: meta.underlying,
            source: "ANGEL_ONE_HISTORICAL_EQUITY",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL_EQUITY", f5.received_at, rows5);
        store.setMtfHistory(meta.instrument, "5m", rows5);
        store.setMtfHistory(meta.instrument, "15m", resampleBars(rows5, 15));
        store.setMtfHistory(meta.instrument, "30m", resampleBars(rows5, 30));
        store.setMtfHistory(meta.instrument, "1h", resampleBars(rows5, 60));
        store.setMtfHistory(meta.instrument, "4h", resampleBars(rows5, 240));
        syncedStocks++;
      }
    } catch (err) {
      console.warn(`[smartapi] ${meta.instrument} 5m equity history skipped:`, safeError(err));
    }

    try {
      const f1d = await fetchHistoricalWithRetry(exchange, token, "ONE_DAY", from1d, toDate);
      if (f1d.candles.length) {
        const rows1d: RawRow[] = f1d.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:1d:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:ONE_DAY`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            instrument: meta.instrument,
            asset_class: "EQUITY" as const,
            underlying: meta.underlying,
            source: "ANGEL_ONE_HISTORICAL_EQUITY",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL_EQUITY", f1d.received_at, rows1d);
        store.setMtfHistory(meta.instrument, "1D", rows1d);
        store.setMtfHistory(meta.instrument, "1W", resampleBars(rows1d, 7 * 24 * 60));
      }
    } catch (err) {
      console.warn(`[smartapi] ${meta.instrument} 1D equity history skipped:`, safeError(err));
    }
  }
  try {
    store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m", true);
  } catch {
    // non-fatal
  }
  return syncedStocks;
}

export async function refreshAllOptionGreeks(): Promise<Record<string, unknown>> {
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const allContracts: Array<Record<string, unknown>> = [];
  const refreshedExpiries: Record<string, string> = {};

  for (const sym of ["BANKNIFTY", "NIFTY"] as UnderlyingSymbol[]) {
    const expiries = Array.from(
      new Set(
        Object.values(store.instrumentMap)
          .filter((item) => item.asset_class === "OPTIONS" && item.underlying === sym && item.expiry)
          .map((item) => item.expiry as string)
      )
    ).sort();
    if (!expiries.length) continue;
    const [yyyy, mm, dd] = expiries[0].split("-");
    const expiry = `${dd}${months[Number(mm) - 1]}${yyyy}`;
    refreshedExpiries[sym] = expiry;
    await new Promise((r) => setTimeout(r, 320));
    const snapshot = await fetchOptionGreeks(sym, expiry);
    for (const c of snapshot.contracts) {
      allContracts.push({ ...c, underlying: sym, expiry });
    }
  }

  if (!allContracts.length) {
    throw new SmartAPIError("Connect Angel One and load BANKNIFTY/NIFTY options first.");
  }

  const result = {
    state: "AVAILABLE",
    source: "ANGEL_ONE_OPTION_GREEKS_API",
    evidence: "BROKER_OBSERVED_GREEKS",
    underlying: "BANKNIFTY & NIFTY",
    expiries: refreshedExpiries,
    received_at: new Date().toISOString(),
    contracts: allContracts,
  };
  store.greeksSnapshot = result;
  db.setKv("greeks_snapshot", result);
  return result;
}

export function startConnectionWorker(
  credentials: Partial<CredentialsMap>,
  atm: number | null,
  strikesEachSide: number,
  persist: boolean
) {
  if (store.connectionWorkerInFlight) {
    throw new Error("A dashboard connection attempt is already in progress.");
  }
  if (store.brokerOperationInFlight) {
    throw new Error("Another Angel One dashboard request is already in progress.");
  }
  if (store.streamRunning) {
    stopLiveCollector();
  }

  store.userStopped = false;
  store.brokerOperationInFlight = true;
  store.connectionWorkerInFlight = true;
  if (persist) {
    store.saveCredentials(credentials);
  }
  setConnectionStatus("PREPARING", "Credentials saved locally. Starting Angel One verification.", {
    stage: "preparing",
  });

  (async () => {
    let stage = "authentication";
    try {
      setConnectionStatus(
        "AUTHENTICATING",
        "Authenticating with Angel One using API Key, Client ID, PIN & TOTP.",
        { stage }
      );
      await ensureSession(true);

      const profile = await getProfile();
      stage = "instrument_setup";
      setConnectionStatus(
        "SYNCING_INSTRUMENTS",
        "Downloading official BANKNIFTY instrument master.",
        { stage: "instrument_master" }
      );
      const subscriptions = await setupInstrumentsFromMaster(atm, strikesEachSide);

      stage = "connection_check";
      setConnectionStatus(
        "VERIFYING",
        "Fetching initial Angel One quote snapshot and starting tick-by-tick WebSocket stream.",
        { stage, subscriptions }
      );

      let quoteOk = false;
      try {
        const fetchedCount = await pollRestQuoteSnapshot();
        quoteOk = fetchedCount > 0;
      } catch {
        quoteOk = false;
      }

      // Refresh Option Greeks cleanly in the background if not yet cached
      if (!Array.isArray(store.greeksSnapshot?.contracts) || !store.greeksSnapshot.contracts.length) {
        refreshAllOptionGreeks().catch(() => {
          // non-fatal
        });
      }

      // Start tick-by-tick WebSocket collector IMMEDIATELY without blocking on historical HTTP backfills
      stage = "live_worker";
      startLiveCollector();
      runLiveAnalysisCycle().catch(() => {
        // non-fatal initial cycle
      });

      setConnectionStatus(
        "LIVE_STARTED",
        `Connected as ${String(profile.name || profile.clientcode || store.getCred("ANGEL_CLIENT_CODE"))}. Tick-by-tick WebSocket & REST quote stream active.`,
        {
          stage,
          subscriptions,
          checks: {
            session: true,
            rest_profile: true,
            rest_quote: quoteOk,
            websocket: true,
          },
          pid: process.pid,
        }
      );

      // Background non-blocking historical backfill (Futures, Spot MTF, Options ATM±2, Constituent Cash Equities)
      void (async () => {
        try {
          if (!store.futuresHistoryCandles.length) {
            await bootstrapFuturesHistoryInternal().catch(() => {
              // non-fatal
            });
          }
          if (!store.historyPayload?.candles?.length || !store.mtfHistory["NIFTY-SPOT"]?.["5m"]?.length) {
            await syncSpotHistoryInternal().catch(() => {
              // non-fatal
            });
          }
          const existingSeries = db.listAvailableHistorySeries();
          const hasOptionsHist = existingSeries.some((s) => s.instrument.includes("-CE-") || s.instrument.includes("-PE-"));
          const hasEqDailyHist = existingSeries.some(
            (s) => s.instrument.endsWith("-EQ") && (s.interval === "ONE_DAY" || s.interval === "1D")
          );
          let syncedAny = false;
          if (!hasOptionsHist) {
            await syncOptionsHistoryInternal().catch(() => 0);
            syncedAny = true;
          }
          if (!hasEqDailyHist) {
            await syncStocksHistoryInternal().catch(() => 0);
            syncedAny = true;
          }
          if (syncedAny) {
            store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m", true);
            store.syncScenariosFromHistoryAndLive("NIFTY", "5m", true);
            store.runComprehensiveScenarioSuite(true);
          }
        } catch {
          // non-fatal background backfill
        }
      })();
    } catch (err) {
      setConnectionStatus(
        "CONNECTION_FAILED",
        `${stage.replace(/_/g, " ")} failed: ${safeError(err)}`,
        { stage }
      );
    } finally {
      store.connectionWorkerInFlight = false;
      store.brokerOperationInFlight = false;
    }
  })();

  return { state: "PREPARING", message: "Setup started; follow progress in the dashboard." };
}

async function syncMcxHistoryInternal(): Promise<number> {
  const hasAnyMcx = Object.values(store.instrumentMap).some((m) => m.asset_class === "COMMODITY");
  if (!hasAnyMcx) {
    const master = await getInstrumentMaster();
    const { mcxEntries, contracts } = resolveMcxContractsFromMaster(master, store.mcxContracts);
    if (contracts.length) {
      store.mcxContracts = contracts;
      db.saveMcxContracts(contracts);
    }
    store.instrumentMap = { ...store.instrumentMap, ...mcxEntries };
    try {
      fs.mkdirSync(path.join(ROOT, "config"), { recursive: true });
      fs.writeFileSync(path.join(ROOT, "config/smartapi_instruments.json"), JSON.stringify(store.instrumentMap, null, 2));
    } catch {
      // ignore disk cache error
    }
  }

  const now = new Date();
  const toDate = formatIstQueryDate(now);
  const from5m = formatIstQueryDate(new Date(now.getTime() - 10 * 86400 * 1000));
  const from1d = formatIstQueryDate(new Date(now.getTime() - 120 * 86400 * 1000));
  let syncedContracts = 0;

  const mcxEntries = Object.entries(store.instrumentMap).filter(([, m]) => m.asset_class === "COMMODITY");
  for (const [key, meta] of mcxEntries) {
    const [exchange, token] = key.split(":", 2);
    if (!exchange || !token) continue;
    store.historyStatus = {
      state: "FETCHING",
      message: `Syncing MCX commodity history (${meta.instrument}).`,
      stage: "mcx_history",
      instrument: meta.instrument,
      interval: "FIVE_MINUTE",
      updated_at: new Date().toISOString(),
    };
    try {
      const f5 = await fetchHistoricalWithRetry(exchange, token, "FIVE_MINUTE", from5m, toDate);
      if (f5.candles.length) {
        const rows5: RawRow[] = f5.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:5m:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:FIVE_MINUTE`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            exchange: "MCX",
            instrument: meta.instrument,
            asset_class: "COMMODITY" as const,
            underlying: meta.underlying,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_MCX",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "FIVE_MINUTE", "ANGEL_ONE_HISTORICAL_MCX", f5.received_at, rows5);
        store.setMtfHistory(meta.instrument, "5m", rows5);
        store.setMtfHistory(meta.instrument, "15m", resampleBars(rows5, 15));
        store.setMtfHistory(meta.instrument, "30m", resampleBars(rows5, 30));
        store.setMtfHistory(meta.instrument, "1h", resampleBars(rows5, 60));
        store.setMtfHistory(meta.instrument, "4h", resampleBars(rows5, 240));
        syncedContracts++;
      }
    } catch (err) {
      console.warn(`[smartapi] ${meta.instrument} 5m MCX history skipped:`, safeError(err));
    }

    try {
      const f1d = await fetchHistoricalWithRetry(exchange, token, "ONE_DAY", from1d, toDate);
      if (f1d.candles.length) {
        const rows1d: RawRow[] = f1d.candles
          .map((c, idx) => ({
            ...c,
            event_id: `hist:${exchange}:${token}:1d:${c.timestamp}`,
            raw_ref: `smartapi:hist:${exchange}:${token}:ONE_DAY`,
            sequence: idx + 1,
            timezone: "Asia/Kolkata",
            method: "BROKER_HISTORICAL_CANDLE",
            quality: "HEALTHY" as const,
            schema_version: "1.0.0",
            exchange: "MCX",
            instrument: meta.instrument,
            asset_class: "COMMODITY" as const,
            underlying: meta.underlying,
            expiry: meta.expiry ?? null,
            source: "ANGEL_ONE_HISTORICAL_MCX",
            evidence: "BROKER_HISTORICAL_CANDLE",
          }))
          .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
        db.saveHistoryCandles(meta.instrument, "ONE_DAY", "ANGEL_ONE_HISTORICAL_MCX", f1d.received_at, rows1d);
        store.setMtfHistory(meta.instrument, "1D", rows1d);
        store.setMtfHistory(meta.instrument, "1W", resampleBars(rows1d, 7 * 24 * 60));
      }
    } catch (err) {
      console.warn(`[smartapi] ${meta.instrument} 1D MCX history skipped:`, safeError(err));
    }
  }
  return syncedContracts;
}

export type HistorySyncScope = "ALL" | "SPOT" | "FUTURES" | "OPTIONS" | "STOCKS" | "MCX";

export function startHistorySyncWorker(scope: HistorySyncScope = "ALL") {
  if (store.historyWorkerInFlight) {
    throw new Error("Historical data sync is already running.");
  }
  if (store.brokerOperationInFlight) {
    throw new Error("Another Angel One dashboard request is already in progress.");
  }
  if (!store.credentialsConfigured()) {
    const err = new Error("Save Angel One credentials in Settings before syncing history.");
    err.name = "ValidationError";
    throw err;
  }

  store.brokerOperationInFlight = true;
  store.historyWorkerInFlight = true;
  store.historyStatus = {
    state: "PREPARING",
    message: `Preparing local Angel One session for historical download (scope: ${scope}).`,
    stage: "preparing",
    updated_at: new Date().toISOString(),
  };

  (async () => {
    let stage = "credentials";
    try {
      stage = "authentication";
      await ensureSession();
      const hasFnoMap = Object.values(store.instrumentMap).some(
        (m) => m.asset_class === "FUTURES" || m.asset_class === "OPTIONS"
      );
      if (!hasFnoMap && scope !== "STOCKS" && scope !== "MCX") {
        stage = "instrument_setup";
        await setupInstrumentsFromMaster(null, 7);
      }
      stage = "historical_candles";
      let optsCount = 0;
      let stocksCount = 0;
      let mcxCount = 0;
      if (scope === "ALL" || scope === "SPOT") {
        await syncSpotHistoryInternal();
      }
      if (scope === "ALL" || scope === "FUTURES") {
        await bootstrapFuturesHistoryInternal();
      }
      if (scope === "ALL" || scope === "OPTIONS") {
        optsCount = await syncOptionsHistoryInternal();
      }
      if (scope === "ALL" || scope === "STOCKS") {
        stocksCount = await syncStocksHistoryInternal();
      }
      if (scope === "ALL" || scope === "MCX") {
        mcxCount = await syncMcxHistoryInternal();
      }
      const prevCandles = store.historyPayload?.candles?.length || 0;
      const latest = store.historyPayload?.candles[prevCandles - 1]?.timestamp || new Date().toISOString();
      store.syncScenariosFromHistoryAndLive("BANKNIFTY", "5m", true);
      store.syncScenariosFromHistoryAndLive("NIFTY", "5m", true);
      store.runComprehensiveScenarioSuite(true);
      store.historyStatus = {
        state: "READY",
        message: `Synced historical scope ${scope}${optsCount ? ` · ${optsCount} options` : ""}${stocksCount ? ` · ${stocksCount} stocks` : ""}${mcxCount ? ` · ${mcxCount} MCX` : ""}.`,
        stage: "complete",
        candle_count: prevCandles,
        latest_candle: latest,
        instrument: "BANKNIFTY-SPOT",
        interval: "MULTI_TIMEFRAME",
        fetched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      db.setKv("history_status", store.historyStatus);
    } catch (err) {
      store.historyStatus = {
        state: "FAILED",
        message: `Historical sync failed at ${stage}: ${safeError(err)}`,
        stage,
        updated_at: new Date().toISOString(),
      };
      db.setKv("history_status", store.historyStatus);
    } finally {
      store.historyWorkerInFlight = false;
      store.brokerOperationInFlight = false;
    }
  })();

  return { state: "PREPARING", scope, message: `Historical sync (${scope}) started.` };
}

export function startStockSyncWorker() {
  return startHistorySyncWorker("STOCKS");
}

export function startMcxSyncWorker() {
  return startHistorySyncWorker("MCX");
}
