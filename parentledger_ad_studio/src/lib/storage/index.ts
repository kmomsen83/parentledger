import sharp from "sharp";
import { getEnv } from "@/lib/env";

export type { StorageProvider, UploadResult, FileMetadata, StorageProviderName } from "@/lib/storage/types";
export { StorageError, STORAGE_ERROR_CODES } from "@/lib/storage/errors";
export { storagePaths, buildStorageKey } from "@/lib/storage/paths";
export { checkStorageHealth } from "@/lib/storage/health";
export { resolveMediaRoot, resolveLocalMediaPath, LocalStorageProvider } from "@/lib/storage/local";
export { SupabaseStorageProvider } from "@/lib/storage/supabase";
export { getStorageProvider } from "@/lib/storage/factory";

/** URL Remotion can fetch during headless render (no auth cookies). */
export async function getRenderAssetUrl(key: string): Promise<string> {
  const env = getEnv();
  const token = encodeURIComponent(env.AUTH_SECRET);
  const encodedKey = encodeURIComponent(key);
  return `${env.APP_URL}/api/media/file?key=${encodedKey}&token=${token}`;
}

export async function createThumbnail(image: Buffer): Promise<Buffer> {
  return sharp(image).resize(480, 480, { fit: "inside" }).png().toBuffer();
}
