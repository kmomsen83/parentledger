/**
 * Pure deterministic engines for Phase 8:
 * business days, deadlines, effective-date filtering, conflict detection,
 * applicability (no LLM controlling-law selection), and parenting
 * data-completeness analytics.
 */

import {
  ACTIVITY_EVIDENCE_LEVELS,
  APPLICABILITY_SCHEMA_VERSION,
  ApplicabilityResult,
  ATTRIBUTED_EVIDENCE_LEVELS,
  ActivityEvidenceLevel,
  DATA_COMPLETENESS_CALCULATION_VERSION,
  DEADLINE_CALCULATION_VERSION,
  DeadlineComputationInput,
  DeadlineComputationResult,
  LegalContentRule,
  PARENTING_ACTIVITY_DISCLOSURE,
  PARENTING_ACTIVITY_REPORT_SCHEMA_VERSION,
  ParentingActivityEntry,
  ParentingActivityReportSummary,
  RuleConflict,
  clampInt,
  isIsoDateOnly,
  toDateOnlyIso,
} from "./jurisdictional_models";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseDateOnly(iso: string): Date {
  const s = toDateOnlyIso(iso);
  if (!s || !isIsoDateOnly(s)) {
    throw new Error(`Invalid date-only ISO: ${iso}`);
  }
  const [y, m, d] = s.split("-").map((x) => Number(x));
  return new Date(Date.UTC(y, m - 1, d));
}

function formatDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addCalendarDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * MS_PER_DAY);
}

function dayOfWeekUtc(d: Date): number {
  return d.getUTCDay(); // 0=Sun … 6=Sat
}

/** Saturday/Sunday are never business days. */
export function isWeekend(dateIso: string): boolean {
  const dow = dayOfWeekUtc(parseDateOnly(dateIso));
  return dow === 0 || dow === 6;
}

export function isBusinessDay(
  dateIso: string,
  holidays: readonly string[] = []
): boolean {
  const day = toDateOnlyIso(dateIso);
  if (!day) return false;
  if (isWeekend(day)) return false;
  const holidaySet = new Set(
    holidays.map((h) => toDateOnlyIso(h)).filter((x): x is string => !!x)
  );
  return !holidaySet.has(day);
}

/**
 * Advance (or retreat when days < 0) by N business days.
 * The start date is not counted; day 1 is the next business day forward.
 */
export function addBusinessDays(
  startIso: string,
  days: number,
  holidays: readonly string[] = []
): { date: string; skipped: number } {
  if (!Number.isFinite(days) || days === 0) {
    const start = toDateOnlyIso(startIso) ?? startIso;
    return { date: start, skipped: 0 };
  }
  const direction = days > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(days));
  let cursor = parseDateOnly(startIso);
  let skipped = 0;
  while (remaining > 0) {
    cursor = addCalendarDays(cursor, direction);
    const iso = formatDateOnly(cursor);
    if (isBusinessDay(iso, holidays)) {
      remaining -= 1;
    } else {
      skipped += 1;
    }
  }
  return { date: formatDateOnly(cursor), skipped };
}

export function computeDeadline(
  input: DeadlineComputationInput,
  appliedRuleIds: string[] = []
): DeadlineComputationResult {
  const trigger = toDateOnlyIso(input.triggerDate);
  if (!trigger) {
    throw new Error("triggerDate must be a valid ISO date.");
  }
  const days = Math.trunc(input.days);
  if (!Number.isFinite(days) || days < 0) {
    throw new Error("days must be a non-negative integer.");
  }
  const holidays = input.holidays ?? [];

  let deadlineDate: string;
  let businessDaysSkipped = 0;

  if (input.countingMode === "business") {
    if (days === 0) {
      deadlineDate = trigger;
    } else {
      const result = addBusinessDays(trigger, days, holidays);
      deadlineDate = result.date;
      businessDaysSkipped = result.skipped;
    }
  } else {
    // Calendar days: exclusive of trigger by default (common filing convention).
    const offset =
      input.excludeTriggerDay === false ? Math.max(0, days - 1) : days;
    deadlineDate = formatDateOnly(
      addCalendarDays(parseDateOnly(trigger), offset)
    );
  }

  return {
    calculationVersion: DEADLINE_CALCULATION_VERSION,
    triggerDate: trigger,
    days,
    countingMode: input.countingMode,
    deadlineDate,
    businessDaysSkipped,
    appliedRuleIds: [...appliedRuleIds],
  };
}

