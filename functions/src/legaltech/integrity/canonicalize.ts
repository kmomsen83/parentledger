/**
 * Deterministic canonicalization for Evidence Integrity (Phase 1).
 * Versioned — never change canon-v1 behavior; add canon-v2 if rules must change.
 */

import * as crypto from "crypto";

export const CANONICALIZATION_VERSION = "canon-v1";
export const INTEGRITY_EVENT_SCHEMA_VERSION = "integrity-event-v1";
export const INTEGRITY_CHECKPOINT_SCHEMA_VERSION = "integrity-checkpoint-v1";
export const EVIDENCE_MANIFEST_SCHEMA_VERSION = "evidence-manifest-v1";

/** Ordered JSON with sorted object keys; arrays keep order; Timestamps → UTC ISO. */
export function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  // Firestore Timestamp-like
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value)) {
    return sha256Prefixed(value);
  }
  if (Array.isArray(value)) {
    return value.map((v) => canonicalize(v));
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).sort();
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const v = o[k];
      if (v === undefined) continue;
      out[k] = canonicalize(v);
    }
    return out;
  }
  return String(value);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function sha256Hex(input: string | Buffer): string {
  const h = crypto.createHash("sha256");
  if (typeof input === "string") {
    h.update(input, "utf8");
  } else {
    h.update(input);
  }
  return h.digest("hex");
}

export function sha256Prefixed(input: string | Buffer): string {
  return `sha256:${sha256Hex(input)}`;
}

export function hashCanonicalPayload(payload: unknown): string {
  return sha256Prefixed(canonicalJson(payload));
}

/** Pairwise Merkle root over hex digests (odd last node promoted). */
export function merkleRootHex(leafHexDigests: string[]): string {
  if (leafHexDigests.length === 0) {
    return sha256Hex("");
  }
  let level = leafHexDigests.map((d) => d.replace(/^sha256:/, ""));
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 >= level.length) {
        next.push(level[i]);
      } else {
        next.push(sha256Hex(level[i] + level[i + 1]));
      }
    }
    level = next;
  }
  return level[0];
}

export function merkleRootPrefixed(leafPrefixedOrHex: string[]): string {
  return `sha256:${merkleRootHex(leafPrefixedOrHex)}`;
}
