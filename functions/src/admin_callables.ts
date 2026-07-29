/**
 * Admin-only callables — subscription grants, user management, audit trail.
 * Requires Firebase Auth custom claim `{ admin: true }`.
 */
import * as admin from "firebase-admin";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "./firebase_init";
import { requireAuthUid } from "./callable_auth";
import { performFullAccountDeletion } from "./account_deletion";
import {
  connectCoParentToCase,
  disconnectCoParentFromCase,
} from "./case_connections";
import { commitCaseLedgerEvent } from "./case_event_ledger";

const PARENT_PRO_FLAGS = {
  messagingFull: true,
  exportsFull: true,
  reportsFull: true,
  aiToolsFull: true,
  timelineHistoryFull: true,
};

const PARENT_FREE_FLAGS = {
  messagingFull: false,
  exportsFull: false,
  reportsFull: false,
  aiToolsFull: false,
  timelineHistoryFull: false,
};

const COUNSEL_FLAGS = {
  counselWorkspace: true,
  messagingFull: true,
  exportsFull: true,
  reportsFull: true,
  aiToolsFull: true,
  timelineHistoryFull: true,
};

function requireAdminUid(request: {
  auth?: { uid: string; token?: Record<string, unknown> };
}): string {
  const uid = requireAuthUid(request);
  if (request.auth?.token?.["admin"] !== true) {
    throw new HttpsError("permission-denied", "Admin access required.");
  }
  return uid;
}

async function writeAdminAudit(
  adminUid: string,
  action: string,
  targetUid: string,
  details: Record<string, unknown> = {}
): Promise<void> {
  await db.collection("adminAuditLog").add({
    adminUid,
    action,
    targetUid,
    details,
    createdAt: FieldValue.serverTimestamp(),
  });
}

function trimQuery(raw: unknown, max = 120): string {
  return String(raw ?? "").trim().slice(0, max);
}

function phoneSearchVariants(query: string): string[] {
  const variants = new Set<string>();
  const trimmed = query.trim();
  if (trimmed) variants.add(trimmed);

  const digits = trimmed.replace(/[^0-9]/g, "");
  if (digits.length >= 10) {
    const last10 = digits.slice(-10);
    variants.add(`+1${last10}`);
    variants.add(`+${digits}`);
    variants.add(last10);
    if (digits.length === 11 && digits.startsWith("1")) {
      variants.add(`+${digits}`);
    }
  }
  return [...variants].filter(Boolean);
}

function userSummary(
  uid: string,
  data: Record<string, unknown> | undefined
): Record<string, unknown> {
  const d = data ?? {};
  return {
    uid,
    firstName: d["firstName"] ?? null,
    lastName: d["lastName"] ?? null,
    fullName: d["fullName"] ?? null,
    email: d["email"] ?? null,
    phone: d["phone"] ?? null,
    role: d["role"] ?? "parent",
    accountType: d["accountType"] ?? null,
    onboardingStep: d["onboardingStep"] ?? null,
    isPremium: d["isPremium"] === true,
    subscriptionTier: d["subscriptionTier"] ?? "free",
    subscriptionStatus: d["subscriptionStatus"] ?? null,
    accessLevel: d["accessLevel"] ?? "free",
    premiumSource: d["premiumSource"] ?? null,
    premiumExpiresAt: d["premiumExpiresAt"] ?? null,
    disabled: d["disabled"] === true,
    hasCoParent: d["hasCoParent"] === true,
    freeTrialUsed: d["freeTrialUsed"] === true,
    adminGrantNote: d["adminGrantNote"] ?? null,
    entitlementFlags: d["entitlementFlags"] ?? null,
    organizationId: d["organizationId"] ?? null,
    rcLastEventType: d["rcLastEventType"] ?? null,
    rcLastEventId: d["rcLastEventId"] ?? null,
    fcmTokenCount: Array.isArray(d["fcmTokens"])
      ? (d["fcmTokens"] as unknown[]).filter((t) => String(t ?? "").trim().length > 10)
          .length
      : 0,
    fcmPlatform: d["fcmPlatform"] ?? null,
    fcmTokenUpdatedAt: d["fcmTokenUpdatedAt"] ?? null,
    caseId: d["caseId"] ?? null,
    createdAt: d["createdAt"] ?? null,
    updatedAt: d["updatedAt"] ?? null,
    // Attorney verification / firm fields (harmless for parents; null when absent).
    firmName: d["firmName"] ?? null,
    workEmail: d["workEmail"] ?? d["attorneyEmail"] ?? null,
    workPhone: d["workPhone"] ?? null,
    officeAddress: d["officeAddress"] ?? d["address"] ?? d["firmAddress"] ?? null,
    barNumber: d["barNumber"] ?? null,
    barState: d["barState"] ?? d["jurisdiction"] ?? null,
    barStatus: d["barStatus"] ?? null,
    jurisdictionStates: d["jurisdictionStates"] ?? null,
    verificationStatus: d["verificationStatus"] ?? null,
    verificationSubmittedAt: d["verificationSubmittedAt"] ?? null,
    verificationReviewedAt: d["verificationReviewedAt"] ?? null,
    verificationReviewedBy: d["verificationReviewedBy"] ?? null,
    verificationNotes: d["verificationNotes"] ?? null,
    accountStatus: d["accountStatus"] ?? null,
  };
}

async function loadUserOrThrow(targetUid: string) {
  const ref = db.collection("users").doc(targetUid);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "User not found.");
  }
  return { ref, data: (snap.data() ?? {}) as Record<string, unknown> };
}

/** Search users by uid, email prefix, phone, or name. */
export const adminSearchUsers = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const query = trimQuery(request.data?.query, 160);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 50)
      : 25;

  if (!query) {
    throw new HttpsError("invalid-argument", "query is required.");
  }

  const results: Record<string, unknown>[] = [];
  const seen = new Set<string>();

  const pushDoc = (id: string, data: Record<string, unknown> | undefined) => {
    if (seen.has(id) || results.length >= limit) return;
    seen.add(id);
    results.push(userSummary(id, data));
  };

  // Exact UID lookup.
  if (query.length >= 20 && query.length <= 128 && !query.includes(" ")) {
    const direct = await db.collection("users").doc(query).get();
    if (direct.exists) {
      pushDoc(direct.id, direct.data() as Record<string, unknown>);
    }
  }

  const lower = query.toLowerCase();

  const emailSnap = await db
    .collection("users")
    .where("email", ">=", lower)
    .where("email", "<=", lower + "\uf8ff")
    .limit(limit)
    .get();
  for (const doc of emailSnap.docs) {
    pushDoc(doc.id, doc.data() as Record<string, unknown>);
  }

  const phoneVariants = phoneSearchVariants(query);
  for (const phone of phoneVariants) {
    if (results.length >= limit) break;
    const phoneSnap = await db
      .collection("users")
      .where("phone", "==", phone)
      .limit(limit)
      .get();
    for (const doc of phoneSnap.docs) {
      pushDoc(doc.id, doc.data() as Record<string, unknown>);
    }
  }

  const nameParts = query.split(/\s+/).filter(Boolean);
  if (nameParts.length === 1) {
    const firstSnap = await db
      .collection("users")
      .where("firstName", ">=", nameParts[0])
      .where("firstName", "<=", nameParts[0] + "\uf8ff")
      .limit(limit)
      .get();
    for (const doc of firstSnap.docs) {
      pushDoc(doc.id, doc.data() as Record<string, unknown>);
    }
    const lastSnap = await db
      .collection("users")
      .where("lastName", ">=", nameParts[0])
      .where("lastName", "<=", nameParts[0] + "\uf8ff")
      .limit(limit)
      .get();
    for (const doc of lastSnap.docs) {
      pushDoc(doc.id, doc.data() as Record<string, unknown>);
    }
  } else if (nameParts.length >= 2) {
    const first = nameParts[0];
    const last = nameParts.slice(1).join(" ");
    const comboSnap = await db
      .collection("users")
      .where("firstName", "==", first)
      .where("lastName", "==", last)
      .limit(limit)
      .get();
    for (const doc of comboSnap.docs) {
      pushDoc(doc.id, doc.data() as Record<string, unknown>);
    }
  }

  await writeAdminAudit(adminUid, "search_users", "", { query, count: results.length });
  return { users: results };
});

