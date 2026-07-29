# Performance Review

## Known concerns
- `CaseExpenseService.watchExpenses` is unbounded full-collection snapshots
- Attention Home nests multiple live streams
- Attorney KPIs recompute client-side with capped queries (no denormalized summary yet)
- PDF / evidence search use hard limits (good) but notification streams are unpaginated

## Mitigations in place
- Ryno / PDF / status queries use `.limit(...)`
- What-changed uses capped fetches + client filter
- Evidence search is server callable (not full client dump)

## Next
- Server-maintained case summary docs
- Paginated expense watch for hubs
- Cursor pagination on attorney activity
