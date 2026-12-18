import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { ResearchDatabase } from "../src/db.js";
import {
  detectDuplicateInstrumentIdentities,
  normalizeInstrumentIdentity,
  validateInstrumentIdentityRecord,
} from "../src/data_contract.js";
import { ingestWithQuarantine, validateInstrumentContract } from "../src/engines_core.js";
import { store } from "../src/store.js";
import type { InstrumentMeta } from "../src/types.js";

let tempDir = "";
let testDb: ResearchDatabase;
let savedInstrumentMap: Record<string, InstrumentMeta> = {};
let savedIdentities: typeof store.instrumentIdentities = {};
let savedMasterVersion = "";
let savedMasterProvenance = "";
let savedQuarantinedLen = 0;

const BASE_MASTER: Record<string, InstrumentMeta> = {
  "NSE:26009": {
    token: "26009",
    exchange: "NSE",
    segment: "INDICES",
    instrument: "BANKNIFTY-SPOT",
    symbol: "NIFTY BANK",
    trading_symbol: "NIFTY BANK",
    instrument_type: "AMXIDX",
    asset_class: "SPOT",
    underlying: "BANKNIFTY",
  },
  "NSE:1333": {
    token: "1333",
    exchange: "NSE",
    segment: "CM",
    instrument: "HDFCBANK-EQ",
    symbol: "HDFCBANK",
    trading_symbol: "HDFCBANK-EQ",
    instrument_type: "EQ",
    asset_class: "EQUITY",
    underlying: "HDFCBANK",
    tick_size: 0.05,
    lot_size: 1,
  },
  "NFO:53001": {
    token: "53001",
    exchange: "NFO",
    segment: "FO",
    instrument: "BANKNIFTY-FUT-20261231",
    symbol: "BANKNIFTY",
    trading_symbol: "BANKNIFTY31DEC26FUT",
    instrument_type: "FUTIDX",
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
    tick_size: 0.05,
    lot_size: 30,
  },
  "NFO:53002": {
    token: "53002",
    exchange: "NFO",
    segment: "FO",
    instrument: "BANKNIFTY-52000-CE-20261231",
    symbol: "BANKNIFTY31DEC2652000CE",
    trading_symbol: "BANKNIFTY31DEC2652000CE",
    instrument_type: "OPTIDX",
    asset_class: "OPTIONS",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
    strike: 52000,
    option_type: "CE",
    tick_size: 0.05,
    lot_size: 30,
  },
  "MCX:44001": {
    token: "44001",
    exchange: "MCX",
    segment: "MCX",
    instrument: "MCX-GOLDM-FUT-20270105",
    symbol: "GOLDM",
    trading_symbol: "GOLDM05JAN27FUT",
    instrument_type: "FUTCOM",
    asset_class: "COMMODITY",
    underlying: "GOLDM",
    expiry: "2027-01-05",
    tick_size: 1,
    lot_size: 1,
  },
};

before(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-phase2-"));
  testDb = new ResearchDatabase(path.join(tempDir, "phase2_test.sqlite"));
  savedInstrumentMap = { ...store.instrumentMap };
  savedIdentities = { ...store.instrumentIdentities };
  savedMasterVersion = store.activeMasterVersion;
  savedMasterProvenance = store.activeMasterProvenance;
  savedQuarantinedLen = store.quarantinedRecords.length;
});

