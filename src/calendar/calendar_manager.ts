import fs from "node:fs";
import path from "node:path";
import { appPaths, ensureAppDirectories, resolveAppPaths, type AppPaths } from "../app_paths.js";
import type { McxCalendarHoliday } from "../types.js";
import {
  compareLocalWithOfficialMcxCalendar,
  fetchOfficialMcxHolidays,
  MCX_OFFICIAL_HOLIDAYS_URL,
  type McxCalendarComparisonResult,
  type McxOfficialCalendarResult,
} from "./mcx_calendar_provider.js";

export interface ManagedYearCalendarRecord {
  calendar_id: string;
  exchange: "MCX";
  year: number;
  timezone: "Asia/Kolkata";
  source: string;
  source_url: string;
  retrieved_at: string | null;
  document_sha256: string | null;
  document_identity: string | null;
  official_verified: boolean;
  verification_status: "OFFICIAL_VERIFIED" | "CONFIGURED_UNVERIFIED" | "NOT_PUBLISHED" | "UNKNOWN";
  valid_from: string;
  valid_until: string;
  note: string;
  holidays: McxCalendarHoliday[];
  special_sessions: unknown[];
}

export interface McxCalendarStatusReport {
  checked_at: string;
  exchange: "MCX";
  official_source_url: string;
  years: {
    y2026: {
      status: "CONFIGURED_UNVERIFIED" | "OFFICIAL_VERIFIED" | "MISSING";
      holiday_count: number;
      source: string;
      retrieved_at: string | null;
      document_identity: string | null;
      note: string;
      last_comparison: McxCalendarComparisonResult | null;
    };
    y2027: {
      status: "NOT_PUBLISHED" | "OFFICIAL_VERIFIED" | "UNKNOWN";
      holiday_count: number;
      retrieved_at: string | null;
      document_identity: string | null;
      note: string;
    };
  };
  non_fabrication_policy: string;
}

export class McxCalendarManager {
  readonly paths: AppPaths;
  private listeners: Array<(year: number, status: string) => void> = [];
  private lastComparisons = new Map<number, McxCalendarComparisonResult>();

  constructor(paths: AppPaths = resolveAppPaths()) {
    this.paths = paths;
  }

  onCalendarUpdated(cb: (year: number, status: string) => void): void {
    this.listeners.push(cb);
  }

  private notifyListeners(year: number, status: string): void {
    for (const cb of this.listeners) {
      try {
        cb(year, status);
      } catch {
        // non-fatal listener error
      }
    }
  }

  getCalendarFilePath(year: number): string {
    if (year === 2026 && fs.existsSync(this.paths.mcxHolidays2026)) {
      return this.paths.mcxHolidays2026;
    }
    return path.join(this.paths.calendarsConfig, `mcx_holidays_${year}.json`);
  }

