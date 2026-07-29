/**
 * Phase 8 selftest — pure business-day / deadline / effective-date /
 * conflict / applicability / data-completeness engines.
 * Run: npm run build && node lib/legaltech/jurisdictional/jurisdictional_selftest.js
 */

import {
  addBusinessDays,
  assertNoLlmControllingLaw,
  computeDeadline,
  computeParentingDataCompleteness,
  detectRuleConflicts,
  evidenceLevelRequiresConfirmation,
  filterEffectiveRules,
  isBusinessDay,
  isRuleEffectiveOn,
  isWeekend,
  resolveApplicability,
} from "./jurisdictional_engine";
import {
  LegalContentRule,
  PARENTING_ACTIVITY_DISCLOSURE,
  ParentingActivityEntry,
} from "./jurisdictional_models";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function sampleRule(
  partial: Partial<LegalContentRule> & Pick<LegalContentRule, "legalRuleId">
): LegalContentRule {
  return {
    legalRuleId: partial.legalRuleId,
    jurisdiction: partial.jurisdiction ?? "US-TX",
    authorityType: partial.authorityType ?? "statute",
    citation: partial.citation ?? "Tex. Fam. Code § 1",
    officialSource: partial.officialSource ?? "https://example.invalid/statute",
    title: partial.title ?? "Sample",
    conditions: partial.conditions ?? [],
    exceptions: partial.exceptions ?? [],
    topicKeys: partial.topicKeys ?? [],
    effectiveFrom: partial.effectiveFrom ?? "2020-01-01",
    effectiveTo: partial.effectiveTo ?? null,
    reviewStatus: partial.reviewStatus ?? "approved",
    reviewerUid: partial.reviewerUid ?? "reviewer-1",
    lastCheckedAt: partial.lastCheckedAt ?? "2026-01-01",
    supersedesIds: partial.supersedesIds ?? [],
    supersededByIds: partial.supersededByIds ?? [],
    contentVersion: partial.contentVersion ?? 1,
    schemaVersion: partial.schemaVersion ?? "legal-content-v1",
    sourceRef: partial.sourceRef ?? null,
  };
}

