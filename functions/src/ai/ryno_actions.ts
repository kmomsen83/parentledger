/**
 * Whitelisted in-app actions Ryno may suggest (deep-link style).
 * Clients only navigate / open screens — never invent legal strategy.
 */

export const RYNO_ACTION_TYPES = [
  "messages",
  "expenses",
  "pending_expenses",
  "calendar",
  "exchanges",
  "timeline",
  "export",
  "invites",
  "profile",
  "documents",
  "proposals",
  "create_expense",
  "compose_message",
  "verify_receipt",
  "batch_pay",
  "review_batch_expenses",
  "batch_payment_export",
  "evidence_search",
  "court_packet",
  "hearing_export",
  "hearing_prep",
  "case_brief",
  "export_center",
  "client_invitations",
  "help",
] as const;

export type RynoActionType = (typeof RYNO_ACTION_TYPES)[number];

const ALLOWED = new Set<string>(RYNO_ACTION_TYPES);

export interface RynoSuggestedAction {
  type: RynoActionType;
  label: string;
  /** Optional draft text (e.g. message body) — never auto-sent. */
  draft?: string;
}

export function sanitizeRynoActions(raw: unknown): RynoSuggestedAction[] {
  if (!Array.isArray(raw)) return [];
  const out: RynoSuggestedAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const type = String(o["type"] ?? "").trim();
    if (!ALLOWED.has(type)) continue;
    const label = String(o["label"] ?? type).trim().slice(0, 80);
    if (!label) continue;
    const draftRaw = o["draft"];
    const draft =
      typeof draftRaw === "string" && draftRaw.trim()
        ? draftRaw.trim().slice(0, 4000)
        : undefined;
    out.push({ type: type as RynoActionType, label, ...(draft ? { draft } : {}) });
    if (out.length >= 6) break;
  }
  return out;
}
