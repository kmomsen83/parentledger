import { z } from "zod";

const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((v) => {
    if (typeof v === "boolean") return v;
    return ["1", "true", "yes", "on"].includes(v.toLowerCase());
  });

const optionalEmail = z
  .string()
  .optional()
  .transform((v) => {
    const trimmed = (v ?? "").trim();
    return trimmed.length ? trimmed.toLowerCase() : "";
  })
  .pipe(z.union([z.literal(""), z.string().email()]));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().min(1),
    AUTH_SECRET: z.string().min(16),
    APP_URL: z.string().url().default("http://localhost:3000"),
    AUTH_URL: z.string().url().optional(),
    AUTH_TRUST_HOST: boolFromEnv.default(true),
    AUTH_COOKIE_DOMAIN: z.string().optional().default(""),
    /** Next.js basePath for path-based hosting (e.g. `/studio`). Leave empty locally. */
    BASE_PATH: z.string().optional().default(""),
    AUTH_SESSION_MAX_AGE_HOURS: z.coerce.number().min(1).max(168).default(8),
    LOGIN_MAX_ATTEMPTS: z.coerce.number().min(3).max(20).default(5),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().min(5).max(1440).default(30),
    INVITE_EXPIRY_HOURS: z.coerce.number().min(1).max(168).default(72),
    PASSWORD_RESET_EXPIRY_HOURS: z.coerce.number().min(1).max(48).default(2),
    OPENAI_API_KEY: z.string().optional().default(""),
    OPENAI_MODEL: z.string().default("gpt-4.1-mini"),
    ELEVENLABS_API_KEY: z.string().optional().default(""),
    ELEVENLABS_VOICE_ID: z.string().default("21m00Tcm4TlvDq8ikWAM"),
    ELEVENLABS_MODEL_ID: z.string().default("eleven_multilingual_v2"),
    /**
     * local = ./storage (dev/test only). supabase = required in production.
     * Omit to auto-select: local in development/test, supabase in production.
     */
    STORAGE_PROVIDER: z
      .string()
      .optional()
      .transform((v) => {
        const trimmed = (v ?? "").trim();
        return trimmed.length ? trimmed : undefined;
      })
      .pipe(z.union([z.undefined(), z.enum(["local", "supabase"])])),
    /** Prefer NEXT_PUBLIC_SUPABASE_URL; SUPABASE_URL kept for compatibility. */
    NEXT_PUBLIC_SUPABASE_URL: z.string().optional().default(""),
    SUPABASE_URL: z.string().optional().default(""),
    /** New Supabase API keys (preferred). See @supabase/server. */
    SUPABASE_PUBLISHABLE_KEY: z.string().optional().default(""),
    SUPABASE_SECRET_KEY: z.string().optional().default(""),
    SUPABASE_JWKS_URL: z.string().optional().default(""),
    /**
     * Server-only. Never expose via NEXT_PUBLIC_*.
     * Prefer this for storage; SUPABASE_SECRET_KEY also accepted.
     */
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(""),
    SUPABASE_STORAGE_BUCKET: z.string().default("ad-studio-media"),
    /** Local media root — only used when STORAGE_PROVIDER=local and NODE_ENV≠production. */
    LOCAL_MEDIA_DIRECTORY: z.string().default("./storage/media"),
    FFMPEG_PATH: z.string().default("ffmpeg"),
    FFPROBE_PATH: z.string().default("ffprobe"),
    /** Legacy name; render worker uses os.tmpdir() in production. */
    RENDER_OUTPUT_DIRECTORY: z.string().default("./storage/renders"),
    MAX_UPLOAD_SIZE_MB: z.coerce.number().default(50),
    MOCK_AI: boolFromEnv.default(true),
    MOCK_TTS: boolFromEnv.default(true),
    ENABLE_VEO: boolFromEnv.default(true),
    GOOGLE_API_KEY: z.string().optional().default(""),
    GOOGLE_VEO_MODEL: z.string().default("veo-3.1-generate-preview"),
    GOOGLE_PROJECT_ID: z.string().optional().default(""),
    GOOGLE_LOCATION: z.string().default("us-central1"),
    VEO_COST_PER_SECOND_USD: z.coerce.number().default(0.75),
    INITIAL_OWNER_EMAIL: optionalEmail,
    INITIAL_OWNER_TEMP_PASSWORD: z.string().optional().default(""),
    DEV_ADMIN_EMAIL: optionalEmail,
    DEV_ADMIN_PASSWORD: z.string().optional().default(""),
    ALLOW_DEV_ADMIN: boolFromEnv.default(false),
  })
  .superRefine((data, ctx) => {
    const isProdHost =
      data.APP_URL.startsWith("https://") &&
      !/localhost|127\.0\.0\.1/.test(data.APP_URL);

    // Enforce production auth guards only for real HTTPS deployments (e.g. parentledger.org/studio).
    // Local `next build` sets NODE_ENV=production but may still use a localhost APP_URL.
    if (isProdHost) {
      if (data.ALLOW_DEV_ADMIN) {
        ctx.addIssue({
          code: "custom",
          path: ["ALLOW_DEV_ADMIN"],
          message: "ALLOW_DEV_ADMIN must be false in production",
        });
      }
      if (data.DEV_ADMIN_EMAIL || data.DEV_ADMIN_PASSWORD) {
        ctx.addIssue({
          code: "custom",
          path: ["DEV_ADMIN_EMAIL"],
          message: "DEV_ADMIN_* credentials must not be set in production",
        });
      }
    }

    if (data.NODE_ENV === "production" && isProdHost && !data.APP_URL.startsWith("https://")) {
      ctx.addIssue({
        code: "custom",
        path: ["APP_URL"],
        message: "APP_URL must use https in production",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse({
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || "development",
  });
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${message}`);
  }
  cached = parsed.data;
  return cached;
}

export function resetEnvCache() {
  cached = null;
}

export function shouldMockAI(): boolean {
  const env = getEnv();
  return env.MOCK_AI || !env.OPENAI_API_KEY;
}

export function shouldMockTTS(): boolean {
  const env = getEnv();
  return env.MOCK_TTS || !env.ELEVENLABS_API_KEY;
}

export function shouldMockVeo(): boolean {
  const env = getEnv();
  // If Veo is disabled or no API key, use mock provider (app keeps working).
  return !env.ENABLE_VEO || !env.GOOGLE_API_KEY;
}

export function isProduction(): boolean {
  const env = getEnv();
  return (
    env.NODE_ENV === "production" &&
    env.APP_URL.startsWith("https://") &&
    !/localhost|127\.0\.0\.1/.test(env.APP_URL)
  );
}

export function getAuthUrl(): string {
  const env = getEnv();
  return env.AUTH_URL || env.APP_URL;
}

/** Prefer NEXT_PUBLIC_SUPABASE_URL, then SUPABASE_URL. */
export function getSupabaseUrl(): string {
  const env = getEnv();
  return (env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || "").replace(/\/$/, "");
}

/**
 * Server-only secret. Prefer SUPABASE_SERVICE_ROLE_KEY, then SUPABASE_SECRET_KEY.
 * Never log or return this to the client.
 */
export function getSupabaseSecretKey(): string {
  const env = getEnv();
  return env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || "";
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseSecretKey());
}
