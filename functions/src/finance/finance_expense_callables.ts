import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../callable_auth";
import {
  assertCaseMember,
  commitCaseLedgerEvent,
} from "../case_event_ledger";
import { db } from "../firebase_init";
import { assertFinancialExpensesEnabled } from "./feature_flags";
import {
  assertIsRequester,
  resolveOtherParentUid,
} from "./finance_party_guards";
import { majorNumberFromMinor, moneyFromMap, moneyMap } from "./money";
import {
  calculateSplit,
  optionalMoney,
  parseSplitInput,
  SplitBreakdown,
  SplitCalculationError,
} from "./split_engine";

const FREE_MAX_EXPENSES = 5;
const FINANCE_SCHEMA_VERSION = 1;

const CATEGORIES = new Set([
  "medical",
  "dental",
  "vision",
  "pharmacy",
  "therapy",
  "school",
  "tuition",
  "childcare",
  "sports",
  "extracurricular",
  "camp",
  "clothing",
  "food",
  "transportation",
  "travel",
  "insurance",
  "technology",
  "court_ordered_expense",
  "other",
]);

const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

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
      "Attorneys cannot create or mutate finance expenses."
    );
  }
}

async function assertExpenseQuota(caseId: string, uid: string): Promise<void> {
  const userSnap = await db.collection("users").doc(uid).get();
  const ud = userSnap.data() as Record<string, unknown> | undefined;
  const role = String(ud?.["role"] ?? "parent").trim().toLowerCase();
  const tier = String(ud?.["subscriptionTier"] ?? "free").trim().toLowerCase();
  const attorneyOrCounselTier = role === "attorney" || tier === "attorney_pro";
  const fullAccess =
    attorneyOrCounselTier ||
    tier === "parent_pro" ||
    tier === "pro" ||
    ud?.isPremium === true ||
    ud?.accessLevel === "lifetime" ||
    ud?.accessLevel === "subscription";

  if (fullAccess) return;

  const agg = await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .count()
    .get();
  const n = agg.data().count ?? 0;
  if (n >= FREE_MAX_EXPENSES) {
    throw new HttpsError(
      "resource-exhausted",
      "Free tier expense limit reached. Upgrade to add more expenses."
    );
  }
}

function breakdownToMap(b: SplitBreakdown): Record<string, unknown> {
  return {
    original: b.original,
    insuranceReimbursement: b.insuranceReimbursement,
    discounts: b.discounts,
    credits: b.credits,
    amountAlreadyPaid: b.amountAlreadyPaid,
    eligibleShared: b.eligibleShared,
    requestedPercent: b.requestedPercent,
    finalReimbursementRequested: b.finalReimbursementRequested,
    currency: b.currency,
  };
}

