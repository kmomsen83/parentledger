# Phase 9 Implementation Plan - Custodian Certification Workflow

**Track:** attorney-website-first LegalTech.
**Goal:** Evidence authentication support packages with a human custodian review, correction, explicit approval, and provider-neutral signature boundary. **No deploy, all flags OFF, no shared-module edits.**

## Hard rules

1. **Never auto-sign.** The `signed` status is reachable only through a configured e-signature provider callback path; no provider exists, so no package can become `signed` in this phase.
2. **Never represent a draft as executed.** Every package carries an `executionLabel` (`UNSIGNED DRAFT — NOT EXECUTED` until signed) and `signatureStatus: unsigned`.
3. **Never guarantee admissibility or self-authentication.** A fixed disclaimer is stamped on every package and surfaced in the UI.
4. **AI boundary:** draft fields are populated **deterministically from verified data** (existing evidence manifests, integrity checkpoints, verification results) and **approved template clauses only**. No generative AI is invoked in this phase (`aiUsage.aiAssisted: false`); template placeholders accept a fixed whitelist of factual keys, and custodian identity fields are left as explicit blanks.
5. **No edits** to shared index/flags/rules/indexes/navigation/package files or existing shared modules. Shared modules are **imported** only.

## Existing foundations reused (imported, not edited)

| Foundation | Use |
| --- | --- |
| `legaltech/attorney_authz.ts` (`requireAttorneyMatterAccess`) | attorney auth + active matter link + `requestCustodianPackage` permission (already defined in Phase 0 `attorney_org_models.ts`) |
| `legaltech/app_check_guard.ts` (`verifyAppCheck`) | App Check monitor/enforce |
| `legaltech/feature_flags_legaltech.ts` | `custodianCertificationWorkflowEnabled` (already registered, default OFF) |
| `legaltech/audit_event.ts` | append-only `auditEvents` writes |
| `legaltech/integrity/integrity_service.ts` | `verifyCaseEvidenceIntegrityBundle` for verification results at draft/resubmit time |
| Phase 1 `evidenceManifests` / `integrityCheckpoints` | source of export/manifest and checkpoint references (referenced by id + path + hash, never copied) |
| `attorneyOrganizations/{orgId}/members` (Phase 3.1) | custodian reviewer/signer authorization from the raw member `role` (`custodian_reviewer` / `custodian_signer`, defined in Phase 0) |
| Flutter `FeatureFlag.custodianCertificationWorkflowEnabled` | UI gate (already registered, default false) |

## Owned deliverables

| File | Purpose |
| --- | --- |
| `functions/src/legaltech/custodian/custodian_models.ts` | statuses, schema versions, sanitizers, template model, placeholder whitelist + fill, appendix/summary builders |
| `functions/src/legaltech/custodian/custodian_state_machine.ts` | pure transition table + `evaluateTransition` (actor-kind aware) |
| `functions/src/legaltech/custodian/signature_provider.ts` | provider-neutral `CustodianSignatureProvider` interface; `resolveSignatureProvider()` returns `null` (safe "not configured" boundary) |
| `functions/src/legaltech/custodian/custodian_authz.ts` | custodian reviewer/signer resolution from active org membership |
| `functions/src/legaltech/custodian/custodian_service.ts` | draft generation, transactional transitions with optimistic concurrency, append-only review events, template library |
| `functions/src/legaltech/custodian/custodian_callables.ts` | flag-gated callables (auth → App Check → flag → authz → validate → transact → audit → safe errors) |
| `functions/src/legaltech/custodian/index.ts` | phase barrel (not wired into `functions/src/index.ts` — shared file, out of owned paths) |
| `functions/src/legaltech/custodian/custodian_selftest.ts` | pure-logic selftest incl. never-auto-sign invariants |
| `lib/services/attorney_custodian_service.dart` | callable wrappers + typed models + status/execution labels |
| `lib/ui/attorney/attorney_custodian_panel.dart` | flag-gated counsel panel with explicit unsigned/signed labeling |
| `test/attorney/attorney_custodian_test.dart` | pure Dart model/label tests |
| `docs/parentledger_phase_9_schema.md` | schema doc |
| `docs/parentledger_phase_9_completion_report.md` | completion report |

## Workflow scope

1. **Approved template library** — org-scoped templates (`draft → approved → retired`) plus one built-in, in-code approved default. Only `approved` templates can generate drafts. Template management restricted to `firm_admin` / `legal_content_admin` raw org roles.
2. **Draft package generation** — attorney with active matter access + `requestCustodianPackage` permission and an organization binding generates a package from an existing evidence manifest (+ optional checkpoints). Contents: export/manifest refs, human-readable integrity appendix, source/checkpoint refs, verification results, system-process summary, account-authentication summary, declaration draft (approved clauses + factual placeholders only), notice checklist.
3. **Custodian review** — `custodian_reviewer` / `custodian_signer` members of the requesting attorney's organization review submitted packages; corrections requests carry a required note.
4. **Corrections** — attorney resubmits: verification results are re-run and the declaration draft is regenerated from the same approved template with fresh facts (no free-text edits to the declaration).
5. **Explicit approval** — `custodian_signer` only, requires `confirmApproval: true`; moves to `approved_for_signature` (still unsigned).
6. **Signature boundary** — `initiateCustodianPackageSignature` resolves the provider-neutral interface; with no provider configured it records an informational review event and returns a safe `failed-precondition`. The package stays `approved_for_signature` and unsigned.
7. **Release / revocation / supersession** — signer releases a signed package, may revoke signed/released packages with a reason, and any new draft may supersede a prior package.

## Statuses

`draft_generated`, `awaiting_custodian_review`, `corrections_requested`, `approved_for_signature`, `rejected`, `signed`, `released`, `revoked`, `superseded` — full transition table in the schema doc.

## Security

- Every callable: auth → App Check (monitor/enforce flag) → `custodianCertificationWorkflowEnabled` flag → role-specific authorization → input validation → Firestore transaction → append-only review event → audit event → safe error messages.
- Optimistic concurrency: each package has a `revision`; transitions verify optional `expectedRevision` and the current status inside a transaction.
- Cross-org denial: custodian actions require active membership in the package's `organizationId`.
- Client Firestore reads/writes to the new collections are denied by existing default-deny rules; all access is via callables (no rules edits needed or allowed).

## Out of scope

- Any e-signature provider integration (interface only).
- PDF rendering of the package (appendix is a structured, human-readable model).
- Cross-case custodian queue (requires collection-group index → owned by a later phase that may edit `firestore.indexes.json`).
- Wiring exports into `functions/src/index.ts` (shared file) and deploy.

## Checks

- `npm run lint` (tsc --noEmit) and `npm run build` in `functions/`
- `node lib/legaltech/custodian/custodian_selftest.js` after build (no package.json edit; run directly)
- `flutter analyze` on the two new Dart files
- `flutter test test/attorney/attorney_custodian_test.dart`
