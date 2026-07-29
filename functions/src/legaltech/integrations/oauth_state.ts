/**
 * OAuth state validation + PKCE helpers (Phase 7).
 * State and code_verifier are server-side only; never returned after beginAuth
 * except the opaque `state` string needed for the browser redirect.
 */

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "crypto";

export const OAUTH_STATE_SECRET_ENV = "LEGAL_INTEGRATION_OAUTH_STATE_SECRET";
export const DEFAULT_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export type PkcePair = {
  codeVerifier: string;
  codeChallenge: string;
  method: "S256";
};

export type SignedOAuthStatePayload = {
  v: 1;
  organizationId: string;
  provider: string;
  connectionId: string;
  nonce: string;
  exp: number;
};

export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { codeVerifier, codeChallenge, method: "S256" };
}

function stateSecret(): string {
  const s = String(process.env[OAUTH_STATE_SECRET_ENV] ?? "").trim();
  if (s) return s;
  // Fail soft for local selftests: derive from token KEK when present.
  const fallback = String(
    process.env["LEGAL_INTEGRATION_TOKEN_KEK"] ?? ""
  ).trim();
  return fallback || "dev-only-oauth-state-secret-not-for-production";
}

export function signOAuthState(
  payload: Omit<SignedOAuthStatePayload, "v">,
  secret?: string
): string {
  const body: SignedOAuthStatePayload = { v: 1, ...payload };
  const json = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  const mac = createHmac("sha256", secret ?? stateSecret())
    .update(json)
    .digest("base64url");
  return `${json}.${mac}`;
}

export function verifyOAuthState(
  state: string,
  opts?: {
    secret?: string;
    nowMs?: number;
    expectedOrganizationId?: string;
    expectedProvider?: string;
    expectedConnectionId?: string;
  }
): SignedOAuthStatePayload {
  const raw = String(state ?? "").trim();
  const parts = raw.split(".");
  if (parts.length !== 2) {
    throw new Error("Invalid OAuth state.");
  }
  const [json, mac] = parts;
  const expectedMac = createHmac("sha256", opts?.secret ?? stateSecret())
    .update(json)
    .digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expectedMac);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("OAuth state signature mismatch.");
  }
  let parsed: SignedOAuthStatePayload;
  try {
    parsed = JSON.parse(
      Buffer.from(json, "base64url").toString("utf8")
    ) as SignedOAuthStatePayload;
  } catch {
    throw new Error("OAuth state payload invalid.");
  }
  if (parsed.v !== 1) throw new Error("Unsupported OAuth state version.");
  const now = opts?.nowMs ?? Date.now();
  if (!Number.isFinite(parsed.exp) || parsed.exp < now) {
    throw new Error("OAuth state expired.");
  }
  if (
    opts?.expectedOrganizationId &&
    parsed.organizationId !== opts.expectedOrganizationId
  ) {
    throw new Error("OAuth state organization mismatch.");
  }
  if (opts?.expectedProvider && parsed.provider !== opts.expectedProvider) {
    throw new Error("OAuth state provider mismatch.");
  }
  if (
    opts?.expectedConnectionId &&
    parsed.connectionId !== opts.expectedConnectionId
  ) {
    throw new Error("OAuth state connection mismatch.");
  }
  return parsed;
}

export function randomNonce(bytes = 16): string {
  return randomBytes(bytes).toString("base64url");
}
