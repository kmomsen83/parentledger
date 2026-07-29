import { FieldValue } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { GEMINI_MODEL_QUALITY_ID } from "../ai/gemini_provider";
import { geminiApiKey } from "../ai/gemini_secret";
import { getMgeOrchestrator } from "../ai/mge_orchestrator";
import { requireAuthUid } from "../callable_auth";
import { assertCaseMember, commitCaseLedgerEvent } from "../case_event_ledger";
import { db } from "../firebase_init";
import {
  assertDisputeCenterEnabled,
  assertFinancialReportsEnabled,
  assertMgeAiReceiptsEnabled,
  assertMgeMessageRewriteEnabled,
} from "./guards";
import { assertFinancialExpensesEnabled } from "./feature_flags";
import { assertIsRespondent } from "./finance_party_guards";
import { moneyMap } from "./money";

const rynoAiOpts = { secrets: [geminiApiKey] };

function parseJsonObject<T extends Record<string, unknown>>(
  text: string,
  label: string
): T {
  const trimmed = text.trim();
  const tryParse = (raw: string): T | null => {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };
  const direct = tryParse(trimmed);
  if (direct) return direct;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const nested = tryParse(trimmed.slice(start, end + 1));
    if (nested) return nested;
  }
  throw new HttpsError("internal", `Ryno could not parse ${label}.`);
}

async function loadReceiptImage(params: {
  caseId: string;
  expenseId: string;
  documentId?: string;
  receiptUrl?: string;
}): Promise<{ mimeType: string; base64: string; documentId: string | null } | null> {
  const expenseRef = db
    .collection("cases")
    .doc(params.caseId)
    .collection("expenses")
    .doc(params.expenseId);

  let storagePath = "";
  let downloadUrl = (params.receiptUrl || "").trim();
  let documentId = params.documentId || null;
  let contentType = "image/jpeg";

  if (params.documentId) {
    const docSnap = await expenseRef.collection("documents").doc(params.documentId).get();
    if (docSnap.exists) {
      const d = docSnap.data() as Record<string, unknown>;
      storagePath = String(d["storagePath"] ?? "").trim();
      downloadUrl = String(d["downloadUrl"] ?? downloadUrl).trim();
      contentType = String(d["contentType"] ?? contentType).trim() || contentType;
      documentId = docSnap.id;
    }
  } else {
    const docs = await expenseRef
      .collection("documents")
      .where("kind", "==", "receipt")
      .limit(1)
      .get();
    if (!docs.empty) {
      const d = docs.docs[0].data() as Record<string, unknown>;
      storagePath = String(d["storagePath"] ?? "").trim();
      downloadUrl = String(d["downloadUrl"] ?? downloadUrl).trim();
      contentType = String(d["contentType"] ?? contentType).trim() || contentType;
      documentId = docs.docs[0].id;
    }
  }

  try {
    if (storagePath) {
      const bucket = getStorage().bucket();
      const file = bucket.file(storagePath);
      const [buf] = await file.download();
      if (buf.length > 0 && buf.length < 8_000_000) {
        return {
          mimeType: contentType.startsWith("image/") ? contentType : "image/jpeg",
          base64: buf.toString("base64"),
          documentId,
        };
      }
    }
  } catch {
    /* fall through to URL fetch */
  }

  if (downloadUrl.startsWith("https://")) {
    try {
      const res = await fetch(downloadUrl);
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || contentType).split(";")[0].trim();
      if (ct === "application/pdf") {
        // Text-only verify for PDFs (no multimodal PDF in this path).
        return null;
      }
      const ab = await res.arrayBuffer();
      if (ab.byteLength === 0 || ab.byteLength > 8_000_000) return null;
      return {
        mimeType: ct.startsWith("image/") ? ct : "image/jpeg",
        base64: Buffer.from(ab).toString("base64"),
        documentId,
      };
    } catch {
      return null;
    }
  }
  return null;
}

const FINANCE_SCHEMA_VERSION = 1;

