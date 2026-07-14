/**
 * Admin outbound SMS to customers (Twilio).
 * Configure via Cloud Functions environment variables:
 * TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER (or TWILIO_MESSAGING_SERVICE_SID).
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "./firebase_init";
import { requireAuthUid } from "./callable_auth";

const MAX_SMS_LEN = 320;

function requireAdminUid(request: {
  auth?: { uid: string; token?: Record<string, unknown> };
}): string {
  const uid = requireAuthUid(request);
  if (request.auth?.token?.["admin"] !== true) {
    throw new HttpsError("permission-denied", "Admin access required.");
  }
  return uid;
}

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function normalizeE164(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return "";
  if (digits.startsWith("+")) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits.startsWith("+") ? digits : `+${digits}`;
}

function twilioConfig(): {
  accountSid: string;
  authToken: string;
  fromNumber: string;
  messagingServiceSid: string;
} {
  return {
    accountSid: String(process.env.TWILIO_ACCOUNT_SID ?? "").trim(),
    authToken: String(process.env.TWILIO_AUTH_TOKEN ?? "").trim(),
    fromNumber: String(process.env.TWILIO_FROM_NUMBER ?? "").trim(),
    messagingServiceSid: String(process.env.TWILIO_MESSAGING_SERVICE_SID ?? "").trim(),
  };
}

async function writeAdminAudit(
  adminUid: string,
  action: string,
  targetUid: string,
  details: Record<string, unknown> = {}
): Promise<void> {
  await db.collection("adminAuditLog").add({
    adminUid,
    action,
    targetUid,
    details,
    createdAt: FieldValue.serverTimestamp(),
  });
}

/** Send a one-way SMS from ParentLedger support to a user's phone. */
export const adminSendSms = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const targetUid = trimMax(request.data?.uid, 128);
  const message = trimMax(request.data?.message, MAX_SMS_LEN);
  const phoneOverride = trimMax(request.data?.phone, 40);

  if (!targetUid) {
    throw new HttpsError("invalid-argument", "uid is required.");
  }
  if (!message || message.length < 2) {
    throw new HttpsError("invalid-argument", "message is required.");
  }

  const { accountSid, authToken, fromNumber, messagingServiceSid } = twilioConfig();

  if (!accountSid || !authToken) {
    throw new HttpsError(
      "failed-precondition",
      "SMS is not configured. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN on Cloud Functions."
    );
  }
  if (!fromNumber && !messagingServiceSid) {
    throw new HttpsError(
      "failed-precondition",
      "SMS is not configured. Set TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID."
    );
  }

  let toPhone = normalizeE164(phoneOverride);
  if (!toPhone) {
    const userSnap = await db.collection("users").doc(targetUid).get();
    if (userSnap.exists) {
      toPhone = normalizeE164(String(userSnap.data()?.["phone"] ?? ""));
    }
  }
  if (!toPhone) {
    try {
      const authUser = await admin.auth().getUser(targetUid);
      toPhone = normalizeE164(authUser.phoneNumber ?? "");
    } catch {
      toPhone = "";
    }
  }
  if (!toPhone || toPhone.length < 11) {
    throw new HttpsError(
      "failed-precondition",
      "No valid phone number on file for this user."
    );
  }

  const body = new URLSearchParams();
  body.set("To", toPhone);
  body.set("Body", message);
  if (messagingServiceSid) {
    body.set("MessagingServiceSid", messagingServiceSid);
  } else {
    body.set("From", fromNumber);
  }

  const authHeader = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    }
  );

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const detail = String(payload["message"] ?? response.statusText ?? "Twilio error");
    throw new HttpsError("internal", `SMS failed: ${detail}`);
  }

  await writeAdminAudit(adminUid, "send_sms", targetUid, {
    toPhone,
    messageLength: message.length,
    twilioSid: payload["sid"] ?? null,
  });

  return {
    ok: true,
    toPhone,
    sid: payload["sid"] ?? null,
  };
});
