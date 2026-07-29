# ParentLedger Priority 1–4 Audit

**Date:** 2026-07-18  
**Scope:** Production Flutter app + Cloud Functions + Firestore rules (`parentledger-prod`)  
**Intent:** Strengthen attorney platform, reimbursements, Ryno, and UX polish — without feature-sprawl or fake data.

Related: [ATTORNEY_PORTAL_AUDIT.md](./ATTORNEY_PORTAL_AUDIT.md)

---

## Executive summary

ParentLedger already has a **real** counsel workspace, receipt-first finance v1 (CF-gated + Stripe Checkout), and grounded Ryno callables. The largest gaps versus “leading platform” are:

1. **Attorney:** no per-counsel “what changed since I reviewed,” no firm roles/assignments, no evidence folders / full exhibit builder, no server denormalized case summaries, mobile cross-case search still stubbed.
2. **Payments:** legacy expense path coexists with finance v1; dashboard “you owe/owed” still uses naive 50/50 on unpaid rows; no ACH; refunds/chargebacks incomplete; no payment-due reminder scheduler.
3. **Ryno:** strong counsel tools + rewrite/receipts; missing durable history, deep-link to cited message, parenting-order analysis, always-available contextual entry.
4. **UX:** Attention Home exists but Action Inbox is a thin clone; nested unbounded expense listeners; dual child entry paths.

---

## Existing strengths (preserve)

| Area | Strength |
|------|----------|
| Attorney access | Invite + parent authorize; `isAttorneyLinkedToCase`; counsel cannot mutate protected history |
| Case OS | Dashboard / Timeline / Messages / Documents / Insights / Matter |
| Ryno counsel | Evidence search, case brief, hearing prep, court packet (CF-backed, rate-limited) |
| Private work product | `attorneyMatterNotes`, `attorneyBookmarks` under `users/{uid}` |
| Finance v1 | Draft → receipt → submit → review (approve/partial/decline/RFI) → Checkout → webhook-authoritative paid |
| Split engine | 50/50, custom %, court_ordered, by_child, etc. |
| Messaging | Immutable threads; attorney read-only compose |
| Attention | Ranked parent Attention feed with tests |
| Security | App Check, CF guards, Stripe webhook idempotency, client cannot mark paid |

---

## Priority 1 — Attorney platform

| Capability | Status | Notes |
|------------|--------|-------|
| Mobile + web counsel dashboards | Complete | Real linked matters |
| Firm multi-lawyer roles / assignment | Missing | Solo counsel only |
| Case OS | Complete (core) | Gaps: dedicated Payments/Evidence tabs |
| Evidence search (case-scoped CF) | Partial | Works; mobile cross-case “Coming soon”; no semantic |
| Bookmarks / private notes | Complete | No folders |
| Exhibit builder / court package v2 | Partial | PDF exports + Ryno packet; not full exhibit workspace |
| Hearing metadata | Partial | Court caption fields + AI prep; no hearing entity |
| New activity feed | Complete | From notifications |
| Per-attorney review cursor | Missing → **implementing** | Required for “what changed” |
| Server case summaries | Missing | Client recomputes capped KPIs |
| Attorney Ryno | Complete | Bridge callables |

**Duplicate workflows:** Export center vs hearing export vs case bundle vs court packet — consolidate UX later, keep generators.

**Security:** Notes plaintext at rest; export cooldown client-side; do not weaken rules for UX.

---

## Priority 2 — Payments / reimbursements

| Capability | Status | Notes |
|------------|--------|-------|
| Receipt-first create/submit | Complete (v1) | Legacy create still exists |
| OCR / AI receipt assist | Partial | Confirmable; not hard-block |
| Duplicate detection | Partial | Flags only |
| Approval / partial / RFI | Complete | CF `reviewFinanceExpense` |
| Disputes | Partial | Feature-flagged center |
| Stripe Connect + Checkout | Complete | Card via Checkout |
| ACH | Missing | |
| Webhooks authoritative | Complete | |
| Refunds / chargebacks | Partial | Provider method unwired; dispute log only |
| Pay Now eligibility | Complete | Server re-checks |
| Payment timeline on expense | Complete | |
| Outstanding balance dashboard | Partial | Legacy 50/50 → **fix to respect v1 remaining** |
| Payment reminders | Missing | Event pushes only |
| Reimbursement rules engine | Complete | Needs confirmed parenting-plan extraction UX |
| Attorney payment review | Partial | Read-only unpaid list |