/** Inclusive effective-window check (date-only). */
export function isRuleEffectiveOn(
  rule: Pick<LegalContentRule, "effectiveFrom" | "effectiveTo" | "reviewStatus">,
  asOfIso: string
): boolean {
  const asOf = toDateOnlyIso(asOfIso);
  if (!asOf) return false;
  if (rule.reviewStatus === "rejected" || rule.reviewStatus === "superseded") {
    return false;
  }
  if (rule.reviewStatus === "draft" || rule.reviewStatus === "pending_review") {
    // Draft/pending may be candidates but are not auto-applicable.
    return false;
  }
  const from = rule.effectiveFrom ? toDateOnlyIso(rule.effectiveFrom) : null;
  const to = rule.effectiveTo ? toDateOnlyIso(rule.effectiveTo) : null;
  if (from && asOf < from) return false;
  if (to && asOf > to) return false;
  return true;
}

export function filterEffectiveRules(
  rules: readonly LegalContentRule[],
  asOfIso: string
): LegalContentRule[] {
  return rules.filter((r) => isRuleEffectiveOn(r, asOfIso));
}

/**
 * Detect topic collisions across authority types. Conflicts always require
 * attorney confirmation — the engine never picks a winner.
 */
export function detectRuleConflicts(
  rules: readonly LegalContentRule[]
): RuleConflict[] {
  const byTopic = new Map<string, LegalContentRule[]>();
  for (const rule of rules) {
    const topics =
      rule.topicKeys.length > 0
        ? rule.topicKeys
        : rule.conditions.length > 0
          ? rule.conditions
          : ["_untagged"];
    for (const topic of topics) {
      const list = byTopic.get(topic) ?? [];
      list.push(rule);
      byTopic.set(topic, list);
    }
  }

  const conflicts: RuleConflict[] = [];
  for (const [topicKey, group] of byTopic) {
    if (topicKey === "_untagged") continue;
    if (group.length < 2) continue;
    const authorityTypes = new Set(group.map((r) => r.authorityType));
    if (authorityTypes.size < 2 && group.length < 2) continue;
    // Distinct rule ids on same topic → possible inconsistency.
    const ids = [...new Set(group.map((r) => r.legalRuleId))];
    if (ids.length < 2) continue;
    conflicts.push({
      conflictId: `conflict:${topicKey}:${ids.slice().sort().join("+")}`,
      topicKey,
      ruleIds: ids,
      severity: "possible_inconsistency",
      label: `Possible inconsistency on topic "${topicKey}" across ${ids.length} candidate rules. Attorney confirmation required before treating any as controlling.`,
      requiresAttorneyConfirmation: true,
    });
  }
  return conflicts;
}

export interface ResolveApplicabilityInput {
  jurisdiction: string;
  asOfDate: string;
  libraryCandidates: LegalContentRule[];
  caseSpecificRules: LegalContentRule[];
  /** Rule IDs previously confirmed by counsel for this matter/topic. */
  attorneyConfirmedRuleIds?: string[];
}

/**
 * Candidate retrieval + conflict gating. Never selects controlling law via LLM.
 * When conflicts exist, applicable set is limited to attorney-confirmed IDs
 * that intersect the conflict; otherwise all effective candidates apply.
 */
export function resolveApplicability(
  input: ResolveApplicabilityInput
): ApplicabilityResult {
  const asOf = toDateOnlyIso(input.asOfDate) ?? input.asOfDate;
  const confirmed = new Set(input.attorneyConfirmedRuleIds ?? []);

  const libraryEffective = filterEffectiveRules(input.libraryCandidates, asOf);
  const caseEffective = filterEffectiveRules(input.caseSpecificRules, asOf);

  const candidateRuleIds = libraryEffective.map((r) => r.legalRuleId);
  const caseSpecificRuleIds = caseEffective.map((r) => r.legalRuleId);

  const pooled = [...libraryEffective, ...caseEffective];
  const conflicts = detectRuleConflicts(pooled);

  const conflictedIds = new Set<string>();
  for (const c of conflicts) {
    for (const id of c.ruleIds) conflictedIds.add(id);
  }

  const pendingConfirmationRuleIds: string[] = [];
  const applicableRuleIds: string[] = [];

  for (const rule of pooled) {
    if (conflictedIds.has(rule.legalRuleId)) {
      if (confirmed.has(rule.legalRuleId)) {
        applicableRuleIds.push(rule.legalRuleId);
      } else {
        pendingConfirmationRuleIds.push(rule.legalRuleId);
      }
    } else {
      applicableRuleIds.push(rule.legalRuleId);
    }
  }

  const notes: string[] = [
    "Controlling law is never selected by an LLM. Conflicts require attorney confirmation.",
    "Results describe possible inconsistencies, not legal violations.",
  ];
  if (pendingConfirmationRuleIds.length > 0) {
    notes.push(
      `${pendingConfirmationRuleIds.length} rule(s) await attorney confirmation due to topic conflicts.`
    );
  }

  return {
    schemaVersion: APPLICABILITY_SCHEMA_VERSION,
    calculationVersion: DEADLINE_CALCULATION_VERSION,
    asOfDate: asOf,
    jurisdiction: input.jurisdiction,
    candidateRuleIds: [...new Set(candidateRuleIds)],
    caseSpecificRuleIds: [...new Set(caseSpecificRuleIds)],
    applicableRuleIds: [...new Set(applicableRuleIds)],
    conflicts,
    pendingConfirmationRuleIds: [...new Set(pendingConfirmationRuleIds)],
    attorneyConfirmedRuleIds: [...confirmed],
    controllingLawSelectedByLlm: false,
    notes,
  };
}

