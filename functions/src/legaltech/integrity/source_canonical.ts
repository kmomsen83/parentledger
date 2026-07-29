/**
 * Build canonical payloads from EXISTING ParentLedger records.
 * Payloads are hashed then discarded — never persisted as duplicate evidence.
 */

import {
  CANONICALIZATION_VERSION,
  hashCanonicalPayload,
} from "./canonicalize";

export type IntegrityRecordType =
  | "message"
  | "expense"
  | "payment"
  | "calendar_event"
  | "calendar_change"
  | "receipt"
  | "exchange_record"
  | "decision_event"
  | "attachment"
  | "document"
  | "export"
  | "case_ledger_tip";

function isoFromUnknown(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  if (
    typeof value === "object" &&
    typeof (value as { toDate?: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

export function canonicalMessagePayload(params: {
  caseId: string;
  conversationId: string;
  messageId: string;
  data: Record<string, unknown>;
}): { payload: Record<string, unknown>; hash: string; recordPath: string } {
  const text = String(params.data["text"] ?? params.data["messageText"] ?? "");
  const payload = {
    canonicalizationVersion: CANONICALIZATION_VERSION,
    recordType: "message" as const,
    caseId: params.caseId,
    conversationId: params.conversationId,
    messageId: params.messageId,
    senderId: String(params.data["senderId"] ?? ""),
    text,
    createdAt: isoFromUnknown(params.data["createdAt"]),
    legalFlag:
      params.data["legalFlag"] != null
        ? String(params.data["legalFlag"])
        : null,
  };
  return {
    payload,
    hash: hashCanonicalPayload(payload),
    recordPath: `cases/${params.caseId}/conversations/${params.conversationId}/messages/${params.messageId}`,
  };
}

export function canonicalExpensePayload(params: {
  caseId: string;
  expenseId: string;
  data: Record<string, unknown>;
}): { payload: Record<string, unknown>; hash: string; recordPath: string } {
  const amountMinor =
    params.data["amountMinor"] ??
    params.data["amount_cents"] ??
    null;
  const payload = {
    canonicalizationVersion: CANONICALIZATION_VERSION,
    recordType: "expense" as const,
    caseId: params.caseId,
    expenseId: params.expenseId,
    schemaVersion: params.data["schemaVersion"] ?? 0,
    title: String(params.data["title"] ?? params.data["description"] ?? ""),
    amountMinor: amountMinor,
    amount: params.data["amount"] ?? null,
    currency: String(params.data["currency"] ?? "USD"),
    status: String(params.data["status"] ?? ""),
    createdBy: String(params.data["createdBy"] ?? params.data["createdByUserId"] ?? ""),
    createdAt: isoFromUnknown(params.data["createdAt"]),
  };
  return {
    payload,
    hash: hashCanonicalPayload(payload),
    recordPath: `cases/${params.caseId}/expenses/${params.expenseId}`,
  };
}

export function canonicalDocumentPayload(params: {
  caseId: string;
  documentId: string;
  data: Record<string, unknown>;
  contentHash?: string | null;
}): { payload: Record<string, unknown>; hash: string; recordPath: string } {
  const payload = {
    canonicalizationVersion: CANONICALIZATION_VERSION,
    recordType: "document" as const,
    caseId: params.caseId,
    documentId: params.documentId,
    fileName: String(params.data["fileName"] ?? ""),
    title: String(params.data["title"] ?? ""),
    category: String(params.data["category"] ?? ""),
    storagePath: String(params.data["storagePath"] ?? ""),
    uploadedBy: String(params.data["uploadedBy"] ?? ""),
    role: String(params.data["role"] ?? ""),
    createdAt: isoFromUnknown(params.data["createdAt"]),
    contentHash: params.contentHash ?? null,
    superseded: params.data["superseded"] === true,
    deleted: params.data["deleted"] === true,
  };
  return {
    payload,
    hash: hashCanonicalPayload(payload),
    recordPath: `cases/${params.caseId}/documents/${params.documentId}`,
  };
}

export function canonicalCustodySchedulePayload(params: {
  caseId: string;
  scheduleDocId: string;
  data: Record<string, unknown>;
}): { payload: Record<string, unknown>; hash: string; recordPath: string } {
  const payload = {
    canonicalizationVersion: CANONICALIZATION_VERSION,
    recordType: "calendar_event" as const,
    caseId: params.caseId,
    scheduleDocId: params.scheduleDocId,
    // Hash the raw schedule fields without inventing a parallel calendar store.
    schedule: params.data,
  };
  return {
    payload,
    hash: hashCanonicalPayload(payload),
    recordPath: `cases/${params.caseId}/custody_schedule/${params.scheduleDocId}`,
  };
}

export function canonicalCaseLedgerTipPayload(params: {
  caseId: string;
  tipHash: string;
  lastEventId?: string | null;
}): { payload: Record<string, unknown>; hash: string; recordPath: string } {
  const payload = {
    canonicalizationVersion: CANONICALIZATION_VERSION,
    recordType: "case_ledger_tip" as const,
    caseId: params.caseId,
    tipHash: params.tipHash,
    lastEventId: params.lastEventId ?? null,
  };
  return {
    payload,
    hash: hashCanonicalPayload(payload),
    recordPath: `case_events_meta/${params.caseId}`,
  };
}
