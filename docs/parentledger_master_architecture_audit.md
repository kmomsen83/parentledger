# ParentLedger Master Architecture Audit

**Scope:** Attorney website / counsel portal (`/attorney` on Flutter Web + supporting Cloud Functions)  
**Project:** `parentledger-prod`  
**App version:** `1.0.1+26`  
**Date:** 2026-07-25  
**Directive:** Parent mobile app is out of scope unless required for counsel access (auth, case membership, consent).

---

## 1. Executive summary

The attorney website is a **Flutter Web** experience hosted at `https://parentledger.org/attorney`, routed by `AppRouter` into `WebAttorneyPortal`. Matter data lives in the same Firestore case graph as parents. AI runs only through Cloud Functions (`MgeAiOrchestrator` → `GeminiProvider`). There is **no firm/org tenancy** yet—access is matter-centric via `users/{attorneyUid}/cases/{caseId}`, `caseMembers`, and `attorneyAccess`.

ParentLedger is positioned to become attorney-preferred LegalTech, but Phase 0 must freeze foundations (org model, permissions, AI security, audit, flags) **without** changing production counsel UX.

---

## 2. Attorney website surface map

| Surface | Path | Role |
|---------|------|------|
| Portal shell | `lib/ui/web/web_attorney_portal.dart` | Sidebar: Dashboard, Cases, Ask Ryno, Activity, Evidence Search, Client Invitations, Notifications, Profile, Help |
| Firm dashboard | `lib/ui/attorney/attorney_firm_dashboard_screen.dart` | Matter cards / queues |
| Matter workspace | `lib/ui/attorney/client_case_screen.dart` | Tabs: Dashboard, Timeline, Messages, Documents, Insights, Matter |
| Case OS | `lib/ui/attorney/case_os_dashboard_tab.dart` | KPIs, Ryno entry, notes/bookmarks |
| Team | `lib/ui/attorney/attorney_team_screen.dart` | Co-counsel / staff invites |
| Client invites | `lib/ui/attorney/attorney_client_invitations_screen.dart` | METHOD A parent consent invites |
| Ryno counsel | `lib/ui/attorney/attorney_ryno_chat_screen.dart` | Case-scoped AI |
| Evidence / exports | `attorney_evidence_*`, `attorney_export_*`, court packet sheets | Read-only counsel tools |
| Onboarding | `lib/ui/onboarding/attorney_onboarding_screen.dart` | Counsel profile wizard |
| Access gate | `lib/ui/web/web_attorney_only_gate.dart` | Blocks non-attorneys on `/attorney` |

Hosting: `firebase.json` rewrites `/attorney/**` → Flutter `index.html`.

---

## 3. Architecture (counsel-relevant)

### Flutter
- **State:** Provider (`CaseContext`, `CaseSwitcherService`, `FeatureFlagsService`)
- **Routing:** Custom `AppRouter` (not deep URL routes; `go_router` unused)
- **Pattern:** Services + direct Firestore; thin repository layer
- **PDF:** Client-side `package:pdf` (attorney branding services)

### Firebase / backend
- Auth: email/password (counsel) + phone (parents; needed for METHOD A linkage)
- Membership: overlapping `caseMembers`, `cases/.../members`, `users/.../cases`, `attorneyAccess`
- AI: Flutter → HTTPS callables → `MgeAiOrchestrator` → `AiProvider` / `GeminiProvider`
- Audit: `auditEvents` used by attorney invite/verification CFs; not yet universal
- Feature flags: `appConfig/featureFlags` (client defaults ≠ server defaults when missing)

### Reusable for LegalTech expansion
1. `WebAttorneyPortal` shell + matter workspace tabs  
2. `assertCaseMember` / attorney case-link pattern  
3. `attorneyAccess` + team/client invitation CFs  
4. `MgeAiOrchestrator` + `AiProvider`  
5. `auditEvents` writers (invites/verification)  
6. Attorney private collections (notes, bookmarks, evidence folders)  
7. Counsel soft policy (`CounselAccessPolicy`)  
8. Feature-flag pattern (`FeatureFlag` + Firestore)

---

## 4. Gaps vs master specification (attorney website)

