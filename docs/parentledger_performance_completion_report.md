# ParentLedger Attorney Portal — Performance Completion Report

**Date:** 2026-07-26  
**Scope:** Performance + search hardening only.  
**Deploy:** Not performed.  
**LegalTech feature flags:** Left OFF / unchanged.

---

## 1. Baseline measurements

See [parentledger_performance_baseline.md](./parentledger_performance_baseline.md).

Architecture hotspots before change:

- `FutureBuilder(future: loadAll(...))` re-fired on every cases snapshot rebuild  
- Case OS mounted all heavy panels eagerly  
- Matter tabs remounted without keep-alive  
- Message search applied limit before text filter  
- No list cache, debounce, cancel, or multi-source counsel search  

---

## 2. Final measurements (dev / architecture)

| Metric | Before | After (expected / observed in tests) |
|--------|--------|--------------------------------------|
| Navigation shell | ~200–400 ms | Unchanged (already under target) |
| Cached case list | N/A (no cache) | Instant from `CounselPortalCache` / `AttorneyCaseCardsScope` last-good |
| Uncached case list | N+1 sequential status risk | Parallel status + optional lightweight cards |
| Case OS primary content | Blocked by eager panels | KPI/header first; panels expand-to-load |
| Search feedback after debounce | No debounce | 300 ms debounce + busy indicator |
| Typical search | Messages only; weak recall | Multi-source callable + ranked scan window |
| Tab switch after first load | Remount | Keep-alive tabs |
| Duplicate list loads | Common | Memoized scope + cache signature |

Exact wall-clock production timings were not collected against live Firebase (no deploy). Emulator/manual pilot steps are in §20.

---

## 3. Improvements by screen

| Screen | Change |
|--------|--------|
| Firm dashboard | `AttorneyCaseCardsScope` + skeleton; no FutureBuilder refetch |
| Cases split view | Same + list skeleton + stable keys |
| Evidence search picker | Lightweight cards + scope + skeleton |
| Mobile attorney dashboard | Scope + skeleton; pull-to-refresh via `refreshToken` |
| Ask Ryno matter picker | Lightweight scoped cards |
| Case OS | Lazy expansion panels for integrity/exhibits/folders/analytics/decision/financial/deposition/jurisdictional/custodian |
| Matter workspace tabs | `_KeepAliveTab` for all six tabs |
| Evidence search sheet | Debounce, cancel, min length, recent searches, highlight, keyboard nav, multi-source results |
| Sign-out | Clears `CounselPortalCache` (profile + web shell) |

---

## 4. Search latency before / after

| Path | Before | After |
|------|--------|-------|
| UI feedback | On button only | Starts within debounce window (300 ms) |
| Message recall | Limit-before-filter (missed older hits) | Scan ~800 then filter/rank/slice |
| Sources | Messages only | Messages + expenses + documents + timeline (attorney callable) |
| Ranking | Basic contains | Exact → phrase → terms → partial + stable ties |

---

## 5. Firestore reads before / after

| Path | Before | After |
|------|--------|-------|
| Case list N matters | ~ (case + sequential status queries + members + children) × N, often repeated on rebuild | Same shape once per signature; cached ~40s; lightweight skips children + lighter status |
| Status compute | Sequential awaits | Concurrent futures |
| Unread notifications | Risk of large scans | `limit(200)` |
| Case OS open | All panel queries | Only expanded panels |
| Search | Small limited message window | Capped multi-collection concurrent scans (no unbounded reads) |

---

## 6. Queries changed

- Message search scan limit when query present (`MESSAGE_SEARCH_SCAN` / larger window then filter).  
- Status: parallel timeline / expenses / risk.  
- Light status for list/picker.  
- New concurrent capped reads in `counselSearchCaseEvidence` for expenses/documents/timeline.  
- Card loader unread query capped.

---

## 7. Indexes added or removed

**None.** Existing `createdAt` / `timestamp` orderBy + limit patterns reused. `firestore.indexes.json` unchanged in this pass.

---

## 8. Caches introduced

`lib/services/counsel_portal_cache.dart`

- Max 128 entries  
- TTLs: default 45s, status 30s, cases 40s, profile 90s  
- Keyed by uid + namespace + orgId/caseId  

Also: local recent search strings via SharedPreferences (`counsel_recent_search:{uid}:{caseId}`).

---

## 9. Cache invalidation rules

| Event | Action |
|-------|--------|
| User switch / bind mismatch | `clearAll` |
| Sign-out | `clearOnSignOut` |
| Role / membership / matter access changes | Call `invalidateSecuritySensitive` (perm/status/cases/card/org) |
| Single matter change | `invalidateCase(caseId)` |
| TTL expiry | Automatic |
| Evidence search results | Not stored in portal cache |

---

## 10. Flutter rebuild improvements

- Eliminated FutureBuilder-on-stream anti-pattern for case cards.  
- Skeletons instead of blank/full spinner where possible.  
- Lazy Case OS panels.  
- Tab keep-alive.  
- Stable `ValueKey`s on matter/search rows.  
- Search request generation cancels obsolete responses.

---

## 11. Cloud Function improvements

