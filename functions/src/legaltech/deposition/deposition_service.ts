/**
 * Phase 6 Deposition Preparation Workspace persistence service.
 *
 * Mutable project/question documents use optimistic versions. Analyses,
 * worksheet versions, and activity are append-only. Source records are stored
 * by reference only.
 */

import { FieldValue, Timestamp, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { writeLegaltechAuditEvent } from "../audit_event";
import {
  assertNeutralLanguage,
  DEPOSITION_ACTIVITY_SCHEMA_VERSION,
  DEPOSITION_ANALYSIS_SCHEMA_VERSION,
  DEPOSITION_PROJECT_SCHEMA_VERSION,
  DEPOSITION_QUESTION_SCHEMA_VERSION,
  DEPOSITION_WORKSHEET_SCHEMA_VERSION,
  normalizeProjectStatus,
  normalizeQuestionPurpose,
  optionalString,
  parseExpectedVersion,
  requireString,
  sanitizeComparisonInputs,
  sanitizeRecordRefs,
} from "./deposition_models";
import { runDeterministicComparisons } from "./deterministic_comparison";

function projectsCol(uid: string) {
  return db.collection("users").doc(uid).collection("attorneyDepositionProjects");
}

function projectRef(uid: string, projectId: string) {
  return projectsCol(uid).doc(projectId);
}

function analysesCol(uid: string, projectId: string) {
  return projectRef(uid, projectId).collection("analyses");
}

function questionSetsCol(uid: string, projectId: string) {
  return projectRef(uid, projectId).collection("questionSets");
}

function questionsCol(uid: string, projectId: string, questionSetId: string) {
  return questionSetsCol(uid, projectId).doc(questionSetId).collection("entries");
}

function versionsCol(uid: string, projectId: string) {
  return projectRef(uid, projectId).collection("worksheetVersions");
}

function activityCol(uid: string, projectId: string) {
  return projectRef(uid, projectId).collection("activity");
}

function plain(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = plain(child);
    }
    return out;
  }
  return value;
}

async function requireProject(uid: string, caseId: string, projectId: string) {
  const snap = await projectRef(uid, projectId).get();
  if (!snap.exists || String(snap.data()?.["caseId"] ?? "") !== caseId) {
    throw new HttpsError("not-found", "Deposition project not found.");
  }
  return snap;
}

async function loadProjectForWrite(
  tx: Transaction,
  uid: string,
  caseId: string,
  projectId: string
): Promise<Record<string, unknown>> {
  const snap = await tx.get(projectRef(uid, projectId));
  if (!snap.exists || String(snap.data()?.["caseId"] ?? "") !== caseId) {
    throw new HttpsError("not-found", "Deposition project not found.");
  }
  return snap.data() as Record<string, unknown>;
}

function assertVersion(actual: unknown, expected: unknown): number {
  const expectedVersion = parseExpectedVersion(expected);
  const actualVersion = Number(actual ?? 1);
  if (actualVersion !== expectedVersion) {
    throw new HttpsError(
      "aborted",
      "This workspace changed after it was loaded. Refresh and try again.",
      { currentVersion: actualVersion }
    );
  }
  return actualVersion;
}

