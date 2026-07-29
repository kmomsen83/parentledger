# ParentLedger Attorney Portal — Performance Baseline

**Date:** 2026-07-26  
**Environment:** Code instrumentation + static query audit (Flutter Web attorney portal `/attorney`). No production deploy. LegalTech feature flags remain OFF.  
**Method:** Inspected load paths, Firestore query shapes, FutureBuilder/StreamBuilder patterns, and callable search implementation. Runtime timings below are **pre-optimization estimates from architecture** (emulator-class targets), not production SLOs.

Confidential content (message bodies, child data, tokens, work product) was not logged.

---

## 1. Hotspots (pre-change)

| Surface | Primary cost | Est. cold usable | Est. warm usable | Notes |
|--------|---------------|------------------|------------------|-------|
| Portal shell (`WebAttorneyPortal` + `WebShell`) | Widget mount | ~200–400 ms | ~100–200 ms | Shell itself is light |
| Firm dashboard | N+1 case card loads via `FutureBuilder(loadAll)` on every cases snapshot | 1.5–4 s (many matters) | Re-ran on rebuilds | Duplicate full reloads |
| Cases split view | Same `loadAll` FutureBuilder | 1.5–4 s | Re-ran on rebuilds | List + workspace |
| Case OS dashboard | Eager mount of integrity/exhibits/analytics/decision/financial/deposition/jurisdictional/custodian | 2–6 s first paint of full scroll | High | Many listeners/queries at once |
| Matter tabs (`TabBarView`) | All 6 tabs built | Heavy first open | Remount on leave | No keep-alive |
| Evidence search picker | Full `loadAll` (children + full status) | 1–3 s | Rebuild refetch | Over-fetch for picker |
| Evidence search sheet | Sync search, no debounce/cancel; messages-only; limit applied before text filter | Feedback only after click | N/A | Rare terms missed older messages |
| Analytics / exhibit panels | Panel-owned queries | 500 ms–2 s each | — | Contended with Case OS scroll |
| Team workspace | Separate screen queries | ~1–2 s | — | Not N+1 list; OK when opened alone |

---

## 2. Firestore read patterns (baseline)

### Case list card (`AttorneyClientCardLoader.load` × N matters)

Per matter (full mode), approximately:

1. `cases/{caseId}` get  
2. Status: timeline (limit), expenses (unpaid), messages flagged, risk insight — historically **sequential**  
3. Member `users/{id}` gets for parents  
4. Optional linked client user get  
5. `cases/{caseId}/children` (up to 20)  
6. Unread notifications query (previously uncapped risk)

**Duplication:** Firm dashboard, matters split view, evidence search picker, mobile attorney dashboard, and Ryno matter picker each called `loadAll` from a `FutureBuilder` whose `future:` was recreated whenever the parent `StreamBuilder` rebuilt → **duplicate concurrent loads** for the same link set.

### Case OS

Multiple independent panels subscribed or fetched on first paint (integrity, exhibits, folders, analytics, decision log, plus gated LegalTech panels even when collapsed in UI).

### Search (`rynoSearchCaseMessages`)

- Auth + case membership checks (correct).  
- Message query: `orderBy createdAt desc` then **limit before text filter** → poor recall for uncommon terms; scan window too small for search quality.

---

## 3. Flutter rebuild / listener issues (baseline)

- `FutureBuilder(future: loadAll(...))` anti-pattern on stream rebuilds.  
- Large Case OS `ListView` children all constructed eagerly.  
- Matter `TabBarView` without keep-alive → refetch on tab return.  
- Portal `switch (_section)` remounts entire section on every nav click.  
- Search UI: no debounce, no request generation cancel, no min length, no recent queries.

---

## 4. Cloud Function notes (baseline)

- `rynoSearchCaseMessages`: correct authz; ranking weak; limit-before-filter.  
- No multi-source counsel search callable.  
- Repeated permission reads on each search (acceptable; short-lived).

---

## 5. Baseline targets vs observed architecture

| Target | Baseline risk |
|--------|----------------|
| Shell &lt; 300 ms | Usually OK |
| Cached case list &lt; 500 ms | **Fail** — no list cache; FutureBuilder refetch |
| Uncached case list &lt; 1.5 s | **At risk** for firms with many matters (N+1) |
| Case dashboard primary &lt; 1.5 s | **Fail** — eager heavy panels |
| Search feedback &lt; 300 ms after debounce | **Fail** — no debounce |
| Typical search &lt; 1 s | Variable; recall issues |
| Tab switch after first load &lt; 200 ms | **Fail** — remount |
| No duplicate request per navigation | **Fail** |
| No unbounded evidence list reads | Partially OK (limits exist) but search scan too small |

---

## 6. Indexes

No new composite indexes required for baseline behavior; existing `orderBy('createdAt'|'timestamp')` + limit patterns used. Index changes in this pass: **none added/removed** (documented in completion report).

---

## 7. Measurement safety

Instrumentation and docs use only:

- Timing categories and counts  
- Collection names and filter shapes  
- Case/org ids as opaque ids in cache keys (not logged)

No confidential text captured.
