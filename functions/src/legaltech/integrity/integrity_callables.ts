/**
 * Evidence Integrity callables — attorney website, flag-gated (default OFF).
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAttorneyMatterAccess } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  runCreateEvidenceIntegritySnapshot,
  createSignedIntegrityCheckpoint,
  runGenerateEvidenceManifest,
  verifyCaseEvidenceIntegrityBundle,
  verifySignedIntegrityCheckpoint,
} from "./integrity_service";
import { integritySigningKey } from "./signing";

function asCaseId(raw: unknown): string {
  const caseId = String(raw ?? "").trim();
  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  return caseId;
}

/** Verify case_events chain + integrityEvents chain (counsel). */
export const verifyCaseEvidenceIntegrity = onCall(
  { region: "us-central1" },
  async (request) => {
    await assertLegaltechFlagEnabled("evidenceIntegrityEnabled");
    const caseId = asCaseId(request.data?.caseId);
    await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewEvidenceIntegrity",
    });
    return verifyCaseEvidenceIntegrityBundle(caseId);
  }
);

/**
 * Seal hashes of existing source records into integrityEvents.
 * Does not copy message/expense/calendar/document bodies into the integrity store.
 */
export const createEvidenceIntegritySnapshot = onCall(
  { region: "us-central1" },
  async (request) => {
    await assertLegaltechFlagEnabled("evidenceIntegrityEnabled");
    const caseId = asCaseId(request.data?.caseId);
    const { uid } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewEvidenceIntegrity",
    });
    const hashDocumentBytes = request.data?.hashDocumentBytes === true;
    return runCreateEvidenceIntegritySnapshot({
      caseId,
      actorUserId: uid,
      hashDocumentBytes,
    });
  }
);

/** Create HMAC-signed checkpoint over integrity event range. */
export const createIntegrityCheckpoint = onCall(
  {
    region: "us-central1",
    secrets: [integritySigningKey],
  },
  async (request) => {
    await assertLegaltechFlagEnabled("evidenceIntegrityEnabled");
    await assertLegaltechFlagEnabled("signedCheckpointsEnabled");
    const caseId = asCaseId(request.data?.caseId);
    const { uid } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewEvidenceIntegrity",
    });
    const key = integritySigningKey.value();
    if (!key || !key.trim()) {
      throw new HttpsError(
        "failed-precondition",
        "INTEGRITY_SIGNING_KEY is not configured."
      );
    }
    const firstSequenceNumber =
      request.data?.firstSequenceNumber != null
        ? Number(request.data.firstSequenceNumber)
        : undefined;
    const lastSequenceNumber =
      request.data?.lastSequenceNumber != null
        ? Number(request.data.lastSequenceNumber)
        : undefined;
    return createSignedIntegrityCheckpoint({
      caseId,
      actorUserId: uid,
      signingKey: key,
      firstSequenceNumber,
      lastSequenceNumber,
    });
  }
);

export const verifyIntegrityCheckpoint = onCall(
  {
    region: "us-central1",
    secrets: [integritySigningKey],
  },
  async (request) => {
    await assertLegaltechFlagEnabled("evidenceIntegrityEnabled");
    await assertLegaltechFlagEnabled("signedCheckpointsEnabled");
    const caseId = asCaseId(request.data?.caseId);
    const checkpointId = String(request.data?.checkpointId ?? "").trim();
    if (!checkpointId) {
      throw new HttpsError("invalid-argument", "checkpointId is required.");
    }
    await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewEvidenceIntegrity",
    });
    const key = integritySigningKey.value();
    if (!key || !key.trim()) {
      throw new HttpsError(
        "failed-precondition",
        "INTEGRITY_SIGNING_KEY is not configured."
      );
    }
    return verifySignedIntegrityCheckpoint({
      caseId,
      checkpointId,
      signingKey: key,
    });
  }
);

/** JSON source manifest (refs + hashes only). */
export const generateEvidenceManifest = onCall(
  { region: "us-central1" },
  async (request) => {
    await assertLegaltechFlagEnabled("evidenceIntegrityEnabled");
    const caseId = asCaseId(request.data?.caseId);
    const { uid } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "viewEvidenceIntegrity",
    });
    const checkpointId =
      request.data?.checkpointId != null
        ? String(request.data.checkpointId).trim()
        : null;
    return runGenerateEvidenceManifest({
      caseId,
      actorUserId: uid,
      checkpointId: checkpointId || null,
    });
  }
);
