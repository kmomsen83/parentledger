/**
 * Server-side validation and transactions for critical co-parent flows.
 * Clients should call these callables instead of writing sensitive paths directly.
 */
import { db } from "./firebase_init";
import * as admin from "firebase-admin";
import { randomUUID } from "node:crypto";
import sgMail from "@sendgrid/mail";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { setGlobalOptions } from "firebase-functions/v2/options";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentCreated } from "firebase-functions/v2/firestore";

import { geminiApiKey } from "./ai/gemini_secret";
import { requireAuthUid } from "./callable_auth";
import { performFullAccountDeletion } from "./account_deletion";
import {
  assertCaseMember,
  commitCaseLedgerEvent,
  logCaseEvent,
  verifyCaseEventChain,
} from "./case_event_ledger";
import { COUNSEL_FLAGS as COUNSEL_ENTITLEMENT_FLAGS } from "./attorney_accounts";
import { provisionOrganizationForCaller } from "./legaltech/exhibits/org_membership";

export { logCaseEvent, verifyCaseEventChain };

export {
  analyzeFairness,
  classifyCoParentMessage,
  detectCompliance,
  detectViolations,
  generateCourtSummary,
} from "./gemini_ai";
export { smartAssistant } from "./smart_assistant";
export {
  rynoSearchCaseMessages,
  counselSearchCaseEvidence,
  rynoGetCaseBrief,
  rynoPrepareCourtPacket,
  rynoPrepareHearingPrep,
} from "./ryno_agent_bridge";
export { revenueCatWebhook } from "./revenuecat_webhook";
export {
  applyCounselSubscriptionDefaults,
  markParentContinueFree,
} from "./billing_callables";
export {
  adminPing,
  adminSearchUsers,
  adminListRecentUsers,
  adminGetDashboardStats,
  adminGetUser,
  adminGrantLifetime,
  adminGrantFreeMonth,
  adminGrantAttorneyPro,
  adminRevokePremium,
  adminRevokeCounsel,
  adminResetFreeTrial,
  adminGetFeatureFlags,
  adminSetFeatureFlags,
  adminRecordRefund,
  adminSetAccountDisabled,
  adminSetAdminClaim,
  adminSetPremiumExpiry,
  adminDeleteUser,
  adminListRefunds,
  adminUpdateUserProfile,
  adminConnectCoParents,
  adminDisconnectCoParents,
  adminListAuditLog,
  adminListAttorneys,
  adminListPendingAttorneyVerifications,
  adminLinkAttorneyToCase,
  adminUnlinkAttorneyFromCase,
  adminGetPushStatus,
  adminSendTestPush,
  adminGetCase,
  adminSoftDeleteCase,
  adminGetPaymentAccount,
  adminListSupportEmails,
  adminRevokeCoparentInvite,
  adminCancelAttorneyClientInvitation,
  adminClearFcmTokens,
  adminListBillingIssues,
} from "./admin_callables";
export {
  adminInviteAdmin,
  adminListAdminTeam,
  adminRevokeAdminInvite,
  adminGetAdminInvite,
  adminAcceptAdminInvite,
} from "./admin_invites";
export { adminSendSms } from "./admin_messaging";
export { registerAttorneyAccount } from "./attorney_accounts";
export {
  provisionAttorneyOrganization,
  upsertAttorneyOrganizationMember,
  updateAttorneyOrganizationProfile,
  getAttorneyOrganizationStatistics,
  listAttorneyOrganizationActivity,
} from "./attorney_organization";
export {
  createAttorneyClientInvitation,
  respondAttorneyClientInvitation,
  cancelAttorneyClientInvitation,
} from "./attorney_client_invitations";
export {
  createAttorneyMessageDraft,
  updateAttorneyMessageDraft,
  sendAttorneyClientMessage,
  deleteAttorneyMessageDraft,
  archiveAttorneyClientMessage,
  recordAttorneyClientMessageView,
  markAttorneyClientMessageRead,
  logAttorneyMessageAttachmentDownload,
  assistAttorneyClientMessage,
} from "./attorney_messaging/attorney_message_callables";
export {
  createAttorneyTeamInvitation,
  respondAttorneyTeamInvitation,
  cancelAttorneyTeamInvitation,
  removeAttorneyTeamMember,
} from "./attorney_team_invitations";
export {
  submitAttorneyVerification,
  reviewAttorneyVerification,
} from "./attorney_verification";
export {
  adminGetAiOpsStats,
  adminUpsertAiPricing,
  adminSeedAiPricing,
  adminListAiPricing,
  adminStartAiDiagnosticSession,
  submitAiFeedback,
  cleanupAiObservability,
} from "./ai/ai_admin_callables";
export {
  createFinanceExpense,
  attachFinanceExpenseDocument,
  submitFinanceExpense,
  reviseFinanceExpense,
} from "./finance/finance_expense_callables";
export {
  verifyCaseEvidenceIntegrity,
  createEvidenceIntegritySnapshot,
  createIntegrityCheckpoint,
  verifyIntegrityCheckpoint,
  generateEvidenceManifest,
} from "./legaltech/integrity/integrity_callables";
export {
  createExhibitSet,
  updateExhibitSet,
  deleteExhibitSet,
  addExhibitItem,
  removeExhibitItem,
  reorderExhibitItems,
  upsertExhibitRedaction,
  deleteExhibitRedaction,
  attachRedactionToExhibitItem,
  generateExhibitManifest,
} from "./legaltech/exhibits/exhibit_callables";
// Phase 3.1 — team-shared attorney exhibit workspaces (flags OFF by default).
// Firm org bootstrap callables are exported from ./attorney_organization above.
export {
  createTeamExhibitSet,
  listTeamExhibitSets,
  getTeamExhibitSet,
  updateTeamExhibitSet,
  deleteOrArchiveTeamExhibitSet,
  restoreTeamExhibitSet,
  addTeamExhibitItem,
  removeTeamExhibitItem,
  reorderTeamExhibitItems,
  addTeamExhibitRedaction,
  removeTeamExhibitRedaction,
  addTeamExhibitNote,
  addTeamExhibitCollaborator,
  removeTeamExhibitCollaborator,
  updateTeamExhibitCollaboratorPermissions,
  assignTeamExhibitLeadAttorney,
  transferTeamExhibitOwnership,
  lockTeamExhibitSet,
  unlockTeamExhibitSet,
  overrideTeamExhibitLock,
  createTeamExhibitVersion,
  listTeamExhibitVersions,
  restoreTeamExhibitVersion,
  listTeamExhibitActivity,
  clonePrivateExhibitToTeam,
  convertPrivateExhibitToTeam,
  sharePrivateExhibitWithTeam,
  generateTeamExhibitManifest,
  generateTeamExhibitExport,
} from "./legaltech/exhibits/team_exhibit_callables";
// Phase 4 — attorney analytics + decision logs (flags OFF by default).
export {
  getAttorneyCaseAnalytics,
  getAttorneyTimelineAnalytics,
  getAttorneyEvidenceGraph,
  getAttorneyCaseReadiness,
  detectAttorneyEvidenceConflicts,
  detectAttorneyMissingEvidence,
  generateAttorneyAiExhibitOrganization,
  generateAttorneyAiChronology,
  generateAttorneyAnalyticsReport,
  getAttorneyCollaborationAnalytics,
} from "./legaltech/analytics/analytics_callables";
export {
  listAttorneyDecisionLogs,
  createAttorneyDecisionLog,
  updateAttorneyDecisionLog,
  listAttorneyStrategyNotes,
  upsertAttorneyStrategyNote,
} from "./legaltech/decision_logs/decision_log_callables";
// Phase 5 — attorney financial review + interest scenarios (flags OFF by default).
export {
  configureAttorneyInterestScenario,
  listAttorneyInterestScenarios,
  generateAttorneyFinancialReview,
  getAttorneyFinancialReview,
  listAttorneyFinancialReviews,
  exportAttorneyFinancialReviewReport,
  exportAttorneyFinancialAffidavitWorksheet,
} from "./legaltech/financial_review/financial_review_callables";
// Phase 6 — attorney deposition preparation (flags OFF by default).
export {
  createAttorneyDepositionProject,
  listAttorneyDepositionProjects,
  getAttorneyDepositionProject,
  updateAttorneyDepositionProject,
  analyzeAttorneyDepositionRecords,
  saveAttorneyDepositionQuestion,
  createAttorneyDepositionWorksheetVersion,
} from "./legaltech/deposition/deposition_callables";
// Phase 7 — legal practice management integrations (flags OFF by default).
export {
  listLegalIntegrationProviders,
  listLegalPlatformConnections,
  beginLegalPlatformOAuth,
  revokeLegalPlatformConnection,
  upsertLegalMatterMapping,
  listLegalMatterMappings,
  enqueueLegalDocumentSync,
  listLegalSyncJobs,
} from "./legaltech/integrations/integration_callables";
// Phase 8 — jurisdictional rules + parenting activity timeline (flags OFF by default).
export {
  listLegalContentCandidatesCallable,
  upsertLegalContentRuleCallable,
  evaluateJurisdictionalApplicability,
  confirmJurisdictionalRuleSelection,
  computeJurisdictionalDeadline,
  getMatterJurisdictionalContext,
  getRecordedParentingActivityTimeline,
  confirmParentingActivityEvidenceCallable,
} from "./legaltech/jurisdictional/jurisdictional_callables";
// Phase 9 — custodian certification workflow (flags OFF by default).
export {
  generateCustodianPackageDraft,
  submitCustodianPackageForReview,
  resubmitCustodianPackage,
  requestCustodianPackageCorrections,
  approveCustodianPackageForSignature,
  rejectCustodianPackage,
  initiateCustodianPackageSignature,
  releaseCustodianPackage,
  revokeCustodianPackage,
  listCustodianPackages,
  getCustodianPackage,
  listCustodianCertificationTemplates,
  upsertCustodianCertificationTemplate,
  setCustodianCertificationTemplateStatus,
} from "./legaltech/custodian/custodian_callables";
// Phase 10 — critical safety alerts queue (flags OFF by default).
export {
  listCriticalSafetyAlerts,
  getCriticalSafetyAlert,
  setCriticalSafetyAlertDisposition,
  evaluateCaseSafetySignals,
  getSafetyAlertPolicy,
  updateSafetyAlertPolicy,
} from "./legaltech/safety/safety_callables";
export {
  markFinanceExpenseViewed,
  reviewFinanceExpense,
} from "./finance/review_finance_expense";
export {
  startPaymentAccountOnboarding,
  acceptPaymentTerms,
  createReimbursementCheckout,
} from "./finance/payments/payment_callables";
export {
  listEligibleBatchExpenses,
  createBatchPaymentDraft,
  getBatchPaymentDraft,
  updateBatchPaymentDraftLines,
  confirmBatchPaymentCheckout,
  cancelBatchPayment,
  generateBatchPaymentExport,
  listBatchPayments,
} from "./finance/payments/batch_payment_callables";
export { rynoBatchPaymentAssistant } from "./finance/payments/batch_ryno_tools";
export { adjustBatchPayment } from "./finance/payments/batch_adjustment_callables";
export { stripeFinanceWebhook } from "./finance/payments/stripe_webhook";
export {
  openExpenseDispute,
  addDisputeResponse,
  summarizeDisputeNeutral,
  rewriteMessageNeutral,
  createFinancialReportExport,
  createRecurringExpenseSchedule,
  analyzeReceiptWithMgeAi,
} from "./finance/phase3_callables";

