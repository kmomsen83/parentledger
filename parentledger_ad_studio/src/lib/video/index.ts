import { shouldMockVeo } from "@/lib/env";
import type { VideoGenerationProvider } from "@/lib/video/types";
import { MockVideoGenerationProvider } from "@/lib/video/mock-provider";
import { GoogleVeoProvider } from "@/lib/video/veo-provider";

let cached: VideoGenerationProvider | null = null;

export function getVideoGenerationProvider(): VideoGenerationProvider {
  if (cached) return cached;
  cached = shouldMockVeo() ? new MockVideoGenerationProvider() : new GoogleVeoProvider();
  return cached;
}

export function resetVideoGenerationProvider() {
  cached = null;
}

/** Future engines implement VideoGenerationProvider and register here. */
export type SupportedVideoEngine = "GOOGLE_VEO" | "MOCK" | "RUNWAY" | "PIKA" | "LUMA";

export function createVideoEngine(engine: SupportedVideoEngine): VideoGenerationProvider {
  switch (engine) {
    case "GOOGLE_VEO":
      return new GoogleVeoProvider();
    case "MOCK":
      return new MockVideoGenerationProvider();
    case "RUNWAY":
    case "PIKA":
    case "LUMA":
      // Interfaces reserved — fall back to mock until credentials + adapters ship.
      return new MockVideoGenerationProvider();
    default:
      return new MockVideoGenerationProvider();
  }
}
