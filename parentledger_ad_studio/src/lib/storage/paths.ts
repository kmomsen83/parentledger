import { randomUUID } from "node:crypto";

function safeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

/** Organized object paths for Supabase / local storage. */
export const storagePaths = {
  veo(userId: string, projectId: string, sceneId: string, ext = ".mp4") {
    const extension = ext.startsWith(".") ? ext : `.${ext}`;
    return `users/${userId}/projects/${projectId}/veo/${sceneId}${extension}`;
  },

  voiceover(userId: string, projectId: string, voiceoverId: string) {
    return `users/${userId}/projects/${projectId}/voiceovers/${voiceoverId}.mp3`;
  },

  render(userId: string, projectId: string, renderId: string) {
    return `users/${userId}/projects/${projectId}/renders/${renderId}.mp4`;
  },

  upload(userId: string, projectId: string | null, assetId: string, filename: string) {
    const safe = safeFilename(filename);
    if (projectId) {
      return `users/${userId}/projects/${projectId}/uploads/${assetId}-${safe}`;
    }
    return `users/${userId}/uploads/${assetId}-${safe}`;
  },

  thumbnail(objectPath: string) {
    return `${objectPath}.thumb.png`;
  },
};

/** Legacy helper — prefer storagePaths.* for new code. */
export function buildStorageKey(userId: string, filename: string): string {
  const safe = safeFilename(filename);
  return `users/${userId}/uploads/${randomUUID()}-${safe}`;
}
