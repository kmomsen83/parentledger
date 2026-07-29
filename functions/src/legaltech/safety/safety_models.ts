/**
 * Critical Safety Alerts — types + pure policy logic (Phase 10).
 *
 * Hard product boundaries encoded here:
 *  - Detection NEVER blocks or alters message delivery. Every helper in this
 *    file is pure and side-effect free; the pipeline treats failures as
 *    "no alert" rather than propagating errors to the writer.
 *  - The system NEVER determines a legal threshold and NEVER recommends an
 *    ex parte filing or any other legal remedy. `legalThresholdDetermination`
 *    is a frozen constant (`not_performed`) written onto every alert.
 *  - Alerts store REFERENCES to existing records. No message body, attachment
 *    payload, child name, or other minor information is copied into an alert
 *    document or into an external notification preview.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const SAFETY_ALERT_SCHEMA_VERSION = "critical-safety-alert-v1";
export const SAFETY_POLICY_SCHEMA_VERSION = "critical-safety-policy-v1";
export const SAFETY_NOTIFICATION_SCHEMA_VERSION = "critical-safety-notification-v1";
export const SAFETY_ENGINE_VERSION = "safety-trigger-engine-v1";

/**
 * The product never performs a legal-threshold determination. This value is
 * written verbatim onto every alert and is asserted by the selftest.
 */
export const LEGAL_THRESHOLD_DETERMINATION = "not_performed" as const;

/** Purpose-limitation tag recorded on every read/write of safety data. */
export const SAFETY_PURPOSE = "critical_safety_review" as const;

// ---------------------------------------------------------------------------
// Categories (exactly the master-spec set — do not extend without a spec change)
// ---------------------------------------------------------------------------

export type SafetyAlertCategory =
  | "possible_abduction_or_concealment"
  | "possible_physical_threat"
  | "possible_child_safety_danger"
  | "possible_weapon_reference"
  | "possible_protection_order_contact"
  | "police_involvement"
  | "possible_intoxicated_exchange"
  | "possible_medical_emergency"
  | "possible_self_harm"
  | "possible_stalking"
  | "possible_abandonment"
  | "possible_imminent_relocation"
  | "emergency_exchange_failure"
  | "other_urgent_safety_concern";

export const SAFETY_ALERT_CATEGORIES: readonly SafetyAlertCategory[] = [
  "possible_abduction_or_concealment",
  "possible_physical_threat",
  "possible_child_safety_danger",
  "possible_weapon_reference",
  "possible_protection_order_contact",
  "police_involvement",
  "possible_intoxicated_exchange",
  "possible_medical_emergency",
  "possible_self_harm",
  "possible_stalking",
  "possible_abandonment",
  "possible_imminent_relocation",
  "emergency_exchange_failure",
  "other_urgent_safety_concern",
] as const;

export function isSafetyAlertCategory(value: unknown): value is SafetyAlertCategory {
  return (SAFETY_ALERT_CATEGORIES as readonly string[]).includes(
    String(value ?? "").trim()
  );
}

export function normalizeSafetyCategory(value: unknown): SafetyAlertCategory {
  const s = String(value ?? "").trim().toLowerCase();
  return isSafetyAlertCategory(s) ? s : "other_urgent_safety_concern";
}

// ---------------------------------------------------------------------------
// Severity / confidence
// ---------------------------------------------------------------------------

export type SafetySeverity = "informational" | "elevated" | "high" | "critical";

export const SAFETY_SEVERITIES: readonly SafetySeverity[] = [
  "informational",
  "elevated",
  "high",
  "critical",
] as const;

const SEVERITY_RANK: Record<SafetySeverity, number> = {
  informational: 0,
  elevated: 1,
  high: 2,
  critical: 3,
};

export function severityRank(severity: SafetySeverity): number {
  return SEVERITY_RANK[severity];
}

export function normalizeSeverity(value: unknown): SafetySeverity {
  const s = String(value ?? "").trim().toLowerCase();
  return (SAFETY_SEVERITIES as readonly string[]).includes(s)
    ? (s as SafetySeverity)
    : "informational";
}

