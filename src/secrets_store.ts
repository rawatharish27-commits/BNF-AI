import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveAppPaths, type AppPaths } from "./app_paths.js";

export type SecretKeyName =
  | "ANGEL_API_KEY"
  | "ANGEL_CLIENT_CODE"
  | "ANGEL_PIN"
  | "ANGEL_TOTP_SECRET"
  | "BNF_TELEGRAM_BOT_TOKEN"
  | "BNF_TELEGRAM_CHAT_ID"
  | "LLM_OPENAI_API_KEY"
  | "LLM_ANTHROPIC_API_KEY"
  | "LLM_OLLAMA_API_KEY";

export const ALL_SECRET_KEYS: SecretKeyName[] = [
  "ANGEL_API_KEY",
  "ANGEL_CLIENT_CODE",
  "ANGEL_PIN",
  "ANGEL_TOTP_SECRET",
  "BNF_TELEGRAM_BOT_TOKEN",
  "BNF_TELEGRAM_CHAT_ID",
  "LLM_OPENAI_API_KEY",
  "LLM_ANTHROPIC_API_KEY",
  "LLM_OLLAMA_API_KEY",
];

export type SecretsMap = Partial<Record<SecretKeyName, string>>;

export type EncryptionBackend = "WINDOWS_DPAPI" | "AES_256_GCM";

export interface EncryptedEnvelope {
  version: 1;
  backend: EncryptionBackend;
  updated_at: string;
  integrity_sha256: string;
  payload: string;
}

export interface SecretKeyStatus {
  key: SecretKeyName;
  configured: boolean;
  hint: string | null;
  source: "ENCRYPTED_STORE" | "ENV_COMPAT" | "NOT_CONFIGURED";
}

export interface SecretsIntegrityReport {
  ok: boolean;
  status: "HEALTHY" | "EMPTY" | "CORRUPT_RECOVERED" | "ERROR";
  backend: EncryptionBackend;
  store_path: string;
  store_exists: boolean;
  key_count: number;
  updated_at: string | null;
  error: string | null;
  recovered_backup?: string;
}

export interface DpapiBridge {
  protect(plainBase64: string): string;
  unprotect(cipherBase64: string): string;
}

const WINDOWS_DPAPI_BRIDGE: DpapiBridge = {
  protect(plainBase64: string): string {
    const script = [
      "Add-Type -AssemblyName System.Security;",
      "$bytes = [Convert]::FromBase64String($env:BNF_DPAPI_INPUT);",
      "$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([Convert]::ToBase64String($enc));",
    ].join(" ");
    const res = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", script], {
      env: { ...process.env, BNF_DPAPI_INPUT: plainBase64 },
      encoding: "utf-8",
      timeout: 8000,
    });
    if (res.status !== 0 || !res.stdout?.trim()) {
      throw new Error(`Windows DPAPI protect failed: ${res.stderr?.trim() || "unknown error"}`);
    }
    return res.stdout.trim();
  },
  unprotect(cipherBase64: string): string {
    const script = [
      "Add-Type -AssemblyName System.Security;",
      "$bytes = [Convert]::FromBase64String($env:BNF_DPAPI_INPUT);",
      "$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([Convert]::ToBase64String($dec));",
    ].join(" ");
    const res = spawnSync("powershell.exe", ["-NoLogo", "-NoProfile", "-Command", script], {
      env: { ...process.env, BNF_DPAPI_INPUT: cipherBase64 },
      encoding: "utf-8",
      timeout: 8000,
    });
    if (res.status !== 0 || !res.stdout?.trim()) {
      throw new Error(`Windows DPAPI unprotect failed: ${res.stderr?.trim() || "unknown error"}`);
    }
    return res.stdout.trim();
  },
};

function sanitizeSecretValue(key: SecretKeyName, val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 512 || /[\r\n\0]/.test(trimmed)) return null;
  if (key === "ANGEL_CLIENT_CODE" && trimmed.length > 64) return null;
  return trimmed;
}

