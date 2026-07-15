/**
 * Server-only Veo smoke test for Google Cloud Agent Platform / Vertex AI.
 * Prints only sanitized status fields — never credentials or full provider payloads.
 */
import { config as loadEnv } from "dotenv";
import { mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";

loadEnv({ path: ".env.local", quiet: true });
loadEnv({ path: ".env", quiet: true });

const PROMPT =
  "Natural handheld vertical smartphone-style video of an adult parent sitting alone at a kitchen table, calmly organizing receipts beside a smartphone. Authentic home lighting, realistic movement, documentary style, no children, no visible names, no logos, no readable private information, 9:16 composition.";

const PRIMARY_MODEL = "veo-3.1-fast-generate-001";
const FALLBACK_MODEL = "veo-3.1-generate-001";
const OUTPUT_PATH = path.resolve(process.cwd(), "test-output", "veo-test.mp4");
const POLL_MS = 10_000;
const SHORTEST_DURATION_SECONDS = 4;

type AuthMode = "api_key" | "adc";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function hasApiKey(): boolean {
  return Boolean(process.env.GOOGLE_API_KEY?.trim());
}

function sanitizeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Unknown error";
  }

  let message = error.message || "Error";
  message = message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_API_KEY]")
    .replace(/AQ\.[A-Za-z0-9_-]{10,}/g, "[REDACTED_API_KEY]")
    .replace(/key=[^&\s]+/gi, "key=[REDACTED]")
    .replace(/x-goog-api-key["']?\s*[:=]\s*["']?[^"'\s]+/gi, "x-goog-api-key:[REDACTED]");

  if (message.length > 500) {
    message = `${message.slice(0, 500)}…`;
  }

  const status =
    typeof (error as { status?: unknown }).status === "number"
      ? ` (status ${(error as unknown as { status: number }).status})`
      : "";

  return `${message}${status}`;
}

function errorText(error: unknown): string {
  return sanitizeError(error).toLowerCase();
}

function isAuthOrEndpointMismatch(error: unknown): boolean {
  const text = errorText(error);
  const status = (error as { status?: number })?.status;
  if (status === 401 || status === 403) return true;
  return (
    text.includes("unauthenticated") ||
    text.includes("permission_denied") ||
    text.includes("permission denied") ||
    text.includes("api key not valid") ||
    text.includes("api_key_invalid") ||
    text.includes("invalid api key") ||
    text.includes("unauthorized") ||
    text.includes("forbidden") ||
    text.includes("could not load the default credentials") ||
    text.includes("unable to authenticate") ||
    text.includes("resource_project_invalid") ||
    text.includes("invalid resource field value") ||
    text.includes("authentication")
  );
}

function isModelUnavailable(error: unknown): boolean {
  const text = errorText(error);
  const status = (error as { status?: number })?.status;
  if (status === 404) return true;
  return (
    text.includes("not found") ||
    text.includes("not_found") ||
    (text.includes("model") &&
      (text.includes("unavailable") ||
        text.includes("does not exist") ||
        text.includes("unsupported")))
  );
}

/**
 * API-key (Express) and ADC (project/location) are mutually exclusive in the SDK
 * constructor. Env vars are also read implicitly — clear the unused pair while
 * constructing so credentials are not mixed.
 */
function createClient(mode: AuthMode): GoogleGenAI {
  const saved = {
    key: process.env.GOOGLE_API_KEY,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION,
  };

  try {
    if (mode === "api_key") {
      delete process.env.GOOGLE_CLOUD_PROJECT;
      delete process.env.GOOGLE_CLOUD_LOCATION;
      return new GoogleGenAI({
        vertexai: true,
        apiKey: requireEnv("GOOGLE_API_KEY"),
        // GA Veo endpoints are more reliable on v1 for some PredictLongRunning paths
        apiVersion: "v1",
      });
    }

    delete process.env.GOOGLE_API_KEY;
    return new GoogleGenAI({
      vertexai: true,
      project: saved.project || requireEnv("GOOGLE_CLOUD_PROJECT"),
      location: saved.location || requireEnv("GOOGLE_CLOUD_LOCATION"),
      apiVersion: "v1",
    });
  } finally {
    if (saved.key !== undefined) process.env.GOOGLE_API_KEY = saved.key;
    else delete process.env.GOOGLE_API_KEY;
    if (saved.project !== undefined) process.env.GOOGLE_CLOUD_PROJECT = saved.project;
    else delete process.env.GOOGLE_CLOUD_PROJECT;
    if (saved.location !== undefined) process.env.GOOGLE_CLOUD_LOCATION = saved.location;
    else delete process.env.GOOGLE_CLOUD_LOCATION;
  }
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function saveVideo(
  ai: GoogleGenAI,
  video: { uri?: string; videoBytes?: string; mimeType?: string } | undefined,
): Promise<void> {
  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });

  if (!video) {
    throw new Error("No video payload in completed operation");
  }

  if (video.videoBytes) {
    await writeFile(OUTPUT_PATH, Buffer.from(video.videoBytes, "base64"));
    return;
  }

  try {
    await ai.files.download({
      file: video,
      downloadPath: OUTPUT_PATH,
    });
    await access(OUTPUT_PATH);
    return;
  } catch (downloadError) {
    if (video.uri?.startsWith("gs://")) {
      throw new Error(
        `Video is at a GCS URI; local download requires files.download or ADC bucket access. ${sanitizeError(downloadError)}`,
      );
    }
    throw downloadError;
  }
}

