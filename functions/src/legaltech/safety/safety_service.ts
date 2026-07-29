/**
 * Critical Safety Alerts service (Phase 10).
 *
 * Pipeline: source event → deterministic triggers → org policy filter →
 * optional structured AI corroboration → severity/confidence policy →
 * duplicate suppression → alert persistence (references only) → optional
 * minimized external notification → audit.
 *
 * Non-negotiables implemented here:
 *  - `handleSafetyRelevantEvent` NEVER throws and NEVER awaits anything the
 *    message writer depends on. Message delivery is unaffected by detection,
 *    detection failure, provider failure, or policy failure.
 *  - Alerts persist record REFERENCES plus template-generated summaries. No
 *    message text, attachment payload, participant name, or child information
 *    is ever copied into an alert or an external notification.
 *  - `legalThresholdDetermination` is written as `not_performed` on every
 *    alert. Nothing in this module evaluates a legal standard or suggests a
 *    filing of any kind.
 */

import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { db } from "../../firebase_init";
import { writeLegaltechAuditEvent } from "../audit_event";
import type { StructuredAiProvider } from "../structured_ai_provider";
import {
  classifySafetySignals,
  blendConfidence,
  SafetyAiClassification,
} from "./safety_ai_boundary";
import {
  assertExternalPayloadSafe,
  buildExternalNotificationPayload,
  buildSignalSummary,
  clampString,
  confidenceBand,
  dedupeFingerprint,
  isUrgentSeverity,
  isWithinDedupeWindow,
  LEGAL_THRESHOLD_DETERMINATION,
  MAX_CONTEXT_REFS,
  normalizeDisposition,
  normalizeSafetyCategory,
  priorityRank,
  resolveSeverity,
  SafetyAlertCategory,
  SafetyAlertStatus,
  SafetyRecordRef,
  SafetySeverity,
  SAFETY_ALERT_SCHEMA_VERSION,
  SAFETY_ENGINE_VERSION,
  SAFETY_NOTIFICATION_SCHEMA_VERSION,
  SAFETY_PURPOSE,
  sanitizeContextRefs,
  statusForDisposition,
} from "./safety_models";
import {
  isCategoryEnabled,
  loadSafetyPolicy,
  SafetyAlertPolicy,
  shouldDispatchExternally,
} from "./safety_policy";
import { evaluateTriggers, MAX_SCAN_CHARACTERS } from "./safety_triggers";

const PRIMARY_THREAD_ID = "primary";
const CONTEXT_NEIGHBORS = 3;
const QUEUE_SCAN_LIMIT = 300;
const QUEUE_DEFAULT_LIMIT = 50;
const QUEUE_MAX_LIMIT = 200;
const SCAN_MESSAGE_LIMIT_DEFAULT = 100;
const SCAN_MESSAGE_LIMIT_MAX = 300;

function alertsCol(caseId: string) {
  return db.collection("cases").doc(caseId).collection("criticalSafetyAlerts");
}

function reviewEventsCol(caseId: string, alertId: string) {
  return alertsCol(caseId).doc(alertId).collection("reviewEvents");
}

function messagesCol(caseId: string, threadId: string) {
  return db
    .collection("cases")
    .doc(caseId)
    .collection("conversations")
    .doc(threadId)
    .collection("messages");
}

