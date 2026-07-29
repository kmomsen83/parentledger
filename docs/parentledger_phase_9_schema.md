# Phase 9 Schema - Custodian Certification Workflow

All collections are server-written only (Admin SDK callables). Client Firestore access is denied by existing default-deny rules; no rules edits are part of this phase. Nothing here copies message/expense/calendar/document/custody payloads — packages reference existing Phase 1 manifests/checkpoints by id + path + hash.

## Why new collections

| Path | Why |
| --- | --- |
| `cases/{caseId}/custodianCertificationPackages/{packageId}` | The certification package is case-scoped evidence-authentication work product shared between requesting counsel and the custodian organization; it does not belong in per-user private trees or in the parent-visible case surface. Lives beside Phase 1 `evidenceManifests`. |
| `cases/{caseId}/custodianCertificationPackages/{packageId}/reviewEvents/{eventId}` | Append-only review/decision history; separated from the package doc so history can never be rewritten by later merges. |
| `attorneyOrganizations/{orgId}/custodianCertificationTemplates/{templateId}` | Approved template library is firm work product with its own approval lifecycle; org-scoped so cross-firm templates never leak. One built-in template ships in code (no Firestore doc). |

## Package — `custodian-certification-package-v1`

| Field | Type | Notes |
| --- | --- | --- |
| `packageId` / `caseId` / `familyId` | string | `familyId` mirrors `caseId` per repo convention |
| `organizationId` | string | custodian org = requesting attorney's org (required at generation) |
| `requestedByUserId` | string | requesting attorney uid |
| `templateId` / `templateVersion` / `templateTitle` | string / number / string | approved template used (may be the built-in id) |
| `status` | string | one of the 9 workflow statuses (below) |
| `revision` | number | optimistic-concurrency counter; +1 per transition |
| `signatureStatus` | `unsigned` \| `signed` | derived; `signed` only via provider path (none configured) |
| `executionLabel` | string | `UNSIGNED DRAFT — NOT EXECUTED` until signed |
| `exportManifestRef` | map | `{ manifestId, manifestPath, entryCount, canonicalizationVersion, manifestSchemaVersion }` |
| `checkpointRefs` | array | up to 10 of `{ checkpointId, checkpointPath, firstSequenceNumber, lastSequenceNumber, merkleRoot, eventCount, verificationStatus, signatureAlgorithm, signingKeyVersion }` |
| `verificationResults` | map | `{ caseLedger: {valid,…}, integrityChain: {valid,…}, verifiedAtIso }` re-run at draft + resubmit |
| `integrityAppendix` | map | human-readable model: `{ schemaVersion: custodian-integrity-appendix-v1, sections: [{heading, body}], recordTypeCounts: {type: n} }` |
| `systemProcessSummary` | map | `{ version, title, paragraphs[] }` fixed factual text describing record creation/sealing |
| `accountAuthSummary` | map | `{ version, authenticationSystem, participantCount, paragraphs[] }` factual only |
| `declarationDraft` | map | `{ body, unfilledPlaceholders[], custodianFieldsBlank: true, templateId, templateVersion }` — factual placeholders filled; custodian identity left as `[CUSTODIAN NAME]` etc. |
| `noticeChecklist` | array | `[{ itemId, label, required, completed:false }]` from template |
| `signature` | map \| null | null until a provider records one; never fabricated |
| `supersedesPackageId` / `supersededByPackageId` | string \| null | supersession links |
| `rejectionReason` / `revocationReason` | string \| null | required notes captured on those transitions |
| `aiUsage` | map | `{ aiAssisted:false, populationMethod:"deterministic_verified_data", allowedFieldPolicy:"factual-draft-fields-only" }` |
| `disclaimer` | string | fixed: supports authentication workflows; **no admissibility / self-authentication guarantee** |
| `createdAt` / `updatedAt` | timestamp | server timestamps |
| `schemaVersion` | string | `custodian-certification-package-v1` |

## Review event — `custodian-review-event-v1` (append-only)

`{ eventId, packageId, caseId, organizationId, action, fromStatus, toStatus, actorUserId, actorKind, actorRole, note (≤2000), revision, informational (bool), createdAt, schemaVersion }`

