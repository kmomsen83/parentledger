/**
 * Provider-neutral structured AI interface for LegalTech modules.
 * Adapts the existing Gemini-backed AiProvider without changing production callables.
 */

import type { AiProvider } from "../ai/types";
import {
  parseAndValidate,
  SimpleObjectSchema,
  SchemaValidationStatus,
} from "./json_schema_validate";
import { applySecurityPreamble, SECURITY_PREAMBLE_VERSION } from "./security_preamble";

export interface StructuredAiGenerateRequest {
  systemPrompt: string;
  /** Merged into user prompt as JSON for the model. */
  input: Record<string, unknown>;
  schema: SimpleObjectSchema;
  promptVersion: string;
  timeoutMs: number;
  idempotencyKey: string;
  /** When true, prepend shared SECURITY preamble if placeholder present or force-append. */
  applySecurityPreamble?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  model?: string;
}

export interface StructuredAiGenerateResult<T = Record<string, unknown>> {
  data: T;
  provider: string;
  model: string;
  modelVersion: string;
  promptVersion: string;
  securityPreambleVersion: string;
  idempotencyKey: string;
  tokenUsage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
  validationStatus: SchemaValidationStatus;
  rawText: string;
}

export interface StructuredAiProvider {
  generateStructured<T extends Record<string, unknown> = Record<string, unknown>>(
    request: StructuredAiGenerateRequest
  ): Promise<StructuredAiGenerateResult<T>>;
}

/**
 * Adapter over existing AiProvider.generate.
 * Callers must enforce authz / App Check / case access before invoking.
 */
export class GeminiStructuredAiProvider implements StructuredAiProvider {
  constructor(private readonly provider: AiProvider) {}

  async generateStructured<T extends Record<string, unknown> = Record<string, unknown>>(
    request: StructuredAiGenerateRequest
  ): Promise<StructuredAiGenerateResult<T>> {
    let system = request.systemPrompt;
    if (request.applySecurityPreamble !== false) {
      if (system.includes("{{SECURITY_PREAMBLE}}")) {
        system = applySecurityPreamble(system);
      } else if (!system.includes("SECURITY, PRIVACY, EVIDENCE")) {
        system = `${applySecurityPreamble("{{SECURITY_PREAMBLE}}")}\n\n${system}`;
      }
    }

    const userPrompt = JSON.stringify({
      input: request.input,
      idempotencyKey: request.idempotencyKey,
      promptVersion: request.promptVersion,
    });

    const timeoutMs = Math.max(1_000, Math.min(request.timeoutMs || 45_000, 120_000));
    const result = await Promise.race([
      this.provider.generate({
        prompt: userPrompt,
        systemInstruction: system,
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? 4096,
        responseMimeType: "application/json",
        model: request.model,
      }),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("structured_ai_timeout")), timeoutMs);
      }),
    ]);

    const validated = parseAndValidate(result.text, request.schema);
    if (validated.status !== "valid" || !validated.data) {
      return {
        data: {} as T,
        provider: String(result.metadata.providerName),
        model: result.metadata.modelName,
        modelVersion: result.metadata.modelName,
        promptVersion: request.promptVersion,
        securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
        idempotencyKey: request.idempotencyKey,
        tokenUsage: {
          inputTokens: result.metadata.inputTokens ?? undefined,
          outputTokens: result.metadata.outputTokens ?? undefined,
        },
        validationStatus: "rejected",
        rawText: result.text,
      };
    }

    return {
      data: validated.data as T,
      provider: String(result.metadata.providerName),
      model: result.metadata.modelName,
      modelVersion: result.metadata.modelName,
      promptVersion: request.promptVersion,
      securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
      idempotencyKey: request.idempotencyKey,
      tokenUsage: {
        inputTokens: result.metadata.inputTokens ?? undefined,
        outputTokens: result.metadata.outputTokens ?? undefined,
      },
      validationStatus: "valid",
      rawText: result.text,
    };
  }
}
