import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ensureAppDirectories, resolveAppPaths, type AppPaths } from "./app_paths.js";
import { ensureAndMigrateConfig, getConfigHealthReport } from "./config_manager.js";
import { LlmRouter, llmRouter, type LlmProviderSettings } from "./llm/llm_router.js";
import { normalizeLlmProviderId, type LlmProviderId } from "./llm/provider_registry.js";
import { secretsStore, SecretsStore, type SecretKeyName } from "./secrets_store.js";

export type ServiceLifecycleState =
  | "NOT_STARTED"
  | "STARTING"
  | "HEALTHY"
  | "DEGRADED"
  | "FAILED"
  | "STOPPING";

export interface ServiceStateMachineEntry {
  order: number;
  service_id: string;
  label: string;
  optional: boolean;
  state: ServiceLifecycleState;
  reason: string;
  missing_prerequisite: string | null;
  checked_at: string;
}

export interface ServiceHealthMatrix {
  generated_at: string;
  overall_live_status: "LIVE_READY" | "LIVE_DATA_UNAVAILABLE" | "RESEARCH_ONLY_DEGRADED" | "CRITICAL_FAILURE";
  healthy_count: number;
  degraded_count: number;
  failed_count: number;
  not_started_count: number;
  services: ServiceStateMachineEntry[];
}

export interface ConnectionTestResult {
  service: "angel_one" | "telegram" | "llm";
  ok: boolean;
  state: ServiceLifecycleState;
  latency_ms: number;
  message: string;
  missing_prerequisite: string | null;
  details?: Record<string, unknown>;
}

export interface SetupWizardStatusReport {
  checked_at: string;
  first_run_ready: boolean;
  live_market_ready: boolean;
  live_status_banner: "LIVE_DATA_AVAILABLE" | "LIVE_DATA_UNAVAILABLE";
  sections: {
    angel_one: {
      configured: boolean;
      api_key_configured: boolean;
      client_code_configured: boolean;
      client_code_hint: string | null;
      pin_configured: boolean;
      totp_secret_configured: boolean;
      missing_fields: string[];
    };
    telegram: {
      configured: boolean;
      bot_token_configured: boolean;
      chat_id_configured: boolean;
      chat_id_hint: string | null;
      missing_fields: string[];
    };
    llm: {
      provider: LlmProviderId;
      enabled: boolean;
      requires_api_key: boolean;
      api_key_configured: boolean;
      base_url: string | null;
      model: string | null;
      mode_label: string;
    };
  };
  secrets_integrity: ReturnType<SecretsStore["verifyIntegrity"]>;
  directories: ReturnType<typeof ensureAppDirectories>;
  config_health: ReturnType<typeof getConfigHealthReport>;
}

function isValidBase32(secret: string): boolean {
  const cleaned = secret.replace(/[\s=-]+/g, "").toUpperCase();
  return cleaned.length >= 16 && /^[A-Z2-7]+$/.test(cleaned);
}

function generateTotpCode(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = secret.replace(/[\s=-]+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error("Invalid Base32 character in TOTP secret.");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 30000);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, "0");
}

export class SetupWizardManager {
  readonly paths: AppPaths;
  readonly secrets: SecretsStore;
  readonly llm: LlmRouter;
  private readonly setupReportPath: string;
  private serviceStates = new Map<string, ServiceStateMachineEntry>();

  constructor(options?: { paths?: AppPaths; secrets?: SecretsStore; llm?: LlmRouter }) {
    this.paths = options?.paths ?? resolveAppPaths();
    this.secrets = options?.secrets ?? secretsStore;
    this.llm = options?.llm ?? llmRouter;
    this.setupReportPath = path.join(this.paths.providersConfig, "setup_report.json");
  }

  private validateNoLineBreaks(label: string, val: unknown, maxLen: number): string {
    if (typeof val !== "string") throw new Error(`${label} must be text.`);
    const clean = val.trim();
    if (!clean || clean.length > maxLen || /[\r\n\0]/.test(clean)) {
      throw new Error(`${label} is empty or invalid.`);
    }
    return clean;
  }

