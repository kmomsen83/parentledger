/**
 * Shared co-parent case linking (used by invite acceptance and admin tools).
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "./firebase_init";

const MEMBER_IDS = "memberIds";

function trimMax(s: string, max: number): string {
  return s.trim().slice(0, max);
}

function normalizeChildNameForDedupe(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export async function mergeChildrenIfNeeded(userId: string): Promise<void> {
  const userRef = db.collection("users").doc(userId);
  const userSnap = await userRef.get();
  const data = userSnap.data();
  const mergeFrom = data?.["mergeFromCaseId"] as string | undefined;
  const newCaseId = data?.["caseId"] as string | undefined;
  if (!mergeFrom || !newCaseId) return;

  const targetAny = await db
    .collection("cases")
    .doc(newCaseId)
    .collection("children")
    .limit(1)
    .get();

  if (!targetAny.empty) {
    await userRef.update({ mergeFromCaseId: FieldValue.delete() });
    return;
  }

  const oldChildren = await db.collection("cases").doc(mergeFrom).collection("children").get();
  if (oldChildren.empty) {
    await userRef.update({ mergeFromCaseId: FieldValue.delete() });
    return;
  }

  let batch = db.batch();
  let n = 0;
  const usedNames = new Set<string>();
  for (const doc of oldChildren.docs) {
    const nm = normalizeChildNameForDedupe(doc.data()?.["name"]);
    if (nm.length > 0) {
      if (usedNames.has(nm)) continue;
      usedNames.add(nm);
    }
    const newRef = db.collection("cases").doc(newCaseId).collection("children").doc();
    const payload = { ...(doc.data() ?? {}) };
    delete (payload as Record<string, unknown>)["photoUrl"];
    delete (payload as Record<string, unknown>)["childPhotoUrl"];
    delete (payload as Record<string, unknown>)["childPhotoUrls"];
    delete (payload as Record<string, unknown>)["uploadedByUid"];
    batch.set(newRef, payload);
    n++;
    if (n >= 400) {
      await batch.commit();
      batch = db.batch();
      n = 0;
    }
  }
  if (n > 0) await batch.commit();
  await userRef.update({ mergeFromCaseId: FieldValue.delete() });
}

export async function copyInviterDisplayToInvitee(
  inviteeUid: string,
  senderUid: string | undefined
): Promise<void> {
  if (!senderUid) return;
  try {
    const snap = await db.collection("users").doc(senderUid).get();
    const ud = snap.data() ?? {};
    let display = trimMax(String(ud["displayName"] ?? ""), 200);
    if (!display.trim()) {
      const fn = trimMax(String(ud["firstName"] ?? ""), 80);
      const ln = trimMax(String(ud["lastName"] ?? ""), 80);
      display = trimMax(`${fn} ${ln}`.trim(), 200);
    }
    if (!display.trim()) return;
    await db.collection("users").doc(inviteeUid).set(
      { inviterDisplayName: display.trim() },
      { merge: true }
    );
  } catch (e) {
    console.error("copyInviterDisplayToInvitee failed", { inviteeUid, senderUid, e });
  }
}

async function countParentMembers(caseId: string, excludeUid?: string): Promise<number> {
  const snap = await db.collection("cases").doc(caseId).get();
  if (!snap.exists) return 0;
  const memberIds = ((snap.data() ?? {})[MEMBER_IDS] as string[] | undefined) ?? [];
  let count = 0;
  for (const id of memberIds) {
    if (excludeUid && id === excludeUid) continue;
    const link = await db.collection("caseMembers").doc(`${caseId}_${id}`).get();
    const role = String(link.data()?.["role"] ?? "parent");
    if (role !== "attorney" && role !== "third_party") count++;
  }
  return count;
}

export type ConnectCoParentResult = {
  caseId: string;
  primaryUid: string;
  coParentUid: string;
  alreadyConnected: boolean;
};

/** Link [coParentUid] into [primaryUid]'s shared custody case (admin or invite flows). */
export async function connectCoParentToCase(
  primaryUid: string,
  coParentUid: string
): Promise<ConnectCoParentResult> {
  if (!primaryUid || !coParentUid || primaryUid === coParentUid) {
    throw new HttpsError("invalid-argument", "Two distinct parent UIDs are required.");
  }

  const primaryRef = db.collection("users").doc(primaryUid);
  const coParentRef = db.collection("users").doc(coParentUid);
  const [primarySnap, coParentSnap] = await Promise.all([
    primaryRef.get(),
    coParentRef.get(),
  ]);

  if (!primarySnap.exists || !coParentSnap.exists) {
    throw new HttpsError("not-found", "One or both users not found.");
  }

  const primaryData = (primarySnap.data() ?? {}) as Record<string, unknown>;
  const coParentData = (coParentSnap.data() ?? {}) as Record<string, unknown>;

  if (String(primaryData["role"] ?? "parent") === "attorney") {
    throw new HttpsError("failed-precondition", "Primary account must be a parent, not an attorney.");
  }
  if (String(coParentData["role"] ?? "parent") === "attorney") {
    throw new HttpsError("failed-precondition", "Co-parent must be a parent account, not an attorney.");
  }

  const caseId = String(primaryData["caseId"] ?? "").trim();
  if (!caseId) {
    throw new HttpsError("failed-precondition", "Primary parent has no case yet.");
  }

  const coParentCaseId = String(coParentData["caseId"] ?? "").trim();
  if (coParentCaseId === caseId) {
    return {
      caseId,
      primaryUid,
      coParentUid,
      alreadyConnected: true,
    };
  }

  const existingParents = await countParentMembers(caseId, primaryUid);
  if (existingParents >= 1) {
    throw new HttpsError(
      "failed-precondition",
      "This case already has a co-parent. Disconnect the existing co-parent first."
    );
  }

  const result = await db.runTransaction(async (tx) => {
    const caseRef = db.collection("cases").doc(caseId);
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }

    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const participants = (caseData["participants"] as string[] | undefined) ?? [];
    const memberIds = (caseData[MEMBER_IDS] as string[] | undefined) ?? [];
    if (participants.includes(coParentUid) || memberIds.includes(coParentUid)) {
      return { alreadyConnected: true };
    }

    const coSnap = await tx.get(coParentRef);
    const coData = (coSnap.data() ?? {}) as Record<string, unknown>;
    const existingCaseIdEarly = String(coData["caseId"] ?? "").trim();
    if (existingCaseIdEarly && existingCaseIdEarly !== caseId) {
      tx.update(coParentRef, { mergeFromCaseId: existingCaseIdEarly });
    }

    tx.set(
      caseRef,
      {
        participants: FieldValue.arrayUnion(coParentUid),
        [MEMBER_IDS]: FieldValue.arrayUnion(coParentUid),
        parents: FieldValue.arrayUnion(primaryUid, coParentUid),
      },
      { merge: true }
    );

    tx.set(
      caseRef.collection("members").doc(coParentUid),
      {
        userId: coParentUid,
        role: "parent",
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      caseRef.collection("caseMembers").doc(coParentUid),
      {
        userId: coParentUid,
        role: "coparent",
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      db.collection("caseMembers").doc(`${caseId}_${coParentUid}`),
      {
        caseId,
        userId: coParentUid,
        role: "parent",
        permissions: {
          read: true,
          comment: true,
          export: true,
          write: true,
        },
        linkedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      coParentRef,
      {
        role: "parent",
        caseId,
        hasCoParent: true,
        onboardingStep: coData["onboardingStep"] ?? "invite_context",
        parentType: coData["parentType"] ?? "dad",
        accessLevel: coData["accessLevel"] ?? "free",
        subscriptionTier: coData["subscriptionTier"] ?? "free",
        joinedViaCoparentInvite: true,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      primaryRef,
      {
        hasCoParent: true,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { alreadyConnected: false };
  });

  if (!result.alreadyConnected) {
    await mergeChildrenIfNeeded(coParentUid);
    await copyInviterDisplayToInvitee(coParentUid, primaryUid);
  }

  return {
    caseId,
    primaryUid,
    coParentUid,
    alreadyConnected: result.alreadyConnected,
  };
}

function arrayRemoveUpdatesForUser(
  caseData: Record<string, unknown>,
  uid: string
): Record<string, unknown> {
  const updates: Record<string, unknown> = {
    [MEMBER_IDS]: FieldValue.arrayRemove(uid),
    parents: FieldValue.arrayRemove(uid),
    participants: FieldValue.arrayRemove(uid),
  };
  return updates;
}

export type DisconnectCoParentResult = {
  caseId: string;
  coParentUid: string;
  newCaseIdForCoParent: string;
};

/** Remove co-parent from shared case; they receive a new solo case. */
export async function disconnectCoParentFromCase(
  caseId: string,
  coParentUid: string
): Promise<DisconnectCoParentResult> {
  const caseRef = db.collection("cases").doc(caseId);
  const coParentRef = db.collection("users").doc(coParentUid);
  const coParentSnap = await coParentRef.get();
  if (!coParentSnap.exists) {
    throw new HttpsError("not-found", "Co-parent user not found.");
  }
  if (String((coParentSnap.data() ?? {})["caseId"] ?? "") !== caseId) {
    throw new HttpsError("failed-precondition", "User is not on this case.");
  }

  const newCaseRef = db.collection("cases").doc();
  const newCaseId = newCaseRef.id;

  await db.runTransaction(async (tx) => {
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const mids = (caseData[MEMBER_IDS] as string[] | undefined) ?? [];
    if (!mids.includes(coParentUid)) {
      throw new HttpsError("failed-precondition", "Co-parent is not a member of this case.");
    }

    tx.update(caseRef, arrayRemoveUpdatesForUser(caseData, coParentUid));

    const linkRef = db.collection("caseMembers").doc(`${caseId}_${coParentUid}`);
    if ((await tx.get(linkRef)).exists) tx.delete(linkRef);

    const memberSub = caseRef.collection("members").doc(coParentUid);
    if ((await tx.get(memberSub)).exists) tx.delete(memberSub);

    const cmSub = caseRef.collection("caseMembers").doc(coParentUid);
    if ((await tx.get(cmSub)).exists) tx.delete(cmSub);

    tx.set(newCaseRef, {
      ownerId: coParentUid,
      [MEMBER_IDS]: [coParentUid],
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(newCaseRef.collection("members").doc(coParentUid), {
      userId: coParentUid,
      role: "parent",
      joinedAt: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection("caseMembers").doc(`${newCaseId}_${coParentUid}`), {
      caseId: newCaseId,
      userId: coParentUid,
      role: "parent",
      permissions: { read: true, comment: true, export: true, write: true },
      linkedAt: FieldValue.serverTimestamp(),
    });

    tx.set(coParentRef, {
      caseId: newCaseId,
      hasCoParent: false,
      mergeFromCaseId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const remaining = mids.filter((id) => id !== coParentUid);
    const hasCoParent = remaining.length > 1;
    for (const id of remaining) {
      tx.set(
        db.collection("users").doc(id),
        { hasCoParent, updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    }
  });

  return { caseId, coParentUid, newCaseIdForCoParent: newCaseId };
}
