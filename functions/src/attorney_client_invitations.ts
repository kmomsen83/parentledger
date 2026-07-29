/**
 * Attorney → client invitation (METHOD A).
 * Access is created only after the parent explicitly accepts for their case.
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "./callable_auth";
import { db } from "./firebase_init";

const DEFAULT_PERMISSIONS = [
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

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function normalizeEmail(raw: unknown): string {
  return trimMax(raw, 320).toLowerCase();
}

function normalizePhone(raw: unknown): string {
  const digits = String(raw ?? "").replace(/[^\d+]/g, "");
  return digits.slice(0, 32);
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
  counselCategory?: string;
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
      ...(params.counselCategory ? { counselCategory: params.counselCategory } : {}),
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
  return "An attorney";
}

async function linkAttorneyToCase(params: {
  attorneyUserId: string;
  clientUserId: string;
  caseId: string;
  invitationId: string;
  grantedPermissions: string[];
}): Promise<void> {
  const { attorneyUserId, clientUserId, caseId, invitationId, grantedPermissions } = params;
  const caseRef = db.collection("cases").doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }
  const memberIds = (caseSnap.data()?.["memberIds"] as string[] | undefined) ?? [];
  const participants = (caseSnap.data()?.["participants"] as string[] | undefined) ?? [];
  if (!memberIds.includes(clientUserId) && !participants.includes(clientUserId)) {
    throw new HttpsError(
      "permission-denied",
      "You can only authorize access for a case you belong to."
    );
  }

  const attorneyUserRef = db.collection("users").doc(attorneyUserId);
  const clientUserSnap = await db.collection("users").doc(clientUserId).get();
  const clientData = (clientUserSnap.data() ?? {}) as Record<string, unknown>;
  const clientDn = String(clientData["displayName"] ?? "").trim();
  const clientFull = [clientData["firstName"], clientData["lastName"]]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .join(" ");
  const clientEmail = String(clientData["email"] ?? "").trim();
  const clientDisplayName =
    clientDn ||
    clientFull ||
    (clientEmail.includes("@") ? clientEmail.split("@")[0] : "") ||
    "Client";

  const memberRef = caseRef.collection("members").doc(attorneyUserId);
  const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${attorneyUserId}`);
  const attorneyCaseRef = attorneyUserRef.collection("cases").doc(caseId);
  const accessId = `${attorneyUserId}_${caseId}`;
  const accessRef = db.collection("attorneyAccess").doc(accessId);

  await db.runTransaction(async (tx) => {
    tx.update(caseRef, {
      memberIds: FieldValue.arrayUnion(attorneyUserId),
      participants: FieldValue.arrayUnion(attorneyUserId),
    });
    tx.set(
      memberRef,
      {
        userId: attorneyUserId,
        joinedAt: FieldValue.serverTimestamp(),
        role: "attorney",
      },
      { merge: true }
    );
    tx.set(
      caseMemberRef,
      {
        caseId,
        userId: attorneyUserId,
        role: "attorney",
        permissions: {
          read: true,
          comment: true,
          export: true,
          write: false,
        },
        grantedPermissions,
        invitationId,
        linkedAt: FieldValue.serverTimestamp(),
        linkedByUserId: clientUserId,
      },
      { merge: true }
    );
    tx.set(
      attorneyCaseRef,
      {
        caseId,
        role: "attorney",
        status: "active",
        linkedAt: FieldValue.serverTimestamp(),
        invitationId,
        grantedPermissions,
        clientUserId,
        clientDisplayName,
        parentNamesLabel: clientDisplayName,
        accessStatus: "active",
      },
      { merge: true }
    );
    tx.set(
      accessRef,
      {
        attorneyAccessId: accessId,
        attorneyUserId,
        legalStaffUserIds: [],
        clientUserId,
        familyId: caseId,
        caseDisplayName: null,
        accessStatus: "active",
        grantedPermissions,
        allowedChildIds: [],
        allowedDateRange: null,
        invitedByUserId: attorneyUserId,
        invitationId,
        consentVersion: "attorney_client_v1",
        consentGrantedAt: FieldValue.serverTimestamp(),
        consentRevokedAt: null,
        expiresAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        schemaVersion: 1,
      },
      { merge: true }
    );
  });
}

/** Attorney invites a parent by email/phone. Does not grant access. */
export const createAttorneyClientInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(`createAttorneyClientInvitation_${uid}`);
  const attorney = await requireAttorneyUid(uid);

  const clientEmail = normalizeEmail(request.data?.clientEmail);
  const clientPhone = normalizePhone(request.data?.clientPhone);
  const message = trimMax(request.data?.message, 500);
  const caseDisplayName = trimMax(request.data?.caseDisplayName, 160);

  if (!clientEmail && !clientPhone) {
    throw new HttpsError("invalid-argument", "Client email or phone is required.");
  }

  const rawPerms = request.data?.requestedPermissions;
  let requestedPermissions: string[] = [...DEFAULT_PERMISSIONS];
  if (Array.isArray(rawPerms) && rawPerms.length > 0) {
    requestedPermissions = rawPerms
      .map((p) => trimMax(p, 64))
      .filter((p) => (DEFAULT_PERMISSIONS as readonly string[]).includes(p) || p === "manageLegalStaff");
    if (requestedPermissions.length === 0) {
      requestedPermissions = [...DEFAULT_PERMISSIONS];
    }
  }

  // Resolve existing ParentLedger parents (never auto-link).
  let resolvedClientUserId: string | null = null;
  let resolvedCaseId: string | null = null;
  if (clientEmail) {
    const byEmail = await db.collection("users").where("email", "==", clientEmail).limit(5).get();
    for (const doc of byEmail.docs) {
      const d = doc.data();
      if (String(d["role"] ?? "parent").toLowerCase() === "attorney") continue;
      resolvedClientUserId = doc.id;
      const cid = String(d["caseId"] ?? "").trim();
      if (cid) resolvedCaseId = cid;
      break;
    }
  }

  const inviteRef = db.collection("attorneyClientInvitations").doc();
  const invitationId = inviteRef.id;
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);

  await inviteRef.set({
    invitationId,
    attorneyUserId: uid,
    attorneyDisplayName: attorneyDisplayName(attorney),
    firmName: trimMax(attorney["firmName"], 160) || null,
    intendedClientEmail: clientEmail || null,
    intendedClientPhone: clientPhone || null,
    clientUserId: resolvedClientUserId,
    familyId: resolvedCaseId,
    caseDisplayName: caseDisplayName || null,
    message: message || null,
    accessStatus: "pendingClientApproval",
    requestedPermissions,
    consentVersion: "attorney_client_v1",
    invitedByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    expiresAt,
    respondedAt: null,
    schemaVersion: 1,
  });

  if (resolvedClientUserId) {
    await notifyUser({
      userId: resolvedClientUserId,
      type: "attorney_access_request",
      title: "Attorney access request",
      body: `${attorneyDisplayName(attorney)} is requesting permission to review your ParentLedger records. Review and grant or deny access.`,
      caseId: resolvedCaseId || "",
      metadata: {
        invitationId,
        attorneyUserId: uid,
      },
    });
  }

  await writeAudit("attorney_client_invitation_created", {
    actorUserId: uid,
    invitationId,
    clientEmail: clientEmail || null,
    clientPhone: clientPhone || null,
    resolvedClientUserId,
    familyId: resolvedCaseId,
  });

  return {
    ok: true,
    invitationId,
    accessStatus: "pendingClientApproval",
    clientMatched: Boolean(resolvedClientUserId),
  };
});

