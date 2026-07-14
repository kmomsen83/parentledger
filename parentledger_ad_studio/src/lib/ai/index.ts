import { shouldMockAI } from "@/lib/env";
import { MockAIProvider } from "@/lib/ai/mock-provider";
import { OpenAIProvider } from "@/lib/ai/openai-provider";
import type { AIProvider } from "@/lib/ai/types";

export function getAIProvider(): AIProvider {
  if (shouldMockAI()) return new MockAIProvider();
  return new OpenAIProvider();
}