function displayNameFromUser(data: Record<string, unknown> | undefined): string {
  const d = data ?? {};
  const dn = String(d["displayName"] ?? "").trim();
  if (dn) return dn;
  const full = [d["firstName"], d["lastName"]]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .join(" ");
  return full || "Unnamed";
}

function isAttorneyRole(role: string): boolean {
  const r = role.toLowerCase();
  return r === "attorney" || r === "third_party" || r === "counsel";
}

async function connectionPersonFromUid(
  memberUid: string,
  linkData: Record<string, unknown> | undefined,
  userData: Record<string, unknown> | undefined
): Promise<Record<string, unknown>> {
  const ud = userData ?? {};
  const link = linkData ?? {};
  const role = String(link["role"] ?? ud["role"] ?? "parent");
  const person: Record<string, unknown> = {
    uid: memberUid,
    firstName: ud["firstName"] ?? null,
    lastName: ud["lastName"] ?? null,
    displayName: displayNameFromUser(ud),
    email: ud["email"] ?? null,
    phone: ud["phone"] ?? null,
    role,
    permissions: (link["permissions"] as Record<string, unknown> | undefined) ?? null,
    linkedAt: link["linkedAt"] ?? link["joinedAt"] ?? null,
  };

  if (!person["phone"] || !person["email"]) {
    try {
      const authUser = await admin.auth().getUser(memberUid);
      if (!person["phone"] && authUser.phoneNumber) {
        person["phone"] = authUser.phoneNumber;
      }
      if (!person["email"] && authUser.email) {
        person["email"] = authUser.email;
      }
    } catch {
      // Auth record may be missing for deleted accounts.
    }
  }

  return person;
}

/** All matter IDs for a user — profile field, membership links, and counsel client list. */
async function resolveUserCaseIds(
  targetUid: string,
  userData: Record<string, unknown>
): Promise<string[]> {
  const caseIds = new Set<string>();

  const fromProfile = String(userData["caseId"] ?? "").trim();
  if (fromProfile) caseIds.add(fromProfile);

  const mergeFrom = String(userData["mergeFromCaseId"] ?? "").trim();
  if (mergeFrom) caseIds.add(mergeFrom);

  const linkSnap = await db
    .collection("caseMembers")
    .where("userId", "==", targetUid)
    .limit(25)
    .get();
  for (const doc of linkSnap.docs) {
    const cid = String((doc.data() as Record<string, unknown>)["caseId"] ?? "").trim();
    if (cid) caseIds.add(cid);
  }

  const counselSnap = await db
    .collection("users")
    .doc(targetUid)
    .collection("cases")
    .limit(25)
    .get();
  for (const doc of counselSnap.docs) {
    const d = doc.data() as Record<string, unknown>;
    const cid = String(d["caseId"] ?? doc.id).trim();
    if (cid) caseIds.add(cid);
  }

  return [...caseIds];
}

async function resolveCaseConnections(
  targetUid: string,
  caseId: string
): Promise<{
  coParents: Record<string, unknown>[];
  attorneys: Record<string, unknown>[];
}> {
  const caseSnap = await db.collection("cases").doc(caseId).get();
  const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
  const memberIds = (caseData["memberIds"] as string[] | undefined) ?? [];
  const participants = (caseData["participants"] as string[] | undefined) ?? [];
  const parents = (caseData["parents"] as string[] | undefined) ?? [];

  const allUids = new Set<string>([
    ...memberIds,
    ...participants,
    ...parents,
  ]);

  const linkSnap = await db
    .collection("caseMembers")
    .where("caseId", "==", caseId)
    .get();
  const linkByUid = new Map<string, Record<string, unknown>>();
  for (const doc of linkSnap.docs) {
    const d = doc.data() as Record<string, unknown>;
    const uid = String(d["userId"] ?? "").trim();
    if (uid) {
      linkByUid.set(uid, d);
      allUids.add(uid);
    }
  }

  for (const uid of memberIds) {
    const linkDoc = await db.collection("caseMembers").doc(`${caseId}_${uid}`).get();
    if (linkDoc.exists) {
      linkByUid.set(uid, (linkDoc.data() ?? {}) as Record<string, unknown>);
      allUids.add(uid);
    }
  }

  const membersSubSnap = await db
    .collection("cases")
    .doc(caseId)
    .collection("members")
    .get();
  for (const doc of membersSubSnap.docs) {
    const d = (doc.data() ?? {}) as Record<string, unknown>;
    const uid = String(d["userId"] ?? doc.id).trim();
    if (!uid) continue;
    allUids.add(uid);
    if (!linkByUid.has(uid)) {
      linkByUid.set(uid, d);
    }
  }

  const coParents: Record<string, unknown>[] = [];
  const attorneys: Record<string, unknown>[] = [];

  for (const uid of allUids) {
    if (!uid || uid === targetUid) continue;
    const userSnap = await db.collection("users").doc(uid).get();
    const ud = userSnap.exists
      ? ((userSnap.data() ?? {}) as Record<string, unknown>)
      : undefined;
    const person = await connectionPersonFromUid(uid, linkByUid.get(uid), ud);
    if (isAttorneyRole(String(person["role"] ?? ""))) {
      attorneys.push(person);
    } else {
      coParents.push(person);
    }
  }

  return { coParents, attorneys };
}

async function resolvePendingInvites(
  targetUid: string,
  caseId: string
): Promise<Record<string, unknown>[]> {
  const pending: Record<string, unknown>[] = [];

  const caseInvSnap = await db
    .collection("caseInvites")
    .where("fromUserId", "==", targetUid)
    .where("caseId", "==", caseId)
    .where("status", "==", "pending")
    .limit(10)
    .get();
  for (const doc of caseInvSnap.docs) {
    const d = doc.data();
    pending.push({
      type: "caseInvite",
      id: doc.id,
      role: d["role"] ?? "coparent",
      toPhone: d["toPhone"] ?? null,
      toEmail: d["toEmail"] ?? null,
      status: d["status"] ?? "pending",
      expiresAt: d["expiresAt"] ?? null,
    });
  }

  const coSnap = await db
    .collection("coparentInvites")
    .where("senderUid", "==", targetUid)
    .where("caseId", "==", caseId)
    .where("status", "==", "pending")
    .limit(10)
    .get();
  for (const doc of coSnap.docs) {
    const d = doc.data();
    pending.push({
      type: "coparentInvite",
      id: doc.id,
      role: "coparent",
      recipientPhone: d["recipientPhone"] ?? null,
      status: d["status"] ?? "pending",
      expiresAt: d["expiresAt"] ?? null,
    });
  }

  return pending;
}

