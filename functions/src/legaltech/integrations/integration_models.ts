/**
 * Phase 7 — Legal Practice Management Integration Hub models.
 *
 * Tokens, PKCE verifiers, and webhook secrets are NEVER part of client-facing
 * projections. External IDs are immutable once set. Sync jobs reference source
 * documents; failures must not remove downloadable originals.
 */

export const INTEGRATION_SCHEMA_VERSION = 1 as const;

export type LegalProviderId = "clio" | "mycase" | "smokeball";

export const LEGAL_PROVIDER_IDS: readonly LegalProviderId[] = [
  "clio",
  "mycase",
  "smokeball",
] as const;

export type ConnectionStatus =
  | "pending"
  | "active"
  | "revoked"
  | "error"
  | "unconfigured";

export type MatterMappingStatus = "active" | "unlinked";

export type SyncJobStatus =
  | "queued"
  | "running"
  | "retrying"
  | "succeeded"
  | "failed"
  | "cancelled";

export type SyncDocumentRef = {
  sourceType: string;
  sourceId: string;
  /** Optional pointer for counsel download; never deleted on sync failure. */
  downloadUrl?: string | null;
  storagePath?: string | null;
  contentHash?: string | null;
  title?: string | null;
};

export type ProviderCapability =
  | "oauth_authorization_code"
  | "oauth_pkce"
  | "token_refresh"
  | "token_revocation"
  | "matter_list"
  | "matter_mapping"
  | "document_upload"
  | "webhooks"
  | "webhook_signature_verification";

export type ProviderRuntimeStatus = {
  provider: LegalProviderId;
  displayName: string;
  /** Secrets present for this environment (client IDs / redirect). */
  credentialsConfigured: boolean;
  /** Feature flag for this provider. */
  flagEnabled: boolean;
  /** Live outbound API calls are intentionally disabled in Phase 7 foundation. */
  liveApiEnabled: false;
  capabilities: readonly ProviderCapability[];
  scopes: readonly string[];
  statusMessage: string;
};

/** Client-safe connection projection — no secrets. */
export type LegalConnectionPublic = {
  connectionId: string;
  organizationId: string;
  provider: LegalProviderId;
  status: ConnectionStatus;
  /** Immutable once set. */
  externalAccountId: string | null;
  displayName: string | null;
  scopes: string[];
  connectedAt: string | null;
  revokedAt: string | null;
  lastSyncAt: string | null;
  createdByUid: string;
  errorCode: string | null;
  schemaVersion: typeof INTEGRATION_SCHEMA_VERSION;
};

export type MatterMappingPublic = {
  mappingId: string;
  organizationId: string;
  connectionId: string;
  caseId: string;
  provider: LegalProviderId;
  /** Immutable once set. */
  externalMatterId: string;
  externalMatterDisplayName: string | null;
  status: MatterMappingStatus;
  createdByUid: string;
  createdAt: string | null;
  schemaVersion: typeof INTEGRATION_SCHEMA_VERSION;
};

export type SyncJobPublic = {
  jobId: string;
  organizationId: string;
  connectionId: string;
  caseId: string;
  mappingId: string;
  provider: LegalProviderId;
  status: SyncJobStatus;
  documentRefs: SyncDocumentRef[];
  attemptCount: number;
  maxAttempts: number;
  idempotencyKey: string;
  lastErrorSafe: string | null;
  /** Source documents remain downloadable regardless of job status. */
  sourcesRemainDownloadable: true;
  createdByUid: string;
  createdAt: string | null;
  updatedAt: string | null;
  nextAttemptAt: string | null;
  schemaVersion: typeof INTEGRATION_SCHEMA_VERSION;
};

export type EncryptedTokenBlob = {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  keyVersion: string;
  algorithm: "aes-256-gcm";
  updatedAtMs: number;
};

export type OAuthTokenSet = {
  accessToken: string;
  refreshToken?: string | null;
  expiresAtMs?: number | null;
  tokenType?: string | null;
  scopes?: string[];
};

export type BeginAuthResult = {
  provider: LegalProviderId;
  authorizationUrl: string;
  state: string;
  /** PKCE is used when the provider supports it; verifier never returned. */
  pkce: boolean;
  expiresAtMs: number;
};

export function isLegalProviderId(raw: unknown): raw is LegalProviderId {
  const s = String(raw ?? "").trim().toLowerCase();
  return (LEGAL_PROVIDER_IDS as readonly string[]).includes(s);
}

export function normalizeProviderId(raw: unknown): LegalProviderId {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!isLegalProviderId(s)) {
    throw new Error(`Unsupported legal provider: ${String(raw ?? "")}`);
  }
  return s;
}

export function normalizeConnectionStatus(raw: unknown): ConnectionStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  const allowed: ConnectionStatus[] = [
    "pending",
    "active",
    "revoked",
    "error",
    "unconfigured",
  ];
  return (allowed as string[]).includes(s) ? (s as ConnectionStatus) : "error";
}

export function normalizeSyncJobStatus(raw: unknown): SyncJobStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  const allowed: SyncJobStatus[] = [
    "queued",
    "running",
    "retrying",
    "succeeded",
    "failed",
    "cancelled",
  ];
  return (allowed as string[]).includes(s) ? (s as SyncJobStatus) : "failed";
}

/** Strip any secret-like keys from an object before returning to clients. */
export function sanitizePublicRecord(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = k.toLowerCase();
    if (
      key.includes("token") ||
      key.includes("secret") ||
      key.includes("password") ||
      key.includes("authorization") ||
      key.includes("verifier") ||
      key.includes("ciphertext") ||
      key.includes("private")
    ) {
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function isoOrNull(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === "string") {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? new Date(t).toISOString() : raw;
  }
  if (typeof (raw as { toDate?: () => Date }).toDate === "function") {
    try {
      return (raw as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  if (typeof (raw as { _seconds?: number })._seconds === "number") {
    return new Date((raw as { _seconds: number })._seconds * 1000).toISOString();
  }
  return null;
}