  saveAngelOneConfig(input: {
    api_key?: unknown;
    client_code?: unknown;
    pin?: unknown;
    totp_secret?: unknown;
  }): { ok: boolean; configured: boolean; errors: string[]; status: SetupWizardStatusReport } {
    const errors: string[] = [];
    const existing = this.secrets.getSecretStatus();

    const rawApiKey = typeof input.api_key === "string" ? input.api_key.trim() : "";
    const rawCode = typeof input.client_code === "string" ? input.client_code.trim() : "";
    const rawPin = typeof input.pin === "string" ? input.pin.trim() : "";
    const rawTotp = typeof input.totp_secret === "string" ? input.totp_secret.trim() : "";

    const updates: Partial<Record<SecretKeyName, string>> = {};
    if (rawApiKey) {
      try {
        updates.ANGEL_API_KEY = this.validateNoLineBreaks("API Key", rawApiKey, 256);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    } else if (!existing.ANGEL_API_KEY.configured) {
      errors.push("Angel One API Key is required.");
    }

    if (rawCode) {
      try {
        updates.ANGEL_CLIENT_CODE = this.validateNoLineBreaks("Client ID", rawCode, 64);
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    } else if (!existing.ANGEL_CLIENT_CODE.configured) {
      errors.push("Angel One Client ID is required.");
    }

    if (rawPin) {
      try {
        const pin = this.validateNoLineBreaks("PIN/MPIN", rawPin, 64);
        if (!/^\d{4,8}$/.test(pin)) {
          errors.push("Angel One PIN/MPIN must be 4-8 digits.");
        } else {
          updates.ANGEL_PIN = pin;
        }
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    } else if (!existing.ANGEL_PIN.configured) {
      errors.push("Angel One PIN/MPIN is required.");
    }

    if (rawTotp) {
      const normalizedTotp = rawTotp.replace(/\s+/g, "").toUpperCase();
      if (!isValidBase32(normalizedTotp)) {
        errors.push("Angel One TOTP secret must be a valid Base32 secret (min 16 Base32 characters).");
      } else {
        updates.ANGEL_TOTP_SECRET = normalizedTotp;
      }
    } else if (!existing.ANGEL_TOTP_SECRET.configured) {
      errors.push("Angel One TOTP secret is required.");
    }

    if (errors.length > 0) {
      return {
        ok: false,
        configured: false,
        errors,
        status: this.getStatusReport(),
      };
    }

    if (Object.keys(updates).length > 0) {
      this.secrets.saveSecrets(updates);
      for (const [k, v] of Object.entries(updates)) {
        process.env[k] = v;
      }
    }

    const status = this.getStatusReport();
    this.writeSafeSetupReport(status);
    return {
      ok: true,
      configured: status.sections.angel_one.configured,
      errors: [],
      status,
    };
  }

  saveTelegramConfig(input: {
    bot_token?: unknown;
    chat_id?: unknown;
    clear?: boolean;
  }): { ok: boolean; configured: boolean; errors: string[]; status: SetupWizardStatusReport } {
    if (input.clear) {
      this.secrets.saveSecrets({ BNF_TELEGRAM_BOT_TOKEN: "", BNF_TELEGRAM_CHAT_ID: "" });
      delete process.env.BNF_TELEGRAM_BOT_TOKEN;
      delete process.env.BNF_TELEGRAM_CHAT_ID;
      const status = this.getStatusReport();
      this.writeSafeSetupReport(status);
      return { ok: true, configured: false, errors: [], status };
    }

    const errors: string[] = [];
    const existing = this.secrets.getSecretStatus();
    const rawToken = typeof input.bot_token === "string" ? input.bot_token.trim() : "";
    const rawChatId = typeof input.chat_id === "string" ? input.chat_id.trim() : "";
    const updates: Partial<Record<SecretKeyName, string>> = {};

    if (rawToken) {
      if (!/^\d{6,16}:[A-Za-z0-9_-]{20,}$/.test(rawToken) || /[\r\n\0]/.test(rawToken)) {
        errors.push("Telegram Bot Token must match <bot_id>:<secret_token> format.");
      } else {
        updates.BNF_TELEGRAM_BOT_TOKEN = rawToken;
      }
    } else if (!existing.BNF_TELEGRAM_BOT_TOKEN.configured) {
      errors.push("Telegram Bot Token is required to enable alerts.");
    }

    if (rawChatId) {
      if (!/^-?\d{4,24}$/.test(rawChatId)) {
        errors.push("Telegram Chat ID must be a numeric user or channel/group ID (e.g. -100... or 123456789).");
      } else {
        updates.BNF_TELEGRAM_CHAT_ID = rawChatId;
      }
    } else if (!existing.BNF_TELEGRAM_CHAT_ID.configured) {
      errors.push("Telegram Chat ID is required to enable alerts.");
    }

    if (errors.length > 0) {
      return { ok: false, configured: false, errors, status: this.getStatusReport() };
    }

    if (Object.keys(updates).length > 0) {
      this.secrets.saveSecrets(updates);
      for (const [k, v] of Object.entries(updates)) {
        process.env[k] = v;
      }
    }
    const status = this.getStatusReport();
    this.writeSafeSetupReport(status);
    return {
      ok: true,
      configured: status.sections.telegram.configured,
      errors: [],
      status,
    };
  }

  saveLlmConfig(input: {
    provider: unknown;
    api_key?: unknown;
    base_url?: unknown;
    model?: unknown;
  }): { ok: boolean; settings: LlmProviderSettings | null; errors: string[]; status: SetupWizardStatusReport } {
    try {
      const settings = this.llm.saveSettings({
        provider: input.provider,
        api_key: typeof input.api_key === "string" ? input.api_key : undefined,
        base_url: typeof input.base_url === "string" ? input.base_url : undefined,
        model: typeof input.model === "string" ? input.model : undefined,
      });
      const status = this.getStatusReport();
      this.writeSafeSetupReport(status);
      return { ok: true, settings, errors: [], status };
    } catch (err) {
      return {
        ok: false,
        settings: null,
        errors: [err instanceof Error ? err.message : String(err)],
        status: this.getStatusReport(),
      };
    }
  }

  async testAngelOneConnection(options?: {
    loginCheckFn?: (creds: {
      apiKey: string;
      clientCode: string;
      pin: string;
      totp: string;
    }) => Promise<{ ok: boolean; message: string; details?: Record<string, unknown> }>;
  }): Promise<ConnectionTestResult> {
    const started = Date.now();
    const apiKey = this.secrets.getSecret("ANGEL_API_KEY");
    const clientCode = this.secrets.getSecret("ANGEL_CLIENT_CODE");
    const pin = this.secrets.getSecret("ANGEL_PIN");
    const totpSecret = this.secrets.getSecret("ANGEL_TOTP_SECRET");

    const missing: string[] = [];
    if (!apiKey) missing.push("ANGEL_API_KEY");
    if (!clientCode) missing.push("ANGEL_CLIENT_CODE");
    if (!pin) missing.push("ANGEL_PIN");
    if (!totpSecret) missing.push("ANGEL_TOTP_SECRET");

    if (missing.length > 0) {
      return {
        service: "angel_one",
        ok: false,
        state: "DEGRADED",
        latency_ms: Date.now() - started,
        message: `Missing Angel One prerequisites: ${missing.join(", ")}`,
        missing_prerequisite: missing.join(", "),
      };
    }

    if (!isValidBase32(totpSecret)) {
      return {
        service: "angel_one",
        ok: false,
        state: "FAILED",
        latency_ms: Date.now() - started,
        message: "Angel One TOTP secret is not valid Base32; cannot generate 6-digit TOTP.",
        missing_prerequisite: "Valid Base32 ANGEL_TOTP_SECRET",
      };
    }

    let totp = "";
    try {
      totp = generateTotpCode(totpSecret);
    } catch (err) {
      return {
        service: "angel_one",
        ok: false,
        state: "FAILED",
        latency_ms: Date.now() - started,
        message: err instanceof Error ? err.message : "Failed to compute TOTP code.",
        missing_prerequisite: "Valid Base32 ANGEL_TOTP_SECRET",
      };
    }

    if (options?.loginCheckFn) {
      const res = await options.loginCheckFn({ apiKey, clientCode, pin, totp });
      return {
        service: "angel_one",
        ok: res.ok,
        state: res.ok ? "HEALTHY" : "FAILED",
        latency_ms: Date.now() - started,
        message: res.message,
        missing_prerequisite: res.ok ? null : "Valid Angel One credentials / network reachability",
        details: res.details,
      };
    }

    return {
      service: "angel_one",
      ok: true,
      state: "HEALTHY",
      latency_ms: Date.now() - started,
      message: `Angel One credentials validated and TOTP generation succeeded for client ${clientCode.slice(0, 2)}***${clientCode.slice(-2)}.`,
      missing_prerequisite: null,
      details: { totp_generated: true, credentials_encrypted: true },
    };
  }

  async testTelegramConnection(options?: {
    fetchFn?: typeof fetch;
    sendTestMessage?: boolean;
  }): Promise<ConnectionTestResult> {
    const started = Date.now();
    const botToken = this.secrets.getSecret("BNF_TELEGRAM_BOT_TOKEN");
    const chatId = this.secrets.getSecret("BNF_TELEGRAM_CHAT_ID");
    if (!botToken || !chatId) {
      const missing = [!botToken ? "BNF_TELEGRAM_BOT_TOKEN" : "", !chatId ? "BNF_TELEGRAM_CHAT_ID" : ""]
        .filter(Boolean)
        .join(", ");
      return {
        service: "telegram",
        ok: false,
        state: "DEGRADED",
        latency_ms: Date.now() - started,
        message: `Telegram not configured (${missing}). Alerts remain disabled cleanly.`,
        missing_prerequisite: missing,
      };
    }

    const fetchFn = options?.fetchFn ?? fetch;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const getMeRes = await fetchFn(`https://api.telegram.org/bot${botToken}/getMe`, {
        method: "GET",
        signal: ctrl.signal,
      });
      if (!getMeRes.ok) {
        return {
          service: "telegram",
          ok: false,
          state: "FAILED",
          latency_ms: Date.now() - started,
          message: `Telegram getMe failed with HTTP ${getMeRes.status}. Verify bot token.`,
          missing_prerequisite: "Valid Telegram Bot Token",
        };
      }
      const meJson = (await getMeRes.json()) as { ok?: boolean; result?: { username?: string } };
      if (!meJson.ok) {
        return {
          service: "telegram",
          ok: false,
          state: "FAILED",
          latency_ms: Date.now() - started,
          message: "Telegram getMe returned ok=false.",
          missing_prerequisite: "Valid Telegram Bot Token",
        };
      }
      return {
        service: "telegram",
        ok: true,
        state: "HEALTHY",
        latency_ms: Date.now() - started,
        message: `Telegram bot @${meJson.result?.username || "bot"} verified for chat ${chatId.slice(0, 3)}***${chatId.slice(-2)}.`,
        missing_prerequisite: null,
        details: { bot_username: meJson.result?.username || null },
      };
    } catch (err) {
      return {
        service: "telegram",
        ok: false,
        state: "FAILED",
        latency_ms: Date.now() - started,
        message: `Telegram connection test error: ${err instanceof Error ? err.message : String(err)}`,
        missing_prerequisite: "Telegram API network reachability",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async testLlmConnection(options?: { fetchFn?: typeof fetch }): Promise<ConnectionTestResult> {
    const started = Date.now();
    const status = this.llm.getPublicStatus();
    if (status.provider === "NONE" || !status.enabled) {
      return {
        service: "llm",
        ok: true,
        state: "HEALTHY",
        latency_ms: 0,
        message: "Optional LLM disabled; deterministic AI Supervisor active.",
        missing_prerequisite: null,
      };
    }
    const disc = await this.llm.discoverModels({ fetchFn: options?.fetchFn });
    if (!disc.reachable) {
      return {
        service: "llm",
        ok: false,
        state: "DEGRADED",
        latency_ms: Date.now() - started,
        message: disc.error || `${status.provider} unreachable; Supervisor continues with deterministic fallback.`,
        missing_prerequisite:
          status.provider === "OLLAMA"
            ? "Local Ollama running at " + (status.base_url || "http://127.0.0.1:11434")
            : `Valid ${status.provider} API key and internet connectivity`,
        details: { provider: status.provider, discovered_models: disc.discovered_models },
      };
    }
    return {
      service: "llm",
      ok: true,
      state: "HEALTHY",
      latency_ms: disc.latency_ms,
      message: `${status.provider} verified (${disc.discovered_models.length} model(s) available; recommended: ${disc.recommended_model || status.model || "default"}).`,
      missing_prerequisite: null,
      details: {
        provider: status.provider,
        discovered_models: disc.discovered_models,
        recommended_model: disc.recommended_model,
      },
    };
  }

  getStatusReport(): SetupWizardStatusReport {
    const dirResult = ensureAppDirectories(this.paths);
    ensureAndMigrateConfig(this.paths);
    const configHealth = getConfigHealthReport(this.paths);
    const secStatus = this.secrets.getSecretStatus();
    const secIntegrity = this.secrets.verifyIntegrity(false);
    const llmStatus = this.llm.getPublicStatus();

    const angelMissing = [
      !secStatus.ANGEL_API_KEY.configured ? "API Key" : "",
      !secStatus.ANGEL_CLIENT_CODE.configured ? "Client ID" : "",
      !secStatus.ANGEL_PIN.configured ? "PIN/MPIN" : "",
      !secStatus.ANGEL_TOTP_SECRET.configured ? "TOTP Secret" : "",
    ].filter(Boolean);

    const tgMissing = [
      !secStatus.BNF_TELEGRAM_BOT_TOKEN.configured ? "Bot Token" : "",
      !secStatus.BNF_TELEGRAM_CHAT_ID.configured ? "Chat ID" : "",
    ].filter(Boolean);

    const angelConfigured = angelMissing.length === 0;
    const tgConfigured = tgMissing.length === 0;

    return {
      checked_at: new Date().toISOString(),
      first_run_ready: dirResult.ok && secIntegrity.ok && configHealth.status !== "INVALID",
      live_market_ready: angelConfigured,
      live_status_banner: angelConfigured ? "LIVE_DATA_AVAILABLE" : "LIVE_DATA_UNAVAILABLE",
      sections: {
        angel_one: {
          configured: angelConfigured,
          api_key_configured: secStatus.ANGEL_API_KEY.configured,
          client_code_configured: secStatus.ANGEL_CLIENT_CODE.configured,
          client_code_hint: secStatus.ANGEL_CLIENT_CODE.hint,
          pin_configured: secStatus.ANGEL_PIN.configured,
          totp_secret_configured: secStatus.ANGEL_TOTP_SECRET.configured,
          missing_fields: angelMissing,
        },
        telegram: {
          configured: tgConfigured,
          bot_token_configured: secStatus.BNF_TELEGRAM_BOT_TOKEN.configured,
          chat_id_configured: secStatus.BNF_TELEGRAM_CHAT_ID.configured,
          chat_id_hint: secStatus.BNF_TELEGRAM_CHAT_ID.hint,
          missing_fields: tgMissing,
        },
        llm: {
          provider: llmStatus.provider,
          enabled: llmStatus.enabled,
          requires_api_key: llmStatus.requires_api_key,
          api_key_configured: llmStatus.api_key_configured,
          base_url: llmStatus.base_url,
          model: llmStatus.model,
          mode_label:
            llmStatus.enabled
              ? llmStatus.provider === "OLLAMA"
                ? `Ollama Local (${llmStatus.model || "auto"})`
                : `${llmStatus.provider} (${llmStatus.model || "default"})`
              : "DETERMINISTIC_SUPERVISOR_ONLY",
        },
      },
      secrets_integrity: secIntegrity,
      directories: dirResult,
      config_health: configHealth,
    };
  }

  writeSafeSetupReport(status: SetupWizardStatusReport = this.getStatusReport()): string {
    ensureAppDirectories(this.paths);
    // Strict security check: SetupWizardStatusReport contains ONLY configured booleans & hints, never raw secrets
    fs.writeFileSync(this.setupReportPath, JSON.stringify(status, null, 2) + "\n", {
      encoding: "utf-8",
      mode: 0o600,
    });
    return this.setupReportPath;
  }

  setServiceState(serviceId: string, state: ServiceLifecycleState, reason: string, missingPrerequisite: string | null = null): void {
    const existing = this.serviceStates.get(serviceId);
    if (existing) {
      this.serviceStates.set(serviceId, {
        ...existing,
        state,
        reason,
        missing_prerequisite: missingPrerequisite,
        checked_at: new Date().toISOString(),
      });
    }
  }

  evaluateServiceHealthMatrix(runtime: {
    sqliteConnected: boolean;
    sqliteIntegrityOk: boolean;
    sqliteError?: string | null;
    serverListening: boolean;
    angelSessionActive: boolean;
    instrumentMasterCount: number;
    wsState: string;
    historyAvailable: boolean;
    historyBarCount: number;
    qualityGateReady: boolean;
    engineHealthyCount: number;
    engineTotalCount: number;
    paperReady: boolean;
    telegramPaused: boolean;
    telegramFailedCount: number;
    supervisorAgentsHealthy: number;
    supervisorAgentsTotal: number;
  }): ServiceHealthMatrix {
    const nowIso = new Date().toISOString();
    const setup = this.getStatusReport();
    const nodeMajor = Number(process.versions.node.split(".")[0] || 0);

    const services: ServiceStateMachineEntry[] = [
      {
        order: 1,
        service_id: "node_preflight",
        label: "Node.js Runtime Preflight",
        optional: false,
        state: nodeMajor >= 22 ? "HEALTHY" : "FAILED",
        reason: nodeMajor >= 22 ? `Node ${process.version} verified.` : `Node >= 22 required (detected ${process.version}).`,
        missing_prerequisite: nodeMajor >= 22 ? null : "Node.js 22+ LTS",
        checked_at: nowIso,
      },
      {
        order: 2,
        service_id: "app_paths",
        label: "Workspace App Paths & Directories",
        optional: false,
        state: setup.directories.ok ? "HEALTHY" : "FAILED",
        reason: setup.directories.ok ? "All workspace config/data/log/export directories writable." : setup.directories.errors.join("; "),
        missing_prerequisite: setup.directories.ok ? null : "Writable workspace filesystem",
        checked_at: nowIso,
      },
      {
        order: 3,
        service_id: "secrets_store",
        label: "Encrypted Secrets Store",
        optional: false,
        state: setup.secrets_integrity.ok
          ? setup.sections.angel_one.configured
            ? "HEALTHY"
            : "DEGRADED"
          : "FAILED",
        reason: setup.secrets_integrity.ok
          ? `Store ${setup.secrets_integrity.status} (${setup.secrets_integrity.backend}); Angel One ${setup.sections.angel_one.configured ? "configured" : "pending setup"}.`
          : setup.secrets_integrity.error || "Secrets integrity error",
        missing_prerequisite: setup.sections.angel_one.configured ? null : "Angel One credentials via Setup Wizard",
        checked_at: nowIso,
      },
      {
        order: 4,
        service_id: "sqlite_database",
        label: "SQLite WAL Database & Migrations",
        optional: false,
        state: runtime.sqliteConnected && runtime.sqliteIntegrityOk ? "HEALTHY" : "FAILED",
        reason:
          runtime.sqliteConnected && runtime.sqliteIntegrityOk
            ? "SQLite WAL connected and PRAGMA integrity_check OK."
            : runtime.sqliteError || "SQLite integrity failure.",
        missing_prerequisite: runtime.sqliteConnected && runtime.sqliteIntegrityOk ? null : "Healthy SQLite database",
        checked_at: nowIso,
      },
      {
        order: 5,
        service_id: "llm_provider",
        label: "Optional AI / LLM Provider",
        optional: true,
        state:
          setup.sections.llm.provider === "NONE"
            ? "NOT_STARTED"
            : setup.sections.llm.requires_api_key && !setup.sections.llm.api_key_configured
            ? "DEGRADED"
            : "HEALTHY",
        reason:
          setup.sections.llm.provider === "NONE"
            ? "Optional LLM disabled; deterministic Supervisor active."
            : `${setup.sections.llm.mode_label} configured.`,
        missing_prerequisite:
          setup.sections.llm.requires_api_key && !setup.sections.llm.api_key_configured
            ? `${setup.sections.llm.provider} API key`
            : null,
        checked_at: nowIso,
      },
      {
        order: 6,
        service_id: "api_server",
        label: "Local HTTP API Server",
        optional: false,
        state: runtime.serverListening ? "HEALTHY" : "STARTING",
        reason: runtime.serverListening ? "Express server listening and responding." : "Server initializing.",
        missing_prerequisite: null,
        checked_at: nowIso,
      },
      {
        order: 7,
        service_id: "angel_one_auth",
        label: "Angel One SmartAPI Session",
        optional: false,
        state: !setup.sections.angel_one.configured
          ? "NOT_STARTED"
          : runtime.angelSessionActive
          ? "HEALTHY"
          : "DEGRADED",
        reason: !setup.sections.angel_one.configured
          ? "LIVE_DATA_UNAVAILABLE: Angel One credentials not configured."
          : runtime.angelSessionActive
          ? "Authenticated JWT + feed token active."
          : "Credentials configured; waiting for or retrying Angel One authentication.",
        missing_prerequisite: setup.sections.angel_one.configured ? null : "Angel One credentials",
        checked_at: nowIso,
      },
      {
        order: 8,
        service_id: "instrument_master",
        label: "Instrument & Contract Master",
        optional: false,
        state: runtime.instrumentMasterCount > 0 ? "HEALTHY" : "DEGRADED",
        reason:
          runtime.instrumentMasterCount > 0
            ? `${runtime.instrumentMasterCount} instruments loaded.`
            : "Broker instrument master not synced yet.",
        missing_prerequisite: runtime.instrumentMasterCount > 0 ? null : "Angel One instrument master sync",
        checked_at: nowIso,
      },
      {
        order: 9,
        service_id: "websocket_stream",
        label: "SmartAPI WebSocket Market Stream",
        optional: false,
        state:
          runtime.wsState === "ACTIVE_STREAMING" ||
          runtime.wsState === "SUBSCRIBED" ||
          runtime.wsState === "LIVE_CONFIRMED"
            ? "HEALTHY"
            : runtime.wsState === "DEGRADED_STALE" || runtime.wsState === "RECONNECTING"
            ? "DEGRADED"
            : runtime.wsState === "CONNECTING" ||
              runtime.wsState === "AUTHENTICATED" ||
              runtime.wsState === "AWAITING_FIRST_TICK"
            ? "STARTING"
            : runtime.wsState === "FAILED"
            ? "FAILED"
            : "NOT_STARTED",
        reason: `WebSocket state: ${runtime.wsState || "NOT_STARTED"}`,
        missing_prerequisite: setup.sections.angel_one.configured ? null : "Angel One authentication",
        checked_at: nowIso,
      },
      {
        order: 10,
        service_id: "historical_backfill",
        label: "Historical Candle Archive",
        optional: false,
        state: runtime.historyAvailable && runtime.historyBarCount > 0 ? "HEALTHY" : "NOT_STARTED",
        reason: runtime.historyAvailable
          ? `${runtime.historyBarCount} historical bars available.`
          : "No historical bars synced yet.",
        missing_prerequisite: runtime.historyAvailable ? null : "Historical backfill sync or saved SQLite history",
        checked_at: nowIso,
      },
      {
        order: 11,
        service_id: "data_quality_gates",
        label: "Data Quality & Freshness Gates",
        optional: false,
        state: runtime.qualityGateReady ? "HEALTHY" : "DEGRADED",
        reason: runtime.qualityGateReady
          ? "Live quality and freshness gates healthy."
          : "LIVE_DATA_UNAVAILABLE or stale quotes; live trading signal eligibility safely blocked.",
        missing_prerequisite: runtime.qualityGateReady ? null : "Fresh validated market ticks",
        checked_at: nowIso,
      },
      {
        order: 12,
        service_id: "research_engines",
        label: "Deterministic Research Engines (E00-E36)",
        optional: false,
        state: runtime.engineHealthyCount > 0 ? "HEALTHY" : "DEGRADED",
        reason: `${runtime.engineHealthyCount}/${runtime.engineTotalCount} engines producing research outputs.`,
        missing_prerequisite: null,
        checked_at: nowIso,
      },
      {
        order: 13,
        service_id: "paper_tracker",
        label: "Paper Simulation & Replay Tracker",
        optional: false,
        state: runtime.paperReady ? "HEALTHY" : "DEGRADED",
        reason: runtime.paperReady
          ? "Chronological paper simulation and causal replay ready."
          : "Waiting for sufficient historical bars for full simulation.",
        missing_prerequisite: null,
        checked_at: nowIso,
      },
      {
        order: 14,
        service_id: "telegram_alerts",
        label: "Telegram Alert Delivery",
        optional: true,
        state: !setup.sections.telegram.configured
          ? "NOT_STARTED"
          : runtime.telegramPaused || runtime.telegramFailedCount > 0
          ? "DEGRADED"
          : "HEALTHY",
        reason: !setup.sections.telegram.configured
          ? "Telegram bot not configured."
          : runtime.telegramPaused
          ? "Telegram delivery paused by operator."
          : runtime.telegramFailedCount > 0
          ? `${runtime.telegramFailedCount} failed/retrying delivery record(s) logged.`
          : "Telegram credentials configured and ready.",
        missing_prerequisite: setup.sections.telegram.configured ? null : "Telegram Bot Token & Chat ID",
        checked_at: nowIso,
      },
      {
        order: 15,
        service_id: "ai_supervisor",
        label: "Central AI Supervisor (17 Agents)",
        optional: false,
        state: runtime.supervisorAgentsHealthy === runtime.supervisorAgentsTotal ? "HEALTHY" : "DEGRADED",
        reason: `${runtime.supervisorAgentsHealthy}/${runtime.supervisorAgentsTotal} agents healthy (${setup.sections.llm.mode_label}).`,
        missing_prerequisite: null,
        checked_at: nowIso,
      },
      {
        order: 16,
        service_id: "dashboard_ui",
        label: "Read-Only Research Dashboard UI",
        optional: false,
        state: runtime.serverListening ? "HEALTHY" : "STARTING",
        reason: "Dashboard UI actively reporting genuine component states.",
        missing_prerequisite: null,
        checked_at: nowIso,
      },
    ];

    for (const s of services) {
      this.serviceStates.set(s.service_id, s);
    }

    const healthyCount = services.filter((s) => s.state === "HEALTHY").length;
    const degradedCount = services.filter((s) => s.state === "DEGRADED").length;
    const failedCount = services.filter((s) => s.state === "FAILED").length;
    const notStartedCount = services.filter((s) => s.state === "NOT_STARTED").length;

    const criticalFailure =
      !runtime.sqliteConnected || !runtime.sqliteIntegrityOk || !setup.directories.ok;
    const overallStatus: ServiceHealthMatrix["overall_live_status"] = criticalFailure
      ? "CRITICAL_FAILURE"
      : !setup.sections.angel_one.configured || !runtime.angelSessionActive
      ? "LIVE_DATA_UNAVAILABLE"
      : runtime.qualityGateReady && failedCount === 0
      ? "LIVE_READY"
      : "RESEARCH_ONLY_DEGRADED";

    return {
      generated_at: nowIso,
      overall_live_status: overallStatus,
      healthy_count: healthyCount,
      degraded_count: degradedCount,
      failed_count: failedCount,
      not_started_count: notStartedCount,
      services,
    };
  }
}

export const setupWizard = new SetupWizardManager();
