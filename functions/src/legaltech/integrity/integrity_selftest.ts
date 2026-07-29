/**
 * Phase 1 Evidence Integrity selftest — pure crypto / chain / signing.
 * Run via `npm run test:integrity`.
 */

import {
  CANONICALIZATION_VERSION,
  canonicalJson,
  hashCanonicalPayload,
  merkleRootPrefixed,
  sha256Prefixed,
} from "./canonicalize";
import {
  computeIntegrityEventHash,
  verifyIntegrityEventRows,
} from "./integrity_chain";
import {
  buildCheckpointSigningPayload,
  signCheckpointHmac,
  verifyCheckpointHmac,
} from "./signing";
import { canonicalMessagePayload } from "./source_canonical";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  assert(CANONICALIZATION_VERSION === "canon-v1", "canon version");

  const a = canonicalJson({ b: 1, a: 2, z: null });
  const b = canonicalJson({ z: null, a: 2, b: 1 });
  assert(a === b, "stable key order");
  assert(a.includes('"a":2'), "keys sorted");

  const msg = canonicalMessagePayload({
    caseId: "case1",
    conversationId: "primary",
    messageId: "m1",
    data: {
      text: "Exact message text",
      senderId: "u1",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  });
  assert(msg.hash.startsWith("sha256:"), "message hash prefix");
  assert(msg.payload.text === "Exact message text", "exact text in payload");
  // Payload used for hashing is not what we persist — only hash is stored.
  assert(
    hashCanonicalPayload(msg.payload) === msg.hash,
    "hash matches payload"
  );

  const e1Fields = {
    caseId: "case1",
    recordType: "message",
    recordId: "m1",
    recordVersion: 1,
    eventType: "sealed",
    sequenceNumber: 1,
    canonicalizationVersion: "canon-v1",
    schemaVersion: "integrity-event-v1",
    canonicalPayloadHash: msg.hash,
    previousRecordEventHash: null as string | null,
    previousLedgerEventHash: null as string | null,
  };
  const e1Hash = computeIntegrityEventHash(e1Fields);
  const e2Fields = {
    ...e1Fields,
    recordId: "m2",
    sequenceNumber: 2,
    previousLedgerEventHash: e1Hash,
  };
  const e2Hash = computeIntegrityEventHash(e2Fields);

  const ok = verifyIntegrityEventRows("case1", [
    {
      id: "e1",
      data: { ...e1Fields, eventHash: e1Hash, caseId: "case1" },
    },
    {
      id: "e2",
      data: { ...e2Fields, eventHash: e2Hash, caseId: "case1" },
    },
  ]);
  assert(ok.valid === true, "chain valid");
  assert(ok.eventCount === 2, "count");

  const tampered = verifyIntegrityEventRows("case1", [
    {
      id: "e1",
      data: { ...e1Fields, eventHash: e1Hash, caseId: "case1" },
    },
    {
      id: "e2",
      data: {
        ...e2Fields,
        eventHash: sha256Prefixed("tampered"),
        caseId: "case1",
      },
    },
  ]);
  assert(tampered.valid === false, "tamper detected");

  const root = merkleRootPrefixed([e1Hash, e2Hash]);
  assert(root.startsWith("sha256:"), "merkle prefix");

  const key = "test-integrity-signing-key-not-for-prod";
  const payload = buildCheckpointSigningPayload({
    caseId: "case1",
    firstSequenceNumber: 1,
    lastSequenceNumber: 2,
    merkleRoot: root,
    eventCount: 2,
    tipEventHash: e2Hash,
  });
  const sig = signCheckpointHmac(key, payload);
  assert(verifyCheckpointHmac(key, payload, sig), "hmac verify");
  assert(!verifyCheckpointHmac(key, payload, "00".repeat(32)), "hmac reject");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "evidence_integrity_selftest",
      canonicalizationVersion: CANONICALIZATION_VERSION,
      merkleRoot: root,
    })
  );
}

main();
