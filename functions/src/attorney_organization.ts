/**
 * Core attorney firm / organization callables.
 *
 * Firm tenancy is required for the counsel portal even when LegalTech team-
 * exhibit feature flags remain OFF. Kept outside the exhibit module so
 * provisioning is not confused with flag-gated collaboration features.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "./legaltech/app_check_guard";
import {
  getOrganizationStatistics,
  listOrganizationActivity,
  provisionOrganizationForCaller,
  requireActiveOrgMember,
  updateOrganizationProfile,
  upsertOrganizationMember,
} from "./legaltech/exhibits/org_membership";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

/** Creates (or returns) the caller's attorney organization / firm workspace. */
export const provisionAttorneyOrganization = onCall(OPTS, async (request) => {
  await verifyAppCheck(request);
  try {
    return await provisionOrganizationForCaller({
      request,
      displayName: request.data?.displayName,
    });
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    console.error("provisionAttorneyOrganization failed", {
      uid: request.auth?.uid ?? null,
      err: err instanceof Error ? err.message : String(err),
    });
    throw new HttpsError(
      "internal",
      "Could not create your firm workspace. Please try again."
    );
  }
});

export const upsertAttorneyOrganizationMember = onCall(OPTS, async (request) => {
  await verifyAppCheck(request);
  const ctx = await requireActiveOrgMember({
    request,
    organizationId: request.data?.organizationId,
  });
  return upsertOrganizationMember({
    actor: ctx,
    targetUserId: request.data?.targetUserId
      ? str(request.data?.targetUserId, "targetUserId")
      : undefined,
    inviteeEmail: request.data?.inviteeEmail,
    role: request.data?.role,
    status: request.data?.status,
    teamPermissions: request.data?.teamPermissions,
  });
});

export const updateAttorneyOrganizationProfile = onCall(OPTS, async (request) => {
  await verifyAppCheck(request);
  const ctx = await requireActiveOrgMember({
    request,
    organizationId: request.data?.organizationId,
  });
  return updateOrganizationProfile({
    actor: ctx,
    displayName: request.data?.displayName,
    logoUrl: request.data?.logoUrl,
    address: request.data?.address,
    phone: request.data?.phone,
    website: request.data?.website,
    timeZone: request.data?.timeZone,
    defaultLanguage: request.data?.defaultLanguage,
  });
});

export const getAttorneyOrganizationStatistics = onCall(OPTS, async (request) => {
  await verifyAppCheck(request);
  const ctx = await requireActiveOrgMember({
    request,
    organizationId: request.data?.organizationId,
  });
  return getOrganizationStatistics({ actor: ctx });
});

export const listAttorneyOrganizationActivity = onCall(OPTS, async (request) => {
  await verifyAppCheck(request);
  const ctx = await requireActiveOrgMember({
    request,
    organizationId: request.data?.organizationId,
  });
  return listOrganizationActivity({
    actor: ctx,
    limit: request.data?.limit,
    eventType: request.data?.eventType,
    actorUserId: request.data?.actorUserId,
    caseId: request.data?.caseId,
    startMs: request.data?.startMs,
    endMs: request.data?.endMs,
  });
});
