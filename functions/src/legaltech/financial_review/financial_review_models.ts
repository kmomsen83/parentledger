/**
 * Types + pure validation helpers for Attorney Financial Review (Phase 5).
 *
 * Hard rules:
 * - Integer minor units and basis points only — never floating-point money math.
 * - Interest defaults to status `not_applied` (interestMinor = 0) unless an
 *   attorney-approved structured scenario is explicitly applied.
 * - Original expenses / receipts / payments are never mutated; reviews store
 *   references + deterministic snapshots only.
 * - No LLM may calculate money.
 */

import { HttpsError } from "firebase-functions/v2/https";

export const FINANCIAL_REVIEW_SCHEMA_VERSION = "attorney-financial-review-v1";
export const FINANCIAL_REVIEW_CALCULATION_VERSION = "financial-review-engine-v1";
export const INTEREST_SCENARIO_SCHEMA_VERSION = "attorney-interest-scenario-v1";
export const FINANCIAL_EXPORT_SCHEMA_VERSION = "attorney-financial-export-v1";
export const AFFIDAVIT_WORKSHEET_SCHEMA_VERSION =
  "attorney-financial-affidavit-worksheet-v1";

export type InterestMethod = "simple" | "compound";
export type CompoundingFrequency = "daily" | "monthly" | "annual";
export type DayCountConvention = "actual_365" | "actual_360" | "30_360";
export type InterestScenarioStatus = "not_applied" | "approved" | "disabled";
export type InterestApplicationStatus = "not_applied" | "applied";

export interface MoneySnapshot {
  amountMinor: number;
  currency: string;
}

export interface InterestScenarioRule {
  scenarioId: string;
  caseId: string;
  name: string;
  status: InterestScenarioStatus;
  method: InterestMethod;
  /** Annual rate in basis points (500 = 5.00%). */
  annualRateBps: number;
  compoundingFrequency: CompoundingFrequency;
  gracePeriodDays: number;
  dayCountConvention: DayCountConvention;
  notes: string;
  schemaVersion: string;
  calculationVersion: string;
  approvedAt: string | null;
  approvedBy: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ExpenseMoneySnapshot {
  expenseId: string;
  description: string;
  status: string;
  currency: string;
  principalMinor: number;
  creditsMinor: number;
  paymentsMinor: number;
  dueDateIso: string | null;
  expenseDateIso: string | null;
  /** Path reference only — never copies receipt blobs. */
  expensePath: string;
  paymentIds: string[];
}

export interface FinancialReviewLineItem {
  expenseId: string;
  expensePath: string;
  description: string;
  status: string;
  currency: string;
  principalMinor: number;
  creditsMinor: number;
  paymentsAllocatedMinor: number;
  netPrincipalMinor: number;
  dueDateIso: string | null;
  daysOutstanding: number;
  daysForInterest: number;
  interestMinor: number;
  balanceMinor: number;
  interestStatus: InterestApplicationStatus;
  paymentIds: string[];
}

export interface RoundingReconciliation {
  sourcePaymentsMinor: number;
  allocatedPaymentsMinor: number;
  residualMinor: number;
  note: string;
}

export interface FinancialReviewTotals {
  principalMinor: number;
  creditsMinor: number;
  paymentsMinor: number;
  interestMinor: number;
  balanceMinor: number;
  lineCount: number;
}

export interface FinancialReviewLedger {
  reviewId: string;
  caseId: string;
  asOfDate: string;
  currency: string;
  interestScenarioId: string | null;
  interestStatus: InterestApplicationStatus;
  interestMethod: InterestMethod | null;
  annualRateBps: number | null;
  calculationVersion: string;
  schemaVersion: string;
  lineItems: FinancialReviewLineItem[];
  totals: FinancialReviewTotals;
  roundingReconciliation: RoundingReconciliation;
  idempotencyKey: string;
  generatedAt?: string | null;
}

export interface AffidavitWorksheetArtifact {
  worksheetId: string;
  caseId: string;
  reviewId: string;
  schemaVersion: string;
  calculationVersion: string;
  /** Structured rows suitable for counsel PDF / spreadsheet export. */
  sections: AffidavitWorksheetSection[];
  totals: FinancialReviewTotals;
  disclaimer: string;
  /** Server does not fully render PDF bytes in Phase 5. */
  pdfRendered: false;
  exportFormat: "structured_json_manifest";
}

export interface AffidavitWorksheetSection {
  key: string;
  title: string;
  rows: AffidavitWorksheetRow[];
}

export interface AffidavitWorksheetRow {
  label: string;
  amountMinor: number;
  currency: string;
  note?: string;
  expenseId?: string;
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

export function assertIntMinor(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new HttpsError("invalid-argument", `${field} must be an integer minor-unit amount.`);
  }
  return value;
}

export function assertNonNegInt(value: unknown, field: string): number {
  const n = assertIntMinor(value, field);
  if (n < 0) {
    throw new HttpsError("invalid-argument", `${field} must be >= 0.`);
  }
  return n;
}

export function parseInterestMethod(raw: unknown): InterestMethod {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "simple" || s === "compound") return s;
  throw new HttpsError("invalid-argument", "method must be simple or compound.");
}

