/**
 * Batch receipt payment callables — create draft, confirm checkout, list eligible,
 * export summary, cancel reservation, admin adjustment.
 */

import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../../callable_auth";
import { assertCaseMember, commitCaseLedgerEvent } from "../../case_event_ledger";
import { db } from "../../firebase_init";
import { assertFinancialExpensesEnabled, isFeatureFlagEnabled } from "../feature_flags";
import { assertAnyPaymentsEnabled, financeLog } from "../guards";
import { moneyMap } from "../money";
import {
  allocationDocFromLine,
  buildBatchDocFields,
  loadExpenseEligibilityInput,
  makeConfirmationNumber,
  resolveBatchLines,
  writeBatchAuditEvent,
} from "./batch_payment_service";
import { evaluateExpenseEligibility } from "./batch_eligibility";
import { friendlyBatchStatus } from "./batch_models";
import { getPaymentProvider } from "./stripe_provider";

const MAX_BATCH_LINES = 40;

async function assertParent(uid: string): Promise<void> {
  const snap = await db.collection("users").doc(uid).get();
  if (String(snap.data()?.role ?? "parent").toLowerCase() === "attorney") {
    throw new HttpsError("permission-denied", "Attorneys cannot process payments.");
  }
}

async function assertBatchPaymentsEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("batch_receipt_payments_v1"))) {
    throw new HttpsError(
      "failed-precondition",
      "Batch receipt payments are not enabled."
    );
  }
}

function parseLines(raw: unknown): Array<{
  expenseId: string;
  amountAllocatedMinor?: number;
}> {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpsError("invalid-argument", "lines must be a non-empty array.");
  }
  if (raw.length > MAX_BATCH_LINES) {
    throw new HttpsError(
      "invalid-argument",
      `A batch may include at most ${MAX_BATCH_LINES} expenses.`
    );
  }
  return raw.map((item) => {
    const o = (item ?? {}) as Record<string, unknown>;
    const expenseId = String(o.expenseId ?? "").trim();
    const amountAllocatedMinor =
      typeof o.amountAllocatedMinor === "number" &&
      Number.isInteger(o.amountAllocatedMinor)
        ? o.amountAllocatedMinor
        : undefined;
    return { expenseId, amountAllocatedMinor };
  });
}

/** Lists expenses the current user may include in a batch payment. */
export const listEligibleBatchExpenses = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();
  await assertBatchPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  if (!caseId) throw new HttpsError("invalid-argument", "caseId is required.");
  await assertCaseMember(caseId, uid);

  const limit = Math.min(
    100,
    Math.max(1, typeof data.limit === "number" ? data.limit : 50)
  );
  const expensesSnap = await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .orderBy("createdAt", "desc")
    .limit(200)
    .get();

  const eligible = [];
  for (const doc of expensesSnap.docs) {
    if (eligible.length >= limit) break;
    const input = await loadExpenseEligibilityInput(db, caseId, doc.id);
    if (!input) continue;
    const result = evaluateExpenseEligibility({
      expense: input,
      payerUserId: uid,
    });
    if (result.ok) eligible.push(result.snapshot);
  }

  return { caseId, eligible, count: eligible.length };
});

/**
 * Creates a draft batch (no Stripe charge). Revalidates every line server-side.
 */
