/**
 * Resolve and enforce requester vs respondent for co-parent finance expenses.
 */
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../firebase_init";

export async function resolveOtherParentUid(
  caseId: string,
  requesterUid: string
): Promise<string> {
  const caseSnap = await db.collection("cases").doc(caseId).get();
  const caseData = caseSnap.data() as Record<string, unknown> | undefined;
  const members = (
    (caseData?.memberIds as string[] | undefined) ??
    (caseData?.participants as string[] | undefined) ??
    (caseData?.parents as string[] | undefined) ??
    []
  )
    .map((m) => String(m ?? "").trim())
    .filter(Boolean);

  const otherParents: string[] = [];
  for (const mid of members) {
    if (mid === requesterUid) continue;
    const u = await db.collection("users").doc(mid).get();
    const role = String(u.data()?.role ?? "parent")
      .trim()
      .toLowerCase();
    if (role === "attorney" || role === "third_party") continue;
    otherParents.push(mid);
  }
  return otherParents[0] ?? members.find((m) => m !== requesterUid) ?? "";
}

export function requesterUidFromExpense(expense: Record<string, unknown>): string {
  return String(expense.createdByUserId ?? expense.createdBy ?? "").trim();
}

export function respondentUidFromExpense(expense: Record<string, unknown>): string {
  return String(expense.respondentUserId ?? "").trim();
}

/** The parent who received the reimbursement request (must pay / may dispute). */
export function assertIsRespondent(
  expense: Record<string, unknown>,
  uid: string,
  actionLabel: string
): void {
  const requester = requesterUidFromExpense(expense);
  const respondent = respondentUidFromExpense(expense);
  if (requester && requester === uid) {
    throw new HttpsError(
      "permission-denied",
      `The parent who submitted this expense cannot ${actionLabel}.`
    );
  }
  if (respondent && respondent !== uid) {
    throw new HttpsError(
      "permission-denied",
      `Only the parent who received this reimbursement request can ${actionLabel}.`
    );
  }
  if (!respondent && requester && requester !== uid) {
    // Legacy docs without respondentUserId: any non-creator parent.
    return;
  }
  if (!respondent) {
    throw new HttpsError(
      "failed-precondition",
      "This expense has no respondent parent linked yet."
    );
  }
}

export function assertIsRequester(
  expense: Record<string, unknown>,
  uid: string,
  actionLabel: string
): void {
  const requester = requesterUidFromExpense(expense);
  if (!requester || requester !== uid) {
    throw new HttpsError(
      "permission-denied",
      `Only the parent who created this expense can ${actionLabel}.`
    );
  }
}
