/**
 * Integration hub service — connections, matter mappings, sync jobs (Phase 7).
 *
 * Security invariants:
 * - OAuth tokens exist only in connectionSecrets (server vault), never in
 *   public connection docs or callable responses.
 * - External account / matter IDs are immutable once set.
 * - Sync jobs are idempotent by key; failures leave source docs downloadable.
 * - beginAuth only when provider credentials + flags are configured.
 */

import { FieldValue, Query } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";
import { createHash, randomBytes } from "crypto";

import { db } from "../../firebase_init";
import { writeLegaltechAuditEvent } from "../audit_event";
import { assertAttorneyCaseAccess } from "../attorney_authz";
import { hasAttorneyPermission } from "../attorney_org_models";
import { isLegaltechFlagEnabled } from "../feature_flags_legaltech";
import { OrgMemberContext } from "../exhibits/org_membership";
import {
  BeginAuthSessionResult,
} from "./connector";
import {
  INTEGRATION_SCHEMA_VERSION,
  LegalConnectionPublic,
  LegalProviderId,
  MatterMappingPublic,
  SyncDocumentRef,
  SyncJobPublic,
  isoOrNull,
  normalizeProviderId,
  normalizeSyncJobStatus,
  sanitizePublicRecord,
} from "./integration_models";
import {
  DEFAULT_OAUTH_STATE_TTL_MS,
  generatePkcePair,
  randomNonce,
  signOAuthState,
} from "./oauth_state";
import {
  buildProviderRuntimeStatus,
  getProviderDescriptor,
  listProviderDescriptors,
  readProviderCredentials,
} from "./provider_descriptors";
import { getConnector } from "./providers/registry";
import {
  AesGcmTokenVault,
  createTokenVaultFromEnv,
  TokenVault,
} from "./token_vault";

const MAX_SYNC_ATTEMPTS = 5;

function orgRef(organizationId: string) {
  return db.collection("attorneyOrganizations").doc(organizationId);
}

function connectionsCol(organizationId: string) {
  return orgRef(organizationId).collection("connections");
}

function secretsCol(organizationId: string) {
  return orgRef(organizationId).collection("connectionSecrets");
}

function mappingsCol(organizationId: string) {
  return orgRef(organizationId).collection("matterMappings");
}

function jobsCol(organizationId: string) {
  return orgRef(organizationId).collection("syncJobs");
}

function authSessionsCol(organizationId: string) {
  return orgRef(organizationId).collection("oauthAuthSessions");
}

export function assertFirmIntegrationAdmin(ctx: OrgMemberContext): void {
  if (ctx.role === "firm_admin" || ctx.role === "partner") return;
  throw new HttpsError(
    "permission-denied",
    "Firm admin access is required to manage legal platform connections."
  );
}

export function assertMatterPermission(
  granted: readonly string[],
  key: "connectLegalPlatforms" | "syncExternalDocuments"
): void {
  if (!hasAttorneyPermission(granted, key)) {
    throw new HttpsError(
      "permission-denied",
      `Missing permission: ${key}.`
    );
  }
}

function toConnectionPublic(
  id: string,
  data: Record<string, unknown>
): LegalConnectionPublic {
  const safe = sanitizePublicRecord(data);
  return {
    connectionId: id,
    organizationId: String(safe["organizationId"] ?? ""),
    provider: normalizeProviderId(safe["provider"]),
    status: (String(safe["status"] ?? "error") as LegalConnectionPublic["status"]),
    externalAccountId:
      safe["externalAccountId"] == null
        ? null
        : String(safe["externalAccountId"]),
    displayName:
      safe["displayName"] == null ? null : String(safe["displayName"]),
    scopes: Array.isArray(safe["scopes"])
      ? safe["scopes"].map((s) => String(s))
      : [],
    connectedAt: isoOrNull(safe["connectedAt"]),
    revokedAt: isoOrNull(safe["revokedAt"]),
    lastSyncAt: isoOrNull(safe["lastSyncAt"]),
    createdByUid: String(safe["createdByUid"] ?? ""),
    errorCode: safe["errorCode"] == null ? null : String(safe["errorCode"]),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  };
}

