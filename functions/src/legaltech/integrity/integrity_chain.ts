/**
 * Integrity event hash + chain verification (pointers + hashes only).
 */

import {
  CANONICALIZATION_VERSION,
  INTEGRITY_EVENT_SCHEMA_VERSION,
  hashCanonicalPayload,
  merkleRootPrefixed,
  sha256Prefixed,
} from "./canonicalize";

export interface IntegrityEventSealFields {
  caseId: string;
  recordType: string;
  recordId: string;
  recordVersion: number;
  eventType: string;
  sequenceNumber: number;
  canonicalizationVersion: string;
  schemaVersion: string;
  canonicalPayloadHash: string;
  previousRecordEventHash: string | null;
  previousLedgerEventHash: string | null;
}

export function computeIntegrityEventHash(fields: IntegrityEventSealFields): string {
  return hashCanonicalPayload({
    caseId: fields.caseId,
    recordType: fields.recordType,
    recordId: fields.recordId,
    recordVersion: fields.recordVersion,
    eventType: fields.eventType,
    sequenceNumber: fields.sequenceNumber,
    canonicalizationVersion: fields.canonicalizationVersion,
    schemaVersion: fields.schemaVersion,
    canonicalPayloadHash: fields.canonicalPayloadHash,
    previousRecordEventHash: fields.previousRecordEventHash,
    previousLedgerEventHash: fields.previousLedgerEventHash,
  });
}

export interface IntegrityChainVerifyResult {
  valid: boolean;
  message?: string;
  eventCount: number;
  lastSequenceNumber?: number;
  tipHash?: string;
  badEventId?: string;
  expectedHash?: string;
  storedHash?: string;
}

export function verifyIntegrityEventRows(
  caseId: string,
  rows: Array<{ id: string; data: Record<string, unknown> }>
): IntegrityChainVerifyResult {
  let previousLedger: string | null = null;
  let lastSeq = 0;
  const lastByRecord = new Map<string, string>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const m = row.data;
    const seq = Number(m["sequenceNumber"] ?? 0);
    const expectedSeq = lastSeq + 1;
    if (seq !== expectedSeq) {
      return {
        valid: false,
        message: `Non-contiguous sequenceNumber at ${row.id} (expected ${expectedSeq}, got ${seq}).`,
        eventCount: i + 1,
        badEventId: row.id,
      };
    }

    const recordType = String(m["recordType"] ?? "");
    const recordId = String(m["recordId"] ?? "");
    const recordKey = `${recordType}:${recordId}`;
    const prevRecordStored =
      m["previousRecordEventHash"] == null
        ? null
        : String(m["previousRecordEventHash"]);
    const expectedPrevRecord = lastByRecord.get(recordKey) ?? null;
    if (prevRecordStored !== expectedPrevRecord) {
      return {
        valid: false,
        message: "previousRecordEventHash mismatch (possible tampering).",
        eventCount: i + 1,
        badEventId: row.id,
        expectedHash: expectedPrevRecord ?? undefined,
        storedHash: prevRecordStored ?? undefined,
      };
    }

    const prevLedgerStored =
      m["previousLedgerEventHash"] == null
        ? null
        : String(m["previousLedgerEventHash"]);
    if (prevLedgerStored !== previousLedger) {
      return {
        valid: false,
        message: "previousLedgerEventHash mismatch (possible tampering).",
        eventCount: i + 1,
        badEventId: row.id,
        expectedHash: previousLedger ?? undefined,
        storedHash: prevLedgerStored ?? undefined,
      };
    }

    const seal: IntegrityEventSealFields = {
      caseId: String(m["caseId"] ?? caseId),
      recordType,
      recordId,
      recordVersion: Number(m["recordVersion"] ?? 1),
      eventType: String(m["eventType"] ?? ""),
      sequenceNumber: seq,
      canonicalizationVersion: String(
        m["canonicalizationVersion"] ?? CANONICALIZATION_VERSION
      ),
      schemaVersion: String(m["schemaVersion"] ?? INTEGRITY_EVENT_SCHEMA_VERSION),
      canonicalPayloadHash: String(m["canonicalPayloadHash"] ?? ""),
      previousRecordEventHash: prevRecordStored,
      previousLedgerEventHash: prevLedgerStored,
    };

    if (seal.caseId !== caseId) {
      return {
        valid: false,
        message: "Event caseId mismatch.",
        eventCount: i + 1,
        badEventId: row.id,
      };
    }

    const expected = computeIntegrityEventHash(seal);
    const stored = String(m["eventHash"] ?? "");
    if (expected !== stored) {
      return {
        valid: false,
        message: "Integrity eventHash mismatch (possible tampering).",
        eventCount: i + 1,
        badEventId: row.id,
        expectedHash: expected,
        storedHash: stored,
      };
    }

    previousLedger = expected;
    lastByRecord.set(recordKey, expected);
    lastSeq = seq;
  }

  return {
    valid: true,
    eventCount: rows.length,
    lastSequenceNumber: lastSeq || undefined,
    tipHash: previousLedger ?? undefined,
  };
}

export function merkleRootForEventHashes(eventHashes: string[]): string {
  return merkleRootPrefixed(eventHashes);
}

/** Empty-chain sentinel (not used as a stored hash). */
export const INTEGRITY_GENESIS_PREVIOUS: string | null = null;

export function emptyPayloadHash(): string {
  return sha256Prefixed("");
}
