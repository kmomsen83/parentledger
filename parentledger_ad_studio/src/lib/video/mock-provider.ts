import type {
  VideoDownloadResult,
  VideoGenerationCreateInput,
  VideoGenerationCreateResult,
  VideoGenerationProvider,
  VideoGenerationStatusResult,
} from "@/lib/video/types";
import { getEnv } from "@/lib/env";
import { estimateVeoCostUsd } from "@/lib/video/cost";
import { generateSecureToken } from "@/lib/password";

type MockJob = {
  id: string;
  prompt: string;
  durationSeconds: number;
  createdAt: number;
  canceled?: boolean;
  failed?: boolean;
};

const jobs = new Map<string, MockJob>();

/** Deterministic colored MP4-like placeholder bytes are heavy; store a tiny valid-ish MP4 header + metadata sidecar approach via raw bytes marked as video/mp4. */
function buildPlaceholderMp4(durationSeconds: number, label: string): Buffer {
  // Minimal ISO BMFF-ish stub so FFmpeg/Remotion can be handed a file;
  // mock downloads are also written as .mp4 with a clear ASCII marker for tests.
  const header = Buffer.from(
    [
      "MOCK_VEO_CLIP",
      `duration=${durationSeconds}`,
      `label=${label.slice(0, 80)}`,
      "format=placeholder",
    ].join("\n"),
    "utf8",
  );
  // Pad so size looks non-trivial for UI/file size displays.
  const pad = Buffer.alloc(Math.max(2048, Math.floor(durationSeconds * 400)));
  return Buffer.concat([header, pad]);
}

export class MockVideoGenerationProvider implements VideoGenerationProvider {
  readonly name = "MOCK";

  async createVideoGeneration(
    input: VideoGenerationCreateInput,
  ): Promise<VideoGenerationCreateResult> {
    const id = `mock-veo-${generateSecureToken(12)}`;
    jobs.set(id, {
      id,
      prompt: input.prompt,
      durationSeconds: input.durationSeconds,
      createdAt: Date.now(),
    });
    return {
      providerRequestId: id,
      status: "QUEUED",
      estimatedCostUsd: 0,
      provider: this.name,
      model: "mock-veo",
    };
  }

  async getGenerationStatus(providerRequestId: string): Promise<VideoGenerationStatusResult> {
    const job = jobs.get(providerRequestId);
    if (!job) {
      return {
        providerRequestId,
        status: "FAILED",
        progress: 0,
        errorMessage: "Unknown mock generation id",
      };
    }
    if (job.canceled) {
      return { providerRequestId, status: "CANCELED", progress: 0 };
    }
    if (job.failed) {
      return {
        providerRequestId,
        status: "FAILED",
        progress: 0.4,
        errorMessage: "Simulated generation failure",
      };
    }
    const elapsed = Date.now() - job.createdAt;
    if (elapsed < 800) {
      return { providerRequestId, status: "QUEUED", progress: 0.05 };
    }
    if (elapsed < 2200) {
      return { providerRequestId, status: "GENERATING", progress: 0.45 };
    }
    if (elapsed < 3200) {
      return { providerRequestId, status: "RENDERING_AI_VIDEO", progress: 0.75 };
    }
    return {
      providerRequestId,
      status: "READY",
      progress: 1,
      downloadUri: `mock://clip/${providerRequestId}`,
      durationSeconds: job.durationSeconds,
      seed: "mock-seed",
    };
  }

  async downloadGeneratedVideo(
    providerRequestId: string,
    downloadUri?: string,
  ): Promise<VideoDownloadResult> {
    void downloadUri;
    const job = jobs.get(providerRequestId);
    const duration = job?.durationSeconds ?? 4;
    return {
      bytes: buildPlaceholderMp4(duration, job?.prompt || providerRequestId),
      mimeType: "video/mp4",
      extension: ".mp4",
      width: 1080,
      height: 1920,
      durationMs: Math.round(duration * 1000),
    };
  }

  async cancelGeneration(providerRequestId: string): Promise<void> {
    const job = jobs.get(providerRequestId);
    if (job) job.canceled = true;
  }
}

export function estimateMockReadyMs(): number {
  return 3200;
}

void getEnv;
void estimateVeoCostUsd;
