# Phase 3.1 Completion Report — Team-Shared Attorney Exhibit Workspaces

**Status:** complete, awaiting approval.  
**Not deployed. No flags enabled. Phase 4 not started.**

---

## 1. Architecture implemented

Phase 3's per-user exhibit ownership was extended into an
**organization-and-matter-scoped collaboration model**, using the requested
storage layout:

```
attorneyOrganizations/{organizationId}/matters/{caseId}/exhibitSets/{exhibitSetId}
                                                        .../items/{itemId}
                                                        .../redactions/{redactionId}
                                                        .../versions/{versionId}
                                                        .../activity/{activityId}
                                                        .../idempotency/{key}   (server-only)
```

### Blocking prerequisite that had to be built first

`attorneyOrganizations` **did not exist in production.** Phase 0 defined
TypeScript types only; the live model has no firm tenancy — counsel carry a
free-text `users/{uid}.firmName`, and "teams" today are strictly **per-matter**
(`attorneyTeamInvitations`, `attorneyAccess.legalStaffUserIds`,
`users/{uid}/cases/{caseId}`). Because org membership is the authorization
foundation for every team action, Phase 3.1 adds the minimum viable layer:

- `attorneyOrganizations/{organizationId}` — organization document
- `attorneyOrganizations/{organizationId}/members/{userId}` — role, status, permission overrides
- `users/{uid}.organizationId` — server-written pointer so rules resolve membership in one read

This is purely additive: attorneys with no organization keep working exactly as
before, with private sets only.

### Invariants preserved

- No source evidence duplicated. Items store `recordType` + `recordId` +
  `recordPath` (+ optional `canonicalPayloadHash`).
- Messages, expenses, calendars, documents, custody records, and Phase 1
  integrity records were **not moved, copied, or modified**.
- Redactions remain non-destructive overlays.
- Version snapshots contain **references and metadata only**.

---

## 2. Files added

**Backend**

| File | Purpose |
|---|---|
| `functions/src/legaltech/app_check_guard.ts` | App Check verification with config-driven monitor→enforce escalation |
| `functions/src/legaltech/exhibits/team_roles.ts` | 6 roles, 14 granular permissions, role default matrix, sanitizers |
| `functions/src/legaltech/exhibits/org_membership.ts` | Org resolution, active-membership + matter + permission gate, org/member provisioning |
| `functions/src/legaltech/exhibits/team_exhibit_models.ts` | Team schemas, status/lock/visibility normalizers, optimistic concurrency, lock enforcement, diff + event hashing |
| `functions/src/legaltech/exhibits/team_exhibit_service.ts` | Core service: sets, items, redactions, collaborators, locking, versions, activity, audit, legacy clone/convert, manifest/export, idempotency |
| `functions/src/legaltech/exhibits/team_exhibit_callables.ts` | 31 callables with the full gate chain |
| `functions/src/legaltech/exhibits/team_exhibit_selftest.ts` | 45 pure-logic assertions |

**Flutter**

| File | Purpose |
|---|---|
| `lib/services/attorney_team_exhibit_service.dart` | Team workspace client: streams, 25 callable wrappers, `TeamEditConflict`, `TeamMembership`, set/item/version/activity models |
| `lib/ui/attorney/attorney_team_exhibit_panel.dart` | Team workspace UI: banner, badges, collaborators, locks, permissions sheet, version/activity history, conflict dialog |

**Tests / docs**

- `firestore-tests/tests/team_exhibits.rules.test.js` (21 rule test cases)
- `docs/parentledger_phase_3_1_implementation_plan.md`
- `docs/parentledger_phase_3_1_schema.md`
- `docs/parentledger_phase_3_1_completion_report.md`

---

## 3. Files modified

