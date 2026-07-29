/**
 * Team-shared attorney exhibit workspace callables (Phase 3.1).
 *
 * Every callable runs the same gate chain:
 *   auth → App Check → feature flag → org membership → active matter access
 *   → granular permission → schema validation → optimistic concurrency
 *   → authorized reads only → audit write → safe errors.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import {
  assertLegaltechFlagEnabled,
  isLegaltechFlagEnabled,
} from "../feature_flags_legaltech";
import {
  OrgMemberContext,
  requireTeamExhibitAccess,
} from "./org_membership";
import { normalizeLockState } from "./team_exhibit_models";
import { TeamExhibitPermission } from "./team_roles";
import {
  addTeamExhibitCollaborator as svcAddCollaborator,
  addTeamExhibitItem as svcAddItem,
  addTeamExhibitNote as svcAddNote,
  addTeamExhibitRedaction as svcAddRedaction,
  archiveTeamExhibitSet as svcArchiveSet,
  assignTeamExhibitLeadAttorney as svcAssignLead,
  clonePrivateExhibitToTeam as svcClonePrivate,
  createTeamExhibitSet as svcCreateSet,
  createVersionSnapshot as svcCreateVersion,
  generateTeamExhibitManifest as svcGenerateManifest,
  getTeamExhibitSet as svcGetSet,
  listTeamExhibitActivity as svcListActivity,
  listTeamExhibitSets as svcListSets,
  listTeamExhibitVersions as svcListVersions,
  overrideTeamExhibitLock as svcOverrideLock,
  removeTeamExhibitCollaborator as svcRemoveCollaborator,
  removeTeamExhibitItem as svcRemoveItem,
  removeTeamExhibitRedaction as svcRemoveRedaction,
  reorderTeamExhibitItems as svcReorderItems,
  restoreTeamExhibitSet as svcRestoreSet,
  restoreTeamExhibitVersion as svcRestoreVersion,
  setTeamExhibitLock as svcSetLock,
  sharePrivateTeamSet as svcSharePrivate,
  transferTeamExhibitOwnership as svcTransferOwnership,
  updateTeamExhibitCollaboratorPermissions as svcUpdateCollaboratorPerms,
  updateTeamExhibitSet as svcUpdateSet,
} from "./team_exhibit_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

function strArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((x) => String(x)) : [];
}

async function versioningEnabled(): Promise<boolean> {
  return isLegaltechFlagEnabled("teamExhibitVersioningEnabled");
}

/** App Check + team flag + org membership + matter access + permission. */
async function gate(params: {
  request: { auth?: { uid: string }; app?: unknown; data?: unknown };
  permission: TeamExhibitPermission;
}): Promise<{ ctx: OrgMemberContext; caseId: string }> {
  await verifyAppCheck(params.request);
  await assertLegaltechFlagEnabled("teamSharedExhibitsEnabled");
  const data = (params.request.data ?? {}) as Record<string, unknown>;
  const caseId = str(data["caseId"], "caseId");
  const ctx = await requireTeamExhibitAccess({
    request: params.request,
    organizationId: data["organizationId"],
    caseId,
    permission: params.permission,
  });
  return { ctx, caseId };
}

// Organization bootstrap callables live in functions/src/attorney_organization.ts
// (core counsel tenancy — not gated by team-exhibit feature flags).

// --- Set lifecycle ---------------------------------------------------------

export const createTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "createTeamExhibitSets",
  });
  return svcCreateSet({
    ctx,
    caseId,
    title: request.data?.title,
    labelScheme: request.data?.labelScheme,
    visibility: request.data?.visibility,
  });
});

export const listTeamExhibitSets = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "viewTeamExhibitSets",
  });
  return svcListSets({
    ctx,
    caseId,
    includeArchived: request.data?.includeArchived === true,
  });
});

export const getTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "viewTeamExhibitSets",
  });
  return svcGetSet({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
  });
});

export const updateTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  return svcUpdateSet({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
    overrideLock: request.data?.overrideLock === true,
    title: request.data?.title,
    status: request.data?.status,
    labelScheme: request.data?.labelScheme,
    contradictionPairs: request.data?.contradictionPairs,
    versioningEnabled: await versioningEnabled(),
  });
});

