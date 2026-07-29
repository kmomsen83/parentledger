/**
 * Critical Safety Alerts callables (Phase 10), flag-gated (default OFF).
 *
 * Every callable runs the same chain:
 *   App Check → `criticalSafetyAlertsEnabled` flag → attorney account →
 *   active matter access → granular permission (`viewCriticalSafetyAlerts` or
 *   `manageSafetyPolicies`) → active client consent → purpose limitation →
 *   argument validation → service → audit → safe error.
 *
 * Nothing here determines a legal threshold or recommends a filing. Alerts are
 * review prompts for a licensed human, and every response echoes
 * `legalThresholdDetermination: "not_performed"`.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import {
  assertLegaltechFlagEnabled,
  isLegaltechFlagEnabled,
} from "../feature_flags_legaltech";
import { writeLegaltechAuditEvent } from "../audit_event";
import { LEGAL_THRESHOLD_DETERMINATION, SAFETY_PURPOSE } from "./safety_models";
import {
  assertActiveSafetyConsent,
  assertSafetyPurpose,
  loadSafetyPolicy,
  saveSafetyPolicy,
  SafetyConsentContext,
} from "./safety_policy";
import {
  getSafetyAlert as svcGetAlert,
  listSafetyAlerts as svcListAlerts,
  scanCaseForSafetySignals as svcScanCase,
  setSafetyAlertDisposition as svcSetDisposition,
} from "./safety_service";
import { SAFETY_TRIGGER_RULES } from "./safety_triggers";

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

interface SafetyGateResult {
  uid: string;
  caseId: string;
  organizationId: string | null;
  consent: SafetyConsentContext;
}

/**
 * Shared gate. Consent and purpose limitation are verified on every call, not
 * only at grant time, so a revoked client disappears from counsel queues on
 * the next request.
 */
async function gate(params: {
  request: { auth?: { uid: string }; app?: unknown; data?: unknown };
  permission: Parameters<typeof requireAttorneyMatterAccess>[0]["permission"];
}): Promise<SafetyGateResult> {
  await verifyAppCheck(params.request);
  await assertLegaltechFlagEnabled("criticalSafetyAlertsEnabled");

  const data = (params.request.data ?? {}) as Record<string, unknown>;
  const caseId = str(data["caseId"], "caseId");
  assertSafetyPurpose(data["purpose"] ?? SAFETY_PURPOSE);

  const { uid, user, caseLink } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
    permission: params.permission,
  });

  const consent = assertActiveSafetyConsent({
    caseId,
    attorneyUserId: uid,
    caseLink,
  });

  return { uid, caseId, organizationId: organizationIdFromUser(user), consent };
}

// --- Urgent review queue ------------------------------------------------------

export const listCriticalSafetyAlerts = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId, consent } = await gate({
    request,
    permission: "viewCriticalSafetyAlerts",
  });
  const result = await svcListAlerts({
    caseId,
    attorneyUid: uid,
    organizationId,
    filters: {
      status: request.data?.status,
      category: request.data?.category,
      minSeverity: request.data?.minSeverity,
      urgentOnly: request.data?.urgentOnly === true,
      limit: request.data?.limit,
    },
  });
  return { ...result, consentPolicyVersion: consent.policyVersion, purpose: SAFETY_PURPOSE };
});

export const getCriticalSafetyAlert = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId } = await gate({
    request,
    permission: "viewCriticalSafetyAlerts",
  });
  const alertId = str(request.data?.alertId, "alertId");
  return svcGetAlert({ caseId, alertId, attorneyUid: uid, organizationId });
});

export const setCriticalSafetyAlertDisposition = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId } = await gate({
    request,
    permission: "viewCriticalSafetyAlerts",
  });
  const alertId = str(request.data?.alertId, "alertId");
  return svcSetDisposition({
    caseId,
    alertId,
    attorneyUid: uid,
    organizationId,
    disposition: request.data?.disposition,
    note: request.data?.note,
  });
});

/**
 * Counsel-initiated evaluation over recent thread messages. Detection is
 * read-only with respect to the messages themselves — nothing is rewritten,
 * blocked, or delayed.
 */
export const evaluateCaseSafetySignals = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId } = await gate({
    request,
    permission: "viewCriticalSafetyAlerts",
  });
  const externalAlertsFlagEnabled = await isLegaltechFlagEnabled(
    "externalSafetyAlertsEnabled"
  );
  return svcScanCase({
    caseId,
    attorneyUid: uid,
    organizationId,
    threadId: request.data?.threadId ? String(request.data.threadId) : undefined,
    limit: request.data?.limit,
    externalAlertsFlagEnabled,
    // No structured provider is wired in this phase; the boundary stays inert.
    provider: null,
  });
});

// --- Organization safety policy -----------------------------------------------

export const getSafetyAlertPolicy = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId } = await gate({
    request,
    permission: "manageSafetyPolicies",
  });
  const policy = await loadSafetyPolicy(organizationId);
  const externalAlertsFlagEnabled = await isLegaltechFlagEnabled(
    "externalSafetyAlertsEnabled"
  );

  await writeLegaltechAuditEvent({
    eventType: "safety_policy_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    organizationId,
    attorneyUserId: uid,
    subjectType: "critical_safety_policy",
    subjectId: organizationId ?? "none",
    metadata: { purpose: SAFETY_PURPOSE },
  });

  return {
    policy,
    externalAlertsFlagEnabled,
    triggerRuleCount: SAFETY_TRIGGER_RULES.length,
    legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
  };
});

export const updateSafetyAlertPolicy = onCall(OPTS, async (request) => {
  const { uid, caseId, organizationId } = await gate({
    request,
    permission: "manageSafetyPolicies",
  });
  if (!organizationId) {
    throw new HttpsError(
      "failed-precondition",
      "No attorney organization is configured for this account."
    );
  }
  const externalAlertsFlagEnabled = await isLegaltechFlagEnabled(
    "externalSafetyAlertsEnabled"
  );

  const policy = await saveSafetyPolicy({
    organizationId,
    updatedByUserId: uid,
    enabledCategories: request.data?.enabledCategories,
    externalAlertMode: request.data?.externalAlertMode,
    minimumExternalSeverity: request.data?.minimumExternalSeverity,
    externalRecipientUserIds: request.data?.externalRecipientUserIds,
    aiClassificationEnabled: request.data?.aiClassificationEnabled,
    dedupeWindowHours: request.data?.dedupeWindowHours,
    externalAlertsFlagEnabled,
  });

  await writeLegaltechAuditEvent({
    eventType: "safety_policy_updated",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    organizationId,
    attorneyUserId: uid,
    subjectType: "critical_safety_policy",
    subjectId: organizationId,
    metadata: {
      externalAlertMode: policy.externalAlertMode,
      minimumExternalSeverity: policy.minimumExternalSeverity,
      recipientCount: policy.externalRecipientUserIds.length,
      enabledCategoryCount: policy.enabledCategories.length,
      aiClassificationEnabled: policy.aiClassificationEnabled,
      purpose: SAFETY_PURPOSE,
    },
  });

  return { policy, externalAlertsFlagEnabled };
});
