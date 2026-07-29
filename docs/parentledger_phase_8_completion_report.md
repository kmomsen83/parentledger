# Phase 8 Completion Report — Jurisdictional Rules Center & Recorded Parenting Activity Timeline

**Date:** 2026-07-26  
**Scope:** Owned paths only (no shared index / flags / rules / indexes / navigation / package edits).  
**Flags:** `jurisdictionalRulesCenterEnabled`, `recordedParentingActivityEnabled` remain **OFF** by default (already registered server-side in Phase 0).  
**Deploy:** Not performed.

---

## Verdict

Phase 8 **core module is complete** in owned paths: versioned legal-content models, deterministic applicability / deadline / data-completeness engines, secure callables, Flutter service + professional panel, selftests, and docs. Shared registration (functions index, Firestore rules/indexes, Case OS embed, npm script) is **deferred by design** so this phase does not touch shared files.

---

## 1. Architecture implemented

### Backend (`functions/src/legaltech/jurisdictional/`)

| File | Role |
|------|------|
| `jurisdictional_models.ts` | Authority types, review status, evidence levels, DTOs, validators |
| `jurisdictional_engine.ts` | Pure business-day, deadline, effective-date, conflict, applicability, completeness engines |
| `jurisdictional_service.ts` | Firestore: library candidates, case rule refs, applicability records, parenting reports |
| `jurisdictional_callables.ts` | Auth → App Check → flags → matter/org permission → audit → safe errors |
| `jurisdictional_selftest.ts` | Pure engine selftest |
| `index.ts` | Module exports |

### Flutter

| File | Role |
|------|------|
| `lib/services/attorney_jurisdictional_service.dart` | Callable wrappers + parse models |
| `lib/ui/attorney/attorney_jurisdictional_panel.dart` | Flag-gated counsel panel |
| `test/attorney/attorney_jurisdictional_test.dart` | DTO parse tests |

### Hard rules enforced in code

- `controllingLawSelectedByLlm` always `false`; conflicts require attorney confirmation.
- Conflict labels use **possible inconsistency**, not violation.
- Parenting reports: ParentLedger timeline refs only; mandatory disclosure; `primaryCaregiverDetermined` / `statusQuoDetermined` always `false`.
- `AI_suggested` requires confirmation before counting as confirmed evidence.
- Legal-content admin upsert requires org role `legal_content_admin` or `firm_admin` + reviewer on `approved`.
- Derived stores keep **refs / manifests**, not source payloads.

---

## 2. Files added

- `functions/src/legaltech/jurisdictional/jurisdictional_models.ts`
- `functions/src/legaltech/jurisdictional/jurisdictional_engine.ts`
- `functions/src/legaltech/jurisdictional/jurisdictional_service.ts`
- `functions/src/legaltech/jurisdictional/jurisdictional_callables.ts`
- `functions/src/legaltech/jurisdictional/jurisdictional_selftest.ts`
- `functions/src/legaltech/jurisdictional/index.ts`
- `lib/services/attorney_jurisdictional_service.dart`
- `lib/ui/attorney/attorney_jurisdictional_panel.dart`
- `test/attorney/attorney_jurisdictional_test.dart`
- `docs/parentledger_phase_8_implementation_plan.md`
- `docs/parentledger_phase_8_schema.md`
- `docs/parentledger_phase_8_completion_report.md`

## 3. Files modified

None outside owned paths (shared modules intentionally untouched).

---

## 4. Firestore collections changed (additive, server-written)

| Collection | Notes |
|------------|-------|
| `legalContent/{legalRuleId}` (+ `versions`) | Library |
| `cases/{caseId}/jurisdictionalApplicability/{recordId}` | Applied rule IDs + calc version |
| `cases/{caseId}/parentingActivityReports/{reportId}` | Report manifests + activity refs |
| `cases/{caseId}/custodyRules`, `matterRules` | Read by service (may already exist empty) |

## 5. Indexes added

None (shared `firestore.indexes.json` not edited). Recommendations in schema doc.

## 6. Security rules changed

None (shared `firestore.rules` not edited). Callables are the write path; client writes to new collections remain blocked until rules are authored.

