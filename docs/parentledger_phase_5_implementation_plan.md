# Phase 5 Implementation Plan — Financial Review (Counsel)

**Goal:** Deterministic Financial Review for the attorney/counsel portal — ledger, attorney-approved interest scenarios, and Proposed Financial Affidavit Worksheet artifacts. No LLM may calculate money. Feature flags remain **OFF**.

## Delivered slices

1. Pure calculation engine (integer minor units + basis points)
2. Attorney-approved interest scenarios (simple / compound; default `not_applied`)
3. Financial Review Ledger (snapshots + references only; source expenses/payments unchanged)
4. Payment allocation (FIFO), credits, grace periods, days outstanding, rounding reconciliation
5. Structured export manifests (financial review report + affidavit worksheet; PDF not fully rendered server-side)
6. Secure callables (App Check, flags, matter access, granular permissions, idempotency, audit)
7. Flutter service + light counsel panel (gated; parent wires navigation)
8. Pure selftests + optional Flutter model tests
9. Schema + completion docs

## Hard rules honored

- Flags OFF by default (`financialReviewEnabled`, `interestScenariosEnabled`)
- No mutation of original expenses / receipts / payments
- Integer money math only; interest defaults `not_applied`
- Attorney website only
- Owned paths only in this pass — parent agent integrates `index.ts`, rules, indexes, feature flag client keys, Case OS navigation
- No deploy / enablement in this pass

## Callables (for parent wiring)

| Callable | Permission | Flags |
|----------|------------|-------|
| `configureAttorneyInterestScenario` | `configureInterestScenarios` | financialReview + interestScenarios |
| `listAttorneyInterestScenarios` | `generateFinancialReview` | financialReview |
| `generateAttorneyFinancialReview` | `generateFinancialReview` | financialReview |
| `getAttorneyFinancialReview` | `generateFinancialReview` | financialReview |
| `listAttorneyFinancialReviews` | `generateFinancialReview` | financialReview |
| `exportAttorneyFinancialReviewReport` | `exportReports` | financialReview |
| `exportAttorneyFinancialAffidavitWorksheet` | `exportReports` | financialReview |

## Parent integration checklist (out of scope here)

- Export callables from `functions/src/index.ts`
- Optional `npm run test:financial-review` script
- Firestore rules for private attorney collections (client write deny)
- Indexes for `attorneyInterestScenarios` / `attorneyFinancialReviews` / `attorneyFinancialExports` if query patterns require them
- Case OS / navigation embed of `AttorneyFinancialReviewPanel`
- Ensure matter grants can include `generateFinancialReview` / `configureInterestScenarios`
- Client flag `interestScenariosEnabled` if UI should soft-gate configure separately

## Status

Implementation authored in owned paths — see `docs/parentledger_phase_5_completion_report.md` (validation pending parent integration).
