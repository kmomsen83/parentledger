/**
 * Phase 10 Critical Safety Alerts selftest — pure logic only
 * (no Firestore, no network, no clock dependence).
 *
 * Run: npm run build && node lib/legaltech/safety/safety_selftest.js
 */

import {
  assertActiveSafetyConsent,
  assertSafetyPurpose,
  clampDedupeWindowHours,
  DEFAULT_SAFETY_POLICY,
  isCategoryEnabled,
  policyFromDoc,
  sanitizeEnabledCategories,
  sanitizeRecipientUserIds,
  SafetyAlertPolicy,
  shouldDispatchExternally,
} from "./safety_policy";
import {
  assertExternalPayloadSafe,
  buildExternalNotificationPayload,
  buildSignalSummary,
  CATEGORY_BASE_SEVERITY,
  confidenceBand,
  dedupeFingerprint,
  DEDUPE_WINDOW_MS,
  FORBIDDEN_EXTERNAL_KEYS,
  isUrgentSeverity,
  isWithinDedupeWindow,
  LEGAL_THRESHOLD_DETERMINATION,
  matterReference,
  normalizeDisposition,
  normalizeExternalAlertMode,
  normalizeSafetyCategory,
  priorityRank,
  resolveSeverity,
  SAFETY_ALERT_CATEGORIES,
  SAFETY_DISPOSITIONS,
  SafetyAlertCategory,
  sanitizeContextRefs,
  statusForDisposition,
} from "./safety_models";
import {
  blendConfidence,
  classifySafetySignals,
  intersectWithDeterministic,
  SAFETY_CLASSIFIER_SYSTEM_PROMPT,
} from "./safety_ai_boundary";
import {
  containsTerm,
  evaluateTriggers,
  normalizeForMatching,
  SAFETY_TRIGGER_RULES,
} from "./safety_triggers";

let failures = 0;
let passes = 0;

