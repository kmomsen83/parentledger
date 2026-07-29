/**
 * Centralized AI observability — metadata only by default (no prompts/responses).
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { randomUUID } from "crypto";

import { db } from "../firebase_init";
import { estimateCostMicros } from "./pricing";
import type {
  AiErrorCategory,
  AiFeatureType,
  AiOrchestrationContext,
  AiProviderMetadata,
  AiRequestStatus,
  AiRoutingReason,
  AiValidationFlags,
} from "./types";
import {
  AI_SCHEMA_VERSION,
  ORCHESTRATION_VERSION,
  PROMPT_TEMPLATE_VERSION,
  RETRIEVAL_VERSION,
  SAFETY_POLICY_VERSION,
} from "./types";

export interface AiRequestTracker {
  aiRequestId: string;
  startedAtMs: number;
  setStatus(status: AiRequestStatus): Promise<void>;
  recordProviderSelection(params: {
    provider: string;
    model: string;
    region: string | null;
    routingReason: AiRoutingReason;
  }): Promise<void>;
  recordRetrieval(params: {
    retrievedSourceCount: number;
  }): Promise<void>;
  complete(params: {
    status: AiRequestStatus;
    metadata: AiProviderMetadata | null;
    citationCount?: number;
    responseCharacterCount?: number;
    validation?: Partial<AiValidationFlags>;
    fallbackUsed?: boolean;
    fallbackProvider?: string | null;
    retryCount?: number;
    userCancelled?: boolean;
  }): Promise<void>;
  fail(params: {
    errorCategory: AiErrorCategory;
    safeErrorCode: string;
    status?: AiRequestStatus;
  }): Promise<void>;
}

function dayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function metricsDocId(date: string, provider: string, feature: string): string {
  const p = provider.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  const f = feature.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
  return `${date}_${p}_${f}`;
}

async function bumpDailyMetrics(params: {
  provider: string;
  featureType: string;
  status: AiRequestStatus;
  latencyMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostMicros: number | null;
  fallbackUsed: boolean;
  errorCategory: string | null;
}): Promise<void> {
  const date = dayKey();
  const id = metricsDocId(date, params.provider || "none", params.featureType || "other");
  const ref = db.collection("aiMetricsDaily").doc(id);
  const success =
    params.status === "completed" ||
    params.status === "completedWithWarnings" ||
    params.status === "fallbackCompleted";
  const failed = !success && params.status !== "cancelled";

  await ref.set(
    {
      date,
      provider: params.provider || "none",
      featureType: params.featureType || "other",
      requestCount: FieldValue.increment(1),
      successCount: FieldValue.increment(success ? 1 : 0),
      failureCount: FieldValue.increment(failed ? 1 : 0),
      timeoutCount: FieldValue.increment(params.status === "timedOut" ? 1 : 0),
      rateLimitCount: FieldValue.increment(params.status === "rateLimited" ? 1 : 0),
      safetyBlockCount: FieldValue.increment(
        params.status === "blockedBySafety" ? 1 : 0
      ),
      fallbackCount: FieldValue.increment(params.fallbackUsed ? 1 : 0),
      latencySumMs: FieldValue.increment(params.latencyMs ?? 0),
      inputTokensSum: FieldValue.increment(params.inputTokens ?? 0),
      outputTokensSum: FieldValue.increment(params.outputTokens ?? 0),
      estimatedCostMicrosSum: FieldValue.increment(params.estimatedCostMicros ?? 0),
      updatedAt: FieldValue.serverTimestamp(),
      schemaVersion: AI_SCHEMA_VERSION,
      ...(params.errorCategory
        ? { [`errorCategories.${params.errorCategory}`]: FieldValue.increment(1) }
        : {}),
    },
    { merge: true }
  );
}

/** Fire-and-forget Firestore writes so AI responses are not blocked on audit I/O. */
function settleInBackground(label: string, work: Promise<unknown>): void {
  void work.catch((e) => {
    console.error(
      JSON.stringify({
        component: "ai",
        level: "error",
        message: "obs_background_write_failed",
        label,
        detail: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
      })
    );
  });
}

