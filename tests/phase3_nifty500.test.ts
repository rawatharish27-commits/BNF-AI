import assert from "node:assert/strict";
import test from "node:test";
import { resolveEquityStocksFromMaster } from "../src/smartapi.js";
import {
  buildDefaultNifty500Universe,
  buildNifty500CoverageAndBreadth,
  normalizeNifty500Member,
  validateAndNormalizeNifty500Members,
} from "../src/universe_master.js";
import type { Nifty500MemberRecord, RawRow, SubscriptionCoverageSummary } from "../src/types.js";

test("Phase 3.1: Default NIFTY 500 universe resolves exactly 500 unique active members with explicit PROXY disclosure", () => {
  const members = buildDefaultNifty500Universe();
  assert.equal(members.length, 500);
  const uniqueSyms = new Set(members.map((m) => m.nse_symbol));
  assert.equal(uniqueSyms.size, 500);
  assert.ok(members.every((m) => m.instrument_status === "ACTIVE" && m.weight_source === "PROXY"));
});

test("Phase 3.2: Sector breadth, weighted/unweighted breadth, relative strength, and non-claimed equity depth reconcile", () => {
  const members: Nifty500MemberRecord[] = [
    normalizeNifty500Member({ symbol: "HDFCBANK", sector: "Financial Services", index_weight_pct: 8.5, weight_source: "OFFICIAL", source: "NSE_INDICES_OFFICIAL_TEST", smartapi_token: "1333" }, 0),
    normalizeNifty500Member({ symbol: "ICICIBANK", sector: "Financial Services", index_weight_pct: 6.2, weight_source: "OFFICIAL", source: "NSE_INDICES_OFFICIAL_TEST", smartapi_token: "4963" }, 1),
    normalizeNifty500Member({ symbol: "TCS", sector: "Information Technology", index_weight_pct: 4.5, weight_source: "OFFICIAL", source: "NSE_INDICES_OFFICIAL_TEST", smartapi_token: "11536" }, 2),
    normalizeNifty500Member({ symbol: "INFY", sector: "Information Technology", index_weight_pct: 4.1, weight_source: "OFFICIAL", source: "NSE_INDICES_OFFICIAL_TEST", smartapi_token: null }, 3),
  ];
  const nowIso = new Date().toISOString();
  const liveLatest = [
    { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", last_price: 1740, volume: 120000, receive_time: nowIso },
    { instrument: "ICICIBANK-EQ", asset_class: "EQUITY", last_price: 1310, volume: 95000, receive_time: nowIso },
    { instrument: "TCS-EQ", asset_class: "EQUITY", last_price: 4120, volume: 45000, receive_time: nowIso },
  ];
  const make1d = (inst: string, prev: number, cur: number): RawRow[] => [
    { instrument: inst, asset_class: "EQUITY", timestamp: "2026-12-15T09:15:00.000Z", open: prev, high: prev, low: prev, close: prev, volume: 1000 },
    { instrument: inst, asset_class: "EQUITY", timestamp: nowIso, open: prev, high: cur, low: prev, close: cur, volume: 5000 },
  ];
  const mtfHistory: Record<string, Record<string, RawRow[]>> = {
    "HDFCBANK-EQ": { "1D": make1d("HDFCBANK-EQ", 1700, 1740) },
    "ICICIBANK-EQ": { "1D": make1d("ICICIBANK-EQ", 1320, 1310) },
    "TCS-EQ": { "1D": make1d("TCS-EQ", 4050, 4120) },
  };
  const subCov: SubscriptionCoverageSummary = {
    generated_at: nowIso,
    broker_session_active: false,
    ws_connected: false,
    tier1_core_subscribed: 10,
    tier2_priority_subscribed: 3,
    tier3_universe_subscribed: 0,
    total_subscribed_tokens: 13,
    unresolved_tokens_count: 1,
    missing_symbols_sample: ["INFY"],
    backfill_queue_depth: 0,
    backfill_completed_count: 0,
    backfill_failed_count: 0,
    rate_limit_throttle_events: 0,
    depth_entitlement_claimed: false,
    note: "Test subscription coverage",
  };

  const { snapshots, report } = buildNifty500CoverageAndBreadth({
    members,
    universeVersion: "2026.12-test",
    universeSource: "OFFICIAL_TEST",
    weightDisclosure: "Official weights",
    liveLatest,
    mtfHistory,
    instrumentTokensByInstrument: new Map([["HDFCBANK-EQ", "1333"], ["ICICIBANK-EQ", "4963"], ["TCS-EQ", "11536"]]),
    subscriptionCoverage: subCov,
    staleAfterSeconds: 120,
  });

  assert.equal(report.total_members, 4);
  assert.equal(report.advances, 2);
  assert.equal(report.declines, 1);
  assert.equal(report.unknown_count, 1);
  assert.equal(report.resolved_tokens, 3);
  assert.equal(report.missing_tokens, 1);
  assert.ok(report.unweighted_breadth_pct !== null && report.unweighted_breadth_pct > 60);
  assert.ok(report.weighted_breadth_pct !== null && report.weighted_breadth_pct > 60);
  assert.ok(snapshots.every((s) => s.depth_available === false), "Equity depth must not be claimed when unsupported");
  const infy = snapshots.find((s) => s.nse_symbol === "INFY");
  assert.equal(infy?.quote_freshness, "UNAVAILABLE");
  assert.equal(infy?.feed_quality, "UNKNOWN");
});

test("Phase 3.3: resolveEquityStocksFromMaster prioritizes Tier 2 constituents before Tier 3 and reports missing tokens", () => {
  const members = buildDefaultNifty500Universe();
  const fakeMaster: Array<Record<string, unknown>> = members.slice(0, 40).map((m, idx) => ({
    exch_seg: "NSE",
    symbol: `${m.nse_symbol}-EQ`,
    name: m.nse_symbol,
    token: String(10000 + idx),
  }));
  const res = resolveEquityStocksFromMaster(fakeMaster);
  assert.equal(res.eqTokens.length, 40);
  assert.ok(res.tier2Tokens.length >= 30);
  assert.ok(res.tier3Tokens.length > 0);
  assert.equal(res.tier2Tokens.length + res.tier3Tokens.length, 40);
  assert.ok(res.missingSymbols.length >= 450);
  assert.equal(res.eqEntries["NSE:10000"]?.asset_class, "EQUITY");
});

test("Phase 4 Plan: Numeric weight without verified OFFICIAL provenance NEVER becomes OFFICIAL, and duplicates/negative/stale files are validated", () => {
  // 1) Numeric weight without weight_source or verified source -> UNKNOWN (never OFFICIAL)
  const unverified = normalizeNifty500Member({ symbol: "RELIANCE", index_weight: 9.2 }, 0);
  assert.notEqual(unverified.weight_source, "OFFICIAL");
  assert.equal(unverified.weight_source, "UNKNOWN");

  // 2) Claiming weight_source=OFFICIAL with an unverified or proxy source is rejected
  const fakeOfficial = normalizeNifty500Member({
    symbol: "HDFCBANK",
    index_weight: 7.5,
    weight_source: "OFFICIAL",
    source: "USER_IMPORTED_NIFTY500",
  });
  assert.notEqual(fakeOfficial.weight_source, "OFFICIAL");

  // 3) Negative / >100 weights rejected; duplicates flagged; skewed sum downgrades OFFICIAL claim
  const nowIso = new Date().toISOString();
  const batchBad = validateAndNormalizeNifty500Members(
    [
      { symbol: "HDFCBANK", sector: "Financial Services", index_weight: 55, weight_source: "OFFICIAL" },
      { symbol: "HDFCBANK", sector: "Financial Services", index_weight: 55, weight_source: "OFFICIAL" },
      { symbol: "TCS", sector: "Information Technology", index_weight: -2.5, weight_source: "OFFICIAL" },
    ],
    {
      version: "bad-1",
      source: "NSE_INDICES_CONSTITUENT_WEIGHTS",
      source_timestamp: nowIso,
    }
  );
  assert.equal(batchBad.validation.duplicate_symbols_count, 1);
  assert.equal(batchBad.validation.invalid_weights_count, 1);
  assert.equal(batchBad.validation.weight_sum_valid, false);
  assert.equal(batchBad.validation.official_source_verified, false);
  assert.ok(batchBad.members.every((m) => m.weight_source !== "OFFICIAL"));
  assert.ok(batchBad.validation.checksum_sha256 && batchBad.validation.checksum_sha256.length === 64);

  // 4) Stale constituent file (> 90 days old) blocks verified OFFICIAL badge
  const staleIso = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const batchStale = validateAndNormalizeNifty500Members(
    [
      { symbol: "HDFCBANK", sector: "Financial Services", index_weight: 60, weight_source: "OFFICIAL" },
      { symbol: "RELIANCE", sector: "Energy", index_weight: 40, weight_source: "OFFICIAL" },
    ],
    {
      version: "stale-1",
      source: "NSE_INDICES_CONSTITUENT_WEIGHTS",
      source_timestamp: staleIso,
    }
  );
  assert.equal(batchStale.validation.stale_constituent_file, true);
  assert.equal(batchStale.validation.official_source_verified, false);

  // 5) Valid fresh verified official constituent file passes and labels weighted breadth OFFICIAL
  const batchGood = validateAndNormalizeNifty500Members(
    [
      { symbol: "HDFCBANK", sector: "Financial Services", index_weight: 55, weight_source: "OFFICIAL" },
      { symbol: "RELIANCE", sector: "Energy", index_weight: 45, weight_source: "OFFICIAL" },
    ],
    {
      version: "nse-2026.12",
      source: "NSE_INDICES_CONSTITUENT_WEIGHTS",
      source_timestamp: nowIso,
    }
  );
  assert.equal(batchGood.validation.official_source_verified, true);
  assert.equal(batchGood.validation.total_weight_sum, 100);
  assert.equal(batchGood.validation.weight_sum_valid, true);
  assert.ok(batchGood.members.every((m) => m.weight_source === "OFFICIAL"));

  const { report: proxyReport } = buildNifty500CoverageAndBreadth({
    members: buildDefaultNifty500Universe(nowIso).slice(0, 5),
    universeVersion: "proxy-test",
    universeSource: "BUNDLED_NIFTY_500_UNIVERSE",
    weightDisclosure: "Proxy active",
    liveLatest: [{ instrument: "HDFCBANK-EQ", asset_class: "EQUITY", last_price: 1740, receive_time: nowIso }],
    mtfHistory: {
      "HDFCBANK-EQ": {
        "1D": [
          { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", timestamp: "2026-12-15T09:15:00Z", open: 1700, high: 1710, low: 1690, close: 1700, volume: 1000 },
          { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", timestamp: nowIso, open: 1700, high: 1745, low: 1698, close: 1740, volume: 2000 },
        ],
      },
    },
    instrumentTokensByInstrument: new Map(),
    subscriptionCoverage: {
      generated_at: nowIso,
      broker_session_active: false,
      ws_connected: false,
      tier1_core_subscribed: 0,
      tier2_priority_subscribed: 0,
      tier3_universe_subscribed: 0,
      total_subscribed_tokens: 0,
      unresolved_tokens_count: 5,
      missing_symbols_sample: [],
      backfill_queue_depth: 0,
      backfill_completed_count: 0,
      backfill_failed_count: 0,
      rate_limit_throttle_events: 0,
      depth_entitlement_claimed: false,
      note: "test",
    },
    staleAfterSeconds: 120,
  });
  assert.equal(proxyReport.weight_source, "PROXY");
  assert.match(proxyReport.weighted_breadth_label, /PROXY WEIGHTED BREADTH/);
  assert.equal(proxyReport.configured_members, 5);
  assert.equal(proxyReport.evaluated_count, 1);
  assert.equal(proxyReport.unknown_count, 4);
});