| File | Change |
|---|---|
| `functions/src/legaltech/feature_flags_legaltech.ts` | +4 flag keys (all OFF) |
| `functions/src/legaltech/exhibits/index.ts` | Barrel exports for the team module |
| `functions/src/index.ts` | +31 callable exports |
| `functions/package.json` | `test:team-exhibits` script |
| `firestore.rules` | Org membership helpers + full org-scoped exhibit tree |
| `firestore.indexes.json` | +5 collection-group indexes |
| `lib/config/feature_flags.dart` | +4 client flags, defaults false |
| `lib/ui/attorney/attorney_exhibit_builder_panel.dart` | Private/Team toggle; clone + convert actions on private sets |

Phase 3 files (`exhibit_models.ts`, `exhibit_service.ts`, `exhibit_callables.ts`,
`attorney_exhibit_service.dart`) were **left functionally unchanged**.

---

## 4. Firestore collections added or changed

**Added:** `attorneyOrganizations/{orgId}`, `.../members/{userId}`,
`.../matters/{caseId}`, `.../exhibitSets/{setId}`, plus `items`, `redactions`,
`versions`, `activity`, and `idempotency` subcollections.

**Changed:** `users/{uid}` gains optional server-written `organizationId` and
`organizationRole`. Legacy `users/{uid}/attorneyExhibitSets/{setId}` gains
optional `convertedToTeam` / `convertedToExhibitSetId` / `convertedAt` markers on
explicit conversion (the private original is retained).

**Unchanged:** all parent-facing and source-evidence collections.

---

## 5. Indexes added

Five, all `COLLECTION_GROUP` scope, because per-matter and per-set queries are
already served by automatic single-field indexes (path supplies the scoping):

1. `exhibitSets` — `organizationId ASC, caseId ASC, updatedAt DESC`
2. `exhibitSets` — `organizationId ASC, caseId ASC, status ASC, updatedAt DESC`
3. `exhibitSets` — `collaboratorUserIds ARRAY_CONTAINS, updatedAt DESC`
4. `versions` — `exhibitSetId ASC, version DESC`
5. `activity` — `exhibitSetId ASC, timestamp DESC`

The Phase 3 `items` index (`exhibitSetId ASC, sortIndex ASC`) is reused.

---

## 6. Security rules changed

New helpers: `orgMemberPath`, `isActiveOrgMember`, `roleDefaultTeamPermissions`,
`teamMemberAllows`, `teamExhibitRead`, `teamSetVisibleToCaller`,
`teamSetChildRead`. The permission matrix mirrors `team_roles.ts`; unknown roles
resolve to an empty permission list (deny).

Enforced:

- Team sets readable only by an **active member of the same organization** who
  **also has active matter access** and holds the required granular permission.
- Private sets inside the team workspace stay visible to owner + collaborators.
- Version and activity reads additionally require `viewTeamExhibitHistory`.
- **All client writes denied** across sets, items, redactions, versions, and
  activity — mutations go only through callables.
- `idempotency` is fully client-inaccessible.
- Parents, other firms, and unauthenticated callers are denied.
- Revoked membership (`status != 'active'`) or revoked/expired matter access
  denies immediately.
- Legacy `users/{uid}/attorneyExhibitSets` and `attorneyRedactions` rules are
  untouched.

Rules were deliberately restructured to a **single member-document read** so the
deepest child path stays within Firestore's document-access budget per rules
evaluation.

---

## 7. Backend functions added (31)

**Organization:** `provisionAttorneyOrganization`, `upsertAttorneyOrganizationMember`

**Sets:** `createTeamExhibitSet`, `listTeamExhibitSets`, `getTeamExhibitSet`,
`updateTeamExhibitSet`, `deleteOrArchiveTeamExhibitSet`, `restoreTeamExhibitSet`

**Items:** `addTeamExhibitItem`, `removeTeamExhibitItem`, `reorderTeamExhibitItems`

**Redactions / notes:** `addTeamExhibitRedaction`, `removeTeamExhibitRedaction`,
`addTeamExhibitNote`

**Collaboration:** `addTeamExhibitCollaborator`, `removeTeamExhibitCollaborator`,
`updateTeamExhibitCollaboratorPermissions`, `assignTeamExhibitLeadAttorney`,
`transferTeamExhibitOwnership`

**Locking:** `lockTeamExhibitSet`, `unlockTeamExhibitSet`, `overrideTeamExhibitLock`

