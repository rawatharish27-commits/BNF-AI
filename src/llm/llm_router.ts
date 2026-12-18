import fs from "node:fs";
import path from "node:path";
import { appPaths, resolveAppPaths, type AppPaths } from "../app_paths.js";
import { secretsStore, type SecretsStore } from "../secrets_store.js";
import { callAnthropicMessages } from "./anthropic_adapter.js";
import { discoverAndValidateProviderModels, type ModelDiscoveryReport } from "./model_discovery.js";
import { callOllamaGenerate } from "./ollama_adapter.js";
import { callOpenAiChat, type FetchLike } from "./openai_adapter.js";
import {
  getProviderCapability,
  normalizeLlmProviderId,
  validateExplicitProviderConfig,
  type LlmProviderId,
} from "./provider_registry.js";
import { validateSupervisorLlmResponse, type SupervisorLlmDiagnosisOutput } from "./response_schema.js";

export interface LlmProviderSettings {
  provider: LlmProviderId;
  enabled: boolean;
  base_url: string | null;
  model: string | null;
  updated_at: string;
}

export interface LlmRouterDiagnosisResult {
  provider: LlmProviderId;
  model: string | null;
  llm_mode: "LOCAL_LLM" | "HOSTED_LLM" | "DETERMINISTIC_FALLBACK";
  used_llm: boolean;
  latency_ms: number;
  structured: SupervisorLlmDiagnosisOutput | null;
  error: string | null;
}

const READ_ONLY_SYSTEM_PROMPT = [
  "You are the read-only diagnostic summarizer for the BNF Market Terminal Central AI Supervisor.",
  "CRITICAL RULES:",
  "- NEVER recommend or alter live trading decisions, entries, stop losses, targets, position sizes, strategy thresholds, or broker actions.",
  "- Respond ONLY with valid JSON containing keys:",
  "  incident_summary (string), anomaly_diagnosis (string[]), engine_health_notes (string[]),",
  "  psychology_audit_notes (string[]), evidence_inconsistencies (string[]), suggested_checks (string[]).",
].join("\n");

export class LlmRouter {
  readonly paths: AppPaths;
  readonly secrets: SecretsStore;
  private readonly configPath: string;

  constructor(options?: { paths?: AppPaths; secrets?: SecretsStore }) {
    this.paths = options?.paths ?? resolveAppPaths();
    this.secrets = options?.secrets ?? secretsStore;
    this.configPath = path.join(this.paths.providersConfig, "llm.json");
  }

