/**
 * Pure deterministic financial calculation engine (Phase 5).
 *
 * No Firestore / network / LLM. Integer minor units + basis points only.
 * Interest is computed only when an approved scenario is supplied; otherwise
 * interestStatus remains `not_applied` and interestMinor is 0.
 */

import { scale } from "../../finance/money";
import {
  AFFIDAVIT_DISCLAIMER,
  AFFIDAVIT_WORKSHEET_SCHEMA_VERSION,
  AffidavitWorksheetArtifact,
  buildIdempotencyKey,
  dayCountBase,
  daysForInterest,
  daysOutstanding,
  ExpenseMoneySnapshot,
  FINANCIAL_REVIEW_CALCULATION_VERSION,
  FINANCIAL_REVIEW_SCHEMA_VERSION,
  FinancialReviewLedger,
  FinancialReviewLineItem,
  FinancialReviewTotals,
  InterestApplicationStatus,
  InterestScenarioRule,
  RoundingReconciliation,
} from "./financial_review_models";

export interface PaymentAllocationInput {
  paymentId: string;
  amountMinor: number;
  /** ISO date used for FIFO ordering (paidAt / createdAt). */
  paidDateIso: string | null;
  expenseId?: string | null;
}

export interface BuildLedgerInput {
  caseId: string;
  asOfDate: string;
  expenses: ExpenseMoneySnapshot[];
  /** Optional global payments not already folded into expense.paymentsMinor. */
  unassignedPayments?: PaymentAllocationInput[];
  /**
   * Approved interest scenario, or null / not_applied / disabled → no interest.
   * Status must be `approved` for interest to apply.
   */
  interestScenario: InterestScenarioRule | null;
  reviewId?: string;
}

/** Half-up scale: amount * numerator / denominator in integer space. */
export function mulDivHalfUp(
  amountMinor: number,
  numerator: number,
  denominator: number
): number {
  return scale(amountMinor, numerator, denominator, "halfUp");
}

/**
 * Simple interest for `days` at annualRateBps under the day-count base.
 * interest = principal * rateBps * days / (10000 * dayBase)
 */
export function computeSimpleInterestMinor(params: {
  principalMinor: number;
  annualRateBps: number;
  days: number;
  dayBase: number;
}): number {
  const { principalMinor, annualRateBps, days, dayBase } = params;
  if (principalMinor <= 0 || annualRateBps <= 0 || days <= 0 || dayBase <= 0) {
    return 0;
  }
  return mulDivHalfUp(principalMinor, annualRateBps * days, 10000 * dayBase);
}

/**
 * Compound interest via discrete periods with half-up rounding each period.
 * Period rate = annualRateBps / periodsPerYear (in bps space via scale).
 */
export function computeCompoundInterestMinor(params: {
  principalMinor: number;
  annualRateBps: number;
  days: number;
  dayBase: number;
  frequency: "daily" | "monthly" | "annual";
}): number {
  const { principalMinor, annualRateBps, days, dayBase, frequency } = params;
  if (principalMinor <= 0 || annualRateBps <= 0 || days <= 0 || dayBase <= 0) {
    return 0;
  }

  const periodsPerYear =
    frequency === "daily" ? dayBase : frequency === "monthly" ? 12 : 1;
  const daysPerPeriod = Math.max(1, Math.floor(dayBase / periodsPerYear));
  const fullPeriods = Math.floor(days / daysPerPeriod);
  const leftoverDays = days - fullPeriods * daysPerPeriod;

  let balance = principalMinor;
  for (let i = 0; i < fullPeriods; i++) {
    // periodRate = annualRateBps / periodsPerYear in bps space
    balance += mulDivHalfUp(balance, annualRateBps, 10000 * periodsPerYear);
  }
  if (leftoverDays > 0) {
    balance += computeSimpleInterestMinor({
      principalMinor: balance,
      annualRateBps,
      days: leftoverDays,
      dayBase,
    });
  }
  return Math.max(0, balance - principalMinor);
}

