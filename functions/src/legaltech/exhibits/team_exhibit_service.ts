/**
 * Team-shared attorney exhibit workspace service (Phase 3.1).
 *
 * Stores references, overlays, immutable version snapshots, and activity only.
 * Source evidence (messages, expenses, calendars, documents, custody,
 * integrity records) is never copied, moved, or modified.
 */

import { FieldValue, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { writeLegaltechAuditEvent } from "../audit_event";
import {
  assertRecordType,
  exhibitLabelForIndex,
  normalizeLabelScheme,
  normalizeRedactionMode,
  sanitizeSpans,
} from "./exhibit_models";
import { OrgMemberContext } from "./org_membership";
import {
  assertExpectedVersion,
  assertLockAllowsEdit,
  assertNotArchived,
  changedFieldsBetween,
  clampText,
  computeEventHash,
  normalizeLockState,
  normalizeTeamStatus,
  normalizeVisibility,
  requireStrField,
  TEAM_EXHIBIT_ACTIVITY_SCHEMA_VERSION,
  TEAM_EXHIBIT_ITEM_SCHEMA_VERSION,
  TEAM_EXHIBIT_SET_SCHEMA_VERSION,
  TEAM_EXHIBIT_VERSION_SCHEMA_VERSION,
  TEAM_REDACTION_SCHEMA_VERSION,
  TeamExhibitAuditEventType,
  TeamExhibitLockState,
} from "./team_exhibit_models";
import {
  effectiveTeamPermissions,
  normalizeTeamRole,
  sanitizeTeamPermissions,
} from "./team_roles";

function mattersCol(organizationId: string, caseId: string) {
  return db
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("matters")
    .doc(caseId);
}

function setsCol(organizationId: string, caseId: string) {
  return mattersCol(organizationId, caseId).collection("exhibitSets");
}

function setRef(organizationId: string, caseId: string, setId: string) {
  return setsCol(organizationId, caseId).doc(setId);
}

function itemsCol(organizationId: string, caseId: string, setId: string) {
  return setRef(organizationId, caseId, setId).collection("items");
}

function redactionsCol(organizationId: string, caseId: string, setId: string) {
  return setRef(organizationId, caseId, setId).collection("redactions");
}

function versionsCol(organizationId: string, caseId: string, setId: string) {
  return setRef(organizationId, caseId, setId).collection("versions");
}

function activityCol(organizationId: string, caseId: string, setId: string) {
  return setRef(organizationId, caseId, setId).collection("activity");
}

function idempotencyCol(organizationId: string, caseId: string, setId: string) {
  return setRef(organizationId, caseId, setId).collection("idempotency");
}

// ---------------------------------------------------------------------------
// Audit + activity
// ---------------------------------------------------------------------------

export interface TeamAuditParams {
  eventType: TeamExhibitAuditEventType;
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  previousVersion?: number | null;
  newVersion?: number | null;
  changedFields?: string[];
  sourceRecordIds?: string[];
  exportId?: string | null;
  extra?: Record<string, unknown>;
}

async function recordTeamEvent(params: TeamAuditParams): Promise<string> {
  const {
    eventType,
    ctx,
    caseId,
    exhibitSetId,
    previousVersion = null,
    newVersion = null,
    changedFields = [],
    sourceRecordIds = [],
    exportId = null,
  } = params;

  const eventHash = computeEventHash({
    eventType,
    organizationId: ctx.organizationId,
    caseId,
    exhibitSetId,
    actorUserId: ctx.uid,
    actorRole: ctx.role,
    previousVersion,
    newVersion,
    changedFields,
    sourceRecordIds,
    exportId,
  });

  const activityWrites: Promise<unknown>[] = [];

  if (exhibitSetId) {
    const ref = activityCol(ctx.organizationId, caseId, exhibitSetId).doc();
    activityWrites.push(
      ref.set({
        activityId: ref.id,
        organizationId: ctx.organizationId,
        caseId,
        exhibitSetId,
        eventType,
        actorUserId: ctx.uid,
        actorRole: ctx.role,
        actorDisplayName: ctx.displayName,
        previousVersion,
        newVersion,
        changedFields,
        sourceRecordIds,
        exportId,
        eventHash,
        schemaVersion: TEAM_EXHIBIT_ACTIVITY_SCHEMA_VERSION,
        timestamp: FieldValue.serverTimestamp(),
        ...(params.extra ?? {}),
      })
    );
  }

  activityWrites.push(
    writeLegaltechAuditEvent({
      eventType,
      actorUserId: ctx.uid,
      actorRole: ctx.role,
      caseId,
      organizationId: ctx.organizationId,
      attorneyUserId: ctx.uid,
      subjectType: "team_exhibit_set",
      subjectId: exhibitSetId || null,
      metadata: {
        previousVersion,
        newVersion,
        changedFields,
        sourceRecordIds,
        exportId,
        eventHash,
        ...(params.extra ?? {}),
      },
    })
  );

  await Promise.all(activityWrites);
  return eventHash;
}

/** Records a denial so security review has an append-only trail. */
export async function recordAccessDenied(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId?: string;
  reason: string;
}): Promise<void> {
  await recordTeamEvent({
    eventType: "team_exhibit_access_denied",
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId ?? "",
    extra: { reason: clampText(params.reason, 300) },
  });
}

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

async function withIdempotency<T extends Record<string, unknown>>(
  params: {
    organizationId: string;
    caseId: string;
    exhibitSetId: string;
    idempotencyKey?: unknown;
    actorUserId: string;
  },
  work: () => Promise<T>
): Promise<T> {
  const key = String(params.idempotencyKey ?? "").trim().slice(0, 200);
  if (!key) return work();

  const ref = idempotencyCol(
    params.organizationId,
    params.caseId,
    params.exhibitSetId
  ).doc(key);
  const existing = await ref.get();
  if (existing.exists) {
    const cached = existing.data()?.["result"];
    if (cached && typeof cached === "object") {
      return { ...(cached as T), idempotentReplay: true } as unknown as T;
    }
  }
  const result = await work();
  await ref.set({
    idempotencyKey: key,
    actorUserId: params.actorUserId,
    result,
    createdAt: FieldValue.serverTimestamp(),
  });
  return result;
}

