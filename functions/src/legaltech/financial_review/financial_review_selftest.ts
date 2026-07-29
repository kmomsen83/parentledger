/**
 * Phase 5 Attorney Financial Review selftest — pure calculation engine.
 * Run via: npx tsc && node lib/legaltech/financial_review/financial_review_selftest.js
 * (Do not modify shared package.json scripts from this owned path.)
 */

import {
  allocatePaymentsFifo,
  buildAffidavitWorksheet,
  buildFinancialReviewLedger,
  computeCompoundInterestMinor,
  computeSimpleInterestMinor,
} from "./financial_review_engine";
import {
  calendarDaysBetween,
  daysForInterest,
  days360,
  ExpenseMoneySnapshot,
  InterestScenarioRule,
  moneyMinorFromUnknown,
  snapshotExpenseMoney,
} from "./financial_review_models";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function baseScenario(
  overrides: Partial<InterestScenarioRule> = {}
): InterestScenarioRule {
  return {
    scenarioId: "sc1",
    caseId: "case1",
    name: "Test 5%",
    status: "approved",
    method: "simple",
    annualRateBps: 500,
    compoundingFrequency: "annual",
    gracePeriodDays: 0,
    dayCountConvention: "actual_365",
    notes: "",
    schemaVersion: "attorney-interest-scenario-v1",
    calculationVersion: "financial-review-engine-v1",
    approvedAt: "2026-01-01T00:00:00.000Z",
    approvedBy: "atty1",
    ...overrides,
  };
}

function expense(
  overrides: Partial<ExpenseMoneySnapshot> & { expenseId: string }
): ExpenseMoneySnapshot {
  return {
    description: "Test expense",
    status: "approved",
    currency: "USD",
    principalMinor: 10000,
    creditsMinor: 0,
    paymentsMinor: 0,
    dueDateIso: "2026-01-01",
    expenseDateIso: "2025-12-01",
    expensePath: `cases/case1/expenses/${overrides.expenseId}`,
    paymentIds: [],
    ...overrides,
  };
}

