/**
 * Phase 6 deposition-preparation domain models and boundary validation.
 *
 * The workspace compares records; it does not decide truthfulness or
 * credibility. Source evidence is retained only as a reference.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const DEPOSITION_PROJECT_SCHEMA_VERSION = "attorney-deposition-project-v1";
export const DEPOSITION_ANALYSIS_SCHEMA_VERSION = "attorney-deposition-analysis-v1";
export const DEPOSITION_QUESTION_SCHEMA_VERSION = "attorney-deposition-question-v1";
export const DEPOSITION_WORKSHEET_SCHEMA_VERSION = "attorney-deposition-worksheet-v1";
export const DEPOSITION_ACTIVITY_SCHEMA_VERSION = "attorney-deposition-activity-v1";
export const DEPOSITION_COMPARISON_VERSION = "deposition-deterministic-v1";

export type ComparisonKind = "date" | "timestamp" | "amount" | "record_existence";
export const COMPARISON_KINDS: readonly ComparisonKind[] = [
  "date",
  "timestamp",
  "amount",
  "record_existence",
];

export type ComparisonRelation = "consistent" | "potential_inconsistency" | "insufficient_data";

export type QuestionPurpose =
  | "foundation"
  | "authentication"
  | "prior_statement"
  | "clarification"
  | "discrepancy"
  | "follow_up"
  | "rehabilitation";

export const QUESTION_PURPOSES: readonly QuestionPurpose[] = [
  "foundation",
  "authentication",
  "prior_statement",
  "clarification",
  "discrepancy",
  "follow_up",
  "rehabilitation",
];

export type ProjectStatus = "draft" | "in_review" | "ready" | "archived";
export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  "draft",
  "in_review",
  "ready",
  "archived",
];

export interface DepositionRecordRef {
  recordType: string;
  recordId: string;
  recordPath: string;
  fieldKey?: string;
}

export interface ComparisonInput {
  comparisonId?: string;
  kind: ComparisonKind;
  left: DepositionRecordRef;
  right: DepositionRecordRef;
  leftValue: unknown;
  rightValue: unknown;
  tolerance?: number;
  possibleExplanations?: string[];
  rehabilitatingEvidence?: DepositionRecordRef[];
}

export interface ComparisonFinding {
  comparisonId: string;
  kind: ComparisonKind;
  relation: ComparisonRelation;
  neutralSummary: string;
  difference?: number | null;
  differenceUnit?: "days" | "milliseconds" | "currency_units" | null;
  contradictoryEvidence: DepositionRecordRef[];
  rehabilitatingEvidence: DepositionRecordRef[];
  possibleExplanations: string[];
  requiresAttorneyReview: true;
  calculationVersion: string;
}

export function requireString(value: unknown, field: string, max = 500): string {
  const text = String(value ?? "").trim();
  if (!text) throw new HttpsError("invalid-argument", `${field} is required.`);
  return text.slice(0, max);
}

export function optionalString(value: unknown, max = 2_000): string {
  return String(value ?? "").trim().slice(0, max);
}

/**
 * Product-authored analysis and questions must use neutral language. This
 * intentionally catches labels, not every occurrence of "lie" inside another
 * word (for example, "client").
 */
export function assertNeutralLanguage(value: unknown, field: string): string {
  const text = requireString(value, field, 8_000);
  if (/\b(?:lie|lies|lied|liar|lying)\b/i.test(text) ||
      /\b(?:not credible|lacks credibility|untruthful|dishonest)\b/i.test(text)) {
    throw new HttpsError(
      "invalid-argument",
      `${field} must describe the record neutrally without deciding truthfulness or credibility.`
    );
  }
  return text;
}

export function normalizeQuestionPurpose(value: unknown): QuestionPurpose {
  const purpose = String(value ?? "").trim().toLowerCase();
  if (!(QUESTION_PURPOSES as readonly string[]).includes(purpose)) {
    throw new HttpsError("invalid-argument", "Unsupported question purpose.");
  }
  return purpose as QuestionPurpose;
}

