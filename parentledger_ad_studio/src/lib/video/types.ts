export type VideoGenerationCreateInput = {
  prompt: string;
  negativePrompt?: string;
  durationSeconds: number;
  aspectRatio?: "9:16" | "16:9" | "1:1";
  resolution?: string;
  seed?: string;
};

export type VideoGenerationCreateResult = {
  providerRequestId: string;
  status: "QUEUED" | "GENERATING";
  estimatedCostUsd: number;
  provider: string;
  model: string;
};

export type VideoGenerationStatusResult = {
  providerRequestId: string;
  status: "QUEUED" | "GENERATING" | "RENDERING_AI_VIDEO" | "READY" | "FAILED" | "CANCELED";
  progress: number;
  errorMessage?: string;
  downloadUri?: string;
  durationSeconds?: number;
  seed?: string;
};

export type VideoDownloadResult = {
  bytes: Buffer;
  mimeType: string;
  extension: string;
  width?: number;
  height?: number;
  durationMs?: number;
};

/**
 * Provider abstraction for AI video engines (Google Veo now;
 * Runway / Pika / Luma later — add a class, no business-logic rewrite).
 */
export interface VideoGenerationProvider {
  readonly name: string;
  createVideoGeneration(input: VideoGenerationCreateInput): Promise<VideoGenerationCreateResult>;
  getGenerationStatus(providerRequestId: string): Promise<VideoGenerationStatusResult>;
  downloadGeneratedVideo(providerRequestId: string, downloadUri?: string): Promise<VideoDownloadResult>;
  cancelGeneration(providerRequestId: string): Promise<void>;
}
