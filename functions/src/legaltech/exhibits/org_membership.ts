/**
 * Attorney organization membership resolution (Phase 3.1).
 *
 * Firm tenancy did not exist before this phase; these helpers create the
 * minimum authorization surface required for team-shared exhibits.
 * Revoked membership or revoked matter access denies immediately.
 */

import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { writeLegaltechAuditEvent } from "../audit_event";
import { assertAttorneyCaseAccess, requireAttorneyUid } from "../attorney_authz";
import {
  effectiveTeamPermissions,
  hasTeamPermission,
  normalizeTeamRole,
  TeamExhibitPermission,
  TeamExhibitRole,
} from "./team_roles";

export const ORG_MEMBER_SCHEMA_VERSION = 1;

export interface OrgMemberContext {
  uid: string;
  organizationId: string;
  role: TeamExhibitRole;
  permissions: TeamExhibitPermission[];
  displayName: string;
}

function orgRef(organizationId: string) {
  return db.collection("attorneyOrganizations").doc(organizationId);
}

function memberRef(organizationId: string, uid: string) {
  return orgRef(organizationId).collection("members").doc(uid);
}

export function displayNameFromUser(user: Record<string, unknown>): string {
  const first = String(user["firstName"] ?? "").trim();
  const last = String(user["lastName"] ?? "").trim();
  const joined = `${first} ${last}`.trim();
  if (joined) return joined.slice(0, 160);
  const email = String(user["email"] ?? "").trim();
  return email ? email.slice(0, 160) : "Counsel";
}

/**
 * Requires an attorney account that is an ACTIVE member of an ACTIVE
 * organization. Resolves the organization from the explicit argument or from
 * `users/{uid}.organizationId`.
 */
export async function requireActiveOrgMember(params: {
  request: { auth?: { uid: string } };
  organizationId?: unknown;
}): Promise<OrgMemberContext> {
  const { uid, user } = await requireAttorneyUid(params.request);
  const requested = String(params.organizationId ?? "").trim();
  const resolved = requested || String(user["organizationId"] ?? "").trim();
  if (!resolved) {
    throw new HttpsError(
      "failed-precondition",
      "No attorney organization is configured for this account."
    );
  }
  if (requested && String(user["organizationId"] ?? "").trim()) {
    // Prevent cross-firm probing when the account is already bound to a firm.
    if (requested !== String(user["organizationId"]).trim()) {
      throw new HttpsError(
        "permission-denied",
        "You do not have access to this organization."
      );
    }
  }

  const orgSnap = await orgRef(resolved).get();
  if (!orgSnap.exists) {
    throw new HttpsError("not-found", "Organization not found.");
  }
  const orgStatus = String(orgSnap.data()?.["status"] ?? "active").toLowerCase();
  if (orgStatus !== "active") {
    throw new HttpsError("permission-denied", "This organization is not active.");
  }

  const memberSnap = await memberRef(resolved, uid).get();
  if (!memberSnap.exists) {
    throw new HttpsError(
      "permission-denied",
      "You are not a member of this organization."
    );
  }
  const member = memberSnap.data() ?? {};
  const status = String(member["status"] ?? "").toLowerCase();
  if (status !== "active") {
    throw new HttpsError(
      "permission-denied",
      "Your organization membership is not active."
    );
  }

  const role = normalizeTeamRole(member["role"]);
  return {
    uid,
    organizationId: resolved,
    role,
    permissions: effectiveTeamPermissions({
      role,
      overrides: member["teamPermissions"],
    }),
    displayName:
      String(member["displayName"] ?? "").trim() || displayNameFromUser(user),
  };
}

/** Org membership + active matter link + granular permission. */
export async function requireTeamExhibitAccess(params: {
  request: { auth?: { uid: string } };
  organizationId?: unknown;
  caseId: string;
  permission: TeamExhibitPermission;
}): Promise<OrgMemberContext> {
  const ctx = await requireActiveOrgMember({
    request: params.request,
    organizationId: params.organizationId,
  });
  const caseId = String(params.caseId ?? "").trim();
  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  // Active matter access (revoked / expired links throw).
  await assertAttorneyCaseAccess(ctx.uid, caseId);

  if (!hasTeamPermission(ctx.permissions, params.permission)) {
    throw new HttpsError(
      "permission-denied",
      "You do not have permission to perform this action."
    );
  }
  return ctx;
}

/**
 * Provisions an organization for the calling attorney and makes them
 * firm_admin. Idempotent per user: returns the existing organization when the
 * account is already bound to one.
 */
