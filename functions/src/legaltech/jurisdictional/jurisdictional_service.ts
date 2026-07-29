/**
 * Phase 8 Firestore services — legal-content library, applicability records,
 * and recorded parenting activity reports. Stores references + derived
 * manifests only; never copies message/expense/calendar/document/custody payloads.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";

import {
  addBusinessDays,
  computeDeadline,
  computeParentingDataCompleteness,
  evidenceLevelRequiresConfirmation,
  resolveApplicability,
} from "./jurisdictional_engine";
import {
  APPLICABILITY_SCHEMA_VERSION,
  ApplicabilityResult,
  DeadlineComputationInput,
  DEADLINE_CALCULATION_VERSION,
  LEGAL_CONTENT_SCHEMA_VERSION,
  LegalAuthorityType,
  LegalContentReviewStatus,
  LegalContentRule,
  LegalRecordRef,
  PARENTING_ACTIVITY_REPORT_SCHEMA_VERSION,
  ParentingActivityEntry,
  ParentingActivityReportSummary,
  assertNonEmpty,
  clampInt,
  clampString,
  normalizeAuthorityType,
  normalizeEvidenceLevel,
  normalizeReviewStatus,
  sanitizeRecordRef,
  sanitizeStringList,
  toDateOnlyIso,
} from "./jurisdictional_models";

function db() {
  return getFirestore();
}

function legalContentCol() {
  return db().collection("legalContent");
}

function caseRef(caseId: string) {
  return db().collection("cases").doc(caseId);
}

function mapLegalContentDoc(
  id: string,
  data: Record<string, unknown>
): LegalContentRule {
  return {
    legalRuleId: id,
    jurisdiction: clampString(data["jurisdiction"], 120),
    authorityType: normalizeAuthorityType(data["authorityType"]),
    citation: clampString(data["citation"], 400),
    officialSource: clampString(data["officialSource"], 500),
    title: clampString(data["title"], 300),
    conditions: sanitizeStringList(data["conditions"], 40, 80),
    exceptions: sanitizeStringList(data["exceptions"], 40, 80),
    topicKeys: sanitizeStringList(data["topicKeys"], 40, 80),
    effectiveFrom: toDateOnlyIso(String(data["effectiveFrom"] ?? "")) ?? null,
    effectiveTo: toDateOnlyIso(String(data["effectiveTo"] ?? "")) ?? null,
    reviewStatus: normalizeReviewStatus(data["reviewStatus"]),
    reviewerUid: clampString(data["reviewerUid"], 128) || null,
    lastCheckedAt: toDateOnlyIso(String(data["lastCheckedAt"] ?? "")) ?? null,
    supersedesIds: sanitizeStringList(data["supersedesIds"], 20, 200),
    supersededByIds: sanitizeStringList(data["supersededByIds"], 20, 200),
    contentVersion: clampInt(data["contentVersion"], 1, 10_000, 1),
    schemaVersion: String(
      data["schemaVersion"] ?? LEGAL_CONTENT_SCHEMA_VERSION
    ),
    sourceRef: sanitizeRecordRef(data["sourceRef"]),
  };
}

export async function listLegalContentCandidates(params: {
  jurisdiction: string;
  authorityTypes?: LegalAuthorityType[];
  reviewStatuses?: LegalContentReviewStatus[];
  limit?: number;
}): Promise<LegalContentRule[]> {
  const jurisdiction = assertNonEmpty(params.jurisdiction, "jurisdiction");
  const limit = clampInt(params.limit ?? 100, 1, 200, 100);
  const snap = await legalContentCol()
    .where("jurisdiction", "==", jurisdiction)
    .limit(limit)
    .get();

  const allowedTypes = params.authorityTypes
    ? new Set(params.authorityTypes)
    : null;
  const allowedStatuses = params.reviewStatuses
    ? new Set(params.reviewStatuses)
    : new Set<LegalContentReviewStatus>(["approved"]);

  const out: LegalContentRule[] = [];
  for (const doc of snap.docs) {
    const rule = mapLegalContentDoc(
      doc.id,
      doc.data() as Record<string, unknown>
    );
    if (allowedTypes && !allowedTypes.has(rule.authorityType)) continue;
    if (!allowedStatuses.has(rule.reviewStatus)) continue;
    out.push(rule);
  }
  return out;
}

/**
 * Case-specific order / settlement / mediator / coordinator / attorney matter
 * rules — stored as lightweight docs under the case, referencing originals.
 */
