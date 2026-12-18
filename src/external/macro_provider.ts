import type { ExternalMacroKey, MacroIndicatorEntry } from "../external_feeds.js";
import { buildProviderObservationHealth, type ProviderObservationHealth } from "./provider_health.js";

export function evaluateMacroProviderHealth(
  macroEntries: Record<ExternalMacroKey, MacroIndicatorEntry>,
  nowMs = Date.now(),
  staleAfterSeconds = 1800
): Record<ExternalMacroKey, ProviderObservationHealth> {
  const result = {} as Record<ExternalMacroKey, ProviderObservationHealth>;
  for (const key of Object.keys(macroEntries) as ExternalMacroKey[]) {
    const item = macroEntries[key];
    result[key] = buildProviderObservationHealth({
      provider: item.source || "NOT_CONFIGURED",
      instrument: key,
      sourceTimestamp: item.updated_at,
      receiveTimestamp: item.available ? new Date(nowMs).toISOString() : null,
      staleAfterSeconds,
      nowMs,
      availability:
        !item.available
          ? "NOT_CONFIGURED"
          : item.status === "STALE"
          ? "STALE"
          : "AVAILABLE",
      error: item.available ? null : item.note,
    });
  }
  return result;
}
