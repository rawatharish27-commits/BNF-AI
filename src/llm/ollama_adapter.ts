import { redactSecrets } from "../logger.js";
import type { FetchLike } from "./openai_adapter.js";

export interface OllamaDiscoveryResult {
  reachable: boolean;
  base_url: string;
  models: string[];
  latency_ms: number;
  error: string | null;
}

export interface OllamaAdapterResult {
  ok: boolean;
  provider: "OLLAMA";
  model: string;
  raw_text: string;
  latency_ms: number;
  http_status: number | null;
  error: string | null;
}

export async function discoverOllamaService(params?: {
  baseUrl?: string;
  apiKey?: string | null;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<OllamaDiscoveryResult> {
  const fetchFn = params?.fetchFn ?? fetch;
  const envOllama = String(process.env.BNF_LOCAL_LLM_URL || "").trim();
  const baseUrl = (params?.baseUrl || (/^https?:\/\//i.test(envOllama) ? envOllama : "") || "http://127.0.0.1:11434")
    .replace(/\/api\/generate$/i, "")
    .replace(/\/+$/, "");
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params?.timeoutMs ?? 2000);
  const headers: Record<string, string> = {};
  if (params?.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }
  try {
    const res = await fetchFn(`${baseUrl}/api/tags`, {
      method: "GET",
      headers,
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        reachable: false,
        base_url: baseUrl,
        models: [],
        latency_ms: latency,
        error: `Ollama /api/tags returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
    const models = Array.isArray(json.models)
      ? json.models.map((m) => String(m?.name || m?.model || "").trim()).filter(Boolean)
      : [];
    return {
      reachable: true,
      base_url: baseUrl,
      models,
      latency_ms: latency,
      error: models.length === 0 ? "Ollama is running but no local models are installed." : null,
    };
  } catch (err) {
    return {
      reachable: false,
      base_url: baseUrl,
      models: [],
      latency_ms: Date.now() - started,
      error: String(redactSecrets(err instanceof Error ? err.message : String(err))),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function callOllamaGenerate(params: {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  baseUrl?: string;
  apiKey?: string | null;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<OllamaAdapterResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const envOllama = String(process.env.BNF_LOCAL_LLM_URL || "").trim();
  const baseUrl = (params.baseUrl || (/^https?:\/\//i.test(envOllama) ? envOllama : "") || "http://127.0.0.1:11434")
    .replace(/\/api\/generate$/i, "")
    .replace(/\/+$/, "");
  const started = Date.now();
  if (!params.model?.trim()) {
    return {
      ok: false,
      provider: "OLLAMA",
      model: "",
      raw_text: "",
      latency_ms: 0,
      http_status: null,
      error: "No local Ollama model selected or installed.",
    };
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (params.apiKey?.trim()) {
    headers.Authorization = `Bearer ${params.apiKey.trim()}`;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(`${baseUrl}/api/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: params.model.trim(),
        system: params.systemPrompt,
        prompt: params.userPrompt,
        format: "json",
        stream: false,
      }),
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        provider: "OLLAMA",
        model: params.model,
        raw_text: "",
        latency_ms: latency,
        http_status: res.status,
        error: `Ollama /api/generate returned HTTP ${res.status}.`,
      };
    }
    const json = (await res.json()) as { response?: string };
    const text = String(json.response || "").trim();
    return {
      ok: Boolean(text),
      provider: "OLLAMA",
      model: params.model,
      raw_text: text,
      latency_ms: latency,
      http_status: res.status,
      error: text ? null : "Ollama returned empty response text.",
    };
  } catch (err) {
    return {
      ok: false,
      provider: "OLLAMA",
      model: params.model,
      raw_text: "",
      latency_ms: Date.now() - started,
      http_status: null,
      error: String(redactSecrets(err instanceof Error ? err.message : String(err))),
    };
  } finally {
    clearTimeout(timer);
  }
}