// ---------------------------------------------------------------------------
// Read helpers
// ---------------------------------------------------------------------------

async function loadSetForWrite(
  tx: Transaction,
  organizationId: string,
  caseId: string,
  setId: string
): Promise<Record<string, unknown>> {
  const snap = await tx.get(setRef(organizationId, caseId, setId));
  if (!snap.exists) {
    throw new HttpsError("not-found", "Exhibit set not found.");
  }
  return snap.data() as Record<string, unknown>;
}

function assertSetVisibleTo(
  set: Record<string, unknown>,
  ctx: OrgMemberContext
): void {
  const visibility = normalizeVisibility(set["visibility"]);
  if (visibility === "team") return;
  const owner = String(set["ownerUserId"] ?? "");
  const collaborators = Array.isArray(set["collaboratorUserIds"])
    ? (set["collaboratorUserIds"] as unknown[]).map((x) => String(x))
    : [];
  if (owner === ctx.uid || collaborators.includes(ctx.uid)) return;
  throw new HttpsError("permission-denied", "This exhibit set is private.");
}

function publicSetView(set: Record<string, unknown>): Record<string, unknown> {
  return {
    exhibitSetId: set["exhibitSetId"],
    organizationId: set["organizationId"],
    caseId: set["caseId"],
    title: set["title"],
    labelScheme: set["labelScheme"],
    visibility: set["visibility"],
    status: set["status"],
    lockState: set["lockState"],
    version: set["version"],
    itemCount: set["itemCount"],
    ownerUserId: set["ownerUserId"],
    createdByUserId: set["createdByUserId"],
    createdByDisplayName: set["createdByDisplayName"],
    assignedLeadAttorneyUserId: set["assignedLeadAttorneyUserId"],
    collaboratorUserIds: set["collaboratorUserIds"],
    collaboratorRoles: set["collaboratorRoles"],
    lastEditedByUserId: set["lastEditedByUserId"],
    lockedByUserId: set["lockedByUserId"],
    archivedByUserId: set["archivedByUserId"],
    legacySourceSetId: set["legacySourceSetId"],
    contradictionPairs: set["contradictionPairs"],
  };
}

// ---------------------------------------------------------------------------
// Versioning
// ---------------------------------------------------------------------------

async function snapshotItems(
  organizationId: string,
  caseId: string,
  setId: string
): Promise<Array<Record<string, unknown>>> {
  const snap = await itemsCol(organizationId, caseId, setId)
    .orderBy("sortIndex", "asc")
    .get();
  return snap.docs.map((d) => {
    const m = d.data();
    return {
      itemId: d.id,
      recordType: m["recordType"],
      recordId: m["recordId"],
      recordPath: m["recordPath"],
      exhibitLabel: m["exhibitLabel"],
      sortIndex: m["sortIndex"],
      sourceContextNote: m["sourceContextNote"],
      redactionIds: m["redactionIds"] ?? [],
      canonicalPayloadHash: m["canonicalPayloadHash"] ?? null,
    };
  });
}

/** Writes an immutable snapshot. Never mutates or deletes prior versions. */
export async function createVersionSnapshot(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  version: number;
  changedFields: string[];
  reason: string;
  restoredFromVersion?: number | null;
}): Promise<Record<string, unknown>> {
  const { ctx, caseId, exhibitSetId, version } = params;
  const setSnap = await setRef(ctx.organizationId, caseId, exhibitSetId).get();
  if (!setSnap.exists) {
    throw new HttpsError("not-found", "Exhibit set not found.");
  }
  const items = await snapshotItems(ctx.organizationId, caseId, exhibitSetId);
  const snapshot = {
    set: publicSetView(setSnap.data() as Record<string, unknown>),
    items,
  };
  const ref = versionsCol(ctx.organizationId, caseId, exhibitSetId).doc();
  await ref.set({
    versionId: ref.id,
    version,
    organizationId: ctx.organizationId,
    caseId,
    exhibitSetId,
    snapshot,
    snapshotHash: computeEventHash(snapshot),
    changedFields: params.changedFields,
    reason: clampText(params.reason, 200) || "material_change",
    restoredFromVersion: params.restoredFromVersion ?? null,
    createdByUserId: ctx.uid,
    createdByDisplayName: ctx.displayName,
    schemaVersion: TEAM_EXHIBIT_VERSION_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  });

  await recordTeamEvent({
    eventType: "team_exhibit_version_created",
    ctx,
    caseId,
    exhibitSetId,
    newVersion: version,
    changedFields: params.changedFields,
    extra: { versionId: ref.id, reason: params.reason },
  });

  return { versionId: ref.id, version, snapshotHash: computeEventHash(snapshot) };
}

// ---------------------------------------------------------------------------
// Set lifecycle
// ---------------------------------------------------------------------------