after(() => {
  store.instrumentMap = savedInstrumentMap;
  store.instrumentIdentities = savedIdentities;
  store.activeMasterVersion = savedMasterVersion;
  store.activeMasterProvenance = savedMasterProvenance;
  store.quarantinedRecords = store.quarantinedRecords.slice(0, savedQuarantinedLen);
  testDb?.close();
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

test("Phase 2 Case 0: Canonical Part C1 normalization and isolated validation across Spot, Cash Equity, Futures, Options, and MCX", () => {
  for (const [key, meta] of Object.entries(BASE_MASTER)) {
    const id = normalizeInstrumentIdentity(meta, key, {
      masterVersion: "IM-TEST-01",
      sourceProvenance: "TEST_MASTER",
    });
    assert.ok(id.exchange);
    assert.ok(id.segment);
    assert.ok(id.token);
    assert.equal(id.masterVersion, "IM-TEST-01");
    const v = validateInstrumentIdentityRecord(id, { referenceDateIso: "2026-12-18", requireToken: true });
    assert.equal(v.valid, true, `Expected ${meta.instrument} to validate cleanly: ${v.reason}`);
  }

  // Spot carrying volume/expiry/strike contamination is rejected
  const dirtySpot = normalizeInstrumentIdentity({
    token: "26009",
    instrument: "BANKNIFTY-SPOT",
    asset_class: "SPOT",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
  });
  assert.equal(validateInstrumentIdentityRecord(dirtySpot).valid, false);

  // MCX COMMODITY is accepted natively by validateInstrumentContract and ingestWithQuarantine
  const mcxCheck = validateInstrumentContract(
    {
      instrument: "MCX-GOLDM-FUT-20270105",
      asset_class: "COMMODITY",
      underlying: "GOLDM",
      exchange: "MCX",
      token: "44001",
      expiry: "2027-01-05",
      timestamp: "2026-12-18T10:00:00Z",
    },
    BASE_MASTER,
    "2026-12-18T10:00:00Z"
  );
  assert.equal(mcxCheck.valid, true);
  assert.equal(mcxCheck.state, "ACTIVE");

  const { valid, quarantined } = ingestWithQuarantine(
    [
      {
        instrument: "MCX-GOLDM-FUT-20270105",
        asset_class: "COMMODITY",
        exchange: "MCX",
        token: "44001",
        expiry: "2027-01-05",
        timestamp: "2026-12-18T10:00:00Z",
        open: 76100,
        high: 76250,
        low: 76050,
        close: 76200,
      },
      {
        instrument: "UNKNOWN-STOCK-EQ",
        asset_class: "EQUITY",
        exchange: "NSE",
        token: "999999",
        timestamp: "2026-12-18T10:00:00Z",
        open: 100,
        high: 102,
        low: 99,
        close: 101,
      },
    ],
    BASE_MASTER,
    { rejectUnknown: true, requireDerivativeExpiry: true, referenceDateIso: "2026-12-18T10:00:00Z" }
  );
  assert.equal(valid.length, 1);
  assert.equal(valid[0].instrument, "MCX-GOLDM-FUT-20270105");
  assert.equal(quarantined.length, 1);
  assert.match(quarantined[0].reason, /Unknown instrument/);
});

test("Phase 2 Case 1: Wrong token and token-to-symbol conflict rejected", () => {
  const wrongTokenRes = validateInstrumentContract(
    {
      instrument: "HDFCBANK-EQ",
      asset_class: "EQUITY",
      underlying: "HDFCBANK",
      exchange: "NSE",
      token: "88888",
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER
  );
  assert.equal(wrongTokenRes.valid, false);
  assert.equal(wrongTokenRes.code, "WRONG_TOKEN");

  const tokenBelongsToOtherRes = validateInstrumentContract(
    {
      instrument: "HDFCBANK-EQ",
      asset_class: "EQUITY",
      underlying: "HDFCBANK",
      exchange: "NSE",
      token: "26009", // belongs to BANKNIFTY-SPOT!
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER
  );
  assert.equal(tokenBelongsToOtherRes.valid, false);
  assert.equal(tokenBelongsToOtherRes.code, "TOKEN_SYMBOL_CONFLICT");
});

test("Phase 2 Case 2: Expired contract rejected across Futures, Options, and MCX", () => {
  const expiredOpt = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-52000-CE-20261231",
      asset_class: "OPTIONS",
      underlying: "BANKNIFTY",
      strike: 52000,
      option_type: "CE",
      expiry: "2026-12-31",
      timestamp: "2027-01-02T09:15:00Z",
    },
    BASE_MASTER,
    "2027-01-02T09:15:00Z"
  );
  assert.equal(expiredOpt.valid, false);
  assert.equal(expiredOpt.state, "EXPIRED");
  assert.equal(expiredOpt.code, "EXPIRED_CONTRACT");

  const expiredMcx = validateInstrumentContract(
    {
      instrument: "MCX-GOLDM-FUT-20270105",
      asset_class: "COMMODITY",
      underlying: "GOLDM",
      expiry: "2027-01-05",
      timestamp: "2027-01-06T10:00:00Z",
    },
    BASE_MASTER,
    "2027-01-06T10:00:00Z"
  );
  assert.equal(expiredMcx.valid, false);
  assert.equal(expiredMcx.state, "EXPIRED");
});

test("Phase 2 Cases 3 & 4: Wrong option strike and wrong CE/PE mapping rejected", () => {
  const wrongStrikeRow = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-52000-CE-20261231",
      asset_class: "OPTIONS",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
      strike: 52500, // wrong strike vs symbol & master (52000)
      option_type: "CE",
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER
  );
  assert.equal(wrongStrikeRow.valid, false);
  assert.equal(wrongStrikeRow.code, "OPTION_STRIKE_MISMATCH");

  const wrongStrikeMaster = validateInstrumentIdentityRecord(
    normalizeInstrumentIdentity({
      token: "53099",
      instrument: "BANKNIFTY-52000-CE-20261231",
      asset_class: "OPTIONS",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
      strike: 51900,
      option_type: "CE",
    })
  );
  assert.equal(wrongStrikeMaster.valid, false);
  assert.equal(wrongStrikeMaster.code, "OPTION_STRIKE_MISMATCH");

  const wrongCePeRow = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-52000-CE-20261231",
      asset_class: "OPTIONS",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
      strike: 52000,
      option_type: "PE", // wrong CE/PE vs symbol & master
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER
  );
  assert.equal(wrongCePeRow.valid, false);
  assert.equal(wrongCePeRow.code, "OPTION_TYPE_MISMATCH");
});

