/**
 * Admin-only AI operations dashboards and pricing management.
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";

import { requireAuthUid } from "../callable_auth";
import { db } from "../firebase_init";
import { cleanupExpiredAiRequests, recordAiFeedback } from "./observability";
import { ensureDefaultPricingSeed } from "./pricing";
import { RYNO_USER_ERROR } from "./types";

function requireAdminUid(request: {
  auth?: { uid: string; token?: Record<string, unknown> };
}): string {
  const uid = requireAuthUid(request);
  if (request.auth?.token?.["admin"] !== true) {
    throw new HttpsError("permission-denied", "Admin access required.");
  }
  return uid;
}

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

/** Aggregate AI ops metrics for the admin dashboard. */
export const adminGetAiOpsStats = onCall(async (request) => {
  requireAdminUid(request);
  const daysRaw = Number(request.data?.days ?? 7);
  const days = Number.isFinite(daysRaw)
    ? Math.min(Math.max(Math.floor(daysRaw), 1), 90)
    : 7;

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const sinceKey = since.toISOString().slice(0, 10);

  const metricsSnap = await db
    .collection("aiMetricsDaily")
    .where("date", ">=", sinceKey)
    .limit(500)
    .get();

  let requestCount = 0;
  let successCount = 0;
  let failureCount = 0;
  let timeoutCount = 0;
  let rateLimitCount = 0;
  let safetyBlockCount = 0;
  let fallbackCount = 0;
  let latencySumMs = 0;
  let inputTokensSum = 0;
  let outputTokensSum = 0;
  let estimatedCostMicrosSum = 0;
  const byFeature: Record<string, number> = {};
  const byProvider: Record<string, number> = {};
  const errorCategories: Record<string, number> = {};

  for (const doc of metricsSnap.docs) {
    const d = doc.data();
    const rc = Number(d["requestCount"] ?? 0);
    requestCount += rc;
    successCount += Number(d["successCount"] ?? 0);
    failureCount += Number(d["failureCount"] ?? 0);
    timeoutCount += Number(d["timeoutCount"] ?? 0);
    rateLimitCount += Number(d["rateLimitCount"] ?? 0);
    safetyBlockCount += Number(d["safetyBlockCount"] ?? 0);
    fallbackCount += Number(d["fallbackCount"] ?? 0);
    latencySumMs += Number(d["latencySumMs"] ?? 0);
    inputTokensSum += Number(d["inputTokensSum"] ?? 0);
    outputTokensSum += Number(d["outputTokensSum"] ?? 0);
    estimatedCostMicrosSum += Number(d["estimatedCostMicrosSum"] ?? 0);
    const feature = String(d["featureType"] ?? "other");
    const provider = String(d["provider"] ?? "none");
    byFeature[feature] = (byFeature[feature] ?? 0) + rc;
    byProvider[provider] = (byProvider[provider] ?? 0) + rc;
    const cats = d["errorCategories"] as Record<string, number> | undefined;
    if (cats && typeof cats === "object") {
      for (const [k, v] of Object.entries(cats)) {
        errorCategories[k] = (errorCategories[k] ?? 0) + Number(v ?? 0);
      }
    }
  }

  const avgLatencyMs =
    requestCount > 0 ? Math.round(latencySumMs / requestCount) : null;
  const successRate =
    requestCount > 0 ? Number((successCount / requestCount).toFixed(4)) : null;
  const failureRate =
    requestCount > 0 ? Number((failureCount / requestCount).toFixed(4)) : null;

  // Recent request samples (metadata only).
  const recentSnap = await db
    .collection("aiRequests")
    .orderBy("startedAt", "desc")
    .limit(40)
    .get();

  const recentRequests = recentSnap.docs.map((doc) => {
    const d = doc.data();
    return {
      aiRequestId: doc.id,
      featureType: d["featureType"] ?? null,
      provider: d["provider"] ?? null,
      providerModel: d["providerModel"] ?? null,
      requestStatus: d["requestStatus"] ?? null,
      latencyMs: d["latencyMs"] ?? null,
      inputTokenCount: d["inputTokenCount"] ?? null,
      outputTokenCount: d["outputTokenCount"] ?? null,
      estimatedCostMicros: d["estimatedCostMicros"] ?? null,
      currency: d["currency"] ?? "USD",
      costIsEstimate: true,
      errorCategory: d["errorCategory"] ?? null,
      safeErrorCode: d["safeErrorCode"] ?? null,
      routingReason: d["routingReason"] ?? null,
      requestingRole: d["requestingRole"] ?? null,
      familyId: d["familyId"] ?? null,
      startedAt: d["startedAt"] ?? null,
      platform: d["platform"] ?? null,
      environment: d["environment"] ?? null,
    };
  });

  return {
    days,
    totals: {
      requestCount,
      successCount,
      failureCount,
      timeoutCount,
      rateLimitCount,
      safetyBlockCount,
      fallbackCount,
      successRate,
      failureRate,
      avgLatencyMs,
      inputTokensSum,
      outputTokensSum,
      estimatedCostMicrosSum,
      estimatedCostUsd:
        estimatedCostMicrosSum != null
          ? Number((estimatedCostMicrosSum / 1_000_000).toFixed(6))
          : null,
      costIsEstimate: true,
    },
    byFeature,
    byProvider,
    errorCategories,
    recentRequests,
  };
});