function parseIsoDate(raw: unknown, label: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${label} is required.`);
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw new HttpsError("invalid-argument", `${label} must be a valid ISO date.`);
  }
  return d.toISOString();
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
 * Creates a schema-v1 finance expense under `cases/{caseId}/expenses/{id}`.
 * Gated by `appConfig/featureFlags.financial_expenses_enabled`.
 * Legacy `createCaseExpense` remains unchanged for existing UI.
 */
export const createFinanceExpense = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const title = trimMax(String(data.title ?? ""), 200);
  const description = trimMax(String(data.description ?? ""), 4000);
  const category = String(data.category ?? "other").trim();
  const merchant = trimMax(String(data.merchant ?? ""), 200);
  const notes = trimMax(String(data.notes ?? ""), 4000);
  const courtOrderReference = trimMax(String(data.courtOrderReference ?? ""), 200);
  const receiptExceptionReason = String(
    data.receiptExceptionReason ?? "none"
  ).trim();
  const submitRequested = data.submit === true;
  const idempotencyKey = String(data.idempotencyKey ?? "").trim().slice(0, 128);

  if (!caseId || !title) {
    throw new HttpsError("invalid-argument", "caseId and title are required.");
  }
  if (!CATEGORIES.has(category)) {
    throw new HttpsError("invalid-argument", `Unknown category: ${category}`);
  }
  // Receipts are mandatory — exception reasons are no longer accepted.
  if (receiptExceptionReason && receiptExceptionReason !== "none") {
    throw new HttpsError(
      "failed-precondition",
      "A receipt photo or PDF is required. Receipt exceptions are not allowed."
    );
  }

  const childIds = Array.isArray(data.childIds)
    ? data.childIds.map((c) => String(c).trim()).filter(Boolean).slice(0, 20)
    : [];

  let total;
  let split;
  let breakdown: SplitBreakdown;
  try {
    total = moneyFromMap(data.total ?? data.amount, "total");
    if (total.amountMinor <= 0) {
      throw new SplitCalculationError("total must be positive");
    }
    split = parseSplitInput(data.split);
    const insurance = optionalMoney(
      data.insuranceReimbursement,
      total.currency,
      "insuranceReimbursement"
    );
    const discounts = optionalMoney(data.discounts, total.currency, "discounts");
    const credits = optionalMoney(data.credits, total.currency, "credits");
    const prior = optionalMoney(
      data.amountAlreadyPaidByRequester,
      total.currency,
      "amountAlreadyPaidByRequester"
    );
    breakdown = calculateSplit({
      original: total,
      split,
      insuranceReimbursement: insurance,
      discounts,
      credits,
      amountAlreadyPaid: prior,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid expense amounts";
    throw new HttpsError("invalid-argument", msg);
  }

  const purchaseDate = parseIsoDate(data.purchaseDate, "purchaseDate");
  const dueDateRaw = data.dueDate;
  const dueDate =
    dueDateRaw === undefined || dueDateRaw === null || String(dueDateRaw).trim() === ""
      ? null
      : parseIsoDate(dueDateRaw, "dueDate");

  await assertParentCaseMember(caseId, uid);
  await assertExpenseQuota(caseId, uid);

  const idempotencyRef = idempotencyKey
    ? db
        .collection("cases")
        .doc(caseId)
        .collection("expenseIdempotency")
        .doc(`${uid}_${idempotencyKey}`)
    : null;
  if (idempotencyRef) {
    const existing = await idempotencyRef.get();
    if (existing.exists) {
      const expenseId = String(existing.data()?.expenseId ?? "");
      if (expenseId) {
        return { expenseId, deduped: true };
      }
    }
  }

  const respondentUserId = await resolveOtherParentUid(caseId, uid);

  // Always create as draft. Payment requests must attach a receipt, then call submitFinanceExpense.
  if (submitRequested) {
    throw new HttpsError(
      "failed-precondition",
      "Upload a receipt first, then submit the reimbursement request."
    );
  }
  const requestStatus = "draft";
  const amountRequested = breakdown.finalReimbursementRequested;
  const legacyAmount = majorNumberFromMinor(total.amountMinor);
  const legacyDescription =
    description ||
    [title, merchant ? `Merchant: ${merchant}` : "", notes ? `Notes: ${notes}` : ""]
      .filter(Boolean)
      .join(" | ");

  const expensesCol = db.collection("cases").doc(caseId).collection("expenses");
  const expenseRef = expensesCol.doc();
  const requestRef = expenseRef.collection("reimbursementRequests").doc();

  const expenseDoc: Record<string, unknown> = {
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    title,
    detailDescription: description || null,
    // Legacy dual-read fields (existing UI / dashboard)
    amount: legacyAmount,
    description: legacyDescription,
    paid: false,
    status: "unpaid",
    createdBy: uid,
    // Schema v1
    total: moneyMap(total.amountMinor, total.currency),
    amountMinor: total.amountMinor,
    currency: total.currency,
    purchaseDate,
    category,
    childIds,
    split,
    amountRequested: moneyMap(amountRequested.amountMinor, amountRequested.currency),
    merchant: merchant || null,
    dueDate,
    notes: notes || null,
    courtOrderReference: courtOrderReference || null,
    insuranceReimbursement: breakdown.insuranceReimbursement,
    discounts: breakdown.discounts,
    credits: breakdown.credits,
    amountAlreadyPaidByRequester: breakdown.amountAlreadyPaid,
    splitBreakdown: breakdownToMap(breakdown),
    receiptExceptionReason: "none",
    receiptExceptionNotes: null,
    createdByUserId: uid,
    respondentUserId: respondentUserId || null,
    requestStatus,
    settlementStatus: "none",
    currentRevisionId: null,
    activeReimbursementRequestId: requestRef.id,
    idempotencyKey: idempotencyKey || null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  await expenseRef.set(expenseDoc);
  if (idempotencyRef) {
    await idempotencyRef.set({
      expenseId: expenseRef.id,
      createdByUserId: uid,
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  await requestRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId: expenseRef.id,
    requesterUserId: uid,
    respondentUserId,
    amountRequested: moneyMap(amountRequested.amountMinor, amountRequested.currency),
    approvedAmount: null,
    counterAmount: null,
    remainingBalance: moneyMap(amountRequested.amountMinor, amountRequested.currency),
    split,
    breakdown: breakdownToMap(breakdown),
    requestStatus,
    settlementStatus: "none",
    idempotencyKey: idempotencyKey || null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  try {
    await writeExpenseTimeline({
      caseId,
      expenseId: expenseRef.id,
      eventType: "expense_draft_created",
      actorUserId: uid,
      displayDescription: `Expense draft created: ${title}`,
      auditReference: `expense:${expenseRef.id}:draft`,
      newRequestStatus: "draft",
    });

    await commitCaseLedgerEvent({
      caseId,
      type: "expense_created",
      actorId: uid,
      title: "Expense created",
      description: title,
      data: {
        expenseId: expenseRef.id,
        amountMinor: total.amountMinor,
        currency: total.currency,
        amount: legacyAmount,
        title,
        status: "unpaid",
        requestStatus,
        schemaVersion: FINANCE_SCHEMA_VERSION,
      },
    });
  } catch (e) {
    await expenseRef.delete().catch(() => undefined);
    throw e;
  }

  return {
    expenseId: expenseRef.id,
    reimbursementRequestId: requestRef.id,
    amountRequestedMinor: amountRequested.amountMinor,
    currency: total.currency,
    requestStatus,
    deduped: false,
  };
});

/**
 * Registers an uploaded receipt/supporting document after client Storage upload.
 * Validates content type and writes immutable document + timeline rows.
 */
export const attachFinanceExpenseDocument = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const storagePath = String(data.storagePath ?? "").trim();
  const contentType = String(data.contentType ?? "").trim().toLowerCase();
  const fileName = trimMax(String(data.fileName ?? ""), 200);
  const kind = String(data.kind ?? "receipt").trim();
  const downloadUrl = String(data.downloadUrl ?? "").trim();
  const byteSize =
    typeof data.byteSize === "number" && Number.isInteger(data.byteSize)
      ? data.byteSize
      : null;

  if (!caseId || !expenseId || !storagePath) {
    throw new HttpsError(
      "invalid-argument",
      "caseId, expenseId, and storagePath are required."
    );
  }

  const expectedPrefix = `cases/${caseId}/expenses/${expenseId}/documents/`;
  if (!storagePath.startsWith(expectedPrefix)) {
    throw new HttpsError(
      "invalid-argument",
      "storagePath must be under the expense documents folder."
    );
  }
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    throw new HttpsError(
      "invalid-argument",
      "contentType must be jpeg, png, heic/heif, or pdf."
    );
  }
  const allowedKinds = new Set([
    "receipt",
    "supporting_document",
    "insurance_statement",
    "court_order_reference",
    "other",
  ]);
  if (!allowedKinds.has(kind)) {
    throw new HttpsError("invalid-argument", `Unknown document kind: ${kind}`);
  }
  if (downloadUrl && !downloadUrl.startsWith("https://")) {
    throw new HttpsError("invalid-argument", "downloadUrl must be https.");
  }

  await assertParentCaseMember(caseId, uid);

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const expenseSnap = await expenseRef.get();
  if (!expenseSnap.exists) {
    throw new HttpsError("not-found", "Expense not found.");
  }
  const expenseData = expenseSnap.data() as Record<string, unknown>;
  assertIsRequester(expenseData, uid, "upload receipts for this expense");

  const docRef = expenseRef.collection("documents").doc();
  await docRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    expenseId,
    kind,
    storagePath,
    contentType,
    fileName: fileName || null,
    byteSize,
    downloadUrl: downloadUrl || null,
    uploadedByUserId: uid,
    uploadedAt: FieldValue.serverTimestamp(),
    isOriginalEvidence: true,
  });

  const updates: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (kind === "receipt" && downloadUrl) {
    updates.receiptUrl = downloadUrl;
  }
  await expenseRef.update(updates);

  await writeExpenseTimeline({
    caseId,
    expenseId,
    eventType: "receipt_uploaded",
    actorUserId: uid,
    displayDescription:
      kind === "receipt" ? "Receipt uploaded" : "Supporting document uploaded",
    auditReference: `expense:${expenseId}:document:${docRef.id}`,
    relatedRecordId: docRef.id,
    metadata: { kind, contentType, storagePath },
  });

  return { documentId: docRef.id };
});

/**
 * Submit a draft reimbursement request. Requires at least one receipt document.
 * No exceptions — receipt must be on file before the other parent is notified.
 */
export const submitFinanceExpense = onCall(async (request) => {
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
  assertIsRequester(prev, uid, "submit this reimbursement request");

  const status = String(prev.requestStatus ?? "draft");
  if (status !== "draft" && status !== "needs_information") {
    throw new HttpsError(
      "failed-precondition",
      `Expense in status ${status} cannot be submitted.`
    );
  }

  const docsSnap = await expenseRef
    .collection("documents")
    .where("kind", "==", "receipt")
    .limit(1)
    .get();
  const hasReceiptUrl = String(prev.receiptUrl ?? "").trim().startsWith("https://");
  if (docsSnap.empty && !hasReceiptUrl) {
    throw new HttpsError(
      "failed-precondition",
      "A receipt photo or PDF is required before submitting a payment request."
    );
  }

  let respondentUserId = String(prev.respondentUserId ?? "").trim();
  if (!respondentUserId) {
    respondentUserId = await resolveOtherParentUid(caseId, uid);
  }
  if (!respondentUserId) {
    throw new HttpsError(
      "failed-precondition",
      "Link a co-parent before submitting a reimbursement request."
    );
  }

  const previousStatus = status;
  const nextStatus = "submitted";
  await expenseRef.update({
    requestStatus: nextStatus,
    respondentUserId,
    status: "unpaid",
    paid: false,
    updatedAt: FieldValue.serverTimestamp(),
  });

  const activeReqId = String(prev.activeReimbursementRequestId ?? "");
  if (activeReqId) {
    await expenseRef.collection("reimbursementRequests").doc(activeReqId).set(
      {
        requestStatus: nextStatus,
        respondentUserId,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  await writeExpenseTimeline({
    caseId,
    expenseId,
    eventType: "expense_submitted",
    actorUserId: uid,
    displayDescription: `Expense submitted: ${String(prev.title ?? "expense")}`,
    auditReference: `expense:${expenseId}:submitted`,
    previousRequestStatus: previousStatus,
    newRequestStatus: nextStatus,
  });

  return { ok: true, requestStatus: nextStatus, respondentUserId };
});

const MATERIAL_KEYS = [
  "title",
  "description",
  "total",
  "purchaseDate",
  "category",
  "childIds",
  "split",
  "merchant",
  "dueDate",
  "notes",
  "courtOrderReference",
  "insuranceReimbursement",
  "discounts",
  "credits",
  "amountAlreadyPaidByRequester",
  "receiptExceptionReason",
  "receiptExceptionNotes",
] as const;

/**
 * Material edits create a revision snapshot and update the expense.
 * Submitted expenses are not silently overwritten.
 */
export const reviseFinanceExpense = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const changeSummary = trimMax(String(data.changeSummary ?? ""), 500);
  const patch = (data.patch ?? {}) as Record<string, unknown>;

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
  if (!snap.exists) {
    throw new HttpsError("not-found", "Expense not found.");
  }
  const prev = snap.data() as Record<string, unknown>;
  if (Number(prev.schemaVersion ?? 0) < FINANCE_SCHEMA_VERSION) {
    throw new HttpsError(
      "failed-precondition",
      "Only schema-v1 finance expenses can be revised with this API."
    );
  }

  const settlement = String(prev.settlementStatus ?? "none");
  if (settlement === "paid" || settlement === "partially_paid") {
    throw new HttpsError(
      "failed-precondition",
      "Paid or partially paid expenses cannot be revised."
    );
  }

  const requestStatus = String(prev.requestStatus ?? "draft");
  const lockedStatuses = new Set([
    "paid",
    "refunded",
    "archived",
    "chargeback_review",
  ]);
  if (lockedStatuses.has(requestStatus)) {
    throw new HttpsError(
      "failed-precondition",
      `Expense in status ${requestStatus} cannot be revised.`
    );
  }

  const next: Record<string, unknown> = { ...prev };
  for (const key of MATERIAL_KEYS) {
    if (key in patch) {
      if (key === "description") {
        next.detailDescription = patch[key];
      } else {
        next[key] = patch[key];
      }
    }
  }

  // Recompute split when amounts/split change.
  let breakdown: SplitBreakdown;
  try {
    const total = moneyFromMap(next.total, "total");
    if (total.amountMinor <= 0) {
      throw new SplitCalculationError("total must be positive");
    }
    const split = parseSplitInput(next.split);
    breakdown = calculateSplit({
      original: total,
      split,
      insuranceReimbursement: optionalMoney(
        next.insuranceReimbursement,
        total.currency,
        "insuranceReimbursement"
      ),
      discounts: optionalMoney(next.discounts, total.currency, "discounts"),
      credits: optionalMoney(next.credits, total.currency, "credits"),
      amountAlreadyPaid: optionalMoney(
        next.amountAlreadyPaidByRequester,
        total.currency,
        "amountAlreadyPaidByRequester"
      ),
    });
    next.total = moneyMap(total.amountMinor, total.currency);
    next.amountMinor = total.amountMinor;
    next.currency = total.currency;
    next.amount = majorNumberFromMinor(total.amountMinor);
    next.amountRequested = moneyMap(
      breakdown.finalReimbursementRequested.amountMinor,
      total.currency
    );
    next.splitBreakdown = breakdownToMap(breakdown);
    next.split = split;
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Invalid revision amounts";
    throw new HttpsError("invalid-argument", msg);
  }

  if (typeof next.title === "string") {
    next.title = trimMax(String(next.title), 200);
  }
  if (typeof next.category === "string" && !CATEGORIES.has(String(next.category))) {
    throw new HttpsError("invalid-argument", "Unknown category.");
  }

  const revisionsCol = expenseRef.collection("revisions");
  const priorCount = (await revisionsCol.count().get()).data().count ?? 0;
  const revisionNumber = priorCount + 1;
  const revisionRef = revisionsCol.doc();

  // Snapshot previous authoritative fields (no server timestamps objects).
  const snapshot: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (k === "createdAt" || k === "updatedAt") continue;
    snapshot[k] = v;
  }

  await revisionRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    expenseId,
    revisionNumber,
    createdByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
    changeSummary: changeSummary || null,
    snapshot,
  });

  next.currentRevisionId = revisionRef.id;
  next.updatedAt = FieldValue.serverTimestamp();
  // Keep legacy description in sync for list UI.
  const title = String(next.title ?? "");
  const merchant = next.merchant ? String(next.merchant) : "";
  const notes = next.notes ? String(next.notes) : "";
  const desc = next.description ? String(next.description) : "";
  next.description =
    desc ||
    [title, merchant ? `Merchant: ${merchant}` : "", notes ? `Notes: ${notes}` : ""]
      .filter(Boolean)
      .join(" | ");

  await expenseRef.set(next, { merge: false });

  const activeReqId = String(prev.activeReimbursementRequestId ?? "");
  if (activeReqId) {
    await expenseRef
      .collection("reimbursementRequests")
      .doc(activeReqId)
      .set(
        {
          amountRequested: next.amountRequested,
          split: next.split,
          breakdown: next.splitBreakdown,
          remainingBalance: next.amountRequested,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  }

  await writeExpenseTimeline({
    caseId,
    expenseId,
    eventType: "revision_created",
    actorUserId: uid,
    displayDescription: changeSummary || `Expense revision #${revisionNumber}`,
    auditReference: `expense:${expenseId}:revision:${revisionRef.id}`,
    relatedRecordId: revisionRef.id,
    previousRequestStatus: requestStatus,
    newRequestStatus: requestStatus,
    metadata: { revisionNumber },
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "expense_revised",
      actorId: uid,
      title: "Expense revised",
      description: changeSummary || `Revision #${revisionNumber}`,
      data: {
        expenseId,
        revisionId: revisionRef.id,
        revisionNumber,
        amountMinor: breakdown.finalReimbursementRequested.amountMinor,
        currency: breakdown.currency,
        schemaVersion: FINANCE_SCHEMA_VERSION,
      },
    });
  } catch (e) {
    // Revision + expense already written; surface ledger failure to caller.
    throw e;
  }

  return {
    revisionId: revisionRef.id,
    revisionNumber,
    amountRequestedMinor: breakdown.finalReimbursementRequested.amountMinor,
  };
});
