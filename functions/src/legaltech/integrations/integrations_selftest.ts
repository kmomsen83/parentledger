/**
 * Phase 7 Legal Integration Hub selftest — pure crypto / contract logic.
 * Run: `npm run build && node lib/legaltech/integrations/integrations_selftest.js`
 */

import {
  DisabledHttpTransport,
} from "./connector";
import {
  sanitizePublicRecord,
  isLegalProviderId,
  normalizeProviderId,
} from "./integration_models";
import {
  generatePkcePair,
  signOAuthState,
  verifyOAuthState,
} from "./oauth_state";
import {
  buildProviderRuntimeStatus,
  getProviderDescriptor,
  listProviderDescriptors,
} from "./provider_descriptors";
import { getConnector, listConnectors } from "./providers/registry";
import { AesGcmTokenVault, DisabledTokenVault } from "./token_vault";
import {
  assertWebhookAcceptable,
  InMemoryWebhookReplayGuard,
  verifyHmacSha256Webhook,
} from "./webhook_contracts";
import { createHmac } from "crypto";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

async function main(): Promise<void> {
  // Providers
  const descriptors = listProviderDescriptors();
  assert(descriptors.length === 3, "three providers");
  assert(getProviderDescriptor("clio").supportsPkce === true, "clio pkce");
  assert(isLegalProviderId("clio"), "clio id");
  assert(!isLegalProviderId("lexis"), "reject unknown");
  assert(normalizeProviderId("CLIO") === "clio", "normalize provider");

  const connectors = listConnectors();
  assert(connectors.length === 3, "three connectors");
  for (const c of connectors) {
    assert(c.isLiveApiEnabled() === false, `${c.provider} live off`);
    assert(c.isConfigured() === false, `${c.provider} unconfigured by default`);
  }

  const clio = getConnector("clio");
  const url = clio.buildAuthorizeUrl({
    clientId: "test-client",
    redirectUri: "https://example.com/oauth/clio",
    scopes: getProviderDescriptor("clio").defaultScopes,
    state: "state-abc",
    pkce: generatePkcePair(),
  });
  assert(url.includes("app.clio.com/oauth/authorize"), "clio authorize host");
  assert(url.includes("code_challenge"), "pkce challenge in url");
  assert(url.includes("client_id=test-client"), "client id in url");

  // Disabled HTTP — no fake external calls
  const http = new DisabledHttpTransport();
  let threw = false;
  try {
    await http.request({ method: "GET", url: "https://example.com" });
  } catch {
    threw = true;
  }
  assert(threw, "disabled http throws");

  // Token vault round-trip
  const vault = new AesGcmTokenVault({
    kek: "unit-test-kek-please-rotate",
    keyVersion: "t1",
  });
  assert(vault.configured, "vault configured");
  const blob = vault.encrypt({
    accessToken: "access-secret-value",
    refreshToken: "refresh-secret-value",
    scopes: ["matters.read"],
  });
  const decrypted = vault.decrypt(blob);
  assert(decrypted.accessToken === "access-secret-value", "decrypt access");
  assert(decrypted.refreshToken === "refresh-secret-value", "decrypt refresh");

  const disabled = new DisabledTokenVault();
  assert(disabled.configured === false, "disabled vault");
  let vaultThrew = false;
  try {
    disabled.encrypt({ accessToken: "x" });
  } catch {
    vaultThrew = true;
  }
  assert(vaultThrew, "disabled vault encrypt throws");

  // Sanitize strips secrets
  const safe = sanitizePublicRecord({
    connectionId: "c1",
    accessToken: "leak",
    refreshToken: "leak2",
    codeVerifier: "leak3",
    displayName: "Firm",
  });
  assert(safe["accessToken"] === undefined, "strip accessToken");
  assert(safe["refreshToken"] === undefined, "strip refreshToken");
  assert(safe["codeVerifier"] === undefined, "strip verifier");
  assert(safe["displayName"] === "Firm", "keep displayName");

  // OAuth state
  const state = signOAuthState(
    {
      organizationId: "org1",
      provider: "clio",
      connectionId: "conn1",
      nonce: "n1",
      exp: Date.now() + 60_000,
    },
    "state-secret"
  );
  const payload = verifyOAuthState(state, {
    secret: "state-secret",
    expectedOrganizationId: "org1",
    expectedProvider: "clio",
    expectedConnectionId: "conn1",
  });
  assert(payload.organizationId === "org1", "state org");

  let badState = false;
  try {
    verifyOAuthState(state, { secret: "wrong" });
  } catch {
    badState = true;
  }
  assert(badState, "reject bad state mac");

  // Webhook verify + replay
  const body = '{"event":"document.created"}';
  const secret = "whsec_test";
  const sig = createHmac("sha256", secret).update(body).digest("hex");
  const ok = verifyHmacSha256Webhook({
    provider: "clio",
    rawBody: body,
    signatureHeader: sig,
    secret,
  });
  assert(ok.ok === true, "webhook ok");
  const bad = verifyHmacSha256Webhook({
    provider: "clio",
    rawBody: body,
    signatureHeader: "00",
    secret,
  });
  assert(bad.ok === false, "webhook reject");

  const guard = new InMemoryWebhookReplayGuard();
  await assertWebhookAcceptable({
    verify: {
      provider: "clio",
      rawBody: body,
      signatureHeader: sig,
      secret,
    },
    deliveryId: "deliv-1",
    replayGuard: guard,
  });
  let replay = false;
  try {
    await assertWebhookAcceptable({
      verify: {
        provider: "clio",
        rawBody: body,
        signatureHeader: sig,
        secret,
      },
      deliveryId: "deliv-1",
      replayGuard: guard,
    });
  } catch {
    replay = true;
  }
  assert(replay, "replay rejected");

  // Runtime status never claims live
  const status = buildProviderRuntimeStatus({
    id: "clio",
    flagEnabled: false,
  });
  assert(status.liveApiEnabled === false, "never live");
  assert(status.credentialsConfigured === false, "no creds");

  // Connector exchange throws (no fake success)
  let exchangeThrew = false;
  try {
    await clio.exchangeAuthorizationCode({
      clientId: "x",
      clientSecret: "y",
      redirectUri: "https://example.com",
      code: "code",
    });
  } catch {
    exchangeThrew = true;
  }
  assert(exchangeThrew, "exchange not live");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "legal_integrations_selftest",
      providers: descriptors.map((d) => d.id),
      liveApiEnabled: false,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
