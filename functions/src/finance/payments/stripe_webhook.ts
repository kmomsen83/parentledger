import { createHmac, timingSafeEqual } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { onRequest } from "firebase-functions/v2/https";
import Stripe from "stripe";

import { db } from "../../firebase_init";
import { financeLog } from "../guards";
import { moneyMap } from "../money";

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("STRIPE_SECRET_KEY missing");
  return new Stripe(key, {
    apiVersion: "2025-08-27.basil",
  });
}

/**
 * Stripe webhook — signature verified, idempotent, retry-safe.
 * Never mark payments complete from client responses alone.
 */
export const stripeFinanceWebhook = onRequest(
  { cors: false, secrets: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"] },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }

    const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    if (!secret) {
      financeLog("stripe_webhook", "error", "missing_webhook_secret");
      res.status(500).send("Misconfigured");
      return;
    }

    const sig = req.headers["stripe-signature"];
    if (!sig || typeof sig !== "string") {
      res.status(400).send("Missing signature");
      return;
    }

    let event: Stripe.Event;
    try {
      const stripe = stripeClient();
      const rawBody =
        typeof req.rawBody !== "undefined"
          ? req.rawBody
          : Buffer.from(JSON.stringify(req.body));
      event = stripe.webhooks.constructEvent(rawBody, sig, secret);
    } catch (e) {
      financeLog("stripe_webhook", "warn", "signature_verification_failed", {
        message: e instanceof Error ? e.message : "unknown",
      });
      res.status(400).send("Invalid signature");
      return;
    }

    const eventRef = db.collection("paymentWebhookEvents").doc(event.id);
    const prior = await eventRef.get();
    if (prior.exists && prior.data()?.processed === true) {
      financeLog("stripe_webhook", "info", "duplicate_event_ignored", {
        eventId: event.id,
        type: event.type,
      });
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    await eventRef.set(
      {
        eventId: event.id,
        type: event.type,
        receivedAt: FieldValue.serverTimestamp(),
        processed: false,
        provider: "stripe",
      },
      { merge: true }
    );

    try {
      if (
        event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded"
      ) {
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
      } else if (event.type === "checkout.session.async_payment_failed") {
        await handleCheckoutFailed(event.data.object as Stripe.Checkout.Session);
      } else if (event.type === "charge.dispute.created") {
        await handleChargeDispute(event.data.object as Stripe.Dispute);
      }

      await eventRef.set(
        {
          processed: true,
          processedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      res.status(200).json({ received: true });
    } catch (e) {
      financeLog("stripe_webhook", "error", "handler_failed", {
        eventId: event.id,
        type: event.type,
        message: e instanceof Error ? e.message : "unknown",
      });
      // 500 so Stripe retries
      res.status(500).send("Handler error");
    }
  }
);

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  const meta = session.metadata ?? {};
  const kind = String(meta.kind ?? "");
  if (kind === "batch" || meta.batchPaymentId) {
    await handleBatchCheckoutCompleted(session);
    return;
  }

  const caseId = String(meta.caseId ?? "");
  const expenseId = String(meta.expenseId ?? "");
  const paymentId = String(meta.paymentId ?? "");
  if (!caseId || !expenseId || !paymentId) {
    financeLog("stripe_webhook", "warn", "missing_metadata", {
      sessionId: session.id,
    });
    return;
  }

  const paymentRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("payments")
    .doc(paymentId);

  await db.runTransaction(async (tx) => {
    const paySnap = await tx.get(paymentRef);
    if (!paySnap.exists) return;
    const pay = paySnap.data() as Record<string, unknown>;
    if (pay.status === "paid" && pay.webhookConfirmedAt) {
      return; // already confirmed
    }

    const amountMinor =
      typeof session.amount_total === "number"
        ? session.amount_total
        : (pay.amount as { amountMinor?: number })?.amountMinor ?? 0;
    const currency = String(
      session.currency?.toUpperCase() ??
        (pay.amount as { currency?: string })?.currency ??
        "USD"
    );

    tx.set(
      paymentRef,
      {
        status: "paid",
        webhookConfirmedAt: FieldValue.serverTimestamp(),
        paidAt: FieldValue.serverTimestamp(),
        providerPaymentIntentId: String(session.payment_intent ?? ""),
        updatedAt: FieldValue.serverTimestamp(),
        amount: moneyMap(amountMinor, currency),
      },
      { merge: true }
    );

    const expenseRef = db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .doc(expenseId);
    const expenseSnap = await tx.get(expenseRef);
    if (!expenseSnap.exists) return;
    const expense = expenseSnap.data() as Record<string, unknown>;
    const activeReqId = String(expense.activeReimbursementRequestId ?? "");
    let remaining = 0;
    if (activeReqId) {
      const reqRef = expenseRef.collection("reimbursementRequests").doc(activeReqId);
      const reqSnap = await tx.get(reqRef);
      const req = reqSnap.data() as Record<string, unknown> | undefined;
      const rem = req?.remainingBalance as { amountMinor?: number } | undefined;
      remaining = typeof rem?.amountMinor === "number" ? rem.amountMinor : 0;
      const nextRemaining = Math.max(0, remaining - amountMinor);
      tx.set(
        reqRef,
        {
          remainingBalance: moneyMap(nextRemaining, currency),
          requestStatus: nextRemaining === 0 ? "paid" : "partially_paid",
          settlementStatus: nextRemaining === 0 ? "paid" : "partially_paid",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      remaining = nextRemaining;
    }

    tx.set(
      expenseRef,
      {
        requestStatus: remaining === 0 ? "paid" : "partially_paid",
        settlementStatus: remaining === 0 ? "paid" : "partially_paid",
        remainingBalance: moneyMap(remaining, currency),
        // Legacy dual-read: only mark paid when fully settled.
        paid: remaining === 0,
        status: remaining === 0 ? "paid" : "pending",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    const timelineRef = expenseRef.collection("timeline").doc();
    tx.set(timelineRef, {
      schemaVersion: 1,
      caseId,
      expenseId,
      eventType:
        remaining === 0 ? "payment_completed" : "partial_payment_completed",
      actorUserId: "stripe_webhook",
      serverTimestamp: FieldValue.serverTimestamp(),
      relatedRecordId: paymentId,
      previousRequestStatus: String(expense.requestStatus ?? ""),
      newRequestStatus: remaining === 0 ? "paid" : "partially_paid",
      previousSettlementStatus: String(expense.settlementStatus ?? ""),
      newSettlementStatus: remaining === 0 ? "paid" : "partially_paid",
      auditReference: `expense:${expenseId}:payment:${paymentId}:webhook`,
      displayDescription:
        remaining === 0 ? "Payment completed" : "Partial payment completed",
      metadata: { amountMinor, currency, sessionId: session.id },
    });
  });

  await db.collection("paymentReconciliation").doc(session.id).set(
    {
      sessionId: session.id,
      caseId,
      expenseId,
      paymentId,
      amountMinor: session.amount_total ?? null,
      currency: session.currency ?? null,
      reconciledAt: FieldValue.serverTimestamp(),
      source: "stripe_webhook",
    },
    { merge: true }
  );

  financeLog("stripe_webhook", "info", "payment_confirmed", {
    sessionId: session.id,
    expenseId,
    paymentId,
  });
}

async function handleBatchCheckoutCompleted(session: Stripe.Checkout.Session) {
  const meta = session.metadata ?? {};
  const caseId = String(meta.caseId ?? "");
  const batchPaymentId = String(meta.batchPaymentId ?? meta.paymentId ?? "");
  if (!caseId || !batchPaymentId) {
    financeLog("stripe_webhook", "warn", "batch_missing_metadata", {
      sessionId: session.id,
    });
    return;
  }

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
  const batchSnap = await batchRef.get();
  if (!batchSnap.exists) {
    financeLog("stripe_webhook", "error", "batch_not_found", {
      sessionId: session.id,
      batchPaymentId,
    });
    await db.collection("paymentReconciliation").doc(session.id).set(
      {
        sessionId: session.id,
        caseId,
        batchPaymentId,
        status: "reconciliation_required",
        reason: "batch_missing",
        recordedAt: FieldValue.serverTimestamp(),
        source: "stripe_webhook",
      },
      { merge: true }
    );
    return;
  }

  const batch = batchSnap.data() as Record<string, unknown>;
  if (batch.status === "paid" && batch.completedAt) {
    return;
  }

  const allocSnap = await batchRef.collection("allocations").get();
  const currency = String(
    session.currency?.toUpperCase() ?? batch.currency ?? "USD"
  );
  const providerPaymentIntentId = String(session.payment_intent ?? "");
  const payerUserId = String(batch.payerUserId ?? meta.payerUserId ?? "");
  const payeeUserId = String(batch.recipientUserId ?? meta.payeeUserId ?? "");

  await batchRef.set(
    {
      status: "processing",
      providerPaymentIntentId,
      providerCheckoutSessionId: session.id,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const { applyAllocationInTransaction, writeBatchAuditEvent } = await import(
    "./batch_payment_service"
  );
  const { moneyMap } = await import("../money");

  let allocatedCount = 0;
  let failedCount = 0;
  const failures: string[] = [];

  for (const allocDoc of allocSnap.docs) {
    const a = allocDoc.data();
    if (a.allocationStatus === "allocated") {
      allocatedCount += 1;
      continue;
    }
    const expenseId = String(a.expenseId ?? allocDoc.id);
    const amountMinor =
      (a.amountAllocated as { amountMinor?: number } | undefined)?.amountMinor ??
      0;
    const expenseRef = db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .doc(expenseId);
    const paymentRef = expenseRef.collection("payments").doc();

    try {
      await db.runTransaction(async (tx) => {
        await applyAllocationInTransaction({
          tx,
          line: {
            expenseRef,
            expense: {},
            amountAllocatedMinor: amountMinor,
            activeReqId: "",
            currency,
            allocationRef: allocDoc.ref,
            paymentRef,
          },
          caseId,
          batchPaymentId,
          payerUserId,
          payeeUserId,
          providerPaymentIntentId,
          sessionId: session.id,
        });
      });
      allocatedCount += 1;
    } catch (e) {
      failedCount += 1;
      failures.push(expenseId);
      await allocDoc.ref.set(
        {
          allocationStatus: "failed",
          allocationError: e instanceof Error ? e.message : "unknown",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      financeLog("stripe_webhook", "error", "batch_allocation_failed", {
        batchPaymentId,
        expenseId,
        message: e instanceof Error ? e.message : "unknown",
      });
    }
  }

  const finalStatus =
    failedCount === 0
      ? "paid"
      : allocatedCount > 0
        ? "partially_allocated"
        : "reconciliation_required";

  const amountMinor =
    typeof session.amount_total === "number"
      ? session.amount_total
      : (batch.totalCharged as { amountMinor?: number })?.amountMinor ?? 0;

  await batchRef.set(
    {
      status: finalStatus,
      providerPaymentIntentId,
      completedAt:
        finalStatus === "paid" ? FieldValue.serverTimestamp() : null,
      updatedAt: FieldValue.serverTimestamp(),
      totalCharged: moneyMap(amountMinor, currency),
      allocationSummary: {
        allocatedCount,
        failedCount,
        failures,
      },
    },
    { merge: true }
  );

  await writeBatchAuditEvent({
    batchRef,
    eventType:
      finalStatus === "paid"
        ? "batch_payment_succeeded"
        : "batch_reconciliation_required",
    actorUserId: "stripe_webhook",
    displayDescription:
      finalStatus === "paid"
        ? "Batch payment confirmed and allocated"
        : "Batch payment needs reconciliation",
    metadata: {
      sessionId: session.id,
      allocatedCount,
      failedCount,
      amountMinor,
      currency,
    },
  });

  await db.collection("paymentReconciliation").doc(session.id).set(
    {
      sessionId: session.id,
      caseId,
      batchPaymentId,
      amountMinor,
      currency,
      status: finalStatus,
      allocatedCount,
      failedCount,
      reconciledAt: FieldValue.serverTimestamp(),
      source: "stripe_webhook_batch",
    },
    { merge: true }
  );

  try {
    const { notifyBatchPaymentEvent } = await import("./batch_notifications");
    await notifyBatchPaymentEvent({
      caseId,
      batchPaymentId,
      payerUserId,
      recipientUserId: payeeUserId,
      event: finalStatus === "paid" ? "success" : "failed",
      confirmationNumber: String(batch.confirmationNumber ?? ""),
      totalMinor: amountMinor,
      currency,
      expenseCount: allocSnap.size,
    });
  } catch {
    // non-fatal
  }

  financeLog("stripe_webhook", "info", "batch_payment_confirmed", {
    sessionId: session.id,
    batchPaymentId,
    finalStatus,
    allocatedCount,
    failedCount,
  });
}

async function handleBatchCheckoutFailed(session: Stripe.Checkout.Session) {
  const meta = session.metadata ?? {};
  const caseId = String(meta.caseId ?? "");
  const batchPaymentId = String(meta.batchPaymentId ?? meta.paymentId ?? "");
  if (!caseId || !batchPaymentId) return;

  const batchRef = db
    .collection("cases")
    .doc(caseId)
    .collection("batchPayments")
    .doc(batchPaymentId);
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
    wb.set(
      d.ref,
      { allocationStatus: "failed", updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
  }
  wb.set(
    batchRef,
    {
      status: "failed",
      failedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await wb.commit();

  // Restore payable statuses for reserved expenses.
  for (const d of allocSnap.docs) {
    const expenseId = String(d.data().expenseId ?? d.id);
    const previously =
      (d.data().amountPreviouslyPaid as { amountMinor?: number } | undefined)
        ?.amountMinor ?? 0;
    const statusRestore = previously > 0 ? "partially_paid" : "approved";
    await db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .doc(expenseId)
      .set(
        {
          requestStatus: statusRestore,
          settlementStatus:
            statusRestore === "approved" ? "none" : "partially_paid",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  }

  financeLog("stripe_webhook", "warn", "batch_payment_failed", {
    sessionId: session.id,
    batchPaymentId,
  });
}

async function handleCheckoutFailed(session: Stripe.Checkout.Session) {
  const meta = session.metadata ?? {};
  if (String(meta.kind ?? "") === "batch" || meta.batchPaymentId) {
    await handleBatchCheckoutFailed(session);
    return;
  }
  const caseId = String(meta.caseId ?? "");
  const expenseId = String(meta.expenseId ?? "");
  const paymentId = String(meta.paymentId ?? "");
  if (!caseId || !expenseId || !paymentId) return;

  const paymentRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("payments")
    .doc(paymentId);
  await paymentRef.set(
    {
      status: "failed",
      updatedAt: FieldValue.serverTimestamp(),
      webhookConfirmedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .set(
      {
        requestStatus: "payment_failed",
        settlementStatus: "payment_failed",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  financeLog("stripe_webhook", "warn", "payment_failed", {
    sessionId: session.id,
    expenseId,
  });
}

async function handleChargeDispute(dispute: Stripe.Dispute) {
  const chargeId =
    typeof dispute.charge === "string"
      ? dispute.charge
      : dispute.charge?.id ?? null;
  const paymentIntentId =
    typeof dispute.payment_intent === "string"
      ? dispute.payment_intent
      : dispute.payment_intent?.id ?? null;

  financeLog("stripe_webhook", "warn", "chargeback_recorded", {
    disputeId: dispute.id,
    amount: dispute.amount,
    currency: dispute.currency,
    paymentIntentId,
  });

  await db.collection("paymentReconciliation").doc(`dispute_${dispute.id}`).set(
    {
      type: "chargeback",
      disputeId: dispute.id,
      amountMinor: dispute.amount,
      currency: dispute.currency,
      status: dispute.status,
      chargeId,
      paymentIntentId,
      recordedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  if (!paymentIntentId) return;

  // Prefer batch payment docs when this PI belongs to a batch.
  const batchSnap = await db
    .collectionGroup("batchPayments")
    .where("providerPaymentIntentId", "==", paymentIntentId)
    .limit(1)
    .get();
  if (!batchSnap.empty) {
    const batchDoc = batchSnap.docs[0];
    await batchDoc.ref.set(
      {
        status: "disputed",
        disputeId: dispute.id,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    const allocs = await batchDoc.ref.collection("allocations").get();
    for (const a of allocs.docs) {
      await a.ref.set(
        {
          allocationStatus: "disputed",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      const expenseId = String(a.data().expenseId ?? a.id);
      const parts = batchDoc.ref.path.split("/");
      const caseIdx = parts.indexOf("cases");
      const caseId = caseIdx >= 0 ? parts[caseIdx + 1] : "";
      if (!caseId) continue;
      await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .doc(expenseId)
        .set(
          {
            requestStatus: "chargeback_review",
            settlementStatus: "chargeback_review",
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
    }
    try {
      const { notifyBatchPaymentEvent } = await import("./batch_notifications");
      const b = batchDoc.data();
      const parts = batchDoc.ref.path.split("/");
      const caseIdx = parts.indexOf("cases");
      const caseId = caseIdx >= 0 ? parts[caseIdx + 1] : "";
      await notifyBatchPaymentEvent({
        caseId,
        batchPaymentId: batchDoc.id,
        payerUserId: String(b.payerUserId ?? ""),
        recipientUserId: String(b.recipientUserId ?? ""),
        event: "dispute",
        confirmationNumber: String(b.confirmationNumber ?? ""),
        totalMinor:
          (b.totalCharged as { amountMinor?: number } | undefined)?.amountMinor ??
          0,
        currency: String(b.currency ?? "USD"),
        expenseCount: Number(b.selectedExpenseCount ?? 0),
      });
    } catch {
      // non-fatal
    }
    return;
  }

  const paySnap = await db
    .collectionGroup("payments")
    .where("providerPaymentIntentId", "==", paymentIntentId)
    .limit(1)
    .get();
  if (paySnap.empty) return;

  const payDoc = paySnap.docs[0];
  const path = payDoc.ref.path; // cases/{caseId}/expenses/{expenseId}/payments/{paymentId}
  const parts = path.split("/");
  const caseIdx = parts.indexOf("cases");
  const expIdx = parts.indexOf("expenses");
  if (caseIdx < 0 || expIdx < 0 || parts.length < expIdx + 2) return;
  const caseId = parts[caseIdx + 1];
  const expenseId = parts[expIdx + 1];

  // Linked expense payment from a batch — also mark the parent batch disputed.
  const batchPaymentId = String(payDoc.data()?.batchPaymentId ?? "");
  if (batchPaymentId) {
    await db
      .collection("cases")
      .doc(caseId)
      .collection("batchPayments")
      .doc(batchPaymentId)
      .set(
        {
          status: "disputed",
          disputeId: dispute.id,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  }

  await payDoc.ref.set(
    {
      status: "disputed",
      disputeId: dispute.id,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  await expenseRef.set(
    {
      requestStatus: "chargeback_review",
      settlementStatus: "chargeback_review",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await expenseRef.collection("timeline").add({
    schemaVersion: 1,
    caseId,
    expenseId,
    eventType: "payment_disputed",
    actorUserId: "system",
    note: "Stripe chargeback / dispute opened",
    disputeId: dispute.id,
    createdAt: FieldValue.serverTimestamp(),
  });
}

/** Exported for unit tests — constant-time compare helper. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function hmacSha256(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}
