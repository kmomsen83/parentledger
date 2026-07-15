import { getEnv } from "@/lib/env";
import { estimateVeoCostUsd } from "@/lib/video/cost";
import { logger } from "@/lib/logger";
import type {
  VideoDownloadResult,
  VideoGenerationCreateInput,
  VideoGenerationCreateResult,
  VideoGenerationProvider,
  VideoGenerationStatusResult,
} from "@/lib/video/types";
import { MockVideoGenerationProvider } from "@/lib/video/mock-provider";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Google Veo via Gemini API long-running video generation.
 * Falls back to mock behavior on transport/auth failures so the app never hard-crashes.
 */
export class GoogleVeoProvider implements VideoGenerationProvider {
  readonly name = "GOOGLE_VEO";
  private fallback = new MockVideoGenerationProvider();

  private apiKey() {
    return getEnv().GOOGLE_API_KEY;
  }

  private model() {
    return getEnv().GOOGLE_VEO_MODEL;
  }

  async createVideoGeneration(
    input: VideoGenerationCreateInput,
  ): Promise<VideoGenerationCreateResult> {
    const env = getEnv();
    if (!env.GOOGLE_API_KEY) {
      return this.fallback.createVideoGeneration(input);
    }

    try {
      const res = await fetch(
        `${BASE}/models/${encodeURIComponent(this.model())}:predictLongRunning`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.apiKey(),
          },
          body: JSON.stringify({
            instances: [
              {
                prompt: input.prompt,
              },
            ],
            parameters: {
              aspectRatio: input.aspectRatio === "16:9" ? "16:9" : "9:16",
              negativePrompt: input.negativePrompt,
              ...(input.durationSeconds
                ? { durationSeconds: Math.round(input.durationSeconds) }
                : {}),
            },
          }),
        },
      );

      if (!res.ok) {
        const text = await res.text();
        logger.error("Veo create failed; using mock", { status: res.status, text: text.slice(0, 300) });
        return this.fallback.createVideoGeneration(input);
      }

      const json = (await res.json()) as { name?: string };
      if (!json.name) {
        return this.fallback.createVideoGeneration(input);
      }

      return {
        providerRequestId: json.name,
        status: "QUEUED",
        estimatedCostUsd: estimateVeoCostUsd(input.durationSeconds),
        provider: this.name,
        model: this.model(),
      };
    } catch (error) {
      logger.error("Veo create exception; using mock", {
        error: error instanceof Error ? error.message : "unknown",
      });
      return this.fallback.createVideoGeneration(input);
    }
  }

  async getGenerationStatus(providerRequestId: string): Promise<VideoGenerationStatusResult> {
    if (providerRequestId.startsWith("mock-veo-")) {
      return this.fallback.getGenerationStatus(providerRequestId);
    }

    try {
      const res = await fetch(`${BASE}/${providerRequestId}`, {
        headers: { "x-goog-api-key": this.apiKey() },
      });
      if (!res.ok) {
        return {
          providerRequestId,
          status: "FAILED",
          progress: 0,
          errorMessage: `Veo status HTTP ${res.status}`,
        };
      }
      const json = (await res.json()) as {
        done?: boolean;
        error?: { message?: string };
        metadata?: { progress?: number };
        response?: {
          generateVideoResponse?: {
            generatedSamples?: Array<{ video?: { uri?: string } }>;
          };
        };
      };

      if (json.error?.message) {
        return {
          providerRequestId,
          status: "FAILED",
          progress: 0,
          errorMessage: json.error.message,
        };
      }

      if (!json.done) {
        const progress = Math.min(0.9, Math.max(0.1, Number(json.metadata?.progress ?? 0.35)));
        return {
          providerRequestId,
          status: progress > 0.6 ? "RENDERING_AI_VIDEO" : "GENERATING",
          progress,
        };
      }

      const uri =
        json.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ||
        undefined;
      if (!uri) {
        return {
          providerRequestId,
          status: "FAILED",
          progress: 1,
          errorMessage: "Veo completed without a downloadable video URI",
        };
      }

      return {
        providerRequestId,
        status: "READY",
        progress: 1,
        downloadUri: uri,
      };
    } catch (error) {
      return {
        providerRequestId,
        status: "FAILED",
        progress: 0,
        errorMessage: error instanceof Error ? error.message : "Veo status failed",
      };
    }
  }

  async downloadGeneratedVideo(
    providerRequestId: string,
    downloadUri?: string,
  ): Promise<VideoDownloadResult> {
    if (providerRequestId.startsWith("mock-veo-") || downloadUri?.startsWith("mock://")) {
      return this.fallback.downloadGeneratedVideo(providerRequestId, downloadUri);
    }
    if (!downloadUri) {
      throw new Error("Missing Veo download URI");
    }
    const res = await fetch(downloadUri, {
      headers: { "x-goog-api-key": this.apiKey() },
      redirect: "follow",
    });
    if (!res.ok) {
      throw new Error(`Veo download failed (${res.status})`);
    }
    const ab = await res.arrayBuffer();
    return {
      bytes: Buffer.from(ab),
      mimeType: res.headers.get("content-type") || "video/mp4",
      extension: ".mp4",
      width: 1080,
      height: 1920,
    };
  }

  async cancelGeneration(providerRequestId: string): Promise<void> {
    if (providerRequestId.startsWith("mock-veo-")) {
      await this.fallback.cancelGeneration(providerRequestId);
      return;
    }
    // Gemini long-running cancel is best-effort; mark local job canceled by caller.
    try {
      await fetch(`${BASE}/${providerRequestId}:cancel`, {
        method: "POST",
        headers: { "x-goog-api-key": this.apiKey() },
      });
    } catch {
      // ignore — caller still marks DB row canceled
    }
  }
}
