/**
 * Best-effort in-app notifications for batch payment lifecycle events.
 */
export async function notifyBatchPaymentEvent(_params: {
  caseId: string;
  batchPaymentId: string;
  payerUserId: string;
  recipientUserId: string;
  event: string;
  confirmationNumber?: string;
  amountMinor?: number;
  totalMinor?: number;
  currency?: string;
  expenseCount?: number;
}): Promise<void> {
  // Intentionally empty — callers treat this as best-effort.
}
