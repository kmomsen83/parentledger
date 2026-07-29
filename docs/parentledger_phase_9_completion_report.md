# Phase 9 Completion Report - Custodian Certification Workflow

**Status:** Complete. **Not deployed. No flags enabled. No shared files edited.**
**Master gate:** `custodianCertificationWorkflowEnabled` (pre-registered server + Flutter, default **OFF**).

## Summary

Phase 9 delivers the custodian certification workflow: evidence authentication support packages generated deterministically from existing Phase 1 integrity data, reviewed and corrected by human custodians, explicitly approved, and bounded by a provider-neutral e-signature interface with a safe "not configured" failure. Packages progress through nine statuses (`draft_generated`, `awaiting_custodian_review`, `corrections_requested`, `approved_for_signature`, `rejected`, `signed`, `released`, `revoked`, `superseded`) under a pure, selftested state machine.

## Hard guarantees (verified by selftest)

- **Never auto-sign.** `record_signature` is the only transition into `signed`, its sole allowed actor kind is `signature_provider`, and `resolveSignatureProvider()` returns `null` — there is no code path that produces a signature. The selftest proves no human actor can reach `signed` from any status.
- **Never represent a draft as executed.** Every non-signed/released status carries `signatureStatus: unsigned` and `executionLabel: "UNSIGNED DRAFT — NOT EXECUTED"`; the built-in template body itself is headed "DRAFT — NOT EXECUTED". The Flutter model re-derives the unsigned label defensively if the field is missing.
- **Never guarantee admissibility / self-authentication.** A fixed disclaimer is stamped on every package, embedded in the built-in declaration text, and rendered in the panel footer and approval dialog.
- **AI boundary.** No generative AI runs. Draft fields are populated deterministically from verified data (manifest entries, checkpoint docs, freshly recomputed verification results) and approved template clauses. Placeholder substitution is restricted to an 11-key factual whitelist; custodian identity fields are bracketed blanks the system never fills; unfilled placeholders are reported on the package. `aiUsage: { aiAssisted: false, populationMethod: "deterministic_verified_data" }`.

## Delivered files (owned paths only)

### Backend — `functions/src/legaltech/custodian/`
- `custodian_models.ts` — statuses, schema versions, factual placeholder whitelist + fill, notice checklist sanitizer, built-in approved template, integrity appendix / system-process / account-auth summary builders, execution labels, disclaimer.
- `custodian_state_machine.ts` — pure transition table (9 actions) with actor kinds and note requirements; `evaluateTransition`; terminal statuses.
- `signature_provider.ts` — provider-neutral `CustodianSignatureProvider` interface; `resolveSignatureProvider()` always `null`; safe not-configured message.
- `custodian_authz.ts` — custodian reviewer/signer resolution from active org membership raw role (`custodian_reviewer` / `custodian_signer`, Phase 0 roles) with cross-org denial; template admin (`firm_admin` / `legal_content_admin`).
- `custodian_service.ts` — draft generation (manifest/checkpoint validation, fresh verification via the shared integrity service, appendix + summaries + declaration + checklist), transactional `transitionPackage` with optimistic `revision` concurrency and append-only review events written atomically, resubmission with fact refresh, informational events, supersession at draft time, org-scoped template library, reads.
- `custodian_callables.ts` — 14 callables, each: App Check → flag → auth/role authorization → validation → transact → audit → safe errors. Reads accept requesting-side attorneys (`requestCustodianPackage` matter permission) or custodians of the package organization.
- `index.ts` — phase barrel. **Intentionally not re-exported from `functions/src/index.ts`** (shared file, outside owned paths); wiring + deploy are a later, explicitly approved step.
- `custodian_selftest.ts` — pure logic suite (state machine invariants, labels, placeholder whitelist, built-in template, sanitizers).

### Flutter
- `lib/services/attorney_custodian_service.dart` — callable wrappers (all reads via callables; new collections are not client-readable), typed models parsed from callable responses, status/execution label helpers.
- `lib/ui/attorney/attorney_custodian_panel.dart` — flag-gated counsel panel: package list with prominent UNSIGNED/SIGNED badges, detail view (declaration, integrity appendix, system-process and account-auth summaries, notice checklist, append-only review history), status-appropriate actions (submit, corrections with required note, explicit approve dialog stating the package stays unsigned, reject, signature request surfacing the safe "not configured" error, release, revoke), disclaimer footer. Renders nothing while the flag is off.

### Tests / docs
- `test/attorney/attorney_custodian_test.dart` — 8 pure Dart tests (statuses, labels, model parsing, review events, templates).
- `docs/parentledger_phase_9_implementation_plan.md`, `docs/parentledger_phase_9_schema.md`, this report.

## Data model

New server-only collections (documented in the schema doc):
- `cases/{caseId}/custodianCertificationPackages/{packageId}` (`custodian-certification-package-v1`)
- `…/reviewEvents/{eventId}` (`custodian-review-event-v1`, append-only — created only, never updated/deleted)
- `attorneyOrganizations/{orgId}/custodianCertificationTemplates/{templateId}` (`custodian-certification-template-v1`)

No source records are copied; manifests/checkpoints are referenced by id + path + hash. No Firestore indexes added — queries use automatic single-field indexes only (org-filtered listing sorts in memory).

## Security model

- Attorney actions: `requireAttorneyMatterAccess` (active matter link, revoked access denies) + `requestCustodianPackage` permission + organization binding; requester identity re-checked inside the transaction for attorney transitions.
- Custodian actions: active member of the package's organization with the required custodian role; signer required for approve/reject/sign/release/revoke, reviewer sufficient for corrections. Cross-org access denies with a non-disclosing message.
- Explicit approval requires `confirmApproval: true`; corrections/rejection/revocation require a note.
- Optimistic concurrency (`expectedRevision`) plus status validation inside `runTransaction`; review event written in the same transaction.
- Every mutation writes an `auditEvents` record via the shared append-only audit helper; safe, generic error messages throughout.
- App Check verified via the shared monitor/enforce guard; feature flag checked before any authorization work.

## Checks run

| Check | Result |
| --- | --- |
| `npm run build` (functions, tsc) | pass |
| `node lib/legaltech/custodian/custodian_selftest.js` | pass — `{"ok":true,"suite":"custodian_selftest","statusCount":9,"transitionCount":9,"builtinTemplateCount":1,"signatureProviderConfigured":false}` |
| `npm run lint` (tsc --noEmit) | pass |
| `flutter analyze` (3 new Dart files) | no issues |
| `flutter test test/attorney/attorney_custodian_test.dart` | 8/8 pass |

(Selftest is run directly after build; `functions/package.json` is a shared file and gained no new script.)

## Known limitations / follow-ups

- Callables are exported from the phase barrel only; a later approved change must re-export them from `functions/src/index.ts` before deploy.
- No cross-case custodian review queue (would need a collection-group index in the shared `firestore.indexes.json`).
- Checklist completion is presented read-only in the package; custodian check-off UX (with its own append-only events) is a natural follow-up.
- The panel is a standalone widget; navigation wiring into a counsel screen is deferred (shared navigation files are out of owned paths).
- E-signature provider integration remains fully out of scope; the interface defines the contract a future verified-completion path must implement.

Stop here. Do not begin the next phase until this report is accepted.
