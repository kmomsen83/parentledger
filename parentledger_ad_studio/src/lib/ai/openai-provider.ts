import OpenAI from "openai";
import { getEnv } from "@/lib/env";
import { estimateSpokenDurationSeconds } from "@/lib/duration";
import {
  CONCEPT_USER_PROMPT_V1,
  fillTemplate,
  REVISION_PROMPT_V1,
  SYSTEM_PROMPT_V1,
} from "@/lib/ai/prompts";
import {
  adConceptsResponseSchema,
  scriptRevisionResponseSchema,
  type AdConcept,
} from "@/lib/schemas";
import type { AIProvider, GenerateConceptsInput, ReviseScriptInput } from "@/lib/ai/types";
import { MockAIProvider } from "@/lib/ai/mock-provider";
import { logger } from "@/lib/logger";
import { z } from "zod";

const hooksSchema = z.object({ hooks: z.array(z.string().min(2)).min(1) });
const captionSchema = z.object({ caption: z.string().min(2) });
const hashtagsSchema = z.object({ hashtags: z.array(z.string().min(1)).min(1) });
const claimsSchema = z.object({ findings: z.array(z.string()) });
const mediaSeqSchema = z.object({ order: z.array(z.string()) });

export class OpenAIProvider implements AIProvider {
  private client: OpenAI;
  private model: string;
  private fallback = new MockAIProvider();

  constructor() {
    const env = getEnv();
    this.client = new OpenAI({ apiKey: env.OPENAI_API_KEY });
    this.model = env.OPENAI_MODEL;
  }

  private async responsesJson(system: string, user: string): Promise<string> {
    const response = await this.client.responses.create({
      model: this.model,
      input: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      text: { format: { type: "json_object" } },
    });
    const text = response.output_text;
    if (!text) throw new Error("Empty OpenAI response");
    return text;
  }

  private async parseJsonWithRetry<T>(
    schema: z.ZodType<T>,
    system: string,
    user: string,
  ): Promise<T> {
    const raw = await this.responsesJson(system, user);
    try {
      return schema.parse(JSON.parse(raw));
    } catch {
      const repaired = await this.responsesJson(
        system,
        `Your previous JSON failed schema validation. Return corrected JSON only.\n\nPrevious:\n${raw}`,
      );
      return schema.parse(JSON.parse(repaired));
    }
  }

  async generateAdConcepts(input: GenerateConceptsInput): Promise<AdConcept[]> {
    const user = fillTemplate(CONCEPT_USER_PROMPT_V1, {
      campaignGoal: input.campaignGoal,
      platform: input.platform,
      durationSeconds: input.durationSeconds,
      maxWords: input.maxWords,
      audience: input.customAudience || input.audience,
      painPoint: input.painPoint,
      creativeFormat: input.creativeFormat,
      tone: input.tone,
      enabledFeatures: input.enabledFeatures.join(", "),
      cta: input.cta,
      disclaimer: input.disclaimer,
    });

    try {
      const parsed = await this.parseJsonWithRetry(
        adConceptsResponseSchema,
        SYSTEM_PROMPT_V1,
        user,
      );
      return parsed.concepts;
    } catch (error) {
      logger.error("OpenAI concept generation failed; using mock", {
        error: error instanceof Error ? error.message : "unknown",
      });
      return this.fallback.generateAdConcepts(input);
    }
  }

  async reviseScript(input: ReviseScriptInput) {
    const user = fillTemplate(REVISION_PROMPT_V1, {
      action: input.action,
      durationSeconds: input.durationSeconds,
      tone: input.tone,
      enabledFeatures: input.enabledFeatures.join(", "),
      hook: input.hook,
      voiceoverScript: input.voiceoverScript,
      cta: input.cta ?? "",
      socialCaption: input.socialCaption ?? "",
      hashtags: (input.hashtags ?? []).join(" "),
    });
    try {
      return await this.parseJsonWithRetry(
        scriptRevisionResponseSchema,
        SYSTEM_PROMPT_V1,
        user,
      );
    } catch {
      return this.fallback.reviseScript(input);
    }
  }

  async generateHooks(input: { painPoint: string; tone: string; count?: number }) {
    const count = input.count ?? 5;
    try {
      const parsed = await this.parseJsonWithRetry(
        hooksSchema,
        SYSTEM_PROMPT_V1,
        `Generate ${count} distinct first-screen hooks for pain point "${input.painPoint}" in a ${input.tone} tone. Return JSON { "hooks": string[] }. Avoid "Are you tired of…" and company intros.`,
      );
      return parsed.hooks.slice(0, count);
    } catch {
      return this.fallback.generateHooks(input);
    }
  }

  async generateCaptions(input: { script: string; platform: string }) {
    try {
      const parsed = await this.parseJsonWithRetry(
        captionSchema,
        SYSTEM_PROMPT_V1,
        `Write one social caption for ${input.platform} based on this voiceover:\n${input.script}\nReturn JSON { "caption": string }.`,
      );
      return parsed.caption;
    } catch {
      return this.fallback.generateCaptions(input);
    }
  }

  async generateHashtags(input: { painPoint: string; platform: string }) {
    try {
      const parsed = await this.parseJsonWithRetry(
        hashtagsSchema,
        SYSTEM_PROMPT_V1,
        `Suggest 5–8 hashtags for a ${input.platform} ParentLedger ad about "${input.painPoint}". Return JSON { "hashtags": string[] }.`,
      );
      return parsed.hashtags;
    } catch {
      return this.fallback.generateHashtags(input);
    }
  }

  async checkMarketingClaims(text: string) {
    try {
      const parsed = await this.parseJsonWithRetry(
        claimsSchema,
        SYSTEM_PROMPT_V1,
        `List compliance issues in this ad copy as short strings. Focus on legal promises, fake stats, invented features, PII, or aggressive accusations.\n\nText:\n${text}\n\nReturn JSON { "findings": string[] }. Empty array if clean.`,
      );
      return parsed.findings;
    } catch {
      return this.fallback.checkMarketingClaims(text);
    }
  }

  async estimateDuration(script: string, tone: string) {
    return estimateSpokenDurationSeconds(script, tone);
  }

  async recommendMediaSequence(input: { format: string; mediaDescriptions: string[] }) {
    if (input.mediaDescriptions.length === 0) return [];
    try {
      const parsed = await this.parseJsonWithRetry(
        mediaSeqSchema,
        SYSTEM_PROMPT_V1,
        `Recommend media order for creative format ${input.format}. Descriptions:\n${input.mediaDescriptions.map((d, i) => `${i + 1}. ${d}`).join("\n")}\nReturn JSON { "order": string[] } using the same description strings.`,
      );
      return parsed.order;
    } catch {
      return this.fallback.recommendMediaSequence(input);
    }
  }
}