export async function createTeamExhibitSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  title: unknown;
  labelScheme?: unknown;
  visibility?: unknown;
  legacySourceSetId?: string | null;
  legacySourceOwnerUserId?: string | null;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const ref = setsCol(ctx.organizationId, caseId).doc();
  const now = FieldValue.serverTimestamp();

  const doc = {
    exhibitSetId: ref.id,
    organizationId: ctx.organizationId,
    caseId,
    title: clampText(params.title, 160) || "Untitled exhibit set",
    labelScheme: normalizeLabelScheme(params.labelScheme),
    visibility: normalizeVisibility(params.visibility),
    status: "draft",
    lockState: "unlocked" as TeamExhibitLockState,
    createdByUserId: ctx.uid,
    createdByDisplayName: ctx.displayName,
    ownerUserId: ctx.uid,
    assignedLeadAttorneyUserId: null,
    collaboratorUserIds: [ctx.uid],
    collaboratorRoles: {
      [ctx.uid]: { role: ctx.role, permissions: [] },
    },
    version: 1,
    itemCount: 0,
    contradictionPairs: [] as Array<Record<string, unknown>>,
    lastEditedByUserId: ctx.uid,
    lastEditedAt: now,
    lockedByUserId: null,
    lockedAt: null,
    archivedByUserId: null,
    archivedAt: null,
    legacySourceSetId: params.legacySourceSetId ?? null,
    legacySourceOwnerUserId: params.legacySourceOwnerUserId ?? null,
    schemaVersion: TEAM_EXHIBIT_SET_SCHEMA_VERSION,
    createdAt: now,
    updatedAt: now,
  };
  await ref.set(doc);

  await recordTeamEvent({
    eventType: "team_exhibit_set_created",
    ctx,
    caseId,
    exhibitSetId: ref.id,
    newVersion: 1,
    changedFields: ["created"],
    extra: {
      visibility: doc.visibility,
      legacySourceSetId: doc.legacySourceSetId,
    },
  });

  return {
    exhibitSetId: ref.id,
    organizationId: ctx.organizationId,
    caseId,
    title: doc.title,
    visibility: doc.visibility,
    version: 1,
  };
}

export async function listTeamExhibitSets(params: {
  ctx: OrgMemberContext;
  caseId: string;
  includeArchived?: boolean;
}): Promise<Record<string, unknown>> {
  const caseId = requireStrField(params.caseId, "caseId");
  const snap = await setsCol(params.ctx.organizationId, caseId)
    .orderBy("updatedAt", "desc")
    .limit(200)
    .get();

  const sets: Array<Record<string, unknown>> = [];
  for (const d of snap.docs) {
    const data = d.data() as Record<string, unknown>;
    if (
      !params.includeArchived &&
      normalizeTeamStatus(data["status"]) === "archived"
    ) {
      continue;
    }
    // Private team-workspace sets are only listed for owner/collaborators.
    const visibility = normalizeVisibility(data["visibility"]);
    if (visibility === "private") {
      const owner = String(data["ownerUserId"] ?? "");
      const collaborators = Array.isArray(data["collaboratorUserIds"])
        ? (data["collaboratorUserIds"] as unknown[]).map((x) => String(x))
        : [];
      if (owner !== params.ctx.uid && !collaborators.includes(params.ctx.uid)) {
        continue;
      }
    }
    sets.push(publicSetView(data));
  }
  return { caseId, count: sets.length, sets };
}

export async function getTeamExhibitSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
}): Promise<Record<string, unknown>> {
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const snap = await setRef(params.ctx.organizationId, caseId, setId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Exhibit set not found.");
  }
  const data = snap.data() as Record<string, unknown>;
  assertSetVisibleTo(data, params.ctx);

  const items = await snapshotItems(params.ctx.organizationId, caseId, setId);
  const redactions = await redactionsCol(
    params.ctx.organizationId,
    caseId,
    setId
  ).get();

  return {
    set: publicSetView(data),
    items,
    redactions: redactions.docs.map((d) => {
      const m = d.data();
      return {
        redactionId: d.id,
        targetType: m["targetType"],
        targetId: m["targetId"],
        mode: m["mode"],
        reason: m["reason"],
        spanCount: Array.isArray(m["spans"]) ? m["spans"].length : 0,
      };
    }),
  };
}

/**
 * Applies a metadata update under optimistic concurrency + lock rules and
 * bumps the version, writing an immutable snapshot.
 */
export async function updateTeamExhibitSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
  overrideLock?: boolean;
  title?: unknown;
  status?: unknown;
  labelScheme?: unknown;
  contradictionPairs?: unknown;
  versioningEnabled: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const lock = assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: params.overrideLock === true,
    });

    const next: Record<string, unknown> = {};
    if (params.title !== undefined) {
      next["title"] = clampText(params.title, 160) || "Untitled exhibit set";
    }
    if (params.status !== undefined) {
      next["status"] = normalizeTeamStatus(params.status);
    }
    if (params.labelScheme !== undefined) {
      next["labelScheme"] = normalizeLabelScheme(params.labelScheme);
    }
    if (params.contradictionPairs !== undefined) {
      next["contradictionPairs"] = sanitizeContradictionPairs(
        params.contradictionPairs
      );
    }

    const changedFields = changedFieldsBetween(
      Object.fromEntries(Object.keys(next).map((k) => [k, current[k]])),
      next
    );
    const newVersion = previousVersion + 1;

    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        ...next,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { previousVersion, newVersion, changedFields, overrode: lock.overrode };
  });

  if (outcome.overrode) {
    await recordTeamEvent({
      eventType: "team_exhibit_lock_overridden",
      ctx,
      caseId,
      exhibitSetId: setId,
      previousVersion: outcome.previousVersion,
      newVersion: outcome.newVersion,
    });
  }

  if (params.versioningEnabled) {
    await createVersionSnapshot({
      ctx,
      caseId,
      exhibitSetId: setId,
      version: outcome.newVersion,
      changedFields: outcome.changedFields,
      reason: "material_change",
    });
  }

  return {
    exhibitSetId: setId,
    version: outcome.newVersion,
    changedFields: outcome.changedFields,
  };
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
    out.push({ aItemId: a, bItemId: b, note: clampText(r["note"], 2000) });
  }
  return out;
}

export async function archiveTeamExhibitSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const newVersion = previousVersion + 1;
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        status: "archived",
        archivedByUserId: ctx.uid,
        archivedAt: FieldValue.serverTimestamp(),
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_archived",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["status", "archivedAt"],
  });

  return { exhibitSetId: setId, status: "archived", version: outcome.newVersion };
}