/** Attorney accounts: client matters linked via users/{uid}/cases. */
async function resolveAttorneyClientCases(
  attorneyUid: string
): Promise<Record<string, unknown>[]> {
  const snap = await db.collection("users").doc(attorneyUid).collection("cases").get();
  const rows: Record<string, unknown>[] = [];

  for (const doc of snap.docs) {
    const d = doc.data() as Record<string, unknown>;
    const caseId = String(d["caseId"] ?? doc.id).trim();
    if (!caseId) continue;

    const { coParents } = await resolveCaseConnections(attorneyUid, caseId);
    rows.push({
      caseId,
      status: d["status"] ?? "active",
      accessStatus: d["accessStatus"] ?? d["status"] ?? "active",
      linkedAt: d["linkedAt"] ?? null,
      clientUserId: d["clientUserId"] ?? null,
      invitationId: d["invitationId"] ?? null,
      clients: coParents,
    });
  }

  return rows;
}

async function resolveAttorneyClientInvitations(
  attorneyUid: string
): Promise<Record<string, unknown>[]> {
  const snap = await db
    .collection("attorneyClientInvitations")
    .where("attorneyUserId", "==", attorneyUid)
    .orderBy("createdAt", "desc")
    .limit(40)
    .get();
  return snap.docs.map((doc) => {
    const d = doc.data() as Record<string, unknown>;
    return {
      invitationId: doc.id,
      accessStatus: d["accessStatus"] ?? null,
      intendedClientEmail: d["intendedClientEmail"] ?? null,
      intendedClientPhone: d["intendedClientPhone"] ?? null,
      clientUserId: d["clientUserId"] ?? null,
      familyId: d["familyId"] ?? null,
      caseDisplayName: d["caseDisplayName"] ?? null,
      createdAt: d["createdAt"] ?? null,
      respondedAt: d["respondedAt"] ?? null,
    };
  });
}

const DEFAULT_ATTORNEY_PERMISSIONS = [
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
];

/** Full user profile for admin detail panel. */
export const adminGetUser = onCall(async (request) => {
  requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { data } = await loadUserOrThrow(targetUid);
  let authRecord: Record<string, unknown> | null = null;
  try {
    const authUser = await admin.auth().getUser(targetUid);
    authRecord = {
      phoneNumber: authUser.phoneNumber ?? null,
      email: authUser.email ?? null,
      disabled: authUser.disabled,
      creationTime: authUser.metadata.creationTime,
      lastSignInTime: authUser.metadata.lastSignInTime,
      customClaims: authUser.customClaims ?? {},
    };
  } catch {
    authRecord = null;
  }

  const userRole = String(data["role"] ?? "parent").toLowerCase();
  const resolvedCaseIds = await resolveUserCaseIds(targetUid, data);
  const primaryCaseId =
    String(data["caseId"] ?? "").trim() || resolvedCaseIds[0] || "";

  const coParentByUid = new Map<string, Record<string, unknown>>();
  const attorneyByUid = new Map<string, Record<string, unknown>>();
  const pendingInvites: Record<string, unknown>[] = [];
  const linkedCases: Record<string, unknown>[] = [];
  const seenInviteKeys = new Set<string>();

  for (const caseId of resolvedCaseIds) {
    const connections = await resolveCaseConnections(targetUid, caseId);
    for (const person of connections.coParents) {
      const uid = String(person["uid"] ?? "");
      if (uid && !coParentByUid.has(uid)) coParentByUid.set(uid, person);
    }
    for (const person of connections.attorneys) {
      const uid = String(person["uid"] ?? "");
      if (uid && !attorneyByUid.has(uid)) attorneyByUid.set(uid, person);
    }
    linkedCases.push({
      caseId,
      coParentCount: connections.coParents.length,
      attorneyCount: connections.attorneys.length,
    });

    const invites = await resolvePendingInvites(targetUid, caseId);
    for (const inv of invites) {
      const key = `${inv["type"]}:${inv["id"]}`;
      if (seenInviteKeys.has(key)) continue;
      seenInviteKeys.add(key);
      pendingInvites.push({ ...inv, caseId });
    }
  }

  const coParents = [...coParentByUid.values()];
  const attorneys = [...attorneyByUid.values()];
  let attorneyClientCases: Record<string, unknown>[] = [];

  let attorneyClientInvitations: Record<string, unknown>[] = [];
  if (userRole === "attorney") {
    attorneyClientCases = await resolveAttorneyClientCases(targetUid);
    try {
      attorneyClientInvitations = await resolveAttorneyClientInvitations(targetUid);
    } catch (e) {
      console.error("resolveAttorneyClientInvitations", e);
      attorneyClientInvitations = [];
    }
  }

  const caseMembers = [...coParents, ...attorneys];

  return {
    user: {
      ...userSummary(targetUid, data),
      caseId: primaryCaseId || null,
      resolvedCaseIds,
      hasCoParent: data["hasCoParent"] === true || coParents.length > 0,
      hasAttorney: attorneys.length > 0,
    },
    auth: authRecord,
    connections: {
      coParents,
      attorneys,
      pendingInvites,
      attorneyClientCases,
      attorneyClientInvitations,
      linkedCases,
      isSoloParent: resolvedCaseIds.length > 0 && coParents.length === 0,
    },
    caseMembers,
  };
});

/** Grant lifetime ParentLedger Pro (server-side; survives RevenueCat downgrades). */
export const adminGrantLifetime = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role === "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "Attorney accounts use counsel tier — use adminGrantAttorneyPro instead."
    );
  }

  await ref.set(
    {
      isPremium: true,
      subscriptionTier: "pro",
      subscriptionStatus: "active",
      accessLevel: "lifetime",
      premiumSource: "admin",
      premiumUpdatedAt: FieldValue.serverTimestamp(),
      premiumExpiresAt: FieldValue.delete(),
      entitlementFlags: PARENT_PRO_FLAGS,
      adminGrantNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "grant_lifetime", targetUid, { note });
  return { ok: true };
});

/** Comp one free month of Pro (30 days from now, or extends existing expiry). */
export const adminGrantFreeMonth = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role === "attorney") {
    throw new HttpsError("failed-precondition", "Use adminGrantAttorneyPro for attorneys.");
  }

  const now = Date.now();
  const monthMs = 30 * 24 * 60 * 60 * 1000;
  let expiresMs = now + monthMs;
  const existing = data["premiumExpiresAt"];
  if (existing instanceof Timestamp) {
    expiresMs = Math.max(existing.toMillis(), now) + monthMs;
  }

  await ref.set(
    {
      isPremium: true,
      subscriptionTier: "pro",
      subscriptionStatus: "active",
      accessLevel: "subscription",
      premiumSource: "admin",
      premiumUpdatedAt: FieldValue.serverTimestamp(),
      premiumExpiresAt: Timestamp.fromMillis(expiresMs),
      entitlementFlags: PARENT_PRO_FLAGS,
      adminGrantNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "grant_free_month", targetUid, {
    note,
    premiumExpiresAt: expiresMs,
  });
  return { ok: true, premiumExpiresAt: expiresMs };
});