---

## Priority 3 — Ryno

| Capability | Status | Notes |
|------------|--------|-------|
| Parent / attorney entry | Partial | Destinations, not global FAB |
| Evidence search + citations | Partial | Cite + bookmark; **open thread not scrolled to message** → fix |
| Receipt analysis | Complete | |
| Message rewrite | Complete | |
| Parenting-order analysis | Missing | Enum only |
| Durable history UI | Missing | In-session only |
| Feedback | Complete | |
| Rate limits / permissions | Complete | |
| Contextual quick actions | Partial | `ryno_action_navigator` |

---

## Priority 4 — UX / performance

| Capability | Status | Notes |
|------------|--------|-------|
| Parent Attention / Action Inbox | Partial | Inbox ≈ Attention clone |
| Finance hub entry | Complete | `FinanceNav` |
| Dual child profiles | Partial | Profile list vs Case File directory |
| Loading / empty / error | Partial | Inconsistent |
| Performance | Concern | Unbounded `watchExpenses`; Attention nests streams |
| Design system | Complete baseline | `PLDesign` — child profile footprint removed |

---

## Features to simplify / consolidate

1. Route all new expenses through finance v1; deprecate legacy reimbursement sheet for parents on finance flag.
2. One counsel export entry that branches (chronology / financial / hearing / custom).
3. Unify child directory → `ChildProfileScreen` → edit form.
4. Merge Action Inbox into Attention / Action Center naming.

## Features not to build yet (avoid sprawl)

- Multi-firm RBAC until solo counsel command center + review state are excellent
- Unrestricted P2P “send money”
- Fake dashboard counts or mocked AI
- Client-side full-case search dumping entire collections

---

## Recommended implementation sequence (this program)

1. **Audit** (this doc)  
2. Feature flags for Priority 1–4 slices  
3. Per-attorney review state + “What changed?” (Case OS)  
4. Evidence search → open source message  
5. Dashboard balance uses v1 `remainingBalance`  
6. Attorney command-center KPI → filtered real views (existing screens)  
7. Receipt duplicate hard-check + confirmation polish  
8. Contextual Ryno entry (restrained)  
9. Action Center consolidation  
10. Server case summaries + pagination  
11. Evidence folders / exhibit builder v2  
12. ACH / refunds / chargeback lifecycle  
13. Ryno history + parenting-order analysis  

---

## Success metrics (privacy-conscious)

- Attorney weekly return rate; time-to-export; evidence search → source-open rate  
- Receipt→submit→approve→pay completion rates; payment failure rate  
- Ryno requests/user; helpful rating; rewrite acceptance  
- Attention action completion; dashboard load time  

Do **not** log message/receipt text, child names, or Ryno prompts in analytics.

---

## Implementation progress (through 2026-07-18 evening)

| Item | Status |
|------|--------|
| Feature flags Priority 1–4 | Done |
| What changed (per-attorney) | Done + rules deployed |
| Evidence deep link / highlight | Done |
| Dashboard balance v1 remaining | Done + tests |
| Child profile path unified | Done (list → profile → edit) |
| Action Center rename + copy | Done |
| Ryno FAB (`ryno_global_entry`) | Done |
| Evidence folders + bookmark assign | Done + rules |
| Firm KPI drill-down | Done |
| Mobile evidence search entry | Done (was Coming soon) |
| Receipt duplicate advisory | Done (UI + CF peer scan) |
| Chargeback → expense status | Done (webhook) |
| Full exhibit PDF builder v2 | Open |
| Server case summaries | Open |
| ACH / refund callable | Open |
| Ryno durable history | Open |
| Firm multi-lawyer RBAC | Open |