| Spec area | Current state | Gap |
|-----------|---------------|-----|
| Attorney organizations | `firmName` on user only | No `attorneyOrganizations`, seats, admin RBAC |
| Granular permissions | Coarse booleans on grants | Not enforced end-to-end on every counsel action |
| Information classification | Partial (AI disclosures) | Not structural across all counsel screens/exports |
| Shared SECURITY preamble | Inline HARD RULES per callable | No versioned shared module |
| Structured AI schema validation | Gemini schema on some paths; ad-hoc elsewhere | No shared Ajv-style layer / `StructuredAiProvider` |
| Evidence integrity center | Case event ledger hashes | No counsel integrity UI / checkpoints / custodian workflow |
| Exhibit builder / analytics / deposition | Flags + partial UI | Incomplete vs Case Intelligence Center |
| Legal integrations (Clio etc.) | None | New connector framework required |
| Critical safety alerts | Not productized for counsel queue | New pipeline |
| Jurisdictional rules center | Not present | New legal-content library |

---

## 5. Security risks (attorney website)

1. Self-serve attorney registration without hard verification gate before matter access  
2. Web App Check often optional without reCAPTCHA site key  
3. AI callables generally lack `enforceAppCheck: true` in code  
4. `gemini_ai` insights callables may skip case-membership on caller-supplied text  
5. Optional client `USE_RYNO` HTTP path (must stay off for counsel production)  
6. Client-only export cooldown (bypassable)  
7. Private counsel notes plaintext in Firestore  
8. Overlapping membership models → grant/revoke drift risk  
9. RevenueCat webhook bearer fallback (billing; parent path but shared project)  
10. Attorney invite copy may overstate email delivery (in-app notify only if parent exists)

---

## 6. Technical debt (counsel portal)

- No deep links for `/attorney/cases/{id}`  
- Firestore-in-UI for many counsel screens  
- Dual membership schemas  
- PDF generation duplicated across services  
- Thin automated tests for attorneyAccess / team invites / portal widgets  
- `docs/ATTORNEY_PORTAL_AUDIT.md` partially stale vs team/invite CFs  

---

## 7. Recommended implementation order

Aligned with master spec phases, **attorney-website first**:

0. **Phase 0 (this work)** — foundations (org/permission models, audit helper, AI interface, preamble, schema validation, legaltech flags, authz helpers) — no UX change  
1. **Phase 1 (complete)** — Evidence integrity foundation (counsel-visible verification, hashes+pointers overlay, signed checkpoints, manifests) — flags OFF by default  
2. Parent AI modules only if counsel workflows depend on shared backend contracts (**deferred**)  
3. **Phase 3 (complete)** — Attorney Evidence Workspace (exhibit builder, references + redaction overlays, manifests) — flags OFF by default  
3.1. **Phase 3.1 (complete)** — Team-shared exhibit workspaces (attorney organization tenancy + membership, 14 granular permissions, optimistic concurrency, locking, immutable versions, activity log, legacy private-set clone/convert) — flags OFF by default  
3.1.1. **Phase 3.1.1 (complete)** — Firm administration hardening (org profile, stats, firm activity audit UI, directory metadata) — flags OFF by default  
4. **Phase 4 (complete foundation)** — Attorney Analytics + Decision Logs (deterministic metrics, readiness, decision logs, strategy notes; AI stubs) — flags OFF by default  
5. **Phase 5 (complete foundation)** — Financial Review Ledger + interest scenarios (counsel snapshots/exports; no mutation of parent expenses) — flags OFF by default  
6. **Phase 6 (complete foundation)** — Deposition preparation (private projects, analyses, question sets, worksheet versions) — flags OFF by default  
7. **Phase 7 (complete foundation)** — Legal practice management integrations (Clio / MyCase / Smokeball hub; OAuth secrets server-only) — flags OFF by default  
8. **Phase 8 (complete foundation)** — Jurisdictional rules center + recorded parenting activity timeline — flags OFF by default  
9. **Phase 9 (complete foundation)** — Custodian certification workflow (unsigned drafts; no auto-sign; no admissibility claims) — flags OFF by default  
10. **Phase 10 (complete foundation)** — Critical safety alerts queue (content-free counsel review; external notices gated separately) — flags OFF by default  

---

## 8. Parent app — absolute necessity only

| Parent capability | Needed for attorney website? |
|-------------------|------------------------------|
| Case membership / consent to counsel | **Yes** — METHOD A accept grants access |
| Messaging / calendar / expenses / documents data | **Yes** — read source for counsel |
| Parent UI redesign / new parent AI screens | **No** for Phase 0–3 counsel portals |
| RevenueCat parent paywall | **No** for counsel (complimentary counsel entitlements) |
| Stripe peer payments UI | **No** for counsel portal (attorneys cannot process payments) |

---

## 9. Phase 0 deliverables checklist

- [x] This audit  
- [x] `docs/parentledger_phase_0_implementation_plan.md`  
- [x] `docs/parentledger_data_migration_plan.md`  
- [x] `docs/parentledger_security_gap_analysis.md`  
- [x] Non-breaking `functions/src/legaltech/*` foundations + tests  
