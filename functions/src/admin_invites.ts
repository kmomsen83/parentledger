/**
 * Admin team invites by email — send link, accept after phone sign-in.
 */
import { randomUUID } from "node:crypto";
import * as admin from "firebase-admin";
import sgMail from "@sendgrid/mail";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { db } from "./firebase_init";
import { requireAuthUid } from "./callable_auth";

const SUPPORT_FROM_EMAIL = "noreply@parentledgerinfo.com";
const ADMIN_SITE_URL = "https://parentledger.org/admin";
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let sendgridConfigured = false;

function trimQuery(raw: unknown, max = 120): string {
  return String(raw ?? "").trim().slice(0, max);
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getSendgridKey(): string {
  const direct = (
    process.env.SENDGRID_KEY ??
    process.env.SENDGRID_API_KEY ??
    process.env.SENDGRID_MAIL_KEY ??
    ""
  ).trim();
  if (direct) return direct;

  const runtimeConfigRaw = process.env.CLOUD_RUNTIME_CONFIG ?? "";
  if (!runtimeConfigRaw.trim()) return "";
  try {
    const parsed = JSON.parse(runtimeConfigRaw) as { sendgrid?: { key?: string } };
    return String(parsed.sendgrid?.key ?? "").trim();
  } catch {
    return "";
  }
}

function ensureSendgridConfigured(): void {
  const key = getSendgridKey();
  if (!key) {
    throw new HttpsError("internal", "Email service is not configured.");
  }
  if (!sendgridConfigured) {
    sgMail.setApiKey(key);
    sendgridConfigured = true;
  }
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

async function grantAdminClaim(targetUid: string, note: string | null): Promise<void> {
  const existing = await admin.auth().getUser(targetUid);
  const claims = { ...(existing.customClaims ?? {}), admin: true };
  await admin.auth().setCustomUserClaims(targetUid, claims);
  await db.collection("users").doc(targetUid).set(
    {
      isAdmin: true,
      adminClaimUpdatedAt: FieldValue.serverTimestamp(),
      adminClaimNote: note || null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

/** Invite a new admin by email (sends acceptance link). */
export const adminInviteAdmin = onCall(
  { secrets: ["SENDGRID_KEY"] },
  async (request) => {
    const adminUid = requireAdminUid(request);
    const email = normalizeEmail(request.data?.email);
    const note = trimQuery(request.data?.note, 500);

    if (!email || !isValidEmail(email)) {
      throw new HttpsError("invalid-argument", "A valid email is required.");
    }

    const pendingSnap = await db
      .collection("adminInvites")
      .where("email", "==", email)
      .where("status", "==", "pending")
      .limit(1)
      .get();

    if (!pendingSnap.empty) {
      throw new HttpsError(
        "already-exists",
        "A pending admin invite already exists for this email."
      );
    }

    const token = randomUUID();
    const expiresAt = Timestamp.fromMillis(Date.now() + INVITE_TTL_MS);
    const inviteRef = db.collection("adminInvites").doc(token);

    await inviteRef.set({
      email,
      token,
      status: "pending",
      invitedBy: adminUid,
      note: note || null,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
    });

    const acceptUrl = `${ADMIN_SITE_URL}?adminInvite=${encodeURIComponent(token)}`;
    ensureSendgridConfigured();

    const htmlBody = `
      <div style="font-family:Inter,Arial,sans-serif;line-height:1.55;color:#111827;max-width:520px;">
        <h2 style="margin:0 0 12px;font-size:20px;">ParentLedger Admin invitation</h2>
        <p style="margin:0 0 16px;">You've been invited to the ParentLedger admin panel.</p>
        <p style="margin:0 0 16px;">
          <a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#4f7cff;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">
            Accept admin invite
          </a>
        </p>
        <p style="margin:0 0 12px;font-size:14px;color:#4b5563;">
          Sign in with your ParentLedger phone number when prompted. This link expires in 7 days.
        </p>
        <p style="margin:0;font-size:12px;color:#9ca3af;word-break:break-all;">${escapeHtml(acceptUrl)}</p>
      </div>
    `.trim();

    await sgMail.send({
      to: email,
      from: SUPPORT_FROM_EMAIL,
      subject: "ParentLedger admin panel invitation",
      text: [
        "You've been invited to the ParentLedger admin panel.",
        "",
        `Accept your invite: ${acceptUrl}`,
        "",
        "Sign in with your ParentLedger phone number when prompted.",
        "This link expires in 7 days.",
      ].join("\n"),
      html: htmlBody,
    });

    await writeAdminAudit(adminUid, "invite_admin", "", { email, token, note });
    return { ok: true, token, email, acceptUrl };
  }
);

/** List admin invites and current admin team members. */
export const adminListAdminTeam = onCall(async (request) => {
  requireAdminUid(request);

  const [invitesSnap, adminsSnap] = await Promise.all([
    db.collection("adminInvites").orderBy("createdAt", "desc").limit(50).get(),
    db.collection("users").where("isAdmin", "==", true).limit(50).get(),
  ]);

  const invites = invitesSnap.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
  }));

  const admins = adminsSnap.docs.map((doc) => {
    const d = doc.data();
    return {
      uid: doc.id,
      firstName: d["firstName"] ?? null,
      lastName: d["lastName"] ?? null,
      email: d["email"] ?? null,
      phone: d["phone"] ?? null,
    };
  });

  return { invites, admins };
});

/** Revoke a pending admin invite. */
export const adminRevokeAdminInvite = onCall(async (request) => {
  const adminUid = requireAdminUid(request);
  const token = trimQuery(request.data?.token, 128);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }

  const ref = db.collection("adminInvites").doc(token);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }
  const data = snap.data() ?? {};
  if (String(data["status"] ?? "") !== "pending") {
    throw new HttpsError("failed-precondition", "Only pending invites can be revoked.");
  }

  await ref.set(
    {
      status: "revoked",
      revokedBy: adminUid,
      revokedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAdminAudit(adminUid, "revoke_admin_invite", "", {
    email: data["email"],
    token,
  });
  return { ok: true };
});

/** Validate invite token (no auth required — for accept UI). */
export const adminGetAdminInvite = onCall(async (request) => {
  const token = trimQuery(request.data?.token, 128);
  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }

  const snap = await db.collection("adminInvites").doc(token).get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }

  const data = snap.data() ?? {};
  const status = String(data["status"] ?? "pending");
  const expiresAt = data["expiresAt"] as Timestamp | undefined;
  if (status === "pending" && expiresAt && expiresAt.toMillis() <= Date.now()) {
    return {
      valid: false,
      expired: true,
      email: data["email"] ?? null,
      status: "expired",
    };
  }

  return {
    valid: status === "pending",
    expired: false,
    email: data["email"] ?? null,
    status,
  };
});