function main(): void {
  // --- money dual-read ------------------------------------------------------
  assert(
    moneyMinorFromUnknown({ amountMinor: 1234, currency: "USD" })?.amountMinor ===
      1234,
    "money map"
  );
  assert(
    moneyMinorFromUnknown(null, 12.34)?.amountMinor === 1234,
    "legacy float major"
  );
  assert(moneyMinorFromUnknown(null, null) == null, "null money");

  const snap = snapshotExpenseMoney(
    "e1",
    "case1",
    {
      description: "School",
      status: "approved",
      total: { amountMinor: 20000, currency: "USD" },
      amountRequested: { amountMinor: 10000, currency: "USD" },
      credits: { amountMinor: 500, currency: "USD" },
      dueDate: "2026-01-15",
    },
    { amountMinor: 2000, paymentIds: ["p1"] }
  );
  assert(snap.principalMinor === 10000, "principal from amountRequested");
  assert(snap.creditsMinor === 500, "credits");
  assert(snap.paymentsMinor === 2000, "payments");
  assert(snap.dueDateIso === "2026-01-15", "due date");

  // --- day counts -----------------------------------------------------------
  assert(calendarDaysBetween("2026-01-01", "2026-01-11") === 10, "10 calendar days");
  assert(calendarDaysBetween("2026-01-11", "2026-01-01") === 0, "negative days -> 0");
  assert(daysForInterest(30, 10) === 20, "grace subtracts");
  assert(daysForInterest(5, 10) === 0, "within grace");
  assert(days360("2026-01-01", "2026-02-01") === 30, "30/360 month");

  // --- simple interest ------------------------------------------------------
  // $100.00 for 365 days at 5% (500 bps) actual/365 = $5.00
  const simpleYear = computeSimpleInterestMinor({
    principalMinor: 10000,
    annualRateBps: 500,
    days: 365,
    dayBase: 365,
  });
  assert(simpleYear === 500, `simple year got ${simpleYear}`);

  // $100.00 for 73 days at 5% = 10000 * 500 * 73 / (10000 * 365) = 100
  const simple73 = computeSimpleInterestMinor({
    principalMinor: 10000,
    annualRateBps: 500,
    days: 73,
    dayBase: 365,
  });
  assert(simple73 === 100, `simple 73d got ${simple73}`);

  assert(
    computeSimpleInterestMinor({
      principalMinor: 10000,
      annualRateBps: 500,
      days: 0,
      dayBase: 365,
    }) === 0,
    "zero days"
  );

  // --- compound interest (annual, 2 years of days) --------------------------
  const compound = computeCompoundInterestMinor({
    principalMinor: 10000,
    annualRateBps: 500,
    days: 730,
    dayBase: 365,
    frequency: "annual",
  });
  // Year1: 10000 * 0.05 = 500 → 10500; Year2: 10500 * 0.05 = 525 → interest 1025
  assert(compound === 1025, `compound 2y got ${compound}`);

  // --- payment allocation FIFO ----------------------------------------------
  const alloc = allocatePaymentsFifo({
    obligations: [
      { expenseId: "late", dueDateIso: "2026-01-01", netPrincipalMinor: 5000 },
      { expenseId: "early", dueDateIso: "2025-12-01", netPrincipalMinor: 5000 },
    ],
    payments: [
      {
        paymentId: "pay1",
        amountMinor: 6000,
        paidDateIso: "2026-02-01",
      },
    ],
  });
  assert(alloc.allocatedByExpense.get("early") === 5000, "FIFO oldest first");
  assert(alloc.allocatedByExpense.get("late") === 1000, "remainder to next");
  assert(alloc.residualMinor === 0, "no residual");
  assert(alloc.allocatedTotal === 6000, "allocated total");

  const overpay = allocatePaymentsFifo({
    obligations: [
      { expenseId: "a", dueDateIso: "2026-01-01", netPrincipalMinor: 1000 },
    ],
    payments: [{ paymentId: "p", amountMinor: 1500, paidDateIso: "2026-02-01" }],
  });
  assert(overpay.residualMinor === 500, "overpayment residual");

  // --- ledger: interest defaults not_applied --------------------------------
  const noInterest = buildFinancialReviewLedger({
    caseId: "case1",
    asOfDate: "2026-07-01",
    expenses: [
      expense({
        expenseId: "e1",
        principalMinor: 10000,
        dueDateIso: "2026-01-01",
      }),
    ],
    interestScenario: null,
  });
  assert(noInterest.interestStatus === "not_applied", "default not_applied");
  assert(noInterest.totals.interestMinor === 0, "zero interest");
  assert(noInterest.lineItems[0].balanceMinor === 10000, "full principal balance");

  const disabled = buildFinancialReviewLedger({
    caseId: "case1",
    asOfDate: "2026-07-01",
    expenses: [expense({ expenseId: "e1", dueDateIso: "2026-01-01" })],
    interestScenario: baseScenario({ status: "not_applied" }),
  });
  assert(disabled.interestStatus === "not_applied", "not_applied status ignored");
  assert(disabled.totals.interestMinor === 0, "no interest when not approved");

  // --- ledger: approved simple interest with grace + credits + payments -----
  const withInterest = buildFinancialReviewLedger({
    caseId: "case1",
    asOfDate: "2026-07-01",
    expenses: [
      expense({
        expenseId: "e1",
        principalMinor: 10500,
        creditsMinor: 500,
        paymentsMinor: 0,
        dueDateIso: "2026-01-01",
      }),
    ],
    interestScenario: baseScenario({
      gracePeriodDays: 10,
      annualRateBps: 500,
    }),
  });
  assert(withInterest.interestStatus === "applied", "applied when approved");
  assert(withInterest.lineItems[0].netPrincipalMinor === 10000, "net after credit");
  // days from 2026-01-01 to 2026-07-01 = 181; grace 10 → 171 interest days
  assert(withInterest.lineItems[0].daysOutstanding === 181, "days outstanding");
  assert(withInterest.lineItems[0].daysForInterest === 171, "days for interest");
  assert(withInterest.totals.interestMinor > 0, "interest accrued");
  assert(
    withInterest.totals.balanceMinor ===
      10000 + withInterest.totals.interestMinor,
    "balance = net + interest"
  );

  // Partial payment reduces interest base
  const partial = buildFinancialReviewLedger({
    caseId: "case1",
    asOfDate: "2026-07-01",
    expenses: [
      expense({
        expenseId: "e1",
        principalMinor: 10000,
        paymentsMinor: 4000,
        dueDateIso: "2026-01-01",
      }),
    ],
    interestScenario: baseScenario(),
  });
  assert(partial.lineItems[0].paymentsAllocatedMinor === 4000, "partial allocated");
  assert(partial.lineItems[0].balanceMinor < withInterest.lineItems[0].balanceMinor, "partial lowers balance");

  // Rounding reconciliation present
  assert(
    typeof withInterest.roundingReconciliation.residualMinor === "number",
    "reconciliation"
  );

  // Idempotency key stable for same inputs
  const again = buildFinancialReviewLedger({
    caseId: "case1",
    asOfDate: "2026-07-01",
    expenses: [
      expense({
        expenseId: "e1",
        principalMinor: 10500,
        creditsMinor: 500,
        dueDateIso: "2026-01-01",
      }),
    ],
    interestScenario: baseScenario({ gracePeriodDays: 10 }),
  });
  assert(
    again.idempotencyKey === withInterest.idempotencyKey,
    "stable idempotency key"
  );

  // --- affidavit worksheet --------------------------------------------------
  const worksheet = buildAffidavitWorksheet({
    worksheetId: "ws1",
    ledger: { ...withInterest, reviewId: "r1" },
  });
  assert(worksheet.pdfRendered === false, "pdf not rendered");
  assert(worksheet.sections.length >= 3, "sections present");
  assert(worksheet.disclaimer.includes("not fully rendered"), "disclaimer");
  assert(worksheet.totals.balanceMinor === withInterest.totals.balanceMinor, "totals");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "attorney_financial_review_selftest",
      simpleYear,
      compound2y: compound,
      sampleInterestMinor: withInterest.totals.interestMinor,
      sampleBalanceMinor: withInterest.totals.balanceMinor,
    })
  );
}

main();
