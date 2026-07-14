import { estimateSpokenDurationSeconds } from "@/lib/duration";
import type { TTSGenerateInput, TTSGenerateResult, TTSProvider } from "@/lib/tts/types";

/** Minimal valid silent-ish MP3 frame sequence for preview/testing */
function buildMockMp3(durationMs: number): Buffer {
  // MPEG frame header for Layer III, 44.1kHz, mono — repeated to approximate duration
  const frame = Buffer.from([
    0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
  const framesNeeded = Math.max(30, Math.ceil(durationMs / 26));
  return Buffer.concat(Array.from({ length: framesNeeded }, () => frame));
}

export class MockTTSProvider implements TTSProvider {
  async generate(input: TTSGenerateInput): Promise<TTSGenerateResult> {
    const seconds = estimateSpokenDurationSeconds(input.text);
    const durationMs = Math.max(1000, Math.round(seconds * 1000));
    return {
      audioBuffer: buildMockMp3(durationMs),
      durationMs,
      mock: true,
      estimatedCost: 0,
      contentType: "audio/mpeg",
    };
  }

  async listVoices() {
    return [
      { id: "mock-parentledger-calm", name: "ParentLedger Calm (Mock)" },
      { id: "mock-parentledger-warm", name: "ParentLedger Warm (Mock)" },
      { id: "21m00Tcm4TlvDq8ikWAM", name: "Rachel (ElevenLabs default id)" },
    ];
  }
}
