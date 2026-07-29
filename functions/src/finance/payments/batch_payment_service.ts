/**
 * Shared batch payment loaders + reservation helpers.
 */

import { FieldValue, Firestore, type DocumentReference, type Transaction } from "firebase-admin/firestore";

import { moneyMap } from "../money";
import {
  evaluateExpenseEligibility,
  ExpenseEligibilityInput,
  validateAllocationAmount,
} from "./batch_eligibility";
import {
  BATCH_FINANCE_SCHEMA_VERSION,
  BATCH_METADATA_VERSION,
  EligibleExpenseSnapshot,
} from "./batch_models";
import { nextRemainingBalance, settlementFromRemaining } from "./remaining_balance";

export type LoadedExpenseLine = {
  expenseId: string;
  expenseRef: DocumentReference;
  expense: Record<string, unknown>;
  snapshot: EligibleExpenseSnapshot;
  amountAllocatedMinor: number;
  activeReqId: string;
  reqRef: DocumentReference | null;
};

function moneyMinor(raw: unknown): number {
  if (!raw || typeof raw !== "object") return 0;
  const m = raw as Record<string, unknown>;
  return typeof m.amountMinor === "number" ? m.amountMinor : 0;
}

function moneyCurrency(raw: unknown, fallback: string): string {
  if (!raw || typeof raw !== "object") return fallback;
  const m = raw as Record<string, unknown>;
  return String(m.currency ?? fallback).toUpperCase();
}

export async function loadExpenseEligibilityInput(
  db: Firestore,
  caseId: string,
  expenseId: string
): Promise<ExpenseEligibilityInput | null> {
  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const snap = await expenseRef.get();
  if (!snap.exists) return null;
  const expense = snap.data() as Record<string, unknown>;

  const activeReqId = String(expense.activeReimbursementRequestId ?? "");
  let remainingMinor = moneyMinor(expense.remainingBalance);
  let currency = String(expense.currency ?? "USD").toUpperCase();
  let originalMinor = moneyMinor(expense.totalAmount) || moneyMinor(expense.amount);
  let payerShareMinor = 0;
  let approvedMinor = 0;

  if (activeReqId) {
    const reqSnap = await expenseRef
      .collection("reimbursementRequests")
      .doc(activeReqId)
      .get();
    const req = reqSnap.data() as Record<string, unknown> | undefined;
    if (req) {
      remainingMinor =
        moneyMinor(req.remainingBalance) ||
        moneyMinor(req.approvedAmount) ||
        moneyMinor(req.amountRequested) ||
        remainingMinor;
      currency = moneyCurrency(
        req.remainingBalance ?? req.approvedAmount ?? req.amountRequested,
        currency
      );
      approvedMinor = moneyMinor(req.approvedAmount) || moneyMinor(req.amountRequested);
      payerShareMinor = approvedMinor || remainingMinor;
      originalMinor =
        moneyMinor(req.amountRequested) || originalMinor || payerShareMinor;
    }
  }

  if (!payerShareMinor) payerShareMinor = remainingMinor;
  const previouslyPaid = Math.max(0, payerShareMinor - remainingMinor);

  const docsSnap = await expenseRef.collection("documents").limit(1).get();
  const hasReceipt =
    docsSnap.size > 0 ||
    !!expense.receiptStoragePath ||
    !!expense.primaryDocumentId;

  return {
    expenseId,
    schemaVersion: Number(expense.schemaVersion ?? 0),
    requestStatus: String(expense.requestStatus ?? ""),
    settlementStatus: String(expense.settlementStatus ?? ""),
    createdByUserId: String(
      expense.createdByUserId ?? expense.createdBy ?? ""
    ),
    currency,
    deleted: expense.deleted === true,
    archived: expense.archived === true,
    activePaymentReservationBatchId:
      (expense.activePaymentReservationBatchId as string | null | undefined) ??
      null,
    remainingBalanceMinor: remainingMinor,
    originalAmountMinor: originalMinor || payerShareMinor,
    payerShareMinor,
    amountPreviouslyPaidMinor: previouslyPaid,
    title: String(expense.title ?? expense.description ?? "Expense"),
    category: expense.category != null ? String(expense.category) : null,
    childId: expense.childId != null ? String(expense.childId) : null,
    receiptId:
      expense.primaryDocumentId != null
        ? String(expense.primaryDocumentId)
        : expense.receiptId != null
          ? String(expense.receiptId)
          : null,
    dueDate: expense.dueDate != null ? String(expense.dueDate) : null,
    hasReceipt,
  };
}

