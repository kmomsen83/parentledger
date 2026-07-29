# Phase 3 Schema — Attorney Evidence Workspace

**familyId ≡ caseId.** Exhibit work product is per-attorney private under `users/{uid}/…`.

---

## Why new collections (cannot reuse existing structures alone)

| Proposed collection | Why not reuse bookmarks / documents / messages |
|---------------------|------------------------------------------------|
| `users/{uid}/attorneyExhibitSets/{setId}` | Bookmarks/folders have no exhibit numbering, ordering, status lifecycle, contradiction annotations, or export binding. A set is a distinct structured artifact. |
| `.../attorneyExhibitSets/{setId}/items/{itemId}` | Items need `exhibitLabel`, `sortIndex`, `sourceContextNote`, `redactionIds`, and a canonical hash binding — none exist on bookmarks and none belong on the immutable source records. |
| `users/{uid}/attorneyRedactions/{redactionId}` | Redactions are non-destructive overlays. Source docs (messages/documents) are immutable and must not carry redaction spans. Applied only at render/export. |

**What we reuse instead of duplicating:** the actual message text, document bytes, timeline rows, and expense records stay in their existing collections and are read at render time. Phase 1 `canonicalPayloadHash` is reused to bind an exhibit item to sealed evidence.

---

## 1. `users/{uid}/attorneyExhibitSets/{setId}`

| Field | Type | Notes |
|-------|------|-------|
| `exhibitSetId` | string | == doc id |
| `caseId` | string | matter |
| `ownerUserId` | string | authoring attorney (== uid) |
| `title` | string | ≤160 chars |
| `status` | string | `draft \| final \| exported` |
| `labelScheme` | string | `letters` (Exhibit A, B…) or `numbers` (1, 2…) |
| `itemCount` | number | denormalized |
| `contradictionPairs` | array | `{ aItemId, bItemId, note }` (counsel-authored) |
| `schemaVersion` | string | `exhibit-set-v1` |
| `createdAt` / `updatedAt` | timestamp | server |

### Backward compatibility
Additive; no change to existing collections. Absence of exhibit sets is the normal state.

### Migration
None. Created only when `chronologicalExhibitBuilderEnabled` is ON.

### Indexes
`caseId ASC, createdAt DESC` (collection group `attorneyExhibitSets`).

### Security rules
`read: if isSelf(uid)`; `create/update/delete: if false` (callables only).

### Rollback
Disable flag; leave docs (harmless, private). Optional delete.

---

## 2. `users/{uid}/attorneyExhibitSets/{setId}/items/{itemId}`

| Field | Type | Notes |
|-------|------|-------|
| `itemId` | string | == doc id |
| `exhibitSetId` | string | parent |
| `caseId` | string | |
| `recordType` | string | `message \| document \| timeline \| expense` |
| `recordId` | string | pointer into existing collection |
| `recordPath` | string | fully-qualified source path |
| `exhibitLabel` | string | assigned (e.g. `Exhibit A`) |
| `sortIndex` | number | ordering (chronological or manual) |
| `sourceContextNote` | string | counsel note (≤2000) |
| `redactionIds` | array\<string\> | overlays to apply on export |
| `canonicalPayloadHash` | string\|null | Phase 1 binding (optional) |
| `schemaVersion` | string | `exhibit-item-v1` |
| `createdAt` | timestamp | |

### Backward compatibility / migration / rules / rollback
Same pattern: additive, callable-written, `isSelf` read, flag-gated, safe to leave.

### Indexes
`exhibitSetId ASC, sortIndex ASC` (collection group `items` scoped under exhibit sets — uses collection-group index).

---

## 3. `users/{uid}/attorneyRedactions/{redactionId}`

| Field | Type | Notes |
|-------|------|-------|
| `redactionId` | string | == doc id |
| `caseId` | string | |
| `ownerUserId` | string | == uid |
| `targetType` | string | `message \| document \| timeline \| expense` |
| `targetId` | string | source record id |
| `recordPath` | string | source path |
| `mode` | string | `textSpans \| fullRecord \| region` |
| `spans` | array | `{ start, end }` char offsets (text) |
| `regions` | array | `{ page, x, y, w, h }` (documents; **deferred render**) |
| `reason` | string | e.g. `privilege \| minor_pii \| third_party \| financial_account` |
| `schemaVersion` | string | `redaction-v1` |
| `createdAt` | timestamp | |

**Non-destructive:** applied only when rendering exhibits/exports. Source records are never edited.

### Backward compatibility / migration / rules / rollback
Additive; callable-written; `isSelf` read; gated by `redactionEnabled`. Rollback: disable flag; overlays inert.

### Indexes
`caseId ASC, targetId ASC` (collection group `attorneyRedactions`).

---

## Exhibit manifest (reuses Phase 1 style, no new collection required for MVP)

`generateExhibitManifest` returns (and audits) a manifest of `{ exhibitLabel, recordType, recordId, recordPath, canonicalPayloadHash, redactionCount }` plus disclaimers. It does **not** persist a duplicate of source content. Persisted manifests can reuse the Phase 1 `evidenceManifests` shape in a later phase if durable storage is required.
