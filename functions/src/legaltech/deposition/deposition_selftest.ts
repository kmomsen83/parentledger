/** Pure Phase 6 deterministic comparison selftest. */

import {
  assertNeutralLanguage,
  ComparisonInput,
  QUESTION_PURPOSES,
} from "./deposition_models";
import { runDeterministicComparisons } from "./deterministic_comparison";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const left = {
  recordType: "message",
  recordId: "m-1",
  recordPath: "cases/c-1/messages/m-1",
};
const right = {
  recordType: "calendar",
  recordId: "e-1",
  recordPath: "cases/c-1/events/e-1",
};

function main(): void {
  const comparisons: ComparisonInput[] = [
    {
      comparisonId: "date-different",
      kind: "date",
      left,
      right,
      leftValue: "2026-01-02",
      rightValue: "2026-01-05",
    },
    {
      comparisonId: "timestamp-within-tolerance",
      kind: "timestamp",
      left,
      right,
      leftValue: "2026-01-02T10:00:00Z",
      rightValue: "2026-01-02T10:00:30+00:00",
      tolerance: 30_000,
    },
    {
      comparisonId: "amount-normalized",
      kind: "amount",
      left,
      right,
      leftValue: "$1,025.00",
      rightValue: 1025,
    },
    {
      comparisonId: "existence-different",
      kind: "record_existence",
      left,
      right,
      leftValue: true,
      rightValue: "missing",
      rehabilitatingEvidence: [right],
    },
    {
      comparisonId: "bad-date",
      kind: "date",
      left,
      right,
      leftValue: "01/02/26",
      rightValue: "2026-01-02",
    },
  ];
  const findings = runDeterministicComparisons(comparisons);
  assert(findings[0].relation === "potential_inconsistency", "date differs");
  assert(findings[0].difference === 3, "date delta");
  assert(findings[0].possibleExplanations.length >= 2, "possible explanations");
  assert(findings[1].relation === "consistent", "timestamp tolerance");
  assert(findings[2].relation === "consistent", "amount normalization");
  assert(findings[3].relation === "potential_inconsistency", "existence differs");
  assert(findings[3].rehabilitatingEvidence.length === 1, "rehabilitating refs");
  assert(findings[4].relation === "insufficient_data", "strict date input");
  assert(
    findings.every((finding) => finding.requiresAttorneyReview),
    "attorney review required"
  );
  assert(QUESTION_PURPOSES.includes("rehabilitation"), "question purposes complete");

  let rejected = false;
  try {
    assertNeutralLanguage("This proves the witness lied.", "text");
  } catch {
    rejected = true;
  }
  assert(rejected, "non-neutral label rejected");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "deposition_selftest",
      comparisonCount: findings.length,
      purposes: QUESTION_PURPOSES.length,
    })
  );
}

main();
