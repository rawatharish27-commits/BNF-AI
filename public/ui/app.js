import {
  state,
  esc,
  safeStatus,
  fmtTs,
  stateTag,
  loadPrefs,
  savePrefs,
  fetchCoreSnapshot,
  loadPageDataset,
  WORKSPACES,
  PAGE_MAP,
} from "./core.js";
import { TIMEFRAMES } from "./nav_registry.js";
import { renderMainChart } from "./chart.js";
import { renderCommandWorkspace } from "./ws_command.js";
import { renderMarketWorkspace } from "./ws_market.js";
import { renderResearchWorkspace } from "./ws_research.js";
import { renderValidationWorkspace, renderUniverseWorkspace } from "./ws_validation_universe.js";
import { renderAutomationWorkspace, renderPlatformWorkspace } from "./ws_ops_control.js";

let replayTimer = null;

function applySidebarState() {
  document.body.classList.toggle("sidebar-collapsed", Boolean(state.sidebarCollapsed));
  document.querySelectorAll(".ws-group").forEach((grp) => {
    const wsId = grp.getAttribute("data-workspace");
    if (wsId === state.workspace) {
      grp.classList.add("active", "expanded");
    } else {
      grp.classList.remove("active");
    }
  });
}

function updateHeaderStatus() {
  const mkt = state.data.market || {};
  const conn = state.data.connection || {};
  const md = state.data.marketData || {};
  const svcs = state.data.services || {};
  const alerts = state.data.alertsLedger || {};

  const sessEl = document.getElementById("hdr-session-val");
  const feedEl = document.getElementById("hdr-feed-val");
  const feedDot = document.getElementById("hdr-feed-dot");
  const sysEl = document.getElementById("hdr-sys-val");
  const sysDot = document.getElementById("hdr-sys-dot");
  const syncEl = document.getElementById("hdr-last-sync");

  if (sessEl) sessEl.textContent = safeStatus(mkt.state, "UNKNOWN");

  const wsState = safeStatus(conn.ws_lifecycle_state || conn.state, "IDLE");
  const feedLabel = md.is_stale ? "STALE" : wsState;
  if (feedEl) feedEl.textContent = feedLabel;
  if (feedDot) {
    feedDot.className = "live-dot " + (/CONNECTED|LIVE|OPEN/.test(feedLabel) ? "ok" : /STALE|STARTING|RECONNECT/.test(feedLabel) ? "warn" : "err");
  }

  const sysLabel = safeStatus(svcs.overall_status || (state.data.health?.ok ? "HEALTHY" : "UNKNOWN"));
  if (sysEl) sysEl.textContent = sysLabel;
  if (sysDot) {
    sysDot.className = "live-dot " + (/HEALTHY|OK|PASS/.test(sysLabel) ? "ok" : /DEGRADED|WARN/.test(sysLabel) ? "warn" : "err");
  }

  if (syncEl) {
    syncEl.textContent = state.lastPollAt ? fmtTs(state.lastPollAt, true) : "Syncing…";
  }

  const alertBtn = document.getElementById("hdr-alerts-btn");
  if (alertBtn) {
    const failedCount = (alerts.records || []).filter((r) => String(r.state || "").toUpperCase() === "FAILED").length;
    alertBtn.title = failedCount > 0 ? `Telegram Delivery (${failedCount} failed)` : "Telegram Delivery & Alert Ledger";
  }

  document.querySelectorAll("[data-hdr-underlying]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-hdr-underlying") === state.underlying);
  });
  document.querySelectorAll("[data-hdr-tf]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-hdr-tf") === state.tf);
  });
}

function renderActiveView() {
  const pageMeta = PAGE_MAP.get(state.page);
  if (!pageMeta) return;
  const wsMeta = WORKSPACES.find((w) => w.id === pageMeta.workspaceId);

  // Update breadcrumb + header
  const bcEl = document.getElementById("view-breadcrumb");
  const titleEl = document.getElementById("view-title");
  const subEl = document.getElementById("view-subtitle");
  const tabsEl = document.getElementById("workspace-subtabs");

  if (bcEl) bcEl.textContent = `${pageMeta.workspaceCode} · ${pageMeta.workspaceLabel.toUpperCase()} / ${pageMeta.label.toUpperCase()}`;
  if (titleEl) titleEl.textContent = pageMeta.label;
  if (subEl) subEl.textContent = pageMeta.subtitle;

  if (tabsEl && wsMeta) {
    tabsEl.innerHTML = wsMeta.pages
      .map(
        (p) =>
          `<button class="subtab-btn ${p.id === state.page ? "active" : ""}" data-nav-page="${esc(p.id)}">${esc(p.label)}</button>`
      )
      .join("");
  }

  // Toggle workspace containers & active page host
  document.querySelectorAll(".ws-container").forEach((el) => {
    el.classList.toggle("active", el.id === `ws-${state.workspace}`);
  });
  document.querySelectorAll(".page-host").forEach((el) => {
    el.classList.toggle("active", el.id === `page-${state.page}`);
  });
  document.querySelectorAll(".nav-page-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-nav-page") === state.page);
  });

  applySidebarState();
  updateHeaderStatus();

  // Render content into target mount inside #page-<id> (using [data-page-mount] if present)
  const pageContainer = document.getElementById(`page-${state.page}`);
  if (!pageContainer) return;
  const host = pageContainer.querySelector("[data-page-mount]") || pageContainer;

  if (state.workspace === "command-center") {
    renderCommandWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "market-intelligence") {
    renderMarketWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "research-intelligence") {
    renderResearchWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "research-validation") {
    renderValidationWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "market-universe") {
    renderUniverseWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "automation-supervision") {
    renderAutomationWorkspace(state.page, host, fullRefresh);
  } else if (state.workspace === "platform-control") {
    renderPlatformWorkspace(state.page, host, fullRefresh);
  }
}