const DISPUTE_REASONS = new Set([
  "incorrect_amount",
  "receipt_does_not_match",
  "expense_not_agreed_upon",
  "incorrect_split",
  "duplicate_request",
  "already_paid",
  "wrong_child",
  "insurance_reimbursement_missing",
  "court_order_disagreement",
  "other",
]);

function trimMax(s: string, max: number): string {
  const t = s.trim();
  return t.length <= max ? t : t.slice(0, max);
}

export const openExpenseDispute = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();
  await assertDisputeCenterEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const reason = String(data.reason ?? "").trim();
  const statement = trimMax(String(data.statement ?? ""), 8000);
  const counterAmountMinor =
    typeof data.counterAmountMinor === "number" &&
    Number.isInteger(data.counterAmountMinor)
      ? data.counterAmountMinor
      : null;

  if (!caseId || !expenseId || !DISPUTE_REASONS.has(reason) || !statement) {
    throw new HttpsError(
      "invalid-argument",
      "caseId, expenseId, valid reason, and statement are required."
    );
  }

  await assertCaseMember(caseId, uid);
  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const snap = await expenseRef.get();
  if (!snap.exists) throw new HttpsError("not-found", "Expense not found.");
  const expense = snap.data() as Record<string, unknown>;
  if (Number(expense.schemaVersion ?? 0) < 1) {
    throw new HttpsError("failed-precondition", "Not a schema-v1 expense.");
  }

  assertIsRespondent(expense, uid, "open a dispute on this request");

  const disputeRef = expenseRef.collection("disputes").doc();
  const currency = String(expense.currency ?? "USD");
  await disputeRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId,
    openedByUserId: uid,
    reason,
    statement,
    counterAmount:
      counterAmountMinor == null ? null : moneyMap(counterAmountMinor, currency),
    status: "open",
    mediationNote: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await expenseRef.update({
    requestStatus: "disputed",
    updatedAt: FieldValue.serverTimestamp(),
  });

  await expenseRef.collection("timeline").add({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    expenseId,
    eventType: "dispute_opened",
    actorUserId: uid,
    serverTimestamp: FieldValue.serverTimestamp(),
    relatedRecordId: disputeRef.id,
    previousRequestStatus: String(expense.requestStatus ?? ""),
    newRequestStatus: "disputed",
    auditReference: `expense:${expenseId}:dispute:${disputeRef.id}`,
    displayDescription: "Dispute opened",
    metadata: { reason },
  });

  await commitCaseLedgerEvent({
    caseId,
    type: "expense_denied",
    actorId: uid,
    title: "Dispute opened",
    description: statement.slice(0, 200),
    data: { expenseId, disputeId: disputeRef.id, reason },
  });

  return { disputeId: disputeRef.id };
});

export const addDisputeResponse = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertDisputeCenterEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const disputeId = String(data.disputeId ?? "").trim();
  const text = trimMax(String(data.text ?? ""), 8000);
  if (!caseId || !expenseId || !disputeId || !text) {
    throw new HttpsError("invalid-argument", "Missing required fields.");
  }
  await assertCaseMember(caseId, uid);
  const disputeRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("disputes")
    .doc(disputeId);
  const msgRef = disputeRef.collection("messages").doc();
  await msgRef.set({
    senderUserId: uid,
    text,
    createdAt: FieldValue.serverTimestamp(),
  });
  await disputeRef.update({ updatedAt: FieldValue.serverTimestamp() });
  await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("timeline")
    .add({
      schemaVersion: FINANCE_SCHEMA_VERSION,
      caseId,
      expenseId,
      eventType: "dispute_response_added",
      actorUserId: uid,
      serverTimestamp: FieldValue.serverTimestamp(),
      relatedRecordId: msgRef.id,
      auditReference: `expense:${expenseId}:dispute:${disputeId}:msg:${msgRef.id}`,
      displayDescription: "Dispute response added",
      metadata: {},
    });
  return { messageId: msgRef.id };
});

/**
 * Neutral dispute summary — does not decide who is correct.
 */
