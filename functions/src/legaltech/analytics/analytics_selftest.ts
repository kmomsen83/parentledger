/**
 * Phase 4 Attorney Analytics selftest — pure scoring/heuristic logic.
 * Run via `npm run test:analytics`.
 */

import {
  clampInt,
  computeReadinessScore,
  expenseRequiresReceipt,
  hasReceiptOnFile,
  isExpensePaidLike,
  monthKeyFromIso,
  readinessLevel,
  summarizeMissingEvidence,
} from "./analytics_models";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  assert(clampInt(150, 0, 100) === 100, "clamp high");
  assert(clampInt(-5, 0, 100) === 0, "clamp low");
  assert(clampInt(42.6, 0, 100) === 43, "clamp rounds");
  assert(clampInt(Number.NaN, 0, 100) === 0, "clamp NaN -> min");

  const perfectScore = computeReadinessScore([
    { key: "a", label: "A", weight: 1, score: 100, detail: "" },
    { key: "b", label: "B", weight: 1, score: 100, detail: "" },
  ]);
  assert(perfectScore === 100, "perfect readiness");

  const mixedScore = computeReadinessScore([
    { key: "a", label: "A", weight: 2, score: 100, detail: "" },
    { key: "b", label: "B", weight: 1, score: 0, detail: "" },
  ]);
  assert(mixedScore === 67, `weighted average got ${mixedScore}`);

  assert(computeReadinessScore([]) === 0, "empty components -> 0");

  assert(readinessLevel(80) === "strong", "level strong");
  assert(readinessLevel(50) === "developing", "level developing");
  assert(readinessLevel(10) === "low", "level low");

  const summary = summarizeMissingEvidence([
    { checkId: "a", label: "A", present: true, severity: "info", detail: "" },
    { checkId: "b", label: "B", present: false, severity: "important", detail: "" },
    { checkId: "c", label: "C", present: false, severity: "advisory", detail: "" },
  ]);
  assert(summary.gapCount === 2, "gap count");
  assert(summary.importantGapCount === 1, "important gap count");

  assert(isExpensePaidLike("paid", false) === true, "paid status");
  assert(isExpensePaidLike("unpaid", true) === true, "paid flag");
  assert(isExpensePaidLike("unpaid", false) === false, "unpaid");
  assert(isExpensePaidLike("partially_paid", false) === true, "partially paid");

  assert(expenseRequiresReceipt("approved") === true, "approved needs receipt");
  assert(expenseRequiresReceipt("denied") === false, "denied does not need receipt");

  assert(hasReceiptOnFile({ receiptUrl: "https://example.com/r.pdf" }) === true, "receipt present");
  assert(hasReceiptOnFile({ receiptUrl: "" }) === false, "receipt absent");
  assert(hasReceiptOnFile({}) === false, "receipt missing field");

  assert(monthKeyFromIso("2026-07-15T00:00:00.000Z") === "2026-07", "month key");
  assert(monthKeyFromIso(null) === "unknown", "month key null");
  assert(monthKeyFromIso("not-a-date") === "unknown", "month key invalid");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "attorney_analytics_selftest",
      sampleWeightedScore: mixedScore,
    })
  );
}

main();