## 7. Backend functions added (exports; not wired to root index)

- `listLegalContentCandidatesCallable`
- `upsertLegalContentRuleCallable`
- `getMatterJurisdictionalContext`
- `evaluateJurisdictionalApplicability`
- `confirmJurisdictionalRuleSelection`
- `computeJurisdictionalDeadline`
- `getRecordedParentingActivityTimeline`
- `confirmParentingActivityEvidenceCallable`

## 8. Flutter screens / widgets added

- `AttorneyJurisdictionalPanel` (self-hides unless `jurisdictionalRulesCenterEnabled`)

## 9. AI prompts / versions added

None. LLM is explicitly barred from selecting controlling law; no Phase 8 prompt registry entries.

## 10. JSON schemas / calculation versions

- `legal-content-v1`
- `jurisdictional-applicability-v1`
- `deadline-calc-v1`
- `recorded-parenting-activity-v1`
- `parenting-data-completeness-v1`

## 11. Deterministic calculations added

- `isBusinessDay` / `addBusinessDays`
- `computeDeadline` (calendar + business)
- `isRuleEffectiveOn` / `filterEffectiveRules`
- `detectRuleConflicts` / `resolveApplicability`
- `computeParentingDataCompleteness`

## 12. Audit events added (string event types)

- `legal_content_candidates_listed`
- `legal_content_rule_upserted`
- `jurisdictional_context_viewed`
- `jurisdictional_applicability_evaluated`
- `jurisdictional_rule_selection_confirmed`
- `jurisdictional_deadline_computed`
- `recorded_parenting_activity_report_generated`
- `parenting_activity_evidence_confirmed`

## 13. Feature flags

Existing (not modified in this pass):

- `jurisdictionalRulesCenterEnabled` (Flutter + server)
- `recordedParentingActivityEnabled` (server; parenting callables)

## 14. Tests added

- `jurisdictional_selftest.ts`
- `test/attorney/attorney_jurisdictional_test.dart`

## 15. Test and build results

| Check | Result |
|-------|--------|
| `npm run build` (functions) | Pass |
| `node lib/legaltech/jurisdictional/jurisdictional_selftest.js` | Pass (`ok: true`, conflictCount 1, completenessScore 20) |
| `dart analyze` (service + panel) | No issues found |
| `flutter test test/attorney/attorney_jurisdictional_test.dart` | 3/3 passed |

## 16. Required Firebase setup (when enabling)

1. Wire callables into root functions export and deploy.
2. Author rules/indexes for new collections.
3. Enable flags only in non-prod pilot.
4. Seed approved `legalContent` entries via admin callable (reviewer required).

## 17. Required environment variables

None new beyond existing App Check / Functions config.

## 18. Data migrations

None. Additive collections only; no rewrite of parent evidence.

## 19. Known limitations

- Callables not registered in shared `functions/src/index.ts` yet → not invokable in production until wiring + deploy.
- Panel not embedded in Case OS navigation (shared UI not edited).
- `recordedParentingActivityEnabled` not in Flutter `FeatureFlag` enum; client gates parenting UI under jurisdictional flag; server still enforces parenting flag.
- Parenting activity source is parenting-related `timeline` rows only (refs); no estimation of unrecorded real-world time.
- Full-project `npm run test:jurisdictional` script not added (package.json owned shared).

## 20. Rollback steps

1. Keep flags OFF.
2. Do not register/deploy callables.
3. Remove owned module files if a full revert is required (no shared file changes to unwind).

## 21. Security and privacy review items

- Admin legal-content writes gated by org role + App Check + flag.
- Matter callables require attorney matter access + granular permission (`viewCustodyDocuments` / `viewCalendar` / `addAttorneyConclusions`).
- Safe client-facing errors; audits written on success paths.
- No source evidence duplication into library/report stores.

## 22. Recommended next phase

**Phase 9 — Custodian Certification Workflow**, after wiring Phase 8 callables/rules in a non-prod project and pilot-enabling flags.

---

## Docs

- `docs/parentledger_phase_8_implementation_plan.md`
- `docs/parentledger_phase_8_schema.md`
- `docs/parentledger_phase_8_completion_report.md` (this file)