- `rynoSearchCaseMessages` / `loadMessages`: filter then limit when querying.  
- New `counselSearchCaseEvidence`: attorney-only, membership-checked, concurrent source scans, ranking, dedupe, capped payload.  
- Exported from `functions/src/index.ts`.  
- Ranking selftest: `npm run test:counsel-search`.

---

## 12. Files added

- `lib/services/counsel_portal_cache.dart`  
- `lib/services/attorney_case_cards_scope.dart`  
- `test/attorney/counsel_portal_cache_test.dart`  
- `test/attorney/counsel_search_perf_test.dart`  
- `functions/src/__tests__/counsel_search_rank.selftest.js`  
- `docs/parentledger_performance_baseline.md`  
- `docs/parentledger_performance_optimization_plan.md`  
- `docs/parentledger_search_architecture.md`  
- `docs/parentledger_performance_completion_report.md` (this file)

---

## 13. Files modified (primary)

- `lib/services/attorney_client_card_loader.dart`  
- `lib/services/attorney_case_status_service.dart`  
- `lib/services/attorney_ryno_service.dart`  
- `lib/ui/attorney/attorney_firm_dashboard_screen.dart`  
- `lib/ui/attorney/attorney_dashboard_screen.dart`  
- `lib/ui/attorney/attorney_evidence_search_picker.dart`  
- `lib/ui/attorney/attorney_evidence_search_sheet.dart`  
- `lib/ui/attorney/attorney_ryno_chat_screen.dart`  
- `lib/ui/attorney/attorney_profile_screen.dart`  
- `lib/ui/attorney/case_os_dashboard_tab.dart`  
- `lib/ui/attorney/client_case_screen.dart`  
- `lib/ui/web/web_attorney_portal.dart`  
- `lib/ui/web/web_shell.dart`  
- `functions/src/ryno_agent_bridge.ts`  
- `functions/src/index.ts`  
- `functions/package.json`

---

## 14. Tests added

- Flutter: cache hit/expire/isolation/invalidation/sign-out/limits  
- Flutter: search debounce, cancel, min length, dedupe/sort  
- Node: ranking / dedupe / min-length selftest  

---

## 15. Test results

| Suite | Result |
|-------|--------|
| `flutter test test/attorney/` | **50 passed** |
| `npm run build` (functions) | **OK** |
| `npm run test:counsel-search` | **3 passed** |
| `npm run test:legaltech` | **OK** |
| `npm run test:integrity` | **OK** |
| `npm run test:exhibits` | **OK** |
| `npm run test:analytics` | **OK** |
| `npm run test:decision-logs` | **OK** |
| `dart analyze` (touched attorney files) | **No errors** (info-only lint cleaned) |

Pre-existing warnings elsewhere in the repo were not expanded in this pass. Firestore rules emulator suite was not re-run end-to-end here; search authz relies on existing `assertCaseMember` + attorney role gate (no rules file change required for callables).

---

## 16. Remaining bottlenecks

- N+1 per-matter card hydration still scales with matter count (mitigated by cache + light mode, not eliminated).  
- Very large matters may still scan only recent windows for search (by design; not full corpus index).  
- Portal section switch still remounts sections (tabs/cases keep-alive improved; full IndexedStack deferred to avoid eager multi-section cost).  
- PDF/export prep unchanged in this pass.  
- Cold Cloud Function latency remains environment-dependent.

---

## 17. Security review

- Server membership + attorney role for multi-source search.  
- Cache keys include uid; clear on sign-out; no cross-firm key reuse without org/case segments.  
- No caching of tokens/secrets/raw exports.  
- Search does not query private notes, safety alerts, or custodian packages.  
- Snippets only; originals remain in source collections.  
- Feature flags not enabled.

---

## 18. Known limitations

- Search is deterministic over capped recent windows, not a full-text index of all historical evidence.  
- Non-message hit navigation shows a citation snackbar (message hits open the thread).  
- External search vendor intentionally not added.  
- Runtime production benchmarks pending pilot (§20).

---

## 19. Rollback steps

1. Revert the git commits / file set listed in §12–§13.  
2. Redeploy prior Functions revision if `counselSearchCaseEvidence` was ever deployed (this pass did **not** deploy).  
3. No index migration to roll back.  
4. Clients fall back to prior message-only search UI if callable missing (would error until UI also rolled back — roll Flutter + Functions together).

---

## 20. Recommended pilot validation steps

1. Sign in as counsel on `/attorney` (staging or emulator).  
2. Open Dashboard → confirm skeleton then cards; navigate away and back → warm instant list.  
3. Open Cases → select matter → Case OS shows KPIs before expanding Analytics/Exhibits.  
4. Switch Tabs Timeline ↔ Messages ↔ Dashboard → should feel instant after first visit.  
5. Evidence Search → type rapidly → only last query results apply; recent chips work.  
6. Confirm parent account cannot call `counselSearchCaseEvidence` (permission-denied).  
7. Sign out → sign in as different counsel → no prior firm list flash.  
8. Leave all LegalTech flags OFF; confirm gated panels still behave as before when expanded.

---

**Stop condition:** Performance and search optimization pass complete. No deploy. No new product phase started.
