/**
 * Clio connector foundation (Phase 7).
 * Builds authorize URLs when credentials are present; all remote calls go
 * through DisabledHttpTransport unless a real transport is injected later.
 */

import {
  BaseDisabledConnector,
  LegalConnectorHttp,
} from "../connector";
import {
  getProviderDescriptor,
  readProviderCredentials,
} from "../provider_descriptors";
import { LegalProviderId } from "../integration_models";
import { ProviderDescriptor } from "../provider_descriptors";

export class ClioConnector extends BaseDisabledConnector {
  readonly provider: LegalProviderId = "clio";
  readonly descriptor: ProviderDescriptor = getProviderDescriptor("clio");

  constructor(http?: LegalConnectorHttp) {
    super(http);
  }

  isConfigured(): boolean {
    return readProviderCredentials("clio").configured;
  }
}