export async function restoreTeamExhibitSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const newVersion = previousVersion + 1;
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        status: "draft",
        archivedByUserId: null,
        archivedAt: null,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_restored",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["status"],
  });

  return { exhibitSetId: setId, status: "draft", version: outcome.newVersion };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

export async function addTeamExhibitItem(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
  overrideLock?: boolean;
  recordType: unknown;
  recordId: unknown;
  recordPath?: unknown;
  sourceContextNote?: unknown;
  canonicalPayloadHash?: unknown;
  versioningEnabled: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const recordType = assertRecordType(params.recordType);
  const recordId = requireStrField(params.recordId, "recordId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const lock = assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: params.overrideLock === true,
    });

    const sortIndex = Number(current["itemCount"] ?? 0);
    const scheme = normalizeLabelScheme(current["labelScheme"]);
    const itemRef = itemsCol(ctx.organizationId, caseId, setId).doc();
    const newVersion = previousVersion + 1;

    tx.set(itemRef, {
      itemId: itemRef.id,
      organizationId: ctx.organizationId,
      caseId,
      exhibitSetId: setId,
      recordType,
      recordId,
      recordPath: clampText(params.recordPath, 512),
      exhibitLabel: exhibitLabelForIndex(sortIndex, scheme),
      sortIndex,
      sourceContextNote: clampText(params.sourceContextNote, 2000),
      redactionIds: [] as string[],
      canonicalPayloadHash:
        params.canonicalPayloadHash != null
          ? String(params.canonicalPayloadHash)
          : null,
      addedByUserId: ctx.uid,
      schemaVersion: TEAM_EXHIBIT_ITEM_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        itemCount: sortIndex + 1,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      itemId: itemRef.id,
      exhibitLabel: exhibitLabelForIndex(sortIndex, scheme),
      previousVersion,
      newVersion,
      overrode: lock.overrode,
    };
  });

  if (outcome.overrode) {
    await recordTeamEvent({
      eventType: "team_exhibit_lock_overridden",
      ctx,
      caseId,
      exhibitSetId: setId,
      previousVersion: outcome.previousVersion,
      newVersion: outcome.newVersion,
    });
  }

  await recordTeamEvent({
    eventType: "team_exhibit_item_added",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["items", "itemCount"],
    sourceRecordIds: [recordId],
    extra: { recordType, itemId: outcome.itemId },
  });

  if (params.versioningEnabled) {
    await createVersionSnapshot({
      ctx,
      caseId,
      exhibitSetId: setId,
      version: outcome.newVersion,
      changedFields: ["items"],
      reason: "item_added",
    });
  }

  return {
    itemId: outcome.itemId,
    exhibitLabel: outcome.exhibitLabel,
    version: outcome.newVersion,
  };
}

export async function removeTeamExhibitItem(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  itemId: string;
  expectedVersion: unknown;
  overrideLock?: boolean;
  versioningEnabled: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const itemId = requireStrField(params.itemId, "itemId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: params.overrideLock === true,
    });

    const itemSnap = await tx.get(
      itemsCol(ctx.organizationId, caseId, setId).doc(itemId)
    );
    if (!itemSnap.exists) {
      throw new HttpsError("not-found", "Exhibit item not found.");
    }
    const recordId = String(itemSnap.data()?.["recordId"] ?? "");
    const newVersion = previousVersion + 1;

    tx.delete(itemsCol(ctx.organizationId, caseId, setId).doc(itemId));
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        itemCount: FieldValue.increment(-1),
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion, recordId };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_item_removed",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["items", "itemCount"],
    sourceRecordIds: outcome.recordId ? [outcome.recordId] : [],
    extra: { itemId },
  });

  // Labels stay deterministic after removal.
  await relabelTeamItems(ctx.organizationId, caseId, setId);

  if (params.versioningEnabled) {
    await createVersionSnapshot({
      ctx,
      caseId,
      exhibitSetId: setId,
      version: outcome.newVersion,
      changedFields: ["items"],
      reason: "item_removed",
    });
  }

  return { itemId, version: outcome.newVersion };
}

async function relabelTeamItems(
  organizationId: string,
  caseId: string,
  setId: string
): Promise<void> {
  const setSnap = await setRef(organizationId, caseId, setId).get();
  const scheme = normalizeLabelScheme(setSnap.data()?.["labelScheme"]);
  const snap = await itemsCol(organizationId, caseId, setId)
    .orderBy("sortIndex", "asc")
    .get();
  const batch = db.batch();
  snap.docs.forEach((d, index) => {
    batch.set(
      d.ref,
      { sortIndex: index, exhibitLabel: exhibitLabelForIndex(index, scheme) },
      { merge: true }
    );
  });
  await batch.commit();
}

export async function reorderTeamExhibitItems(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  orderedItemIds: string[];
  expectedVersion: unknown;
  overrideLock?: boolean;
  versioningEnabled: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: params.overrideLock === true,
    });
    const scheme = normalizeLabelScheme(current["labelScheme"]);
    const newVersion = previousVersion + 1;

    params.orderedItemIds.forEach((itemId, index) => {
      tx.set(
        itemsCol(ctx.organizationId, caseId, setId).doc(String(itemId)),
        { sortIndex: index, exhibitLabel: exhibitLabelForIndex(index, scheme) },
        { merge: true }
      );
    });
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_items_reordered",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["items.sortIndex", "items.exhibitLabel"],
  });

  if (params.versioningEnabled) {
    await createVersionSnapshot({
      ctx,
      caseId,
      exhibitSetId: setId,
      version: outcome.newVersion,
      changedFields: ["items"],
      reason: "items_reordered",
    });
  }

  return { exhibitSetId: setId, reordered: params.orderedItemIds.length, version: outcome.newVersion };
}

// ---------------------------------------------------------------------------
// Redactions (overlays only — originals untouched)
// ---------------------------------------------------------------------------

