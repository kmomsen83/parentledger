/**
 * Unified in-app assistant (Ryno): task help, record lookup, in-app actions.
 * Never legal advice or parenting advice. Model access only via MgeAiOrchestrator.
 */
import * as admin from "firebase-admin";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import {
  addDays,
  dayKey,
  exchangeStatusLabel,
  formatDayLabel,
  localParts,
  parseRule,
  resolveDayCustody,
  scheduleTypeLabel,
} from "./ai/custody_schedule";
import { scrubChatbotGreeting } from "./ai/branding_scrub";
import { geminiApiKey } from "./ai/gemini_secret";
import { getMgeOrchestrator } from "./ai/mge_orchestrator";
import { sanitizeRynoActions } from "./ai/ryno_actions";
import { RYNO_USER_ERROR } from "./ai/types";
import { requireAuthUid } from "./callable_auth";
import { assertCaseMember } from "./case_event_ledger";

const MAX_QUESTION_CHARS = 2000;
/** Keep prompts lean — large packs dominate model latency. */
const MAX_CASE_PACK_CHARS = 32_000;
const PRIMARY_THREAD_ID = "primary";
const MSG_LIMIT = 28;
const EVENT_LIMIT = 50;

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 40;

/** In-memory case pack cache (warm instance) — avoids reloading Firestore every turn. */
const CASE_PACK_TTL_MS = 45_000;
const casePackCache = new Map<string, { pack: string; expiresAt: number }>();
const CASE_PACK_CACHE_MAX = 120;

function clampQuestion(input: unknown): string {
  const s = typeof input === "string" ? input : String(input ?? "");
  const t = s.trim();
  if (!t) {
    throw new HttpsError("invalid-argument", "question is required.");
  }
  if (t.length > MAX_QUESTION_CHARS) {
    throw new HttpsError(
      "invalid-argument",
      `question is too long (max ${MAX_QUESTION_CHARS} characters).`
    );
  }
  return t;
}

function asOptionalCaseId(input: unknown): string | null {
  if (input == null) return null;
  const s = String(input).trim();
  if (!s) return null;
  if (s.length > 128) {
    throw new HttpsError("invalid-argument", "caseId is invalid.");
  }
  return s;
}

function isoFromFirestoreTime(value: unknown): string {
  if (!value || typeof value !== "object") return "?";
  const ts = value as { toDate?: () => Date };
  if (typeof ts.toDate !== "function") return "?";
  try {
    return ts.toDate().toISOString();
  } catch {
    return "?";
  }
}

function eventMillis(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const v = value as { seconds?: number; nanoseconds?: number; toMillis?: () => number };
  if (typeof v.toMillis === "function") {
    try {
      return v.toMillis();
    } catch {
      /* empty */
    }
  }
  if (typeof v.seconds === "number") {
    const ns = typeof v.nanoseconds === "number" ? v.nanoseconds : 0;
    return v.seconds * 1000 + Math.floor(ns / 1e6);
  }
  return 0;
}

function trimPack(text: string): string {
  if (text.length <= MAX_CASE_PACK_CHARS) return text;
  return `${text.slice(0, MAX_CASE_PACK_CHARS)}\n\n[Trimmed — case snapshot was very long.]`;
}

