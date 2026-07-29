/**
 * Server-side AI cost estimation from Firestore pricing configuration.
 * Estimates only — never hardcode prices in feature callables.
 */
import { FieldValue } from "firebase-admin/firestore";

import { db } from "../firebase_init";

export interface AiPricingConfiguration {
  configurationId: string;
  provider: string;
  model: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  inputCostPerMillionTokens: number;
  outputCostPerMillionTokens: number;
  cachedInputCostPerMillionTokens: number;
  currency: string;
  enabled: boolean;
}

const DEFAULT_PRICING: Omit<AiPricingConfiguration, "configurationId" | "effectiveFrom"> = {
  provider: "gemini",
  model: "gemini-3.1-flash-lite",
  effectiveTo: null,
  // Approximate public list pricing placeholders — overridden by Firestore when present.
  inputCostPerMillionTokens: 0.1,
  outputCostPerMillionTokens: 0.4,
  cachedInputCostPerMillionTokens: 0.025,
  currency: "USD",
  enabled: true,
};

let cache: { loadedAt: number; rows: AiPricingConfiguration[] } | null = null;
const CACHE_MS = 60_000;

async function loadPricingRows(): Promise<AiPricingConfiguration[]> {
  const now = Date.now();
  if (cache && now - cache.loadedAt < CACHE_MS) return cache.rows;

  const snap = await db
    .collection("aiPricingConfigurations")
    .where("enabled", "==", true)
    .limit(50)
    .get();

  const rows: AiPricingConfiguration[] = snap.docs.map((doc) => {
    const d = doc.data();
    const from = d["effectiveFrom"]?.toDate?.() ?? new Date(0);
    const to = d["effectiveTo"]?.toDate?.() ?? null;
    return {
      configurationId: doc.id,
      provider: String(d["provider"] ?? ""),
      model: String(d["model"] ?? ""),
      effectiveFrom: from,
      effectiveTo: to,
      inputCostPerMillionTokens: Number(d["inputCostPerMillionTokens"] ?? 0),
      outputCostPerMillionTokens: Number(d["outputCostPerMillionTokens"] ?? 0),
      cachedInputCostPerMillionTokens: Number(d["cachedInputCostPerMillionTokens"] ?? 0),
      currency: String(d["currency"] ?? "USD"),
      enabled: d["enabled"] !== false,
    };
  });

  cache = { loadedAt: now, rows };
  return rows;
}

export async function resolvePricing(
  provider: string,
  model: string,
  at: Date = new Date()
): Promise<AiPricingConfiguration> {
  const rows = await loadPricingRows();
  const match = rows.find((r) => {
    if (r.provider !== provider || r.model !== model) return false;
    if (r.effectiveFrom.getTime() > at.getTime()) return false;
    if (r.effectiveTo && r.effectiveTo.getTime() <= at.getTime()) return false;
    return true;
  });
  if (match) return match;
  return {
    configurationId: "default_builtin",
    ...DEFAULT_PRICING,
    provider,
    model,
    effectiveFrom: new Date(0),
  };
}

/** Returns estimated cost in micros (1e-6 currency units) and currency. */
export async function estimateCostMicros(params: {
  provider: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens?: number | null;
  at?: Date;
}): Promise<{
  estimatedCostMicros: number | null;
  currency: string;
  isEstimate: true;
  pricingConfigurationId: string;
}> {
  const pricing = await resolvePricing(params.provider, params.model, params.at);
  const input = params.inputTokens ?? 0;
  const output = params.outputTokens ?? 0;
  const cached = params.cachedInputTokens ?? 0;
  if (input <= 0 && output <= 0 && cached <= 0) {
    return {
      estimatedCostMicros: null,
      currency: pricing.currency,
      isEstimate: true,
      pricingConfigurationId: pricing.configurationId,
    };
  }
  const dollars =
    (input / 1_000_000) * pricing.inputCostPerMillionTokens +
    (output / 1_000_000) * pricing.outputCostPerMillionTokens +
    (cached / 1_000_000) * pricing.cachedInputCostPerMillionTokens;
  const micros = Math.round(dollars * 1_000_000);
  return {
    estimatedCostMicros: micros,
    currency: pricing.currency,
    isEstimate: true,
    pricingConfigurationId: pricing.configurationId,
  };
}

/** Seed default Gemini pricing if none exists (idempotent). */
export async function ensureDefaultPricingSeed(updatedBy: string): Promise<void> {
  const id = "gemini_gemini-3.1-flash-lite_default";
  const ref = db.collection("aiPricingConfigurations").doc(id);
  const snap = await ref.get();
  if (snap.exists) return;
  await ref.set({
    configurationId: id,
    provider: "gemini",
    model: "gemini-3.1-flash-lite",
    effectiveFrom: FieldValue.serverTimestamp(),
    effectiveTo: null,
    inputCostPerMillionTokens: DEFAULT_PRICING.inputCostPerMillionTokens,
    outputCostPerMillionTokens: DEFAULT_PRICING.outputCostPerMillionTokens,
    cachedInputCostPerMillionTokens: DEFAULT_PRICING.cachedInputCostPerMillionTokens,
    currency: "USD",
    enabled: true,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy,
    schemaVersion: 1,
  });

  // Disable retired model pricing rows so admin AI Ops does not prefer them.
  const legacy = await db
    .collection("aiPricingConfigurations")
    .where("model", "==", "gemini-1.5-pro")
    .limit(20)
    .get();
  for (const doc of legacy.docs) {
    await doc.ref.set(
      {
        enabled: false,
        effectiveTo: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy,
      },
      { merge: true }
    );
  }
}
