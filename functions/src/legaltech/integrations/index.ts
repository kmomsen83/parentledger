/**
 * Phase 7 Legal Integration Hub — barrel exports.
 * Product wiring into functions/src/index.ts is deferred (owned-path pass).
 */

export * from "./integration_models";
export * from "./provider_descriptors";
export * from "./token_vault";
export * from "./oauth_state";
export * from "./connector";
export * from "./webhook_contracts";
export {
  ClioConnector,
} from "./providers/clio_connector";
export {
  MyCaseConnector,
} from "./providers/mycase_connector";
export {
  SmokeballConnector,
} from "./providers/smokeball_connector";
export { getConnector, listConnectors } from "./providers/registry";
export {
  assertFirmIntegrationAdmin,
  assertMatterPermission,
  beginLegalPlatformAuth,
  createTestTokenVault,
  enqueueApprovedDocumentSync,
  listLegalConnections,
  listLegalProviders,
  listMatterMappings,
  listSyncJobs,
  markSyncJobFailed,
  newIdempotencyKey,
  revokeLegalConnection,
  storeConnectionTokens,
  upsertMatterMapping,
} from "./integration_service";
export {
  beginLegalPlatformOAuth,
  enqueueLegalDocumentSync,
  listLegalIntegrationProviders,
  listLegalMatterMappings,
  listLegalPlatformConnections,
  listLegalSyncJobs,
  revokeLegalPlatformConnection,
  upsertLegalMatterMapping,
} from "./integration_callables";
