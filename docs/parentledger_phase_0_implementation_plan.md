# Phase 0 Implementation Plan — Attorney Website Foundations

**Scope:** Attorney website only. Parent Flutter UI changes only if required for counsel access contracts.  
**Goal:** Add shared LegalTech foundations with **zero production behavior change** until later phases flip feature flags.

---

## Objectives

1. Freeze attorney organization / permission / audit / AI contracts in code.  
2. Provide reusable server modules for all later counsel phases.  
3. Register LegalTech feature flags (default **OFF**).  
4. Add unit tests for foundations.  
5. Do **not** deploy automatically; do **not** migrate production data.

---

## In scope

| Deliverable | Location | Behavior change? |
|-------------|----------|------------------|
| Architecture audit | `docs/parentledger_master_architecture_audit.md` | Docs only |
| This plan | `docs/parentledger_phase_0_implementation_plan.md` | Docs only |
| Migration plan | `docs/parentledger_data_migration_plan.md` | Docs only |
| Security gap analysis | `docs/parentledger_security_gap_analysis.md` | Docs only |
| SECURITY preamble | `functions/src/legaltech/security_preamble.ts` | None until imported by callables |
| Structured AI interface | `functions/src/legaltech/structured_ai_provider.ts` | Adapter over existing `AiProvider` |
| Prompt version registry | `functions/src/legaltech/prompt_registry.ts` | Registry only |
| JSON schema validation | `functions/src/legaltech/json_schema_validate.ts` | Helper only |
| Org + permission models | `functions/src/legaltech/attorney_org_models.ts` | Types only |
| Audit event helper | `functions/src/legaltech/audit_event.ts` | Prefer for new writers; existing writers untouched |
| Authz helpers | `functions/src/legaltech/attorney_authz.ts` | Wrappers; not wired into all callables yet |
| Feature flag keys | `functions/src/legaltech/feature_flags_legaltech.ts` + client enum (OFF) | Defaults OFF |
| Unit tests | `functions/src/legaltech/*.test.ts` or selftest | Local |

## Out of scope (Phase 0)

- New counsel UI screens or Case Intelligence nav  
- Clio / MyCase / Smokeball  
- Integrity checkpoints / custodian workflow  
- Changing `smartAssistant` / Ryno prompts in production  
- Parent Order-Aware Message Review UI  
- Automatic Firebase deploy  
- Destructive Firestore migrations  

---

## Implementation steps

1. Add `functions/src/legaltech/` modules (pure + helpers).  
2. Export a single barrel `functions/src/legaltech/index.ts` (not required from `index.ts` product exports until Phase 1).  
3. Add LegalTech flags to client `FeatureFlag` enum with **default false** (so attorney website can read them later without enabling).  
4. Add Node unit/selftest for schema validate, preamble version, permission helpers.  
5. Run `npm run build` in functions; Flutter analyze only if client flags touched.  
6. Write Phase 0 completion report; stop.

---

## Success criteria

- [x] Foundations compile under `functions` TypeScript build  
- [x] No existing callable behavior changed (no new imports into live callables unless no-op)  
- [x] All new LegalTech flags default OFF  
- [x] Tests cover schema validation + permission helper  
- [x] Docs complete for audit / plan / migration / security  

---

## Rollback

Delete or leave unused `functions/src/legaltech/` and revert client flag enum additions. No data migration to reverse.

---

## Next phase gate

Phase 1 (Evidence Integrity) may begin only after Phase 0 completion report is accepted and foundations are merged.