export const summarizeDisputeNeutral = onCall(rynoAiOpts, async (request) => {
  const uid = requireAuthUid(request);
  await assertDisputeCenterEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const disputeId = String(data.disputeId ?? "").trim();
  await assertCaseMember(caseId, uid);

  const expenseSnap = await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .get();
  const disputeSnap = await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId)
    .collection("disputes")
    .doc(disputeId)
    .get();
  if (!expenseSnap.exists || !disputeSnap.exists) {
    throw new HttpsError("not-found", "Expense or dispute not found.");
  }
  const expense = expenseSnap.data() as Record<string, unknown>;
  const dispute = disputeSnap.data() as Record<string, unknown>;
  const total = expense.total as { amountMinor?: number; currency?: string } | undefined;
  const requested = expense.amountRequested as
    | { amountMinor?: number; currency?: string }
    | undefined;

  const prompt = [
    "You are Ryno inside ParentLedger. Write a brief neutral dispute summary for co-parents.",
    "Facts only from the records below. No legal advice. No credibility judgments.",
    "Return plain text (3–8 short sentences). Use party roles (requester/respondent), not system IDs.",
    "",
    `Expense total (minor units): ${total?.amountMinor ?? "unknown"} ${total?.currency ?? "USD"}`,
    `Requested reimbursement (minor units): ${requested?.amountMinor ?? "unknown"} ${requested?.currency ?? "USD"}`,
    `Dispute reason: ${String(dispute.reason ?? "")}`,
    `Opening statement: ${String(dispute.statement ?? "")}`,
  ].join("\n");

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      familyId: caseId,
      featureType: "expenseClassification",
      operationType: "summarizeDisputeNeutral",
    },
    request: {
      prompt,
      model: GEMINI_MODEL_QUALITY_ID,
      temperature: 0.2,
      maxOutputTokens: 700,
    },
    routingReason: "featureOptimized",
    validation: { noProhibitedLegalConclusion: true, familyScopeOk: true },
  });

  return {
    summary: result.text.trim(),
    modelVersion: "ryno-dispute-summary-v1",
    aiRequestId: result.aiRequestId,
  };
});

/**
 * Rewrites emotional text into neutral language. Never auto-sends.
 */
export const rewriteMessageNeutral = onCall(rynoAiOpts, async (request) => {
  const uid = requireAuthUid(request);
  await assertMgeMessageRewriteEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const original = trimMax(String(data.original ?? ""), 4000);
  if (!original) {
    throw new HttpsError("invalid-argument", "original text is required.");
  }

  const prompt = [
    "You are Ryno inside ParentLedger. Rewrite the message into calm, factual, court-safe co-parent language.",
    "Keep the same logistics intent. Remove insults, threats, and sarcasm.",
    "Return JSON only: {\"suggested\":\"...\"}",
    "",
    "ORIGINAL:",
    original,
  ].join("\n");

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "messageRewrite",
      operationType: "rewriteMessageNeutral",
    },
    request: {
      prompt,
      temperature: 0.25,
      maxOutputTokens: 500,
      responseMimeType: "application/json",
    },
    routingReason: "featureOptimized",
    validation: { noProhibitedLegalConclusion: true },
  });

  const parsed = parseJsonObject<{ suggested?: string }>(result.text, "rewrite");
  const suggested = String(parsed.suggested ?? "").trim() || original;

  return {
    original,
    suggested,
    label: "Ryno suggestion — review before sending.",
    modelVersion: "ryno-neutral-rewrite-v1",
    autoSend: false,
    aiRequestId: result.aiRequestId,
  };
});

