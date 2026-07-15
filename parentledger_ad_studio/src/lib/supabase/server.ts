/**
 * Server-only Supabase helpers via @supabase/server.
 * Never import this module from client components.
 */
import {
  createAdminClient,
  resolveEnv,
  type CreateAdminClientOptions,
} from "@supabase/server/core";
import {
  createSupabaseContext,
  type SupabaseContext,
  type WithSupabaseConfig,
} from "@supabase/server";
import { getEnv, getSupabaseSecretKey, getSupabaseUrl } from "@/lib/env";

export function resolveSupabaseEnv() {
  const env = getEnv();
  return resolveEnv({
    url: getSupabaseUrl() || undefined,
    publishableKeys: env.SUPABASE_PUBLISHABLE_KEY
      ? { default: env.SUPABASE_PUBLISHABLE_KEY }
      : undefined,
    secretKeys: getSupabaseSecretKey()
      ? { default: getSupabaseSecretKey() }
      : undefined,
    jwks: env.SUPABASE_JWKS_URL ? new URL(env.SUPABASE_JWKS_URL) : undefined,
  });
}

/** Admin client (bypasses RLS). Requires SUPABASE_SECRET_KEY. */
export function createSupabaseAdminClient(options?: CreateAdminClientOptions) {
  const { data, error } = resolveSupabaseEnv();
  if (error) {
    throw new Error(`Supabase env incomplete: ${error.message}`);
  }
  if (!getSupabaseSecretKey()) {
    throw new Error(
      "Missing SUPABASE_SECRET_KEY (sb_secret_...). Create one in Supabase API Keys settings.",
    );
  }
  return createAdminClient({
    ...options,
    env: {
      url: data.url,
      secretKeys: data.secretKeys,
      publishableKeys: data.publishableKeys,
      jwks: data.jwks ?? undefined,
    },
  });
}

/** Build request-scoped context (JWT / publishable / secret auth modes). */
export async function getSupabaseContext(
  request: Request,
  config: WithSupabaseConfig = { auth: "user" },
): Promise<
  | { data: SupabaseContext; error: null }
  | { data: null; error: { message: string; status?: number; code?: string } }
> {
  const { data: resolved, error: envError } = resolveSupabaseEnv();
  if (envError) {
    return {
      data: null,
      error: { message: envError.message, code: "ENV_ERROR" },
    };
  }

  return createSupabaseContext(request, {
    ...config,
    env: {
      url: resolved.url,
      secretKeys: resolved.secretKeys,
      publishableKeys: resolved.publishableKeys,
      jwks: resolved.jwks ?? undefined,
    },
  });
}