export async function navigateTo(pageId, customWsId) {
  const meta = PAGE_MAP.get(pageId);
  if (!meta) return;
  state.page = meta.id;
  state.workspace = customWsId || meta.workspaceId;
  savePrefs();
  document.body.classList.remove("mobile-drawer-open");

  if (window.location.hash !== `#${state.workspace}/${state.page}`) {
    history.replaceState(null, "", `#${state.workspace}/${state.page}`);
  }

  renderActiveView();
  await loadPageDataset(state.workspace, state.page);
  renderActiveView();
}

export async function fullRefresh(forceHeavy = false) {
  if (state.refreshInFlight) return;
  state.refreshInFlight = true;
  try {
    await fetchCoreSnapshot(forceHeavy);
    await loadPageDataset(state.workspace, state.page, forceHeavy);
    renderActiveView();
  } finally {
    state.refreshInFlight = false;
  }
}

function stepReplay(chartCanvasId, emptyId, tooltipId, hudId, sliderId, counterId) {
  const bars = state.data.analytics?.candles || [];
  if (!bars.length) return;
  if (state.replayIndex <= 0 || state.replayIndex >= bars.length) {
    state.replayIndex = Math.min(35, bars.length);
  } else {
    state.replayIndex += 1;
  }
  const slider = document.getElementById(sliderId);
  const counter = document.getElementById(counterId);
  if (slider) slider.value = String(state.replayIndex);
  if (counter) counter.textContent = `Bar ${state.replayIndex}/${bars.length}`;
  renderMainChart(chartCanvasId, emptyId, tooltipId, hudId);
  if (state.replayIndex >= bars.length) {
    state.replayPlaying = false;
    clearInterval(replayTimer);
    replayTimer = null;
  }
}

