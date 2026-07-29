/**
 * Custodian Certification Workflow service (Phase 9).
 *
 * - Draft packages are populated deterministically from verified data
 *   (Phase 1 evidence manifests / checkpoints / verification results) and
 *   approved template clauses. No generative AI runs here.
 * - Transitions run in Firestore transactions with optimistic concurrency
 *   (`revision`) and append-only review events written atomically.
 * - Packages are NEVER auto-signed and never represented as executed
 *   while unsigned.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { writeLegaltechAuditEvent } from "../audit_event";
import { verifyCaseEvidenceIntegrityBundle } from "../integrity/integrity_service";
import {
  BUILTIN_CUSTODIAN_TEMPLATES,
  buildAccountAuthSummary,
  buildIntegrityAppendix,
  buildSystemProcessSummary,
  clampString,
  CUSTODIAN_PACKAGE_DISCLAIMER,
  CUSTODIAN_PACKAGE_SCHEMA_VERSION,
  CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION,
  CUSTODIAN_TEMPLATE_SCHEMA_VERSION,
  CustodianPackageStatus,
  CustodianTemplateShape,
  executionLabelForPackageStatus,
  FactualDraftFields,
  fillTemplatePlaceholders,
  getBuiltinTemplate,
  normalizeTemplateStatus,
  recordTypeSummaryText,
  sanitizeChecklistItems,
  sanitizeNote,
  signatureStatusForPackageStatus,
  summarizeRecordTypeCounts,
} from "./custodian_models";
import {
  CustodianActorKind,
  CustodianTransitionAction,
  evaluateTransition,
} from "./custodian_state_machine";

const SYSTEM_NAME = "ParentLedger";
const MAX_CHECKPOINT_REFS = 10;
const LIST_LIMIT_DEFAULT = 50;
const LIST_LIMIT_MAX = 200;

function db() {
  return getFirestore();
}

function packagesCol(caseId: string) {
  return db()
    .collection("cases")
    .doc(caseId)
    .collection("custodianCertificationPackages");
}

function reviewEventsCol(caseId: string, packageId: string) {
  return packagesCol(caseId).doc(packageId).collection("reviewEvents");
}

function templatesCol(organizationId: string) {
  return db()
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("custodianCertificationTemplates");
}

function toPlain(id: string, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(data)) {
    if (
      v != null &&
      typeof v === "object" &&
      typeof (v as { toDate?: () => Date }).toDate === "function"
    ) {
      out[k] = (v as { toDate: () => Date }).toDate().toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

function clampLimit(raw: unknown): number {
  const n = Number(raw ?? LIST_LIMIT_DEFAULT);
  if (!Number.isFinite(n) || n <= 0) return LIST_LIMIT_DEFAULT;
  return Math.min(LIST_LIMIT_MAX, Math.round(n));
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function resolveApprovedTemplate(params: {
  organizationId: string;
  templateId: string;
}): Promise<CustodianTemplateShape> {
  const templateId = clampString(params.templateId, 80);
  if (!templateId) {
    throw new HttpsError("invalid-argument", "templateId is required.");
  }
  const builtin = getBuiltinTemplate(templateId);
  if (builtin) return builtin;

  const snap = await templatesCol(params.organizationId).doc(templateId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Template not found.");
  }
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (normalizeTemplateStatus(data["status"]) !== "approved") {
    throw new HttpsError(
      "failed-precondition",
      "Only approved templates can generate a draft package."
    );
  }
  return {
    templateId,
    title: clampString(data["title"], 160) || "Untitled template",
    declarationBody: String(data["declarationBody"] ?? ""),
    noticeChecklistItems: sanitizeChecklistItems(
      data["noticeChecklistItems"]
    ).map((i) => ({ itemId: i.itemId, label: i.label, required: i.required })),
    status: "approved",
    version: Number(data["version"] ?? 1) || 1,
    builtIn: false,
  };
}

export async function listTemplates(params: {
  organizationId: string;
}): Promise<Record<string, unknown>> {
  const snap = await templatesCol(params.organizationId)
    .limit(100)
    .get();
  const orgTemplates = snap.docs.map((d) =>
    toPlain(d.id, d.data() as Record<string, unknown>)
  );
  const builtins = BUILTIN_CUSTODIAN_TEMPLATES.map((t) => ({
    id: t.templateId,
    templateId: t.templateId,
    title: t.title,
    declarationBody: t.declarationBody,
    noticeChecklistItems: t.noticeChecklistItems,
    status: t.status,
    version: t.version,
    builtIn: true,
    schemaVersion: CUSTODIAN_TEMPLATE_SCHEMA_VERSION,
  }));
  return {
    organizationId: params.organizationId,
    templates: [...builtins, ...orgTemplates],
  };
}

export async function upsertTemplate(params: {
  organizationId: string;
  actorUserId: string;
  templateId?: unknown;
  title: unknown;
  declarationBody: unknown;
  noticeChecklistItems?: unknown;
}): Promise<Record<string, unknown>> {
  const title = clampString(params.title, 160);
  const declarationBody = String(params.declarationBody ?? "").trim();
  if (!title) throw new HttpsError("invalid-argument", "title is required.");
  if (!declarationBody) {
    throw new HttpsError("invalid-argument", "declarationBody is required.");
  }
  if (declarationBody.length > 20000) {
    throw new HttpsError("invalid-argument", "declarationBody is too long.");
  }
  const requestedId = clampString(params.templateId, 80);
  if (requestedId && getBuiltinTemplate(requestedId)) {
    throw new HttpsError(
      "failed-precondition",
      "Built-in templates cannot be edited."
    );
  }
  const checklist = sanitizeChecklistItems(params.noticeChecklistItems).map(
    (i) => ({ itemId: i.itemId, label: i.label, required: i.required })
  );

  const ref = requestedId
    ? templatesCol(params.organizationId).doc(requestedId)
    : templatesCol(params.organizationId).doc();

  let existingCreatedAt: unknown = null;
  if (requestedId) {
    const existing = await ref.get();
    if (!existing.exists) {
      throw new HttpsError("not-found", "Template not found.");
    }
    existingCreatedAt = existing.data()?.["createdAt"] ?? null;
  }

  // Any edit returns the template to draft; re-approval is explicit and
  // bumps `version` (see setTemplateStatus).
  await ref.set(
    {
      templateId: ref.id,
      organizationId: params.organizationId,
      title,
      declarationBody,
      noticeChecklistItems: checklist,
      status: "draft",
      ...(requestedId ? {} : { version: 0 }),
      builtIn: false,
      createdByUserId: params.actorUserId,
      approvedByUserId: null,
      approvedAt: null,
      schemaVersion: CUSTODIAN_TEMPLATE_SCHEMA_VERSION,
      createdAt: existingCreatedAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeLegaltechAuditEvent({
    eventType: "custodian_template_saved",
    actorUserId: params.actorUserId,
    actorRole: "template_admin",
    organizationId: params.organizationId,
    subjectType: "custodian_certification_template",
    subjectId: ref.id,
    metadata: { title, created: !requestedId },
  });

  return { templateId: ref.id, title, status: "draft", created: !requestedId };
}

export async function setTemplateStatus(params: {
  organizationId: string;
  actorUserId: string;
  templateId: unknown;
  status: unknown;
}): Promise<Record<string, unknown>> {
  const templateId = clampString(params.templateId, 80);
  if (!templateId) {
    throw new HttpsError("invalid-argument", "templateId is required.");
  }
  if (getBuiltinTemplate(templateId)) {
    throw new HttpsError(
      "failed-precondition",
      "Built-in template status cannot be changed."
    );
  }
  const status = normalizeTemplateStatus(params.status);
  const ref = templatesCol(params.organizationId).doc(templateId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Template not found.");
  }

  const update: Record<string, unknown> = {
    status,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (status === "approved") {
    update["approvedByUserId"] = params.actorUserId;
    update["approvedAt"] = FieldValue.serverTimestamp();
    update["version"] = Number(snap.data()?.["version"] ?? 0) + 1;
  }
  await ref.set(update, { merge: true });

  await writeLegaltechAuditEvent({
    eventType: "custodian_template_status_changed",
    actorUserId: params.actorUserId,
    actorRole: "template_admin",
    organizationId: params.organizationId,
    subjectType: "custodian_certification_template",
    subjectId: templateId,
    metadata: { status },
  });

  return { templateId, status };
}

// ---------------------------------------------------------------------------
// Draft generation
// ---------------------------------------------------------------------------

interface DraftBuildResult {
  exportManifestRef: Record<string, unknown>;
  checkpointRefs: Array<Record<string, unknown>>;
  verificationResults: Record<string, unknown>;
  integrityAppendix: Record<string, unknown>;
  systemProcessSummary: Record<string, unknown>;
  accountAuthSummary: Record<string, unknown>;
  declarationDraft: Record<string, unknown>;
  noticeChecklist: Array<Record<string, unknown>>;
  generatedAtIso: string;
}

/**
 * Loads verified source data and builds every deterministic draft field.
 * Shared by draft generation and resubmission (which refreshes facts).
 */
