/**
 * Batch receipt payment statuses and friendly labels.
 * One Stripe Checkout charge → N ledger allocations.
 */

export const BATCH_PAYMENT_STATUSES = [
  "draft",
  "reserved",
  "awaiting_payment",
  "processing",
  "paid",
  "partially_allocated",
  "failed",
  "canceled",
  "refunded",
  "partially_refunded",
  "disputed",
  "reconciliation_required",
] as const;

export type BatchPaymentStatus = (typeof BATCH_PAYMENT_STATUSES)[number];

export const BATCH_STATUS_LABELS: Record<BatchPaymentStatus, string> = {
  draft: "Draft",
  reserved: "Reserved",
  awaiting_payment: "Awaiting payment",
  processing: "Processing",
  paid: "Paid",
  partially_allocated: "Partially allocated",
  failed: "Failed",
  canceled: "Canceled",
  refunded: "Refunded",
  partially_refunded: "Partially refunded",
  disputed: "Disputed",
  reconciliation_required: "Needs reconciliation",
};

export const ALLOCATION_STATUSES = [
  "pending",
  "reserved",
  "allocated",
  "failed",
  "refunded",
  "partially_refunded",
  "disputed",
] as const;

export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

/** Expense requestStatus values that may be payable in a batch (before reservation). */
export const BATCH_PAYABLE_REQUEST_STATUSES = [
  "approved",
  "partially_approved",
  "partially_paid",
] as const;

export const BATCH_METADATA_VERSION = 1;
export const BATCH_FINANCE_SCHEMA_VERSION = 1;

export type EligibleExpenseSnapshot = {
  expenseId: string;
  receiptId: string | null;
  childId: string | null;
  title: string;
  category: string | null;
  currency: string;
  originalExpenseAmountMinor: number;
  payerShareMinor: number;
  amountPreviouslyPaidMinor: number;
  remainingBalanceMinor: number;
  dueDate: string | null;
  requestStatus: string;
  payeeUserId: string;
  hasReceipt: boolean;
};

export type BatchLineInput = {
  expenseId: string;
  /** Defaults to full remaining when omitted. */
  amountAllocatedMinor?: number;
};

export function friendlyBatchStatus(status: string): string {
  if ((BATCH_PAYMENT_STATUSES as readonly string[]).includes(status)) {
    return BATCH_STATUS_LABELS[status as BatchPaymentStatus];
  }
  return status;
}