/** Ensure Counsel Pro (complimentary attorney_pro) tier and flags. */
export const adminGrantAttorneyPro = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  const firmName = trimQuery(request.data?.firmName, 160);
  const provisionFirm = request.data?.provisionFirm === true;
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);

  const patch: Record<string, unknown> = {
    role: "attorney",
    accountType: "attorney",
    subscriptionTier: "attorney_pro",
    subscriptionStatus: "active",
    accessLevel: "attorney",
    isPremium: false,
    premiumSource: FieldValue.delete(),
    premiumExpiresAt: FieldValue.delete(),
    entitlementFlags: COUNSEL_FLAGS,
    adminGrantNote: note || null,
    // Admin-granted counsel is treated as verified for portal continuity.
    verificationStatus: "approved",
    barStatus: "active",
    accountStatus: "active",
    verificationReviewedAt: FieldValue.serverTimestamp(),
    verificationReviewedBy: adminUid,
    verificationNotes: note || "Approved via adminGrantAttorneyPro (Counsel Pro)",
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (firmName) {
    patch["firmName"] = firmName;
  }

  await ref.set(patch, { merge: true });

  let organizationId = String(data["organizationId"] ?? "").trim();
  let firmCreated = false;
  if ((provisionFirm || firmName) && !organizationId) {
    const orgRef = db.collection("attorneyOrganizations").doc();
    organizationId = orgRef.id;
    const displayName =
      firmName ||
      String(data["firmName"] ?? "").trim() ||
      "My firm";
    const batch = db.batch();
    batch.set(orgRef, {
      organizationId,
      displayName,
      createdByUserId: targetUid,
      status: "active",
      schemaVersion: 1,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(orgRef.collection("members").doc(targetUid), {
      userId: targetUid,
      organizationId,
      role: "firm_admin",
      status: "active",
      teamPermissions: [],
      displayName:
        [data["firstName"], data["lastName"]].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ") ||
        String(data["displayName"] ?? "").trim() ||
        "Counsel",
      email: String(data["email"] ?? "").trim().toLowerCase() || null,
      schemaVersion: 1,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(
      ref,
      {
        organizationId,
        firmName: displayName,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();
    firmCreated = true;
  }

  await writeAdminAudit(adminUid, "grant_attorney_pro", targetUid, {
    note,
    organizationId: organizationId || null,
    firmCreated,
  });
  return {
    ok: true,
    product: "Counsel Pro",
    billing: "complimentary",
    organizationId: organizationId || null,
    firmCreated,
  };
});

/**
 * Demote Counsel Pro attorney back to a free parent account.
 * Does not delete linked matter access docs — revoke case links separately if needed.
 */
export const adminRevokeCounsel = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role !== "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "User is not an attorney / Counsel Pro account."
    );
  }

  await ref.set(
    {
      role: "parent",
      accountType: "parent",
      subscriptionTier: "free",
      subscriptionStatus: "none",
      accessLevel: "free",
      isPremium: false,
      premiumSource: FieldValue.delete(),
      premiumExpiresAt: FieldValue.delete(),
      entitlementFlags: PARENT_FREE_FLAGS,
      verificationStatus: "notSubmitted",
      accountStatus: "active",
      adminRevokeNote: note || null,
      premiumUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "revoke_counsel", targetUid, { note });
  return { ok: true, role: "parent", product: "ParentLedger Free" };
});

/** Clear freeTrialUsed so the parent can receive the signup intro month again. */
export const adminResetFreeTrial = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role === "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "Counsel accounts do not use the parent signup trial."
    );
  }
  await ref.set(
    {
      freeTrialUsed: false,
      adminGrantNote: note || data["adminGrantNote"] || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "reset_free_trial", targetUid, { note });
  return { ok: true };
});

/** Read appConfig/featureFlags for ops. */
export const adminGetFeatureFlags = onCall(async (request) => {
  requireAdminUid(request);
  const snap = await db.collection("appConfig").doc("featureFlags").get();
  const flags = (snap.data() ?? {}) as Record<string, unknown>;
  return { flags, updatedAt: flags["updatedAt"] ?? null };
});

/** Merge boolean feature flag overrides into appConfig/featureFlags. */
export const adminSetFeatureFlags = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const note = trimQuery(request.data?.note, 500);
  const raw = request.data?.flags;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "flags object is required.");
  }
  const updates: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: adminUid,
  };
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const k = String(key || "").trim();
    if (!k || k.length > 120) continue;
    if (typeof value === "boolean") {
      updates[k] = value;
    }
  }
  // Safety: never allow production payments while sandbox is on.
  if (updates["payments_sandbox_enabled"] === true) {
    updates["payments_production_enabled"] = false;
  }
  if (updates["paymentsSandboxEnabled"] === true) {
    updates["paymentsProductionEnabled"] = false;
  }

  await db.collection("appConfig").doc("featureFlags").set(updates, { merge: true });
  await writeAdminAudit(adminUid, "set_feature_flags", "", {
    note,
    keys: Object.keys(updates).filter((k) => k !== "updatedAt" && k !== "updatedBy"),
  });
  return { ok: true };
});

/** Revoke admin-granted or comped premium (does not cancel store subscriptions). */
export const adminRevokePremium = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role === "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "Cannot revoke attorney counsel tier with this action."
    );
  }

  await ref.set(
    {
      isPremium: false,
      subscriptionTier: "free",
      subscriptionStatus: "none",
      accessLevel: "free",
      premiumSource: FieldValue.delete(),
      premiumExpiresAt: FieldValue.delete(),
      entitlementFlags: PARENT_FREE_FLAGS,
      adminRevokeNote: note || null,
      premiumUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "revoke_premium", targetUid, { note });
  return { ok: true };
});