async function buildDraftFields(params: {
  caseId: string;
  manifestId: string;
  checkpointIds: string[];
  template: CustodianTemplateShape;
}): Promise<DraftBuildResult> {
  const { caseId } = params;
  const manifestSnap = await db()
    .collection("cases")
    .doc(caseId)
    .collection("evidenceManifests")
    .doc(params.manifestId)
    .get();
  if (!manifestSnap.exists) {
    throw new HttpsError(
      "failed-precondition",
      "Evidence manifest not found. Generate an evidence manifest first."
    );
  }
  const manifest = (manifestSnap.data() ?? {}) as Record<string, unknown>;
  if (String(manifest["caseId"] ?? "") !== caseId) {
    throw new HttpsError(
      "failed-precondition",
      "Evidence manifest does not belong to this matter."
    );
  }
  const entries = Array.isArray(manifest["entries"])
    ? (manifest["entries"] as Array<Record<string, unknown>>)
    : [];
  const canonicalizationVersion = String(
    manifest["canonicalizationVersion"] ?? "unknown"
  );

  const checkpointRefs: Array<Record<string, unknown>> = [];
  for (const rawId of params.checkpointIds.slice(0, MAX_CHECKPOINT_REFS)) {
    const checkpointId = clampString(rawId, 80);
    if (!checkpointId) continue;
    const cpSnap = await db()
      .collection("cases")
      .doc(caseId)
      .collection("integrityCheckpoints")
      .doc(checkpointId)
      .get();
    if (!cpSnap.exists) {
      throw new HttpsError(
        "failed-precondition",
        "A referenced integrity checkpoint was not found."
      );
    }
    const cp = (cpSnap.data() ?? {}) as Record<string, unknown>;
    checkpointRefs.push({
      checkpointId,
      checkpointPath: `cases/${caseId}/integrityCheckpoints/${checkpointId}`,
      firstSequenceNumber: Number(cp["firstSequenceNumber"] ?? 0),
      lastSequenceNumber: Number(cp["lastSequenceNumber"] ?? 0),
      merkleRoot: String(cp["merkleRoot"] ?? ""),
      eventCount: Number(cp["eventCount"] ?? 0),
      verificationStatus: String(cp["verificationStatus"] ?? "unknown"),
      signatureAlgorithm: String(cp["signatureAlgorithm"] ?? ""),
      signingKeyVersion: cp["signingKeyVersion"] ?? null,
    });
  }

  // Fresh verification results — recomputed on every draft/resubmit.
  const verification = await verifyCaseEvidenceIntegrityBundle(caseId);
  const generatedAtIso = new Date().toISOString();
  const caseLedger = verification["caseLedger"] as
    | Record<string, unknown>
    | undefined;
  const integrityChain = verification["integrityChain"] as
    | Record<string, unknown>
    | undefined;
  const caseLedgerValid =
    caseLedger && typeof caseLedger["valid"] === "boolean"
      ? (caseLedger["valid"] as boolean)
      : null;
  const integrityChainValid =
    integrityChain && typeof integrityChain["valid"] === "boolean"
      ? (integrityChain["valid"] as boolean)
      : null;

  const recordTypeCounts = summarizeRecordTypeCounts(entries);
  const integrityAppendix = buildIntegrityAppendix({
    caseId,
    manifestId: params.manifestId,
    entryCount: entries.length,
    recordTypeCounts,
    canonicalizationVersion,
    integrityChainValid,
    caseLedgerValid,
    checkpointRefs,
    generatedAtIso,
  });

  // Best-effort factual participant count from the case doc.
  let participantCount: number | null = null;
  try {
    const caseSnap = await db().collection("cases").doc(caseId).get();
    const c = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const memberIds = Array.isArray(c["memberIds"])
      ? (c["memberIds"] as unknown[])
      : Array.isArray(c["parents"])
        ? (c["parents"] as unknown[])
        : null;
    participantCount = memberIds ? memberIds.length : null;
  } catch {
    participantCount = null;
  }

  const merkleRootSummary = checkpointRefs.length
    ? `Checkpoint Merkle roots: ${checkpointRefs
        .map((c) => String(c["merkleRoot"]))
        .join("; ")}.`
    : "No signed checkpoints attached.";

  const facts: FactualDraftFields = {
    caseId,
    manifestId: params.manifestId,
    manifestEntryCount: String(entries.length),
    checkpointCount: String(checkpointRefs.length),
    generatedAtIso,
    canonicalizationVersion,
    integrityChainStatus:
      integrityChainValid == null
        ? "not evaluated"
        : integrityChainValid
          ? "valid"
          : "INVALID",
    caseLedgerStatus:
      caseLedgerValid == null
        ? "not evaluated"
        : caseLedgerValid
          ? "valid"
          : "INVALID",
    systemName: SYSTEM_NAME,
    recordTypeSummary: recordTypeSummaryText(recordTypeCounts),
    merkleRootSummary,
  };
  const fill = fillTemplatePlaceholders(params.template.declarationBody, facts);

  return {
    exportManifestRef: {
      manifestId: params.manifestId,
      manifestPath: `cases/${caseId}/evidenceManifests/${params.manifestId}`,
      entryCount: entries.length,
      canonicalizationVersion,
      manifestSchemaVersion: String(manifest["schemaVersion"] ?? ""),
    },
    checkpointRefs,
    verificationResults: {
      caseLedger: caseLedger ?? null,
      integrityChain: integrityChain ?? null,
      valid: verification["valid"] === true,
      verifiedAtIso: generatedAtIso,
    },
    integrityAppendix,
    systemProcessSummary: buildSystemProcessSummary(),
    accountAuthSummary: buildAccountAuthSummary({ participantCount }),
    declarationDraft: {
      body: fill.body,
      filledPlaceholders: fill.filledPlaceholders,
      unfilledPlaceholders: fill.unfilledPlaceholders,
      custodianFieldsBlank: true,
      templateId: params.template.templateId,
      templateVersion: params.template.version,
    },
    noticeChecklist: params.template.noticeChecklistItems.map((i) => ({
      itemId: i.itemId,
      label: i.label,
      required: i.required,
      completed: false,
    })),
    generatedAtIso,
  };
}

