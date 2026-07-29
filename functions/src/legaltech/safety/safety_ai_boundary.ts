/**
 * Provider-ready structured AI classification boundary (Phase 10).
 *
 * The deterministic trigger engine is authoritative. A model, when one is
 * configured, may only *corroborate or dampen* a category the deterministic
 * engine already raised — it can never introduce a new category, raise
 * severity on its own, or produce legal conclusions.
 *
 * Guarantees enforced here:
 *  - No provider configured → `invoked: false`, deterministic result stands.
 *  - Provider error, timeout, or schema rejection → deterministic result stands.
 *  - Model output is intersected with deterministic categories before use.
 *  - Any output field resembling a legal threshold or filing recommendation is
 *    discarded; `legalThresholdDetermination` stays `not_performed`.
 */

import type { SimpleObjectSchema } from "../json_schema_validate";
import type { StructuredAiProvider } from "../structured_ai_provider";
import { getPromptEntry } from "../prompt_registry";
import {
  clampConfidence,
  LEGAL_THRESHOLD_DETERMINATION,
  SafetyAlertCategory,
  SAFETY_ALERT_CATEGORIES,
  isSafetyAlertCategory,
} from "./safety_models";

export const SAFETY_CLASSIFIER_PROMPT_ID = "critical_safety_classifier";
export const SAFETY_CLASSIFIER_TIMEOUT_MS = 20_000;

/** Structured contract the provider must satisfy for its output to be used. */
export const SAFETY_CLASSIFIER_SCHEMA: SimpleObjectSchema = {
  type: "object",
  required: ["categories", "confidence"],
  properties: {
    categories: "array",
    confidence: "number",
    corroborated: "boolean",
    reviewPriority: "string",
  },
  enums: {
    reviewPriority: ["routine", "prompt", "immediate"] as const,
  },
};

export const SAFETY_CLASSIFIER_SYSTEM_PROMPT = [
  "You classify whether co-parenting communication text contains language that a",
  "human safety reviewer should look at. You are a triage aid only.",
  "",
  "Rules you must follow:",
  "- Only choose from the provided candidate categories. Never invent a category.",
  "- Never state that a legal standard, threshold, or burden of proof is met.",
  "- Never recommend a filing, motion, emergency petition, or any legal action.",
  "- Never identify or describe a minor.",
  "- Never quote the source text back.",
  "- If the text is ambiguous, lower the confidence rather than guessing.",
  "",
  "Return JSON only: {categories: string[], confidence: number 0-1,",
  "corroborated: boolean, reviewPriority: 'routine'|'prompt'|'immediate'}.",
].join("\n");

export type AiClassificationSkipReason =
  | "provider_not_configured"
  | "policy_disabled"
  | "no_deterministic_signal"
  | "provider_error"
  | "schema_rejected"
  | "no_overlap_with_deterministic";

export interface SafetyAiClassification {
  invoked: boolean;
  skipReason: AiClassificationSkipReason | null;
  provider: string | null;
  model: string | null;
  promptVersion: string | null;
  validationStatus: "valid" | "rejected" | "not_run";
  /** Always a subset of the deterministic categories. */
  corroboratedCategories: SafetyAlertCategory[];
  confidence: number | null;
  legalThresholdDetermination: typeof LEGAL_THRESHOLD_DETERMINATION;
}

function skipped(reason: AiClassificationSkipReason): SafetyAiClassification {
  return {
    invoked: false,
    skipReason: reason,
    provider: null,
    model: null,
    promptVersion: null,
    validationStatus: "not_run",
    corroboratedCategories: [],
    confidence: null,
    legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
  };
}

/**
 * Intersects raw model categories with the deterministic candidates. Anything
 * the engine did not already raise is dropped.
 */
export function intersectWithDeterministic(
  rawCategories: unknown,
  deterministic: readonly SafetyAlertCategory[]
): SafetyAlertCategory[] {
  if (!Array.isArray(rawCategories)) return [];
  const allowed = new Set<string>(deterministic);
  const out: SafetyAlertCategory[] = [];
  for (const raw of rawCategories) {
    const s = String(raw ?? "").trim().toLowerCase();
    if (!isSafetyAlertCategory(s)) continue;
    if (!allowed.has(s)) continue;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * Blends deterministic and model confidence. The deterministic value carries
 * most of the weight and corroboration can move the result by at most 0.15, so
 * a model can nudge triage order but never manufacture an alert.
 */
export function blendConfidence(
  deterministicConfidence: number,
  aiConfidence: number | null,
  corroborated: boolean
): number {
  const base = clampConfidence(deterministicConfidence);
  if (aiConfidence == null) return base;
  const ai = clampConfidence(aiConfidence);
  const direction = corroborated ? 1 : -1;
  const adjustment = Math.min(0.15, Math.abs(ai - base) * 0.3) * direction;
  return clampConfidence(base + adjustment);
}

/**
 * Runs the structured classifier when a provider is supplied and policy allows
 * it. Never throws: any failure degrades to the deterministic-only path.
 */
export async function classifySafetySignals(params: {
  provider: StructuredAiProvider | null;
  policyAllowsAi: boolean;
  text: string;
  deterministicCategories: readonly SafetyAlertCategory[];
  idempotencyKey: string;
}): Promise<SafetyAiClassification> {
  if (params.deterministicCategories.length === 0) {
    return skipped("no_deterministic_signal");
  }
  if (!params.policyAllowsAi) return skipped("policy_disabled");
  if (!params.provider) return skipped("provider_not_configured");

  const promptEntry = getPromptEntry(SAFETY_CLASSIFIER_PROMPT_ID);
  const promptVersion = promptEntry?.promptVersion ?? "critical-safety-v1";

  try {
    const result = await params.provider.generateStructured({
      systemPrompt: SAFETY_CLASSIFIER_SYSTEM_PROMPT,
      input: {
        text: params.text,
        candidateCategories: [...params.deterministicCategories],
        allCategories: [...SAFETY_ALERT_CATEGORIES],
      },
      schema: SAFETY_CLASSIFIER_SCHEMA,
      promptVersion,
      timeoutMs: SAFETY_CLASSIFIER_TIMEOUT_MS,
      idempotencyKey: params.idempotencyKey,
      applySecurityPreamble: true,
      temperature: 0,
    });

    if (result.validationStatus !== "valid") {
      return {
        ...skipped("schema_rejected"),
        provider: result.provider,
        model: result.model,
        promptVersion,
        validationStatus: "rejected",
      };
    }

    const corroboratedCategories = intersectWithDeterministic(
      (result.data as Record<string, unknown>)["categories"],
      params.deterministicCategories
    );
    if (corroboratedCategories.length === 0) {
      return {
        ...skipped("no_overlap_with_deterministic"),
        provider: result.provider,
        model: result.model,
        promptVersion,
        validationStatus: "valid",
      };
    }

    return {
      invoked: true,
      skipReason: null,
      provider: result.provider,
      model: result.model,
      promptVersion,
      validationStatus: "valid",
      corroboratedCategories,
      confidence: clampConfidence(
        (result.data as Record<string, unknown>)["confidence"]
      ),
      legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
    };
  } catch {
    // Classification is advisory; detection must never depend on it.
    return skipped("provider_error");
  }
}