function printResult(fields: {
  model: string;
  status: string;
  startedAt: number;
  outputPath: string | null;
  error?: unknown;
  note?: string;
}) {
  const elapsedSec = ((Date.now() - fields.startedAt) / 1000).toFixed(1);
  console.log(`model: ${fields.model}`);
  console.log(`operation_status: ${fields.status}`);
  console.log(`elapsed_time_sec: ${elapsedSec}`);
  console.log(`saved_output_path: ${fields.outputPath ?? "(none)"}`);
  if (fields.error !== undefined) {
    console.log(`error: ${sanitizeError(fields.error)}`);
  }
  if (fields.note) {
    console.log(`note: ${fields.note}`);
  }
}

async function runGeneration(
  ai: GoogleGenAI,
  model: string,
  startedAt: number,
): Promise<{ ok: true } | { ok: false; error: unknown }> {
  try {
    let operation = await ai.models.generateVideos({
      model,
      prompt: PROMPT,
      config: {
        aspectRatio: "9:16",
        numberOfVideos: 1,
        durationSeconds: SHORTEST_DURATION_SECONDS,
        resolution: "720p",
        generateAudio: false,
        personGeneration: "allow_adult",
      },
    });

    while (!operation.done) {
      await sleep(POLL_MS);
      operation = await ai.operations.getVideosOperation({ operation });
    }

    if (operation.error) {
      const message =
        typeof operation.error === "object" &&
        operation.error !== null &&
        "message" in operation.error
          ? String((operation.error as { message?: string }).message)
          : "Operation failed";
      return { ok: false, error: new Error(message) };
    }

    const generated = operation.response?.generatedVideos?.[0]?.video;
    await saveVideo(ai, generated);

    printResult({
      model,
      status: "succeeded",
      startedAt,
      outputPath: OUTPUT_PATH,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error };
  }
}

async function main() {
  requireEnv("GOOGLE_CLOUD_PROJECT");
  requireEnv("GOOGLE_CLOUD_LOCATION");
  const preferredModel = process.env.GOOGLE_VEO_MODEL?.trim() || PRIMARY_MODEL;

  const modelsToTry = [
    preferredModel,
    ...(preferredModel === FALLBACK_MODEL ? [] : [FALLBACK_MODEL]),
  ].filter((m, i, arr) => arr.indexOf(m) === i);

  let authMode: AuthMode = hasApiKey() ? "api_key" : "adc";
  if (!hasApiKey()) {
    console.log(
      "note: GOOGLE_API_KEY missing; using Application Default Credentials with project/location",
    );
  }

  let ai = createClient(authMode);
  const startedAt = Date.now();
  let success = false;

  for (const model of modelsToTry) {
    const result = await runGeneration(ai, model, startedAt);
    if (result.ok) {
      success = true;
      break;
    }

    if (isAuthOrEndpointMismatch(result.error) && authMode === "api_key") {
      printResult({
        model,
        status: "failed",
        startedAt,
        outputPath: null,
        error: result.error,
        note:
          "API key did not authenticate successfully against the Agent Platform / Vertex Express PredictLongRunning endpoint (often RESOURCE_PROJECT_INVALID when the key is not Express-capable for this service, or Express mode cannot resolve a valid project resource). Falling back to Application Default Credentials (project + location). API-key support remains implemented.",
      });

      authMode = "adc";
      try {
        ai = createClient("adc");
      } catch (adcInitError) {
        printResult({
          model,
          status: "failed",
          startedAt,
          outputPath: null,
          error: adcInitError,
          note: "ADC client initialization failed. Install/configure gcloud Application Default Credentials or a service account, then retry.",
        });
        process.exitCode = 1;
        return;
      }

      const retry = await runGeneration(ai, model, startedAt);
      if (retry.ok) {
        success = true;
        break;
      }

      if (isModelUnavailable(retry.error) && model !== FALLBACK_MODEL) {
        printResult({
          model,
          status: "failed",
          startedAt,
          outputPath: null,
          error: retry.error,
          note: `Model unavailable; trying fallback ${FALLBACK_MODEL}`,
        });
        continue;
      }

      printResult({
        model,
        status: "failed",
        startedAt,
        outputPath: null,
        error: retry.error,
        note: "ADC fallback also failed. Ensure ADC is configured (gcloud auth application-default login or GOOGLE_APPLICATION_CREDENTIALS) for project parentledger-ad-studio in us-central1, with Vertex AI API enabled and Veo access.",
      });
      process.exitCode = 1;
      return;
    }

    if (isModelUnavailable(result.error) && model !== FALLBACK_MODEL) {
      printResult({
        model,
        status: "failed",
        startedAt,
        outputPath: null,
        error: result.error,
        note: `Model unavailable; trying fallback ${FALLBACK_MODEL}`,
      });
      continue;
    }

    printResult({
      model,
      status: "failed",
      startedAt,
      outputPath: null,
      error: result.error,
    });
    process.exitCode = 1;
    return;
  }

  if (!success) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  printResult({
    model: "(none)",
    status: "failed",
    startedAt: Date.now(),
    outputPath: null,
    error,
  });
  process.exit(1);
});
