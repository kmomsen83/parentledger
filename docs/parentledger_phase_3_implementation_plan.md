# Phase 3 Implementation Plan — Attorney Evidence Workspace

**Scope:** Attorney website / counsel portal only.  
**Flags:** `chronologicalExhibitBuilderEnabled`, `redactionEnabled` remain **OFF** by default.  
**Hard rule:** Do **not** duplicate storage for messages, expenses, calendars, documents, or custody data. Exhibits are **references**; redactions are **overlays**. Originals are never modified.

> Note: Phase 2 (parent-facing AI safety) is intentionally deferred. Per project direction (attorney-website-first; parent app untouched unless strictly required), we proceed to the counsel-facing Evidence Workspace. Phase 2 can be revisited if a counsel workflow requires those shared backend contracts.

---

## Objectives

1. Chronological Exhibit Builder that assembles existing records into ordered, labeled exhibit sets.
2. Source context for each exhibit item (pointer + surrounding metadata), never a copy.
3. Contradictory-evidence review as **counsel-authored** annotations (no AI accusation).
4. Professional, branded court-ready PDFs (client-side render via existing `pdf` + branding service).
5. Redaction system as **non-destructive overlays** applied only at export/render time.
6. Bind exhibits to Phase 1 sealed hashes for authentication continuity.

---

## Layering (no duplicate evidence)

| Source of truth (unchanged) | Phase 3 layer |
|-----------------------------|---------------|
| `cases/.../conversations/.../messages` | Exhibit item reference + optional canonical hash |
| `cases/.../documents` | Exhibit item reference (+ storagePath pointer) |
| `case_events` timeline | Exhibit item reference |
| `cases/.../expenses` | Exhibit item reference |
| Phase 1 `integrityEvents` | Optional `canonicalPayloadHash` binding per item |

Exhibit sets, items, and redactions store **references, labels, ordering, and overlay specs** — never message text, receipt images, calendar rules, or file bytes.

---

## Storage decision (why per-attorney private)

Exhibit sets and redactions are **attorney work product**. They must never be visible to parents. This matches the existing private precedent (`attorneyBookmarks`, `attorneyEvidenceFolders`, `attorneyMatterNotes` under `users/{uid}`), whose rules already state "parents never see these."

- `users/{uid}/attorneyExhibitSets/{setId}`
- `users/{uid}/attorneyExhibitSets/{setId}/items/{itemId}`
- `users/{uid}/attorneyRedactions/{redactionId}`

**Why not reuse `attorneyBookmarks`?** Bookmarks are single-label citations with no ordering, exhibit numbering, redaction linkage, or contradiction annotations. Exhibit sets are a distinct structured work product. Bookmarks may still *seed* exhibit items (import).

**Why server-written (callables) instead of client writes like bookmarks?** Exhibit generation must be flag-gated, audited (`exhibit_export_generated`), and label-sequenced deterministically. Reads stay client-side via `isSelf`.

Team sharing (co-counsel visibility) is deferred; Phase 3 keeps exhibits private to the authoring attorney, consistent with today's work-product model.

---

## In scope

- Exhibit set / item / redaction models + validation
- Callables: create/update/delete set, add/remove/reorder item, upsert/delete redaction, generate exhibit manifest
- Client Exhibit Builder panel (flag-gated) + client-side branded PDF with redactions applied
- Reuse Phase 1 canonicalization for per-item hashes
- Rules, indexes, tests, docs, completion report

## Out of scope (later phases)

- Team-shared exhibit sets
- Server-side PDF rendering
- Image/PDF pixel redaction pipeline (Phase 3 does text-span + document-level redaction; pixel/region redaction is documented as a limitation)
- Custodian certification (Phase 9)
- Deploy / enabling flags

---

## Success criteria

- [x] No new copies of source evidence; only references + overlays
- [x] Redactions never mutate originals
- [x] Flags default OFF; callables refuse when off
- [x] Selftests pass; functions `tsc` builds; Dart analyze clean
- [x] Phase 3 completion report produced; stop before next phase