export async function resolveBatchLines(params: {
  db: Firestore;
  caseId: string;
  payerUserId: string;
  lines: Array<{ expenseId: string; amountAllocatedMinor?: number }>;
  allowBatchId?: string | null;
}): Promise<{
  lines: LoadedExpenseLine[];
  removed: Array<{ expenseId: string; reason: string; code: string }>;
  payeeUserId: string;
  currency: string;
  subtotalMinor: number;
}> {
  const removed: Array<{ expenseId: string; reason: string; code: string }> = [];
  const loaded: LoadedExpenseLine[] = [];
  let payeeUserId: string | null = null;
  let currency: string | null = null;

  const seen = new Set<string>();
  for (const line of params.lines) {
    const expenseId = String(line.expenseId ?? "").trim();
    if (!expenseId || seen.has(expenseId)) {
      if (expenseId && seen.has(expenseId)) {
        removed.push({
          expenseId,
          code: "amount",
          reason: "Duplicate expense in batch.",
        });
      }
      continue;
    }
    seen.add(expenseId);

    const input = await loadExpenseEligibilityInput(
      params.db,
      params.caseId,
      expenseId
    );
    if (!input) {
      removed.push({
        expenseId,
        code: "not_found",
        reason: "Expense not found.",
      });
      continue;
    }

    const evalResult = evaluateExpenseEligibility({
      expense: input,
      payerUserId: params.payerUserId,
      expectedPayeeUserId: payeeUserId,
      expectedCurrency: currency,
      allowBatchId: params.allowBatchId,
    });
    if (!evalResult.ok) {
      removed.push(evalResult.failure);
      continue;
    }

    const amount =
      typeof line.amountAllocatedMinor === "number"
        ? line.amountAllocatedMinor
        : evalResult.snapshot.remainingBalanceMinor;
    const amountError = validateAllocationAmount(
      evalResult.snapshot.remainingBalanceMinor,
      amount
    );
    if (amountError) {
      removed.push({ expenseId, code: "amount", reason: amountError });
      continue;
    }

    if (!payeeUserId) payeeUserId = evalResult.snapshot.payeeUserId;
    if (!currency) currency = evalResult.snapshot.currency;

    const expenseRef = params.db
      .collection("cases")
      .doc(params.caseId)
      .collection("expenses")
      .doc(expenseId);
    const expenseSnap = await expenseRef.get();
    const expense = expenseSnap.data() as Record<string, unknown>;
    const activeReqId = String(expense.activeReimbursementRequestId ?? "");

    loaded.push({
      expenseId,
      expenseRef,
      expense,
      snapshot: evalResult.snapshot,
      amountAllocatedMinor: amount,
      activeReqId,
      reqRef: activeReqId
        ? expenseRef.collection("reimbursementRequests").doc(activeReqId)
        : null,
    });
  }

  if (!loaded.length) {
    return {
      lines: [],
      removed,
      payeeUserId: payeeUserId ?? "",
      currency: currency ?? "USD",
      subtotalMinor: 0,
    };
  }

  const subtotalMinor = loaded.reduce((s, l) => s + l.amountAllocatedMinor, 0);
  return {
    lines: loaded,
    removed,
    payeeUserId: payeeUserId!,
    currency: currency!,
    subtotalMinor,
  };
}

