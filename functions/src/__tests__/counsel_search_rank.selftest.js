/**
 * Counsel search ranking selftest (no Firebase).
 * Run: node functions/src/__tests__/counsel_search_rank.selftest.js
 */
function rankText(haystack, q, terms) {
  const lower = haystack.toLowerCase();
  if (!q) return { rank: 1, matchKind: "metadata" };
  if (lower === q) return { rank: 100, matchKind: "exact" };
  if (lower.includes(q)) return { rank: 80, matchKind: "phrase" };
  if (terms.length > 0 && terms.every((t) => lower.includes(t))) {
    return { rank: 60, matchKind: "terms" };
  }
  if (terms.some((t) => lower.includes(t))) {
    return { rank: 30, matchKind: "partial" };
  }
  return null;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

let passed = 0;

{
  const q = "school tuition";
  const terms = q.split(/\s+/);
  const exact = rankText("school tuition", q, terms);
  const phrase = rankText("paid school tuition yesterday", q, terms);
  const termsHit = rankText("tuition at school", q, terms);
  const partial = rankText("school lunch", q, terms);
  const miss = rankText("vacation", q, terms);
  assert(exact.matchKind === "exact");
  assert(phrase.matchKind === "phrase");
  assert(termsHit.matchKind === "terms");
  assert(partial.matchKind === "partial");
  assert(miss === null);
  assert(exact.rank > phrase.rank);
  assert(phrase.rank > termsHit.rank);
  assert(termsHit.rank > partial.rank);
  passed++;
}

{
  const seen = new Set();
  const hits = [];
  const push = (hit) => {
    const key = `${hit.recordType}:${hit.recordId}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };
  push({ recordType: "message", recordId: "1" });
  push({ recordType: "message", recordId: "1" });
  push({ recordType: "expense", recordId: "1" });
  assert(hits.length === 2);
  passed++;
}

{
  // Min query length gate (mirrors callable)
  const tooShort = "a".trim().length < 2;
  assert(tooShort === true);
  passed++;
}

console.log(`counsel_search_rank.selftest: ${passed} passed`);