export async function generateDraftPackage(params: {
  caseId: string;
  actorUserId: string;
  organizationId: string;
  manifestId: unknown;
  checkpointIds?: unknown;
  templateId?: unknown;
  supersedesPackageId?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = params.caseId;
  const manifestId = clampString(params.manifestId, 80);
  if (!manifestId) {
    throw new HttpsError("invalid-argument", "manifestId is required.");
  }
  const checkpointIds = Array.isArray(params.checkpointIds)
    ? (params.checkpointIds as unknown[]).map((c) => clampString(c, 80))
    : [];
  const templateId =
    clampString(params.templateId, 80) || BUILTIN_CUSTODIAN_TEMPLATES[0].templateId;
  const supersedesPackageId = clampString(params.supersedesPackageId, 80) || null;

  const template = await resolveApprovedTemplate({
    organizationId: params.organizationId,
    templateId,
  });
  const draft = await buildDraftFields({
    caseId,
    manifestId,
    checkpointIds,
    template,
  });

  const status: CustodianPackageStatus = "draft_generated";
  const packageRef = packagesCol(caseId).doc();

  await db().runTransaction(async (tx) => {
    // Reads first (Firestore transaction contract).
    let supersededDoc: Record<string, unknown> | null = null;
    if (supersedesPackageId) {
      const oldSnap = await tx.get(packagesCol(caseId).doc(supersedesPackageId));
      if (!oldSnap.exists) {
        throw new HttpsError("not-found", "Package to supersede was not found.");
      }
      supersededDoc = (oldSnap.data() ?? {}) as Record<string, unknown>;
      if (String(supersededDoc["organizationId"] ?? "") !== params.organizationId) {
        throw new HttpsError(
          "permission-denied",
          "You cannot supersede this package."
        );
      }
      const oldStatus = String(
        supersededDoc["status"] ?? ""
      ) as CustodianPackageStatus;
      const evaln = evaluateTransition({
        current: oldStatus,
        action: "supersede",
        actorKind: "requesting_attorney",
      });
      if (!evaln.ok) {
        throw new HttpsError("failed-precondition", evaln.reason);
      }
    }

    tx.create(packageRef, {
      packageId: packageRef.id,
      caseId,
      familyId: caseId,
      organizationId: params.organizationId,
      requestedByUserId: params.actorUserId,
      templateId: template.templateId,
      templateVersion: template.version,
      templateTitle: template.title,
      status,
      revision: 1,
      signatureStatus: signatureStatusForPackageStatus(status),
      executionLabel: executionLabelForPackageStatus(status),
      exportManifestRef: draft.exportManifestRef,
      checkpointRefs: draft.checkpointRefs,
      verificationResults: draft.verificationResults,
      integrityAppendix: draft.integrityAppendix,
      systemProcessSummary: draft.systemProcessSummary,
      accountAuthSummary: draft.accountAuthSummary,
      declarationDraft: draft.declarationDraft,
      noticeChecklist: draft.noticeChecklist,
      signature: null,
      supersedesPackageId,
      supersededByPackageId: null,
      rejectionReason: null,
      revocationReason: null,
      aiUsage: {
        aiAssisted: false,
        populationMethod: "deterministic_verified_data",
        allowedFieldPolicy: "factual-draft-fields-only",
      },
      disclaimer: CUSTODIAN_PACKAGE_DISCLAIMER,
      schemaVersion: CUSTODIAN_PACKAGE_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    const eventRef = reviewEventsCol(caseId, packageRef.id).doc();
    tx.create(eventRef, {
      eventId: eventRef.id,
      packageId: packageRef.id,
      caseId,
      organizationId: params.organizationId,
      action: "draft_generated",
      fromStatus: null,
      toStatus: status,
      actorUserId: params.actorUserId,
      actorKind: "requesting_attorney",
      actorRole: "attorney",
      note: "",
      revision: 1,
      informational: false,
      schemaVersion: CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (supersedesPackageId && supersededDoc) {
      const oldRef = packagesCol(caseId).doc(supersedesPackageId);
      tx.update(oldRef, {
        status: "superseded",
        supersededByPackageId: packageRef.id,
        revision: Number(supersededDoc["revision"] ?? 0) + 1,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const oldEventRef = reviewEventsCol(caseId, supersedesPackageId).doc();
      tx.create(oldEventRef, {
        eventId: oldEventRef.id,
        packageId: supersedesPackageId,
        caseId,
        organizationId: params.organizationId,
        action: "supersede",
        fromStatus: supersededDoc["status"] ?? null,
        toStatus: "superseded",
        actorUserId: params.actorUserId,
        actorKind: "requesting_attorney",
        actorRole: "attorney",
        note: `Superseded by package ${packageRef.id}.`,
        revision: Number(supersededDoc["revision"] ?? 0) + 1,
        informational: false,
        schemaVersion: CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  });

  await writeLegaltechAuditEvent({
    eventType: "custodian_package_draft_generated",
    actorUserId: params.actorUserId,
    actorRole: "attorney",
    caseId,
    organizationId: params.organizationId,
    attorneyUserId: params.actorUserId,
    subjectType: "custodian_certification_package",
    subjectId: packageRef.id,
    metadata: {
      manifestId,
      templateId: template.templateId,
      checkpointCount: draft.checkpointRefs.length,
      supersedesPackageId,
    },
  });

  return {
    packageId: packageRef.id,
    caseId,
    status,
    revision: 1,
    signatureStatus: "unsigned",
    executionLabel: executionLabelForPackageStatus(status),
    templateId: template.templateId,
    unfilledPlaceholders: draft.declarationDraft["unfilledPlaceholders"],
    disclaimer: CUSTODIAN_PACKAGE_DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export interface TransitionActor {
  uid: string;
  kind: CustodianActorKind;
  role: string;
}

/**
 * Generic transactional transition: validates the state machine, actor
 * kind, optimistic revision, and (for attorney actions) requester
 * identity; then writes the status change and an append-only review event
 * atomically.
 */
export async function transitionPackage(params: {
  caseId: string;
  packageId: string;
  action: CustodianTransitionAction;
  actor: TransitionActor;
  note?: unknown;
  expectedRevision?: unknown;
  extraUpdate?: Record<string, unknown>;
  auditEventType: string;
}): Promise<Record<string, unknown>> {
  const caseId = params.caseId;
  const packageId = clampString(params.packageId, 80);
  if (!packageId) {
    throw new HttpsError("invalid-argument", "packageId is required.");
  }
  const note = sanitizeNote(params.note);
  const expectedRevision =
    params.expectedRevision === undefined || params.expectedRevision === null
      ? null
      : Number(params.expectedRevision);

  let organizationId = "";
  let fromStatus: CustodianPackageStatus | "" = "";
  let newRevision = 0;
  let toStatus: CustodianPackageStatus | "" = "";

  await db().runTransaction(async (tx) => {
    const ref = packagesCol(caseId).doc(packageId);
    const snap = await tx.get(ref);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Certification package not found.");
    }
    const pkg = (snap.data() ?? {}) as Record<string, unknown>;
    organizationId = String(pkg["organizationId"] ?? "");
    fromStatus = String(pkg["status"] ?? "") as CustodianPackageStatus;
    const revision = Number(pkg["revision"] ?? 0);

    if (expectedRevision != null && expectedRevision !== revision) {
      throw new HttpsError(
        "failed-precondition",
        "The package changed since you loaded it. Reload and try again."
      );
    }
    if (
      params.actor.kind === "requesting_attorney" &&
      String(pkg["requestedByUserId"] ?? "") !== params.actor.uid
    ) {
      throw new HttpsError(
        "permission-denied",
        "Only the requesting attorney may perform this action."
      );
    }

    const evaln = evaluateTransition({
      current: fromStatus,
      action: params.action,
      actorKind: params.actor.kind,
    });
    if (!evaln.ok) {
      throw new HttpsError("failed-precondition", evaln.reason);
    }
    if (evaln.rule.noteRequired && !note) {
      throw new HttpsError(
        "invalid-argument",
        "A note explaining this action is required."
      );
    }

    toStatus = evaln.next;
    newRevision = revision + 1;

    tx.update(ref, {
      status: toStatus,
      revision: newRevision,
      signatureStatus: signatureStatusForPackageStatus(toStatus),
      executionLabel: executionLabelForPackageStatus(toStatus),
      updatedAt: FieldValue.serverTimestamp(),
      ...(params.action === "reject" ? { rejectionReason: note } : {}),
      ...(params.action === "revoke" ? { revocationReason: note } : {}),
      ...(params.extraUpdate ?? {}),
    });

    const eventRef = reviewEventsCol(caseId, packageId).doc();
    tx.create(eventRef, {
      eventId: eventRef.id,
      packageId,
      caseId,
      organizationId,
      action: params.action,
      fromStatus,
      toStatus,
      actorUserId: params.actor.uid,
      actorKind: params.actor.kind,
      actorRole: params.actor.role,
      note,
      revision: newRevision,
      informational: false,
      schemaVersion: CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  await writeLegaltechAuditEvent({
    eventType: params.auditEventType,
    actorUserId: params.actor.uid,
    actorRole: params.actor.role,
    caseId,
    organizationId,
    subjectType: "custodian_certification_package",
    subjectId: packageId,
    metadata: { action: params.action, fromStatus, toStatus, revision: newRevision },
  });

  return {
    packageId,
    caseId,
    fromStatus,
    status: toStatus,
    revision: newRevision,
    signatureStatus: signatureStatusForPackageStatus(
      toStatus as CustodianPackageStatus
    ),
    executionLabel: executionLabelForPackageStatus(
      toStatus as CustodianPackageStatus
    ),
  };
}

/**
 * Resubmission after corrections: refreshes verification results and
 * regenerates the declaration draft from the same approved template with
 * fresh facts, then transitions corrections_requested →
 * awaiting_custodian_review. The attorney cannot free-text edit the
 * declaration.
 */
export async function resubmitPackage(params: {
  caseId: string;
  packageId: string;
  actor: TransitionActor;
  organizationId: string;
  note?: unknown;
  expectedRevision?: unknown;
}): Promise<Record<string, unknown>> {
  const packageId = clampString(params.packageId, 80);
  if (!packageId) {
    throw new HttpsError("invalid-argument", "packageId is required.");
  }
  const snap = await packagesCol(params.caseId).doc(packageId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Certification package not found.");
  }
  const pkg = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(pkg["organizationId"] ?? "") !== params.organizationId) {
    throw new HttpsError("permission-denied", "You cannot modify this package.");
  }
  const manifestRef = (pkg["exportManifestRef"] ?? {}) as Record<string, unknown>;
  const manifestId = String(manifestRef["manifestId"] ?? "");
  const checkpointIds = Array.isArray(pkg["checkpointRefs"])
    ? (pkg["checkpointRefs"] as Array<Record<string, unknown>>).map((c) =>
        String(c["checkpointId"] ?? "")
      )
    : [];
  const template = await resolveApprovedTemplate({
    organizationId: params.organizationId,
    templateId: String(pkg["templateId"] ?? ""),
  });
  const draft = await buildDraftFields({
    caseId: params.caseId,
    manifestId,
    checkpointIds,
    template,
  });

  return transitionPackage({
    caseId: params.caseId,
    packageId,
    action: "resubmit",
    actor: params.actor,
    note: params.note,
    expectedRevision: params.expectedRevision,
    extraUpdate: {
      verificationResults: draft.verificationResults,
      integrityAppendix: draft.integrityAppendix,
      declarationDraft: draft.declarationDraft,
      checkpointRefs: draft.checkpointRefs,
      exportManifestRef: draft.exportManifestRef,
    },
    auditEventType: "custodian_package_resubmitted",
  });
}

/**
 * Records an informational (non-transition) review event, e.g. a signature
 * request attempt when no provider is configured. Never changes status or
 * revision.
 */
export async function appendInformationalReviewEvent(params: {
  caseId: string;
  packageId: string;
  organizationId: string;
  action: string;
  actor: TransitionActor;
  note: string;
  currentStatus: string;
  currentRevision: number;
}): Promise<string> {
  const eventRef = reviewEventsCol(params.caseId, params.packageId).doc();
  await eventRef.create({
    eventId: eventRef.id,
    packageId: params.packageId,
    caseId: params.caseId,
    organizationId: params.organizationId,
    action: clampString(params.action, 60),
    fromStatus: params.currentStatus,
    toStatus: params.currentStatus,
    actorUserId: params.actor.uid,
    actorKind: params.actor.kind,
    actorRole: params.actor.role,
    note: sanitizeNote(params.note),
    revision: params.currentRevision,
    informational: true,
    schemaVersion: CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  });
  return eventRef.id;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function loadPackage(params: {
  caseId: string;
  packageId: string;
}): Promise<{ id: string; data: Record<string, unknown> }> {
  const packageId = clampString(params.packageId, 80);
  if (!packageId) {
    throw new HttpsError("invalid-argument", "packageId is required.");
  }
  const snap = await packagesCol(params.caseId).doc(packageId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Certification package not found.");
  }
  return { id: snap.id, data: (snap.data() ?? {}) as Record<string, unknown> };
}

export async function listPackagesForCase(params: {
  caseId: string;
  organizationId?: string | null;
  limit?: unknown;
}): Promise<Record<string, unknown>> {
  const limit = clampLimit(params.limit);
  let docs;
  if (params.organizationId) {
    // Custodian view: single-field equality (automatic index), in-memory sort.
    const snap = await packagesCol(params.caseId)
      .where("organizationId", "==", params.organizationId)
      .limit(limit)
      .get();
    docs = [...snap.docs].sort((a, b) => {
      const am = a.createTime?.toMillis?.() ?? 0;
      const bm = b.createTime?.toMillis?.() ?? 0;
      return bm - am;
    });
  } else {
    const snap = await packagesCol(params.caseId)
      .orderBy("createdAt", "desc")
      .limit(limit)
      .get();
    docs = snap.docs;
  }
  const packages = docs.map((d) =>
    toPlain(d.id, d.data() as Record<string, unknown>)
  );
  return {
    caseId: params.caseId,
    packages,
    count: packages.length,
    capped: packages.length === limit,
  };
}

export async function getPackageWithEvents(params: {
  caseId: string;
  packageId: string;
}): Promise<Record<string, unknown>> {
  const pkg = await loadPackage(params);
  const eventsSnap = await reviewEventsCol(params.caseId, pkg.id)
    .orderBy("createdAt", "asc")
    .limit(200)
    .get();
  return {
    package: toPlain(pkg.id, pkg.data),
    reviewEvents: eventsSnap.docs.map((d) =>
      toPlain(d.id, d.data() as Record<string, unknown>)
    ),
  };
}