/** Parent grants or denies an attorney client invitation for their own case. */
export const respondAttorneyClientInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(`respondAttorneyClientInvitation_${uid}`);

  const invitationId = trimMax(request.data?.invitationId, 128);
  const decision = trimMax(request.data?.decision, 32).toLowerCase();
  if (!invitationId) {
    throw new HttpsError("invalid-argument", "invitationId is required.");
  }
  if (decision !== "accept" && decision !== "decline") {
    throw new HttpsError("invalid-argument", "decision must be accept or decline.");
  }

  const userSnap = await db.collection("users").doc(uid).get();
  const userData = (userSnap.data() ?? {}) as Record<string, unknown>;
  const role = String(userData["role"] ?? "parent").toLowerCase();
  if (role === "attorney") {
    throw new HttpsError("permission-denied", "Parents authorize attorney access.");
  }
  const caseId = String(userData["caseId"] ?? "").trim();
  if (!caseId) {
    throw new HttpsError(
      "failed-precondition",
      "Join or create your ParentLedger case before authorizing an attorney."
    );
  }

  const inviteRef = db.collection("attorneyClientInvitations").doc(invitationId);
  const inviteSnap = await inviteRef.get();
  if (!inviteSnap.exists) {
    throw new HttpsError("not-found", "Invitation not found.");
  }
  const invite = inviteSnap.data() as Record<string, unknown>;
  if (String(invite["accessStatus"] ?? "") !== "pendingClientApproval") {
    throw new HttpsError("failed-precondition", "This invitation is no longer pending.");
  }

  const expiresAt = invite["expiresAt"] as { toDate?: () => Date } | undefined;
  if (expiresAt?.toDate && expiresAt.toDate().getTime() <= Date.now()) {
    await inviteRef.set(
      { accessStatus: "expired", updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    throw new HttpsError("failed-precondition", "This invitation has expired.");
  }

  const authEmail = normalizeEmail(request.auth?.token?.email ?? userData["email"]);
  const authPhone = normalizePhone(request.auth?.token?.phone_number ?? userData["phone"]);
  const intendedEmail = normalizeEmail(invite["intendedClientEmail"]);
  const intendedPhone = normalizePhone(invite["intendedClientPhone"]);
  const intendedUid = String(invite["clientUserId"] ?? "").trim();

  const matches =
    (intendedUid && intendedUid === uid) ||
    (intendedEmail && authEmail && intendedEmail === authEmail) ||
    (intendedPhone && authPhone && intendedPhone === authPhone);

  if (!matches) {
    throw new HttpsError("permission-denied", "This invitation is not addressed to you.");
  }

  const attorneyUserId = String(invite["attorneyUserId"] ?? "").trim();
  if (!attorneyUserId) {
    throw new HttpsError("failed-precondition", "Invalid invitation.");
  }

  if (decision === "decline") {
    await inviteRef.set(
      {
        accessStatus: "declined",
        clientUserId: uid,
        familyId: caseId,
        respondedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    await notifyUser({
      userId: attorneyUserId,
      type: "attorney_access_declined",
      title: "Client declined access",
      body: "A client declined your ParentLedger access request.",
      caseId,
      counselCategory: "activity",
      metadata: { invitationId },
    });
    await writeAudit("attorney_client_invitation_declined", {
      actorUserId: uid,
      invitationId,
      attorneyUserId,
      familyId: caseId,
    });
    return { ok: true, accessStatus: "declined" };
  }

  const grantedPermissions = Array.isArray(invite["requestedPermissions"])
    ? (invite["requestedPermissions"] as unknown[]).map((p) => trimMax(p, 64))
    : [...DEFAULT_PERMISSIONS];

  await linkAttorneyToCase({
    attorneyUserId,
    clientUserId: uid,
    caseId,
    invitationId,
    grantedPermissions,
  });

  await inviteRef.set(
    {
      accessStatus: "active",
      clientUserId: uid,
      familyId: caseId,
      respondedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      consentGrantedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await notifyUser({
    userId: attorneyUserId,
    type: "attorney_access_granted",
    title: "Client authorized access",
    body: "A client granted you access to review their ParentLedger case records.",
    caseId,
    counselCategory: "activity",
    metadata: { invitationId },
  });

  await writeAudit("attorney_access_granted", {
    actorUserId: uid,
    invitationId,
    attorneyUserId,
    familyId: caseId,
    grantedPermissions,
  });

  return { ok: true, accessStatus: "active", caseId };
});

/** Attorney cancels a pending client invitation. */
export const cancelAttorneyClientInvitation = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(`cancelAttorneyClientInvitation_${uid}`);
  await requireAttorneyUid(uid);

  const invitationId = trimMax(request.data?.invitationId, 128);
  if (!invitationId) {
    throw new HttpsError("invalid-argument", "invitationId is required.");
  }

  const inviteRef = db.collection("attorneyClientInvitations").doc(invitationId);
  const snap = await inviteRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invitation not found.");
  }
  const data = snap.data() as Record<string, unknown>;
  if (String(data["attorneyUserId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your invitation.");
  }
  if (String(data["accessStatus"] ?? "") !== "pendingClientApproval") {
    throw new HttpsError("failed-precondition", "Only pending invitations can be canceled.");
  }

  await inviteRef.set(
    {
      accessStatus: "revoked",
      updatedAt: FieldValue.serverTimestamp(),
      consentRevokedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAudit("attorney_client_invitation_canceled", {
    actorUserId: uid,
    invitationId,
  });

  return { ok: true, accessStatus: "revoked" };
});
