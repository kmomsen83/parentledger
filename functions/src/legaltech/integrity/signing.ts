/**
 * Checkpoint signing for Evidence Integrity (Phase 1).
 * HMAC-SHA256 with managed secret INTEGRITY_SIGNING_KEY (rotate via keyVersion).
 */

import * as crypto from "crypto";
import { defineSecret } from "firebase-functions/params";

import { sha256Hex } from "./canonicalize";

export const integritySigningKey = defineSecret("INTEGRITY_SIGNING_KEY");

export const INTEGRITY_SIGNING_KEY_VERSION = "integrity-hmac-v1";
export const INTEGRITY_SIGNATURE_ALGORITHM = "HMAC-SHA256";

export function buildCheckpointSigningPayload(params: {
  caseId: string;
  firstSequenceNumber: number;
  lastSequenceNumber: number;
  merkleRoot: string;
  eventCount: number;
  tipEventHash: string;
}): string {
  return [
    params.caseId,
    String(params.firstSequenceNumber),
    String(params.lastSequenceNumber),
    params.merkleRoot,
    String(params.eventCount),
    params.tipEventHash,
    INTEGRITY_SIGNING_KEY_VERSION,
    INTEGRITY_SIGNATURE_ALGORITHM,
  ].join("|");
}

export function signCheckpointHmac(
  signingKey: string,
  payload: string
): string {
  return crypto.createHmac("sha256", signingKey).update(payload, "utf8").digest("hex");
}

export function verifyCheckpointHmac(
  signingKey: string,
  payload: string,
  signatureHex: string
): boolean {
  const expected = signCheckpointHmac(signingKey, payload);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, "hex"),
      Buffer.from(signatureHex, "hex")
    );
  } catch {
    return false;
  }
}

/** Stable fingerprint of key material without revealing the secret. */
export function signingKeyFingerprint(signingKey: string): string {
  return sha256Hex(`integrity-key:${signingKey}`).slice(0, 16);
}
