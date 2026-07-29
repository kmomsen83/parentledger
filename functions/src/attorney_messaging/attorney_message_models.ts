/**
 * Attorney → client one-way messaging models.
 * Court-grade outbound mail — clients never reply.
 */

export const ATTORNEY_MESSAGES_COLLECTION = "attorney_messages";
export const ATTORNEY_MESSAGE_SCHEMA_VERSION = 1;

export const MESSAGE_STATUSES = ["draft", "sent", "delivered", "read"] as const;
export type AttorneyMessageStatus = (typeof MESSAGE_STATUSES)[number];

export const MESSAGE_PRIORITIES = ["normal", "important", "urgent"] as const;
export type AttorneyMessagePriority = (typeof MESSAGE_PRIORITIES)[number];

export const MESSAGE_CATEGORIES = [
  "General",
  "Court Order",
  "Reminder",
  "Discovery",
  "Evidence",
  "Scheduling",
  "Billing",
  "Document Request",
  "Other",
] as const;
export type AttorneyMessageCategory = (typeof MESSAGE_CATEGORIES)[number];

export const ALLOWED_ATTACHMENT_CONTENT_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/png",
  "image/jpeg",
  "image/jpg",
] as const;

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
export const MAX_SUBJECT_LEN = 200;
export const MAX_BODY_LEN = 50_000;
export const MAX_SEARCH_TOKENS = 80;

export interface AttorneyMessageAttachment {
  name: string;
  url: string;
  contentType: string;
  size: number;
  storagePath: string;
}

export interface AttorneyMessageDoc {
  id: string;
  attorneyId: string;
  attorneyName: string;
  lawFirm: string;
  clientId: string;
  clientName: string;
  caseId: string;
  subject: string;
  body: string;
  /** Plain-text body for search indexing. */
  bodyPlain: string;
  attachments: AttorneyMessageAttachment[];
  status: AttorneyMessageStatus;
  priority: AttorneyMessagePriority;
  category: AttorneyMessageCategory;
  notificationSent: boolean;
  isArchived: boolean;
  /** True while priority is urgent AND attorney has not acknowledged by viewing. */
  urgentActive: boolean;
  searchTokens: string[];
  createdAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  updatedAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  sentAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  deliveredAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  readAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  /** When the attorney opened the message (dismisses urgency UI). */
  attorneyViewedAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  /** Set when attorney views an urgent message — keeps priority for audit. */
  urgentAcknowledgedAt: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  // Future-ready hooks (null-ready)
  scheduledFor: FirebaseFirestore.Timestamp | FirebaseFirestore.FieldValue | null;
  templateId: string | null;
  broadcastId: string | null;
  firmId: string | null;
  signatureRequestId: string | null;
  schemaVersion: number;
}

declare namespace FirebaseFirestore {
  // Lightweight stubs so models compile without importing admin types here.
  // Runtime uses firebase-admin FieldValue / Timestamp.
  type Timestamp = { seconds: number; nanoseconds: number };
  type FieldValue = unknown;
}

export function normalizeStatus(raw: unknown): AttorneyMessageStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  if ((MESSAGE_STATUSES as readonly string[]).includes(s)) {
    return s as AttorneyMessageStatus;
  }
  return "draft";
}

export function normalizePriority(raw: unknown): AttorneyMessagePriority {
  const s = String(raw ?? "").trim().toLowerCase();
  if ((MESSAGE_PRIORITIES as readonly string[]).includes(s)) {
    return s as AttorneyMessagePriority;
  }
  return "normal";
}

export function normalizeCategory(raw: unknown): AttorneyMessageCategory {
  const s = String(raw ?? "").trim();
  if ((MESSAGE_CATEGORIES as readonly string[]).includes(s)) {
    return s as AttorneyMessageCategory;
  }
  // Case-insensitive match
  const lower = s.toLowerCase();
  for (const c of MESSAGE_CATEGORIES) {
    if (c.toLowerCase() === lower) return c;
  }
  return "General";
}

export function stripHtmlToPlain(html: string): string {
  return String(html ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSearchTokens(parts: {
  subject: string;
  bodyPlain: string;
  clientName: string;
  category: string;
  attachmentNames: string[];
}): string[] {
  const blob = [
    parts.subject,
    parts.bodyPlain,
    parts.clientName,
    parts.category,
    ...parts.attachmentNames,
  ]
    .join(" ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, " ");
  const tokens = new Set<string>();
  for (const t of blob.split(/\s+/)) {
    const w = t.trim();
    if (w.length < 2) continue;
    tokens.add(w);
    if (tokens.size >= MAX_SEARCH_TOKENS) break;
  }
  return [...tokens];
}

export function isAllowedContentType(ct: string): boolean {
  const n = String(ct ?? "").trim().toLowerCase();
  if (n === "image/jpg") return true;
  return (ALLOWED_ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(n);
}

export function sanitizeAttachment(raw: unknown): AttorneyMessageAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = String(o["name"] ?? "").trim().slice(0, 200);
  const url = String(o["url"] ?? "").trim().slice(0, 2000);
  const contentType = String(o["contentType"] ?? "").trim().slice(0, 120);
  const storagePath = String(o["storagePath"] ?? "").trim().slice(0, 500);
  const size = Number(o["size"] ?? 0);
  if (!name || !url || !storagePath) return null;
  if (!Number.isFinite(size) || size < 0 || size > MAX_ATTACHMENT_BYTES) return null;
  if (!isAllowedContentType(contentType)) return null;
  if (!storagePath.startsWith("attorney_messages/")) return null;
  return { name, url, contentType, size, storagePath };
}

/** UI urgency: nag only while urgentActive (cleared after attorney view). */
export function computeUrgentActive(params: {
  priority: AttorneyMessagePriority;
  urgentAcknowledgedAt: unknown;
}): boolean {
  if (params.priority !== "urgent") return false;
  return params.urgentAcknowledgedAt == null;
}

export type AttorneyMessageAssistAction =
  | "summarize"
  | "plain_language"
  | "action_items"
  | "calendar_tasks"
  | "suggest_deadlines"
  | "follow_up_reminder";

export const ASSIST_ACTIONS: AttorneyMessageAssistAction[] = [
  "summarize",
  "plain_language",
  "action_items",
  "calendar_tasks",
  "suggest_deadlines",
  "follow_up_reminder",
];
