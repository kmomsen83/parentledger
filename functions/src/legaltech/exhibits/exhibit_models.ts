/**
 * Types + validation for the Attorney Evidence Workspace (Phase 3).
 * Exhibits are references; redactions are overlays. No source evidence is copied.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const EXHIBIT_SET_SCHEMA_VERSION = "exhibit-set-v1";
export const EXHIBIT_ITEM_SCHEMA_VERSION = "exhibit-item-v1";
export const REDACTION_SCHEMA_VERSION = "redaction-v1";

export type ExhibitSetStatus = "draft" | "final" | "exported";
export type ExhibitLabelScheme = "letters" | "numbers";
export type ExhibitRecordType = "message" | "document" | "timeline" | "expense";
export type RedactionMode = "textSpans" | "fullRecord" | "region";

export const EXHIBIT_RECORD_TYPES: readonly ExhibitRecordType[] = [
  "message",
  "document",
  "timeline",
  "expense",
];

export const REDACTION_REASONS: readonly string[] = [
  "privilege",
  "minor_pii",
  "third_party",
  "financial_account",
  "medical",
  "other",
];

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

export function normalizeStatus(value: unknown): ExhibitSetStatus {
  const s = String(value ?? "draft").trim().toLowerCase();
  if (s === "final") return "final";
  if (s === "exported") return "exported";
  return "draft";
}

export function normalizeLabelScheme(value: unknown): ExhibitLabelScheme {
  const s = String(value ?? "letters").trim().toLowerCase();
  return s === "numbers" ? "numbers" : "letters";
}

export function assertRecordType(value: unknown): ExhibitRecordType {
  const s = String(value ?? "").trim().toLowerCase();
  if (!EXHIBIT_RECORD_TYPES.includes(s as ExhibitRecordType)) {
    throw new HttpsError(
      "invalid-argument",
      `recordType must be one of: ${EXHIBIT_RECORD_TYPES.join(", ")}`
    );
  }
  return s as ExhibitRecordType;
}

export function normalizeRedactionMode(value: unknown): RedactionMode {
  const s = String(value ?? "").trim();
  if (s === "fullRecord") return "fullRecord";
  if (s === "region") return "region";
  return "textSpans";
}

/**
 * Deterministic exhibit label for a given zero-based index and scheme.
 * letters: A, B, ..., Z, AA, AB, ...   numbers: 1, 2, 3, ...
 */
export function exhibitLabelForIndex(
  index: number,
  scheme: ExhibitLabelScheme
): string {
  if (scheme === "numbers") {
    return `Exhibit ${index + 1}`;
  }
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `Exhibit ${out}`;
}

export interface RedactionSpan {
  start: number;
  end: number;
}

export function sanitizeSpans(value: unknown): RedactionSpan[] {
  if (!Array.isArray(value)) return [];
  const out: RedactionSpan[] = [];
  for (const raw of value) {
    if (raw == null || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const start = Number(r["start"]);
    const end = Number(r["end"]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start < 0 || end <= start) continue;
    out.push({ start: Math.floor(start), end: Math.floor(end) });
  }
  return out;
}
