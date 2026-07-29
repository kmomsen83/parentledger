/**
 * Optional provider-ready boundary for future AI-assisted organization.
 *
 * Phase 6 callables remain deterministic. A later integration may inject a
 * StructuredAiProvider here, but output must be grounded exclusively in the
 * supplied deterministic findings and source references.
 */

import type {
  StructuredAiGenerateResult,
  StructuredAiProvider,
} from "../structured_ai_provider";
import type { SimpleObjectSchema } from "../json_schema_validate";
import {
  assertNeutralLanguage,
  ComparisonFinding,
  sanitizeRecordRefs,
  sanitizeTextList,
} from "./deposition_models";

export const DEPOSITION_AI_PROMPT_VERSION = "deposition-neutral-review-v1";

export const DEPOSITION_AI_OUTPUT_SCHEMA: SimpleObjectSchema = {
  type: "object",
  required: ["overview", "possibleExplanations", "rehabilitatingEvidence"],
  properties: {
    overview: "string",
    possibleExplanations: "array",
    rehabilitatingEvidence: "array",
  },
};

export interface DepositionAiReview {
  overview: string;
  possibleExplanations: string[];
  rehabilitatingEvidence: ReturnType<typeof sanitizeRecordRefs>;
  provenance: {
    provider: string;
    model: string;
    promptVersion: string;
    validationStatus: string;
  };
}

function refKey(ref: {
  recordType: string;
  recordId: string;
  recordPath: string;
}): string {
  return `${ref.recordType}\u0000${ref.recordId}\u0000${ref.recordPath}`;
}

export async function requestGroundedDepositionReview(params: {
  provider: StructuredAiProvider;
  findings: ComparisonFinding[];
  idempotencyKey: string;
}): Promise<DepositionAiReview> {
  const result: StructuredAiGenerateResult = await params.provider.generateStructured({
    systemPrompt:
      "{{SECURITY_PREAMBLE}}\n" +
      "Organize the supplied deterministic findings for attorney review. " +
      "Never invent a record, fact, explanation, or conclusion. Never decide " +
      "truthfulness or credibility. Describe differences as potential " +
      "inconsistencies and include plausible alternatives and rehabilitating " +
      "record references only when they are present in the input.",
    input: { findings: params.findings },
    schema: DEPOSITION_AI_OUTPUT_SCHEMA,
    promptVersion: DEPOSITION_AI_PROMPT_VERSION,
    timeoutMs: 45_000,
    idempotencyKey: params.idempotencyKey,
    temperature: 0.1,
  });
  if (result.validationStatus !== "valid") {
    throw new Error("deposition_ai_output_rejected");
  }
  const possibleExplanations = sanitizeTextList(
    result.data["possibleExplanations"],
    "possibleExplanations",
    20
  );
  const allowedExplanations = new Set(
    params.findings.flatMap((finding) => finding.possibleExplanations)
  );
  if (possibleExplanations.some((item) => !allowedExplanations.has(item))) {
    throw new Error("deposition_ai_ungrounded_explanation");
  }
  const rehabilitatingEvidence = sanitizeRecordRefs(
    result.data["rehabilitatingEvidence"],
    30
  );
  const allowedRefs = new Set(
    params.findings.flatMap((finding) => [
      ...finding.contradictoryEvidence,
      ...finding.rehabilitatingEvidence,
    ]).map(refKey)
  );
  if (rehabilitatingEvidence.some((ref) => !allowedRefs.has(refKey(ref)))) {
    throw new Error("deposition_ai_ungrounded_record");
  }
  return {
    overview: assertNeutralLanguage(result.data["overview"], "overview"),
    possibleExplanations,
    rehabilitatingEvidence,
    provenance: {
      provider: result.provider,
      model: result.model,
      promptVersion: result.promptVersion,
      validationStatus: result.validationStatus,
    },
  };
}
