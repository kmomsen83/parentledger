# Phase 8 Implementation Plan — Jurisdictional Rules Center & Recorded Parenting Activity Timeline

**Scope:** Attorney website / counsel portal modules only.  
**Goal:** Versioned legal-content library, deterministic applicability + deadlines, and ParentLedger-only parenting activity analytics — with **zero production behavior change** until flags are enabled and callables are registered.  
**Deploy:** Not performed in this pass.

---

## Objectives

1. Versioned legal-content library (statutes, statewide/local rules, standing/admin orders, custody/order/settlement/mediator/coordinator directives, attorney matter rules).
2. Candidate retrieval + applicability engine with conflicts requiring attorney confirmation.
3. Deterministic business-day / calendar deadline calculation storing applied rule IDs + calculation version.
4. Recorded Parenting Activity Timeline (ParentLedger sources only) with evidence levels, confirmation gates for AI-suggested data, data-completeness analytics, and mandatory disclosure.
5. Secure callables (auth / App Check / matter permissions / flags / audits / safe errors).
6. Legal-content admin writes server-only with reviewer status.
7. Flutter service + professional panel (flag-gated).
8. Pure engine selftests + optional Dart model tests.
9. Documentation (plan / schema / completion report).

---

## Owned paths (this phase)

| Path | Role |
|------|------|
| `functions/src/legaltech/jurisdictional/**` | Models, pure engines, services, callables, selftest, index |
| `lib/services/attorney_jurisdictional_service.dart` | Flutter callable wrappers + DTOs |
| `lib/ui/attorney/attorney_jurisdictional_panel.dart` | Counsel panel UI |
| `test/attorney/attorney_jurisdictional_test.dart` | Dart model tests |
| `docs/parentledger_phase_8_*.md` | Plan / schema / completion |

**Explicitly not edited:** shared functions index, feature-flag registries, Firestore rules/indexes, Case OS navigation embeds, `package.json`.

---

## Hard rules honored

- LLM **cannot** independently choose controlling law (`controllingLawSelectedByLlm: false` always).
- Conflicts labeled as **possible inconsistencies**, never violations.
- Parenting reports **exclude** activities outside ParentLedger; mandatory disclosure string required.
- Do **not** determine primary caregiver or status quo.
- Store **references / derived manifests** only — no duplication of messages, expenses, calendars, documents, or custody payloads.
- Legal-content admin writes require `legal_content_admin` or `firm_admin` org role + reviewer status for `approved`.
- Feature flags default OFF (`jurisdictionalRulesCenterEnabled`, `recordedParentingActivityEnabled`).

---

## Delivered slices

1. Pure engines: business days, deadlines, effective dates, conflicts, applicability, data completeness.
2. Firestore services for library candidates, case matter/custody rule refs, applicability records, parenting reports.
3. Secure callables (self-contained exports).
4. Flutter service + panel.
5. Selftests + Dart tests.
6. Schema + completion docs.

---

## Follow-up wiring (deferred — shared files)

1. Re-export callables from `functions/src/index.ts` / `legaltech/index.ts`.
2. Add `npm run test:jurisdictional` script.
3. Optional: embed `AttorneyJurisdictionalPanel` in Case OS when flag on.
4. Optional: Flutter enum for `recordedParentingActivityEnabled` (server flag already exists).
5. Firestore rules/indexes for `legalContent`, `jurisdictionalApplicability`, `parentingActivityReports`, `custodyRules`, `matterRules`.

---

## Status

Implemented in owned paths — see `docs/parentledger_phase_8_completion_report.md`.
