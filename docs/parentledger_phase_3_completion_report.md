# Phase 3 Completion Report — Attorney Evidence Workspace

**Date:** 2026-07-26  
**Scope:** Attorney website / counsel portal only.  
**Flags:** `chronologicalExhibitBuilderEnabled` and `redactionEnabled` remain **OFF** by default.  
**Deploy:** Not performed.

> Phase 2 (parent-facing AI safety) was intentionally deferred to honor "attorney-website-first; do not touch the parent app unless absolutely needed." We implemented the counsel-facing Evidence Workspace (master spec Phase 3) instead. Phase 2 can be revisited if a counsel workflow requires those shared backend contracts.

---

## Verdict

Phase 3 Attorney Evidence Workspace is **complete**. Exhibits are **references**, redactions are **overlays**, and both are per-attorney private work product. No message/expense/calendar/document/custody content is duplicated, and originals are never modified. Production behavior is unchanged while flags stay OFF.

---

## 1. Architecture implemented

- Chronological Exhibit Builder: exhibit sets → items that **reference** existing records with deterministic exhibit labels (A/B/… or 1/2/…) and manual/chronological ordering.
- Source context per item (`sourceContextNote`) and Phase 1 hash binding (`canonicalPayloadHash`).
- Contradictory-evidence review as **counsel-authored** `contradictionPairs` (no AI accusation).
- Non-destructive redaction overlays (`textSpans`, `fullRecord`; `region` reserved) applied only at export.
- Exhibit manifest generation (refs + hashes + redaction counts) with audit event.
- Client Exhibit Builder panel, self-gated on the feature flag.

**Storage decision (why per-attorney private):** exhibits/redactions are attorney work product and must never be visible to parents. Stored under `users/{uid}/…`, matching the existing private precedent (`attorneyBookmarks`, `attorneyEvidenceFolders`, `attorneyMatterNotes`). Rationale + schema in `docs/parentledger_phase_3_schema.md`.

---

## 2. Files added

**Docs**
- `docs/parentledger_phase_3_implementation_plan.md`
- `docs/parentledger_phase_3_schema.md`
- `docs/parentledger_phase_3_completion_report.md` (this file)

**Functions**
- `functions/src/legaltech/exhibits/exhibit_models.ts`
- `functions/src/legaltech/exhibits/exhibit_service.ts`
- `functions/src/legaltech/exhibits/exhibit_callables.ts`
- `functions/src/legaltech/exhibits/exhibit_selftest.ts`
- `functions/src/legaltech/exhibits/index.ts`

**Flutter (attorney)**
- `lib/services/attorney_exhibit_service.dart`
- `lib/ui/attorney/attorney_exhibit_builder_panel.dart`

---

## 3. Files modified

- `functions/src/index.ts` — export 10 exhibit callables
- `functions/package.json` — `test:exhibits`
- `firestore.rules` — private exhibit/redaction collections (server-only writes)
- `firestore.indexes.json` — exhibit/item/redaction composite indexes
- `lib/ui/attorney/case_os_dashboard_tab.dart` — exhibit builder panel (flag-gated)

---

## 4. Firestore collections changed

| Path | Change |
|------|--------|
| `users/{uid}/attorneyExhibitSets/{setId}` | **New** (private) |
| `users/{uid}/attorneyExhibitSets/{setId}/items/{itemId}` | **New** |
| `users/{uid}/attorneyRedactions/{redactionId}` | **New** |
| Messages / expenses / calendars / documents / custody | **Unchanged** (referenced only) |
| Phase 1 `integrityEvents` | **Unchanged** (hash reused for binding) |

---

## 5. Indexes added

- `attorneyExhibitSets`: `caseId ASC, createdAt DESC`
- `items` (collection group): `exhibitSetId ASC, sortIndex ASC`
- `attorneyRedactions`: `caseId ASC, targetId ASC`

---

## 6. Security rules changed

Under `users/{userId}`:

- `attorneyExhibitSets` + nested `items`, and `attorneyRedactions`
  - `read: if isSelf(userId)`
  - `create, update, delete: if false` (callables / Admin SDK only)

Parents never see counsel exhibits or redactions.

---

## 7. Backend functions added

