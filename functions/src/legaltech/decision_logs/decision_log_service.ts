/**
 * Attorney Decision Log + Strategy Workspace service (Phase 4).
 * Private work product under users/{uid}; never visible to co-parents.
 * Decision log entries are append-only — updates add a new entry rather
 * than mutating history.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { writeLegaltechAuditEvent } from "../audit_event";
import {
  assertNonEmpty,
  clampString,
  DECISION_LOG_ENTRY_SCHEMA_VERSION,
  DECISION_LOG_SCHEMA_VERSION,
  DecisionLogEntryType,
  normalizeDecisionCategory,
  normalizeDecisionStatus,
  sanitizeRecordRefs,
  sanitizeTags,
  STRATEGY_NOTE_SCHEMA_VERSION,
} from "./decision_log_models";

const LIST_LIMIT_DEFAULT = 100;
const LIST_LIMIT_MAX = 300;

function db() {
  return getFirestore();
}

function logsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyDecisionLogs");
}

function entriesCol(uid: string, logId: string) {
  return logsCol(uid).doc(logId).collection("entries");
}

function notesCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyStrategyNotes");
}

function toPlain(id: string, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(data)) {
    if (
      v != null &&
      typeof v === "object" &&
      typeof (v as { toDate?: () => Date }).toDate === "function"
    ) {
      out[k] = (v as { toDate: () => Date }).toDate().toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function requireOwnedLog(uid: string, logId: string) {
  const snap = await logsCol(uid).doc(logId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Decision log not found.");
  }
  return snap;
}

function clampLimit(raw: unknown): number {
  const n = Number(raw ?? LIST_LIMIT_DEFAULT);
  if (!Number.isFinite(n) || n <= 0) return LIST_LIMIT_DEFAULT;
  return Math.min(LIST_LIMIT_MAX, Math.round(n));
}

export async function createDecisionLog(params: {
  uid: string;
  caseId: string;
  title: unknown;
  category?: unknown;
  decisionDate?: unknown;
  body: unknown;
  recordRefs?: unknown;
  tags?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const title = clampString(params.title, 160) || "Untitled decision";
  const body = assertNonEmpty(params.body, "body");
  const category = normalizeDecisionCategory(params.category);
  const recordRefs = sanitizeRecordRefs(params.recordRefs);
  const tags = sanitizeTags(params.tags);
  const decisionDate = clampString(params.decisionDate, 40) || null;

  const ref = logsCol(params.uid).doc();
  const entryRef = entriesCol(params.uid, ref.id).doc();

  const batch = db().batch();
  batch.set(ref, {
    decisionLogId: ref.id,
    caseId,
    ownerUserId: params.uid,
    title,
    category,
    status: "open",
    tags,
    entryCount: 1,
    latestEntryAt: FieldValue.serverTimestamp(),
    schemaVersion: DECISION_LOG_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.set(entryRef, {
    entryId: entryRef.id,
    decisionLogId: ref.id,
    caseId,
    ownerUserId: params.uid,
    entryType: "initial" as DecisionLogEntryType,
    body,
    decisionDate,
    recordRefs,
    authorUserId: params.uid,
    schemaVersion: DECISION_LOG_ENTRY_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  await writeLegaltechAuditEvent({
    eventType: "attorney_decision_log_created",
    actorUserId: params.uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.uid,
    subjectType: "attorney_decision_log",
    subjectId: ref.id,
    metadata: { category, title },
  });

  return { decisionLogId: ref.id, entryId: entryRef.id, caseId, title, category };
}

export async function updateDecisionLog(params: {
  uid: string;
  decisionLogId: string;
  title?: unknown;
  status?: unknown;
  tags?: unknown;
  appendEntry?: {
    body: unknown;
    decisionDate?: unknown;
    recordRefs?: unknown;
    entryType?: unknown;
  };
}): Promise<Record<string, unknown>> {
  const logId = assertNonEmpty(params.decisionLogId, "decisionLogId");
  const snap = await requireOwnedLog(params.uid, logId);
  const caseId = String(snap.data()?.["caseId"] ?? "");

  const update: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  const updatedFields: string[] = [];
  if (params.title !== undefined) {
    update["title"] = clampString(params.title, 160) || "Untitled decision";
    updatedFields.push("title");
  }
  if (params.status !== undefined) {
    update["status"] = normalizeDecisionStatus(params.status);
    updatedFields.push("status");
  }
  if (params.tags !== undefined) {
    update["tags"] = sanitizeTags(params.tags);
    updatedFields.push("tags");
  }

  let entryId: string | null = null;
  if (params.appendEntry) {
    const body = assertNonEmpty(params.appendEntry.body, "body");
    const entryRef = entriesCol(params.uid, logId).doc();
    const entryTypeRaw = String(params.appendEntry.entryType ?? "update").trim();
    const entryType: DecisionLogEntryType =
      entryTypeRaw === "resolution" ? "resolution" : "update";
    await entryRef.set({
      entryId: entryRef.id,
      decisionLogId: logId,
      caseId,
      ownerUserId: params.uid,
      entryType,
      body,
      decisionDate: clampString(params.appendEntry.decisionDate, 40) || null,
      recordRefs: sanitizeRecordRefs(params.appendEntry.recordRefs),
      authorUserId: params.uid,
      schemaVersion: DECISION_LOG_ENTRY_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });
    entryId = entryRef.id;
    update["entryCount"] = FieldValue.increment(1);
    update["latestEntryAt"] = FieldValue.serverTimestamp();
    if (entryType === "resolution" && params.status === undefined) {
      update["status"] = "resolved";
      updatedFields.push("status");
    }
    updatedFields.push("entry");
  }

  await logsCol(params.uid).doc(logId).set(update, { merge: true });

  await writeLegaltechAuditEvent({
    eventType: "attorney_decision_log_updated",
    actorUserId: params.uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.uid,
    subjectType: "attorney_decision_log",
    subjectId: logId,
    metadata: { updatedFields, entryId },
  });

  return { decisionLogId: logId, updatedFields, entryId };
}

export async function listDecisionLogs(params: {
  uid: string;
  caseId: string;
  limit?: unknown;
  includeEntries?: boolean;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const limit = clampLimit(params.limit);
  const snap = await logsCol(params.uid)
    .where("caseId", "==", caseId)
    .orderBy("updatedAt", "desc")
    .limit(limit)
    .get();

  const logs = await Promise.all(
    snap.docs.map(async (d) => {
      const base = toPlain(d.id, d.data() as Record<string, unknown>);
      if (!params.includeEntries) return base;
      const entriesSnap = await entriesCol(params.uid, d.id)
        .orderBy("createdAt", "desc")
        .limit(20)
        .get();
      return {
        ...base,
        entries: entriesSnap.docs.map((e) =>
          toPlain(e.id, e.data() as Record<string, unknown>)
        ),
      };
    })
  );

  return { caseId, logs, count: logs.length, capped: snap.size === limit };
}

/** Internal helper for analytics — case-scoped count only, no client exposure. */
export async function countDecisionLogsForCase(
  uid: string,
  caseId: string
): Promise<number> {
  const snap = await logsCol(uid)
    .where("caseId", "==", caseId)
    .limit(500)
    .get();
  return snap.size;
}