function main(): void {
  // Weekends / business days
  assert(isWeekend("2026-07-25") === true, "Sat is weekend"); // Saturday
  assert(isWeekend("2026-07-26") === true, "Sun is weekend");
  assert(isWeekend("2026-07-27") === false, "Mon not weekend");
  assert(isBusinessDay("2026-07-27") === true, "Mon business");
  assert(isBusinessDay("2026-07-25") === false, "Sat not business");
  assert(
    isBusinessDay("2026-07-27", ["2026-07-27"]) === false,
    "holiday not business"
  );

  // addBusinessDays: Fri + 1 business day => Mon
  const friPlus1 = addBusinessDays("2026-07-24", 1); // Friday
  assert(friPlus1.date === "2026-07-27", `Fri+1bd got ${friPlus1.date}`);
  assert(friPlus1.skipped === 2, `skipped weekend got ${friPlus1.skipped}`);

  // Calendar deadline
  const cal = computeDeadline({
    triggerDate: "2026-07-01",
    days: 10,
    countingMode: "calendar",
  });
  assert(cal.deadlineDate === "2026-07-11", `cal deadline got ${cal.deadlineDate}`);
  assert(cal.calculationVersion === "deadline-calc-v1", "deadline version");

  // Business deadline: Thu + 2 bd => Mon
  const biz = computeDeadline({
    triggerDate: "2026-07-23", // Thursday
    days: 2,
    countingMode: "business",
  });
  assert(biz.deadlineDate === "2026-07-27", `biz deadline got ${biz.deadlineDate}`);

  // Effective dates
  const active = sampleRule({
    legalRuleId: "r1",
    effectiveFrom: "2024-01-01",
    effectiveTo: "2026-12-31",
    reviewStatus: "approved",
  });
  assert(isRuleEffectiveOn(active, "2026-07-26") === true, "effective in window");
  assert(isRuleEffectiveOn(active, "2023-12-31") === false, "before effective");
  assert(
    isRuleEffectiveOn(
      sampleRule({ legalRuleId: "draft", reviewStatus: "draft" }),
      "2026-07-26"
    ) === false,
    "draft not auto-applicable"
  );
  assert(
    filterEffectiveRules(
      [
        active,
        sampleRule({
          legalRuleId: "r2",
          reviewStatus: "superseded",
        }),
      ],
      "2026-07-26"
    ).length === 1,
    "filter drops superseded"
  );

  // Conflicts require attorney confirmation; LLM never selects controlling law
  const a = sampleRule({
    legalRuleId: "statute-exchange",
    authorityType: "statute",
    topicKeys: ["exchange_location"],
  });
  const b = sampleRule({
    legalRuleId: "order-exchange",
    authorityType: "custody_order_rule",
    topicKeys: ["exchange_location"],
  });
  const conflicts = detectRuleConflicts([a, b]);
  assert(conflicts.length === 1, "one conflict");
  assert(conflicts[0].requiresAttorneyConfirmation === true, "needs confirmation");
  assert(
    conflicts[0].label.includes("Possible inconsistency"),
    "labeled inconsistency not violation"
  );

  const pending = resolveApplicability({
    jurisdiction: "US-TX",
    asOfDate: "2026-07-26",
    libraryCandidates: [a],
    caseSpecificRules: [b],
  });
  assert(pending.controllingLawSelectedByLlm === false, "no LLM selection");
  assert(
    pending.pendingConfirmationRuleIds.length === 2,
    "both pending without confirmation"
  );
  assert(pending.applicableRuleIds.length === 0, "none applicable until confirm");

  const confirmed = resolveApplicability({
    jurisdiction: "US-TX",
    asOfDate: "2026-07-26",
    libraryCandidates: [a],
    caseSpecificRules: [b],
    attorneyConfirmedRuleIds: ["order-exchange"],
  });
  assert(
    confirmed.applicableRuleIds.includes("order-exchange"),
    "confirmed applies"
  );
  assert(
    confirmed.pendingConfirmationRuleIds.includes("statute-exchange"),
    "other still pending"
  );

  let llmBlocked = false;
  try {
    assertNoLlmControllingLaw(true);
  } catch {
    llmBlocked = true;
  }
  assert(llmBlocked, "LLM controlling-law blocked");

  // Parenting activity completeness + disclosure
  const activities: ParentingActivityEntry[] = [
    {
      activityId: "1",
      activityType: "exchange",
      occurredAt: "2026-07-01T12:00:00.000Z",
      evidenceLevel: "system_verified",
      confirmationRequired: false,
      confirmed: true,
      sourceRef: {
        recordType: "timeline",
        recordId: "1",
        recordPath: "cases/c/timeline/1",
      },
      attributedPartyId: "p1",
    },
    {
      activityId: "2",
      activityType: "overnight",
      occurredAt: "2026-07-02T12:00:00.000Z",
      evidenceLevel: "AI_suggested",
      confirmationRequired: true,
      confirmed: false,
      sourceRef: {
        recordType: "timeline",
        recordId: "2",
        recordPath: "cases/c/timeline/2",
      },
      attributedPartyId: null,
    },
    {
      activityId: "3",
      activityType: "exchange",
      occurredAt: "2026-07-03T12:00:00.000Z",
      evidenceLevel: "unattributed",
      confirmationRequired: false,
      confirmed: false,
      sourceRef: {
        recordType: "timeline",
        recordId: "3",
        recordPath: "cases/c/timeline/3",
      },
      attributedPartyId: null,
    },
    {
      activityId: "4",
      activityType: "exchange",
      occurredAt: "2026-07-04T12:00:00.000Z",
      evidenceLevel: "disputed",
      confirmationRequired: false,
      confirmed: false,
      sourceRef: {
        recordType: "timeline",
        recordId: "4",
        recordPath: "cases/c/timeline/4",
      },
      attributedPartyId: "p2",
    },
  ];

  assert(
    evidenceLevelRequiresConfirmation("AI_suggested", false) === true,
    "AI needs confirm"
  );
  assert(
    evidenceLevelRequiresConfirmation("AI_suggested", true) === false,
    "AI confirmed ok"
  );

  const summary = computeParentingDataCompleteness({
    analysisPeriodStart: "2026-07-01",
    analysisPeriodEnd: "2026-07-31",
    activities,
    includedSources: ["timeline"],
  });
  assert(summary.totalRecordedActivities === 4, "total activities");
  assert(summary.attributedActivities === 1, "attributed");
  assert(summary.unattributedActivities === 1, "unattributed");
  assert(summary.disputedActivities === 1, "disputed");
  assert(summary.aiSuggestedActivities === 1, "ai suggested");
  assert(summary.awaitingConfirmationCount === 1, "awaiting");
  assert(summary.disclosure === PARENTING_ACTIVITY_DISCLOSURE, "disclosure");
  assert(summary.primaryCaregiverDetermined === false, "no primary caregiver");
  assert(summary.statusQuoDetermined === false, "no status quo");
  assert(
    summary.activitiesOutsideParentLedgerIncluded === false,
    "outside PL excluded"
  );
  assert(
    summary.excludedSources.includes("activities_outside_parentledger"),
    "excluded sources listed"
  );
  assert(
    summary.dataCompletenessScore >= 0 && summary.dataCompletenessScore <= 100,
    "score range"
  );

  console.log(
    JSON.stringify({
      ok: true,
      suite: "jurisdictional_selftest",
      deadlineCal: cal.deadlineDate,
      deadlineBiz: biz.deadlineDate,
      conflictCount: conflicts.length,
      completenessScore: summary.dataCompletenessScore,
    })
  );
}

main();
