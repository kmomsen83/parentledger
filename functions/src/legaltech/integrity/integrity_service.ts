/**
 * Evidence Integrity service — layers hashes on existing case data.
 * Never copies message/expense/calendar/document/custody payloads into storage.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { HttpsError } from "firebase-functions/v2/https";

import { verifyCaseEventChainInternal } from "../../case_event_ledger";
import { writeLegaltechAuditEvent } from "../audit_event";
import {
  CANONICALIZATION_VERSION,
  EVIDENCE_MANIFEST_SCHEMA_VERSION,
  INTEGRITY_CHECKPOINT_SCHEMA_VERSION,
  INTEGRITY_EVENT_SCHEMA_VERSION,
  sha256Prefixed,
} from "./canonicalize";
import {
  computeIntegrityEventHash,
  IntegrityChainVerifyResult,
  verifyIntegrityEventRows,
  merkleRootForEventHashes,
} from "./integrity_chain";
import {
  buildCheckpointSigningPayload,
  INTEGRITY_SIGNATURE_ALGORITHM,
  INTEGRITY_SIGNING_KEY_VERSION,
  signCheckpointHmac,
  verifyCheckpointHmac,
} from "./signing";
import {
  canonicalCaseLedgerTipPayload,
  canonicalCustodySchedulePayload,
  canonicalDocumentPayload,
  canonicalExpensePayload,
  canonicalMessagePayload,
  IntegrityRecordType,
} from "./source_canonical";

const PRIMARY_THREAD_ID = "primary";
const SNAPSHOT_LIMITS = {
  messages: 400,
  expenses: 200,
  documents: 200,
  custodySchedule: 50,
} as const;

function db() {
  return getFirestore();
}

function eventsCol(caseId: string) {
  return db().collection("cases").doc(caseId).collection("integrityEvents");
}

function metaRef(caseId: string) {
  return db()
    .collection("cases")
    .doc(caseId)
    .collection("integrityMeta")
    .doc("chain");
}

function checkpointsCol(caseId: string) {
  return db().collection("cases").doc(caseId).collection("integrityCheckpoints");
}

function manifestsCol(caseId: string) {
  return db().collection("cases").doc(caseId).collection("evidenceManifests");
}

export interface PendingIntegritySeal {
  recordType: IntegrityRecordType;
  recordId: string;
  recordPath: string;
  recordVersion: number;
  eventType: string;
  canonicalPayloadHash: string;
  sourceCollection: string;
}

async function hashStorageObject(
  storagePath: string
): Promise<string | null> {
  if (!storagePath.trim()) return null;
  try {
    const bucket = getStorage().bucket();
    const file = bucket.file(storagePath);
    const [meta] = await file.getMetadata();
    const size = Number(meta.size ?? 0);
    // Cap large files: hash path+size sentinel instead of downloading.
    if (size > 25 * 1024 * 1024) {
      return sha256Prefixed(`oversized:${storagePath}:${size}`);
    }
    const [buf] = await file.download();
    return sha256Prefixed(buf);
  } catch {
    return null;
  }
}

export async function collectSnapshotSeals(
  caseId: string,
  opts?: { hashDocumentBytes?: boolean }
): Promise<PendingIntegritySeal[]> {
  const seals: PendingIntegritySeal[] = [];
  const caseRef = db().collection("cases").doc(caseId);

  // Messages (primary thread) — hash only; do not copy text into integrityEvents.
  const msgSnap = await caseRef
    .collection("conversations")
    .doc(PRIMARY_THREAD_ID)
    .collection("messages")
    .orderBy("createdAt", "asc")
    .limit(SNAPSHOT_LIMITS.messages)
    .get();
  for (const doc of msgSnap.docs) {
    const c = canonicalMessagePayload({
      caseId,
      conversationId: PRIMARY_THREAD_ID,
      messageId: doc.id,
      data: doc.data() as Record<string, unknown>,
    });
    seals.push({
      recordType: "message",
      recordId: doc.id,
      recordPath: c.recordPath,
      recordVersion: 1,
      eventType: "sealed",
      canonicalPayloadHash: c.hash,
      sourceCollection: `cases/${caseId}/conversations/${PRIMARY_THREAD_ID}/messages`,
    });
  }

  const expenseSnap = await caseRef
    .collection("expenses")
    .limit(SNAPSHOT_LIMITS.expenses)
    .get();
  for (const doc of expenseSnap.docs) {
    const c = canonicalExpensePayload({
      caseId,
      expenseId: doc.id,
      data: doc.data() as Record<string, unknown>,
    });
    seals.push({
      recordType: "expense",
      recordId: doc.id,
      recordPath: c.recordPath,
      recordVersion: Number(
        (doc.data() as Record<string, unknown>)["schemaVersion"] ?? 1
      ),
      eventType: "sealed",
      canonicalPayloadHash: c.hash,
      sourceCollection: `cases/${caseId}/expenses`,
    });
  }

  const docSnap = await caseRef
    .collection("documents")
    .limit(SNAPSHOT_LIMITS.documents)
    .get();
  for (const doc of docSnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    let contentHash: string | null = null;
    if (opts?.hashDocumentBytes) {
      contentHash = await hashStorageObject(String(data["storagePath"] ?? ""));
    }
    const c = canonicalDocumentPayload({
      caseId,
      documentId: doc.id,
      data,
      contentHash,
    });
    seals.push({
      recordType: "document",
      recordId: doc.id,
      recordPath: c.recordPath,
      recordVersion: 1,
      eventType: "sealed",
      canonicalPayloadHash: c.hash,
      sourceCollection: `cases/${caseId}/documents`,
    });
  }

  const custodySnap = await caseRef
    .collection("custody_schedule")
    .limit(SNAPSHOT_LIMITS.custodySchedule)
    .get();
  for (const doc of custodySnap.docs) {
    const c = canonicalCustodySchedulePayload({
      caseId,
      scheduleDocId: doc.id,
      data: doc.data() as Record<string, unknown>,
    });
    seals.push({
      recordType: "calendar_event",
      recordId: doc.id,
      recordPath: c.recordPath,
      recordVersion: 1,
      eventType: "sealed",
      canonicalPayloadHash: c.hash,
      sourceCollection: `cases/${caseId}/custody_schedule`,
    });
  }

  const ledgerMeta = await db().collection("case_events_meta").doc(caseId).get();
  if (ledgerMeta.exists) {
    const tip = String(ledgerMeta.data()?.tipHash ?? "");
    const lastEventId =
      ledgerMeta.data()?.lastEventId != null
        ? String(ledgerMeta.data()?.lastEventId)
        : null;
    if (tip) {
      const c = canonicalCaseLedgerTipPayload({
        caseId,
        tipHash: tip,
        lastEventId,
      });
      seals.push({
        recordType: "case_ledger_tip",
        recordId: caseId,
        recordPath: c.recordPath,
        recordVersion: 1,
        eventType: "sealed",
        canonicalPayloadHash: c.hash,
        sourceCollection: "case_events_meta",
      });
    }
  }

  return seals;
}

export async function appendIntegritySeals(params: {
  caseId: string;
  actorUserId: string;
  seals: PendingIntegritySeal[];
}): Promise<{
  eventsCreated: number;
  firstSequenceNumber: number | null;
  lastSequenceNumber: number | null;
  tipHash: string | null;
  eventIds: string[];
}> {
  const { caseId, actorUserId, seals } = params;
  if (seals.length === 0) {
    return {
      eventsCreated: 0,
      firstSequenceNumber: null,
      lastSequenceNumber: null,
      tipHash: null,
      eventIds: [],
    };
  }

  // Load prior per-record tips for previousRecordEventHash continuity.
  const priorByRecord = new Map<string, string>();
  const existing = await eventsCol(caseId).orderBy("sequenceNumber", "asc").get();
  for (const d of existing.docs) {
    const m = d.data();
    const key = `${String(m["recordType"])}:${String(m["recordId"])}`;
    priorByRecord.set(key, String(m["eventHash"]));
  }

  const eventIds: string[] = [];
  let firstSeq: number | null = null;
  let lastSeq: number | null = null;
  let tipHash: string | null = null;

  // Serialize via transaction on meta tip (batch in chunks of ~40).
  const chunkSize = 40;
  for (let offset = 0; offset < seals.length; offset += chunkSize) {
    const chunk = seals.slice(offset, offset + chunkSize);
    await db().runTransaction(async (tx) => {
      const metaSnap = await tx.get(metaRef(caseId));
      let seq = metaSnap.exists
        ? Number(metaSnap.data()?.lastSequenceNumber ?? 0)
        : 0;
      let prevLedger: string | null = metaSnap.exists
        ? (metaSnap.data()?.tipHash as string | null) ?? null
        : null;

      for (const seal of chunk) {
        seq += 1;
        if (firstSeq == null) firstSeq = seq;
        const recordKey = `${seal.recordType}:${seal.recordId}`;
        const prevRecord = priorByRecord.get(recordKey) ?? null;
        const fields = {
          caseId,
          recordType: seal.recordType,
          recordId: seal.recordId,
          recordVersion: seal.recordVersion,
          eventType: seal.eventType,
          sequenceNumber: seq,
          canonicalizationVersion: CANONICALIZATION_VERSION,
          schemaVersion: INTEGRITY_EVENT_SCHEMA_VERSION,
          canonicalPayloadHash: seal.canonicalPayloadHash,
          previousRecordEventHash: prevRecord,
          previousLedgerEventHash: prevLedger,
        };
        const eventHash = computeIntegrityEventHash(fields);
        const ref = eventsCol(caseId).doc();
        tx.set(ref, {
          integrityEventId: ref.id,
          caseId,
          familyId: caseId,
          recordType: seal.recordType,
          recordId: seal.recordId,
          recordPath: seal.recordPath,
          recordVersion: seal.recordVersion,
          eventType: seal.eventType,
          sequenceNumber: seq,
          serverTimestamp: FieldValue.serverTimestamp(),
          canonicalizationVersion: CANONICALIZATION_VERSION,
          schemaVersion: INTEGRITY_EVENT_SCHEMA_VERSION,
          canonicalPayloadHash: seal.canonicalPayloadHash,
          previousRecordEventHash: prevRecord,
          previousLedgerEventHash: prevLedger,
          eventHash,
          checkpointId: null,
          signingKeyVersion: null,
          serverSignature: null,
          createdByUserId: actorUserId,
          sourceCollection: seal.sourceCollection,
        });
        eventIds.push(ref.id);
        priorByRecord.set(recordKey, eventHash);
        prevLedger = eventHash;
        lastSeq = seq;
        tipHash = eventHash;
      }

      tx.set(
        metaRef(caseId),
        {
          caseId,
          tipHash: prevLedger,
          lastSequenceNumber: seq,
          lastEventId: eventIds[eventIds.length - 1] ?? null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });
  }

  return {
    eventsCreated: eventIds.length,
    firstSequenceNumber: firstSeq,
    lastSequenceNumber: lastSeq,
    tipHash,
    eventIds,
  };
}

export async function loadIntegrityEventsOrdered(
  caseId: string
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const snap = await eventsCol(caseId).orderBy("sequenceNumber", "asc").get();
  return snap.docs.map((d) => ({
    id: d.id,
    data: d.data() as Record<string, unknown>,
  }));
}

export async function verifyIntegrityEventChain(
  caseId: string
): Promise<IntegrityChainVerifyResult> {
  const rows = await loadIntegrityEventsOrdered(caseId);
  return verifyIntegrityEventRows(caseId, rows);
}

export async function runCreateEvidenceIntegritySnapshot(params: {
  caseId: string;
  actorUserId: string;
  hashDocumentBytes?: boolean;
}): Promise<{
  eventsCreated: number;
  firstSequenceNumber: number | null;
  lastSequenceNumber: number | null;
  tipHash: string | null;
  caseLedger: Awaited<ReturnType<typeof verifyCaseEventChainInternal>>;
  integrityChain: IntegrityChainVerifyResult;
}> {
  const seals = await collectSnapshotSeals(params.caseId, {
    hashDocumentBytes: params.hashDocumentBytes === true,
  });
  const append = await appendIntegritySeals({
    caseId: params.caseId,
    actorUserId: params.actorUserId,
    seals,
  });

  await writeLegaltechAuditEvent({
    eventType: "integrity_snapshot_created",
    actorUserId: params.actorUserId,
    actorRole: "attorney",
    caseId: params.caseId,
    attorneyUserId: params.actorUserId,
    subjectType: "integrity_snapshot",
    metadata: {
      eventsCreated: append.eventsCreated,
      firstSequenceNumber: append.firstSequenceNumber,
      lastSequenceNumber: append.lastSequenceNumber,
      tipHash: append.tipHash,
    },
  });

  const caseLedger = await verifyCaseEventChainInternal(params.caseId);
  const integrityChain = await verifyIntegrityEventChain(params.caseId);

  return {
    eventsCreated: append.eventsCreated,
    firstSequenceNumber: append.firstSequenceNumber,
    lastSequenceNumber: append.lastSequenceNumber,
    tipHash: append.tipHash,
    caseLedger,
    integrityChain,
  };
}

export async function createSignedIntegrityCheckpoint(params: {
  caseId: string;
  actorUserId: string;
  signingKey: string;
  firstSequenceNumber?: number;
  lastSequenceNumber?: number;
}): Promise<Record<string, unknown>> {
  const rows = await loadIntegrityEventsOrdered(params.caseId);
  if (rows.length === 0) {
    throw new HttpsError(
      "failed-precondition",
      "No integrity events to checkpoint. Create a snapshot first."
    );
  }

  const first = params.firstSequenceNumber ?? 1;
  const last =
    params.lastSequenceNumber ??
    Number(rows[rows.length - 1].data["sequenceNumber"]);

  const slice = rows.filter((r) => {
    const seq = Number(r.data["sequenceNumber"]);
    return seq >= first && seq <= last;
  });
  if (slice.length === 0) {
    throw new HttpsError("invalid-argument", "No events in requested range.");
  }

  const chainCheck = verifyIntegrityEventRows(params.caseId, rows);
  if (!chainCheck.valid) {
    throw new HttpsError(
      "failed-precondition",
      `Integrity chain invalid: ${chainCheck.message ?? "unknown"}`
    );
  }

  const hashes = slice.map((r) => String(r.data["eventHash"]));
  const merkleRoot = merkleRootForEventHashes(hashes);
  const tipEventHash = String(slice[slice.length - 1].data["eventHash"]);
  const ledgerMeta = await db().collection("case_events_meta").doc(params.caseId).get();
  const caseLedgerTipHash = ledgerMeta.exists
    ? String(ledgerMeta.data()?.tipHash ?? "") || null
    : null;

  const payload = buildCheckpointSigningPayload({
    caseId: params.caseId,
    firstSequenceNumber: first,
    lastSequenceNumber: last,
    merkleRoot,
    eventCount: slice.length,
    tipEventHash,
  });
  const signature = signCheckpointHmac(params.signingKey, payload);
  const sigOk = verifyCheckpointHmac(params.signingKey, payload, signature);

  const ref = checkpointsCol(params.caseId).doc();
  const doc = {
    checkpointId: ref.id,
    caseId: params.caseId,
    familyId: params.caseId,
    firstSequenceNumber: first,
    lastSequenceNumber: last,
    merkleRoot,
    createdAt: FieldValue.serverTimestamp(),
    createdByUserId: params.actorUserId,
    signingKeyVersion: INTEGRITY_SIGNING_KEY_VERSION,
    signatureAlgorithm: INTEGRITY_SIGNATURE_ALGORITHM,
    signature,
    eventCount: slice.length,
    verificationStatus: sigOk ? "valid" : "invalid",
    tipEventHash,
    schemaVersion: INTEGRITY_CHECKPOINT_SCHEMA_VERSION,
    caseLedgerTipHash,
  };
  await ref.set(doc);

  // Mark events with checkpointId (metadata only; does not alter hashes).
  const batch = db().batch();
  for (const r of slice) {
    batch.update(eventsCol(params.caseId).doc(r.id), {
      checkpointId: ref.id,
    });
  }
  await batch.commit();

  await writeLegaltechAuditEvent({
    eventType: "integrity_checkpoint_created",
    actorUserId: params.actorUserId,
    actorRole: "attorney",
    caseId: params.caseId,
    attorneyUserId: params.actorUserId,
    subjectType: "integrity_checkpoint",
    subjectId: ref.id,
    metadata: {
      firstSequenceNumber: first,
      lastSequenceNumber: last,
      eventCount: slice.length,
      merkleRoot: doc.merkleRoot,
    },
  });

  return {
    checkpointId: ref.id,
    firstSequenceNumber: first,
    lastSequenceNumber: last,
    merkleRoot: doc.merkleRoot,
    eventCount: slice.length,
    verificationStatus: doc.verificationStatus,
    tipEventHash,
    signingKeyVersion: INTEGRITY_SIGNING_KEY_VERSION,
    signatureAlgorithm: INTEGRITY_SIGNATURE_ALGORITHM,
  };
}

export async function verifySignedIntegrityCheckpoint(params: {
  caseId: string;
  checkpointId: string;
  signingKey: string;
}): Promise<Record<string, unknown>> {
  const snap = await checkpointsCol(params.caseId).doc(params.checkpointId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Checkpoint not found.");
  }
  const c = snap.data() as Record<string, unknown>;
  const first = Number(c["firstSequenceNumber"]);
  const last = Number(c["lastSequenceNumber"]);
  const rows = await loadIntegrityEventsOrdered(params.caseId);
  const slice = rows.filter((r) => {
    const seq = Number(r.data["sequenceNumber"]);
    return seq >= first && seq <= last;
  });
  const hashes = slice.map((r) => String(r.data["eventHash"]));
  const recomputedRoot = merkleRootForEventHashes(hashes);
  const signedPayload = buildCheckpointSigningPayload({
    caseId: params.caseId,
    firstSequenceNumber: first,
    lastSequenceNumber: last,
    merkleRoot: String(c["merkleRoot"]),
    eventCount: Number(c["eventCount"]),
    tipEventHash: String(c["tipEventHash"] ?? ""),
  });
  const signatureOk = verifyCheckpointHmac(
    params.signingKey,
    signedPayload,
    String(c["signature"] ?? "")
  );
  const merkleOk = recomputedRoot === String(c["merkleRoot"]);
  const chain = verifyIntegrityEventRows(params.caseId, rows);

  return {
    checkpointId: params.checkpointId,
    signatureValid: signatureOk,
    merkleValid: merkleOk,
    chainValid: chain.valid,
    verificationStatus:
      signatureOk && merkleOk && chain.valid ? "valid" : "invalid",
    storedMerkleRoot: c["merkleRoot"],
    recomputedMerkleRoot: recomputedRoot,
    eventCount: slice.length,
  };
}

export async function runGenerateEvidenceManifest(params: {
  caseId: string;
  actorUserId: string;
  checkpointId?: string | null;
}): Promise<Record<string, unknown>> {
  const rows = await loadIntegrityEventsOrdered(params.caseId);
  const caseLedger = await verifyCaseEventChainInternal(params.caseId);
  const integrityChain = verifyIntegrityEventRows(params.caseId, rows);

  const entries = rows.map((r) => ({
    recordType: r.data["recordType"],
    recordId: r.data["recordId"],
    recordPath: r.data["recordPath"],
    canonicalPayloadHash: r.data["canonicalPayloadHash"],
    integrityEventId: r.id,
    sequenceNumber: r.data["sequenceNumber"],
  }));

  const ref = manifestsCol(params.caseId).doc();
  const doc = {
    manifestId: ref.id,
    caseId: params.caseId,
    familyId: params.caseId,
    createdAt: FieldValue.serverTimestamp(),
    createdByUserId: params.actorUserId,
    schemaVersion: EVIDENCE_MANIFEST_SCHEMA_VERSION,
    canonicalizationVersion: CANONICALIZATION_VERSION,
    entries,
    caseLedgerVerification: caseLedger,
    integrityChainVerification: integrityChain,
    checkpointId: params.checkpointId ?? null,
    disclaimer:
      "This package supports evidence authentication workflows. It does not guarantee admissibility or automatic self-authentication.",
  };
  await ref.set(doc);

  await writeLegaltechAuditEvent({
    eventType: "evidence_manifest_generated",
    actorUserId: params.actorUserId,
    actorRole: "attorney",
    caseId: params.caseId,
    attorneyUserId: params.actorUserId,
    subjectType: "evidence_manifest",
    subjectId: ref.id,
    metadata: {
      entryCount: entries.length,
      checkpointId: params.checkpointId ?? null,
    },
  });

  return {
    manifestId: ref.id,
    entryCount: entries.length,
    caseLedgerVerification: caseLedger,
    integrityChainVerification: integrityChain,
    disclaimer: doc.disclaimer,
  };
}

export async function verifyCaseEvidenceIntegrityBundle(
  caseId: string
): Promise<Record<string, unknown>> {
  const caseLedger = await verifyCaseEventChainInternal(caseId);
  const integrityChain = await verifyIntegrityEventChain(caseId);
  const meta = await metaRef(caseId).get();
  return {
    caseId,
    caseLedger,
    integrityChain,
    integrityMeta: meta.exists ? meta.data() : null,
    valid: caseLedger.valid && integrityChain.valid,
  };
}
