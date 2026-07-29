import { db } from "../firebase_init";

/** Reads `appConfig/featureFlags` (Admin SDK). Defaults are off when missing. */
export async function isFeatureFlagEnabled(key: string): Promise<boolean> {
  const snap = await db.collection("appConfig").doc("featureFlags").get();
  if (!snap.exists) return false;
  const data = snap.data() as Record<string, unknown>;
  const v = data[key];
  if (v === true) return true;
  if (typeof v === "string") {
    const s = v.toLowerCase().trim();
    return s === "true" || s === "1";
  }
  return false;
}

export async function assertFinancialExpensesEnabled(): Promise<void> {
  const enabled = await isFeatureFlagEnabled("financial_expenses_enabled");
  if (!enabled) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError(
      "failed-precondition",
      "Financial expenses are not enabled for this environment."
    );
  }
}