export async function addTeamExhibitRedaction(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
  targetType: unknown;
  targetId: unknown;
  recordPath?: unknown;
  mode?: unknown;
  spans?: unknown;
  regions?: unknown;
  reason?: unknown;
  itemId?: unknown;
  overrideLock?: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const targetType = assertRecordType(params.targetType);
  const targetId = requireStrField(params.targetId, "targetId");
  const mode = normalizeRedactionMode(params.mode);

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: params.overrideLock === true,
    });

    const ref = redactionsCol(ctx.organizationId, caseId, setId).doc();
    const newVersion = previousVersion + 1;
    tx.set(ref, {
      redactionId: ref.id,
      organizationId: ctx.organizationId,
      caseId,
      exhibitSetId: setId,
      targetType,
      targetId,
      recordPath: clampText(params.recordPath, 512),
      mode,
      spans: mode === "textSpans" ? sanitizeSpans(params.spans) : [],
      regions:
        mode === "region" && Array.isArray(params.regions) ? params.regions : [],
      reason: clampText(params.reason, 64) || "other",
      createdByUserId: ctx.uid,
      schemaVersion: TEAM_REDACTION_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (params.itemId) {
      tx.set(
        itemsCol(ctx.organizationId, caseId, setId).doc(String(params.itemId)),
        { redactionIds: FieldValue.arrayUnion(ref.id) },
        { merge: true }
      );
    }

    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { redactionId: ref.id, previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_redaction_added",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["redactions"],
    sourceRecordIds: [targetId],
    extra: { redactionId: outcome.redactionId, mode, targetType },
  });

  return {
    redactionId: outcome.redactionId,
    version: outcome.newVersion,
    originalsModified: false,
  };
}

export async function removeTeamExhibitRedaction(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  redactionId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const redactionId = requireStrField(params.redactionId, "redactionId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const newVersion = previousVersion + 1;
    tx.delete(redactionsCol(ctx.organizationId, caseId, setId).doc(redactionId));
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_redaction_removed",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["redactions"],
    extra: { redactionId },
  });

  return { redactionId, version: outcome.newVersion };
}

export async function addTeamExhibitNote(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  itemId?: unknown;
  note: unknown;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const note = clampText(params.note, 2000);
  if (!note) {
    throw new HttpsError("invalid-argument", "note is required.");
  }

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const newVersion = previousVersion + 1;
    if (params.itemId) {
      tx.set(
        itemsCol(ctx.organizationId, caseId, setId).doc(String(params.itemId)),
        { sourceContextNote: note },
        { merge: true }
      );
    }
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_note_added",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: params.itemId ? ["items.sourceContextNote"] : ["notes"],
    extra: { itemId: params.itemId ?? null },
  });

  return { version: outcome.newVersion };
}

// ---------------------------------------------------------------------------
// Collaborators / ownership
// ---------------------------------------------------------------------------

async function mutateCollaborators(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
  eventType: TeamExhibitAuditEventType;
  mutate: (
    current: Record<string, unknown>
  ) => { update: Record<string, unknown>; changedFields: string[]; extra?: Record<string, unknown> };
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const { update, changedFields, extra } = params.mutate(current);
    const newVersion = previousVersion + 1;
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        ...update,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion, changedFields, extra: extra ?? {} };
  });

  await recordTeamEvent({
    eventType: params.eventType,
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: outcome.changedFields,
    extra: outcome.extra,
  });

  return { exhibitSetId: setId, version: outcome.newVersion };
}

/** Target must be an active member of the same organization. */
async function assertSameOrgMember(
  organizationId: string,
  targetUserId: string
): Promise<{ role: string }> {
  const snap = await db
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("members")
    .doc(targetUserId)
    .get();
  if (!snap.exists) {
    throw new HttpsError(
      "failed-precondition",
      "That user is not a member of your organization."
    );
  }
  const status = String(snap.data()?.["status"] ?? "").toLowerCase();
  if (status !== "active") {
    throw new HttpsError(
      "failed-precondition",
      "That organization member is not active."
    );
  }
  return { role: normalizeTeamRole(snap.data()?.["role"]) };
}

export async function addTeamExhibitCollaborator(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  collaboratorUserId: string;
  role?: unknown;
  permissions?: unknown;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const collaboratorUserId = requireStrField(
    params.collaboratorUserId,
    "collaboratorUserId"
  );
  const member = await assertSameOrgMember(
    params.ctx.organizationId,
    collaboratorUserId
  );
  const role = normalizeTeamRole(params.role ?? member.role);
  const permissions = sanitizeTeamPermissions(params.permissions);

  return mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "team_exhibit_collaborator_added",
    mutate: (current) => {
      const roles = {
        ...((current["collaboratorRoles"] as Record<string, unknown>) ?? {}),
      };
      roles[collaboratorUserId] = { role, permissions };
      return {
        update: {
          collaboratorUserIds: FieldValue.arrayUnion(collaboratorUserId),
          collaboratorRoles: roles,
        },
        changedFields: ["collaboratorUserIds", "collaboratorRoles"],
        extra: { collaboratorUserId, role },
      };
    },
  });
}

export async function removeTeamExhibitCollaborator(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  collaboratorUserId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const collaboratorUserId = requireStrField(
    params.collaboratorUserId,
    "collaboratorUserId"
  );
  return mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "team_exhibit_collaborator_removed",
    mutate: (current) => {
      if (String(current["ownerUserId"] ?? "") === collaboratorUserId) {
        throw new HttpsError(
          "failed-precondition",
          "Transfer ownership before removing the owner."
        );
      }
      const roles = {
        ...((current["collaboratorRoles"] as Record<string, unknown>) ?? {}),
      };
      delete roles[collaboratorUserId];
      return {
        update: {
          collaboratorUserIds: FieldValue.arrayRemove(collaboratorUserId),
          collaboratorRoles: roles,
        },
        changedFields: ["collaboratorUserIds", "collaboratorRoles"],
        extra: { collaboratorUserId },
      };
    },
  });
}

