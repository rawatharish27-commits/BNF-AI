import { listAnthropicModels } from "./anthropic_adapter.js";
import { discoverOllamaService } from "./ollama_adapter.js";
import { listOpenAiModels, type FetchLike } from "./openai_adapter.js";
import { getProviderCapability, type LlmProviderId } from "./provider_registry.js";

export interface ModelDiscoveryReport {
  provider: LlmProviderId;
  reachable: boolean;
  requires_api_key: boolean;
  api_key_present: boolean;
  discovered_models: string[];
  recommended_model: string | null;
  selected_model_valid: boolean;
  latency_ms: number;
  error: string | null;
}

export async function discoverAndValidateProviderModels(params: {
  provider: LlmProviderId;
  apiKey?: string | null;
  baseUrl?: string | null;
  selectedModel?: string | null;
  fetchFn?: FetchLike;
}): Promise<ModelDiscoveryReport> {
  const cap = getProviderCapability(params.provider);
  const apiKey = String(params.apiKey || "").trim();

  if (params.provider === "NONE") {
    return {
      provider: "NONE",
      reachable: true,
      requires_api_key: false,
      api_key_present: false,
      discovered_models: [],
      recommended_model: null,
      selected_model_valid: true,
      latency_ms: 0,
      error: null,
    };
  }

  if (params.provider === "OLLAMA") {
    const res = await discoverOllamaService({
      baseUrl: params.baseUrl || cap.default_base_url || "http://127.0.0.1:11434",
      apiKey: apiKey || null,
      fetchFn: params.fetchFn,
    });
    const chosen = params.selectedModel?.trim() || res.models[0] || null;
    const valid = res.reachable && res.models.length > 0 && (!params.selectedModel || res.models.includes(params.selectedModel.trim()));
    return {
      provider: "OLLAMA",
      reachable: res.reachable,
      requires_api_key: false,
      api_key_present: Boolean(apiKey),
      discovered_models: res.models,
      recommended_model: chosen,
      selected_model_valid: valid,
      latency_ms: res.latency_ms,
      error: res.error,
    };
  }

  if (params.provider === "OPENAI") {
    const res = await listOpenAiModels({
      apiKey,
      baseUrl: params.baseUrl || cap.default_base_url || "https://api.openai.com",
      fetchFn: params.fetchFn,
    });
    const chosen = params.selectedModel?.trim() || (res.models.includes("gpt-4o-mini") ? "gpt-4o-mini" : res.models[0] || cap.default_model);
    const valid = res.ok && (!params.selectedModel || res.models.length === 0 || res.models.includes(params.selectedModel.trim()));
    return {
      provider: "OPENAI",
      reachable: res.ok,
      requires_api_key: true,
      api_key_present: Boolean(apiKey),
      discovered_models: res.models,
      recommended_model: chosen,
      selected_model_valid: valid,
      latency_ms: res.latency_ms,
      error: res.error,
    };
  }

  // ANTHROPIC
  const res = await listAnthropicModels({
    apiKey,
    baseUrl: params.baseUrl || cap.default_base_url || "https://api.anthropic.com",
    fetchFn: params.fetchFn,
  });
  const pool = res.models.length ? res.models : cap.known_models;
  const chosen = params.selectedModel?.trim() || pool[0] || cap.default_model;
  const valid = res.ok && (!params.selectedModel || pool.includes(params.selectedModel.trim()));
  return {
    provider: "ANTHROPIC",
    reachable: res.ok,
    requires_api_key: true,
    api_key_present: Boolean(apiKey),
    discovered_models: pool,
    recommended_model: chosen,
    selected_model_valid: valid,
    latency_ms: res.latency_ms,
    error: res.error,
  };
}