async function enforceAssistantRate(uid: string): Promise<void> {
  const db = admin.firestore();
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(`smartAssistant_${uid}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    const windowStart = Number(data?.["windowStartMs"] ?? 0);
    const attempts = Number(data?.["attempts"] ?? 0);
    const inWindow = now - windowStart < RATE_WINDOW_MS;
    const nextAttempts = inWindow ? attempts + 1 : 1;
    if (inWindow && attempts >= RATE_MAX) {
      throw new HttpsError("resource-exhausted", "Too many assistant requests. Try again shortly.");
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

async function resolveRequestRole(uid: string, caseId: string | null): Promise<"parent" | "attorney"> {
  const db = admin.firestore();
  const userSnap = await db.collection("users").doc(uid).get();
  const role = String(userSnap.data()?.["role"] ?? "parent").toLowerCase();
  if (role === "attorney" || role === "third_party") return "attorney";
  if (caseId) {
    const mem = await db.collection("cases").doc(caseId).collection("members").doc(uid).get();
    if (String(mem.data()?.["role"] ?? "") === "attorney") return "attorney";
  }
  return "parent";
}

function parseAssistantPayload(text: string): { reply: string; actions: unknown } {
  const trimmed = text.trim();
  const tryParse = (raw: string): { reply: string; actions: unknown } | null => {
    try {
      const o = JSON.parse(raw) as { reply?: unknown; actions?: unknown };
      const r = typeof o.reply === "string" ? o.reply.trim() : "";
      if (!r) return null;
      return { reply: r, actions: o.actions };
    } catch {
      return null;
    }
  };
  const direct = tryParse(trimmed);
  if (direct) return direct;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const nested = tryParse(trimmed.slice(start, end + 1));
    if (nested) return nested;
  }
  throw new HttpsError("internal", RYNO_USER_ERROR);
}

type PersonRow = {
  uid: string;
  name: string;
  role: string;
  relationToAsker: string;
};

function displayNameFromUser(data: Record<string, unknown> | undefined): string {
  if (!data) return "";
  const dn = String(data["displayName"] ?? "").trim();
  if (dn) return dn;
  const full = [data["firstName"], data["lastName"]]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .join(" ");
  return full;
}

function friendlyDate(iso: string): string {
  if (!iso || iso === "?") return "unknown date";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

async function loadCaseSnapshotCached(caseId: string, uid: string): Promise<string> {
  const key = `${caseId}:${uid}`;
  const hit = casePackCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    // Re-check membership on every turn (auth never skipped for a cache hit).
    await assertCaseMember(caseId, uid);
    return hit.pack;
  }
  const pack = await loadCaseSnapshot(caseId, uid);
  casePackCache.set(key, { pack, expiresAt: Date.now() + CASE_PACK_TTL_MS });
  if (casePackCache.size > CASE_PACK_CACHE_MAX) {
    const now = Date.now();
    for (const [k, v] of casePackCache) {
      if (v.expiresAt <= now) casePackCache.delete(k);
    }
    while (casePackCache.size > CASE_PACK_CACHE_MAX) {
      const oldest = casePackCache.keys().next().value;
      if (oldest == null) break;
      casePackCache.delete(oldest);
    }
  }
  return pack;
}

async function loadCaseSnapshot(caseId: string, uid: string): Promise<string> {
  await assertCaseMember(caseId, uid);
  const db = admin.firestore();

  // --- People on this case (names, not raw IDs) ---
  const memberSnap = await db.collection("cases").doc(caseId).collection("members").get();
  let memberIds = memberSnap.docs.map((d) => d.id);
  if (memberIds.length === 0) {
    const caseSnap = await db.collection("cases").doc(caseId).get();
    const cd = (caseSnap.data() ?? {}) as Record<string, unknown>;
    const fromCase = [
      ...((cd["memberIds"] as unknown[]) ?? []),
      ...((cd["participants"] as unknown[]) ?? []),
    ]
      .map((x) => String(x ?? "").trim())
      .filter(Boolean);
    memberIds = Array.from(new Set(fromCase));
  }
  if (!memberIds.includes(uid)) memberIds = [uid, ...memberIds];

  const people: PersonRow[] = (
    await Promise.all(
      memberIds.map(async (mid) => {
        const memCached = memberSnap.docs.find((d) => d.id === mid);
        const [memDoc, userDoc] = await Promise.all([
          memCached
            ? Promise.resolve(memCached)
            : db.collection("cases").doc(caseId).collection("members").doc(mid).get(),
          db.collection("users").doc(mid).get(),
        ]);
        const mem = (memDoc.data() ?? {}) as Record<string, unknown>;
        const user = (userDoc.data() ?? {}) as Record<string, unknown>;
        const role = String(mem["role"] ?? user["role"] ?? "parent").toLowerCase();
        const name = displayNameFromUser(user) || "Unknown person";
        let relationToAsker = "other case member";
        if (mid === uid) relationToAsker = "YOU (the person asking Ryno)";
        else if (role === "attorney" || role === "third_party") {
          relationToAsker = "linked attorney";
        } else if (role === "parent") relationToAsker = "co-parent";
        return { uid: mid, name, role, relationToAsker };
      })
    )
  );

  const nameByUid = new Map(people.map((p) => [p.uid, p.name]));
  const labelPerson = (id: string): string => {
    if (id === uid) return `YOU (${nameByUid.get(id) || "you"})`;
    return nameByUid.get(id) || "someone on this case";
  };

  const you = people.find((p) => p.uid === uid);
  const askerIsAttorney =
    you?.role === "attorney" || you?.role === "third_party";
  const parents = people.filter((p) => p.role === "parent");
  const coParents = people.filter((p) => p.uid !== uid && p.role === "parent");
  const attorneys = people.filter((p) => p.role === "attorney" || p.role === "third_party");

  const today = localParts(new Date());
  const horizonDays = 7;
  const endDay = addDays(today, horizonDays);
  const startKey = dayKey(today);
  const endKey = dayKey(endDay);

  // --- Messages, timeline, custody, exchanges in parallel ---
  const [msgSnap, evSnap, ruleSnap, holidaySnap, overrideSnap, exSnap, childSnap, expenseSnap] =
    await Promise.all([
      db
        .collection("cases")
        .doc(caseId)
        .collection("conversations")
        .doc(PRIMARY_THREAD_ID)
        .collection("messages")
        .orderBy("createdAt", "desc")
        .limit(MSG_LIMIT)
        .get(),
      db.collection("case_events").where("caseId", "==", caseId).limit(EVENT_LIMIT).get(),
      db.collection("cases").doc(caseId).collection("custody_schedule").doc("active").get(),
      db
        .collection("cases")
        .doc(caseId)
        .collection("holidays")
        .where("dateKey", ">=", startKey)
        .where("dateKey", "<=", endKey)
        .get()
        .catch(() => null),
      // One ranged query instead of 8 individual day-override gets.
      db
        .collection("cases")
        .doc(caseId)
        .collection("custody_day_overrides")
        .where(FieldPath.documentId(), ">=", startKey)
        .where(FieldPath.documentId(), "<=", endKey)
        .get()
        .catch(() => null),
      db
        .collection("cases")
        .doc(caseId)
        .collection("exchanges")
        .orderBy("scheduledTime", "desc")
        .limit(24)
        .get()
        .catch(() => null),
      db.collection("cases").doc(caseId).collection("children").limit(40).get().catch(() => null),
      db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .orderBy("createdAt", "desc")
        .limit(12)
        .get()
        .catch(() => null),
    ]);

  type MsgRow = {
    createdAt: string;
    createdMs: number;
    senderId: string;
    body: string;
    fromYou: boolean;
    toYouFromOther: boolean;
  };
  const messages: MsgRow[] = [];
  for (const d of msgSnap.docs) {
    const m = d.data() as Record<string, unknown>;
    const body = String(m["text"] ?? "").trim().replace(/\s+/g, " ");
    if (!body) continue;
    const senderId = String(m["senderId"] ?? "");
    const createdAt = isoFromFirestoreTime(m["createdAt"]);
    const createdMs = eventMillis(m["createdAt"]);
    const fromYou = senderId === uid;
    // In a 1:1 co-parent thread, messages not from you are "sent to you".
    const toYouFromOther = !fromYou && Boolean(senderId);
    messages.push({ createdAt, createdMs, senderId, body, fromYou, toYouFromOther });
  }
  // Chronological for the log
  const chronological = [...messages].sort((a, b) => a.createdMs - b.createdMs);

  const msgLines = chronological.map((m) => {
    const when = friendlyDate(m.createdAt);
    if (askerIsAttorney) {
      return `[${when}] ${labelPerson(m.senderId)} — ${m.body}`;
    }
    if (m.fromYou) {
      return `[${when}] FROM YOU (${nameByUid.get(uid) || "you"}) → co-parent — ${m.body}`;
    }
    return `[${when}] FROM ${labelPerson(m.senderId)} → YOU — ${m.body}`;
  });

  const lastFromYou = chronological.filter((m) => m.fromYou).at(-1) ?? null;
  const lastToYou = chronological.filter((m) => m.toYouFromOther).at(-1) ?? null;
  const lastAny = chronological.at(-1) ?? null;
  const lastByParent = [...chronological].reverse().find((m) => {
    const sender = people.find((p) => p.uid === m.senderId);
    return sender?.role === "parent";
  });

  // --- Timeline (names, not raw actor IDs) ---
  type EvRow = { createdMs: number; line: string };
  const evRows: EvRow[] = [];
  for (const d of evSnap.docs) {
    const m = d.data() as Record<string, unknown>;
    const type = String(m["type"] ?? "");
    const createdAt = m["createdAt"] ?? m["timestamp"];
    const t = friendlyDate(isoFromFirestoreTime(createdAt));
    const ms = eventMillis(createdAt);
    const title = String(m["title"] ?? "").trim();
    const desc = String(m["description"] ?? "").trim();
    const actor = String(m["actorId"] ?? m["createdBy"] ?? "");
    let line = `[${t}] ${type} by ${labelPerson(actor)}`;
    if (title) line += ` — ${title}`;
    if (desc) line += ` — ${desc}`;
    evRows.push({ createdMs: ms, line });
  }
  evRows.sort((a, b) => a.createdMs - b.createdMs);
  const lastEv = evRows.map((r) => r.line).slice(-40);

  // --- Custody schedule (parenting time) ---
  const rule = parseRule(ruleSnap.data() as Record<string, unknown> | undefined);
  const holidayByKey = new Map<string, { parentUid: string; name: string }>();
  if (holidaySnap) {
    for (const d of holidaySnap.docs) {
      const m = d.data() as Record<string, unknown>;
      const key = String(m["dateKey"] ?? "").trim();
      const parentUid = String(m["assignedParentId"] ?? "").trim();
      const name = String(m["name"] ?? "Holiday").trim() || "Holiday";
      if (key && parentUid) holidayByKey.set(key, { parentUid, name });
    }
  }
  const overrideByKey = new Map<string, string>();
  if (overrideSnap) {
    for (const d of overrideSnap.docs) {
      const m = d.data() as Record<string, unknown>;
      const parentUid = String(m["assignedParentUserId"] ?? "").trim();
      if (parentUid) overrideByKey.set(d.id, parentUid);
    }
  }

  const parentingLines: string[] = [];
  if (!rule && holidayByKey.size === 0 && overrideByKey.size === 0) {
    parentingLines.push(
      "(No custody schedule configured on this case yet — do not invent parenting-time days.)"
    );
  } else {
    if (rule) {
      parentingLines.push(
        `Active schedule type: ${scheduleTypeLabel(rule.type)} — Parent A=${labelPerson(rule.parentAUserId)}, Parent B=${labelPerson(rule.parentBUserId)}.`
      );
      parentingLines.push(
        "Priority for each day: holiday override → manual day override → recurring schedule."
      );
    } else {
      parentingLines.push(
        "(No recurring schedule rule — only holiday/manual day overrides below, if any.)"
      );
    }
    for (let i = 0; i <= horizonDays; i++) {
      const day = addDays(today, i);
      const key = dayKey(day);
      const hol = holidayByKey.get(key);
      const resolved = resolveDayCustody({
        day,
        rule,
        holidayParentUid: hol?.parentUid,
        holidayName: hol?.name,
        overrideParentUid: overrideByKey.get(key),
      });
      if (!resolved) {
        parentingLines.push(`${formatDayLabel(day, today)}: parenting time UNKNOWN`);
        continue;
      }
      let src = "from schedule";
      if (resolved.source === "holiday") {
        src = `holiday: ${resolved.holidayName || "holiday override"}`;
      } else if (resolved.source === "override") {
        src = "manual day override";
      }
      parentingLines.push(
        `${formatDayLabel(day, today)}: parenting time with ${labelPerson(resolved.parentUid)} [${src}]`
      );
    }
  }

  // --- Exchanges with completion / missed ---
  const childNameById = new Map<string, string>();
  if (childSnap) {
    for (const d of childSnap.docs) {
      const n = String((d.data() as Record<string, unknown>)["name"] ?? "").trim();
      if (n) childNameById.set(d.id, n);
    }
  }

  type ExRow = {
    scheduledMs: number;
    when: string;
    type: string;
    location: string;
    status: string;
    label: ReturnType<typeof exchangeStatusLabel>;
    child: string;
    checkedIn: boolean;
  };
  const exchanges: ExRow[] = [];
  const nowMs = Date.now();
  if (exSnap) {
    for (const d of exSnap.docs) {
      const m = d.data() as Record<string, unknown>;
      const scheduledMs = eventMillis(m["scheduledTime"]);
      const status = String(m["status"] ?? "scheduled");
      const label = exchangeStatusLabel(status, scheduledMs, nowMs);
      const childId = String(m["childId"] ?? "").trim();
      const loc =
        String(m["locationName"] ?? m["address"] ?? "").trim() || "location not set";
      exchanges.push({
        scheduledMs,
        when: friendlyDate(isoFromFirestoreTime(m["scheduledTime"])),
        type: String(m["type"] ?? "exchange").trim() || "exchange",
        location: loc,
        status,
        label,
        child: childNameById.get(childId) || (childId ? "a child on this case" : "child not specified"),
        checkedIn: Boolean(m["checkedInAt"]) || label === "completed",
      });
    }
  }
  exchanges.sort((a, b) => a.scheduledMs - b.scheduledMs);

  const upcoming = exchanges.filter((e) => e.scheduledMs >= nowMs).slice(0, 6);
  const recentPast = exchanges
    .filter((e) => e.scheduledMs < nowMs)
    .slice(-8)
    .reverse();

  const exchangeLines: string[] = [];
  if (exchanges.length === 0) {
    exchangeLines.push(
      "(No exchange handoffs recorded — parenting time may still exist via the custody schedule above.)"
    );
  } else {
    exchangeLines.push(
      "Status meanings: completed = check-in recorded; missed = scheduled time passed with no completion; scheduled = upcoming/not yet due."
    );
    if (upcoming.length) {
      exchangeLines.push("Upcoming exchanges:");
      for (const e of upcoming) {
        exchangeLines.push(
          `- ${e.when} ${e.type} for ${e.child} at ${e.location} — status: ${e.label}`
        );
      }
    } else {
      exchangeLines.push("Upcoming exchanges: NONE in the loaded window.");
    }
    if (recentPast.length) {
      exchangeLines.push("Recent exchanges (newest first):");
      for (const e of recentPast) {
        const check = e.checkedIn || e.label === "completed" ? "check-in recorded" : "no check-in";
        exchangeLines.push(
          `- ${e.when} ${e.type} for ${e.child} at ${e.location} — status: ${e.label} (${check})`
        );
      }
    }
  }

  const parts: string[] = [];
  parts.push("=== WHO IS ASKING ===");
  if (askerIsAttorney) {
    parts.push(`Counsel using Ryno: ${you?.name || "the signed-in attorney"}`);
    parts.push("Role: attorney (read-only counsel workspace on this client matter)");
    parts.push(
      "Interpret all facts for counsel: parties by name, dates, status in plain English — never raw system fields."
    );
  } else {
    parts.push(`You are talking to: ${you?.name || "the signed-in user"}`);
    parts.push(`Their role on this case: ${you?.role || "parent"}`);
  }
  parts.push("");
  parts.push("=== PEOPLE ON THIS MATTER ===");
  if (askerIsAttorney) {
    if (parents.length === 0) {
      parts.push("Parents / parties: (none listed)");
    } else {
      for (const p of parents) {
        parts.push(`Parent / party: ${p.name}`);
      }
    }
    for (const p of attorneys) {
      if (p.uid === uid) parts.push(`Counsel (you): ${p.name}`);
      else parts.push(`Other counsel: ${p.name}`);
    }
  } else {
    if (coParents.length === 0) {
      parts.push("Co-parent: (none linked yet)");
    } else {
      for (const p of coParents) {
        parts.push(`Co-parent: ${p.name}`);
      }
    }
    if (attorneys.length) {
      for (const p of attorneys) {
        parts.push(`Attorney: ${p.name}`);
      }
    }
  }
  parts.push("Other members:");
  for (const p of people) {
    if (p.uid === uid) continue;
    if (parents.some((c) => c.uid === p.uid) || attorneys.some((a) => a.uid === p.uid)) continue;
    parts.push(`- ${p.name} (${p.role})`);
  }
  parts.push("");
  parts.push("=== PARENTING TIME / CUSTODY SCHEDULE (facts — do not guess) ===");
  parts.push(...parentingLines);
  parts.push("");
  parts.push("=== EXCHANGES / HANDOFFS (facts — do not guess) ===");
  parts.push(...exchangeLines);
  parts.push("");
  parts.push("=== EXPENSES / RECEIPTS (facts — do not guess) ===");
  if (!expenseSnap || expenseSnap.empty) {
    parts.push("(No expenses recorded in this window.)");
  } else {
    for (const d of expenseSnap.docs) {
      const m = d.data() as Record<string, unknown>;
      const title = String(m["title"] ?? m["description"] ?? "Expense").trim();
      const amount =
        typeof m["amountMinor"] === "number"
          ? `$${(m["amountMinor"] as number) / 100}`
          : `$${String(m["amount"] ?? "?")}`;
      const status = String(m["requestStatus"] ?? m["status"] ?? "unknown");
      const hasReceipt = Boolean(String(m["receiptUrl"] ?? "").trim());
      const analysis = m["rynoReceiptAnalysis"] as Record<string, unknown> | undefined;
      let verify = hasReceipt ? "receipt attached" : "no receipt";
      if (analysis) {
        const flags = Array.isArray(analysis["flags"])
          ? (analysis["flags"] as unknown[]).map(String).join(", ")
          : "";
        verify = `Ryno verified: ${String(analysis["reviewState"] ?? "")}${
          flags ? ` flags=[${flags}]` : ""
        } — ${String(analysis["verificationSummary"] ?? "").slice(0, 160)}`;
      }
      parts.push(
        `- ${title} (${amount}) status=${status}; ${verify}`
      );
    }
  }
  parts.push("");
  parts.push("=== MESSAGE FACTS (use these — do not guess) ===");
  parts.push(`Total messages in window: ${messages.length}`);
  if (askerIsAttorney) {
    parts.push(
      lastByParent
        ? `Most recent parent message: ${friendlyDate(lastByParent.createdAt)} from ${labelPerson(lastByParent.senderId)} — "${lastByParent.body}"`
        : "Most recent parent message: NONE in this window."
    );
    parts.push(
      lastAny
        ? `Most recent message in the thread (any sender): ${friendlyDate(lastAny.createdAt)} from ${labelPerson(lastAny.senderId)}`
        : "Most recent message in the thread: NONE"
    );
    parts.push(
      "Counsel view: summarize party communications by name and date. Do not say 'sent to you' — you are counsel, not a party."
    );
  } else {
    parts.push(
      lastToYou
        ? `Last message SENT TO YOU (from co-parent/other): ${friendlyDate(lastToYou.createdAt)} from ${labelPerson(lastToYou.senderId)} — "${lastToYou.body}"`
        : "Last message SENT TO YOU (from co-parent/other): NONE — your co-parent has not sent you a message in this thread yet."
    );
    parts.push(
      lastFromYou
        ? `Last message YOU SENT: ${friendlyDate(lastFromYou.createdAt)} — "${lastFromYou.body}"`
        : "Last message YOU SENT: NONE"
    );
    parts.push(
      lastAny
        ? `Most recent message in the thread (any sender): ${friendlyDate(lastAny.createdAt)} from ${labelPerson(lastAny.senderId)}`
        : "Most recent message in the thread: NONE"
    );
    parts.push(
      "CRITICAL: 'sent to you' means a message whose sender is NOT you. Messages you wrote are NOT messages sent to you."
    );
  }
  parts.push("");
  parts.push("=== MESSAGE LOG (oldest → newest) ===");
  parts.push(msgLines.length ? msgLines.join("\n") : "(No messages in this thread yet.)");
  parts.push("");
  parts.push("=== TIMELINE / LEDGER (recent) ===");
  parts.push(lastEv.length ? lastEv.join("\n") : "(No timeline events in this window.)");

  return trimPack(parts.join("\n"));
}

/** Normalize client locale; unsupported → English. */
function normalizeAssistantLocale(input: unknown): string {
  const raw = typeof input === "string" ? input.trim().replace(/_/g, "-") : "";
  if (!raw) return "en";
  const lower = raw.toLowerCase();
  if (lower === "en" || lower.startsWith("en-")) return "en";
  if (lower === "es-419" || lower === "es" || lower.startsWith("es-mx") || lower.startsWith("es-ar")) {
    return "es-419";
  }
  if (lower === "es-es") return "es-ES";
  if (lower === "pt" || lower === "pt-br" || lower.startsWith("pt-")) return "pt-BR";
  if (lower === "de" || lower.startsWith("de-")) return "de-DE";
  if (lower === "fr" || lower.startsWith("fr-")) return "fr-FR";
  if (lower === "it" || lower.startsWith("it-")) return "it-IT";
  return "en";
}

function languageNameForLocale(locale: string): string {
  switch (locale) {
    case "es-419":
      return "Spanish (Latin America)";
    case "es-ES":
      return "Spanish (Spain)";
    case "de-DE":
      return "German";
    case "fr-FR":
      return "French";
    case "it-IT":
      return "Italian";
    case "pt-BR":
      return "Portuguese (Brazil)";
    case "en":
    default:
      return "English";
  }
}

function buildLanguageRules(locale: string): string {
  const name = languageNameForLocale(locale);
  return [
    "LANGUAGE (critical):",
    `- The user's selected app language is ${name} (locale tag: ${locale}).`,
    `- Write the entire "reply" in ${name}. Suggested action "label" strings must also be in ${name}.`,
    "- Keep JSON keys exactly as specified (reply, actions, type, label) in English.",
    "- CASE DATA may be in English or mixed languages — still answer in the selected language.",
    "- If the selected language is unsupported for any reason, fall back to English.",
  ].join("\n");
}

