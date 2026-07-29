/**
 * Admin / authorized adjustment for batch payments (refunds recorded as ledger adjustments).
 * Does not delete history. Stripe refund uses provider when amount provided.
 */

import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../../callable_auth";
import { assertCaseMember, commitCaseLedgerEvent } from "../../case_event_ledger";
import { db } from "../../firebase_init";
import { isFeatureFlagEnabled } from "../feature_flags";
import { assertAnyPaymentsEnabled, financeLog } from "../guards";
import { moneyMap } from "../money";
import { writeBatchAuditEvent } from "./batch_payment_service";
import { getPaymentProvider } from "./stripe_provider";

async function assertAdminOrAuthorized(uid: string): Promise<void> {
  const snap = await db.collection("users").doc(uid).get();
  const role = String(snap.data()?.role ?? "").toLowerCase();
  const isAdmin = snap.data()?.isAdmin === true || role === "admin";
  if (!isAdmin) {
    throw new HttpsError(
      "permission-denied",
      "Only authorized admins can adjust batch payments."
    );
  }
}

/**
 * Records a full/partial refund or allocation-level adjustment with reason.
 * Never deletes batch or allocation history.
 */
export const adjustBatchPayment = onCall(
  { secrets: ["STRIPE_SECRET_KEY"] },
  async (request) => {
    const uid = requireAuthUid(request);
    await assertAdminOrAuthorized(uid);
    if (!(await isFeatureFlagEnabled("batch_receipt_payments_v1"))) {
      throw new HttpsError(
        "failed-precondition",
        "Batch receipt payments are not enabled."
      );
    }
    await assertAnyPaymentsEnabled();

    const data = (request.data ?? {}) as Record<string, unknown>;
    const caseId = String(data.caseId ?? "").trim();
    const batchPaymentId = String(data.batchPaymentId ?? "").trim();
    const reason = String(data.reason ?? "").trim().slice(0, 500);
    const amountMinor =
      typeof data.amountMinor === "number" && Number.isInteger(data.amountMinor)
        ? data.amountMinor
        : null;
    const allocationExpenseId = String(data.expenseId ?? "").trim();
    const issueStripeRefund = data.issueStripeRefund === true;

    if (!caseId || !batchPaymentId || !reason) {
      throw new HttpsError(
        "invalid-argument",
        "caseId, batchPaymentId, and reason are required."
      );
    }
    await assertCaseMember(caseId, uid).catch(() => {
      // Admins may adjust without being a case member.
    });

    const batchRef = db
      .collection("cases")
      .doc(caseId)
      .collection("batchPayments")
      .doc(batchPaymentId);
    const batchSnap = await batchRef.get();
    if (!batchSnap.exists) throw new HttpsError("not-found", "Batch not found.");
    const batch = batchSnap.data() as Record<string, unknown>;
    const currency = String(batch.currency ?? "USD");
    const totalMinor =
      (batch.totalCharged as { amountMinor?: number } | undefined)?.amountMinor ??
      0;
    const refundMinor = amountMinor ?? totalMinor;
    if (refundMinor <= 0 || refundMinor > totalMinor) {
      throw new HttpsError(
        "invalid-argument",
        "amountMinor must be > 0 and ≤ batch total."
      );
    }

    let providerRefundId: string | null = null;
    if (issueStripeRefund) {
      const sessionId = String(batch.providerCheckoutSessionId ?? "");
      if (!sessionId) {
        throw new HttpsError(
          "failed-precondition",
          "No provider checkout session to refund."
        );
      }
      const provider = getPaymentProvider();
      const refund = await provider.createRefund({
        providerPaymentId: sessionId,
        amountMinor: refundMinor,
        idempotencyKey: `batch_refund_${batchPaymentId}_${refundMinor}_${uid}`,
      });
      providerRefundId = refund.providerRefundId;
    }

    const adjustmentRef = batchRef.collection("adjustments").doc();
    await adjustmentRef.set({
      schemaVersion: 1,
      type: allocationExpenseId ? "allocation_refund" : "batch_refund",
      amount: moneyMap(refundMinor, currency),
      reason,
      expenseId: allocationExpenseId || null,
      providerRefundId,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
    });

    const newStatus =
      refundMinor >= totalMinor ? "refunded" : "partially_refunded";
    await batchRef.set(
      {
        status: newStatus,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (allocationExpenseId) {
      await batchRef
        .collection("allocations")
        .doc(allocationExpenseId)
        .set(
          {
            allocationStatus:
              refundMinor >= totalMinor ? "refunded" : "partially_refunded",
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
    }

    await writeBatchAuditEvent({
      batchRef,
      eventType: "batch_adjustment_recorded",
      actorUserId: uid,
      displayDescription: "Batch payment adjustment recorded",
      metadata: {
        reason,
        refundMinor,
        providerRefundId,
        expenseId: allocationExpenseId || null,
      },
    });

    await commitCaseLedgerEvent({
      caseId,
      type: "expense_revised",
      actorId: uid,
      title: "Batch payment adjustment",
      description: reason,
      data: {
        batchPaymentId,
        refundMinor,
        currency,
        providerRefundId,
      },
    });

    financeLog("batch_payments", "info", "adjustment_recorded", {
      batchPaymentId,
      refundMinor,
    });

    try {
      const { notifyBatchPaymentEvent } = await import("./batch_notifications");
      await notifyBatchPaymentEvent({
        caseId,
        batchPaymentId,
        payerUserId: String(batch.payerUserId ?? ""),
        recipientUserId: String(batch.recipientUserId ?? ""),
        event: "refund",
        confirmationNumber: String(batch.confirmationNumber ?? ""),
        totalMinor: refundMinor,
        currency,
        expenseCount: Number(batch.selectedExpenseCount ?? 0),
      });
    } catch {
      // non-fatal
    }

    return {
      ok: true,
      status: newStatus,
      adjustmentId: adjustmentRef.id,
      providerRefundId,
    };
  }
);