// ---------------------------------------------------------------------------
// Strategy notes
// ---------------------------------------------------------------------------

export async function upsertStrategyNote(params: {
  uid: string;
  caseId: string;
  noteId?: unknown;
  title: unknown;
  body: unknown;
  tags?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const title = clampString(params.title, 160) || "Untitled note";
  const body = assertNonEmpty(params.body, "body");
  const tags = sanitizeTags(params.tags);
  const noteId = params.noteId ? String(params.noteId).trim() : "";

  const ref = noteId ? notesCol(params.uid).doc(noteId) : notesCol(params.uid).doc();
  let existingCreatedAt: unknown = null;
  if (noteId) {
    const existing = await ref.get();
    if (!existing.exists) {
      throw new HttpsError("not-found", "Strategy note not found.");
    }
    if (String(existing.data()?.["caseId"] ?? "") !== caseId) {
      throw new HttpsError("invalid-argument", "caseId does not match this note.");
    }
    existingCreatedAt = existing.data()?.["createdAt"] ?? null;
  }

  await ref.set(
    {
      strategyNoteId: ref.id,
      caseId,
      ownerUserId: params.uid,
      title,
      body,
      tags,
      schemaVersion: STRATEGY_NOTE_SCHEMA_VERSION,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: existingCreatedAt ?? FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeLegaltechAuditEvent({
    eventType: "attorney_strategy_note_saved",
    actorUserId: params.uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.uid,
    subjectType: "attorney_strategy_note",
    subjectId: ref.id,
    metadata: { title, created: !noteId },
  });

  return { strategyNoteId: ref.id, caseId, title, created: !noteId };
}

export async function listStrategyNotes(params: {
  uid: string;
  caseId: string;
  limit?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const limit = clampLimit(params.limit);
  const snap = await notesCol(params.uid)
    .where("caseId", "==", caseId)
    .orderBy("updatedAt", "desc")
    .limit(limit)
    .get();
  const notes = snap.docs.map((d) => toPlain(d.id, d.data() as Record<string, unknown>));
  return { caseId, notes, count: notes.length, capped: snap.size === limit };
}

/** Internal helper for analytics — case-scoped count only. */
export async function countStrategyNotesForCase(
  uid: string,
  caseId: string
): Promise<number> {
  const snap = await notesCol(uid).where("caseId", "==", caseId).limit(500).get();
  return snap.size;
}
