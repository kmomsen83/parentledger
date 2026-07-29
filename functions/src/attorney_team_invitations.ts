/**
 * Attorney → co-counsel / legal staff invitations for a case the inviter
 * already has active access to. Invitee (attorney account) accepts to join.
 * Parents are notified and can revoke via existing revokeAttorneyCaseAccess.
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "./callable_auth";
import { db } from "./firebase_init";

const COCOUNSEL_PERMISSIONS = [
  "viewMessages",
  "viewExpenses",
  "viewReceipts",
  "viewPayments",
  "viewCalendar",
  "viewExchanges",
  "viewDocuments",
  "viewProposals",
  "viewChildProfiles",
  "useAiSearch",
  "createLegalExports",
  "bookmarkEvidence",
  "addPrivateNotes",
  "receiveCaseNotifications",
] as const;

const STAFF_PERMISSIONS = [
  "viewMessages",
  "viewExpenses",
  "viewReceipts",
  "viewPayments",
  "viewCalendar",
  "viewExchanges",
  "viewDocuments",
  "viewProposals",
  "viewChildProfiles",
  "useAiSearch",
  "bookmarkEvidence",
  "addPrivateNotes",
  "receiveCaseNotifications",
] as const;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

type TeamRole = "coCounsel" | "staff";

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function normalizeEmail(raw: unknown): string {
  return trimMax(raw, 320).toLowerCase();
}

async function enforceRateLimit(key: string): Promise<void> {
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(key);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    const windowStart = Number(data?.["windowStartMs"] ?? 0);
    const attempts = Number(data?.["attempts"] ?? 0);
    const inWindow = now - windowStart < RATE_LIMIT_WINDOW_MS;
    const nextAttempts = inWindow ? attempts + 1 : 1;
    if (inWindow && attempts >= RATE_LIMIT_MAX) {
      throw new HttpsError("resource-exhausted", "Too many attempts. Try again later.");
    }
    tx.set(
      ref,
      {
        attempts: nextAttempts,
        windowStartMs: inWindow ? windowStart : now,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function requireAttorneyUid(uid: string): Promise<Record<string, unknown>> {
  const snap = await db.collection("users").doc(uid).get();
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  const role = String(data["role"] ?? "").toLowerCase();
  if (role !== "attorney") {
    throw new HttpsError("permission-denied", "Attorney account required.");
  }
  const accountStatus = String(data["accountStatus"] ?? "active").toLowerCase();
  if (accountStatus === "disabled" || accountStatus === "suspended") {
    throw new HttpsError("permission-denied", "This attorney account is not active.");
  }
  return data;
}

async function assertAttorneyHasCaseAccess(uid: string, caseId: string): Promise<void> {
  const link = await db.collection("users").doc(uid).collection("cases").doc(caseId).get();
  if (!link.exists) {
    throw new HttpsError(
      "permission-denied",
      "You must have active access to this case before inviting collaborators."
    );
  }
  const status = String(link.data()?.["accessStatus"] ?? link.data()?.["status"] ?? "active")
    .trim()
    .toLowerCase();
  if (status === "revoked" || status === "inactive") {
    throw new HttpsError("permission-denied", "Your access to this case is not active.");
  }
}

async function writeAudit(event: string, payload: Record<string, unknown>): Promise<void> {
  await db.collection("auditEvents").add({
    event,
    ...payload,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: 1,
  });
}

async function notifyUser(params: {
  userId: string;
  type: string;
  title: string;
  body: string;
  caseId: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await db
    .collection("notifications")
    .doc(params.userId)
    .collection("items")
    .add({
      type: params.type,
      title: params.title,
      body: params.body,
      caseId: params.caseId,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      counselCategory: "team",
      ...(params.metadata ? { metadata: params.metadata } : {}),
    });
}

function attorneyDisplayName(data: Record<string, unknown>): string {
  const fn = String(data["firstName"] ?? "").trim();
  const ln = String(data["lastName"] ?? "").trim();
  const full = `${fn} ${ln}`.trim();
  if (full) return full;
  const firm = String(data["firmName"] ?? "").trim();
  if (firm) return firm;
  return "Counsel";
}

function parseTeamRole(raw: unknown): TeamRole {
  const v = String(raw ?? "").trim();
  if (v === "staff") return "staff";
  return "coCounsel";
}

async function resolveInviteeUid(email: string): Promise<string | null> {
  const snap = await db
    .collection("users")
    .where("email", "==", email)
    .limit(5)
    .get();
  for (const doc of snap.docs) {
    const role = String(doc.data()["role"] ?? "").toLowerCase();
    if (role === "attorney") return doc.id;
  }
  return null;
}

async function findCaseClientUserId(caseId: string): Promise<string | null> {
  const caseSnap = await db.collection("cases").doc(caseId).get();
  if (!caseSnap.exists) return null;
  const ownerId = String(caseSnap.data()?.["ownerId"] ?? "").trim();
  if (ownerId) return ownerId;
  const members = await db.collection("cases").doc(caseId).collection("members").limit(20).get();
  for (const m of members.docs) {
    const role = String(m.data()["role"] ?? "").toLowerCase();
    if (role === "parent" || role === "coparent") return m.id;
  }
  return null;
}

async function linkTeamMemberToCase(params: {
  inviteeUserId: string;
  inviterUserId: string;
  clientUserId: string | null;
  caseId: string;
  invitationId: string;
  teamRole: TeamRole;
  grantedPermissions: string[];
}): Promise<void> {
  const {
    inviteeUserId,
    inviterUserId,
    clientUserId,
    caseId,
    invitationId,
    teamRole,
    grantedPermissions,
  } = params;

  const caseRef = db.collection("cases").doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }

  const memberRef = caseRef.collection("members").doc(inviteeUserId);
  const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${inviteeUserId}`);
  const attorneyCaseRef = db
    .collection("users")
    .doc(inviteeUserId)
    .collection("cases")
    .doc(caseId);
  const accessId = `${inviteeUserId}_${caseId}`;
  const accessRef = db.collection("attorneyAccess").doc(accessId);
  const primaryAccessRef = db.collection("attorneyAccess").doc(`${inviterUserId}_${caseId}`);

  await db.runTransaction(async (tx) => {
    tx.update(caseRef, {
      memberIds: FieldValue.arrayUnion(inviteeUserId),
      participants: FieldValue.arrayUnion(inviteeUserId),
    });
    tx.set(
      memberRef,
      {
        userId: inviteeUserId,
        joinedAt: FieldValue.serverTimestamp(),
        role: "attorney",
        counselCapacity: teamRole,
        invitedByUserId: inviterUserId,
      },
      { merge: true }
    );
    tx.set(
      caseMemberRef,
      {
        caseId,
        userId: inviteeUserId,
        role: "attorney",
        counselCapacity: teamRole,
        permissions: {
          read: true,
          comment: true,
          export: teamRole === "coCounsel",
          write: false,
        },
        grantedPermissions,
        invitationId,
        linkedAt: FieldValue.serverTimestamp(),
        linkedByUserId: inviterUserId,
      },
      { merge: true }
    );
    tx.set(
      attorneyCaseRef,
      {
        caseId,
        role: "attorney",
        counselCapacity: teamRole,
        status: "active",
        linkedAt: FieldValue.serverTimestamp(),
        invitationId,
        grantedPermissions,
        clientUserId: clientUserId,
        accessStatus: "active",
        invitedByUserId: inviterUserId,
      },
      { merge: true }
    );
    tx.set(
      accessRef,
      {
        attorneyAccessId: accessId,
        attorneyUserId: inviteeUserId,
        legalStaffUserIds: [],
        clientUserId: clientUserId,
        familyId: caseId,
        caseDisplayName: null,
        accessStatus: "active",
        grantedPermissions,
        allowedChildIds: [],
        allowedDateRange: null,
        invitedByUserId: inviterUserId,
        invitationId,
        counselCapacity: teamRole,
        consentVersion: "attorney_team_v1",
        consentGrantedAt: FieldValue.serverTimestamp(),
        consentRevokedAt: null,
        expiresAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        schemaVersion: 1,
      },
      { merge: true }
    );
    if (teamRole === "staff") {
      tx.set(
        primaryAccessRef,
        {
          legalStaffUserIds: FieldValue.arrayUnion(inviteeUserId),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
  });
}

async function unlinkTeamMember(params: {
  memberUserId: string;
  caseId: string;
  removedByUserId: string;
  invitedByUserId?: string | null;
}): Promise<void> {
  const { memberUserId, caseId, removedByUserId, invitedByUserId } = params;
  const caseRef = db.collection("cases").doc(caseId);
  const memberRef = caseRef.collection("members").doc(memberUserId);
  const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${memberUserId}`);
  const attorneyCaseRef = db
    .collection("users")
    .doc(memberUserId)
    .collection("cases")
    .doc(caseId);
  const accessRef = db.collection("attorneyAccess").doc(`${memberUserId}_${caseId}`);

  await db.runTransaction(async (tx) => {
    tx.update(caseRef, {
      memberIds: FieldValue.arrayRemove(memberUserId),
      participants: FieldValue.arrayRemove(memberUserId),
    });
    tx.delete(memberRef);
    tx.delete(caseMemberRef);
    tx.delete(attorneyCaseRef);
    tx.set(
      accessRef,
      {
        accessStatus: "revoked",
        consentRevokedAt: FieldValue.serverTimestamp(),
        revokedByUserId: removedByUserId,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    if (invitedByUserId) {
      tx.set(
        db.collection("attorneyAccess").doc(`${invitedByUserId}_${caseId}`),
        {
          legalStaffUserIds: FieldValue.arrayRemove(memberUserId),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
  });
}

/** Invite co-counsel or staff to collaborate on a matter. */
export const createAttorneyTeamInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(`createAttorneyTeamInvitation_${uid}`);
  const attorney = await requireAttorneyUid(uid);

  const caseId = trimMax(request.data?.caseId, 128);
  const inviteeEmail = normalizeEmail(request.data?.inviteeEmail);
  const message = trimMax(request.data?.message, 500);
  const teamRole = parseTeamRole(request.data?.teamRole);

  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  if (!inviteeEmail || !inviteeEmail.includes("@")) {
    throw new HttpsError("invalid-argument", "A valid invitee email is required.");
  }

  await assertAttorneyHasCaseAccess(uid, caseId);

  const inviteeUid = await resolveInviteeUid(inviteeEmail);
  if (inviteeUid === uid) {
    throw new HttpsError("invalid-argument", "You cannot invite yourself.");
  }
  if (inviteeUid) {
    const existing = await db
      .collection("users")
      .doc(inviteeUid)
      .collection("cases")
      .doc(caseId)
      .get();
    if (existing.exists) {
      throw new HttpsError(
        "already-exists",
        "That attorney already has access to this case."
      );
    }
  }

  const pendingDup = await db
    .collection("attorneyTeamInvitations")
    .where("caseId", "==", caseId)
    .where("inviteeEmail", "==", inviteeEmail)
    .where("accessStatus", "==", "pendingInviteeAcceptance")
    .limit(1)
    .get();
  if (!pendingDup.empty) {
    throw new HttpsError(
      "already-exists",
      "A pending invitation already exists for that email on this case."
    );
  }

  const clientUserId = await findCaseClientUserId(caseId);
  const inviteRef = db.collection("attorneyTeamInvitations").doc();
  const inviterName = attorneyDisplayName(attorney);
  const grantedPermissions =
    teamRole === "staff" ? [...STAFF_PERMISSIONS] : [...COCOUNSEL_PERMISSIONS];

  await inviteRef.set({
    invitationId: inviteRef.id,
    caseId,
    inviterUserId: uid,
    inviterDisplayName: inviterName,
    firmName: String(attorney["firmName"] ?? "").trim() || null,
    inviteeEmail,
    inviteeUserId: inviteeUid,
    teamRole,
    message: message || null,
    accessStatus: "pendingInviteeAcceptance",
    grantedPermissions,
    clientUserId,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    schemaVersion: 1,
  });

  if (inviteeUid) {
    await notifyUser({
      userId: inviteeUid,
      type: "attorney_team_invitation",
      title: "Case collaboration invite",
      body: `${inviterName} invited you as ${
        teamRole === "staff" ? "legal staff" : "co-counsel"
      } on a ParentLedger matter.`,
      caseId,
      metadata: { invitationId: inviteRef.id, teamRole },
    });
  }
  if (clientUserId) {
    await notifyUser({
      userId: clientUserId,
      type: "attorney_team_invitation_parent",
      title: "Counsel added a collaborator invite",
      body: `${inviterName} invited ${inviteeEmail} to collaborate on your case as ${
        teamRole === "staff" ? "legal staff" : "co-counsel"
      }. Access starts when they accept. You can revoke counsel access anytime.`,
      caseId,
      metadata: { invitationId: inviteRef.id, inviteeEmail, teamRole },
    });
  }

  await writeAudit("attorney_team_invitation_created", {
    actorUserId: uid,
    attorneyUserId: uid,
    caseId,
    invitationId: inviteRef.id,
    inviteeEmail,
    teamRole,
  });

  return { invitationId: inviteRef.id, ok: true };
});