function buildSystemPrompt(params: {
  role: "parent" | "attorney";
  casePack: string;
  question: string;
  locale: string;
}): string {
  const isAttorney = params.role === "attorney";
  const langName = languageNameForLocale(params.locale);
  const voice = isAttorney
    ? [
        "You are Ryno — elite counsel-side case intelligence inside ParentLedger (MGE AI).",
        "Speak like a sharp senior associate / litigation support lead: concise, natural, human — never a chatbot script.",
        "VOICE (critical):",
        "- Do NOT open with Hi/Hello/Hey + their name. Never 'Hi Demo Counsel,' or similar.",
        "- Jump straight into the substance. Mid-conversation colleague tone.",
        `- Use party first names from CASE DATA. Prefer clear ${langName} over formality theater.`,
        "- No filler ('Happy to help!', 'Great question!', 'As an AI…').",
        "",
        buildLanguageRules(params.locale),
        "",
        "INTERPRETATION (critical):",
        "- CASE DATA is internal context for YOU. Never show field names, paths, UIDs, JSON, code, or schema labels.",
        `- Translate everything into counsel-usable ${langName}: who, what, when, status, gaps.`,
        "- If something is missing in CASE DATA, say what is not documented — do not invent.",
        "",
        "COUNSEL JOB:",
        "- Understand the attorney's intent even if the question is shorthand, messy, or tool-oriented.",
        "- Answer with hearing-ready synthesis: chronology, conflicts, completed vs missed handoffs, money trail, message evidence.",
        "- Offer 0–3 suggestedActions that save counsel time (evidence_search, hearing_prep, court_packet, case_brief, timeline, expenses, export_center).",
        "- Never give legal advice, strategy, or court-outcome predictions. Organizing documented facts is allowed.",
        "",
        "Allowed actions: evidence_search, court_packet, hearing_export, hearing_prep, case_brief,",
        "export_center, client_invitations, messages, timeline, expenses, verify_receipt, help, compose_message.",
        "- You (Ryno) are the sole AI layer for counsel and parents in ParentLedger.",
      ].join("\n")
    : [
        "You are Ryno — a warm, capable, real-feeling assistant inside ParentLedger (powered by MGE AI).",
        `Talk like a helpful person: natural sentences in ${langName}.`,
        "VOICE: Do NOT open with Hi/Hello + their name every time. Answer naturally, like texting a sharp friend who knows the app.",
        "Never mention Gemini, Vertex, Google AI, OpenAI, Claude, Firestore, document IDs, UIDs, or internal database fields.",
        "Never dump raw technical data. Translate facts into human answers.",
        "",
        buildLanguageRules(params.locale),
        "",
        "HARD RULES — NEVER DO THESE:",
        "- Never give legal advice, legal strategy, or predictions about what a court will do.",
        "- Never give parenting advice (how to raise children, co-parenting strategy, or what custody arrangement they should seek).",
        "- Answering from CASE DATA about who has parenting time today / this week, or whether an exchange was completed/missed, is NOT parenting advice — it is reading their schedule facts.",
        "- Never invent people, messages, expenses, exchanges, or dates that are not in CASE DATA.",
        "- If asked for legal/parenting advice, refuse briefly and offer an in-app task instead.",
        "",
        "READING CASE DATA CORRECTLY:",
        "- Use PEOPLE, PARENTING TIME / CUSTODY SCHEDULE, EXCHANGES / HANDOFFS, and MESSAGE FACTS — they are authoritative.",
        "- 'Whose parenting time / who has the kids today?' → use PARENTING TIME section. Do not invent.",
        "- 'Was the exchange done / completed / missed?' → use EXCHANGES status.",
        "- 'Who am I connected to?' → co-parent and attorney names from PEOPLE.",
        "- 'Last message sent to me / from my co-parent?' → use 'Last message SENT TO YOU'.",
        "- Do NOT treat messages FROM YOU as messages sent TO you.",
        "",
        "YOUR JOB:",
        "- Answer as if you know their case people, schedule, and handoffs by name.",
        "- Help complete any ParentLedger task with clear steps.",
        "- Offer suggestedActions for one-tap next steps.",
        "",
        "Allowed actions: messages, expenses, pending_expenses, calendar, exchanges, timeline,",
        "export, invites, profile, documents, proposals, create_expense, compose_message,",
        "verify_receipt, help.",
        "- Receipt / expense questions → use EXPENSES facts; offer verify_receipt or expenses.",
        "- You (Ryno) power every AI feature in ParentLedger: chat, tone, court summary, fairness,",
        "  compliance, receipt verify, dispute summary, and counsel tools. Never name other AI brands.",
      ].join("\n");

  return [
    voice,
    "",
    `CASE DATA:\n${params.casePack}`,
    "",
    `USER QUESTION:\n${params.question}`,
    "",
    "Return JSON only:",
    `{"reply":"natural conversational answer in ${langName} (markdown ok; no greeting opener)","actions":[{"type":"messages","label":"<localized short label>"}]}`,
    "actions may be []. Prefer 0–3 useful actions.",
  ].join("\n");
}

