# Phase 1 Completion Report — Evidence Integrity Foundation

**Date:** 2026-07-26  
**Scope:** Attorney website / counsel portal only.  
**Flags:** `evidenceIntegrityEnabled` and `signedCheckpointsEnabled` remain **OFF** by default.  
**Deploy:** Not performed.

---

## Verdict

Phase 1 Evidence Integrity Foundation is **complete**. Integrity layers on existing ParentLedger sources via **hashes + pointers only**. Messages, expenses, calendars, documents, and custody data are **not** duplicated into new stores. Production behavior is unchanged while flags stay OFF.

---

## 1. Architecture implemented

- Reuse existing `case_events` SHA-256 chain via `verifyCaseEventChainInternal`.
- Additive overlay under `cases/{caseId}/`:
  - `integrityEvents` — append-only seals (recordType, recordId, hashes, sequence)
  - `integrityCheckpoints` — HMAC-SHA256 signed range seals
  - `evidenceManifests` — JSON source manifests (refs + hashes + verification results)
  - `integrityMeta/chain` — sequence tip
- Canonicalization `canon-v1` (stable key order, UTC ISO, UTF-8, null handling).
- Counsel-triggered snapshot seals existing sources without copying payloads.
- Attorney Verification UI on Case OS, hidden unless flags ON.

**Why new collections:** documented in `docs/parentledger_phase_1_schema.md` — source collections are client-writable and must not hold client-forbidden crypto fields; `case_events` remains the timeline ledger and is reused, not replaced.

---

## 2. Files added

**Docs**
- `docs/parentledger_phase_1_implementation_plan.md`
- `docs/parentledger_phase_1_schema.md`
- `docs/parentledger_phase_1_completion_report.md` (this file)

**Functions**
- `functions/src/legaltech/integrity/canonicalize.ts`
- `functions/src/legaltech/integrity/source_canonical.ts`
- `functions/src/legaltech/integrity/integrity_chain.ts`
- `functions/src/legaltech/integrity/signing.ts`
- `functions/src/legaltech/integrity/integrity_service.ts`
- `functions/src/legaltech/integrity/integrity_callables.ts`
- `functions/src/legaltech/integrity/integrity_selftest.ts`
- `functions/src/legaltech/integrity/index.ts`

**Flutter (attorney)**
- `lib/services/evidence_integrity_service.dart`
- `lib/ui/attorney/attorney_evidence_integrity_panel.dart`

---

## 3. Files modified

- `functions/src/index.ts` — export integrity callables
- `functions/src/legaltech/index.ts` — re-export callables
- `functions/src/legaltech/attorney_authz.ts` — legacy grant includes `viewEvidenceIntegrity`
- `functions/src/legaltech/audit_event.ts` — audit event type literals
- `functions/package.json` — `test:integrity`
- `firestore.rules` — server-only integrity subcollections
- `firestore.indexes.json` — integrity composite indexes
- `docs/parentledger_data_migration_plan.md` — Phase 1 collections clarified
- `lib/ui/attorney/case_os_dashboard_tab.dart` — integrity panel (flag-gated)

---

## 4. Firestore collections changed

| Path | Change |
|------|--------|
| `cases/{caseId}/integrityEvents/{id}` | **New** (empty until flag ON + snapshot) |
| `cases/{caseId}/integrityCheckpoints/{id}` | **New** |
| `cases/{caseId}/evidenceManifests/{id}` | **New** |
| `cases/{caseId}/integrityMeta/chain` | **New** |
| Messages / expenses / calendars / documents / custody | **Unchanged** (read-only sources for hashing) |
| `case_events` | **Unchanged** (reused for timeline verify) |

---

## 5. Indexes added

- `integrityEvents`: `recordType ASC, recordId ASC, sequenceNumber ASC`
- `integrityCheckpoints`: `caseId ASC, createdAt DESC`
- `evidenceManifests`: `caseId ASC, createdAt DESC`

Case-scoped `orderBy(sequenceNumber)` uses automatic single-field indexing.

---

## 6. Security rules changed

Under `cases/{caseId}`:

- `integrityEvents`, `integrityCheckpoints`, `evidenceManifests`, `integrityMeta`  
  - `allow read: if ledgerCaseRead(caseId)`  
  - `allow create, update, delete: if false` (CF / Admin SDK only)

Clients cannot write hashes, sequence numbers, signatures, or checkpoints.

---

## 7. Backend functions added

