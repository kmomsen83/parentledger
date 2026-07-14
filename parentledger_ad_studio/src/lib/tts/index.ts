import { shouldMockTTS } from "@/lib/env";
import { ElevenLabsTTSProvider } from "@/lib/tts/elevenlabs-provider";
import { MockTTSProvider } from "@/lib/tts/mock-provider";
import type { TTSProvider } from "@/lib/tts/types";

export function getTTSProvider(): TTSProvider {
  if (shouldMockTTS()) return new MockTTSProvider();
  return new ElevenLabsTTSProvider();
}
