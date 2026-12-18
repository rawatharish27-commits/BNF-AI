import crypto from "node:crypto";
import type { McxCalendarHoliday } from "../types.js";

export const MCX_OFFICIAL_HOLIDAYS_URL =
  "https://www.mcxindia.com/market-operations/trading-surveillance/trading-holidays";

export type OfficialCalendarFetchStatus =
  | "VERIFIED_OFFICIAL"
  | "NOT_PUBLISHED"
  | "SOURCE_UNREACHABLE"
  | "PARSE_ERROR";

export interface McxOfficialCalendarResult {
  exchange: "MCX";
  year: number;
  status: OfficialCalendarFetchStatus;
  verification_status: "OFFICIAL_VERIFIED" | "NOT_PUBLISHED" | "UNKNOWN";
  source_url: string;
  retrieved_at: string;
  document_sha256: string | null;
  document_identity: string | null;
  holidays: McxCalendarHoliday[];
  rejected_rows: number;
  note: string;
}

export interface McxCalendarComparisonResult {
  year: number;
  local_count: number;
  official_count: number;
  matched_dates: number;
  missing_in_local: string[];
  extra_in_local: string[];
  session_mismatches: Array<{ date: string; field: string; local: boolean; official: boolean }>;
  matches_official: boolean;
}

const MONTH_MAP: Record<string, string> = {
  jan: "01", january: "01",
  feb: "02", february: "02",
  mar: "03", march: "03",
  apr: "04", april: "04",
  may: "05",
  jun: "06", june: "06",
  jul: "07", july: "07",
  aug: "08", august: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10",
  nov: "11", november: "11",
  dec: "12", december: "12",
};

export function normalizeOfficialDateString(raw: string, expectedYear?: number): string | null {
  const s = String(raw || "").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;

  // ISO YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}`;
    if (!Number.isFinite(Date.parse(`${iso}T00:00:00Z`))) return null;
    if (expectedYear !== undefined && Number(m[1]) !== expectedYear) return null;
    return iso;
  }

  // DD-MM-YYYY or DD/MM/YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yyyy = m[3];
    const iso = `${yyyy}-${mm}-${dd}`;
    if (!Number.isFinite(Date.parse(`${iso}T00:00:00Z`))) return null;
    if (expectedYear !== undefined && Number(yyyy) !== expectedYear) return null;
    return iso;
  }

  // "January 26 2026" or "26 Jan 2026" or "January 26, 2026"
  m = s.match(/^([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})$/);
  if (m && MONTH_MAP[m[1].toLowerCase()]) {
    const iso = `${m[3]}-${MONTH_MAP[m[1].toLowerCase()]}-${m[2].padStart(2, "0")}`;
    if (!Number.isFinite(Date.parse(`${iso}T00:00:00Z`))) return null;
    if (expectedYear !== undefined && Number(m[3]) !== expectedYear) return null;
    return iso;
  }

  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (m && MONTH_MAP[m[2].toLowerCase()]) {
    const iso = `${m[3]}-${MONTH_MAP[m[2].toLowerCase()]}-${m[1].padStart(2, "0")}`;
    if (!Number.isFinite(Date.parse(`${iso}T00:00:00Z`))) return null;
    if (expectedYear !== undefined && Number(m[3]) !== expectedYear) return null;
    return iso;
  }

  return null;
}