/** Record a refund request / store refund note (App Store / Play refunds are manual). */
export const adminRecordRefund = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const amount = trimQuery(request.data?.amount, 40);
  const store = trimQuery(request.data?.store, 40);
  const note = trimQuery(request.data?.note, 2000);
  const grantComp = request.data?.grantComp === true;

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  await loadUserOrThrow(targetUid);

  await db.collection("adminRefunds").add({
    targetUid,
    amount: amount || null,
    store: store || null,
    note: note || null,
    recordedBy: adminUid,
    grantComp,
    createdAt: FieldValue.serverTimestamp(),
  });

  if (grantComp) {
    const monthMs = 30 * 24 * 60 * 60 * 1000;
    const ref = db.collection("users").doc(targetUid);
    await ref.set(
      {
        isPremium: true,
        subscriptionTier: "pro",
        subscriptionStatus: "active",
        accessLevel: "subscription",
        premiumSource: "admin_refund_comp",
        premiumUpdatedAt: FieldValue.serverTimestamp(),
        premiumExpiresAt: Timestamp.fromMillis(Date.now() + monthMs),
        entitlementFlags: PARENT_PRO_FLAGS,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  await writeAdminAudit(adminUid, "record_refund", targetUid, {
    amount,
    store,
    note,
    grantComp,
  });
  return { ok: true };
});

/** Disable or re-enable Firebase Auth + flag user doc. */
export const adminSetAccountDisabled = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const disabled = request.data?.disabled === true;
  const note = trimQuery(request.data?.note, 500);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  if (targetUid === adminUid) {
    throw new HttpsError("failed-precondition", "Cannot disable your own admin account.");
  }

  await admin.auth().updateUser(targetUid, { disabled });
  await db.collection("users").doc(targetUid).set(
    {
      disabled,
      disabledAt: disabled ? FieldValue.serverTimestamp() : FieldValue.delete(),
      disabledNote: disabled ? note || null : FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, disabled ? "disable_account" : "enable_account", targetUid, {
    note,
  });
  return { ok: true, disabled };
});

/** Health check — confirms callable auth + admin claim. */
export const adminPing = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  return {
    ok: true,
    projectId: process.env.GCLOUD_PROJECT ?? "parentledger-prod",
    adminUid,
    serverTime: Date.now(),
  };
});

/** Recent users for browse panel (no search term required). */
export const adminListRecentUsers = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
      : 40;

  let snap = await db
    .collection("users")
    .orderBy("updatedAt", "desc")
    .limit(limit)
    .get()
    .catch(() => null);

  if (!snap || snap.empty) {
    snap = await db
      .collection("users")
      .orderBy("createdAt", "desc")
      .limit(limit)
      .get();
  }

  const users = snap.docs.map((doc) =>
    userSummary(doc.id, doc.data() as Record<string, unknown>)
  );
  await writeAdminAudit(adminUid, "list_recent_users", "", { count: users.length });
  return { users };
});

/** Dashboard counts for admin home. */
export const adminGetDashboardStats = onCall(async (request) => {
  requireAdminUid(request);

  const [allSnap, parentsSnap, attorneysSnap, premiumSnap, counselSnap, pendingVerifySnap] =
    await Promise.all([
      db.collection("users").count().get(),
      db.collection("users").where("role", "==", "parent").count().get(),
      db.collection("users").where("role", "==", "attorney").count().get(),
      db.collection("users").where("isPremium", "==", true).count().get(),
      db
        .collection("users")
        .where("subscriptionTier", "==", "attorney_pro")
        .count()
        .get(),
      db
        .collection("users")
        .where("role", "==", "attorney")
        .where("verificationStatus", "==", "pending")
        .count()
        .get(),
    ]);

  return {
    totalUsers: allSnap.data().count,
    parentUsers: parentsSnap.data().count,
    attorneyUsers: attorneysSnap.data().count,
    premiumUsers: premiumSnap.data().count,
    parentProUsers: premiumSnap.data().count,
    counselProUsers: counselSnap.data().count,
    pendingAttorneyVerifications: pendingVerifySnap.data().count,
  };
});

/** Grant or revoke Firebase Auth admin custom claim. */
export const adminSetAdminClaim = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const grant = request.data?.grant === true;
  const note = trimQuery(request.data?.note, 500);

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  if (!grant && targetUid === adminUid) {
    throw new HttpsError("failed-precondition", "Cannot revoke your own admin access.");
  }

  const existing = await admin.auth().getUser(targetUid);
  const claims = { ...(existing.customClaims ?? {}) };
  if (grant) {
    claims["admin"] = true;
  } else {
    delete claims["admin"];
  }
  await admin.auth().setCustomUserClaims(targetUid, claims);

  await db.collection("users").doc(targetUid).set(
    {
      isAdmin: grant,
      adminClaimUpdatedAt: FieldValue.serverTimestamp(),
      adminClaimNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAdminAudit(adminUid, grant ? "grant_admin_claim" : "revoke_admin_claim", targetUid, {
    note,
  });
  return { ok: true, grant };
});

/** Set a custom premium expiry date (ISO string or millis). */
export const adminSetPremiumExpiry = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);
  const expiresRaw = request.data?.expiresAt;

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }

  let expiresMs: number | null = null;
  if (typeof expiresRaw === "number" && Number.isFinite(expiresRaw)) {
    expiresMs = Math.floor(expiresRaw);
  } else if (typeof expiresRaw === "string" && expiresRaw.trim()) {
    const parsed = Date.parse(expiresRaw);
    if (!Number.isFinite(parsed)) {
      throw new HttpsError("invalid-argument", "expiresAt must be a valid date.");
    }
    expiresMs = parsed;
  } else {
    throw new HttpsError("invalid-argument", "expiresAt is required.");
  }

  const { ref, data } = await loadUserOrThrow(targetUid);
  const role = String(data["role"] ?? "parent").trim().toLowerCase();
  if (role === "attorney") {
    throw new HttpsError("failed-precondition", "Attorneys do not use premium expiry.");
  }

  const lifetime = expiresMs > Date.now() + 50 * 365 * 24 * 60 * 60 * 1000;

  await ref.set(
    {
      isPremium: true,
      subscriptionTier: "pro",
      subscriptionStatus: "active",
      accessLevel: lifetime ? "lifetime" : "subscription",
      premiumSource: "admin",
      premiumUpdatedAt: FieldValue.serverTimestamp(),
      premiumExpiresAt: lifetime ? FieldValue.delete() : Timestamp.fromMillis(expiresMs),
      entitlementFlags: PARENT_PRO_FLAGS,
      adminGrantNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAdminAudit(adminUid, "set_premium_expiry", targetUid, {
    note,
    expiresAt: expiresMs,
    lifetime,
  });
  return { ok: true, expiresAt: expiresMs, lifetime };
});

/** Permanently delete a user account (admin-initiated). */
export const adminDeleteUser = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  if (targetUid === adminUid) {
    throw new HttpsError("failed-precondition", "Cannot delete your own admin account.");
  }

  await performFullAccountDeletion(targetUid);
  await writeAdminAudit(adminUid, "delete_user", targetUid, { note });
  return { ok: true };
});

/** List recorded refund entries. */
export const adminListRefunds = onCall(async (request) => {
  requireAdminUid(request);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
      : 40;

  const snap = await db
    .collection("adminRefunds")
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  const refunds = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  return { refunds };
});