export function normalizeProjectStatus(value: unknown): ProjectStatus {
  const status = String(value ?? "draft").trim().toLowerCase();
  if (!(PROJECT_STATUSES as readonly string[]).includes(status)) {
    throw new HttpsError("invalid-argument", "Unsupported project status.");
  }
  return status as ProjectStatus;
}

export function normalizeComparisonKind(value: unknown): ComparisonKind {
  const kind = String(value ?? "").trim().toLowerCase();
  if (!(COMPARISON_KINDS as readonly string[]).includes(kind)) {
    throw new HttpsError("invalid-argument", "Unsupported comparison kind.");
  }
  return kind as ComparisonKind;
}

export function sanitizeRecordRef(value: unknown, field = "recordRef"): DepositionRecordRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpsError("invalid-argument", `${field} must be an object.`);
  }
  const raw = value as Record<string, unknown>;
  return {
    recordType: requireString(raw["recordType"], `${field}.recordType`, 60),
    recordId: requireString(raw["recordId"], `${field}.recordId`, 240),
    recordPath: requireString(raw["recordPath"], `${field}.recordPath`, 700),
    ...(optionalString(raw["fieldKey"], 120)
      ? { fieldKey: optionalString(raw["fieldKey"], 120) }
      : {}),
  };
}

export function sanitizeRecordRefs(value: unknown, max = 30): DepositionRecordRef[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw new HttpsError("invalid-argument", "recordRefs must be an array.");
  }
  if (value.length > max) {
    throw new HttpsError("invalid-argument", `No more than ${max} record references are allowed.`);
  }
  return value.map((item, index) => sanitizeRecordRef(item, `recordRefs[${index}]`));
}

export function sanitizeTextList(value: unknown, field: string, max = 12): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    throw new HttpsError("invalid-argument", `${field} must be an array.`);
  }
  if (value.length > max) {
    throw new HttpsError("invalid-argument", `${field} has too many entries.`);
  }
  const out: string[] = [];
  for (const item of value) {
    const text = assertNeutralLanguage(item, field).slice(0, 500);
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

export function sanitizeComparisonInputs(value: unknown): ComparisonInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new HttpsError("invalid-argument", "comparisons must be a non-empty array.");
  }
  if (value.length > 100) {
    throw new HttpsError("invalid-argument", "No more than 100 comparisons are allowed.");
  }
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new HttpsError("invalid-argument", `comparisons[${index}] must be an object.`);
    }
    const raw = item as Record<string, unknown>;
    const toleranceRaw = raw["tolerance"];
    let tolerance: number | undefined;
    if (toleranceRaw != null) {
      tolerance = Number(toleranceRaw);
      if (!Number.isFinite(tolerance) || tolerance < 0) {
        throw new HttpsError("invalid-argument", `comparisons[${index}].tolerance is invalid.`);
      }
    }
    return {
      comparisonId: optionalString(raw["comparisonId"], 160) || `comparison-${index + 1}`,
      kind: normalizeComparisonKind(raw["kind"]),
      left: sanitizeRecordRef(raw["left"], `comparisons[${index}].left`),
      right: sanitizeRecordRef(raw["right"], `comparisons[${index}].right`),
      leftValue: raw["leftValue"],
      rightValue: raw["rightValue"],
      ...(tolerance == null ? {} : { tolerance }),
      possibleExplanations: sanitizeTextList(
        raw["possibleExplanations"],
        `comparisons[${index}].possibleExplanations`
      ),
      rehabilitatingEvidence: sanitizeRecordRefs(raw["rehabilitatingEvidence"], 20),
    };
  });
}

export function parseExpectedVersion(value: unknown): number {
  const version = Number(value);
  if (!Number.isInteger(version) || version < 1) {
    throw new HttpsError("invalid-argument", "expectedVersion must be a positive integer.");
  }
  return version;
}
