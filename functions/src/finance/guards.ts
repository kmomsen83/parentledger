import { db } from "../firebase_init";
import { HttpsError } from "firebase-functions/v2/https";
import { isFeatureFlagEnabled } from "./feature_flags";

export async function assertPaymentsSandboxEnabled(): Promise<void> {
  const sandbox = await isFeatureFlagEnabled("payments_sandbox_enabled");
  const production = await isFeatureFlagEnabled("payments_production_enabled");
  if (!sandbox) {
    throw new HttpsError(
      "failed-precondition",
      "Payment sandbox is not enabled."
    );
  }
  if (production) {
    throw new HttpsError(
      "failed-precondition",
      "Production payments flag is on; refuse sandbox-only handlers."
    );
  }
  assertStripeKeyMode("sandbox");
}

export async function assertPaymentsProductionEnabled(): Promise<void> {
  const production = await isFeatureFlagEnabled("payments_production_enabled");
  const sandbox = await isFeatureFlagEnabled("payments_sandbox_enabled");
  if (!production) {
    throw new HttpsError(
      "failed-precondition",
      "Production payments are not enabled."
    );
  }
  if (sandbox) {
    throw new HttpsError(
      "failed-precondition",
      "Sandbox and production payment flags cannot both be active."
    );
  }
  assertStripeKeyMode("production");
}

/** Sandbox OR production (never both). Enforces Stripe key mode matches flags. */
export async function assertAnyPaymentsEnabled(): Promise<"sandbox" | "production"> {
  const sandbox = await isFeatureFlagEnabled("payments_sandbox_enabled");
  const production = await isFeatureFlagEnabled("payments_production_enabled");
  if (sandbox && production) {
    throw new HttpsError(
      "failed-precondition",
      "Sandbox and production payment flags cannot both be active."
    );
  }
  if (sandbox) {
    assertStripeKeyMode("sandbox");
    return "sandbox";
  }
  if (production) {
    assertStripeKeyMode("production");
    return "production";
  }
  throw new HttpsError("failed-precondition", "Payments are not enabled.");
}

/** Refuse mismatched Stripe secret keys (test key + production flag, etc.). */
export function assertStripeKeyMode(mode: "sandbox" | "production"): void {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!key) {
    throw new HttpsError("failed-precondition", "Stripe is not configured.");
  }
  const isLive = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  const isTest = key.startsWith("sk_test_") || key.startsWith("rk_test_");
  if (mode === "production" && !isLive) {
    throw new HttpsError(
      "failed-precondition",
      "Production payments require a live Stripe secret key (sk_live_…)."
    );
  }
  if (mode === "sandbox" && isLive) {
    throw new HttpsError(
      "failed-precondition",
      "Sandbox payments require a test Stripe secret key (sk_test_…)."
    );
  }
  if (!isLive && !isTest) {
    financeLog("guards", "warn", "stripe_key_prefix_unrecognized");
  }
}

export async function assertDisputeCenterEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("dispute_center_enabled"))) {
    throw new HttpsError("failed-precondition", "Dispute center is not enabled.");
  }
}

export async function assertFinancialReportsEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("financial_reports_enabled"))) {
    throw new HttpsError("failed-precondition", "Financial reports are not enabled.");
  }
}

export async function assertMgeMessageRewriteEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("mge_ai_message_rewrite_enabled"))) {
    throw new HttpsError(
      "failed-precondition",
      "Ryno message rewrite is not enabled."
    );
  }
}

export async function assertMgeAiReceiptsEnabled(): Promise<void> {
  if (!(await isFeatureFlagEnabled("mge_ai_receipts_enabled"))) {
    throw new HttpsError(
      "failed-precondition",
      "Ryno receipt verification is not enabled."
    );
  }
}

export function financeLog(
  component: string,
  level: "info" | "warn" | "error",
  message: string,
  data: Record<string, unknown> = {}
): void {
  // Never log card data, bank credentials, tokens, or receipt image bytes.
  const safe = { ...data };
  for (const k of Object.keys(safe)) {
    const key = k.toLowerCase();
    if (
      key.includes("card") ||
      key.includes("token") ||
      key.includes("secret") ||
      key.includes("bank") ||
      key.includes("receipt") ||
      key.includes("image")
    ) {
      delete safe[k];
    }
  }
  const line = JSON.stringify({
    component,
    level,
    message,
    ts: new Date().toISOString(),
    ...safe,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export { db };
