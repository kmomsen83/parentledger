/**
 * Phase 8 — Jurisdictional Rules Center + Recorded Parenting Activity Timeline.
 * Pure types, constants, and lightweight validators. No Firestore I/O.
 *
 * Hard rules:
 * - LLM must not independently select controlling law.
 * - Parenting reports cover ParentLedger-recorded activity only.
 * - Do not determine primary caregiver / status quo.
 * - Store references + derived manifests; never duplicate source evidence.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const LEGAL_CONTENT_SCHEMA_VERSION = "legal-content-v1";
export const APPLICABILITY_SCHEMA_VERSION = "jurisdictional-applicability-v1";
export const DEADLINE_CALCULATION_VERSION = "deadline-calc-v1";
export const PARENTING_ACTIVITY_REPORT_SCHEMA_VERSION =
  "recorded-parenting-activity-v1";
export const DATA_COMPLETENESS_CALCULATION_VERSION =
  "parenting-data-completeness-v1";

/** Mandatory disclosure on every recorded parenting activity report. */
export const PARENTING_ACTIVITY_DISCLOSURE =
  "Percentages reflect only attributed activities recorded in ParentLedger during the selected period. Activities outside ParentLedger are not included.";

export type LegalAuthorityType =
  | "statute"
  | "statewide_court_rule"
  | "local_court_rule"
  | "standing_order"
  | "administrative_order"
  | "custody_order_rule"
  | "settlement_agreement"
  | "mediator_agreement"
  | "parenting_coordinator_directive"
  | "attorney_matter_rule";

export const LEGAL_AUTHORITY_TYPES: readonly LegalAuthorityType[] = [
  "statute",
  "statewide_court_rule",
  "local_court_rule",
  "standing_order",
  "administrative_order",
  "custody_order_rule",
  "settlement_agreement",
  "mediator_agreement",
  "parenting_coordinator_directive",
  "attorney_matter_rule",
] as const;

export type LegalContentReviewStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "rejected"
  | "superseded";

export const LEGAL_CONTENT_REVIEW_STATUSES: readonly LegalContentReviewStatus[] =
  ["draft", "pending_review", "approved", "rejected", "superseded"] as const;

export type RuleConflictSeverity = "possible_inconsistency" | "blocking";

export type DeadlineCountingMode = "calendar" | "business";

export type ActivityEvidenceLevel =
  | "system_verified"
  | "user_confirmed"
  | "attorney_confirmed"
  | "AI_suggested"
  | "disputed"
  | "unattributed";

export const ACTIVITY_EVIDENCE_LEVELS: readonly ActivityEvidenceLevel[] = [
  "system_verified",
  "user_confirmed",
  "attorney_confirmed",
  "AI_suggested",
  "disputed",
  "unattributed",
] as const;

/** Levels that count as attributed for percentage analytics. */
export const ATTRIBUTED_EVIDENCE_LEVELS: readonly ActivityEvidenceLevel[] = [
  "system_verified",
  "user_confirmed",
  "attorney_confirmed",
] as const;

export interface LegalContentRule {
  legalRuleId: string;
  jurisdiction: string;
  authorityType: LegalAuthorityType;
  citation: string;
  officialSource: string;
  title: string;
  /** Structured condition tags (topic keys), not free-form advice. */
  conditions: string[];
  exceptions: string[];
  topicKeys: string[];
  effectiveFrom: string | null;
  effectiveTo: string | null;
  reviewStatus: LegalContentReviewStatus;
  reviewerUid: string | null;
  lastCheckedAt: string | null;
  supersedesIds: string[];
  supersededByIds: string[];
  contentVersion: number;
  schemaVersion: string;
  /** Optional pointer to case-scoped source (order/matter rule), never a payload copy. */
  sourceRef: LegalRecordRef | null;
}

export interface LegalRecordRef {
  recordType: string;
  recordId: string;
  recordPath: string;
}

export interface RuleConflict {
  conflictId: string;
  topicKey: string;
  ruleIds: string[];
  severity: RuleConflictSeverity;
  /** Always framed as possible inconsistency — never a legal "violation". */
  label: string;
  requiresAttorneyConfirmation: boolean;
}

