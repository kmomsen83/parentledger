/**
 * LegalTech / attorney Case Intelligence feature flags.
 * Server default: OFF when missing from appConfig/featureFlags.
 */

import { isFeatureFlagEnabled } from "../finance/feature_flags";

/** Firestore keys (camelCase to match master spec). */
export const LEGALTECH_FEATURE_FLAG_KEYS = [
  "orderAwareMessageReviewEnabled",
  "protectedMessageViewEnabled",
  "receiptLineItemLedgerEnabled",
  "attorneyCaseIntelligenceEnabled",
  "chronologicalExhibitBuilderEnabled",
  "attorneyAnalyticsEnabled",
  "jointDecisionLogEnabled",
  "depositionPreparationEnabled",
  "legalIntegrationHubEnabled",
  "clioIntegrationEnabled",
  "myCaseIntegrationEnabled",
  "smokeballIntegrationEnabled",
  "evidenceIntegrityEnabled",
  "signedCheckpointsEnabled",
  "financialReviewEnabled",
  "interestScenariosEnabled",
  "evidenceAuthenticationEnabled",
  "custodianCertificationWorkflowEnabled",
  "jurisdictionalRulesCenterEnabled",
  "recordedParentingActivityEnabled",
  "criticalSafetyAlertsEnabled",
  "externalSafetyAlertsEnabled",
  "redactionEnabled",
  // Phase 3.1 — team-shared attorney exhibit workspaces (all OFF by default).
  "teamSharedExhibitsEnabled",
  "teamExhibitVersioningEnabled",
  "teamExhibitLockingEnabled",
  "teamExhibitActivityLogEnabled",
  // Phase 4 — attorney analytics + decision logs (all OFF by default).
  "attorneyAnalyticsDashboardEnabled",
  "attorneyTimelineAnalyticsEnabled",
  "attorneyEvidenceGraphEnabled",
  "attorneyConflictDetectionEnabled",
  "attorneyMissingEvidenceEnabled",
  "attorneyAiExhibitOrganizationEnabled",
  "attorneyAiChronologyEnabled",
  "attorneyDecisionLogEnabled",
  "attorneyStrategyWorkspaceEnabled",
  "attorneyCaseReadinessEnabled",
  "attorneyAnalyticsReportsEnabled",
] as const;

export type LegaltechFeatureFlagKey = (typeof LEGALTECH_FEATURE_FLAG_KEYS)[number];

export async function isLegaltechFlagEnabled(
  key: LegaltechFeatureFlagKey
): Promise<boolean> {
  return isFeatureFlagEnabled(key);
}

export async function assertLegaltechFlagEnabled(
  key: LegaltechFeatureFlagKey
): Promise<void> {
  const on = await isLegaltechFlagEnabled(key);
  if (!on) {
    const { HttpsError } = await import("firebase-functions/v2/https");
    throw new HttpsError(
      "failed-precondition",
      "This attorney feature is not enabled."
    );
  }
}
