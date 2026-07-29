/**
 * Attorney Evidence Workspace callables (Phase 3), flag-gated (default OFF).
 * Exhibit builder → chronologicalExhibitBuilderEnabled.
 * Redaction actions → redactionEnabled (in addition to the builder flag).
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAttorneyMatterAccess, requireAttorneyUid } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  addExhibitItem as svcAddExhibitItem,
  attachRedactionToItem as svcAttachRedactionToItem,
  createExhibitSet as svcCreateExhibitSet,
  deleteExhibitSet as svcDeleteExhibitSet,
  deleteRedaction as svcDeleteRedaction,
  generateExhibitManifest as svcGenerateExhibitManifest,
  removeExhibitItem as svcRemoveExhibitItem,
  reorderExhibitItems as svcReorderExhibitItems,
  updateExhibitSet as svcUpdateExhibitSet,
  upsertRedaction as svcUpsertRedaction,
} from "./exhibit_service";

const REGION = "us-central1";

async function gateBuilder(): Promise<void> {
  await assertLegaltechFlagEnabled("chronologicalExhibitBuilderEnabled");
}

async function gateRedaction(): Promise<void> {
  await assertLegaltechFlagEnabled("chronologicalExhibitBuilderEnabled");
  await assertLegaltechFlagEnabled("redactionEnabled");
}

function requireStr(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

export const createExhibitSet = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const caseId = requireStr(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "generateExhibits",
  });
  return svcCreateExhibitSet({
    uid,
    caseId,
    title: String(request.data?.title ?? ""),
    labelScheme: request.data?.labelScheme,
  });
});

export const updateExhibitSet = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  return svcUpdateExhibitSet({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
    title: request.data?.title,
    status: request.data?.status,
    labelScheme: request.data?.labelScheme,
    contradictionPairs: request.data?.contradictionPairs,
  });
});

export const deleteExhibitSet = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  return svcDeleteExhibitSet({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
  });
});

export const addExhibitItem = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  return svcAddExhibitItem({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
    recordType: request.data?.recordType,
    recordId: request.data?.recordId,
    recordPath: request.data?.recordPath,
    sourceContextNote: request.data?.sourceContextNote,
    canonicalPayloadHash: request.data?.canonicalPayloadHash,
  });
});

export const removeExhibitItem = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  return svcRemoveExhibitItem({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
    itemId: requireStr(request.data?.itemId, "itemId"),
  });
});

export const reorderExhibitItems = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  const orderedRaw = request.data?.orderedItemIds;
  const orderedItemIds = Array.isArray(orderedRaw)
    ? orderedRaw.map((x) => String(x))
    : [];
  return svcReorderExhibitItems({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
    orderedItemIds,
  });
});

export const upsertExhibitRedaction = onCall({ region: REGION }, async (request) => {
  await gateRedaction();
  const caseId = requireStr(request.data?.caseId, "caseId");
  const { uid } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "generateExhibits",
  });
  return svcUpsertRedaction({
    uid,
    caseId,
    targetType: request.data?.targetType,
    targetId: request.data?.targetId,
    recordPath: request.data?.recordPath,
    mode: request.data?.mode,
    spans: request.data?.spans,
    regions: request.data?.regions,
    reason: request.data?.reason,
    redactionId: request.data?.redactionId
      ? String(request.data.redactionId)
      : undefined,
  });
});

export const deleteExhibitRedaction = onCall({ region: REGION }, async (request) => {
  await gateRedaction();
  const { uid } = await requireAttorneyUid(request);
  return svcDeleteRedaction({
    uid,
    redactionId: requireStr(request.data?.redactionId, "redactionId"),
  });
});

export const attachRedactionToExhibitItem = onCall(
  { region: REGION },
  async (request) => {
    await gateRedaction();
    const { uid } = await requireAttorneyUid(request);
    return svcAttachRedactionToItem({
      uid,
      exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
      itemId: requireStr(request.data?.itemId, "itemId"),
      redactionId: requireStr(request.data?.redactionId, "redactionId"),
    });
  }
);

export const generateExhibitManifest = onCall({ region: REGION }, async (request) => {
  await gateBuilder();
  const { uid } = await requireAttorneyUid(request);
  return svcGenerateExhibitManifest({
    uid,
    exhibitSetId: requireStr(request.data?.exhibitSetId, "exhibitSetId"),
  });
});
