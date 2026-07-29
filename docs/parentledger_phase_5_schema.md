# Phase 5 Schema — Financial Review (Counsel)

## Design principles

- **References + snapshots only** — never copy receipt blobs or mutate `cases/{caseId}/expenses` / `payments`.
- **Integer minor units** (`amountMinor`) and **basis points** (`annualRateBps`) for all money math.
- **Interest default:** `not_applied` (interestMinor = 0) unless an attorney-approved scenario is explicitly applied.
- **Attorney work product** lives under `users/{attorneyUid}/...`.

## New private collections

| Path | Purpose | Client |
|------|---------|--------|
| `users/{uid}/attorneyInterestScenarios/{scenarioId}` | Attorney-configured interest rules for a matter | Read owner; write server |
| `users/{uid}/attorneyFinancialReviews/{reviewId}` | Financial Review Ledger snapshots | Read owner; write server |
| `users/{uid}/attorneyFinancialExports/{exportId}` | Report / affidavit structured manifests | Read owner; write server |

### Interest scenario fields

| Field | Type | Notes |
|-------|------|-------|
| caseId | string | Matter id |
| name | string | Counsel label |
| status | `not_applied` \| `approved` \| `disabled` | Default `not_applied` |
| method | `simple` \| `compound` | |
| annualRateBps | int | e.g. 500 = 5.00% |
| compoundingFrequency | `daily` \| `monthly` \| `annual` | Used when compound |
| gracePeriodDays | int >= 0 | Days before interest accrual |
| dayCountConvention | `actual_365` \| `actual_360` \| `30_360` | |
| approvedAt / approvedBy | string \| null | Set when status becomes approved |
| schemaVersion | string | `attorney-interest-scenario-v1` |
| calculationVersion | string | `financial-review-engine-v1` |

### Financial review ledger fields

| Field | Type | Notes |
|-------|------|-------|
| caseId, asOfDate | string | |
| interestScenarioId | string \| null | Null when not applied |
| interestStatus | `not_applied` \| `applied` | |
| lineItems[] | snapshots | expenseId, expensePath, principal/credits/payments/interest/balance minors, daysOutstanding, daysForInterest |
| totals | object | Aggregates in minor units |
| roundingReconciliation | object | source vs allocated payments + residual |
| idempotencyKey / idempotencyHash | string | Dedupes regenerate |
| calculationVersion | string | `financial-review-engine-v1` |
| schemaVersion | string | `attorney-financial-review-v1` |

### Export artifact fields

| Field | Type | Notes |
|-------|------|-------|
| exportType | `financial_review_report` \| `financial_affidavit_worksheet` | |
| reviewId, caseId | string | |
| pdfRendered | `false` | Phase 5 limitation |
| exportFormat | `structured_json_manifest` | Counsel PDF/spreadsheet pipeline consumes this |
| sections[] / ledgerSummary | structured | Affidavit worksheet / report body |
| idempotencyHash | string | Dedupes exports |
| limitation | string | Documents PDF not fully rendered server-side |

## Source data (read-only)

| Path | Usage |
|------|-------|
| `cases/{caseId}/expenses/{expenseId}` | Dual-read money (`amountRequested` / `total` / legacy `amount`), credits, dueDate, status |
| `cases/{caseId}/expenses/{expenseId}/payments/{paymentId}` | Confirmed payment minors allocated into ledger |

## Indexes (parent to add if needed)

Suggested (not authored in this owned-path pass):

- `attorneyInterestScenarios`: `caseId ASC`
- `attorneyFinancialReviews`: `caseId ASC, idempotencyHash ASC`
- `attorneyFinancialExports`: `caseId ASC, idempotencyHash ASC`

List reviews currently filters by `caseId` and sorts in memory to avoid requiring a composite index before parent wiring.

## Backward compatibility

No changes to parent expense/payment collections. Existing counsel features unaffected while flags remain OFF.
