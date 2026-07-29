/**
 * Phase 9 — Custodian Certification Workflow barrel.
 * Intentionally NOT re-exported from functions/src/index.ts in this phase
 * (shared file, outside owned paths). No deploy; flags OFF by default.
 */

export * from "./custodian_models";
export * from "./custodian_state_machine";
export * from "./signature_provider";
export {
  requireCustodianRole,
  requireTemplateAdmin,
  type CustodianContext,
  type CustodianRoleNeed,
} from "./custodian_authz";
export {
  generateDraftPackage,
  transitionPackage,
  resubmitPackage,
  appendInformationalReviewEvent,
  loadPackage,
  listPackagesForCase,
  getPackageWithEvents,
  resolveApprovedTemplate,
  listTemplates,
  upsertTemplate,
  setTemplateStatus,
  type TransitionActor,
} from "./custodian_service";
export {
  generateCustodianPackageDraft,
  submitCustodianPackageForReview,
  resubmitCustodianPackage,
  requestCustodianPackageCorrections,
  approveCustodianPackageForSignature,
  rejectCustodianPackage,
  initiateCustodianPackageSignature,
  releaseCustodianPackage,
  revokeCustodianPackage,
  listCustodianPackages,
  getCustodianPackage,
  listCustodianCertificationTemplates,
  upsertCustodianCertificationTemplate,
  setCustodianCertificationTemplateStatus,
} from "./custodian_callables";
