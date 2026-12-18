export interface SupervisorLlmDiagnosisOutput {
  valid: boolean;
  schema_version: "1.0";
  safety_boundary: "READ_ONLY_NON_TRADING";
  incident_summary: string;
  anomaly_diagnosis: string[];
  engine_health_notes: string[];
  psychology_audit_notes: string[];
  evidence_inconsistencies: string[];
  suggested_checks: string[];
  rejected_mutation_directives: string[];
  validation_errors: string[];
}

const MUTATION_BLOCK_PATTERN =
  /\b(place\s+order|execute\s+trade|modify\s+stop\s*loss|override\s+threshold|auto\s*promote|mutate\s+production)\b/i;

function sanitizeStringArray(val: unknown, rejected: string[], maxItems = 6): string[] {
  if (!Array.isArray(val)) return [];
  const clean: string[] = [];
  for (const item of val.slice(0, maxItems)) {
    const s = String(item ?? "").replace(/[\r\n\0]+/g, " ").trim().slice(0, 280);
    if (!s) continue;
    if (MUTATION_BLOCK_PATTERN.test(s)) {
      rejected.push(s);
      continue;
    }
    clean.push(s);
  }
  return clean;
}

export function extractJsonFromText(rawText: string): unknown | null {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i) || trimmed.match(/(\{[\s\S]*\})/);
    if (match?.[1]) {
      try {
        return JSON.parse(match[1].trim());
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function validateSupervisorLlmResponse(rawText: string): SupervisorLlmDiagnosisOutput {
  const rejected: string[] = [];
  const errors: string[] = [];
  const parsed = extractJsonFromText(rawText);

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const textFallback = String(rawText || "").replace(/[\r\n\0]+/g, " ").trim().slice(0, 320);
    if (MUTATION_BLOCK_PATTERN.test(textFallback)) {
      rejected.push(textFallback);
    }
    return {
      valid: false,
      schema_version: "1.0",
      safety_boundary: "READ_ONLY_NON_TRADING",
      incident_summary: rejected.length
        ? "Blocked unauthorized trading/mutation suggestion from LLM output."
        : textFallback || "Empty LLM response.",
      anomaly_diagnosis: [],
      engine_health_notes: [],
      psychology_audit_notes: [],
      evidence_inconsistencies: [],
      suggested_checks: [],
      rejected_mutation_directives: rejected,
      validation_errors: ["LLM output was not valid structured JSON matching SupervisorLlmDiagnosisOutput."],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const summaryRaw = String(obj.incident_summary ?? "").replace(/[\r\n\0]+/g, " ").trim().slice(0, 400);
  if (!summaryRaw) {
    errors.push("Missing required incident_summary field.");
  }
  if (summaryRaw && MUTATION_BLOCK_PATTERN.test(summaryRaw)) {
    rejected.push(summaryRaw);
    errors.push("LLM incident_summary violated READ_ONLY_NON_TRADING boundary.");
  }

  return {
    valid: errors.length === 0,
    schema_version: "1.0",
    safety_boundary: "READ_ONLY_NON_TRADING",
    incident_summary:
      rejected.length > 0 ? "Blocked unauthorized trading/mutation directive; deterministic supervisor remains authoritative." : summaryRaw || "Diagnostic summary generated.",
    anomaly_diagnosis: sanitizeStringArray(obj.anomaly_diagnosis, rejected),
    engine_health_notes: sanitizeStringArray(obj.engine_health_notes, rejected),
    psychology_audit_notes: sanitizeStringArray(obj.psychology_audit_notes, rejected),
    evidence_inconsistencies: sanitizeStringArray(obj.evidence_inconsistencies, rejected),
    suggested_checks: sanitizeStringArray(obj.suggested_checks, rejected),
    rejected_mutation_directives: rejected,
    validation_errors: errors,
  };
}