export async function writeBatchAuditEvent(params: {
  batchRef: DocumentReference;
  eventType: string;
  actorUserId: string;
  metadata?: Record<string, unknown>;
  displayDescription?: string;
}): Promise<void> {
  await params.batchRef.collection("auditEvents").add({
    schemaVersion: BATCH_FINANCE_SCHEMA_VERSION,
    eventType: params.eventType,
    actorUserId: params.actorUserId,
    serverTimestamp: FieldValue.serverTimestamp(),
    displayDescription: params.displayDescription ?? params.eventType,
    metadata: params.metadata ?? {},
  });
}

export function buildBatchDocFields(params: {
  caseId: string;
  payerUserId: string;
  recipientUserId: string;
  currency: string;
  subtotalMinor: number;
  processingFeeMinor: number;
  status: string;
  selectedExpenseCount: number;
  allocationMethod: string;
  idempotencyKey: string;
  source: string;
  rynoAssisted: boolean;
  appVersion?: string | null;
  confirmationNumber?: string | null;
}): Record<string, unknown> {
  const totalChargedMinor = params.subtotalMinor + params.processingFeeMinor;
  return {
    schemaVersion: BATCH_FINANCE_SCHEMA_VERSION,
    metadataVersion: BATCH_METADATA_VERSION,
    caseId: params.caseId,
    householdId: params.caseId,
    payerUserId: params.payerUserId,
    recipientUserId: params.recipientUserId,
    currency: params.currency,
    subtotal: moneyMap(params.subtotalMinor, params.currency),
    processingFee: moneyMap(params.processingFeeMinor, params.currency),
    totalCharged: moneyMap(totalChargedMinor, params.currency),
    status: params.status,
    paymentProvider: "stripe",
    providerPaymentIntentId: null,
    providerTransferId: null,
    providerCheckoutSessionId: null,
    selectedExpenseCount: params.selectedExpenseCount,
    allocationMethod: params.allocationMethod,
    idempotencyKey: params.idempotencyKey,
    createdBy: params.payerUserId,
    source: params.source,
    rynoAssisted: params.rynoAssisted,
    appVersion: params.appVersion ?? null,
    confirmationNumber: params.confirmationNumber ?? null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    confirmedAt: null,
    completedAt: null,
    failedAt: null,
    canceledAt: null,
  };
}

export function allocationDocFromLine(
  line: LoadedExpenseLine,
  batchPaymentId: string,
  caseId: string
): Record<string, unknown> {
  const s = line.snapshot;
  return {
    schemaVersion: BATCH_FINANCE_SCHEMA_VERSION,
    batchPaymentId,
    caseId,
    expenseId: line.expenseId,
    receiptId: s.receiptId,
    childId: s.childId,
    title: s.title,
    category: s.category,
    originalExpenseAmount: moneyMap(s.originalExpenseAmountMinor, s.currency),
    payerShare: moneyMap(s.payerShareMinor, s.currency),
    amountPreviouslyPaid: moneyMap(s.amountPreviouslyPaidMinor, s.currency),
    amountAllocated: moneyMap(line.amountAllocatedMinor, s.currency),
    remainingBalanceBefore: moneyMap(s.remainingBalanceMinor, s.currency),
    remainingBalanceAfter: moneyMap(
      s.remainingBalanceMinor - line.amountAllocatedMinor,
      s.currency
    ),
    allocationStatus: "pending",
    createdAt: FieldValue.serverTimestamp(),
    completedAt: null,
  };
}

/**
 * Applies successful allocation to one expense inside a transaction callback context.
 * Throws on overpayment so the batch can enter reconciliation_required.
 */
