import { redactSecrets } from "../logger.js";

export type FetchLike = typeof fetch;

export interface LlmAdapterResult {
  ok: boolean;
  provider: "OPENAI";
  model: string;
  raw_text: string;
  latency_ms: number;
  http_status: number | null;
  error: string | null;
}

export interface OpenAiModelListResult {
  ok: boolean;
  models: string[];
  latency_ms: number;
  error: string | null;
}

export async function listOpenAiModels(params: {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<OpenAiModelListResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const baseUrl = (params.baseUrl || "https://api.openai.com").replace(/\/+$/, "");
  const started = Date.now();
  if (!params.apiKey?.trim()) {
    return { ok: false, models: [], latency_ms: 0, error: "OpenAI API key is missing." };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 5000);
  try {
    const res = await fetchFn(`${baseUrl}/v1/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.apiKey.trim()}`,
      },
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        models: [],
        latency_ms: latency,
        error: `OpenAI HTTP ${res.status} while validating models.`,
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

export async function callOpenAiChat(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}): Promise<LlmAdapterResult> {
  const fetchFn = params.fetchFn ?? fetch;
  const baseUrl = (params.baseUrl || "https://api.openai.com").replace(/\/+$/, "");
  const started = Date.now();
  if (!params.apiKey?.trim()) {
    return {
      ok: false,
      provider: "OPENAI",
      model: params.model,
      raw_text: "",
      latency_ms: 0,
      http_status: null,
      error: "OpenAI API key is not configured.",
    };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), params.timeoutMs ?? 8000);
  try {
    const res = await fetchFn(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: params.model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: params.systemPrompt },
          { role: "user", content: params.userPrompt },
        ],
      }),
      signal: ctrl.signal,
    });
    const latency = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        provider: "OPENAI",
        model: params.model,
        raw_text: "",
        latency_ms: latency,
        http_status: res.status,
        error: `OpenAI API returned HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = String(data.choices?.[0]?.message?.content || "").trim();
    return {
      ok: Boolean(text),
      provider: "OPENAI",
      model: params.model,
      raw_text: text,
      latency_ms: latency,
      http_status: res.status,
      error: text ? null : "OpenAI returned empty completion text.",
    };
  } catch (err) {
    return {
      ok: false,
      provider: "OPENAI",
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