/** Update basic profile fields on a user doc. */
export const adminUpdateUserProfile = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const note = trimQuery(request.data?.note, 500);

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }

  const { ref, data } = await loadUserOrThrow(targetUid);
  const updates: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
    adminProfileNote: note || null,
  };

  const firstName = trimQuery(request.data?.firstName, 80);
  const lastName = trimQuery(request.data?.lastName, 80);
  const email = trimQuery(request.data?.email, 200);
  const role = trimQuery(request.data?.role, 40).toLowerCase();
  const prevRole = String(data["role"] ?? "parent").trim().toLowerCase();

  if (firstName) updates["firstName"] = firstName;
  if (lastName) updates["lastName"] = lastName;
  if (email) updates["email"] = email;
  if (role === "parent" || role === "attorney") {
    updates["role"] = role;
    updates["accountType"] = role;
    if (role === "attorney" && prevRole !== "attorney") {
      updates["subscriptionTier"] = "attorney_pro";
      updates["subscriptionStatus"] = "active";
      updates["accessLevel"] = "attorney";
      updates["isPremium"] = false;
      updates["premiumSource"] = FieldValue.delete();
      updates["premiumExpiresAt"] = FieldValue.delete();
      updates["entitlementFlags"] = COUNSEL_FLAGS;
    }
    if (role === "parent" && prevRole === "attorney") {
      updates["subscriptionTier"] = "free";
      updates["subscriptionStatus"] = "none";
      updates["accessLevel"] = "free";
      updates["isPremium"] = false;
      updates["premiumSource"] = FieldValue.delete();
      updates["premiumExpiresAt"] = FieldValue.delete();
      updates["entitlementFlags"] = PARENT_FREE_FLAGS;
    }
  }

  await ref.set(updates, { merge: true });
  await writeAdminAudit(adminUid, "update_user_profile", targetUid, {
    note,
    fields: Object.keys(updates).filter((k) => k !== "updatedAt"),
    roleChanged: role && role !== prevRole ? { from: prevRole, to: role } : null,
  });
  return { ok: true };
});

/** Link two parent accounts on the primary parent's case (admin support tool). */
export const adminConnectCoParents = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const primaryUid = trimQuery(request.data?.primaryUid ?? request.data?.uid, 128);
  const coParentUid = trimQuery(
    request.data?.coParentUid ?? request.data?.secondaryUid,
    128
  );
  const note = trimQuery(request.data?.note, 500);

  if (!primaryUid || !coParentUid) {
    throw new HttpsError(
      "invalid-argument",
      "primaryUid and coParentUid are required."
    );
  }

  const result = await connectCoParentToCase(primaryUid, coParentUid);

  if (!result.alreadyConnected) {
    try {
      await commitCaseLedgerEvent({
        caseId: result.caseId,
        type: "admin_coparent_connected",
        actorId: adminUid,
        title: "Co-parents connected (admin)",
        description: "Support connected two parent accounts to a shared case.",
        data: {
          primaryUid,
          coParentUid,
          note: note || null,
        },
      });
    } catch (e) {
      console.error("case_events admin_coparent_connected", e);
    }
  }

  await writeAdminAudit(adminUid, "connect_coparents", primaryUid, {
    coParentUid,
    caseId: result.caseId,
    alreadyConnected: result.alreadyConnected,
    note,
  });

  return { ok: true, ...result };
});

/** Disconnect a co-parent from a shared case (admin support tool). */
export const adminDisconnectCoParents = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const caseId = trimQuery(request.data?.caseId, 128);
  const coParentUid = trimQuery(
    request.data?.coParentUid ?? request.data?.secondaryUid,
    128
  );
  const note = trimQuery(request.data?.note, 500);

  if (!caseId || !coParentUid) {
    throw new HttpsError("invalid-argument", "caseId and coParentUid are required.");
  }

  const result = await disconnectCoParentFromCase(caseId, coParentUid);

  try {
    await commitCaseLedgerEvent({
      caseId: result.caseId,
      type: "admin_coparent_disconnected",
      actorId: adminUid,
      title: "Co-parent disconnected (admin)",
      description: "Support removed a co-parent from the shared case.",
      data: {
        coParentUid,
        newCaseIdForCoParent: result.newCaseIdForCoParent,
        note: note || null,
      },
    });
  } catch (e) {
    console.error("case_events admin_coparent_disconnected", e);
  }

  await writeAdminAudit(adminUid, "disconnect_coparent", coParentUid, {
    caseId,
    newCaseIdForCoParent: result.newCaseIdForCoParent,
    note,
  });

  return { ok: true, ...result };
});

/** Recent admin audit log entries. */
export const adminListAuditLog = onCall(async (request) => {
  requireAdminUid(request);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
      : 50;

  const snap = await db
    .collection("adminAuditLog")
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  const entries = snap.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));
  return { entries };
});

/** List attorney accounts, optionally filtered by verificationStatus. */
export const adminListAttorneys = onCall(async (request) => {
  requireAdminUid(request);
  const verificationStatus = trimQuery(request.data?.verificationStatus, 40);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
      : 50;

  let query = db.collection("users").where("role", "==", "attorney");

  if (verificationStatus) {
    query = query.where("verificationStatus", "==", verificationStatus) as typeof query;
  }

  const snap = await query.limit(limit).get();
  const attorneys = snap.docs.map((doc) =>
    userSummary(doc.id, doc.data() as Record<string, unknown>)
  );
  return { attorneys };
});

/** Pending attorney verification queue. */
export const adminListPendingAttorneyVerifications = onCall(async (request) => {
  requireAdminUid(request);
  const limitRaw = request.data?.limit;
  const limit =
    typeof limitRaw === "number" && Number.isFinite(limitRaw)
      ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
      : 50;

  const snap = await db
    .collection("users")
    .where("role", "==", "attorney")
    .where("verificationStatus", "==", "pending")
    .limit(limit)
    .get();

  const attorneys = snap.docs.map((doc) =>
    userSummary(doc.id, doc.data() as Record<string, unknown>)
  );
  return { attorneys };
});

/**
 * Admin links an attorney to a parent's case (support assist).
 * Prefer client consent flows; use when both parties confirm off-platform.
 */