function toMappingPublic(
  id: string,
  data: Record<string, unknown>
): MatterMappingPublic {
  const safe = sanitizePublicRecord(data);
  return {
    mappingId: id,
    organizationId: String(safe["organizationId"] ?? ""),
    connectionId: String(safe["connectionId"] ?? ""),
    caseId: String(safe["caseId"] ?? ""),
    provider: normalizeProviderId(safe["provider"]),
    externalMatterId: String(safe["externalMatterId"] ?? ""),
    externalMatterDisplayName:
      safe["externalMatterDisplayName"] == null
        ? null
        : String(safe["externalMatterDisplayName"]),
    status: String(safe["status"] ?? "active") === "unlinked"
      ? "unlinked"
      : "active",
    createdByUid: String(safe["createdByUid"] ?? ""),
    createdAt: isoOrNull(safe["createdAt"]),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  };
}

function toJobPublic(id: string, data: Record<string, unknown>): SyncJobPublic {
  const safe = sanitizePublicRecord(data);
  const docs = Array.isArray(safe["documentRefs"])
    ? (safe["documentRefs"] as unknown[]).map((d) => {
        const row = (d ?? {}) as Record<string, unknown>;
        return {
          sourceType: String(row["sourceType"] ?? ""),
          sourceId: String(row["sourceId"] ?? ""),
          downloadUrl:
            row["downloadUrl"] == null ? null : String(row["downloadUrl"]),
          storagePath:
            row["storagePath"] == null ? null : String(row["storagePath"]),
          contentHash:
            row["contentHash"] == null ? null : String(row["contentHash"]),
          title: row["title"] == null ? null : String(row["title"]),
        } satisfies SyncDocumentRef;
      })
    : [];
  return {
    jobId: id,
    organizationId: String(safe["organizationId"] ?? ""),
    connectionId: String(safe["connectionId"] ?? ""),
    caseId: String(safe["caseId"] ?? ""),
    mappingId: String(safe["mappingId"] ?? ""),
    provider: normalizeProviderId(safe["provider"] ?? "clio"),
    status: normalizeSyncJobStatus(safe["status"]),
    documentRefs: docs,
    attemptCount: Number(safe["attemptCount"] ?? 0) || 0,
    maxAttempts: Number(safe["maxAttempts"] ?? MAX_SYNC_ATTEMPTS) || MAX_SYNC_ATTEMPTS,
    idempotencyKey: String(safe["idempotencyKey"] ?? ""),
    lastErrorSafe:
      safe["lastErrorSafe"] == null ? null : String(safe["lastErrorSafe"]),
    sourcesRemainDownloadable: true,
    createdByUid: String(safe["createdByUid"] ?? ""),
    createdAt: isoOrNull(safe["createdAt"]),
    updatedAt: isoOrNull(safe["updatedAt"]),
    nextAttemptAt: isoOrNull(safe["nextAttemptAt"]),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  };
}

async function providerFlagEnabled(provider: LegalProviderId): Promise<boolean> {
  const key = getProviderDescriptor(provider).featureFlagKey;
  return isLegaltechFlagEnabled(key);
}

export async function listLegalProviders(params: {
  ctx: OrgMemberContext;
}): Promise<{
  hubFlagEnabled: boolean;
  tokenVaultConfigured: boolean;
  providers: ReturnType<typeof buildProviderRuntimeStatus>[];
}> {
  assertFirmIntegrationAdmin(params.ctx);
  const hubFlagEnabled = await isLegaltechFlagEnabled(
    "legalIntegrationHubEnabled"
  );
  const vault = createTokenVaultFromEnv();
  const providers = [];
  for (const d of listProviderDescriptors()) {
    const flagEnabled = await providerFlagEnabled(d.id);
    providers.push(
      buildProviderRuntimeStatus({ id: d.id, flagEnabled })
    );
  }
  return {
    hubFlagEnabled,
    tokenVaultConfigured: vault.configured,
    providers,
  };
}

