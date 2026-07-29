/**
 * Attorney Decision Log + Strategy Workspace callables (Phase 4), flag-gated
 * (default OFF). Every callable: auth → App Check → feature flag → attorney
 * matter access → schema validation → audit write → safe errors.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess, requireAttorneyUid } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import { db } from "../../firebase_init";
import {
  createDecisionLog as svcCreateDecisionLog,
  listDecisionLogs as svcListDecisionLogs,
  listStrategyNotes as svcListStrategyNotes,
  updateDecisionLog as svcUpdateDecisionLog,
  upsertStrategyNote as svcUpsertStrategyNote,
} from "./decision_log_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

async function gateDecisionLog(request: {
  auth?: { uid: string };
  app?: unknown;
}): Promise<void> {
  await verifyAppCheck(request);
  await assertLegaltechFlagEnabled("attorneyDecisionLogEnabled");
}

async function gateStrategyWorkspace(request: {
  auth?: { uid: string };
  app?: unknown;
}): Promise<void> {
  await verifyAppCheck(request);
  await assertLegaltechFlagEnabled("attorneyStrategyWorkspaceEnabled");
}

// --- Decision logs ----------------------------------------------------------

export const listAttorneyDecisionLogs = onCall(OPTS, async (request) => {
  await gateDecisionLog(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "viewDecisionLogs",
  });
  return svcListDecisionLogs({
    uid,
    caseId,
    limit: request.data?.limit,
    includeEntries: request.data?.includeEntries === true,
  });
});

export const createAttorneyDecisionLog = onCall(OPTS, async (request) => {
  await gateDecisionLog(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "addAttorneyConclusions",
  });
  return svcCreateDecisionLog({
    uid,
    caseId,
    title: request.data?.title,
    category: request.data?.category,
    decisionDate: request.data?.decisionDate,
    body: request.data?.body,
    recordRefs: request.data?.recordRefs,
    tags: request.data?.tags,
  });
});

export const updateAttorneyDecisionLog = onCall(OPTS, async (request) => {
  await gateDecisionLog(request);
  const { uid } = await requireAttorneyUid(request);
  const decisionLogId = str(request.data?.decisionLogId, "decisionLogId");

  // Resolve the matter from the owned log, then re-verify active matter access
  // so revoked counsel access blocks further writes even on existing work product.
  const logSnap = await db
    .collection("users")
    .doc(uid)
    .collection("attorneyDecisionLogs")
    .doc(decisionLogId)
    .get();
  if (!logSnap.exists) {
    throw new HttpsError("not-found", "Decision log not found.");
  }
  const caseId = String(logSnap.data()?.["caseId"] ?? "");
  await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "addAttorneyConclusions",
  });

  const appendEntryRaw = request.data?.appendEntry;
  const appendEntry =
    appendEntryRaw && typeof appendEntryRaw === "object"
      ? {
          body: (appendEntryRaw as Record<string, unknown>)["body"],
          decisionDate: (appendEntryRaw as Record<string, unknown>)["decisionDate"],
          recordRefs: (appendEntryRaw as Record<string, unknown>)["recordRefs"],
          entryType: (appendEntryRaw as Record<string, unknown>)["entryType"],
        }
      : undefined;

  return svcUpdateDecisionLog({
    uid,
    decisionLogId,
    title: request.data?.title,
    status: request.data?.status,
    tags: request.data?.tags,
    appendEntry,
  });
});

// --- Strategy workspace ------------------------------------------------------

export const listAttorneyStrategyNotes = onCall(OPTS, async (request) => {
  await gateStrategyWorkspace(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "addPrivateNotes",
  });
  return svcListStrategyNotes({ uid, caseId, limit: request.data?.limit });
});

export const upsertAttorneyStrategyNote = onCall(OPTS, async (request) => {
  await gateStrategyWorkspace(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "addPrivateNotes",
  });
  return svcUpsertStrategyNote({
    uid,
    caseId,
    noteId: request.data?.noteId,
    title: request.data?.title,
    body: request.data?.body,
    tags: request.data?.tags,
  });
});
