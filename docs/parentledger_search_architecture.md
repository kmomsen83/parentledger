# ParentLedger Counsel Search Architecture

**Status:** Deterministic Firestore-backed search (no LLM as primary engine).  
**Flags:** Does not enable disabled LegalTech features.

---

## 1. Goals

- Fast, permission-safe search across authorized ParentLedger case records for counsel.  
- Stable ranking and deduplication.  
- Available when AI is down.  
- No cross-firm / cross-matter leakage.

---

## 2. Current implementation order (chosen)

1. **Optimize existing Firestore queries** — message search scans a larger recent window when a query is present, filters/ranks in memory, then applies result limit (fixes limit-before-filter).  
2. **Server multi-source metadata scan** — `counselSearchCaseEvidence` concurrently scans capped recent windows of messages, expenses, documents, and timeline for the authorized case.  
3. **No dedicated search index documents** in this pass (not required for first-page latency targets on typical matter sizes).  
4. **No external vendor** — Algolia/Elasticsearch/Typesense/Meilisearch not introduced. If future measurements show Firestore cannot meet targets at scale, stop and document cost/privacy/sync/revocation/isolation/fallback before any integration.

---

## 3. Callables

### `rynoSearchCaseMessages` (existing, improved)

- Auth: Firebase Auth uid required.  
- Authz: `assertCaseMember` + rate limit.  
- Parents and attorneys may use (role-aware disclaimer).  
- Query optional; with query, scan up to ~800 recent messages then filter/rank.

### `counselSearchCaseEvidence` (new)

- Auth: Firebase Auth uid required.  
- Authz: `assertCaseMember` **and** actor role must be `attorney`.  
- Min query length: 2.  
- Inputs: `caseId`, `query`, `limit` (cap 80), optional `recordTypes`.  
- Server ignores client-supplied org/role claims; membership resolved server-side.  
- Returns: `{ results[], count, totalMatched, truncated, byType, disclaimer }` with snippets only.

App Check: follows existing callable platform defaults for this project (same as other Ryno bridge callables).

---

## 4. Ranking

1. Exact full-string match  
2. Phrase (query substring)  
3. All terms present  
4. Partial (any term)  
5. Metadata-only / weaker source adjustments (expenses/docs/timeline slightly demoted vs messages)

Stable tie-break: `occurredAt` desc, then `recordId` asc.  
Dedupe key: `recordType:recordId`.

---

## 5. Client UX

| Behavior | Detail |
|----------|--------|
| Debounce | 300 ms |
| Min length | 2 |
| Cancel | Incrementing request generation; obsolete responses ignored |
| Recent searches | `SharedPreferences` key `counsel_recent_search:{uid}:{caseId}` |
| Highlight | Local span highlight of query in snippet |
| Keyboard | ↑/↓/Enter on web |
| Empty / denied | Explicit empty and permission-limited copy + Retry |

Flutter entry: `AttorneyEvidenceSearchSheet` → `AttorneyRynoService.searchCaseEvidence`.

---

## 6. Security rules

Search must never return:

- Another firm’s data  
- Another matter’s data  
- Parent-hidden attorney work product to parents (counsel search callable is attorney-only)  
- Private notes / safety / custodian packages unless separately authorized panels already gate those collections (this search does **not** query private notes, safety alerts, or custodian packages)

Redacted-only exports: search returns snippets from source collections the member can already read under rules; it does not bypass redaction export gates.

---

## 7. Caching

- Recent query strings: local device only, per attorney + case.  
- Result payloads: **not** permanently cached in `CounselPortalCache` (avoid sensitive evidence retention).  
- Case list cards used by the search picker: short TTL list cache only (metadata), invalidated on sign-out / security-sensitive invalidation.

---

## 8. Failure modes

| Condition | Behavior |
|-----------|----------|
| Timeout / CF error | Error text + Retry; prior results kept if generation matches |
| Empty | Clear empty state |
| Permission denied | Specific copy; no partial unauthorized rows |
| Source collection missing / index miss | That source skipped; others still return |

---

## 9. Future escalation (approval required)

Only if measured: first-page search &gt; 2s on realistic large matters after Firestore tuning.

Must document before vendor work: monthly cost, privacy, sync, deletion/revocation, cross-firm isolation, failure fallback, lock-in, migration/rollback.
