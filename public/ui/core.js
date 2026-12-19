import { WORKSPACES, PAGE_MAP } from "./nav_registry.js";

export const PREF_STORAGE_KEY = "bnf_ui_strict_prefs_v1";

export const state = {
  workspace: "command-center",
  page: "executive-overview",
  underlying: "BANKNIFTY",
  asset: "AUTO",
  tf: "5m",
  customInstrument: "",
  sidebarCollapsed: false,
  replayMode: false,
  replayIndex: -1,
  replayPlaying: false,
  overlays: {
    bos: true,
    choch: true,
    fvg: true,
    ob: true,
    liquidity: true,
    pdh_pdl: true,
  },
  coreLoading: false,
  refreshInFlight: false,
  lastPollAt: null,
  coreError: null,
  bearerToken: "",
  _heavyCache: {
    scenariosKey: "",
    scenariosAt: 0,
    replayKey: "",
    replayAt: 0,
  },
  // Cached endpoint responses (keyed by endpoint tag or underlying:tf)
  data: {
    health: null,
    market: null,
    connection: null,
    setupStatus: null,
    marketData: null,
    externalFeeds: null,
    analytics: null,
    candles: null,
    historyCatalog: null,
    engines: null,
    scenarios: null,
    adaptiveDecision: null,
    decision: null,
    psychology: null,
    stocks: null,
    services: null,
    logs: null,
    alertsLedger: null,
    // Lazy workspace datasets
    reconciliation: null,
    ticksTelemetry: null,
    ticksRejections: null,
    ingestionState: null,
    quality: null,
    resources: null,
    capabilities: null,
    storageStats: null,
    dbMigrations: null,
    dbLedgers: null,
    config: null,
    riskSettings: null,
    storagePolicy: null,
    configHealth: null,
    freshnessDeps: null,
    freshnessPolicies: null,
    signals: null,
    signalsLedger: null,
    strategyRuns: null,
    conditions: null,
    fixtures: null,
    replay: null,
    paperEval: null,
    calibration: null,
    nifty500: null,
    nifty500Breadth: null,
    nifty500Coverage: null,
    nifty500Batch: null,
    commodities: null,
    commoditiesCoverage: null,
    commodityDetail: null,
    mcxCalendar: null,
    instruments: null,
    instrumentVersions: null,
    supervisorStatus: null,
    psychologyCompare: null,
    psychologyValidators: null,
    psychologyHistory: null,
    exportsList: null,
    candidates: null,
    stream: null,
  },
};