test("Phase 2 Case 5: Duplicate instrument / token-symbol conflict detected and quarantined on master registration", () => {
  const dupMap: Record<string, InstrumentMeta> = {
    ...BASE_MASTER,
    "NSE:DUP_TOK": {
      token: "1333", // conflicts with NSE:1333 HDFCBANK-EQ
      exchange: "NSE",
      instrument: "ICICIBANK-EQ",
      asset_class: "EQUITY",
      underlying: "ICICIBANK",
    },
    "NFO:DUP_SYM": {
      token: "53999",
      exchange: "NFO",
      instrument: "BANKNIFTY-FUT-20261231", // duplicate symbol with different token
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
    },
  };
  const findings = detectDuplicateInstrumentIdentities(dupMap);
  assert.ok(findings.some((f) => f.kind === "TOKEN_SYMBOL_CONFLICT" && f.key_b === "NSE:DUP_TOK"));
  assert.ok(findings.some((f) => f.kind === "TOKEN_SYMBOL_CONFLICT" && f.key_b === "NFO:DUP_SYM"));

  const reg = store.registerInstrumentMaster(dupMap, {
    sourceProvenance: "TEST_DUPLICATE_DETECT",
    masterVersion: "IM-DUP-TEST",
    capturedAt: "2026-12-18T09:00:00Z",
    referenceDateIso: "2026-12-18T09:00:00Z",
    requireToken: true,
    database: testDb,
  });
  assert.equal(reg.acceptedCount, 5);
  assert.equal(reg.rejectedCount, 2);
  assert.equal(store.instrumentMap["NSE:DUP_TOK"], undefined);
  assert.equal(store.instrumentMap["NFO:DUP_SYM"], undefined);
  const qRows = testDb.loadQuarantinedRecords(10);
  assert.ok(qRows.some((q) => q.instrument === "ICICIBANK-EQ"));
});

