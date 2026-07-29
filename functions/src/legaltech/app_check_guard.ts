/**
 * App Check verification for LegalTech callables.
 *
 * The web attorney portal only activates App Check when
 * FIREBASE_RECAPTCHA_SITE_KEY is provided, so SDK-level `enforceAppCheck`
 * would lock out existing counsel. Verification therefore runs in code and is
 * escalated from monitor to enforce by `appConfig/featureFlags`
 * → `teamExhibitsAppCheckEnforced` (default off).
 */

import { HttpsError } from "firebase-functions/v2/https";

import { isFeatureFlagEnabled } from "../finance/feature_flags";

export const APP_CHECK_ENFORCEMENT_FLAG = "teamExhibitsAppCheckEnforced";

export interface AppCheckVerification {
  present: boolean;
  enforced: boolean;
}

/**
 * Throws when enforcement is enabled and the request carries no App Check
 * token. Returns the observed state so callers can record it.
 */
export async function verifyAppCheck(request: {
  app?: unknown;
}): Promise<AppCheckVerification> {
  const present = request.app != null;
  const enforced = await isFeatureFlagEnabled(APP_CHECK_ENFORCEMENT_FLAG);
  if (enforced && !present) {
    throw new HttpsError(
      "failed-precondition",
      "App Check verification is required for this request."
    );
  }
  return { present, enforced };
}
