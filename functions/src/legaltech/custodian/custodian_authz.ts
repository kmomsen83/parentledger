/**
 * Custodian reviewer / signer authorization (Phase 9).
 *
 * Custodian actors are ACTIVE members of an ACTIVE attorney organization
 * whose raw member role is `custodian_reviewer` or `custodian_signer`
 * (Phase 0 `AttorneyOrgRole`), or whose member doc carries an explicit
 * `custodianRoles` array grant. Cross-organization access is denied.
 */

import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { requireAttorneyUid } from "../attorney_authz";

export type CustodianRoleNeed = "reviewer" | "signer";

export interface CustodianContext {
  uid: string;
  organizationId: string;
  memberRole: string;
  isReviewer: boolean;
  isSigner: boolean;
  displayName: string;
}

function custodianRolesFromMember(member: Record<string, unknown>): Set<string> {
  const roles = new Set<string>();
  const raw = String(member["role"] ?? "").trim().toLowerCase();
  if (raw) roles.add(raw);
  const extra = member["custodianRoles"];
  if (Array.isArray(extra)) {
    for (const r of extra) {
      const s = String(r ?? "").trim().toLowerCase();
      if (s) roles.add(s);
    }
  }
  return roles;
}

/**
 * Requires an active org membership carrying the requested custodian role.
 * A `custodian_signer` also satisfies reviewer-level checks.
 */
export async function requireCustodianRole(params: {
  request: { auth?: { uid: string } };
  organizationId: string;
  need: CustodianRoleNeed;
}): Promise<CustodianContext> {
  const { uid, user } = await requireAttorneyUid(params.request);
  const organizationId = String(params.organizationId ?? "").trim();
  if (!organizationId) {
    throw new HttpsError("invalid-argument", "organizationId is required.");
  }

  const boundOrg = String(user["organizationId"] ?? "").trim();
  if (boundOrg && boundOrg !== organizationId) {
    throw new HttpsError(
      "permission-denied",
      "You do not have custodian access for this package."
    );
  }

  const orgSnap = await db
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .get();
  if (!orgSnap.exists) {
    throw new HttpsError(
      "permission-denied",
      "You do not have custodian access for this package."
    );
  }
  const orgStatus = String(orgSnap.data()?.["status"] ?? "active").toLowerCase();
  if (orgStatus !== "active") {
    throw new HttpsError("permission-denied", "This organization is not active.");
  }

  const memberSnap = await orgSnap.ref.collection("members").doc(uid).get();
  if (!memberSnap.exists) {
    throw new HttpsError(
      "permission-denied",
      "You do not have custodian access for this package."
    );
  }
  const member = (memberSnap.data() ?? {}) as Record<string, unknown>;
  const memberStatus = String(member["status"] ?? "").toLowerCase();
  if (memberStatus !== "active") {
    throw new HttpsError(
      "permission-denied",
      "Your organization membership is not active."
    );
  }

  const roles = custodianRolesFromMember(member);
  const isSigner = roles.has("custodian_signer");
  const isReviewer = isSigner || roles.has("custodian_reviewer");

  if (params.need === "signer" && !isSigner) {
    throw new HttpsError(
      "permission-denied",
      "A custodian signer role is required for this action."
    );
  }
  if (params.need === "reviewer" && !isReviewer) {
    throw new HttpsError(
      "permission-denied",
      "A custodian reviewer role is required for this action."
    );
  }

  const first = String(user["firstName"] ?? "").trim();
  const last = String(user["lastName"] ?? "").trim();
  const displayName =
    String(member["displayName"] ?? "").trim() ||
    `${first} ${last}`.trim() ||
    "Custodian";

  return {
    uid,
    organizationId,
    memberRole: String(member["role"] ?? "").trim().toLowerCase(),
    isReviewer,
    isSigner,
    displayName,
  };
}

/**
 * Template administration: firm_admin or legal_content_admin raw member
 * role within the organization.
 */
export async function requireTemplateAdmin(params: {
  request: { auth?: { uid: string } };
  organizationId: string;
}): Promise<CustodianContext> {
  const { uid, user } = await requireAttorneyUid(params.request);
  const organizationId = String(params.organizationId ?? "").trim();
  if (!organizationId) {
    throw new HttpsError("invalid-argument", "organizationId is required.");
  }
  const boundOrg = String(user["organizationId"] ?? "").trim();
  if (boundOrg && boundOrg !== organizationId) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this organization."
    );
  }
  const memberSnap = await db
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("members")
    .doc(uid)
    .get();
  if (!memberSnap.exists) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this organization."
    );
  }
  const member = (memberSnap.data() ?? {}) as Record<string, unknown>;
  if (String(member["status"] ?? "").toLowerCase() !== "active") {
    throw new HttpsError(
      "permission-denied",
      "Your organization membership is not active."
    );
  }
  const role = String(member["role"] ?? "").trim().toLowerCase();
  if (role !== "firm_admin" && role !== "legal_content_admin") {
    throw new HttpsError(
      "permission-denied",
      "Template administration requires a firm admin or legal content admin role."
    );
  }
  const roles = custodianRolesFromMember(member);
  return {
    uid,
    organizationId,
    memberRole: role,
    isReviewer: roles.has("custodian_reviewer") || roles.has("custodian_signer"),
    isSigner: roles.has("custodian_signer"),
    displayName: String(member["displayName"] ?? "").trim() || "Admin",
  };
}
