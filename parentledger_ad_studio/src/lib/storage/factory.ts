import { getEnv } from "@/lib/env";
import { StorageError, STORAGE_ERROR_CODES } from "@/lib/storage/errors";
import { LocalStorageProvider } from "@/lib/storage/local";
import { SupabaseStorageProvider } from "@/lib/storage/supabase";
import type { StorageProvider, StorageProviderName } from "@/lib/storage/types";

function resolveProviderName(): StorageProviderName {
  const env = getEnv();
  const explicit = env.STORAGE_PROVIDER;

  if (env.NODE_ENV === "production") {
    if (explicit === "local") {
      throw new StorageError(
        "STORAGE_PROVIDER=local is forbidden when NODE_ENV=production. Use STORAGE_PROVIDER=supabase.",
        STORAGE_ERROR_CODES.STORAGE_LOCAL_FORBIDDEN,
        500,
      );
    }
    // Default to supabase in production even if STORAGE_PROVIDER is unset.
    return "supabase";
  }

  return explicit === "supabase" ? "supabase" : "local";
}

/**
 * Returns the active storage provider.
 * - development/test + STORAGE_PROVIDER=local → LocalStorageProvider (./storage only)
 * - production (or STORAGE_PROVIDER=supabase) → SupabaseStorageProvider; fails clearly if misconfigured
 */
export function getStorageProvider(): StorageProvider {
  const name = resolveProviderName();
  if (name === "supabase") {
    return new SupabaseStorageProvider();
  }
  return new LocalStorageProvider();
}
