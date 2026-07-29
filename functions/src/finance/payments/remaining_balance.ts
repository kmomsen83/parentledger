/**
 * Pure helpers mirroring payment remaining-balance / overpayment rules.
 * Kept JS-local so CI can run without Stripe credentials.
 */
export function nextRemainingBalance(
  remainingMinor: number,
  paidMinor: number
): number {
  if (!Number.isInteger(remainingMinor) || !Number.isInteger(paidMinor)) {
    throw new Error("amounts must be integers");
  }
  if (paidMinor <= 0) throw new Error("paid must be positive");
  if (paidMinor > remainingMinor) throw new Error("overpayment");
  return remainingMinor - paidMinor;
}

export function settlementFromRemaining(remainingMinor: number): "paid" | "partially_paid" {
  return remainingMinor === 0 ? "paid" : "partially_paid";
}

export function webhookEventKey(providerEventId: string): string {
  return `stripe_${providerEventId}`;
}