function interpretSessionClosed(cellText: string): boolean | null {
  const low = String(cellText || "").trim().toLowerCase();
  if (!low) return null;
  if (low.includes("open")) return false;
  if (low.includes("closed") || low.includes("holiday")) return true;
  return null;
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseOfficialMcxHolidayDocument(params: {
  rawBody: string;
  year: number;
  sourceUrl?: string;
  retrievedAtIso?: string;
}): McxOfficialCalendarResult {
  const sourceUrl = params.sourceUrl || MCX_OFFICIAL_HOLIDAYS_URL;
  const retrievedAt = params.retrievedAtIso || new Date().toISOString();
  const body = String(params.rawBody || "");
  const docHash = crypto.createHash("sha256").update(body).digest("hex");
  const docIdentity = `mcx-${params.year}-${docHash.slice(0, 12)}`;

  const seenDates = new Set<string>();
  const holidays: McxCalendarHoliday[] = [];
  let rejectedRows = 0;

  // Case 1: Structured JSON payload (for structured circulars or test fixtures)
  if (body.trim().startsWith("{") || body.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(body) as {
        year?: number;
        exchange?: string;
        holidays?: Array<Record<string, unknown>>;
      };
      if (parsed.exchange && String(parsed.exchange).toUpperCase() !== "MCX") {
        return {
          exchange: "MCX",
          year: params.year,
          status: "PARSE_ERROR",
          verification_status: "UNKNOWN",
          source_url: sourceUrl,
          retrieved_at: retrievedAt,
          document_sha256: docHash,
          document_identity: docIdentity,
          holidays: [],
          rejected_rows: 1,
          note: `Exchange mismatch in source document: ${String(parsed.exchange)}`,
        };
      }
      if (parsed.year !== undefined && Number(parsed.year) !== params.year) {
        return {
          exchange: "MCX",
          year: params.year,
          status: "NOT_PUBLISHED",
          verification_status: "NOT_PUBLISHED",
          source_url: sourceUrl,
          retrieved_at: retrievedAt,
          document_sha256: docHash,
          document_identity: docIdentity,
          holidays: [],
          rejected_rows: 0,
          note: `Official document covers year ${parsed.year}, not ${params.year}.`,
        };
      }
      const list = Array.isArray(parsed.holidays) ? parsed.holidays : [];
      for (const row of list) {
        const iso = normalizeOfficialDateString(String(row?.date || ""), params.year);
        if (!iso) {
          rejectedRows += 1;
          continue;
        }
        if (seenDates.has(iso)) continue;
        seenDates.add(iso);
        const morningClosed = typeof row.morning_closed === "boolean" ? row.morning_closed : true;
        const eveningClosed =
          typeof row.evening_closed === "boolean"
            ? row.evening_closed
            : typeof row.full_day === "boolean"
            ? row.full_day
            : false;
        holidays.push({
          date: iso,
          name: row.name ? String(row.name).trim() : undefined,
          morning_closed: morningClosed,
          evening_closed: eveningClosed,
          full_day: morningClosed && eveningClosed,
        });
      }
    } catch {
      return {
        exchange: "MCX",
        year: params.year,
        status: "PARSE_ERROR",
        verification_status: "UNKNOWN",
        source_url: sourceUrl,
        retrieved_at: retrievedAt,
        document_sha256: docHash,
        document_identity: docIdentity,
        holidays: [],
        rejected_rows: 1,
        note: "Malformed JSON calendar payload.",
      };
    }
  } else {
    // Case 2: Official HTML table rows (<tr>...<td>...</td>...</tr>)
    const rowMatches = body.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const tr of rowMatches) {
      const cells = (tr.match(/<td[\s\S]*?<\/td>/gi) || []).map((c) => stripHtmlTags(c));
      if (cells.length < 2) continue;
      let parsedIso: string | null = null;
      let holidayName = "";
      let morningClosed: boolean | null = null;
      let eveningClosed: boolean | null = null;

      for (const cell of cells) {
        if (!parsedIso) {
          const maybeDate = normalizeOfficialDateString(cell, params.year);
          if (maybeDate) {
            parsedIso = maybeDate;
            continue;
          }
        }
        const sessFlag = interpretSessionClosed(cell);
        if (sessFlag !== null) {
          if (morningClosed === null) morningClosed = sessFlag;
          else if (eveningClosed === null) eveningClosed = sessFlag;
          continue;
        }
        if (!holidayName && cell.length > 2 && !/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(cell)) {
          holidayName = cell;
        }
      }

      if (!parsedIso) {
        // Check if it was a different year's date row rather than header
        if (cells.some((c) => /\b20\d{2}\b/.test(c))) rejectedRows += 1;
        continue;
      }
      if (seenDates.has(parsedIso)) continue;
      seenDates.add(parsedIso);
      const mc = morningClosed ?? true;
      const ec = eveningClosed ?? false;
      holidays.push({
        date: parsedIso,
        name: holidayName || undefined,
        morning_closed: mc,
        evening_closed: ec,
        full_day: mc && ec,
      });
    }
  }

  holidays.sort((a, b) => a.date.localeCompare(b.date));

  if (holidays.length === 0) {
    return {
      exchange: "MCX",
      year: params.year,
      status: "NOT_PUBLISHED",
      verification_status: "NOT_PUBLISHED",
      source_url: sourceUrl,
      retrieved_at: retrievedAt,
      document_sha256: docHash,
      document_identity: docIdentity,
      holidays: [],
      rejected_rows: rejectedRows,
      note: `No official MCX holiday entries found for ${params.year}. Marking NOT_PUBLISHED/UNKNOWN without fabrication.`,
    };
  }

  return {
    exchange: "MCX",
    year: params.year,
    status: "VERIFIED_OFFICIAL",
    verification_status: "OFFICIAL_VERIFIED",
    source_url: sourceUrl,
    retrieved_at: retrievedAt,
    document_sha256: docHash,
    document_identity: docIdentity,
    holidays,
    rejected_rows: rejectedRows,
    note: `Parsed ${holidays.length} official MCX holiday entries for ${params.year} with morning/evening sessions.`,
  };
}