export async function listLegalConnections(params: {
  ctx: OrgMemberContext;
}): Promise<{ connections: LegalConnectionPublic[] }> {
  assertFirmIntegrationAdmin(params.ctx);
  const snap = await connectionsCol(params.ctx.organizationId)
    .orderBy("createdAt", "desc")
    .limit(100)
    .get();
  return {
    connections: snap.docs.map((doc) =>
      toConnectionPublic(doc.id, (doc.data() ?? {}) as Record<string, unknown>)
    ),
  };
}

/**
 * Begin OAuth only when hub + provider flags are on and credentials exist.
 * Returns authorize URL + state. Never returns tokens or PKCE verifier.
 */
export async function beginLegalPlatformAuth(params: {
  ctx: OrgMemberContext;
  provider: unknown;
  vault?: TokenVault;
}): Promise<BeginAuthSessionResult> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  const provider = normalizeProviderId(params.provider);
  if (!(await providerFlagEnabled(provider))) {
    throw new HttpsError(
      "failed-precondition",
      "This provider integration is not enabled."
    );
  }
  const connector = getConnector(provider);
  const creds = readProviderCredentials(provider);
  if (!connector.isConfigured() || !creds.configured) {
    throw new HttpsError(
      "failed-precondition",
      `${getProviderDescriptor(provider).displayName} is not configured. Add OAuth secrets before connecting.`
    );
  }
  const vault = params.vault ?? createTokenVaultFromEnv();
  if (!vault.configured) {
    throw new HttpsError(
      "failed-precondition",
      "Token vault is not configured (LEGAL_INTEGRATION_TOKEN_KEK)."
    );
  }

  const connectionRef = connectionsCol(params.ctx.organizationId).doc();
  const connectionId = connectionRef.id;
  const descriptor = getProviderDescriptor(provider);
  const pkce = descriptor.supportsPkce ? generatePkcePair() : null;
  const expiresAtMs = Date.now() + DEFAULT_OAUTH_STATE_TTL_MS;
  const state = signOAuthState({
    organizationId: params.ctx.organizationId,
    provider,
    connectionId,
    nonce: randomNonce(),
    exp: expiresAtMs,
  });

  let codeVerifierEncrypted = null as ReturnType<TokenVault["encrypt"]> | null;
  if (pkce) {
    // Store verifier as a one-field token blob (accessToken slot).
    codeVerifierEncrypted = vault.encrypt({
      accessToken: pkce.codeVerifier,
      refreshToken: null,
      scopes: [],
    });
  }

  await connectionRef.set({
    connectionId,
    organizationId: params.ctx.organizationId,
    provider,
    status: "pending",
    externalAccountId: null,
    displayName: null,
    scopes: [...descriptor.defaultScopes],
    connectedAt: null,
    revokedAt: null,
    lastSyncAt: null,
    createdByUid: params.ctx.uid,
    errorCode: null,
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await authSessionsCol(params.ctx.organizationId)
    .doc(connectionId)
    .set({
      connectionId,
      organizationId: params.ctx.organizationId,
      provider,
      state,
      codeVerifierEncrypted,
      expiresAtMs,
      createdByUid: params.ctx.uid,
      createdAt: FieldValue.serverTimestamp(),
      schemaVersion: INTEGRATION_SCHEMA_VERSION,
    });

  // Never write secrets into the connection doc.
  const authorizationUrl = connector.buildAuthorizeUrl({
    clientId: creds.clientId,
    redirectUri: creds.redirectUri,
    scopes: descriptor.defaultScopes,
    state,
    pkce,
  });

  await writeLegaltechAuditEvent({
    eventType: "legal_integration_auth_begun",
    actorUserId: params.ctx.uid,
    actorRole: params.ctx.role,
    organizationId: params.ctx.organizationId,
    subjectType: "legal_connection",
    subjectId: connectionId,
    provider,
    metadata: { pkce: Boolean(pkce) },
  });

  return {
    provider,
    connectionId,
    authorizationUrl,
    state,
    pkce: Boolean(pkce),
    expiresAtMs,
  };
}

export async function revokeLegalConnection(params: {
  ctx: OrgMemberContext;
  connectionId: unknown;
}): Promise<{ connectionId: string; status: "revoked" }> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  const connectionId = String(params.connectionId ?? "").trim();
  if (!connectionId) {
    throw new HttpsError("invalid-argument", "connectionId is required.");
  }
  const ref = connectionsCol(params.ctx.organizationId).doc(connectionId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Connection not found.");
  }
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  const provider = normalizeProviderId(data["provider"]);

  await ref.set(
    {
      status: "revoked",
      revokedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      errorCode: null,
    },
    { merge: true }
  );
  // Delete vaulted tokens — never return them.
  await secretsCol(params.ctx.organizationId).doc(connectionId).delete().catch(
    () => undefined
  );
  await authSessionsCol(params.ctx.organizationId)
    .doc(connectionId)
    .delete()
    .catch(() => undefined);

  await writeLegaltechAuditEvent({
    eventType: "legal_integration_connection_revoked",
    actorUserId: params.ctx.uid,
    actorRole: params.ctx.role,
    organizationId: params.ctx.organizationId,
    subjectType: "legal_connection",
    subjectId: connectionId,
    provider,
  });

  return { connectionId, status: "revoked" };
}