Events are only ever created (`tx.create`), never updated or deleted. Informational events (e.g. `signature_request_attempted` when no provider is configured) record `fromStatus === toStatus` and do not bump `revision`.

## Template — `custodian-certification-template-v1`

`{ templateId, organizationId, title, declarationBody, noticeChecklistItems: [{itemId,label,required}], status: draft|approved|retired, version, builtIn:false, createdByUserId, approvedByUserId, approvedAt, createdAt, updatedAt, schemaVersion }`

- Only `approved` templates can generate drafts. Approving bumps `version` and stamps approver.
- Built-in default `builtin-records-declaration-v1` ships in code (status `approved`, `builtIn: true`).
- `declarationBody` placeholders are restricted to the factual whitelist below; unknown `{{…}}` tokens are left unfilled and reported in `unfilledPlaceholders`. Custodian identity blanks use square brackets (`[CUSTODIAN NAME]`) and are never populated by the system.

### Factual placeholder whitelist

`caseId`, `manifestId`, `manifestEntryCount`, `checkpointCount`, `generatedAtIso`, `canonicalizationVersion`, `integrityChainStatus`, `caseLedgerStatus`, `systemName`, `recordTypeSummary`, `merkleRootSummary`

## Status machine

Actors: `requesting_attorney` (matter permission `requestCustodianPackage`), `custodian_reviewer`, `custodian_signer` (signer may also perform reviewer actions), `signature_provider` (no implementation configured in this phase).

| Action | From | To | Allowed actors |
| --- | --- | --- | --- |
| `submit_for_review` | `draft_generated` | `awaiting_custodian_review` | requesting_attorney |
| `request_corrections` | `awaiting_custodian_review`, `approved_for_signature` | `corrections_requested` | custodian_reviewer, custodian_signer |
| `resubmit` | `corrections_requested` | `awaiting_custodian_review` | requesting_attorney |
| `approve_for_signature` | `awaiting_custodian_review` | `approved_for_signature` | custodian_signer (explicit `confirmApproval`) |
| `reject` | `awaiting_custodian_review`, `approved_for_signature` | `rejected` | custodian_signer |
| `record_signature` | `approved_for_signature` | `signed` | **signature_provider only** (unreachable — none configured) |
| `release` | `signed` | `released` | custodian_signer |
| `revoke` | `signed`, `released` | `revoked` | custodian_signer |
| `supersede` | any non-terminal of `draft_generated`, `awaiting_custodian_review`, `corrections_requested`, `approved_for_signature`, `rejected`, `signed`, `released` | `superseded` | requesting_attorney (via new draft), custodian_signer |

`revoked` and `superseded` are terminal. `signed` is never reachable by any human actor and is never set at generation time.

## Authorization matrix

| Callable | Who |
| --- | --- |
| `generateCustodianPackageDraft`, `submitCustodianPackageForReview`, `resubmitCustodianPackage` | attorney: active matter link + `requestCustodianPackage` + org binding |
| `listCustodianPackages`, `getCustodianPackage` | requesting-side attorney (same permission) **or** custodian reviewer/signer of the package org |
| `requestCustodianPackageCorrections` | custodian reviewer or signer (same org) |
| `approveCustodianPackageForSignature`, `rejectCustodianPackage`, `initiateCustodianPackageSignature`, `releaseCustodianPackage`, `revokeCustodianPackage` | custodian signer (same org) |
| `listCustodianCertificationTemplates` | any active org member (+ built-in visible to attorneys with the matter permission) |
| `upsertCustodianCertificationTemplate`, `setCustodianCertificationTemplateStatus` | org members with raw role `firm_admin` or `legal_content_admin` |

## Indexes

None added (owned paths exclude `firestore.indexes.json`). Queries use single-field automatic indexes only: per-case package listing uses `orderBy(createdAt desc)`; the custodian org filter uses a single `where organizationId ==` with in-memory sort; review events use `orderBy(createdAt asc)`.

## Feature flags

Master gate: `custodianCertificationWorkflowEnabled` (already registered server + Flutter, default OFF). App Check escalation reuses the existing `teamExhibitsAppCheckEnforced` monitor/enforce flag via the shared guard.
