/**
 * Secure Phase 6 deposition-preparation callables.
 *
 * Gate order: App Check, default-OFF feature flag, attorney authentication,
 * active matter access, granular permission, validation, service operation.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { AttorneyPermissionKey } from "../attorney_org_models";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  createDepositionProject as svcCreateProject,
  createDeterministicAnalysis as svcCreateAnalysis,
  createWorksheetVersion as svcCreateWorksheetVersion,
  getDepositionProject as svcGetProject,
  listDepositionProjects as svcListProjects,
  saveDepositionQuestion as svcSaveQuestion,
  updateDepositionProject as svcUpdateProject,
} from "./deposition_service";
import { requireString } from "./deposition_models";

const OPTS = { region: "us-central1" } as const;

interface GateRequest {
  auth?: { uid: string };
  app?: unknown;
  data?: Record<string, unknown>;
}

async function gate(
  request: GateRequest,
  permission: AttorneyPermissionKey
): Promise<{ uid: string; caseId: string }> {
  await verifyAppCheck(request);
  await assertLegaltechFlagEnabled("depositionPreparationEnabled");
  const caseId = requireString(request.data?.["caseId"], "caseId", 240);
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission,
  });
  return { uid, caseId };
}

async function safe<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    console.error("deposition_workspace_internal_error", error);
    throw new HttpsError("internal", "The deposition workspace could not complete this action.");
  }
}

export const createAttorneyDepositionProject = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcCreateProject({
      uid,
      caseId,
      title: request.data?.title,
      deponentName: request.data?.deponentName,
      depositionDate: request.data?.depositionDate,
      notes: request.data?.notes,
    });
  })
);

export const listAttorneyDepositionProjects = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcListProjects({ uid, caseId });
  })
);

export const getAttorneyDepositionProject = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcGetProject({
      uid,
      caseId,
      projectId: requireString(request.data?.projectId, "projectId", 240),
    });
  })
);

export const updateAttorneyDepositionProject = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcUpdateProject({
      uid,
      caseId,
      projectId: requireString(request.data?.projectId, "projectId", 240),
      expectedVersion: request.data?.expectedVersion,
      title: request.data?.title,
      deponentName: request.data?.deponentName,
      depositionDate: request.data?.depositionDate,
      notes: request.data?.notes,
      status: request.data?.status,
    });
  })
);

export const analyzeAttorneyDepositionRecords = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcCreateAnalysis({
      uid,
      caseId,
      projectId: requireString(request.data?.projectId, "projectId", 240),
      title: request.data?.title,
      comparisons: request.data?.comparisons,
    });
  })
);

export const saveAttorneyDepositionQuestion = onCall(OPTS, async (request) =>
  safe(async () => {
    const { uid, caseId } = await gate(request, "useDepositionWorkspace");
    return svcSaveQuestion({
      uid,
      caseId,
      projectId: requireString(request.data?.projectId, "projectId", 240),
      questionSetId: requireString(
        request.data?.questionSetId,
        "questionSetId",
        240
      ),
      questionId: request.data?.questionId,
      expectedVersion: request.data?.expectedVersion,
      purpose: request.data?.purpose,
      text: request.data?.text,
      notes: request.data?.notes,
      sourceRefs: request.data?.sourceRefs,
      sortIndex: request.data?.sortIndex,
    });
  })
);

export const createAttorneyDepositionWorksheetVersion = onCall(
  OPTS,
  async (request) =>
    safe(async () => {
      const { uid, caseId } = await gate(request, "exportReports");
      return svcCreateWorksheetVersion({
        uid,
        caseId,
        projectId: requireString(request.data?.projectId, "projectId", 240),
        label: request.data?.label,
      });
    })
);
