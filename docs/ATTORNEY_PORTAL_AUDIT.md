# Attorney Portal Audit

**Date:** 2026-07-18  
**Scope:** Production ParentLedger repo (`parentledger-prod`)  
**Architecture decision:** Extend Flutter Web `WebAttorneyPortal` — do **not** create a new Next.js attorney app.

---

## 1. Platform baseline

| Item | Finding |
|------|---------|
| Dart SDK | `>=3.3.0 <4.0.0` (`pubspec.yaml`) |
| App version | `1.0.1+26` |
| Flutter (local) | 3.41.x stable / Dart 3.11.x |
| FVM | Not used |
| State management | Provider (`CaseContext`, `CaseSwitcherService`, …) |
| Routing | Custom `AppRouter` (not URL-driven). `go_router` in pubspec but unused |
| Flutter Web | Established (`web/`, hosting build script, CanvasKit) |
| Hosting | Firebase Hosting → `dist/`; `/attorney` + `/attorney/**` → Flutter `index.html` |
| Separate web apps | `/studio` = Ad Studio (Next.js) — leave alone |

---

## 2. What already exists (reuse)

### Authentication & roles
- Firebase Auth: email/password + phone (web + mobile)
- `registerAttorneyAccount` / `completeAttorneyOnboarding` (Admin SDK user doc)
- Roles today: **`parent` | `attorney` only** (no `legalStaff` yet)
- Counsel entitlements: `accessLevel: attorney`, `subscriptionTier: attorney_pro`, `entitlementFlags`

### Attorney access
- Link: `users/{attorneyUid}/cases/{caseId}` (Admin SDK writes; client read-only)
- Membership: `caseMembers/{caseId_uid}` with `write: false`
- Rules: `isAttorneyLinkedToCase` → `ledgerCaseRead` for case data
- Mutate gate: attorneys generally **cannot** mutate case data (`canMutateCaseData` excludes attorney)

### Portal UI (Flutter Web)
- `WebAttorneyPortal` — sidebar + matters split view
- `ClientCaseScreen` — Dashboard / Timeline / Messages / Documents / Insights / Matter
- Case OS dashboard — KPIs, Ryno brief/search/court packet, private notes, bookmarks
- Exports — `LegalExportService`, attorney PDF bundle/report, branding
- URL: `https://parentledger.org/attorney`

### AI / Ryno
- Callables: `rynoSearchCaseMessages`, `rynoGetCaseBrief`, `rynoPrepareCourtPacket`
- Flutter: `AttorneyRynoService` + evidence/court sheets
- Guidance: cite records; not legal advice

### Invites (asymmetric today)
- **Parent → attorney:** `InviteService.createAttorneyInvite` / `createCaseInvite` — works
- **Attorney → client (portal “Link a client”):** uses co-parent invite code screen — **broken for attorneys** (CF rejects attorney role)

### Finance
- Attorney **read** expenses/payments via ledger read
- Finance mutate CFs deny attorneys (`assertParent`)
- UI still exposes some mutate affordances (must keep server as source of truth)

### Notes / bookmarks
- `users/{uid}/attorneyMatterNotes` and `attorneyBookmarks` (self-only rules)
- Plaintext Firestore (not client-encrypted)

---

## 3. Missing vs full Attorney Portal vision

| Capability | Status |
|------------|--------|
| Firm-wide Case Dashboard (summary cards) | Partial — matters list only |
| New Activity feed (cross-case) | Missing |
| Granular `AttorneyAccess` permissions model | Missing (fixed read permissions) |
| Attorney invites client (METHOD A) | Missing / broken UX |
| Client invites attorney (METHOD B) | Exists (parent sheet) |
| Attorney verification workflow | Missing (self-reported bar only) |
| `legalStaff` + firm team | Missing |
| Encrypted private notes | Missing |
| Full exhibit builder | Partial (bookmarks + PDF sections) |
| Parenting-order document Q&A | Missing |
| MFA | Missing |
| Server-side export audit + signed URLs | Partial (client PDFs, soft client cooldown) |
| URL deep routes inside portal | Missing |
| Automated security-rule tests for new collections | Partial |

---

## 4. Security weaknesses