export const createBatchPaymentDraft = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();
  await assertBatchPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const idempotencyKey = String(data.idempotencyKey ?? "").trim().slice(0, 128);
  const source = String(data.source ?? "app").trim().slice(0, 40) || "app";
  const rynoAssisted = data.rynoAssisted === true;
  const appVersion =
    typeof data.appVersion === "string" ? data.appVersion.slice(0, 40) : null;
  if (!caseId || !idempotencyKey) {
    throw new HttpsError(
      "invalid-argument",
      "caseId and idempotencyKey are required."
    );
  }
  if (rynoAssisted) {
    const rynoOn = await isFeatureFlagEnabled("ryno_batch_payment_assistant_v1");
    if (!rynoOn) {
      throw new HttpsError(
        "failed-precondition",
        "Ryno batch payment assistant is not enabled."
      );
    }
  }
  await assertCaseMember(caseId, uid);
  const lines = parseLines(data.lines);

  const idemRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPaymentIdempotency")
    .doc(`${uid}_${idempotencyKey}`);
  const prior = await idemRef.get();
  if (prior.exists && prior.data()?.batchPaymentId) {
    const batchId = String(prior.data()!.batchPaymentId);
    const batchSnap = await db
      .collection("cases")
      .doc(caseId)
      .collection("batchPayments")
      .doc(batchId)
      .get();
    return {
      batchPaymentId: batchId,
      status: batchSnap.data()?.status ?? "draft",
      deduped: true,
      removed: prior.data()?.removed ?? [],
    };
  }

  const resolved = await resolveBatchLines({
    db,
    caseId,
    payerUserId: uid,
    lines,
  });
  if (!resolved.lines.length) {
    throw new HttpsError(
      "failed-precondition",
      "No eligible expenses remain in this batch.",
      { removed: resolved.removed }
    );
  }

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc();
  const confirmationNumber = makeConfirmationNumber(batchRef.id);
  const batchFields = buildBatchDocFields({
    caseId,
    payerUserId: uid,
    recipientUserId: resolved.payeeUserId,
    currency: resolved.currency,
    subtotalMinor: resolved.subtotalMinor,
    processingFeeMinor: 0,
    status: "draft",
    selectedExpenseCount: resolved.lines.length,
    allocationMethod: "full_remaining_default",
    idempotencyKey,
    source,
    rynoAssisted,
    appVersion,
    confirmationNumber,
  });

  const batch = db.batch();
  batch.set(batchRef, batchFields);
  for (const line of resolved.lines) {
    const allocRef = batchRef.collection("allocations").doc(line.expenseId);
    batch.set(allocRef, allocationDocFromLine(line, batchRef.id, caseId));
  }
  batch.set(idemRef, {
    batchPaymentId: batchRef.id,
    removed: resolved.removed,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  await writeBatchAuditEvent({
    batchRef,
    eventType: "batch_draft_created",
    actorUserId: uid,
    displayDescription: "Batch payment draft created",
    metadata: {
      selectedExpenseCount: resolved.lines.length,
      subtotalMinor: resolved.subtotalMinor,
      removedCount: resolved.removed.length,
      rynoAssisted,
    },
  });

  return {
    batchPaymentId: batchRef.id,
    confirmationNumber,
    status: "draft",
    statusLabel: friendlyBatchStatus("draft"),
    currency: resolved.currency,
    subtotalMinor: resolved.subtotalMinor,
    processingFeeMinor: 0,
    totalChargedMinor: resolved.subtotalMinor,
    recipientUserId: resolved.payeeUserId,
    selectedExpenseCount: resolved.lines.length,
    allocations: resolved.lines.map((l) => ({
      expenseId: l.expenseId,
      title: l.snapshot.title,
      amountAllocatedMinor: l.amountAllocatedMinor,
      remainingBalanceMinor: l.snapshot.remainingBalanceMinor,
      childId: l.snapshot.childId,
      category: l.snapshot.category,
    })),
    removed: resolved.removed,
    deduped: false,
  };
});

/**
 * Recalculates draft totals and drops ineligible lines (explains why).
 */