function toIsoOrNull(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (
    typeof value === "object" &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function toMillis(value: unknown): number {
  const iso = toIsoOrNull(value);
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function plainAlert(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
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

/** Message body accessor mirroring the client (`text` with legacy fallback). */
function messageText(data: Record<string, unknown>): string {
  const primary = String(data["text"] ?? "").trim();
  if (primary) return primary.slice(0, MAX_SCAN_CHARACTERS);
  return String(data["messageText"] ?? "")
    .trim()
    .slice(0, MAX_SCAN_CHARACTERS);
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

/**
 * Async-event-ready input. A future Firestore `onDocumentCreated` trigger (or
 * a Pub/Sub consumer) can construct this without any change to the service.
 */
export interface SafetyPipelineEvent {
  caseId: string;
  recordType: string;
  recordId: string;
  recordPath?: string;
  threadId?: string;
  /** Text to evaluate. Held in memory only; never persisted by this module. */
  text: string;
  occurredAt?: string | null;
  organizationId?: string | null;
  /** Pre-resolved context refs; otherwise neighbors are loaded from source. */
  contextRefs?: unknown;
  /** Injected only where a structured provider is wired; null keeps AI off. */
  provider?: StructuredAiProvider | null;
  policy?: SafetyAlertPolicy;
  externalAlertsFlagEnabled?: boolean;
  nowMs?: number;
  /** Actor recorded on the audit trail; the pipeline itself is the default. */
  actorUserId?: string | null;
}

export interface SafetyPipelineResult {
  ok: boolean;
  caseId: string;
  recordId: string;
  evaluated: boolean;
  createdAlertIds: string[];
  suppressedAlertIds: string[];
  discardedCategories: string[];
  policyFilteredCategories: string[];
  skippedReason: string | null;
  engineVersion: string;
}

function emptyResult(
  caseId: string,
  recordId: string,
  skippedReason: string | null,
  ok = true
): SafetyPipelineResult {
  return {
    ok,
    caseId,
    recordId,
    evaluated: false,
    createdAlertIds: [],
    suppressedAlertIds: [],
    discardedCategories: [],
    policyFilteredCategories: [],
    skippedReason,
    engineVersion: SAFETY_ENGINE_VERSION,
  };
}

/**
 * Loads references to the records immediately before and after the source
 * record so counsel can open surrounding context. Only ids/paths/timestamps
 * are captured — the pipeline never copies neighboring content.
 */
async function loadSurroundingContextRefs(params: {
  caseId: string;
  threadId: string;
  recordId: string;
  recordType: string;
}): Promise<SafetyRecordRef[]> {
  if (params.recordType !== "message") return [];
  try {
    const col = messagesCol(params.caseId, params.threadId);
    const sourceSnap = await col.doc(params.recordId).get();
    if (!sourceSnap.exists) return [];
    const createdAt = sourceSnap.data()?.["createdAt"];
    if (createdAt == null) return [];

    const [beforeSnap, afterSnap] = await Promise.all([
      col
        .where("createdAt", "<", createdAt)
        .orderBy("createdAt", "desc")
        .limit(CONTEXT_NEIGHBORS)
        .get(),
      col
        .where("createdAt", ">", createdAt)
        .orderBy("createdAt", "asc")
        .limit(CONTEXT_NEIGHBORS)
        .get(),
    ]);

    const refs: SafetyRecordRef[] = [];
    for (const doc of beforeSnap.docs) {
      refs.push({
        recordType: "message",
        recordId: doc.id,
        recordPath: doc.ref.path,
        occurredAt: toIsoOrNull(doc.data()["createdAt"]),
        position: "before",
      });
    }
    for (const doc of afterSnap.docs) {
      refs.push({
        recordType: "message",
        recordId: doc.id,
        recordPath: doc.ref.path,
        occurredAt: toIsoOrNull(doc.data()["createdAt"]),
        position: "after",
      });
    }
    return refs.slice(0, MAX_CONTEXT_REFS);
  } catch {
    // Context is a convenience; never fail detection because of it.
    return [];
  }
}

async function findDuplicateAlert(params: {
  caseId: string;
  fingerprint: string;
  nowMs: number;
  windowMs: number;
}): Promise<{ id: string; lastDetectedAtMs: number } | null> {
  // Single-field equality only, so no composite index is required.
  const snap = await alertsCol(params.caseId)
    .where("dedupeFingerprint", "==", params.fingerprint)
    .limit(5)
    .get();
  let best: { id: string; lastDetectedAtMs: number } | null = null;
  for (const doc of snap.docs) {
    const data = doc.data() as Record<string, unknown>;
    if (String(data["status"] ?? "") === "closed") continue;
    const lastMs = toMillis(data["lastDetectedAt"] ?? data["createdAt"]);
    if (!best || lastMs > best.lastDetectedAtMs) {
      best = { id: doc.id, lastDetectedAtMs: lastMs };
    }
  }
  if (!best) return null;
  return isWithinDedupeWindow(best.lastDetectedAtMs, params.nowMs, params.windowMs)
    ? best
    : null;
}

async function queueExternalNotification(params: {
  organizationId: string;
  alertId: string;
  caseId: string;
  severity: SafetySeverity;
  category: SafetyAlertCategory;
  detectedAt: string;
  policy: SafetyAlertPolicy;
}): Promise<string | null> {
  const payload = buildExternalNotificationPayload({
    alertId: params.alertId,
    caseId: params.caseId,
    severity: params.severity,
    category: params.category,
    detectedAt: params.detectedAt,
    mode: params.policy.externalAlertMode,
  });
  if (!payload) return null;
  assertExternalPayloadSafe(payload as unknown as Record<string, unknown>);

  const ref = db
    .collection("attorneyOrganizations")
    .doc(params.organizationId)
    .collection("safetyNotifications")
    .doc();
  await ref.set({
    notificationId: ref.id,
    organizationId: params.organizationId,
    alertId: params.alertId,
    mode: params.policy.externalAlertMode,
    recipientUserIds: params.policy.externalRecipientUserIds,
    payload,
    status: "queued",
    schemaVersion: SAFETY_NOTIFICATION_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

/**
 * Evaluates one source event and persists alerts for any surviving signal.
 *
 * This function is intentionally total: it catches everything and reports the
 * failure in its return value, because a detection defect must never surface
 * as a message-send error for a parent.
 */
export async function handleSafetyRelevantEvent(
  event: SafetyPipelineEvent
): Promise<SafetyPipelineResult> {
  const caseId = String(event.caseId ?? "").trim();
  const recordId = String(event.recordId ?? "").trim();
  if (!caseId || !recordId) {
    return emptyResult(caseId, recordId, "missing_identifiers");
  }

  try {
    const nowMs = event.nowMs ?? Date.now();
    const detectedAt = new Date(nowMs).toISOString();
    const threadId = String(event.threadId ?? PRIMARY_THREAD_ID).trim() || PRIMARY_THREAD_ID;
    const recordType = clampString(event.recordType, 40) || "message";
    const policy = event.policy ?? (await loadSafetyPolicy(event.organizationId ?? null));

    const evaluation = evaluateTriggers(event.text);
    if (evaluation.signals.length === 0) {
      return {
        ...emptyResult(caseId, recordId, null),
        evaluated: true,
        discardedCategories: evaluation.discardedSignals.map((s) => s.category),
      };
    }

    const allowedSignals = evaluation.signals.filter((s) =>
      isCategoryEnabled(policy, s.category)
    );
    const policyFilteredCategories = evaluation.signals
      .filter((s) => !isCategoryEnabled(policy, s.category))
      .map((s) => s.category);
    if (allowedSignals.length === 0) {
      return {
        ...emptyResult(caseId, recordId, "all_categories_disabled_by_policy"),
        evaluated: true,
        policyFilteredCategories,
        discardedCategories: evaluation.discardedSignals.map((s) => s.category),
      };
    }

    const classification: SafetyAiClassification = await classifySafetySignals({
      provider: event.provider ?? null,
      policyAllowsAi: policy.aiClassificationEnabled,
      text: String(event.text ?? "").slice(0, MAX_SCAN_CHARACTERS),
      deterministicCategories: allowedSignals.map((s) => s.category),
      idempotencyKey: `${caseId}:${recordId}:${SAFETY_ENGINE_VERSION}`,
    });

    const contextRefs =
      sanitizeContextRefs(event.contextRefs).length > 0
        ? sanitizeContextRefs(event.contextRefs)
        : await loadSurroundingContextRefs({
            caseId,
            threadId,
            recordId,
            recordType,
          });

    const sourceRef: SafetyRecordRef = {
      recordType,
      recordId,
      recordPath:
        clampString(event.recordPath, 512) ||
        (recordType === "message"
          ? messagesCol(caseId, threadId).doc(recordId).path
          : ""),
      occurredAt: clampString(event.occurredAt, 40) || detectedAt,
      position: "source",
    };

    const createdAlertIds: string[] = [];
    const suppressedAlertIds: string[] = [];
    const windowMs = policy.dedupeWindowHours * 60 * 60 * 1000;

    for (const signal of allowedSignals) {
      const aiCorroborated = classification.corroboratedCategories.includes(
        signal.category
      );
      const confidence = blendConfidence(
        signal.confidence,
        classification.invoked ? classification.confidence : null,
        aiCorroborated
      );
      const severity = resolveSeverity({
        category: signal.category,
        confidence,
        matchedSignalCount: signal.matchedSignalCount,
      });
      const fingerprint = dedupeFingerprint({
        caseId,
        category: signal.category,
        triggerRuleIds: signal.triggerRuleIds,
      });

      const duplicate = await findDuplicateAlert({
        caseId,
        fingerprint,
        nowMs,
        windowMs,
      });
      if (duplicate) {
        await alertsCol(caseId)
          .doc(duplicate.id)
          .set(
            {
              lastDetectedAt: FieldValue.serverTimestamp(),
              suppressedOccurrenceCount: FieldValue.increment(1),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        suppressedAlertIds.push(duplicate.id);
        await writeLegaltechAuditEvent({
          eventType: "safety_alert_duplicate_suppressed",
          actorUserId: event.actorUserId ?? null,
          actorRole: "system",
          caseId,
          organizationId: policy.organizationId || null,
          subjectType: "critical_safety_alert",
          subjectId: duplicate.id,
          calculationVersion: SAFETY_ENGINE_VERSION,
          metadata: {
            category: signal.category,
            dedupeFingerprint: fingerprint,
            purpose: SAFETY_PURPOSE,
          },
        });
        continue;
      }

      const urgent = isUrgentSeverity(severity);
      const ref = alertsCol(caseId).doc();
      await ref.set({
        alertId: ref.id,
        caseId,
        organizationId: policy.organizationId || null,
        schemaVersion: SAFETY_ALERT_SCHEMA_VERSION,
        engineVersion: SAFETY_ENGINE_VERSION,
        category: signal.category,
        severity,
        confidence,
        confidenceBand: confidenceBand(confidence),
        detectionMethod: classification.invoked
          ? "deterministic_plus_ai"
          : "deterministic",
        triggerRuleIds: signal.triggerRuleIds,
        matchedSignalCount: signal.matchedSignalCount,
        matchedTermCount: signal.matchedTermCount,
        signalSummary: buildSignalSummary({
          category: signal.category,
          matchedSignalCount: signal.matchedSignalCount,
          aiCorroborated,
        }),
        sourceRef,
        contextRefs,
        dedupeFingerprint: fingerprint,
        suppressedOccurrenceCount: 0,
        status: "needs_review" as SafetyAlertStatus,
        disposition: null,
        dispositionNote: null,
        dispositionByUserId: null,
        dispositionAt: null,
        urgentReview: urgent,
        priorityRank: priorityRank(severity, confidence),
        legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
        aiClassification: {
          invoked: classification.invoked,
          skipReason: classification.skipReason,
          provider: classification.provider,
          model: classification.model,
          promptVersion: classification.promptVersion,
          validationStatus: classification.validationStatus,
          corroborated: aiCorroborated,
        },
        externalNotification: null,
        firstDetectedAt: FieldValue.serverTimestamp(),
        lastDetectedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      createdAlertIds.push(ref.id);

      await writeLegaltechAuditEvent({
        eventType: "safety_alert_created",
        actorUserId: event.actorUserId ?? null,
        actorRole: "system",
        caseId,
        organizationId: policy.organizationId || null,
        subjectType: "critical_safety_alert",
        subjectId: ref.id,
        provider: classification.provider,
        modelVersion: classification.model,
        promptVersion: classification.promptVersion,
        calculationVersion: SAFETY_ENGINE_VERSION,
        metadata: {
          category: signal.category,
          severity,
          confidence,
          urgentReview: urgent,
          detectionMethod: classification.invoked
            ? "deterministic_plus_ai"
            : "deterministic",
          legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
          purpose: SAFETY_PURPOSE,
        },
      });

      const externalAllowed = shouldDispatchExternally({
        policy,
        severity,
        externalAlertsFlagEnabled: event.externalAlertsFlagEnabled === true,
      });
      if (externalAllowed && policy.organizationId) {
        try {
          const notificationId = await queueExternalNotification({
            organizationId: policy.organizationId,
            alertId: ref.id,
            caseId,
            severity,
            category: signal.category,
            detectedAt,
            policy,
          });
          if (notificationId) {
            await ref.set(
              {
                externalNotification: {
                  notificationId,
                  mode: policy.externalAlertMode,
                  dispatchedAt: FieldValue.serverTimestamp(),
                  recipientCount: policy.externalRecipientUserIds.length,
                  previewRedacted: true,
                },
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
            await writeLegaltechAuditEvent({
              eventType: "safety_external_notification_queued",
              actorUserId: event.actorUserId ?? null,
              actorRole: "system",
              caseId,
              organizationId: policy.organizationId,
              subjectType: "critical_safety_notification",
              subjectId: notificationId,
              metadata: {
                alertId: ref.id,
                mode: policy.externalAlertMode,
                recipientCount: policy.externalRecipientUserIds.length,
                minimizedPayload: true,
              },
            });
          }
        } catch {
          // A notification failure must not roll back a persisted alert.
        }
      }
    }

    return {
      ok: true,
      caseId,
      recordId,
      evaluated: true,
      createdAlertIds,
      suppressedAlertIds,
      discardedCategories: evaluation.discardedSignals.map((s) => s.category),
      policyFilteredCategories,
      skippedReason: null,
      engineVersion: SAFETY_ENGINE_VERSION,
    };
  } catch {
    // Total by design — see the function contract above.
    return emptyResult(caseId, recordId, "pipeline_error", false);
  }
}

/**
 * Counsel-initiated scan over recent thread messages. Uses the same pipeline
 * as the async path so a backfill and a live event cannot diverge.
 */
export async function scanCaseForSafetySignals(params: {
  caseId: string;
  attorneyUid: string;
  organizationId: string | null;
  threadId?: string;
  limit?: unknown;
  externalAlertsFlagEnabled: boolean;
  provider?: StructuredAiProvider | null;
}): Promise<Record<string, unknown>> {
  const caseId = String(params.caseId ?? "").trim();
  if (!caseId) throw new HttpsError("invalid-argument", "caseId is required.");
  const threadId = String(params.threadId ?? PRIMARY_THREAD_ID).trim() || PRIMARY_THREAD_ID;

  const requested = Number(params.limit ?? SCAN_MESSAGE_LIMIT_DEFAULT);
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(SCAN_MESSAGE_LIMIT_MAX, Math.round(requested))
      : SCAN_MESSAGE_LIMIT_DEFAULT;

  const policy = await loadSafetyPolicy(params.organizationId);
  const snap = await messagesCol(caseId, threadId)
    .orderBy("createdAt", "desc")
    .limit(limit)
    .get();

  // Oldest → newest so neighbor references read naturally in the queue.
  const docs = [...snap.docs].reverse();
  const createdAlertIds: string[] = [];
  const suppressedAlertIds: string[] = [];
  let evaluatedCount = 0;
  let failureCount = 0;

  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i];
    const data = doc.data() as Record<string, unknown>;
    const text = messageText(data);
    if (!text) continue;

    const contextRefs: SafetyRecordRef[] = [];
    for (let j = Math.max(0, i - CONTEXT_NEIGHBORS); j < i; j += 1) {
      contextRefs.push({
        recordType: "message",
        recordId: docs[j].id,
        recordPath: docs[j].ref.path,
        occurredAt: toIsoOrNull(docs[j].data()["createdAt"]),
        position: "before",
      });
    }
    for (let j = i + 1; j <= Math.min(docs.length - 1, i + CONTEXT_NEIGHBORS); j += 1) {
      contextRefs.push({
        recordType: "message",
        recordId: docs[j].id,
        recordPath: docs[j].ref.path,
        occurredAt: toIsoOrNull(docs[j].data()["createdAt"]),
        position: "after",
      });
    }

    const result = await handleSafetyRelevantEvent({
      caseId,
      recordType: "message",
      recordId: doc.id,
      recordPath: doc.ref.path,
      threadId,
      text,
      occurredAt: toIsoOrNull(data["createdAt"]),
      organizationId: params.organizationId,
      contextRefs,
      policy,
      provider: params.provider ?? null,
      externalAlertsFlagEnabled: params.externalAlertsFlagEnabled,
      actorUserId: params.attorneyUid,
    });

    evaluatedCount += result.evaluated ? 1 : 0;
    if (!result.ok) failureCount += 1;
    createdAlertIds.push(...result.createdAlertIds);
    suppressedAlertIds.push(...result.suppressedAlertIds);
  }

  await writeLegaltechAuditEvent({
    eventType: "safety_case_scan_completed",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    organizationId: params.organizationId,
    attorneyUserId: params.attorneyUid,
    subjectType: "critical_safety_scan",
    subjectId: caseId,
    calculationVersion: SAFETY_ENGINE_VERSION,
    metadata: {
      evaluatedCount,
      createdCount: createdAlertIds.length,
      suppressedCount: suppressedAlertIds.length,
      failureCount,
      purpose: SAFETY_PURPOSE,
    },
  });

  return {
    caseId,
    threadId,
    engineVersion: SAFETY_ENGINE_VERSION,
    scannedMessageCount: docs.length,
    evaluatedCount,
    createdAlertIds,
    suppressedAlertIds,
    failureCount,
    capped: snap.size === limit,
  };
}

// ---------------------------------------------------------------------------
// Urgent review queue
// ---------------------------------------------------------------------------

export interface SafetyQueueFilters {
  status?: unknown;
  category?: unknown;
  minSeverity?: unknown;
  urgentOnly?: unknown;
  limit?: unknown;
}

/**
 * Reads the counsel queue. The Firestore read orders on a single field so no
 * composite index is required; status/category/severity narrowing happens in
 * memory over the bounded scan window.
 */
export async function listSafetyAlerts(params: {
  caseId: string;
  attorneyUid: string;
  organizationId: string | null;
  filters?: SafetyQueueFilters;
}): Promise<Record<string, unknown>> {
  const caseId = String(params.caseId ?? "").trim();
  if (!caseId) throw new HttpsError("invalid-argument", "caseId is required.");
  const filters = params.filters ?? {};

  const requested = Number(filters.limit ?? QUEUE_DEFAULT_LIMIT);
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(QUEUE_MAX_LIMIT, Math.round(requested))
      : QUEUE_DEFAULT_LIMIT;

  const snap = await alertsCol(caseId)
    .orderBy("lastDetectedAt", "desc")
    .limit(QUEUE_SCAN_LIMIT)
    .get();

  const statusFilter = String(filters.status ?? "open").trim().toLowerCase();
  const categoryFilter = filters.category
    ? normalizeSafetyCategory(filters.category)
    : null;
  const urgentOnly = filters.urgentOnly === true;
  const minSeverityRank = filters.minSeverity
    ? severityRankFromValue(filters.minSeverity)
    : 0;

  const alerts = snap.docs
    .map((d) => plainAlert(d.data() as Record<string, unknown>))
    .filter((a) => {
      const status = String(a["status"] ?? "needs_review");
      if (statusFilter === "open" && status === "closed") return false;
      if (statusFilter !== "open" && statusFilter !== "all" && status !== statusFilter) {
        return false;
      }
      if (categoryFilter && String(a["category"] ?? "") !== categoryFilter) return false;
      if (urgentOnly && a["urgentReview"] !== true) return false;
      if (severityRankFromValue(a["severity"]) < minSeverityRank) return false;
      return true;
    })
    .sort((a, b) => {
      const rankDelta =
        Number(a["priorityRank"] ?? 9999) - Number(b["priorityRank"] ?? 9999);
      if (rankDelta !== 0) return rankDelta;
      return toMillis(b["lastDetectedAt"]) - toMillis(a["lastDetectedAt"]);
    });

  const page = alerts.slice(0, limit);
  const urgentCount = alerts.filter((a) => a["urgentReview"] === true).length;
  const needsReviewCount = alerts.filter(
    (a) => String(a["status"] ?? "") === "needs_review"
  ).length;

  await writeLegaltechAuditEvent({
    eventType: "safety_alert_queue_viewed",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    organizationId: params.organizationId,
    attorneyUserId: params.attorneyUid,
    subjectType: "critical_safety_queue",
    subjectId: caseId,
    metadata: {
      returnedCount: page.length,
      urgentCount,
      statusFilter,
      purpose: SAFETY_PURPOSE,
    },
  });

  return {
    caseId,
    alerts: page,
    count: page.length,
    urgentCount,
    needsReviewCount,
    totalMatched: alerts.length,
    scanCapped: snap.size === QUEUE_SCAN_LIMIT,
    legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
  };
}

function severityRankFromValue(value: unknown): number {
  switch (String(value ?? "").trim().toLowerCase()) {
    case "critical":
      return 3;
    case "high":
      return 2;
    case "elevated":
      return 1;
    default:
      return 0;
  }
}

export async function getSafetyAlert(params: {
  caseId: string;
  alertId: string;
  attorneyUid: string;
  organizationId: string | null;
}): Promise<Record<string, unknown>> {
  const caseId = String(params.caseId ?? "").trim();
  const alertId = String(params.alertId ?? "").trim();
  if (!caseId || !alertId) {
    throw new HttpsError("invalid-argument", "caseId and alertId are required.");
  }

  const snap = await alertsCol(caseId).doc(alertId).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Safety alert not found.");
  }

  const reviewSnap = await reviewEventsCol(caseId, alertId)
    .orderBy("createdAt", "desc")
    .limit(50)
    .get();

  await writeLegaltechAuditEvent({
    eventType: "safety_alert_viewed",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    organizationId: params.organizationId,
    attorneyUserId: params.attorneyUid,
    subjectType: "critical_safety_alert",
    subjectId: alertId,
    metadata: { purpose: SAFETY_PURPOSE },
  });

  return {
    caseId,
    alert: plainAlert(snap.data() as Record<string, unknown>),
    reviewEvents: reviewSnap.docs.map((d) =>
      plainAlert(d.data() as Record<string, unknown>)
    ),
    legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
  };
}

/**
 * Records an attorney disposition. History is append-only: every disposition
 * writes an immutable `reviewEvents` entry alongside the summary update.
 */
export async function setSafetyAlertDisposition(params: {
  caseId: string;
  alertId: string;
  attorneyUid: string;
  organizationId: string | null;
  disposition: unknown;
  note?: unknown;
}): Promise<Record<string, unknown>> {
  const caseId = String(params.caseId ?? "").trim();
  const alertId = String(params.alertId ?? "").trim();
  if (!caseId || !alertId) {
    throw new HttpsError("invalid-argument", "caseId and alertId are required.");
  }
  const disposition = normalizeDisposition(params.disposition);
  const note = clampString(params.note, 1000);

  const alertRef = alertsCol(caseId).doc(alertId);
  const snap = await alertRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Safety alert not found.");
  }

  const status = statusForDisposition(disposition);
  const eventRef = reviewEventsCol(caseId, alertId).doc();

  const batch = db.batch();
  batch.set(
    alertRef,
    {
      status,
      disposition,
      dispositionNote: note || null,
      dispositionByUserId: params.attorneyUid,
      dispositionAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
    },
    { merge: true }
  );
  batch.set(eventRef, {
    reviewEventId: eventRef.id,
    alertId,
    caseId,
    disposition,
    status,
    note: note || null,
    actorUserId: params.attorneyUid,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  await writeLegaltechAuditEvent({
    eventType: "safety_alert_dispositioned",
    actorUserId: params.attorneyUid,
    actorRole: "attorney",
    caseId,
    organizationId: params.organizationId,
    attorneyUserId: params.attorneyUid,
    subjectType: "critical_safety_alert",
    subjectId: alertId,
    metadata: {
      disposition,
      status,
      hasNote: Boolean(note),
      purpose: SAFETY_PURPOSE,
      legalThresholdDetermination: LEGAL_THRESHOLD_DETERMINATION,
    },
  });

  return { caseId, alertId, disposition, status, reviewEventId: eventRef.id };
}

/** Exposed for the pipeline-ready timestamp helper used by future triggers. */
export function timestampFromIso(iso: string | null): Timestamp | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Timestamp.fromMillis(ms) : null;
}
