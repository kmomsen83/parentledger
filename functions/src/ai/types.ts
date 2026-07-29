/**
 * Canonical AI observability types for Ryno / MGE AI.
 * Provider names are internal-only — never expose to parent/attorney UIs.
 */

export const AI_FEATURE_TYPES = [
  "assistantChat",
  "evidenceSearch",
  "timelineSummary",
  "courtSummary",
  "courtExportSupport",
  "parentingOrderAnalysis",
  "documentSummary",
  "receiptExtraction",
  "duplicateReceiptDetection",
  "expenseClassification",
  "messageRewrite",
  "proposalSummary",
  "exchangeSummary",
  "paymentExplanation",
  "attorneyCaseSummary",
  "hearingPrep",
  "missingDocumentationReview",
  "notificationSummary",
  "fairnessAnalysis",
  "messageClassification",
  "complianceScan",
  "violationDetection",
  "other",
] as const;

export type AiFeatureType = (typeof AI_FEATURE_TYPES)[number] | string;

export const AI_REQUEST_STATUSES = [
  "queued",
  "retrievingSources",
  "processing",
  "streaming",
  "completed",
  "completedWithWarnings",
  "failed",
  "timedOut",
  "rateLimited",
  "blockedBySafety",
  "cancelled",
  "fallbackCompleted",
] as const;

export type AiRequestStatus = (typeof AI_REQUEST_STATUSES)[number];

export const AI_ERROR_CATEGORIES = [
  "authentication",
  "authorization",
  "invalidRequest",
  "providerUnavailable",
  "providerRateLimit",
  "providerTimeout",
  "providerSafetyBlock",
  "retrievalFailure",
  "citationFailure",
  "malformedResponse",
  "documentProcessingFailure",
  "receiptProcessingFailure",
  "networkFailure",
  "configurationFailure",
  "unknown",
] as const;

export type AiErrorCategory = (typeof AI_ERROR_CATEGORIES)[number];

export const AI_ROUTING_REASONS = [
  "defaultProvider",
  "featureOptimized",
  "longContextRequired",
  "documentAnalysisRequired",
  "receiptVisionRequired",
  "lowerLatencyPreferred",
  "lowerCostPreferred",
  "primaryProviderUnavailable",
  "safetyFallback",
  "administratorOverride",
  "experimentVariant",
  "dataOnlyNoModel",
  "stubUnavailable",
] as const;

export type AiRoutingReason = (typeof AI_ROUTING_REASONS)[number];

export type AiProviderName = "gemini" | "gemini_vertex" | "none" | "stub" | string;

export interface AiProviderMetadata {
  providerName: AiProviderName;
  modelName: string;
  providerRequestId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  latencyMs: number;
  timeToFirstTokenMs: number | null;
  finishReason: string | null;
  safetyStatus: string | null;
  providerRegion: string | null;
  retryCount: number;
  rawUsageAvailable: boolean;
}

export interface AiProviderGenerateResult {
  text: string;
  metadata: AiProviderMetadata;
}

export interface AiInlineImage {
  mimeType: string;
  /** Raw base64 (no data: prefix). */
  base64: string;
}

export interface AiGenerateRequest {
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "text/plain" | "application/json";
  /** Opaque JSON schema for providers that support structured output. */
  responseSchema?: unknown;
  /** Optional per-request model override (defaults to provider model). */
  model?: string;
  /** Optional images for multimodal receipt / document review. */
  inlineImages?: AiInlineImage[];
}

export interface AiProvider {
  readonly providerName: AiProviderName;
  readonly modelName: string;
  readonly region: string | null;
  generate(request: AiGenerateRequest): Promise<AiProviderGenerateResult>;
}

export interface AiValidationFlags {
  citationsPresent: boolean | null;
  citationIdsAuthorized: boolean | null;
  structuredOutputParsed: boolean | null;
  familyScopeOk: boolean | null;
  childScopeOk: boolean | null;
  attorneyScopeOk: boolean | null;
  noProviderBrandingLeak: boolean | null;
  noProhibitedLegalConclusion: boolean | null;
  noPaymentAction: boolean | null;
  noEvidenceModified: boolean | null;
}

export interface AiOrchestrationContext {
  requestingUserId: string;
  requestingRole: string;
  familyId?: string | null;
  attorneyAccessId?: string | null;
  firmId?: string | null;
  featureType: AiFeatureType;
  operationType: string;
  environment?: string;
  appVersion?: string | null;
  platform?: string | null;
  featureFlagVariant?: string | null;
  citationsRequired?: boolean;
  retrievalRequired?: boolean;
  streaming?: boolean;
}

export const ORCHESTRATION_VERSION = "mge-orchestrator-v1";
export const PROMPT_TEMPLATE_VERSION = "prompts-v1";
export const SAFETY_POLICY_VERSION = "safety-v1";
export const RETRIEVAL_VERSION = "retrieval-v1";
export const AI_SCHEMA_VERSION = 1;

/** User-facing failure copy — never include provider details. */
export const RYNO_USER_ERROR =
  "Ryno couldn’t complete that request right now. Please try again.";