function maskHint(key: SecretKeyName, value: string | undefined): string | null {
  if (!value) return null;
  if (key === "ANGEL_CLIENT_CODE" || key === "BNF_TELEGRAM_CHAT_ID") {
    if (value.length <= 4) return "****";
    return `${value.slice(0, 2)}***${value.slice(-2)}`;
  }
  return "Configured (masked)";
}

export function parseEnvFileKeyValues(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (v) out[k] = v;
    }
  } catch {
    // ignore read error
  }
  return out;
}

export class SecretsStore {
  readonly paths: AppPaths;
  private readonly useDpapi: boolean;
  private readonly dpapiBridge: DpapiBridge;
  private cache: SecretsMap | null = null;

  constructor(options?: {
    paths?: AppPaths;
    forceBackend?: EncryptionBackend;
    dpapiBridge?: DpapiBridge;
  }) {
    this.paths = options?.paths ?? resolveAppPaths();
    this.dpapiBridge = options?.dpapiBridge ?? WINDOWS_DPAPI_BRIDGE;
    if (options?.forceBackend) {
      this.useDpapi = options.forceBackend === "WINDOWS_DPAPI";
    } else {
      this.useDpapi = process.platform === "win32" && process.env.BNF_DISABLE_DPAPI !== "1";
    }
  }

  get activeBackend(): EncryptionBackend {
    return this.useDpapi ? "WINDOWS_DPAPI" : "AES_256_GCM";
  }

  private getOrCreateLocalKey(): Buffer {
    fs.mkdirSync(path.dirname(this.paths.secretsKey), { recursive: true });
    if (fs.existsSync(this.paths.secretsKey)) {
      const raw = fs.readFileSync(this.paths.secretsKey, "utf-8").trim();
      const buf = Buffer.from(raw, "hex");
      if (buf.length === 32) return buf;
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.paths.secretsKey, key.toString("hex") + "\n", { encoding: "utf-8", mode: 0o600 });
    return key;
  }

