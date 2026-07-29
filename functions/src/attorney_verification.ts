/**
 * Attorney verification: self-submit for admin review (no fake auto-approval).
 */
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { requireAuthUid } from "./callable_auth";
import { db } from "./firebase_init";

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function requireAdminUid(request: {
  auth?: { uid: string; token?: Record<string, unknown> };
}): string {
  const uid = requireAuthUid(request);
  if (request.auth?.token?.["admin"] !== true) {
    throw new HttpsError("permission-denied", "Admin access required.");
  }
  return uid;
}

const SUBMITTABLE = new Set(["notSubmitted", "rejected", "expired", ""]);

/** Attorney submits profile for bar/firm verification review. */
export const submitAttorneyVerification = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const userRef = db.collection("users").doc(uid);
  const snap = await userRef.get();
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["role"] ?? "").toLowerCase() !== "attorney") {
    throw new HttpsError("permission-denied", "Attorney account required.");
  }

  const status = String(data["verificationStatus"] ?? "notSubmitted");
  if (status === "pending") {
    throw new HttpsError("failed-precondition", "Verification is already pending review.");
  }
  if (status === "approved") {
    throw new HttpsError("failed-precondition", "This account is already verified.");
  }
  if (status === "suspended") {
    throw new HttpsError("permission-denied", "This account is suspended. Contact support.");
  }
  if (!SUBMITTABLE.has(status)) {
    throw new HttpsError("failed-precondition", "Cannot submit verification in the current status.");
  }

  const fullName =
    trimMax(request.data?.fullName, 160) ||
    `${trimMax(data["firstName"], 80)} ${trimMax(data["lastName"], 80)}`.trim();
  const firmName = trimMax(request.data?.firmName, 160) || trimMax(data["firmName"], 160);
  const workEmail =
    trimMax(request.data?.workEmail, 200).toLowerCase() ||
    trimMax(data["attorneyEmail"] ?? data["email"], 200).toLowerCase();
  const workPhone =
    trimMax(request.data?.workPhone, 40) || trimMax(data["phone"], 40);
  const officeAddress =
    trimMax(request.data?.officeAddress, 400) ||
    trimMax(data["address"] ?? data["firmAddress"], 400);
  const barNumber =
    trimMax(request.data?.barNumber, 120) || trimMax(data["barNumber"], 120);
  const barState =
    trimMax(request.data?.barState, 80) ||
    trimMax(data["barState"] ?? data["jurisdiction"], 80);
  const jurisdictionStatesRaw = request.data?.jurisdictionStates;
  const jurisdictionStates = Array.isArray(jurisdictionStatesRaw)
    ? jurisdictionStatesRaw.map((s) => trimMax(s, 40)).filter(Boolean).slice(0, 20)
    : barState
      ? [barState]
      : [];

  if (!fullName || !barNumber || !barState) {
    throw new HttpsError(
      "invalid-argument",
      "Full name, bar number, and bar state are required for verification."
    );
  }

  await userRef.set(
    {
      fullName,
      firmName: firmName || null,
      workEmail: workEmail || null,
      workPhone: workPhone || null,
      officeAddress: officeAddress || null,
      jurisdictionStates,
      barNumber,
      barState,
      barStatus: "unverified",
      verificationStatus: "pending",
      verificationSubmittedAt: FieldValue.serverTimestamp(),
      verificationReviewedAt: null,
      verificationReviewedBy: null,
      verificationNotes: null,
      accountStatus: String(data["accountStatus"] ?? "active"),
      updatedAt: FieldValue.serverTimestamp(),
      schemaVersion: 1,
    },
    { merge: true }
  );

  await db.collection("auditEvents").add({
    event: "attorney_verification_submitted",
    actorUserId: uid,
    attorneyUserId: uid,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: 1,
  });

  return { ok: true, verificationStatus: "pending" };
});

/** Admin reviews attorney verification (approve / reject / suspend). */
export const reviewAttorneyVerification = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const attorneyUserId = trimMax(request.data?.attorneyUserId, 128);
  const decision = trimMax(request.data?.decision, 32).toLowerCase();
  const notes = trimMax(request.data?.notes, 2000);

  if (!attorneyUserId) {
    throw new HttpsError("invalid-argument", "attorneyUserId is required.");
  }
  if (!["approved", "rejected", "suspended"].includes(decision)) {
    throw new HttpsError("invalid-argument", "decision must be approved, rejected, or suspended.");
  }

  const userRef = db.collection("users").doc(attorneyUserId);
  const snap = await userRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Attorney not found.");
  }
  const data = snap.data() as Record<string, unknown>;
  if (String(data["role"] ?? "").toLowerCase() !== "attorney") {
    throw new HttpsError("failed-precondition", "Target user is not an attorney.");
  }

  await userRef.set(
    {
      verificationStatus: decision,
      barStatus: decision === "approved" ? "active" : decision,
      verificationReviewedAt: FieldValue.serverTimestamp(),
      verificationReviewedBy: adminUid,
      verificationNotes: notes || null,
      accountStatus: decision === "suspended" ? "suspended" : "active",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.collection("auditEvents").add({
    event: `attorney_verification_${decision}`,
    actorUserId: adminUid,
    attorneyUserId,
    notes: notes || null,
    createdAt: FieldValue.serverTimestamp(),
    schemaVersion: 1,
  });

  // Also surface in the Admin console audit tab.
  await db.collection("adminAuditLog").add({
    adminUid,
    action: `attorney_verification_${decision}`,
    targetUid: attorneyUserId,
    details: { notes: notes || null, decision },
    createdAt: FieldValue.serverTimestamp(),
  });

  await db
    .collection("notifications")
    .doc(attorneyUserId)
    .collection("items")
    .add({
      type: "attorney_verification_reviewed",
      title:
        decision === "approved"
          ? "Attorney verification approved"
          : decision === "rejected"
            ? "Attorney verification needs updates"
            : "Attorney account suspended",
      body:
        decision === "approved"
          ? "Your ParentLedger attorney verification was approved."
          : decision === "rejected"
            ? "Your verification was not approved. Update your profile and resubmit."
            : "Your attorney account was suspended. Contact support.",
      caseId: "",
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      counselCategory: "activity",
      metadata: { decision },
    });

  return { ok: true, verificationStatus: decision };
});