function check(name: string, condition: boolean): void {
  if (condition) {
    passes += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}`);
  }
}

function throws(name: string, fn: () => unknown): void {
  try {
    fn();
    check(name, false);
  } catch {
    check(name, true);
  }
}

function categoriesFor(text: string): SafetyAlertCategory[] {
  return evaluateTriggers(text).signals.map((s) => s.category);
}

function section(title: string): void {
  console.log(`\n${title}`);
}

// --- 1. Category set matches the master spec exactly --------------------------

section("1. Categories");

const EXPECTED_CATEGORIES = [
  "possible_abduction_or_concealment",
  "possible_physical_threat",
  "possible_child_safety_danger",
  "possible_weapon_reference",
  "possible_protection_order_contact",
  "police_involvement",
  "possible_intoxicated_exchange",
  "possible_medical_emergency",
  "possible_self_harm",
  "possible_stalking",
  "possible_abandonment",
  "possible_imminent_relocation",
  "emergency_exchange_failure",
  "other_urgent_safety_concern",
];

check("exactly 14 categories", SAFETY_ALERT_CATEGORIES.length === 14);
check(
  "category identifiers match the master spec",
  JSON.stringify([...SAFETY_ALERT_CATEGORIES]) === JSON.stringify(EXPECTED_CATEGORIES)
);
check(
  "every category has a base severity",
  SAFETY_ALERT_CATEGORIES.every((c) => Boolean(CATEGORY_BASE_SEVERITY[c]))
);
check(
  "every category is reachable from at least one trigger rule",
  SAFETY_ALERT_CATEGORIES.every((c) =>
    SAFETY_TRIGGER_RULES.some((r) => r.category === c)
  )
);
check(
  "unknown category normalizes to other_urgent_safety_concern",
  normalizeSafetyCategory("made_up") === "other_urgent_safety_concern"
);

// --- 2. Legal boundary --------------------------------------------------------

section("2. Legal boundary");

check(
  "legalThresholdDetermination is frozen to not_performed",
  LEGAL_THRESHOLD_DETERMINATION === "not_performed"
);
check(
  "classifier prompt forbids legal standards",
  SAFETY_CLASSIFIER_SYSTEM_PROMPT.includes("Never state that a legal standard")
);
check(
  "classifier prompt forbids filing recommendations",
  SAFETY_CLASSIFIER_SYSTEM_PROMPT.includes("Never recommend a filing")
);
check(
  "no disposition implies a legal conclusion or filing",
  !SAFETY_DISPOSITIONS.some((d) =>
    ["ex_parte", "file_motion", "petition", "threshold_met"].some((bad) =>
      d.includes(bad)
    )
  )
);

// --- 3. Deterministic trigger engine ------------------------------------------

section("3. Trigger engine");

check(
  "normalization strips punctuation and pads",
  normalizeForMatching("Hello,   World!") === " hello world "
);
check("empty text normalizes to empty", normalizeForMatching("   ") === "");
check(
  "term matching respects token boundaries",
  containsTerm(normalizeForMatching("he owns a gun"), "gun") &&
    !containsTerm(normalizeForMatching("she is gunning for a promotion"), "gun")
);

check(
  "abduction language detected",
  categoriesFor("you will never see them again, I am not bringing them back").includes(
    "possible_abduction_or_concealment"
  )
);
check(
  "physical threat detected",
  categoriesFor("I'll hurt you when I get there").includes("possible_physical_threat")
);
check(
  "weapon reference detected",
  categoriesFor("he keeps a loaded shotgun in the house").includes(
    "possible_weapon_reference"
  )
);
check(
  "protection order contact detected",
  categoriesFor("there is a restraining order and you violated the order").includes(
    "possible_protection_order_contact"
  )
);
check(
  "police involvement detected",
  categoriesFor("I called the police and filed a police report").includes(
    "police_involvement"
  )
);
check(
  "intoxicated exchange detected",
  categoriesFor("he showed up drunk to the handoff").includes(
    "possible_intoxicated_exchange"
  )
);
check(
  "medical emergency detected",
  categoriesFor("she was unresponsive so we called an ambulance").includes(
    "possible_medical_emergency"
  )
);
check(
  "self harm detected",
  categoriesFor("sometimes I want to end my life").includes("possible_self_harm")
);
check(
  "stalking detected",
  categoriesFor("he was parked outside my house again, following me all day").includes(
    "possible_stalking"
  )
);
check(
  "abandonment detected",
  categoriesFor("no one came to pick him up, I am still waiting at the school").includes(
    "possible_abandonment"
  )
);
check(
  "imminent relocation detected",
  categoriesFor("we're moving to another state next month").includes(
    "possible_imminent_relocation"
  )
);
check(
  "emergency exchange failure detected",
  categoriesFor("you refused to hand over the kids and locked me out").includes(
    "emergency_exchange_failure"
  )
);
check(
  "child safety danger detected",
  categoriesFor("she was left alone in the car for an hour").includes(
    "possible_child_safety_danger"
  )
);

const benign = evaluateTriggers(
  "Can we move the Tuesday pickup to 5pm? Soccer practice runs late."
);
check("benign scheduling text raises no signal", benign.signals.length === 0);
check(
  "engine output is deterministic across runs",
  JSON.stringify(evaluateTriggers("I called the police").signals) ===
    JSON.stringify(evaluateTriggers("I called the police").signals)
);

const weak = evaluateTriggers("bring a knife for the birthday cake");
check(
  "single corroboration-required match is discarded",
  weak.signals.length === 0 && weak.discardedSignals.length === 1
);
check(
  "corroborated weak terms can clear the threshold",
  categoriesFor("he was armed with a knife and brandished it").includes(
    "possible_weapon_reference"
  )
);
check(
  "signals are ordered by descending confidence",
  (() => {
    const s = evaluateTriggers(
      "I called the police because he showed up drunk and said I'll kill you"
    ).signals;
    return s.every((x, i) => i === 0 || s[i - 1].confidence >= x.confidence);
  })()
);
check(
  "scan is bounded",
  evaluateTriggers("a".repeat(20000)).evaluatedCharacters <= 8000
);
check(
  "non-string input is tolerated",
  evaluateTriggers(null).signals.length === 0 &&
    evaluateTriggers(undefined).signals.length === 0 &&
    evaluateTriggers({ a: 1 }).signals.length === 0
);

// --- 4. Severity + confidence policy ------------------------------------------

section("4. Severity and confidence policy");

check("confidence band low", confidenceBand(0.3) === "low");
check("confidence band medium", confidenceBand(0.5) === "medium");
check("confidence band high", confidenceBand(0.8) === "high");

check(
  "critical category with high confidence stays critical",
  resolveSeverity({
    category: "possible_physical_threat",
    confidence: 0.8,
    matchedSignalCount: 1,
  }) === "critical"
);
check(
  "low confidence de-escalates one level",
  resolveSeverity({
    category: "possible_physical_threat",
    confidence: 0.35,
    matchedSignalCount: 1,
  }) === "high"
);
check(
  "corroborated high confidence escalates elevated to high",
  resolveSeverity({
    category: "possible_stalking",
    confidence: 0.9,
    matchedSignalCount: 3,
  }) === "high"
);
check(
  "severity never exceeds critical",
  resolveSeverity({
    category: "possible_self_harm",
    confidence: 1,
    matchedSignalCount: 9,
  }) === "critical"
);
check(
  "critical and high are urgent; elevated and informational are not",
  isUrgentSeverity("critical") &&
    isUrgentSeverity("high") &&
    !isUrgentSeverity("elevated") &&
    !isUrgentSeverity("informational")
);
check(
  "priority rank sorts critical ahead of high",
  priorityRank("critical", 0.5) < priorityRank("high", 1)
);
check(
  "priority rank breaks ties on confidence",
  priorityRank("high", 0.9) < priorityRank("high", 0.4)
);

// --- 5. Duplicate suppression --------------------------------------------------

section("5. Duplicate suppression");

const fpA = dedupeFingerprint({
  caseId: "case1",
  category: "police_involvement",
  triggerRuleIds: ["police.contact", "police.investigation"],
});
const fpB = dedupeFingerprint({
  caseId: "case1",
  category: "police_involvement",
  triggerRuleIds: ["police.investigation", "police.contact"],
});
check("fingerprint is order independent", fpA === fpB);
check(
  "fingerprint differs across matters",
  fpA !==
    dedupeFingerprint({
      caseId: "case2",
      category: "police_involvement",
      triggerRuleIds: ["police.contact", "police.investigation"],
    })
);
check(
  "fingerprint differs across categories",
  fpA !==
    dedupeFingerprint({
      caseId: "case1",
      category: "possible_stalking",
      triggerRuleIds: ["police.contact", "police.investigation"],
    })
);

const now = 1_700_000_000_000;
check(
  "repeat inside the window suppresses",
  isWithinDedupeWindow(now - 60_000, now)
);
check(
  "repeat outside the window creates a new alert",
  !isWithinDedupeWindow(now - DEDUPE_WINDOW_MS - 1, now)
);
check("missing timestamp never suppresses", !isWithinDedupeWindow(0, now));
check(
  "future timestamps never suppress",
  !isWithinDedupeWindow(now + 60_000, now)
);

// --- 6. References only (no evidence copies) -----------------------------------

section("6. Reference hygiene");

const refs = sanitizeContextRefs([
  {
    recordType: "message",
    recordId: "m1",
    recordPath: "cases/c1/conversations/primary/messages/m1",
    occurredAt: "2026-07-26T00:00:00.000Z",
    position: "before",
    text: "raw message body that must not survive",
    childName: "Ava",
  },
  { recordType: "", recordId: "m2" },
  { junk: true },
]);
check("only well-formed refs survive", refs.length === 1);
check(
  "payload fields are stripped from refs",
  !Object.keys(refs[0]).includes("text") && !Object.keys(refs[0]).includes("childName")
);
check("ref position preserved", refs[0].position === "before");
check(
  "context refs are capped at 10",
  sanitizeContextRefs(
    Array.from({ length: 25 }, (_, i) => ({ recordType: "message", recordId: `m${i}` }))
  ).length === 10
);

const summary = buildSignalSummary({
  category: "possible_weapon_reference",
  matchedSignalCount: 2,
  aiCorroborated: false,
});
check("signal summary names the category", summary.includes("weapon reference"));
check(
  "signal summary contains no message content",
  !summary.includes("shotgun") && !summary.includes('"')
);

// --- 7. External notification minimization -------------------------------------

section("7. External notifications");

check(
  "disabled mode produces no payload",
  buildExternalNotificationPayload({
    alertId: "a1",
    caseId: "case1",
    severity: "critical",
    category: "possible_physical_threat",
    detectedAt: "2026-07-26T00:00:00.000Z",
    mode: "disabled",
  }) === null
);

const severityOnly = buildExternalNotificationPayload({
  alertId: "a1",
  caseId: "case1",
  severity: "critical",
  category: "possible_physical_threat",
  detectedAt: "2026-07-26T00:00:00.000Z",
  mode: "severity_only",
})!;
check("severity_only omits the category", severityOnly.category === undefined);
check("payload never carries a raw caseId", !JSON.stringify(severityOnly).includes("case1"));
check(
  "matter reference is opaque and stable",
  severityOnly.matterReference === matterReference("case1") &&
    severityOnly.matterReference !== "case1"
);
check("preview is marked redacted", severityOnly.previewRedacted === true);
check(
  "preview carries no evidence or minor information",
  severityOnly.preview === "A safety signal was flagged for review in the counsel portal."
);
check(
  "payload echoes not_performed",
  severityOnly.legalThresholdDetermination === "not_performed"
);

const withCategory = buildExternalNotificationPayload({
  alertId: "a1",
  caseId: "case1",
  severity: "high",
  category: "police_involvement",
  detectedAt: "2026-07-26T00:00:00.000Z",
  mode: "category_and_severity",
})!;
check("category_and_severity includes the category", withCategory.category === "police_involvement");

check(
  "minimization guard accepts a built payload",
  (() => {
    assertExternalPayloadSafe(withCategory as unknown as Record<string, unknown>);
    return true;
  })()
);
throws("minimization guard rejects message content", () =>
  assertExternalPayloadSafe({ ...withCategory, messageText: "leaked" } as unknown as Record<
    string,
    unknown
  >)
);
throws("minimization guard rejects child information", () =>
  assertExternalPayloadSafe({ ...withCategory, childName: "Ava" } as unknown as Record<
    string,
    unknown
  >)
);
throws("minimization guard rejects an unredacted preview", () =>
  assertExternalPayloadSafe({ ...withCategory, previewRedacted: false } as unknown as Record<
    string,
    unknown
  >)
);
check(
  "forbidden key list covers evidence and minor fields",
  ["messageText", "childName", "senderId", "recordPath"].every((k) =>
    FORBIDDEN_EXTERNAL_KEYS.includes(k)
  )
);

// --- 8. Organization policy ------------------------------------------------------

section("8. Organization policy");

check(
  "default policy disables external alerts",
  DEFAULT_SAFETY_POLICY.externalAlertMode === "disabled"
);
check(
  "default policy disables AI classification",
  DEFAULT_SAFETY_POLICY.aiClassificationEnabled === false
);
check(
  "unknown external mode falls back to disabled",
  normalizeExternalAlertMode("send_everything") === "disabled"
);
check(
  "invalid categories are dropped",
  sanitizeEnabledCategories(["police_involvement", "nonsense"]).length === 1
);
check(
  "selecting every category means no filter",
  sanitizeEnabledCategories([...SAFETY_ALERT_CATEGORIES]).length === 0
);
check(
  "recipients are deduped and capped",
  sanitizeRecipientUserIds([...Array(40).keys()].map(() => "u1")).length === 1 &&
    sanitizeRecipientUserIds([...Array(40).keys()].map((i) => `u${i}`)).length === 25
);
check(
  "dedupe window is clamped to 1-72 hours",
  clampDedupeWindowHours(0) === 1 &&
    clampDedupeWindowHours(500) === 72 &&
    clampDedupeWindowHours("abc") === 6
);

const emptyPolicy = policyFromDoc("org1", undefined);
check("missing policy doc yields safe defaults", emptyPolicy.externalAlertMode === "disabled");
check("empty category filter allows all", isCategoryEnabled(emptyPolicy, "police_involvement"));

const narrowed = policyFromDoc("org1", { enabledCategories: ["police_involvement"] });
check("category filter excludes others", !isCategoryEnabled(narrowed, "possible_stalking"));

const externalPolicy: SafetyAlertPolicy = {
  ...DEFAULT_SAFETY_POLICY,
  organizationId: "org1",
  externalAlertMode: "severity_only",
  minimumExternalSeverity: "high",
  externalRecipientUserIds: ["u1"],
};
check(
  "external dispatch requires the feature flag",
  !shouldDispatchExternally({
    policy: externalPolicy,
    severity: "critical",
    externalAlertsFlagEnabled: false,
  })
);
check(
  "external dispatch requires a recipient",
  !shouldDispatchExternally({
    policy: { ...externalPolicy, externalRecipientUserIds: [] },
    severity: "critical",
    externalAlertsFlagEnabled: true,
  })
);
check(
  "external dispatch respects the severity floor",
  !shouldDispatchExternally({
    policy: externalPolicy,
    severity: "elevated",
    externalAlertsFlagEnabled: true,
  })
);
check(
  "external dispatch allowed when every gate passes",
  shouldDispatchExternally({
    policy: externalPolicy,
    severity: "critical",
    externalAlertsFlagEnabled: true,
  })
);

// --- 9. Consent + purpose limitation ---------------------------------------------

section("9. Consent and purpose limitation");

const consent = assertActiveSafetyConsent({
  caseId: "case1",
  attorneyUserId: "att1",
  caseLink: {
    consentVersion: "attorney_client_v1",
    consentGrantedAt: "2026-01-01T00:00:00.000Z",
    consentRevokedAt: null,
  },
});
check("active consent resolves", consent.consentVersion === "attorney_client_v1");
check("consent records the purpose", consent.purpose === "critical_safety_review");

throws("revoked consent denies access", () =>
  assertActiveSafetyConsent({
    caseId: "case1",
    attorneyUserId: "att1",
    caseLink: {
      consentVersion: "attorney_client_v1",
      consentGrantedAt: "2026-01-01T00:00:00.000Z",
      consentRevokedAt: "2026-06-01T00:00:00.000Z",
    },
  })
);
throws("missing consent denies access", () =>
  assertActiveSafetyConsent({ caseId: "case1", attorneyUserId: "att1", caseLink: {} })
);
check(
  "default purpose is accepted",
  assertSafetyPurpose(undefined) === "critical_safety_review"
);
throws("a different purpose is refused", () => assertSafetyPurpose("marketing_analytics"));

// --- 10. AI boundary ---------------------------------------------------------------

section("10. AI classification boundary");

check(
  "model cannot introduce a new category",
  intersectWithDeterministic(
    ["possible_self_harm", "possible_physical_threat"],
    ["possible_physical_threat"]
  ).length === 1
);
check(
  "invalid category strings are dropped",
  intersectWithDeterministic(["not_a_category"], ["possible_physical_threat"]).length === 0
);
check(
  "non-array model output is tolerated",
  intersectWithDeterministic("possible_self_harm", ["possible_self_harm"]).length === 0
);
check(
  "absent AI confidence leaves the deterministic value untouched",
  blendConfidence(0.6, null, false) === 0.6
);
check(
  "corroboration can only nudge confidence upward by 0.15",
  blendConfidence(0.5, 1, true) <= 0.65
);
check(
  "contradiction can only nudge confidence downward",
  blendConfidence(0.6, 0.1, false) < 0.6
);
check(
  "blended confidence stays within 0..1",
  blendConfidence(1, 1, true) <= 1 && blendConfidence(0, 0, false) >= 0
);

// --- 11. Disposition workflow --------------------------------------------------------

section("11. Disposition workflow");

check("acknowledged keeps the alert in review", statusForDisposition("acknowledged") === "in_review");
check("monitoring keeps the alert in review", statusForDisposition("monitoring") === "in_review");
check("no_further_action closes the alert", statusForDisposition("no_further_action") === "closed");
check(
  "not_a_safety_concern closes the alert",
  statusForDisposition("not_a_safety_concern") === "closed"
);
check("duplicate closes the alert", statusForDisposition("duplicate") === "closed");
check("valid disposition normalizes", normalizeDisposition("Acknowledged") === "acknowledged");
throws("unsupported disposition is rejected", () => normalizeDisposition("file_ex_parte"));

// --- 12. AI skip path (async, no provider) ---------------------------------------------

async function asyncChecks(): Promise<void> {
  section("12. AI skip paths");

  const noSignal = await classifySafetySignals({
    provider: null,
    policyAllowsAi: true,
    text: "anything",
    deterministicCategories: [],
    idempotencyKey: "k",
  });
  check("no deterministic signal skips the model", noSignal.skipReason === "no_deterministic_signal");

  const policyOff = await classifySafetySignals({
    provider: null,
    policyAllowsAi: false,
    text: "anything",
    deterministicCategories: ["police_involvement"],
    idempotencyKey: "k",
  });
  check("policy disabled skips the model", policyOff.skipReason === "policy_disabled");

  const noProvider = await classifySafetySignals({
    provider: null,
    policyAllowsAi: true,
    text: "anything",
    deterministicCategories: ["police_involvement"],
    idempotencyKey: "k",
  });
  check("absent provider skips the model", noProvider.skipReason === "provider_not_configured");
  check("skipped classification is never invoked", noProvider.invoked === false);
  check(
    "skipped classification still reports not_performed",
    noProvider.legalThresholdDetermination === "not_performed"
  );

  const failing = await classifySafetySignals({
    provider: {
      generateStructured: async () => {
        throw new Error("provider exploded");
      },
    },
    policyAllowsAi: true,
    text: "anything",
    deterministicCategories: ["police_involvement"],
    idempotencyKey: "k",
  });
  check("provider failure degrades to deterministic", failing.skipReason === "provider_error");

  console.log(
    `\n${failures === 0 ? "PASS" : "FAIL"} safety_selftest — ${passes} passed, ${failures} failed`
  );
  console.log(
    JSON.stringify({
      ok: failures === 0,
      suite: "critical_safety_alert_selftest",
      passes,
      failures,
      categoryCount: SAFETY_ALERT_CATEGORIES.length,
      triggerRuleCount: SAFETY_TRIGGER_RULES.length,
    })
  );
  if (failures > 0) process.exitCode = 1;
}

void asyncChecks();
