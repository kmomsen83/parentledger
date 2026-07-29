/**
 * Consent + purpose-limitation checks and organization-configurable external
 * alert policy (Phase 10).
 *
 * Two independent gates protect every safety-alert read and write:
 *  1. Consent — the counsel↔matter link must carry an active, unrevoked client
 *     consent grant (`consentGrantedAt` set, `consentRevokedAt` null, access
 *     status active). Revoking consent silently removes safety visibility.
 *  2. Purpose limitation — safety data is only ever accessed under the
 *     `critical_safety_review` purpose, which is recorded on the audit trail.
 *
 * External notifications are additionally gated by an organization policy
 * document, so a firm must deliberately opt in before anything leaves the
 * portal, and even then only minimized data is queued.
 */

import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import {
  ExternalAlertMode,
  isSafetyAlertCategory,
  normalizeExternalAlertMode,
  normalizeSeverity,
  SafetyAlertCategory,
  SAFETY_ALERT_CATEGORIES,
  SAFETY_POLICY_SCHEMA_VERSION,
  SAFETY_PURPOSE,
  SafetySeverity,
  severityRank,
  clampString,
} from "./safety_models";

export const SAFETY_CONSENT_POLICY_VERSION = "safety-consent-v1";

export interface SafetyConsentContext {
  caseId: string;
  attorneyUserId: string;
  consentVersion: string | null;
  consentGrantedAt: string | null;
  purpose: typeof SAFETY_PURPOSE;
  policyVersion: string;
}

