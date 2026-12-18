export type LlmProviderId = "NONE" | "OPENAI" | "ANTHROPIC" | "OLLAMA";

export interface LlmProviderCapability {
  id: LlmProviderId;
  display_name: string;
  hosted: boolean;
  requires_api_key: boolean;
  default_base_url: string | null;
  supports_model_discovery: boolean;
  default_model: string | null;
  auth_scheme: "NONE" | "BEARER" | "X_API_KEY" | "OPTIONAL_BEARER";
  known_models: string[];
  request_format: "NONE" | "OPENAI_CHAT_COMPLETIONS" | "ANTHROPIC_MESSAGES" | "OLLAMA_GENERATE";
}

export const LLM_PROVIDER_REGISTRY: Record<LlmProviderId, LlmProviderCapability> = {
  NONE: {
    id: "NONE",
    display_name: "Disabled (Deterministic Supervisor Only)",
    hosted: false,
    requires_api_key: false,
    default_base_url: null,
    supports_model_discovery: false,
    default_model: null,
    auth_scheme: "NONE",
    known_models: [],
    request_format: "NONE",
  },
  OPENAI: {
    id: "OPENAI",
    display_name: "OpenAI / ChatGPT API",
    hosted: true,
    requires_api_key: true,
    default_base_url: "https://api.openai.com",
    supports_model_discovery: true,
    default_model: "gpt-4o-mini",
    auth_scheme: "BEARER",
    known_models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"],
    request_format: "OPENAI_CHAT_COMPLETIONS",
  },
  ANTHROPIC: {
    id: "ANTHROPIC",
    display_name: "Anthropic / Claude API",
    hosted: true,
    requires_api_key: true,
    default_base_url: "https://api.anthropic.com",
    supports_model_discovery: true,
    default_model: "claude-3-5-haiku-latest",
    auth_scheme: "X_API_KEY",
    known_models: [
      "claude-3-5-haiku-latest",
      "claude-3-7-sonnet-latest",
      "claude-sonnet-4-20250514",
    ],
    request_format: "ANTHROPIC_MESSAGES",
  },
  OLLAMA: {
    id: "OLLAMA",
    display_name: "Ollama (Local Runtime)",
    hosted: false,
    requires_api_key: false,
    default_base_url: "http://127.0.0.1:11434",
    supports_model_discovery: true,
    default_model: "",
    auth_scheme: "OPTIONAL_BEARER",
    known_models: [],
    request_format: "OLLAMA_GENERATE",
  },
};

export function normalizeLlmProviderId(raw: unknown): LlmProviderId {
  const up = String(raw || "NONE").trim().toUpperCase();
  if (up === "OPENAI" || up === "ANTHROPIC" || up === "OLLAMA") {
    return up;
  }
  return "NONE";
}

export function getProviderCapability(id: LlmProviderId): LlmProviderCapability {
  return LLM_PROVIDER_REGISTRY[id];
}

export function validateExplicitProviderConfig(input: {
  provider: unknown;
  api_key?: string | null;
  base_url?: string | null;
  model?: string | null;
}): {
  ok: boolean;
  provider: LlmProviderId;
  base_url: string | null;
  model: string | null;
  errors: string[];
} {
  const rawProvider = String(input.provider ?? "").trim().toUpperCase();
  if (!rawProvider || !["NONE", "OPENAI", "ANTHROPIC", "OLLAMA"].includes(rawProvider)) {
    return {
      ok: false,
      provider: "NONE",
      base_url: null,
      model: null,
      errors: [
        "Provider must be explicitly selected (NONE, OPENAI, ANTHROPIC, or OLLAMA). Provider guessing from key prefix is disallowed.",
      ],
    };
  }
  const provider = rawProvider as LlmProviderId;
  const cap = LLM_PROVIDER_REGISTRY[provider];
  const errors: string[] = [];

  if (cap.requires_api_key && !String(input.api_key || "").trim()) {
    errors.push(`${cap.display_name} requires an API key.`);
  }

  let baseUrl = String(input.base_url || "").trim() || cap.default_base_url;
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        errors.push("Base URL must use http:// or https://.");
      }
      baseUrl = parsed.toString().replace(/\/+$/, "");
    } catch {
      errors.push("Invalid LLM provider base_url.");
    }
  }

  const model = String(input.model || "").trim() || cap.default_model || null;
  return {
    ok: errors.length === 0,
    provider,
    base_url: baseUrl,
    model,
    errors,
  };
}