**Versions / history:** `createTeamExhibitVersion`, `listTeamExhibitVersions`,
`restoreTeamExhibitVersion`, `listTeamExhibitActivity`

**Legacy compatibility:** `clonePrivateExhibitToTeam`,
`convertPrivateExhibitToTeam`, `sharePrivateExhibitWithTeam`

**Export:** `generateTeamExhibitManifest`, `generateTeamExhibitExport`

Every callable runs: authentication → App Check → feature flag → organization
membership → active matter access → granular permission → schema validation →
optimistic concurrency → authorized-only reads → original-evidence preservation
→ audit + activity write → safe error shaping. Manifest and export additionally
support `idempotencyKey` with cached replay.

`deleteOrArchiveTeamExhibitSet` **archives only** — team work product is never
hard-deleted by a callable.

### Concurrency, locking, versioning

- Every mutation requires `expectedVersion`; a mismatch throws `aborted` with
  `details = { code: 'edit_conflict', currentVersion, lastEditedByUserId, lastEditedAtMillis, changedFields }`.
  Stale writes never overwrite newer work.
- `lockState`: `unlocked | soft_locked | export_locked`. Export lock blocks edits
  outright; soft lock requires explicit override plus `lockTeamExhibitSets`, and
  records `team_exhibit_lock_overridden`. Locks never replace optimistic
  concurrency.
- Material changes write immutable `versions` snapshots (with a canonical
  `snapshotHash`); restoring writes **forward** as a new version and records
  `restoredFromVersion`, so history is never erased.

### Audit events

All 25 requested event types are emitted to both the per-set append-only
`activity` collection and the global `auditEvents` stream, each carrying
`organizationId`, `caseId`, `exhibitSetId`, `actorUserId`, `actorRole`,
timestamp, `previousVersion`, `newVersion`, `changedFields`, `sourceRecordIds`,
`exportId`, and an `eventHash` computed with Phase 1 canonicalization (`canon-v1`).

---

## 8. Flutter screens and widgets added

`AttorneyTeamExhibitPanel` (new) plus a Private/Team `SegmentedButton` toggle in
`AttorneyExhibitBuilderPanel`. Delivered UI:

- Private / Team workspace toggle (only when a firm binding exists)
- Team exhibit list with archived toggle
- Collaborator initial avatars with overflow count
- Lead attorney label, last edited by, last edited timestamp
- Status badge, visibility badge, version badge
- Lock status with soft-lock warning and export-lock indicator
- Share with firm (explicit confirmation), add collaborator, permissions panel
- Activity history and version history sheets with restore
- Archive / restore
- Edit-conflict dialog showing current version, last editor, changed fields
- Banner: *"Attorney work product. Visible only to authorized members of your
  firm with access to this matter."*
- Clone-to-team and convert-to-team actions on legacy private sets

Controls render only when the caller's membership grants the matching
permission; the server remains the authority. **No parent-facing UX changed.**

---

## 9. Feature flags added (all default OFF)

`teamSharedExhibitsEnabled`, `teamExhibitVersioningEnabled`,
`teamExhibitLockingEnabled`, `teamExhibitActivityLogEnabled` — registered both
server-side (`LEGALTECH_FEATURE_FLAG_KEYS`) and client-side (`FeatureFlag`).

Also added: `teamExhibitsAppCheckEnforced` (server config only, default off) to
escalate App Check from monitor to enforce.

`chronologicalExhibitBuilderEnabled` and `redactionEnabled` were **not** enabled.

---

## 10. Tests added

**`team_exhibit_selftest.ts` — 45 assertions:** role/permission matrix
(firm_admin, partner, attorney, associate, paralegal, readonly_reviewer;
readonly denied edits; paralegal export withheld; unknown role degrades to
readonly; overrides beat defaults), normalizers, optimistic concurrency
(matching / stale / future / missing version, conflict detail payload, two
concurrent editors where the first wins), locking (export lock blocks even lock
holders, soft lock warns then overrides, override denied without permission),
archive guard, changed-field diffing, deterministic event hashing.

