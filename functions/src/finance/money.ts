/**
 * Integer minor-unit money helpers for Cloud Functions.
 * Never use floating-point for financial calculations.
 */

export type MoneyMap = {
  amountMinor: number;
  currency: string;
};

export type MoneyRounding = "towardZero" | "halfUp";

export function assertIntMinor(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${label} must be an integer minor-unit amount`);
  }
  return value;
}

export function moneyFromMap(raw: unknown, label = "money"): MoneyMap {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${label} must be an object`);
  }
  const m = raw as Record<string, unknown>;
  const amountMinor = assertIntMinor(m.amountMinor, `${label}.amountMinor`);
  const currency = String(m.currency ?? "USD").trim().toUpperCase() || "USD";
  return { amountMinor, currency };
}

export function moneyMap(amountMinor: number, currency = "USD"): MoneyMap {
  return { amountMinor, currency };
}

/** Legacy display field only — derived from integer minor units. */
export function majorNumberFromMinor(amountMinor: number): number {
  const negative = amountMinor < 0;
  const abs = Math.abs(amountMinor);
  const whole = Math.trunc(abs / 100);
  const frac = abs % 100;
  const s = `${negative ? "-" : ""}${whole}.${String(frac).padStart(2, "0")}`;
  return Number(s);
}

export function scale(
  value: number,
  numerator: number,
  denominator: number,
  rounding: MoneyRounding = "halfUp"
): number {
  if (denominator <= 0) throw new Error("denominator must be > 0");
  if (numerator === 0 || value === 0) return 0;

  const negative = value < 0 !== numerator < 0;
  const v = Math.abs(value);
  const n = Math.abs(numerator);
  const product = v * n;
  const quot = Math.trunc(product / denominator);
  const rem = product % denominator;
  if (rem === 0) return negative ? -quot : quot;

  let adjusted = quot;
  if (rounding === "halfUp") {
    if (rem * 2 >= denominator) adjusted = quot + 1;
  }
  // towardZero keeps quot
  return negative ? -adjusted : adjusted;
}

export function allocatePercent(
  amountMinor: number,
  percent: number,
  rounding: MoneyRounding = "halfUp"
): number {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new Error("percent must be an integer 0–100");
  }
  return scale(amountMinor, percent * 100, 10000, rounding);
}

export function allocateBasisPoints(
  amountMinor: number,
  basisPoints: number,
  rounding: MoneyRounding = "halfUp"
): number {
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new Error("basisPoints must be an integer >= 0");
  }
  return scale(amountMinor, basisPoints, 10000, rounding);
}
