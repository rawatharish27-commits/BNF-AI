import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  analyzeMcxContract,
  buildDefaultMcxContracts,
  buildMcxMarketReport,
  evaluateMcxContractStatus,
  evaluateMcxSession,
  getMcxSessionPhase,
  loadMcxCalendar,
  resolveMcxContractsFromMaster,
} from "../src/mcx_commodities.js";
import type { McxContractMeta, RawRow } from "../src/types.js";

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

test("Phase 5 Plan: MCX calendar enforces holidays, partial evening open, special sessions, missing/stale UNKNOWN, and contract expiry", () => {
  // 1. Full-day MCX holiday (2026-12-25 Christmas: morning & evening closed)
  const fullHolidayMorning = evaluateMcxSession(Date.parse("2026-12-25T05:00:00.000Z")); // 10:30 IST
  assert.equal(fullHolidayMorning.session_phase, "HOLIDAY");
  assert.equal(fullHolidayMorning.calendar_status, "CONFIGURED");
  assert.equal(fullHolidayMorning.is_tradable_session, false);
  assert.match(fullHolidayMorning.holiday_name || "", /Christmas/i);

  // 2. Partial holiday (2026-11-10 Diwali Balipratipada: morning closed, evening open)
  const partialMorning = evaluateMcxSession(Date.parse("2026-11-10T05:30:00.000Z")); // 11:00 IST
  assert.equal(partialMorning.session_phase, "HOLIDAY");
  assert.equal(partialMorning.is_tradable_session, false);
  const partialEvening = evaluateMcxSession(Date.parse("2026-11-10T13:00:00.000Z")); // 18:30 IST
  assert.equal(partialEvening.session_phase, "US_OVERLAP_IST");
  assert.equal(partialEvening.is_tradable_session, true);

  // 3. Pre-open window (08:50 IST on 2026-12-16) and contract-specific session cutoff (MENTHAOIL 09:00-17:00 IST)
  const preOpen = evaluateMcxSession(Date.parse("2026-12-16T03:20:00.000Z")); // 08:50 IST
  assert.equal(preOpen.session_phase, "PRE_OPEN");
  assert.equal(preOpen.is_tradable_session, false);
  const menthaEvening = evaluateMcxSession(Date.parse("2026-12-16T13:00:00.000Z"), {
    tradingSession: "09:00-17:00 IST",
  }); // 18:30 IST
  assert.equal(menthaEvening.session_phase, "CLOSED");

  // 4. Special weekend session (custom temp calendar)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-mcx-cal-"));
  try {
    const specialCalPath = path.join(tmpDir, "mcx_special.json");
    fs.writeFileSync(
      specialCalPath,
      JSON.stringify({
        calendar_id: "MCX_TEST_2026",
        valid_from: "2026-01-01",
        valid_until: "2026-12-31",
        holidays: [],
        special_sessions: [{ date: "2026-12-19", name: "Saturday Mock/Budget Session", open: "09:00", close: "15:30" }],
      })
    );
    const cal = loadMcxCalendar(tmpDir, specialCalPath, Date.parse("2026-12-19T06:00:00.000Z"));
    assert.equal(cal.status, "CONFIGURED");
    const satSpecial = evaluateMcxSession(Date.parse("2026-12-19T06:00:00.000Z"), { calendar: cal }); // Sat 11:30 IST
    assert.equal(satSpecial.session_phase, "SPECIAL_SESSION");
    assert.equal(satSpecial.is_tradable_session, true);
    assert.match(satSpecial.special_session_name || "", /Budget Session/);

    // 5. Missing calendar MUST return UNKNOWN (never assume OPEN/MORNING_IST)
    const missingEval = evaluateMcxSession(Date.parse("2026-12-16T05:00:00.000Z"), { calendarFile: null });
    assert.equal(missingEval.session_phase, "UNKNOWN");
    assert.equal(missingEval.calendar_status, "MISSING");
    assert.equal(missingEval.is_tradable_session, false);

    // 6. Stale calendar (2027 date checked against 2026 calendar) MUST return UNKNOWN
    const staleEval = evaluateMcxSession(Date.parse("2027-02-02T05:00:00.000Z"));
    assert.equal(staleEval.session_phase, "UNKNOWN");
    assert.equal(staleEval.calendar_status, "STALE");
    assert.equal(staleEval.is_tradable_session, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 7. Expired contract & stale master checks
  const nowMs = Date.parse("2026-12-16T09:30:00.000Z");
  const expiredContract: McxContractMeta = {
    exchange: "MCX",
    symbol: "GOLD05DEC26FUT",
    base_commodity: "GOLD",
    instrument: "MCX-GOLD-FUT-20261205",
    token: "440000",
    commodity_category: "BULLION",
    expiry: "2026-12-05",
    contract_multiplier: 100,
    lot_size: 1,
    tick_size: 1,
    price_unit: "INR / 10g",
    trading_session: "09:00-23:30 IST",
    settlement_meta: "Physical",
    source: "ANGEL_ONE_OPENAPI_SCRIPMASTER_MCX",
    effective_date: "2026-12-01",
  };
  const activeContract: McxContractMeta = {
    ...expiredContract,
    symbol: "GOLD05FEB27FUT",
    instrument: "MCX-GOLD-FUT-20270205",
    token: "440001",
    expiry: "2027-02-05",
    effective_date: "2026-12-16",
  };
  const staleMasterContract: McxContractMeta = {
    ...activeContract,
    effective_date: "2026-11-01", // > 14 days old
  };

  assert.equal(evaluateMcxContractStatus(expiredContract, nowMs).contract_status, "EXPIRED");
  assert.equal(evaluateMcxContractStatus(expiredContract, nowMs).is_expired, true);
  assert.equal(evaluateMcxContractStatus(activeContract, nowMs).contract_status, "ACTIVE");
  assert.equal(evaluateMcxContractStatus(staleMasterContract, nowMs).contract_status, "STALE_MASTER");

  const expiredSnap = analyzeMcxContract({
    contract: expiredContract,
    liveQuote: { instrument: expiredContract.instrument, last_price: 76800, receive_time: new Date(nowMs - 5_000).toISOString() },
    bars: makeMcxBars(expiredContract.instrument, Array.from({ length: 15 }, (_, i) => 76500 + i * 20)),
    nowMs,
  });
  assert.equal(expiredSnap.contract_status, "EXPIRED");
  assert.equal(expiredSnap.is_expired, true);
  assert.equal(expiredSnap.is_tradable_contract, false);
  assert.equal(expiredSnap.quote_freshness, "UNAVAILABLE");
  assert.equal(expiredSnap.feed_quality, "INVALID");

  const marketReport = buildMcxMarketReport({
    contracts: [expiredContract, activeContract],
    liveLatest: [],
    externalMacro: null,
    nowMs,
  });
  assert.equal(marketReport.calendar_status, "CONFIGURED");
  assert.equal(marketReport.expired_contracts_count, 1);
  assert.equal(marketReport.active_contracts_count, 1);
});
