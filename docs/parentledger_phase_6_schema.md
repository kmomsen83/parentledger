# ParentLedger Phase 6 Schema

All Phase 6 data is private attorney work product under the authenticated attorney. Source evidence remains in its existing collection.

## Collections

### `users/{uid}/attorneyDepositionProjects/{projectId}`

Mutable project header with optimistic concurrency.

- `projectId`, `ownerUserId`, `caseId`
- `title`, `deponentName`, `depositionDate`, `notes`
- `status`: `draft | in_review | ready | archived`
- `version`: positive integer
- `defaultQuestionSetId`
- `analysisCount`, `questionCount`, `worksheetVersionCount`
- `schemaVersion`, `createdAt`, `updatedAt`

### `.../analyses/{analysisId}`

Append-only deterministic analysis.

- project/case/owner identifiers
- `mode: deterministic`
- `findings[]`
- counts and `calculationVersion`
- creator and timestamp

Each finding contains:

- `comparisonId`
- `kind`: `date | timestamp | amount | record_existence`
- `relation`: `consistent | potential_inconsistency | insufficient_data`
- neutral summary
- optional numeric `difference` and unit
- contradictory and rehabilitating **record references**
- possible explanations
- `requiresAttorneyReview: true`
- calculation version

Raw compared source values are not persisted.

### `.../questionSets/{questionSetId}`

Question-set header:

- identifiers and title
- `version`, `questionCount`
- schema version and timestamps

### `.../questionSets/{questionSetId}/entries/{questionId}`

Mutable attorney-authored question with optimistic concurrency:

- `purpose`: `foundation | authentication | prior_statement | clarification | discrepancy | follow_up | rehabilitation`
- `text`, optional counsel `notes`
- `sourceRefs[]`
- `sortIndex`, `version`
- creator and timestamps

### `.../worksheetVersions/{worksheetVersionId}`

Immutable snapshot containing the project header, stored analyses, and question sets/entries at creation time.

- `versionNumber`, `label`
- `snapshot`
- `immutable: true`
- creator, schema version, timestamp

Prior versions are never edited or deleted by Phase 6 services.

### `.../activity/{activityId}`

Append-only workspace activity:

- event, actor, case/project/subject identifiers
- previous/new optimistic versions
- bounded metadata
- schema version and timestamp

Matching append-only events are written to the shared `auditEvents` collection.

## Record-reference contract

```json
{
  "recordType": "message",
  "recordId": "record-id",
  "recordPath": "cases/case-id/messages/record-id",
  "fieldKey": "optional-field-name"
}
```

References identify source evidence but do not duplicate, mutate, move, or delete it.

## Deterministic normalization

- Date: strict `YYYY-MM-DD`, compared in UTC calendar days.
- Timestamp: epoch milliseconds or ISO-8601 with explicit `Z`/offset.
- Amount: finite number or strict numeric string after currency separator removal, rounded to two decimal places for the reported delta.
- Record existence: boolean or bounded canonical present/absent tokens.
- Invalid inputs produce `insufficient_data`, not a guessed result.

## Query/index behavior

- Project list: equality filter on `caseId`, bounded to 200, sorted in service memory.
- Nested analyses, questions, worksheet versions, and activity use single-field ordering.
- No Phase 6 composite index is required.

## Access model

Client operations use callables only. The server requires the default-OFF feature flag, App Check, active matter access, `useDepositionWorkspace`, and—when creating an immutable worksheet version—`exportReports`.
