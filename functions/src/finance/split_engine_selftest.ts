/**
 * Lightweight Node assertions for finance split engine (no test framework).
 * Run: npm run build && node lib/finance/split_engine_selftest.js
 * (compiled from this source via tsc when included — see package script).
 */
import {
  calculateSplit,
  SplitCalculationError,
} from "./split_engine";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export function runSplitEngineSelfTest(): void {
  const half = calculateSplit({
    original: { amountMinor: 20000, currency: "USD" },
    split: { type: "fifty_fifty" },
  });
  assert(half.finalReimbursementRequested.amountMinor === 10000, "50/50");

  const insured = calculateSplit({
    original: { amountMinor: 20000, currency: "USD" },
    insuranceReimbursement: { amountMinor: 4000, currency: "USD" },
    split: { type: "fifty_fifty" },
  });
  assert(insured.eligibleShared.amountMinor === 16000, "insurance eligible");
  assert(
    insured.finalReimbursementRequested.amountMinor === 8000,
    "insurance split"
  );

  let threw = false;
  try {
    calculateSplit({
      original: { amountMinor: 1000, currency: "USD" },
      split: {
        type: "custom_percentage",
        requesterPercent: 40,
        respondentPercent: 40,
      },
    });
  } catch (e) {
    threw = e instanceof SplitCalculationError;
  }
  assert(threw, "invalid percent pair");

  const fixed = calculateSplit({
    original: { amountMinor: 10000, currency: "USD" },
    split: { type: "fixed_amount", fixedAmountMinor: 2500 },
  });
  assert(fixed.finalReimbursementRequested.amountMinor === 2500, "fixed");
}

if (require.main === module) {
  runSplitEngineSelfTest();
  // eslint-disable-next-line no-console
  console.log("split_engine_selftest: ok");
}