export const deleteOrArchiveTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "archiveTeamExhibitSets",
  });
  // Archive is the only supported destructive path — work product is retained.
  return svcArchiveSet({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

export const restoreTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "restoreTeamExhibitSets",
  });
  return svcRestoreSet({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

// --- Items -----------------------------------------------------------------

export const addTeamExhibitItem = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  return svcAddItem({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
    overrideLock: request.data?.overrideLock === true,
    recordType: request.data?.recordType,
    recordId: request.data?.recordId,
    recordPath: request.data?.recordPath,
    sourceContextNote: request.data?.sourceContextNote,
    canonicalPayloadHash: request.data?.canonicalPayloadHash,
    versioningEnabled: await versioningEnabled(),
  });
});

export const removeTeamExhibitItem = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  return svcRemoveItem({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    itemId: str(request.data?.itemId, "itemId"),
    expectedVersion: request.data?.expectedVersion,
    overrideLock: request.data?.overrideLock === true,
    versioningEnabled: await versioningEnabled(),
  });
});

export const reorderTeamExhibitItems = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "reorderTeamExhibitItems",
  });
  return svcReorderItems({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    orderedItemIds: strArray(request.data?.orderedItemIds),
    expectedVersion: request.data?.expectedVersion,
    overrideLock: request.data?.overrideLock === true,
    versioningEnabled: await versioningEnabled(),
  });
});

// --- Redactions ------------------------------------------------------------

export const addTeamExhibitRedaction = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "addTeamRedactions",
  });
  await assertLegaltechFlagEnabled("redactionEnabled");
  return svcAddRedaction({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
    targetType: request.data?.targetType,
    targetId: request.data?.targetId,
    recordPath: request.data?.recordPath,
    mode: request.data?.mode,
    spans: request.data?.spans,
    regions: request.data?.regions,
    reason: request.data?.reason,
    itemId: request.data?.itemId,
    overrideLock: request.data?.overrideLock === true,
  });
});

export const removeTeamExhibitRedaction = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "removeTeamRedactions",
  });
  await assertLegaltechFlagEnabled("redactionEnabled");
  return svcRemoveRedaction({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    redactionId: str(request.data?.redactionId, "redactionId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

export const addTeamExhibitNote = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({ request, permission: "addTeamNotes" });
  return svcAddNote({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    itemId: request.data?.itemId,
    note: request.data?.note,
    expectedVersion: request.data?.expectedVersion,
  });
});

// --- Collaborators / ownership --------------------------------------------

export const addTeamExhibitCollaborator = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "manageTeamMembers",
  });
  return svcAddCollaborator({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    collaboratorUserId: str(request.data?.collaboratorUserId, "collaboratorUserId"),
    role: request.data?.role,
    permissions: request.data?.permissions,
    expectedVersion: request.data?.expectedVersion,
  });
});

export const removeTeamExhibitCollaborator = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "manageTeamMembers",
  });
  return svcRemoveCollaborator({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    collaboratorUserId: str(request.data?.collaboratorUserId, "collaboratorUserId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

export const updateTeamExhibitCollaboratorPermissions = onCall(
  OPTS,
  async (request) => {
    const { ctx, caseId } = await gate({
      request,
      permission: "manageTeamMembers",
    });
    return svcUpdateCollaboratorPerms({
      ctx,
      caseId,
      exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
      collaboratorUserId: str(
        request.data?.collaboratorUserId,
        "collaboratorUserId"
      ),
      role: request.data?.role,
      permissions: request.data?.permissions,
      expectedVersion: request.data?.expectedVersion,
    });
  }
);

export const assignTeamExhibitLeadAttorney = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "manageTeamMembers",
  });
  return svcAssignLead({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    leadAttorneyUserId: str(request.data?.leadAttorneyUserId, "leadAttorneyUserId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

export const transferTeamExhibitOwnership = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "manageTeamMembers",
  });
  return svcTransferOwnership({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    newOwnerUserId: str(request.data?.newOwnerUserId, "newOwnerUserId"),
    expectedVersion: request.data?.expectedVersion,
  });
});