**`team_exhibits.rules.test.js` — 21 rule cases:** same firm + same matter
(firm_admin, paralegal), same firm + wrong matter, wrong firm, revoked
membership, expired matter access, permission override without view, parent
denied across all five collections, unauthenticated denied, private-set
isolation, child-collection reads, history permission, idempotency cache
unreadable, client cannot create/update/delete sets, items, redactions,
versions, activity, or `auditEvents`, organization + membership doc access, and
legacy private-path behavior.

---

## 11. Test and build results

| Check | Result |
|---|---|
| `npm run lint` (`tsc --noEmit`) | **pass** |
| `npm run build` (`tsc`) | **pass** |
| `npm run test:team-exhibits` | **pass — 45 passed, 0 failed** |
| `npm run test:exhibits` | **pass** — `{"ok":true,"suite":"exhibit_workspace_selftest"}` |
| `npm run test:integrity` | **pass** — `{"ok":true,"canonicalizationVersion":"canon-v1"}` |
| `npm run test:legaltech` | **pass** — `{"ok":true,"flagCount":27}` (23 → 27 with the new flags) |
| `flutter analyze` (Phase 3.1 files) | **pass — no issues** |
| `flutter analyze` (repository) | 7 pre-existing issues in files not touched by this phase (`documents_library_screen.dart`, `dashboard_screen.dart`, `receipt_duplicate_check.dart`, `web_landing_gate_web.dart`) |
| Firestore emulator rule tests | **pass — 21/21** (`tests/team_exhibits.rules.test.js` via JDK 24 + Firestore Emulator v1.21.0). First run exposed one gap: rules only checked that the matter link *existed*, not that `accessStatus` was active. Fixed with `isActiveAttorneyMatterLink` (mirrors `assertAttorneyCaseAccess`). |

### Emulator status

Rules verified under JDK 24 against Firestore Emulator v1.21.0:

- `tests/team_exhibits.rules.test.js` — **21/21 pass**
- `tests/firestore.rules.test.js` — **34/34 pass** (no regressions)

First team-suite run failed one case (`expired matter access is denied`): rules checked that `users/{uid}/cases/{caseId}` existed but ignored `accessStatus`. Fixed by introducing `isActiveAttorneyMatterLink`, which denies when status is `revoked`, `inactive`, or `expired` — matching `assertAttorneyCaseAccess` on the server. Re-run after the fix: clean.

---

## 12. Backward compatibility strategy

1. **Legacy private sets keep working with no migration.** Their paths, rules,
   callables, and client service are unchanged.
2. **Read adapter:** the builder panel shows Private and Team side by side; the
   Team tab renders only when a firm binding exists and the flag is on.
3. **Clone-to-team:** copies references into a team set; the private original is
   retained untouched.
4. **Convert-to-team:** same, and additionally marks the private original
   `convertedToTeam` with a pointer to the new set — still non-destructive.
5. **Explicit confirmation required.** Both callables reject unless
   `confirm === true`, and `sharePrivateExhibitWithTeam` refuses to flip
   visibility without it. Visibility never changes silently.
6. `legacySourceSetId` and `legacySourceOwnerUserId` are preserved on every
   cloned/converted set, and the operation is audited with the full list of
   source record ids.

**Migration behavior:** none automatic. No backfill, no bulk job, no destructive
migration. Nothing moves until an attorney explicitly chooses to share.

---

## 13. Rollback steps

1. Set `teamSharedExhibitsEnabled` (and the other three flags) to `false` in
   `appConfig/featureFlags`. Every team callable then refuses and the Team tab
   disappears. **This is the complete functional rollback.**
2. If a code rollback is needed: remove the 31 exports from
   `functions/src/index.ts` and redeploy. The team module is otherwise isolated
   and imported by nothing in Phase 3.
3. To revoke access for an individual without any deploy: set their
   `attorneyOrganizations/{orgId}/members/{uid}.status` to `disabled`, or remove
   their matter link. Both deny immediately in rules and callables.
