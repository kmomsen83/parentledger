/**
 * Critical Safety Alerts module (Phase 10).
 *
 * Importing this module has no production effect: callables are only live once
 * the shared functions entrypoint re-exports them AND
 * `criticalSafetyAlertsEnabled` is turned on (default OFF).
 */

export * from "./safety_models";

export {
  SAFETY_TRIGGER_RULES,
  MAX_SCAN_CHARACTERS,
  containsTerm,
  evaluateTriggers,
  normalizeForMatching,
  type SafetySignal,
  type SafetyTriggerRule,
  type TriggerEvaluation,
} from "./safety_triggers";

export {
  SAFETY_CLASSIFIER_PROMPT_ID,
  SAFETY_CLASSIFIER_SCHEMA,
  SAFETY_CLASSIFIER_SYSTEM_PROMPT,
  blendConfidence,
  classifySafetySignals,
  intersectWithDeterministic,
  type AiClassificationSkipReason,
  type SafetyAiClassification,
} from "./safety_ai_boundary";

export {
  DEFAULT_SAFETY_POLICY,
  MAX_EXTERNAL_RECIPIENTS,
  SAFETY_CONSENT_POLICY_VERSION,
  assertActiveSafetyConsent,
  assertSafetyPurpose,
  clampDedupeWindowHours,
  isCategoryEnabled,
  loadSafetyPolicy,
  policyFromDoc,
  sanitizeEnabledCategories,
  sanitizeRecipientUserIds,
  saveSafetyPolicy,
  shouldDispatchExternally,
  type SafetyAlertPolicy,
  type SafetyConsentContext,
} from "./safety_policy";

export {
  getSafetyAlert,
  handleSafetyRelevantEvent,
  listSafetyAlerts,
  scanCaseForSafetySignals,
  setSafetyAlertDisposition,
  timestampFromIso,
  type SafetyPipelineEvent,
  type SafetyPipelineResult,
  type SafetyQueueFilters,
} from "./safety_service";

export {
  evaluateCaseSafetySignals,
  getCriticalSafetyAlert,
  getSafetyAlertPolicy,
  listCriticalSafetyAlerts,
  setCriticalSafetyAlertDisposition,
  updateSafetyAlertPolicy,
} from "./safety_callables";