| Callable | Flags required |
|----------|----------------|
| `createExhibitSet` | `chronologicalExhibitBuilderEnabled` |
| `updateExhibitSet` | builder |
| `deleteExhibitSet` | builder |
| `addExhibitItem` | builder |
| `removeExhibitItem` | builder |
| `reorderExhibitItems` | builder |
| `generateExhibitManifest` | builder |
| `upsertExhibitRedaction` | builder + `redactionEnabled` |
| `deleteExhibitRedaction` | builder + redaction |
| `attachRedactionToExhibitItem` | builder + redaction |

All require attorney auth; case-scoped calls also require matter access + `generateExhibits` permission.

---

## 8. Flutter screens and widgets added

- `AttorneyExhibitBuilderPanel` on Case OS Dashboard  
- Renders `SizedBox.shrink()` when `chronologicalExhibitBuilderEnabled` is OFF  
- Create/list/delete exhibit sets; generate manifest

---

## 9. AI prompts and versions added

None (exhibit assembly + redaction are deterministic; no LLM). Contradiction review is counsel-authored, not AI-generated.

---

## 10. JSON schemas added

`exhibit-set-v1`, `exhibit-item-v1`, `redaction-v1` — documented in `docs/parentledger_phase_3_schema.md`.

---

## 11. Deterministic calculations added

- Exhibit label sequencing (letters/numbers, incl. AA/AB overflow)
- Redaction span sanitization
- Manifest assembly (refs + hashes + redaction counts)

---

## 12. Audit events added

- `exhibit_export_generated` (now emitted by `generateExhibitManifest`)

---

## 13. Feature flags

| Flag | Default |
|------|---------|
| `chronologicalExhibitBuilderEnabled` | **OFF** |
| `redactionEnabled` | **OFF** |

No new flags; existing keys used. Legacy `attorneyExhibitBuilder` (default ON) is unrelated UI copy and untouched; the new panel uses the LegalTech flag so it stays hidden.

---

## 14. Tests added

- `functions/src/legaltech/exhibits/exhibit_selftest.ts`
- Script: `npm run test:exhibits`

---

## 15. Test and build results

```
npm run test:exhibits   → ok:true (labels A/B/Z/AA/AB, spans, enums)
npm run test:integrity  → ok:true
npm run test:legaltech  → ok:true
tsc build               → success
dart analyze (new files)→ No issues found
```

---

## 16. Required Firebase setup (before enabling flags)

1. Deploy functions exporting the 10 exhibit callables.  
2. Deploy `firestore.rules` + `firestore.indexes.json`.  
3. Leave `chronologicalExhibitBuilderEnabled` / `redactionEnabled` false until ready.

---

## 17. Required environment variables / secrets

None new. (Signed checkpoints from Phase 1 still use `INTEGRITY_SIGNING_KEY`.)

---

## 18. Data migrations

None. No backfill. Exhibit sets are counsel-created and additive when the flag is ON.

---

## 19. Known limitations

- Redaction: text-span + full-record modes implemented; **region/pixel redaction on images/PDFs is reserved (not rendered yet).**
- Client-side branded PDF rendering for exhibit sets is scaffolded via existing branding/PDF services; a dedicated exhibit PDF renderer applying redactions is a follow-up (manifest + panel shipped this phase).
- Exhibit sets are private to the authoring attorney; **team-shared sets deferred.**
- `courtPackets` / `hearingPrep` client read rules remain absent (pre-existing; out of Phase 3 scope) — noted for a later fix.

---

## 20. Rollback steps

1. Keep / set flags OFF (immediate stop).  
2. Optionally undeploy exhibit callables.  
3. Private exhibit/redaction docs may remain (harmless; parents cannot see them).  
4. Do **not** delete messages/expenses/calendars/documents/custody as part of rollback.

---

## 21. Security and privacy review items

- Exhibits/redactions are server-written only (rules deny client writes).  
- Redactions never mutate source evidence (overlay applied at export).  
- Work product is `isSelf`-restricted; parents cannot read it.  
- Audit trail on manifest generation.  
- Flags default OFF; callables refuse when disabled.  
- Residual: client-side PDF rendering means redaction enforcement is export-time; server-side rendering is a future hardening option.

---

## 22. Recommended next phase

**Phase 4 — Attorney Analytics and Decision Logs** (deterministic metrics, Case Analytics Brief, Joint Decision Log, response matching, deadline calculations). Remains attorney-website-first and builds on the existing `case_events` ledger + Phase 1 integrity.

---

## Gate

Stop here. Do not begin the next phase until this report is accepted.
