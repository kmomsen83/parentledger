/**
 * Provider-neutral connector interfaces (Phase 7).
 * Adapters must not invent live API success; use DisabledHttpTransport until
 * a real transport is injected in a later rollout.
 */

import {
  BeginAuthResult,
  EncryptedTokenBlob,
  LegalProviderId,
  OAuthTokenSet,
  SyncDocumentRef,
} from "./integration_models";
import { ProviderDescriptor } from "./provider_descriptors";
import { PkcePair } from "./oauth_state";

export type ConnectorHttpRequest = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
};

export type ConnectorHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

export interface LegalConnectorHttp {
  request(req: ConnectorHttpRequest): Promise<ConnectorHttpResponse>;
}

/** Fail-closed transport — never performs outbound HTTP. */
export class DisabledHttpTransport implements LegalConnectorHttp {
  async request(_req: ConnectorHttpRequest): Promise<ConnectorHttpResponse> {
    throw new Error(
      "Legal platform HTTP transport is disabled. Live integrations are not enabled in this deployment."
    );
  }
}

export type BuildAuthorizeUrlParams = {
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  state: string;
  pkce?: PkcePair | null;
};

export type TokenExchangeParams = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier?: string | null;
};

export type SyncDocumentParams = {
  accessToken: string;
  externalMatterId: string;
  document: SyncDocumentRef;
};

export type ConnectorMatterSummary = {
  externalMatterId: string;
  displayName: string;
};

export interface LegalPlatformConnector {
  readonly provider: LegalProviderId;
  readonly descriptor: ProviderDescriptor;
  /** True when OAuth client credentials + redirect are present. */
  isConfigured(): boolean;
  /** Always false in Phase 7 foundation. */
  isLiveApiEnabled(): boolean;
  buildAuthorizeUrl(params: BuildAuthorizeUrlParams): string;
  /**
   * Exchanges an auth code for tokens. Phase 7 adapters throw — no fake calls.
   */
  exchangeAuthorizationCode(params: TokenExchangeParams): Promise<OAuthTokenSet>;
  refreshAccessToken(params: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }): Promise<OAuthTokenSet>;
  revokeTokens(params: {
    clientId: string;
    clientSecret: string;
    token: string;
  }): Promise<void>;
  listMatters(accessToken: string): Promise<ConnectorMatterSummary[]>;
  uploadDocument(params: SyncDocumentParams): Promise<{ externalDocumentId: string }>;
}

export abstract class BaseDisabledConnector implements LegalPlatformConnector {
  abstract readonly provider: LegalProviderId;
  abstract readonly descriptor: ProviderDescriptor;
  protected readonly http: LegalConnectorHttp;

  constructor(http?: LegalConnectorHttp) {
    this.http = http ?? new DisabledHttpTransport();
  }

  abstract isConfigured(): boolean;

  isLiveApiEnabled(): boolean {
    return false;
  }

  buildAuthorizeUrl(params: BuildAuthorizeUrlParams): string {
    const url = new URL(this.descriptor.authorizeUrl);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", params.clientId);
    url.searchParams.set("redirect_uri", params.redirectUri);
    url.searchParams.set("state", params.state);
    if (params.scopes.length) {
      url.searchParams.set("scope", params.scopes.join(" "));
    }
    if (params.pkce) {
      url.searchParams.set("code_challenge", params.pkce.codeChallenge);
      url.searchParams.set("code_challenge_method", params.pkce.method);
    }
    return url.toString();
  }

  async exchangeAuthorizationCode(): Promise<OAuthTokenSet> {
    await this.http.request({
      method: "POST",
      url: this.descriptor.tokenUrl,
    });
    // Unreachable when DisabledHttpTransport is used.
    throw new Error(`${this.provider} token exchange is not live-enabled.`);
  }

  async refreshAccessToken(): Promise<OAuthTokenSet> {
    await this.http.request({
      method: "POST",
      url: this.descriptor.tokenUrl,
    });
    throw new Error(`${this.provider} token refresh is not live-enabled.`);
  }

  async revokeTokens(): Promise<void> {
    if (!this.descriptor.revokeUrl) {
      throw new Error(`${this.provider} does not advertise a revoke endpoint.`);
    }
    await this.http.request({
      method: "POST",
      url: this.descriptor.revokeUrl,
    });
    throw new Error(`${this.provider} token revocation is not live-enabled.`);
  }

  async listMatters(): Promise<ConnectorMatterSummary[]> {
    await this.http.request({
      method: "GET",
      url: `${this.descriptor.apiBaseUrl}/matters`,
    });
    throw new Error(`${this.provider} matter list is not live-enabled.`);
  }

  async uploadDocument(): Promise<{ externalDocumentId: string }> {
    await this.http.request({
      method: "POST",
      url: `${this.descriptor.apiBaseUrl}/documents`,
    });
    throw new Error(`${this.provider} document upload is not live-enabled.`);
  }
}

export type PendingAuthSession = {
  connectionId: string;
  organizationId: string;
  provider: LegalProviderId;
  state: string;
  codeVerifierEncrypted: EncryptedTokenBlob | null;
  expiresAtMs: number;
  createdByUid: string;
};

export type BeginAuthSessionResult = BeginAuthResult & {
  connectionId: string;
};
