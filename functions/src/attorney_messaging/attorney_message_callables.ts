/**
 * Attorney → client one-way messaging callables.
 */

import { HttpsError, onCall } from "firebase-functions/v2/https";

import { verifyAppCheck } from "../legaltech/app_check_guard";
import {
  archiveAttorneyMessage,
  assistAttorneyMessage,
  createDraftMessage,
  deleteDraftMessage,
  logAttachmentDownload,
  markAttorneyMessageRead,
  recordAttorneyMessageView,
  sendAttorneyMessage,
  updateDraftMessage,
} from "./attorney_message_service";

const REGION = "us-central1";

function requireStr(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

export const createAttorneyMessageDraft = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return createDraftMessage({
      request,
      caseId: requireStr(request.data?.caseId, "caseId"),
      clientId: requireStr(request.data?.clientId, "clientId"),
      subject: request.data?.subject,
      body: request.data?.body,
      priority: request.data?.priority,
      category: request.data?.category,
      attachments: request.data?.attachments,
    });
  }
);

export const updateAttorneyMessageDraft = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return updateDraftMessage({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
      subject: request.data?.subject,
      body: request.data?.body,
      priority: request.data?.priority,
      category: request.data?.category,
      attachments: request.data?.attachments,
      clientId: request.data?.clientId,
      caseId: request.data?.caseId,
    });
  }
);

export const sendAttorneyClientMessage = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return sendAttorneyMessage({
      request,
      messageId: request.data?.messageId,
      caseId: request.data?.caseId,
      clientId: request.data?.clientId,
      subject: request.data?.subject,
      body: request.data?.body,
      priority: request.data?.priority,
      category: request.data?.category,
      attachments: request.data?.attachments,
    });
  }
);

export const deleteAttorneyMessageDraft = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return deleteDraftMessage({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
    });
  }
);

export const archiveAttorneyClientMessage = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return archiveAttorneyMessage({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
      archived: request.data?.archived !== false,
    });
  }
);

/** Attorney opens message → dismisses urgent badge via urgentAcknowledgedAt. */
export const recordAttorneyClientMessageView = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return recordAttorneyMessageView({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
    });
  }
);

/** Client marks message read (status→read, readAt). No reply path. */
export const markAttorneyClientMessageRead = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return markAttorneyMessageRead({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
    });
  }
);

export const logAttorneyMessageAttachmentDownload = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return logAttachmentDownload({
      request,
      messageId: requireStr(request.data?.messageId, "messageId"),
      storagePath: requireStr(request.data?.storagePath, "storagePath"),
    });
  }
);

/** Optional Ryno-style assist before send. Graceful when AI unavailable. */
export const assistAttorneyClientMessage = onCall(
  { region: REGION },
  async (request) => {
    await verifyAppCheck(request);
    return assistAttorneyMessage({
      request,
      action: requireStr(request.data?.action, "action"),
      subject: request.data?.subject,
      body: request.data?.body,
      caseId: request.data?.caseId,
    });
  }
);