// --- Locking ---------------------------------------------------------------

export const lockTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "lockTeamExhibitSets",
  });
  await assertLegaltechFlagEnabled("teamExhibitLockingEnabled");
  const requested = normalizeLockState(request.data?.lockState ?? "soft_locked");
  if (requested === "unlocked") {
    throw new HttpsError(
      "invalid-argument",
      "Use unlockTeamExhibitSet to release a lock."
    );
  }
  return svcSetLock({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    lockState: requested,
    expectedVersion: request.data?.expectedVersion,
  });
});

export const unlockTeamExhibitSet = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "unlockTeamExhibitSets",
  });
  await assertLegaltechFlagEnabled("teamExhibitLockingEnabled");
  return svcSetLock({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    lockState: "unlocked",
    expectedVersion: request.data?.expectedVersion,
  });
});

export const overrideTeamExhibitLock = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "lockTeamExhibitSets",
  });
  await assertLegaltechFlagEnabled("teamExhibitLockingEnabled");
  return svcOverrideLock({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    expectedVersion: request.data?.expectedVersion,
    reason: request.data?.reason,
  });
});

// --- Versions --------------------------------------------------------------

export const createTeamExhibitVersion = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  await assertLegaltechFlagEnabled("teamExhibitVersioningEnabled");
  const exhibitSetId = str(request.data?.exhibitSetId, "exhibitSetId");
  const version = Number(request.data?.expectedVersion);
  if (!Number.isFinite(version)) {
    throw new HttpsError("invalid-argument", "expectedVersion is required.");
  }
  return svcCreateVersion({
    ctx,
    caseId,
    exhibitSetId,
    version,
    changedFields: strArray(request.data?.changedFields),
    reason: String(request.data?.reason ?? "manual_snapshot"),
  });
});

export const listTeamExhibitVersions = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "viewTeamExhibitHistory",
  });
  return svcListVersions({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
  });
});

export const restoreTeamExhibitVersion = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  await assertLegaltechFlagEnabled("teamExhibitVersioningEnabled");
  return svcRestoreVersion({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    versionId: str(request.data?.versionId, "versionId"),
    expectedVersion: request.data?.expectedVersion,
    versioningEnabled: true,
  });
});

export const listTeamExhibitActivity = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "viewTeamExhibitHistory",
  });
  await assertLegaltechFlagEnabled("teamExhibitActivityLogEnabled");
  return svcListActivity({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
  });
});

// --- Legacy private-set compatibility -------------------------------------

export const clonePrivateExhibitToTeam = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "createTeamExhibitSets",
  });
  return svcClonePrivate({
    ctx,
    caseId,
    legacySetId: str(request.data?.legacySetId, "legacySetId"),
    confirm: request.data?.confirm,
    convert: false,
  });
});

export const convertPrivateExhibitToTeam = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "createTeamExhibitSets",
  });
  return svcClonePrivate({
    ctx,
    caseId,
    legacySetId: str(request.data?.legacySetId, "legacySetId"),
    confirm: request.data?.confirm,
    convert: true,
  });
});

export const sharePrivateExhibitWithTeam = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "editTeamExhibitSets",
  });
  return svcSharePrivate({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    confirm: request.data?.confirm,
    expectedVersion: request.data?.expectedVersion,
  });
});

// --- Manifest / export ----------------------------------------------------

export const generateTeamExhibitManifest = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "exportTeamExhibits",
  });
  return svcGenerateManifest({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    idempotencyKey: request.data?.idempotencyKey,
  });
});

export const generateTeamExhibitExport = onCall(OPTS, async (request) => {
  const { ctx, caseId } = await gate({
    request,
    permission: "exportTeamExhibits",
  });
  return svcGenerateManifest({
    ctx,
    caseId,
    exhibitSetId: str(request.data?.exhibitSetId, "exhibitSetId"),
    idempotencyKey: request.data?.idempotencyKey,
    markExported: true,
  });
});
