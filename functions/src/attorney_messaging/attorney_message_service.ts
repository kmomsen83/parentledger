/**
 * Attorney → client one-way messaging service (server-side).
 */

import { FieldValue } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/v2/https";

import { writeLegaltechAuditEvent } from "../legaltech/audit_event";
import { requireAttorneyMatterAccess, requireAttorneyUid } from "../legaltech/attorney_authz";
import { db } from "../firebase_init";
import {
  ATTORNEY_MESSAGES_COLLECTION,
  ATTORNEY_MESSAGE_SCHEMA_VERSION,
  ASSIST_ACTIONS,
  AttorneyMessageAssistAction,
  AttorneyMessageAttachment,
  AttorneyMessageStatus,
  MAX_ATTACHMENTS,
  MAX_BODY_LEN,
  MAX_SUBJECT_LEN,
  buildSearchTokens,
  computeUrgentActive,
  normalizeCategory,
  normalizePriority,
  normalizeStatus,
  sanitizeAttachment,
  stripHtmlToPlain,
} from "./attorney_message_models";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;

function trimMax(raw: unknown, max: number): string {
  return String(raw ?? "").trim().slice(0, max);
}

function messagesCol() {
  return db.collection(ATTORNEY_MESSAGES_COLLECTION);
}

async function enforceRateLimit(key: string): Promise<void> {
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(key);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    const windowStart = Number(data?.["windowStartMs"] ?? 0);
    const attempts = Number(data?.["attempts"] ?? 0);
    const inWindow = now - windowStart < RATE_LIMIT_WINDOW_MS;
    const nextAttempts = inWindow ? attempts + 1 : 1;
    if (inWindow && attempts >= RATE_LIMIT_MAX) {
      throw new HttpsError("resource-exhausted", "Too many attempts. Try again later.");
    }
    tx.set(
      ref,
      {
        attempts: nextAttempts,
        windowStartMs: inWindow ? windowStart : now,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

function attorneyDisplayName(data: Record<string, unknown>): string {
  const fn = String(data["firstName"] ?? "").trim();
  const ln = String(data["lastName"] ?? "").trim();
  const full = `${fn} ${ln}`.trim();
  if (full) return full;
  const dn = String(data["displayName"] ?? "").trim();
  if (dn) return dn;
  return "Your Attorney";
}

function lawFirmName(data: Record<string, unknown>): string {
  return (
    String(data["firmName"] ?? data["lawFirm"] ?? data["organizationName"] ?? "").trim() ||
    ""
  );
}

async function resolveClientName(clientId: string): Promise<string> {
  const snap = await db.collection("users").doc(clientId).get();
  const d = (snap.data() ?? {}) as Record<string, unknown>;
  const dn = String(d["displayName"] ?? "").trim();
  if (dn) return dn;
  const full = [d["firstName"], d["lastName"]]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .join(" ");
  if (full) return full;
  const email = String(d["email"] ?? "").trim();
  if (email.includes("@")) return email.split("@")[0]!;
  return "Client";
}

/**
 * Resolve linked client for a matter. Rejects if clientId is not the
 * linked client on the attorney's case row (or a parent on the case).
 */
async function assertLinkedClient(params: {
  attorneyUid: string;
  caseId: string;
  clientId: string;
  caseLink: Record<string, unknown>;
}): Promise<void> {
  const clientId = params.clientId.trim();
  if (!clientId) {
    throw new HttpsError("invalid-argument", "clientId is required.");
  }

  const linked =
    String(params.caseLink["clientUserId"] ?? "").trim() ||
    String(params.caseLink["parentUserId"] ?? "").trim();

  if (linked && linked === clientId) return;

  // Fallback: client must be a parent/member on the case (not the attorney).
  const caseSnap = await db.collection("cases").doc(params.caseId).get();
  if (!caseSnap.exists) {
    throw new HttpsError("not-found", "Case not found.");
  }
  const c = (caseSnap.data() ?? {}) as Record<string, unknown>;
  const memberIds = Array.isArray(c["memberIds"])
    ? (c["memberIds"] as unknown[]).map(String)
    : [];
  const parents = Array.isArray(c["parents"])
    ? (c["parents"] as unknown[]).map(String)
    : [];
  const participants = Array.isArray(c["participants"])
    ? (c["participants"] as unknown[]).map(String)
    : [];
  const onCase =
    memberIds.includes(clientId) ||
    parents.includes(clientId) ||
    participants.includes(clientId);
  if (!onCase || clientId === params.attorneyUid) {
    throw new HttpsError(
      "permission-denied",
      "You may only message clients linked to your account."
    );
  }

  // Ensure they are not another attorney on the matter.
  const clientSnap = await db.collection("users").doc(clientId).get();
  const role = String(clientSnap.data()?.["role"] ?? "").toLowerCase();
  const accountType = String(clientSnap.data()?.["accountType"] ?? "").toLowerCase();
  if (role === "attorney" || accountType === "attorney") {
    throw new HttpsError(
      "permission-denied",
      "You may only message clients linked to your account."
    );
  }
}

function parseAttachments(raw: unknown): AttorneyMessageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: AttorneyMessageAttachment[] = [];
  for (const item of raw) {
    const a = sanitizeAttachment(item);
    if (a) out.push(a);
    if (out.length >= MAX_ATTACHMENTS) break;
  }
  return out;
}

function rebuildSearch(params: {
  subject: string;
  body: string;
  clientName: string;
  category: string;
  attachments: AttorneyMessageAttachment[];
}): { bodyPlain: string; searchTokens: string[] } {
  const bodyPlain = stripHtmlToPlain(params.body).slice(0, MAX_BODY_LEN);
  const searchTokens = buildSearchTokens({
    subject: params.subject,
    bodyPlain,
    clientName: params.clientName,
    category: params.category,
    attachmentNames: params.attachments.map((a) => a.name),
  });
  return { bodyPlain, searchTokens };
}

async function notifyClient(params: {
  clientId: string;
  caseId: string;
  messageId: string;
  subject: string;
  attorneyName: string;
}): Promise<void> {
  await db
    .collection("notifications")
    .doc(params.clientId)
    .collection("items")
    .add({
      type: "attorney_client_message",
      title: "New Message from Your Attorney",
      body: params.subject.slice(0, 200),
      caseId: params.caseId,
      messageId: params.messageId,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
      metadata: {
        messageId: params.messageId,
        attorneyName: params.attorneyName,
        type: "attorney_client_message",
      },
    });
}

function futureHooks(data: Record<string, unknown> | undefined) {
  return {
    scheduledFor: data?.["scheduledFor"] ?? null,
    templateId: data?.["templateId"] != null ? trimMax(data["templateId"], 128) || null : null,
    broadcastId: data?.["broadcastId"] != null ? trimMax(data["broadcastId"], 128) || null : null,
    firmId: data?.["firmId"] != null ? trimMax(data["firmId"], 128) || null : null,
    signatureRequestId:
      data?.["signatureRequestId"] != null
        ? trimMax(data["signatureRequestId"], 128) || null
        : null,
  };
}

export async function createDraftMessage(params: {
  request: { auth?: { uid: string }; rawRequest?: { ip?: string } };
  caseId: string;
  clientId: string;
  subject?: string;
  body?: string;
  priority?: string;
  category?: string;
  attachments?: unknown;
}): Promise<{ messageId: string }> {
  const caseId = trimMax(params.caseId, 128);
  const clientId = trimMax(params.clientId, 128);
  const { uid, user, caseLink } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
  });
  await enforceRateLimit(`attorney_msg_draft_${uid}`);
  await assertLinkedClient({ attorneyUid: uid, caseId, clientId, caseLink });

  const subject = trimMax(params.subject, MAX_SUBJECT_LEN);
  const body = trimMax(params.body, MAX_BODY_LEN);
  const priority = normalizePriority(params.priority);
  const category = normalizeCategory(params.category);
  const attachments = parseAttachments(params.attachments);
  const attorneyName = attorneyDisplayName(user);
  const lawFirm = lawFirmName(user);
  const clientName = await resolveClientName(clientId);
  const { bodyPlain, searchTokens } = rebuildSearch({
    subject,
    body,
    clientName,
    category,
    attachments,
  });

  const ref = messagesCol().doc();
  const urgentActive = computeUrgentActive({
    priority,
    urgentAcknowledgedAt: null,
  });

  await ref.set({
    id: ref.id,
    attorneyId: uid,
    attorneyName,
    lawFirm,
    clientId,
    clientName,
    caseId,
    subject,
    body,
    bodyPlain,
    attachments,
    status: "draft" satisfies AttorneyMessageStatus,
    priority,
    category,
    notificationSent: false,
    isArchived: false,
    urgentActive,
    searchTokens,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    sentAt: null,
    deliveredAt: null,
    readAt: null,
    attorneyViewedAt: null,
    urgentAcknowledgedAt: null,
    ...futureHooks(undefined),
    schemaVersion: ATTORNEY_MESSAGE_SCHEMA_VERSION,
  });

  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_created",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_message",
    subjectId: ref.id,
    metadata: {
      status: "draft",
      priority,
      category,
      clientId,
      ip: params.request.rawRequest?.ip ?? null,
    },
  });

  return { messageId: ref.id };
}