export const createFinancialReportExport = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialReportsEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const reportType = String(data.reportType ?? "expense_timeline").trim();
  if (!caseId) throw new HttpsError("invalid-argument", "caseId required");
  await assertCaseMember(caseId, uid);

  const expenses = await db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .limit(200)
    .get();

  const rows = expenses.docs.map((d) => {
    const m = d.data();
    return {
      id: d.id,
      title: m.title ?? m.description ?? "",
      amountMinor: m.amountMinor ?? null,
      currency: m.currency ?? "USD",
      requestStatus: m.requestStatus ?? m.status ?? "",
      settlementStatus: m.settlementStatus ?? "none",
    };
  });

  const exportRef = db.collection("reportExports").doc();
  const integrityId = exportRef.id;
  const disclaimer =
    "This report organizes records entered by ParentLedger users. ParentLedger and MGE AI do not verify legal responsibility, determine credibility, or provide legal advice.";

  await exportRef.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    reportType,
    createdByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
    integrityId,
    disclaimer,
    rowCount: rows.length,
    rows,
    status: "ready",
    // Court-ready organization — not court-admissible claim.
    organizationLabel: "designed for legal review",
  });

  return {
    exportId: exportRef.id,
    integrityId,
    disclaimer,
    rowCount: rows.length,
    rows,
  };
});

export const createRecurringExpenseSchedule = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertFinancialExpensesEnabled();
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const title = trimMax(String(data.title ?? ""), 200);
  const amountMinor = data.amountMinor;
  const currency = String(data.currency ?? "USD");
  const childId = String(data.childId ?? "").trim();
  const cadence = String(data.cadence ?? "monthly").trim();
  const startDate = String(data.startDate ?? "").trim();
  const endDate = data.endDate ? String(data.endDate).trim() : null;
  const autoCreateDraft = data.autoCreateDraft === true;

  if (
    !caseId ||
    !title ||
    typeof amountMinor !== "number" ||
    !Number.isInteger(amountMinor) ||
    amountMinor <= 0 ||
    !startDate
  ) {
    throw new HttpsError("invalid-argument", "Invalid recurring schedule.");
  }
  await assertCaseMember(caseId, uid);

  const ref = db
    .collection("cases")
    .doc(caseId)
    .collection("recurringExpenses")
    .doc();
  await ref.set({
    schemaVersion: FINANCE_SCHEMA_VERSION,
    caseId,
    title,
    amount: moneyMap(amountMinor, currency),
    childId: childId || null,
    cadence,
    startDate,
    endDate,
    split: data.split ?? { type: "fifty_fifty" },
    autoCreateDraft,
    // Never auto-request or charge without explicit later authorization.
    autoSubmit: false,
    autoCharge: false,
    createdByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    active: true,
  });

  return { recurringExpenseId: ref.id };
});

/**
 * Ryno receipt verification — extracts totals/merchant/date from the receipt image
 * and compares to the expense claim. Advisory only; never auto-writes money fields.
 */