/**
 * Upsert a matter mapping. External matter ID is immutable once written.
 * Duplicate (connectionId + caseId) or (connectionId + externalMatterId)
 * prevention via deterministic doc ids + conflict checks.
 */
export async function upsertMatterMapping(params: {
  ctx: OrgMemberContext;
  connectionId: unknown;
  caseId: unknown;
  externalMatterId: unknown;
  externalMatterDisplayName?: unknown;
  grantedPermissions: readonly string[];
}): Promise<{ mapping: MatterMappingPublic; created: boolean }> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  assertMatterPermission(params.grantedPermissions, "connectLegalPlatforms");

  const connectionId = String(params.connectionId ?? "").trim();
  const caseId = String(params.caseId ?? "").trim();
  const externalMatterId = String(params.externalMatterId ?? "").trim();
  if (!connectionId || !caseId || !externalMatterId) {
    throw new HttpsError(
      "invalid-argument",
      "connectionId, caseId, and externalMatterId are required."
    );
  }
  await assertAttorneyCaseAccess(params.ctx.uid, caseId);

  const connSnap = await connectionsCol(params.ctx.organizationId)
    .doc(connectionId)
    .get();
  if (!connSnap.exists) {
    throw new HttpsError("not-found", "Connection not found.");
  }
  const conn = (connSnap.data() ?? {}) as Record<string, unknown>;
  if (String(conn["status"] ?? "") === "revoked") {
    throw new HttpsError(
      "failed-precondition",
      "Cannot map matters on a revoked connection."
    );
  }
  const provider = normalizeProviderId(conn["provider"]);
  if (!(await providerFlagEnabled(provider))) {
    throw new HttpsError(
      "failed-precondition",
      "This provider integration is not enabled."
    );
  }

  const mappingId = createHash("sha256")
    .update(`${connectionId}|${caseId}`)
    .digest("hex")
    .slice(0, 40);
  const ref = mappingsCol(params.ctx.organizationId).doc(mappingId);
  const existing = await ref.get();

  if (existing.exists) {
    const prev = (existing.data() ?? {}) as Record<string, unknown>;
    const prevExternal = String(prev["externalMatterId"] ?? "").trim();
    if (prevExternal && prevExternal !== externalMatterId) {
      throw new HttpsError(
        "already-exists",
        "Matter mapping already exists with a different immutable externalMatterId."
      );
    }
    await ref.set(
      {
        status: "active",
        externalMatterDisplayName:
          params.externalMatterDisplayName == null
            ? prev["externalMatterDisplayName"] ?? null
            : String(params.externalMatterDisplayName).slice(0, 200),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    const refreshed = await ref.get();
    return {
      mapping: toMappingPublic(
        mappingId,
        (refreshed.data() ?? {}) as Record<string, unknown>
      ),
      created: false,
    };
  }

  // Prevent duplicate external matter binding on same connection.
  const dup = await mappingsCol(params.ctx.organizationId)
    .where("connectionId", "==", connectionId)
    .where("externalMatterId", "==", externalMatterId)
    .where("status", "==", "active")
    .limit(1)
    .get();
  if (!dup.empty) {
    throw new HttpsError(
      "already-exists",
      "This external matter is already mapped for the connection."
    );
  }

  const doc = {
    mappingId,
    organizationId: params.ctx.organizationId,
    connectionId,
    caseId,
    provider,
    externalMatterId,
    externalMatterDisplayName:
      params.externalMatterDisplayName == null
        ? null
        : String(params.externalMatterDisplayName).slice(0, 200),
    status: "active" as const,
    createdByUid: params.ctx.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  };
  await ref.set(doc);

  await writeLegaltechAuditEvent({
    eventType: "legal_integration_matter_mapped",
    actorUserId: params.ctx.uid,
    actorRole: params.ctx.role,
    organizationId: params.ctx.organizationId,
    caseId,
    subjectType: "legal_matter_mapping",
    subjectId: mappingId,
    provider,
    metadata: { connectionId },
  });

  return {
    mapping: toMappingPublic(mappingId, doc as unknown as Record<string, unknown>),
    created: true,
  };
}

export async function listMatterMappings(params: {
  ctx: OrgMemberContext;
  caseId?: unknown;
  connectionId?: unknown;
}): Promise<{ mappings: MatterMappingPublic[] }> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  let query: Query = mappingsCol(params.ctx.organizationId);
  const caseId = String(params.caseId ?? "").trim();
  const connectionId = String(params.connectionId ?? "").trim();
  if (caseId) query = query.where("caseId", "==", caseId);
  if (connectionId) query = query.where("connectionId", "==", connectionId);
  const snap = await query.limit(200).get();
  return {
    mappings: snap.docs.map((d) =>
      toMappingPublic(d.id, (d.data() ?? {}) as Record<string, unknown>)
    ),
  };
}

