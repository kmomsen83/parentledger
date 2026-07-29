# Phase 1 Schema — Evidence Integrity Overlay

**familyId ≡ caseId.** All paths use `cases/{caseId}/…`.

---

## Why new collections (cannot reuse existing structures alone)

| Proposed collection | Why not reuse messages / expenses / documents / custody / `case_events` alone |
|---------------------|--------------------------------------------------------------------------------|
| `cases/{caseId}/integrityEvents` | Source docs are client-writable (messages, etc.) and **must not** hold client-forbidden crypto fields (hashes, sequence numbers, signatures). `case_events` has a closed event-type allow-list and timeline UX semantics; it is **reused for timeline verification** but is not a per-source-record integrity index with canonicalization/checkpoint linkage. |
| `cases/{caseId}/integrityCheckpoints` | Signed range seals over integrity sequences. Not expressible as a message/expense/document row without mixing custody of evidence with crypto seals. |
| `cases/{caseId}/evidenceManifests` | Export/authentication package metadata (refs + hashes + verification results). Distinct from original evidence; server-written only. |
| `cases/{caseId}/integrityMeta/chain` | Sequence tip + last event hash for serialized appends (same role as `case_events_meta` for the timeline ledger). |

**What we reuse instead of duplicating:**

- Timeline integrity → existing `case_events` + `verifyCaseEventChain`
- Source bytes/text → existing collections; integrity layer only stores `recordType` + `recordId` + hashes

---

## 1. `cases/{caseId}/integrityEvents/{integrityEventId}`

### Schema

| Field | Type | Notes |
|-------|------|-------|
| `integrityEventId` | string | == doc id |
| `caseId` / `familyId` | string | same value |
| `recordType` | string | `message \| expense \| payment \| calendar_event \| calendar_change \| receipt \| exchange_record \| decision_event \| attachment \| document \| export \| case_ledger_tip` |
| `recordId` | string | pointer into existing collection |
| `recordPath` | string | optional fully-qualified path for auditors |
| `recordVersion` | number | source `schemaVersion` or `1` |
| `eventType` | string | `created \| amended \| status_changed \| attachment_added \| exported \| sealed` |
| `sequenceNumber` | number | monotonic per case |
| `serverTimestamp` | timestamp | server |
| `canonicalizationVersion` | string | e.g. `canon-v1` |
| `schemaVersion` | string | e.g. `integrity-event-v1` |
| `canonicalPayloadHash` | string | `sha256:…` of canonical JSON (**payload not stored**) |
| `previousRecordEventHash` | string\|null | prior event for same `recordType`+`recordId` |
| `previousLedgerEventHash` | string\|null | prior integrity event in case chain |
| `eventHash` | string | `sha256:…` of this event’s sealed fields |
| `checkpointId` | string\|null | set when included in a checkpoint |
| `signingKeyVersion` | string\|null | reserved |
| `serverSignature` | string\|null | reserved (per-event; Phase 1 signs checkpoints) |
| `createdByUserId` | string | counsel uid who sealed |
| `sourceCollection` | string | e.g. `cases/{id}/conversations/primary/messages` |

**Does not store:** message `text`, expense amounts, calendar rules, file bytes.

### Backward compatibility

- Additive only. Existing source docs unchanged.  
- Missing integrityEvents ⇒ verification reports `integrityEventCount: 0` (not a failure of source data).

### Migration strategy

- No backfill required to ship.  
- Optional counsel-triggered `createEvidenceIntegritySnapshot` seals current sources when flag ON.  
- Idempotent: re-seal creates new sequence events with `eventType: sealed` (append-only history).

### Firestore indexes

- Collection group not required for case-scoped queries.  
- Single-field `sequenceNumber` auto-index sufficient for `orderBy('sequenceNumber')` within a case.  
- Optional composite (if collection-group queries added later): `caseId ASC, sequenceNumber ASC`.

### Security rules

- `allow read: if ledgerCaseRead(caseId)`  
- `allow create, update, delete: if false` (Admin SDK / CF only)

### Rollback

- Disable `evidenceIntegrityEnabled`.  
- Stop writing; leave docs in place (harmless).  
- Optional delete of `integrityEvents` / meta only after flag off (non-destructive to sources).

---

## 2. `cases/{caseId}/integrityCheckpoints/{checkpointId}`

### Schema

| Field | Type | Notes |
|-------|------|-------|
| `checkpointId` | string | == doc id |
| `caseId` / `familyId` | string | |
| `firstSequenceNumber` | number | |
| `lastSequenceNumber` | number | |
| `merkleRoot` | string | `sha256:…` |
| `createdAt` | timestamp | |
| `createdByUserId` | string | |
| `signingKeyVersion` | string | e.g. `integrity-hmac-v1` |
| `signatureAlgorithm` | string | `HMAC-SHA256` |
| `signature` | string | hex HMAC |
| `eventCount` | number | |
| `verificationStatus` | string | `valid \| invalid \| pending` |
| `tipEventHash` | string | last integrity `eventHash` in range |
| `schemaVersion` | string | `integrity-checkpoint-v1` |
| `caseLedgerTipHash` | string\|null | optional pointer to `case_events_meta.tipHash` at seal time |

### Backward compatibility

Additive; no change to sources or `case_events`.

### Migration

None required. Created only when `signedCheckpointsEnabled` is ON and signing secret is configured.

### Indexes

- `createdAt` DESC within case (auto single-field).

### Security rules

Server-write only; counsel/parent read via `ledgerCaseRead`.

### Rollback

Disable `signedCheckpointsEnabled`; rotate/remove `INTEGRITY_SIGNING_KEY` if needed. Checkpoints remain as historical seals.

---

## 3. `cases/{caseId}/evidenceManifests/{manifestId}`

### Schema

| Field | Type | Notes |
|-------|------|-------|
| `manifestId` | string | |
| `caseId` / `familyId` | string | |
| `createdAt` | timestamp | |
| `createdByUserId` | string | |
| `schemaVersion` | string | `evidence-manifest-v1` |
| `canonicalizationVersion` | string | |
| `entries` | array | `{ recordType, recordId, recordPath, canonicalPayloadHash, integrityEventId?, sequenceNumber? }` |
| `caseLedgerVerification` | map\|null | result of `verifyCaseEventChainInternal` |
| `integrityChainVerification` | map\|null | integrity event chain result |
| `checkpointId` | string\|null | |
| `disclaimer` | string | no guaranteed admissibility |

**Does not embed** full source payloads.

### Backward compatibility / migration / indexes / rules / rollback

Same pattern as checkpoints: additive, server-only writes, flag-gated generation, safe to leave orphaned if rolled back.

---

## 4. `cases/{caseId}/integrityMeta/chain`

| Field | Type |
|-------|------|
| `caseId` | string |
| `tipHash` | string |
| `lastSequenceNumber` | number |
| `lastEventId` | string |
| `updatedAt` | timestamp |

Server-only writes; read via `ledgerCaseRead`.