export function esc(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeStatus(val, fallback = "UNKNOWN") {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  if (!s || s === "undefined" || s === "null" || s === "NaN") return fallback;
  return s;
}

export function fmtNum(val, decimals = 2, fallback = "—") {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return n.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtPrice(val, fallback = "UNKNOWN") {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtSigned(val, decimals = 2, suffix = "", fallback = "—") {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(decimals)}${suffix}`;
}

export function fmtInt(val, fallback = "—") {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(n).toLocaleString("en-IN");
}

export function fmtTs(iso, withSeconds = false) {
  if (!iso) return "UNKNOWN";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }) + " IST";
}

export function statusClass(raw) {
  const s = safeStatus(raw, "UNKNOWN").toUpperCase();
  if (/HEALTHY|LIVE_FRESH|LIVE|PASS|OBSERVED|ACTIVE|VALID|APPROVED|BULLISH|ELIGIBLE|CONFIRMED|SENT|CALIBRATED|CONNECTED|ALIGNED|OK/.test(s)) {
    if (/UNCONFIGURED|UNAVAILABLE|UNKNOWN|INVALID|REJECT|EXPIRED|DEGRADED|STALE|NO_/.test(s)) {
      // fall through below
    } else {
      return "state-HEALTHY";
    }
  }
  if (/FAILED|FAIL|ERROR|BLOCKED|BEARISH|INVALIDATED|REJECTED|CONFLICTED|EXPIRED|CRITICAL|MISSED|CROSSED/.test(s)) {
    return "state-FAILED";
  }
  if (/DEGRADED|STALE|WARN|PARTIAL|PROXY|MONITORING|CANDIDATE|HISTORICAL|DERIVED|PROVISIONAL|PROPOSED|WATCH|BALANCED|NEUTRAL/.test(s)) {
    return "state-DEGRADED";
  }
  if (/HYPOTHESIS|INFO|AUDIT/.test(s)) return "state-HYPOTHESIS";
  return "state-UNKNOWN";
}

export function stateTag(raw, customLabel) {
  const txt = safeStatus(customLabel ?? raw, "UNKNOWN");
  return `<span class="state-tag ${statusClass(raw)}">${esc(txt)}</span>`;
}

export function provenanceTag(raw) {
  const s = safeStatus(raw, "UNKNOWN").toUpperCase();
  return `<span class="state-tag ${statusClass(s)}">${esc(s)}</span>`;
}

export function guardBox(title, detail, badge = "NO SAMPLE") {
  return `<div class="guard-box">
    <div style="margin-bottom:6px;">${stateTag(badge, badge)}</div>
    <strong>${esc(title)}</strong>
    <div class="c-muted" style="font-size:11.5px;">${esc(detail || "INSUFFICIENT DATA — verified empirical records unavailable.")}</div>
  </div>`;
}

export function svgRing(pct, color = "var(--accent)", centerText) {
  const safe = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Number(pct))) : 0;
  const r = 30;
  const c = 2 * Math.PI * r;
  const offset = c - (safe / 100) * c;
  const label = centerText ?? `${Math.round(safe)}%`;
  return `<svg class="ring-svg" viewBox="0 0 76 76" aria-hidden="true">
    <circle cx="38" cy="38" r="${r}" fill="none" stroke="var(--bg-canvas)" stroke-width="7"></circle>
    <circle cx="38" cy="38" r="${r}" fill="none" stroke="${color}" stroke-width="7"
      stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
      stroke-linecap="butt" transform="rotate(-90 38 38)"></circle>
    <text x="38" y="42" text-anchor="middle" fill="var(--text-primary)" font-family="JetBrains Mono, monospace" font-size="13" font-weight="700">${esc(label)}</text>
  </svg>`;
}

export function showToast(msg, isErr = false) {
  const el = document.getElementById("toast-banner");
  if (!el) return;
  el.textContent = String(msg || "");
  el.style.borderColor = isErr ? "var(--bear)" : "var(--accent)";
  el.style.display = "block";
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.style.display = "none";
  }, 4200);
}

function buildHeaders(isJson = false) {
  const h = {};
  if (isJson) h["Content-Type"] = "application/json";
  if (state.bearerToken) h["Authorization"] = `Bearer ${state.bearerToken}`;
  return h;
}

export async function apiGet(url, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: buildHeaders(false), signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      throw new Error(json?.detail || json?.error || `HTTP ${res.status} on ${url}`);
    }
    return json;
  } finally {
    clearTimeout(t);
  }
}

export async function apiPost(url, body = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: buildHeaders(true),
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      throw new Error(json?.detail || json?.error || `HTTP ${res.status} on ${url}`);
    }
    return json;
  } finally {
    clearTimeout(t);
  }
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREF_STORAGE_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p && typeof p === "object") {
      if (p.underlying === "NIFTY" || p.underlying === "BANKNIFTY") state.underlying = p.underlying;
      if (p.tf) state.tf = p.tf;
      if (p.asset) state.asset = p.asset;
      if (typeof p.sidebarCollapsed === "boolean") state.sidebarCollapsed = p.sidebarCollapsed;
      if (p.overlays && typeof p.overlays === "object") {
        state.overlays = { ...state.overlays, ...p.overlays };
      }
      if (p.page && PAGE_MAP.has(p.page)) {
        const meta = PAGE_MAP.get(p.page);
        state.page = meta.id;
        state.workspace = meta.workspaceId;
      }
      if (typeof p.bearerToken === "string") state.bearerToken = p.bearerToken;
    }
  } catch {
    // ignore corrupted local preferences
  }
}

export function savePrefs() {
  try {
    localStorage.setItem(
      PREF_STORAGE_KEY,
      JSON.stringify({
        workspace: state.workspace,
        page: state.page,
        underlying: state.underlying,
        asset: state.asset,
        tf: state.tf,
        sidebarCollapsed: state.sidebarCollapsed,
        overlays: state.overlays,
        bearerToken: state.bearerToken,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

async function safeAssign(key, promise, epoch = state._requestEpoch) {
  const attemptedAt = new Date().toISOString();
  if (!state.pollStatus) state.pollStatus = {};
  try {
    const val = await promise;
    if (epoch != null && state._requestEpoch != null && epoch !== state._requestEpoch) {
      return false;
    }
    state.data[key] = val;
    state.pollStatus[key] = { ok: true, attemptedAt, lastSuccessAt: attemptedAt, error: null };
    return true;
  } catch (err) {
    if (epoch != null && state._requestEpoch != null && epoch !== state._requestEpoch) {
      return false;
    }
    state.pollStatus[key] = {
      ok: false,
      attemptedAt,
      lastSuccessAt: state.pollStatus[key]?.lastSuccessAt || null,
      error: err instanceof Error ? err.message : String(err),
    };
    return false;
  }
}

export async function fetchCoreSnapshot(forceHeavy = false) {
  if (state.coreLoading) return;
  state.coreLoading = true;
  state.coreError = null;
  const epoch = (state._requestEpoch = (state._requestEpoch || 0) + 1);
  const attemptedAt = new Date().toISOString();
  state.lastPollAttemptAt = attemptedAt;
  const u = encodeURIComponent(state.underlying);
  const tf = encodeURIComponent(state.tf);
  const assetQ = state.asset && state.asset !== "AUTO" ? `&asset=${encodeURIComponent(state.asset)}` : "";
  const instQ = state.customInstrument ? `&instrument=${encodeURIComponent(state.customInstrument)}` : "";
  const candleAsset = state.asset === "SPOT" ? "SPOT" : "FUTURES";
  const now = Date.now();
  const sKey = `${state.underlying}|${state.tf}|${state.asset || "AUTO"}|${state.customInstrument || ""}`;
  const needsScenarios =
    forceHeavy ||
    !state.data.scenarios ||
    state._heavyCache.scenariosKey !== sKey ||
    ((state.workspace === "command-center" || state.workspace === "research-intelligence") &&
      now - state._heavyCache.scenariosAt > 45000);

  try {
    // Wave 1: lightweight real-time telemetry & market overview
    const wave1Results = await Promise.all([
      safeAssign("health", apiGet("/health"), epoch),
      safeAssign("market", apiGet("/market"), epoch),
      safeAssign("connection", apiGet("/connection"), epoch),
      safeAssign("setupStatus", apiGet("/setup/status"), epoch),
      safeAssign("marketData", apiGet("/market-data"), epoch),
      safeAssign("externalFeeds", apiGet("/external-feeds"), epoch),
      safeAssign("services", apiGet("/system/services"), epoch),
      safeAssign("engines", apiGet("/engines"), epoch),
    ]);

    // Wave 2: main chart, analytics, decisions, psychology & events
    const wave2 = [
      safeAssign("analytics", apiGet(`/analytics?underlying=${u}&tf=${tf}${assetQ}${instQ}`), epoch),
      safeAssign("candles", apiGet(`/candles?underlying=${u}&asset=${candleAsset}&tf=${tf}${instQ}`), epoch),
      safeAssign("historyCatalog", apiGet("/history/catalog"), epoch),
      safeAssign("adaptiveDecision", apiGet(`/adaptive-decision?underlying=${u}&tf=${tf}${assetQ}${instQ}`), epoch),
      safeAssign("psychology", apiGet(`/psychology?underlying=${u}&tf=${tf}${assetQ}${instQ}`), epoch),
      safeAssign("stocks", apiGet("/stocks?scope=starter"), epoch),
      safeAssign("logs", apiGet("/system/logs"), epoch),
      safeAssign("alertsLedger", apiGet("/alerts/ledger"), epoch),
    ];
    if (needsScenarios) {
      wave2.push(
        safeAssign("scenarios", apiGet(`/scenarios?underlying=${u}&tf=${tf}${assetQ}${instQ}`, 25000), epoch).then((ok) => {
          if (ok && state._requestEpoch === epoch) {
            state._heavyCache.scenariosKey = sKey;
            state._heavyCache.scenariosAt = Date.now();
          }
          return ok;
        })
      );
    }
    const wave2Results = await Promise.all(wave2);

    if (state._requestEpoch !== epoch) return;
    const allResults = [...wave1Results, ...wave2Results];
    const okCount = allResults.filter(Boolean).length;
    const failCount = allResults.length - okCount;
    if (okCount === 0) {
      state.coreError = `All ${allResults.length} core requests failed — showing cached data (stale).`;
    } else {
      state.lastPollAt = new Date().toISOString();
      if (failCount > 0) {
        state.coreError = `${failCount}/${allResults.length} endpoints failed — affected panels marked stale.`;
      } else {
        state.coreError = null;
      }
    }
  } catch (err) {
    state.coreError = err instanceof Error ? err.message : String(err);
  } finally {
    state.coreLoading = false;
  }
}

export async function loadPageDataset(wsId, pageId, force = false) {
  const u = encodeURIComponent(state.underlying);
  const tf = encodeURIComponent(state.tf);
  const tasks = [];

  if (wsId === "command-center") {
    if (pageId === "global-context") tasks.push(safeAssign("externalFeeds", apiGet("/external-feeds")));
    if (pageId === "system-readiness") tasks.push(safeAssign("resources", apiGet("/system/resources")));
  }

  if (wsId === "market-intelligence") {
    if (pageId === "market-monitor") {
      tasks.push(safeAssign("historyCatalog", apiGet("/history/catalog")));
      tasks.push(safeAssign("commodities", apiGet("/commodities")));
    }
    if (pageId === "futures-positioning") {
      tasks.push(safeAssign("reconciliation", apiGet(`/reconciliation?underlying=${u}&tf=${tf}`)));
    }
  }

  if (wsId === "research-intelligence") {
    if (pageId === "scenario-catalogue" && (force || !state.data.fixtures)) {
      tasks.push(safeAssign("fixtures", apiGet("/scenarios/fixtures")));
    }
    if (pageId === "psychology-intel") {
      tasks.push(safeAssign("psychologyValidators", apiGet(`/psychology/validators?underlying=${u}&tf=${tf}`)));
      tasks.push(safeAssign("psychologyCompare", apiGet(`/psychology/compare?underlying=${u}&tf=${tf}`)));
      tasks.push(safeAssign("psychologyHistory", apiGet("/psychology/history?limit=40")));
    }
    if (pageId === "evidence-explorer") tasks.push(safeAssign("signalsLedger", apiGet("/signals/ledger?limit=80")));
  }

  if (wsId === "research-validation") {
    if (pageId === "replay-studio" || pageId === "no-lookahead-auditor" || pageId === "version-comparison") {
      const rKey = `${state.underlying}|${state.tf}`;
      const replayFresh =
        !force &&
        state.data.replay &&
        state._heavyCache.replayKey === rKey &&
        Date.now() - state._heavyCache.replayAt < 90000;
      if (!replayFresh) {
        tasks.push(
          safeAssign("replay", apiGet(`/scenarios/replay?underlying=${u}&tf=${tf}`, 35000)).then((ok) => {
            if (ok) {
              state._heavyCache.replayKey = rKey;
              state._heavyCache.replayAt = Date.now();
            }
            return ok;
          })
        );
      }
      tasks.push(safeAssign("exportsList", apiGet("/exports/list")));
    }
    if (pageId === "paper-research") {
      tasks.push(safeAssign("paperEval", apiGet(`/scenarios/paper-eval?underlying=${u}&tf=${tf}&compare=1`, 30000)));
      tasks.push(safeAssign("strategyRuns", apiGet("/strategy/runs?limit=30")));
    }
    if (pageId === "probability-calibration") {
      tasks.push(safeAssign("calibration", apiGet(`/thresholds/calibrate?underlying=${u}&tf=${tf}`, 30000)));
    }
    if (pageId === "historical-performance") {
      tasks.push(safeAssign("strategyRuns", apiGet("/strategy/runs?limit=40")));
      tasks.push(safeAssign("signals", apiGet("/signals")));
      tasks.push(safeAssign("conditions", apiGet("/library/conditions")));
    }
  }

  if (wsId === "market-universe") {
    if (pageId === "nifty500-universe" || pageId === "sector-intel" || pageId === "market-breadth") {
      tasks.push(safeAssign("nifty500", apiGet("/universe/nifty500?limit=250")));
      tasks.push(safeAssign("nifty500Breadth", apiGet("/universe/nifty500/breadth")));
      tasks.push(safeAssign("nifty500Coverage", apiGet("/universe/nifty500/coverage")));
      tasks.push(safeAssign("nifty500Batch", apiGet("/universe/nifty500/batch-status")));
    }
    if (pageId === "mcx-commodities") {
      tasks.push(safeAssign("commodities", apiGet("/commodities")));
      tasks.push(safeAssign("commoditiesCoverage", apiGet("/commodities/coverage")));
    }
    if (pageId === "intermarket-feeds") {
      tasks.push(safeAssign("externalFeeds", apiGet("/external-feeds")));
    }
    if (pageId === "calendar-sessions") {
      tasks.push(safeAssign("market", apiGet("/market")));
      tasks.push(safeAssign("mcxCalendar", apiGet("/calendar/mcx/status")));
    }
    if (pageId === "instrument-registry") {
      tasks.push(safeAssign("instruments", apiGet("/instruments")));
      tasks.push(safeAssign("instrumentVersions", apiGet("/instruments/versions?limit=25")));
    }
  }

  if (wsId === "automation-supervision") {
    tasks.push(safeAssign("supervisorStatus", apiGet(`/supervisor/status?underlying=${u}`)));
    if (pageId === "diagnostics") {
      tasks.push(safeAssign("freshnessDeps", apiGet(`/freshness/dependencies?underlying=${u}`)));
      tasks.push(safeAssign("freshnessPolicies", apiGet("/freshness/policies")));
      tasks.push(safeAssign("psychologyValidators", apiGet(`/psychology/validators?underlying=${u}&tf=${tf}`)));
    }
    if (pageId === "telegram-delivery") tasks.push(safeAssign("alertsLedger", apiGet("/alerts/ledger")));
    if (pageId === "audit-trail") tasks.push(safeAssign("dbLedgers", apiGet("/db/ledgers")));
  }

  if (wsId === "platform-control") {
    if (pageId === "data-source-manager") {
      tasks.push(safeAssign("capabilities", apiGet("/system/capabilities")));
      tasks.push(safeAssign("stream", apiGet("/stream")));
      tasks.push(safeAssign("connection", apiGet("/connection")));
    }
    if (pageId === "data-quality-centre") {
      tasks.push(safeAssign("quality", apiGet("/quality")));
      tasks.push(safeAssign("ticksTelemetry", apiGet("/ticks/telemetry")));
      tasks.push(safeAssign("ticksRejections", apiGet("/ticks/rejections?limit=80")));
      tasks.push(safeAssign("ingestionState", apiGet("/ingestion/state")));
    }
    if (pageId === "service-monitor") {
      tasks.push(safeAssign("services", apiGet("/system/services")));
      tasks.push(safeAssign("resources", apiGet("/system/resources")));
    }
    if (pageId === "database-storage") {
      tasks.push(safeAssign("storageStats", apiGet("/storage/stats")));
      tasks.push(safeAssign("dbMigrations", apiGet("/db/migrations")));
      tasks.push(safeAssign("exportsList", apiGet("/exports/list")));
    }
    if (pageId === "configuration-centre") {
      tasks.push(safeAssign("config", apiGet("/config")));
      tasks.push(safeAssign("riskSettings", apiGet("/risk-settings")));
      tasks.push(safeAssign("storagePolicy", apiGet("/storage-policy")));
      tasks.push(safeAssign("configHealth", apiGet("/config/health")));
      tasks.push(safeAssign("setupStatus", apiGet("/setup/status")));
    }
    if (pageId === "security-access") {
      tasks.push(safeAssign("capabilities", apiGet("/system/capabilities")));
      tasks.push(safeAssign("connection", apiGet("/connection")));
    }
    if (pageId === "system-logs") {
      tasks.push(safeAssign("logs", apiGet("/system/logs")));
      tasks.push(safeAssign("alertsLedger", apiGet("/alerts/ledger")));
    }
  }

  await Promise.all(tasks);
}

export { WORKSPACES, PAGE_MAP };