export function parseCompoundingFrequency(raw: unknown): CompoundingFrequency {
  const s = String(raw ?? "annual").trim().toLowerCase();
  if (s === "daily" || s === "monthly" || s === "annual") return s;
  throw new HttpsError(
    "invalid-argument",
    "compoundingFrequency must be daily, monthly, or annual."
  );
}

export function parseDayCountConvention(raw: unknown): DayCountConvention {
  const s = String(raw ?? "actual_365").trim().toLowerCase();
  if (s === "actual_365" || s === "actual_360" || s === "30_360") return s;
  throw new HttpsError(
    "invalid-argument",
    "dayCountConvention must be actual_365, actual_360, or 30_360."
  );
}

export function parseInterestScenarioStatus(raw: unknown): InterestScenarioStatus {
  const s = String(raw ?? "not_applied").trim().toLowerCase();
  if (s === "not_applied" || s === "approved" || s === "disabled") return s;
  throw new HttpsError(
    "invalid-argument",
    "status must be not_applied, approved, or disabled."
  );
}

/** Best-effort ISO date (YYYY-MM-DD) from Timestamp | string | Date. */
export function toDateOnlyIso(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toISOString().slice(0, 10);
  }
  if (
    typeof value === "object" &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    const d = (value as { toDate: () => Date }).toDate();
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  }
  return null;
}

export function parseAsOfDate(raw: unknown): string {
  if (raw == null || String(raw).trim() === "") {
    return new Date().toISOString().slice(0, 10);
  }
  const iso = toDateOnlyIso(raw);
  if (!iso) {
    throw new HttpsError("invalid-argument", "asOfDate must be YYYY-MM-DD.");
  }
  return iso;
}

/**
 * Dual-read money map from expense-like docs (schema-v1 Money or legacy).
 * Prefers nested `{ amountMinor, currency }`, then top-level amountMinor,
 * then legacy float `amount` converted with half-up to cents.
 */
export function moneyMinorFromUnknown(
  raw: unknown,
  legacyMajorFallback?: unknown
): { amountMinor: number; currency: string } | null {
  if (raw && typeof raw === "object") {
    const m = raw as Record<string, unknown>;
    if (typeof m["amountMinor"] === "number" && Number.isInteger(m["amountMinor"])) {
      const currency =
        String(m["currency"] ?? "USD").trim().toUpperCase() || "USD";
      return { amountMinor: m["amountMinor"] as number, currency };
    }
  }
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return { amountMinor: raw, currency: "USD" };
  }
  if (typeof legacyMajorFallback === "number" && Number.isFinite(legacyMajorFallback)) {
    const major = legacyMajorFallback;
    const negative = major < 0;
    const abs = Math.abs(major);
    const cents = Math.round(abs * 100);
    return { amountMinor: negative ? -cents : cents, currency: "USD" };
  }
  return null;
}