export async function updateDraftMessage(params: {
  request: { auth?: { uid: string } };
  messageId: string;
  subject?: string;
  body?: string;
  priority?: string;
  category?: string;
  attachments?: unknown;
  clientId?: string;
  caseId?: string;
}): Promise<{ ok: true }> {
  const { uid } = await requireAttorneyUid(params.request);
  const messageId = trimMax(params.messageId, 128);
  if (!messageId) throw new HttpsError("invalid-argument", "messageId is required.");

  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["attorneyId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your message.");
  }
  if (normalizeStatus(data["status"]) !== "draft") {
    throw new HttpsError("failed-precondition", "Only drafts can be edited.");
  }

  const caseId = trimMax(params.caseId ?? data["caseId"], 128);
  const clientId = trimMax(params.clientId ?? data["clientId"], 128);
  const { caseLink } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
  });
  await assertLinkedClient({ attorneyUid: uid, caseId, clientId, caseLink });

  const subject =
    params.subject !== undefined
      ? trimMax(params.subject, MAX_SUBJECT_LEN)
      : String(data["subject"] ?? "");
  const body =
    params.body !== undefined
      ? trimMax(params.body, MAX_BODY_LEN)
      : String(data["body"] ?? "");
  const priority =
    params.priority !== undefined
      ? normalizePriority(params.priority)
      : normalizePriority(data["priority"]);
  const category =
    params.category !== undefined
      ? normalizeCategory(params.category)
      : normalizeCategory(data["category"]);
  const attachments =
    params.attachments !== undefined
      ? parseAttachments(params.attachments)
      : parseAttachments(data["attachments"]);

  const clientName =
    clientId !== String(data["clientId"] ?? "")
      ? await resolveClientName(clientId)
      : String(data["clientName"] ?? "Client");

  const { bodyPlain, searchTokens } = rebuildSearch({
    subject,
    body,
    clientName,
    category,
    attachments,
  });

  const urgentAcknowledgedAt = data["urgentAcknowledgedAt"] ?? null;
  const urgentActive = computeUrgentActive({
    priority,
    urgentAcknowledgedAt,
  });

  await ref.update({
    caseId,
    clientId,
    clientName,
    subject,
    body,
    bodyPlain,
    attachments,
    priority,
    category,
    urgentActive,
    searchTokens,
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { ok: true };
}

export async function sendAttorneyMessage(params: {
  request: { auth?: { uid: string }; rawRequest?: { ip?: string } };
  messageId?: string;
  caseId?: string;
  clientId?: string;
  subject?: string;
  body?: string;
  priority?: string;
  category?: string;
  attachments?: unknown;
}): Promise<{ messageId: string; status: AttorneyMessageStatus }> {
  const { uid, user } = await requireAttorneyUid(params.request);
  await enforceRateLimit(`attorney_msg_send_${uid}`);

  let messageId = trimMax(params.messageId, 128);
  let ref = messageId ? messagesCol().doc(messageId) : messagesCol().doc();
  let existing: Record<string, unknown> | null = null;

  if (messageId) {
    const snap = await ref.get();
    if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
    existing = (snap.data() ?? {}) as Record<string, unknown>;
    if (String(existing["attorneyId"] ?? "") !== uid) {
      throw new HttpsError("permission-denied", "Not your message.");
    }
    const st = normalizeStatus(existing["status"]);
    if (st !== "draft") {
      throw new HttpsError("failed-precondition", "Message already sent.");
    }
  } else {
    messageId = ref.id;
  }

  const caseId = trimMax(params.caseId ?? existing?.["caseId"], 128);
  const clientId = trimMax(params.clientId ?? existing?.["clientId"], 128);
  if (!caseId || !clientId) {
    throw new HttpsError("invalid-argument", "caseId and clientId are required.");
  }

  const { caseLink } = await requireAttorneyMatterAccess({
    request: params.request,
    caseId,
  });
  await assertLinkedClient({ attorneyUid: uid, caseId, clientId, caseLink });

  const subject = trimMax(
    params.subject ?? existing?.["subject"],
    MAX_SUBJECT_LEN
  );
  const body = trimMax(params.body ?? existing?.["body"], MAX_BODY_LEN);
  if (!subject) {
    throw new HttpsError("invalid-argument", "Subject is required.");
  }
  if (!stripHtmlToPlain(body)) {
    throw new HttpsError("invalid-argument", "Message body is required.");
  }

  const priority = normalizePriority(params.priority ?? existing?.["priority"]);
  const category = normalizeCategory(params.category ?? existing?.["category"]);
  const attachments =
    params.attachments !== undefined
      ? parseAttachments(params.attachments)
      : parseAttachments(existing?.["attachments"]);

  const attorneyName = attorneyDisplayName(user);
  const lawFirm = lawFirmName(user);
  const clientName = await resolveClientName(clientId);
  const { bodyPlain, searchTokens } = rebuildSearch({
    subject,
    body,
    clientName,
    category,
    attachments,
  });

  const urgentAcknowledgedAt = existing?.["urgentAcknowledgedAt"] ?? null;
  const urgentActive = computeUrgentActive({
    priority,
    urgentAcknowledgedAt,
  });

  // Status progresses sent → delivered once the inbox notification is written.
  await ref.set(
    {
      id: messageId,
      attorneyId: uid,
      attorneyName,
      lawFirm,
      clientId,
      clientName,
      caseId,
      subject,
      body,
      bodyPlain,
      attachments,
      status: "sent" as AttorneyMessageStatus,
      priority,
      category,
      notificationSent: false,
      isArchived: false,
      urgentActive,
      searchTokens,
      updatedAt: FieldValue.serverTimestamp(),
      sentAt: FieldValue.serverTimestamp(),
      deliveredAt: null,
      readAt: existing?.["readAt"] ?? null,
      attorneyViewedAt: existing?.["attorneyViewedAt"] ?? null,
      urgentAcknowledgedAt,
      createdAt: existing?.["createdAt"] ?? FieldValue.serverTimestamp(),
      ...futureHooks(existing ?? undefined),
      schemaVersion: ATTORNEY_MESSAGE_SCHEMA_VERSION,
    },
    { merge: true }
  );

  await notifyClient({
    clientId,
    caseId,
    messageId,
    subject,
    attorneyName,
  });

  await ref.update({
    notificationSent: true,
    status: "delivered",
    deliveredAt: FieldValue.serverTimestamp(),
  });

  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_sent",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_message",
    subjectId: messageId,
    metadata: {
      clientId,
      priority,
      category,
      attachmentCount: attachments.length,
      notificationSent: true,
      ip: params.request.rawRequest?.ip ?? null,
    },
  });

  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_notification_sent",
    actorUserId: uid,
    actorRole: "attorney",
    caseId,
    attorneyUserId: uid,
    subjectType: "attorney_message",
    subjectId: messageId,
    metadata: { clientId },
  });

  return { messageId, status: "delivered" };
}

