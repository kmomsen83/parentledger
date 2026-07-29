/**
 * Types + pure validation/scoring logic for Attorney Analytics (Phase 4).
 * Analytics never copy message/expense/calendar/document/custody payloads —
 * every capability aggregates references and counts from existing records.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const CASE_ANALYTICS_SCHEMA_VERSION = "attorney-case-analytics-v1";
export const CASE_READINESS_SCHEMA_VERSION = "attorney-case-readiness-v1";
export const EVIDENCE_CONFLICT_SCHEMA_VERSION = "attorney-evidence-conflict-v1";
export const MISSING_EVIDENCE_SCHEMA_VERSION = "attorney-missing-evidence-v1";
export const ANALYTICS_REPORT_SCHEMA_VERSION = "attorney-analytics-report-v1";
export const COLLABORATION_ANALYTICS_SCHEMA_VERSION =
  "attorney-collaboration-analytics-v1";
export const TIMELINE_ANALYTICS_SCHEMA_VERSION = "attorney-timeline-analytics-v1";
export const EVIDENCE_GRAPH_SCHEMA_VERSION = "attorney-evidence-graph-v1";
export const AI_EXHIBIT_ORG_SCHEMA_VERSION = "attorney-ai-exhibit-org-v1";
export const AI_CHRONOLOGY_SCHEMA_VERSION = "attorney-ai-chronology-v1";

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

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Best-effort ISO string for Firestore Timestamp | string | null values. */
export function toIsoOrNull(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (
    typeof value === "object" &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Case readiness score
// ---------------------------------------------------------------------------

export interface ReadinessComponent {
  key: string;
  label: string;
  /** Relative weight; components are normalized so weights need not sum to 1. */
  weight: number;
  /** 0..100 */
  score: number;
  detail: string;
}

/** Deterministic weighted average, clamped to 0..100. Never throws. */
export function computeReadinessScore(components: ReadinessComponent[]): number {
  if (components.length === 0) return 0;
  const totalWeight = components.reduce((sum, c) => sum + Math.max(0, c.weight), 0);
  if (totalWeight <= 0) return 0;
  const weighted = components.reduce(
    (sum, c) => sum + clampInt(c.score, 0, 100) * Math.max(0, c.weight),
    0
  );
  return clampInt(weighted / totalWeight, 0, 100);
}

export function readinessLevel(score: number): "low" | "developing" | "strong" {
  if (score >= 75) return "strong";
  if (score >= 45) return "developing";
  return "low";
}

// ---------------------------------------------------------------------------
// Missing evidence checklist
// ---------------------------------------------------------------------------

export type MissingEvidenceSeverity = "info" | "advisory" | "important";

export interface MissingEvidenceFinding {
  checkId: string;
  label: string;
  present: boolean;
  severity: MissingEvidenceSeverity;
  detail: string;
}

export function summarizeMissingEvidence(
  findings: MissingEvidenceFinding[]
): { gapCount: number; importantGapCount: number } {
  const gaps = findings.filter((f) => !f.present);
  return {
    gapCount: gaps.length,
    importantGapCount: gaps.filter((f) => f.severity === "important").length,
  };
}

// ---------------------------------------------------------------------------
// Evidence conflicts (contradiction pairs + heuristic gaps)
// ---------------------------------------------------------------------------

export type EvidenceConflictKind =
  | "counsel_flagged_contradiction"
  | "heuristic_missing_receipt";

export type EvidenceConflictSeverity = "low" | "medium" | "high";

export interface EvidenceConflictFinding {
  kind: EvidenceConflictKind;
  recordType: string;
  recordId: string;
  relatedRecordId?: string | null;
  note: string;
  severity: EvidenceConflictSeverity;
}

/** Expense is "paid-like" for unpaid-count purposes. */
export function isExpensePaidLike(status: unknown, paidFlag: unknown): boolean {
  const s = String(status ?? "").trim().toLowerCase();
  return paidFlag === true || s === "paid" || s === "partially_paid";
}

/** Whether an expense should have a receipt on file given its status. */
export function expenseRequiresReceipt(status: unknown): boolean {
  const s = String(status ?? "").trim().toLowerCase();
  return s === "approved" || s === "paid" || s === "partially_paid" || s === "pending";
}

export function hasReceiptOnFile(data: Record<string, unknown>): boolean {
  const url = String(data["receiptUrl"] ?? "").trim();
  return url.startsWith("https://") || url.startsWith("http://");
}

// ---------------------------------------------------------------------------
// Timeline analytics buckets
// ---------------------------------------------------------------------------

/** Deterministic UTC month bucket key, e.g. "2026-07". */
export function monthKeyFromIso(iso: string | null): string {
  if (!iso) return "unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
