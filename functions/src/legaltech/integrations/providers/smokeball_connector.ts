/**
 * Smokeball connector scaffold (Phase 7).
 * Descriptor + authorize URL construction only; live API disabled.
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

export class SmokeballConnector extends BaseDisabledConnector {
  readonly provider: LegalProviderId = "smokeball";
  readonly descriptor: ProviderDescriptor = getProviderDescriptor("smokeball");

  constructor(http?: LegalConnectorHttp) {
    super(http);
  }

  isConfigured(): boolean {
    return readProviderCredentials("smokeball").configured;
  }
}