export const getBatchPaymentDraft = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertBatchPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const batchPaymentId = String(data.batchPaymentId ?? "").trim();
  if (!caseId || !batchPaymentId) {
    throw new HttpsError(
      "invalid-argument",
      "caseId and batchPaymentId are required."
    );
  }
  await assertCaseMember(caseId, uid);

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
  const batch = batchSnap.data() as Record<string, unknown>;
  if (String(batch.payerUserId) !== uid && String(batch.recipientUserId) !== uid) {
    // Case members may read; only payer mutates later.
  }

  const allocSnap = await batchRef.collection("allocations").get();
  const lines = allocSnap.docs.map((d) => {
    const a = d.data();
    const amount = a.amountAllocated as { amountMinor?: number } | undefined;
    return {
      expenseId: String(a.expenseId ?? d.id),
      amountAllocatedMinor:
        typeof amount?.amountMinor === "number" ? amount.amountMinor : undefined,
    };
  });

  const resolved = await resolveBatchLines({
    db,
    caseId,
    payerUserId: String(batch.payerUserId ?? uid),
    lines,
    allowBatchId: batchPaymentId,
  });

  // Auto-remove ineligible from draft when still editable.
  const editable = ["draft", "reserved"].includes(String(batch.status));
  if (editable && resolved.removed.length) {
    const wb = db.batch();
    for (const r of resolved.removed) {
      wb.delete(batchRef.collection("allocations").doc(r.expenseId));
    }
    wb.set(
      batchRef,
      {
        selectedExpenseCount: resolved.lines.length,
        subtotal: moneyMap(resolved.subtotalMinor, resolved.currency || "USD"),
        totalCharged: moneyMap(
          resolved.subtotalMinor,
          resolved.currency || "USD"
        ),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    await wb.commit();
    await writeBatchAuditEvent({
      batchRef,
      eventType: "batch_eligibility_pruned",
      actorUserId: uid,
      displayDescription: "Ineligible expenses removed from batch",
      metadata: { removed: resolved.removed },
    });
  }

  return {
    batchPaymentId,
    confirmationNumber: batch.confirmationNumber ?? null,
    status: batch.status,
    statusLabel: friendlyBatchStatus(String(batch.status ?? "")),
    currency: resolved.currency || batch.currency,
    subtotalMinor: resolved.subtotalMinor,
    processingFeeMinor: 0,
    totalChargedMinor: resolved.subtotalMinor,
    recipientUserId: resolved.payeeUserId || batch.recipientUserId,
    selectedExpenseCount: resolved.lines.length,
    allocations: resolved.lines.map((l) => ({
      expenseId: l.expenseId,
      title: l.snapshot.title,
      amountAllocatedMinor: l.amountAllocatedMinor,
      remainingBalanceMinor: l.snapshot.remainingBalanceMinor,
      childId: l.snapshot.childId,
      category: l.snapshot.category,
      dueDate: l.snapshot.dueDate,
      hasReceipt: l.snapshot.hasReceipt,
    })),
    removed: resolved.removed,
    providerCheckoutSessionId: batch.providerCheckoutSessionId ?? null,
  };
});

/** Adds or updates a line on a draft batch. */
export const updateBatchPaymentDraftLines = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertBatchPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const batchPaymentId = String(data.batchPaymentId ?? "").trim();
  const op = String(data.op ?? "set").trim(); // set | remove
  if (!caseId || !batchPaymentId) {
    throw new HttpsError(
      "invalid-argument",
      "caseId and batchPaymentId are required."
    );
  }
  await assertCaseMember(caseId, uid);

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
  const batch = batchSnap.data() as Record<string, unknown>;
  if (String(batch.payerUserId) !== uid) {
    throw new HttpsError("permission-denied", "Only the payer can edit this batch.");
  }
  if (!["draft", "reserved"].includes(String(batch.status))) {
    throw new HttpsError(
      "failed-precondition",
      "Batch can no longer be edited."
    );
  }

  const expenseId = String(data.expenseId ?? "").trim();
  if (!expenseId) throw new HttpsError("invalid-argument", "expenseId is required.");

  if (op === "remove") {
    await batchRef.collection("allocations").doc(expenseId).delete();
    await writeBatchAuditEvent({
      batchRef,
      eventType: "batch_expense_removed",
      actorUserId: uid,
      metadata: { expenseId },
    });
  } else {
    const amountAllocatedMinor =
      typeof data.amountAllocatedMinor === "number" &&
      Number.isInteger(data.amountAllocatedMinor)
        ? data.amountAllocatedMinor
        : undefined;
    const resolved = await resolveBatchLines({
      db,
      caseId,
      payerUserId: uid,
      lines: [{ expenseId, amountAllocatedMinor }],
      allowBatchId: batchPaymentId,
    });
    if (!resolved.lines.length) {
      throw new HttpsError(
        "failed-precondition",
        resolved.removed[0]?.reason ?? "Expense is not eligible.",
        { removed: resolved.removed }
      );
    }
    if (
      batch.recipientUserId &&
      resolved.payeeUserId !== String(batch.recipientUserId)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Expense recipient does not match this batch."
      );
    }
    const line = resolved.lines[0];
    await batchRef
      .collection("allocations")
      .doc(expenseId)
      .set(allocationDocFromLine(line, batchPaymentId, caseId));
    await writeBatchAuditEvent({
      batchRef,
      eventType: "batch_expense_added",
      actorUserId: uid,
      metadata: {
        expenseId,
        amountAllocatedMinor: line.amountAllocatedMinor,
      },
    });
  }

  // Recompute totals from remaining allocations.
  const allocSnap = await batchRef.collection("allocations").get();
  let subtotal = 0;
  for (const d of allocSnap.docs) {
    const a = d.data().amountAllocated as { amountMinor?: number } | undefined;
    if (typeof a?.amountMinor === "number") subtotal += a.amountMinor;
  }
  const currency = String(batch.currency ?? "USD");
  await batchRef.set(
    {
      selectedExpenseCount: allocSnap.size,
      subtotal: moneyMap(subtotal, currency),
      totalCharged: moneyMap(subtotal, currency),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return { ok: true, selectedExpenseCount: allocSnap.size, subtotalMinor: subtotal };
});

