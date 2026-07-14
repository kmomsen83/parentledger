import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { MockTTSProvider } from "@/lib/tts/mock-provider";
import type { TTSGenerateInput, TTSGenerateResult, TTSProvider } from "@/lib/tts/types";
import { probeAudioDurationMs } from "@/lib/media/ffmpeg";

export class ElevenLabsTTSProvider implements TTSProvider {
  private fallback = new MockTTSProvider();

  async generate(input: TTSGenerateInput): Promise<TTSGenerateResult> {
    const env = getEnv();
    try {
      const response = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${input.voiceId}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "xi-api-key": env.ELEVENLABS_API_KEY,
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: input.text,
            model_id: input.modelId || env.ELEVENLABS_MODEL_ID,
            voice_settings: {
              stability: input.stability ?? 0.45,
              similarity_boost: input.similarity ?? 0.75,
              style: input.style ?? 0.2,
              use_speaker_boost: input.speakerBoost ?? true,
            },
          }),
        },
      );

      if (!response.ok) {
        const body = await response.text();
        throw new Error(`ElevenLabs error ${response.status}: ${body.slice(0, 200)}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = Buffer.from(arrayBuffer);
      const durationMs = await probeAudioDurationMs(audioBuffer);
      const charCount = input.text.length;
      const estimatedCost = Number(((charCount / 1000) * 0.3).toFixed(4));

      return {
        audioBuffer,
        durationMs,
        mock: false,
        estimatedCost,
        contentType: "audio/mpeg",
      };
    } catch (error) {
      logger.error("ElevenLabs TTS failed; using mock", {
        error: error instanceof Error ? error.message : "unknown",
      });
      return this.fallback.generate(input);
    }
  }

  async listVoices() {
    const env = getEnv();
    try {
      const response = await fetch("https://api.elevenlabs.io/v1/voices", {
        headers: { "xi-api-key": env.ELEVENLABS_API_KEY },
      });
      if (!response.ok) throw new Error("Failed to list voices");
      const data = (await response.json()) as {
        voices: Array<{ voice_id: string; name: string; preview_url?: string }>;
      };
      return data.voices.map((v) => ({
        id: v.voice_id,
        name: v.name,
        previewUrl: v.preview_url,
      }));
    } catch {
      return this.fallback.listVoices();
    }
  }
}
