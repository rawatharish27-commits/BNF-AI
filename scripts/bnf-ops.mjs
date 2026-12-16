#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import http from "node:http";

const ROOT = process.cwd();
const IS_WIN = process.platform === "win32";
const DATA_DIR = path.join(ROOT, "data");
const EXPORTS_DIR = path.join(ROOT, "exports");
const LOGS_DIR = path.join(ROOT, "logs");
const DB_PATH = path.join(DATA_DIR, "bnf_research.sqlite");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const PID_FILE = path.join(DATA_DIR, "bnf.pid");
const LOG_FILE = path.join(LOGS_DIR, "bnf_terminal.log");
const ENV_FILE = path.join(ROOT, ".env");
const ENV_EXAMPLE_FILE = path.join(ROOT, ".env.example");

function loadDotEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  try {
    const lines = fs.readFileSync(ENV_FILE, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (v && !process.env[k]) process.env[k] = v;
    }
  } catch {
    // ignore
  }
}

loadDotEnv();
const PORT = Number(process.env.PORT || 3000);
const args = process.argv.slice(2);
const cmd = (args[0] || "status").toLowerCase();

function bytesToMb(n) {
  return Math.round((n / 1024 / 1024) * 100) / 100;
}

function getDirSizeBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += getDirSizeBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    // ignore
  }
  return total;
}

function checkNodeVersion() {
  const major = Number(process.versions.node.split(".")[0] || 0);
  if (major < 22) {
    console.error(`Node.js >= 22 required (detected ${process.version}).`);
    process.exit(1);
  }
}