export async function deleteDraftMessage(params: {
  request: { auth?: { uid: string } };
  messageId: string;
}): Promise<{ ok: true }> {
  const { uid } = await requireAttorneyUid(params.request);
  const messageId = trimMax(params.messageId, 128);
  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["attorneyId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your message.");
  }
  if (normalizeStatus(data["status"]) !== "draft") {
    throw new HttpsError("failed-precondition", "Only drafts can be deleted.");
  }
  await ref.delete();
  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_draft_deleted",
    actorUserId: uid,
    actorRole: "attorney",
    caseId: String(data["caseId"] ?? "") || null,
    attorneyUserId: uid,
    subjectType: "attorney_message",
    subjectId: messageId,
  });
  return { ok: true };
}

export async function archiveAttorneyMessage(params: {
  request: { auth?: { uid: string } };
  messageId: string;
  archived?: boolean;
}): Promise<{ ok: true }> {
  const { uid } = await requireAttorneyUid(params.request);
  const messageId = trimMax(params.messageId, 128);
  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["attorneyId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your message.");
  }
  await ref.update({
    isArchived: params.archived !== false,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
}

/**
 * Attorney opens a message: record view and dismiss urgency UI.
 * Original priority stays for audit; urgentActive → false.
 */
export async function recordAttorneyMessageView(params: {
  request: { auth?: { uid: string }; rawRequest?: { ip?: string } };
  messageId: string;
}): Promise<{
  ok: true;
  urgentAcknowledged: boolean;
  attorneyViewedAt: string;
}> {
  const { uid } = await requireAttorneyUid(params.request);
  const messageId = trimMax(params.messageId, 128);
  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["attorneyId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your message.");
  }

  const priority = normalizePriority(data["priority"]);
  const alreadyAcked = data["urgentAcknowledgedAt"] != null;
  const shouldAckUrgent = priority === "urgent" && !alreadyAcked;
  const nowIso = new Date().toISOString();

  const update: Record<string, unknown> = {
    attorneyViewedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (shouldAckUrgent) {
    update["urgentAcknowledgedAt"] = FieldValue.serverTimestamp();
    update["urgentActive"] = false;
  } else if (priority !== "urgent") {
    update["urgentActive"] = false;
  }

  await ref.update(update);

  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_viewed",
    actorUserId: uid,
    actorRole: "attorney",
    caseId: String(data["caseId"] ?? "") || null,
    attorneyUserId: uid,
    subjectType: "attorney_message",
    subjectId: messageId,
    metadata: {
      priority,
      urgentAcknowledged: shouldAckUrgent,
      ip: params.request.rawRequest?.ip ?? null,
    },
  });

  return {
    ok: true,
    urgentAcknowledged: shouldAckUrgent || alreadyAcked,
    attorneyViewedAt: nowIso,
  };
}

