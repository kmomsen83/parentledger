/**
 * Phase 8 callables — Jurisdictional Rules Center + Recorded Parenting Activity.
 *
 * Gate order: auth → App Check → feature flag(s) → matter/org permission →
 * schema validation → service → audit → safe errors.
 *
 * Legal-content admin writes are server-only and require reviewer-capable
 * attorney role (legal_content_admin org role or firm_admin).
 *
 * NOTE: These exports are self-contained. Wiring into functions/src/index.ts
 * and shared LegalTech re-exports is intentionally deferred so Phase 8 can
 * land without editing shared registration files.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { verifyAppCheck } from "../app_check_guard";
import {
  requireAttorneyMatterAccess,
  requireAttorneyUid,
} from "../attorney_authz";
import { writeLegaltechAuditEvent } from "../audit_event";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  normalizeCountingMode,
  sanitizeStringList,
} from "./jurisdictional_models";
import {
  buildAndStoreParentingActivityReport,
  computeDeterministicDeadline,
  confirmApplicabilityRules,
  confirmParentingActivityEvidence,
  evaluateAndStoreApplicability,
  listCaseSpecificRules,
  listLegalContentCandidates,
  upsertLegalContentRule,
} from "./jurisdictional_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

function safeError(err: unknown, fallback: string): never {
  if (err instanceof HttpsError) throw err;
  const msg = err instanceof Error ? err.message : fallback;
  // Avoid leaking internal details.
  if (
    msg.includes("required") ||
    msg.includes("Invalid") ||
    msg.includes("not found") ||
    msg.includes("confirmation") ||
    msg.includes("LLM")
  ) {
    throw new HttpsError("invalid-argument", msg);
  }
  throw new HttpsError("internal", fallback);
}

async function assertLegalContentAdmin(uid: string): Promise<void> {
  const userSnap = await db.collection("users").doc(uid).get();
  const user = (userSnap.data() ?? {}) as Record<string, unknown>;
  const orgId = String(user["organizationId"] ?? "").trim();
  if (!orgId) {
    throw new HttpsError(
      "permission-denied",
      "Legal content administration requires an organization."
    );
  }
  const memberSnap = await db
    .collection("attorneyOrganizations")
    .doc(orgId)
    .collection("members")
    .doc(uid)
    .get();
  const member = (memberSnap.data() ?? {}) as Record<string, unknown>;
  const role = String(member["role"] ?? "").trim().toLowerCase();
  const status = String(member["status"] ?? "active").trim().toLowerCase();
  if (status !== "active") {
    throw new HttpsError("permission-denied", "Organization membership is not active.");
  }
  if (role !== "legal_content_admin" && role !== "firm_admin") {
    throw new HttpsError(
      "permission-denied",
      "Legal content admin or firm admin role required."
    );
  }
}

// --- Legal content library --------------------------------------------------

export const listLegalContentCandidatesCallable = onCall(OPTS, async (request) => {
  try {
    await verifyAppCheck(request);
    await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
    const jurisdiction = str(request.data?.jurisdiction, "jurisdiction");
    const caseId = String(request.data?.caseId ?? "").trim();
    if (caseId) {
      await requireAttorneyMatterAccess({
        request,
        caseId,
        permission: "viewCustodyDocuments",
      });
    } else {
      await requireAttorneyUid(request);
    }
    const rules = await listLegalContentCandidates({ jurisdiction });
    const { uid } = await requireAttorneyUid(request);
    await writeLegaltechAuditEvent({
      eventType: "legal_content_candidates_listed",
      actorUserId: uid,
      actorRole: "attorney",
      caseId: caseId || null,
      attorneyUserId: uid,
      subjectType: "legal_content",
      metadata: { jurisdiction, count: rules.length },
    });
    return { jurisdiction, rules };
  } catch (err) {
    safeError(err, "Unable to list legal content candidates.");
  }
});

export const upsertLegalContentRuleCallable = onCall(OPTS, async (request) => {
  try {
    await verifyAppCheck(request);
    await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
    const { uid } = await requireAttorneyUid(request);
    await assertLegalContentAdmin(uid);
    const data = (request.data ?? {}) as Record<string, unknown>;
    const rule = await upsertLegalContentRule({
      actorUid: uid,
      legalRuleId: data["legalRuleId"]
        ? str(data["legalRuleId"], "legalRuleId")
        : undefined,
      jurisdiction: str(data["jurisdiction"], "jurisdiction"),
      authorityType: data["authorityType"],
      citation: str(data["citation"], "citation"),
      officialSource: str(data["officialSource"], "officialSource"),
      title: str(data["title"], "title"),
      conditions: data["conditions"],
      exceptions: data["exceptions"],
      topicKeys: data["topicKeys"],
      effectiveFrom: data["effectiveFrom"]
        ? String(data["effectiveFrom"])
        : null,
      effectiveTo: data["effectiveTo"] ? String(data["effectiveTo"]) : null,
      reviewStatus: data["reviewStatus"],
      supersedesIds: data["supersedesIds"],
      sourceRef: data["sourceRef"],
    });
    await writeLegaltechAuditEvent({
      eventType: "legal_content_rule_upserted",
      actorUserId: uid,
      actorRole: "legal_content_admin",
      attorneyUserId: uid,
      subjectType: "legal_content",
      subjectId: rule.legalRuleId,
      metadata: {
        reviewStatus: rule.reviewStatus,
        authorityType: rule.authorityType,
        jurisdiction: rule.jurisdiction,
      },
    });
    return { rule };
  } catch (err) {
    safeError(err, "Unable to save legal content rule.");
  }
});

// --- Applicability + deadlines ----------------------------------------------

export const evaluateJurisdictionalApplicability = onCall(
  OPTS,
  async (request) => {
    try {
      await verifyAppCheck(request);
      await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
      const caseId = str(request.data?.caseId, "caseId");
      const jurisdiction = str(request.data?.jurisdiction, "jurisdiction");
      const asOfDate = str(request.data?.asOfDate, "asOfDate");
      const { uid } = await requireAttorneyMatterAccess({
        request,
        caseId,
        permission: "viewCustodyDocuments",
      });
      const confirmed = sanitizeStringList(
        request.data?.attorneyConfirmedRuleIds,
        50,
        200
      );
      const result = await evaluateAndStoreApplicability({
        caseId,
        attorneyUid: uid,
        jurisdiction,
        asOfDate,
        attorneyConfirmedRuleIds: confirmed,
      });
      await writeLegaltechAuditEvent({
        eventType: "jurisdictional_applicability_evaluated",
        actorUserId: uid,
        actorRole: "attorney",
        caseId,
        attorneyUserId: uid,
        subjectType: "jurisdictional_applicability",
        subjectId: result.recordId,
        calculationVersion: result.applicability.calculationVersion,
        metadata: {
          conflictCount: result.applicability.conflicts.length,
          pendingConfirmation:
            result.applicability.pendingConfirmationRuleIds.length,
          controllingLawSelectedByLlm: false,
        },
      });
      return result;
    } catch (err) {
      safeError(err, "Unable to evaluate jurisdictional applicability.");
    }
  }
);

export const confirmJurisdictionalRuleSelection = onCall(
  OPTS,
  async (request) => {
    try {
      await verifyAppCheck(request);
      await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
      const caseId = str(request.data?.caseId, "caseId");
      const jurisdiction = str(request.data?.jurisdiction, "jurisdiction");
      const asOfDate = str(request.data?.asOfDate, "asOfDate");
      const { uid } = await requireAttorneyMatterAccess({
        request,
        caseId,
        permission: "addAttorneyConclusions",
      });
      const confirmedRuleIds = sanitizeStringList(
        request.data?.confirmedRuleIds,
        50,
        200
      );
      if (confirmedRuleIds.length === 0) {
        throw new HttpsError(
          "invalid-argument",
          "confirmedRuleIds is required."
        );
      }
      const result = await confirmApplicabilityRules({
        caseId,
        attorneyUid: uid,
        jurisdiction,
        asOfDate,
        confirmedRuleIds,
      });
      await writeLegaltechAuditEvent({
        eventType: "jurisdictional_rule_selection_confirmed",
        actorUserId: uid,
        actorRole: "attorney",
        caseId,
        attorneyUserId: uid,
        subjectType: "jurisdictional_applicability",
        subjectId: result.recordId,
        calculationVersion: result.applicability.calculationVersion,
        metadata: {
          confirmedCount: confirmedRuleIds.length,
          controllingLawSelectedByLlm: false,
        },
      });
      return result;
    } catch (err) {
      safeError(err, "Unable to confirm jurisdictional rule selection.");
    }
  }
);

export const computeJurisdictionalDeadline = onCall(OPTS, async (request) => {
  try {
    await verifyAppCheck(request);
    await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
    const caseId = str(request.data?.caseId, "caseId");
    const { uid } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewCustodyDocuments",
    });
    const triggerDate = str(request.data?.triggerDate, "triggerDate");
    const days = Number(request.data?.days);
    if (!Number.isFinite(days) || days < 0) {
      throw new HttpsError("invalid-argument", "days must be a non-negative number.");
    }
    const countingMode = normalizeCountingMode(request.data?.countingMode);
    const holidays = sanitizeStringList(request.data?.holidays, 40, 20);
    const appliedRuleIds = sanitizeStringList(
      request.data?.appliedRuleIds,
      50,
      200
    );
    const result = computeDeterministicDeadline(
      {
        triggerDate,
        days,
        countingMode,
        holidays,
        excludeTriggerDay: request.data?.excludeTriggerDay !== false,
      },
      appliedRuleIds
    );
    await writeLegaltechAuditEvent({
      eventType: "jurisdictional_deadline_computed",
      actorUserId: uid,
      actorRole: "attorney",
      caseId,
      attorneyUserId: uid,
      subjectType: "jurisdictional_deadline",
      calculationVersion: result.calculationVersion,
      metadata: {
        deadlineDate: result.deadlineDate,
        countingMode: result.countingMode,
        appliedRuleIds: result.appliedRuleIds,
      },
    });
    return result;
  } catch (err) {
    safeError(err, "Unable to compute jurisdictional deadline.");
  }
});

export const getMatterJurisdictionalContext = onCall(OPTS, async (request) => {
  try {
    await verifyAppCheck(request);
    await assertLegaltechFlagEnabled("jurisdictionalRulesCenterEnabled");
    const caseId = str(request.data?.caseId, "caseId");
    const jurisdiction = str(request.data?.jurisdiction, "jurisdiction");
    const { uid } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewCustodyDocuments",
    });
    const [candidates, caseRules] = await Promise.all([
      listLegalContentCandidates({ jurisdiction }),
      listCaseSpecificRules(caseId),
    ]);
    await writeLegaltechAuditEvent({
      eventType: "jurisdictional_context_viewed",
      actorUserId: uid,
      actorRole: "attorney",
      caseId,
      attorneyUserId: uid,
      subjectType: "jurisdictional_context",
      metadata: {
        candidateCount: candidates.length,
        caseRuleCount: caseRules.length,
      },
    });
    return {
      jurisdiction,
      candidates,
      caseSpecificRules: caseRules,
      controllingLawSelectedByLlm: false,
    };
  } catch (err) {
    safeError(err, "Unable to load jurisdictional context.");
  }
});

// --- Recorded Parenting Activity Timeline -----------------------------------

export const getRecordedParentingActivityTimeline = onCall(
  OPTS,
  async (request) => {
    try {
      await verifyAppCheck(request);
      await assertLegaltechFlagEnabled("recordedParentingActivityEnabled");
      const caseId = str(request.data?.caseId, "caseId");
      const periodStart = str(request.data?.periodStart, "periodStart");
      const periodEnd = str(request.data?.periodEnd, "periodEnd");
      const { uid } = await requireAttorneyMatterAccess({
        request,
        caseId,
        permission: "viewCalendar",
      });
      const result = await buildAndStoreParentingActivityReport({
        caseId,
        attorneyUid: uid,
        periodStart,
        periodEnd,
      });
      await writeLegaltechAuditEvent({
        eventType: "recorded_parenting_activity_report_generated",
        actorUserId: uid,
        actorRole: "attorney",
        caseId,
        attorneyUserId: uid,
        subjectType: "parenting_activity_report",
        subjectId: result.reportId,
        calculationVersion: result.summary.calculationVersion,
        metadata: {
          totalRecordedActivities: result.summary.totalRecordedActivities,
          dataCompletenessScore: result.summary.dataCompletenessScore,
          primaryCaregiverDetermined: false,
          statusQuoDetermined: false,
        },
      });
      return result;
    } catch (err) {
      safeError(err, "Unable to build recorded parenting activity timeline.");
    }
  }
);

export const confirmParentingActivityEvidenceCallable = onCall(
  OPTS,
  async (request) => {
    try {
      await verifyAppCheck(request);
      await assertLegaltechFlagEnabled("recordedParentingActivityEnabled");
      const caseId = str(request.data?.caseId, "caseId");
      const activityId = str(request.data?.activityId, "activityId");
      const levelRaw = String(request.data?.confirmationLevel ?? "attorney_confirmed")
        .trim()
        .toLowerCase();
      const confirmationLevel =
        levelRaw === "user_confirmed" ? "user_confirmed" : "attorney_confirmed";
      const { uid } = await requireAttorneyMatterAccess({
        request,
        caseId,
        permission: "addAttorneyConclusions",
      });
      const result = await confirmParentingActivityEvidence({
        caseId,
        activityId,
        attorneyUid: uid,
        confirmationLevel,
      });
      await writeLegaltechAuditEvent({
        eventType: "parenting_activity_evidence_confirmed",
        actorUserId: uid,
        actorRole: "attorney",
        caseId,
        attorneyUserId: uid,
        subjectType: "parenting_activity",
        subjectId: activityId,
        metadata: { evidenceLevel: result.evidenceLevel },
      });
      return result;
    } catch (err) {
      safeError(err, "Unable to confirm parenting activity evidence.");
    }
  }
);
