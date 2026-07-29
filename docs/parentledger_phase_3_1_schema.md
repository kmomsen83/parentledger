# Phase 3.1 Schema — Team-Shared Attorney Exhibit Workspaces

**familyId ≡ caseId.** Team work product lives under `attorneyOrganizations/{organizationId}/matters/{caseId}/…`.

---

## Why new collections (cannot reuse existing structures alone)

| Collection | Why it cannot reuse an existing structure |
|---|---|
| `attorneyOrganizations/{orgId}` | No firm tenancy exists in production (only free-text `users/{uid}.firmName`). Org identity is required to scope team work product and deny other firms. |
| `attorneyOrganizations/{orgId}/members/{userId}` | Existing membership models are **per-matter** (`attorneyAccess`, `users/{uid}/cases/{caseId}`) and cannot express firm role or firm-wide revocation. |
| `.../matters/{caseId}/exhibitSets/{setId}` | Phase 3 sets live under `users/{uid}` and are structurally private; team sets need org+matter scoping, collaborators, locks, and versions. Reusing the per-user path cannot express shared ownership without exposing one attorney's private tree to others. |
| `.../exhibitSets/{setId}/items/{itemId}` | Items carry team-scoped ordering/labels; they must not be written into immutable source records. |
| `.../exhibitSets/{setId}/redactions/{redactionId}` | Team redaction overlays must inherit the set's org+matter+permission gate. Phase 3's `users/{uid}/attorneyRedactions` remains for private sets. |
| `.../exhibitSets/{setId}/versions/{versionId}` | Immutable snapshots. Cannot live on the mutable set doc, and must never overwrite prior history. |
| `.../exhibitSets/{setId}/activity/{activityId}` | Append-only, per-set collaboration history at finer granularity than global `auditEvents`. |

**Reused, not duplicated:** messages, documents, timeline rows, expenses, custody records, and Phase 1 `integrityEvents` are referenced by id/path and hash only.

---

## 1. `attorneyOrganizations/{organizationId}`

| Field | Type | Notes |
|---|---|---|
| `organizationId` | string | == doc id |
| `displayName` | string | firm name |
| `createdByUserId` | string | provisioning attorney |
| `status` | string | `active \| disabled` |
| `schemaVersion` | number | `1` |
| `createdAt` / `updatedAt` | timestamp | server |

**Backward compatibility:** absent for all existing users; absence ⇒ private-only behavior.  
**Migration:** none. Created on explicit provisioning.  
**Indexes:** none required (doc reads by id).  
**Rules:** read if active member; writes server-only.  
**Rollback:** disable `teamSharedExhibitsEnabled`; org docs inert.

---

## 2. `attorneyOrganizations/{organizationId}/members/{userId}`

| Field | Type | Notes |
|---|---|---|
| `userId` | string | == doc id |
| `organizationId` | string | |
| `role` | string | `firm_admin \| partner \| attorney \| associate \| paralegal \| readonly_reviewer` |
| `status` | string | `active \| invited \| disabled` |
| `teamPermissions` | array\<string\> | explicit overrides; empty ⇒ role defaults |
| `displayName` | string | cached for attribution |
| `schemaVersion` | number | `1` |
| `createdAt` / `updatedAt` | timestamp | |

Revoking access = set `status: disabled` (or delete). Rules and callables both deny immediately.

**Indexes:** none required (doc read by uid).  
**Rules:** read if self or active member of same org; writes server-only.

Also written: `users/{uid}.organizationId` (+ `organizationRole`) so rules resolve membership cheaply.

---

## 3. `…/matters/{caseId}/exhibitSets/{exhibitSetId}`

| Field | Type | Notes |
|---|---|---|
| `exhibitSetId` | string | == doc id |
| `organizationId` / `caseId` | string | scope |
| `title` | string | ≤160 |
| `labelScheme` | string | `letters \| numbers` |
| `visibility` | string | `private \| team` |
| `status` | string | `draft \| locked \| ready_for_export \| exported \| archived` |
| `lockState` | string | `unlocked \| soft_locked \| export_locked` |
| `createdByUserId` / `createdByDisplayName` | string | |
| `ownerUserId` | string | transferable |
| `assignedLeadAttorneyUserId` | string\|null | |
| `collaboratorUserIds` | array\<string\> | for `array-contains` queries |
| `collaboratorRoles` | map | `{ uid: { role, permissions[] } }` |
| `version` | number | increments on material change |
| `itemCount` | number | denormalized |
| `contradictionPairs` | array | counsel-authored |
| `lastEditedByUserId` / `lastEditedAt` | string / timestamp | concurrency + attribution |
| `lockedByUserId` / `lockedAt` | string\|null / timestamp\|null | |
| `archivedByUserId` / `archivedAt` | string\|null / timestamp\|null | |
| `legacySourceSetId` | string\|null | preserved on clone/convert |
| `legacySourceOwnerUserId` | string\|null | |
| `schemaVersion` | string | `team-exhibit-set-v1` |
| `createdAt` / `updatedAt` | timestamp | |

**Concurrency token:** `version` (+ `lastEditedAt` echoed to clients).  
**Rules:** read if active org member **and** attorney linked to `caseId` **and** holds `viewTeamExhibitSets` **and** (`visibility == 'team'` or owner/collaborator). Writes server-only.  
**Rollback:** flag off; docs remain, unreadable by parents regardless.

---

## 4. `…/exhibitSets/{setId}/items/{itemId}`

