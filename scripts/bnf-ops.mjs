#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const IS_WIN = process.platform === "win32";
const DATA_DIR = path.join(ROOT, "data");
const CONFIG_DIR = path.join(ROOT, "config");
const EXPORTS_DIR = path.join(ROOT, "exports");
const LOGS_DIR = path.join(ROOT, "logs");
const DB_PATH = path.join(DATA_DIR, "bnf_research.sqlite");
const SECRETS_FILE = path.join(DATA_DIR, "secrets.enc.json");
const RESEARCH_CONFIG_FILE = path.join(CONFIG_DIR, "research.json");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const PID_FILE = path.join(DATA_DIR, "bnf.pid");
const LOG_FILE = path.join(LOGS_DIR, "bnf_terminal.log");
const DAEMON_LOG_FILE = path.join(LOGS_DIR, "bnf_daemon.log");
const ENV_FILE = path.join(ROOT, ".env");
const ENV_EXAMPLE_FILE = path.join(ROOT, ".env.example");
const LOCKFILE_PATH = path.join(ROOT, "package-lock.json");
const BUN_LOCKFILE_PATH = path.join(ROOT, "bun.lock");
const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;
const MOBILE_RAM_BUDGET_MB = 4096;

const WORKSPACE_DIRS = [
  CONFIG_DIR,
  path.join(CONFIG_DIR, "calendars"),
  path.join(CONFIG_DIR, "instruments"),
  path.join(CONFIG_DIR, "providers"),
  DATA_DIR,
  BACKUP_DIR,
  path.join(DATA_DIR, "history"),
  path.join(DATA_DIR, "imports"),
  path.join(DATA_DIR, "cache"),
  path.join(DATA_DIR, "runtime"),
  LOGS_DIR,
  EXPORTS_DIR,
];

export function ensureWorkspaceDirectories(dirs = WORKSPACE_DIRS) {
  const created = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      created.push(dir);
    }
  }
  return created;
}

export function loadDotEnv(envFile = ENV_FILE) {
  if (!fs.existsSync(envFile)) return;
  try {
    const lines = fs.readFileSync(envFile, "utf-8").split(/\r?\n/);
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

export function bytesToMb(n) {
  return Math.round((n / 1024 / 1024) * 100) / 100;
}

export function getDirSizeBytes(dirPath) {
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

export function getDiskFreeMb(targetPath = ROOT) {
  try {
    if (typeof fs.statfsSync === "function") {
      const stat = fs.statfsSync(targetPath);
      return bytesToMb(Number(stat.bavail) * Number(stat.bsize));
    }
  } catch {
    // ignore on platforms without statfsSync
  }
  return null;
}

export function checkNodeVersion(versionString = process.versions.node) {
  const major = Number(String(versionString).split(".")[0] || 0);
  if (major < 22) {
    throw new Error(`Node.js >= 22 required (detected ${versionString}).`);
  }
  return { ok: true, major, version: versionString };
}

export function checkStoragePermissions(dirs = [ROOT, DATA_DIR, LOGS_DIR, EXPORTS_DIR]) {
  const results = {};
  let allWritable = true;
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir) && dir !== ROOT) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
      results[dir] = "READ_WRITE";
    } catch (err) {
      allWritable = false;
      results[dir] = err instanceof Error ? `DENIED: ${err.message}` : "DENIED";
    }
  }
  return { ok: allWritable, directories: results, disk_free_mb: getDiskFreeMb(ROOT) };
}

export function ensureEnvWithoutOverwrite(envFile = ENV_FILE, exampleFile = ENV_EXAMPLE_FILE) {
  if (fs.existsSync(envFile)) {
    return { created: false, preserved: true, path: envFile };
  }
  if (fs.existsSync(exampleFile)) {
    fs.copyFileSync(exampleFile, envFile);
    try {
      fs.chmodSync(envFile, 0o600);
    } catch {
      // ignore on Windows
    }
    return { created: true, preserved: true, path: envFile };
  }
  return { created: false, preserved: false, path: envFile };
}