export const adminLinkAttorneyToCase = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const attorneyUid = trimQuery(request.data?.attorneyUid, 128);
  const parentUid = trimQuery(request.data?.parentUid, 128);
  let caseId = trimQuery(request.data?.caseId, 128);
  const note = trimQuery(request.data?.note, 500);

  if (!attorneyUid) {
    throw new HttpsError("invalid-argument", "attorneyUid is required.");
  }
  if (!parentUid && !caseId) {
    throw new HttpsError("invalid-argument", "parentUid or caseId is required.");
  }

  const attorney = await loadUserOrThrow(attorneyUid);
  if (String(attorney.data["role"] ?? "").toLowerCase() !== "attorney") {
    throw new HttpsError("failed-precondition", "Target user is not an attorney.");
  }

  let clientUserId = parentUid;
  if (!caseId) {
    const parent = await loadUserOrThrow(parentUid);
    caseId = String(parent.data["caseId"] ?? "").trim();
    if (!caseId) {
      throw new HttpsError("failed-precondition", "Parent has no caseId.");
    }
  }
  if (!clientUserId) {
    // Resolve a parent participant on the case for consent metadata.
    const caseSnap = await db.collection("cases").doc(caseId).get();
    const members =
      (caseSnap.data()?.["memberIds"] as string[] | undefined) ?? [];
    for (const mid of members) {
      const m = await db.collection("users").doc(mid).get();
      const role = String(m.data()?.["role"] ?? "parent").toLowerCase();
      if (role !== "attorney") {
        clientUserId = mid;
        break;
      }
    }
  }
  if (!clientUserId) {
    throw new HttpsError("failed-precondition", "Could not resolve a parent on the case.");
  }

  const invitationId = `admin_link_${Date.now()}`;
  const accessId = `${attorneyUid}_${caseId}`;
  const caseRef = db.collection("cases").doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }

  await db.runTransaction(async (tx) => {
    tx.update(caseRef, {
      memberIds: FieldValue.arrayUnion(attorneyUid),
      participants: FieldValue.arrayUnion(attorneyUid),
    });
    tx.set(
      caseRef.collection("members").doc(attorneyUid),
      {
        userId: attorneyUid,
        joinedAt: FieldValue.serverTimestamp(),
        role: "attorney",
      },
      { merge: true }
    );
    tx.set(
      db.collection("caseMembers").doc(`${caseId}_${attorneyUid}`),
      {
        caseId,
        userId: attorneyUid,
        role: "attorney",
        permissions: { read: true, comment: true, export: true, write: false },
        grantedPermissions: DEFAULT_ATTORNEY_PERMISSIONS,
        invitationId,
        linkedAt: FieldValue.serverTimestamp(),
        linkedByUserId: adminUid,
        linkSource: "admin_link",
      },
      { merge: true }
    );
    tx.set(
      db.collection("users").doc(attorneyUid).collection("cases").doc(caseId),
      {
        caseId,
        role: "attorney",
        status: "active",
        accessStatus: "active",
        linkedAt: FieldValue.serverTimestamp(),
        invitationId,
        grantedPermissions: DEFAULT_ATTORNEY_PERMISSIONS,
        clientUserId,
        linkSource: "admin_link",
      },
      { merge: true }
    );
    tx.set(
      db.collection("attorneyAccess").doc(accessId),
      {
        attorneyAccessId: accessId,
        attorneyUserId: attorneyUid,
        legalStaffUserIds: [],
        clientUserId,
        familyId: caseId,
        accessStatus: "active",
        grantedPermissions: DEFAULT_ATTORNEY_PERMISSIONS,
        allowedChildIds: [],
        allowedDateRange: null,
        invitedByUserId: adminUid,
        invitationId,
        consentVersion: "admin_assist_v1",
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

  await writeAdminAudit(adminUid, "link_attorney_case", attorneyUid, {
    caseId,
    parentUid: clientUserId,
    note: note || null,
  });

  return { ok: true, caseId, attorneyUid, clientUserId, accessId };
});

/** Admin revokes attorney access to a case immediately. */
export const adminUnlinkAttorneyFromCase = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const attorneyUid = trimQuery(request.data?.attorneyUid, 128);
  const caseId = trimQuery(request.data?.caseId, 128);
  const note = trimQuery(request.data?.note, 500);

  if (!attorneyUid || !caseId) {
    throw new HttpsError("invalid-argument", "attorneyUid and caseId are required.");
  }

  const accessId = `${attorneyUid}_${caseId}`;
  const caseRef = db.collection("cases").doc(caseId);
  const batch = db.batch();

  batch.set(
    caseRef,
    {
      memberIds: FieldValue.arrayRemove(attorneyUid),
      participants: FieldValue.arrayRemove(attorneyUid),
    },
    { merge: true }
  );
  batch.delete(caseRef.collection("members").doc(attorneyUid));
  batch.delete(db.collection("caseMembers").doc(`${caseId}_${attorneyUid}`));
  batch.delete(db.collection("users").doc(attorneyUid).collection("cases").doc(caseId));
  batch.set(
    db.collection("attorneyAccess").doc(accessId),
    {
      accessStatus: "revoked",
      consentRevokedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      revokedByUserId: adminUid,
      revokeNote: note || null,
    },
    { merge: true }
  );

  await batch.commit();

  await writeAdminAudit(adminUid, "unlink_attorney_case", attorneyUid, {
    caseId,
    note: note || null,
  });

  await db.collection("auditEvents").add({
    event: "attorney_access_revoked",
    actorUserId: adminUid,
    attorneyUserId: attorneyUid,
    familyId: caseId,
    note: note || null,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: 1,
  });

  return { ok: true, caseId, attorneyUid };
});

/** Ops: inspect FCM token registration for a user. */
export const adminGetPushStatus = onCall(async (request) => {
  requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  const { data } = await loadUserOrThrow(targetUid);
  const tokens = Array.isArray(data["fcmTokens"])
    ? (data["fcmTokens"] as unknown[])
        .map((t) => String(t ?? "").trim())
        .filter((t) => t.length > 10)
    : [];
  return {
    uid: targetUid,
    tokenCount: tokens.length,
    tokenPreviews: tokens.map((t) => `${t.slice(0, 8)}…${t.slice(-4)}`),
    fcmPlatform: data["fcmPlatform"] ?? null,
    fcmTokenUpdatedAt: data["fcmTokenUpdatedAt"] ?? null,
  };
});

/** Ops: send a test phone notification to a user's registered devices. */
export const adminSendTestPush = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  const title = trimQuery(request.data?.title, 80) || "ParentLedger";
  const body =
    trimQuery(request.data?.body, 200) ||
    "Test notification from ParentLedger Admin.";
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  await loadUserOrThrow(targetUid);
  const { sendPushToUsers } = await import("./fcm_push");
  const result = await sendPushToUsers([targetUid], {
    title,
    body,
    data: {
      type: "admin_test",
      notificationType: "admin_test",
      caseId: "",
    },
  });
  await writeAdminAudit(adminUid, "send_test_push", targetUid, {
    title,
    tokenCount: result.tokenCount,
    successCount: result.successCount,
  });
  return {
    ok: true,
    ...result,
    message:
      result.tokenCount === 0
        ? "No FCM tokens on this account — open the mobile app while signed in and allow notifications."
        : `Sent to ${result.successCount}/${result.tokenCount} device token(s).`,
  };
});

/** Inspect a household/case by ID for support. */
export const adminGetCase = onCall(async (request) => {
  requireAdminUid(request);
  const caseId = trimQuery(request.data?.caseId, 128);
  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  const caseSnap = await db.collection("cases").doc(caseId).get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }
  const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
  const { coParents, attorneys } = await resolveCaseConnections("__admin__", caseId);
  const memberIds = [
    ...new Set([
      ...((caseData["memberIds"] as string[] | undefined) ?? []),
      ...((caseData["participants"] as string[] | undefined) ?? []),
      ...((caseData["parents"] as string[] | undefined) ?? []),
      ...coParents.map((p) => String(p["uid"] ?? "")),
      ...attorneys.map((p) => String(p["uid"] ?? "")),
    ].filter(Boolean)),
  ];

  let expenseCount = 0;
  let messageCount = 0;
  try {
    expenseCount = (
      await db.collection("cases").doc(caseId).collection("expenses").count().get()
    ).data().count;
  } catch (_) {
    expenseCount = 0;
  }
  try {
    messageCount = (
      await db
        .collection("cases")
        .doc(caseId)
        .collection("conversations")
        .doc("general")
        .collection("messages")
        .count()
        .get()
    ).data().count;
  } catch (_) {
    messageCount = 0;
  }

  return {
    caseId,
    case: {
      ownerId: caseData["ownerId"] ?? null,
      status: caseData["status"] ?? null,
      deletedAt: caseData["deletedAt"] ?? null,
      deletedBy: caseData["deletedBy"] ?? null,
      createdAt: caseData["createdAt"] ?? null,
      memberIds,
      memberCount: memberIds.length,
    },
    coParents,
    attorneys,
    stats: {
      expenseCount,
      messageCountApprox: messageCount,
    },
  };
});