test("Phase 2 Case 6: Missing expiry rejected across Futures, Options, and MCX", () => {
  const missingFut = validateInstrumentContract(
    {
      instrument: "NIFTY-FUT-UNMAPPED",
      asset_class: "FUTURES",
      underlying: "NIFTY",
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER,
    "2026-12-18T09:15:00Z",
    { requireDerivativeExpiry: true }
  );
  assert.equal(missingFut.valid, false);
  assert.equal(missingFut.code, "MISSING_EXPIRY");

  const missingMcx = validateInstrumentContract(
    {
      instrument: "MCX-SILVER-FUT",
      asset_class: "COMMODITY",
      underlying: "SILVER",
      timestamp: "2026-12-18T09:15:00Z",
    },
    BASE_MASTER,
    "2026-12-18T09:15:00Z",
    { requireDerivativeExpiry: true }
  );
  assert.equal(missingMcx.valid, false);
  assert.equal(missingMcx.code, "MISSING_EXPIRY");

  const missingMcxMaster = validateInstrumentIdentityRecord(
    normalizeInstrumentIdentity({
      token: "44002",
      exchange: "MCX",
      instrument: "MCX-CRUDEOIL-FUT",
      asset_class: "COMMODITY",
      underlying: "CRUDEOIL",
    })
  );
  assert.equal(missingMcxMaster.valid, false);
  assert.equal(missingMcxMaster.code, "MISSING_EXPIRY");
});

test("Phase 2 Cases 7 & 8: Changed instrument master increments version and preserves historical symbol mapping immutably", () => {
  // 1) Register v1 at 2026-12-10
  const v1Master: Record<string, InstrumentMeta> = {
    ...BASE_MASTER,
    "NFO:53001": {
      token: "53001",
      exchange: "NFO",
      segment: "FO",
      instrument: "BANKNIFTY-FUT-20261224",
      symbol: "BANKNIFTY",
      trading_symbol: "BANKNIFTY24DEC26FUT",
      instrument_type: "FUTIDX",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      expiry: "2026-12-24",
      tick_size: 0.05,
      lot_size: 30,
    },
  };
  const r1 = store.registerInstrumentMaster(v1Master, {
    sourceProvenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    sourceRef: "master_v1.json",
    capturedAt: "2026-12-10T03:45:00.000Z",
    referenceDateIso: "2026-12-10T03:45:00.000Z",
    requireToken: true,
    database: testDb,
  });

  // 2) Refresh master (v2) at 2026-12-25 where token 53001 is reassigned & BANKNIFTY futures expiry/lot changes
  const v2Master: Record<string, InstrumentMeta> = {
    ...BASE_MASTER,
    "NFO:53001": {
      token: "53001",
      exchange: "NFO",
      segment: "FO",
      instrument: "NIFTY-FUT-20270128",
      symbol: "NIFTY",
      trading_symbol: "NIFTY28JAN27FUT",
      instrument_type: "FUTIDX",
      asset_class: "FUTURES",
      underlying: "NIFTY",
      expiry: "2027-01-28",
      tick_size: 0.05,
      lot_size: 75,
    },
  };
  const r2 = store.registerInstrumentMaster(v2Master, {
    sourceProvenance: "ANGEL_ONE_OPENAPI_SCRIPMASTER",
    sourceRef: "master_v2.json",
    capturedAt: "2026-12-25T03:45:00.000Z",
    referenceDateIso: "2026-12-25T03:45:00.000Z",
    requireToken: true,
    database: testDb,
  });

  // Version changed and provenance recorded
  assert.notEqual(r1.masterVersion, r2.masterVersion);
  assert.equal(store.activeMasterVersion, r2.masterVersion);
  const versions = store.getInstrumentMasterVersions(10, testDb);
  assert.ok(versions.some((v) => v.master_version === r1.masterVersion));
  assert.ok(versions.some((v) => v.master_version === r2.masterVersion));

  // Historical mapping at 2026-12-15 resolves NFO:53001 to v1 (BANKNIFTY-FUT-20261224, lot 30) - NEVER overwritten!
  const histV1 = store.resolveHistoricalInstrumentIdentity({
    token: "53001",
    exchange: "NFO",
    asOfTimestamp: "2026-12-15T10:00:00.000Z",
    database: testDb,
  });
  assert.ok(histV1);
  assert.equal(histV1.masterVersion, r1.masterVersion);
  assert.equal(histV1.canonicalInstrument, "BANKNIFTY-FUT-20261224");
  assert.equal(histV1.tradingSymbol, "BANKNIFTY24DEC26FUT");
  assert.equal(histV1.lotSize, 30);

  // Current mapping at 2026-12-26 resolves NFO:53001 to v2 (NIFTY-FUT-20270128, lot 75)
  const currV2 = store.resolveHistoricalInstrumentIdentity({
    token: "53001",
    exchange: "NFO",
    asOfTimestamp: "2026-12-26T10:00:00.000Z",
    database: testDb,
  });
  assert.ok(currV2);
  assert.equal(currV2.masterVersion, r2.masterVersion);
  assert.equal(currV2.canonicalInstrument, "NIFTY-FUT-20270128");
  assert.equal(currV2.lotSize, 75);
});