| Callable | Flags required |
|----------|----------------|
| `verifyCaseEvidenceIntegrity` | `evidenceIntegrityEnabled` |
| `createEvidenceIntegritySnapshot` | `evidenceIntegrityEnabled` |
| `createIntegrityCheckpoint` | `evidenceIntegrityEnabled` + `signedCheckpointsEnabled` |
| `verifyIntegrityCheckpoint` | both |
| `generateEvidenceManifest` | `evidenceIntegrityEnabled` |

All require attorney matter access + `viewEvidenceIntegrity`.

---

## 8. Flutter screens and widgets added

- `AttorneyEvidenceIntegrityPanel` on Case OS Dashboard  
- Renders `SizedBox.shrink()` when `evidenceIntegrityEnabled` is OFF  
- Actions: Verify chains, Seal snapshot, Signed checkpoint (if flag), Source manifest

---

## 9. AI prompts and versions added

None (integrity is deterministic / cryptographic; no LLM).

---

## 10. JSON schemas added

Documented event / checkpoint / manifest shapes in `docs/parentledger_phase_1_schema.md` (`integrity-event-v1`, `integrity-checkpoint-v1`, `evidence-manifest-v1`).

---

## 11. Deterministic calculations added

- Canonicalization `canon-v1`
- SHA-256 payload + event hashing
- Integrity hash-chain linking
- Merkle root over event hashes
- HMAC-SHA256 checkpoint signing / verification

---

## 12. Audit events added

- `integrity_snapshot_created`
- `integrity_checkpoint_created` (wired)
- `evidence_manifest_generated`

Written via `writeLegaltechAuditEvent` to top-level `auditEvents`.

---

## 13. Feature flags

| Flag | Default |
|------|---------|
| `evidenceIntegrityEnabled` | **OFF** |
| `signedCheckpointsEnabled` | **OFF** |

No new flags; existing Phase 0 keys used.

---

## 14. Tests added

- `functions/src/legaltech/integrity/integrity_selftest.ts`
- Script: `npm run test:integrity`

---

## 15. Test and build results

```
npm run test:integrity  → ok:true (canon-v1, chain, merkle, HMAC)
npm run test:legaltech  → ok:true
dart analyze (new UI files) → No issues found
```

---

## 16. Required Firebase setup (before enabling flags)

1. Deploy functions exporting the five integrity callables.  
2. Deploy `firestore.rules` + `firestore.indexes.json`.  
3. Create Secret Manager secret `INTEGRITY_SIGNING_KEY` (required for signed checkpoints).  
4. Leave `appConfig/featureFlags.evidenceIntegrityEnabled` / `signedCheckpointsEnabled` false until ready.

---

## 17. Required environment variables / secrets

| Secret | Purpose |
|--------|---------|
| `INTEGRITY_SIGNING_KEY` | HMAC key for checkpoints (`integrity-hmac-v1`) |

No new `.env` client keys.

---

## 18. Data migrations

None executed. No backfill. Snapshots are counsel-triggered and additive when the flag is ON.

---

## 19. Known limitations

- Snapshot caps: 400 messages, 200 expenses, 200 documents, 50 custody schedule docs.  
- Document byte hashing optional (`hashDocumentBytes`); files >25MB use a size sentinel hash.  
- Signing is HMAC with a managed secret (not KMS asymmetric); upgrade path documented for later.  
- `checkpointId` may be stamped on integrity events after seal (metadata; not part of `eventHash`).  
- Custodian certification package / PDF appendix deferred to Phase 9 / Phase 3.  
- No automatic dual-write on every parent message create (avoids production behavior change).

---

## 20. Rollback steps

1. Keep / set flags OFF (immediate behavior stop).  
2. Optionally undeploy integrity callables.  
3. Integrity overlay docs may remain; they do not alter source evidence.  
4. Rotate/remove `INTEGRITY_SIGNING_KEY` if checkpoints must be invalidated operationally.  
5. Do **not** delete messages/expenses/calendars/documents/custody as part of rollback.

---

## 21. Security and privacy review items

- Crypto fields server-only (rules deny client writes).  
- Attorneys cannot alter original evidence via integrity APIs (read + hash only).  
- Manifests omit full source payloads.  
- Audit trail for snapshot / checkpoint / manifest.  
- Flags default OFF; callables refuse when disabled.  
- Residual: HMAC secret compromise → rotate key version and re-checkpoint; consider KMS in a later hardening pass.

---

## 22. Recommended next phase

**Phase 2** (per master spec): Parent-Facing AI Safety Features — only if counsel workflows require those shared backend contracts. Otherwise skip to **Phase 3: Attorney Evidence Workspace** for counsel exhibit/PDF/redaction work while remaining attorney-website-first.

---

## Gate

Stop here. Do not begin Phase 2 until this report is accepted.
