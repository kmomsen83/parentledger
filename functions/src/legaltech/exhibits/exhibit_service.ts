/**
 * Attorney Evidence Workspace service (Phase 3).
 * Stores references + overlays under users/{uid}; never copies source evidence.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { writeLegaltechAuditEvent } from "../audit_event";
import {
  assertNonEmpty,
  assertRecordType,
  clampString,
  EXHIBIT_ITEM_SCHEMA_VERSION,
  EXHIBIT_SET_SCHEMA_VERSION,
  exhibitLabelForIndex,
  ExhibitLabelScheme,
  normalizeLabelScheme,
  normalizeRedactionMode,
  normalizeStatus,
  REDACTION_SCHEMA_VERSION,
  RedactionMode,
  sanitizeSpans,
} from "./exhibit_models";

function db() {
  return getFirestore();
}

function setsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyExhibitSets");
}

function itemsCol(uid: string, setId: string) {
  return setsCol(uid).doc(setId).collection("items");
}

function redactionsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyRedactions");
}

async function requireOwnedSet(uid: string, setId: string) {
  const snap = await setsCol(uid).doc(setId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Exhibit set not found.");
  }
  return snap;
}

export async function createExhibitSet(params: {
  uid: string;
  caseId: string;
  title: string;
  labelScheme?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const title = clampString(params.title, 160) || "Untitled exhibit set";
  const labelScheme = normalizeLabelScheme(params.labelScheme);
  const ref = setsCol(params.uid).doc();
  const doc = {
    exhibitSetId: ref.id,
    caseId,
    ownerUserId: params.uid,
    title,
    status: "draft",
    labelScheme,
    itemCount: 0,
    contradictionPairs: [] as Array<Record<string, unknown>>,
    schemaVersion: EXHIBIT_SET_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  await ref.set(doc);
  return { exhibitSetId: ref.id, caseId, title, labelScheme, status: "draft" };
}

export async function updateExhibitSet(params: {
  uid: string;
  exhibitSetId: string;
  title?: unknown;
  status?: unknown;
  labelScheme?: unknown;
  contradictionPairs?: unknown;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  await requireOwnedSet(params.uid, setId);
  const update: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (params.title !== undefined) {
    update["title"] = clampString(params.title, 160) || "Untitled exhibit set";
  }
  if (params.status !== undefined) {
    update["status"] = normalizeStatus(params.status);
  }
  if (params.labelScheme !== undefined) {
    update["labelScheme"] = normalizeLabelScheme(params.labelScheme);
  }
  if (params.contradictionPairs !== undefined) {
    update["contradictionPairs"] = sanitizeContradictionPairs(
      params.contradictionPairs
    );
  }
  await setsCol(params.uid).doc(setId).set(update, { merge: true });

  // Relabel if scheme changed, keeping deterministic ordering.
  if (params.labelScheme !== undefined) {
    await relabelItems(
      params.uid,
      setId,
      normalizeLabelScheme(params.labelScheme)
    );
  }
  return { exhibitSetId: setId, updated: Object.keys(update) };
}

function sanitizeContradictionPairs(
  value: unknown
): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const raw of value) {
    if (raw == null || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const a = String(r["aItemId"] ?? "").trim();
    const b = String(r["bItemId"] ?? "").trim();
    if (!a || !b) continue;
    out.push({ aItemId: a, bItemId: b, note: clampString(r["note"], 2000) });
  }
  return out;
}

export async function deleteExhibitSet(params: {
  uid: string;
  exhibitSetId: string;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  await requireOwnedSet(params.uid, setId);
  const items = await itemsCol(params.uid, setId).get();
  const batch = db().batch();
  for (const d of items.docs) batch.delete(d.ref);
  batch.delete(setsCol(params.uid).doc(setId));
  await batch.commit();
  return { exhibitSetId: setId, deleted: true };
}

async function nextSortIndex(uid: string, setId: string): Promise<number> {
  const snap = await itemsCol(uid, setId)
    .orderBy("sortIndex", "desc")
    .limit(1)
    .get();
  if (snap.empty) return 0;
  return Number(snap.docs[0].data()["sortIndex"] ?? 0) + 1;
}

export async function addExhibitItem(params: {
  uid: string;
  exhibitSetId: string;
  recordType: unknown;
  recordId: unknown;
  recordPath?: unknown;
  sourceContextNote?: unknown;
  canonicalPayloadHash?: unknown;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  const setSnap = await requireOwnedSet(params.uid, setId);
  const scheme = normalizeLabelScheme(setSnap.data()?.labelScheme);
  const recordType = assertRecordType(params.recordType);
  const recordId = assertNonEmpty(params.recordId, "recordId");
  const caseId = String(setSnap.data()?.caseId ?? "");

  const sortIndex = await nextSortIndex(params.uid, setId);
  const exhibitLabel = exhibitLabelForIndex(sortIndex, scheme);
  const ref = itemsCol(params.uid, setId).doc();
  const doc = {
    itemId: ref.id,
    exhibitSetId: setId,
    caseId,
    recordType,
    recordId,
    recordPath: clampString(params.recordPath, 512),
    exhibitLabel,
    sortIndex,
    sourceContextNote: clampString(params.sourceContextNote, 2000),
    redactionIds: [] as string[],
    canonicalPayloadHash:
      params.canonicalPayloadHash != null
        ? String(params.canonicalPayloadHash)
        : null,
    schemaVersion: EXHIBIT_ITEM_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  };
  await ref.set(doc);
  await setsCol(params.uid)
    .doc(setId)
    .set(
      { itemCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
  return { itemId: ref.id, exhibitLabel, sortIndex };
}

export async function removeExhibitItem(params: {
  uid: string;
  exhibitSetId: string;
  itemId: string;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  const itemId = assertNonEmpty(params.itemId, "itemId");
  await requireOwnedSet(params.uid, setId);
  await itemsCol(params.uid, setId).doc(itemId).delete();
  const scheme = normalizeLabelScheme(
    (await setsCol(params.uid).doc(setId).get()).data()?.labelScheme
  );
  await relabelItems(params.uid, setId, scheme);
  await setsCol(params.uid)
    .doc(setId)
    .set(
      {
        itemCount: FieldValue.increment(-1),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  return { itemId, removed: true };
}

export async function reorderExhibitItems(params: {
  uid: string;
  exhibitSetId: string;
  orderedItemIds: string[];
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  const setSnap = await requireOwnedSet(params.uid, setId);
  const scheme = normalizeLabelScheme(setSnap.data()?.labelScheme);
  const batch = db().batch();
  params.orderedItemIds.forEach((itemId, index) => {
    batch.set(
      itemsCol(params.uid, setId).doc(String(itemId)),
      { sortIndex: index, exhibitLabel: exhibitLabelForIndex(index, scheme) },
      { merge: true }
    );
  });
  await batch.commit();
  await setsCol(params.uid)
    .doc(setId)
    .set({ updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { exhibitSetId: setId, reordered: params.orderedItemIds.length };
}

async function relabelItems(
  uid: string,
  setId: string,
  scheme: ExhibitLabelScheme
): Promise<void> {
  const snap = await itemsCol(uid, setId).orderBy("sortIndex", "asc").get();
  const batch = db().batch();
  snap.docs.forEach((d, index) => {
    batch.set(
      d.ref,
      { sortIndex: index, exhibitLabel: exhibitLabelForIndex(index, scheme) },
      { merge: true }
    );
  });
  await batch.commit();
}

export async function upsertRedaction(params: {
  uid: string;
  caseId: string;
  targetType: unknown;
  targetId: unknown;
  recordPath?: unknown;
  mode?: unknown;
  spans?: unknown;
  regions?: unknown;
  reason?: unknown;
  redactionId?: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const targetType = assertRecordType(params.targetType);
  const targetId = assertNonEmpty(params.targetId, "targetId");
  const mode: RedactionMode = normalizeRedactionMode(params.mode);
  const ref = params.redactionId
    ? redactionsCol(params.uid).doc(String(params.redactionId))
    : redactionsCol(params.uid).doc();
  const doc = {
    redactionId: ref.id,
    caseId,
    ownerUserId: params.uid,
    targetType,
    targetId,
    recordPath: clampString(params.recordPath, 512),
    mode,
    spans: mode === "textSpans" ? sanitizeSpans(params.spans) : [],
    regions: mode === "region" && Array.isArray(params.regions) ? params.regions : [],
    reason: clampString(params.reason, 64) || "other",
    schemaVersion: REDACTION_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  };
  await ref.set(doc, { merge: true });
  return { redactionId: ref.id, targetType, targetId, mode };
}

export async function deleteRedaction(params: {
  uid: string;
  redactionId: string;
}): Promise<Record<string, unknown>> {
  const redactionId = assertNonEmpty(params.redactionId, "redactionId");
  await redactionsCol(params.uid).doc(redactionId).delete();
  return { redactionId, deleted: true };
}

export async function attachRedactionToItem(params: {
  uid: string;
  exhibitSetId: string;
  itemId: string;
  redactionId: string;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  const itemId = assertNonEmpty(params.itemId, "itemId");
  const redactionId = assertNonEmpty(params.redactionId, "redactionId");
  await requireOwnedSet(params.uid, setId);
  await itemsCol(params.uid, setId)
    .doc(itemId)
    .set(
      { redactionIds: FieldValue.arrayUnion(redactionId) },
      { merge: true }
    );
  return { itemId, redactionId, attached: true };
}

export async function generateExhibitManifest(params: {
  uid: string;
  exhibitSetId: string;
}): Promise<Record<string, unknown>> {
  const setId = assertNonEmpty(params.exhibitSetId, "exhibitSetId");
  const setSnap = await requireOwnedSet(params.uid, setId);
  const setData = setSnap.data() ?? {};
  const items = await itemsCol(params.uid, setId)
    .orderBy("sortIndex", "asc")
    .get();

  const entries = items.docs.map((d) => {
    const m = d.data();
    const redactionIds = Array.isArray(m["redactionIds"])
      ? (m["redactionIds"] as unknown[]).map((x) => String(x))
      : [];
    return {
      exhibitLabel: m["exhibitLabel"],
      recordType: m["recordType"],
      recordId: m["recordId"],
      recordPath: m["recordPath"],
      canonicalPayloadHash: m["canonicalPayloadHash"] ?? null,
      redactionCount: redactionIds.length,
    };
  });

  await writeLegaltechAuditEvent({
    eventType: "exhibit_export_generated",
    actorUserId: params.uid,
    actorRole: "attorney",
    caseId: String(setData["caseId"] ?? ""),
    attorneyUserId: params.uid,
    subjectType: "exhibit_set",
    subjectId: setId,
    metadata: {
      title: setData["title"],
      itemCount: entries.length,
      status: setData["status"],
    },
  });

  return {
    exhibitSetId: setId,
    title: setData["title"],
    caseId: setData["caseId"],
    labelScheme: setData["labelScheme"],
    entryCount: entries.length,
    entries,
    disclaimer:
      "This exhibit package supports evidence authentication workflows. It does not guarantee admissibility or automatic self-authentication. Redactions are applied as overlays; original records are unchanged.",
  };
}
