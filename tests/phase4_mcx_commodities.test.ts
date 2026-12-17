import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeMcxContract,
  buildDefaultMcxContracts,
  buildMcxMarketReport,
  getMcxSessionPhase,
  resolveMcxContractsFromMaster,
} from "../src/mcx_commodities.js";
import type { RawRow } from "../src/types.js";

function makeMcxBars(instrument: string, closes: number[], startIso = "2026-12-16T04:00:00.000Z"): RawRow[] {
  const t0 = Date.parse(startIso);
  return closes.map((c, idx) => {
    const prev = idx === 0 ? c - 10 : closes[idx - 1];
    return {
      instrument,
      asset_class: "COMMODITY",
      underlying: instrument.includes("CRUDE") ? "CRUDEOIL" : "GOLD",
      timestamp: new Date(t0 + idx * 300_000).toISOString(),
      open: prev,
      high: Math.max(prev, c) + 25,
      low: Math.min(prev, c) - 22,
      close: c,
      volume: 1400 + idx * 120,
      oi: 12000 + idx * 50,
    };
  });
}

test("Phase 4.1: MCX contract registry covers Bullion, Energy, Base Metals, and Other specs", () => {
  const contracts = buildDefaultMcxContracts("2026-12-16T06:00:00.000Z");
  assert.ok(contracts.length >= 14);
  const categories = new Set(contracts.map((c) => c.commodity_category));
  assert.ok(categories.has("BULLION"));
  assert.ok(categories.has("ENERGY"));
  assert.ok(categories.has("BASE_METALS"));
  assert.ok(categories.has("OTHER"));

  const gold = contracts.find((c) => c.base_commodity === "GOLD");
  const crude = contracts.find((c) => c.base_commodity === "CRUDEOIL");
  assert.equal(gold?.contract_multiplier, 100);
  assert.equal(gold?.price_unit, "INR / 10g");
  assert.equal(crude?.price_unit, "INR / bbl");
  assert.equal(crude?.trading_session, "09:00-23:30 IST");
});

test("Phase 4.2: resolveMcxContractsFromMaster resolves near & next month expiries and tick multipliers", () => {
  const master = [
    { exch_seg: "MCX", name: "GOLD", instrumenttype: "FUTCOM", symbol: "GOLD05FEB27FUT", expiry: "05FEB2027", token: "440001", lotsize: "1", tick_size: "100" },
    { exch_seg: "MCX", name: "GOLD", instrumenttype: "FUTCOM", symbol: "GOLD05APR27FUT", expiry: "05APR2027", token: "440002", lotsize: "1", tick_size: "100" },
    { exch_seg: "MCX", name: "CRUDEOIL", instrumenttype: "FUTCOM", symbol: "CRUDEOIL19JAN27FUT", expiry: "19JAN2027", token: "440010", lotsize: "1", tick_size: "100" },
  ];
  const resolved = resolveMcxContractsFromMaster(master, "2026-12-16T06:00:00.000Z");
  const goldNear = resolved.contracts.find((c) => c.base_commodity === "GOLD" && !c.is_next_expiry);
  const goldNext = resolved.contracts.find((c) => c.base_commodity === "GOLD" && c.is_next_expiry);
  assert.equal(goldNear?.token, "440001");
  assert.equal(goldNear?.expiry, "2027-02-05");
  assert.equal(goldNext?.token, "440002");
  assert.equal(goldNext?.expiry, "2027-04-05");
  assert.equal(resolved.mcxEntries["MCX:440001"]?.asset_class, "COMMODITY");
});

test("Phase 4.3: MCX IST trading session phases evaluate accurately across Morning, Overlap, Late Evening, and Closed", () => {
  // 2026-12-16 is Wednesday. UTC+05:30 -> 04:00Z = 09:30 IST, 14:30Z = 20:00 IST, 17:00Z = 22:30 IST, 20:00Z = 01:30 IST (Thu)
  assert.equal(getMcxSessionPhase(Date.parse("2026-12-16T04:00:00.000Z")), "MORNING_IST");
  assert.equal(getMcxSessionPhase(Date.parse("2026-12-16T14:30:00.000Z")), "US_OVERLAP_IST");
  assert.equal(getMcxSessionPhase(Date.parse("2026-12-16T17:00:00.000Z")), "LATE_EVENING_IST");
  assert.equal(getMcxSessionPhase(Date.parse("2026-12-16T20:00:00.000Z")), "CLOSED");
  assert.equal(getMcxSessionPhase(Date.parse("2026-12-19T12:00:00.000Z")), "CLOSED"); // Saturday
});

test("Phase 4.4: Contract analytics, calendar spread, and cross-commodity context enforce causal_claim=false & macro isolation", () => {
  const contracts = buildDefaultMcxContracts("2026-12-16T06:00:00.000Z");
  const goldContract = contracts.find((c) => c.base_commodity === "GOLD")!;
  const goldNext = { ...goldContract, instrument: "MCX-GOLD-FUT-NEXT", is_next_expiry: true };
  const bars = makeMcxBars(goldContract.instrument, Array.from({ length: 30 }, (_, i) => 76500 + i * 35));
  const nextBars = makeMcxBars(goldNext.instrument, Array.from({ length: 30 }, (_, i) => 77050 + i * 35));

  const snap = analyzeMcxContract({
    contract: goldContract,
    nextContract: goldNext,
    bars,
    nextBars,
    nowMs: Date.parse("2026-12-16T09:30:00.000Z"),
  });
  assert.ok(snap.atr !== null && snap.atr > 0);
  assert.ok(snap.vwap !== null && snap.vwap > 76000);
  assert.ok(snap.calendar_spread_next !== null && Math.abs(snap.calendar_spread_next - 550) < 5);
  assert.ok(snap.threshold_profile_note.includes("NOT applied"));

  const report = buildMcxMarketReport({
    contracts: [goldContract, contracts.find((c) => c.base_commodity === "SILVER")!, contracts.find((c) => c.base_commodity === "CRUDEOIL")!],
    barsByInstrument: {
      [goldContract.instrument]: bars,
      "MCX-SILVER-FUT": makeMcxBars("MCX-SILVER-FUT", Array.from({ length: 30 }, (_, i) => 91000 + i * 40)),
      "MCX-CRUDEOIL-FUT": makeMcxBars("MCX-CRUDEOIL-FUT", Array.from({ length: 30 }, (_, i) => 5920 + i * 5)),
    },
    liveLatest: [],
    externalMacro: { usdinr: 84.92, dxy: 106.8, crude_brent: 74.1 },
    indiaVix: 14.2,
    nowMs: Date.parse("2026-12-16T09:30:00.000Z"),
  });
  assert.equal(report.total_contracts, 3);
  assert.ok(report.cross_market_context.relationships.every((r) => r.causal_claim === false));
  const crudeRel = report.cross_market_context.relationships.find((r) => r.pair.includes("CRUDEOIL"));
  assert.ok(crudeRel?.detail.includes("isolated source"));
});
