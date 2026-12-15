#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "bnf_research.sqlite");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const LOG_FILE = path.join(ROOT, "logs", "bnf_terminal.log");

const cmd = (process.argv[2] || "status").toLowerCase();

function bytesToMb(n) {
  return Math.round((n / 1024 / 1024) * 100) / 100;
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
  const run = spawnSync("npx", ["tsx", "-e", code], { cwd: ROOT, stdio: "inherit" });
  process.exit(run.status ?? 0);
}

if (cmd === "status" || cmd === "integrity") {
  cmdStatus();
} else if (cmd === "backup") {
  cmdBackup();
} else if (cmd === "restore") {
  cmdRestore(process.argv[3]);
} else if (cmd === "benchmark") {
  cmdBenchmark();
} else if (cmd === "start") {
  const run = spawnSync("npm", ["run", "dev"], { cwd: ROOT, stdio: "inherit" });
  process.exit(run.status ?? 0);
} else {
  console.log("BNF-AI Ops CLI (Read-Only Research Platform)");
  console.log("Commands: status | integrity | backup | restore <path> | benchmark | start");
}
