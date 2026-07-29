/**
 * Typed models for attorney organizations and matter permissions.
 * Phase 0: types/constants only — no production writes.
 *
 * Note: ParentLedger case documents use `cases/{caseId}`. Spec "familyId"
 * maps to `caseId` in this codebase.
 */

export type AttorneyOrgRole =
  | "firm_admin"
  | "attorney"
  | "paralegal"
  | "mediator"
  | "guardian_ad_litem"
  | "parenting_coordinator"
  | "custodian_reviewer"
  | "custodian_signer"
  | "legal_content_admin"
  | "staff";

export type CounselCapacity = "primary" | "coCounsel" | "staff";

/** Granular matter permissions (string keys stored on grants). */
export type AttorneyPermissionKey =
  | "viewMessages"
  | "viewAttachments"
  | "viewCalendar"
  | "viewExpenses"
  | "viewReceipts"
  | "viewPayments"
  | "viewExchangeRecords"
  | "viewCustodyDocuments"
  | "viewDecisionLogs"
  | "viewDocuments"
  | "viewProposals"
  | "viewChildProfiles"
  | "generateAiAnalysis"
  | "generateExhibits"
  | "generateFinancialReview"
  | "configureInterestScenarios"
  | "useDepositionWorkspace"
  | "viewEvidenceIntegrity"
  | "viewCaseAnalytics"
  | "requestCustodianPackage"
  | "viewCriticalSafetyAlerts"
  | "manageSafetyPolicies"
  | "connectLegalPlatforms"
  | "syncExternalDocuments"
  | "exportReports"
  | "createLegalExports"
  | "useAiSearch"
  | "bookmarkEvidence"
  | "addPrivateNotes"
  | "addAttorneyConclusions"
  | "receiveCaseNotifications"
  | "manageLegalStaff";

export const DEFAULT_COUNSEL_PERMISSIONS: readonly AttorneyPermissionKey[] = [
  "viewMessages",
  "viewAttachments",
  "viewCalendar",
  "viewExpenses",
  "viewReceipts",
  "viewPayments",
  "viewExchangeRecords",
  "viewCustodyDocuments",
  "viewDecisionLogs",
  "viewDocuments",
  "viewProposals",
  "viewChildProfiles",
  "generateAiAnalysis",
  "generateExhibits",
  "useAiSearch",
  "createLegalExports",
  "bookmarkEvidence",
  "addPrivateNotes",
  "receiveCaseNotifications",
  "exportReports",
  "viewEvidenceIntegrity",
  "viewCaseAnalytics",
] as const;

export const DEFAULT_STAFF_PERMISSIONS: readonly AttorneyPermissionKey[] = [
  "viewMessages",
  "viewAttachments",
  "viewCalendar",
  "viewExpenses",
  "viewReceipts",
  "viewPayments",
  "viewExchangeRecords",
  "viewCustodyDocuments",
  "viewDocuments",
  "viewProposals",
  "viewChildProfiles",
  "useAiSearch",
  "bookmarkEvidence",
  "addPrivateNotes",
  "receiveCaseNotifications",
] as const;

export interface AttorneyOrganizationDoc {
  organizationId: string;
  displayName: string;
  createdAt?: unknown;
  schemaVersion: 1;
}

export interface AttorneyOrganizationMemberDoc {
  userId: string;
  role: AttorneyOrgRole;
  status: "active" | "invited" | "disabled";
  schemaVersion: 1;
}

export interface AttorneyPermissionSet {
  keys: AttorneyPermissionKey[];
}

export function hasAttorneyPermission(
  granted: readonly string[] | null | undefined,
  key: AttorneyPermissionKey
): boolean {
  if (!granted || granted.length === 0) return false;
  return granted.includes(key);
}

export function normalizePermissionKeys(
  raw: unknown,
  fallback: readonly AttorneyPermissionKey[]
): AttorneyPermissionKey[] {
  if (!Array.isArray(raw) || raw.length === 0) return [...fallback];
  const out: AttorneyPermissionKey[] = [];
  for (const item of raw) {
    const k = String(item ?? "").trim();
    if (k && !out.includes(k as AttorneyPermissionKey)) {
      out.push(k as AttorneyPermissionKey);
    }
  }
  return out.length ? out : [...fallback];
}
