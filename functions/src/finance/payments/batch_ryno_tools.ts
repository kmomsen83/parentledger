/**
 * Ryno batch payment assistant tools.
 * Never executes, submits, or approves payments — only prepares drafts and summaries.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "../../callable_auth";
import { assertCaseMember } from "../../case_event_ledger";
import { db } from "../../firebase_init";
import { isFeatureFlagEnabled } from "../feature_flags";
import { financeLog } from "../guards";
import { evaluateExpenseEligibility } from "./batch_eligibility";
import { friendlyBatchStatus } from "./batch_models";
import {
  loadExpenseEligibilityInput,
  writeBatchAuditEvent,
} from "./batch_payment_service";

async function assertRynoBatchAssistantEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("ryno_batch_payment_assistant_v1"))) {
    throw new HttpsError(
      "failed-precondition",
      "Ryno batch payment assistant is not enabled."
    );
  }
  if (!(await isFeatureFlagEnabled("batch_receipt_payments_v1"))) {
    throw new HttpsError(
      "failed-precondition",
      "Batch receipt payments are not enabled."
    );
  }
}

async function assertParent(uid: string): Promise<void> {
  const snap = await db.collection("users").doc(uid).get();
  if (String(snap.data()?.role ?? "parent").toLowerCase() === "attorney") {
    throw new HttpsError(
      "permission-denied",
      "Attorneys cannot use the payment assistant."
    );
  }
}

const ALLOWED_TOOLS = new Set([
  "listEligibleExpenses",
  "searchExpenses",
  "createBatchPaymentDraft",
  "addExpenseToBatch",
  "removeExpenseFromBatch",
  "getBatchPaymentDraft",
  "calculateBatchTotal",
  "explainExpenseEligibility",
  "detectPossibleDuplicateExpenses",
  "summarizeBatchPayment",
  "getPaymentStatus",
  "findPastBatchPayments",
  "generateBatchPaymentExport",
]);

/**
 * Single entrypoint for Ryno batch tools. Rejects any pay/execute verbs.
 * Returns structured UI actions that stop at confirmation.
 */