export const analyzeReceiptWithMgeAi = onCall(rynoAiOpts, async (request) => {
  const uid = requireAuthUid(request);
  await assertMgeAiReceiptsEnabled();
  await assertFinancialExpensesEnabled();

  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = String(data.caseId ?? "").trim();
  const expenseId = String(data.expenseId ?? "").trim();
  const documentId = String(data.documentId ?? "").trim();
  if (!caseId || !expenseId) {
    throw new HttpsError("invalid-argument", "caseId and expenseId required");
  }
  await assertCaseMember(caseId, uid);

  const expenseRef = db
    .collection("cases")
    .doc(caseId)
    .collection("expenses")
    .doc(expenseId);
  const expenseSnap = await expenseRef.get();
  if (!expenseSnap.exists) {
    throw new HttpsError("not-found", "Expense not found.");
  }
  const expense = expenseSnap.data() as Record<string, unknown>;
  const claimedMinor =
    typeof expense.amountMinor === "number"
      ? expense.amountMinor
      : Math.round(Number(expense.amount ?? 0) * 100);
  const claimedCurrency = String(expense.currency ?? "USD");
  const claimedMerchant = String(expense.merchant ?? "").trim();
  const claimedTitle = String(expense.title ?? expense.description ?? "").trim();
  const claimedPurchaseDate = String(expense.purchaseDate ?? "").trim();

  const jobRef = db.collection("aiProcessingJobs").doc();
  await jobRef.set({
    type: "receipt_analysis",
    caseId,
    expenseId,
    documentId: documentId || null,
    status: "ai_processing",
    modelVersion: "ryno-receipt-v1",
    createdByUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  const image = await loadReceiptImage({
    caseId,
    expenseId,
    documentId: documentId || undefined,
    receiptUrl: String(expense.receiptUrl ?? ""),
  });

  if (!image) {
    await jobRef.set(
      {
        status: "ai_unavailable",
        note: "No readable receipt image found.",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    throw new HttpsError(
      "failed-precondition",
      "Upload a receipt photo before asking Ryno to verify it."
    );
  }

  const prompt = [
    "You are Ryno verifying a co-parent expense receipt inside ParentLedger.",
    "Read the receipt image carefully. Return JSON only:",
    "{",
    '  "merchant": string|null,',
    '  "purchaseDate": "YYYY-MM-DD"|null,',
    '  "totalAmountMinor": integer|null,  // cents',
    '  "currency": "USD"|string|null,',
    '  "suggestedCategory": string|null,',
    '  "flags": string[],  // from: amount_mismatch, date_mismatch, low_quality_image, missing_total, possibly_incomplete, currency_mismatch',
    '  "overallConfidence": "high"|"medium"|"low",',
    '  "verificationSummary": string  // 1-3 short sentences for the parent, plain English',
    '  "matchesClaimedTotal": boolean|null,',
    '  "matchesClaimedMerchant": boolean|null',
    "}",
    "Never give legal advice. Never invent illegible fields — use null.",
    "",
    "CLAIMED ON EXPENSE:",
    `title=${claimedTitle}`,
    `merchant=${claimedMerchant || "(none)"}`,
    `purchaseDate=${claimedPurchaseDate || "(none)"}`,
    `amountMinor=${claimedMinor}`,
    `currency=${claimedCurrency}`,
  ].join("\n");

  try {
    const orch = getMgeOrchestrator();
    const result = await orch.generate({
      ctx: {
        requestingUserId: uid,
        requestingRole: "parent",
        familyId: caseId,
        featureType: "receiptExtraction",
        operationType: "analyzeReceiptWithMgeAi",
        retrievalRequired: true,
      },
      request: {
        prompt,
        model: GEMINI_MODEL_QUALITY_ID,
        temperature: 0.1,
        maxOutputTokens: 900,
        responseMimeType: "application/json",
        inlineImages: [
          { mimeType: image.mimeType, base64: image.base64 },
        ],
      },
      routingReason: "featureOptimized",
      validation: {
        familyScopeOk: true,
        noProhibitedLegalConclusion: true,
        structuredOutputParsed: true,
      },
    });

    const parsed = parseJsonObject<{
      merchant?: string | null;
      purchaseDate?: string | null;
      totalAmountMinor?: number | null;
      currency?: string | null;
      suggestedCategory?: string | null;
      flags?: unknown;
      overallConfidence?: string;
      verificationSummary?: string;
      matchesClaimedTotal?: boolean | null;
      matchesClaimedMerchant?: boolean | null;
    }>(result.text, "receipt verification");

    const extractedMinor =
      typeof parsed.totalAmountMinor === "number" &&
      Number.isFinite(parsed.totalAmountMinor)
        ? Math.round(parsed.totalAmountMinor)
        : null;
    const flags = new Set<string>();
    if (Array.isArray(parsed.flags)) {
      for (const f of parsed.flags) flags.add(String(f));
    }
    if (
      extractedMinor != null &&
      claimedMinor > 0 &&
      Math.abs(extractedMinor - claimedMinor) > 1
    ) {
      flags.add("amount_mismatch");
    }
    if (extractedMinor == null) flags.add("missing_total");

    // Soft duplicate hint against other expenses on the same case (not a fraud finding).
    try {
      const peers = await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .limit(80)
        .get();
      const merchantKey = String(parsed.merchant ?? claimedMerchant ?? "")
        .trim()
        .toLowerCase();
      const dateKey = String(parsed.purchaseDate ?? claimedPurchaseDate ?? "")
        .trim()
        .slice(0, 10);
      for (const peer of peers.docs) {
        if (peer.id === expenseId) continue;
        const p = peer.data() as Record<string, unknown>;
        const pMerchant = String(p.merchant ?? "")
          .trim()
          .toLowerCase();
        const pDate = String(p.purchaseDate ?? "").trim().slice(0, 10);
        let pMinor: number | null = null;
        const total = p.total as { amountMinor?: number } | undefined;
        const requested = p.amountRequested as { amountMinor?: number } | undefined;
        if (typeof total?.amountMinor === "number") pMinor = total.amountMinor;
        else if (typeof requested?.amountMinor === "number")
          pMinor = requested.amountMinor;
        else if (typeof p.amountMinor === "number") pMinor = p.amountMinor;
        else if (typeof p.amount === "number")
          pMinor = Math.round(Number(p.amount) * 100);
        const amountMatch =
          extractedMinor != null && pMinor != null && extractedMinor === pMinor;
        const merchantMatch =
          merchantKey.length > 0 && pMerchant.length > 0 && merchantKey === pMerchant;
        const dateMatch =
          dateKey.length > 0 && pDate.length > 0 && dateKey === pDate;
        if ((merchantMatch && amountMatch) || (amountMatch && dateMatch)) {
          flags.add("duplicate_upload");
          break;
        }
      }
    } catch {
      // ignore peer scan failures — advisory only
    }

    const flagList = Array.from(flags);
    const reviewState =
      flagList.length > 0 ? "manual_review_required" : "ai_review_ready";
    const summary =
      String(parsed.verificationSummary ?? "").trim() ||
      (reviewState === "ai_review_ready"
        ? "Ryno reviewed the receipt and it looks consistent with this expense. Confirm the details before submitting."
        : "Ryno found issues to double-check on this receipt. Review the flags before submitting.");

    const analysis = {
      schemaVersion: FINANCE_SCHEMA_VERSION,
      expenseId,
      documentId: image.documentId,
      reviewState,
      modelVersion: "ryno-receipt-v1",
      processedAt: new Date().toISOString(),
      merchant: parsed.merchant ?? null,
      purchaseDate: parsed.purchaseDate ?? null,
      total:
        extractedMinor == null
          ? null
          : moneyMap(extractedMinor, String(parsed.currency ?? claimedCurrency)),
      currency: parsed.currency ?? claimedCurrency,
      suggestedCategory: parsed.suggestedCategory ?? null,
      flags: flagList,
      overallConfidenceLabel: parsed.overallConfidence ?? "medium",
      verificationSummary: summary,
      matchesClaimedTotal: parsed.matchesClaimedTotal ?? null,
      matchesClaimedMerchant: parsed.matchesClaimedMerchant ?? null,
      aiRequestId: result.aiRequestId,
    };

    await expenseRef.set(
      {
        rynoReceiptAnalysis: analysis,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    await expenseRef.collection("timeline").add({
      schemaVersion: FINANCE_SCHEMA_VERSION,
      caseId,
      expenseId,
      eventType: "receipt_analyzed",
      actorUserId: uid,
      serverTimestamp: FieldValue.serverTimestamp(),
      auditReference: `expense:${expenseId}:ryno_receipt`,
      displayDescription: "Ryno verified receipt",
      metadata: { flags: flagList, reviewState },
    });

    await jobRef.set(
      {
        status: reviewState,
        result: analysis,
        updatedAt: FieldValue.serverTimestamp(),
        aiRequestId: result.aiRequestId,
      },
      { merge: true }
    );

    return {
      jobId: jobRef.id,
      reviewState,
      flags: flagList,
      analysis,
      message: summary,
      aiRequestId: result.aiRequestId,
    };
  } catch (e) {
    await jobRef.set(
      {
        status: "ai_unavailable",
        note: e instanceof Error ? e.message.slice(0, 200) : "verify_failed",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    if (e instanceof HttpsError) throw e;
    throw new HttpsError(
      "internal",
      "Ryno could not verify this receipt. Please confirm details manually."
    );
  }
});
