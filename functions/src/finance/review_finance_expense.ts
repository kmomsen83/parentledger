import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../callable_auth";
import {
  assertCaseMember,
  commitCaseLedgerEvent,
} from "../case_event_ledger";
import { db } from "../firebase_init";
import { assertFinancialExpensesEnabled } from "./feature_flags";
import { assertIsRespondent } from "./finance_party_guards";
import { moneyMap } from "./money";

const FINANCE_SCHEMA_VERSION = 1;

type ReviewAction =
  | "approve"
  | "partial_approve"
  | "counter"
  | "decline"
  | "ask_question";

function trimMax(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : t.slice(0, max);
}

async function assertParentCaseMember(caseId: string, uid: string): Promise<void> {
  await assertCaseMember(caseId, uid);
  const userSnap = await db.collection("users").doc(uid).get();
  const role = String(userSnap.data()?.role ?? "parent")
    .trim()
    .toLowerCase();
  if (role === "attorney") {
    throw new HttpsError(
      "permission-denied",
      "Attorneys cannot review finance expenses."
    );
  }
}

async function writeExpenseTimeline(params: {
  caseId: string;
  expenseId: string;
  eventType: string;
  actorUserId: string;
  displayDescription: string;
  auditReference: string;
  relatedRecordId?: string;
  previousRequestStatus?: string;
  newRequestStatus?: string;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const ref = db
    .collection("cases")
    .doc(params.caseId)
    .collection("expenses")
    .doc(params.expenseId)
    .collection("timeline")
    .doc();
  await ref.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId: params.caseId,
    expenseId: params.expenseId,
    eventType: params.eventType,
    actorUserId: params.actorUserId,
    serverTimestamp: FieldValue.serverTimestamp(),
    relatedRecordId: params.relatedRecordId ?? null,
    previousRequestStatus: params.previousRequestStatus ?? null,
    newRequestStatus: params.newRequestStatus ?? null,
    previousSettlementStatus: null,
    newSettlementStatus: null,
    auditReference: params.auditReference,
    displayDescription: params.displayDescription,
    metadata: params.metadata ?? {},
  });
  return ref.id;
}

/**
 * Marks a submitted/delivered request as viewed by the respondent.
 */
