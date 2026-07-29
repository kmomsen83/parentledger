# Data Migration Plan — LegalTech / Attorney Website

**Phase 0 stance:** **No production data migration.** Types and collections are documented for additive rollout.

---

## 1. Current counsel access data (keep)

| Collection / path | Purpose | Migration in Phase 0? |
|-------------------|---------|------------------------|
| `users/{uid}` (`role=attorney`, `firmName`) | Counsel identity | No |
| `users/{uid}/cases/{caseId}` | Attorney matter roster | No — remains source for rules `isAttorneyLinkedToCase` |
| `caseMembers/{caseId}_{uid}` | Coarse membership + permissions | No |
| `cases/{caseId}/members/{uid}` | Parallel membership | No — dual-write continues until later consolidation |
| `attorneyAccess/{accessId}` | Grant record + `legalStaffUserIds` | No |
| `attorneyClientInvitations` | METHOD A | No |
| `attorneyTeamInvitations` | Co-counsel / staff | No |
| `auditEvents` | Invite/verification audits | No |
| Attorney private: `attorneyMatterNotes`, `attorneyBookmarks`, `attorneyEvidenceFolders`, `attorneyCaseReviews` | Work product | No |

---

## 2. Planned additive collections (post–Phase 0)

Introduced in later phases; **create empty via CF writes**, never destructive rewrite of parent case data.

| Collection | First phase | Notes |
|------------|-------------|--------|
| `attorneyOrganizations/{orgId}` | Phase 0 types → Phase 1+ CF | Firm tenancy |
| `attorneyOrganizations/{orgId}/members/{memberId}` | Phase 1+ | Roles: attorney, paralegal, admin, … |
| `attorneyOrganizations/{orgId}/connections/{connectionId}` | Phase 7 | OAuth to Clio/etc. |
| `families` alias | N/A | Spec uses `families/`; **ParentLedger uses `cases/`** — map `familyId ≡ caseId` in all LegalTech modules |
| `cases/{caseId}/integrityEvents` | Phase 1 | Append-only **hashes + pointers** to existing sources — does **not** duplicate messages/expenses/calendars/documents/custody payloads. See `docs/parentledger_phase_1_schema.md`. |
| `cases/{caseId}/integrityCheckpoints` | Phase 1 | Signed range seals over integrity sequences |
| `cases/{caseId}/evidenceManifests` | Phase 1 | Export metadata (refs + hashes + verification results) |
| `cases/{caseId}/integrityMeta/chain` | Phase 1 | Sequence tip for integrity event chain |
| `users/{uid}/attorneyExhibitSets/{setId}` (+ `items`) | Phase 3 | Private counsel exhibit sets — **references only**, not copies |
| `users/{uid}/attorneyRedactions/{redactionId}` | Phase 3 | Non-destructive redaction overlays; originals unchanged |
| `users/{uid}/attorneyDecisionLogs/{logId}` (+ `entries`) | Phase 4 | Private counsel decision log work product |
| `users/{uid}/attorneyStrategyNotes/{noteId}` | Phase 4 | Private strategy workspace notes |
| `users/{uid}/attorneyAnalyticsReports/{reportId}` | Phase 4 | Analytics report manifests (refs + counts) |
| `users/{uid}/attorneyInterestScenarios/{scenarioId}` | Phase 5 | Interest scenario configs for financial review |
| `users/{uid}/attorneyFinancialReviews/{reviewId}` | Phase 5 | Financial review ledger snapshots (no expense mutation) |
| `users/{uid}/attorneyFinancialExports/{exportId}` | Phase 5 | Financial report / affidavit worksheet manifests |
| `users/{uid}/attorneyDepositionProjects/{projectId}` (+ `analyses`, `questionSets/entries`, `worksheetVersions`, `activity`) | Phase 6 | Private deposition prep work product |
| `attorneyOrganizations/{orgId}` (+ `members`) | Phase 3.1 | Firm tenancy + role/permission membership; absent for existing users |
| `attorneyOrganizations/{orgId}/matters/{caseId}/exhibitSets/{setId}` (+ `items`, `redactions`, `versions`, `activity`) | Phase 3.1 | Team-shared counsel work product — **references + overlays only**; versions are immutable, activity append-only |
| `attorneyOrganizations/{orgId}/connections/{connectionId}` | Phase 7 | Public legal-platform connection projection |
| `attorneyOrganizations/{orgId}/connectionSecrets/{connectionId}` | Phase 7 | Encrypted OAuth vault — **deny all client** |
| `attorneyOrganizations/{orgId}/oauthAuthSessions/{connectionId}` | Phase 7 | Pending OAuth/PKCE sessions — **deny all client** |
| `attorneyOrganizations/{orgId}/matterMappings/{mappingId}` | Phase 7 | Case ↔ external matter binding |
| `attorneyOrganizations/{orgId}/syncJobs/{jobId}` | Phase 7 | Approved-document sync queue |
| `attorneyOrganizations/{orgId}/custodianCertificationTemplates/{templateId}` | Phase 9 | Firm custodian certification template library |
| `attorneyOrganizations/{orgId}/safetyPolicies/{policyId}` | Phase 10 | Org safety alert policy |
| `attorneyOrganizations/{orgId}/safetyNotifications/{notificationId}` | Phase 10 | Minimized external notice queue — **deny all client** |
| `legalContent/{ruleId}` (+ `versions`) | Phase 8 | Jurisdictional legal-content library |
| `cases/{caseId}/jurisdictionalApplicability/{recordId}` | Phase 8 | Applied rule IDs + calculation version |
| `cases/{caseId}/parentingActivityReports/{reportId}` | Phase 8 | Parenting activity report manifests + refs |
| `cases/{caseId}/matterRules/{ruleId}` | Phase 8 | Attorney-entered matter rule references |
| `cases/{caseId}/custodianCertificationPackages/{packageId}` (+ `reviewEvents`) | Phase 9 | Custodian certification packages (unsigned until provider) |
| `cases/{caseId}/criticalSafetyAlerts/{alertId}` (+ `reviewEvents`) | Phase 10 | Counsel urgent-review safety queue (content-free) |

