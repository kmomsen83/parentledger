/**
 * Pure eligibility helpers for batch receipt payments.
 * Server recalculates; clients use the same rules for optimistic UX only.
 */

import {
  BATCH_PAYABLE_REQUEST_STATUSES,
  EligibleExpenseSnapshot,
} from "./batch_models";

const INELIGIBLE_STATUSES = new Set([
  "draft",
  "submitted",
  "delivered",
  "viewed",
  "needs_information",
  "countered",
  "declined",
  "disputed",
  "canceled",
  "refunded",
  "payment_failed",
  "chargeback_review",
  "archived",
  "paid",
  "payment_pending",
]);

export type EligibilityFailure = {
  expenseId: string;
  reason: string;
  code:
    | "not_found"
    | "wrong_schema"
    | "status"
    | "no_balance"
    | "wrong_payee"
    | "currency"
    | "self_pay"
    | "reserved"
    | "deleted"
    | "not_payer"
    | "amount";
};

export type ExpenseEligibilityInput = {
  expenseId: string;
  schemaVersion?: number;
  requestStatus?: string;
  settlementStatus?: string;
  createdByUserId?: string;
  currency?: string;
  deleted?: boolean;
  archived?: boolean;
  activePaymentReservationBatchId?: string | null;
  remainingBalanceMinor?: number;
  originalAmountMinor?: number;
  payerShareMinor?: number;
  amountPreviouslyPaidMinor?: number;
  title?: string;
  category?: string | null;
  childId?: string | null;
  receiptId?: string | null;
  dueDate?: string | null;
  hasReceipt?: boolean;
};

export function isPayableRequestStatus(status: string): boolean {
  return (BATCH_PAYABLE_REQUEST_STATUSES as readonly string[]).includes(status);
}

/**
 * Evaluates a single expense for the payer. Does not check household membership.
 */
export function evaluateExpenseEligibility(params: {
  expense: ExpenseEligibilityInput;
  payerUserId: string;
  expectedPayeeUserId?: string | null;
  expectedCurrency?: string | null;
  allowBatchId?: string | null;
}): { ok: true; snapshot: EligibleExpenseSnapshot } | { ok: false; failure: EligibilityFailure } {
  const { expense, payerUserId } = params;
  const expenseId = expense.expenseId;

  if (expense.deleted === true) {
    return {
      ok: false,
      failure: { expenseId, code: "deleted", reason: "Expense was deleted." },
    };
  }
  if (expense.archived === true || expense.requestStatus === "archived") {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "status",
        reason: "Expense is archived.",
      },
    };
  }
  if ((expense.schemaVersion ?? 0) < 1) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "wrong_schema",
        reason: "Not a schema-v1 finance expense.",
      },
    };
  }

  const requestStatus = String(expense.requestStatus ?? "");
  const reservedByThisBatch =
    !!params.allowBatchId &&
    (expense.activePaymentReservationBatchId ?? null) === params.allowBatchId;

  if (reservedByThisBatch && requestStatus === "payment_pending") {
    // Still payable within the reserving batch.
  } else if (
    INELIGIBLE_STATUSES.has(requestStatus) ||
    !isPayableRequestStatus(requestStatus)
  ) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "status",
        reason: `Expense status "${requestStatus || "unknown"}" is not payable in a batch.`,
      },
    };
  }

  const reservation = expense.activePaymentReservationBatchId ?? null;
  if (reservation && reservation !== (params.allowBatchId ?? null)) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "reserved",
        reason: "Expense is reserved by another payment in progress.",
      },
    };
  }

  const payeeUserId = String(expense.createdByUserId ?? "");
  if (!payeeUserId) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "wrong_payee",
        reason: "Expense has no recipient.",
      },
    };
  }
  if (payeeUserId === payerUserId) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "self_pay",
        reason: "You cannot pay your own reimbursement request.",
      },
    };
  }
  if (params.expectedPayeeUserId && payeeUserId !== params.expectedPayeeUserId) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "wrong_payee",
        reason: "All expenses in a batch must share the same recipient.",
      },
    };
  }

  const currency = String(expense.currency ?? "USD").toUpperCase();
  if (params.expectedCurrency && currency !== params.expectedCurrency.toUpperCase()) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "currency",
        reason: "All expenses in a batch must use the same currency.",
      },
    };
  }

  const remaining = expense.remainingBalanceMinor ?? 0;
  if (!Number.isInteger(remaining) || remaining <= 0) {
    return {
      ok: false,
      failure: {
        expenseId,
        code: "no_balance",
        reason: "Nothing remaining to pay.",
      },
    };
  }

  const original = expense.originalAmountMinor ?? remaining;
  const payerShare = expense.payerShareMinor ?? remaining;
  const previouslyPaid = Math.max(
    0,
    (expense.amountPreviouslyPaidMinor ?? payerShare - remaining)
  );

  return {
    ok: true,
    snapshot: {
      expenseId,
      receiptId: expense.receiptId ?? null,
      childId: expense.childId ?? null,
      title: expense.title ?? "Expense",
      category: expense.category ?? null,
      currency,
      originalExpenseAmountMinor: original,
      payerShareMinor: payerShare,
      amountPreviouslyPaidMinor: previouslyPaid,
      remainingBalanceMinor: remaining,
      dueDate: expense.dueDate ?? null,
      requestStatus,
      payeeUserId,
      hasReceipt: expense.hasReceipt === true || !!expense.receiptId,
    },
  };
}

/**
 * Validates a set of expenses for one batch: same payee + currency, all eligible.
 */
export function evaluateBatchEligibility(params: {
  expenses: ExpenseEligibilityInput[];
  payerUserId: string;
  allowBatchId?: string | null;
}): {
  eligible: EligibleExpenseSnapshot[];
  removed: EligibilityFailure[];
  payeeUserId: string | null;
  currency: string | null;
} {
  const removed: EligibilityFailure[] = [];
  const eligible: EligibleExpenseSnapshot[] = [];
  let payeeUserId: string | null = null;
  let currency: string | null = null;

  for (const expense of params.expenses) {
    const result = evaluateExpenseEligibility({
      expense,
      payerUserId: params.payerUserId,
      expectedPayeeUserId: payeeUserId,
      expectedCurrency: currency,
      allowBatchId: params.allowBatchId,
    });
    if (!result.ok) {
      removed.push(result.failure);
      continue;
    }
    if (!payeeUserId) payeeUserId = result.snapshot.payeeUserId;
    if (!currency) currency = result.snapshot.currency;
    eligible.push(result.snapshot);
  }

  return { eligible, removed, payeeUserId, currency };
}

export function validateAllocationAmount(
  remainingMinor: number,
  amountAllocatedMinor: number
): string | null {
  if (!Number.isInteger(amountAllocatedMinor) || amountAllocatedMinor <= 0) {
    return "Allocation must be a positive integer amount.";
  }
  if (amountAllocatedMinor > remainingMinor) {
    return "Allocation cannot exceed remaining balance.";
  }
  return null;
}