/**
 * Enqueue an approved-document sync job. Does not call external APIs.
 * Idempotent when idempotencyKey is provided.
 */
export async function enqueueApprovedDocumentSync(params: {
  ctx: OrgMemberContext;
  connectionId: unknown;
  caseId: unknown;
  mappingId: unknown;
  documentRefs: unknown;
  idempotencyKey?: unknown;
  grantedPermissions: readonly string[];
}): Promise<{ job: SyncJobPublic; created: boolean }> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  assertMatterPermission(params.grantedPermissions, "syncExternalDocuments");

  const connectionId = String(params.connectionId ?? "").trim();
  const caseId = String(params.caseId ?? "").trim();
  const mappingId = String(params.mappingId ?? "").trim();
  if (!connectionId || !caseId || !mappingId) {
    throw new HttpsError(
      "invalid-argument",
      "connectionId, caseId, and mappingId are required."
    );
  }
  await assertAttorneyCaseAccess(params.ctx.uid, caseId);

  if (!Array.isArray(params.documentRefs) || params.documentRefs.length === 0) {
    throw new HttpsError(
      "invalid-argument",
      "documentRefs must be a non-empty array of approved document references."
    );
  }
  const documentRefs: SyncDocumentRef[] = params.documentRefs.map((raw) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    const sourceType = String(row["sourceType"] ?? "").trim();
    const sourceId = String(row["sourceId"] ?? "").trim();
    if (!sourceType || !sourceId) {
      throw new HttpsError(
        "invalid-argument",
        "Each documentRef requires sourceType and sourceId."
      );
    }
    return {
      sourceType,
      sourceId,
      downloadUrl:
        row["downloadUrl"] == null ? null : String(row["downloadUrl"]),
      storagePath:
        row["storagePath"] == null ? null : String(row["storagePath"]),
      contentHash:
        row["contentHash"] == null ? null : String(row["contentHash"]),
      title: row["title"] == null ? null : String(row["title"]).slice(0, 200),
    };
  });

  const connSnap = await connectionsCol(params.ctx.organizationId)
    .doc(connectionId)
    .get();
  if (!connSnap.exists) {
    throw new HttpsError("not-found", "Connection not found.");
  }
  const conn = (connSnap.data() ?? {}) as Record<string, unknown>;
  const connStatus = String(conn["status"] ?? "");
  if (connStatus === "revoked") {
    throw new HttpsError(
      "failed-precondition",
      "Cannot enqueue sync on a revoked connection."
    );
  }
  // Jobs may be queued while OAuth is still pending; workers refuse live
  // upload until the connection is active and a live transport is enabled.
  const provider = normalizeProviderId(conn["provider"]);
  if (!(await providerFlagEnabled(provider))) {
    throw new HttpsError(
      "failed-precondition",
      "This provider integration is not enabled."
    );
  }

  const mapSnap = await mappingsCol(params.ctx.organizationId)
    .doc(mappingId)
    .get();
  if (!mapSnap.exists) {
    throw new HttpsError("not-found", "Matter mapping not found.");
  }
  const mapping = (mapSnap.data() ?? {}) as Record<string, unknown>;
  if (String(mapping["caseId"] ?? "") !== caseId) {
    throw new HttpsError(
      "failed-precondition",
      "Matter mapping does not match caseId."
    );
  }
  if (String(mapping["connectionId"] ?? "") !== connectionId) {
    throw new HttpsError(
      "failed-precondition",
      "Matter mapping does not match connectionId."
    );
  }

  const idempotencyKey =
    String(params.idempotencyKey ?? "").trim() ||
    createHash("sha256")
      .update(
        JSON.stringify({
          connectionId,
          mappingId,
          caseId,
          docs: documentRefs.map((d) => `${d.sourceType}:${d.sourceId}`).sort(),
        })
      )
      .digest("hex");

  const existing = await jobsCol(params.ctx.organizationId)
    .where("idempotencyKey", "==", idempotencyKey)
    .limit(1)
    .get();
  if (!existing.empty) {
    const doc = existing.docs[0];
    return {
      job: toJobPublic(doc.id, (doc.data() ?? {}) as Record<string, unknown>),
      created: false,
    };
  }

  const jobRef = jobsCol(params.ctx.organizationId).doc();
  const jobDoc = {
    jobId: jobRef.id,
    organizationId: params.ctx.organizationId,
    connectionId,
    caseId,
    mappingId,
    provider,
    status: "queued" as const,
    documentRefs,
    attemptCount: 0,
    maxAttempts: MAX_SYNC_ATTEMPTS,
    idempotencyKey,
    lastErrorSafe: null,
    sourcesRemainDownloadable: true,
    createdByUid: params.ctx.uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    nextAttemptAt: FieldValue.serverTimestamp(),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  };
  await jobRef.set(jobDoc);

  await writeLegaltechAuditEvent({
    eventType: "legal_integration_sync_enqueued",
    actorUserId: params.ctx.uid,
    actorRole: params.ctx.role,
    organizationId: params.ctx.organizationId,
    caseId,
    subjectType: "legal_sync_job",
    subjectId: jobRef.id,
    provider,
    metadata: {
      documentCount: documentRefs.length,
      mappingId,
      connectionId,
    },
  });

  return {
    job: toJobPublic(jobRef.id, jobDoc as unknown as Record<string, unknown>),
    created: true,
  };
}

