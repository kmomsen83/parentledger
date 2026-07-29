/**
 * Attorney Analytics service (Phase 4).
 * Every capability aggregates references + counts from EXISTING case records
 * (messages, expenses, timeline, documents, integrity events, exhibit sets,
 * decision logs). Nothing here duplicates source evidence — only counts,
 * ids, and small derived summaries are computed and, for the analytics
 * report, persisted as a manifest under the requesting attorney's own path.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";

import { writeLegaltechAuditEvent } from "../audit_event";
import { countDecisionLogsForCase } from "../decision_logs/decision_log_service";
import {
  AI_CHRONOLOGY_SCHEMA_VERSION,
  AI_EXHIBIT_ORG_SCHEMA_VERSION,
  ANALYTICS_REPORT_SCHEMA_VERSION,
  assertNonEmpty,
  CASE_ANALYTICS_SCHEMA_VERSION,
  CASE_READINESS_SCHEMA_VERSION,
  clampInt,
  clampString,
  COLLABORATION_ANALYTICS_SCHEMA_VERSION,
  computeReadinessScore,
  EVIDENCE_CONFLICT_SCHEMA_VERSION,
  EVIDENCE_GRAPH_SCHEMA_VERSION,
  EvidenceConflictFinding,
  expenseRequiresReceipt,
  hasReceiptOnFile,
  isExpensePaidLike,
  MISSING_EVIDENCE_SCHEMA_VERSION,
  MissingEvidenceFinding,
  monthKeyFromIso,
  readinessLevel,
  ReadinessComponent,
  summarizeMissingEvidence,
  TIMELINE_ANALYTICS_SCHEMA_VERSION,
  toIsoOrNull,
} from "./analytics_models";

const PRIMARY_THREAD_ID = "primary";

const LIMITS = {
  messages: 500,
  flaggedMessages: 150,
  expenses: 300,
  timeline: 300,
  documents: 300,
  integrityEvents: 500,
  custodySchedule: 100,
  exhibitSets: 50,
  exhibitItemsPerSet: 200,
} as const;

function db() {
  return getFirestore();
}

function caseRef(caseId: string) {
  return db().collection("cases").doc(caseId);
}

function exhibitSetsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyExhibitSets");
}

function analyticsReportsCol(uid: string) {
  return db().collection("users").doc(uid).collection("attorneyAnalyticsReports");
}

interface RecordDoc {
  id: string;
  data: Record<string, unknown>;
}

interface CaseRawCounts {
  messageCount: number;
  messageCountCapped: boolean;
  flaggedMessageCount: number;
  expenseDocs: RecordDoc[];
  expenseCount: number;
  unpaidExpenseCount: number;
  timelineDocs: RecordDoc[];
  timelineCount: number;
  missedExchangeCount: number;
  documentCount: number;
  integrityEventCount: number;
  custodyScheduleCount: number;
}

async function loadCaseRawCounts(caseId: string): Promise<CaseRawCounts> {
  const ref = caseRef(caseId);
  const messagesCol = ref
    .collection("conversations")
    .doc(PRIMARY_THREAD_ID)
    .collection("messages");

  const [msgSnap, flaggedSnap, expenseSnap, timelineSnap, documentSnap, integritySnap, custodySnap] =
    await Promise.all([
      messagesCol.orderBy("createdAt", "asc").limit(LIMITS.messages).get(),
      messagesCol
        .where("legalFlag", "in", ["hostile", "non-compliant"])
        .limit(LIMITS.flaggedMessages)
        .get(),
      ref.collection("expenses").limit(LIMITS.expenses).get(),
      ref.collection("timeline").orderBy("timestamp", "desc").limit(LIMITS.timeline).get(),
      ref.collection("documents").limit(LIMITS.documents).get(),
      ref.collection("integrityEvents").limit(LIMITS.integrityEvents).get(),
      ref.collection("custody_schedule").limit(LIMITS.custodySchedule).get(),
    ]);

  const expenseDocs: RecordDoc[] = expenseSnap.docs.map((d) => ({
    id: d.id,
    data: d.data() as Record<string, unknown>,
  }));
  const unpaidExpenseCount = expenseDocs.filter(
    ({ data }) => !isExpensePaidLike(data["status"], data["paid"])
  ).length;

  const timelineDocs: RecordDoc[] = timelineSnap.docs.map((d) => ({
    id: d.id,
    data: d.data() as Record<string, unknown>,
  }));
  const missedExchangeCount = timelineDocs.filter(
    ({ data }) => String(data["type"] ?? "") === "exchange_missed"
  ).length;

  return {
    messageCount: msgSnap.size,
    messageCountCapped: msgSnap.size === LIMITS.messages,
    flaggedMessageCount: flaggedSnap.size,
    expenseDocs,
    expenseCount: expenseSnap.size,
    unpaidExpenseCount,
    timelineDocs,
    timelineCount: timelineSnap.size,
    missedExchangeCount,
    documentCount: documentSnap.size,
    integrityEventCount: integritySnap.size,
    custodyScheduleCount: custodySnap.size,
  };
}

interface ExhibitSetSummary {
  id: string;
  title: string;
  status: string;
  itemCount: number;
  contradictionPairs: Array<{ aItemId: string; bItemId: string; note?: string }>;
}

async function loadExhibitSetSummaries(
  uid: string,
  caseId: string
): Promise<ExhibitSetSummary[]> {
  const snap = await exhibitSetsCol(uid)
    .where("caseId", "==", caseId)
    .limit(LIMITS.exhibitSets)
    .get();
  return snap.docs.map((d) => {
    const m = d.data();
    const pairsRaw = Array.isArray(m["contradictionPairs"]) ? m["contradictionPairs"] : [];
    const contradictionPairs = pairsRaw
      .filter((p): p is Record<string, unknown> => p != null && typeof p === "object")
      .map((p) => ({
        aItemId: String(p["aItemId"] ?? ""),
        bItemId: String(p["bItemId"] ?? ""),
        note: p["note"] != null ? String(p["note"]) : undefined,
      }))
      .filter((p) => p.aItemId && p.bItemId);
    return {
      id: d.id,
      title: String(m["title"] ?? ""),
      status: String(m["status"] ?? "draft"),
      itemCount: Number(m["itemCount"] ?? 0),
      contradictionPairs,
    };
  });
}

function buildMissingEvidenceFindings(
  raw: CaseRawCounts,
  exhibitSetCount: number
): MissingEvidenceFinding[] {
  const receiptGapCount = raw.expenseDocs.filter(
    ({ data }) => expenseRequiresReceipt(data["status"]) && !hasReceiptOnFile(data)
  ).length;

  return [
    {
      checkId: "expense_receipts",
      label: "Expense receipts on file",
      present: receiptGapCount === 0,
      severity: "important",
      detail:
        receiptGapCount === 0
          ? "All reviewed expenses have a receipt on file."
          : `${receiptGapCount} expense(s) missing a receipt for their current status.`,
    },
    {
      checkId: "custody_schedule_on_file",
      label: "Custody schedule on file",
      present: raw.custodyScheduleCount > 0,
      severity: "advisory",
      detail:
        raw.custodyScheduleCount > 0
          ? "Custody schedule records found for this matter."
          : "No custody schedule records found for this matter.",
    },
    {
      checkId: "communication_log_captured",
      label: "Communication log captured",
      present: raw.messageCount > 0,
      severity: "info",
      detail:
        raw.messageCount > 0
          ? `${raw.messageCount} message(s) captured.`
          : "No messages captured for this matter yet.",
    },
    {
      checkId: "financial_ledger_activity",
      label: "Financial ledger activity",
      present: raw.expenseCount > 0,
      severity: "advisory",
      detail:
        raw.expenseCount > 0
          ? `${raw.expenseCount} expense record(s) on file.`
          : "No expense records on file for this matter.",
    },
    {
      checkId: "evidence_integrity_snapshot",
      label: "Evidence integrity snapshot sealed",
      present: raw.integrityEventCount > 0,
      severity: "important",
      detail:
        raw.integrityEventCount > 0
          ? "An evidence integrity snapshot has been sealed for this matter."
          : "No evidence integrity snapshot has been created yet.",
    },
    {
      checkId: "exhibit_set_started",
      label: "Exhibit set started",
      present: exhibitSetCount > 0,
      severity: "info",
      detail:
        exhibitSetCount > 0
          ? "At least one exhibit set has been started."
          : "No exhibit sets have been started yet.",
    },
  ];
}

// ---------------------------------------------------------------------------
// 1. Case analytics (KPI summary)
// ---------------------------------------------------------------------------

export async function computeAttorneyCaseAnalytics(params: {
  caseId: string;
  attorneyUid: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const [raw, exhibitSets, decisionLogCount] = await Promise.all([
    loadCaseRawCounts(caseId),
    loadExhibitSetSummaries(params.attorneyUid, caseId),
    countDecisionLogsForCase(params.attorneyUid, caseId),
  ]);
  const exhibitItemCount = exhibitSets.reduce((sum, s) => sum + s.itemCount, 0);

  return {
    schemaVersion: CASE_ANALYTICS_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    messages: {
      total: raw.messageCount,
      flagged: raw.flaggedMessageCount,
      capped: raw.messageCountCapped,
    },
    expenses: { total: raw.expenseCount, unpaid: raw.unpaidExpenseCount },
    timeline: { total: raw.timelineCount, missedExchanges: raw.missedExchangeCount },
    documents: { total: raw.documentCount },
    integrityEvents: { total: raw.integrityEventCount },
    exhibits: { setCount: exhibitSets.length, itemCount: exhibitItemCount },
    decisionLogs: { total: decisionLogCount },
  };
}

// ---------------------------------------------------------------------------
// 2. Case readiness score (0-100 with component breakdown)
// ---------------------------------------------------------------------------

export async function computeAttorneyCaseReadiness(params: {
  caseId: string;
  attorneyUid: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const [raw, exhibitSets, decisionLogCount] = await Promise.all([
    loadCaseRawCounts(caseId),
    loadExhibitSetSummaries(params.attorneyUid, caseId),
    countDecisionLogsForCase(params.attorneyUid, caseId),
  ]);
  const exhibitItemCount = exhibitSets.reduce((sum, s) => sum + s.itemCount, 0);
  const missing = buildMissingEvidenceFindings(raw, exhibitSets.length);
  const missingSummary = summarizeMissingEvidence(missing);

  const components: ReadinessComponent[] = [
    {
      key: "evidenceIntegrity",
      label: "Evidence integrity sealed",
      weight: 0.25,
      score: raw.integrityEventCount > 0 ? 100 : 35,
      detail:
        raw.integrityEventCount > 0
          ? `${raw.integrityEventCount} sealed integrity event(s) on file.`
          : "No evidence integrity snapshot has been created yet.",
    },
    {
      key: "exhibitOrganization",
      label: "Exhibits organized",
      weight: 0.2,
      score:
        exhibitSets.length === 0 ? 20 : clampInt(40 + exhibitItemCount * 4, 40, 100),
      detail:
        exhibitSets.length === 0
          ? "No exhibit sets started for this matter."
          : `${exhibitSets.length} exhibit set(s) with ${exhibitItemCount} item(s).`,
    },
    {
      key: "documentation",
      label: "Documentation completeness",
      weight: 0.2,
      score: clampInt(
        100 - missingSummary.importantGapCount * 30 - missingSummary.gapCount * 8,
        10,
        100
      ),
      detail:
        missingSummary.gapCount === 0
          ? "No documentation gaps detected."
          : `${missingSummary.gapCount} checklist gap(s), ${missingSummary.importantGapCount} flagged important.`,
    },
    {
      key: "messageReview",
      label: "Message flags reviewed",
      weight: 0.15,
      score:
        raw.flaggedMessageCount === 0
          ? 100
          : clampInt(100 - raw.flaggedMessageCount * 12, 15, 90),
      detail:
        raw.flaggedMessageCount === 0
          ? "No outstanding flagged messages."
          : `${raw.flaggedMessageCount} flagged message(s) may need review.`,
    },
    {
      key: "decisionLogCoverage",
      label: "Decision log coverage",
      weight: 0.2,
      score: decisionLogCount === 0 ? 30 : clampInt(50 + decisionLogCount * 10, 50, 100),
      detail:
        decisionLogCount === 0
          ? "No decision log entries recorded yet."
          : `${decisionLogCount} decision log(s) recorded.`,
    },
  ];

  const score = computeReadinessScore(components);
  return {
    schemaVersion: CASE_READINESS_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    score,
    level: readinessLevel(score),
    components,
  };
}

// ---------------------------------------------------------------------------
// 3. Evidence conflicts — counsel-authored pairs + simple heuristic gaps
// ---------------------------------------------------------------------------

export async function detectAttorneyEvidenceConflicts(params: {
  caseId: string;
  attorneyUid: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const [raw, exhibitSets] = await Promise.all([
    loadCaseRawCounts(caseId),
    loadExhibitSetSummaries(params.attorneyUid, caseId),
  ]);

  const findings: EvidenceConflictFinding[] = [];
  for (const set of exhibitSets) {
    for (const pair of set.contradictionPairs) {
      findings.push({
        kind: "counsel_flagged_contradiction",
        recordType: "exhibit_item",
        recordId: pair.aItemId,
        relatedRecordId: pair.bItemId,
        note:
          clampString(pair.note, 500) ||
          "Counsel-flagged contradiction between exhibit items.",
        severity: "medium",
      });
    }
  }

  for (const { id, data } of raw.expenseDocs) {
    if (expenseRequiresReceipt(data["status"]) && !hasReceiptOnFile(data)) {
      findings.push({
        kind: "heuristic_missing_receipt",
        recordType: "expense",
        recordId: id,
        relatedRecordId: null,
        note:
          "This expense's status implies review or payment, but no receipt is on file. Confirm documentation before relying on this record.",
        severity: "low",
      });
    }
  }

  return {
    schemaVersion: EVIDENCE_CONFLICT_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    findings,
    counselFlaggedCount: findings.filter((f) => f.kind === "counsel_flagged_contradiction")
      .length,
    heuristicGapCount: findings.filter((f) => f.kind === "heuristic_missing_receipt").length,
  };
}

// ---------------------------------------------------------------------------
// 4. Missing evidence checklist
// ---------------------------------------------------------------------------

export async function computeAttorneyMissingEvidence(params: {
  caseId: string;
  attorneyUid: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const [raw, exhibitSets] = await Promise.all([
    loadCaseRawCounts(caseId),
    loadExhibitSetSummaries(params.attorneyUid, caseId),
  ]);
  const findings = buildMissingEvidenceFindings(raw, exhibitSets.length);
  const summary = summarizeMissingEvidence(findings);
  return {
    schemaVersion: MISSING_EVIDENCE_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    findings,
    ...summary,
  };
}

// ---------------------------------------------------------------------------
// Timeline analytics (attorneyTimelineAnalyticsEnabled)
// ---------------------------------------------------------------------------

export async function computeAttorneyTimelineAnalytics(params: {
  caseId: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const raw = await loadCaseRawCounts(caseId);
  const buckets = new Map<string, Record<string, number>>();
  for (const { data } of raw.timelineDocs) {
    const type = String(data["type"] ?? "unknown");
    const key = monthKeyFromIso(toIsoOrNull(data["timestamp"]));
    if (!buckets.has(key)) buckets.set(key, {});
    const bucket = buckets.get(key)!;
    bucket[type] = (bucket[type] ?? 0) + 1;
  }
  const months = Array.from(buckets.keys())
    .sort()
    .map((key) => ({ monthKey: key, counts: buckets.get(key)! }));

  return {
    schemaVersion: TIMELINE_ANALYTICS_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    totalEvents: raw.timelineCount,
    missedExchanges: raw.missedExchangeCount,
    months,
    capped: raw.timelineDocs.length >= LIMITS.timeline,
  };
}

// ---------------------------------------------------------------------------
// Evidence graph (attorneyEvidenceGraphEnabled) — exhibit items + contradictions
// ---------------------------------------------------------------------------

export async function computeAttorneyEvidenceGraph(params: {
  caseId: string;
  attorneyUid: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const setsSnap = await exhibitSetsCol(params.attorneyUid)
    .where("caseId", "==", caseId)
    .limit(LIMITS.exhibitSets)
    .get();

  const nodes: Array<Record<string, unknown>> = [];
  const edges: Array<Record<string, unknown>> = [];

  for (const setDoc of setsSnap.docs) {
    const itemsSnap = await setDoc.ref
      .collection("items")
      .orderBy("sortIndex", "asc")
      .limit(LIMITS.exhibitItemsPerSet)
      .get();
    for (const item of itemsSnap.docs) {
      const m = item.data();
      nodes.push({
        id: item.id,
        exhibitSetId: setDoc.id,
        recordType: m["recordType"] ?? null,
        recordId: m["recordId"] ?? null,
        exhibitLabel: m["exhibitLabel"] ?? null,
      });
    }
    const pairsRaw = setDoc.data()["contradictionPairs"];
    const pairs = Array.isArray(pairsRaw) ? pairsRaw : [];
    for (const raw of pairs) {
      if (raw == null || typeof raw !== "object") continue;
      const p = raw as Record<string, unknown>;
      const a = String(p["aItemId"] ?? "");
      const b = String(p["bItemId"] ?? "");
      if (!a || !b) continue;
      edges.push({
        type: "contradiction",
        exhibitSetId: setDoc.id,
        from: a,
        to: b,
        note: clampString(p["note"], 300),
      });
    }
  }

  return {
    schemaVersion: EVIDENCE_GRAPH_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    nodeCount: nodes.length,
    edgeCount: edges.length,
    nodes,
    edges,
  };
}

// ---------------------------------------------------------------------------
// AI-flagged capabilities — deterministic first; no external AI call.
// A real structured-AI narrative is a follow-up; these return a clearly
// labeled (aiAssisted: false) deterministic placeholder so the flags are
// safe to flip on before that wiring lands.
// ---------------------------------------------------------------------------

export async function generateAttorneyAiExhibitOrganization(params: {
  caseId: string;
  attorneyUid: string;
  exhibitSetId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  let itemDocs: RecordDoc[] = [];

  if (params.exhibitSetId) {
    const itemsSnap = await exhibitSetsCol(params.attorneyUid)
      .doc(params.exhibitSetId)
      .collection("items")
      .orderBy("sortIndex", "asc")
      .limit(LIMITS.exhibitItemsPerSet)
      .get();
    itemDocs = itemsSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
  } else {
    const setsSnap = await exhibitSetsCol(params.attorneyUid)
      .where("caseId", "==", caseId)
      .limit(LIMITS.exhibitSets)
      .get();
    for (const setDoc of setsSnap.docs) {
      const itemsSnap = await setDoc.ref
        .collection("items")
        .limit(LIMITS.exhibitItemsPerSet)
        .get();
      itemDocs.push(
        ...itemsSnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
      );
    }
  }

  const groups = new Map<string, string[]>();
  for (const { id, data } of itemDocs) {
    const type = String(data["recordType"] ?? "other");
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type)!.push(id);
  }
  const suggestions = Array.from(groups.entries()).map(([recordType, itemIds]) => ({
    recordType,
    itemIds,
    suggestedGroupLabel: `${recordType.charAt(0).toUpperCase()}${recordType.slice(1)} records`,
  }));

  return {
    schemaVersion: AI_EXHIBIT_ORG_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    aiAssisted: false,
    method: "deterministic_grouping_by_record_type",
    itemCount: itemDocs.length,
    suggestions,
    disclaimer:
      "Grouping suggestions are heuristic and do not constitute legal advice or a finalized exhibit order.",
  };
}

export async function generateAttorneyAiChronology(params: {
  caseId: string;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const raw = await loadCaseRawCounts(caseId);

  const events: Array<{
    iso: string | null;
    recordType: string;
    recordId: string;
    label: string;
  }> = [];
  for (const { id, data } of raw.timelineDocs) {
    events.push({
      iso: toIsoOrNull(data["timestamp"]),
      recordType: "timeline",
      recordId: id,
      label: String(data["type"] ?? "event"),
    });
  }
  for (const { id, data } of raw.expenseDocs) {
    events.push({
      iso: toIsoOrNull(data["createdAt"]),
      recordType: "expense",
      recordId: id,
      label: `Expense: ${clampString(data["title"] ?? data["description"], 80)}`,
    });
  }
  events.sort((a, b) => {
    const ta = a.iso ? Date.parse(a.iso) : 0;
    const tb = b.iso ? Date.parse(b.iso) : 0;
    return ta - tb;
  });

  return {
    schemaVersion: AI_CHRONOLOGY_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    aiAssisted: false,
    method: "deterministic_chronological_merge",
    eventCount: events.length,
    events,
    disclaimer:
      "This chronology merges existing record references only; it creates no new evidence and is not a certified timeline.",
  };
}

// ---------------------------------------------------------------------------
// Collaboration analytics — safe-empty unless org + team exhibits exist
// ---------------------------------------------------------------------------

export async function computeAttorneyCollaborationAnalytics(params: {
  caseId: string;
  organizationId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");
  const organizationId = params.organizationId ?? null;

  if (!organizationId) {
    return {
      schemaVersion: COLLABORATION_ANALYTICS_SCHEMA_VERSION,
      caseId,
      generatedAt: new Date().toISOString(),
      hasOrganization: false,
      organizationId: null,
      teamExhibitSetCount: 0,
      collaboratorCount: 0,
      recentActivityCount: 0,
    };
  }

  const setsSnap = await db()
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("matters")
    .doc(caseId)
    .collection("exhibitSets")
    .limit(100)
    .get();

  const collaborators = new Set<string>();
  let activityCount = 0;
  for (const setDoc of setsSnap.docs) {
    const collabRaw = setDoc.data()["collaboratorUserIds"];
    if (Array.isArray(collabRaw)) {
      for (const c of collabRaw) collaborators.add(String(c));
    }
    const activitySnap = await setDoc.ref.collection("activity").limit(50).get();
    activityCount += activitySnap.size;
  }

  return {
    schemaVersion: COLLABORATION_ANALYTICS_SCHEMA_VERSION,
    caseId,
    generatedAt: new Date().toISOString(),
    hasOrganization: true,
    organizationId,
    teamExhibitSetCount: setsSnap.size,
    collaboratorCount: collaborators.size,
    recentActivityCount: activityCount,
  };
}

// ---------------------------------------------------------------------------
// 7. Analytics report — manifest-style JSON, persisted per-attorney
// ---------------------------------------------------------------------------

export async function generateAttorneyAnalyticsReport(params: {
  caseId: string;
  attorneyUid: string;
  organizationId?: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = assertNonEmpty(params.caseId, "caseId");

  const [analytics, readiness, conflicts, missingEvidence, collaboration] = await Promise.all([
    computeAttorneyCaseAnalytics({ caseId, attorneyUid: params.attorneyUid }),
    computeAttorneyCaseReadiness({ caseId, attorneyUid: params.attorneyUid }),
    detectAttorneyEvidenceConflicts({ caseId, attorneyUid: params.attorneyUid }),
    computeAttorneyMissingEvidence({ caseId, attorneyUid: params.attorneyUid }),
    computeAttorneyCollaborationAnalytics({
      caseId,
      organizationId: params.organizationId ?? null,
    }),
  ]);

  const disclaimer =
    "This report aggregates references and counts from existing case records. It does not create, alter, or duplicate source evidence and is not a certified court filing.";

  const ref = analyticsReportsCol(params.attorneyUid).doc();
  await ref.set({
    reportId: ref.id,
    caseId,
    ownerUserId: params.attorneyUid,
    schemaVersion: ANALYTICS_REPORT_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    analytics,
    readiness,
    conflicts,
    missingEvidence,
    collaboration,
    disclaimer,
  });

  await writeLegaltechAuditEvent({
    eventType: "attorney_analytics_report_generated",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: params.attorneyUid,
    subjectType: "attorney_analytics_report",
    subjectId: ref.id,
    metadata: { readinessScore: (readiness as { score?: number }).score ?? null },
  });

  return {
    reportId: ref.id,
    caseId,
    generatedAt: new Date().toISOString(),
    analytics,
    readiness,
    conflicts,
    missingEvidence,
    collaboration,
    disclaimer,
  };
}