export function computeInterestMinor(params: {
  principalMinor: number;
  days: number;
  scenario: InterestScenarioRule;
}): number {
  const dayBase = dayCountBase(params.scenario.dayCountConvention);
  if (params.scenario.method === "compound") {
    return computeCompoundInterestMinor({
      principalMinor: params.principalMinor,
      annualRateBps: params.scenario.annualRateBps,
      days: params.days,
      dayBase,
      frequency: params.scenario.compoundingFrequency,
    });
  }
  return computeSimpleInterestMinor({
    principalMinor: params.principalMinor,
    annualRateBps: params.scenario.annualRateBps,
    days: params.days,
    dayBase,
  });
}

function scenarioApplies(
  scenario: InterestScenarioRule | null
): scenario is InterestScenarioRule {
  return (
    scenario != null &&
    scenario.status === "approved" &&
    scenario.annualRateBps > 0
  );
}

/**
 * Allocate payment minors across obligations FIFO by due date (then expenseId).
 * Returns per-expense allocated amounts and residual unallocated payment total.
 */
export function allocatePaymentsFifo(params: {
  obligations: Array<{
    expenseId: string;
    dueDateIso: string | null;
    netPrincipalMinor: number;
  }>;
  payments: PaymentAllocationInput[];
}): {
  allocatedByExpense: Map<string, number>;
  allocatedTotal: number;
  residualMinor: number;
  sourcePaymentsMinor: number;
} {
  const allocatedByExpense = new Map<string, number>();
  for (const o of params.obligations) {
    allocatedByExpense.set(o.expenseId, 0);
  }

  const sortedObs = [...params.obligations].sort((a, b) => {
    const da = a.dueDateIso ?? "9999-99-99";
    const db = b.dueDateIso ?? "9999-99-99";
    if (da !== db) return da < db ? -1 : 1;
    return a.expenseId < b.expenseId ? -1 : a.expenseId > b.expenseId ? 1 : 0;
  });

  const remaining = new Map(
    sortedObs.map((o) => [o.expenseId, Math.max(0, o.netPrincipalMinor)])
  );

  const sortedPays = [...params.payments].sort((a, b) => {
    const da = a.paidDateIso ?? "0000-00-00";
    const db = b.paidDateIso ?? "0000-00-00";
    if (da !== db) return da < db ? -1 : 1;
    return a.paymentId < b.paymentId ? -1 : a.paymentId > b.paymentId ? 1 : 0;
  });

  let sourcePaymentsMinor = 0;
  let allocatedTotal = 0;

  for (const pay of sortedPays) {
    let left = Math.max(0, pay.amountMinor);
    sourcePaymentsMinor += Math.max(0, pay.amountMinor);
    if (left <= 0) continue;

    // Prefer matching expenseId when payment is expense-scoped.
    const order = pay.expenseId
      ? [
          ...sortedObs.filter((o) => o.expenseId === pay.expenseId),
          ...sortedObs.filter((o) => o.expenseId !== pay.expenseId),
        ]
      : sortedObs;

    for (const o of order) {
      if (left <= 0) break;
      const rem = remaining.get(o.expenseId) ?? 0;
      if (rem <= 0) continue;
      const take = Math.min(rem, left);
      remaining.set(o.expenseId, rem - take);
      allocatedByExpense.set(
        o.expenseId,
        (allocatedByExpense.get(o.expenseId) ?? 0) + take
      );
      allocatedTotal += take;
      left -= take;
    }
  }

  return {
    allocatedByExpense,
    allocatedTotal,
    residualMinor: sourcePaymentsMinor - allocatedTotal,
    sourcePaymentsMinor,
  };
}

function sumLineTotals(lines: FinancialReviewLineItem[]): FinancialReviewTotals {
  return {
    principalMinor: lines.reduce((s, l) => s + l.principalMinor, 0),
    creditsMinor: lines.reduce((s, l) => s + l.creditsMinor, 0),
    paymentsMinor: lines.reduce((s, l) => s + l.paymentsAllocatedMinor, 0),
    interestMinor: lines.reduce((s, l) => s + l.interestMinor, 0),
    balanceMinor: lines.reduce((s, l) => s + l.balanceMinor, 0),
    lineCount: lines.length,
  };
}

