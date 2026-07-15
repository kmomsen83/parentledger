import { randomUUID } from "node:crypto";
import { getEnv } from "@/lib/env";
import { StorageError, STORAGE_ERROR_CODES } from "@/lib/storage/errors";
import { getStorageProvider } from "@/lib/storage/factory";

export type StorageHealthResult = {
  ok: boolean;
  mode: "local" | "supabase";
  bucketName: string;
  code?: string;
  message?: string;
  probed?: boolean;
};

/**
 * Verifies storage configuration. Never returns or logs the service-role key.
 */
export async function checkStorageHealth(): Promise<StorageHealthResult> {
  const env = getEnv();

  try {
    const storage = getStorageProvider();
    const probePath = `_health/probe-${randomUUID()}.txt`;
    await storage.uploadFile(probePath, Buffer.from("ad-studio-health"), "text/plain");
    await storage.deleteFile(probePath);

    return {
      ok: true,
      mode: storage.name,
      bucketName: storage.bucketName,
      probed: true,
    };
  } catch (error) {
    const code =
      error instanceof StorageError
        ? error.code
        : STORAGE_ERROR_CODES.STORAGE_NOT_CONFIGURED;
    return {
      ok: false,
      mode: env.NODE_ENV === "production" || env.STORAGE_PROVIDER === "supabase"
        ? "supabase"
        : "local",
      bucketName: env.SUPABASE_STORAGE_BUCKET || "ad-studio-media",
      code,
      message: error instanceof Error ? error.message : "Storage health check failed",
      probed: false,
    };
  }
}