function wireGlobalEvents() {
  // Delegated navigation clicks across sidebar, top tabs, and drill-down cards
  document.addEventListener("click", (evt) => {
    const navBtn = evt.target.closest("[data-nav-page]");
    if (navBtn) {
      navigateTo(navBtn.getAttribute("data-nav-page"));
      return;
    }

    const jumpEl = evt.target.closest("[data-jump-page]");
    if (jumpEl && !evt.target.closest("button[data-chart-tf], input, label, select")) {
      navigateTo(jumpEl.getAttribute("data-jump-page"));
      return;
    }

    const loadSeriesBtn = evt.target.closest("[data-load-series]");
    if (loadSeriesBtn) {
      const inst = loadSeriesBtn.getAttribute("data-load-series");
      const tf = loadSeriesBtn.getAttribute("data-load-tf");
      state.customInstrument = inst || "";
      if (tf && TIMEFRAMES.includes(tf)) state.tf = tf;
      if (inst && inst.startsWith("NIFTY")) state.underlying = "NIFTY";
      else if (inst && inst.startsWith("BANKNIFTY")) state.underlying = "BANKNIFTY";
      savePrefs();
      navigateTo("chart-studio");
      fullRefresh(true);
      return;
    }

    const wsTrig = evt.target.closest(".ws-trigger");
    if (wsTrig) {
      const grp = wsTrig.closest(".ws-group");
      if (!grp) return;
      if (document.body.classList.contains("sidebar-collapsed")) {
        state.sidebarCollapsed = false;
        savePrefs();
        applySidebarState();
      }
      grp.classList.toggle("expanded");
      return;
    }

    const tfBtn = evt.target.closest("[data-chart-tf]");
    if (tfBtn) {
      state.tf = tfBtn.getAttribute("data-chart-tf");
      savePrefs();
      fullRefresh(true);
      return;
    }

    const hdrUnd = evt.target.closest("[data-hdr-underlying]");
    if (hdrUnd) {
      state.underlying = hdrUnd.getAttribute("data-hdr-underlying");
      state.customInstrument = "";
      savePrefs();
      fullRefresh(true);
      return;
    }

    const hdrTf = evt.target.closest("[data-hdr-tf]");
    if (hdrTf) {
      state.tf = hdrTf.getAttribute("data-hdr-tf");
      savePrefs();
      fullRefresh(true);
      return;
    }

    if (evt.target.id === "ov-replay-toggle" || evt.target.id === "cs-replay-toggle") {
      state.replayMode = !state.replayMode;
      if (!state.replayMode) {
        state.replayPlaying = false;
        clearInterval(replayTimer);
        replayTimer = null;
      } else {
        const len = (state.data.analytics?.candles || []).length;
        state.replayIndex = Math.max(20, Math.min(len, Math.floor(len * 0.65)));
      }
      renderActiveView();
      return;
    }

    if (evt.target.id === "ov-replay-play" || evt.target.id === "cs-replay-play") {
      state.replayPlaying = !state.replayPlaying;
      if (state.replayPlaying) {
        const isOv = evt.target.id === "ov-replay-play";
        clearInterval(replayTimer);
        replayTimer = setInterval(() => {
          stepReplay(
            isOv ? "ov-main-chart" : "cs-main-chart",
            isOv ? "ov-chart-empty" : "cs-chart-empty",
            isOv ? "ov-chart-tooltip" : "cs-chart-tooltip",
            isOv ? "ov-chart-hud" : "cs-chart-hud",
            isOv ? "ov-replay-slider" : "cs-replay-slider",
            isOv ? "ov-replay-counter" : "cs-replay-counter"
          );
        }, 450);
      } else {
        clearInterval(replayTimer);
        replayTimer = null;
      }
      renderActiveView();
    }
  });

  document.addEventListener("change", (evt) => {
    const ovChk = evt.target.closest("[data-overlay-key]");
    if (ovChk) {
      const k = ovChk.getAttribute("data-overlay-key");
      state.overlays[k] = Boolean(ovChk.checked);
      savePrefs();
      if (state.page === "executive-overview") {
        renderMainChart("ov-main-chart", "ov-chart-empty", "ov-chart-tooltip", "ov-chart-hud");
      } else if (state.page === "chart-studio") {
        renderMainChart("cs-main-chart", "cs-chart-empty", "cs-chart-tooltip", "cs-chart-hud");
      }
    }
  });

  document.addEventListener("input", (evt) => {
    if (evt.target.id === "ov-replay-slider" || evt.target.id === "cs-replay-slider") {
      state.replayIndex = Number(evt.target.value);
      const isOv = evt.target.id === "ov-replay-slider";
      const total = (state.data.analytics?.candles || []).length;
      const counter = document.getElementById(isOv ? "ov-replay-counter" : "cs-replay-counter");
      if (counter) counter.textContent = `Bar ${state.replayIndex}/${total}`;
      renderMainChart(
        isOv ? "ov-main-chart" : "cs-main-chart",
        isOv ? "ov-chart-empty" : "cs-chart-empty",
        isOv ? "ov-chart-tooltip" : "cs-chart-tooltip",
        isOv ? "ov-chart-hud" : "cs-chart-hud"
      );
    }
  });

  document.getElementById("btn-toggle-sidebar")?.addEventListener("click", () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    savePrefs();
    applySidebarState();
  });

  document.getElementById("btn-mobile-menu")?.addEventListener("click", () => {
    document.body.classList.toggle("mobile-drawer-open");
  });

  document.getElementById("drawer-backdrop")?.addEventListener("click", () => {
    document.body.classList.remove("mobile-drawer-open");
  });

  document.getElementById("btn-force-refresh")?.addEventListener("click", () => {
    fullRefresh(true);
  });

  window.addEventListener("resize", () => {
    if (state.page === "executive-overview") {
      renderMainChart("ov-main-chart", "ov-chart-empty", "ov-chart-tooltip", "ov-chart-hud");
    } else if (state.page === "chart-studio") {
      renderMainChart("cs-main-chart", "cs-chart-empty", "cs-chart-tooltip", "cs-chart-hud");
    }
  });
}

function resolveInitialRoute() {
  const hash = window.location.hash.replace(/^#/, "");
  if (hash.includes("/")) {
    const [ws, pg] = hash.split("/");
    if (pg && PAGE_MAP.has(pg)) {
      const meta = PAGE_MAP.get(pg);
      state.page = meta.id;
      state.workspace = ws && ws === meta.workspaceId ? ws : meta.workspaceId;
      return;
    }
  }
}

let pollTimer = null;
function scheduleNextPoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (!document.hidden && !state.refreshInFlight) {
      await fullRefresh(false);
    }
    scheduleNextPoll();
  }, 25000);
}

loadPrefs();
resolveInitialRoute();
wireGlobalEvents();
renderActiveView();
fullRefresh(true).finally(() => scheduleNextPoll());