export function rotateLogFiles(logsDir = LOGS_DIR, maxBytes = DEFAULT_MAX_LOG_BYTES, maxBackups = 3) {
  const rotated = [];
  if (!fs.existsSync(logsDir)) return { rotated, max_bytes: maxBytes, max_backups: maxBackups };
  for (const entry of fs.readdirSync(logsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".log")) continue;
    const filePath = path.join(logsDir, entry.name);
    let size = 0;
    try {
      size = fs.statSync(filePath).size;
    } catch {
      continue;
    }
    if (size < maxBytes) continue;
    try {
      for (let i = maxBackups; i >= 1; i--) {
        const src = i === 1 ? filePath : `${filePath}.${i - 1}`;
        const dst = `${filePath}.${i}`;
        if (i === maxBackups && fs.existsSync(dst)) {
          fs.unlinkSync(dst);
        }
        if (fs.existsSync(src)) {
          fs.renameSync(src, dst);
        }
      }
      fs.writeFileSync(filePath, "", { encoding: "utf-8", mode: 0o600 });
      rotated.push({ file: entry.name, previous_bytes: size, archived_to: `${entry.name}.1` });
    } catch {
      // non-fatal log rotation failure
    }
  }
  return { rotated, max_bytes: maxBytes, max_backups: maxBackups };
}

export async function probeServerHealth(port = Number(process.env.PORT || 3000), timeoutMs = 1500) {
  const probeOnce = (p) =>
    new Promise((resolve) => {
      const url = `http://127.0.0.1:${p}/health`;
      const req = http.get(url, (res) => {
        let body = "";
        res.on("data", (chunk) => {
          if (body.length < 16_384) body += chunk;
        });
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(body);
          } catch {
            parsed = null;
          }
          resolve({
            reachable: Boolean(res.statusCode && res.statusCode < 400),
            status_code: res.statusCode || null,
            url,
            status: parsed?.status || null,
            order_execution: parsed?.order_execution ?? null,
          });
        });
      });
      req.on("error", () => resolve({ reachable: false, status_code: null, url, status: null, order_execution: null }));
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        resolve({ reachable: false, status_code: null, url, status: null, order_execution: null });
      });
    });

  const primary = await probeOnce(port);
  if (primary.reachable || port === 3000) return primary;
  const fallback = await probeOnce(3000);
  return fallback.reachable ? fallback : primary;
}

function resolveInstallArgs() {
  if (fs.existsSync(LOCKFILE_PATH)) {
    return ["ci", "--no-audit", "--no-fund"];
  }
  return ["install", "--no-audit", "--no-fund"];
}