/** Extract principal / credits / paid from an expense document snapshot. */
export function snapshotExpenseMoney(
  expenseId: string,
  caseId: string,
  data: Record<string, unknown>,
  paymentSums: { amountMinor: number; paymentIds: string[] }
): ExpenseMoneySnapshot {
  const currency =
    moneyMinorFromUnknown(data["total"])?.currency ||
    moneyMinorFromUnknown(data["amountRequested"])?.currency ||
    String(data["currency"] ?? "USD").trim().toUpperCase() ||
    "USD";

  const requested =
    moneyMinorFromUnknown(data["amountRequested"]) ??
    moneyMinorFromUnknown(data["approvedAmount"]) ??
    moneyMinorFromUnknown(data["remainingBalance"]) ??
    moneyMinorFromUnknown(data["total"]) ??
    moneyMinorFromUnknown(data["amountMinor"], data["amount"]);

  const credits =
    moneyMinorFromUnknown(data["credits"]) ??
    moneyMinorFromUnknown(data["discounts"]) ??
    { amountMinor: 0, currency };

  const alreadyPaid = moneyMinorFromUnknown(data["amountAlreadyPaidByRequester"]);

  const paymentsMinor =
    paymentSums.amountMinor > 0
      ? paymentSums.amountMinor
      : alreadyPaid?.amountMinor ?? 0;

  const principalMinor = Math.max(0, requested?.amountMinor ?? 0);

  return {
    expenseId,
    description: clampString(
      data["description"] ?? data["title"] ?? data["merchant"] ?? "Expense",
      240
    ),
    status: String(data["status"] ?? "").trim().toLowerCase() || "unknown",
    currency,
    principalMinor,
    creditsMinor: Math.max(0, credits.amountMinor),
    paymentsMinor: Math.max(0, paymentsMinor),
    dueDateIso: toDateOnlyIso(data["dueDate"]),
    expenseDateIso: toDateOnlyIso(
      data["expenseDate"] ?? data["date"] ?? data["createdAt"]
    ),
    expensePath: `cases/${caseId}/expenses/${expenseId}`,
    paymentIds: paymentSums.paymentIds,
  };
}

export function dayCountBase(convention: DayCountConvention): number {
  return convention === "actual_360" || convention === "30_360" ? 360 : 365;
}

/** UTC calendar-day difference (asOf - start), floored at 0. */
export function calendarDaysBetween(startIso: string, asOfIso: string): number {
  const start = Date.parse(`${startIso}T00:00:00.000Z`);
  const asOf = Date.parse(`${asOfIso}T00:00:00.000Z`);
  if (Number.isNaN(start) || Number.isNaN(asOf)) return 0;
  const diff = Math.floor((asOf - start) / 86_400_000);
  return diff > 0 ? diff : 0;
}

/**
 * 30/360 day count (US NASD-ish): each month 30 days, year 360.
 * Used only when convention is `30_360`.
 */
export function days360(startIso: string, asOfIso: string): number {
  const s = new Date(`${startIso}T00:00:00.000Z`);
  const e = new Date(`${asOfIso}T00:00:00.000Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 0;
  let d1 = s.getUTCDate();
  let d2 = e.getUTCDate();
  const m1 = s.getUTCMonth() + 1;
  const m2 = e.getUTCMonth() + 1;
  const y1 = s.getUTCFullYear();
  const y2 = e.getUTCFullYear();
  if (d1 === 31) d1 = 30;
  if (d2 === 31 && d1 === 30) d2 = 30;
  const days = 360 * (y2 - y1) + 30 * (m2 - m1) + (d2 - d1);
  return days > 0 ? days : 0;
}

export function daysOutstanding(
  dueDateIso: string | null,
  asOfIso: string,
  convention: DayCountConvention
): number {
  if (!dueDateIso) return 0;
  if (convention === "30_360") return days360(dueDateIso, asOfIso);
  return calendarDaysBetween(dueDateIso, asOfIso);
}

export function daysForInterest(
  outstandingDays: number,
  gracePeriodDays: number
): number {
  const grace = Math.max(0, Math.trunc(gracePeriodDays));
  return Math.max(0, outstandingDays - grace);
}

export function buildIdempotencyKey(parts: {
  caseId: string;
  asOfDate: string;
  interestScenarioId: string | null;
  calculationVersion: string;
  expenseFingerprint: string;
}): string {
  return [
    parts.caseId,
    parts.asOfDate,
    parts.interestScenarioId ?? "none",
    parts.calculationVersion,
    parts.expenseFingerprint,
  ].join("|");
}

export const AFFIDAVIT_DISCLAIMER =
  "Proposed Financial Affidavit Worksheet — attorney work product. " +
  "Amounts are deterministic snapshots derived from case expense/payment " +
  "references. Original records are unchanged. Interest is included only when " +
  "an attorney-approved scenario is explicitly applied. This artifact is a " +
  "structured export manifest; PDF bytes are not fully rendered server-side " +
  "in Phase 5.";