/** Create or update AI pricing configuration (admin only). */
export const adminUpsertAiPricing = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const provider = trimMax(request.data?.provider, 64);
  const model = trimMax(request.data?.model, 128);
  if (!provider || !model) {
    throw new HttpsError("invalid-argument", "provider and model are required.");
  }
  const input = Number(request.data?.inputCostPerMillionTokens);
  const output = Number(request.data?.outputCostPerMillionTokens);
  const cached = Number(request.data?.cachedInputCostPerMillionTokens ?? 0);
  if (![input, output].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new HttpsError("invalid-argument", "Invalid token pricing values.");
  }

  const id =
    trimMax(request.data?.configurationId, 128) ||
    `${provider}_${model}_default`.replace(/[^a-zA-Z0-9._-]/g, "_");

  await db
    .collection("aiPricingConfigurations")
    .doc(id)
    .set(
      {
        configurationId: id,
        provider,
        model,
        effectiveFrom: FieldValue.serverTimestamp(),
        effectiveTo: null,
        inputCostPerMillionTokens: input,
        outputCostPerMillionTokens: output,
        cachedInputCostPerMillionTokens: Number.isFinite(cached) ? cached : 0,
        currency: trimMax(request.data?.currency, 8) || "USD",
        enabled: request.data?.enabled !== false,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: adminUid,
        schemaVersion: 1,
      },
      { merge: true }
    );

  await db.collection("adminAuditLog").add({
    adminUid,
    action: "ai_pricing_upsert",
    targetUid: id,
    details: { provider, model, input, output, cached },
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, configurationId: id };
});

/** Seed default pricing if missing. */
export const adminSeedAiPricing = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  await ensureDefaultPricingSeed(adminUid);
  return { ok: true };
});

/** List pricing rows. */
export const adminListAiPricing = onCall(async (request) => {
  requireAdminUid(request);
  const snap = await db.collection("aiPricingConfigurations").limit(50).get();
  return {
    configurations: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
});

/**
 * Enable short-lived diagnostic content capture (admin).
 * Disabled by default; expires automatically.
 */
export const adminStartAiDiagnosticSession = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const hoursRaw = Number(request.data?.hours ?? 1);
  const hours = Number.isFinite(hoursRaw)
    ? Math.min(Math.max(hoursRaw, 0.25), 24)
    : 1;
  const reason = trimMax(request.data?.reason, 500);
  if (!reason) {
    throw new HttpsError("invalid-argument", "reason is required.");
  }

  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);
  const ref = db.collection("aiDiagnosticSessions").doc();
  await ref.set({
    sessionId: ref.id,
    enabledBy: adminUid,
    reason,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt,
    active: true,
    environment: process.env.GCLOUD_PROJECT ?? "production",
    // Explicit privacy guardrails — content capture still redacts secrets.
    capturePrompts: false,
    captureResponses: false,
    captureAttorneyNotes: false,
    schemaVersion: 1,
  });

  await db.collection("adminAuditLog").add({
    adminUid,
    action: "ai_diagnostic_session_started",
    targetUid: ref.id,
    details: { hours, reason, expiresAt: expiresAt.toISOString() },
    createdAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, sessionId: ref.id, expiresAt: expiresAt.toISOString() };
});

/** User feedback for Ryno — never returns provider metadata. */
export const submitAiFeedback = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const aiRequestId = trimMax(request.data?.aiRequestId, 128);
  const rating = trimMax(request.data?.rating, 40);
  const reasonCategory = trimMax(request.data?.reasonCategory, 64) || rating;
  const optionalComment = trimMax(request.data?.optionalComment, 500);
  if (!aiRequestId || !rating) {
    throw new HttpsError("invalid-argument", "aiRequestId and rating are required.");
  }
  try {
    const result = await recordAiFeedback({
      aiRequestId,
      requestingUserId: uid,
      rating,
      reasonCategory,
      optionalComment,
      platform: trimMax(request.data?.platform, 40) || null,
      appVersion: trimMax(request.data?.appVersion, 40) || null,
    });
    return { ok: true, feedbackId: result.feedbackId };
  } catch (e) {
    const code = e instanceof Error ? e.message : "unknown";
    if (code === "invalid_rating") {
      throw new HttpsError("invalid-argument", "Invalid rating.");
    }
    if (code === "request_not_found" || code === "permission_denied") {
      throw new HttpsError("permission-denied", "Unable to submit feedback.");
    }
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }
});

/** Daily retention cleanup for AI operational metadata. */
export const cleanupAiObservability = onSchedule(
  {
    schedule: "every 24 hours",
    region: "us-central1",
    timeZone: "America/New_York",
  },
  async () => {
    const result = await cleanupExpiredAiRequests({
      operationalRetentionDays: 90,
      diagnosticRetentionDays: 7,
    });
    console.log(
      JSON.stringify({
        component: "ai",
        level: "info",
        message: "ai_observability_cleanup",
        ...result,
      })
    );
  }
);