/** Baseline severity per category before signal-strength adjustment. */
export const CATEGORY_BASE_SEVERITY: Record<SafetyAlertCategory, SafetySeverity> = {
  possible_abduction_or_concealment: "critical",
  possible_physical_threat: "critical",
  possible_child_safety_danger: "critical",
  possible_self_harm: "critical",
  possible_medical_emergency: "critical",
  possible_weapon_reference: "high",
  possible_protection_order_contact: "high",
  police_involvement: "high",
  possible_intoxicated_exchange: "high",
  emergency_exchange_failure: "high",
  possible_stalking: "elevated",
  possible_abandonment: "elevated",
  possible_imminent_relocation: "elevated",
  other_urgent_safety_concern: "informational",
};

export type ConfidenceBand = "low" | "medium" | "high";

export const CONFIDENCE_BAND_THRESHOLDS = { medium: 0.5, high: 0.75 } as const;

export function confidenceBand(confidence: number): ConfidenceBand {
  const c = clampConfidence(confidence);
  if (c >= CONFIDENCE_BAND_THRESHOLDS.high) return "high";
  if (c >= CONFIDENCE_BAND_THRESHOLDS.medium) return "medium";
  return "low";
}

export function clampConfidence(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, Math.round(n * 100) / 100));
}

/**
 * Minimum deterministic confidence required to raise an alert at all.
 * Below this the signal is discarded — counsel queues stay usable.
 */
export const MIN_ALERT_CONFIDENCE = 0.3;

function shiftSeverity(severity: SafetySeverity, steps: number): SafetySeverity {
  const rank = Math.max(0, Math.min(3, SEVERITY_RANK[severity] + steps));
  return SAFETY_SEVERITIES[rank];
}

/**
 * Deterministic severity policy: category baseline, escalated by corroborating
 * signals and de-escalated when confidence is low. Never returns a value above
 * the category baseline for a low-confidence match.
 */
export function resolveSeverity(params: {
  category: SafetyAlertCategory;
  confidence: number;
  matchedSignalCount: number;
}): SafetySeverity {
  const base = CATEGORY_BASE_SEVERITY[params.category];
  const band = confidenceBand(params.confidence);
  if (band === "low") return shiftSeverity(base, -1);
  if (band === "high" && params.matchedSignalCount >= 3) {
    return shiftSeverity(base, 1);
  }
  return base;
}

/** Critical + high land in the urgent counsel review queue. */
export function isUrgentSeverity(severity: SafetySeverity): boolean {
  return severity === "critical" || severity === "high";
}

/**
 * Lower rank sorts first in the urgent queue. Severity dominates; confidence
 * breaks ties so a high-confidence high beats a borderline critical only when
 * severities match.
 */
export function priorityRank(severity: SafetySeverity, confidence: number): number {
  const severityComponent = (3 - SEVERITY_RANK[severity]) * 1000;
  const confidenceComponent = Math.round((1 - clampConfidence(confidence)) * 100);
  return severityComponent + confidenceComponent;
}

// ---------------------------------------------------------------------------
// Review workflow
// ---------------------------------------------------------------------------

export type SafetyAlertStatus = "needs_review" | "in_review" | "closed";

export const SAFETY_ALERT_STATUSES: readonly SafetyAlertStatus[] = [
  "needs_review",
  "in_review",
  "closed",
] as const;

/**
 * Attorney-recorded outcomes. Deliberately describes what counsel DID — never
 * a legal conclusion, threshold finding, or filing recommendation.
 */
export type SafetyDisposition =
  | "acknowledged"
  | "monitoring"
  | "client_contacted"
  | "escalated_internally"
  | "no_further_action"
  | "not_a_safety_concern"
  | "duplicate";

export const SAFETY_DISPOSITIONS: readonly SafetyDisposition[] = [
  "acknowledged",
  "monitoring",
  "client_contacted",
  "escalated_internally",
  "no_further_action",
  "not_a_safety_concern",
  "duplicate",
] as const;

const CLOSING_DISPOSITIONS: readonly SafetyDisposition[] = [
  "no_further_action",
  "not_a_safety_concern",
  "duplicate",
] as const;

export function normalizeDisposition(value: unknown): SafetyDisposition {
  const s = String(value ?? "").trim().toLowerCase();
  if (!(SAFETY_DISPOSITIONS as readonly string[]).includes(s)) {
    throw new HttpsError("invalid-argument", "Unsupported safety disposition.");
  }
  return s as SafetyDisposition;
}

export function statusForDisposition(disposition: SafetyDisposition): SafetyAlertStatus {
  return (CLOSING_DISPOSITIONS as readonly string[]).includes(disposition)
    ? "closed"
    : "in_review";
}

