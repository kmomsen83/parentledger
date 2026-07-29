/**
 * Attorney Analytics callables (Phase 4), flag-gated (default OFF).
 *
 * Every callable runs: auth → App Check → feature flag(s) → attorney matter
 * access + granular permission → schema validation → deterministic
 * aggregation of EXISTING case data → audit write → safe errors.
 *
 * `attorneyAnalyticsEnabled` is the master gate; each capability also
 * requires its own dedicated flag so individual widgets can be rolled out
 * independently once the dashboard flag is on.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import {
  assertLegaltechFlagEnabled,
  LegaltechFeatureFlagKey,
} from "../feature_flags_legaltech";
import { writeLegaltechAuditEvent } from "../audit_event";
import {
  computeAttorneyCaseAnalytics as svcCaseAnalytics,
  computeAttorneyCaseReadiness as svcCaseReadiness,
  computeAttorneyCollaborationAnalytics as svcCollaborationAnalytics,
  computeAttorneyEvidenceGraph as svcEvidenceGraph,
  computeAttorneyMissingEvidence as svcMissingEvidence,
  computeAttorneyTimelineAnalytics as svcTimelineAnalytics,
  detectAttorneyEvidenceConflicts as svcEvidenceConflicts,
  generateAttorneyAiChronology as svcAiChronology,
  generateAttorneyAiExhibitOrganization as svcAiExhibitOrganization,
  generateAttorneyAnalyticsReport as svcAnalyticsReport,
} from "./analytics_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

/** App Check + master flag + capability flag + matter access + permission. */
async function gate(params: {
  request: { auth?: { uid: string }; app?: unknown; data?: unknown };
  capabilityFlag: LegaltechFeatureFlagKey;
  permission: Parameters<typeof requireAttorneyMatterAccess>[0]["permission"];
}): Promise<{ uid: string; user: Record<string, unknown>; caseId: string }> {
  await verifyAppCheck(params.request);
  await assertLegaltechFlagEnabled("attorneyAnalyticsEnabled");
  await assertLegaltechFlagEnabled(params.capabilityFlag);
  const data = (params.request.data ?? {}) as Record<string, unknown>;
  const caseId = str(data["caseId"], "caseId");
  const { uid, user } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
    permission: params.permission,
  });
  return { uid, user, caseId };
}

function organizationIdFromUser(user: Record<string, unknown>): string | null {
  const id = String(user["organizationId"] ?? "").trim();
  return id || null;
}

// --- 1. Case analytics (KPI summary) ----------------------------------------

export const getAttorneyCaseAnalytics = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyAnalyticsDashboardEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcCaseAnalytics({ caseId, attorneyUid: uid });
  await writeLegaltechAuditEvent({
    eventType: "attorney_analytics_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_case_analytics",
  });
  return result;
});

// --- Timeline analytics ------------------------------------------------------

export const getAttorneyTimelineAnalytics = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyTimelineAnalyticsEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcTimelineAnalytics({ caseId });
  await writeLegaltechAuditEvent({
    eventType: "attorney_timeline_analytics_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_timeline_analytics",
  });
  return result;
});

// --- Evidence graph -----------------------------------------------------------

export const getAttorneyEvidenceGraph = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyEvidenceGraphEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcEvidenceGraph({ caseId, attorneyUid: uid });
  await writeLegaltechAuditEvent({
    eventType: "attorney_evidence_graph_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_evidence_graph",
  });
  return result;
});

// --- 2. Case readiness --------------------------------------------------------

export const getAttorneyCaseReadiness = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyCaseReadinessEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcCaseReadiness({ caseId, attorneyUid: uid });
  await writeLegaltechAuditEvent({
    eventType: "attorney_case_readiness_computed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_case_readiness",
    metadata: { score: (result as { score?: number }).score ?? null },
  });
  return result;
});

// --- 3. Evidence conflicts -----------------------------------------------------

export const detectAttorneyEvidenceConflicts = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyConflictDetectionEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcEvidenceConflicts({ caseId, attorneyUid: uid });
  await writeLegaltechAuditEvent({
    eventType: "attorney_evidence_conflicts_detected",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_evidence_conflicts",
    metadata: {
      counselFlaggedCount: (result as { counselFlaggedCount?: number }).counselFlaggedCount ?? 0,
      heuristicGapCount: (result as { heuristicGapCount?: number }).heuristicGapCount ?? 0,
    },
  });
  return result;
});

// --- 4. Missing evidence checklist ---------------------------------------------

export const detectAttorneyMissingEvidence = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyMissingEvidenceEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcMissingEvidence({ caseId, attorneyUid: uid });
  await writeLegaltechAuditEvent({
    eventType: "attorney_missing_evidence_detected",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_missing_evidence",
    metadata: { gapCount: (result as { gapCount?: number }).gapCount ?? 0 },
  });
  return result;
});

// --- AI-flagged capabilities (deterministic stubs; aiAssisted: false) ---------

export const generateAttorneyAiExhibitOrganization = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyAiExhibitOrganizationEnabled",
    permission: "generateAiAnalysis",
  });
  const exhibitSetId = request.data?.exhibitSetId
    ? String(request.data.exhibitSetId).trim()
    : null;
  const result = await svcAiExhibitOrganization({ caseId, attorneyUid: uid, exhibitSetId });
  await writeLegaltechAuditEvent({
    eventType: "attorney_ai_exhibit_organization_generated",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_ai_exhibit_organization",
    metadata: { aiAssisted: false, exhibitSetId },
  });
  return result;
});

export const generateAttorneyAiChronology = onCall(OPTS, async (request) => {
  const { uid, caseId } = await gate({
    request,
    capabilityFlag: "attorneyAiChronologyEnabled",
    permission: "generateAiAnalysis",
  });
  const result = await svcAiChronology({ caseId });
  await writeLegaltechAuditEvent({
    eventType: "attorney_ai_chronology_generated",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_ai_chronology",
    metadata: { aiAssisted: false },
  });
  return result;
});

// --- 7. Analytics report (manifest-style JSON) ---------------------------------

export const generateAttorneyAnalyticsReport = onCall(OPTS, async (request) => {
  const { uid, user, caseId } = await gate({
    request,
    capabilityFlag: "attorneyAnalyticsReportsEnabled",
    permission: "exportReports",
  });
  return svcAnalyticsReport({
    caseId,
    attorneyUid: uid,
    organizationId: organizationIdFromUser(user),
  });
});

// --- 8. Collaboration analytics --------------------------------------------------

export const getAttorneyCollaborationAnalytics = onCall(OPTS, async (request) => {
  const { uid, user, caseId } = await gate({
    request,
    capabilityFlag: "attorneyAnalyticsDashboardEnabled",
    permission: "viewCaseAnalytics",
  });
  const result = await svcCollaborationAnalytics({
    caseId,
    organizationId: organizationIdFromUser(user),
  });
  await writeLegaltechAuditEvent({
    eventType: "attorney_collaboration_analytics_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_collaboration_analytics",
  });
  return result;
});