export const markFinanceExpenseViewed = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  if (!caseId || !expenseId) {
    throw new HttpsError("invalid-argument", "caseId and expenseId are required.");
  }

  await assertParentCaseMember(caseId, uid);

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const snap = await expenseRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Expense not found.");
  const prev = snap.data() as Record<string, unknown>;
  if (Number(prev.schemaVersion ?? 0) < FINANCE_SCHEMA_VERSION) {
    throw new HttpsError("failed-precondition", "Not a schema-v1 finance expense.");
  }

  try {
    assertIsRespondent(prev, uid, "mark this request viewed");
  } catch {
    return { ok: true, skipped: true, reason: "viewer_is_not_respondent" };
  }

  const status = String(prev.requestStatus ?? "draft");
  if (status === "draft") {
    return { ok: true, skipped: true, reason: "draft" };
  }
  if (status === "viewed" || status === "needs_information" || status === "countered" ||
      status === "partially_approved" || status === "approved" || status === "declined" ||
      status === "disputed" || status === "paid" || status === "partially_paid") {
    return { ok: true, skipped: true, reason: "already_past_viewed" };
  }

  const nextStatus = "viewed";
  await expenseRef.update({
    requestStatus: nextStatus,
    viewedAt: FieldValue.serverTimestamp(),
    viewedByUserId: uid,
    updatedAt: FieldValue.serverTimestamp(),
  });

  const activeReqId = String(prev.activeReimbursementRequestId ?? "");
  if (activeReqId) {
    await expenseRef.collection("reimbursementRequests").doc(activeReqId).set(
      {
        requestStatus: nextStatus,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  await writeExpenseTimeline({
    caseId,
    expenseId,
    eventType: "request_viewed",
    actorUserId: uid,
    displayDescription: "Reimbursement request viewed",
    auditReference: `expense:${expenseId}:viewed`,
    previousRequestStatus: status,
    newRequestStatus: nextStatus,
  });

  return { ok: true, requestStatus: nextStatus };
});

/**
 * Respondent review actions for schema-v1 expenses (no payment movement).
 * Actions: approve | partial_approve | counter | decline | ask_question
 */
export const reviewFinanceExpense = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const action = String(data.action ?? "").trim() as ReviewAction;
  const note = trimMax(String(data.note ?? data.question ?? ""), 4000);
  const amountMinorRaw = data.amountMinor;

  const allowed: ReviewAction[] = [
    "approve",
    "partial_approve",
    "counter",
    "decline",
    "ask_question",
  ];
  if (!caseId || !expenseId || !allowed.includes(action)) {
    throw new HttpsError(
      "invalid-argument",
      "caseId, expenseId, and a valid action are required."
    );
  }

  await assertParentCaseMember(caseId, uid);

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const snap = await expenseRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Expense not found.");
  const prev = snap.data() as Record<string, unknown>;
  if (Number(prev.schemaVersion ?? 0) < FINANCE_SCHEMA_VERSION) {
    throw new HttpsError("failed-precondition", "Not a schema-v1 finance expense.");
  }

  assertIsRespondent(prev, uid, "review this reimbursement request");

  const previousStatus = String(prev.requestStatus ?? "draft");
  const reviewable = new Set([
    "submitted",
    "delivered",
    "viewed",
    "needs_information",
    "countered",
    "partially_approved",
  ]);
  if (!reviewable.has(previousStatus)) {
    throw new HttpsError(
      "failed-precondition",
      `Expense in status ${previousStatus} cannot be reviewed.`
    );
  }

  const currency = String(prev.currency ?? "USD");
  const requestedMap = prev.amountRequested as Record<string, unknown> | undefined;
  const requestedMinor =
    typeof requestedMap?.amountMinor === "number"
      ? (requestedMap.amountMinor as number)
      : typeof prev.amountMinor === "number"
        ? (prev.amountMinor as number)
        : 0;

  let newStatus = previousStatus;
  let eventType = "approval_recorded";
  let displayDescription = "";
  const updates: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
    reviewedByUserId: uid,
    reviewedAt: FieldValue.serverTimestamp(),
  };
  const requestUpdates: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };
  const metadata: Record<string, unknown> = { action };

  switch (action) {
    case "approve": {
      newStatus = "approved";
      eventType = "approval_recorded";
      displayDescription = "Reimbursement request approved";
      updates.requestStatus = newStatus;
      // Do NOT set legacy paid=true — settlement is separate (Phase 2).
      updates.status = "pending";
      updates.paid = false;
      requestUpdates.requestStatus = newStatus;
      requestUpdates.approvedAmount = moneyMap(requestedMinor, currency);
      requestUpdates.remainingBalance = moneyMap(requestedMinor, currency);
      updates.remainingBalance = moneyMap(requestedMinor, currency);
      updates.approvedAmount = moneyMap(requestedMinor, currency);
      break;
    }
    case "partial_approve": {
      if (typeof amountMinorRaw !== "number" || !Number.isInteger(amountMinorRaw)) {
        throw new HttpsError("invalid-argument", "amountMinor integer is required.");
      }
      if (amountMinorRaw <= 0 || amountMinorRaw > requestedMinor) {
        throw new HttpsError(
          "invalid-argument",
          "Partial amount must be > 0 and <= requested amount."
        );
      }
      newStatus = "partially_approved";
      eventType = "approval_recorded";
      displayDescription = "Reimbursement partially approved";
      updates.requestStatus = newStatus;
      updates.status = "pending";
      updates.paid = false;
      requestUpdates.requestStatus = newStatus;
      requestUpdates.approvedAmount = moneyMap(amountMinorRaw, currency);
      requestUpdates.remainingBalance = moneyMap(amountMinorRaw, currency);
      updates.remainingBalance = moneyMap(amountMinorRaw, currency);
      updates.approvedAmount = moneyMap(amountMinorRaw, currency);
      metadata.approvedAmountMinor = amountMinorRaw;
      break;
    }
    case "counter": {
      if (typeof amountMinorRaw !== "number" || !Number.isInteger(amountMinorRaw)) {
        throw new HttpsError("invalid-argument", "amountMinor integer is required.");
      }
      if (amountMinorRaw < 0 || amountMinorRaw > requestedMinor) {
        throw new HttpsError(
          "invalid-argument",
          "Counter amount must be >= 0 and <= requested amount."
        );
      }
      newStatus = "countered";
      eventType = "counteroffer_created";
      displayDescription = "Counteroffer submitted";
      updates.requestStatus = newStatus;
      requestUpdates.requestStatus = newStatus;
      requestUpdates.counterAmount = moneyMap(amountMinorRaw, currency);
      metadata.counterAmountMinor = amountMinorRaw;
      if (note) metadata.note = note;
      break;
    }
    case "decline": {
      newStatus = "declined";
      eventType = "approval_recorded";
      displayDescription = "Reimbursement request declined";
      updates.requestStatus = newStatus;
      updates.status = "denied";
      updates.paid = false;
      requestUpdates.requestStatus = newStatus;
      if (note) {
        updates.declineReason = note;
        metadata.note = note;
      }
      break;
    }
    case "ask_question": {
      if (!note) {
        throw new HttpsError("invalid-argument", "question text is required.");
      }
      newStatus = "needs_information";
      eventType = "question_submitted";
      displayDescription = "Question submitted on reimbursement request";
      updates.requestStatus = newStatus;
      requestUpdates.requestStatus = newStatus;
      metadata.note = note;
      const msgRef = expenseRef.collection("messages").doc();
      await msgRef.set({
        schemaVersion: FINANCE_SCHEMA_VERSION,
        expenseId,
        senderUserId: uid,
        kind: "question",
        text: note,
        createdAt: FieldValue.serverTimestamp(),
      });
      metadata.messageId = msgRef.id;
      break;
    }
  }

  await expenseRef.update(updates);

  const activeReqId = String(prev.activeReimbursementRequestId ?? "");
  if (activeReqId) {
    await expenseRef
      .collection("reimbursementRequests")
      .doc(activeReqId)
      .set(requestUpdates, { merge: true });
  }

  await writeExpenseTimeline({
    caseId,
    expenseId,
    eventType,
    actorUserId: uid,
    displayDescription,
    auditReference: `expense:${expenseId}:review:${action}`,
    previousRequestStatus: previousStatus,
    newRequestStatus: newStatus,
    metadata,
  });

  const ledgerType =
    action === "decline"
      ? "expense_denied"
      : action === "ask_question"
        ? "expense_revised"
        : "expense_approved";

  await commitCaseLedgerEvent({
    caseId,
    type: ledgerType,
    actorId: uid,
    title: displayDescription,
    description: note || displayDescription,
    data: {
      expenseId,
      action,
      requestStatus: newStatus,
      schemaVersion: FINANCE_SCHEMA_VERSION,
      ...metadata,
    },
  });

  return {
    ok: true,
    requestStatus: newStatus,
    action,
  };
});