export async function listCaseSpecificRules(
  caseId: string
): Promise<LegalContentRule[]> {
  const id = assertNonEmpty(caseId, "caseId");
  const ref = caseRef(id);
  const [custodySnap, matterSnap] = await Promise.all([
    ref.collection("custodyRules").limit(100).get(),
    ref.collection("matterRules").limit(100).get(),
  ]);

  const out: LegalContentRule[] = [];
  for (const doc of custodySnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    out.push(
      mapLegalContentDoc(doc.id, {
        ...data,
        authorityType: data["authorityType"] ?? "custody_order_rule",
        reviewStatus: data["reviewStatus"] ?? "approved",
        sourceRef:
          data["sourceRef"] ??
          ({
            recordType: "custodyRule",
            recordId: doc.id,
            recordPath: `cases/${id}/custodyRules/${doc.id}`,
          } satisfies LegalRecordRef),
      })
    );
  }
  for (const doc of matterSnap.docs) {
    const data = doc.data() as Record<string, unknown>;
    out.push(
      mapLegalContentDoc(doc.id, {
        ...data,
        authorityType: data["authorityType"] ?? "attorney_matter_rule",
        reviewStatus: data["reviewStatus"] ?? "approved",
        sourceRef:
          data["sourceRef"] ??
          ({
            recordType: "matterRule",
            recordId: doc.id,
            recordPath: `cases/${id}/matterRules/${doc.id}`,
          } satisfies LegalRecordRef),
      })
    );
  }
  return out;
}

export async function evaluateAndStoreApplicability(params: {
  caseId: string;
  attorneyUid: string;
  jurisdiction: string;
  asOfDate: string;
  attorneyConfirmedRuleIds?: string[];
}): Promise<{
  applicability: ApplicabilityResult;
  recordId: string;
}> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const jurisdiction = assertNonEmpty(params.jurisdiction, "jurisdiction");
  const asOfDate =
    toDateOnlyIso(params.asOfDate) ??
    assertNonEmpty(params.asOfDate, "asOfDate");

  const [libraryCandidates, caseSpecificRules] = await Promise.all([
    listLegalContentCandidates({ jurisdiction }),
    listCaseSpecificRules(caseId),
  ]);

  const applicability = resolveApplicability({
    jurisdiction,
    asOfDate,
    libraryCandidates,
    caseSpecificRules,
    attorneyConfirmedRuleIds: params.attorneyConfirmedRuleIds,
  });

  const col = caseRef(caseId).collection("jurisdictionalApplicability");
  const docRef = col.doc();
  await docRef.set({
    recordId: docRef.id,
    caseId,
    attorneyUid: params.attorneyUid,
    jurisdiction,
    asOfDate,
    schemaVersion: APPLICABILITY_SCHEMA_VERSION,
    calculationVersion: applicability.calculationVersion,
    candidateRuleIds: applicability.candidateRuleIds,
    caseSpecificRuleIds: applicability.caseSpecificRuleIds,
    applicableRuleIds: applicability.applicableRuleIds,
    pendingConfirmationRuleIds: applicability.pendingConfirmationRuleIds,
    attorneyConfirmedRuleIds: applicability.attorneyConfirmedRuleIds,
    conflicts: applicability.conflicts,
    controllingLawSelectedByLlm: false,
    notes: applicability.notes,
    createdAt: FieldValue.serverTimestamp(),
  });

  return { applicability, recordId: docRef.id };
}

export async function confirmApplicabilityRules(params: {
  caseId: string;
  attorneyUid: string;
  jurisdiction: string;
  asOfDate: string;
  confirmedRuleIds: string[];
}): Promise<{
  applicability: ApplicabilityResult;
  recordId: string;
}> {
  const ids = sanitizeStringList(params.confirmedRuleIds, 50, 200);
  if (ids.length === 0) {
    throw new Error("confirmedRuleIds is required.");
  }
  return evaluateAndStoreApplicability({
    caseId: params.caseId,
    attorneyUid: params.attorneyUid,
    jurisdiction: params.jurisdiction,
    asOfDate: params.asOfDate,
    attorneyConfirmedRuleIds: ids,
  });
}

export function computeDeterministicDeadline(
  input: DeadlineComputationInput,
  appliedRuleIds: string[] = []
) {
  return computeDeadline(input, appliedRuleIds);
}

export { addBusinessDays };

/**
 * Legal-content admin write — server-only. Requires approved reviewer fields
 * when promoting to approved status.
 */
