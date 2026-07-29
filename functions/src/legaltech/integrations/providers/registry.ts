/**
 * Connector registry (Phase 7).
 */

import { LegalPlatformConnector, LegalConnectorHttp } from "../connector";
import { LegalProviderId } from "../integration_models";
import { ClioConnector } from "./clio_connector";
import { MyCaseConnector } from "./mycase_connector";
import { SmokeballConnector } from "./smokeball_connector";

export function getConnector(
  provider: LegalProviderId,
  http?: LegalConnectorHttp
): LegalPlatformConnector {
  switch (provider) {
    case "clio":
      return new ClioConnector(http);
    case "mycase":
      return new MyCaseConnector(http);
    case "smokeball":
      return new SmokeballConnector(http);
    default: {
      const _exhaustive: never = provider;
      throw new Error(`Unknown provider: ${String(_exhaustive)}`);
    }
  }
}

export function listConnectors(
  http?: LegalConnectorHttp
): LegalPlatformConnector[] {
  return [
    new ClioConnector(http),
    new MyCaseConnector(http),
    new SmokeballConnector(http),
  ];
}
