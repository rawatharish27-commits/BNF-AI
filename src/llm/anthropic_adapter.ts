import { redactSecrets } from "../logger.js";
import type { FetchLike } from "./openai_adapter.js";

export const ANTHROPIC_API_VERSION = "2023-06-01";

export interface AnthropicAdapterResult {
  ok: boolean;
  provider: "ANTHROPIC";
  model: string;
  raw_text: string;
  latency_ms: number;
  http_status: number | null;
  error: string | null;
}

export interface AnthropicModelListResult {
  ok: boolean;
  models: string[];
  latency_ms: number;
  error: string | null;
}

export async function listAnthropicModels(params: {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<AnthropicModelListResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const baseUrl = (params.baseUrl || "https://api.anthropic.com").replace(/\/+$/, "");
  const started = Date.now();
  if (!params.apiKey?.trim()) {
    return { ok: false, models: [], latency_ms: 0, error: "Anthropic API key is missing." };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 5000);
  try {
    const res = await fetchFn(`${baseUrl}/v1/models`, {
      method: "GET",
      headers: {
        "x-api-key": params.apiKey.trim(),
        "anthropic-version": ANTHROPIC_API_VERSION,
      },
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        models: [],
        latency_ms: latency,
        error: `Anthropic HTTP ${res.status} while validating models.`,
      };
    }
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(json.data)
      ? json.data.map((m) => String(m?.id || "").trim()).filter(Boolean).slice(0, 50)
      : [];
    return { ok: true, models, latency_ms: latency, error: null };
  } catch (err) {
    return {
      ok: false,
      models: [],
      latency_ms: Date.now() - started,
      error: String(redactSecrets(err instanceof Error ? err.message : String(err))),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function callAnthropicMessages(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<AnthropicAdapterResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const baseUrl = (params.baseUrl || "https://api.anthropic.com").replace(/\/+$/, "");
  const started = Date.now();
  if (!params.apiKey?.trim()) {
    return {
      ok: false,
      provider: "ANTHROPIC",
      model: params.model,
      raw_text: "",
      latency_ms: 0,
      http_status: null,
      error: "Anthropic API key is not configured.",
    };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": params.apiKey.trim(),
        "anthropic-version": ANTHROPIC_API_VERSION,
      },
      body: JSON.stringify({
        model: params.model,
        max_tokens: 700,
        temperature: 0.1,
        system: params.systemPrompt,
        messages: [{ role: "user", content: params.userPrompt }],
      }),
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        provider: "ANTHROPIC",
        model: params.model,
        raw_text: "",
        latency_ms: latency,
        http_status: res.status,
        error: `Anthropic API returned HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = Array.isArray(data.content)
      ? data.content
          .filter((b) => b?.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n")
          .trim()
      : "";
    return {
      ok: Boolean(text),
      provider: "ANTHROPIC",
      model: params.model,
      raw_text: text,
      latency_ms: latency,
      http_status: res.status,
      error: text ? null : "Anthropic returned empty message content.",
    };
  } catch (err) {
    return {
      ok: false,
      provider: "ANTHROPIC",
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