/** Accept admin invite after phone sign-in; email must match invite. */
export const adminAcceptAdminInvite = onCall(async (request) => {
  const uid = requireAuthUid(request);
  const token = trimQuery(request.data?.token, 128);
  const confirmEmail = normalizeEmail(request.data?.email);

  if (!token) {
    throw new HttpsError("invalid-argument", "token is required.");
  }
  if (!confirmEmail || !isValidEmail(confirmEmail)) {
    throw new HttpsError("invalid-argument", "Confirm the invite email address.");
  }

  const ref = db.collection("adminInvites").doc(token);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Invite not found.");
  }

  const data = snap.data() ?? {};
  const inviteEmail = normalizeEmail(data["email"]);
  const status = String(data["status"] ?? "pending");
  const expiresAt = data["expiresAt"] as Timestamp | undefined;

  if (status !== "pending") {
    throw new HttpsError("failed-precondition", `Invite is ${status}.`);
  }
  if (expiresAt && expiresAt.toMillis() <= Date.now()) {
    await ref.set({ status: "expired" }, { merge: true });
    throw new HttpsError("failed-precondition", "Invite expired.");
  }
  if (confirmEmail !== inviteEmail) {
    throw new HttpsError(
      "permission-denied",
      "Email does not match this invitation."
    );
  }

  if (request.auth?.token?.["admin"] === true) {
    await ref.set(
      {
        status: "accepted",
        acceptedByUid: uid,
        acceptedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return { ok: true, alreadyAdmin: true };
  }

  await grantAdminClaim(uid, `Accepted admin invite for ${inviteEmail}`);
  await db.collection("users").doc(uid).set(
    {
      email: inviteEmail,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await ref.set(
    {
      status: "accepted",
      acceptedByUid: uid,
      acceptedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await writeAdminAudit(uid, "accept_admin_invite", uid, {
    email: inviteEmail,
    token,
    invitedBy: data["invitedBy"] ?? null,
  });

  return { ok: true, alreadyAdmin: false };
});