function openDashboardWhenReady(url) {
  const deadline = Date.now() + 30_000;
  const poll = () => {
    const req = http.get(`${url}/system/services`, (res) => {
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

async function cmdInstall() {
  checkNodeVersion();
  ensureWorkspaceDirectories();
  const storage = checkStoragePermissions();
  if (!storage.ok) {
    console.error("[BNF-AI] Storage permission check failed:", JSON.stringify(storage.directories));
    process.exit(1);
  }
  if (process.env.BNF_CREATE_DOTENV === "1") {
    const envResult = ensureEnvWithoutOverwrite();
    if (envResult.created) {
      console.log("[BNF-AI] Created optional .env from .env.example.");
    }
  } else if (fs.existsSync(ENV_FILE)) {
    console.log("[BNF-AI] Preserved existing .env configuration.");
  } else {
    console.log("[BNF-AI] Using built-in Setup Wizard & encrypted secret storage (manual .env creation is optional).");
  }
  if (fs.existsSync(DB_PATH)) {
    console.log("[BNF-AI] Preserved existing SQLite research database at", DB_PATH);
  }
  const npmArgs = resolveInstallArgs();
  console.log(`[BNF-AI] Running npm ${npmArgs.join(" ")} ...`);
  let res = spawnSync("npm", npmArgs, { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  if (res.status !== 0 && npmArgs[0] === "ci") {
    console.warn("[BNF-AI] npm ci failed; falling back to npm install --no-audit --no-fund ...");
    res = spawnSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  }
  if (res.status !== 0) process.exit(res.status ?? 1);
  await cmdStatus();
}

function cmdStart(args) {
  checkNodeVersion();
  ensureWorkspaceDirectories();
  checkStoragePermissions([DATA_DIR, LOGS_DIR, EXPORTS_DIR, CONFIG_DIR]);
  if (process.env.BNF_CREATE_DOTENV === "1") {
    ensureEnvWithoutOverwrite();
  }
  rotateLogFiles(LOGS_DIR);

  const PORT = Number(process.env.PORT || 3000);
  const dashUrl = `http://127.0.0.1:${PORT}`;
  const hasEnvCreds = Boolean(
    process.env.ANGEL_API_KEY &&
      process.env.ANGEL_CLIENT_CODE &&
      process.env.ANGEL_PIN &&
      process.env.ANGEL_TOTP_SECRET
  );
  const hasEncSecrets = fs.existsSync(SECRETS_FILE);
  const credSource = hasEnvCreds ? ".env" : hasEncSecrets ? "ENCRYPTED_STORE" : "SETUP_WIZARD_PENDING";
  console.log(`[BNF-AI] Server target: ${dashUrl} | Credential source: ${credSource}`);

  const existingNodeOpts = String(process.env.NODE_OPTIONS || "");
  const boundedNodeOpts = existingNodeOpts.includes("--max-old-space-size")
    ? existingNodeOpts
    : `${existingNodeOpts} --max-old-space-size=1536`.trim();
  const spawnEnv = { ...process.env, NODE_OPTIONS: boundedNodeOpts };

  if (args.includes("--open")) {
    openDashboardWhenReady(dashUrl);
  }
  if (args.includes("--daemon")) {
    if (fs.existsSync(PID_FILE)) {
      const prevPid = Number(fs.readFileSync(PID_FILE, "utf-8").trim());
      if (Number.isInteger(prevPid) && prevPid > 0 && isPidAlive(prevPid)) {
        console.log(JSON.stringify({ ok: true, mode: "daemon", already_running: true, pid: prevPid, url: dashUrl }, null, 2));
        return;
      }
      fs.rmSync(PID_FILE, { force: true });
    }
    const out = fs.openSync(DAEMON_LOG_FILE, "a");
    const child = spawn("npm", ["run", "dev"], {
      cwd: ROOT,
      env: spawnEnv,
      detached: true,
      shell: IS_WIN,
      stdio: ["ignore", out, out],
    });
    child.unref();
    fs.writeFileSync(PID_FILE, String(child.pid), { encoding: "utf-8", mode: 0o600 });
    console.log(
      JSON.stringify(
        { ok: true, mode: "daemon", url: dashUrl, pid: child.pid, log: DAEMON_LOG_FILE, credential_source: credSource, node_options: boundedNodeOpts },
        null,
        2
      )
    );
    return;
  }
  const run = spawnSync("npm", ["run", "dev"], { cwd: ROOT, env: spawnEnv, stdio: "inherit", shell: IS_WIN });
  process.exit(run.status ?? 0);
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function cmdStop() {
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
  let signalUsed = "SIGTERM";
  try {
    process.kill(pid, "SIGTERM");
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && isPidAlive(pid)) {
      await sleepMs(150);
    }
    if (isPidAlive(pid)) {
      signalUsed = "SIGKILL";
      if (IS_WIN) {
        spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        process.kill(pid, "SIGKILL");
      }
    }
    fs.rmSync(PID_FILE, { force: true });
    console.log(JSON.stringify({ ok: true, stopped: true, pid, signal: signalUsed }, null, 2));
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

export async function getOpsStatusReport() {
  const mem = process.memoryUsage();
  const totalRamMb = bytesToMb(os.totalmem());
  const freeRamMb = bytesToMb(os.freemem());
  const cpuCores = Math.max(1, os.cpus().length);
  const loadAvg = os.loadavg().map((v) => Math.round(v * 100) / 100);
  const storage = checkStoragePermissions();
  const rotation = rotateLogFiles(LOGS_DIR);

  const dbExists = fs.existsSync(DB_PATH);
  let integrity = "MISSING_DB";
  let migrationsCount = 0;
  let sizeBytes = 0;
  if (dbExists) {
    sizeBytes = fs.statSync(DB_PATH).size;
    const db = new DatabaseSync(DB_PATH, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      const row = db.prepare("PRAGMA integrity_check").get();
      integrity = row?.integrity_check || "unknown";
      try {
        const mig = db.prepare("SELECT COUNT(*) AS cnt FROM schema_migrations").get();
        migrationsCount = Number(mig?.cnt || 0);
      } catch {
        migrationsCount = 0;
      }
    } finally {
      db.close();
    }
  }
  const logSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
  const diskUsedBytes = getDirSizeBytes(DATA_DIR) + getDirSizeBytes(LOGS_DIR) + getDirSizeBytes(EXPORTS_DIR);
  const rssMb = bytesToMb(mem.rss);
  const PORT = Number(process.env.PORT || 3000);
  const health = await probeServerHealth(PORT, 800);

  return {
    status: (integrity.toLowerCase() === "ok" || !dbExists) && storage.ok ? "OK" : "DEGRADED",
    node_version: process.version,
    node_requirement_ok: Number(process.versions.node.split(".")[0] || 0) >= 22,
    platform: process.platform,
    arch: process.arch,
    is_termux: Boolean(process.env.TERMUX_VERSION),
    lockfile_present: fs.existsSync(LOCKFILE_PATH) || fs.existsSync(BUN_LOCKFILE_PATH),
    npm_lockfile_present: fs.existsSync(LOCKFILE_PATH),
    bun_lockfile_present: fs.existsSync(BUN_LOCKFILE_PATH),
    env_present: fs.existsSync(ENV_FILE),
    encrypted_secrets_present: fs.existsSync(SECRETS_FILE),
    research_config_present: fs.existsSync(RESEARCH_CONFIG_FILE),
    storage_writable: storage.ok,
    disk_free_mb: storage.disk_free_mb,
    sqlite_path: DB_PATH,
    sqlite_exists: dbExists,
    sqlite_integrity: integrity,
    sqlite_migrations_count: migrationsCount,
    sqlite_size_mb: bytesToMb(sizeBytes),
    disk_used_mb: bytesToMb(diskUsedBytes),
    log_size_kb: Math.round((logSize / 1024) * 100) / 100,
    logs_rotated_count: rotation.rotated.length,
    process_rss_mb: rssMb,
    system_total_ram_mb: totalRamMb,
    system_free_ram_mb: freeRamMb,
    ram_budget_target_mb: MOBILE_RAM_BUDGET_MB,
    ram_within_4gb_target: rssMb < MOBILE_RAM_BUDGET_MB * 0.5,
    cpu_cores: cpuCores,
    load_avg_1m: loadAvg[0] ?? 0,
    server_health: health,
  };
}

async function cmdStatus() {
  const report = await getOpsStatusReport();
  console.log(JSON.stringify(report, null, 2));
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
    db.exec("PRAGMA busy_timeout = 5000;");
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

async function cmdUpdate() {
  if (fs.existsSync(DB_PATH)) {
    cmdBackup();
  }
  const build = spawnSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit", shell: IS_WIN });
  if (build.status !== 0) process.exit(build.status ?? 1);
  await cmdStatus();
}

function cmdCleanup(args) {
  if (!args.includes("--confirm")) {
    console.error("Refusing cleanup without explicit --confirm flag. User data (SQLite, .env, credentials.env) is never deleted automatically.");
    process.exit(1);
  }
  const rotation = rotateLogFiles(LOGS_DIR);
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
  console.log(JSON.stringify({ ok: true, non_destructive: true, removed, rotated_logs: rotation.rotated }, null, 2));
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
    import os from "node:os";
    import v8 from "node:v8";
    import { db } from "./src/db.ts";
    import { runDeterministicReplayCheck } from "./src/engines_core.ts";
    import { runChronologicalPaperSimulation } from "./src/paper_sim.ts";
    import { compareBaselineVsPsychologyReplay } from "./src/replay_harness.ts";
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
    const sixArm = compareBaselineVsPsychologyReplay({
      underlying: "BANKNIFTY",
      instrument: "BANKNIFTY-FUT",
      assetClass: "FUTURES",
      timeframe: "5m",
      bars: bars.slice(0, 120),
      configVersion: cfg.version,
      warmupBars: 20,
      horizonBars: 6,
    });
    const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
    const cpuDelta = process.cpuUsage(cpu0);
    const mem1 = process.memoryUsage();
    const heapStats = v8.getHeapStatistics();
    const storageStats = db.getStorageStats();
    console.log(JSON.stringify({
      bars: bars.length,
      elapsed_ms: elapsedMs,
      cpu_user_ms: Math.round(cpuDelta.user / 1000),
      cpu_system_ms: Math.round(cpuDelta.system / 1000),
      rss_mb: Math.round((mem1.rss / 1024 / 1024) * 100) / 100,
      heap_used_mb: Math.round((mem1.heapUsed / 1024 / 1024) * 100) / 100,
      heap_delta_mb: Math.round(((mem1.heapUsed - mem0.heapUsed) / 1024 / 1024) * 100) / 100,
      heap_size_limit_mb: Math.round((heapStats.heap_size_limit / 1024 / 1024) * 100) / 100,
      system_total_ram_mb: Math.round((os.totalmem() / 1024 / 1024) * 100) / 100,
      windows_8gb_ram_budget_mb: 8192,
      ram_within_4gb_target: mem1.rss < 2048 * 1024 * 1024,
      ram_within_8gb_windows_target: mem1.rss < 2048 * 1024 * 1024 && storageStats.total_sqlite_bytes < 512 * 1024 * 1024,
      sqlite_mb: Math.round((storageStats.total_sqlite_bytes / 1024 / 1024) * 100) / 100,
      replay_deterministic: replay.deterministic,
      paper_trades: paper.sample_size,
      six_arm_evaluated: sixArm.comparison.six_arm_comparison?.arms.length ?? 0
    }, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_OPTIONS: String(process.env.NODE_OPTIONS || "").includes("--max-old-space-size")
        ? process.env.NODE_OPTIONS
        : `${process.env.NODE_OPTIONS || ""} --max-old-space-size=1536`.trim(),
    },
    stdio: "inherit",
    shell: IS_WIN,
  });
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
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA optimize;");
    const row = db.prepare("PRAGMA integrity_check").get();
    integrity = String(row?.integrity_check || "unknown");
  } finally {
    db.close();
  }
  const after = fs.statSync(DB_PATH).size;
  console.log(JSON.stringify({ ok: integrity.toLowerCase() === "ok", integrity, before_bytes: before, after_bytes: after }, null, 2));
}

function cmdSeed(args) {
  const code = `
    import { store } from "./src/store.ts";
    const result = store.seedInbuiltMarketConditions(${JSON.stringify(args.includes("--force"))});
    console.log(JSON.stringify(result, null, 2));
  `;
  const run = spawnSync("npx", ["tsx", "-e", code], {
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

function cmdFetchAll(args) {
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

async function runCli() {
  loadDotEnv();
  const args = process.argv.slice(2);
  const cmd = (args[0] || "status").toLowerCase();

  if (cmd === "install") {
    await cmdInstall();
  } else if (cmd === "start") {
    cmdStart(args);
  } else if (cmd === "stop") {
    await cmdStop();
  } else if (cmd === "restart") {
    await cmdStop();
    cmdStart(args.filter((a) => a !== "restart"));
  } else if (cmd === "status" || cmd === "integrity") {
    await cmdStatus();
  } else if (cmd === "rotate-logs") {
    console.log(JSON.stringify(rotateLogFiles(LOGS_DIR), null, 2));
  } else if (cmd === "compact") {
    cmdCompact();
  } else if (cmd === "backup") {
    cmdBackup();
  } else if (cmd === "restore") {
    cmdRestore(args[1]);
  } else if (cmd === "update") {
    await cmdUpdate();
  } else if (cmd === "cleanup") {
    cmdCleanup(args);
  } else if (cmd === "replay") {
    cmdReplay();
  } else if (cmd === "benchmark") {
    cmdBenchmark();
  } else if (cmd === "seed") {
    cmdSeed(args);
  } else if (cmd === "scenarios") {
    cmdScenarios();
  } else if (cmd === "backtest") {
    cmdBacktest();
  } else if (cmd === "fetch-all") {
    cmdFetchAll(args);
  } else {
    console.log("BNF-AI Ops CLI (Read-Only Research Platform)");
    console.log(
      "Commands: install | start [--daemon] [--open] | stop | restart [--daemon] | status | integrity | rotate-logs | compact | backup | restore <path> | update | cleanup --confirm | replay | benchmark | seed [--force] | scenarios | backtest | fetch-all [ALL|SPOT|FUTURES|OPTIONS|STOCKS]"
    );
  }
}

let isMain = false;
try {
  if (process.argv[1]) {
    isMain = fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(process.argv[1]);
  }
} catch {
  isMain = false;
}

if (isMain) {
  runCli().catch((err) => {
    console.error("[BNF-AI Ops Error]", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