export async function updateTeamExhibitCollaboratorPermissions(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  collaboratorUserId: string;
  role?: unknown;
  permissions?: unknown;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const collaboratorUserId = requireStrField(
    params.collaboratorUserId,
    "collaboratorUserId"
  );
  await assertSameOrgMember(params.ctx.organizationId, collaboratorUserId);
  const permissions = sanitizeTeamPermissions(params.permissions);

  return mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "team_exhibit_permission_changed",
    mutate: (current) => {
      const roles = {
        ...((current["collaboratorRoles"] as Record<string, unknown>) ?? {}),
      };
      const existing = (roles[collaboratorUserId] ?? {}) as Record<string, unknown>;
      roles[collaboratorUserId] = {
        role: normalizeTeamRole(params.role ?? existing["role"]),
        permissions,
      };
      return {
        update: { collaboratorRoles: roles },
        changedFields: ["collaboratorRoles"],
        extra: { collaboratorUserId, permissions },
      };
    },
  });
}

export async function assignTeamExhibitLeadAttorney(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  leadAttorneyUserId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const leadAttorneyUserId = requireStrField(
    params.leadAttorneyUserId,
    "leadAttorneyUserId"
  );
  await assertSameOrgMember(params.ctx.organizationId, leadAttorneyUserId);
  return mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "team_exhibit_lead_assigned",
    mutate: () => ({
      update: {
        assignedLeadAttorneyUserId: leadAttorneyUserId,
        collaboratorUserIds: FieldValue.arrayUnion(leadAttorneyUserId),
      },
      changedFields: ["assignedLeadAttorneyUserId"],
      extra: { leadAttorneyUserId },
    }),
  });
}

export async function transferTeamExhibitOwnership(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  newOwnerUserId: string;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const newOwnerUserId = requireStrField(params.newOwnerUserId, "newOwnerUserId");
  await assertSameOrgMember(params.ctx.organizationId, newOwnerUserId);
  return mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "team_exhibit_owner_transferred",
    mutate: (current) => ({
      update: {
        ownerUserId: newOwnerUserId,
        collaboratorUserIds: FieldValue.arrayUnion(newOwnerUserId),
      },
      changedFields: ["ownerUserId"],
      extra: {
        previousOwnerUserId: current["ownerUserId"] ?? null,
        newOwnerUserId,
      },
    }),
  });
}

// ---------------------------------------------------------------------------
// Locking
// ---------------------------------------------------------------------------

export async function setTeamExhibitLock(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  lockState: TeamExhibitLockState;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const lockState = normalizeLockState(params.lockState);

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const newVersion = previousVersion + 1;
    const unlocking = lockState === "unlocked";
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        lockState,
        status: unlocking
          ? normalizeTeamStatus(current["status"]) === "locked"
            ? "draft"
            : normalizeTeamStatus(current["status"])
          : "locked",
        lockedByUserId: unlocking ? null : ctx.uid,
        lockedAt: unlocking ? null : FieldValue.serverTimestamp(),
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: lockState === "unlocked" ? "team_exhibit_unlocked" : "team_exhibit_locked",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["lockState", "status"],
    extra: { lockState },
  });

  return { exhibitSetId: setId, lockState, version: outcome.newVersion };
}

/** Explicit soft-lock override; requires lockTeamExhibitSets. */
export async function overrideTeamExhibitLock(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  expectedVersion: unknown;
  reason?: unknown;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    const lockState = normalizeLockState(current["lockState"]);
    if (lockState !== "soft_locked") {
      throw new HttpsError(
        "failed-precondition",
        "Only a review (soft) lock can be overridden."
      );
    }
    const newVersion = previousVersion + 1;
    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        lockState: "unlocked",
        lockedByUserId: null,
        lockedAt: null,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_lock_overridden",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["lockState"],
    extra: { reason: clampText(params.reason, 300) },
  });

  return { exhibitSetId: setId, lockState: "unlocked", version: outcome.newVersion };
}

// ---------------------------------------------------------------------------
// Version history
// ---------------------------------------------------------------------------

export async function listTeamExhibitVersions(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
}): Promise<Record<string, unknown>> {
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const snap = await versionsCol(params.ctx.organizationId, caseId, setId)
    .orderBy("version", "desc")
    .limit(100)
    .get();
  return {
    exhibitSetId: setId,
    versions: snap.docs.map((d) => {
      const m = d.data();
      return {
        versionId: d.id,
        version: m["version"],
        reason: m["reason"],
        changedFields: m["changedFields"],
        createdByUserId: m["createdByUserId"],
        createdByDisplayName: m["createdByDisplayName"],
        restoredFromVersion: m["restoredFromVersion"] ?? null,
        snapshotHash: m["snapshotHash"],
        itemCount: Array.isArray(
          (m["snapshot"] as Record<string, unknown>)?.["items"]
        )
          ? ((m["snapshot"] as Record<string, unknown>)["items"] as unknown[]).length
          : 0,
      };
    }),
  };
}

/**
 * Restores a prior snapshot by writing forward: items are rebuilt from the
 * snapshot's references and a NEW version is created. History is never erased.
 */
