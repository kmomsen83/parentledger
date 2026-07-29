/**
 * Legal Practice Management Integration Hub callables (Phase 7).
 *
 * Gate chain: auth → App Check → hub feature flag → org membership →
 * firm-admin (connections) and/or matter permission → schema checks →
 * audit → safe errors. Tokens are never returned.
 *
 * Not wired into functions/src/index.ts in this owned-path pass — export
 * from ./index.ts for a later product wiring PR.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../app_check_guard";
import { requireAttorneyMatterAccess } from "../attorney_authz";
import { assertLegaltechFlagEnabled } from "../feature_flags_legaltech";
import {
  OrgMemberContext,
  requireActiveOrgMember,
} from "../exhibits/org_membership";
import {
  beginLegalPlatformAuth,
  enqueueApprovedDocumentSync,
  listLegalConnections,
  listLegalProviders,
  listMatterMappings,
  listSyncJobs,
  revokeLegalConnection,
  upsertMatterMapping,
} from "./integration_service";

const OPTS = { region: "us-central1" } as const;

function str(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

async function gateOrg(request: {
  auth?: { uid: string };
  app?: unknown;
  data?: unknown;
}): Promise<{ ctx: OrgMemberContext; data: Record<string, unknown> }> {
  await verifyAppCheck(request);
  await assertLegaltechFlagEnabled("legalIntegrationHubEnabled");
  const data = (request.data ?? {}) as Record<string, unknown>;
  const ctx = await requireActiveOrgMember({
    request,
    organizationId: data["organizationId"],
  });
  return { ctx, data };
}

function safeCallableError(err: unknown): never {
  if (err instanceof HttpsError) throw err;
  const msg = err instanceof Error ? err.message : "Request failed.";
  // Never leak secrets / token material in errors.
  const lowered = msg.toLowerCase();
  if (
    lowered.includes("token") ||
    lowered.includes("secret") ||
    lowered.includes("verifier") ||
    lowered.includes("ciphertext")
  ) {
    throw new HttpsError("internal", "Integration request failed.");
  }
  throw new HttpsError("failed-precondition", msg.slice(0, 300));
}

export const listLegalIntegrationProviders = onCall(OPTS, async (request) => {
  try {
    const { ctx } = await gateOrg(request);
    return await listLegalProviders({ ctx });
  } catch (e) {
    safeCallableError(e);
  }
});

export const listLegalPlatformConnections = onCall(OPTS, async (request) => {
  try {
    const { ctx } = await gateOrg(request);
    return await listLegalConnections({ ctx });
  } catch (e) {
    safeCallableError(e);
  }
});

export const beginLegalPlatformOAuth = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    const provider = str(data["provider"], "provider");
    return await beginLegalPlatformAuth({ ctx, provider });
  } catch (e) {
    safeCallableError(e);
  }
});

export const revokeLegalPlatformConnection = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    return await revokeLegalConnection({
      ctx,
      connectionId: str(data["connectionId"], "connectionId"),
    });
  } catch (e) {
    safeCallableError(e);
  }
});

export const upsertLegalMatterMapping = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    const caseId = str(data["caseId"], "caseId");
    const { grantedPermissions } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "connectLegalPlatforms",
    });
    return await upsertMatterMapping({
      ctx,
      connectionId: str(data["connectionId"], "connectionId"),
      caseId,
      externalMatterId: str(data["externalMatterId"], "externalMatterId"),
      externalMatterDisplayName: data["externalMatterDisplayName"],
      grantedPermissions,
    });
  } catch (e) {
    safeCallableError(e);
  }
});

export const listLegalMatterMappings = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    return await listMatterMappings({
      ctx,
      caseId: data["caseId"],
      connectionId: data["connectionId"],
    });
  } catch (e) {
    safeCallableError(e);
  }
});

export const enqueueLegalDocumentSync = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    const caseId = str(data["caseId"], "caseId");
    const { grantedPermissions } = await requireAttorneyMatterAccess({
      request,
      caseId,
      permission: "syncExternalDocuments",
    });
    return await enqueueApprovedDocumentSync({
      ctx,
      connectionId: str(data["connectionId"], "connectionId"),
      caseId,
      mappingId: str(data["mappingId"], "mappingId"),
      documentRefs: data["documentRefs"],
      idempotencyKey: data["idempotencyKey"],
      grantedPermissions,
    });
  } catch (e) {
    safeCallableError(e);
  }
});

export const listLegalSyncJobs = onCall(OPTS, async (request) => {
  try {
    const { ctx, data } = await gateOrg(request);
    return await listSyncJobs({
      ctx,
      caseId: data["caseId"],
      connectionId: data["connectionId"],
      status: data["status"],
      limit: data["limit"],
    });
  } catch (e) {
    safeCallableError(e);
  }
});
