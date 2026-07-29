/**
 * Webhook verification + replay-protection contracts (Phase 7).
 * Implementations verify signatures locally; they do not call providers.
 */

import { createHmac, timingSafeEqual } from "crypto";

export type WebhookVerifyInput = {
  provider: string;
  rawBody: string | Buffer;
  signatureHeader: string | null | undefined;
  secret: string;
  /** Optional timestamp header for skew checks (seconds). */
  timestampHeader?: string | null;
  maxSkewSeconds?: number;
  nowMs?: number;
};

export type WebhookReplayGuard = {
  /** Returns true if this deliveryId was already processed. */
  hasProcessed(deliveryId: string): Promise<boolean>;
  markProcessed(deliveryId: string, ttlSeconds?: number): Promise<void>;
};

export class InMemoryWebhookReplayGuard implements WebhookReplayGuard {
  private readonly seen = new Map<string, number>();

  async hasProcessed(deliveryId: string): Promise<boolean> {
    this.gc();
    return this.seen.has(deliveryId);
  }

  async markProcessed(deliveryId: string, ttlSeconds = 86400): Promise<void> {
    this.seen.set(deliveryId, Date.now() + ttlSeconds * 1000);
  }

  private gc(): void {
    const now = Date.now();
    for (const [k, exp] of this.seen) {
      if (exp < now) this.seen.delete(k);
    }
  }
}

/**
 * HMAC-SHA256 hex signature over raw body (optional `t=...,v1=...` form).
 * Returns false when secret or signature is missing — fail closed.
 */
export function verifyHmacSha256Webhook(
  input: WebhookVerifyInput
): { ok: boolean; reason?: string } {
  const secret = String(input.secret ?? "").trim();
  const sig = String(input.signatureHeader ?? "").trim();
  if (!secret) return { ok: false, reason: "webhook_secret_missing" };
  if (!sig) return { ok: false, reason: "signature_missing" };

  const maxSkew = input.maxSkewSeconds ?? 300;
  const nowMs = input.nowMs ?? Date.now();
  if (input.timestampHeader) {
    const ts = Number(input.timestampHeader);
    if (!Number.isFinite(ts)) {
      return { ok: false, reason: "timestamp_invalid" };
    }
    const skew = Math.abs(nowMs / 1000 - ts);
    if (skew > maxSkew) return { ok: false, reason: "timestamp_skew" };
  }

  const body =
    typeof input.rawBody === "string"
      ? Buffer.from(input.rawBody, "utf8")
      : input.rawBody;

  // Support plain hex or Stripe-like t=...,v1=...
  let provided = sig;
  if (sig.includes("v1=")) {
    const part = sig
      .split(",")
      .map((p) => p.trim())
      .find((p) => p.startsWith("v1="));
    provided = part ? part.slice(3) : "";
  }
  if (!provided) return { ok: false, reason: "signature_parse_failed" };

  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(provided.toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "signature_mismatch" };
  }
  return { ok: true };
}

/**
 * Assert a webhook delivery is authentic and not a replay.
 * Throws on failure so callables can map to failed-precondition.
 */
export async function assertWebhookAcceptable(params: {
  verify: WebhookVerifyInput;
  deliveryId: string;
  replayGuard: WebhookReplayGuard;
}): Promise<void> {
  const result = verifyHmacSha256Webhook(params.verify);
  if (!result.ok) {
    throw new Error(`Webhook verification failed: ${result.reason}`);
  }
  const id = String(params.deliveryId ?? "").trim();
  if (!id) throw new Error("Webhook deliveryId is required.");
  if (await params.replayGuard.hasProcessed(id)) {
    throw new Error("Webhook replay detected.");
  }
  await params.replayGuard.markProcessed(id);
}
