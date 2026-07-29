/**
 * Attorney Financial Review service (Phase 5).
 *
 * Loads EXISTING expense/payment records, builds deterministic snapshots, and
 * persists attorney work product under the requesting counsel's path only.
 * Never mutates cases/{caseId}/expenses or payments.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { createHash } from "crypto";

import { writeLegaltechAuditEvent } from "../audit_event";
import {
  buildAffidavitWorksheet,
  buildFinancialReviewLedger,
} from "./financial_review_engine";
import {
  AFFIDAVIT_WORKSHEET_SCHEMA_VERSION,
  assertNonEmpty,
  assertNonNegInt,
  clampString,
  FINANCIAL_EXPORT_SCHEMA_VERSION,
  FINANCIAL_REVIEW_CALCULATION_VERSION,
  FINANCIAL_REVIEW_SCHEMA_VERSION,
  INTEREST_SCENARIO_SCHEMA_VERSION,
  InterestScenarioRule,
  parseAsOfDate,
  parseCompoundingFrequency,
  parseDayCountConvention,
  parseInterestMethod,
  parseInterestScenarioStatus,
  snapshotExpenseMoney,
  toDateOnlyIso,
} from "./financial_review_models";

const LIMITS = {
  expenses: 400,
  paymentsPerExpense: 50,
  scenarios: 50,
  reviews: 50,
} as const;

function db() {
  return getFirestore();
}

function caseRef(caseId: string) {
  return db().collection("cases").doc(caseId);
}

function scenariosCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyInterestScenarios");
}

function reviewsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyFinancialReviews");
}

function exportsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyFinancialExports");
}

function organizationIdFromUser(user: Record<string, unknown> | null | undefined): string | null {
  if (!user) return null;
  const id = String(user["organizationId"] ?? "").trim();
  return id || null;
}

function hashKey(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 40);
}

function scenarioFromDoc(
  id: string,
  data: Record<string, unknown>
): InterestScenarioRule {
  return {
    scenarioId: id,
    caseId: String(data["caseId"] ?? ""),
    name: String(data["name"] ?? ""),
    status: parseInterestScenarioStatus(data["status"] ?? "not_applied"),
    method: parseInterestMethod(data["method"] ?? "simple"),
    annualRateBps: Number(data["annualRateBps"] ?? 0),
    compoundingFrequency: parseCompoundingFrequency(
      data["compoundingFrequency"] ?? "annual"
    ),
    gracePeriodDays: Number(data["gracePeriodDays"] ?? 0),
    dayCountConvention: parseDayCountConvention(
      data["dayCountConvention"] ?? "actual_365"
    ),
    notes: String(data["notes"] ?? ""),
    schemaVersion: String(
      data["schemaVersion"] ?? INTEREST_SCENARIO_SCHEMA_VERSION
    ),
    calculationVersion: String(
      data["calculationVersion"] ?? FINANCIAL_REVIEW_CALCULATION_VERSION
    ),
    approvedAt:
      typeof data["approvedAt"] === "string" ? data["approvedAt"] : null,
    approvedBy:
      typeof data["approvedBy"] === "string" ? data["approvedBy"] : null,
    createdAt: toDateOnlyIso(data["createdAt"]),
    updatedAt: toDateOnlyIso(data["updatedAt"]),
  };
}

async function loadExpenseSnapshots(caseId: string) {
  const snap = await caseRef(caseId)
    .collection("expenses")
    .limit(LIMITS.expenses)
    .get();

  const out = [];
  for (const doc of snap.docs) {
    const data = doc.data() as Record<string, unknown>;
    let paymentsMinor = 0;
    const paymentIds: string[] = [];
    try {
      const paySnap = await doc.ref
        .collection("payments")
        .limit(LIMITS.paymentsPerExpense)
        .get();
      for (const p of paySnap.docs) {
        const pd = p.data() as Record<string, unknown>;
        const status = String(pd["status"] ?? "").toLowerCase();
        // Count confirmed / succeeded payments only.
        if (
          status &&
          status !== "succeeded" &&
          status !== "paid" &&
          status !== "completed" &&
          status !== "webhook_confirmed"
        ) {
          continue;
        }
        const amount = pd["amount"];
        let minor = 0;
        if (amount && typeof amount === "object") {
          const m = (amount as Record<string, unknown>)["amountMinor"];
          if (typeof m === "number" && Number.isInteger(m)) minor = m;
        } else if (
          typeof pd["amountMinor"] === "number" &&
          Number.isInteger(pd["amountMinor"])
        ) {
          minor = pd["amountMinor"] as number;
        }
        if (minor > 0) {
          paymentsMinor += minor;
          paymentIds.push(p.id);
        }
      }
    } catch {
      // Payments subcollection may be absent / denied — fall back to expense fields.
    }

    out.push(
      snapshotExpenseMoney(doc.id, caseId, data, {
        amountMinor: paymentsMinor,
        paymentIds,
      })
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Interest scenarios
// ---------------------------------------------------------------------------

export async function configureInterestScenario(params: {
  attorneyUid: string;
  caseId: string;
  scenarioId?: string | null;
  name: unknown;
  status: unknown;
  method: unknown;
  annualRateBps: unknown;
  compoundingFrequency?: unknown;
  gracePeriodDays?: unknown;
  dayCountConvention?: unknown;
  notes?: unknown;
  organizationId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const name = clampString(params.name, 120);
  if (!name) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError("invalid-argument", "name is required.");
  }
  const status = parseInterestScenarioStatus(params.status ?? "not_applied");
  const method = parseInterestMethod(params.method ?? "simple");
  const annualRateBps = assertNonNegInt(params.annualRateBps ?? 0, "annualRateBps");
  if (annualRateBps > 100_000) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError(
      "invalid-argument",
      "annualRateBps exceeds allowed maximum."
    );
  }
  const compoundingFrequency = parseCompoundingFrequency(
    params.compoundingFrequency ?? "annual"
  );
  const gracePeriodDays = assertNonNegInt(
    params.gracePeriodDays ?? 0,
    "gracePeriodDays"
  );
  const dayCountConvention = parseDayCountConvention(
    params.dayCountConvention ?? "actual_365"
  );
  const notes = clampString(params.notes, 2000);

  const col = scenariosCol(params.attorneyUid);
  const ref = params.scenarioId
    ? col.doc(String(params.scenarioId).trim())
    : col.doc();

  const nowIso = new Date().toISOString();
  const approvedAt = status === "approved" ? nowIso : null;
  const approvedBy = status === "approved" ? params.attorneyUid : null;

  const payload: Record<string, unknown> = {
    scenarioId: ref.id,
    caseId,
    name,
    status,
    method,
    annualRateBps,
    compoundingFrequency,
    gracePeriodDays,
    dayCountConvention,
    notes,
    schemaVersion: INTEREST_SCENARIO_SCHEMA_VERSION,
    calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
    approvedAt,
    approvedBy,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const existing = await ref.get();
  if (!existing.exists) {
    payload["createdAt"] = FieldValue.serverTimestamp();
    payload["createdBy"] = params.attorneyUid;
  } else {
    const priorCase = String(existing.data()?.["caseId"] ?? "");
    if (priorCase && priorCase !== caseId) {
      const { HttpsError } = await import("firebase-functions/v2/https");
      throw new HttpsError(
        "invalid-argument",
        "scenarioId belongs to a different matter."
      );
    }
  }

  await ref.set(payload, { merge: true });

  await writeLegaltechAuditEvent({
    eventType: "attorney_interest_scenario_configured",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.attorneyUid,
    organizationId: params.organizationId ?? null,
    subjectType: "attorney_interest_scenario",
    subjectId: ref.id,
    calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
    metadata: { status, method, annualRateBps },
  });

  return {
    scenarioId: ref.id,
    caseId,
    name,
    status,
    method,
    annualRateBps,
    compoundingFrequency,
    gracePeriodDays,
    dayCountConvention,
    notes,
    approvedAt,
    approvedBy,
    schemaVersion: INTEREST_SCENARIO_SCHEMA_VERSION,
  };
}

export async function listInterestScenarios(params: {
  attorneyUid: string;
  caseId: string;
}): Promise<{ scenarios: InterestScenarioRule[] }> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const snap = await scenariosCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .limit(LIMITS.scenarios)
    .get();

  const scenarios = snap.docs.map((d) =>
    scenarioFromDoc(d.id, d.data() as Record<string, unknown>)
  );
  scenarios.sort((a, b) => a.name.localeCompare(b.name));
  return { scenarios };
}

export async function getInterestScenario(params: {
  attorneyUid: string;
  scenarioId: string;
}): Promise<InterestScenarioRule | null> {
  const id = assertNonEmpty(params.scenarioId, "scenarioId");
  const snap = await scenariosCol(params.attorneyUid).doc(id).get();
  if (!snap.exists) return null;
  return scenarioFromDoc(id, snap.data() as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// Financial review generation
// ---------------------------------------------------------------------------

export async function generateFinancialReview(params: {
  attorneyUid: string;
  caseId: string;
  asOfDate?: unknown;
  interestScenarioId?: unknown;
  idempotencyKey?: unknown;
  organizationId?: string | null;
  user?: Record<string, unknown> | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const asOfDate = parseAsOfDate(params.asOfDate);
  const scenarioIdRaw = params.interestScenarioId
    ? String(params.interestScenarioId).trim()
    : "";

  let scenario: InterestScenarioRule | null = null;
  if (scenarioIdRaw) {
    scenario = await getInterestScenario({
      attorneyUid: params.attorneyUid,
      scenarioId: scenarioIdRaw,
    });
    if (!scenario || scenario.caseId !== caseId) {
      const { HttpsError } = await import("firebase-functions/v2/https");
      throw new HttpsError("not-found", "Interest scenario not found for this matter.");
    }
  }

  const expenses = await loadExpenseSnapshots(caseId);
  const draft = buildFinancialReviewLedger({
    caseId,
    asOfDate,
    expenses,
    interestScenario: scenario,
  });

  const clientKey = params.idempotencyKey
    ? clampString(params.idempotencyKey, 128)
    : "";
  const idempotencyKey = clientKey || draft.idempotencyKey;
  const idemHash = hashKey(`${params.attorneyUid}|${idempotencyKey}`);

  // Idempotent return of prior review with same key.
  const prior = await reviewsCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .where("idempotencyHash", "==", idemHash)
    .limit(1)
    .get();
  if (!prior.empty) {
    const doc = prior.docs[0];
    return {
      ...(doc.data() as Record<string, unknown>),
      reviewId: doc.id,
      idempotentReplay: true,
    };
  }

  const ref = reviewsCol(params.attorneyUid).doc();
  const ledger = { ...draft, reviewId: ref.id, idempotencyKey };

  const payload: Record<string, unknown> = {
    ...ledger,
    idempotencyHash: idemHash,
    attorneyUid: params.attorneyUid,
    organizationId:
      params.organizationId ?? organizationIdFromUser(params.user) ?? null,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: FINANCIAL_REVIEW_SCHEMA_VERSION,
    calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
  };

  await ref.set(payload);

  await writeLegaltechAuditEvent({
    eventType: "attorney_financial_review_generated",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.attorneyUid,
    organizationId: payload["organizationId"] as string | null,
    subjectType: "attorney_financial_review",
    subjectId: ref.id,
    calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
    metadata: {
      interestStatus: ledger.interestStatus,
      lineCount: ledger.totals.lineCount,
      balanceMinor: ledger.totals.balanceMinor,
      idempotentReplay: false,
    },
  });

  return {
    ...ledger,
    generatedAt: new Date().toISOString(),
    idempotentReplay: false,
  };
}

export async function getFinancialReview(params: {
  attorneyUid: string;
  reviewId: string;
}): Promise<Record<string, unknown>> {
  const reviewId = assertNonEmpty(params.reviewId, "reviewId");
  const snap = await reviewsCol(params.attorneyUid).doc(reviewId).get();
  if (!snap.exists) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError("not-found", "Financial review not found.");
  }
  return { ...(snap.data() as Record<string, unknown>), reviewId: snap.id };
}

export async function listFinancialReviews(params: {
  attorneyUid: string;
  caseId: string;
  limit?: unknown;
}): Promise<{ reviews: Record<string, unknown>[] }> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const limit =
    typeof params.limit === "number" && params.limit > 0
      ? Math.min(Math.floor(params.limit), LIMITS.reviews)
      : 20;
  // Filter by caseId only (no composite index required); sort in memory.
  const snap = await reviewsCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .limit(LIMITS.reviews)
    .get();

  const reviews: Record<string, unknown>[] = snap.docs.map((d) => ({
    ...(d.data() as Record<string, unknown>),
    reviewId: d.id,
  }));
  reviews.sort((a, b) => {
    const ta = toMillis(a["createdAt"]) || toMillis(a["generatedAt"]);
    const tb = toMillis(b["createdAt"]) || toMillis(b["generatedAt"]);
    return tb - ta;
  });
  return { reviews: reviews.slice(0, limit) };
}

function toMillis(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === "string") {
    const t = Date.parse(value);
    return Number.isNaN(t) ? 0 : t;
  }
  if (
    typeof value === "object" &&
    typeof (value as { toMillis?: () => number }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Exports (structured manifests — PDF not fully rendered server-side)
// ---------------------------------------------------------------------------

export async function exportFinancialReviewReport(params: {
  attorneyUid: string;
  caseId: string;
  reviewId: string;
  idempotencyKey?: unknown;
  organizationId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const reviewId = assertNonEmpty(params.reviewId, "reviewId");
  const review = await getFinancialReview({
    attorneyUid: params.attorneyUid,
    reviewId,
  });
  if (String(review["caseId"] ?? "") !== caseId) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError("invalid-argument", "reviewId does not match caseId.");
  }

  const clientKey = params.idempotencyKey
    ? clampString(params.idempotencyKey, 128)
    : `report|${reviewId}|${FINANCIAL_EXPORT_SCHEMA_VERSION}`;
  const idemHash = hashKey(`${params.attorneyUid}|export|${clientKey}`);

  const prior = await exportsCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .where("idempotencyHash", "==", idemHash)
    .limit(1)
    .get();
  if (!prior.empty) {
    const doc = prior.docs[0];
    return {
      ...(doc.data() as Record<string, unknown>),
      exportId: doc.id,
      idempotentReplay: true,
    };
  }

  const ref = exportsCol(params.attorneyUid).doc();
  const artifact = {
    exportId: ref.id,
    exportType: "financial_review_report",
    caseId,
    reviewId,
    schemaVersion: FINANCIAL_EXPORT_SCHEMA_VERSION,
    calculationVersion: String(
      review["calculationVersion"] ?? FINANCIAL_REVIEW_CALCULATION_VERSION
    ),
    generatedAt: new Date().toISOString(),
    pdfRendered: false as const,
    exportFormat: "structured_json_manifest" as const,
    limitation:
      "Phase 5 exports a structured report manifest suitable for counsel PDF " +
      "or spreadsheet rendering. Full server-side PDF bytes are not produced.",
    ledgerSummary: {
      asOfDate: review["asOfDate"] ?? null,
      interestStatus: review["interestStatus"] ?? "not_applied",
      totals: review["totals"] ?? null,
      roundingReconciliation: review["roundingReconciliation"] ?? null,
      lineCount: Array.isArray(review["lineItems"])
        ? (review["lineItems"] as unknown[]).length
        : 0,
    },
    lineItems: review["lineItems"] ?? [],
    idempotencyKey: clientKey,
    idempotencyHash: idemHash,
    attorneyUid: params.attorneyUid,
    organizationId: params.organizationId ?? null,
    createdAt: FieldValue.serverTimestamp(),
  };

  await ref.set(artifact);

  await writeLegaltechAuditEvent({
    eventType: "attorney_financial_review_exported",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.attorneyUid,
    organizationId: params.organizationId ?? null,
    subjectType: "attorney_financial_export",
    subjectId: ref.id,
    calculationVersion: artifact.calculationVersion,
    metadata: { exportType: "financial_review_report", reviewId },
  });

  return { ...artifact, createdAt: artifact.generatedAt, idempotentReplay: false };
}

export async function exportFinancialAffidavitWorksheet(params: {
  attorneyUid: string;
  caseId: string;
  reviewId: string;
  idempotencyKey?: unknown;
  organizationId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const reviewId = assertNonEmpty(params.reviewId, "reviewId");
  const review = await getFinancialReview({
    attorneyUid: params.attorneyUid,
    reviewId,
  });
  if (String(review["caseId"] ?? "") !== caseId) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError("invalid-argument", "reviewId does not match caseId.");
  }

  const clientKey = params.idempotencyKey
    ? clampString(params.idempotencyKey, 128)
    : `affidavit|${reviewId}|${AFFIDAVIT_WORKSHEET_SCHEMA_VERSION}`;
  const idemHash = hashKey(`${params.attorneyUid}|export|${clientKey}`);

  const prior = await exportsCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .where("idempotencyHash", "==", idemHash)
    .limit(1)
    .get();
  if (!prior.empty) {
    const doc = prior.docs[0];
    return {
      ...(doc.data() as Record<string, unknown>),
      exportId: doc.id,
      idempotentReplay: true,
    };
  }

  const ref = exportsCol(params.attorneyUid).doc();
  const worksheet = buildAffidavitWorksheet({
    worksheetId: ref.id,
    ledger: {
      reviewId,
      caseId,
      asOfDate: String(review["asOfDate"] ?? parseAsOfDate(null)),
      currency: String(review["currency"] ?? "USD"),
      interestScenarioId:
        typeof review["interestScenarioId"] === "string"
          ? (review["interestScenarioId"] as string)
          : null,
      interestStatus:
        review["interestStatus"] === "applied" ? "applied" : "not_applied",
      interestMethod:
        review["interestMethod"] === "compound" ||
        review["interestMethod"] === "simple"
          ? review["interestMethod"]
          : null,
      annualRateBps:
        typeof review["annualRateBps"] === "number"
          ? (review["annualRateBps"] as number)
          : null,
      calculationVersion: String(
        review["calculationVersion"] ?? FINANCIAL_REVIEW_CALCULATION_VERSION
      ),
      schemaVersion: String(
        review["schemaVersion"] ?? FINANCIAL_REVIEW_SCHEMA_VERSION
      ),
      lineItems: Array.isArray(review["lineItems"])
        ? (review["lineItems"] as never[])
        : [],
      totals: (review["totals"] as never) ?? {
        principalMinor: 0,
        creditsMinor: 0,
        paymentsMinor: 0,
        interestMinor: 0,
        balanceMinor: 0,
        lineCount: 0,
      },
      roundingReconciliation: (review["roundingReconciliation"] as never) ?? {
        sourcePaymentsMinor: 0,
        allocatedPaymentsMinor: 0,
        residualMinor: 0,
        note: "",
      },
      idempotencyKey: String(review["idempotencyKey"] ?? ""),
    },
  });

  const artifact = {
    exportId: ref.id,
    exportType: "financial_affidavit_worksheet",
    ...worksheet,
    caseId,
    reviewId,
    idempotencyKey: clientKey,
    idempotencyHash: idemHash,
    attorneyUid: params.attorneyUid,
    organizationId: params.organizationId ?? null,
    createdAt: FieldValue.serverTimestamp(),
    limitation:
      "Proposed Financial Affidavit Worksheet is a structured JSON manifest. " +
      "Counsel PDF rendering is client/export-pipeline responsibility; " +
      "server does not emit full PDF bytes in Phase 5.",
  };

  await ref.set(artifact);

  await writeLegaltechAuditEvent({
    eventType: "attorney_financial_affidavit_exported",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.attorneyUid,
    organizationId: params.organizationId ?? null,
    subjectType: "attorney_financial_export",
    subjectId: ref.id,
    calculationVersion: worksheet.calculationVersion,
    metadata: { exportType: "financial_affidavit_worksheet", reviewId },
  });

  return {
    ...artifact,
    createdAt: new Date().toISOString(),
    idempotentReplay: false,
  };
}