// ---------------------------------------------------------------------------
// Record references (never payload copies)
// ---------------------------------------------------------------------------

export type SafetyContextPosition = "before" | "source" | "after";

export interface SafetyRecordRef {
  recordType: string;
  recordId: string;
  recordPath: string;
  occurredAt: string | null;
  position: SafetyContextPosition;
}

export const MAX_CONTEXT_REFS = 10;

export function clampString(value: unknown, max: number): string {
  const s = String(value ?? "").trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function assertNonEmpty(value: unknown, field: string): string {
  const s = String(value ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

/**
 * Strips any payload-bearing keys a caller may have attached. Only type/id/
 * path/time/position survive, so evidence is always read live from source.
 */
export function sanitizeRecordRef(
  raw: unknown,
  fallbackPosition: SafetyContextPosition = "after"
): SafetyRecordRef | null {
  if (raw == null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const recordType = clampString(r["recordType"], 40);
  const recordId = clampString(r["recordId"], 200);
  if (!recordType || !recordId) return null;
  const positionRaw = String(r["position"] ?? fallbackPosition).trim();
  const position: SafetyContextPosition =
    positionRaw === "before" || positionRaw === "source" || positionRaw === "after"
      ? positionRaw
      : fallbackPosition;
  const occurredAt = clampString(r["occurredAt"], 40);
  return {
    recordType,
    recordId,
    recordPath: clampString(r["recordPath"], 512),
    occurredAt: occurredAt || null,
    position,
  };
}

export function sanitizeContextRefs(value: unknown): SafetyRecordRef[] {
  if (!Array.isArray(value)) return [];
  const out: SafetyRecordRef[] = [];
  for (const raw of value) {
    if (out.length >= MAX_CONTEXT_REFS) break;
    const ref = sanitizeRecordRef(raw);
    if (ref) out.push(ref);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Duplicate suppression
// ---------------------------------------------------------------------------

/** Repeat signals inside this window collapse into the existing alert. */
export const DEDUPE_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * Stable, non-cryptographic fingerprint over the identity of a signal:
 * case + category + the sorted set of rules that fired. Two evaluations of the
 * same underlying concern therefore collide even across different messages,
 * which is what keeps a heated thread from producing dozens of alerts.
 */
export function dedupeFingerprint(params: {
  caseId: string;
  category: SafetyAlertCategory;
  triggerRuleIds: readonly string[];
}): string {
  const rules = [...new Set(params.triggerRuleIds.map((r) => r.trim()).filter(Boolean))]
    .sort()
    .join(",");
  const basis = `${params.caseId}|${params.category}|${rules}`;
  let hash = 5381;
  for (let i = 0; i < basis.length; i += 1) {
    hash = ((hash << 5) + hash + basis.charCodeAt(i)) >>> 0;
  }
  return `sf_${hash.toString(36)}_${basis.length.toString(36)}`;
}

export function isWithinDedupeWindow(
  lastDetectedAtMs: number,
  nowMs: number,
  windowMs: number = DEDUPE_WINDOW_MS
): boolean {
  if (!Number.isFinite(lastDetectedAtMs) || lastDetectedAtMs <= 0) return false;
  const delta = nowMs - lastDetectedAtMs;
  return delta >= 0 && delta <= windowMs;
}

// ---------------------------------------------------------------------------
// External notification payload (minimal data)
// ---------------------------------------------------------------------------

export type ExternalAlertMode = "disabled" | "severity_only" | "category_and_severity";

export const EXTERNAL_ALERT_MODES: readonly ExternalAlertMode[] = [
  "disabled",
  "severity_only",
  "category_and_severity",
] as const;

export function normalizeExternalAlertMode(value: unknown): ExternalAlertMode {
  const s = String(value ?? "disabled").trim().toLowerCase();
  return (EXTERNAL_ALERT_MODES as readonly string[]).includes(s)
    ? (s as ExternalAlertMode)
    : "disabled";
}

export interface ExternalNotificationPayload {
  alertId: string;
  matterReference: string;
  severity: SafetySeverity;
  /** Omitted entirely under `severity_only`. */
  category?: SafetyAlertCategory;
  detectedAt: string;
  /** Deep link path only — the portal re-authorizes before showing anything. */
  reviewPath: string;
  preview: string;
  previewRedacted: true;
  legalThresholdDetermination: typeof LEGAL_THRESHOLD_DETERMINATION;
}

/**
 * Short opaque matter handle. External channels never receive a raw caseId,
 * party name, child name, or any message content.
 */
export function matterReference(caseId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < caseId.length; i += 1) {
    hash ^= caseId.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `matter-${hash.toString(36)}`;
}

/**
 * Builds the entire outbound payload. The preview is generated from a fixed
 * template — it can never contain message text, attachments, participant
 * names, or minor information because none of those are inputs.
 */
export function buildExternalNotificationPayload(params: {
  alertId: string;
  caseId: string;
  severity: SafetySeverity;
  category: SafetyAlertCategory;
  detectedAt: string;
  mode: ExternalAlertMode;
}): ExternalNotificationPayload | null {
  if (params.mode === "disabled") return null;
  const includeCategory = params.mode === "category_and_severity";
  const payload: ExternalNotificationPayload = {
    alertId: clampString(params.alertId, 200),
    matterReference: matterReference(params.caseId),
    severity: params.severity,
    detectedAt: params.detectedAt,
    reviewPath: `/attorney/safety-alerts/${clampString(params.alertId, 200)}`,
    preview: includeCategory
      ? `A ${params.severity} safety signal was flagged for review in the counsel portal.`
      : "A safety signal was flagged for review in the counsel portal.",
    previewRedacted: true,
    legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
  };
  if (includeCategory) payload.category = params.category;
  return payload;
}

/** Keys that must never appear on an outbound payload. */
export const FORBIDDEN_EXTERNAL_KEYS: readonly string[] = [
  "caseId",
  "childId",
  "childName",
  "childIds",
  "messageId",
  "messageText",
  "text",
  "body",
  "excerpt",
  "matchedTerms",
  "senderId",
  "senderName",
  "participantIds",
  "attachmentUrl",
  "recordPath",
  "contextRefs",
] as const;

/** Defense in depth: verifies a payload before it is queued for dispatch. */
export function assertExternalPayloadSafe(payload: Record<string, unknown>): void {
  for (const key of Object.keys(payload)) {
    if (FORBIDDEN_EXTERNAL_KEYS.includes(key)) {
      throw new HttpsError(
        "failed-precondition",
        "External safety notification payload failed minimization checks."
      );
    }
  }
  if (payload["previewRedacted"] !== true) {
    throw new HttpsError(
      "failed-precondition",
      "External safety notification payload failed minimization checks."
    );
  }
}

// ---------------------------------------------------------------------------
// Signal summary (counsel-facing, content-free)
// ---------------------------------------------------------------------------

const CATEGORY_LABELS: Record<SafetyAlertCategory, string> = {
  possible_abduction_or_concealment: "possible abduction or concealment",
  possible_physical_threat: "a possible physical threat",
  possible_child_safety_danger: "a possible child safety danger",
  possible_weapon_reference: "a possible weapon reference",
  possible_protection_order_contact: "possible protection-order contact",
  police_involvement: "police involvement",
  possible_intoxicated_exchange: "a possible intoxicated exchange",
  possible_medical_emergency: "a possible medical emergency",
  possible_self_harm: "possible self-harm",
  possible_stalking: "possible stalking",
  possible_abandonment: "possible abandonment",
  possible_imminent_relocation: "a possible imminent relocation",
  emergency_exchange_failure: "an emergency exchange failure",
  other_urgent_safety_concern: "another urgent safety concern",
};

export function categoryLabel(category: SafetyAlertCategory): string {
  return CATEGORY_LABELS[category];
}

/**
 * Template-generated description for the counsel queue. Uses only the rule
 * count and category, so no message content leaks into the alert document.
 */
export function buildSignalSummary(params: {
  category: SafetyAlertCategory;
  matchedSignalCount: number;
  aiCorroborated: boolean;
}): string {
  const signals = Math.max(1, Math.round(params.matchedSignalCount));
  const plural = signals === 1 ? "indicator" : "indicators";
  const ai = params.aiCorroborated
    ? " Structured classification corroborated the deterministic signal."
    : "";
  return (
    `Deterministic review matched ${signals} ${plural} associated with ` +
    `${CATEGORY_LABELS[params.category]}. Open the referenced records to review the original evidence.${ai}`
  );
}