/**
 * Confirms the batch and creates one Stripe Checkout session (destination charge).
 * Amounts are recalculated server-side; never trusts client totals.
 */
export const confirmBatchPaymentCheckout = onCall(
  { secrets: ["STRIPE_SECRET_KEY"] },
  async (request) => {
    const uid = requireAuthUid(request);
    await assertFinancialExpensesEnabled();
    await assertBatchPaymentsEnabled();
    await assertAnyPaymentsEnabled();
    await assertParent(uid);

    const data = (request.data ?? {}) as Record<string, unknown>;
    const caseId = String(data.caseId ?? "").trim();
    const batchPaymentId = String(data.batchPaymentId ?? "").trim();
    const successUrl = String(data.successUrl ?? "").trim();
    const cancelUrl = String(data.cancelUrl ?? "").trim();
    const clientTotalMinor =
      typeof data.expectedTotalMinor === "number" &&
      Number.isInteger(data.expectedTotalMinor)
        ? data.expectedTotalMinor
        : null;

    if (!caseId || !batchPaymentId) {
      throw new HttpsError(
        "invalid-argument",
        "caseId and batchPaymentId are required."
      );
    }
    if (!successUrl.startsWith("https://") || !cancelUrl.startsWith("https://")) {
      throw new HttpsError("invalid-argument", "success/cancel URLs must be https.");
    }
    await assertCaseMember(caseId, uid);

    const batchRef = db
      .collection("cases")
      .doc(caseId)
      .collection("batchPayments")
      .doc(batchPaymentId);
    const batchSnap = await batchRef.get();
    if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
    const batch = batchSnap.data() as Record<string, unknown>;
    if (String(batch.payerUserId) !== uid) {
      throw new HttpsError("permission-denied", "Only the payer can confirm payment.");
    }
    if (batch.checkoutUrl && batch.providerCheckoutSessionId) {
      return {
        batchPaymentId,
        checkoutUrl: String(batch.checkoutUrl),
        amountMinor: (batch.totalCharged as { amountMinor?: number })?.amountMinor ?? 0,
        currency: String(batch.currency ?? "USD"),
        confirmationNumber: batch.confirmationNumber ?? null,
        deduped: true,
      };
    }
    if (!["draft", "reserved", "awaiting_payment"].includes(String(batch.status))) {
      throw new HttpsError(
        "failed-precondition",
        `Batch status "${batch.status}" cannot start checkout.`
      );
    }

    const allocSnap = await batchRef.collection("allocations").get();
    const lines = allocSnap.docs.map((d) => {
      const a = d.data();
      const amount = a.amountAllocated as { amountMinor?: number } | undefined;
      return {
        expenseId: String(a.expenseId ?? d.id),
        amountAllocatedMinor:
          typeof amount?.amountMinor === "number" ? amount.amountMinor : undefined,
      };
    });

    const resolved = await resolveBatchLines({
      db,
      caseId,
      payerUserId: uid,
      lines,
      allowBatchId: batchPaymentId,
    });
    if (!resolved.lines.length) {
      throw new HttpsError(
        "failed-precondition",
        "No eligible expenses remain. Update your selection and try again.",
        { removed: resolved.removed }
      );
    }
    if (resolved.removed.length) {
      // Drop ineligible before charging.
      const wb = db.batch();
      for (const r of resolved.removed) {
        wb.delete(batchRef.collection("allocations").doc(r.expenseId));
      }
      await wb.commit();
      await writeBatchAuditEvent({
        batchRef,
        eventType: "batch_eligibility_pruned",
        actorUserId: uid,
        metadata: { removed: resolved.removed, phase: "confirm" },
      });
    }

    if (clientTotalMinor != null && clientTotalMinor !== resolved.subtotalMinor) {
      throw new HttpsError(
        "failed-precondition",
        "Payment total changed. Review the updated amount before paying.",
        {
          serverTotalMinor: resolved.subtotalMinor,
          clientTotalMinor,
          removed: resolved.removed,
        }
      );
    }

    const payeeAccount = await db
      .collection("paymentAccounts")
      .doc(resolved.payeeUserId)
      .get();
    if (!payeeAccount.exists || payeeAccount.data()?.status !== "active") {
      throw new HttpsError(
        "failed-precondition",
        "Payee payment account is not active."
      );
    }
    if (!payeeAccount.data()?.termsAcceptedAt) {
      throw new HttpsError(
        "failed-precondition",
        "Payee has not accepted payment terms."
      );
    }
    const destinationAccountId = String(payeeAccount.data()!.providerAccountId);

    // Reserve expenses before creating Checkout.
    const reserveBatch = db.batch();
    for (const line of resolved.lines) {
      reserveBatch.set(
        line.expenseRef,
        {
          requestStatus: "payment_pending",
          settlementStatus: "payment_pending",
          activePaymentReservationBatchId: batchPaymentId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      reserveBatch.set(
        batchRef.collection("allocations").doc(line.expenseId),
        {
          allocationStatus: "reserved",
          amountAllocated: moneyMap(line.amountAllocatedMinor, resolved.currency),
          remainingBalanceBefore: moneyMap(
            line.snapshot.remainingBalanceMinor,
            resolved.currency
          ),
          remainingBalanceAfter: moneyMap(
            line.snapshot.remainingBalanceMinor - line.amountAllocatedMinor,
            resolved.currency
          ),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }
    reserveBatch.set(
      batchRef,
      {
        status: "reserved",
        selectedExpenseCount: resolved.lines.length,
        subtotal: moneyMap(resolved.subtotalMinor, resolved.currency),
        processingFee: moneyMap(0, resolved.currency),
        totalCharged: moneyMap(resolved.subtotalMinor, resolved.currency),
        recipientUserId: resolved.payeeUserId,
        currency: resolved.currency,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    await reserveBatch.commit();

    const provider = getPaymentProvider();
    const idempotencyKey = `batch_${caseId}_${batchPaymentId}_${String(batch.idempotencyKey ?? "")}`;
    let checkout;
    try {
      checkout = await provider.createReimbursementCheckout({
        amountMinor: resolved.subtotalMinor,
        currency: resolved.currency,
        destinationAccountId,
        successUrl,
        cancelUrl,
        idempotencyKey: idempotencyKey.slice(0, 255),
        metadata: {
          kind: "batch",
          caseId,
          batchPaymentId,
          paymentId: batchPaymentId,
          payerUserId: uid,
          payeeUserId: resolved.payeeUserId,
          expenseCount: String(resolved.lines.length),
        },
      });
    } catch (e) {
      // Release reservations on checkout failure.
      const release = db.batch();
      for (const line of resolved.lines) {
        const prev = String(line.expense.requestStatus ?? "approved");
        const restoreStatus = ["approved", "partially_approved", "partially_paid"].includes(
          prev
        )
          ? prev
          : line.snapshot.remainingBalanceMinor < line.snapshot.payerShareMinor
            ? "partially_paid"
            : "approved";
        release.set(
          line.expenseRef,
          {
            requestStatus: restoreStatus,
            settlementStatus: restoreStatus === "approved" ? "none" : restoreStatus,
            activePaymentReservationBatchId: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
      release.set(
        batchRef,
        {
          status: "failed",
          failedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      await release.commit();
      financeLog("batch_payments", "error", "checkout_create_failed", {
        batchPaymentId,
        message: e instanceof Error ? e.message : "unknown",
      });
      throw new HttpsError("internal", "Unable to create checkout session.");
    }

    await batchRef.set(
      {
        status: "awaiting_payment",
        providerCheckoutSessionId: checkout.providerPaymentId,
        checkoutUrl: checkout.checkoutUrl,
        confirmedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    await writeBatchAuditEvent({
      batchRef,
      eventType: "batch_payment_initiated",
      actorUserId: uid,
      displayDescription: "Batch checkout initiated",
      metadata: {
        amountMinor: resolved.subtotalMinor,
        currency: resolved.currency,
        expenseCount: resolved.lines.length,
        sessionId: checkout.providerPaymentId,
      },
    });

    await commitCaseLedgerEvent({
      caseId,
      type: "expense_revised",
      actorId: uid,
      title: "Batch payment initiated",
      description: `Checkout created for ${resolved.lines.length} expenses`,
      data: {
        batchPaymentId,
        amountMinor: resolved.subtotalMinor,
        currency: resolved.currency,
        expenseCount: resolved.lines.length,
      },
    });

    // Best-effort in-app notifications (no card details).
    try {
      const { notifyBatchPaymentEvent } = await import("./batch_notifications");
      await notifyBatchPaymentEvent({
        caseId,
        batchPaymentId,
        payerUserId: uid,
        recipientUserId: resolved.payeeUserId,
        event: "initiated",
        confirmationNumber: String(batch.confirmationNumber ?? ""),
        totalMinor: resolved.subtotalMinor,
        currency: resolved.currency,
        expenseCount: resolved.lines.length,
      });
    } catch {
      // non-fatal
    }

    return {
      batchPaymentId,
      checkoutUrl: checkout.checkoutUrl,
      amountMinor: resolved.subtotalMinor,
      currency: resolved.currency,
      confirmationNumber: batch.confirmationNumber ?? null,
      selectedExpenseCount: resolved.lines.length,
      removed: resolved.removed,
      deduped: false,
    };
  }
);

/** Cancels a draft/reserved/awaiting batch and releases expense reservations. */
export const cancelBatchPayment = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertBatchPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const batchPaymentId = String(data.batchPaymentId ?? "").trim();
  if (!caseId || !batchPaymentId) {
    throw new HttpsError(
      "invalid-argument",
      "caseId and batchPaymentId are required."
    );
  }
  await assertCaseMember(caseId, uid);

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
  const batch = batchSnap.data() as Record<string, unknown>;
  if (String(batch.payerUserId) !== uid) {
    throw new HttpsError("permission-denied", "Only the payer can cancel.");
  }
  const status = String(batch.status ?? "");
  if (!["draft", "reserved", "awaiting_payment", "failed"].includes(status)) {
    throw new HttpsError(
      "failed-precondition",
      "This batch can no longer be canceled from the app."
    );
  }

  const allocSnap = await batchRef.collection("allocations").get();
  const wb = db.batch();
  for (const d of allocSnap.docs) {
    const expenseId = String(d.data().expenseId ?? d.id);
    const expenseRef = db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .doc(expenseId);
    wb.set(
      expenseRef,
      {
        activePaymentReservationBatchId: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    // Only revert payment_pending when reserved by this batch.
    wb.set(
      d.ref,
      {
        allocationStatus: "failed",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
  wb.set(
    batchRef,
    {
      status: "canceled",
      canceledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await wb.commit();

  // Restore payable statuses for expenses still reserved by this batch.
  for (const d of allocSnap.docs) {
    const expenseId = String(d.data().expenseId ?? d.id);
    const expenseRef = db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .doc(expenseId);
    const snap = await expenseRef.get();
    if (!snap.exists) continue;
    const e = snap.data() as Record<string, unknown>;
    if (String(e.requestStatus) !== "payment_pending") continue;
    const rem = (e.remainingBalance as { amountMinor?: number } | undefined)
      ?.amountMinor;
    void rem;
    // Safer: if remaining equals approved-ish unknown, use partially_paid only when prior paid.
    const previously = (d.data().amountPreviouslyPaid as { amountMinor?: number })
      ?.amountMinor;
    const statusRestore =
      typeof previously === "number" && previously > 0
        ? "partially_paid"
        : "approved";
    await expenseRef.set(
      {
        requestStatus: statusRestore,
        settlementStatus:
          statusRestore === "approved" ? "none" : "partially_paid",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  await writeBatchAuditEvent({
    batchRef,
    eventType: "batch_canceled",
    actorUserId: uid,
  });

  return { ok: true, status: "canceled" };
});

/**
 * Court-ready export payload (JSON). Clients may render PDF with disclaimer wording.
 * Does not claim legal admissibility.
 */
export const generateBatchPaymentExport = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertBatchPaymentsEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const batchPaymentId = String(data.batchPaymentId ?? "").trim();
  if (!caseId || !batchPaymentId) {
    throw new HttpsError(
      "invalid-argument",
      "caseId and batchPaymentId are required."
    );
  }
  await assertCaseMember(caseId, uid);

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
  const batch = batchSnap.data() as Record<string, unknown>;
  const allocSnap = await batchRef.collection("allocations").get();

  const rows = allocSnap.docs.map((d) => {
    const a = d.data();
    return {
      expenseId: a.expenseId,
      receiptId: a.receiptId ?? null,
      childId: a.childId ?? null,
      title: a.title ?? null,
      category: a.category ?? null,
      originalExpenseAmount: a.originalExpenseAmount ?? null,
      payerShare: a.payerShare ?? null,
      amountAllocated: a.amountAllocated ?? null,
      remainingBalanceAfter: a.remainingBalanceAfter ?? null,
      allocationStatus: a.allocationStatus ?? null,
    };
  });

  const exportDoc = {
    schemaVersion: 1,
    type: "batch_payment_receipt",
    caseId,
    batchPaymentId,
    confirmationNumber: batch.confirmationNumber ?? null,
    generatedAt: new Date().toISOString(),
    generatedByUserId: uid,
    disclaimer:
      "Generated from ParentLedger’s recorded payment and expense history.",
    parties: {
      payerUserId: batch.payerUserId,
      recipientUserId: batch.recipientUserId,
    },
    totals: {
      subtotal: batch.subtotal,
      processingFee: batch.processingFee,
      totalCharged: batch.totalCharged,
      currency: batch.currency,
    },
    status: batch.status,
    statusLabel: friendlyBatchStatus(String(batch.status ?? "")),
    provider: {
      name: batch.paymentProvider ?? "stripe",
      checkoutSessionId: batch.providerCheckoutSessionId ?? null,
      paymentIntentId: batch.providerPaymentIntentId ?? null,
    },
    allocations: rows,
    auditReference: `case:${caseId}:batch:${batchPaymentId}`,
  };

  const exportRef = await db.collection("reportExports").add({
    ...exportDoc,
    createdByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  await writeBatchAuditEvent({
    batchRef,
    eventType: "batch_export_generated",
    actorUserId: uid,
    metadata: { exportId: exportRef.id },
  });

  return { exportId: exportRef.id, export: exportDoc };
});

/** Read-only list of past batch payments for a case (payer or recipient or attorney member). */
export const listBatchPayments = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertBatchPaymentsEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  if (!caseId) throw new HttpsError("invalid-argument", "caseId is required.");
  await assertCaseMember(caseId, uid);

  const limit = Math.min(
    50,
    Math.max(1, typeof data.limit === "number" ? data.limit : 20)
  );
  const snap = await db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  return {
    items: snap.docs.map((d) => {
      const b = d.data();
      return {
        batchPaymentId: d.id,
        status: b.status,
        statusLabel: friendlyBatchStatus(String(b.status ?? "")),
        confirmationNumber: b.confirmationNumber ?? null,
        currency: b.currency,
        totalCharged: b.totalCharged,
        selectedExpenseCount: b.selectedExpenseCount ?? 0,
        payerUserId: b.payerUserId,
        recipientUserId: b.recipientUserId,
        createdAt: b.createdAt ?? null,
        completedAt: b.completedAt ?? null,
      };
    }),
  };
});