export async function provisionOrganizationForCaller(params: {
  request: { auth?: { uid: string } };
  displayName: unknown;
}): Promise<Record<string, unknown>> {
  const { uid, user } = await requireAttorneyUid(params.request);
  const existing = String(user["organizationId"] ?? "").trim();
  if (existing) {
    return { organizationId: existing, created: false };
  }
  const displayName =
    String(params.displayName ?? "").trim().slice(0, 160) ||
    String(user["firmName"] ?? "").trim().slice(0, 160) ||
    "My firm";

  const ref = db.collection("attorneyOrganizations").doc();
  const batch = db.batch();
  batch.set(ref, {
    organizationId: ref.id,
    displayName,
    createdByUserId: uid,
    status: "active",
    schemaVersion: ORG_MEMBER_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(memberRef(ref.id, uid), {
    userId: uid,
    organizationId: ref.id,
    role: "firm_admin" as TeamExhibitRole,
    status: "active",
    teamPermissions: [],
    displayName: displayNameFromUser(user),
    email: String(user["email"] ?? "").trim().toLowerCase() || null,
    schemaVersion: ORG_MEMBER_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(
    db.collection("users").doc(uid),
    { organizationId: ref.id, organizationRole: "firm_admin" },
    { merge: true }
  );
  await batch.commit();

  // Audit is best-effort — never roll back a successful firm create.
  try {
    await writeLegaltechAuditEvent({
      eventType: "organization_created",
      actorUserId: uid,
      actorRole: "firm_admin",
      organizationId: ref.id,
      attorneyUserId: uid,
      metadata: { displayName },
    });
  } catch (err) {
    console.error("organization_created audit failed", {
      organizationId: ref.id,
      uid,
      err: err instanceof Error ? err.message : String(err),
    });
  }

  return { organizationId: ref.id, created: true, displayName };
}

/** firm_admin / manageTeamMembers holders may add or update a firm member. */
export async function upsertOrganizationMember(params: {
  actor: OrgMemberContext;
  targetUserId?: string;
  inviteeEmail?: unknown;
  role?: unknown;
  status?: unknown;
  teamPermissions?: unknown;
}): Promise<Record<string, unknown>> {
  if (!hasTeamPermission(params.actor.permissions, "manageTeamMembers")) {
    throw new HttpsError(
      "permission-denied",
      "You do not have permission to manage firm members."
    );
  }

  let targetUserId = String(params.targetUserId ?? "").trim();
  const inviteeEmail = String(params.inviteeEmail ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 320);

  if (!targetUserId && inviteeEmail) {
    if (!inviteeEmail.includes("@")) {
      throw new HttpsError("invalid-argument", "Enter a valid email address.");
    }
    const byEmail = await db
      .collection("users")
      .where("email", "==", inviteeEmail)
      .limit(5)
      .get();
    const attorneys = byEmail.docs.filter(
      (d) => String(d.data()["role"] ?? "").toLowerCase() === "attorney"
    );
    if (attorneys.length === 0) {
      throw new HttpsError(
        "not-found",
        "No attorney account found for that email. They must create a counsel account first."
      );
    }
    if (attorneys.length > 1) {
      throw new HttpsError(
        "failed-precondition",
        "Multiple attorney accounts match that email. Add by user id instead."
      );
    }
    targetUserId = attorneys[0].id;
  }

  if (!targetUserId) {
    throw new HttpsError(
      "invalid-argument",
      "targetUserId or inviteeEmail is required."
    );
  }
  const targetSnap = await db.collection("users").doc(targetUserId).get();
  if (!targetSnap.exists) {
    throw new HttpsError("not-found", "User not found.");
  }
  const targetUser = targetSnap.data() ?? {};
  if (String(targetUser["role"] ?? "").toLowerCase() !== "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "Only attorney accounts can join an attorney organization."
    );
  }
  const boundOrg = String(targetUser["organizationId"] ?? "").trim();
  if (boundOrg && boundOrg !== params.actor.organizationId) {
    throw new HttpsError(
      "failed-precondition",
      "This account already belongs to another organization."
    );
  }

  const role = normalizeTeamRole(params.role ?? "associate");
  const status = String(params.status ?? "active").toLowerCase();
  const normalizedStatus =
    status === "disabled" || status === "invited" ? status : "active";
  const email =
    String(targetUser["email"] ?? "").trim().toLowerCase() || inviteeEmail || null;

  const batch = db.batch();
  batch.set(
    memberRef(params.actor.organizationId, targetUserId),
    {
      userId: targetUserId,
      organizationId: params.actor.organizationId,
      role,
      status: normalizedStatus,
      teamPermissions: params.teamPermissions ?? [],
      displayName: displayNameFromUser(targetUser),
      email,
      title: String(targetUser["attorneyTitle"] ?? targetUser["title"] ?? "").trim().slice(0, 120) || null,
      practiceArea: String(targetUser["practiceArea"] ?? "").trim().slice(0, 120) || null,
      officeLocation: String(targetUser["officeLocation"] ?? targetUser["officeAddress"] ?? "").trim().slice(0, 200) || null,
      phone: String(targetUser["phone"] ?? targetUser["workPhone"] ?? "").trim().slice(0, 40) || null,
      photoUrl: String(targetUser["profilePhotoUrl"] ?? targetUser["photoUrl"] ?? "").trim().slice(0, 2048) || null,
      joinedAt: FieldValue.serverTimestamp(),
      lastLoginAt: targetUser["lastLoginAt"] ?? null,
      lastActivityAt: targetUser["lastActivityAt"] ?? null,
      schemaVersion: ORG_MEMBER_SCHEMA_VERSION,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  if (normalizedStatus === "active") {
    batch.set(
      db.collection("users").doc(targetUserId),
      { organizationId: params.actor.organizationId, organizationRole: role },
      { merge: true }
    );
  } else if (normalizedStatus === "disabled") {
    // Revoke firm binding immediately so rules + callables deny on next read.
    batch.set(
      db.collection("users").doc(targetUserId),
      {
        organizationId: FieldValue.delete(),
        organizationRole: FieldValue.delete(),
      },
      { merge: true }
    );
  }
  await batch.commit();

  await writeLegaltechAuditEvent({
    eventType:
      normalizedStatus === "disabled"
        ? "member_removed"
        : normalizedStatus === "invited"
          ? "member_invited"
          : "member_role_changed",
    actorUserId: params.actor.uid,
    actorRole: params.actor.role,
    organizationId: params.actor.organizationId,
    attorneyUserId: params.actor.uid,
    subjectType: "organization_member",
    subjectId: targetUserId,
    metadata: { role, status: normalizedStatus, email },
  });

  return {
    targetUserId,
    role,
    status: normalizedStatus,
    displayName: displayNameFromUser(targetUser),
    email,
  };
}

/** Rename / update firm profile. Requires manageTeamMembers. */
export async function updateOrganizationProfile(params: {
  actor: OrgMemberContext;
  displayName?: unknown;
  logoUrl?: unknown;
  address?: unknown;
  phone?: unknown;
  website?: unknown;
  timeZone?: unknown;
  defaultLanguage?: unknown;
}): Promise<Record<string, unknown>> {
  if (!hasTeamPermission(params.actor.permissions, "manageTeamMembers")) {
    throw new HttpsError(
      "permission-denied",
      "You do not have permission to update the firm profile."
    );
  }

  const patch: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (params.displayName !== undefined) {
    const displayName = String(params.displayName ?? "").trim().slice(0, 160);
    if (!displayName) {
      throw new HttpsError("invalid-argument", "displayName is required.");
    }
    patch.displayName = displayName;
  }
  if (params.logoUrl !== undefined) {
    const logoUrl = String(params.logoUrl ?? "").trim().slice(0, 2048);
    patch.logoUrl = logoUrl || null;
  }
  if (params.address !== undefined) {
    patch.address = String(params.address ?? "").trim().slice(0, 400) || null;
  }
  if (params.phone !== undefined) {
    patch.phone = String(params.phone ?? "").trim().slice(0, 40) || null;
  }
  if (params.website !== undefined) {
    patch.website = String(params.website ?? "").trim().slice(0, 400) || null;
  }
  if (params.timeZone !== undefined) {
    patch.timeZone = String(params.timeZone ?? "").trim().slice(0, 80) || null;
  }
  if (params.defaultLanguage !== undefined) {
    patch.defaultLanguage =
      String(params.defaultLanguage ?? "").trim().slice(0, 32) || null;
  }

  if (Object.keys(patch).length <= 1) {
    throw new HttpsError("invalid-argument", "No profile fields to update.");
  }

  await orgRef(params.actor.organizationId).set(patch, { merge: true });

  await writeLegaltechAuditEvent({
    eventType: "firm_profile_updated",
    actorUserId: params.actor.uid,
    actorRole: params.actor.role,
    organizationId: params.actor.organizationId,
    attorneyUserId: params.actor.uid,
    metadata: {
      changedFields: Object.keys(patch).filter((k) => k !== "updatedAt"),
    },
  });

  return {
    organizationId: params.actor.organizationId,
    displayName: patch.displayName,
    logoUrl: patch.logoUrl,
    address: patch.address,
    phone: patch.phone,
    website: patch.website,
    timeZone: patch.timeZone,
    defaultLanguage: patch.defaultLanguage,
  };
}

/** Firm-wide organization statistics for the admin console. */
export async function getOrganizationStatistics(params: {
  actor: OrgMemberContext;
}): Promise<Record<string, unknown>> {
  const orgId = params.actor.organizationId;
  const membersSnap = await orgRef(orgId).collection("members").get();
  let totalAttorneys = 0;
  let activeMembers = 0;
  let pendingInvitations = 0;
  let disabledMembers = 0;
  for (const doc of membersSnap.docs) {
    const m = doc.data();
    const status = String(m["status"] ?? "").toLowerCase();
    const role = String(m["role"] ?? "").toLowerCase();
    if (status === "active") activeMembers += 1;
    else if (status === "invited") pendingInvitations += 1;
    else if (status === "disabled") disabledMembers += 1;
    if (
      status === "active" &&
      (role === "attorney" ||
        role === "partner" ||
        role === "firm_admin" ||
        role === "associate")
    ) {
      totalAttorneys += 1;
    }
  }

  // Count team exhibit sets across matters (collection group, org-scoped).
  let totalExhibits = 0;
  try {
    const exhibitSnap = await db
      .collectionGroup("exhibitSets")
      .where("organizationId", "==", orgId)
      .limit(500)
      .get();
    totalExhibits = exhibitSnap.size;
  } catch {
    totalExhibits = 0;
  }

  // Active matter links for firm members (best-effort; capped).
  let totalCases = 0;
  const caseIds = new Set<string>();
  for (const doc of membersSnap.docs.slice(0, 40)) {
    const uid = doc.id;
    try {
      const casesSnap = await db
        .collection("users")
        .doc(uid)
        .collection("cases")
        .where("accessStatus", "==", "active")
        .limit(100)
        .get();
      for (const c of casesSnap.docs) {
        caseIds.add(c.id);
      }
    } catch {
      // ignore per-member failures
    }
  }
  totalCases = caseIds.size;

  // Activity this week from auditEvents for this org.
  let teamActivityThisWeek = 0;
  try {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const actSnap = await db
      .collection("auditEvents")
      .where("organizationId", "==", orgId)
      .where("createdAt", ">=", weekAgo)
      .limit(500)
      .get();
    teamActivityThisWeek = actSnap.size;
  } catch {
    teamActivityThisWeek = 0;
  }

  return {
    organizationId: orgId,
    totalAttorneys,
    activeMembers,
    pendingInvitations,
    disabledMembers,
    totalCases,
    totalExhibits,
    totalStorageBytes: null, // deferred — Storage aggregation not enabled
    totalExports: null, // deferred — export ledger aggregation
    teamActivityThisWeek,
    schemaVersion: ORG_MEMBER_SCHEMA_VERSION,
  };
}

/** Firm activity / audit feed (organization-scoped). */
export async function listOrganizationActivity(params: {
  actor: OrgMemberContext;
  limit?: unknown;
  eventType?: unknown;
  actorUserId?: unknown;
  caseId?: unknown;
  startMs?: unknown;
  endMs?: unknown;
}): Promise<Record<string, unknown>> {
  if (!hasTeamPermission(params.actor.permissions, "manageTeamMembers") &&
      !hasTeamPermission(params.actor.permissions, "viewTeamExhibitHistory")) {
    throw new HttpsError(
      "permission-denied",
      "You do not have permission to view firm activity."
    );
  }

  const limit = Math.min(
    Math.max(Number(params.limit ?? 50) || 50, 1),
    200
  );
  let query = db
    .collection("auditEvents")
    .where("organizationId", "==", params.actor.organizationId)
    .orderBy("createdAt", "desc")
    .limit(limit);

  // Narrow filters applied client-side after fetch when composite indexes vary.
  const snap = await query.get();
  const eventType = String(params.eventType ?? "").trim();
  const actorUserId = String(params.actorUserId ?? "").trim();
  const caseId = String(params.caseId ?? "").trim();
  const startMs = Number(params.startMs ?? 0) || 0;
  const endMs = Number(params.endMs ?? 0) || 0;

  const events = snap.docs
    .map((d) => {
      const data = d.data();
      const createdAt = data["createdAt"];
      const ms =
        createdAt && typeof createdAt.toMillis === "function"
          ? createdAt.toMillis()
          : 0;
      return {
        eventId: d.id,
        eventType: String(data["eventType"] ?? data["event"] ?? ""),
        actorUserId: data["actorUserId"] ?? null,
        actorRole: data["actorRole"] ?? null,
        caseId: data["caseId"] ?? null,
        subjectType: data["subjectType"] ?? null,
        subjectId: data["subjectId"] ?? null,
        metadata: data["metadata"] ?? {},
        createdAtMs: ms,
      };
    })
    .filter((e) => {
      if (eventType && e.eventType !== eventType) return false;
      if (actorUserId && e.actorUserId !== actorUserId) return false;
      if (caseId && e.caseId !== caseId) return false;
      if (startMs && e.createdAtMs < startMs) return false;
      if (endMs && e.createdAtMs > endMs) return false;
      return true;
    });

  return { organizationId: params.actor.organizationId, events };
}
