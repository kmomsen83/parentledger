/**
 * Shared account deletion helpers for user-initiated and admin-initiated deletes.
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "./firebase_init";

const MEMBER_IDS = "memberIds";

function arrayRemoveUpdatesForUser(
  caseData: Record<string, unknown>,
  uid: string
): Record<string, unknown> {
  const updates: Record<string, unknown> = {
    [MEMBER_IDS]: FieldValue.arrayRemove(uid),
  };
  const participants = caseData["participants"] as string[] | undefined;
  if (participants?.includes(uid)) {
    updates["participants"] = FieldValue.arrayRemove(uid);
  }
  const parents = caseData["parents"] as string[] | undefined;
  if (parents?.includes(uid)) {
    updates["parents"] = FieldValue.arrayRemove(uid);
  }
  return updates;
}

async function detachUserFromPrimaryCase(uid: string, caseId: string): Promise<void> {
  const caseRef = db.collection("cases").doc(caseId);
  const linkRef = db.collection("caseMembers").doc(`${caseId}_${uid}`);

  await db.runTransaction(async (tx) => {
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) return;
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    tx.update(caseRef, arrayRemoveUpdatesForUser(caseData, uid));

    const linkSnap = await tx.get(linkRef);
    if (linkSnap.exists) tx.delete(linkRef);

    const memberSub = caseRef.collection("members").doc(uid);
    if ((await tx.get(memberSub)).exists) tx.delete(memberSub);

    const cmSub = caseRef.collection("caseMembers").doc(uid);
    if ((await tx.get(cmSub)).exists) tx.delete(cmSub);
  });

  const after = await caseRef.get();
  if (!after.exists) return;
  const d = (after.data() ?? {}) as Record<string, unknown>;
  const combined = new Set<string>();
  for (const key of [MEMBER_IDS, "parents", "participants"] as const) {
    const arr = (d[key] as string[] | undefined) ?? [];
    for (const x of arr) {
      const t = String(x ?? "").trim();
      if (t) combined.add(t);
    }
  }
  if (combined.size === 0) {
    await caseRef.set(
      {
        status: "archived",
        deletedAt: FieldValue.serverTimestamp(),
        archivedReason: "no_active_members_after_account_deletion",
      },
      { merge: true }
    );
  }
}

async function detachAttorneyFromCase(attorneyUid: string, caseId: string): Promise<void> {
  const trimmed = caseId.trim();
  if (!trimmed) return;
  const caseRef = db.collection("cases").doc(trimmed);
  const linkRef = db.collection("caseMembers").doc(`${trimmed}_${attorneyUid}`);

  await db.runTransaction(async (tx) => {
    const caseSnap = await tx.get(caseRef);
    if (caseSnap.exists) {
      const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
      tx.update(caseRef, arrayRemoveUpdatesForUser(caseData, attorneyUid));
    }
    const linkSnap = await tx.get(linkRef);
    if (linkSnap.exists) tx.delete(linkRef);
    if (caseSnap.exists) {
      const memberSub = caseRef.collection("members").doc(attorneyUid);
      if ((await tx.get(memberSub)).exists) tx.delete(memberSub);
      const cmSub = caseRef.collection("caseMembers").doc(attorneyUid);
      if ((await tx.get(cmSub)).exists) tx.delete(cmSub);
    }
  });

  const after = await caseRef.get();
  if (!after.exists) return;
  const d = (after.data() ?? {}) as Record<string, unknown>;
  const combined = new Set<string>();
  for (const key of [MEMBER_IDS, "parents", "participants"] as const) {
    const arr = (d[key] as string[] | undefined) ?? [];
    for (const x of arr) {
      const t = String(x ?? "").trim();
      if (t) combined.add(t);
    }
  }
  if (combined.size === 0) {
    await caseRef.set(
      {
        status: "archived",
        deletedAt: FieldValue.serverTimestamp(),
        archivedReason: "no_active_members_after_account_deletion",
      },
      { merge: true }
    );
  }
}

async function deleteFirestoreUserTree(uid: string): Promise<void> {
  const userRef = db.collection("users").doc(uid);
  const cols = await userRef.listCollections();
  for (const col of cols) {
    const snap = await col.get();
    for (const doc of snap.docs) {
      await doc.ref.delete();
    }
  }
  await userRef.delete();
}

async function deletePendingInvitesForUser(uid: string): Promise<void> {
  const refs: FirebaseFirestore.DocumentReference[] = [];
  const pushPair = (inviteId: string) => {
    refs.push(db.collection("caseInvites").doc(inviteId));
    refs.push(db.collection("invites").doc(inviteId));
  };

  const caseInvSnap = await db
    .collection("caseInvites")
    .where("fromUserId", "==", uid)
    .limit(500)
    .get();
  for (const doc of caseInvSnap.docs) pushPair(doc.id);

  const coSnap = await db
    .collection("coparentInvites")
    .where("senderUid", "==", uid)
    .limit(500)
    .get();
  for (const doc of coSnap.docs) {
    refs.push(doc.ref);
    refs.push(db.collection("invites").doc(doc.id));
  }

  for (const field of ["inviterId", "inviterUserId"] as const) {
    const snap = await db.collection("coparentInviteCodes").where(field, "==", uid).limit(500).get();
    for (const doc of snap.docs) refs.push(doc.ref);
  }

  const chunk = 400;
  for (let i = 0; i < refs.length; i += chunk) {
    const batch = db.batch();
    for (const r of refs.slice(i, i + chunk)) batch.delete(r);
    await batch.commit();
  }
}

/** Full account teardown — detach cases, delete Firestore tree, delete Auth user. */
export async function performFullAccountDeletion(uid: string): Promise<void> {
  const userRef = db.collection("users").doc(uid);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    try {
      await admin.auth().deleteUser(uid);
    } catch {
      throw new HttpsError("not-found", "User not found.");
    }
    return;
  }

  const userData = (userSnap.data() ?? {}) as Record<string, unknown>;
  const role = String(userData["role"] ?? "parent");

  if (role === "attorney") {
    const casesSnap = await userRef.collection("cases").get();
    const seenCase = new Set<string>();
    for (const d of casesSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const cid = String((data["caseId"] as string | undefined)?.trim() || d.id).trim();
      if (cid && !seenCase.has(cid)) {
        seenCase.add(cid);
        await detachAttorneyFromCase(uid, cid);
      }
      await d.ref.delete();
    }
    const primaryCaseId = userData["caseId"] as string | undefined;
    const p = String(primaryCaseId ?? "").trim();
    if (p && !seenCase.has(p)) {
      await detachAttorneyFromCase(uid, p);
      const linkDoc = userRef.collection("cases").doc(p);
      if ((await linkDoc.get()).exists) await linkDoc.delete();
    }
  } else {
    const caseId = userData["caseId"] as string | undefined;
    const c = String(caseId ?? "").trim();
    if (c) await detachUserFromPrimaryCase(uid, c);
  }

  await deletePendingInvitesForUser(uid);
  await deleteFirestoreUserTree(uid);
  await admin.auth().deleteUser(uid);
}
