# Phase 1 Implementation Plan — Evidence Integrity Foundation

**Scope:** Attorney website / counsel portal only.  
**Flags:** `evidenceIntegrityEnabled`, `signedCheckpointsEnabled` remain **OFF** by default.  
**Hard rule:** Do **not** duplicate storage for messages, expenses, calendars, documents, or custody data.

---

## Objectives

1. Layer cryptographic integrity on top of existing ParentLedger source collections.  
2. Reuse the existing `case_events` SHA-256 hash chain for timeline verification.  
3. Add thin, append-only integrity overlays (hashes + pointers only).  
4. Add signed checkpoints + source manifests for counsel.  
5. Add attorney Verification UI behind feature flags.  
6. Document schema, indexes, rules, migration, and rollback for every new collection.

---

## Layering (no duplicate evidence)

| Source of truth (unchanged) | Integrity layer |
|-----------------------------|-----------------|
| `cases/.../conversations/.../messages` | Hash pointer in `integrityEvents` |
| `cases/.../expenses` (+ revisions/documents) | Hash pointer in `integrityEvents` |
| `cases/.../documents` | Hash pointer (+ optional Storage byte hash) |
| `cases/.../custody_schedule*` / calendar | Hash pointer in `integrityEvents` |
| `case_events` hash chain | **Reused** via existing `verifyCaseEventChain` |

Integrity documents store **references + hashes + versions**, never full message bodies, receipt images, or calendar payloads.

---

## In scope

- Canonicalization (`canon-v1`)
- Integrity event chain (append-only)
- Signed checkpoints (HMAC-SHA256; secret-backed)
- Evidence source manifests (JSON metadata)
- Counsel verification UI (flag-gated)
- Rules, indexes, tests, docs, completion report

## Out of scope (later phases)

- Custodian certification workflow (Phase 9)
- Exhibit builder / redaction PDFs (Phase 3)
- Automatic dual-write hooks on every parent message send (optional later; Phase 1 uses counsel-triggered snapshots)
- Parent AI safety modules (Phase 2)
- Deploy / enabling flags in production

---

## Success criteria

- [x] No new copies of messages/expenses/calendars/documents/custody content  
- [x] New collections justified + fully documented  
- [x] Flags default OFF; callables refuse when off  
- [x] Selftests pass; functions `tsc` builds  
- [x] Phase 1 completion report produced; stop before Phase 2  
