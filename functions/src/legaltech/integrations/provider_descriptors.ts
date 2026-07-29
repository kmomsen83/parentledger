/**
 * Provider descriptors + static capabilities (Phase 7).
 * Descriptors are configuration metadata only — no outbound HTTP.
 */

import {
  LegalProviderId,
  ProviderCapability,
  ProviderRuntimeStatus,
} from "./integration_models";

export type ProviderDescriptor = {
  id: LegalProviderId;
  displayName: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string | null;
  apiBaseUrl: string;
  defaultScopes: readonly string[];
  supportsPkce: boolean;
  capabilities: readonly ProviderCapability[];
  featureFlagKey:
    | "clioIntegrationEnabled"
    | "myCaseIntegrationEnabled"
    | "smokeballIntegrationEnabled";
  /** Env / Secret Manager keys required before OAuth URL generation. */
  secretKeys: {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    webhookSecret?: string;
  };
};

const CLIO_CAPABILITIES: readonly ProviderCapability[] = [
  "oauth_authorization_code",
  "oauth_pkce",
  "token_refresh",
  "token_revocation",
  "matter_list",
  "matter_mapping",
  "document_upload",
  "webhooks",
  "webhook_signature_verification",
];

const SCAFFOLD_CAPABILITIES: readonly ProviderCapability[] = [
  "oauth_authorization_code",
  "oauth_pkce",
  "token_refresh",
  "token_revocation",
  "matter_mapping",
  "document_upload",
  "webhooks",
  "webhook_signature_verification",
];

export const PROVIDER_DESCRIPTORS: Readonly<
  Record<LegalProviderId, ProviderDescriptor>
> = {
  clio: {
    id: "clio",
    displayName: "Clio Manage",
    authorizeUrl: "https://app.clio.com/oauth/authorize",
    tokenUrl: "https://app.clio.com/oauth/token",
    revokeUrl: "https://app.clio.com/oauth/deauthorize",
    apiBaseUrl: "https://app.clio.com/api/v4",
    defaultScopes: [
      "openid",
      "profile",
      "matters.read",
      "documents.write",
      "documents.read",
    ],
    supportsPkce: true,
    capabilities: CLIO_CAPABILITIES,
    featureFlagKey: "clioIntegrationEnabled",
    secretKeys: {
      clientId: "CLIO_CLIENT_ID",
      clientSecret: "CLIO_CLIENT_SECRET",
      redirectUri: "CLIO_REDIRECT_URI",
      webhookSecret: "CLIO_WEBHOOK_SECRET",
    },
  },
  mycase: {
    id: "mycase",
    displayName: "MyCase",
    authorizeUrl: "https://auth.mycase.com/oauth/authorize",
    tokenUrl: "https://auth.mycase.com/oauth/token",
    revokeUrl: null,
    apiBaseUrl: "https://api.mycase.com/v1",
    defaultScopes: ["read", "write"],
    supportsPkce: true,
    capabilities: SCAFFOLD_CAPABILITIES,
    featureFlagKey: "myCaseIntegrationEnabled",
    secretKeys: {
      clientId: "MYCASE_CLIENT_ID",
      clientSecret: "MYCASE_CLIENT_SECRET",
      redirectUri: "MYCASE_REDIRECT_URI",
      webhookSecret: "MYCASE_WEBHOOK_SECRET",
    },
  },
  smokeball: {
    id: "smokeball",
    displayName: "Smokeball",
    authorizeUrl: "https://auth.smokeball.com/oauth/authorize",
    tokenUrl: "https://auth.smokeball.com/oauth/token",
    revokeUrl: null,
    apiBaseUrl: "https://api.smokeball.com/v1",
    defaultScopes: ["matters", "documents"],
    supportsPkce: true,
    capabilities: SCAFFOLD_CAPABILITIES,
    featureFlagKey: "smokeballIntegrationEnabled",
    secretKeys: {
      clientId: "SMOKEBALL_CLIENT_ID",
      clientSecret: "SMOKEBALL_CLIENT_SECRET",
      redirectUri: "SMOKEBALL_REDIRECT_URI",
      webhookSecret: "SMOKEBALL_WEBHOOK_SECRET",
    },
  },
};

export function getProviderDescriptor(id: LegalProviderId): ProviderDescriptor {
  return PROVIDER_DESCRIPTORS[id];
}

export function listProviderDescriptors(): ProviderDescriptor[] {
  return Object.values(PROVIDER_DESCRIPTORS);
}

/**
 * Read provider OAuth credentials from process.env (Secret Manager bindings
 * surface as env vars in Cloud Functions). Empty = unconfigured.
 */
export function readProviderCredentials(id: LegalProviderId): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webhookSecret: string;
  configured: boolean;
} {
  const d = getProviderDescriptor(id);
  const clientId = String(process.env[d.secretKeys.clientId] ?? "").trim();
  const clientSecret = String(
    process.env[d.secretKeys.clientSecret] ?? ""
  ).trim();
  const redirectUri = String(
    process.env[d.secretKeys.redirectUri] ?? ""
  ).trim();
  const webhookSecret = d.secretKeys.webhookSecret
    ? String(process.env[d.secretKeys.webhookSecret] ?? "").trim()
    : "";
  const configured = Boolean(clientId && clientSecret && redirectUri);
  return { clientId, clientSecret, redirectUri, webhookSecret, configured };
}

export function buildProviderRuntimeStatus(params: {
  id: LegalProviderId;
  flagEnabled: boolean;
}): ProviderRuntimeStatus {
  const d = getProviderDescriptor(params.id);
  const creds = readProviderCredentials(params.id);
  let statusMessage: string;
  if (!params.flagEnabled) {
    statusMessage = "Provider feature flag is OFF.";
  } else if (!creds.configured) {
    statusMessage =
      "Provider credentials are not configured. OAuth cannot begin.";
  } else {
    statusMessage =
      "Credentials present. Live API calls remain disabled until a production connector transport is enabled.";
  }
  return {
    provider: params.id,
    displayName: d.displayName,
    credentialsConfigured: creds.configured,
    flagEnabled: params.flagEnabled,
    liveApiEnabled: false,
    capabilities: d.capabilities,
    scopes: d.defaultScopes,
    statusMessage,
  };
}