export async function applyAllocationInTransaction(params: {
  tx: Transaction;
  line: {
    expenseRef: DocumentReference;
    expense: Record<string, unknown>;
    amountAllocatedMinor: number;
    activeReqId: string;
    currency: string;
    allocationRef: DocumentReference;
    paymentRef: DocumentReference;
  };
  caseId: string;
  batchPaymentId: string;
  payerUserId: string;
  payeeUserId: string;
  providerPaymentIntentId: string;
  sessionId: string;
}): Promise<{ remainingAfter: number }> {
  const {
    tx,
    line,
    caseId,
    batchPaymentId,
    payerUserId,
    payeeUserId,
    providerPaymentIntentId,
    sessionId,
  } = params;
  const expenseSnap = await tx.get(line.expenseRef);
  if (!expenseSnap.exists) {
    throw new Error(`expense_missing:${line.expenseRef.id}`);
  }
  const expense = expenseSnap.data() as Record<string, unknown>;
  const activeReqId = String(
    expense.activeReimbursementRequestId ?? line.activeReqId ?? ""
  );
  let remaining = 0;
  if (activeReqId) {
    const reqRef = line.expenseRef
      .collection("reimbursementRequests")
      .doc(activeReqId);
    const reqSnap = await tx.get(reqRef);
    const req = reqSnap.data() as Record<string, unknown> | undefined;
    const rem = req?.remainingBalance as { amountMinor?: number } | undefined;
    remaining =
      typeof rem?.amountMinor === "number" ? rem.amountMinor : line.amountAllocatedMinor;
    const nextRemaining = nextRemainingBalance(
      remaining,
      line.amountAllocatedMinor
    );
    const settlement = settlementFromRemaining(nextRemaining);
    tx.set(
      reqRef,
      {
        remainingBalance: moneyMap(nextRemaining, line.currency),
        requestStatus: settlement,
        settlementStatus: settlement,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    remaining = nextRemaining;
  } else {
    remaining = nextRemainingBalance(
      moneyMinor(expense.remainingBalance) || line.amountAllocatedMinor,
      line.amountAllocatedMinor
    );
  }

  const settlement = settlementFromRemaining(remaining);
  tx.set(
    line.expenseRef,
    {
      requestStatus: settlement,
      settlementStatus: settlement,
      remainingBalance: moneyMap(remaining, line.currency),
      paid: remaining === 0,
      status: remaining === 0 ? "paid" : "pending",
      activePaymentReservationBatchId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  tx.set(
    line.allocationRef,
    {
      allocationStatus: "allocated",
      remainingBalanceAfter: moneyMap(remaining, line.currency),
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  tx.set(line.paymentRef, {
    schemaVersion: BATCH_FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId: line.expenseRef.id,
    batchPaymentId,
    payerUserId,
    payeeUserId,
    amount: moneyMap(line.amountAllocatedMinor, line.currency),
    status: "paid",
    provider: "stripe",
    providerPaymentId: sessionId,
    providerPaymentIntentId,
    webhookConfirmedAt: FieldValue.serverTimestamp(),
    paidAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const timelineRef = line.expenseRef.collection("timeline").doc();
  tx.set(timelineRef, {
    schemaVersion: BATCH_FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId: line.expenseRef.id,
    eventType:
      remaining === 0 ? "payment_completed" : "partial_payment_completed",
    actorUserId: "stripe_webhook",
    serverTimestamp: FieldValue.serverTimestamp(),
    relatedRecordId: batchPaymentId,
    previousRequestStatus: String(expense.requestStatus ?? ""),
    newRequestStatus: settlement,
    previousSettlementStatus: String(expense.settlementStatus ?? ""),
    newSettlementStatus: settlement,
    auditReference: `expense:${line.expenseRef.id}:batch:${batchPaymentId}:webhook`,
    displayDescription:
      remaining === 0
        ? "Batch payment completed"
        : "Batch partial payment completed",
    metadata: {
      amountMinor: line.amountAllocatedMinor,
      currency: line.currency,
      batchPaymentId,
      sessionId,
    },
  });

  return { remainingAfter: remaining };
}

export function makeConfirmationNumber(batchId: string): string {
  const tail = batchId.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase();
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `PL-BP-${day}-${tail}`;
}
