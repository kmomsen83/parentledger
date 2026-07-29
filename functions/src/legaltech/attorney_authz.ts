/**
 * Centralized authorization helpers for attorney website callables.
 * Phase 0: available for import; existing callables unchanged until wired.
 */

import { HttpsError } from "firebase-functions/v2/https";

import { requireAuthUid } from "../callable_auth";
import { assertCaseMember } from "../case_event_ledger";
import { db } from "../firebase_init";
import {
  AttorneyPermissionKey,
  hasAttorneyPermission,
} from "./attorney_org_models";

export async function requireAttorneyUid(request: {
  auth?: { uid: string };
}): Promise<{ uid: string; user: Record<string, unknown> }> {
  const uid = requireAuthUid(request);
  const snap = await db.collection("users").doc(uid).get();
  const user = (snap.data() ?? {}) as Record<string, unknown>;
  const role = String(user["role"] ?? "").toLowerCase();
  const accountType = String(user["accountType"] ?? "").toLowerCase();
  // Accept either field: onboarding may set accountType before role fully
  // normalizes, and web registerAttorneyAccount sets both.
  if (role !== "attorney" && accountType !== "attorney") {
    throw new HttpsError("permission-denied", "Attorney account required.");
  }
  const accountStatus = String(user["accountStatus"] ?? "active").toLowerCase();
  if (accountStatus === "disabled" || accountStatus === "suspended") {
    throw new HttpsError("permission-denied", "This attorney account is not active.");
  }
  return { uid, user };
}

/** Active counsel matter link (users/{uid}/cases/{caseId}). */
export async function assertAttorneyCaseAccess(
  attorneyUid: string,
  caseId: string
): Promise<Record<string, unknown>> {
  const trimmed = caseId.trim();
  if (!trimmed) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  const link = await db
    .collection("users")
    .doc(attorneyUid)
    .collection("cases")
    .doc(trimmed)
    .get();
  if (!link.exists) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this matter."
    );
  }
  const data = (link.data() ?? {}) as Record<string, unknown>;
  const status = String(data["accessStatus"] ?? data["status"] ?? "active")
    .trim()
    .toLowerCase();
  if (status === "revoked" || status === "inactive" || status === "expired") {
    throw new HttpsError("permission-denied", "Attorney access is not active.");
  }
  return data;
}

/**
 * Require counsel auth + matter access + optional permission key.
 * Also verifies case membership via shared ledger helper.
 */
export async function requireAttorneyMatterAccess(params: {
  request: { auth?: { uid: string } };
  caseId: string;
  permission?: AttorneyPermissionKey;
}): Promise<{
  uid: string;
  user: Record<string, unknown>;
  caseLink: Record<string, unknown>;
  grantedPermissions: string[];
}> {
  const { uid, user } = await requireAttorneyUid(params.request);
  const caseLink = await assertAttorneyCaseAccess(uid, params.caseId);
  await assertCaseMember(params.caseId.trim(), uid);

  const granted = Array.isArray(caseLink["grantedPermissions"])
    ? (caseLink["grantedPermissions"] as unknown[]).map((p) => String(p))
    : [];

  // Legacy links without grantedPermissions: allow core read/AI until grants normalize.
  const effective =
    granted.length > 0
      ? granted
      : ([
          "viewMessages",
          "viewDocuments",
          "viewCalendar",
          "viewExpenses",
          "useAiSearch",
          "generateAiAnalysis",
          "exportReports",
          "createLegalExports",
          "addPrivateNotes",
          "viewEvidenceIntegrity",
          "viewCaseAnalytics",
        ] as string[]);

  if (params.permission && !hasAttorneyPermission(effective, params.permission)) {
    throw new HttpsError(
      "permission-denied",
      "Missing permission for this matter action."
    );
  }

  return { uid, user, caseLink, grantedPermissions: effective };
}