export class AiObservabilityService {
  static async start(ctx: AiOrchestrationContext): Promise<AiRequestTracker> {
    const aiRequestId = randomUUID();
    const startedAtMs = Date.now();
    const ref = db.collection("aiRequests").doc(aiRequestId);

    const initialDoc = {
      aiRequestId,
      requestingUserId: ctx.requestingUserId,
      requestingRole: ctx.requestingRole,
      familyId: ctx.familyId ?? null,
      attorneyAccessId: ctx.attorneyAccessId ?? null,
      firmId: ctx.firmId ?? null,
      featureType: ctx.featureType,
      operationType: ctx.operationType,
      provider: null,
      providerModel: null,
      providerRegion: null,
      providerRequestId: null,
      orchestrationVersion: ORCHESTRATION_VERSION,
      promptTemplateVersion: PROMPT_TEMPLATE_VERSION,
      safetyPolicyVersion: SAFETY_POLICY_VERSION,
      retrievalVersion: RETRIEVAL_VERSION,
      startedAt: FieldValue.serverTimestamp(),
      completedAt: null,
      latencyMs: null,
      timeToFirstTokenMs: null,
      inputTokenCount: null,
      outputTokenCount: null,
      cachedInputTokenCount: null,
      estimatedCostMicros: null,
      currency: "USD",
      costIsEstimate: true,
      requestStatus: "queued",
      fallbackUsed: false,
      fallbackProvider: null,
      retryCount: 0,
      citationCount: 0,
      retrievedSourceCount: 0,
      responseCharacterCount: null,
      userCancelled: false,
      errorCategory: null,
      safeErrorCode: null,
      routingReason: null,
      streaming: ctx.streaming === true,
      retrievalRequired: ctx.retrievalRequired === true,
      citationsRequired: ctx.citationsRequired === true,
      appVersion: ctx.appVersion ?? null,
      platform: ctx.platform ?? null,
      environment:
        ctx.environment ?? process.env.GCLOUD_PROJECT ?? "production",
      featureFlagVariant: ctx.featureFlagVariant ?? null,
      validation: null,
      schemaVersion: AI_SCHEMA_VERSION,
    };

    // Await only the parent request doc so feedback can join; events are best-effort.
    await ref.set(initialDoc);
    settleInBackground(
      "started_event",
      ref.collection("events").add({
        event: "started",
        at: FieldValue.serverTimestamp(),
        status: "queued",
      })
    );

    const patch = async (data: Record<string, unknown>) => {
      await ref.set({ ...data, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    };

    const tracker: AiRequestTracker = {
      aiRequestId,
      startedAtMs,
      async setStatus(status) {
        settleInBackground(
          "setStatus",
          Promise.all([
            patch({ requestStatus: status }),
            ref.collection("events").add({
              event: "status",
              status,
              at: FieldValue.serverTimestamp(),
            }),
          ])
        );
      },
      async recordProviderSelection(params) {
        // Do not block model generation on this metadata write.
        settleInBackground(
          "recordProviderSelection",
          patch({
            provider: params.provider,
            providerModel: params.model,
            providerRegion: params.region,
            routingReason: params.routingReason,
            requestStatus: "processing",
          })
        );
      },
      async recordRetrieval(params) {
        settleInBackground(
          "recordRetrieval",
          patch({
            retrievedSourceCount: params.retrievedSourceCount,
            requestStatus: "retrievingSources",
          })
        );
      },
      async complete(params) {
        const latencyMs = Date.now() - startedAtMs;
        const meta = params.metadata;
        // Return immediately; pricing + metrics finish after the user gets their reply.
        settleInBackground(
          "complete",
          (async () => {
            const cost = meta
              ? await estimateCostMicros({
                  provider: meta.providerName,
                  model: meta.modelName,
                  inputTokens: meta.inputTokens,
                  outputTokens: meta.outputTokens,
                  cachedInputTokens: meta.cachedInputTokens,
                })
              : {
                  estimatedCostMicros: null,
                  currency: "USD",
                  isEstimate: true as const,
                  pricingConfigurationId: null,
                };

            await patch({
              requestStatus: params.status,
              completedAt: FieldValue.serverTimestamp(),
              latencyMs: meta?.latencyMs ?? latencyMs,
              timeToFirstTokenMs: meta?.timeToFirstTokenMs ?? null,
              inputTokenCount: meta?.inputTokens ?? null,
              outputTokenCount: meta?.outputTokens ?? null,
              cachedInputTokenCount: meta?.cachedInputTokens ?? null,
              providerRequestId: meta?.providerRequestId ?? null,
              estimatedCostMicros: cost.estimatedCostMicros,
              currency: cost.currency,
              costIsEstimate: true,
              pricingConfigurationId: cost.pricingConfigurationId,
              citationCount: params.citationCount ?? 0,
              responseCharacterCount: params.responseCharacterCount ?? null,
              fallbackUsed: params.fallbackUsed === true,
              fallbackProvider: params.fallbackProvider ?? null,
              retryCount: params.retryCount ?? meta?.retryCount ?? 0,
              userCancelled: params.userCancelled === true,
              validation: params.validation ?? null,
              provider: meta?.providerName ?? null,
              providerModel: meta?.modelName ?? null,
              providerRegion: meta?.providerRegion ?? null,
            });

            await ref.collection("events").add({
              event: "completed",
              status: params.status,
              at: FieldValue.serverTimestamp(),
              latencyMs: meta?.latencyMs ?? latencyMs,
            });

            await bumpDailyMetrics({
              provider: meta?.providerName ?? "none",
              featureType: ctx.featureType,
              status: params.status,
              latencyMs: meta?.latencyMs ?? latencyMs,
              inputTokens: meta?.inputTokens ?? null,
              outputTokens: meta?.outputTokens ?? null,
              estimatedCostMicros: cost.estimatedCostMicros,
              fallbackUsed: params.fallbackUsed === true,
              errorCategory: null,
            });

            console.log(
              JSON.stringify({
                component: "ai",
                level: "info",
                message: "ai_request_completed",
                aiRequestId,
                featureType: ctx.featureType,
                provider: meta?.providerName ?? null,
                model: meta?.modelName ?? null,
                status: params.status,
                latencyMs: meta?.latencyMs ?? latencyMs,
                inputTokens: meta?.inputTokens ?? null,
                outputTokens: meta?.outputTokens ?? null,
                estimatedCostMicros: cost.estimatedCostMicros,
              })
            );
          })()
        );
      },
      async fail(params) {
        const latencyMs = Date.now() - startedAtMs;
        const status = params.status ?? "failed";
        settleInBackground(
          "fail",
          (async () => {
            await patch({
              requestStatus: status,
              completedAt: FieldValue.serverTimestamp(),
              latencyMs,
              errorCategory: params.errorCategory,
              safeErrorCode: params.safeErrorCode,
            });
            await ref.collection("events").add({
              event: "failed",
              status,
              errorCategory: params.errorCategory,
              safeErrorCode: params.safeErrorCode,
              at: FieldValue.serverTimestamp(),
            });
            await bumpDailyMetrics({
              provider: "unknown",
              featureType: ctx.featureType,
              status,
              latencyMs,
              inputTokens: null,
              outputTokens: null,
              estimatedCostMicros: null,
              fallbackUsed: false,
              errorCategory: params.errorCategory,
            });
            console.log(
              JSON.stringify({
                component: "ai",
                level: "error",
                message: "ai_request_failed",
                aiRequestId,
                featureType: ctx.featureType,
                errorCategory: params.errorCategory,
                safeErrorCode: params.safeErrorCode,
                latencyMs,
              })
            );
          })()
        );
      },
    };

    return tracker;
  }
}

/** Submit privacy-safe user feedback linked to an aiRequestId. */
export async function recordAiFeedback(params: {
  aiRequestId: string;
  requestingUserId: string;
  rating: string;
  reasonCategory: string;
  optionalComment?: string | null;
  platform?: string | null;
  appVersion?: string | null;
}): Promise<{ feedbackId: string }> {
  const allowedRatings = new Set([
    "helpful",
    "notHelpful",
    "incorrect",
    "missingInformation",
    "couldNotFindSource",
    "tooSlow",
    "other",
  ]);
  const rating = params.rating.trim();
  if (!allowedRatings.has(rating)) {
    throw new Error("invalid_rating");
  }

  const reqSnap = await db.collection("aiRequests").doc(params.aiRequestId).get();
  if (!reqSnap.exists) {
    throw new Error("request_not_found");
  }
  const req = reqSnap.data() as Record<string, unknown>;
  if (String(req["requestingUserId"] ?? "") !== params.requestingUserId) {
    throw new Error("permission_denied");
  }

  const feedbackRef = db.collection("aiFeedback").doc();
  const comment = (params.optionalComment ?? "").trim().slice(0, 500);
  await feedbackRef.set({
    feedbackId: feedbackRef.id,
    aiRequestId: params.aiRequestId,
    requestingUserId: params.requestingUserId,
    rating,
    reasonCategory: params.reasonCategory.trim().slice(0, 64) || rating,
    optionalComment: comment || null,
    // Denormalized for admin joins without exposing content of the request.
    provider: req["provider"] ?? null,
    providerModel: req["providerModel"] ?? null,
    featureType: req["featureType"] ?? null,
    createdAt: FieldValue.serverTimestamp(),
    platform: params.platform ?? null,
    appVersion: params.appVersion ?? null,
    schemaVersion: AI_SCHEMA_VERSION,
  });

  return { feedbackId: feedbackRef.id };
}

/** Retention cleanup — operational metadata only; never deletes adminAuditLog. */
export async function cleanupExpiredAiRequests(params: {
  operationalRetentionDays: number;
  diagnosticRetentionDays: number;
}): Promise<{ deletedRequests: number; deletedDiagnostics: number }> {
  const now = Date.now();
  const opCutoff = Timestamp.fromMillis(
    now - params.operationalRetentionDays * 24 * 60 * 60 * 1000
  );
  const diagCutoff = Timestamp.fromMillis(
    now - params.diagnosticRetentionDays * 24 * 60 * 60 * 1000
  );

  let deletedRequests = 0;
  const oldReqs = await db
    .collection("aiRequests")
    .where("startedAt", "<", opCutoff)
    .limit(200)
    .get();
  for (const doc of oldReqs.docs) {
    const events = await doc.ref.collection("events").limit(50).get();
    const batch = db.batch();
    for (const e of events.docs) batch.delete(e.ref);
    batch.delete(doc.ref);
    await batch.commit();
    deletedRequests++;
  }

  let deletedDiagnostics = 0;
  const oldDiag = await db
    .collection("aiDiagnosticSessions")
    .where("expiresAt", "<", diagCutoff)
    .limit(100)
    .get();
  for (const doc of oldDiag.docs) {
    await doc.ref.delete();
    deletedDiagnostics++;
  }

  return { deletedRequests, deletedDiagnostics };
}

export function normalizeFeatureType(raw: unknown): AiFeatureType {
  const s = String(raw ?? "other").trim();
  return s || "other";
}
