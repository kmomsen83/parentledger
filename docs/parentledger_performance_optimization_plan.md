# ParentLedger Attorney Portal — Performance Optimization Plan

**Scope:** Performance-hardening only. No new product phase, no redesign, no deploy, LegalTech flags stay OFF.

---

## Principles

1. Shell first, then cached data, then background refresh.  
2. Skeletons over full-page spinners when partial UI can show.  
3. Do not fetch unopened panels.  
4. Deduplicate identical list loads; cancel obsolete search.  
5. Bounded in-memory cache with org/case/uid keys; clear on sign-out; invalidate on access/role changes.  
6. Prefer Firestore query fixes over external search vendors.  
7. Preserve authz, audit, evidence integrity, backward compatibility.

---

## Workstreams

### A. Instant-feeling screens

| Change | Location |
|--------|----------|
| Memoized case-card scope + skeleton | `AttorneyCaseCardsScope`, wired into firm dashboard, matters split, search picker, mobile dashboard, Ryno picker |
| Lazy Case OS panels (expand-to-load) | `case_os_dashboard_tab.dart` |
| Tab keep-alive | `client_case_screen.dart` `_KeepAliveTab` |
| Lightweight cards for pickers | `lightweight: true` skips children + cheap status |

### B. Flutter rendering

| Change | Effect |
|--------|--------|
| Stop recreating `loadAll` futures on stream rebuilds | Fewer duplicate reads |
| `ListView.builder` + `ValueKey` on matter rows | Stable list identity |
| Move heavy panels behind expansion | Faster primary Case OS content |
| Keep-alive tabs | Sub-200 ms return switches after first load |

### C. Caching

`CounselPortalCache`:

- Max 128 entries, short TTLs (status ~30s, cases ~40s, profile ~90s)  
- Keys: `uid` + namespace + optional `orgId` / `caseId`  
- `invalidateSecuritySensitive`, `invalidateCase`, `clearOnSignOut`  
- Wired on attorney profile + web shell sign-out  

Never caches tokens, secrets, or raw confidential exports.

### D. Firestore / status

- Parallelize status reads (`Promise`-style `Future.wait` / concurrent futures).  
- `computeLight` for lists/search pickers.  
- Cap unread notification query (`limit(200)`).  
- Reuse case doc data when already fetched for card load.

### E. Search

| Item | Approach |
|------|----------|
| Debounce | 300 ms client |
| Min length | 2 chars |
| Cancel | Request generation counter |
| Ranking | exact → phrase → terms → partial |
| Scan window | Larger message scan when query present, then slice |
| Multi-source | New `counselSearchCaseEvidence` (attorney-only, case membership) |
| UX | Highlights, recent searches (local SharedPreferences per uid+case), counts, retry, keyboard nav |
| Vendor | **Not** introducing Algolia/ES/etc. |

### F. Cloud Functions

- Optimize `loadMessages` filter/limit order.  
- Add `counselSearchCaseEvidence` with concurrent source scans, dedupe, pagination cap.  
- Return summaries/snippets only.

### G. Errors / offline

- Partial dashboard: skeleton + last-good models.  
- Search: permission-denied messaging + Retry.  
- Panel failure isolated behind lazy expand (one panel cannot blank Case OS KPIs).

---

## Explicit non-goals

- Enabling LegalTech flags  
- Deploy / hosting publish  
- Parent AI / new practice management  
- Duplicate evidence storage  
- Paid search provider  

---

## Validation plan

1. `flutter analyze` / attorney widget + perf tests  
2. `npm run build` + LegalTech selftests + `test:counsel-search`  
3. Manual: navigate Dashboard → Cases → Search; confirm skeleton then warm instant return  
4. Search: type rapidly; only last query should apply  
5. Sign-out; confirm cache clear (no cross-user residue in session)
