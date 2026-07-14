/**
 * Attorney self-serve registration (web): sets up the users/{uid} document as a
 * counsel account immediately after Firebase Auth signup (email/password or phone).
 * Admin SDK write — bypasses the client rules that require role 'parent' on create.
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "./firebase_init";
import { requireAuthUid } from "./callable_auth";

export const COUNSEL_FLAGS = {
  counselWorkspace: true,
  messagingFull: true,
  exportsFull: true,
  reportsFull: true,
  aiToolsFull: true,
  timelineHistoryFull: true,
};

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

/**
 * Creates or upgrades the caller's user document to an attorney account.
 * Idempotent; safe to call right after auth signup on the website.
 */
export const registerAttorneyAccount = onCall(async (request) => {
  const uid = requireAuthUid(request);

  const firstName = trimMax(request.data?.firstName, 80);
  const lastName = trimMax(request.data?.lastName, 80);
  const firmName = trimMax(request.data?.firmName, 160);
  const barNumber = trimMax(request.data?.barNumber, 120);
  const email = trimMax(request.data?.email, 200).toLowerCase();

  if (!firstName || !lastName) {
    throw new HttpsError("invalid-argument", "First and last name are required.");
  }

  const userRef = db.collection("users").doc(uid);
  const snap = await userRef.get();
  const existing = (snap.data() ?? {}) as Record<string, unknown>;
  const existingRole = String(existing["role"] ?? "").trim().toLowerCase();

  // A parent account with an active custody case must not silently flip to counsel.
  const existingCaseId = String(existing["caseId"] ?? "").trim();
  if (existingRole === "parent" && existingCaseId) {
    throw new HttpsError(
      "failed-precondition",
      "This account already has a parent custody case. Contact support to change account type."
    );
  }

  const authPhone = (request.auth?.token?.["phone_number"] as string | undefined) ?? null;
  const authEmail =
    email || ((request.auth?.token?.["email"] as string | undefined) ?? "");

  await userRef.set(
    {
      uid,
      firstName,
      lastName,
      firmName: firmName || null,
      barNumber: barNumber || null,
      email: authEmail || null,
      attorneyEmail: authEmail || null,
      phone: authPhone,
      role: "attorney",
      accountType: "attorney",
      onboardingStep: "terms_pending",
      isPremium: false,
      accessLevel: "attorney",
      subscriptionTier: "attorney_pro",
      subscriptionStatus: "active",
      entitlementFlags: COUNSEL_FLAGS,
      ...(snap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return { ok: true, role: "attorney" };
});