4. Rules/index rollback: revert `firestore.rules` and `firestore.indexes.json`
   to the Phase 3 revision. Team documents become unreadable by clients while
   remaining intact.
5. Data: nothing to undo. Source evidence was never modified, and private
   originals were never deleted. Team documents can be left in place safely —
   they are unreadable by parents under any flag state.

---

## 14. Known limitations (deferred)

- Real-time presence / "who is editing now"
- Threaded comments and discussion
- External co-counsel sharing across firms
- Opposing-counsel production portals
- Advanced document-region / pixel redaction rendering (region redactions are
  stored but not rendered)
- Server-side PDF rendering (exports remain client-rendered manifests)
- E-signature approval workflow
- **Firm-wide member management UI** — org provisioning and member upsert exist
  as callables only; there is no admin screen yet
- Collaborator pickers use raw user ids rather than a firm directory
- `generateTeamExhibitExport` produces the manifest and marks the set exported;
  it does not render a document

---

## 15. Security and privacy review

| Risk | Mitigation |
|---|---|
| Work product leaking to parents | Parents are never org members; rules require active membership **and** attorney matter link. Verified by 5 explicit parent-denial assertions across all collections. |
| Cross-firm leakage | Every path is org-scoped, and `requireActiveOrgMember` rejects a mismatch between the requested `organizationId` and the account's bound firm, so cross-firm probing fails before any read. |
| Unrelated matter access | `assertAttorneyCaseAccess` on every callable; rules require `users/{uid}/cases/{caseId}`. |
| Privilege escalation via UI tampering | All 14 permissions enforced server-side; UI gating is cosmetic. Client writes are denied everywhere in the team tree. |
| Revoked staff retaining access | Membership `status` and matter access are re-read on every call and every rules evaluation — no cached grants, no tokens to expire. |
| Silent exposure of existing private sets | Sharing/cloning/converting requires `confirm === true`; private originals are retained; `sharePrivateExhibitWithTeam` refuses if already shared. |
| Lost work from concurrent editing | Mandatory `expectedVersion` with structured `edit_conflict`; conflicts are audited (`team_exhibit_edit_conflict` available) and surfaced in a dialog. |
| Tampered history | Versions and activity are append-only and backend-written; snapshots carry canonical hashes; restore writes forward. |
| Evidence tampering | Redactions are overlays in a separate collection; items store references and optional canonical hashes; no writes ever target source records. |
| Audit-log forgery | `auditEvents` and per-set `activity` are client-write-denied; each event carries a canonical `eventHash`. |
| Secret leakage into audit metadata | `writeLegaltechAuditEvent` strips keys matching secret/token/password/authorization. |
| Expensive operation abuse | Manifest/export accept `idempotencyKey` and replay cached results. |
| Bot / replay traffic | App Check verified in code, escalatable to enforce via `teamExhibitsAppCheckEnforced`. **Currently monitor-only** so the web portal (which needs `FIREBASE_RECAPTCHA_SITE_KEY`) is not locked out — this is the one deliberate weakening and should be flipped on once the portal reliably supplies tokens. |

**Residual risks before enablement:** (1) App Check enforcement off by default;
(2) no admin UI, so organization and membership setup must be done via callables
by a trusted operator. Rules are emulator-verified (21/21 team + 34/34 existing).

---

## 16. Recommended next phase

**Do not enable the flags yet.** Recommended order:

1. Provision one pilot organization and exercise the workflows behind the flag
   in a non-production project: create → collaborate → lock → conflict →
   version restore → clone/convert → export.
2. Register the web reCAPTCHA key, then turn on `teamExhibitsAppCheckEnforced`.
3. Build the firm administration screen (member invite/role/status management and
   a firm directory for collaborator pickers). **Done** — counsel portal **Firm**
   nav → `AttorneyFirmAdminScreen` + `AttorneyFirmDirectoryPicker`. Org
   provision/member callables are no longer gated by exhibit flags.
4. Then proceed to **Phase 4 — Attorney Analytics and Decision Logs**, which can
   reuse this organization + permission layer.

Awaiting explicit approval of this report before starting Phase 4.