/**
 * Build a deterministic Financial Review Ledger from expense snapshots.
 * Source expense/payment documents are not modified.
 */
export function buildFinancialReviewLedger(
  input: BuildLedgerInput
): FinancialReviewLedger {
  const applyInterest = scenarioApplies(input.interestScenario);
  const convention = input.interestScenario?.dayCountConvention ?? "actual_365";
  const grace = input.interestScenario?.gracePeriodDays ?? 0;

  // Pre-net each expense: principal - credits (floor at 0).
  const obligations = input.expenses.map((e) => {
    const net = Math.max(0, e.principalMinor - e.creditsMinor);
    return {
      expenseId: e.expenseId,
      dueDateIso: e.dueDateIso,
      netPrincipalMinor: net,
      snapshot: e,
    };
  });

  // Payments already attributed on expenses + optional unassigned pool.
  const expenseScopedPayments: PaymentAllocationInput[] = [];
  for (const e of input.expenses) {
    if (e.paymentsMinor > 0) {
      expenseScopedPayments.push({
        paymentId: `expense_attr_${e.expenseId}`,
        amountMinor: e.paymentsMinor,
        paidDateIso: e.expenseDateIso,
        expenseId: e.expenseId,
      });
    }
  }
  const allPayments = [
    ...expenseScopedPayments,
    ...(input.unassignedPayments ?? []),
  ];

  const allocation = allocatePaymentsFifo({
    obligations: obligations.map((o) => ({
      expenseId: o.expenseId,
      dueDateIso: o.dueDateIso,
      netPrincipalMinor: o.netPrincipalMinor,
    })),
    payments: allPayments,
  });

  const interestStatus: InterestApplicationStatus = applyInterest
    ? "applied"
    : "not_applied";

  const lineItems: FinancialReviewLineItem[] = obligations.map((o) => {
    const allocated = allocation.allocatedByExpense.get(o.expenseId) ?? 0;
    const netAfterPay = Math.max(0, o.netPrincipalMinor - allocated);
    const outstanding = daysOutstanding(o.dueDateIso, input.asOfDate, convention);
    const interestDays = applyInterest
      ? daysForInterest(outstanding, grace)
      : 0;
    const interestMinor =
      applyInterest && netAfterPay > 0 && interestDays > 0
        ? computeInterestMinor({
            principalMinor: netAfterPay,
            days: interestDays,
            scenario: input.interestScenario!,
          })
        : 0;
    const balanceMinor = netAfterPay + interestMinor;

    return {
      expenseId: o.expenseId,
      expensePath: o.snapshot.expensePath,
      description: o.snapshot.description,
      status: o.snapshot.status,
      currency: o.snapshot.currency,
      principalMinor: o.snapshot.principalMinor,
      creditsMinor: o.snapshot.creditsMinor,
      paymentsAllocatedMinor: allocated,
      netPrincipalMinor: o.netPrincipalMinor,
      dueDateIso: o.dueDateIso,
      daysOutstanding: outstanding,
      daysForInterest: interestDays,
      interestMinor,
      balanceMinor,
      interestStatus,
      paymentIds: o.snapshot.paymentIds,
    };
  });

  // Stable sort: dueDate then expenseId
  lineItems.sort((a, b) => {
    const da = a.dueDateIso ?? "9999-99-99";
    const db = b.dueDateIso ?? "9999-99-99";
    if (da !== db) return da < db ? -1 : 1;
    return a.expenseId < b.expenseId ? -1 : a.expenseId > b.expenseId ? 1 : 0;
  });

  const totals = sumLineTotals(lineItems);
  const reconciliation: RoundingReconciliation = {
    sourcePaymentsMinor: allocation.sourcePaymentsMinor,
    allocatedPaymentsMinor: allocation.allocatedTotal,
    residualMinor: allocation.residualMinor,
    note:
      allocation.residualMinor === 0
        ? "Payments fully allocated to obligations."
        : "Residual payment amount could not be applied to remaining principal (overpayment or unmatched).",
  };

  const fingerprint = lineItems
    .map(
      (l) =>
        `${l.expenseId}:${l.principalMinor}:${l.creditsMinor}:${l.paymentsAllocatedMinor}`
    )
    .join(",");

  const interestScenarioId =
    applyInterest && input.interestScenario
      ? input.interestScenario.scenarioId
      : null;

  return {
    reviewId: input.reviewId ?? "",
    caseId: input.caseId,
    asOfDate: input.asOfDate,
    currency: lineItems[0]?.currency ?? "USD",
    interestScenarioId,
    interestStatus,
    interestMethod: applyInterest ? input.interestScenario!.method : null,
    annualRateBps: applyInterest ? input.interestScenario!.annualRateBps : null,
    calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
    schemaVersion: FINANCIAL_REVIEW_SCHEMA_VERSION,
    lineItems,
    totals,
    roundingReconciliation: reconciliation,
    idempotencyKey: buildIdempotencyKey({
      caseId: input.caseId,
      asOfDate: input.asOfDate,
      interestScenarioId,
      calculationVersion: FINANCIAL_REVIEW_CALCULATION_VERSION,
      expenseFingerprint: fingerprint || "empty",
    }),
  };
}