**Naming rule:** Prefer existing `cases/{caseId}/…` over inventing parallel `families/{familyId}` trees unless a dual-read period is explicitly approved.

---

## 3. Permission field evolution

Today: ad-hoc string lists on `attorneyAccess.grantedPermissions` / `caseMembers.grantedPermissions`.

Phase 0: TypeScript `AttorneyPermissionKey` union + `DEFAULT_COUNSEL_PERMISSIONS` / `DEFAULT_STAFF_PERMISSIONS` constants.

Later phases:  
- New grants write the typed permission set  
- Existing grants remain valid (unknown keys ignored; missing keys treated as false for new features)  
- Optional backfill CF (idempotent) to normalize keys — **not** Phase 0

---

## 4. AI / audit metadata

| Field | Storage | Migration |
|-------|---------|-----------|
| `promptVersion`, `modelVersion` | On `aiRequests` today | Keep; LegalTech registry adds named versions without rewriting history |
| `auditEvents.schemaVersion` | Already `1` in invite writers | Shared helper continues `schemaVersion: 1` |

---

## 5. Feature flags

Additive keys in `appConfig/featureFlags` (all default **false** until enabled):

See `functions/src/legaltech/feature_flags_legaltech.ts`.

No migration of existing flag document required; missing keys = off on server.

---

## 6. Risk controls

- Never delete parent messages, expenses, documents, or calendar data for LegalTech rollout.  
- Never overwrite original evidence fields.  
- Dual-write periods must be feature-flagged and reversible.  
- Org membership is additive; matter access still requires case link + consent model.

---

## 7. Phase 0 exit

No Firestore schema changes applied to production. Types and docs only (+ unused helper modules).