async function recordActivity(params: {
  uid: string;
  caseId: string;
  projectId: string;
  eventType: string;
  subjectId?: string | null;
  previousVersion?: number | null;
  newVersion?: number | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const ref = activityCol(params.uid, params.projectId).doc();
  const data = {
    activityId: ref.id,
    eventType: params.eventType,
    actorUserId: params.uid,
    caseId: params.caseId,
    projectId: params.projectId,
    subjectId: params.subjectId ?? null,
    previousVersion: params.previousVersion ?? null,
    newVersion: params.newVersion ?? null,
    metadata: params.metadata ?? {},
    schemaVersion: DEPOSITION_ACTIVITY_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  };
  await Promise.all([
    ref.set(data),
    writeLegaltechAuditEvent({
      eventType: params.eventType,
      actorUserId: params.uid,
      actorRole: "attorney",
      attorneyUserId: params.uid,
      caseId: params.caseId,
      subjectType: "attorney_deposition_project",
      subjectId: params.projectId,
      calculationVersion:
        params.eventType === "attorney_deposition_analysis_created"
          ? "deposition-deterministic-v1"
          : undefined,
      metadata: {
        activityId: ref.id,
        childSubjectId: params.subjectId ?? null,
        previousVersion: params.previousVersion ?? null,
        newVersion: params.newVersion ?? null,
        ...(params.metadata ?? {}),
      },
    }),
  ]);
}

export async function createDepositionProject(params: {
  uid: string;
  caseId: string;
  title: unknown;
  deponentName?: unknown;
  depositionDate?: unknown;
  notes?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = requireString(params.caseId, "caseId", 240);
  const title = assertNeutralLanguage(params.title, "title").slice(0, 180);
  const notes = optionalString(params.notes, 4_000);
  if (notes) assertNeutralLanguage(notes, "notes");
  const project = projectsCol(params.uid).doc();
  const questionSet = questionSetsCol(params.uid, project.id).doc();
  const now = FieldValue.serverTimestamp();
  const batch = db.batch();
  batch.set(project, {
    projectId: project.id,
    ownerUserId: params.uid,
    caseId,
    title,
    deponentName: optionalString(params.deponentName, 180) || null,
    depositionDate: optionalString(params.depositionDate, 50) || null,
    notes: notes || null,
    status: "draft",
    version: 1,
    analysisCount: 0,
    questionCount: 0,
    worksheetVersionCount: 0,
    defaultQuestionSetId: questionSet.id,
    schemaVersion: DEPOSITION_PROJECT_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
  });
  batch.set(questionSet, {
    questionSetId: questionSet.id,
    projectId: project.id,
    caseId,
    ownerUserId: params.uid,
    title: "Deposition questions",
    version: 1,
    questionCount: 0,
    schemaVersion: DEPOSITION_QUESTION_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
  });
  await batch.commit();
  await recordActivity({
    uid: params.uid,
    caseId,
    projectId: project.id,
    eventType: "attorney_deposition_project_created",
    newVersion: 1,
    metadata: { questionSetId: questionSet.id },
  });
  return {
    projectId: project.id,
    questionSetId: questionSet.id,
    caseId,
    title,
    version: 1,
  };
}

export async function listDepositionProjects(params: {
  uid: string;
  caseId: string;
}): Promise<Record<string, unknown>> {
  const caseId = requireString(params.caseId, "caseId", 240);
  // Sort client-side so Phase 6 needs no shared index change.
  const snap = await projectsCol(params.uid)
    .where("caseId", "==", caseId)
    .limit(200)
    .get();
  const projects = snap.docs
    .map((doc) => plain({ id: doc.id, ...doc.data() }) as Record<string, unknown>)
    .sort((a, b) => String(b["updatedAt"] ?? "").localeCompare(String(a["updatedAt"] ?? "")));
  return { caseId, projects, count: projects.length };
}

export async function getDepositionProject(params: {
  uid: string;
  caseId: string;
  projectId: string;
}): Promise<Record<string, unknown>> {
  const snap = await requireProject(params.uid, params.caseId, params.projectId);
  const [analyses, sets, versions, activity] = await Promise.all([
    analysesCol(params.uid, params.projectId).orderBy("createdAt", "desc").limit(100).get(),
    questionSetsCol(params.uid, params.projectId).limit(20).get(),
    versionsCol(params.uid, params.projectId).orderBy("createdAt", "desc").limit(25).get(),
    activityCol(params.uid, params.projectId).orderBy("createdAt", "desc").limit(100).get(),
  ]);
  const questionSets = await Promise.all(
    sets.docs.map(async (setDoc) => {
      const entries = await questionsCol(params.uid, params.projectId, setDoc.id)
        .orderBy("sortIndex", "asc")
        .limit(300)
        .get();
      return {
        ...setDoc.data(),
        id: setDoc.id,
        entries: entries.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      };
    })
  );
  return plain({
    project: { id: snap.id, ...snap.data() },
    analyses: analyses.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    questionSets,
    worksheetVersions: versions.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    activity: activity.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
  }) as Record<string, unknown>;
}

export async function updateDepositionProject(params: {
  uid: string;
  caseId: string;
  projectId: string;
  expectedVersion: unknown;
  title?: unknown;
  deponentName?: unknown;
  depositionDate?: unknown;
  notes?: unknown;
  status?: unknown;
}): Promise<Record<string, unknown>> {
  const changedFields: string[] = [];
  let previousVersion = 0;
  let newVersion = 0;
  await db.runTransaction(async (tx) => {
    const current = await loadProjectForWrite(
      tx,
      params.uid,
      params.caseId,
      params.projectId
    );
    previousVersion = assertVersion(current["version"], params.expectedVersion);
    newVersion = previousVersion + 1;
    const update: Record<string, unknown> = {
      version: newVersion,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (params.title !== undefined) {
      update["title"] = assertNeutralLanguage(params.title, "title").slice(0, 180);
      changedFields.push("title");
    }
    if (params.deponentName !== undefined) {
      update["deponentName"] = optionalString(params.deponentName, 180) || null;
      changedFields.push("deponentName");
    }
    if (params.depositionDate !== undefined) {
      update["depositionDate"] = optionalString(params.depositionDate, 50) || null;
      changedFields.push("depositionDate");
    }
    if (params.notes !== undefined) {
      const notes = optionalString(params.notes, 4_000);
      if (notes) assertNeutralLanguage(notes, "notes");
      update["notes"] = notes || null;
      changedFields.push("notes");
    }
    if (params.status !== undefined) {
      update["status"] = normalizeProjectStatus(params.status);
      changedFields.push("status");
    }
    if (!changedFields.length) {
      throw new HttpsError("invalid-argument", "No project fields were supplied.");
    }
    tx.update(projectRef(params.uid, params.projectId), update);
  });
  await recordActivity({
    uid: params.uid,
    caseId: params.caseId,
    projectId: params.projectId,
    eventType: "attorney_deposition_project_updated",
    previousVersion,
    newVersion,
    metadata: { changedFields },
  });
  return { projectId: params.projectId, version: newVersion, changedFields };
}

export async function createDeterministicAnalysis(params: {
  uid: string;
  caseId: string;
  projectId: string;
  title?: unknown;
  comparisons: unknown;
}): Promise<Record<string, unknown>> {
  await requireProject(params.uid, params.caseId, params.projectId);
  const inputs = sanitizeComparisonInputs(params.comparisons);
  const findings = runDeterministicComparisons(inputs);
  const ref = analysesCol(params.uid, params.projectId).doc();
  const rawTitle = optionalString(params.title, 180);
  const title = rawTitle
    ? assertNeutralLanguage(rawTitle, "title").slice(0, 180)
    : "Record comparison";
  await ref.set({
    analysisId: ref.id,
    projectId: params.projectId,
    caseId: params.caseId,
    ownerUserId: params.uid,
    title,
    mode: "deterministic",
    findings,
    comparisonCount: findings.length,
    potentialInconsistencyCount: findings.filter(
      (finding) => finding.relation === "potential_inconsistency"
    ).length,
    calculationVersion: "deposition-deterministic-v1",
    schemaVersion: DEPOSITION_ANALYSIS_SCHEMA_VERSION,
    createdByUserId: params.uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  await projectRef(params.uid, params.projectId).set(
    {
      analysisCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await recordActivity({
    uid: params.uid,
    caseId: params.caseId,
    projectId: params.projectId,
    eventType: "attorney_deposition_analysis_created",
    subjectId: ref.id,
    metadata: {
      comparisonCount: findings.length,
      potentialInconsistencyCount: findings.filter(
        (finding) => finding.relation === "potential_inconsistency"
      ).length,
      aiUsed: false,
    },
  });
  return plain({
    analysisId: ref.id,
    title,
    mode: "deterministic",
    findings,
  }) as Record<string, unknown>;
}

export async function saveDepositionQuestion(params: {
  uid: string;
  caseId: string;
  projectId: string;
  questionSetId: string;
  questionId?: unknown;
  expectedVersion?: unknown;
  purpose: unknown;
  text: unknown;
  notes?: unknown;
  sourceRefs?: unknown;
  sortIndex?: unknown;
}): Promise<Record<string, unknown>> {
  await requireProject(params.uid, params.caseId, params.projectId);
  const setRef = questionSetsCol(params.uid, params.projectId).doc(params.questionSetId);
  const setSnap = await setRef.get();
  if (!setSnap.exists) throw new HttpsError("not-found", "Question set not found.");
  const questionId = optionalString(params.questionId, 240);
  const ref = questionId
    ? questionsCol(params.uid, params.projectId, params.questionSetId).doc(questionId)
    : questionsCol(params.uid, params.projectId, params.questionSetId).doc();
  const text = assertNeutralLanguage(params.text, "text");
  const notesRaw = optionalString(params.notes, 3_000);
  if (notesRaw) assertNeutralLanguage(notesRaw, "notes");
  const purpose = normalizeQuestionPurpose(params.purpose);
  const sourceRefs = sanitizeRecordRefs(params.sourceRefs, 30);
  const sortIndexRaw = Number(params.sortIndex ?? Date.now());
  const sortIndex = Number.isFinite(sortIndexRaw) ? sortIndexRaw : Date.now();
  let previousVersion: number | null = null;
  let version = 1;
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      previousVersion = assertVersion(existing.data()?.["version"], params.expectedVersion);
      version = previousVersion + 1;
      tx.update(ref, {
        purpose,
        text,
        notes: notesRaw || null,
        sourceRefs,
        sortIndex,
        version,
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      if (questionId) throw new HttpsError("not-found", "Question not found.");
      tx.set(ref, {
        questionId: ref.id,
        questionSetId: params.questionSetId,
        projectId: params.projectId,
        caseId: params.caseId,
        ownerUserId: params.uid,
        purpose,
        text,
        notes: notesRaw || null,
        sourceRefs,
        sortIndex,
        version: 1,
        schemaVersion: DEPOSITION_QUESTION_SCHEMA_VERSION,
        createdByUserId: params.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(setRef, {
        questionCount: FieldValue.increment(1),
        version: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.update(projectRef(params.uid, params.projectId), {
        questionCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  });
  await recordActivity({
    uid: params.uid,
    caseId: params.caseId,
    projectId: params.projectId,
    eventType: questionId
      ? "attorney_deposition_question_updated"
      : "attorney_deposition_question_created",
    subjectId: ref.id,
    previousVersion,
    newVersion: version,
    metadata: { questionSetId: params.questionSetId, purpose },
  });
  return { questionId: ref.id, questionSetId: params.questionSetId, version, purpose };
}

export async function createWorksheetVersion(params: {
  uid: string;
  caseId: string;
  projectId: string;
  label?: unknown;
}): Promise<Record<string, unknown>> {
  const detail = await getDepositionProject(params);
  const ref = versionsCol(params.uid, params.projectId).doc();
  const snapshot = {
    project: detail["project"],
    analyses: detail["analyses"],
    questionSets: detail["questionSets"],
  };
  let versionNumber = 0;
  await db.runTransaction(async (tx) => {
    const project = await loadProjectForWrite(
      tx,
      params.uid,
      params.caseId,
      params.projectId
    );
    versionNumber = Number(project["worksheetVersionCount"] ?? 0) + 1;
    const rawLabel = optionalString(params.label, 180);
    const label = rawLabel
      ? assertNeutralLanguage(rawLabel, "label").slice(0, 180)
      : `Worksheet version ${versionNumber}`;
    tx.set(ref, {
      worksheetVersionId: ref.id,
      projectId: params.projectId,
      caseId: params.caseId,
      ownerUserId: params.uid,
      versionNumber,
      label,
      snapshot,
      immutable: true,
      schemaVersion: DEPOSITION_WORKSHEET_SCHEMA_VERSION,
      createdByUserId: params.uid,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.update(projectRef(params.uid, params.projectId), {
      worksheetVersionCount: versionNumber,
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  await recordActivity({
    uid: params.uid,
    caseId: params.caseId,
    projectId: params.projectId,
    eventType: "attorney_deposition_worksheet_version_created",
    subjectId: ref.id,
    newVersion: versionNumber,
  });
  return plain({
    worksheetVersionId: ref.id,
    versionNumber,
    worksheet: snapshot,
  }) as Record<string, unknown>;
}