/** Build Proposed Financial Affidavit Worksheet structured artifact (no PDF bytes). */
export function buildAffidavitWorksheet(params: {
  worksheetId: string;
  ledger: FinancialReviewLedger;
}): AffidavitWorksheetArtifact {
  const { ledger, worksheetId } = params;
  const currency = ledger.currency;

  const obligationRows = ledger.lineItems.map((l) => ({
    label: l.description,
    amountMinor: l.netPrincipalMinor,
    currency: l.currency,
    note: l.dueDateIso ? `Due ${l.dueDateIso}` : undefined,
    expenseId: l.expenseId,
  }));

  const paymentRows = ledger.lineItems
    .filter((l) => l.paymentsAllocatedMinor > 0)
    .map((l) => ({
      label: `Payments allocated — ${l.description}`,
      amountMinor: l.paymentsAllocatedMinor,
      currency: l.currency,
      expenseId: l.expenseId,
    }));

  const interestRows =
    ledger.interestStatus === "applied"
      ? ledger.lineItems
          .filter((l) => l.interestMinor > 0)
          .map((l) => ({
            label: `Interest — ${l.description}`,
            amountMinor: l.interestMinor,
            currency: l.currency,
            note: `${l.daysForInterest} interest days`,
            expenseId: l.expenseId,
          }))
      : [
          {
            label: "Interest",
            amountMinor: 0,
            currency,
            note: "Status: not_applied (no attorney-approved scenario applied)",
          },
        ];

  return {
    worksheetId,
    caseId: ledger.caseId,
    reviewId: ledger.reviewId,
    schemaVersion: AFFIDAVIT_WORKSHEET_SCHEMA_VERSION,
    calculationVersion: ledger.calculationVersion,
    sections: [
      {
        key: "obligations",
        title: "Reimbursement obligations (net of credits)",
        rows: obligationRows,
      },
      {
        key: "payments_credits",
        title: "Payments allocated",
        rows: paymentRows,
      },
      {
        key: "interest",
        title: "Interest scenarios",
        rows: interestRows,
      },
      {
        key: "summary",
        title: "Summary",
        rows: [
          {
            label: "Total principal",
            amountMinor: ledger.totals.principalMinor,
            currency,
          },
          {
            label: "Total credits",
            amountMinor: ledger.totals.creditsMinor,
            currency,
          },
          {
            label: "Total payments",
            amountMinor: ledger.totals.paymentsMinor,
            currency,
          },
          {
            label: "Total interest",
            amountMinor: ledger.totals.interestMinor,
            currency,
          },
          {
            label: "Total balance due",
            amountMinor: ledger.totals.balanceMinor,
            currency,
          },
        ],
      },
    ],
    totals: ledger.totals,
    disclaimer: AFFIDAVIT_DISCLAIMER,
    pdfRendered: false,
    exportFormat: "structured_json_manifest",
  };
}