export async function upsertLegalContentRule(params: {
  actorUid: string;
  legalRuleId?: string;
  jurisdiction: string;
  authorityType: unknown;
  citation: string;
  officialSource: string;
  title: string;
  conditions?: unknown;
  exceptions?: unknown;
  topicKeys?: unknown;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  reviewStatus: unknown;
  supersedesIds?: unknown;
  sourceRef?: unknown;
}): Promise<LegalContentRule> {
  const jurisdiction = assertNonEmpty(params.jurisdiction, "jurisdiction");
  const citation = assertNonEmpty(params.citation, "citation");
  const officialSource = assertNonEmpty(params.officialSource, "officialSource");
  const title = assertNonEmpty(params.title, "title");
  const reviewStatus = normalizeReviewStatus(params.reviewStatus);
  const authorityType = normalizeAuthorityType(params.authorityType);

  if (reviewStatus === "approved" && !params.actorUid) {
    throw new Error("Approved legal content requires a reviewer.");
  }

  const ref = params.legalRuleId
    ? legalContentCol().doc(params.legalRuleId)
    : legalContentCol().doc();

  const existing = await ref.get();
  const prev = existing.exists
    ? (existing.data() as Record<string, unknown>)
    : {};
  const nextVersion = clampInt(prev["contentVersion"], 1, 10_000, 1) +
    (existing.exists ? 1 : 0);
  const contentVersion = existing.exists ? nextVersion : 1;

  const payload: Record<string, unknown> = {
    legalRuleId: ref.id,
    jurisdiction,
    authorityType,
    citation: clampString(citation, 400),
    officialSource: clampString(officialSource, 500),
    title: clampString(title, 300),
    conditions: sanitizeStringList(params.conditions, 40, 80),
    exceptions: sanitizeStringList(params.exceptions, 40, 80),
    topicKeys: sanitizeStringList(params.topicKeys, 40, 80),
    effectiveFrom: toDateOnlyIso(String(params.effectiveFrom ?? "")) ?? null,
    effectiveTo: toDateOnlyIso(String(params.effectiveTo ?? "")) ?? null,
    reviewStatus,
    reviewerUid: reviewStatus === "approved" ? params.actorUid : null,
    lastCheckedAt: toDateOnlyIso(new Date().toISOString()),
    supersedesIds: sanitizeStringList(params.supersedesIds, 20, 200),
    supersededByIds: sanitizeStringList(prev["supersededByIds"], 20, 200),
    contentVersion,
    schemaVersion: LEGAL_CONTENT_SCHEMA_VERSION,
    sourceRef: sanitizeRecordRef(params.sourceRef),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: params.actorUid,
  };
  if (!existing.exists) {
    payload["createdAt"] = FieldValue.serverTimestamp();
    payload["createdBy"] = params.actorUid;
  }

  await ref.set(payload, { merge: true });

  // Immutable version snapshot (metadata only — no source duplication).
  await ref.collection("versions").doc(`v${contentVersion}`).set({
    ...payload,
    versionId: `v${contentVersion}`,
    snapshottedAt: FieldValue.serverTimestamp(),
  });

  return mapLegalContentDoc(ref.id, payload);
}

function inferEvidenceLevel(
  data: Record<string, unknown>
): ReturnType<typeof normalizeEvidenceLevel> {
  if (data["evidenceLevel"] != null) {
    return normalizeEvidenceLevel(data["evidenceLevel"]);
  }
  if (data["attorneyConfirmed"] === true) return "attorney_confirmed";
  if (data["userConfirmed"] === true || data["confirmed"] === true) {
    return "user_confirmed";
  }
  if (data["disputed"] === true || data["status"] === "disputed") {
    return "disputed";
  }
  if (data["aiSuggested"] === true || data["source"] === "ai") {
    return "AI_suggested";
  }
  if (data["systemGenerated"] === true || data["systemVerified"] === true) {
    return "system_verified";
  }
  const party = String(data["parentId"] ?? data["attributedPartyId"] ?? "").trim();
  return party ? "user_confirmed" : "unattributed";
}

/**
 * Build parenting activity entries from ParentLedger-recorded timeline +
 * exchange-adjacent timeline rows only. References ids/paths — no payload copy.
 */