  private encryptSecretsMap(secrets: SecretsMap): EncryptedEnvelope {
    const clean: SecretsMap = {};
    for (const k of ALL_SECRET_KEYS) {
      const v = secrets[k];
      if (typeof v === "string" && v.trim()) {
        clean[k] = v.trim();
      }
    }
    const jsonBytes = Buffer.from(JSON.stringify(clean), "utf-8");
    const integritySha = crypto.createHash("sha256").update(jsonBytes).digest("hex");
    let backend: EncryptionBackend = this.activeBackend;
    let payload: string;

    if (backend === "WINDOWS_DPAPI") {
      payload = this.dpapiBridge.protect(jsonBytes.toString("base64"));
    } else {
      const key = this.getOrCreateLocalKey();
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const encrypted = Buffer.concat([cipher.update(jsonBytes), cipher.final()]);
      const tag = cipher.getAuthTag();
      payload = `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
    }

    return {
      version: 1,
      backend,
      updated_at: new Date().toISOString(),
      integrity_sha256: integritySha,
      payload,
    };
  }

  private decryptEnvelope(envelope: EncryptedEnvelope): SecretsMap {
    if (!envelope || envelope.version !== 1 || typeof envelope.payload !== "string") {
      throw new Error("Invalid encrypted secret envelope format.");
    }
    let plainBytes: Buffer;
    if (envelope.backend === "WINDOWS_DPAPI") {
      const plainB64 = this.dpapiBridge.unprotect(envelope.payload);
      plainBytes = Buffer.from(plainB64, "base64");
    } else if (envelope.backend === "AES_256_GCM") {
      const parts = envelope.payload.split(":");
      if (parts.length !== 3) {
        throw new Error("Malformed AES-256-GCM secret payload.");
      }
      const key = this.getOrCreateLocalKey();
      const iv = Buffer.from(parts[0], "base64");
      const tag = Buffer.from(parts[1], "base64");
      const ciphertext = Buffer.from(parts[2], "base64");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      plainBytes = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } else {
      throw new Error(`Unsupported encryption backend: ${String(envelope.backend)}`);
    }

    const digest = crypto.createHash("sha256").update(plainBytes).digest("hex");
    if (digest !== envelope.integrity_sha256) {
      throw new Error("Secrets store integrity SHA-256 mismatch.");
    }
    const parsed = JSON.parse(plainBytes.toString("utf-8")) as Record<string, unknown>;
    const out: SecretsMap = {};
    for (const k of ALL_SECRET_KEYS) {
      const clean = sanitizeSecretValue(k, parsed[k]);
      if (clean) out[k] = clean;
    }
    return out;
  }

  private writeEnvelopeAtomic(envelope: EncryptedEnvelope): void {
    fs.mkdirSync(path.dirname(this.paths.secretsStore), { recursive: true });
    const tmp = `${this.paths.secretsStore}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(envelope, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, this.paths.secretsStore);
    try {
      fs.chmodSync(this.paths.secretsStore, 0o600);
    } catch {
      // ignore chmod failures on Windows
    }
  }

  loadAllSecrets(): SecretsMap {
    if (this.cache) return { ...this.cache };
    if (!fs.existsSync(this.paths.secretsStore)) {
      this.cache = {};
      return {};
    }
    const raw = JSON.parse(fs.readFileSync(this.paths.secretsStore, "utf-8")) as EncryptedEnvelope;
    const decrypted = this.decryptEnvelope(raw);
    this.cache = decrypted;
    return { ...decrypted };
  }

  getSecret(key: SecretKeyName): string {
    try {
      const stored = this.loadAllSecrets();
      if (stored[key]) return stored[key]!;
    } catch {
      // fallback to env compat only if store fails
    }
    return String(process.env[key] || "").trim();
  }

  saveSecret(key: SecretKeyName, value: string): void {
    this.saveSecrets({ [key]: value });
  }

  saveSecrets(input: Partial<Record<SecretKeyName, string | null | undefined>>): SecretsIntegrityReport {
    let current: SecretsMap = {};
    try {
      current = this.loadAllSecrets();
    } catch {
      current = {};
    }
    for (const k of ALL_SECRET_KEYS) {
      if (!(k in input)) continue;
      const incoming = input[k];
      if (incoming === "" || incoming === null) {
        delete current[k];
      } else if (typeof incoming === "string") {
        const clean = sanitizeSecretValue(k, incoming);
        if (!clean) {
          throw new Error(`Invalid credential value supplied for ${k}.`);
        }
        current[k] = clean;
      }
    }
    const envelope = this.encryptSecretsMap(current);
    this.writeEnvelopeAtomic(envelope);
    this.cache = { ...current };
    return this.verifyIntegrity();
  }

  deleteSecret(key: SecretKeyName): boolean {
    const current = this.loadAllSecrets();
    if (!(key in current)) return false;
    delete current[key];
    const envelope = this.encryptSecretsMap(current);
    this.writeEnvelopeAtomic(envelope);
    this.cache = { ...current };
    return true;
  }

  getSecretStatus(): Record<SecretKeyName, SecretKeyStatus> {
    let stored: SecretsMap = {};
    try {
      stored = this.loadAllSecrets();
    } catch {
      stored = {};
    }
    const status = {} as Record<SecretKeyName, SecretKeyStatus>;
    for (const k of ALL_SECRET_KEYS) {
      if (stored[k]) {
        status[k] = {
          key: k,
          configured: true,
          hint: maskHint(k, stored[k]),
          source: "ENCRYPTED_STORE",
        };
      } else if (process.env[k]?.trim()) {
        status[k] = {
          key: k,
          configured: true,
          hint: maskHint(k, process.env[k]!.trim()),
          source: "ENV_COMPAT",
        };
      } else {
        status[k] = {
          key: k,
          configured: false,
          hint: null,
          source: "NOT_CONFIGURED",
        };
      }
    }
    return status;
  }

  verifyIntegrity(recoverCorrupt = true): SecretsIntegrityReport {
    const exists = fs.existsSync(this.paths.secretsStore);
    if (!exists) {
      return {
        ok: true,
        status: "EMPTY",
        backend: this.activeBackend,
        store_path: this.paths.secretsStore,
        store_exists: false,
        key_count: 0,
        updated_at: null,
        error: null,
      };
    }
    try {
      const envelope = JSON.parse(fs.readFileSync(this.paths.secretsStore, "utf-8")) as EncryptedEnvelope;
      const decoded = this.decryptEnvelope(envelope);
      this.cache = decoded;
      return {
        ok: true,
        status: "HEALTHY",
        backend: envelope.backend,
        store_path: this.paths.secretsStore,
        store_exists: true,
        key_count: Object.keys(decoded).length,
        updated_at: envelope.updated_at || null,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (recoverCorrupt) {
        const backupPath = `${this.paths.secretsStore}.corrupt-${Date.now()}`;
        try {
          fs.renameSync(this.paths.secretsStore, backupPath);
          const emptyEnv = this.encryptSecretsMap({});
          this.writeEnvelopeAtomic(emptyEnv);
          this.cache = {};
          return {
            ok: false,
            status: "CORRUPT_RECOVERED",
            backend: this.activeBackend,
            store_path: this.paths.secretsStore,
            store_exists: true,
            key_count: 0,
            updated_at: emptyEnv.updated_at,
            error: msg,
            recovered_backup: backupPath,
          };
        } catch {
          // fall through to ERROR
        }
      }
      return {
        ok: false,
        status: "ERROR",
        backend: this.activeBackend,
        store_path: this.paths.secretsStore,
        store_exists: true,
        key_count: 0,
        updated_at: null,
        error: msg,
      };
    }
  }

  migrateLegacyCredentials(params?: {
    legacyKvCredentials?: Partial<Record<string, unknown>> | null;
    purgeLegacyKv?: () => void;
    removeLegacyEnvFile?: boolean;
  }): { migrated_keys: SecretKeyName[]; purged_plaintext_kv: boolean } {
    let existing: SecretsMap = {};
    try {
      existing = this.loadAllSecrets();
    } catch {
      existing = {};
    }

    const dotEnv = parseEnvFileKeyValues(this.paths.dotenv);
    const legacyCredFile = parseEnvFileKeyValues(this.paths.credentialsEnv);
    const legacyKv = params?.legacyKvCredentials || {};
    const updates: SecretsMap = {};
    const migrated: SecretKeyName[] = [];

    for (const k of ALL_SECRET_KEYS) {
      if (existing[k]) continue;
      const candidate =
        sanitizeSecretValue(k, process.env[k]) ||
        sanitizeSecretValue(k, dotEnv[k]) ||
        sanitizeSecretValue(k, legacyCredFile[k]) ||
        sanitizeSecretValue(k, legacyKv[k]);
      if (candidate) {
        updates[k] = candidate;
        migrated.push(k);
      }
    }

    if (migrated.length > 0) {
      this.saveSecrets(updates);
    }

    let purgedKv = false;
    if (params?.purgeLegacyKv && legacyKv && Object.keys(legacyKv).length > 0) {
      params.purgeLegacyKv();
      purgedKv = true;
    }

    if (params?.removeLegacyEnvFile && fs.existsSync(this.paths.credentialsEnv)) {
      try {
        fs.rmSync(this.paths.credentialsEnv, { force: true });
      } catch {
        // ignore
      }
    }

    return { migrated_keys: migrated, purged_plaintext_kv: purgedKv };
  }
}

export const secretsStore = new SecretsStore();