export async function listSyncJobs(params: {
  ctx: OrgMemberContext;
  caseId?: unknown;
  connectionId?: unknown;
  status?: unknown;
  limit?: unknown;
}): Promise<{ jobs: SyncJobPublic[] }> {
  assertFirmIntegrationAdmin(params.ctx);
  await assertHubEnabled();
  let query: Query = jobsCol(params.ctx.organizationId);
  const caseId = String(params.caseId ?? "").trim();
  const connectionId = String(params.connectionId ?? "").trim();
  const status = String(params.status ?? "").trim();
  if (caseId) query = query.where("caseId", "==", caseId);
  if (connectionId) query = query.where("connectionId", "==", connectionId);
  if (status) query = query.where("status", "==", status);
  const limit = Math.min(
    Math.max(Number(params.limit ?? 50) || 50, 1),
    200
  );
  const snap = await query.limit(limit).get();
  return {
    jobs: snap.docs.map((d) =>
      toJobPublic(d.id, (d.data() ?? {}) as Record<string, unknown>)
    ),
  };
}

/**
 * Mark a job failed without deleting source document refs.
 * Used by future workers; exposed for selftest/orchestration.
 */
export async function markSyncJobFailed(params: {
  organizationId: string;
  jobId: string;
  safeError: string;
}): Promise<SyncJobPublic> {
  const ref = jobsCol(params.organizationId).doc(params.jobId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Sync job not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  const attemptCount = (Number(data["attemptCount"] ?? 0) || 0) + 1;
  const maxAttempts =
    Number(data["maxAttempts"] ?? MAX_SYNC_ATTEMPTS) || MAX_SYNC_ATTEMPTS;
  const status =
    attemptCount >= maxAttempts ? "failed" : ("retrying" as const);
  await ref.set(
    {
      status,
      attemptCount,
      lastErrorSafe: String(params.safeError).slice(0, 500),
      updatedAt: FieldValue.serverTimestamp(),
      nextAttemptAt:
        status === "retrying"
          ? new Date(Date.now() + Math.min(3600_000, 5_000 * 2 ** attemptCount))
          : null,
      sourcesRemainDownloadable: true,
    },
    { merge: true }
  );
  const refreshed = await ref.get();
  return toJobPublic(
    params.jobId,
    (refreshed.data() ?? {}) as Record<string, unknown>
  );
}

/** Server-only helper: persist encrypted tokens (never exposed via callables). */
export async function storeConnectionTokens(params: {
  organizationId: string;
  connectionId: string;
  tokens: { accessToken: string; refreshToken?: string | null; scopes?: string[] };
  vault?: TokenVault;
}): Promise<void> {
  const vault = params.vault ?? createTokenVaultFromEnv();
  if (!vault.configured) {
    throw new Error("Token vault is not configured.");
  }
  const blob = vault.encrypt({
    accessToken: params.tokens.accessToken,
    refreshToken: params.tokens.refreshToken ?? null,
    scopes: params.tokens.scopes ?? [],
  });
  await secretsCol(params.organizationId).doc(params.connectionId).set({
    connectionId: params.connectionId,
    organizationId: params.organizationId,
    blob,
    updatedAt: FieldValue.serverTimestamp(),
    schemaVersion: INTEGRATION_SCHEMA_VERSION,
  });
}

async function assertHubEnabled(): Promise<void> {
  const on = await isLegaltechFlagEnabled("legalIntegrationHubEnabled");
  if (!on) {
    throw new HttpsError(
      "failed-precondition",
      "This attorney feature is not enabled."
    );
  }
}

/** Test helper: create a vault with an explicit KEK. */
export function createTestTokenVault(kek: string): TokenVault {
  return new AesGcmTokenVault({ kek, keyVersion: "test" });
}

export function newIdempotencyKey(): string {
  return randomBytes(16).toString("hex");
}
