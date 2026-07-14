import {
  AdConcept,
  adConceptsResponseSchema,
  CreateAdWizardInput,
  scriptRevisionRequestSchema,
  scriptRevisionResponseSchema,
} from "@/lib/schemas";
import type { z } from "zod";

export type GenerateConceptsInput = CreateAdWizardInput & {
  enabledFeatures: string[];
  cta: string;
  disclaimer: string;
  maxWords: number;
};

export type ReviseScriptInput = z.infer<typeof scriptRevisionRequestSchema>;

export interface AIProvider {
  generateAdConcepts(input: GenerateConceptsInput): Promise<AdConcept[]>;
  reviseScript(input: ReviseScriptInput): Promise<z.infer<typeof scriptRevisionResponseSchema>>;
  generateHooks(input: { painPoint: string; tone: string; count?: number }): Promise<string[]>;
  generateCaptions(input: { script: string; platform: string }): Promise<string>;
  generateHashtags(input: { painPoint: string; platform: string }): Promise<string[]>;
  checkMarketingClaims(text: string): Promise<string[]>;
  estimateDuration(script: string, tone: string): Promise<number>;
  recommendMediaSequence(input: {
    format: string;
    mediaDescriptions: string[];
  }): Promise<string[]>;
}

export { adConceptsResponseSchema, scriptRevisionResponseSchema };
