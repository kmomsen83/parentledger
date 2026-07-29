# Batch Receipt Payments — Implementation Notes

## Feature flags (default OFF)
- `batch_receipt_payments_v1`
- `ryno_batch_payment_assistant_v1`

## Deploy order
1. `firestore.rules`
2. `firestore.indexes.json` (wait until indexes build)
3. Cloud Functions (payments + webhook + Ryno tool)
4. Hosting / Flutter app release

Do **not** enable LegalTech flags. Enable batch flags only after functions + indexes are live.

## Collections
- `cases/{caseId}/batchPayments/{batchPaymentId}`
- `.../allocations/{expenseId}`
- `.../auditEvents/{id}`
- `.../adjustments/{id}`
- `cases/{caseId}/batchPaymentIdempotency/{uid}_{key}`

## Manual test checklist
1. Flag off → Pay multiple receipts hidden; callables reject.
2. Flag on → select 3 eligible → review → pay → one Stripe Checkout → webhook allocates all.
3. Mixed recipients / currencies rejected.
4. Disputed / paid / reserved expenses excluded with reason.
5. Mid-checkout ineligibility drops lines and refuses mismatched client total.
6. Duplicate confirm returns same checkout (idempotent).
7. Single-expense pay path still works.
8. Ryno prepare → Review / Continue to Payment; never auto-charges.
9. Attorney unpaid screen shows read-only batch + export.
10. Cancel draft releases reservations.
