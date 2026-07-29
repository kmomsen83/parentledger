/**
 * Gemini provider adapter (current temporary underlying model for Ryno / MGE).
 * Uses Google Generative AI API today; Vertex path can replace this adapter later
 * without changing callables or user-facing branding.
 */
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { HttpsError } from "firebase-functions/v2/https";

import type {
  AiGenerateRequest,
  AiProvider,
  AiProviderGenerateResult,
  AiProviderMetadata,
} from "./types";

/** Fast default for chat / Ryno (Google AI Studio). */
export const GEMINI_MODEL_ID = "gemini-3.1-flash-lite";
/** Higher-quality model for long hearing-prep synthesis. */
export const GEMINI_MODEL_QUALITY_ID = "gemini-3.5-flash";
export const GEMINI_PROVIDER_NAME = "gemini";
export const GEMINI_REGION = "global";

function getGeminiKey(): string {
  // 2nd gen Cloud Functions inject Secret Manager values as process.env.
  // functions.config() is unavailable in v2 and must not be called.
  const key = (process.env.GEMINI_API_KEY || process.env.GEMINI_KEY || "").trim();
  if (!key) {
    throw new HttpsError(
      "failed-precondition",
      "AI is not configured on the server yet."
    );
  }
  return key;
}

/** Reuse the SDK client across warm invocations (avoids per-request setup). */
let cachedGenAI: GoogleGenerativeAI | null = null;
let cachedGenAIKey: string | null = null;

function getGenAI(): GoogleGenerativeAI {
  const key = getGeminiKey();
  if (!cachedGenAI || cachedGenAIKey !== key) {
    cachedGenAI = new GoogleGenerativeAI(key);
    cachedGenAIKey = key;
  }
  return cachedGenAI;
}

function estimateTokensFromChars(chars: number): number {
  // Rough heuristic when usage metadata is absent (~4 chars/token).
  return Math.max(1, Math.ceil(chars / 4));
}

function extractUsage(response: {
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    totalTokenCount?: number;
  };
}): {
  input: number | null;
  output: number | null;
  cached: number | null;
  available: boolean;
} {
  const u = response.usageMetadata;
  if (!u) {
    return { input: null, output: null, cached: null, available: false };
  }
  return {
    input: typeof u.promptTokenCount === "number" ? u.promptTokenCount : null,
    output: typeof u.candidatesTokenCount === "number" ? u.candidatesTokenCount : null,
    cached:
      typeof u.cachedContentTokenCount === "number" ? u.cachedContentTokenCount : null,
    available: true,
  };
}

export class GeminiProvider implements AiProvider {
  readonly providerName = GEMINI_PROVIDER_NAME;
  readonly modelName = GEMINI_MODEL_ID;
  readonly region = GEMINI_REGION;

  async generate(request: AiGenerateRequest): Promise<AiProviderGenerateResult> {
    const started = Date.now();
    const genAI = getGenAI();

    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0.2,
      maxOutputTokens: request.maxOutputTokens ?? 1024,
    };
    if (request.responseMimeType) {
      generationConfig.responseMimeType = request.responseMimeType;
    }
    if (request.responseSchema) {
      generationConfig.responseSchema = request.responseSchema;
    }

    const modelId = (request.model || this.modelName).trim() || this.modelName;
    const model = genAI.getGenerativeModel({
      model: modelId,
      generationConfig: generationConfig as never,
      ...(request.systemInstruction
        ? { systemInstruction: request.systemInstruction }
        : {}),
    });

    try {
      const images = (request.inlineImages ?? []).filter(
        (img) =>
          img &&
          typeof img.base64 === "string" &&
          img.base64.length > 0 &&
          typeof img.mimeType === "string"
      );
      const content =
        images.length === 0
          ? request.prompt
          : ([
              { text: request.prompt },
              ...images.map((img) => ({
                inlineData: {
                  mimeType: img.mimeType,
                  data: img.base64,
                },
              })),
            ] as never);
      const res = await model.generateContent(content);
      const text = res.response.text();
      const usage = extractUsage(res.response as never);
      const latencyMs = Date.now() - started;
      const inputTokens =
        usage.input ??
        estimateTokensFromChars(
          request.prompt.length + images.reduce((n, i) => n + i.base64.length, 0)
        );
      const outputTokens = usage.output ?? estimateTokensFromChars(text.length);

      const metadata: AiProviderMetadata = {
        providerName: this.providerName,
        modelName: modelId,
        providerRequestId: null,
        inputTokens,
        outputTokens,
        cachedInputTokens: usage.cached,
        latencyMs,
        timeToFirstTokenMs: null,
        finishReason: null,
        safetyStatus: "ok",
        providerRegion: this.region,
        retryCount: 0,
        rawUsageAvailable: usage.available,
      };

      return { text, metadata };
    } catch (e) {
      const latencyMs = Date.now() - started;
      const err = e instanceof Error ? e : new Error(String(e));
      (err as Error & { aiLatencyMs?: number }).aiLatencyMs = latencyMs;
      throw err;
    }
  }
}

/** Re-export SchemaType so callables don't import the SDK directly. */
export { SchemaType };
