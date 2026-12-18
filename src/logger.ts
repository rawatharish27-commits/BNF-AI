import fs from "node:fs";
import path from "node:path";
import { appPaths } from "./app_paths.js";

const ROOT = appPaths.root;
const LOG_DIR = appPaths.logs;
const LOG_FILE = appPaths.terminalLog;
const MAX_LOG_BYTES = 512 * 1024;
const MAX_RING_ENTRIES = 250;

const SECRET_KEYS = [
  "ANGEL_API_KEY",
  "ANGEL_CLIENT_CODE",
  "ANGEL_PIN",
  "ANGEL_TOTP_SECRET",
  "BNF_TELEGRAM_BOT_TOKEN",
  "BNF_TELEGRAM_CHAT_ID",
  "LLM_OPENAI_API_KEY",
  "LLM_ANTHROPIC_API_KEY",
  "LLM_OLLAMA_API_KEY",
  "api_key",
  "pin",
  "totp_secret",
  "telegram_bot_token",
  "authorization",
  "jwtToken",
  "refreshToken",
  "feedToken",
  "x-api-key",
];

export type LogLevel = "INFO" | "WARN" | "ERROR" | "AUDIT";

export interface StructuredLogEntry {
  ts: string;
  level: LogLevel;
  component: string;
  message: string;
  meta?: Record<string, unknown>;
}

const ringBuffer: StructuredLogEntry[] = [];

export function redactSecrets(input: unknown): unknown {
  if (typeof input === "string") {
    let out = input
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/bot\d+:[A-Za-z0-9_-]{20,}/gi, "bot[REDACTED]")
      .replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-[REDACTED]");
    for (const envKey of [
      "ANGEL_API_KEY",
      "ANGEL_PIN",
      "ANGEL_TOTP_SECRET",
      "BNF_TELEGRAM_BOT_TOKEN",
      "LLM_OPENAI_API_KEY",
      "LLM_ANTHROPIC_API_KEY",
      "LLM_OLLAMA_API_KEY",
    ]) {
      const secretVal = process.env[envKey];
      if (secretVal && secretVal.length >= 4) {
        out = out.split(secretVal).join("[REDACTED]");
      }
    }
    return out;
  }
  if (Array.isArray(input)) {
    return input.map((v) => redactSecrets(v));
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (SECRET_KEYS.some((sk) => lower.includes(sk.toLowerCase()))) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return input;
}

function rotateLogIfNeeded(): void {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const stat = fs.statSync(LOG_FILE);
    if (stat.size < MAX_LOG_BYTES) return;
    const prev2 = `${LOG_FILE}.2`;
    const prev1 = `${LOG_FILE}.1`;
    if (fs.existsSync(prev2)) fs.unlinkSync(prev2);
    if (fs.existsSync(prev1)) fs.renameSync(prev1, prev2);
    fs.renameSync(LOG_FILE, prev1);
  } catch {
    // non-fatal
  }
}

export function logEvent(
  level: LogLevel,
  component: string,
  message: string,
  meta?: Record<string, unknown>
): StructuredLogEntry {
  const entry: StructuredLogEntry = {
    ts: new Date().toISOString(),
    level,
    component,
    message: String(redactSecrets(message)),
    meta: meta ? (redactSecrets(meta) as Record<string, unknown>) : undefined,
  };

  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_RING_ENTRIES) {
    ringBuffer.splice(0, ringBuffer.length - MAX_RING_ENTRIES);
  }

  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    rotateLogIfNeeded();
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`, { encoding: "utf-8", mode: 0o600 });
  } catch {
    // ignore filesystem errors
  }
  return entry;
}

export function getRecentLogs(limit = 100): StructuredLogEntry[] {
  return ringBuffer.slice(-limit);
}