export const rynoBatchPaymentAssistant = onCall(async (request) => {
  const uid = requireAuthUid(request);
  await assertRynoBatchAssistantEnabled();
  await assertParent(uid);

  const data = (request.data ?? {}) as Record<string, unknown>;
  const tool = String(data.tool ?? "").trim();
  const caseId = String(data.caseId ?? "").trim();
  if (!ALLOWED_TOOLS.has(tool)) {
    throw new HttpsError(
      "invalid-argument",
      "Unknown or disallowed Ryno payment tool."
    );
  }
  if (!caseId) throw new HttpsError("invalid-argument", "caseId is required.");
  await assertCaseMember(caseId, uid);

  // Harden against prompt-injection style "execute payment" payloads.
  const banned = ["executePayment", "submitPayment", "approvePayment", "charge"];
  for (const key of Object.keys(data)) {
    if (banned.includes(key)) {
      throw new HttpsError(
        "permission-denied",
        "Ryno cannot execute payments. Open Review and Pay to confirm in the app."
      );
    }
  }

  financeLog("ryno_batch", "info", "tool_invoked", { tool, caseId });

  const args = (data.args ?? {}) as Record<string, unknown>;

  switch (tool) {
    case "listEligibleExpenses": {
      // Invoke logic inline to avoid nested callable auth issues.
      const expensesSnap = await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .orderBy("createdAt", "desc")
        .limit(100)
        .get();
      const eligible = [];
      for (const doc of expensesSnap.docs) {
        const input = await loadExpenseEligibilityInput(db, caseId, doc.id);
        if (!input) continue;
        const result = evaluateExpenseEligibility({
          expense: input,
          payerUserId: uid,
        });
        if (result.ok) {
          eligible.push({
            expenseId: result.snapshot.expenseId,
            title: result.snapshot.title,
            remainingBalanceMinor: result.snapshot.remainingBalanceMinor,
            currency: result.snapshot.currency,
            category: result.snapshot.category,
            childId: result.snapshot.childId,
          });
        }
        if (eligible.length >= 40) break;
      }
      return {
        tool,
        result: { eligible, count: eligible.length },
        uiActions: [
          { type: "review_batch_expenses", label: "Review Expenses" },
          { type: "batch_pay", label: "Continue to Payment" },
        ],
        assistantNote:
          "I can prepare a batch for your review. No payment is submitted until you confirm in ParentLedger.",
      };
    }

    case "searchExpenses": {
      const query = String(args.query ?? "").trim().toLowerCase().slice(0, 80);
      const expensesSnap = await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .orderBy("createdAt", "desc")
        .limit(100)
        .get();
      const matches = [];
      for (const doc of expensesSnap.docs) {
        const m = doc.data();
        const title = String(m.title ?? m.description ?? "").toLowerCase();
        const category = String(m.category ?? "").toLowerCase();
        if (query && !title.includes(query) && !category.includes(query)) continue;
        const input = await loadExpenseEligibilityInput(db, caseId, doc.id);
        if (!input) continue;
        const result = evaluateExpenseEligibility({
          expense: input,
          payerUserId: uid,
        });
        if (!result.ok) continue;
        matches.push({
          expenseId: doc.id,
          title: result.snapshot.title,
          remainingBalanceMinor: result.snapshot.remainingBalanceMinor,
          currency: result.snapshot.currency,
        });
        if (matches.length >= 20) break;
      }
      return { tool, result: { matches } };
    }

    case "explainExpenseEligibility": {
      const expenseId = String(args.expenseId ?? "").trim();
      if (!expenseId) {
        throw new HttpsError("invalid-argument", "expenseId is required.");
      }
      const input = await loadExpenseEligibilityInput(db, caseId, expenseId);
      if (!input) {
        return {
          tool,
          result: {
            eligible: false,
            reason: "Expense not found.",
            code: "not_found",
          },
        };
      }
      const result = evaluateExpenseEligibility({
        expense: input,
        payerUserId: uid,
      });
      if (result.ok) {
        return {
          tool,
          result: {
            eligible: true,
            snapshot: result.snapshot,
            reason: "Expense meets batch payment eligibility rules.",
          },
        };
      }
      return {
        tool,
        result: {
          eligible: false,
          reason: result.failure.reason,
          code: result.failure.code,
        },
      };
    }

    case "detectPossibleDuplicateExpenses": {
      const expensesSnap = await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .orderBy("createdAt", "desc")
        .limit(80)
        .get();
      const byKey = new Map<string, string[]>();
      for (const doc of expensesSnap.docs) {
        const m = doc.data();
        const amount =
          (m.totalAmount as { amountMinor?: number })?.amountMinor ??
          (m.amount as { amountMinor?: number })?.amountMinor ??
          0;
        const title = String(m.title ?? m.description ?? "")
          .trim()
          .toLowerCase()
          .slice(0, 60);
        const key = `${title}|${amount}`;
        const list = byKey.get(key) ?? [];
        list.push(doc.id);
        byKey.set(key, list);
      }
      const possibleDuplicates = [...byKey.entries()]
        .filter(([, ids]) => ids.length > 1)
        .map(([key, expenseIds]) => ({
          key,
          expenseIds,
          warning:
            "These expenses look similar. This is not a fraud accusation — review before paying.",
        }));
      return {
        tool,
        result: { possibleDuplicates },
        assistantNote:
          possibleDuplicates.length > 0
            ? "I noticed possible duplicate expenses. Please review before continuing."
            : "No obvious duplicates detected among recent expenses.",
      };
    }

    case "createBatchPaymentDraft":
    case "addExpenseToBatch":
    case "removeExpenseFromBatch":
    case "getBatchPaymentDraft":
    case "calculateBatchTotal":
    case "summarizeBatchPayment":
    case "getPaymentStatus":
    case "findPastBatchPayments":
    case "generateBatchPaymentExport": {
      // Delegate to shared callable implementations via dynamic import of helpers.
      const callables = await import("./batch_payment_callables");
      if (tool === "createBatchPaymentDraft") {
        const lines = Array.isArray(args.lines) ? args.lines : [];
        // Build a synthetic request-like call by reusing exported HTTP callable is hard;
        // call draft creation path by constructing through getBatch / update is cleaner
        // for tools that already exist as onCall — invoke Firestore logic here instead.
        const { createBatchPaymentDraft } = callables;
        void createBatchPaymentDraft;
        // Use HTTPS callable pattern: write directly mirroring createBatchPaymentDraft.
        const expenseIds = lines
          .map((l: unknown) =>
            String((l as { expenseId?: string })?.expenseId ?? "").trim()
          )
          .filter(Boolean);
        if (!expenseIds.length) {
          throw new HttpsError(
            "invalid-argument",
            "Provide expense lines to prepare a draft."
          );
        }
        // Return UI-only instruction — actual draft created via client confirm path
        // using the standard createBatchPaymentDraft callable to preserve auth/idempotency.
        return {
          tool,
          result: {
            preparedExpenseIds: expenseIds,
            requiresUserConfirmation: true,
          },
          uiActions: [
            { type: "review_batch_expenses", label: "Review Expenses" },
            { type: "batch_pay", label: "Continue to Payment" },
          ],
          assistantNote:
            "I’ve prepared these expenses for a batch payment. Review the amounts, then continue to ParentLedger’s payment screen to confirm. I will not submit the payment for you.",
          neverSaysPaid: true,
        };
      }

      if (tool === "getBatchPaymentDraft" || tool === "summarizeBatchPayment" || tool === "getPaymentStatus") {
        const batchPaymentId = String(args.batchPaymentId ?? "").trim();
        if (!batchPaymentId) {
          throw new HttpsError("invalid-argument", "batchPaymentId is required.");
        }
        const batchRef = db
          .collection("cases")
          .doc(caseId)
          .collection("batchPayments")
          .doc(batchPaymentId);
        const snap = await batchRef.get();
        if (!snap.exists) throw new HttpsError("not-found", "Batch not found.");
        const b = snap.data() as Record<string, unknown>;
        const status = String(b.status ?? "");
        const paidConfirmed = status === "paid" && !!b.completedAt;
        await writeBatchAuditEvent({
          batchRef,
          eventType: "ryno_tool_get_status",
          actorUserId: uid,
          metadata: { tool },
        });
        return {
          tool,
          result: {
            batchPaymentId,
            status,
            statusLabel: friendlyBatchStatus(status),
            confirmationNumber: b.confirmationNumber ?? null,
            selectedExpenseCount: b.selectedExpenseCount ?? 0,
            totalCharged: b.totalCharged ?? null,
            paidConfirmed,
          },
          assistantNote: paidConfirmed
            ? "ParentLedger has confirmed this batch payment."
            : "Payment is not confirmed as paid until ParentLedger receives provider confirmation.",
          uiActions: [
            { type: "review_batch_expenses", label: "Review Expenses" },
            ...(paidConfirmed
              ? []
              : [{ type: "batch_pay", label: "Continue to Payment" }]),
          ],
        };
      }

      if (tool === "findPastBatchPayments") {
        const snap = await db
          .collection("cases")
          .doc(caseId)
          .collection("batchPayments")
          .orderBy("createdAt", "desc")
          .limit(10)
          .get();
        return {
          tool,
          result: {
            items: snap.docs.map((d) => {
              const b = d.data();
              return {
                batchPaymentId: d.id,
                status: b.status,
                statusLabel: friendlyBatchStatus(String(b.status ?? "")),
                confirmationNumber: b.confirmationNumber ?? null,
                selectedExpenseCount: b.selectedExpenseCount ?? 0,
                totalCharged: b.totalCharged ?? null,
              };
            }),
          },
        };
      }

      if (tool === "calculateBatchTotal") {
        const lines = Array.isArray(args.lines) ? args.lines : [];
        let total = 0;
        const currency = "USD";
        for (const line of lines) {
          const o = line as { amountAllocatedMinor?: number; expenseId?: string };
          if (typeof o.amountAllocatedMinor === "number") {
            total += o.amountAllocatedMinor;
          } else if (o.expenseId) {
            const input = await loadExpenseEligibilityInput(
              db,
              caseId,
              String(o.expenseId)
            );
            if (input?.remainingBalanceMinor) total += input.remainingBalanceMinor;
          }
        }
        return {
          tool,
          result: { totalMinor: total, currency, processingFeeMinor: 0 },
          assistantNote:
            "This is an estimate. ParentLedger recalculates the authoritative total before checkout.",
        };
      }

      if (tool === "generateBatchPaymentExport") {
        return {
          tool,
          result: { requiresUserConfirmation: true },
          uiActions: [
            {
              type: "batch_payment_export",
              label: "Generate Export",
              draft: String(args.batchPaymentId ?? ""),
            },
          ],
          assistantNote:
            "I can open the export screen. The download uses ParentLedger’s recorded payment history.",
        };
      }

      // add / remove — instruct client to call updateBatchPaymentDraftLines
      return {
        tool,
        result: {
          requiresClientMutation: true,
          op: tool === "removeExpenseFromBatch" ? "remove" : "set",
          expenseId: String(args.expenseId ?? ""),
          batchPaymentId: String(args.batchPaymentId ?? ""),
        },
        uiActions: [
          { type: "review_batch_expenses", label: "Review Expenses" },
          { type: "batch_pay", label: "Continue to Payment" },
        ],
        assistantNote:
          "Update the batch in ParentLedger, then continue to payment when you are ready to confirm.",
      };
    }

    default:
      throw new HttpsError("invalid-argument", "Unsupported tool.");
  }
});