export async function fetchOfficialMcxHolidays(params: {
  year: number;
  sourceUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}): Promise<McxOfficialCalendarResult> {
  const sourceUrl = params.sourceUrl || MCX_OFFICIAL_HOLIDAYS_URL;
  const fetchFn = params.fetchFn ?? fetch;
  const retrievedAt = new Date().toISOString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 6000);
  try {
    const res = await fetchFn(sourceUrl, {
      method: "GET",
      headers: {
        Accept: "text/html,application/json",
        "User-Agent": "BNF-AI-Research-Calendar-Verifier/1.0",
      },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      return {
        exchange: "MCX",
        year: params.year,
        status: "SOURCE_UNREACHABLE",
        verification_status: "UNKNOWN",
        source_url: sourceUrl,
        retrieved_at: retrievedAt,
        document_sha256: null,
        document_identity: null,
        holidays: [],
        rejected_rows: 0,
        note: `Official MCX calendar URL returned HTTP ${res.status}; keeping UNKNOWN/previous verified calendar.`,
      };
    }
    const rawBody = await res.text();
    return parseOfficialMcxHolidayDocument({
      rawBody,
      year: params.year,
      sourceUrl,
      retrievedAtIso: retrievedAt,
    });
  } catch (err) {
    return {
      exchange: "MCX",
      year: params.year,
      status: "SOURCE_UNREACHABLE",
      verification_status: "UNKNOWN",
      source_url: sourceUrl,
      retrieved_at: retrievedAt,
      document_sha256: null,
      document_identity: null,
      holidays: [],
      rejected_rows: 0,
      note: `Official MCX source unavailable (${err instanceof Error ? err.message : String(err)}); never fabricating dates.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function compareLocalWithOfficialMcxCalendar(
  year: number,
  localHolidays: McxCalendarHoliday[],
  officialHolidays: McxCalendarHoliday[]
): McxCalendarComparisonResult {
  const localMap = new Map(localHolidays.map((h) => [h.date, h]));
  const officialMap = new Map(officialHolidays.map((h) => [h.date, h]));

  const missingInLocal: string[] = [];
  const extraInLocal: string[] = [];
  const sessionMismatches: McxCalendarComparisonResult["session_mismatches"] = [];
  let matched = 0;

  for (const [date, off] of officialMap.entries()) {
    const loc = localMap.get(date);
    if (!loc) {
      missingInLocal.push(date);
      continue;
    }
    matched += 1;
    if (Boolean(loc.morning_closed ?? true) !== Boolean(off.morning_closed ?? true)) {
      sessionMismatches.push({
        date,
        field: "morning_closed",
        local: Boolean(loc.morning_closed ?? true),
        official: Boolean(off.morning_closed ?? true),
      });
    }
    if (Boolean(loc.evening_closed ?? loc.full_day ?? false) !== Boolean(off.evening_closed ?? off.full_day ?? false)) {
      sessionMismatches.push({
        date,
        field: "evening_closed",
        local: Boolean(loc.evening_closed ?? loc.full_day ?? false),
        official: Boolean(off.evening_closed ?? off.full_day ?? false),
      });
    }
  }
  for (const date of localMap.keys()) {
    if (!officialMap.has(date)) extraInLocal.push(date);
  }

  return {
    year,
    local_count: localHolidays.length,
    official_count: officialHolidays.length,
    matched_dates: matched,
    missing_in_local: missingInLocal.sort(),
    extra_in_local: extraInLocal.sort(),
    session_mismatches: sessionMismatches,
    matches_official:
      missingInLocal.length === 0 && extraInLocal.length === 0 && sessionMismatches.length === 0 && officialHolidays.length > 0,
  };
}
