import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../../callable_auth";
import { assertCaseMember, commitCaseLedgerEvent } from "../../case_event_ledger";
import { db } from "../../firebase_init";
import { assertFinancialExpensesEnabled } from "../feature_flags";
import { assertAnyPaymentsEnabled, financeLog } from "../guards";
import { moneyMap } from "../money";
import { getPaymentProvider } from "./stripe_provider";

const FINANCE_SCHEMA_VERSION = 1;

async function assertParent(uid: string): Promise<void> {
  const snap = await db.collection("users").doc(uid).get();
  if (String(snap.data()?.role ?? "parent").toLowerCase() === "attorney") {
    throw new HttpsError("permission-denied", "Attorneys cannot process payments.");
  }
}

/**
 * Starts Stripe Connect onboarding for the current user (payee).
 */
export const startPaymentAccountOnboarding = onCall(
  { secrets: ["STRIPE_SECRET_KEY"] },
  async (request) => {
  const uid = requireAuthUid(request);
  await assertAnyPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const refreshUrl = String(data.refreshUrl ?? "").trim();
  const returnUrl = String(data.returnUrl ?? "").trim();
  if (!refreshUrl.startsWith("https://") || !returnUrl.startsWith("https://")) {
    throw new HttpsError(
      "invalid-argument",
      "refreshUrl and returnUrl must be https."
    );
  }

  const userSnap = await db.collection("users").doc(uid).get();
  const email = String(userSnap.data()?.email ?? "").trim() || undefined;
  const accountRef = db.collection("paymentAccounts").doc(uid);
  const existing = await accountRef.get();
  const provider = getPaymentProvider();

  if (existing.exists && existing.data()?.providerAccountId) {
    const providerAccountId = String(existing.data()!.providerAccountId);
    const status = await provider.refreshAccountStatus(providerAccountId);
    await accountRef.set(
      {
        status,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    // Re-issue onboarding link if not active.
    if (status !== "active") {
      const Stripe = (await import("stripe")).default;
      const key = process.env.STRIPE_SECRET_KEY?.trim();
      if (!key) throw new HttpsError("failed-precondition", "Stripe not configured");
      const stripe = new Stripe(key, {
        apiVersion: "2025-08-27.basil",
      });
      const link = await stripe.accountLinks.create({
        account: providerAccountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: "account_onboarding",
      });
      return {
        providerAccountId,
        onboardingUrl: link.url,
        status,
      };
    }
    return { providerAccountId, onboardingUrl: null, status };
  }

  const created = await provider.createConnectedAccountOnboarding({
    userId: uid,
    email,
    refreshUrl,
    returnUrl,
  });

  await accountRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    userId: uid,
    provider: provider.name,
    providerAccountId: created.providerAccountId,
    status: created.status,
    termsAcceptedAt: null,
    privacyAcceptedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return {
    providerAccountId: created.providerAccountId,
    onboardingUrl: created.onboardingUrl,
    status: created.status,
  };
});

export const acceptPaymentTerms = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertAnyPaymentsEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const termsVersion = String(data.termsVersion ?? "draft-placeholder").trim();
  const privacyVersion = String(data.privacyVersion ?? "draft-placeholder").trim();
  await db.collection("paymentAccounts").doc(uid).set(
    {
      termsAcceptedAt: FieldValue.serverTimestamp(),
      privacyAcceptedAt: FieldValue.serverTimestamp(),
      termsVersion,
      privacyVersion,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  return { ok: true };
});

/**
 * Creates a hosted Checkout session. Amount is recalculated server-side.
 * Never trusts client amount.
 */
export const createReimbursementCheckout = onCall(
  { secrets: ["STRIPE_SECRET_KEY"] },
  async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();
  await assertAnyPaymentsEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const successUrl = String(data.successUrl ?? "").trim();
  const cancelUrl = String(data.cancelUrl ?? "").trim();
  const requestedAmountMinor =
    typeof data.amountMinor === "number" && Number.isInteger(data.amountMinor)
      ? data.amountMinor
      : null;
  const idempotencyKey = String(data.idempotencyKey ?? "").trim().slice(0, 128);

  if (!caseId || !expenseId || !idempotencyKey) {
    throw new HttpsError(
      "invalid-argument",
      "caseId, expenseId, and idempotencyKey are required."
    );
  }
  if (!successUrl.startsWith("https://") || !cancelUrl.startsWith("https://")) {
    throw new HttpsError("invalid-argument", "success/cancel URLs must be https.");
  }

  await assertCaseMember(caseId, uid);

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const expenseSnap = await expenseRef.get();
  if (!expenseSnap.exists) throw new HttpsError("not-found", "Expense not found.");
  const expense = expenseSnap.data() as Record<string, unknown>;
  if (Number(expense.schemaVersion ?? 0) < 1) {
    throw new HttpsError("failed-precondition", "Not a schema-v1 finance expense.");
  }

  const requestStatus = String(expense.requestStatus ?? "");
  if (!["approved", "partially_approved", "payment_pending", "partially_paid"].includes(requestStatus)) {
    throw new HttpsError(
      "failed-precondition",
      "Expense must be approved before payment."
    );
  }

  const payeeUid = String(expense.createdByUserId ?? expense.createdBy ?? "");
  if (!payeeUid || payeeUid === uid) {
    throw new HttpsError(
      "failed-precondition",
      "Only the other parent can pay this reimbursement."
    );
  }

  const payeeAccount = await db.collection("paymentAccounts").doc(payeeUid).get();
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

  // Authoritative remaining balance from reimbursement request.
  const activeReqId = String(expense.activeReimbursementRequestId ?? "");
  let remainingMinor = 0;
  let currency = String(expense.currency ?? "USD");
  if (activeReqId) {
    const reqSnap = await expenseRef
      .collection("reimbursementRequests")
      .doc(activeReqId)
      .get();
    const req = reqSnap.data() as Record<string, unknown> | undefined;
    const remaining = req?.remainingBalance as Record<string, unknown> | undefined;
    const approved = req?.approvedAmount as Record<string, unknown> | undefined;
    const requested = req?.amountRequested as Record<string, unknown> | undefined;
    remainingMinor =
      typeof remaining?.amountMinor === "number"
        ? (remaining.amountMinor as number)
        : typeof approved?.amountMinor === "number"
          ? (approved.amountMinor as number)
          : typeof requested?.amountMinor === "number"
            ? (requested.amountMinor as number)
            : 0;
    currency = String(remaining?.currency ?? requested?.currency ?? currency);
  }

  if (remainingMinor <= 0) {
    throw new HttpsError("failed-precondition", "Nothing remaining to pay.");
  }

  // Ignore client amount except to allow partial payment ≤ remaining.
  let chargeMinor = remainingMinor;
  if (requestedAmountMinor != null) {
    if (requestedAmountMinor <= 0 || requestedAmountMinor > remainingMinor) {
      throw new HttpsError(
        "invalid-argument",
        "amountMinor must be > 0 and ≤ remaining balance."
      );
    }
    chargeMinor = requestedAmountMinor;
  }

  // Idempotency doc prevents duplicate checkouts for the same key.
  const idemRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("paymentIdempotency")
    .doc(`${uid}_${idempotencyKey}`);
  const prior = await idemRef.get();
  if (prior.exists) {
    return {
      paymentId: String(prior.data()?.paymentId ?? ""),
      checkoutUrl: String(prior.data()?.checkoutUrl ?? ""),
      amountMinor: prior.data()?.amountMinor ?? chargeMinor,
      currency,
      deduped: true,
    };
  }

  const paymentRef = expenseRef.collection("payments").doc();
  const provider = getPaymentProvider();
  let checkout;
  try {
    checkout = await provider.createReimbursementCheckout({
      amountMinor: chargeMinor,
      currency,
      destinationAccountId,
      successUrl,
      cancelUrl,
      idempotencyKey: `${caseId}_${expenseId}_${idempotencyKey}`,
      metadata: {
        caseId,
        expenseId,
        paymentId: paymentRef.id,
        payerUserId: uid,
        payeeUserId: payeeUid,
      },
    });
  } catch (e) {
    financeLog("payments", "error", "checkout_create_failed", {
      expenseId,
      message: e instanceof Error ? e.message : "unknown",
    });
    throw new HttpsError("internal", "Unable to create checkout session.");
  }

  await paymentRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId,
    payerUserId: uid,
    payeeUserId: payeeUid,
    amount: moneyMap(chargeMinor, currency),
    status: "checkout_created",
    provider: provider.name,
    providerPaymentId: checkout.providerPaymentId,
    checkoutUrl: checkout.checkoutUrl,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    // Webhook-confirmed fields start null — clients cannot set these.
    webhookConfirmedAt: null,
    paidAt: null,
  });

  await idemRef.set({
    paymentId: paymentRef.id,
    checkoutUrl: checkout.checkoutUrl,
    amountMinor: chargeMinor,
    createdAt: FieldValue.serverTimestamp(),
  });

  await expenseRef.update({
    requestStatus: "payment_pending",
    settlementStatus: "payment_pending",
    updatedAt: FieldValue.serverTimestamp(),
  });

  await expenseRef.collection("timeline").add({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId,
    eventType: "payment_initiated",
    actorUserId: uid,
    serverTimestamp: FieldValue.serverTimestamp(),
    relatedRecordId: paymentRef.id,
    previousRequestStatus: requestStatus,
    newRequestStatus: "payment_pending",
    previousSettlementStatus: String(expense.settlementStatus ?? "none"),
    newSettlementStatus: "payment_pending",
    auditReference: `expense:${expenseId}:payment:${paymentRef.id}`,
    displayDescription: "Payment initiated",
    metadata: { amountMinor: chargeMinor, currency },
  });

  await commitCaseLedgerEvent({
    caseId,
    type: "expense_revised",
    actorId: uid,
    title: "Payment initiated",
    description: "Reimbursement checkout created",
    data: {
      expenseId,
      paymentId: paymentRef.id,
      amountMinor: chargeMinor,
      currency,
    },
  });

  return {
    paymentId: paymentRef.id,
    checkoutUrl: checkout.checkoutUrl,
    amountMinor: chargeMinor,
    currency,
    deduped: false,
  };
});
