/**
 * Types + validation for the private Attorney Decision Log / Strategy
 * Workspace (Phase 4). Append-friendly: the summary doc tracks mutable
 * metadata while individual entries are never edited or deleted — only
 * appended — so counsel keeps a durable record of how a matter decision
 * evolved. Never copies message/expense/calendar/document/custody payloads;
 * entries may reference existing records by type + id + path only.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const DECISION_LOG_SCHEMA_VERSION = "attorney-decision-log-v1";
export const DECISION_LOG_ENTRY_SCHEMA_VERSION = "attorney-decision-log-entry-v1";
export const STRATEGY_NOTE_SCHEMA_VERSION = "attorney-strategy-note-v1";

export type DecisionLogCategory =
  | "custody"
  | "financial"
  | "communication"
  | "compliance"
  | "other";

export const DECISION_LOG_CATEGORIES: readonly DecisionLogCategory[] = [
  "custody",
  "financial",
  "communication",
  "compliance",
  "other",
];

export type DecisionLogStatus = "open" | "monitoring" | "resolved";

export const DECISION_LOG_STATUSES: readonly DecisionLogStatus[] = [
  "open",
  "monitoring",
  "resolved",
];

export type DecisionLogEntryType = "initial" | "update" | "resolution";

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

export function normalizeDecisionCategory(value: unknown): DecisionLogCategory {
  const s = String(value ?? "other").trim().toLowerCase();
  return (DECISION_LOG_CATEGORIES as readonly string[]).includes(s)
    ? (s as DecisionLogCategory)
    : "other";
}

export function normalizeDecisionStatus(value: unknown): DecisionLogStatus {
  const s = String(value ?? "open").trim().toLowerCase();
  return (DECISION_LOG_STATUSES as readonly string[]).includes(s)
    ? (s as DecisionLogStatus)
    : "open";
}

export interface DecisionRecordRef {
  recordType: string;
  recordId: string;
  recordPath: string;
}

const MAX_RECORD_REFS = 20;

export function sanitizeRecordRefs(value: unknown): DecisionRecordRef[] {
  if (!Array.isArray(value)) return [];
  const out: DecisionRecordRef[] = [];
  for (const raw of value) {
    if (out.length >= MAX_RECORD_REFS) break;
    if (raw == null || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const recordType = clampString(r["recordType"], 40);
    const recordId = clampString(r["recordId"], 200);
    if (!recordType || !recordId) continue;
    out.push({
      recordType,
      recordId,
      recordPath: clampString(r["recordPath"], 512),
    });
  }
  return out;
}

const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 40;

export function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (out.length >= MAX_TAGS) break;
    const s = clampString(raw, MAX_TAG_LENGTH);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}