export interface ApplicabilityResult {
  schemaVersion: string;
  calculationVersion: string;
  asOfDate: string;
  jurisdiction: string;
  candidateRuleIds: string[];
  caseSpecificRuleIds: string[];
  applicableRuleIds: string[];
  conflicts: RuleConflict[];
  pendingConfirmationRuleIds: string[];
  attorneyConfirmedRuleIds: string[];
  controllingLawSelectedByLlm: false;
  notes: string[];
}

export interface DeadlineComputationInput {
  triggerDate: string;
  days: number;
  countingMode: DeadlineCountingMode;
  /** ISO date strings (YYYY-MM-DD) treated as non-business days. */
  holidays?: string[];
  /** If true, the trigger date itself does not count as day 1. */
  excludeTriggerDay?: boolean;
}

export interface DeadlineComputationResult {
  calculationVersion: string;
  triggerDate: string;
  days: number;
  countingMode: DeadlineCountingMode;
  deadlineDate: string;
  businessDaysSkipped: number;
  appliedRuleIds: string[];
}

export interface ParentingActivityEntry {
  activityId: string;
  activityType: string;
  occurredAt: string | null;
  evidenceLevel: ActivityEvidenceLevel;
  /** True when AI_suggested and not yet confirmed by user/attorney. */
  confirmationRequired: boolean;
  confirmed: boolean;
  sourceRef: LegalRecordRef;
  attributedPartyId: string | null;
}

export interface ParentingActivityReportSummary {
  schemaVersion: string;
  calculationVersion: string;
  analysisPeriodStart: string;
  analysisPeriodEnd: string;
  includedSources: string[];
  excludedSources: string[];
  totalRecordedActivities: number;
  attributedActivities: number;
  unattributedActivities: number;
  disputedActivities: number;
  aiSuggestedActivities: number;
  awaitingConfirmationCount: number;
  dataCompletenessScore: number;
  knownLimitations: string[];
  disclosure: string;
  /** Explicitly never computed. */
  primaryCaregiverDetermined: false;
  statusQuoDetermined: false;
  activitiesOutsideParentLedgerIncluded: false;
}

export function assertNonEmpty(value: unknown, field: string): string {
  const s = String(value ?? "").trim();
  if (!s) {
    throw new HttpsError("invalid-argument", `${field} is required.`);
  }
  return s;
}

export function clampString(value: unknown, max: number): string {
  const s = String(value ?? "").trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback = min
): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeAuthorityType(value: unknown): LegalAuthorityType {
  const s = String(value ?? "")
    .trim()
    .toLowerCase();
  return (LEGAL_AUTHORITY_TYPES as readonly string[]).includes(s)
    ? (s as LegalAuthorityType)
    : "attorney_matter_rule";
}

export function normalizeReviewStatus(value: unknown): LegalContentReviewStatus {
  const s = String(value ?? "draft")
    .trim()
    .toLowerCase();
  return (LEGAL_CONTENT_REVIEW_STATUSES as readonly string[]).includes(s)
    ? (s as LegalContentReviewStatus)
    : "draft";
}

export function normalizeEvidenceLevel(value: unknown): ActivityEvidenceLevel {
  const raw = String(value ?? "unattributed").trim();
  if (raw === "AI_suggested" || raw === "ai_suggested") return "AI_suggested";
  const s = raw.toLowerCase();
  const mapped: Record<string, ActivityEvidenceLevel> = {
    system_verified: "system_verified",
    user_confirmed: "user_confirmed",
    attorney_confirmed: "attorney_confirmed",
    disputed: "disputed",
    unattributed: "unattributed",
  };
  return mapped[s] ?? "unattributed";
}

export function normalizeCountingMode(value: unknown): DeadlineCountingMode {
  const s = String(value ?? "calendar")
    .trim()
    .toLowerCase();
  return s === "business" ? "business" : "calendar";
}

export function sanitizeStringList(
  value: unknown,
  maxItems: number,
  maxLen: number
): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (out.length >= maxItems) break;
    const s = clampString(raw, maxLen);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function sanitizeRecordRef(value: unknown): LegalRecordRef | null {
  if (value == null || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  const recordType = clampString(r["recordType"], 40);
  const recordId = clampString(r["recordId"], 200);
  if (!recordType || !recordId) return null;
  return {
    recordType,
    recordId,
    recordPath: clampString(r["recordPath"], 512),
  };
}

export function isIsoDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function toDateOnlyIso(value: string | Date): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  const s = String(value ?? "").trim();
  if (!s) return null;
  if (isIsoDateOnly(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}