  loadSettings(): LlmProviderSettings {
    if (fs.existsSync(this.configPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, "utf-8")) as Partial<LlmProviderSettings>;
        const provider = normalizeLlmProviderId(parsed.provider);
        const cap = getProviderCapability(provider);
        return {
          provider,
          enabled: provider !== "NONE" && Boolean(parsed.enabled ?? true),
          base_url: parsed.base_url || cap.default_base_url,
          model: parsed.model || cap.default_model,
          updated_at: parsed.updated_at || new Date().toISOString(),
        };
      } catch {
        // fall through
      }
    }

    // Back-compat with optional BNF_LOCAL_LLM_URL for Ollama local inference
    const legacyUrl = String(process.env.BNF_LOCAL_LLM_URL || "").trim();
    if (/^https?:\/\//i.test(legacyUrl)) {
      return {
        provider: "OLLAMA",
        enabled: true,
        base_url: legacyUrl.replace(/\/api\/generate$/i, "").replace(/\/+$/, ""),
        model: process.env.BNF_LOCAL_LLM_MODEL?.trim() || "llama3.1",
        updated_at: new Date().toISOString(),
      };
    }

    return {
      provider: "NONE",
      enabled: false,
      base_url: null,
      model: null,
      updated_at: new Date().toISOString(),
    };
  }

  saveSettings(input: {
    provider: unknown;
    api_key?: string | null;
    base_url?: string | null;
    model?: string | null;
  }): LlmProviderSettings {
    const provider = normalizeLlmProviderId(input.provider);
    const existingApiKey = this.getApiKeyForProvider(provider);
    const effectiveKey = input.api_key?.trim() || existingApiKey;

    const validated = validateExplicitProviderConfig({
      provider,
      api_key: effectiveKey,
      base_url: input.base_url,
      model: input.model,
    });
    if (!validated.ok) {
      throw new Error(validated.errors.join(" "));
    }

    // Save key ONLY in encrypted secrets store, never in config/providers/llm.json
    if (input.api_key && input.api_key.trim()) {
      if (provider === "OPENAI") this.secrets.saveSecret("LLM_OPENAI_API_KEY", input.api_key.trim());
      else if (provider === "ANTHROPIC") this.secrets.saveSecret("LLM_ANTHROPIC_API_KEY", input.api_key.trim());
      else if (provider === "OLLAMA") this.secrets.saveSecret("LLM_OLLAMA_API_KEY", input.api_key.trim());
    }

    const next: LlmProviderSettings = {
      provider,
      enabled: provider !== "NONE",
      base_url: validated.base_url,
      model: validated.model,
      updated_at: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
    return next;
  }

  getApiKeyForProvider(provider: LlmProviderId): string {
    if (provider === "OPENAI") return this.secrets.getSecret("LLM_OPENAI_API_KEY");
    if (provider === "ANTHROPIC") return this.secrets.getSecret("LLM_ANTHROPIC_API_KEY");
    if (provider === "OLLAMA") return this.secrets.getSecret("LLM_OLLAMA_API_KEY");
    return "";
  }

  getPublicStatus(): {
    provider: LlmProviderId;
    enabled: boolean;
    base_url: string | null;
    model: string | null;
    api_key_configured: boolean;
    requires_api_key: boolean;
    updated_at: string;
  } {
    const s = this.loadSettings();
    const cap = getProviderCapability(s.provider);
    const hasKey = Boolean(this.getApiKeyForProvider(s.provider));
    return {
      provider: s.provider,
      enabled: s.enabled,
      base_url: s.base_url,
      model: s.model,
      api_key_configured: hasKey,
      requires_api_key: cap.requires_api_key,
      updated_at: s.updated_at,
    };
  }

  async discoverModels(params?: {
    provider?: LlmProviderId;
    api_key?: string | null;
    base_url?: string | null;
    selected_model?: string | null;
    fetchFn?: FetchLike;
  }): Promise<ModelDiscoveryReport> {
    const saved = this.loadSettings();
    const provider = params?.provider ?? saved.provider;
    const key = params?.api_key?.trim() || this.getApiKeyForProvider(provider);
    return discoverAndValidateProviderModels({
      provider,
      apiKey: key,
      baseUrl: params?.base_url ?? saved.base_url,
      selectedModel: params?.selected_model ?? saved.model,
      fetchFn: params?.fetchFn,
    });
  }

  async summarizeSupervisorDiagnosis(
    summaryPayload: Record<string, unknown>,
    options?: { fetchFn?: FetchLike; timeoutMs?: number }
  ): Promise<LlmRouterDiagnosisResult> {
    const settings = this.loadSettings();
    if (!settings.enabled || settings.provider === "NONE") {
      return {
        provider: "NONE",
        model: null,
        llm_mode: "DETERMINISTIC_FALLBACK",
        used_llm: false,
        latency_ms: 0,
        structured: null,
        error: null,
      };
    }

    const userPrompt = `Summarize diagnostics safely (read-only JSON): ${JSON.stringify(summaryPayload).slice(0, 3500)}`;
    const apiKey = this.getApiKeyForProvider(settings.provider);

    if (settings.provider === "OLLAMA") {
      let model = settings.model?.trim() || "";
      if (!model) {
        const disc = await this.discoverModels({ provider: "OLLAMA", fetchFn: options?.fetchFn });
        model = disc.recommended_model || "";
      }
      const res = await callOllamaGenerate({
        model,
        systemPrompt: READ_ONLY_SYSTEM_PROMPT,
        userPrompt,
        baseUrl: settings.base_url || undefined,
        apiKey: apiKey || null,
        timeoutMs: options?.timeoutMs ?? 2500,
        fetchFn: options?.fetchFn,
      });
      if (!res.ok) {
        return {
          provider: "OLLAMA",
          model: model || null,
          llm_mode: "DETERMINISTIC_FALLBACK",
          used_llm: false,
          latency_ms: res.latency_ms,
          structured: null,
          error: res.error,
        };
      }
      const structured = validateSupervisorLlmResponse(res.raw_text);
      return {
        provider: "OLLAMA",
        model: model || null,
        llm_mode: structured.valid ? "LOCAL_LLM" : "DETERMINISTIC_FALLBACK",
        used_llm: structured.valid,
        latency_ms: res.latency_ms,
        structured,
        error: structured.valid ? null : structured.validation_errors.join("; "),
      };
    }

    if (settings.provider === "OPENAI") {
      const model = settings.model || "gpt-4o-mini";
      const res = await callOpenAiChat({
        apiKey,
        model,
        systemPrompt: READ_ONLY_SYSTEM_PROMPT,
        userPrompt,
        baseUrl: settings.base_url || undefined,
        timeoutMs: options?.timeoutMs ?? 6000,
        fetchFn: options?.fetchFn,
      });
      if (!res.ok) {
        return {
          provider: "OPENAI",
          model,
          llm_mode: "DETERMINISTIC_FALLBACK",
          used_llm: false,
          latency_ms: res.latency_ms,
          structured: null,
          error: res.error,
        };
      }
      const structured = validateSupervisorLlmResponse(res.raw_text);
      return {
        provider: "OPENAI",
        model,
        llm_mode: structured.valid ? "HOSTED_LLM" : "DETERMINISTIC_FALLBACK",
        used_llm: structured.valid,
        latency_ms: res.latency_ms,
        structured,
        error: structured.valid ? null : structured.validation_errors.join("; "),
      };
    }

    // ANTHROPIC
    const model = settings.model || "claude-3-5-haiku-latest";
    const res = await callAnthropicMessages({
      apiKey,
      model,
      systemPrompt: READ_ONLY_SYSTEM_PROMPT,
      userPrompt,
      baseUrl: settings.base_url || undefined,
      timeoutMs: options?.timeoutMs ?? 6000,
      fetchFn: options?.fetchFn,
    });
    if (!res.ok) {
      return {
        provider: "ANTHROPIC",
        model,
        llm_mode: "DETERMINISTIC_FALLBACK",
        used_llm: false,
        latency_ms: res.latency_ms,
        structured: null,
        error: res.error,
      };
    }
    const structured = validateSupervisorLlmResponse(res.raw_text);
    return {
      provider: "ANTHROPIC",
      model,
      llm_mode: structured.valid ? "HOSTED_LLM" : "DETERMINISTIC_FALLBACK",
      used_llm: structured.valid,
      latency_ms: res.latency_ms,
      structured,
      error: structured.valid ? null : structured.validation_errors.join("; "),
    };
  }
}

export const llmRouter = new LlmRouter({ paths: appPaths, secrets: secretsStore });
