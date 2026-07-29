/**
 * MGE AI orchestration layer.
 *
 * ParentLedger UI → RynoService → MgeAiOrchestrator → AiProvider → Gemini
 *
 * Flutter and attorney portal must never call Gemini/Vertex directly.
 */
import { HttpsError } from "firebase-functions/v2/https";

import { classifyProviderError, scrubProviderBranding } from "./branding_scrub";
import { GeminiProvider, SchemaType } from "./gemini_provider";
import { AiObservabilityService } from "./observability";
import type {
  AiGenerateRequest,
  AiOrchestrationContext,
  AiProvider,
  AiProviderGenerateResult,
  AiRoutingReason,
  AiValidationFlags,
} from "./types";
import { RYNO_USER_ERROR } from "./types";

export { SchemaType };

export interface MgeGenerateOptions {
  ctx: AiOrchestrationContext;
  request: AiGenerateRequest;
  routingReason?: AiRoutingReason;
  provider?: AiProvider;
  validation?: Partial<AiValidationFlags>;
  citationCount?: number;
  scrubBranding?: boolean;
}

export interface MgeGenerateSuccess {
  text: string;
  aiRequestId: string;
  /** Internal only — never send to client UIs. */
  providerMetadata: AiProviderGenerateResult["metadata"];
  brandingLeakDetected: boolean;
}

export class MgeAiOrchestrator {
  private readonly defaultProvider: AiProvider;

  constructor(provider?: AiProvider) {
    this.defaultProvider = provider ?? new GeminiProvider();
  }

  /**
   * Run a model generation through observability + branding scrub.
   * Throws HttpsError with user-safe messages only.
   */
  async generate(options: MgeGenerateOptions): Promise<MgeGenerateSuccess> {
    const provider = options.provider ?? this.defaultProvider;
    const routingReason = options.routingReason ?? "defaultProvider";
    const tracker = await AiObservabilityService.start(options.ctx);

    try {
      // Metadata write is non-blocking; do not serialize it ahead of the model call.
      void tracker.recordProviderSelection({
        provider: provider.providerName,
        model: options.request.model || provider.modelName,
        region: provider.region,
        routingReason,
      });

      const result = await provider.generate(options.request);
      const scrub =
        options.scrubBranding === false
          ? { text: result.text, leaked: false }
          : scrubProviderBranding(result.text);

      const validation: Partial<AiValidationFlags> = {
        structuredOutputParsed: true,
        noProviderBrandingLeak: !scrub.leaked,
        noPaymentAction: true,
        noEvidenceModified: true,
        ...options.validation,
      };

      const status = scrub.leaked ? "completedWithWarnings" : "completed";
      // Return reply without waiting on metrics / events / pricing writes.
      void tracker.complete({
        status,
        metadata: result.metadata,
        citationCount: options.citationCount ?? 0,
        responseCharacterCount: scrub.text.length,
        validation,
      });

      return {
        text: scrub.text,
        aiRequestId: tracker.aiRequestId,
        providerMetadata: result.metadata,
        brandingLeakDetected: scrub.leaked,
      };
    } catch (e) {
      if (e instanceof HttpsError) {
        const code = e.code;
        let category:
          | "authentication"
          | "authorization"
          | "invalidRequest"
          | "providerRateLimit"
          | "configurationFailure"
          | "unknown" = "unknown";
        if (code === "unauthenticated") category = "authentication";
        else if (code === "permission-denied") category = "authorization";
        else if (code === "invalid-argument") category = "invalidRequest";
        else if (code === "resource-exhausted") category = "providerRateLimit";
        else if (code === "failed-precondition") category = "configurationFailure";

        void tracker.fail({
          errorCategory: category,
          safeErrorCode: `https_${code}`,
          status: code === "resource-exhausted" ? "rateLimited" : "failed",
        });

        // Never forward provider-flavored messages to clients.
        if (
          code === "failed-precondition" ||
          code === "internal" ||
          code === "unavailable" ||
          code === "deadline-exceeded"
        ) {
          throw new HttpsError(code === "failed-precondition" ? "failed-precondition" : "internal", RYNO_USER_ERROR);
        }
        throw e;
      }

      const classified = classifyProviderError(e);
      void tracker.fail({
        errorCategory: classified.category,
        safeErrorCode: classified.safeErrorCode,
        status:
          classified.category === "providerRateLimit"
            ? "rateLimited"
            : classified.category === "providerTimeout"
              ? "timedOut"
              : classified.category === "providerSafetyBlock"
                ? "blockedBySafety"
                : "failed",
      });
      // Log detail server-side only
      console.error(
        JSON.stringify({
          component: "ai",
          level: "error",
          message: "provider_error",
          aiRequestId: tracker.aiRequestId,
          safeErrorCode: classified.safeErrorCode,
          detail: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
        })
      );
      throw new HttpsError("internal", RYNO_USER_ERROR);
    }
  }

  /**
   * Data-only / stub operations (Ryno bridge, finance stubs) — no model call.
   */
  async trackDataOnly(params: {
    ctx: AiOrchestrationContext;
    routingReason: AiRoutingReason;
    providerName?: string;
    retrievedSourceCount?: number;
    citationCount?: number;
    responseCharacterCount?: number;
    ok: boolean;
    errorCategory?:
      | "retrievalFailure"
      | "authorization"
      | "receiptProcessingFailure"
      | "documentProcessingFailure"
      | "unknown";
    safeErrorCode?: string;
  }): Promise<{ aiRequestId: string }> {
    const tracker = await AiObservabilityService.start(params.ctx);
    await tracker.recordProviderSelection({
      provider: params.providerName ?? "none",
      model: "none",
      region: null,
      routingReason: params.routingReason,
    });
    if (params.retrievedSourceCount != null) {
      await tracker.recordRetrieval({
        retrievedSourceCount: params.retrievedSourceCount,
      });
    }
    if (params.ok) {
      await tracker.complete({
        status: "completed",
        metadata: {
          providerName: params.providerName ?? "none",
          modelName: "none",
          providerRequestId: null,
          inputTokens: null,
          outputTokens: null,
          cachedInputTokens: null,
          latencyMs: Date.now() - tracker.startedAtMs,
          timeToFirstTokenMs: null,
          finishReason: "data_only",
          safetyStatus: "ok",
          providerRegion: null,
          retryCount: 0,
          rawUsageAvailable: false,
        },
        citationCount: params.citationCount ?? 0,
        responseCharacterCount: params.responseCharacterCount ?? 0,
        validation: {
          structuredOutputParsed: true,
          noProviderBrandingLeak: true,
          noPaymentAction: true,
          noEvidenceModified: true,
        },
      });
    } else {
      await tracker.fail({
        errorCategory: params.errorCategory ?? "unknown",
        safeErrorCode: params.safeErrorCode ?? "ai_data_only_failed",
      });
    }
    return { aiRequestId: tracker.aiRequestId };
  }
}

let singleton: MgeAiOrchestrator | null = null;

export function getMgeOrchestrator(): MgeAiOrchestrator {
  if (!singleton) singleton = new MgeAiOrchestrator();
  return singleton;
}