export function evidenceLevelRequiresConfirmation(
  level: ActivityEvidenceLevel,
  confirmed: boolean
): boolean {
  return level === "AI_suggested" && !confirmed;
}

export function isAttributedEvidenceLevel(
  level: ActivityEvidenceLevel
): boolean {
  return (ATTRIBUTED_EVIDENCE_LEVELS as readonly string[]).includes(level);
}

export interface DataCompletenessInput {
  analysisPeriodStart: string;
  analysisPeriodEnd: string;
  activities: ParentingActivityEntry[];
  includedSources: string[];
  /** Always disclose that outside-PL sources are excluded. */
  knownLimitations?: string[];
}

/**
 * Data-completeness score (0–100) over ParentLedger-recorded activities only.
 * Does not estimate missing real-world parenting time.
 */
export function computeParentingDataCompleteness(
  input: DataCompletenessInput
): ParentingActivityReportSummary {
  const activities = input.activities;
  let attributed = 0;
  let unattributed = 0;
  let disputed = 0;
  let aiSuggested = 0;
  let awaiting = 0;

  for (const a of activities) {
    if (a.evidenceLevel === "disputed") disputed += 1;
    if (a.evidenceLevel === "AI_suggested") aiSuggested += 1;
    if (a.evidenceLevel === "unattributed") unattributed += 1;
    if (isAttributedEvidenceLevel(a.evidenceLevel)) attributed += 1;
    if (evidenceLevelRequiresConfirmation(a.evidenceLevel, a.confirmed)) {
      awaiting += 1;
    }
  }

  const total = activities.length;
  // Completeness favors attributed + confirmed rows; AI_suggested awaiting
  // confirmation and disputed rows reduce the score.
  let score = 0;
  if (total > 0) {
    const attributableShare = attributed / total;
    const disputePenalty = disputed / total;
    const awaitingPenalty = awaiting / total;
    score = clampInt(
      Math.round(
        100 * attributableShare * (1 - 0.35 * disputePenalty - 0.4 * awaitingPenalty)
      ),
      0,
      100
    );
  }

  const limitations = [
    "Report includes only activities recorded in ParentLedger.",
    "Activities outside ParentLedger are excluded and are not estimated.",
    "This report does not determine primary caregiver or legal status quo.",
    ...(input.knownLimitations ?? []),
  ];

  return {
    schemaVersion: PARENTING_ACTIVITY_REPORT_SCHEMA_VERSION,
    calculationVersion: DATA_COMPLETENESS_CALCULATION_VERSION,
    analysisPeriodStart:
      toDateOnlyIso(input.analysisPeriodStart) ?? input.analysisPeriodStart,
    analysisPeriodEnd:
      toDateOnlyIso(input.analysisPeriodEnd) ?? input.analysisPeriodEnd,
    includedSources: [...input.includedSources],
    excludedSources: [
      "activities_outside_parentledger",
      "unrecorded_parenting_time",
      "third_party_calendars_not_synced",
    ],
    totalRecordedActivities: total,
    attributedActivities: attributed,
    unattributedActivities: unattributed,
    disputedActivities: disputed,
    aiSuggestedActivities: aiSuggested,
    awaitingConfirmationCount: awaiting,
    dataCompletenessScore: score,
    knownLimitations: limitations,
    disclosure: PARENTING_ACTIVITY_DISCLOSURE,
    primaryCaregiverDetermined: false,
    statusQuoDetermined: false,
    activitiesOutsideParentLedgerIncluded: false,
  };
}

/** Guard used by callables: reject any attempt to set LLM-chosen controlling law. */
export function assertNoLlmControllingLaw(flag: unknown): void {
  if (flag === true) {
    throw new Error(
      "LLM may not independently select controlling law. Attorney confirmation is required."
    );
  }
}

export function allEvidenceLevels(): readonly ActivityEvidenceLevel[] {
  return ACTIVITY_EVIDENCE_LEVELS;
}