/** Soft-archive a case from admin support. */
export const adminSoftDeleteCase = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const caseId = trimQuery(request.data?.caseId, 128);
  const note = trimQuery(request.data?.note, 500);
  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  const caseRef = db.collection("cases").doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }
  await caseRef.set(
    {
      deletedAt: FieldValue.serverTimestamp(),
      deletedBy: adminUid,
      status: "archived",
      adminArchiveNote: note || null,
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "soft_delete_case", caseId, { note: note || null });
  return { ok: true, caseId };
});

/** Stripe Connect payment account for a user (read-only ops view). */
export const adminGetPaymentAccount = onCall(async (request) => {
  requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  await loadUserOrThrow(targetUid);
  const snap = await db.collection("paymentAccounts").doc(targetUid).get();
  if (!snap.exists) {
    return { uid: targetUid, exists: false, account: null };
  }
  const d = (snap.data() ?? {}) as Record<string, unknown>;
  return {
    uid: targetUid,
    exists: true,
    account: {
      provider: d["provider"] ?? "stripe",
      providerAccountId: d["providerAccountId"] ?? null,
      status: d["status"] ?? null,
      chargesEnabled: d["chargesEnabled"] ?? null,
      payoutsEnabled: d["payoutsEnabled"] ?? null,
      detailsSubmitted: d["detailsSubmitted"] ?? null,
      updatedAt: d["updatedAt"] ?? null,
      createdAt: d["createdAt"] ?? null,
    },
  };
});

/** Support inbox from emailLogs (sendSupportEmail writes). */
export const adminListSupportEmails = onCall(async (request) => {
  requireAdminUid(request);
  const limitRaw = Number(request.data?.limit ?? 50);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(Math.floor(limitRaw), 1), 100)
    : 50;
  const snap = await db
    .collection("emailLogs")
    .orderBy("timestamp", "desc")
    .limit(200)
    .get();
  const items = snap.docs
    .map((doc) => {
      const d = doc.data() as Record<string, unknown>;
      return {
        id: doc.id,
        uid: d["uid"] ?? null,
        supportIssue: d["supportIssue"] ?? null,
        requesterEmail: d["requesterEmail"] ?? null,
        hasMessage: d["hasMessage"] ?? false,
        timestamp: d["timestamp"] ?? null,
        subject: d["subject"] ?? null,
      };
    })
    .filter((row) => row.supportIssue != null && String(row.supportIssue).length > 0)
    .slice(0, limit);
  return { items };
});

/** Admin revoke pending co-parent invite by document id. */
export const adminRevokeCoparentInvite = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const inviteId = trimQuery(request.data?.inviteId, 200);
  if (!inviteId) {
    throw new HttpsError("invalid-argument", "inviteId is required.");
  }
  const ref = db.collection("coparentInvites").doc(inviteId);
  const snap = await ref.get();
  if (!snap.exists) {
    // Also try caseInvites
    const caseRef = db.collection("caseInvites").doc(inviteId);
    const caseSnap = await caseRef.get();
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Invite not found.");
    }
    const status = String(caseSnap.data()?.["status"] ?? "");
    if (status !== "pending") {
      throw new HttpsError("failed-precondition", "Only pending invites can be revoked.");
    }
    await caseRef.set(
      {
        status: "revoked",
        revokedAt: FieldValue.serverTimestamp(),
        revokedByUid: adminUid,
        revokedByAdmin: true,
      },
      { merge: true }
    );
    await writeAdminAudit(adminUid, "revoke_case_invite", inviteId, {});
    return { ok: true, type: "caseInvite", inviteId };
  }
  const status = String(snap.data()?.["status"] ?? "");
  if (status !== "pending") {
    throw new HttpsError("failed-precondition", "Only pending invites can be revoked.");
  }
  await ref.set(
    {
      status: "revoked",
      recipientStatus: "revoked",
      revokedAt: FieldValue.serverTimestamp(),
      revokedByUid: adminUid,
      revokedByAdmin: true,
    },
    { merge: true }
  );
  await db.collection("invites").doc(inviteId).set(
    {
      status: "revoked",
      recipientStatus: "revoked",
      revokedAt: FieldValue.serverTimestamp(),
      revokedByUid: adminUid,
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "revoke_coparent_invite", inviteId, {});
  return { ok: true, type: "coparentInvite", inviteId };
});

/** Admin cancel pending attorney client invitation. */
export const adminCancelAttorneyClientInvitation = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const invitationId = trimQuery(request.data?.invitationId, 128);
  if (!invitationId) {
    throw new HttpsError("invalid-argument", "invitationId is required.");
  }
  const inviteRef = db.collection("attorneyClientInvitations").doc(invitationId);
  const snap = await inviteRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invitation not found.");
  }
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["accessStatus"] ?? "") !== "pendingClientApproval") {
    throw new HttpsError(
      "failed-precondition",
      "Only pending invitations can be canceled."
    );
  }
  await inviteRef.set(
    {
      accessStatus: "revoked",
      updatedAt: FieldValue.serverTimestamp(),
      consentRevokedAt: FieldValue.serverTimestamp(),
      revokedByAdmin: adminUid,
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "cancel_attorney_client_invitation", invitationId, {
    attorneyUserId: data["attorneyUserId"] ?? null,
  });
  return { ok: true, invitationId };
});

/** Clear all FCM tokens on a user (stuck push / account takeover support). */
export const adminClearFcmTokens = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimQuery(request.data?.uid, 128);
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  await loadUserOrThrow(targetUid);
  await db.collection("users").doc(targetUid).set(
    {
      fcmTokens: [],
      fcmTokenUpdatedAt: FieldValue.serverTimestamp(),
      fcmTokensClearedByAdmin: adminUid,
    },
    { merge: true }
  );
  await writeAdminAudit(adminUid, "clear_fcm_tokens", targetUid, {});
  return { ok: true, uid: targetUid };
});

/** Parents stuck in RevenueCat billing_issue for support triage. */
export const adminListBillingIssues = onCall(async (request) => {
  requireAdminUid(request);
  const limitRaw = Number(request.data?.limit ?? 40);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(Math.floor(limitRaw), 1), 80)
    : 40;
  const snap = await db
    .collection("users")
    .where("subscriptionStatus", "==", "billing_issue")
    .limit(limit)
    .get();
  const items = snap.docs.map((doc) => {
    const d = (doc.data() ?? {}) as Record<string, unknown>;
    return {
      uid: doc.id,
      email: d["email"] ?? null,
      phone: d["phone"] ?? d["phoneNumber"] ?? null,
      firstName: d["firstName"] ?? null,
      lastName: d["lastName"] ?? null,
      subscriptionTier: d["subscriptionTier"] ?? null,
      subscriptionStatus: d["subscriptionStatus"] ?? null,
      rcLastEventType: d["rcLastEventType"] ?? null,
      rcLastEventId: d["rcLastEventId"] ?? null,
      premiumExpiresAt: d["premiumExpiresAt"] ?? null,
    };
  });
  return { items };
});