export async function markAttorneyMessageRead(params: {
  request: { auth?: { uid: string }; rawRequest?: { ip?: string } };
  messageId: string;
}): Promise<{ ok: true; readAt: string }> {
  const uid = params.request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");

  const messageId = trimMax(params.messageId, 128);
  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (String(data["clientId"] ?? "") !== uid) {
    throw new HttpsError("permission-denied", "Not your message.");
  }
  const status = normalizeStatus(data["status"]);
  if (status === "draft") {
    throw new HttpsError("permission-denied", "Draft not visible.");
  }

  const alreadyRead = data["readAt"] != null || status === "read";
  const nowIso = new Date().toISOString();
  if (!alreadyRead) {
    await ref.update({
      status: "read",
      readAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeLegaltechAuditEvent({
      eventType: "attorney_client_message_read",
      actorUserId: uid,
      actorRole: "client",
      caseId: String(data["caseId"] ?? "") || null,
      attorneyUserId: String(data["attorneyId"] ?? "") || null,
      subjectType: "attorney_message",
      subjectId: messageId,
      metadata: { ip: params.request.rawRequest?.ip ?? null },
    });
  } else {
    await writeLegaltechAuditEvent({
      eventType: "attorney_client_message_viewed",
      actorUserId: uid,
      actorRole: "client",
      caseId: String(data["caseId"] ?? "") || null,
      attorneyUserId: String(data["attorneyId"] ?? "") || null,
      subjectType: "attorney_message",
      subjectId: messageId,
      metadata: { alreadyRead: true, ip: params.request.rawRequest?.ip ?? null },
    });
  }

  return { ok: true, readAt: nowIso };
}

export async function logAttachmentDownload(params: {
  request: { auth?: { uid: string }; rawRequest?: { ip?: string } };
  messageId: string;
  storagePath: string;
}): Promise<{ ok: true }> {
  const uid = params.request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const messageId = trimMax(params.messageId, 128);
  const storagePath = trimMax(params.storagePath, 500);
  const ref = messagesCol().doc(messageId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "Message not found.");
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  const attorneyId = String(data["attorneyId"] ?? "");
  const clientId = String(data["clientId"] ?? "");
  if (uid !== attorneyId && uid !== clientId) {
    throw new HttpsError("permission-denied", "Not authorized.");
  }
  if (normalizeStatus(data["status"]) === "draft" && uid !== attorneyId) {
    throw new HttpsError("permission-denied", "Draft not visible.");
  }

  await writeLegaltechAuditEvent({
    eventType: "attorney_client_message_attachment_downloaded",
    actorUserId: uid,
    actorRole: uid === attorneyId ? "attorney" : "client",
    caseId: String(data["caseId"] ?? "") || null,
    attorneyUserId: attorneyId || null,
    subjectType: "attorney_message",
    subjectId: messageId,
    metadata: {
      storagePath,
      ip: params.request.rawRequest?.ip ?? null,
    },
  });
  return { ok: true };
}

const ASSIST_PROMPTS: Record<AttorneyMessageAssistAction, string> = {
  summarize:
    "Summarize this attorney-to-client message in 2-4 concise sentences. Keep a professional tone. Do not invent facts.",
  plain_language:
    "Rewrite the message body in plain language a non-lawyer parent can understand. Preserve meaning and legal care. Return only the rewritten body.",
  action_items:
    "Extract a bullet list of concrete action items for the client from this message. If none, say so briefly.",
  calendar_tasks:
    "From this message, list suggested calendar tasks (title + when if stated). If none, say so briefly.",
  suggest_deadlines:
    "Suggest any deadlines implied by this message. List each with the supporting phrase. If none, say so briefly.",
  follow_up_reminder:
    "Draft a short follow-up reminder the attorney could send later if the client does not respond. One short paragraph.",
};

export async function assistAttorneyMessage(params: {
  request: { auth?: { uid: string } };
  action: string;
  subject?: string;
  body?: string;
  caseId?: string;
}): Promise<{ enabled: boolean; result?: string; action?: string }> {
  const { uid } = await requireAttorneyUid(params.request);
  const actionRaw = trimMax(params.action, 64).toLowerCase().replace(/-/g, "_");
  if (!(ASSIST_ACTIONS as string[]).includes(actionRaw)) {
    throw new HttpsError("invalid-argument", "Unknown assist action.");
  }
  const action = actionRaw as AttorneyMessageAssistAction;

  // Graceful disable: AI assist requires Gemini key; do not toggle LegalTech flags.
  const key = (process.env.GEMINI_API_KEY || process.env.GEMINI_KEY || "").trim();
  if (!key) {
    return { enabled: false, action };
  }

  const subject = trimMax(params.subject, MAX_SUBJECT_LEN);
  const body = trimMax(params.body, MAX_BODY_LEN);
  if (!stripHtmlToPlain(body) && !subject) {
    throw new HttpsError("invalid-argument", "Message content is required.");
  }

  if (params.caseId) {
    await requireAttorneyMatterAccess({
      request: params.request,
      caseId: trimMax(params.caseId, 128),
    });
  }

  try {
    const { GeminiProvider } = await import("../ai/gemini_provider");
    const provider = new GeminiProvider();
    const result = await provider.generate({
      systemInstruction:
        "You assist family-law attorneys drafting one-way client messages. " +
        "Be accurate, concise, and professional. Never invent court dates or facts.",
      prompt:
        `${ASSIST_PROMPTS[action]}\n\nSubject: ${subject || "(none)"}\n\nBody:\n${body}`,
      temperature: 0.2,
      maxOutputTokens: 1024,
    });
    const text = String(result.text ?? "").trim();
    await writeLegaltechAuditEvent({
      eventType: "attorney_client_message_ai_assist",
      actorUserId: uid,
      actorRole: "attorney",
      caseId: params.caseId ? trimMax(params.caseId, 128) : null,
      attorneyUserId: uid,
      subjectType: "attorney_message_assist",
      subjectId: action,
      metadata: { action },
    });
    return { enabled: true, result: text, action };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("not configured") || msg.includes("AI is not")) {
      return { enabled: false, action };
    }
    throw e;
  }
}

/** Pure helpers exported for selftests. */
export const __testables = {
  assertLinkedClientLogic: (params: {
    attorneyUid: string;
    clientId: string;
    linkedClientId: string;
    caseMemberIds: string[];
    clientRole: string;
  }): "ok" | "reject" => {
    if (!params.clientId) return "reject";
    if (params.linkedClientId && params.linkedClientId === params.clientId) {
      return "ok";
    }
    if (
      !params.caseMemberIds.includes(params.clientId) ||
      params.clientId === params.attorneyUid
    ) {
      return "reject";
    }
    if (params.clientRole === "attorney") return "reject";
    return "ok";
  },
  computeUrgentActive,
  normalizePriority,
  normalizeCategory,
  normalizeStatus,
  stripHtmlToPlain,
  buildSearchTokens,
  sanitizeAttachment,
};