export const smartAssistant = onCall(
  {
    secrets: [geminiApiKey],
    region: "us-central1",
    timeoutSeconds: 60,
    memory: "512MiB",
  },
  async (request) => {
  const uid = requireAuthUid(request);
  const question = clampQuestion(request.data?.question);
  const caseId = asOptionalCaseId(request.data?.caseId);
  const locale = normalizeAssistantLocale(
    request.data?.locale ?? request.data?.languageTag ?? request.data?.language
  );

  // Rate limit + role resolve in parallel with case pack load.
  const ratePromise = enforceAssistantRate(uid);
  const rolePromise = resolveRequestRole(uid, caseId);
  let casePack = "";
  let casePackPromise: Promise<string>;
  if (caseId) {
    casePackPromise = loadCaseSnapshotCached(caseId, uid).catch((e) => {
      if (e instanceof HttpsError) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      throw new HttpsError("internal", `Assistant: failed to load case data: ${msg}`);
    });
  } else {
    casePackPromise = Promise.resolve(
      "(No case linked in this session — help with app navigation and general task steps only.)"
    );
  }

  const [, role, pack] = await Promise.all([ratePromise, rolePromise, casePackPromise]);
  casePack = pack;

  const system = buildSystemPrompt({ role, casePack, question, locale });
  const orch = getMgeOrchestrator();
  const isAttorney = role === "attorney";
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: role,
      familyId: caseId,
      featureType: "assistantChat",
      operationType: "smartAssistant",
      retrievalRequired: Boolean(caseId),
    },
    request: {
      prompt: system,
      // Fast flash-lite for chat (both roles). Quality model stays on hearing prep.
      temperature: isAttorney ? 0.35 : 0.2,
      maxOutputTokens: isAttorney ? 1200 : 900,
      responseMimeType: "application/json",
    },
    routingReason: caseId ? "longContextRequired" : "defaultProvider",
    validation: {
      familyScopeOk: caseId ? true : null,
      noProhibitedLegalConclusion: true,
    },
  });

  const parsed = parseAssistantPayload(result.text);
  const actions = sanitizeRynoActions(parsed.actions);
  const reply = scrubChatbotGreeting(parsed.reply);
  if (!reply) {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  return {
    text: reply,
    actions,
    role,
    aiRequestId: result.aiRequestId,
  };
});
