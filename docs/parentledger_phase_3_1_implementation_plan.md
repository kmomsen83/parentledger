# Phase 3.1 Implementation Plan — Team-Shared Attorney Exhibit Workspaces

**Scope:** Attorney website / counsel portal only.  
**Flags:** `teamSharedExhibitsEnabled`, `teamExhibitVersioningEnabled`, `teamExhibitLockingEnabled`, `teamExhibitActivityLogEnabled` — all **OFF** by default.  
**Hard rules:** no duplication of source evidence; originals never moved or modified; references + hashes + manifests + redaction overlays only; no deploy; no flag enablement; no Phase 4.

---

## Blocking prerequisite discovered

`attorneyOrganizations` **does not exist in production**. Phase 0 defined TypeScript types only; the live model has no firm tenancy — counsel identity carries a free-text `users/{uid}.firmName`, and "teams" today are **per-matter** (`attorneyTeamInvitations`, `attorneyAccess.legalStaffUserIds`, `users/{uid}/cases/{caseId}`).

Team-shared exhibits require organization membership for authorization, so Phase 3.1 introduces the **minimum viable org membership layer**:

- `attorneyOrganizations/{organizationId}` — organization document
- `attorneyOrganizations/{organizationId}/members/{userId}` — role, status, team permissions
- `users/{uid}.organizationId` — server-written pointer so Firestore rules can resolve membership in one `get()`

This is additive. Attorneys without an organization keep working exactly as today (private exhibit sets only).

---

## Storage (preferred path adopted)

```
attorneyOrganizations/{organizationId}/matters/{caseId}/exhibitSets/{exhibitSetId}
                                                        .../items/{itemId}
                                                        .../redactions/{redactionId}
                                                        .../versions/{versionId}
                                                        .../activity/{activityId}
```

The requested path is used as-is. Redactions are nested **under the exhibit set** (rather than the Phase 3 per-user collection) so team redaction overlays inherit the same org + matter + permission gate.

Legacy private paths are **preserved and still functional**:

- `users/{uid}/attorneyExhibitSets/{setId}` (+ `items`)
- `users/{uid}/attorneyRedactions/{redactionId}`

---

## Layering (no duplicate evidence)

| Source of truth (unchanged) | Phase 3.1 layer |
|---|---|
| messages / documents / timeline / expenses | exhibit **item references** (`recordType` + `recordId` + `recordPath`) |
| Phase 1 `integrityEvents` | optional `canonicalPayloadHash` binding per item |
| originals of any kind | never moved, copied, or edited |

Version snapshots store **item references and set metadata only** — never message text, receipt images, or file bytes.

---

## Roles and permissions

Roles: `firm_admin`, `partner`, `attorney`, `associate`, `paralegal`, `readonly_reviewer`.

14 granular permissions: `viewTeamExhibitSets`, `createTeamExhibitSets`, `editTeamExhibitSets`, `reorderTeamExhibitItems`, `addTeamRedactions`, `removeTeamRedactions`, `addTeamNotes`, `manageTeamMembers`, `exportTeamExhibits`, `archiveTeamExhibitSets`, `restoreTeamExhibitSets`, `viewTeamExhibitHistory`, `lockTeamExhibitSets`, `unlockTeamExhibitSets`.

Defaults follow the directive (firm_admin all; partner all exhibit permissions; attorney create/edit/reorder/redact/note/export/history; associate + paralegal edit/reorder/redact/note (+export when granted); readonly_reviewer view + history only). Per-member overrides are supported and always enforced **server-side**.

---

## Concurrency, locking, versioning

- **Optimistic concurrency:** every mutating call requires `expectedVersion`; mismatch returns `edit_conflict` with current version, last editor, last edited timestamp, and a changed-fields summary.
- **Locking:** `unlocked | soft_locked | export_locked`. Soft lock warns and permits override with `lockTeamExhibitSets`, recording an override event. Export lock blocks edits; only `unlockTeamExhibitSets` holders can release. Locks are **additional** to optimistic concurrency, never a replacement.
- **Versioning:** immutable snapshots per material change; restore creates a **new** version rather than rewriting history.

---

## Security model

Every callable performs, in order: authentication → App Check verification → organization membership → active matter access → granular permission → feature flag → schema validation → optimistic concurrency → authorized-only reads → original-evidence preservation → audit write → safe error shaping → idempotency for expensive operations.

**App Check note:** the web attorney portal only activates App Check when `FIREBASE_RECAPTCHA_SITE_KEY` is provided, so hard `enforceAppCheck` at the SDK layer would lock out existing counsel. Verification is therefore performed in code and escalated from *monitor* to *enforce* by a server config flag (`teamExhibitsAppCheckEnforced`, default off). Documented as a deliberate, reversible tradeoff.

Firestore rules keep all team writes server-only and require org membership + matter access + permission for reads. Parents, other firms, and unauthorized staff are denied.

---

## Backward compatibility

- Legacy private sets keep working with **no migration**.
- A read adapter surfaces private sets alongside team sets.
- Sharing is **explicit only**: clone-to-team or convert-to-team, each requiring confirmation, each preserving `legacySourceSetId` and audit history.
- No destructive bulk migration; visibility never changes silently.

---

## Out of scope (deferred)

Real-time presence, threaded comments, external co-counsel sharing, opposing-counsel production portals, document-region/pixel redaction rendering, server-side PDF rendering, e-signature approval.

---

## Success criteria

- [x] Org + matter + permission enforced server-side on every team action
- [x] Private sets never auto-exposed
- [x] Optimistic concurrency returns structured `edit_conflict`
- [x] Immutable versions + append-only activity/audit
- [x] All four new flags default OFF
- [x] Selftests + rules tests added; builds and analyzer clean
- [x] Phase 3.1 completion report produced; stop before Phase 4
