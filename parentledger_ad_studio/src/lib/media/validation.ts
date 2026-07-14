import { getEnv } from "@/lib/env";

export const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/svg+xml",
  "video/mp4",
  "video/quicktime",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
]);

export const EXTENSION_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

export function validateUpload(input: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  isBrandAsset?: boolean;
}): { ok: true } | { ok: false; error: string } {
  const env = getEnv();
  const maxBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
  const ext = input.filename.toLowerCase().slice(input.filename.lastIndexOf("."));
  const expected = EXTENSION_MIME[ext];

  if (!expected) {
    return { ok: false, error: `Unsupported file extension: ${ext}` };
  }
  if (!ALLOWED_MIME_TYPES.has(input.mimeType) && input.mimeType !== "image/jpg") {
    return { ok: false, error: `Unsupported MIME type: ${input.mimeType}` };
  }
  if (expected !== input.mimeType && !(ext === ".jpg" && input.mimeType === "image/jpg")) {
    // Allow some browser variance for jpeg
    if (!(expected === "image/jpeg" && ["image/jpeg", "image/jpg"].includes(input.mimeType))) {
      return { ok: false, error: "MIME type does not match file extension." };
    }
  }
  if (ext === ".svg" && !input.isBrandAsset) {
    return { ok: false, error: "SVG uploads are limited to trusted brand assets." };
  }
  if (input.sizeBytes > maxBytes) {
    return { ok: false, error: `File exceeds ${env.MAX_UPLOAD_SIZE_MB}MB limit.` };
  }
  return { ok: true };
}