  loadYearCalendar(year: number): ManagedYearCalendarRecord | null {
    const filePath = this.getCalendarFilePath(year);
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Partial<ManagedYearCalendarRecord>;
      const holidays = Array.isArray(raw.holidays) ? raw.holidays : [];
      return {
        calendar_id: raw.calendar_id || `MCX_${year}`,
        exchange: "MCX",
        year: Number(raw.year || year),
        timezone: "Asia/Kolkata",
        source: raw.source || path.basename(filePath),
        source_url: raw.source_url || MCX_OFFICIAL_HOLIDAYS_URL,
        retrieved_at: raw.retrieved_at || null,
        document_sha256: raw.document_sha256 || null,
        document_identity: raw.document_identity || null,
        official_verified: Boolean(raw.official_verified),
        verification_status:
          raw.verification_status ||
          (raw.official_verified ? "OFFICIAL_VERIFIED" : holidays.length > 0 ? "CONFIGURED_UNVERIFIED" : "UNKNOWN"),
        valid_from: raw.valid_from || `${year}-01-01`,
        valid_until: raw.valid_until || `${year}-12-31`,
        note:
          raw.note ||
          (raw.official_verified
            ? `Verified MCX ${year} official calendar.`
            : `Local MCX ${year} calendar requires official circular verification.`),
        holidays,
        special_sessions: Array.isArray(raw.special_sessions) ? raw.special_sessions : [],
      };
    } catch {
      return null;
    }
  }

  private createVersionedBackup(targetFile: string, year: number): string | null {
    if (!fs.existsSync(targetFile)) return null;
    const backupDir = path.join(this.paths.calendarsConfig, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = path.join(backupDir, `mcx_holidays_${year}.${stamp}.bak.json`);
    fs.copyFileSync(targetFile, dest);
    return dest;
  }

  async refreshFromOfficialSource(params: {
    year: number;
    sourceUrl?: string;
    fetchFn?: typeof fetch;
  }): Promise<{
    result: McxOfficialCalendarResult;
    activated: boolean;
    backup_path: string | null;
    comparison: McxCalendarComparisonResult | null;
  }> {
    ensureAppDirectories(this.paths);
    const existing = this.loadYearCalendar(params.year);
    const fetched = await fetchOfficialMcxHolidays({
      year: params.year,
      sourceUrl: params.sourceUrl,
      fetchFn: params.fetchFn,
    });

    if (fetched.status !== "VERIFIED_OFFICIAL" || fetched.holidays.length === 0) {
      // Preserve previous valid calendar; persist explicit NOT_PUBLISHED/UNKNOWN status if 2027 doesn't have one yet
      if (params.year >= 2027 && !existing) {
        const metaPath = path.join(this.paths.calendarsConfig, `mcx_holidays_${params.year}_status.json`);
        fs.writeFileSync(
          metaPath,
          JSON.stringify(
            {
              exchange: "MCX",
              year: params.year,
              status: fetched.status,
              verification_status: fetched.verification_status,
              source_url: fetched.source_url,
              retrieved_at: fetched.retrieved_at,
              note: fetched.note,
            },
            null,
            2
          ) + "\n",
          "utf-8"
        );
      }
      return {
        result: fetched,
        activated: false,
        backup_path: null,
        comparison: null,
      };
    }

    const comparison = existing
      ? compareLocalWithOfficialMcxCalendar(params.year, existing.holidays, fetched.holidays)
      : null;
    if (comparison) {
      this.lastComparisons.set(params.year, comparison);
    }

    const targetPath = this.getCalendarFilePath(params.year);
    const backupPath = this.createVersionedBackup(targetPath, params.year);
    const nextRecord: ManagedYearCalendarRecord = {
      calendar_id: `MCX_${params.year}`,
      exchange: "MCX",
      year: params.year,
      timezone: "Asia/Kolkata",
      source: "OFFICIAL_MCX_TRADING_HOLIDAYS",
      source_url: fetched.source_url,
      retrieved_at: fetched.retrieved_at,
      document_sha256: fetched.document_sha256,
      document_identity: fetched.document_identity,
      official_verified: true,
      verification_status: "OFFICIAL_VERIFIED",
      valid_from: `${params.year}-01-01`,
      valid_until: `${params.year}-12-31`,
      note: `Officially verified from ${fetched.source_url} at ${fetched.retrieved_at} (${fetched.holidays.length} holidays).`,
      holidays: fetched.holidays,
      special_sessions: existing?.special_sessions || [],
    };
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, JSON.stringify(nextRecord, null, 2) + "\n", "utf-8");
    this.notifyListeners(params.year, "OFFICIAL_VERIFIED");

    return {
      result: fetched,
      activated: true,
      backup_path: backupPath,
      comparison,
    };
  }

  getStatusReport(): McxCalendarStatusReport {
    const c2026 = this.loadYearCalendar(2026);
    const c2027 = this.loadYearCalendar(2027);
    const s2027Path = path.join(this.paths.calendarsConfig, "mcx_holidays_2027_status.json");
    let s2027Meta: { verification_status?: string; retrieved_at?: string; note?: string } | null = null;
    if (fs.existsSync(s2027Path)) {
      try {
        s2027Meta = JSON.parse(fs.readFileSync(s2027Path, "utf-8"));
      } catch {
        s2027Meta = null;
      }
    }

    return {
      checked_at: new Date().toISOString(),
      exchange: "MCX",
      official_source_url: MCX_OFFICIAL_HOLIDAYS_URL,
      years: {
        y2026: {
          status: !c2026
            ? "MISSING"
            : c2026.official_verified
            ? "OFFICIAL_VERIFIED"
            : "CONFIGURED_UNVERIFIED",
          holiday_count: c2026?.holidays.length ?? 0,
          source: c2026?.source || "NONE",
          retrieved_at: c2026?.retrieved_at || null,
          document_identity: c2026?.document_identity || null,
          note:
            c2026?.note ||
            "MCX 2026 holiday calendar missing.",
          last_comparison: this.lastComparisons.get(2026) ?? null,
        },
        y2027: {
          status: c2027?.official_verified
            ? "OFFICIAL_VERIFIED"
            : "NOT_PUBLISHED",
          holiday_count: c2027?.holidays.length ?? 0,
          retrieved_at: c2027?.retrieved_at || s2027Meta?.retrieved_at || null,
          document_identity: c2027?.document_identity || null,
          note:
            c2027?.note ||
            s2027Meta?.note ||
            "MCX 2027 exchange holiday calendar not published/verified yet; status strictly NOT_PUBLISHED (zero fabricated dates).",
        },
      },
      non_fabrication_policy:
        "Unpublished festival dates and special sessions are never fabricated; uncertain exchange holiday days never assume confirmed open.",
    };
  }
}

export const mcxCalendarManager = new McxCalendarManager(appPaths);