export async function restoreTeamExhibitVersion(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  versionId: string;
  expectedVersion: unknown;
  versioningEnabled: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const versionId = requireStrField(params.versionId, "versionId");

  const versionSnap = await versionsCol(ctx.organizationId, caseId, setId)
    .doc(versionId)
    .get();
  if (!versionSnap.exists) {
    throw new HttpsError("not-found", "Version snapshot not found.");
  }
  const snapshot = (versionSnap.data()?.["snapshot"] ?? {}) as Record<string, unknown>;
  const snapItems = Array.isArray(snapshot["items"])
    ? (snapshot["items"] as Array<Record<string, unknown>>)
    : [];
  const snapSet = (snapshot["set"] ?? {}) as Record<string, unknown>;
  const restoredFromVersion = Number(versionSnap.data()?.["version"] ?? 0);

  const outcome = await db.runTransaction(async (tx) => {
    const current = await loadSetForWrite(tx, ctx.organizationId, caseId, setId);
    assertSetVisibleTo(current, ctx);
    assertNotArchived(current);
    const previousVersion = assertExpectedVersion({
      expectedVersion: params.expectedVersion,
      current,
    });
    assertLockAllowsEdit({
      lockState: normalizeLockState(current["lockState"]),
      permissions: ctx.permissions,
      overrideRequested: true,
    });
    const newVersion = previousVersion + 1;

    // Existing items are replaced by the snapshot's references.
    const existing = await tx.get(itemsCol(ctx.organizationId, caseId, setId));
    for (const d of existing.docs) tx.delete(d.ref);

    snapItems.forEach((item, index) => {
      const col = itemsCol(ctx.organizationId, caseId, setId);
      // Reuse the snapshot's item id so references stay stable across restores.
      const snapshotItemId = String(item["itemId"] ?? "").trim();
      const ref = snapshotItemId ? col.doc(snapshotItemId) : col.doc();
      tx.set(ref, {
        itemId: ref.id,
        organizationId: ctx.organizationId,
        caseId,
        exhibitSetId: setId,
        recordType: item["recordType"],
        recordId: item["recordId"],
        recordPath: item["recordPath"] ?? "",
        exhibitLabel: item["exhibitLabel"],
        sortIndex: index,
        sourceContextNote: item["sourceContextNote"] ?? "",
        redactionIds: item["redactionIds"] ?? [],
        canonicalPayloadHash: item["canonicalPayloadHash"] ?? null,
        addedByUserId: ctx.uid,
        schemaVersion: TEAM_EXHIBIT_ITEM_SCHEMA_VERSION,
        createdAt: FieldValue.serverTimestamp(),
      });
    });

    tx.set(
      setRef(ctx.organizationId, caseId, setId),
      {
        title: snapSet["title"] ?? current["title"],
        labelScheme: normalizeLabelScheme(snapSet["labelScheme"]),
        contradictionPairs: snapSet["contradictionPairs"] ?? [],
        itemCount: snapItems.length,
        version: newVersion,
        lastEditedByUserId: ctx.uid,
        lastEditedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return { previousVersion, newVersion };
  });

  await recordTeamEvent({
    eventType: "team_exhibit_version_restored",
    ctx,
    caseId,
    exhibitSetId: setId,
    previousVersion: outcome.previousVersion,
    newVersion: outcome.newVersion,
    changedFields: ["items", "title", "labelScheme"],
    extra: { restoredFromVersion, versionId },
  });

  if (params.versioningEnabled) {
    await createVersionSnapshot({
      ctx,
      caseId,
      exhibitSetId: setId,
      version: outcome.newVersion,
      changedFields: ["items"],
      reason: "restore",
      restoredFromVersion,
    });
  }

  return {
    exhibitSetId: setId,
    version: outcome.newVersion,
    restoredFromVersion,
    itemCount: snapItems.length,
  };
}

// ---------------------------------------------------------------------------
// Legacy private-set compatibility (clone / convert)
// ---------------------------------------------------------------------------

async function loadLegacyPrivateSet(uid: string, legacySetId: string) {
  const ref = db
    .collection("users")
    .doc(uid)
    .collection("attorneyExhibitSets")
    .doc(legacySetId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Private exhibit set not found.");
  }
  const items = await ref.collection("items").orderBy("sortIndex", "asc").get();
  return {
    ref,
    data: snap.data() as Record<string, unknown>,
    items: items.docs.map((d) => d.data() as Record<string, unknown>),
  };
}

/**
 * Copies a legacy private set's REFERENCES into a team workspace. The private
 * original is retained untouched. Requires explicit confirmation.
 */
export async function clonePrivateExhibitToTeam(params: {
  ctx: OrgMemberContext;
  caseId: string;
  legacySetId: string;
  confirm: unknown;
  convert: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  if (params.confirm !== true) {
    throw new HttpsError(
      "failed-precondition",
      "Explicit confirmation is required to share attorney work product with your firm."
    );
  }
  const caseId = requireStrField(params.caseId, "caseId");
  const legacySetId = requireStrField(params.legacySetId, "legacySetId");
  const legacy = await loadLegacyPrivateSet(ctx.uid, legacySetId);

  if (String(legacy.data["caseId"] ?? "") !== caseId) {
    throw new HttpsError(
      "failed-precondition",
      "The private set belongs to a different matter."
    );
  }

  const created = await createTeamExhibitSet({
    ctx,
    caseId,
    title: legacy.data["title"],
    labelScheme: legacy.data["labelScheme"],
    visibility: "team",
    legacySourceSetId: legacySetId,
    legacySourceOwnerUserId: ctx.uid,
  });
  const newSetId = String(created["exhibitSetId"]);

  const batch = db.batch();
  legacy.items.forEach((item, index) => {
    const ref = itemsCol(ctx.organizationId, caseId, newSetId).doc();
    batch.set(ref, {
      itemId: ref.id,
      organizationId: ctx.organizationId,
      caseId,
      exhibitSetId: newSetId,
      recordType: item["recordType"],
      recordId: item["recordId"],
      recordPath: item["recordPath"] ?? "",
      exhibitLabel:
        item["exhibitLabel"] ??
        exhibitLabelForIndex(index, normalizeLabelScheme(legacy.data["labelScheme"])),
      sortIndex: index,
      sourceContextNote: item["sourceContextNote"] ?? "",
      redactionIds: [],
      canonicalPayloadHash: item["canonicalPayloadHash"] ?? null,
      addedByUserId: ctx.uid,
      legacySourceItemId: item["itemId"] ?? null,
      schemaVersion: TEAM_EXHIBIT_ITEM_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  batch.set(
    setRef(ctx.organizationId, caseId, newSetId),
    { itemCount: legacy.items.length, updatedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );

  if (params.convert) {
    // Non-destructive: the private original is retained and marked converted.
    batch.set(
      legacy.ref,
      {
        convertedToTeam: true,
        convertedToOrganizationId: ctx.organizationId,
        convertedToExhibitSetId: newSetId,
        convertedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();

  await recordTeamEvent({
    eventType: params.convert
      ? "private_exhibit_converted_to_team"
      : "private_exhibit_cloned_to_team",
    ctx,
    caseId,
    exhibitSetId: newSetId,
    newVersion: 1,
    changedFields: ["items", "visibility"],
    sourceRecordIds: legacy.items
      .map((i) => String(i["recordId"] ?? ""))
      .filter(Boolean),
    extra: { legacySourceSetId: legacySetId, retainedPrivateOriginal: true },
  });

  return {
    exhibitSetId: newSetId,
    organizationId: ctx.organizationId,
    caseId,
    itemCount: legacy.items.length,
    legacySourceSetId: legacySetId,
    privateOriginalRetained: true,
    converted: params.convert,
  };
}

/** Explicitly flips an existing team-workspace set from private to team. */
export async function sharePrivateTeamSet(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  confirm: unknown;
  expectedVersion: unknown;
}): Promise<Record<string, unknown>> {
  if (params.confirm !== true) {
    throw new HttpsError(
      "failed-precondition",
      "Explicit confirmation is required to change visibility."
    );
  }
  const result = await mutateCollaborators({
    ctx: params.ctx,
    caseId: params.caseId,
    exhibitSetId: params.exhibitSetId,
    expectedVersion: params.expectedVersion,
    eventType: "private_exhibit_shared",
    mutate: (current) => {
      if (normalizeVisibility(current["visibility"]) === "team") {
        throw new HttpsError(
          "failed-precondition",
          "This exhibit set is already shared with your team."
        );
      }
      return {
        update: { visibility: "team" },
        changedFields: ["visibility"],
        extra: { previousVisibility: "private" },
      };
    },
  });
  return { ...result, visibility: "team" };
}

// ---------------------------------------------------------------------------
// Manifest / export
// ---------------------------------------------------------------------------

export async function generateTeamExhibitManifest(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
  idempotencyKey?: unknown;
  exportId?: string | null;
  markExported?: boolean;
}): Promise<Record<string, unknown>> {
  const { ctx } = params;
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");

  return withIdempotency(
    {
      organizationId: ctx.organizationId,
      caseId,
      exhibitSetId: setId,
      idempotencyKey: params.idempotencyKey,
      actorUserId: ctx.uid,
    },
    async () => {
      const snap = await setRef(ctx.organizationId, caseId, setId).get();
      if (!snap.exists) {
        throw new HttpsError("not-found", "Exhibit set not found.");
      }
      const set = snap.data() as Record<string, unknown>;
      assertSetVisibleTo(set, ctx);

      const items = await snapshotItems(ctx.organizationId, caseId, setId);
      const redactionSnap = await redactionsCol(
        ctx.organizationId,
        caseId,
        setId
      ).get();
      const redactionsByTarget = new Map<string, number>();
      for (const d of redactionSnap.docs) {
        const key = String(d.data()["targetId"] ?? "");
        redactionsByTarget.set(key, (redactionsByTarget.get(key) ?? 0) + 1);
      }

      const entries = items.map((i) => ({
        exhibitLabel: i["exhibitLabel"],
        recordType: i["recordType"],
        recordId: i["recordId"],
        recordPath: i["recordPath"],
        canonicalPayloadHash: i["canonicalPayloadHash"] ?? null,
        redactionCount: redactionsByTarget.get(String(i["recordId"])) ?? 0,
      }));

      const exportId =
        params.exportId ?? `exp_${Date.now().toString(36)}_${setId.slice(0, 6)}`;

      if (params.markExported) {
        await setRef(ctx.organizationId, caseId, setId).set(
          {
            status: "exported",
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      await recordTeamEvent({
        eventType: "team_exhibit_export_generated",
        ctx,
        caseId,
        exhibitSetId: setId,
        newVersion: Number(set["version"] ?? 1),
        changedFields: params.markExported ? ["status"] : [],
        sourceRecordIds: entries.map((e) => String(e.recordId)),
        exportId,
        extra: { entryCount: entries.length },
      });

      return {
        exhibitSetId: setId,
        organizationId: ctx.organizationId,
        caseId,
        exportId,
        title: set["title"],
        labelScheme: set["labelScheme"],
        version: set["version"],
        entryCount: entries.length,
        entries,
        disclaimer:
          "Attorney work product. This exhibit package supports evidence authentication workflows. It does not guarantee admissibility or automatic self-authentication. Redactions are overlays; original records are unchanged.",
      };
    }
  );
}

export async function listTeamExhibitActivity(params: {
  ctx: OrgMemberContext;
  caseId: string;
  exhibitSetId: string;
}): Promise<Record<string, unknown>> {
  const caseId = requireStrField(params.caseId, "caseId");
  const setId = requireStrField(params.exhibitSetId, "exhibitSetId");
  const snap = await activityCol(params.ctx.organizationId, caseId, setId)
    .orderBy("timestamp", "desc")
    .limit(200)
    .get();
  return {
    exhibitSetId: setId,
    activity: snap.docs.map((d) => {
      const m = d.data();
      return {
        activityId: d.id,
        eventType: m["eventType"],
        actorUserId: m["actorUserId"],
        actorDisplayName: m["actorDisplayName"],
        actorRole: m["actorRole"],
        previousVersion: m["previousVersion"],
        newVersion: m["newVersion"],
        changedFields: m["changedFields"],
        eventHash: m["eventHash"],
      };
    }),
  };
}

export { effectiveTeamPermissions };
