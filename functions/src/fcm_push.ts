/**
 * Shared FCM helpers for ParentLedger phone notifications (iOS + Android).
 * Never include confidential message bodies beyond the short preview already
 * stored on the in-app notification document.
 */
import * as admin from "firebase-admin";
import { logger } from "firebase-functions";
import { FieldValue } from "firebase-admin/firestore";

import { db } from "./firebase_init";

const MAX_TOKENS_PER_SEND = 500;

export type PushPayload = {
  title: string;
  body: string;
  data: Record<string, string>;
};

export async function collectFcmTokens(uids: string[]): Promise<{
  tokens: string[];
  /** token → owning uid (for prune) */
  tokenOwners: Map<string, string>;
}> {
  const unique = [...new Set(uids.map((u) => u.trim()).filter(Boolean))];
  if (unique.length === 0) {
    return { tokens: [], tokenOwners: new Map() };
  }
  const snaps = await Promise.all(
    unique.map((uid) => db.collection("users").doc(uid).get())
  );
  const tokens = new Set<string>();
  const tokenOwners = new Map<string, string>();
  for (let i = 0; i < snaps.length; i++) {
    const snap = snaps[i];
    const uid = unique[i];
    const list = snap.data()?.["fcmTokens"] as unknown;
    if (!Array.isArray(list)) continue;
    for (const t of list) {
      const s = String(t ?? "").trim();
      if (s.length > 10 && s.length < 512) {
        tokens.add(s);
        tokenOwners.set(s, uid);
      }
    }
  }
  return {
    tokens: Array.from(tokens).slice(0, MAX_TOKENS_PER_SEND),
    tokenOwners,
  };
}

export async function sendPushToTokens(
  tokens: string[],
  payload: PushPayload,
  tokenOwners?: Map<string, string>
): Promise<{ successCount: number; failureCount: number }> {
  if (tokens.length === 0) {
    return { successCount: 0, failureCount: 0 };
  }
  const messaging = admin.messaging();
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload.data)) {
    data[k] = String(v ?? "").slice(0, 900);
  }
  try {
    const res = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: payload.title.slice(0, 120),
        body: payload.body.slice(0, 240),
      },
      data,
      android: {
        priority: "high",
        notification: {
          channelId: "parentledger_default",
          sound: "default",
        },
      },
      apns: {
        payload: {
          aps: {
            sound: "default",
            badge: 1,
            contentAvailable: true,
          },
        },
      },
    });
    // Prune invalid tokens best-effort.
    if (res.failureCount > 0) {
      const staleByUid = new Map<string, string[]>();
      res.responses.forEach((r, i) => {
        const code = r.error?.code || "";
        if (
          code.includes("registration-token-not-registered") ||
          code.includes("invalid-registration-token")
        ) {
          const token = tokens[i];
          const uid = tokenOwners?.get(token);
          if (uid) {
            const list = staleByUid.get(uid) ?? [];
            list.push(token);
            staleByUid.set(uid, list);
          }
        }
      });
      if (staleByUid.size) {
        await pruneStaleTokensForUsers(staleByUid);
      }
    }
    return {
      successCount: res.successCount,
      failureCount: res.failureCount,
    };
  } catch (e) {
    logger.error("sendPushToTokens failed", e);
    return { successCount: 0, failureCount: tokens.length };
  }
}

export async function sendPushToUsers(
  uids: string[],
  payload: PushPayload
): Promise<{ successCount: number; failureCount: number; tokenCount: number }> {
  const { tokens, tokenOwners } = await collectFcmTokens(uids);
  const result = await sendPushToTokens(tokens, payload, tokenOwners);
  return { ...result, tokenCount: tokens.length };
}

/** Remove dead FCM tokens from the owning user docs. */
async function pruneStaleTokensForUsers(
  staleByUid: Map<string, string[]>
): Promise<void> {
  const entries = [...staleByUid.entries()];
  logger.info("fcm_stale_tokens_prune", {
    users: entries.length,
    count: entries.reduce((n, [, t]) => n + t.length, 0),
  });
  await Promise.all(
    entries.map(async ([uid, tokens]) => {
      const unique = [...new Set(tokens.filter(Boolean))];
      if (!uid || unique.length === 0) return;
      try {
        await db
          .collection("users")
          .doc(uid)
          .set(
            {
              fcmTokens: FieldValue.arrayRemove(...unique),
              fcmTokenPrunedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
      } catch (e) {
        logger.warn("fcm_stale_token_prune_failed", { uid, error: String(e) });
      }
    })
  );
}
