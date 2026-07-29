/**
 * LegalTech foundations for the attorney website (Phase 0).
 * Safe to import; does not change production behavior until callables wire it.
 */

export {
  SECURITY_PREAMBLE,
  SECURITY_PREAMBLE_VERSION,
  applySecurityPreamble,
} from "./security_preamble";

export {
  type AttorneyOrgRole,
  type CounselCapacity,
  type AttorneyPermissionKey,
  type AttorneyOrganizationDoc,
  type AttorneyOrganizationMemberDoc,
  DEFAULT_COUNSEL_PERMISSIONS,
  DEFAULT_STAFF_PERMISSIONS,
  hasAttorneyPermission,
  normalizePermissionKeys,
} from "./attorney_org_models";

export {
  writeLegaltechAuditEvent,
  AUDIT_EVENT_SCHEMA_VERSION,
  type LegaltechAuditEventType,
} from "./audit_event";

export {
  parseJsonObject,
  validateSimpleObjectSchema,
  parseAndValidate,
  type SimpleObjectSchema,
  type SchemaValidationResult,
  type SchemaValidationStatus,
} from "./json_schema_validate";

export {
  PROMPT_REGISTRY,
  getPromptEntry,
  type PromptRegistryEntry,
} from "./prompt_registry";

export {
  GeminiStructuredAiProvider,
  type StructuredAiProvider,
  type StructuredAiGenerateRequest,
  type StructuredAiGenerateResult,
} from "./structured_ai_provider";

export {
  requireAttorneyUid,
  assertAttorneyCaseAccess,
  requireAttorneyMatterAccess,
} from "./attorney_authz";

export {
  LEGALTECH_FEATURE_FLAG_KEYS,
  isLegaltechFlagEnabled,
  assertLegaltechFlagEnabled,
  type LegaltechFeatureFlagKey,
} from "./feature_flags_legaltech";

export {
  verifyCaseEvidenceIntegrity,
  createEvidenceIntegritySnapshot,
  createIntegrityCheckpoint,
  verifyIntegrityCheckpoint,
  generateEvidenceManifest,
} from "./integrity/integrity_callables";

// Phase 4 — attorney analytics + decision logs (flags OFF by default).
export {
  getAttorneyCaseAnalytics,
  getAttorneyTimelineAnalytics,
  getAttorneyEvidenceGraph,
  getAttorneyCaseReadiness,
  detectAttorneyEvidenceConflicts,
  detectAttorneyMissingEvidence,
  generateAttorneyAiExhibitOrganization,
  generateAttorneyAiChronology,
  generateAttorneyAnalyticsReport,
  getAttorneyCollaborationAnalytics,
} from "./analytics/analytics_callables";

export {
  listAttorneyDecisionLogs,
  createAttorneyDecisionLog,
  updateAttorneyDecisionLog,
  listAttorneyStrategyNotes,
  upsertAttorneyStrategyNote,
} from "./decision_logs/decision_log_callables";
