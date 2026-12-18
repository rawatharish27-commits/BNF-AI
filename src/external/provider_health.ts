import type { ExternalProviderId } from "./provider_registry.js";

export type ExternalAvailabilityState =
  | "AVAILABLE"
  | "STALE"
  | "NOT_CONFIGURED"
  | "UNSUPPORTED_BY_BROKER"
  | "FAILED";

export interface ProviderObservationHealth {
  provider: ExternalProviderId | string;
  instrument: string;
  source_timestamp: string | null;
  receive_timestamp: string | null;
  latency_ms: number | null;
  freshness: "FRESH" | "STALE" | "UNKNOWN";
  data_quality: "OBSERVED" | "STALE" | "UNKNOWN";
  availability: ExternalAvailabilityState;
  error: string | null;
}

export function buildProviderObservationHealth(params: {
  provider: ExternalProviderId | string;
  instrument: string;
  sourceTimestamp?: string | null;
  receiveTimestamp?: string | null;
  latencyMs?: number | null;
  staleAfterSeconds?: number;
  nowMs?: number;
  availability: ExternalAvailabilityState;
  error?: string | null;
}): ProviderObservationHealth {
  const nowMs = params.nowMs ?? Date.now();
  const staleSec = params.staleAfterSeconds ?? 1800;
  const srcIso = params.sourceTimestamp || null;
  const rcvIso = params.receiveTimestamp || null;

  let computedLatency = params.latencyMs ?? null;
  if (computedLatency === null && srcIso && rcvIso) {
    const srcMs = Date.parse(srcIso);
    const rcvMs = Date.parse(rcvIso);
    if (Number.isFinite(srcMs) && Number.isFinite(rcvMs)) {
      computedLatency = Math.max(0, rcvMs - srcMs);
    }
  }

  let freshness: ProviderObservationHealth["freshness"] = "UNKNOWN";
  let quality: ProviderObservationHealth["data_quality"] = "UNKNOWN";
  if (params.availability === "AVAILABLE" && srcIso) {
    const ageSec = (nowMs - Date.parse(srcIso)) / 1000;
    if (Number.isFinite(ageSec) && ageSec <= staleSec) {
      freshness = "FRESH";
      quality = "OBSERVED";
    } else {
      freshness = "STALE";
      quality = "STALE";
    }
  } else if (params.availability === "STALE") {
    freshness = "STALE";
    quality = "STALE";
  }

  return {
    provider: params.provider,
    instrument: params.instrument,
    source_timestamp: srcIso,
    receive_timestamp: rcvIso,
    latency_ms: computedLatency,
    freshness,
    data_quality: quality,
    availability: params.availability,
    error: params.error || null,
  };
}
