/**
 * Phase 4 Decision Log / Strategy Workspace selftest — pure model logic.
 * Run via `npm run test:decision-logs`.
 */

import {
  DECISION_LOG_CATEGORIES,
  DECISION_LOG_STATUSES,
  normalizeDecisionCategory,
  normalizeDecisionStatus,
  sanitizeRecordRefs,
  sanitizeTags,
} from "./decision_log_models";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  assert(DECISION_LOG_CATEGORIES.includes("custody"), "category custody present");
  assert(DECISION_LOG_STATUSES.includes("monitoring"), "status monitoring present");

  assert(normalizeDecisionCategory("Financial") === "financial", "category normalize");
  assert(normalizeDecisionCategory("junk") === "other", "category default");
  assert(normalizeDecisionStatus("Resolved") === "resolved", "status normalize");
  assert(normalizeDecisionStatus("junk") === "open", "status default");

  const refs = sanitizeRecordRefs([
    { recordType: "message", recordId: "m1", recordPath: "cases/c1/.../m1" },
    { recordType: "expense", recordId: "e1" },
    { junk: true },
    { recordType: "", recordId: "m2" },
  ]);
  assert(refs.length === 2, "valid refs only");
  assert(refs[0].recordType === "message" && refs[0].recordId === "m1", "ref 0");
  assert(refs[1].recordPath === "", "ref path defaults empty string");

  const manyRefs = Array.from({ length: 30 }, (_, i) => ({
    recordType: "message",
    recordId: `m${i}`,
  }));
  assert(sanitizeRecordRefs(manyRefs).length === 20, "refs capped at 20");

  const tags = sanitizeTags(["urgent", "urgent", "financial", "  ", "x".repeat(60)]);
  assert(tags.length === 3, "dedup + drop empty");
  assert(tags[2].length === 40, "tag clamped to 40 chars");

  const manyTags = Array.from({ length: 20 }, (_, i) => `tag${i}`);
  assert(sanitizeTags(manyTags).length === 10, "tags capped at 10");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "decision_log_selftest",
      categoryCount: DECISION_LOG_CATEGORIES.length,
      statusCount: DECISION_LOG_STATUSES.length,
    })
  );
}

main();
