# Phase 4 Schema — Attorney Analytics & Decision Logs

## New private collections (attorney work product)

| Path | Purpose | Client |
|------|---------|--------|
| `users/{uid}/attorneyAnalyticsReports/{reportId}` | Generated analytics report manifests | Read owner; write server |
| `users/{uid}/attorneyDecisionLogs/{logId}` | Decision log headers | Read owner; write server |
| `users/{uid}/attorneyDecisionLogs/{logId}/entries/{entryId}` | Append-only entries | Read owner; write server |
| `users/{uid}/attorneyStrategyNotes/{noteId}` | Strategy workspace notes | Read owner; write server |

## Source data (read-only aggregation)

Messages, expenses, timeline, documents, integrity events, private/team exhibit sets — **referenced / counted only**, never copied into analytics stores.

## Indexes

- `attorneyDecisionLogs`: `caseId ASC, updatedAt DESC`
- `attorneyStrategyNotes`: `caseId ASC, updatedAt DESC`

## Backward compatibility

No changes to parent collections. Existing counsel features unaffected while flags remain OFF.