Same shape as Phase 3 `exhibit-item-v1` plus `organizationId`, `addedByUserId`, and `schemaVersion: team-exhibit-item-v1`. Fields: `recordType`, `recordId`, `recordPath`, `exhibitLabel`, `sortIndex`, `sourceContextNote`, `redactionIds[]`, `canonicalPayloadHash`.

**References only** — no source content stored.

---

## 5. `…/exhibitSets/{setId}/redactions/{redactionId}`

Same shape as Phase 3 `redaction-v1` plus `organizationId`, `createdByUserId`, `schemaVersion: team-redaction-v1`. Modes `textSpans | fullRecord | region`. Applied at render/export only; originals untouched.

---

## 6. `…/exhibitSets/{setId}/versions/{versionId}`

| Field | Type | Notes |
|---|---|---|
| `versionId` | string | == doc id |
| `version` | number | snapshot number |
| `organizationId` / `caseId` / `exhibitSetId` | string | |
| `snapshot` | map | set metadata + `items[]` references (no source content) |
| `changedFields` | array\<string\> | |
| `reason` | string | e.g. `material_change`, `restore` |
| `restoredFromVersion` | number\|null | set when created by a restore |
| `createdByUserId` / `createdAt` | string / timestamp | |
| `snapshotHash` | string | `sha256:…` canonical hash (Phase 1 canonicalization) |
| `schemaVersion` | string | `team-exhibit-version-v1` |

Immutable and append-only. Restoring writes a **new** version.

**Indexes:** `exhibitSetId ASC, version DESC`.

---

## 7. `…/exhibitSets/{setId}/activity/{activityId}`

| Field | Type |
|---|---|
| `activityId`, `organizationId`, `caseId`, `exhibitSetId` | string |
| `eventType` | string (see audit list) |
| `actorUserId`, `actorRole` | string |
| `previousVersion`, `newVersion` | number\|null |
| `changedFields` | array\<string\> |
| `sourceRecordIds` | array\<string\> |
| `exportId` | string\|null |
| `eventHash` | string (`sha256:…`) |
| `timestamp` | timestamp |

Append-only, backend-written.

**Indexes:** `exhibitSetId ASC, timestamp DESC`.

---

## 8. Idempotency records

`attorneyOrganizations/{orgId}/matters/{caseId}/exhibitSets/{setId}/idempotency/{idempotencyKey}` — stores the cached result of expensive operations (manifest, export, version create, clone, convert). Backend-written; read-denied to clients.

---

## Indexes chosen

All five new indexes use **`COLLECTION_GROUP`** scope, because the per-matter and
per-set queries the current UI issues (`orderBy('updatedAt')` inside one matter,
`orderBy('sortIndex')`/`orderBy('version')`/`orderBy('timestamp')` inside one set)
are already served by automatic single-field indexes — the path itself supplies
the organization, matter, and set scoping. The composite indexes provision the
cross-matter and firm-wide query shapes.

| Collection group | Fields | Scope | Why |
|---|---|---|---|
| `exhibitSets` | `organizationId ASC, caseId ASC, updatedAt DESC` | group | firm-wide matter workspace listing |
| `exhibitSets` | `organizationId ASC, caseId ASC, status ASC, updatedAt DESC` | group | status filtering (e.g. exclude archived) |
| `exhibitSets` | `collaboratorUserIds ARRAY_CONTAINS, updatedAt DESC` | group | "shared with me" across matters |
| `versions` | `exhibitSetId ASC, version DESC` | group | version history across sets |
| `activity` | `exhibitSetId ASC, timestamp DESC` | group | activity feed across sets |
| `items` | `exhibitSetId ASC, sortIndex ASC` | collection | reused from Phase 3, unchanged |

---

## Audit events added

`team_exhibit_set_created`, `private_exhibit_shared`, `private_exhibit_cloned_to_team`, `private_exhibit_converted_to_team`, `team_exhibit_collaborator_added`, `team_exhibit_collaborator_removed`, `team_exhibit_permission_changed`, `team_exhibit_owner_transferred`, `team_exhibit_lead_assigned`, `team_exhibit_item_added`, `team_exhibit_item_removed`, `team_exhibit_items_reordered`, `team_exhibit_redaction_added`, `team_exhibit_redaction_removed`, `team_exhibit_note_added`, `team_exhibit_locked`, `team_exhibit_unlocked`, `team_exhibit_lock_overridden`, `team_exhibit_version_created`, `team_exhibit_version_restored`, `team_exhibit_archived`, `team_exhibit_restored`, `team_exhibit_export_generated`, `team_exhibit_access_denied`, `team_exhibit_edit_conflict`.

Each carries `organizationId`, `caseId`, `exhibitSetId`, `actorUserId`, `actorRole`, timestamp, `previousVersion`, `newVersion`, `changedFields`, `sourceRecordIds`, `exportId`, and an `eventHash` computed with Phase 1 canonicalization.

---

## Backward compatibility, migration, rollback

- **Legacy private sets:** untouched and fully functional; `users/{uid}/attorneyExhibitSets` and `users/{uid}/attorneyRedactions` rules unchanged.
- **Read adapter:** the client lists private and team sets side by side (team list empty when flags off).
- **Migration options:** (1) do nothing, (2) clone private → team (original retained), (3) convert private → team (original marked converted, `legacySourceSetId` preserved). Both require explicit confirmation.
- **No destructive bulk migration.**
- **Rollback:** set the four flags OFF ⇒ all team callables refuse and UI hides. Team docs remain, readable only by authorized firm members. No source evidence is ever affected.
