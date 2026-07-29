/**
 * Attorney Financial Review callables (Phase 5), flag-gated (default OFF).
 *
 * Every callable: auth → App Check → feature flag(s) → attorney matter access
 * + granular permission → schema validation → deterministic calculation /
 * persistence → audit write → safe errors.
 *
 * Master gate: `financialReviewEnabled`
 * Interest config also requires: `interestScenariosEnabled`
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  configureInterestScenario as svcConfigureInterest,
  exportFinancialAffidavitWorksheet as svcExportAffidavit,
  exportFinancialReviewReport as svcExportReport,
  generateFinancialReview as svcGenerateReview,
  getFinancialReview as svcGetReview,
  listFinancialReviews as svcListReviews,
  listInterestScenarios as svcListScenarios,
} from "./financial_review_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

function organizationIdFromUser(user: Record<string, unknown>): string | null {
  const id = String(user["organizationId"] ?? "").trim();
  return id || null;
}

async function gateReview(params: {
  request: { auth?: { uid: string }; app?: unknown; data?: unknown };
  permission: Parameters<typeof requireAttorneyMatterAccess>[0]["permission"];
}): Promise<{ uid: string; user: Record<string, unknown>; caseId: string }> {
  await verifyAppCheck(params.request);
  await assertLegaltechFlagEnabled("financialReviewEnabled");
  const data = (params.request.data ?? {}) as Record<string, unknown>;
  const caseId = str(data["caseId"], "caseId");
  const { uid, user } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
    permission: params.permission,
  });
  return { uid, user, caseId };
}

async function gateInterest(params: {
  request: { auth?: { uid: string }; app?: unknown; data?: unknown };
}): Promise<{ uid: string; user: Record<string, unknown>; caseId: string }> {
  await verifyAppCheck(params.request);
  await assertLegaltechFlagEnabled("financialReviewEnabled");
  await assertLegaltechFlagEnabled("interestScenariosEnabled");
  const data = (params.request.data ?? {}) as Record<string, unknown>;
  const caseId = str(data["caseId"], "caseId");
  const { uid, user } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
    permission: "configureInterestScenarios",
  });
  return { uid, user, caseId };
}

// --- Interest scenarios -----------------------------------------------------

export const configureAttorneyInterestScenario = onCall(OPTS, async (request) => {
  const { uid, user, caseId } = await gateInterest({ request });
  const data = (request.data ?? {}) as Record<string, unknown>;
  return svcConfigureInterest({
    attorneyUid: uid,
    caseId,
    scenarioId: data["scenarioId"] ? String(data["scenarioId"]).trim() : null,
    name: data["name"],
    status: data["status"],
    method: data["method"],
    annualRateBps: data["annualRateBps"],
    compoundingFrequency: data["compoundingFrequency"],
    gracePeriodDays: data["gracePeriodDays"],
    dayCountConvention: data["dayCountConvention"],
    notes: data["notes"],
    organizationId: organizationIdFromUser(user),
  });
});

export const listAttorneyInterestScenarios = onCall(OPTS, async (request) => {
  // Readable by counsel who can generate a review (to select an approved
  // scenario). Configuration still requires configureInterestScenarios.
  const { uid, caseId } = await gateReview({
    request,
    permission: "generateFinancialReview",
  });
  return svcListScenarios({ attorneyUid: uid, caseId });
});

// --- Financial review ledger ------------------------------------------------

export const generateAttorneyFinancialReview = onCall(OPTS, async (request) => {
  const { uid, user, caseId } = await gateReview({
    request,
    permission: "generateFinancialReview",
  });
  const data = (request.data ?? {}) as Record<string, unknown>;
  return svcGenerateReview({
    attorneyUid: uid,
    caseId,
    asOfDate: data["asOfDate"],
    interestScenarioId: data["interestScenarioId"],
    idempotencyKey: data["idempotencyKey"],
    organizationId: organizationIdFromUser(user),
    user,
  });
});

export const getAttorneyFinancialReview = onCall(OPTS, async (request) => {
  const data = (request.data ?? {}) as Record<string, unknown>;
  // Resolve review ownership first via attorney uid; caseId still required
  // for matter access check.
  const { uid, caseId } = await gateReview({
    request,
    permission: "generateFinancialReview",
  });
  const reviewId = str(data["reviewId"], "reviewId");
  const review = await svcGetReview({ attorneyUid: uid, reviewId });
  if (String(review["caseId"] ?? "") !== caseId) {
    throw new HttpsError("permission-denied", "Review does not belong to this matter.");
  }
  return review;
});

export const listAttorneyFinancialReviews = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gateReview({
    request,
    permission: "generateFinancialReview",
  });
  const data = (request.data ?? {}) as Record<string, unknown>;
  return svcListReviews({
    attorneyUid: uid,
    caseId,
    limit: data["limit"],
  });
});

// --- Exports ----------------------------------------------------------------

export const exportAttorneyFinancialReviewReport = onCall(OPTS, async (request) => {
  const { uid, user, caseId } = await gateReview({
    request,
    permission: "exportReports",
  });
  const data = (request.data ?? {}) as Record<string, unknown>;
  return svcExportReport({
    attorneyUid: uid,
    caseId,
    reviewId: str(data["reviewId"], "reviewId"),
    idempotencyKey: data["idempotencyKey"],
    organizationId: organizationIdFromUser(user),
  });
});

export const exportAttorneyFinancialAffidavitWorksheet = onCall(
  OPTS,
  async (request) => {
    const { uid, user, caseId } = await gateReview({
      request,
      permission: "exportReports",
    });
    const data = (request.data ?? {}) as Record<string, unknown>;
    return svcExportAffidavit({
      attorneyUid: uid,
      caseId,
      reviewId: str(data["reviewId"], "reviewId"),
      idempotencyKey: data["idempotencyKey"],
      organizationId: organizationIdFromUser(user),
    });
  }
);
