/**
 * Custodian Certification Workflow callables (Phase 9), flag-gated
 * (default OFF). Every callable: App Check → feature flag → auth +
 * role-specific authorization → validation → transactional write with
 * append-only review events → audit → safe errors.
 *
 * Not wired into functions/src/index.ts in this phase (shared file);
 * exported via the phase barrel only. No deploy.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import { writeLegaltechAuditEvent } from "../audit_event";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import { requireCustodianRole, requireTemplateAdmin } from "./custodian_authz";
import {
  appendInformationalReviewEvent,
  generateDraftPackage,
  getPackageWithEvents,
  listPackagesForCase,
  listTemplates,
  loadPackage,
  resubmitPackage,
  setTemplateStatus,
  transitionPackage,
  upsertTemplate,
  TransitionActor,
} from "./custodian_service";
import {
  resolveSignatureProvider,
  SIGNATURE_PROVIDER_NOT_CONFIGURED_MESSAGE,
} from "./signature_provider";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

async function gate(request: { app?: unknown }): Promise<void> {
  await verifyAppCheck(request);
  await assertLegaltechFlagEnabled("custodianCertificationWorkflowEnabled");
}

/**
 * Attorney path: active matter link + requestCustodianPackage permission +
 * organization binding (custodians of that org review the package).
 */
async function requireRequestingAttorney(
  request: { auth?: { uid: string } },
  caseId: string
): Promise<{ uid: string; organizationId: string }> {
  const { uid, user } = await requireAttorneyMatterAccess({
    request,
    caseId,
    permission: "requestCustodianPackage",
  });
  const organizationId = String(user["organizationId"] ?? "").trim();
  if (!organizationId) {
    throw new HttpsError(
      "failed-precondition",
      "An attorney organization is required before requesting custodian packages."
    );
  }
  return { uid, organizationId };
}

function attorneyActor(uid: string): TransitionActor {
  return { uid, kind: "requesting_attorney", role: "attorney" };
}

// ---------------------------------------------------------------------------
// Draft generation + attorney transitions
// ---------------------------------------------------------------------------

export const generateCustodianPackageDraft = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid, organizationId } = await requireRequestingAttorney(request, caseId);
  return generateDraftPackage({
    caseId,
    actorUserId: uid,
    organizationId,
    manifestId: request.data?.manifestId,
    checkpointIds: request.data?.checkpointIds,
    templateId: request.data?.templateId,
    supersedesPackageId: request.data?.supersedesPackageId,
  });
});

export const submitCustodianPackageForReview = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid } = await requireRequestingAttorney(request, caseId);
  return transitionPackage({
    caseId,
    packageId: str(request.data?.packageId, "packageId"),
    action: "submit_for_review",
    actor: attorneyActor(uid),
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_package_submitted_for_review",
  });
});

export const resubmitCustodianPackage = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const { uid, organizationId } = await requireRequestingAttorney(request, caseId);
  return resubmitPackage({
    caseId,
    packageId: str(request.data?.packageId, "packageId"),
    actor: attorneyActor(uid),
    organizationId,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
  });
});

// ---------------------------------------------------------------------------
// Custodian transitions
// ---------------------------------------------------------------------------

/**
 * Loads the package to learn its organization, then authorizes the caller
 * as a custodian of that organization. Denies cross-org access.
 */
async function requireCustodianForPackage(params: {
  request: { auth?: { uid: string } };
  caseId: string;
  packageId: string;
  need: "reviewer" | "signer";
}): Promise<{ actor: TransitionActor; organizationId: string }> {
  const pkg = await loadPackage({
    caseId: params.caseId,
    packageId: params.packageId,
  });
  const organizationId = String(pkg.data["organizationId"] ?? "");
  const ctx = await requireCustodianRole({
    request: params.request,
    organizationId,
    need: params.need,
  });
  return {
    actor: {
      uid: ctx.uid,
      kind: ctx.isSigner ? "custodian_signer" : "custodian_reviewer",
      role: ctx.memberRole || (ctx.isSigner ? "custodian_signer" : "custodian_reviewer"),
    },
    organizationId,
  };
}

export const requestCustodianPackageCorrections = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const { actor } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "reviewer",
  });
  return transitionPackage({
    caseId,
    packageId,
    action: "request_corrections",
    actor,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_corrections_requested",
  });
});

export const approveCustodianPackageForSignature = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  if (request.data?.confirmApproval !== true) {
    throw new HttpsError(
      "failed-precondition",
      "Explicit approval confirmation is required (confirmApproval: true)."
    );
  }
  const { actor } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "signer",
  });
  return transitionPackage({
    caseId,
    packageId,
    action: "approve_for_signature",
    actor,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_package_approved_for_signature",
  });
});

export const rejectCustodianPackage = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const { actor } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "signer",
  });
  return transitionPackage({
    caseId,
    packageId,
    action: "reject",
    actor,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_package_rejected",
  });
});

/**
 * Signature boundary. With no provider configured (always, in this
 * phase) this records an informational review event and fails safely.
 * The package stays approved_for_signature and UNSIGNED — a signature is
 * never fabricated.
 */
