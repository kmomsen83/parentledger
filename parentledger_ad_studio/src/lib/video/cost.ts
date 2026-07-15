import { getEnv, shouldMockVeo } from "@/lib/env";

export function estimateVeoCostUsd(durationSeconds: number): number {
  const rate = getEnv().VEO_COST_PER_SECOND_USD;
  return Math.round(durationSeconds * rate * 1000) / 1000;
}

export function estimateBatchCostUsd(durations: number[]): number {
  return Math.round(durations.reduce((s, d) => s + estimateVeoCostUsd(d), 0) * 1000) / 1000;
}

export type CostWarning = {
  code: string;
  message: string;
  severity: "WARNING" | "SUGGESTION";
};

export function collectVeoCostWarnings(input: {
  clipCount: number;
  durations: number[];
  resolution?: string;
  retryCount?: number;
}): CostWarning[] {
  const warnings: CostWarning[] = [];
  if (input.clipCount > 4) {
    warnings.push({
      code: "TOO_MANY_CLIPS",
      severity: "WARNING",
      message: `Generating ${input.clipCount} clips increases Veo cost. Consider 4 or fewer.`,
    });
  }
  if (input.durations.some((d) => d > 8)) {
    warnings.push({
      code: "LONG_CLIP",
      severity: "WARNING",
      message: "One or more clips exceed 8 seconds, which raises generation cost.",
    });
  }
  if ((input.resolution || "").includes("4K") || (input.resolution || "").includes("2160")) {
    warnings.push({
      code: "HIGH_RES",
      severity: "WARNING",
      message: "High-resolution generation costs more. Prefer 1080×1920 for social ads.",
    });
  }
  if ((input.retryCount || 0) >= 2) {
    warnings.push({
      code: "MULTIPLE_RETRIES",
      severity: "SUGGESTION",
      message: "Multiple retries can multiply spend. Review prompts before retrying again.",
    });
  }
  if (shouldMockVeo()) {
    warnings.push({
      code: "MOCK_MODE",
      severity: "SUGGESTION",
      message: "Veo is in mock mode (no GOOGLE_API_KEY or ENABLE_VEO=false). Cost will be $0.",
    });
  }
  return warnings;
}