// Region / instance defaults. Gemini secret is also bound explicitly on AI callables.
setGlobalOptions({
  region: "us-central1",
  maxInstances: 10,
  secrets: [geminiApiKey],
});

const MEMBER_IDS = "memberIds";
/** Must stay aligned with `lib/util/subscription_limits.dart` (freeMaxExpenses). */
const FREE_MAX_EXPENSES = 5;
const INVITE_FAILURE_LIMIT = 5;
const RATE_LIMIT_MAX_ATTEMPTS = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const LOG_RETENTION_DAYS = 90;

const SIGNUP_PARENT_TYPES = new Set(["mom", "dad", "guardian"]);
const SUPPORT_FROM_EMAIL = "noreply@parentledgerinfo.com";
let sendgridConfigured = false;

function trimMax(s: string, max: number): string {
  return s.trim().slice(0, max);
}

/** Structured JSON logs for invite debugging (search logs for `invite_flow`). */
function inviteStructuredLog(
  event: string,
  data: Record<string, unknown> = {}
): void {
  console.log(
    JSON.stringify({
      component: "invite_flow",
      ts: Date.now(),
      event,
      ...data,
    })
  );
}

async function copyInviterDisplayToInvitee(
  inviteeUid: string,
  senderUid: string | undefined
): Promise<void> {
  if (!senderUid) {
    return;
  }
  try {
    const snap = await db.collection("users").doc(senderUid).get();
    const ud = snap.data() ?? {};
    let display = trimMax(String(ud["displayName"] ?? ""), 200);
    if (!display.trim()) {
      const fn = trimMax(String(ud["firstName"] ?? ""), 80);
      const ln = trimMax(String(ud["lastName"] ?? ""), 80);
      display = trimMax(`${fn} ${ln}`.trim(), 200);
    }
    if (!display.trim()) {
      return;
    }
    await db.collection("users").doc(inviteeUid).set(
      { inviterDisplayName: display.trim() },
      { merge: true }
    );
  } catch (e) {
    console.error("copyInviterDisplayToInvitee failed", { inviteeUid, senderUid, e });
  }
}

const DEFAULT_COPARENT_INVITE_PERMISSIONS = {
  messaging: true,
  calendar: true,
  proposals: true,
  compromise: true,
  sharedChildData: true,
  read: true,
  comment: true,
  export: true,
  write: true,
};

function normalizePhone(input: unknown): string {
  const raw = String(input ?? "");
  return raw.replace(/[^\d+]/g, "");
}

function normalizeEmail(input: unknown): string {
  return String(input ?? "").trim().toLowerCase();
}

function asTrimmedString(input: unknown, max: number): string {
  return String(input ?? "").trim().slice(0, max);
}

async function findInviteByToken(
  token: string
): Promise<{ id: string; ref: admin.firestore.DocumentReference; data: Record<string, unknown> }> {
  const byIdRef = db.collection("caseInvites").doc(token);
  const byIdSnap = await byIdRef.get();
  if (byIdSnap.exists) {
    return {
      id: byIdSnap.id,
      ref: byIdRef,
      data: (byIdSnap.data() ?? {}) as Record<string, unknown>,
    };
  }
  const snap = await db
    .collection("caseInvites")
    .where("token", "==", token)
    .limit(1)
    .get();
  if (snap.empty) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const doc = snap.docs[0];
  return {
    id: doc.id,
    ref: doc.ref,
    data: (doc.data() ?? {}) as Record<string, unknown>,
  };
}

type ResolvedTokenInvite =
  | {
      kind: "coparentInvite";
      id: string;
      ref: admin.firestore.DocumentReference;
      data: Record<string, unknown>;
    }
  | {
      kind: "caseInvite";
      id: string;
      ref: admin.firestore.DocumentReference;
      data: Record<string, unknown>;
    };

async function resolveCoparentOrCaseInviteByToken(
  token: string
): Promise<ResolvedTokenInvite> {
  const copRef = db.collection("coparentInvites").doc(token);
  const copSnap = await copRef.get();
  if (copSnap.exists) {
    return {
      kind: "coparentInvite",
      id: token,
      ref: copRef,
      data: (copSnap.data() ?? {}) as Record<string, unknown>,
    };
  }
  const legacy = await findInviteByToken(token);
  return {
    kind: "caseInvite",
    id: legacy.id,
    ref: legacy.ref,
    data: legacy.data,
  };
}

function assertCoparentInvitePhoneMatchesIfBound(
  invite: Record<string, unknown>,
  authPhone: string
): void {
  const intended = normalizePhone(invite["intendedRecipientPhone"]);
  if (!intended || intended.length < 8) {
    return;
  }
  const normalizedAuth = normalizePhone(authPhone);
  if (!normalizedAuth) {
    throw new HttpsError(
      "failed-precondition",
      "This invite was sent to a specific phone number. Sign in with phone verification using that number, then open the invite again."
    );
  }
  if (normalizedAuth !== intended) {
    throw new HttpsError(
      "permission-denied",
      "The phone number on this account does not match this invite."
    );
  }
}

async function summarizeCaseChildrenForInvite(caseId: string): Promise<Array<{ name: string }>> {
  if (!caseId) {
    return [];
  }
  const snap = await db
    .collection("cases")
    .doc(caseId)
    .collection("children")
    .limit(24)
    .get();
  const out: Array<{ name: string }> = [];
  for (const doc of snap.docs) {
    const d = doc.data() ?? {};
    let name =
      trimMax(String(d["name"] ?? d["displayName"] ?? ""), 120) || "Child";
    out.push({ name });
  }
  return out;
}

function toParentType(input: unknown): string {
  const normalized = asTrimmedString(input, 32).toLowerCase();
  if (!SIGNUP_PARENT_TYPES.has(normalized)) {
    throw new HttpsError("invalid-argument", "Invalid parentType.");
  }
  return normalized;
}