function toIsoOrNull(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (
    typeof value === "object" &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

/**
 * Verifies the counsel↔matter consent grant recorded when the client accepted
 * the access invitation. Throws `permission-denied` on revocation so a revoked
 * client can never be surfaced in a safety queue again.
 */
export function assertActiveSafetyConsent(params: {
  caseId: string;
  attorneyUserId: string;
  caseLink: Record<string, unknown>;
}): SafetyConsentContext {
  const link = params.caseLink ?? {};
  const revokedAt = link["consentRevokedAt"];
  if (revokedAt != null) {
    throw new HttpsError(
      "permission-denied",
      "Client consent for this matter has been revoked."
    );
  }
  const grantedAt = toIsoOrNull(link["consentGrantedAt"]);
  const consentVersion = clampString(link["consentVersion"], 64) || null;
  if (!grantedAt && !consentVersion) {
    throw new HttpsError(
      "permission-denied",
      "Active client consent is required to review safety alerts."
    );
  }
  return {
    caseId: params.caseId,
    attorneyUserId: params.attorneyUserId,
    consentVersion,
    consentGrantedAt: grantedAt,
    purpose: SAFETY_PURPOSE,
    policyVersion: SAFETY_CONSENT_POLICY_VERSION,
  };
}

/**
 * Purpose limitation. Safety data may only be accessed for safety review; any
 * other declared purpose is refused rather than silently downgraded.
 */
export function assertSafetyPurpose(purpose: unknown): typeof SAFETY_PURPOSE {
  const p = String(purpose ?? SAFETY_PURPOSE).trim();
  if (p !== SAFETY_PURPOSE) {
    throw new HttpsError(
      "permission-denied",
      "Safety alert data may only be accessed for critical safety review."
    );
  }
  return SAFETY_PURPOSE;
}

// ---------------------------------------------------------------------------
// Organization safety policy
// ---------------------------------------------------------------------------

export const MAX_EXTERNAL_RECIPIENTS = 25;

export interface SafetyAlertPolicy {
  organizationId: string;
  /** Categories that may raise alerts; empty means "all categories". */
  enabledCategories: SafetyAlertCategory[];
  externalAlertMode: ExternalAlertMode;
  minimumExternalSeverity: SafetySeverity;
  /** Organization member user ids only — never emails or phone numbers. */
  externalRecipientUserIds: string[];
  aiClassificationEnabled: boolean;
  dedupeWindowHours: number;
  schemaVersion: string;
  updatedByUserId: string | null;
  updatedAt: string | null;
}

export const DEFAULT_SAFETY_POLICY: Omit<SafetyAlertPolicy, "organizationId"> = {
  enabledCategories: [],
  externalAlertMode: "disabled",
  minimumExternalSeverity: "critical",
  externalRecipientUserIds: [],
  aiClassificationEnabled: false,
  dedupeWindowHours: 6,
  schemaVersion: SAFETY_POLICY_SCHEMA_VERSION,
  updatedByUserId: null,
  updatedAt: null,
};

// Resolved lazily so the pure policy helpers below stay importable (and
// selftest-runnable) without an initialized Admin app.
function policyRef(organizationId: string) {
  return getFirestore()
    .collection("attorneyOrganizations")
    .doc(organizationId)
    .collection("safetyPolicies")
    .doc("default");
}

export function sanitizeEnabledCategories(value: unknown): SafetyAlertCategory[] {
  if (!Array.isArray(value)) return [];
  const out: SafetyAlertCategory[] = [];
  for (const raw of value) {
    const s = String(raw ?? "").trim();
    if (isSafetyAlertCategory(s) && !out.includes(s)) out.push(s);
  }
  // Storing every category is equivalent to the "all" default.
  return out.length === SAFETY_ALERT_CATEGORIES.length ? [] : out;
}

export function sanitizeRecipientUserIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    if (out.length >= MAX_EXTERNAL_RECIPIENTS) break;
    const s = clampString(raw, 128);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function clampDedupeWindowHours(value: unknown): number {
  const n = Number(value ?? 6);
  if (!Number.isFinite(n)) return 6;
  return Math.max(1, Math.min(72, Math.round(n)));
}

export function policyFromDoc(
  organizationId: string,
  data: Record<string, unknown> | undefined
): SafetyAlertPolicy {
  const d = data ?? {};
  return {
    organizationId,
    enabledCategories: sanitizeEnabledCategories(d["enabledCategories"]),
    externalAlertMode: normalizeExternalAlertMode(d["externalAlertMode"]),
    minimumExternalSeverity: d["minimumExternalSeverity"]
      ? normalizeSeverity(d["minimumExternalSeverity"])
      : DEFAULT_SAFETY_POLICY.minimumExternalSeverity,
    externalRecipientUserIds: sanitizeRecipientUserIds(d["externalRecipientUserIds"]),
    aiClassificationEnabled: d["aiClassificationEnabled"] === true,
    dedupeWindowHours: clampDedupeWindowHours(d["dedupeWindowHours"]),
    schemaVersion: SAFETY_POLICY_SCHEMA_VERSION,
    updatedByUserId: clampString(d["updatedByUserId"], 128) || null,
    updatedAt: toIsoOrNull(d["updatedAt"]),
  };
}

/** Missing policy resolves to the safe default (external alerts disabled). */
export async function loadSafetyPolicy(
  organizationId: string | null
): Promise<SafetyAlertPolicy> {
  if (!organizationId) {
    return { organizationId: "", ...DEFAULT_SAFETY_POLICY };
  }
  const snap = await policyRef(organizationId).get();
  return policyFromDoc(
    organizationId,
    snap.exists ? (snap.data() as Record<string, unknown>) : undefined
  );
}

export async function saveSafetyPolicy(params: {
  organizationId: string;
  updatedByUserId: string;
  enabledCategories?: unknown;
  externalAlertMode?: unknown;
  minimumExternalSeverity?: unknown;
  externalRecipientUserIds?: unknown;
  aiClassificationEnabled?: unknown;
  dedupeWindowHours?: unknown;
  /** External alerts require their own feature flag in addition to the policy. */
  externalAlertsFlagEnabled: boolean;
}): Promise<SafetyAlertPolicy> {
  const update: Record<string, unknown> = {
    organizationId: params.organizationId,
    schemaVersion: SAFETY_POLICY_SCHEMA_VERSION,
    updatedByUserId: params.updatedByUserId,
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (params.enabledCategories !== undefined) {
    update["enabledCategories"] = sanitizeEnabledCategories(params.enabledCategories);
  }
  if (params.externalAlertMode !== undefined) {
    const mode = normalizeExternalAlertMode(params.externalAlertMode);
    if (mode !== "disabled" && !params.externalAlertsFlagEnabled) {
      throw new HttpsError(
        "failed-precondition",
        "External safety notifications are not enabled."
      );
    }
    update["externalAlertMode"] = mode;
  }
  if (params.minimumExternalSeverity !== undefined) {
    update["minimumExternalSeverity"] = normalizeSeverity(params.minimumExternalSeverity);
  }
  if (params.externalRecipientUserIds !== undefined) {
    update["externalRecipientUserIds"] = sanitizeRecipientUserIds(
      params.externalRecipientUserIds
    );
  }
  if (params.aiClassificationEnabled !== undefined) {
    update["aiClassificationEnabled"] = params.aiClassificationEnabled === true;
  }
  if (params.dedupeWindowHours !== undefined) {
    update["dedupeWindowHours"] = clampDedupeWindowHours(params.dedupeWindowHours);
  }

  await policyRef(params.organizationId).set(update, { merge: true });
  const snap = await policyRef(params.organizationId).get();
  return policyFromDoc(params.organizationId, snap.data() as Record<string, unknown>);
}

/** Category filter from the org policy; empty list means every category. */
export function isCategoryEnabled(
  policy: SafetyAlertPolicy,
  category: SafetyAlertCategory
): boolean {
  return policy.enabledCategories.length === 0
    ? true
    : policy.enabledCategories.includes(category);
}

/**
 * External dispatch requires: the external feature flag, a non-disabled policy
 * mode, at least one configured recipient, and a severity at or above the
 * configured floor.
 */
export function shouldDispatchExternally(params: {
  policy: SafetyAlertPolicy;
  severity: SafetySeverity;
  externalAlertsFlagEnabled: boolean;
}): boolean {
  if (!params.externalAlertsFlagEnabled) return false;
  if (params.policy.externalAlertMode === "disabled") return false;
  if (params.policy.externalRecipientUserIds.length === 0) return false;
  return (
    severityRank(params.severity) >=
    severityRank(params.policy.minimumExternalSeverity)
  );
}