export async function loadRecordedParentingActivities(params: {
  caseId: string;
  periodStart: string;
  periodEnd: string;
  limit?: number;
}): Promise<ParentingActivityEntry[]> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const start = toDateOnlyIso(params.periodStart) ?? params.periodStart;
  const end = toDateOnlyIso(params.periodEnd) ?? params.periodEnd;
  const limit = clampInt(params.limit ?? 300, 1, 500, 300);

  const snap = await caseRef(caseId)
    .collection("timeline")
    .orderBy("timestamp", "desc")
    .limit(limit)
    .get();

  const parentingTypes = new Set([
    "exchange",
    "missed_exchange",
    "overnight",
    "custody",
    "parenting_time",
    "handoff",
    "visitation",
  ]);

  const out: ParentingActivityEntry[] = [];
  for (const doc of snap.docs) {
    const data = doc.data() as Record<string, unknown>;
    const type = String(data["type"] ?? data["activityType"] ?? "")
      .trim()
      .toLowerCase();
    if (type && !parentingTypes.has(type) && !type.includes("exchange")) {
      // Still allow explicitly tagged parenting rows.
      if (data["parentingActivity"] !== true) continue;
    }
    const ts = data["timestamp"] ?? data["occurredAt"] ?? data["createdAt"];
    let occurredAt: string | null = null;
    if (ts && typeof (ts as { toDate?: () => Date }).toDate === "function") {
      occurredAt = (ts as { toDate: () => Date }).toDate().toISOString();
    } else if (typeof ts === "string") {
      occurredAt = ts;
    }
    const day = occurredAt ? toDateOnlyIso(occurredAt) : null;
    if (day && (day < start || day > end)) continue;

    const evidenceLevel = inferEvidenceLevel(data);
    const confirmed =
      data["confirmed"] === true ||
      data["userConfirmed"] === true ||
      data["attorneyConfirmed"] === true ||
      evidenceLevel === "user_confirmed" ||
      evidenceLevel === "attorney_confirmed" ||
      evidenceLevel === "system_verified";

    out.push({
      activityId: doc.id,
      activityType: type || "parenting_activity",
      occurredAt,
      evidenceLevel,
      confirmationRequired: evidenceLevelRequiresConfirmation(
        evidenceLevel,
        confirmed
      ),
      confirmed,
      sourceRef: {
        recordType: "timeline",
        recordId: doc.id,
        recordPath: `cases/${caseId}/timeline/${doc.id}`,
      },
      attributedPartyId:
        clampString(
          data["parentId"] ?? data["attributedPartyId"] ?? data["userId"],
          128
        ) || null,
    });
  }
  return out;
}

export async function buildAndStoreParentingActivityReport(params: {
  caseId: string;
  attorneyUid: string;
  periodStart: string;
  periodEnd: string;
}): Promise<{
  summary: ParentingActivityReportSummary;
  activities: ParentingActivityEntry[];
  reportId: string;
}> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const periodStart =
    toDateOnlyIso(params.periodStart) ??
    assertNonEmpty(params.periodStart, "periodStart");
  const periodEnd =
    toDateOnlyIso(params.periodEnd) ??
    assertNonEmpty(params.periodEnd, "periodEnd");

  const activities = await loadRecordedParentingActivities({
    caseId,
    periodStart,
    periodEnd,
  });

  const summary = computeParentingDataCompleteness({
    analysisPeriodStart: periodStart,
    analysisPeriodEnd: periodEnd,
    activities,
    includedSources: ["cases/{caseId}/timeline (parenting-related)"],
  });

  const docRef = caseRef(caseId).collection("parentingActivityReports").doc();
  await docRef.set({
    reportId: docRef.id,
    caseId,
    attorneyUid: params.attorneyUid,
    schemaVersion: PARENTING_ACTIVITY_REPORT_SCHEMA_VERSION,
    calculationVersion: summary.calculationVersion,
    deadlineCalculationVersion: DEADLINE_CALCULATION_VERSION,
    summary,
    // Store refs only — not full activity payloads.
    activityRefs: activities.map((a) => ({
      activityId: a.activityId,
      evidenceLevel: a.evidenceLevel,
      confirmationRequired: a.confirmationRequired,
      sourceRef: a.sourceRef,
    })),
    primaryCaregiverDetermined: false,
    statusQuoDetermined: false,
    createdAt: FieldValue.serverTimestamp(),
  });

  return { summary, activities, reportId: docRef.id };
}

/**
 * Mark an AI_suggested timeline activity as user/attorney confirmed.
 * Updates confirmation flags on the source timeline ref only — does not
 * invent activity content.
 */
export async function confirmParentingActivityEvidence(params: {
  caseId: string;
  activityId: string;
  attorneyUid: string;
  confirmationLevel: "user_confirmed" | "attorney_confirmed";
}): Promise<{ activityId: string; evidenceLevel: string }> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const activityId = assertNonEmpty(params.activityId, "activityId");
  const ref = caseRef(caseId).collection("timeline").doc(activityId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new Error("Activity not found in ParentLedger timeline.");
  }
  const level = params.confirmationLevel;
  await ref.set(
    {
      evidenceLevel: level,
      confirmed: true,
      userConfirmed: level === "user_confirmed",
      attorneyConfirmed: level === "attorney_confirmed",
      confirmedByAttorneyUid:
        level === "attorney_confirmed" ? params.attorneyUid : null,
      confirmedAt: FieldValue.serverTimestamp(),
      aiSuggested: false,
    },
    { merge: true }
  );
  return { activityId, evidenceLevel: level };
}
