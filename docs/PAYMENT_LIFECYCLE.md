# Payment Lifecycle

## Authoritative path (finance schema v1)
1. Draft expense → attach receipt → submit  
2. Respondent: approve / partial / decline / ask_question  
3. `createReimbursementCheckout` (server amount)  
4. Stripe Checkout + Connect destination charge  
5. `stripeFinanceWebhook` sets paid / partially_paid / payment_failed  

**Client never marks payment success.**

## Dashboard balance (2026-07-18)
`CaseExpenseService.netSplitBalanceForUser` now:
- **v1:** sums `remainingBalance` for approved / payable statuses (requester +, respondent −)
- **Legacy:** 50/50 unpaid half-amount

## Gaps
ACH, refund callables, chargeback → expense status, scheduled payment reminders.