function recipientMatchesInvite(
  invite: Record<string, unknown>,
  uid: string,
  authPhone: string,
  authEmail: string
): { matched: boolean; reason: string } {
  const intendedRecipient = (invite["intendedRecipient"] ?? {}) as Record<string, unknown>;
  const intendedUserId = asTrimmedString(intendedRecipient["userId"], 128);
  const intendedEmail = normalizeEmail(intendedRecipient["email"]);
  const intendedPhone = normalizePhone(intendedRecipient["phone"]);
  const role = String(invite["role"] ?? "coparent");

  if (intendedUserId) {
    return {
      matched: intendedUserId === uid,
      reason: "Invite is assigned to a different account.",
    };
  }
  if (intendedEmail) {
    return {
      matched: !!authEmail && intendedEmail === authEmail,
      reason: "Invite email does not match this account.",
    };
  }
  if (intendedPhone) {
    return {
      matched: !!authPhone && intendedPhone === authPhone,
      reason: "Invite phone does not match this account.",
    };
  }

  if (role !== "attorney") {
    const invitePhone = normalizePhone(invite["toPhone"]);
    return {
      matched: !!invitePhone && !!authPhone && invitePhone === authPhone,
      reason: "Invite does not match this signed-in phone.",
    };
  }

  return {
    matched: false,
    reason: "Invite recipient is not configured.",
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getSendgridKey(): string {
  const direct = (
    process.env.SENDGRID_KEY ??
    process.env.SENDGRID_API_KEY ??
    process.env.SENDGRID_MAIL_KEY ??
    ""
  ).trim();
  if (direct) return direct;

  const runtimeConfigRaw = process.env.CLOUD_RUNTIME_CONFIG ?? "";
  if (!runtimeConfigRaw.trim()) return "";
  try {
    const parsed = JSON.parse(runtimeConfigRaw) as {
      sendgrid?: { key?: string };
    };
    return String(parsed.sendgrid?.key ?? "").trim();
  } catch (_) {
    return "";
  }
}

function ensureSendgridConfigured(): string {
  const key = getSendgridKey();
  if (!key) {
    throw new HttpsError("internal", "Email service is not configured.");
  }
  if (!sendgridConfigured) {
    sgMail.setApiKey(key);
    sendgridConfigured = true;
  }
  return key;
}

async function enforceRateLimit(
  key: string,
  maxAttempts = RATE_LIMIT_MAX_ATTEMPTS,
  windowMs = RATE_LIMIT_WINDOW_MS
): Promise<void> {
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(key);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    const windowStart = Number(data?.["windowStartMs"] ?? 0);
    const attempts = Number(data?.["attempts"] ?? 0);
    const inWindow = now - windowStart < windowMs;
    const nextAttempts = inWindow ? attempts + 1 : 1;
    if (inWindow && attempts >= maxAttempts) {
      throw new HttpsError("resource-exhausted", "Too many attempts. Try again later.");
    }
    tx.set(
      ref,
      {
        attempts: nextAttempts,
        windowStartMs: inWindow ? windowStart : now,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function incrementInviteFailure(inviteId: string): Promise<number> {
  const ref = db.collection("invites").doc(inviteId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = Number((snap.data() as Record<string, unknown> | undefined)?.["failedAttempts"] ?? 0);
    const next = current + 1;
    tx.set(
      ref,
      {
        failedAttempts: next,
        lastFailedAt: FieldValue.serverTimestamp(),
        status: next >= INVITE_FAILURE_LIMIT ? "failed" : FieldValue.delete(),
      },
      { merge: true }
    );
    return next;
  });
}

function getRequestIp(request: Record<string, unknown>): string {
  const rawRequest = request["rawRequest"] as { ip?: string } | undefined;
  return String(rawRequest?.ip ?? "unknown").trim() || "unknown";
}

/** Mirrors lib/services/invite_service acceptInvite + merge helper. */
export const acceptInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`acceptInvite_uid_${uid}`);
  await enforceRateLimit(`acceptInvite_ip_${ip}`);
  const inviteId = request.data?.inviteId as string | undefined;
  if (!inviteId || typeof inviteId !== "string") {
    throw new HttpsError("invalid-argument", "inviteId is required.");
  }

  const inviteRef = db.collection("caseInvites").doc(inviteId);
  const inviteLifecycleRef = db.collection("invites").doc(inviteId);
  const userRef = db.collection("users").doc(uid);

  try {
    await db.runTransaction(async (tx) => {
      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists) {
        throw new HttpsError("not-found", "Invite not found.");
      }
      const invite = inviteSnap.data() as Record<string, unknown>;
      if (invite["status"] !== "pending") {
        throw new HttpsError("failed-precondition", "Invite already used.");
      }
      const expiresAt = invite["expiresAt"] as admin.firestore.Timestamp | undefined;
      if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
        tx.set(inviteRef, {
          status: "expired",
          expiredAt: FieldValue.serverTimestamp(),
        }, { merge: true });
        throw new HttpsError("failed-precondition", "Invite expired.");
      }
      const caseId = invite["caseId"] as string | undefined;
      if (!caseId) {
        throw new HttpsError("failed-precondition", "Invalid invite.");
      }
      const role = String(invite["role"] ?? "coparent");
      const authPhone = normalizePhone(request.auth?.token?.phone_number);
      const authEmail = normalizeEmail(request.auth?.token?.email);
      const recipientMatch = recipientMatchesInvite(invite, uid, authPhone, authEmail);
      if (!recipientMatch.matched) {
        throw new HttpsError("permission-denied", recipientMatch.reason);
      }

    const userSnap = await tx.get(userRef);
    const userData = userSnap.data();
    const existingCaseId = userData?.["caseId"] as string | undefined;

    if (existingCaseId != null && existingCaseId !== caseId) {
      tx.update(userRef, {
        mergeFromCaseId: existingCaseId,
      });
    }

    tx.set(
      userRef,
      {
        caseId:
          role === "attorney" || role === "third_party"
            ? (existingCaseId ?? caseId)
            : caseId,
        onboardingStep:
          role === "attorney" || role === "third_party"
            ? "subscribed"
            : "invite_context",
        role:
          role === "attorney" || role === "third_party" ? "attorney" : "parent",
        parentType:
          role === "attorney" || role === "third_party"
            ? FieldValue.delete()
            : (userData?.["parentType"] as string | undefined) ?? "mom",
        accessLevel:
          role === "attorney" || role === "third_party"
            ? "lifetime"
            : (userData?.["accessLevel"] as string | undefined) ?? "free",
        subscriptionTier:
          role === "attorney" || role === "third_party"
            ? "attorney_pro"
            : ((userData?.["subscriptionTier"] as string | undefined) ?? "free"),
        ...(role === "attorney" || role === "third_party"
          ? {
              accountType: "attorney",
              subscriptionStatus: "active",
              entitlementFlags: COUNSEL_ENTITLEMENT_FLAGS,
            }
          : {}),
        ...(role !== "attorney" && role !== "third_party"
          ? { joinedViaCoparentInvite: true }
          : { joinedViaCoparentInvite: FieldValue.delete() }),
      },
      { merge: true }
    );

    const caseRef = db.collection("cases").doc(caseId);
    const memberRef = caseRef.collection("members").doc(uid);
      const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${uid}`);

    tx.update(caseRef, {
      [MEMBER_IDS]: FieldValue.arrayUnion(uid),
      participants: FieldValue.arrayUnion(uid),
    });

    tx.set(memberRef, {
      userId: uid,
      joinedAt: FieldValue.serverTimestamp(),
      role: role === "attorney" || role === "third_party" ? "attorney" : "parent",
    });
      tx.set(
        caseMemberRef,
        {
          caseId,
          userId: uid,
          role: role === "attorney" || role === "third_party" ? "attorney" : "parent",
          permissions: {
            read: true,
            comment: true,
            export: true,
            write: !(role === "attorney" || role === "third_party"),
          },
          linkedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    if (role === "attorney" || role === "third_party") {
      const attorneyCaseRef = userRef.collection("cases").doc(caseId);
      tx.set(
        attorneyCaseRef,
        {
          caseId,
          role: "attorney",
          linkedAt: FieldValue.serverTimestamp(),
          status: "active",
        },
        { merge: true }
      );
    }

      tx.update(inviteRef, {
        status: "accepted",
        acceptedBy: uid,
        acceptedAt: FieldValue.serverTimestamp(),
      });
      tx.set(
        inviteLifecycleRef,
        {
          inviteId,
          status: "accepted",
          acceptedBy: uid,
          acceptedAt: FieldValue.serverTimestamp(),
          role,
        },
        { merge: true }
      );
    });
  } catch (error) {
    const failedAttempts = inviteId ? await incrementInviteFailure(inviteId) : 0;
    await inviteLifecycleRef.set(
      {
        status: failedAttempts >= INVITE_FAILURE_LIMIT ? "failed" : "pending",
        failedAt: FieldValue.serverTimestamp(),
        failedAttempts,
      },
      { merge: true }
    );
    await db.collection("inviteLogs").add({
      event: "invite_failed",
      inviteId,
      uid,
      error: error instanceof Error ? error.message : String(error),
      ip,
      timestamp: FieldValue.serverTimestamp(),
    });
    throw error;
  }

  await mergeChildrenIfNeeded(uid);

  const acceptedInvite = await inviteRef.get();
  const acceptedCaseId = acceptedInvite.data()?.["caseId"] as string | undefined;
  if (acceptedCaseId) {
    try {
      await commitCaseLedgerEvent({
        caseId: acceptedCaseId,
        type: "invite_accepted",
        actorId: uid,
        title: "Invite accepted",
        description: "A participant joined the case via invite.",
        data: { inviteId, status: "accepted" },
      });
    } catch (e) {
      console.error("case_events invite_accepted", e);
    }
  }

  await db.collection("inviteLogs").add({
    event: "invite_accepted",
    inviteId,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

function normalizeChildNameForDedupe(name: unknown): string {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

async function mergeChildrenIfNeeded(userId: string): Promise<void> {
  const userRef = db.collection("users").doc(userId);
  const userSnap = await userRef.get();
  const data = userSnap.data();
  const mergeFrom = data?.["mergeFromCaseId"] as string | undefined;
  const newCaseId = data?.["caseId"] as string | undefined;
  if (!mergeFrom || !newCaseId) {
    return;
  }

  const targetAny = await db
    .collection("cases")
    .doc(newCaseId)
    .collection("children")
    .limit(1)
    .get();

  if (!targetAny.empty) {
    // Shared family already has children — attach the account only; never clone
    // solo-case children into the shared workspace (prevents duplicate records).
    await userRef.update({
      mergeFromCaseId: FieldValue.delete(),
    });
    return;
  }

  const oldChildren = await db
    .collection("cases")
    .doc(mergeFrom)
    .collection("children")
    .get();

  if (oldChildren.empty) {
    await userRef.update({
      mergeFromCaseId: FieldValue.delete(),
    });
    return;
  }

  let batch = db.batch();
  let n = 0;
  const usedNames = new Set<string>();
  for (const doc of oldChildren.docs) {
    const nm = normalizeChildNameForDedupe(doc.data()?.["name"]);
    if (nm.length > 0) {
      if (usedNames.has(nm)) {
        continue;
      }
      usedNames.add(nm);
    }
    const newRef = db
      .collection("cases")
      .doc(newCaseId)
      .collection("children")
      .doc();
    const payload = { ...(doc.data() ?? {}) };
    delete (payload as Record<string, unknown>)["photoUrl"];
    delete (payload as Record<string, unknown>)["childPhotoUrl"];
    delete (payload as Record<string, unknown>)["childPhotoUrls"];
    delete (payload as Record<string, unknown>)["uploadedByUid"];
    batch.set(newRef, payload);
    n++;
    if (n >= 400) {
      await batch.commit();
      batch = db.batch();
      n = 0;
    }
  }
  if (n > 0) {
    await batch.commit();
  }

  await userRef.update({
    mergeFromCaseId: FieldValue.delete(),
  });
}

/** Atomic case + profile creation after phone auth (replaces client-side signup writes). */
export const completeSignup = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const firstName = trimMax(String(request.data?.firstName ?? ""), 80);
  const lastName = trimMax(String(request.data?.lastName ?? ""), 80);
  const email = trimMax(String(request.data?.email ?? ""), 200);
  const parentType = toParentType(request.data?.parentType ?? request.data?.role);

  if (!firstName || !lastName) {
    throw new HttpsError("invalid-argument", "First and last name are required.");
  }
  const userRef = db.collection("users").doc(uid);
  const priorSnap = await userRef.get();
  const prior = priorSnap.data() as Record<string, unknown> | undefined;
  const priorRole = String(prior?.["role"] ?? "")
    .trim()
    .toLowerCase();
  if (priorRole === "attorney") {
    throw new HttpsError(
      "failed-precondition",
      "Attorney accounts use the counsel onboarding flow, not parent case setup."
    );
  }

  const existingCaseId = String(prior?.["caseId"] ?? "").trim();
  const phone = request.auth?.token?.phone_number as string | undefined;

  if (existingCaseId) {
    await userRef.set(
      {
        firstName,
        lastName,
        email: email || null,
        phone: phone ?? null,
        role: "parent",
        parentType,
        onboardingStep: "terms_pending",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { caseId: existingCaseId, attachedToExistingCase: true };
  }

  const caseRef = db.collection("cases").doc();
  const caseId = caseRef.id;
  const memberRef = caseRef.collection("members").doc(uid);
  const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${uid}`);

  const batch = db.batch();
  batch.set(
    userRef,
    {
      firstName,
      lastName,
      email: email || null,
      phone: phone ?? null,
      role: "parent",
      parentType,
      accessLevel: "free",
      subscriptionTier: "free",
      caseId,
      onboardingStep: "terms_pending",
      isPremium: false,
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(caseRef, {
    ownerId: uid,
    [MEMBER_IDS]: [uid],
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.set(memberRef, {
    role: "parent",
    parentType,
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.set(
    caseMemberRef,
    {
      caseId,
      userId: uid,
      role: "parent",
      permissions: {
        read: true,
        comment: true,
        export: true,
        write: true,
      },
      linkedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();
  return { caseId };
});

/** Counsel profile completion — no custody case creation. */
export const completeAttorneyOnboarding = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const firstName = trimMax(String(request.data?.firstName ?? ""), 80);
  const lastName = trimMax(String(request.data?.lastName ?? ""), 80);
  const firmName = trimMax(String(request.data?.firmName ?? ""), 160);
  const barNumber = trimMax(String(request.data?.barNumber ?? ""), 120);

  if (!firstName || !lastName) {
    throw new HttpsError("invalid-argument", "First and last name are required.");
  }

  const userRef = db.collection("users").doc(uid);
  const snap = await userRef.get();
  const ud = snap.data() as Record<string, unknown> | undefined;
  const role = String(ud?.["role"] ?? "")
    .trim()
    .toLowerCase();
  const accountType = String(ud?.["accountType"] ?? "")
    .trim()
    .toLowerCase();
  if (role !== "attorney" && accountType !== "attorney") {
    throw new HttpsError("failed-precondition", "Account must be set to attorney before completing this step.");
  }

  const attorneyEmail = trimMax(String(request.data?.attorneyEmail ?? ""), 160);
  const phone = trimMax(String(request.data?.phone ?? ""), 40);
  const officeAddress = trimMax(String(request.data?.officeAddress ?? ""), 400);
  const website = trimMax(String(request.data?.website ?? ""), 400);
  const attorneyBio = trimMax(String(request.data?.attorneyBio ?? ""), 4000);
  const jurisdiction = trimMax(String(request.data?.jurisdiction ?? ""), 120);
  const profilePhotoUrl = trimMax(String(request.data?.profilePhotoUrl ?? ""), 2048);

  await userRef.set(
    {
      firstName,
      lastName,
      firmName: firmName || null,
      barNumber: barNumber || null,
      attorneyEmail: attorneyEmail || null,
      phone: phone || null,
      officeAddress: officeAddress || null,
      website: website || null,
      attorneyBio: attorneyBio || null,
      jurisdiction: jurisdiction || null,
      ...(profilePhotoUrl ? { profilePhotoUrl, photoUrl: profilePhotoUrl } : {}),
      onboardingStep: "onboarding_complete",
      role: "attorney",
      accountType: "attorney",
      subscriptionTier: "attorney_pro",
      entitlementFlags: {
        counselWorkspace: true,
        messagingFull: true,
        exportsFull: true,
        reportsFull: true,
        aiToolsFull: true,
        timelineHistoryFull: true,
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // Ensure a firm workspace exists after profile completion. Idempotent when
  // organizationId is already bound. Uses firmName, else a default label.
  let organizationId = String(ud?.["organizationId"] ?? "").trim() || null;
  try {
    const org = await provisionOrganizationForCaller({
      request,
      displayName: firmName || "My firm",
    });
    organizationId = String(org["organizationId"] ?? "").trim() || organizationId;
  } catch (err) {
    console.error("completeAttorneyOnboarding org provision failed", {
      uid,
      err: err instanceof Error ? err.message : String(err),
    });
  }

  return { ok: true, organizationId };
});

/** Minimal user document when a user first lands (replaces client ensureUserDoc). */
export const ensureUserBootstrap = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const userRef = db.collection("users").doc(uid);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (snap.exists) {
      return;
    }
    tx.set(userRef, {
      createdAt: FieldValue.serverTimestamp(),
      onboardingStep: "account_type",
      isPremium: false,
      accessLevel: "free",
      subscriptionTier: "free",
      subscriptionStatus: "none",
      freeTrialUsed: false,
      accountType: "parent",
      role: "parent",
    });
  });
  return { ok: true };
});

/**
 * Creates `cases/{caseId}/expenses/{id}` + ledger row with server-side free-tier enforcement.
 * Clients should call this instead of writing expenses directly.
 */
export const createCaseExpense = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const caseId = String(request.data?.caseId ?? "").trim();
  const amountRaw = request.data?.amount;
  const amount =
    typeof amountRaw === "number"
      ? amountRaw
      : typeof amountRaw === "string"
        ? Number(amountRaw)
        : Number.NaN;
  const description = trimMax(String(request.data?.description ?? ""), 4000);
  const paid = Boolean(request.data?.paid);

  if (!caseId || !description.trim()) {
    throw new HttpsError("invalid-argument", "caseId and description are required.");
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpsError("invalid-argument", "amount must be a positive number.");
  }

  await assertCaseMember(caseId, uid);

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

  const expensesCol = db.collection("cases").doc(caseId).collection("expenses");
  if (!fullAccess) {
    const agg = await expensesCol.count().get();
    const n = agg.data().count ?? 0;
    if (n >= FREE_MAX_EXPENSES) {
      throw new HttpsError(
        "resource-exhausted",
        "Free tier expense limit reached. Upgrade to add more expenses.",
      );
    }
  }

  const expenseRef = expensesCol.doc();
  await expenseRef.set({
    amount,
    description,
    paid,
    status: paid ? "paid" : "unpaid",
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "expense_created",
      actorId: uid,
      title: "Expense created",
      description:
        description.trim().length === 0 ? `$${amount.toFixed(2)}` : description.trim(),
      data: {
        expenseId: expenseRef.id,
        amount,
        title: description,
        status: paid ? "paid" : "unpaid",
      },
    });
  } catch (e) {
    await expenseRef.delete().catch(() => undefined);
    throw e;
  }

  return { expenseId: expenseRef.id };
});

/** Validates membership before writing immutable message + conversation envelope. */
export const sendConversationMessage = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const conversationId = request.data?.conversationId as string | undefined;
  const textRaw = String(request.data?.text ?? "");
  const text = trimMax(textRaw, 10000);
  const imageUrlRaw = request.data?.imageUrl as string | undefined;
  const imageUrl =
    imageUrlRaw && typeof imageUrlRaw === "string" && imageUrlRaw.startsWith("https://")
      ? imageUrlRaw.slice(0, 2048)
      : undefined;
  const exchangeId = request.data?.exchangeId as string | undefined | null;

  if (!conversationId) {
    throw new HttpsError("invalid-argument", "conversationId is required.");
  }
  if (!text && !imageUrl) {
    throw new HttpsError(
      "invalid-argument",
      "Either text or a valid https imageUrl is required."
    );
  }

  const convoRef = db.collection("conversations").doc(conversationId);
  const convoSnap = await convoRef.get();
  if (!convoSnap.exists) {
    throw new HttpsError("not-found", "Conversation not found.");
  }
  const data = convoSnap.data() as Record<string, unknown>;
  const members = (data[MEMBER_IDS] as string[] | undefined) ??
    (data["participants"] as string[] | undefined) ??
    [];
  if (!members.includes(uid)) {
    throw new HttpsError("permission-denied", "Not a member of this conversation.");
  }

  const msgRef = convoRef.collection("messages").doc();
  const batch = db.batch();

  if (imageUrl) {
    batch.set(msgRef, {
      senderId: uid,
      type: "image",
      imageUrl,
      createdAt: FieldValue.serverTimestamp(),
      readAt: null,
      exchangeId: exchangeId ?? null,
      edited: false,
      deleted: false,
    });
    batch.set(
      convoRef,
      {
        [MEMBER_IDS]: FieldValue.arrayUnion(uid),
        lastMessage: "[Image]",
        lastTimestamp: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  } else {
    batch.set(msgRef, {
      text,
      senderId: uid,
      type: "text",
      createdAt: FieldValue.serverTimestamp(),
      readAt: null,
      exchangeId: exchangeId ?? null,
      edited: false,
      deleted: false,
    });
    batch.set(
      convoRef,
      {
        [MEMBER_IDS]: FieldValue.arrayUnion(uid),
        lastMessage: text,
        lastTimestamp: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();

  return { messageId: msgRef.id };
});

/** Creates a pending invite document; server enforces sender owns a case. */
export const createCaseInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  const toPhone = trimMax(String(request.data?.toPhone ?? ""), 32);
  const email = trimMax(String(request.data?.email ?? ""), 200);
  const role = trimMax(String(request.data?.role ?? ""), 40);
  const intendedRecipientUserId = asTrimmedString(request.data?.intendedRecipientUserId, 128);
  const intendedRecipientEmail = normalizeEmail(request.data?.intendedRecipientEmail);
  const intendedRecipientPhone = normalizePhone(
    request.data?.intendedRecipientPhone ?? toPhone
  );

  if (!toPhone && !intendedRecipientEmail && !intendedRecipientUserId) {
    throw new HttpsError("invalid-argument", "A recipient phone, email, or user is required.");
  }

  const userSnap = await db.collection("users").doc(uid).get();
  const caseId = userSnap.data()?.["caseId"] as string | undefined;
  if (!caseId) {
    throw new HttpsError("failed-precondition", "You must belong to a case to send invites.");
  }

  const inviteRef = db.collection("caseInvites").doc();
  const inviteId = inviteRef.id;
  const lifecycleRef = db.collection("invites").doc(inviteId);
  const roleValue = role || "coparent";
  const intendedRecipient = {
    userId: intendedRecipientUserId || null,
    email: intendedRecipientEmail || null,
    phone: intendedRecipientPhone || null,
  };
  const expiresAtTs = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() + 1000 * 60 * 60 * 24 * 30)
  );
  const origin = "https://parentledger.org";
  const universalLink =
    roleValue === "attorney"
      ? `${origin}/invite/attorney/${inviteId}`
      : `${origin}/invite/${inviteId}`;
  const deepLink =
    roleValue === "attorney"
      ? `parentledger://invite/attorney/${inviteId}`
      : `parentledger://invite/${inviteId}`;

  await inviteRef.set({
    inviteId,
    fromUserId: uid,
    caseId,
    toPhone,
    email: email || null,
    role: roleValue,
    intendedRecipient,
    status: "pending",
    openedAt: null,
    acceptedAt: null,
    expiredAt: null,
    expiresAt: expiresAtTs,
    createdAt: FieldValue.serverTimestamp(),
  });
  await lifecycleRef.set(
    {
      inviteId,
      token: inviteId,
      inviteType: roleValue === "attorney" ? "attorney" : "coparent",
      createdByUid: uid,
      fromUserId: uid,
      targetEmail: intendedRecipientEmail || null,
      parentCaseId: caseId,
      attorneyCaseId: roleValue === "attorney" ? caseId : null,
      caseId,
      role: roleValue,
      intendedRecipient,
      status: "pending",
      createdAt: FieldValue.serverTimestamp(),
      openedAt: null,
      acceptedAt: null,
      expiredAt: null,
      failedAttempts: 0,
      deepLink,
      universalLink,
      expiresAt: expiresAtTs,
      acceptedByUid: null,
    },
    { merge: true }
  );
  await db.collection("inviteLogs").add({
    event: "invite_created",
    inviteId,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "invite_sent",
      actorId: uid,
      title: "Invite sent",
      description:
        roleValue === "attorney"
          ? `Attorney invite created (${inviteId}).`
          : `Co-parent invite created (${inviteId}).`,
      data: { inviteId, role: roleValue },
    });
  } catch (e) {
    console.error("case_events invite_sent", e);
  }

  return {
    success: true,
    inviteId,
    token: inviteId,
    universalLink,
    deepLink,
    expiresAt: expiresAtTs.toDate().toISOString(),
  };
});

export const validateInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`validateInvite_uid_${uid}`);
  await enforceRateLimit(`validateInvite_ip_${ip}`);
  const inviteId = asTrimmedString(request.data?.inviteId, 128);
  if (!inviteId) {
    throw new HttpsError("invalid-argument", "inviteId is required.");
  }

  const inviteRef = db.collection("caseInvites").doc(inviteId);
  const inviteLifecycleRef = db.collection("invites").doc(inviteId);
  const snap = await inviteRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const invite = snap.data() as Record<string, unknown>;
  const status = String(invite["status"] ?? "pending");
  const authPhone = normalizePhone(request.auth?.token?.phone_number);
  const authEmail = normalizeEmail(request.auth?.token?.email);
  const recipientMatch = recipientMatchesInvite(invite, uid, authPhone, authEmail);
  if (!recipientMatch.matched) {
    const failedAttempts = await incrementInviteFailure(inviteId);
    await db.collection("inviteLogs").add({
      event: "unauthorized_attempt",
      inviteId,
      uid,
      ip,
      failedAttempts,
      reason: recipientMatch.reason,
      timestamp: FieldValue.serverTimestamp(),
    });
    throw new HttpsError("permission-denied", recipientMatch.reason);
  }
  const expiresAt = invite["expiresAt"] as admin.firestore.Timestamp | undefined;
  if (status !== "pending") {
    throw new HttpsError("failed-precondition", "Invite already used.");
  }
  if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
    await inviteRef.set(
      { status: "expired", expiredAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    await inviteLifecycleRef.set(
      { status: "expired", expiredAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    throw new HttpsError("failed-precondition", "Invite expired.");
  }

  await inviteRef.set(
    { openedAt: FieldValue.serverTimestamp() },
    { merge: true }
  );
  await inviteLifecycleRef.set(
    { openedAt: FieldValue.serverTimestamp(), status: status },
    { merge: true }
  );
  await db.collection("inviteLogs").add({
    event: "invite_opened",
    inviteId,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return {
    inviteId,
    role: String(invite["role"] ?? "coparent"),
    fromDisplayName: String(invite["fromDisplayName"] ?? ""),
    status,
  };
});

/** Token-based validation used by invite deep links. */
export const validateCaseInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const token = asTrimmedString(request.data?.token, 200);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  inviteStructuredLog("validate_case_invite_begin", {
    tokenPrefix: token.slice(0, 8),
    uid,
  });
  const resolved = await resolveCoparentOrCaseInviteByToken(token);

  if (resolved.kind === "coparentInvite") {
    const d = resolved.data;
    const status = String(d["status"] ?? "pending");
    const recipientStatus = String(d["recipientStatus"] ?? "pending");
    const caseId = String(d["caseId"] ?? "");
    const expiresAt = d["expiresAt"] as admin.firestore.Timestamp | undefined;
    const senderUid = String(d["senderUid"] ?? "");

    if (status === "revoked") {
      throw new HttpsError("failed-precondition", "Invite was revoked by the sender.");
    }
    if (status !== "pending") {
      throw new HttpsError("failed-precondition", "Invite already used.");
    }
    if (recipientStatus === "declined") {
      throw new HttpsError("failed-precondition", "Invite was declined.");
    }
    if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
      await resolved.ref.set(
        {
          status: "expired",
          recipientStatus: "expired",
          expiredAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      throw new HttpsError("failed-precondition", "Invite expired.");
    }

    const authPhone = String(request.auth?.token?.phone_number ?? "");
    assertCoparentInvitePhoneMatchesIfBound(d, authPhone);

    let fromDisplayName = "";
    let fromPhotoUrl = "";
    if (senderUid) {
      const uSnap = await db.collection("users").doc(senderUid).get();
      const ud = uSnap.data() ?? {};
      fromDisplayName = trimMax(String(ud["displayName"] ?? ""), 200);
      if (!fromDisplayName.trim()) {
        const fn = trimMax(String(ud["firstName"] ?? ""), 80);
        const ln = trimMax(String(ud["lastName"] ?? ""), 80);
        fromDisplayName = trimMax(`${fn} ${ln}`.trim(), 200);
      }
      fromPhotoUrl = trimMax(
        String(ud["photoURL"] ?? ud["photoUrl"] ?? ""),
        800
      );
    }
    const children = await summarizeCaseChildrenForInvite(caseId);
    inviteStructuredLog("validate_case_invite_ok", {
      inviteKind: "coparentFirestore",
      caseId,
      uid,
      tokenPrefix: token.slice(0, 8),
    });
    return {
      inviteKind: "coparentFirestore",
      inviteId: token,
      token,
      caseId,
      role: "coparent",
      status,
      recipientStatus,
      fromDisplayName,
      fromPhotoUrl,
      children,
      senderUid,
    };
  }

  const invite = resolved.data;
  const status = String(invite["status"] ?? "pending");
  const role = String(invite["role"] ?? "coparent");
  const caseId = String(invite["caseId"] ?? "");
  const uses = Number(invite["uses"] ?? 0);
  const maxUses = Number(invite["maxUses"] ?? 1);
  const expiresAt = invite["expiresAt"] as admin.firestore.Timestamp | undefined;
  if (status !== "pending") {
    throw new HttpsError("failed-precondition", "Invite already used.");
  }
  if (uses >= maxUses) {
    throw new HttpsError("failed-precondition", "Invite has no uses remaining.");
  }
  if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
    await resolved.ref.set(
      { status: "expired", expiredAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    throw new HttpsError("failed-precondition", "Invite expired.");
  }
  inviteStructuredLog("validate_case_invite_ok", {
    inviteKind: "caseInviteDoc",
    caseId,
    inviteDocId: resolved.id,
    uid,
    tokenPrefix: token.slice(0, 8),
  });
  return {
    inviteKind: "caseInviteDoc",
    inviteId: resolved.id,
    caseId,
    role,
    status,
    uses,
    maxUses,
  };
});

async function transactionAcceptLegacyCaseInviteToken(
  uid: string,
  inviteRef: admin.firestore.DocumentReference
): Promise<{ caseId: string; role: string; alreadyMember: boolean }> {
  return db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists) {
      throw new HttpsError("not-found", "Invite not found.");
    }
    const invite = (inviteSnap.data() ?? {}) as Record<string, unknown>;
    const caseId = String(invite["caseId"] ?? "");
    if (!caseId) {
      throw new HttpsError("failed-precondition", "Invite is missing caseId.");
    }
    const role = String(invite["role"] ?? "coparent");
    const isCounsel = role === "attorney" || role === "third_party";
    const status = String(invite["status"] ?? "pending");
    const uses = Number(invite["uses"] ?? 0);
    const maxUses = Number(invite["maxUses"] ?? 1);
    const expiresAt = invite["expiresAt"] as admin.firestore.Timestamp | undefined;

    if (status !== "pending") {
      throw new HttpsError("failed-precondition", "Invite already used.");
    }
    if (uses >= maxUses) {
      throw new HttpsError("failed-precondition", "Invite has no uses remaining.");
    }
    if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
      tx.set(inviteRef, {
        status: "expired",
        expiredAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      throw new HttpsError("failed-precondition", "Invite expired.");
    }

    const caseRef = db.collection("cases").doc(caseId);
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const participants = (caseData["participants"] as string[] | undefined) ?? [];
    const memberIds = (caseData[MEMBER_IDS] as string[] | undefined) ?? [];
    const alreadyMember = participants.includes(uid) || memberIds.includes(uid);
    if (alreadyMember) {
      return { caseId, role, alreadyMember: true };
    }

    tx.set(
      caseRef,
      {
        participants: FieldValue.arrayUnion(uid),
        [MEMBER_IDS]: FieldValue.arrayUnion(uid),
      },
      { merge: true }
    );
    tx.set(
      caseRef.collection("members").doc(uid),
      {
        userId: uid,
        role: isCounsel ? "attorney" : "parent",
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    tx.set(
      caseRef.collection("caseMembers").doc(uid),
      {
        userId: uid,
        role: isCounsel ? "attorney" : "parent",
        joinedAt: FieldValue.serverTimestamp(),
        permissions: isCounsel
          ? { read: true, comment: true, export: true, write: false }
          : { read: true, comment: true, export: true, write: true },
      },
      { merge: true }
    );
    tx.set(
      db.collection("caseMembers").doc(`${caseId}_${uid}`),
      {
        caseId,
        userId: uid,
        role: isCounsel ? "attorney" : "parent",
        permissions: isCounsel
          ? { read: true, comment: true, export: true, write: false }
          : { read: true, comment: true, export: true, write: true },
        linkedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    const userRef = db.collection("users").doc(uid);
    tx.set(
      userRef,
      isCounsel
        ? {
            role: "attorney",
            accountType: "attorney",
            onboardingStep: "subscribed",
            subscriptionTier: "attorney_pro",
            subscriptionStatus: "active",
            accessLevel: "attorney",
            entitlementFlags: COUNSEL_ENTITLEMENT_FLAGS,
          }
        : {
            role: "parent",
            caseId,
            onboardingStep: "invite_context",
            joinedViaCoparentInvite: true,
          },
      { merge: true }
    );

    if (isCounsel) {
      const attorneyCaseRef = userRef.collection("cases").doc(caseId);
      tx.set(
        attorneyCaseRef,
        {
          caseId,
          role: "attorney",
          linkedAt: FieldValue.serverTimestamp(),
          status: "active",
        },
        { merge: true }
      );
    }

    const nextUses = uses + 1;
    const accepted = nextUses >= maxUses;
    tx.set(
      inviteRef,
      {
        uses: nextUses,
        status: accepted ? "accepted" : "pending",
        acceptedBy: uid,
        acceptedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    tx.set(
      db.collection("invites").doc(inviteRef.id),
      {
        uses: nextUses,
        status: accepted ? "accepted" : "pending",
        acceptedByUid: uid,
        acceptedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { caseId, role, alreadyMember: false };
  });
}

async function transactionAcceptCoparentFirestoreInvite(
  uid: string,
  inviteRef: admin.firestore.DocumentReference,
  authPhone: string
): Promise<{ caseId: string; role: string; alreadyMember: boolean }> {
  return db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists) {
      throw new HttpsError("not-found", "Invite not found.");
    }
    const inv = (inviteSnap.data() ?? {}) as Record<string, unknown>;
    const caseId = String(inv["caseId"] ?? "");
    const senderUid = String(inv["senderUid"] ?? "");
    const status = String(inv["status"] ?? "pending");
    const recipientStatus = String(inv["recipientStatus"] ?? "pending");
    const expiresAt = inv["expiresAt"] as admin.firestore.Timestamp | undefined;

    if (!caseId) {
      throw new HttpsError("failed-precondition", "Invite is missing caseId.");
    }
    if (senderUid && senderUid === uid) {
      throw new HttpsError("invalid-argument", "You cannot accept your own invite.");
    }
    if (status === "revoked") {
      throw new HttpsError("failed-precondition", "Invite was revoked by the sender.");
    }
    if (status !== "pending") {
      throw new HttpsError("failed-precondition", "Invite already used.");
    }
    if (recipientStatus === "declined") {
      throw new HttpsError("failed-precondition", "Invite was declined.");
    }
    if (expiresAt && expiresAt.toDate().getTime() <= Date.now()) {
      tx.set(
        inviteRef,
        {
          status: "expired",
          recipientStatus: "expired",
          expiredAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      throw new HttpsError("failed-precondition", "Invite expired.");
    }

    assertCoparentInvitePhoneMatchesIfBound(inv, authPhone);

    const role = "coparent";
    const caseRef = db.collection("cases").doc(caseId);
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const participants = (caseData["participants"] as string[] | undefined) ?? [];
    const memberIds = (caseData[MEMBER_IDS] as string[] | undefined) ?? [];
    const alreadyMember = participants.includes(uid) || memberIds.includes(uid);

    const userRef = db.collection("users").doc(uid);
    const userSnap = await tx.get(userRef);
    const userData = userSnap.data();

    const preRole = String(userData?.["role"] ?? "parent");
    if (preRole === "attorney") {
      throw new HttpsError(
        "permission-denied",
        "Attorney accounts cannot join via co-parent invite."
      );
    }

    const existingCaseIdEarly = userData?.["caseId"] as string | undefined;
    if (existingCaseIdEarly === caseId) {
      return { caseId, role, alreadyMember: true };
    }

    if (alreadyMember) {
      return { caseId, role, alreadyMember: true };
    }

    if (existingCaseIdEarly != null && existingCaseIdEarly !== caseId) {
      tx.update(userRef, {
        mergeFromCaseId: existingCaseIdEarly,
      });
    }

    tx.set(
      caseRef,
      {
        participants: FieldValue.arrayUnion(uid),
        [MEMBER_IDS]: FieldValue.arrayUnion(uid),
      },
      { merge: true }
    );
    tx.set(
      caseRef.collection("members").doc(uid),
      {
        userId: uid,
        role: "parent",
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    tx.set(
      caseRef.collection("caseMembers").doc(uid),
      {
        userId: uid,
        role,
        joinedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    tx.set(
      db.collection("caseMembers").doc(`${caseId}_${uid}`),
      {
        caseId,
        userId: uid,
        role: "parent",
        permissions: {
          read: true,
          comment: true,
          export: true,
          write: true,
        },
        linkedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      userRef,
      {
        role: "parent",
        caseId,
        onboardingStep: "invite_context",
        parentType: (userData?.["parentType"] as string | undefined) ?? "mom",
        accessLevel: (userData?.["accessLevel"] as string | undefined) ?? "free",
        subscriptionTier: (userData?.["subscriptionTier"] as string | undefined) ?? "free",
        joinedViaCoparentInvite: true,
      },
      { merge: true }
    );

    tx.set(
      inviteRef,
      {
        status: "accepted",
        recipientStatus: "accepted",
        used: true,
        acceptedAt: FieldValue.serverTimestamp(),
        acceptedByUid: uid,
      },
      { merge: true }
    );

    tx.set(
      db.collection("invites").doc(inviteRef.id),
      {
        status: "accepted",
        acceptedByUid: uid,
        acceptedAt: FieldValue.serverTimestamp(),
        used: true,
      },
      { merge: true }
    );

    return { caseId, role, alreadyMember: false };
  });
}

/** Secure token acceptance: transactional case join + role assignment. */
export const acceptCaseInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const token = asTrimmedString(request.data?.token, 200);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  const resolved = await resolveCoparentOrCaseInviteByToken(token);
  let result: { caseId: string; role: string; alreadyMember: boolean };
  let ledgerInviteId = token;
  const authPhone = String(request.auth?.token?.phone_number ?? "");

  if (resolved.kind === "coparentInvite") {
    result = await transactionAcceptCoparentFirestoreInvite(uid, resolved.ref, authPhone);
  } else {
    ledgerInviteId = resolved.id;
    result = await transactionAcceptLegacyCaseInviteToken(uid, resolved.ref);
  }

  inviteStructuredLog("accept_case_invite_applied", {
    inviteKind: resolved.kind,
    uid,
    caseId: result.caseId,
    alreadyMember: result.alreadyMember,
    tokenPrefix: token.slice(0, 8),
  });

  if (resolved.kind === "coparentInvite" && !result.alreadyMember) {
    await mergeChildrenIfNeeded(uid);
    await copyInviterDisplayToInvitee(
      uid,
      String(resolved.data["senderUid"] ?? "")
    );
  }

  if (!result.alreadyMember) {
    await commitCaseLedgerEvent({
      caseId: result.caseId,
      type: "invite_accepted",
      actorId: uid,
      title: "Invite accepted",
      description: `Invite accepted as ${result.role}.`,
      data: {
        role: result.role,
        inviteId: ledgerInviteId,
      },
    });
  }

  return {
    ok: true,
    caseId: result.caseId,
    role: result.role,
    alreadyMember: result.alreadyMember,
  };
});

/** Invitee declines a pending co-parent token invite (`coparentInvites/{token}`). */
export const declineCoparentInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const token = asTrimmedString(request.data?.token, 200);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  const ref = db.collection("coparentInvites").doc(token);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const d = snap.data() ?? {};
  const status = String(d["status"] ?? "pending");
  if (status !== "pending") {
    throw new HttpsError("failed-precondition", "Invite is no longer pending.");
  }
  await ref.set(
    {
      recipientStatus: "declined",
      status: "declined",
      declinedAt: FieldValue.serverTimestamp(),
      declinedByUid: uid,
    },
    { merge: true }
  );
  await db.collection("invites").doc(token).set(
    {
      status: "declined",
      recipientStatus: "declined",
      declinedAt: FieldValue.serverTimestamp(),
      declinedByUid: uid,
    },
    { merge: true }
  );
  return { ok: true };
});

export const cleanupExpiredInvites = onSchedule("every 24 hours", async () => {
  const now = admin.firestore.Timestamp.now();

  const staleCase = await db
    .collection("caseInvites")
    .where("status", "==", "pending")
    .where("expiresAt", "<=", now)
    .limit(500)
    .get();
  if (!staleCase.empty) {
    const batch = db.batch();
    for (const doc of staleCase.docs) {
      batch.set(
        doc.ref,
        { status: "expired", expiredAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      batch.set(
        db.collection("invites").doc(doc.id),
        { status: "expired", expiredAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    }
    await batch.commit();
  }

  const staleCoparent = await db
    .collection("coparentInvites")
    .where("status", "==", "pending")
    .where("expiresAt", "<=", now)
    .limit(500)
    .get();
  if (staleCoparent.empty) {
    return;
  }
  const batch2 = db.batch();
  for (const doc of staleCoparent.docs) {
    batch2.set(
      doc.ref,
      {
        status: "expired",
        recipientStatus: "expired",
        expiredAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    batch2.set(
      db.collection("invites").doc(doc.id),
      {
        status: "expired",
        recipientStatus: "expired",
        expiredAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch2.commit();
});

export const pruneOldLogs = onSchedule("every 24 hours", async () => {
  const cutoff = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() - LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000)
  );
  const collections = [
    { name: "inviteLogs", timeField: "timestamp" },
    { name: "emailLogs", timeField: "timestamp" },
    { name: "rateLimits", timeField: "updatedAt" },
  ];
  for (const entry of collections) {
    const query = await db.collection(entry.name).where(entry.timeField, "<", cutoff).limit(500).get();
    if (query.empty) continue;
    const batch = db.batch();
    for (const doc of query.docs) {
      batch.delete(doc.ref);
    }
    await batch.commit();
  }
});

export const softDeleteCase = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const caseId = asTrimmedString(request.data?.caseId, 128);
  if (!caseId) {
    throw new HttpsError("invalid-argument", "caseId is required.");
  }
  const caseRef = db.collection("cases").doc(caseId);
  const caseSnap = await caseRef.get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }
  const data = caseSnap.data() as Record<string, unknown>;
  if (String(data["ownerId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Only case owner can archive this case.");
  }
  await caseRef.set(
    {
      deletedAt: FieldValue.serverTimestamp(),
      deletedBy: uid,
      status: "archived",
    },
    { merge: true }
  );
  await db.collection("inviteLogs").add({
    event: "case_soft_deleted",
    caseId,
    uid,
    timestamp: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/** Server relay for court document email delivery via SendGrid. */
export const sendCourtDocumentEmail = onCall(
  { secrets: ["SENDGRID_KEY"] },
  async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }

  const toEmail = normalizeEmail(asTrimmedString(request.data?.toEmail, 320));
  const subject = asTrimmedString(
    request.data?.subject ?? "Court Document from ParentLedger",
    200
  ) || "Court Document from ParentLedger";
  const message = asTrimmedString(
    request.data?.message ?? "A court document has been shared with you.",
    10000
  ) || "A court document has been shared with you.";
  const pdfBase64Raw = asTrimmedString(request.data?.pdfBase64, 12_000_000);
  const fileNameRaw = asTrimmedString(
    request.data?.fileName ?? "court-document.pdf",
    180
  );
  const fileName = fileNameRaw || "court-document.pdf";
  const hasAttachment = pdfBase64Raw.length > 0;

  if (!toEmail) {
    throw new HttpsError("invalid-argument", "toEmail is required");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    throw new HttpsError("invalid-argument", "Invalid toEmail format.");
  }
  if (hasAttachment && !/^[A-Za-z0-9+/=]+$/.test(pdfBase64Raw)) {
    throw new HttpsError("invalid-argument", "pdfBase64 must be valid base64.");
  }

  ensureSendgridConfigured();

  const htmlBody = `
    <div style="font-family:Arial,Helvetica,sans-serif;line-height:1.55;color:#111827;">
      <h2 style="margin:0 0 12px 0;font-size:18px;">ParentLedger Court Communication</h2>
      <p style="margin:0 0 12px 0;">${escapeHtml(message).replace(/\n/g, "<br/>")}</p>
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:16px 0;" />
      <p style="margin:0;font-size:12px;color:#6b7280;">Sent via ParentLedger</p>
    </div>
  `.trim();

  try {
    console.log("Court document sent", {
      toEmail,
      subject,
      uid,
    });
    await sgMail.send({
      to: toEmail,
      from: SUPPORT_FROM_EMAIL,
      subject,
      text: message,
      html: htmlBody,
      ...(hasAttachment
        ? {
            attachments: [
              {
                content: pdfBase64Raw,
                filename: fileName,
                type: "application/pdf",
                disposition: "attachment",
              },
            ],
          }
        : {}),
    });

    await db.collection("emailLogs").add({
      uid,
      toEmail,
      subject,
      messageLength: message.length,
      hasAttachment,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true };
  } catch (error) {
    console.error("sendCourtDocumentEmail failed", {
      uid,
      toEmail,
      subject,
      messageLength: message.length,
      hasAttachment,
      error,
    });
    throw new HttpsError("internal", "Email failed to send");
  }
  }
);

export const sendSupportEmail = onCall(
  { secrets: ["SENDGRID_KEY"] },
  async (request) => {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError("unauthenticated", "Sign in required.");
  }

  const userId = asTrimmedString(request.data?.userId ?? uid, 128);
  const email = normalizeEmail(asTrimmedString(request.data?.email, 320));
  const issue = asTrimmedString(request.data?.issue ?? "general", 80).toLowerCase();
  const message = asTrimmedString(request.data?.message ?? "", 1000);
  const appVersion = asTrimmedString(request.data?.appVersion ?? "", 64);
  const platform = asTrimmedString(request.data?.platform ?? "", 64);

  if (!email) {
    throw new HttpsError("invalid-argument", "email is required");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpsError("invalid-argument", "Invalid email format.");
  }
  if (!issue) {
    throw new HttpsError("invalid-argument", "issue is required");
  }

  ensureSendgridConfigured();
  const subject = `ParentLedger Support: ${issue}`;
  const textBody = [
    `Issue: ${issue}`,
    `User ID: ${userId || uid}`,
    `Email: ${email}`,
    appVersion ? `App Version: ${appVersion}` : null,
    platform ? `Platform: ${platform}` : null,
    "",
    "Message:",
    message || "(none provided)",
  ]
    .filter((line): line is string => !!line)
    .join("\n");

  try {
    await sgMail.send({
      to: SUPPORT_FROM_EMAIL,
      from: SUPPORT_FROM_EMAIL,
      subject,
      text: textBody,
      html: `<pre style="font-family:Arial,Helvetica,sans-serif;white-space:pre-wrap;">${escapeHtml(textBody)}</pre>`,
      replyTo: email,
    });

    await db.collection("emailLogs").add({
      uid,
      supportIssue: issue,
      requesterEmail: email,
      hasMessage: message.length > 0,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true };
  } catch (error) {
    console.error("sendSupportEmail failed", {
      uid,
      userId,
      issue,
      email,
      error,
    });
    throw new HttpsError("internal", "Support request failed");
  }
  }
);

// -----------------------------------------------------------------------------
// Co-parent invites: `coparentInvites/{uuid}` — Universal Links + app deep link (48h TTL)
// Legacy alphanumeric codes remain in `coparentInviteCodes` for `acceptCoparentInviteCode`.
// Shareable URLs: `https://parentledger.org/invite/{token}` (path-only, one-time use).
// -----------------------------------------------------------------------------

const COPARENT_INVITE_TTL_MS = 48 * 60 * 60 * 1000;

/** Creates `coparentInvites/{token}` for native Universal Links (`/invite/{token}`). */
export const createCoparentInviteCode = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`createCoparentInviteCode_uid_${uid}`);
  await enforceRateLimit(`createCoparentInviteCode_ip_${ip}`);

  const userSnap = await db.collection("users").doc(uid).get();
  const userData = userSnap.data() ?? {};
  const caseId = userData["caseId"] as string | undefined;
  if (!caseId) {
    throw new HttpsError("failed-precondition", "You must belong to a case to invite someone.");
  }
  const userRole = String(userData["role"] ?? "parent");
  if (userRole === "attorney") {
    throw new HttpsError("permission-denied", "Attorney accounts cannot create co-parent invites.");
  }

  const recipientRaw = trimMax(String(request.data?.recipientPhoneE164 ?? ""), 40);
  const normalizedRecipient = recipientRaw ? normalizePhone(recipientRaw) : "";
  const digitsOnly = normalizedRecipient.replace(/\+/g, "").replace(/\D/g, "");
  if (normalizedRecipient && digitsOnly.length < 8) {
    throw new HttpsError("invalid-argument", "Enter a valid international phone number including country code.");
  }
  const intendedRecipient = {
    userId: null as string | null,
    email: null as string | null,
    phone: normalizedRecipient && digitsOnly.length >= 8 ? normalizedRecipient : null,
  };

  const token = randomUUID();
  const ref = db.collection("coparentInvites").doc(token);
  const collide = await ref.get();
  if (collide.exists) {
    throw new HttpsError("resource-exhausted", "Could not allocate invite. Try again.");
  }

  const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + COPARENT_INVITE_TTL_MS);
  const universalLink = `https://parentledger.org/invite/${token}`;
  const deepLink = `parentledger://invite/${token}`;

  const batch = db.batch();
  batch.set(ref, {
    caseId,
    workspaceId: caseId,
    senderUid: uid,
    intendedRecipientEmail: null,
    intendedRecipientPhone: intendedRecipient.phone,
    intendedRecipientUserId: null,
    intendedRecipient,
    recipientStatus: "pending",
    createdAt: FieldValue.serverTimestamp(),
    acceptedAt: null,
    expiresAt,
    status: "pending",
    used: false,
    permissions: DEFAULT_COPARENT_INVITE_PERMISSIONS,
  });
  batch.set(
    db.collection("invites").doc(token),
    {
      inviteId: token,
      token,
      inviteType: "coparent",
      createdByUid: uid,
      fromUserId: uid,
      targetEmail: null,
      parentCaseId: caseId,
      attorneyCaseId: null,
      caseId,
      intendedRecipient,
      senderUid: uid,
      status: "pending",
      recipientStatus: "pending",
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
      deepLink,
      universalLink,
      acceptedByUid: null,
      used: false,
    },
    { merge: true }
  );
  await batch.commit();

  inviteStructuredLog("coparent_invite_created", {
    caseId,
    tokenPrefix: token.slice(0, 8),
    senderUid: uid,
  });
  await db.collection("inviteLogs").add({
    event: "coparent_firestore_invite_created",
    token,
    caseId,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "invite_sent",
      actorId: uid,
      title: "Co-parent invite sent",
      description: "A secure co-parent invite link was generated.",
      data: { token, kind: "coparent_firestore" },
    });
  } catch (e) {
    console.error("case_events coparent_firestore_invite", e);
  }

  return {
    success: true,
    inviteId: token,
    token,
    universalLink,
    deepLink,
    universalUrl: universalLink,
    appDeepLink: deepLink,
    expiresAt: expiresAt.toDate().toISOString(),
  };
});

/** Binds a recipient E.164 phone to an existing pending `coparentInvites/{token}` (sender only). */
export const setCoparentInviteRecipientPhone = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`setCoparentInviteRecipientPhone_uid_${uid}`);
  await enforceRateLimit(`setCoparentInviteRecipientPhone_ip_${ip}`);

  const token = asTrimmedString(request.data?.token, 200);
  const recipientRaw = trimMax(String(request.data?.recipientPhoneE164 ?? ""), 40);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  const normalizedRecipient = recipientRaw ? normalizePhone(recipientRaw) : "";
  const digitsOnly = normalizedRecipient.replace(/\+/g, "").replace(/\D/g, "");
  if (!normalizedRecipient || digitsOnly.length < 8) {
    throw new HttpsError("invalid-argument", "recipientPhoneE164 is required.");
  }
  const intendedRecipient = {
    userId: null as string | null,
    email: null as string | null,
    phone: normalizedRecipient,
  };

  const ref = db.collection("coparentInvites").doc(token);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const d = snap.data() ?? {};
  if (String(d["senderUid"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "You can only update invites you created.");
  }
  if (String(d["status"] ?? "") !== "pending") {
    throw new HttpsError("failed-precondition", "This invite cannot be updated.");
  }

  await ref.set(
    {
      intendedRecipientPhone: normalizedRecipient,
      intendedRecipientUserId: null,
      intendedRecipientEmail: null,
      intendedRecipient,
    },
    { merge: true }
  );
  await db.collection("invites").doc(token).set(
    {
      intendedRecipient,
    },
    { merge: true }
  );

  await db.collection("inviteLogs").add({
    event: "coparent_invite_recipient_phone_set",
    token,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true };
});

/** Sender revokes a pending co-parent token invite before it is accepted. */
export const revokeCoparentInviteBySender = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`revokeCoparentInviteBySender_uid_${uid}`);
  await enforceRateLimit(`revokeCoparentInviteBySender_ip_${ip}`);

  const token = asTrimmedString(request.data?.token, 200);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  const ref = db.collection("coparentInvites").doc(token);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const d = snap.data() ?? {};
  if (String(d["senderUid"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "You can only revoke invites you created.");
  }
  const status = String(d["status"] ?? "");
  if (status !== "pending") {
    throw new HttpsError("failed-precondition", "Only pending invites can be revoked.");
  }

  await ref.set(
    {
      status: "revoked",
      recipientStatus: "revoked",
      revokedAt: FieldValue.serverTimestamp(),
      revokedByUid: uid,
    },
    { merge: true }
  );
  await db.collection("invites").doc(token).set(
    {
      status: "revoked",
      recipientStatus: "revoked",
      revokedAt: FieldValue.serverTimestamp(),
      revokedByUid: uid,
    },
    { merge: true }
  );

  await db.collection("inviteLogs").add({
    event: "coparent_invite_revoked_by_sender",
    token,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true };
});

/** Accepts a co-parent invite code and links the signed-in user to the inviter's case. */
export const acceptCoparentInviteCode = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`acceptCoparentInviteCode_uid_${uid}`);
  await enforceRateLimit(`acceptCoparentInviteCode_ip_${ip}`);

  const raw = asTrimmedString(request.data?.code, 16);
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (normalized.length < 6 || normalized.length > 8) {
    throw new HttpsError("invalid-argument", "Enter a valid invite code.");
  }

  const codeRef = db.collection("coparentInviteCodes").doc(normalized);
  const userRef = db.collection("users").doc(uid);

  const preUser = await userRef.get();
  const preRole = String(preUser.data()?.["role"] ?? "parent");
  if (preRole === "attorney") {
    throw new HttpsError("permission-denied", "Attorney accounts cannot join via co-parent invite.");
  }

  const codeSnap = await codeRef.get();
  if (!codeSnap.exists) {
    throw new HttpsError("not-found", "Invalid or expired invite code.");
  }
  const preview = codeSnap.data() as Record<string, unknown>;
  const targetCaseId = preview["caseId"] as string | undefined;
  const inviterUid =
    (preview["inviterId"] ?? preview["inviterUserId"]) as string | undefined;
  if (!targetCaseId || !inviterUid) {
    throw new HttpsError("failed-precondition", "Invalid invite.");
  }

  if (inviterUid === uid) {
    throw new HttpsError("invalid-argument", "You cannot use your own invite code.");
  }

  const existingCaseEarly = preUser.data()?.["caseId"] as string | undefined;
  if (existingCaseEarly === targetCaseId) {
    return { ok: true, alreadyMember: true, caseId: targetCaseId };
  }

  let acceptedCaseIdForLedger = targetCaseId;

  try {
    await db.runTransaction(async (tx) => {
      const cSnap = await tx.get(codeRef);
      if (!cSnap.exists) {
        throw new HttpsError("not-found", "Invalid or expired invite code.");
      }
      const inv = cSnap.data() as Record<string, unknown>;
      if (inv["status"] !== "pending") {
        throw new HttpsError("failed-precondition", "This invite has already been used.");
      }
      const exp = inv["expiresAt"] as admin.firestore.Timestamp | undefined;
      if (exp && exp.toDate().getTime() <= Date.now()) {
        tx.set(
          codeRef,
          { status: "expired", expiredAt: FieldValue.serverTimestamp() },
          { merge: true }
        );
        throw new HttpsError("failed-precondition", "This invite code has expired.");
      }
      const caseId = inv["caseId"] as string;
      const fromUid =
        (inv["inviterId"] ?? inv["inviterUserId"]) as string | undefined;
      if (!caseId || !fromUid || fromUid !== inviterUid || caseId !== targetCaseId) {
        throw new HttpsError("failed-precondition", "Invalid invite.");
      }

      const userSnap = await tx.get(userRef);
      const userData = userSnap.data();
      const existingCaseId = userData?.["caseId"] as string | undefined;

      if (existingCaseId === caseId) {
        return;
      }

      if (existingCaseId != null && existingCaseId !== caseId) {
        tx.update(userRef, {
          mergeFromCaseId: existingCaseId,
        });
      }

      tx.set(
        userRef,
        {
          caseId,
          onboardingStep: "invite_context",
          role: "parent",
          parentType: (userData?.["parentType"] as string | undefined) ?? "mom",
          accessLevel: (userData?.["accessLevel"] as string | undefined) ?? "free",
          subscriptionTier: (userData?.["subscriptionTier"] as string | undefined) ?? "free",
          joinedViaCoparentInvite: true,
        },
        { merge: true }
      );

      const caseRef = db.collection("cases").doc(caseId);
      const memberRef = caseRef.collection("members").doc(uid);
      const caseMemberRef = db.collection("caseMembers").doc(`${caseId}_${uid}`);

      tx.update(caseRef, {
        [MEMBER_IDS]: FieldValue.arrayUnion(uid),
        participants: FieldValue.arrayUnion(uid),
      });

      tx.set(memberRef, {
        userId: uid,
        joinedAt: FieldValue.serverTimestamp(),
        role: "parent",
      });

      tx.set(
        caseMemberRef,
        {
          caseId,
          userId: uid,
          role: "parent",
          permissions: {
            read: true,
            comment: true,
            export: true,
            write: true,
          },
          linkedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      tx.set(
        codeRef,
        {
          status: "accepted",
          acceptedByUserId: uid,
          acceptedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });
  } catch (err) {
    await db.collection("inviteLogs").add({
      event: "coparent_code_failed",
      code: normalized,
      uid,
      ip,
      error: err instanceof Error ? err.message : String(err),
      timestamp: FieldValue.serverTimestamp(),
    });
    throw err;
  }

  const afterSnap = await codeRef.get();
  const finalStatus = String(afterSnap.data()?.["status"] ?? "");
  if (finalStatus !== "accepted") {
    return { ok: true, alreadyMember: true, caseId: targetCaseId };
  }

  await mergeChildrenIfNeeded(uid);

  try {
    await commitCaseLedgerEvent({
      caseId: acceptedCaseIdForLedger,
      type: "invite_accepted",
      actorId: uid,
      title: "Invite accepted",
      description: "A co-parent joined using an invite code.",
      data: { code: normalized, status: "accepted", kind: "coparent_code" },
    });
  } catch (e) {
    console.error("case_events coparent_code_accept", e);
  }

  await db.collection("inviteLogs").add({
    event: "coparent_code_accepted",
    code: normalized,
    uid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true, caseId: acceptedCaseIdForLedger };
});

// -----------------------------------------------------------------------------
// Case connections: remove co-parent or revoke attorney (admin writes only)
// -----------------------------------------------------------------------------

async function assertParentCanManageConnections(caseId: string, actorUid: string): Promise<void> {
  await assertCaseMember(caseId, actorUid);
  const userSnap = await db.collection("users").doc(actorUid).get();
  const ud = userSnap.data() ?? {};
  if (String(ud["role"] ?? "parent") === "attorney") {
    throw new HttpsError(
      "permission-denied",
      "Attorney accounts cannot manage case connections."
    );
  }
  const linkId = `${caseId}_${actorUid}`;
  const linkSnap = await db.collection("caseMembers").doc(linkId).get();
  if (linkSnap.exists) {
    const perms = (linkSnap.data()?.["permissions"] ?? {}) as Record<string, unknown>;
    if (perms["write"] === false) {
      throw new HttpsError("permission-denied", "Your access to this case is read-only.");
    }
  }
}

function arrayRemoveUpdatesForUser(caseData: Record<string, unknown>, uid: string): Record<string, unknown> {
  const updates: Record<string, unknown> = {
    [MEMBER_IDS]: FieldValue.arrayRemove(uid),
  };
  const participants = caseData["participants"] as string[] | undefined;
  if (participants?.includes(uid)) {
    updates["participants"] = FieldValue.arrayRemove(uid);
  }
  const parents = caseData["parents"] as string[] | undefined;
  if (parents?.includes(uid)) {
    updates["parents"] = FieldValue.arrayRemove(uid);
  }
  return updates;
}

/** Permanently deletes the signed-in Auth user and scrubs primary Firestore links. */
export const deleteMyAccount = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`deleteMyAccount_uid_${uid}`);
  await enforceRateLimit(`deleteMyAccount_ip_${ip}`);

  const userSnap = await db.collection("users").doc(uid).get();
  const role = userSnap.exists
    ? String((userSnap.data() ?? {})["role"] ?? "parent")
    : "parent";

  try {
    await performFullAccountDeletion(uid);
  } catch (e) {
    console.error("deleteMyAccount failed", { uid, e });
    if (e instanceof HttpsError) {
      throw e;
    }
    throw new HttpsError("internal", "Could not complete account deletion. Try again or contact support.");
  }

  await db.collection("inviteLogs").add({
    event: "account_deleted",
    uid,
    ip,
    role,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true, missingUserDoc: !userSnap.exists };
});

/** Parent removes the other parent from the shared case; target receives a new solo case. */
export const removeCoParentFromCase = onCall(async (request) => {
  const actorUid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`removeCoParent_uid_${actorUid}`);
  await enforceRateLimit(`removeCoParent_ip_${ip}`);

  const targetUid = asTrimmedString(request.data?.targetUserId, 128);
  if (!targetUid || targetUid === actorUid) {
    throw new HttpsError("invalid-argument", "Invalid target user.");
  }

  const actorDoc = await db.collection("users").doc(actorUid).get();
  const caseId = actorDoc.data()?.["caseId"] as string | undefined;
  if (!caseId) {
    throw new HttpsError("failed-precondition", "No case on account.");
  }

  await assertParentCanManageConnections(caseId, actorUid);

  const targetLinkRef = db.collection("caseMembers").doc(`${caseId}_${targetUid}`);
  const targetLinkSnap = await targetLinkRef.get();
  const targetRole = String(targetLinkSnap.data()?.["role"] ?? "parent");
  if (targetLinkSnap.exists && targetRole === "attorney") {
    throw new HttpsError("invalid-argument", "Use revoke attorney for counsel.");
  }

  const targetUserSnap = await db.collection("users").doc(targetUid).get();
  const targetCaseId = targetUserSnap.data()?.["caseId"] as string | undefined;
  if (targetCaseId !== caseId) {
    throw new HttpsError("failed-precondition", "That person is not linked to this case.");
  }

  const caseRef = db.collection("cases").doc(caseId);
  const newCaseRef = db.collection("cases").doc();
  const newCaseId = newCaseRef.id;

  await db.runTransaction(async (tx) => {
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const mids = (caseData[MEMBER_IDS] as string[] | undefined) ?? [];
    const parents = (caseData["parents"] as string[] | undefined) ?? [];
    const effective = mids.length > 0 ? mids : parents;
    if (!effective.includes(targetUid)) {
      throw new HttpsError("failed-precondition", "That user is not in this case.");
    }

    tx.update(caseRef, arrayRemoveUpdatesForUser(caseData, targetUid));

    const linkSnapTxn = await tx.get(targetLinkRef);
    if (linkSnapTxn.exists) {
      tx.delete(targetLinkRef);
    }

    const memberSub = caseRef.collection("members").doc(targetUid);
    const memberSnap = await tx.get(memberSub);
    if (memberSnap.exists) {
      tx.delete(memberSub);
    }
    const cmSub = caseRef.collection("caseMembers").doc(targetUid);
    const cmSnap = await tx.get(cmSub);
    if (cmSnap.exists) {
      tx.delete(cmSub);
    }

    tx.set(newCaseRef, {
      ownerId: targetUid,
      [MEMBER_IDS]: [targetUid],
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.set(newCaseRef.collection("members").doc(targetUid), {
      userId: targetUid,
      role: "parent",
      joinedAt: FieldValue.serverTimestamp(),
    });

    tx.set(
      db.collection("caseMembers").doc(`${newCaseId}_${targetUid}`),
      {
        caseId: newCaseId,
        userId: targetUid,
        role: "parent",
        permissions: {
          read: true,
          comment: true,
          export: true,
          write: true,
        },
        linkedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      db.collection("users").doc(targetUid),
      {
        caseId: newCaseId,
        onboardingStep: "profile_complete",
        role: "parent",
      },
      { merge: true }
    );
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "member_removed",
      actorId: actorUid,
      title: "Co-parent removed",
      description: "A parent removed the co-parent from this case.",
      data: { removedUserId: targetUid, newCaseIdForRemovedUser: newCaseId },
    });
  } catch (e) {
    console.error("case_events member_removed", e);
  }

  await db.collection("inviteLogs").add({
    event: "coparent_removed",
    caseId,
    actorUid,
    targetUid,
    newCaseId,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true, newCaseIdForRemovedUser: newCaseId };
});

/** Parent revokes attorney read-only access to the case. */
export const revokeAttorneyCaseAccess = onCall(async (request) => {
  const actorUid = requireAuthUid(request);
  const ip = getRequestIp(request as unknown as Record<string, unknown>);
  await enforceRateLimit(`revokeAttorney_uid_${actorUid}`);
  await enforceRateLimit(`revokeAttorney_ip_${ip}`);

  const attorneyUid = asTrimmedString(request.data?.attorneyUserId, 128);
  if (!attorneyUid || attorneyUid === actorUid) {
    throw new HttpsError("invalid-argument", "Invalid attorney user.");
  }

  const actorDoc = await db.collection("users").doc(actorUid).get();
  const caseId = actorDoc.data()?.["caseId"] as string | undefined;
  if (!caseId) {
    throw new HttpsError("failed-precondition", "No case on account.");
  }

  await assertParentCanManageConnections(caseId, actorUid);

  const linkRef = db.collection("caseMembers").doc(`${caseId}_${attorneyUid}`);
  const linkSnap = await linkRef.get();
  if (!linkSnap.exists || String(linkSnap.data()?.["role"] ?? "") !== "attorney") {
    throw new HttpsError("failed-precondition", "That attorney is not linked to this case.");
  }

  const caseRef = db.collection("cases").doc(caseId);

  await db.runTransaction(async (tx) => {
    const caseSnap = await tx.get(caseRef);
    if (!caseSnap.exists) {
      throw new HttpsError("not-found", "Case not found.");
    }
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;
    tx.update(caseRef, arrayRemoveUpdatesForUser(caseData, attorneyUid));

    tx.delete(linkRef);

    const memberSub = caseRef.collection("members").doc(attorneyUid);
    const memberSnap = await tx.get(memberSub);
    if (memberSnap.exists) {
      tx.delete(memberSub);
    }
    const cmSub = caseRef.collection("caseMembers").doc(attorneyUid);
    const cmSnap = await tx.get(cmSub);
    if (cmSnap.exists) {
      tx.delete(cmSub);
    }

    const attorneyCaseLinkRef = db
      .collection("users")
      .doc(attorneyUid)
      .collection("cases")
      .doc(caseId);
    tx.delete(attorneyCaseLinkRef);
  });

  try {
    await commitCaseLedgerEvent({
      caseId,
      type: "attorney_access_revoked",
      actorId: actorUid,
      title: "Attorney access revoked",
      description: "Counsel access to this case was revoked.",
      data: { attorneyUserId: attorneyUid },
    });
  } catch (e) {
    console.error("case_events attorney_revoked", e);
  }

  await db.collection("inviteLogs").add({
    event: "attorney_revoked",
    caseId,
    actorUid,
    attorneyUid,
    ip,
    timestamp: FieldValue.serverTimestamp(),
  });

  return { ok: true };
});

/**
 * @deprecated Prefer onUserNotificationItemCreatedSendPush.
 * Kept deployed as a no-op so existing triggers are not orphaned mid-rollout.
 * Inbox NotificationService.notifyMessageSent is the source of truth for message pushes.
 */
export const onCaseConversationMessageCreatedSendPush = onDocumentCreated(
  {
    document: "cases/{caseId}/conversations/{conversationId}/messages/{messageId}",
    region: "us-central1",
  },
  async () => {
    return;
  }
);

/** Phone push for every in-app inbox notification (expenses, messages, exchanges, …). */
export const onUserNotificationItemCreatedSendPush = onDocumentCreated(
  {
    document: "notifications/{userId}/items/{itemId}",
    region: "us-central1",
  },
  async (event) => {
    const snap = event.data;
    if (!snap?.exists) return;
    const userId = String(event.params["userId"] ?? "").trim();
    if (!userId) return;
    const data = snap.data() as Record<string, unknown>;
    if (data["pushSent"] === true) return;

    // Quiet / in-app-only notifications (e.g. "request viewed").
    if (data["push"] === false) {
      try {
        await snap.ref.set(
          {
            pushSent: true,
            pushSkipped: true,
            pushSentAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (e) {
        console.error("onUserNotificationItemCreatedSendPush skip", e);
      }
      return;
    }

    // Claim before send so at-least-once retries cannot double-push.
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(snap.ref);
      if (!fresh.exists) return false;
      const d = (fresh.data() ?? {}) as Record<string, unknown>;
      if (d["pushSent"] === true || d["pushClaimedAt"]) return false;
      tx.set(
        snap.ref,
        { pushClaimedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      return true;
    });
    if (!claimed) return;

    const type = String(data["type"] ?? "notice").trim() || "notice";
    const title = String(data["title"] ?? "ParentLedger").trim() || "ParentLedger";
    const body =
      String(data["body"] ?? "").trim() || "You have a new update in ParentLedger.";
    const caseId = String(data["caseId"] ?? "").trim();
    const meta = (data["metadata"] ?? {}) as Record<string, unknown>;
    const conversationId = String(meta["conversationId"] ?? "").trim();
    const expenseId = String(meta["expenseId"] ?? "").trim();
    const messageId = String(meta["messageId"] ?? "").trim();
    const exchangeId = String(meta["exchangeId"] ?? "").trim();

    const { sendPushToUsers } = await import("./fcm_push");
    const result = await sendPushToUsers([userId], {
      title,
      body,
      data: {
        type,
        notificationType: type,
        caseId,
        conversationId,
        expenseId,
        messageId,
        exchangeId,
        notificationId: String(event.params["itemId"] ?? ""),
      },
    });

    try {
      if (result.successCount > 0) {
        await snap.ref.set(
          {
            pushSent: true,
            pushSentAt: FieldValue.serverTimestamp(),
            pushSuccessCount: result.successCount,
            pushFailureCount: result.failureCount,
            pushTokenCount: result.tokenCount,
          },
          { merge: true }
        );
      } else if (result.tokenCount === 0) {
        // No registered devices — keep claim so CF retries don't spam;
        // user can still see the in-app inbox item.
        await snap.ref.set(
          {
            pushDeferredNoTokens: true,
            pushTokenCount: 0,
          },
          { merge: true }
        );
      } else {
        // All tokens failed — clear claim so a later CF retry can try again.
        await snap.ref.set(
          {
            pushClaimedAt: FieldValue.delete(),
            pushFailureCount: result.failureCount,
            pushTokenCount: result.tokenCount,
            pushLastAttemptAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (e) {
      console.error("onUserNotificationItemCreatedSendPush mark", e);
    }
  }
);
