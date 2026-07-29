/**
 * Phase 3 Exhibit Workspace selftest — pure label/validation logic.
 * Run via `npm run test:exhibits`.
 */

import {
  exhibitLabelForIndex,
  normalizeLabelScheme,
  normalizeRedactionMode,
  normalizeStatus,
  sanitizeSpans,
} from "./exhibit_models";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  assert(exhibitLabelForIndex(0, "letters") === "Exhibit A", "A");
  assert(exhibitLabelForIndex(1, "letters") === "Exhibit B", "B");
  assert(exhibitLabelForIndex(25, "letters") === "Exhibit Z", "Z");
  assert(exhibitLabelForIndex(26, "letters") === "Exhibit AA", "AA");
  assert(exhibitLabelForIndex(27, "letters") === "Exhibit AB", "AB");
  assert(exhibitLabelForIndex(0, "numbers") === "Exhibit 1", "1");
  assert(exhibitLabelForIndex(9, "numbers") === "Exhibit 10", "10");

  assert(normalizeLabelScheme("numbers") === "numbers", "scheme numbers");
  assert(normalizeLabelScheme("junk") === "letters", "scheme default");
  assert(normalizeStatus("final") === "final", "status final");
  assert(normalizeStatus("junk") === "draft", "status default");
  assert(normalizeRedactionMode("region") === "region", "mode region");
  assert(normalizeRedactionMode("junk") === "textSpans", "mode default");

  const spans = sanitizeSpans([
    { start: 5, end: 10 },
    { start: -1, end: 3 },
    { start: 8, end: 8 },
    { start: 2, end: 4 },
    { junk: true },
  ]);
  assert(spans.length === 2, "valid spans only");
  assert(spans[0].start === 5 && spans[0].end === 10, "span 0");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "exhibit_workspace_selftest",
      sampleLabels: [
        exhibitLabelForIndex(0, "letters"),
        exhibitLabelForIndex(26, "letters"),
      ],
    })
  );
}

main();
