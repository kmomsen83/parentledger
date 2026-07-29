# Attorney Command Center

**Status:** Incremental — Case OS KPIs + **What changed?** review cursor (2026-07-18).

## Implemented
- Case OS dashboard KPIs from live capped queries (`AttorneyCaseStatusService`)
- Court caption fields for PDFs
- **What changed?** — `users/{uid}/attorneyCaseReviews/{caseId}` + `AttorneyWhatChangedSheet`
- Evidence search opens the cited message (`highlightMessageId`)

## Not yet
- Server-maintained denormalized case summaries
- Firm-wide assignment / legal staff roles
- Cross-case command center filters with pagination
- Full exhibit builder / court package v2

## Security
Review state is **per attorney uid**. Parents never read `attorneyCaseReviews`.
See `firestore.rules` match `/attorneyCaseReviews/{caseId}`.

## Feature flag
`attorney_what_changed` / `attorney_command_center` in `FeatureFlag`.
