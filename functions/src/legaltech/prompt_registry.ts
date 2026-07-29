/**
 * Named prompt versions for LegalTech / attorney AI modules.
 * Phase 0: registry only — callables continue using inline prompts until wired.
 */

import { SECURITY_PREAMBLE_VERSION } from "./security_preamble";

export interface PromptRegistryEntry {
  promptId: string;
  promptVersion: string;
  securityPreambleVersion: string;
  description: string;
  /** Feature flag key that must be on before use (counsel website). */
  featureFlagKey: string;
}

export const PROMPT_REGISTRY: readonly PromptRegistryEntry[] = [
  {
    promptId: "order_aware_message_review",
    promptVersion: "order-aware-review-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "Compare draft messages to verified custody-order rules",
    featureFlagKey: "orderAwareMessageReviewEnabled",
  },
  {
    promptId: "protected_message_view",
    promptVersion: "protected-message-view-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "Logistics summary with immutable original message",
    featureFlagKey: "protectedMessageViewEnabled",
  },
  {
    promptId: "receipt_line_item_ledger",
    promptVersion: "receipt-line-item-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "AI classification for receipt line items (calc elsewhere)",
    featureFlagKey: "receiptLineItemLedgerEnabled",
  },
  {
    promptId: "attorney_case_analytics_narrative",
    promptVersion: "attorney-analytics-narrative-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "Explain precomputed counsel metrics; never invent numbers",
    featureFlagKey: "attorneyAnalyticsEnabled",
  },
  {
    promptId: "deposition_inconsistency_review",
    promptVersion: "deposition-inconsistency-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "Neutral record comparison for attorney review",
    featureFlagKey: "depositionPreparationEnabled",
  },
  {
    promptId: "critical_safety_classifier",
    promptVersion: "critical-safety-v1",
    securityPreambleVersion: SECURITY_PREAMBLE_VERSION,
    description: "Urgent safety language classifier for counsel queue",
    featureFlagKey: "criticalSafetyAlertsEnabled",
  },
] as const;

export function getPromptEntry(promptId: string): PromptRegistryEntry | undefined {
  return PROMPT_REGISTRY.find((p) => p.promptId === promptId);
}