function cmdInstall() {
  checkNodeVersion();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  fs.mkdirSync(EXPORTS_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  if (!fs.existsSync(ENV_FILE) && fs.existsSync(ENV_EXAMPLE_FILE)) {
    fs.copyFileSync(ENV_EXAMPLE_FILE, ENV_FILE);
    console.log("[BNF-AI] Created starter .env from .env.example — fill ANGEL_* credentials to enable live auto-connect.");
  }
  const res = spawnSync("npm", ["install"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  if (res.status !== 0) process.exit(res.status ?? 1);
  cmdStatus();
}

function openDashboardWhenReady(url) {
  const deadline = Date.now() + 25_000;
  const poll = () => {
    const req = http.get(`${url}/health`, (res) => {
      res.resume();
      if (res.statusCode && res.statusCode < 400) {
        try {
          if (IS_WIN) {
            spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
          } else if (process.platform === "darwin") {
            spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
          } else if (process.env.TERMUX_VERSION) {
            spawn("termux-open-url", [url], { detached: true, stdio: "ignore" }).unref();
          } else {
            spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
          }
        } catch {
          // ignore headless browser open error
        }
        return;
      }
      if (Date.now() < deadline) setTimeout(poll, 600);
    });
    req.on("error", () => {
      if (Date.now() < deadline) setTimeout(poll, 600);
    });
    req.setTimeout(1500, () => req.destroy());
  };
  setTimeout(poll, 800);
}

function cmdStart() {
  checkNodeVersion();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  const dashUrl = `http://127.0.0.1:${PORT}`;
  const hasCreds = Boolean(process.env.ANGEL_API_KEY && process.env.ANGEL_CLIENT_CODE && process.env.ANGEL_PIN && process.env.ANGEL_TOTP_SECRET);
  console.log(`[BNF-AI] Server target: ${dashUrl} | Auto-connect .env credentials: ${hasCreds ? "READY" : "NOT_CONFIGURED (manual/UI entry)"}`);

  if (args.includes("--open")) {
    openDashboardWhenReady(dashUrl);
  }
  if (args.includes("--daemon")) {
    const out = fs.openSync(LOG_FILE, "a");
    const child = spawn("npm", ["run", "dev"], {
      cwd: ROOT,
      detached: true,
      shell: IS_WIN,
      stdio: ["ignore", out, out],
    });
    child.unref();
    fs.writeFileSync(PID_FILE, String(child.pid), { encoding: "utf-8", mode: 0o600 });
    console.log(JSON.stringify({ ok: true, mode: "daemon", url: dashUrl, pid: child.pid, log: LOG_FILE, auto_connect: hasCreds }, null, 2));
    return;
  }
  const run = spawnSync("npm", ["run", "dev"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function cmdStop() {
  if (!fs.existsSync(PID_FILE)) {
    console.log(JSON.stringify({ ok: true, stopped: false, reason: "No daemon PID file found." }, null, 2));
    return;
  }
  const pid = Number(fs.readFileSync(PID_FILE, "utf-8").trim());
  if (!Number.isInteger(pid) || pid <= 0) {
    fs.rmSync(PID_FILE, { force: true });
    console.log(JSON.stringify({ ok: true, stopped: false, reason: "Removed invalid PID file." }, null, 2));
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
    fs.rmSync(PID_FILE, { force: true });
    console.log(JSON.stringify({ ok: true, stopped: true, pid, signal: "SIGTERM" }, null, 2));
  } catch (err) {
    fs.rmSync(PID_FILE, { force: true });
    console.log(
      JSON.stringify(
        {
          ok: true,
          stopped: false,
          pid,
          reason: err instanceof Error ? err.message : "Process not running",
        },
        null,
        2
      )
    );
  }
}

function cmdStatus() {
  const mem = process.memoryUsage();
  const dbExists = fs.existsSync(DB_PATH);
  let integrity = "MISSING_DB";
  let sizeBytes = 0;
  if (dbExists) {
    sizeBytes = fs.statSync(DB_PATH).size;
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    try {
      const row = db.prepare("PRAGMA integrity_check").get();
      integrity = row?.integrity_check || "unknown";
    } finally {
      db.close();
    }
  }
  const logSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
  const diskUsedBytes = getDirSizeBytes(DATA_DIR) + getDirSizeBytes(LOGS_DIR) + getDirSizeBytes(EXPORTS_DIR);
  console.log(
    JSON.stringify(
      {
        status: integrity.toLowerCase() === "ok" || !dbExists ? "OK" : "DEGRADED",
        node_version: process.version,
        platform: process.platform,
        arch: process.arch,
        sqlite_path: DB_PATH,
        sqlite_exists: dbExists,
        sqlite_integrity: integrity,
        sqlite_size_mb: bytesToMb(sizeBytes),
        disk_used_mb: bytesToMb(diskUsedBytes),
        log_size_kb: Math.round((logSize / 1024) * 100) / 100,
        process_rss_mb: bytesToMb(mem.rss),
      },
      null,
      2
    )
  );
}

function cmdBackup() {
  if (!fs.existsSync(DB_PATH)) {
    console.error("SQLite database does not exist yet at", DB_PATH);
    process.exit(1);
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(BACKUP_DIR, `bnf_research_${stamp}.sqlite`);
  const db = new DatabaseSync(DB_PATH);
  try {
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  const buf = fs.readFileSync(dest);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const manifest = {
    backup_path: dest,
    sha256,
    size_bytes: buf.length,
    created_at: new Date().toISOString(),
  };
  fs.writeFileSync(`${dest}.manifest.json`, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
}

function cmdRestore(targetPath) {
  if (!targetPath) {
    console.error("Usage: node scripts/bnf-ops.mjs restore <backup_sqlite_path>");
    process.exit(1);
  }
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    console.error("Backup file not found:", resolved);
    process.exit(1);
  }
  const probe = new DatabaseSync(resolved, { readOnly: true });
  try {
    const row = probe.prepare("PRAGMA integrity_check").get();
    if (String(row?.integrity_check || "").toLowerCase() !== "ok") {
      console.error("Backup integrity check failed:", row);
      process.exit(1);
    }
  } finally {
    probe.close();
  }
  const preserved = `${DB_PATH}.pre-restore-${Date.now()}.bak`;
  if (fs.existsSync(DB_PATH)) {
    fs.copyFileSync(DB_PATH, preserved);
  }
  fs.copyFileSync(resolved, DB_PATH);
  console.log(JSON.stringify({ ok: true, restored_from: resolved, preserved_copy: preserved }, null, 2));
}

function cmdUpdate() {
  if (fs.existsSync(DB_PATH)) {
    cmdBackup();
  }
  const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  if (build.status !== 0) process.exit(build.status ?? 1);
  cmdStatus();
}

function cmdCleanup() {
  if (!args.includes("--confirm")) {
    console.error("Refusing cleanup without explicit --confirm flag. User data (SQLite, .env, credentials.env) is never deleted automatically.");
    process.exit(1);
  }
  const removed = [];
  for (const dir of [ROOT, DATA_DIR, LOGS_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith(".tmp") || entry.includes(".pre-restore-")) {
        const target = path.join(dir, entry);
        try {
          fs.rmSync(target, { force: true });
          removed.push(target);
        } catch {
          // ignore
        }
      }
    }
  }
  console.log(JSON.stringify({ ok: true, non_destructive: true, removed }, null, 2));
}

function cmdReplay() {
  const code = `
    import { runDeterministicReplayCheck, runReplayVersionComparison } from "./src/engines_core.ts";
    import { runNoLookaheadAudit, buildScenarioFixtures } from "./src/scenario_engine.ts";
    import { loadConfig } from "./src/store.ts";

    const cfg = loadConfig();
    const bars = [];
    let p = 52000;
    const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
    for (let i = 0; i < 120; i++) {
      const wave = Math.sin(i / 6) * 40 + ((i % 7) - 3) * 10;
      const open = p;
      const close = Math.max(48000, p + wave);
      const high = Math.max(open, close) + 22;
      const low = Math.min(open, close) - 20;
      bars.push({
        timestamp: new Date(baseMs + i * 300000).toISOString(),
        open, high, low, close, volume: 1200 + (i % 4) * 250
      });
      p = close;
    }
    const replay = runDeterministicReplayCheck(bars, cfg);
    const cmp = runReplayVersionComparison(bars, cfg, { ...cfg, version: cfg.version + "-alt", sweep_followup_bars: cfg.sweep_followup_bars + 2 });
    const audit = runNoLookaheadAudit({ bars, swings: [], transitions: [], swingLookback: cfg.swing_lookback });
    const fixtures = buildScenarioFixtures();
    console.log(JSON.stringify({
      replay,
      version_comparison: cmp,
      no_lookahead_passed: audit.passed,
      synthetic_fixture_count: fixtures.length,
      all_fixtures_synthetic: fixtures.every((f) => f.source === "SYNTHETIC")
    }, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function cmdBenchmark() {
  const code = `
    import { runDeterministicReplayCheck } from "./src/engines_core.ts";
    import { runChronologicalPaperSimulation } from "./src/paper_sim.ts";
    import { loadConfig } from "./src/store.ts";

    const cfg = loadConfig();
    const bars = [];
    let p = 52000;
    const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
    for (let i = 0; i < 500; i++) {
      const wave = Math.sin(i / 7) * 45 + ((i % 13) - 6) * 8;
      const open = p;
      const close = Math.max(48000, p + wave);
      const high = Math.max(open, close) + 28;
      const low = Math.min(open, close) - 24;
      bars.push({
        timestamp: new Date(baseMs + i * 300000).toISOString(),
        open, high, low, close, volume: 1200 + (i % 5) * 300
      });
      p = close;
    }
    const mem0 = process.memoryUsage();
    const cpu0 = process.cpuUsage();
    const t0 = performance.now();
    const replay = runDeterministicReplayCheck(bars, cfg);
    const paper = runChronologicalPaperSimulation(bars, {
      underlying: "BANKNIFTY",
      timeframe: "5m",
      variant: "CLOSE_CONFIRMATION",
      slippage_points: 2,
      swing_lookback: cfg.swing_lookback
    });
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    const cpuDelta = process.cpuUsage(cpu0);
    const mem1 = process.memoryUsage();
    console.log(JSON.stringify({
      bars: bars.length,
      elapsed_ms: elapsedMs,
      cpu_user_ms: Math.round(cpuDelta.user / 1000),
      cpu_system_ms: Math.round(cpuDelta.system / 1000),
      rss_mb: Math.round((mem1.rss / 1024 / 1024) * 100) / 100,
      heap_used_mb: Math.round((mem1.heapUsed / 1024 / 1024) * 100) / 100,
      heap_delta_mb: Math.round(((mem1.heapUsed - mem0.heapUsed) / 1024 / 1024) * 100) / 100,
      replay_deterministic: replay.deterministic,
      paper_trades: paper.sample_size
    }, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function cmdCompact() {
  if (!fs.existsSync(DB_PATH)) {
    console.error("SQLite database does not exist yet at", DB_PATH);
    process.exit(1);
  }
  const before = fs.statSync(DB_PATH).size;
  const db = new DatabaseSync(DB_PATH);
  let integrity = "unknown";
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA optimize;");
    const row = db.prepare("PRAGMA integrity_check").get();
    integrity = String(row?.integrity_check || "unknown");
  } finally {
    db.close();
  }
  const after = fs.statSync(DB_PATH).size;
  console.log(JSON.stringify({ ok: integrity.toLowerCase() === "ok", integrity, before_bytes: before, after_bytes: after }, null, 2));
}

function cmdSeed() {
  const code = `
    import { store } from "./src/store.ts";
    const result = store.seedInbuiltMarketConditions(args.includes("--force"));
    console.log(JSON.stringify(result, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code.replace('args.includes("--force")', JSON.stringify(args.includes("--force")))], {
    cwd: ROOT,
    stdio: "inherit",
    shell: IS_WIN,
  });
  process.exit(run.status ?? 0);
}

function cmdScenarios() {
  const code = `
    import { store } from "./src/store.ts";
    const result = store.runComprehensiveScenarioSuite(true);
    console.log(JSON.stringify(result, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function cmdBacktest() {
  const code = `
    import { store } from "./src/store.ts";
    const res = store.runFullStrategySuiteAndSave();
    console.log(JSON.stringify({
      summary: res.summary,
      saved_runs: res.runs.map((r) => ({
        run_id: r.run_id,
        instrument: r.instrument,
        asset_class: r.asset_class,
        timeframe: r.timeframe,
        variant: r.variant,
        sample_size: r.sample_size,
        expectancy_pts: r.expectancy_pts,
        win_rate_pct: r.win_rate_pct,
        calibration_status: r.calibration_status
      }))
    }, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function cmdFetchAll() {
  const scope = (args[1] || "ALL").toUpperCase();
  const code = `
    import { store } from "./src/store.ts";
    import { startHistorySyncWorker } from "./src/smartapi.ts";
    if (!store.credentialsConfigured()) {
      console.log(JSON.stringify({ ok: false, reason: "Angel One credentials are not configured in .env or credentials.env." }, null, 2));
      process.exit(0);
    }
    startHistorySyncWorker(${JSON.stringify(scope)});
    const started = Date.now();
    const timer = setInterval(() => {
      if (!store.historyWorkerInFlight || Date.now() - started > 180000) {
        clearInterval(timer);
        console.log(JSON.stringify({
          ok: store.historyStatus.state === "READY",
          history_status: store.historyStatus
        }, null, 2));
        process.exit(store.historyStatus.state === "READY" ? 0 : 1);
      }
    }, 1000);
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

if (cmd === "install") {
  cmdInstall();
} else if (cmd === "start") {
  cmdStart();
} else if (cmd === "stop") {
  cmdStop();
} else if (cmd === "status" || cmd === "integrity") {
  cmdStatus();
} else if (cmd === "compact") {
  cmdCompact();
} else if (cmd === "backup") {
  cmdBackup();
} else if (cmd === "restore") {
  cmdRestore(args[1]);
} else if (cmd === "update") {
  cmdUpdate();
} else if (cmd === "cleanup") {
  cmdCleanup();
} else if (cmd === "replay") {
  cmdReplay();
} else if (cmd === "benchmark") {
  cmdBenchmark();
} else if (cmd === "seed") {
  cmdSeed();
} else if (cmd === "scenarios") {
  cmdScenarios();
} else if (cmd === "backtest") {
  cmdBacktest();
} else if (cmd === "fetch-all") {
  cmdFetchAll();
} else {
  console.log("BNF-AI Ops CLI (Read-Only Research Platform)");
  console.log("Commands: install | start [--daemon] [--open] | stop | status | integrity | compact | backup | restore <path> | update | cleanup --confirm | replay | benchmark | seed [--force] | scenarios | backtest | fetch-all [ALL|SPOT|FUTURES|OPTIONS|STOCKS]");
}