export const initiateCustodianPackageSignature = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const { actor, organizationId } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "signer",
  });

  const pkg = await loadPackage({ caseId, packageId });
  const status = String(pkg.data["status"] ?? "");
  if (status !== "approved_for_signature") {
    throw new HttpsError(
      "failed-precondition",
      "Only packages approved for signature can start a signature request."
    );
  }

  const provider = resolveSignatureProvider();
  if (provider == null) {
    await appendInformationalReviewEvent({
      caseId,
      packageId,
      organizationId,
      action: "signature_request_attempted",
      actor,
      note: "Signature request attempted; no e-signature provider is configured.",
      currentStatus: status,
      currentRevision: Number(pkg.data["revision"] ?? 0),
    });
    await writeLegaltechAuditEvent({
      eventType: "custodian_signature_request_unavailable",
      actorUserId: actor.uid,
      actorRole: actor.role,
      caseId,
      organizationId,
      subjectType: "custodian_certification_package",
      subjectId: packageId,
      metadata: { status },
    });
    throw new HttpsError(
      "failed-precondition",
      SIGNATURE_PROVIDER_NOT_CONFIGURED_MESSAGE
    );
  }

  // Unreachable in Phase 9 (no provider). A future integration would
  // create the provider request here and record the pending state; the
  // signed transition happens only after verified provider completion.
  throw new HttpsError(
    "unimplemented",
    "Signature provider integration is not available."
  );
});

export const releaseCustodianPackage = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const { actor } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "signer",
  });
  return transitionPackage({
    caseId,
    packageId,
    action: "release",
    actor,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_package_released",
  });
});

export const revokeCustodianPackage = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const { actor } = await requireCustodianForPackage({
    request,
    caseId,
    packageId,
    need: "signer",
  });
  return transitionPackage({
    caseId,
    packageId,
    action: "revoke",
    actor,
    note: request.data?.note,
    expectedRevision: request.data?.expectedRevision,
    auditEventType: "custodian_package_revoked",
  });
});

// ---------------------------------------------------------------------------
// Reads (attorney with matter permission OR custodian of the package org)
// ---------------------------------------------------------------------------

async function resolveReadContext(
  request: { auth?: { uid: string } },
  caseId: string
): Promise<{ kind: "attorney" | "custodian"; organizationId: string | null }> {
  try {
    await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "requestCustodianPackage",
    });
    return { kind: "attorney", organizationId: null };
  } catch {
    // Fall through to the custodian path.
  }
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError("unauthenticated", "Please sign in again.");
  }
  const userSnap = await db.collection("users").doc(uid).get();
  const organizationId = String(
    userSnap.data()?.["organizationId"] ?? ""
  ).trim();
  if (!organizationId) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to custodian packages for this matter."
    );
  }
  const ctx = await requireCustodianRole({
    request,
    organizationId,
    need: "reviewer",
  });
  return { kind: "custodian", organizationId: ctx.organizationId };
}

export const listCustodianPackages = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const ctx = await resolveReadContext(request, caseId);
  return listPackagesForCase({
    caseId,
    organizationId: ctx.kind === "custodian" ? ctx.organizationId : null,
    limit: request.data?.limit,
  });
});

export const getCustodianPackage = onCall(OPTS, async (request) => {
  await gate(request);
  const caseId = str(request.data?.caseId, "caseId");
  const packageId = str(request.data?.packageId, "packageId");
  const ctx = await resolveReadContext(request, caseId);
  const result = await getPackageWithEvents({ caseId, packageId });
  if (ctx.kind === "custodian") {
    const pkg = result["package"] as Record<string, unknown>;
    if (String(pkg["organizationId"] ?? "") !== ctx.organizationId) {
      throw new HttpsError(
        "permission-denied",
        "You do not have custodian access for this package."
      );
    }
  }
  return result;
});

// ---------------------------------------------------------------------------
// Template library
// ---------------------------------------------------------------------------

export const listCustodianCertificationTemplates = onCall(OPTS, async (request) => {
  await gate(request);
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError("unauthenticated", "Please sign in again.");
  }
  const userSnap = await db.collection("users").doc(uid).get();
  const user = (userSnap.data() ?? {}) as Record<string, unknown>;
  if (String(user["role"] ?? "").toLowerCase() !== "attorney") {
    throw new HttpsError("permission-denied", "Attorney account required.");
  }
  const organizationId = String(user["organizationId"] ?? "").trim();
  if (!organizationId) {
    // Built-ins only when the account has no firm binding yet.
    return { organizationId: null, templates: (await listTemplates({ organizationId: "__none__" }))["templates"] };
  }
  return listTemplates({ organizationId });
});

export const upsertCustodianCertificationTemplate = onCall(OPTS, async (request) => {
  await gate(request);
  const organizationId = str(request.data?.organizationId, "organizationId");
  const ctx = await requireTemplateAdmin({ request, organizationId });
  return upsertTemplate({
    organizationId: ctx.organizationId,
    actorUserId: ctx.uid,
    templateId: request.data?.templateId,
    title: request.data?.title,
    declarationBody: request.data?.declarationBody,
    noticeChecklistItems: request.data?.noticeChecklistItems,
  });
});

export const setCustodianCertificationTemplateStatus = onCall(
  OPTS,
  async (request) => {
    await gate(request);
    const organizationId = str(request.data?.organizationId, "organizationId");
    const ctx = await requireTemplateAdmin({ request, organizationId });
    return setTemplateStatus({
      organizationId: ctx.organizationId,
      actorUserId: ctx.uid,
      templateId: request.data?.templateId,
      status: request.data?.status,
    });
  }
);