/** Invitee accepts or declines a team invitation. */
export const respondAttorneyTeamInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(`respondAttorneyTeamInvitation_${uid}`);
  const attorney = await requireAttorneyUid(uid);

  const invitationId = trimMax(request.data?.invitationId, 128);
  const decision = String(request.data?.decision ?? "").trim().toLowerCase();
  if (!invitationId) {
    throw new HttpsError("invalid-argument", "invitationId is required.");
  }
  if (decision !== "accept" && decision !== "decline") {
    throw new HttpsError("invalid-argument", "decision must be accept or decline.");
  }

  const inviteRef = db.collection("attorneyTeamInvitations").doc(invitationId);
  const inviteSnap = await inviteRef.get();
  if (!inviteSnap.exists) {
    throw new HttpsError("not-found", "Invitation not found.");
  }
  const inv = (inviteSnap.data() ?? {}) as Record<string, unknown>;
  const status = String(inv["accessStatus"] ?? "");
  if (status !== "pendingInviteeAcceptance") {
    throw new HttpsError("failed-precondition", "Invitation is no longer pending.");
  }

  const inviteeEmail = normalizeEmail(inv["inviteeEmail"]);
  const inviteeUserId = String(inv["inviteeUserId"] ?? "").trim();
  const authEmail = normalizeEmail(request.auth?.token?.email);
  const addressed =
    (inviteeUserId && inviteeUserId === uid) ||
    (inviteeEmail && authEmail && inviteeEmail === authEmail);
  if (!addressed) {
    throw new HttpsError("permission-denied", "This invitation is not addressed to you.");
  }

  const expiresAt = inv["expiresAt"] as { toDate?: () => Date } | undefined;
  if (expiresAt?.toDate && expiresAt.toDate().getTime() <= Date.now()) {
    await inviteRef.set(
      { accessStatus: "expired", updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    throw new HttpsError("failed-precondition", "This invitation has expired.");
  }

  const caseId = String(inv["caseId"] ?? "").trim();
  if (!caseId) {
    throw new HttpsError("failed-precondition", "Invitation is missing caseId.");
  }

  if (decision === "decline") {
    await inviteRef.set(
      {
        accessStatus: "declined",
        respondedAt: FieldValue.serverTimestamp(),
        respondedByUserId: uid,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    const inviterUserId = String(inv["inviterUserId"] ?? "").trim();
    if (inviterUserId) {
      await notifyUser({
        userId: inviterUserId,
        type: "attorney_team_invitation_declined",
        title: "Collaboration invite declined",
        body: `${attorneyDisplayName(attorney)} declined your case collaboration invite.`,
        caseId,
        metadata: { invitationId },
      });
    }
    return { ok: true, accessStatus: "declined" };
  }

  const teamRole = parseTeamRole(inv["teamRole"]);
  const grantedPermissions = Array.isArray(inv["grantedPermissions"])
    ? (inv["grantedPermissions"] as unknown[]).map((p) => String(p))
    : teamRole === "staff"
      ? [...STAFF_PERMISSIONS]
      : [...COCOUNSEL_PERMISSIONS];

  await linkTeamMemberToCase({
    inviteeUserId: uid,
    inviterUserId: String(inv["inviterUserId"] ?? ""),
    clientUserId: String(inv["clientUserId"] ?? "").trim() || null,
    caseId,
    invitationId,
    teamRole,
    grantedPermissions,
  });

  await inviteRef.set(
    {
      accessStatus: "active",
      inviteeUserId: uid,
      respondedAt: FieldValue.serverTimestamp(),
      respondedByUserId: uid,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const inviterUserId = String(inv["inviterUserId"] ?? "").trim();
  if (inviterUserId) {
    await notifyUser({
      userId: inviterUserId,
      type: "attorney_team_invitation_accepted",
      title: "Collaborator joined the matter",
      body: `${attorneyDisplayName(attorney)} accepted and can now collaborate on this case.`,
      caseId,
      metadata: { invitationId, teamRole },
    });
  }
  const clientUserId = String(inv["clientUserId"] ?? "").trim();
  if (clientUserId) {
    await notifyUser({
      userId: clientUserId,
      type: "attorney_team_member_joined",
      title: "New counsel collaborator",
      body: `${attorneyDisplayName(attorney)} joined your case as ${
        teamRole === "staff" ? "legal staff" : "co-counsel"
      }.`,
      caseId,
      metadata: { invitationId, teamRole, inviteeUserId: uid },
    });
  }

  await writeAudit("attorney_team_invitation_accepted", {
    actorUserId: uid,
    attorneyUserId: uid,
    caseId,
    invitationId,
    teamRole,
  });

  return { ok: true, accessStatus: "active", caseId };
});

/** Inviter cancels a pending team invitation. */
export const cancelAttorneyTeamInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await requireAttorneyUid(uid);
  const invitationId = trimMax(request.data?.invitationId, 128);
  if (!invitationId) {
    throw new HttpsError("invalid-argument", "invitationId is required.");
  }
  const inviteRef = db.collection("attorneyTeamInvitations").doc(invitationId);
  const snap = await inviteRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invitation not found.");
  }
  const inv = snap.data() ?? {};
  if (String(inv["inviterUserId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Only the inviting attorney can cancel.");
  }
  if (String(inv["accessStatus"] ?? "") !== "pendingInviteeAcceptance") {
    throw new HttpsError("failed-precondition", "Only pending invitations can be canceled.");
  }
  await inviteRef.set(
    {
      accessStatus: "revoked",
      updatedAt: FieldValue.serverTimestamp(),
      canceledByUserId: uid,
    },
    { merge: true }
  );
  return { ok: true };
});

/** Inviter (or case parent) removes an active team collaborator. */
export const removeAttorneyTeamMember = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const caseId = trimMax(request.data?.caseId, 128);
  const memberUserId = trimMax(request.data?.memberUserId, 128);
  if (!caseId || !memberUserId) {
    throw new HttpsError("invalid-argument", "caseId and memberUserId are required.");
  }
  if (memberUserId === uid) {
    throw new HttpsError(
      "invalid-argument",
      "Use account settings or ask another counsel to remove your access."
    );
  }

  const userSnap = await db.collection("users").doc(uid).get();
  const role = String(userSnap.data()?.["role"] ?? "").toLowerCase();
  const isAttorney = role === "attorney";
  const isParent = role === "parent" || role === "coparent" || !isAttorney;

  if (isAttorney) {
    await assertAttorneyHasCaseAccess(uid, caseId);
  } else if (isParent) {
    const caseSnap = await db.collection("cases").doc(caseId).get();
    const memberIds = (caseSnap.data()?.["memberIds"] as string[] | undefined) ?? [];
    const participants = (caseSnap.data()?.["participants"] as string[] | undefined) ?? [];
    if (!memberIds.includes(uid) && !participants.includes(uid)) {
      throw new HttpsError("permission-denied", "You are not a member of this case.");
    }
  } else {
    throw new HttpsError("permission-denied", "Not allowed.");
  }

  const memberLink = await db
    .collection("users")
    .doc(memberUserId)
    .collection("cases")
    .doc(caseId)
    .get();
  if (!memberLink.exists) {
    throw new HttpsError("not-found", "That collaborator is not linked to this case.");
  }

  // Parents can remove any counsel; attorneys may only remove people they invited
  // (or any staff listed on their access grant).
  if (isAttorney) {
    const invitedBy = String(memberLink.data()?.["invitedByUserId"] ?? "").trim();
    const capacity = String(memberLink.data()?.["counselCapacity"] ?? "").trim();
    const primaryAccess = await db
      .collection("attorneyAccess")
      .doc(`${uid}_${caseId}`)
      .get();
    const staffIds =
      (primaryAccess.data()?.["legalStaffUserIds"] as string[] | undefined) ?? [];
    const mayRemove =
      invitedBy === uid || (capacity === "staff" && staffIds.includes(memberUserId));
    if (!mayRemove) {
      throw new HttpsError(
        "permission-denied",
        "You can only remove collaborators you invited to this matter."
      );
    }
  }

  await unlinkTeamMember({
    memberUserId,
    caseId,
    removedByUserId: uid,
    invitedByUserId: String(memberLink.data()?.["invitedByUserId"] ?? "").trim() || null,
  });

  await notifyUser({
    userId: memberUserId,
    type: "attorney_team_member_removed",
    title: "Case collaboration ended",
    body: "Your collaboration access to a ParentLedger matter was removed.",
    caseId,
  });

  await writeAudit("attorney_team_member_removed", {
    actorUserId: uid,
    attorneyUserId: memberUserId,
    caseId,
  });

  return { ok: true };
});