1. Web App Check often skipped without `FIREBASE_RECAPTCHA_SITE_KEY`
2. Self-serve attorney registration without bar verification
3. Portal “Link a client” points at wrong invite path
4. Legacy `createCaseExpense` does not explicitly deny attorneys (finance path does)
5. Counsel export cooldown is client-only
6. Private notes not encrypted at application layer
7. Ryno brief returns large case excerpts — rate-limited but powerful egress

---

## 5. Recommended portal architecture

Continue Flutter Web:

```
/attorney → WebSignInPage | WebAttorneyPortal
  ├─ Dashboard (firm summary + needs attention)
  ├─ Cases (matters list → ClientCaseScreen / Case OS)
  ├─ New Activity (cross-case feed)
  ├─ Evidence Search (case-scoped or picker)
  ├─ Client Invitations (attorney → client + pending)
  ├─ Firm profile / verification
  ├─ Notifications
  └─ Help
```

Server-authoritative:
- Invitations, access grant/revoke, verification review, AI queries, audit events
- Attorneys never mutate payments or original parent evidence

Do **not** duplicate family data into attorney collections; reference authoritative case records; denormalize **summaries** only via Cloud Functions.

---

## 6. Files to leave unchanged

- `parentledger_ad_studio/**`, `/studio` hosting
- Parent RevenueCat paywall core
- Finance mutate callables’ attorney denials
- Mobile parent onboarding unless invite accept needs shared fixes

## 7. Files to modify / create (implementation track)

| Area | Paths |
|------|--------|
| Audit (this doc) | `docs/ATTORNEY_PORTAL_AUDIT.md` |
| Portal shell | `lib/ui/web/web_attorney_portal.dart` |
| New Activity | `lib/ui/attorney/attorney_new_activity_screen.dart` |
| Client invitations | `lib/ui/attorney/attorney_client_invitations_screen.dart` |
| Firm dashboard | `lib/ui/attorney/attorney_firm_dashboard_screen.dart` |
| Services | `lib/services/attorney_client_invitation_service.dart`, verification helpers |
| Cloud Functions | `functions/src/attorney_invitations.ts`, extend `attorney_accounts.ts` |
| Rules | `firestore.rules` for `attorneyClientInvitations`, verification fields |
| Tests | `test/attorney/*`, firestore-tests |

---

## 8. Migration notes

1. Introduce `verificationStatus` on attorney user docs (default `notSubmitted` / `pending` for new; existing counsel → `approved` grandfather for continuity until admin review is live)
2. New collection `attorneyClientInvitations` (do not overload co-parent invite codes)
3. Future: migrate fixed `caseMembers.permissions` toward granular `AttorneyAccess` without breaking current links
4. Indexes: add composites when invitations/activity use `where` + `orderBy`

---

## 9. Implementation priorities (post-audit)

1. Fix attorney→client invitation (METHOD A) + invitations inbox  
2. Firm Dashboard + New Activity feed (data-driven)  
3. Verification profile fields + admin-review hooks  
4. Expand Case Workspace tabs toward spec (Payments, Evidence, Access Settings) without rewriting Case OS  
5. Firm team / legalStaff (later phase)  
6. Encrypted notes + MFA (later phase)

---

## 10. Success criteria for current track

- Attorneys use `parentledger.org/attorney` only  
- No mocked cases or fake AI  
- Server validates access for invites and AI  
- Parents authorize before attorney link is written  
- Existing Case OS / Ryno / exports remain intact  

---

## 11. Implementation progress (2026-07-18)

### Shipped in this track

| Item | Status |
|------|--------|
| Audit doc | Done |
| Portal nav (Dashboard / Cases / New Activity / Evidence Search / Client Invitations / …) | Done (`WebAttorneyPortal`) |
| Firm dashboard summary cards (data-driven) | Done |
| New Activity feed (counsel notifications) | Done |
| METHOD A attorney→client invitations + parent grant/deny | Done (CFs + UI) |
| `attorneyAccess` + `auditEvents` server writes | Done |
| Verification submit + admin review CFs | Done |
| Rules: invitations / access / audit / verification immutable | Done |
| Rules unit tests for new collections | Done |
| Broken “Link a client” co-parent code path removed from portal | Done |

### Still open (later phases)

- Full granular permission enforcement on every read path  
- Firm team / `legalStaff`  
- Encrypted private notes  
- MFA  
- Parenting-order document Q&A  
- Server-side exhibit PDF + signed URL audit  
- URL deep routes inside portal  
