/**
 * Ryno / MGE AI agent bridge for ParentLedger.
 *
 * Firebase-authenticated callables that let Ryno (via MGE tools) search
 * conversations, build case briefs for Q&A, and prepare court-ready packets
 * for parents and attorneys — without exposing OpenAI to end users.
 *
 * Auth: Firebase ID token (same as other callables).
 * Authorization: assertCaseMember; attorney vs parent shapes the response tone/fields.
 * Observability: tracked via MgeAiOrchestrator (data-only; no provider branding to clients).
 */
import * as admin from "firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { scrubChatbotGreeting } from "./ai/branding_scrub";
import { GEMINI_MODEL_QUALITY_ID } from "./ai/gemini_provider";
import { geminiApiKey } from "./ai/gemini_secret";
import { getMgeOrchestrator } from "./ai/mge_orchestrator";
import { requireAuthUid } from "./callable_auth";
import { assertCaseMember } from "./case_event_ledger";

const PRIMARY_THREAD_ID = "primary";
const MAX_QUERY_CHARS = 500;
const MAX_MESSAGES = 200;
/** Candidate window scanned before query filter (search was limited to newest N only). */
const MESSAGE_SEARCH_SCAN = 800;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;

type ActorRole = "parent" | "attorney" | "unknown";

function clampString(input: unknown, max: number, field: string): string {
  const s = typeof input === "string" ? input.trim() : String(input ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  if (s.length > max) {
    throw new HttpsError("invalid-argument", `${field} is too long (max ${max}).`);
  }
  return s;
}

function asCaseId(input: unknown): string {
  return clampString(input, 128, "caseId");
}

function isoFromFirestoreTime(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const ts = value as { toDate?: () => Date };
  if (typeof ts.toDate !== "function") return "";
  try {
    return ts.toDate().toISOString();
  } catch {
    return "";
  }
}

function eventMillis(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  const v = value as { seconds?: number; toMillis?: () => number };
  if (typeof v.toMillis === "function") {
    try {
      return v.toMillis();
    } catch {
      /* empty */
    }
  }
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return 0;
}

async function enforceRynoRate(uid: string, action: string): Promise<void> {
  const db = admin.firestore();
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(`ryno_${action}_${uid}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() as Record<string, unknown> | undefined;
    const windowStart = Number(data?.["windowStartMs"] ?? 0);
    const attempts = Number(data?.["attempts"] ?? 0);
    const inWindow = now - windowStart < RATE_WINDOW_MS;
    const nextAttempts = inWindow ? attempts + 1 : 1;
    if (inWindow && attempts >= RATE_MAX) {
      throw new HttpsError("resource-exhausted", "Too many Ryno requests. Try again shortly.");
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

async function resolveActorRole(uid: string, caseId: string): Promise<ActorRole> {
  const db = admin.firestore();
  const userSnap = await db.collection("users").doc(uid).get();
  const role = String(userSnap.data()?.["role"] ?? "parent");
  if (role === "attorney" || role === "third_party") return "attorney";

  const linkSnap = await db
    .collection("cases")
    .doc(caseId)
    .collection("members")
    .doc(uid)
    .get();
  const memberRole = String(linkSnap.data()?.["role"] ?? "");
  if (memberRole === "attorney") return "attorney";
  return "parent";
}

/** Resolve member uids → display names for counsel-facing packs (never dump raw ids). */
async function loadCaseNameMap(caseId: string): Promise<Map<string, string>> {
  const db = admin.firestore();
  const caseSnap = await db.collection("cases").doc(caseId).get();
  const cd = (caseSnap.data() ?? {}) as Record<string, unknown>;
  const memberSnap = await db.collection("cases").doc(caseId).collection("members").get();
  let ids = memberSnap.docs.map((d) => d.id);
  if (ids.length === 0) {
    ids = [
      ...((cd["memberIds"] as unknown[]) ?? []),
      ...((cd["participants"] as unknown[]) ?? []),
    ]
      .map((x) => String(x ?? "").trim())
      .filter(Boolean);
  }
  const unique = Array.from(new Set(ids));
  const map = new Map<string, string>();
  await Promise.all(
    unique.map(async (id) => {
      const u = await db.collection("users").doc(id).get();
      const d = (u.data() ?? {}) as Record<string, unknown>;
      const dn = String(d["displayName"] ?? "").trim();
      const full = [d["firstName"], d["lastName"]]
        .map((x) => String(x ?? "").trim())
        .filter(Boolean)
        .join(" ");
      map.set(id, dn || full || "a party on this matter");
    })
  );
  return map;
}

function labelUid(names: Map<string, string>, id: string): string {
  const s = (id || "").trim();
  if (!s) return "unknown person";
  return names.get(s) || "a party on this matter";
}

type MessageHit = {
  id: string;
  text: string;
  senderId: string;
  createdAt: string;
  legalFlag: string | null;
  conversationId: string;
};

async function loadMessages(
  caseId: string,
  opts: { query?: string; dateFromMs?: number; dateToMs?: number; limit: number }
): Promise<MessageHit[]> {
  const db = admin.firestore();
  const q = (opts.query || "").toLowerCase().trim();
  // When filtering by query, scan a larger recent window then cap results.
  // Previously limit was applied BEFORE the text filter, so rare terms missed older hits.
  const scanLimit = q
    ? Math.min(MESSAGE_SEARCH_SCAN, Math.max(opts.limit * 8, 200))
    : Math.min(opts.limit, MAX_MESSAGES);
  const snap = await db
    .collection("cases")
    .doc(caseId)
    .collection("conversations")
    .doc(PRIMARY_THREAD_ID)
    .collection("messages")
    .orderBy("createdAt", "desc")
    .limit(scanLimit)
    .get();

  const terms = q ? q.split(/\s+/).filter((t) => t.length >= 2) : [];
  const hits: Array<MessageHit & { _rank: number }> = [];
  for (const d of snap.docs) {
    const m = d.data() as Record<string, unknown>;
    const text = String(m["text"] ?? "").trim();
    if (!text) continue;
    const createdAt = m["createdAt"];
    const ms = eventMillis(createdAt);
    if (opts.dateFromMs && ms && ms < opts.dateFromMs) continue;
    if (opts.dateToMs && ms && ms > opts.dateToMs) continue;
    const lower = text.toLowerCase();
    let rank = 0;
    if (q) {
      if (lower === q) rank = 100;
      else if (lower.includes(q)) rank = 80;
      else if (terms.length > 0 && terms.every((t) => lower.includes(t))) rank = 60;
      else if (terms.some((t) => lower.includes(t))) rank = 30;
      else continue;
    } else {
      rank = 10;
    }
    hits.push({
      id: d.id,
      text,
      senderId: String(m["senderId"] ?? ""),
      createdAt: isoFromFirestoreTime(createdAt),
      legalFlag: m["legalFlag"] != null ? String(m["legalFlag"]) : null,
      conversationId: PRIMARY_THREAD_ID,
      _rank: rank,
    });
  }
  hits.sort((a, b) => b._rank - a._rank || b.createdAt.localeCompare(a.createdAt));
  return hits.slice(0, Math.min(opts.limit, MAX_MESSAGES)).map(({ _rank, ...rest }) => rest);
}

/** Search co-parent / case conversation messages for Ryno tasking. */
export const rynoSearchCaseMessages = onCall({ region: "us-central1" }, async (request) => {
  const uid = requireAuthUid(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = asCaseId(data["caseId"]);
  await assertCaseMember(caseId, uid);
  await enforceRynoRate(uid, "search");

  const query = data["query"] != null ? clampString(data["query"], MAX_QUERY_CHARS, "query") : "";
  const limit = Math.min(Number(data["limit"] ?? 50) || 50, MAX_MESSAGES);
  const dateFromMs = data["dateFrom"] ? Date.parse(String(data["dateFrom"])) : undefined;
  const dateToMs = data["dateTo"] ? Date.parse(String(data["dateTo"])) : undefined;

  const role = await resolveActorRole(uid, caseId);
  const messages = await loadMessages(caseId, {
    query: query || undefined,
    dateFromMs: Number.isFinite(dateFromMs) ? dateFromMs : undefined,
    dateToMs: Number.isFinite(dateToMs) ? dateToMs : undefined,
    limit,
  });

  const { aiRequestId } = await getMgeOrchestrator().trackDataOnly({
    ctx: {
      requestingUserId: uid,
      requestingRole: role,
      familyId: caseId,
      featureType: "evidenceSearch",
      operationType: "rynoSearchCaseMessages",
      retrievalRequired: true,
      citationsRequired: true,
    },
    routingReason: "dataOnlyNoModel",
    retrievedSourceCount: messages.length,
    citationCount: messages.length,
    ok: true,
  });

  return {
    ok: true,
    caseId,
    role,
    query: query || null,
    count: messages.length,
    messages,
    aiRequestId,
    disclaimer:
      role === "attorney"
        ? "Attorney view: treat as work product support, not legal advice from ParentLedger."
        : "Parent view: for documentation and co-parent history. Not legal advice.",
  };
});

type CounselSearchHit = {
  recordType: "message" | "expense" | "document" | "timeline" | "calendar";
  recordId: string;
  title: string;
  snippet: string;
  occurredAt: string;
  rank: number;
  matchKind: "exact" | "phrase" | "terms" | "partial" | "metadata";
};

function rankText(haystack: string, q: string, terms: string[]): {
  rank: number;
  matchKind: CounselSearchHit["matchKind"];
} | null {
  const lower = haystack.toLowerCase();
  if (!q) return { rank: 1, matchKind: "metadata" };
  if (lower === q) return { rank: 100, matchKind: "exact" };
  if (lower.includes(q)) return { rank: 80, matchKind: "phrase" };
  if (terms.length > 0 && terms.every((t) => lower.includes(t))) {
    return { rank: 60, matchKind: "terms" };
  }
  if (terms.some((t) => lower.includes(t))) {
    return { rank: 30, matchKind: "partial" };
  }
  return null;
}

/**
 * Deterministic multi-source counsel evidence search (no LLM).
 * Scans authorized case messages, expenses, documents, and timeline metadata.
 */
export const counselSearchCaseEvidence = onCall(
  { region: "us-central1" },
  async (request) => {
    const uid = requireAuthUid(request);
    const data = (request.data ?? {}) as Record<string, unknown>;
    const caseId = asCaseId(data["caseId"]);
    await assertCaseMember(caseId, uid);
    await enforceRynoRate(uid, "search");

    const role = await resolveActorRole(uid, caseId);
    if (role !== "attorney") {
      throw new HttpsError(
        "permission-denied",
        "Counsel evidence search is limited to authorized attorneys."
      );
    }

    const queryRaw =
      data["query"] != null ? clampString(data["query"], MAX_QUERY_CHARS, "query") : "";
    if (queryRaw.trim().length < 2) {
      throw new HttpsError(
        "invalid-argument",
        "Query must be at least 2 characters."
      );
    }
    const q = queryRaw.toLowerCase().trim();
    const terms = q.split(/\s+/).filter((t) => t.length >= 2);
    const limit = Math.min(Number(data["limit"] ?? 40) || 40, 80);
    const typesRaw = data["recordTypes"];
    const allowedTypes = new Set(
      Array.isArray(typesRaw) && typesRaw.length
        ? typesRaw.map((t) => String(t))
        : ["message", "expense", "document", "timeline"]
    );

    const db = admin.firestore();
    const caseRef = db.collection("cases").doc(caseId);
    const hits: CounselSearchHit[] = [];
    const seen = new Set<string>();

    const pushHit = (hit: CounselSearchHit) => {
      const key = `${hit.recordType}:${hit.recordId}`;
      if (seen.has(key)) return;
      seen.add(key);
      hits.push(hit);
    };

    const jobs: Array<Promise<void>> = [];

    if (allowedTypes.has("message")) {
      jobs.push(
        (async () => {
          const messages = await loadMessages(caseId, { query: queryRaw, limit });
          for (const m of messages) {
            const ranked = rankText(m.text, q, terms);
            if (!ranked) continue;
            pushHit({
              recordType: "message",
              recordId: m.id,
              title: "Message",
              snippet: m.text.slice(0, 280),
              occurredAt: m.createdAt,
              rank: ranked.rank,
              matchKind: ranked.matchKind,
            });
          }
        })()
      );
    }

    if (allowedTypes.has("expense")) {
      jobs.push(
        (async () => {
          try {
            const snap = await caseRef
              .collection("expenses")
              .orderBy("createdAt", "desc")
              .limit(120)
              .get();
            for (const d of snap.docs) {
              const m = d.data() as Record<string, unknown>;
              const note = String(m["note"] ?? m["description"] ?? "");
              const category = String(m["category"] ?? "");
              const blob = `${note} ${category}`.trim();
              const ranked = rankText(blob, q, terms);
              if (!ranked) continue;
              pushHit({
                recordType: "expense",
                recordId: d.id,
                title: category || "Expense",
                snippet: (note || category).slice(0, 280),
                occurredAt: isoFromFirestoreTime(m["createdAt"]),
                rank: ranked.rank - 2,
                matchKind: ranked.matchKind === "exact" ? "metadata" : ranked.matchKind,
              });
            }
          } catch {
            /* index / path variance */
          }
        })()
      );
    }

    if (allowedTypes.has("document")) {
      jobs.push(
        (async () => {
          try {
            const snap = await caseRef
              .collection("documents")
              .orderBy("createdAt", "desc")
              .limit(80)
              .get();
            for (const d of snap.docs) {
              const m = d.data() as Record<string, unknown>;
              const title = String(m["title"] ?? m["fileName"] ?? m["name"] ?? "");
              const type = String(m["type"] ?? m["category"] ?? "");
              const blob = `${title} ${type}`.trim();
              const ranked = rankText(blob, q, terms);
              if (!ranked) continue;
              pushHit({
                recordType: "document",
                recordId: d.id,
                title: title || "Document",
                snippet: blob.slice(0, 280),
                occurredAt: isoFromFirestoreTime(m["createdAt"]),
                rank: ranked.rank - 1,
                matchKind: ranked.matchKind === "exact" ? "metadata" : ranked.matchKind,
              });
            }
          } catch {
            /* optional */
          }
        })()
      );
    }

    if (allowedTypes.has("timeline")) {
      jobs.push(
        (async () => {
          try {
            const snap = await caseRef
              .collection("timeline")
              .orderBy("timestamp", "desc")
              .limit(100)
              .get();
            for (const d of snap.docs) {
              const m = d.data() as Record<string, unknown>;
              const type = String(m["type"] ?? "");
              const summary = String(m["summary"] ?? m["description"] ?? m["note"] ?? "");
              const blob = `${type} ${summary}`.trim();
              const ranked = rankText(blob, q, terms);
              if (!ranked) continue;
              pushHit({
                recordType: "timeline",
                recordId: d.id,
                title: type || "Timeline event",
                snippet: (summary || type).slice(0, 280),
                occurredAt: isoFromFirestoreTime(m["timestamp"] ?? m["createdAt"]),
                rank: ranked.rank - 3,
                matchKind: ranked.matchKind === "exact" ? "metadata" : ranked.matchKind,
              });
            }
          } catch {
            /* optional */
          }
        })()
      );
    }

    await Promise.all(jobs);

    hits.sort(
      (a, b) =>
        b.rank - a.rank ||
        b.occurredAt.localeCompare(a.occurredAt) ||
        a.recordId.localeCompare(b.recordId)
    );
    const page = hits.slice(0, limit);
    const byType: Record<string, number> = {};
    for (const h of page) {
      byType[h.recordType] = (byType[h.recordType] ?? 0) + 1;
    }

    return {
      ok: true,
      caseId,
      query: queryRaw,
      count: page.length,
      totalMatched: hits.length,
      truncated: hits.length > page.length,
      byType,
      results: page,
      disclaimer:
        "Deterministic counsel search over authorized case records. Not legal advice. Exact originals remain in source collections.",
    };
  }
);

/** Compact case brief for grounded Q&A (messages + recent events + expenses). */
export const rynoGetCaseBrief = onCall({ region: "us-central1" }, async (request) => {
  const uid = requireAuthUid(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = asCaseId(data["caseId"]);
  await assertCaseMember(caseId, uid);
  await enforceRynoRate(uid, "brief");

  const role = await resolveActorRole(uid, caseId);
  const db = admin.firestore();
  const caseSnap = await db.collection("cases").doc(caseId).get();
  if (!caseSnap.exists) throw new HttpsError("not-found", "Case not found.");
  const caseData = caseSnap.data() as Record<string, unknown>;

  const [messages, nameMap] = await Promise.all([
    loadMessages(caseId, { limit: 80 }),
    loadCaseNameMap(caseId),
  ]);

  const evSnap = await db.collection("case_events").where("caseId", "==", caseId).limit(120).get();
  const events = evSnap.docs
    .map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        type: String(m["type"] ?? ""),
        createdAt: isoFromFirestoreTime(m["createdAt"] ?? m["timestamp"]),
        createdMs: eventMillis(m["createdAt"] ?? m["timestamp"]),
        summary: String(m["summary"] ?? m["description"] ?? "").slice(0, 400),
      };
    })
    .sort((a, b) => a.createdMs - b.createdMs)
    .slice(-80);

  let expenses: Array<{
    id: string;
    amount: unknown;
    category: string;
    note: string;
    createdAt: string;
  }> = [];
  try {
    const expenseSnap = await db
      .collection("cases")
      .doc(caseId)
      .collection("expenses")
      .orderBy("createdAt", "desc")
      .limit(40)
      .get();
    expenses = expenseSnap.docs.map((d) => {
      const m = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        amount: m["amount"] ?? m["amountCents"],
        category: String(m["category"] ?? ""),
        note: String(m["note"] ?? m["description"] ?? "").slice(0, 240),
        createdAt: isoFromFirestoreTime(m["createdAt"]),
      };
    });
  } catch {
    expenses = [];
  }

  const matterTitle =
    String(caseData["title"] ?? caseData["name"] ?? "").trim() || "Client matter";
  const briefLines: string[] = [
    `Matter: ${matterTitle}`,
    `Status: ${String(caseData["status"] ?? "active")}`,
    `Viewer: ${role}`,
    "",
    "## Messages (chronological)",
    ...messages.map(
      (m) =>
        `[${m.createdAt}] ${labelUid(nameMap, m.senderId)}${m.legalFlag ? ` (${m.legalFlag})` : ""} — ${m.text.replace(/\s+/g, " ")}`
    ),
    "",
    "## Events",
    ...events.map((e) => `[${e.createdAt}] ${e.type} — ${e.summary}`),
    "",
    "## Expenses",
    ...expenses.map(
      (e) => `[${e.createdAt}] ${e.category} amount=${String(e.amount)} — ${e.note}`
    ),
  ];

  const briefText = briefLines.join("\n").slice(0, 90_000);
  const { aiRequestId } = await getMgeOrchestrator().trackDataOnly({
    ctx: {
      requestingUserId: uid,
      requestingRole: role,
      familyId: caseId,
      featureType: "attorneyCaseSummary",
      operationType: "rynoGetCaseBrief",
      retrievalRequired: true,
    },
    routingReason: "dataOnlyNoModel",
    retrievedSourceCount: messages.length + events.length + expenses.length,
    responseCharacterCount: briefText.length,
    ok: true,
  });

  return {
    ok: true,
    caseId,
    role,
    title: String(caseData["title"] ?? caseData["name"] ?? ""),
    messageCount: messages.length,
    eventCount: events.length,
    expenseCount: expenses.length,
    briefText,
    messages,
    events,
    expenses,
    aiRequestId,
    answerGuidance:
      role === "attorney"
        ? "Answer as counsel support: cite dates/senders, note gaps, never invent facts not in the brief."
        : "Answer as a co-parent assistant: stick to documented history; never invent messages or legal conclusions.",
  };
});

/**
 * Build a court-ready packet (structured JSON + markdown).
 * High-risk: logged to case_events. Client/Flutter or email can render PDF from this packet;
 * Ryno can also summarize it for the attorney/parent.
 */
export const rynoPrepareCourtPacket = onCall({ region: "us-central1" }, async (request) => {
  const uid = requireAuthUid(request);
  const data = (request.data ?? {}) as Record<string, unknown>;
  const caseId = asCaseId(data["caseId"]);
  await assertCaseMember(caseId, uid);
  await enforceRynoRate(uid, "court_packet");

  const role = await resolveActorRole(uid, caseId);
  const dateFromMs = data["dateFrom"] ? Date.parse(String(data["dateFrom"])) : undefined;
  const dateToMs = data["dateTo"] ? Date.parse(String(data["dateTo"])) : undefined;
  const title =
    data["title"] != null
      ? clampString(data["title"], 200, "title")
      : "ParentLedger Court Packet";

  const messages = await loadMessages(caseId, {
    dateFromMs: Number.isFinite(dateFromMs) ? dateFromMs : undefined,
    dateToMs: Number.isFinite(dateToMs) ? dateToMs : undefined,
    limit: MAX_MESSAGES,
  });

  const db = admin.firestore();
  const caseSnap = await db.collection("cases").doc(caseId).get();
  const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;

  const packet = {
    generatedAt: new Date().toISOString(),
    generatedBy: uid,
    viewerRole: role,
    caseId,
    caseTitle: String(caseData["title"] ?? caseData["name"] ?? ""),
    dateFrom: data["dateFrom"] ? String(data["dateFrom"]) : null,
    dateTo: data["dateTo"] ? String(data["dateTo"]) : null,
    title,
    messageCount: messages.length,
    messages,
    notices: [
      "This packet was generated from ParentLedger case records.",
      "It is a documentation aid, not a substitute for attorney judgment or court filing rules.",
      role === "attorney"
        ? "Intended for counsel review / exhibit preparation."
        : "Share with your attorney before filing.",
    ],
  };

  const md: string[] = [
    `# ${title}`,
    "",
    `Case: ${packet.caseTitle || caseId}`,
    `Case ID: ${caseId}`,
    `Generated: ${packet.generatedAt}`,
    `Prepared for: ${role}`,
    `Range: ${packet.dateFrom ?? "start"} → ${packet.dateTo ?? "present"}`,
    "",
    "## Notices",
    ...packet.notices.map((n) => `- ${n}`),
    "",
    "## Message chronology",
  ];
  for (const m of messages) {
    md.push(`### ${m.createdAt || "unknown time"}`);
    md.push(`- Sender: \`${m.senderId}\``);
    if (m.legalFlag) md.push(`- Legal flag: ${m.legalFlag}`);
    md.push("");
    md.push(m.text);
    md.push("");
  }

  const markdownReport = md.join("\n");
  const packetId = db.collection("cases").doc(caseId).collection("courtPackets").doc().id;
  const packetRef = db.collection("cases").doc(caseId).collection("courtPackets").doc(packetId);

  await packetRef.set({
    ...packet,
    markdownReport,
    createdAt: FieldValue.serverTimestamp(),
    createdBy: uid,
  });

  await db.collection("case_events").add({
    caseId,
    type: "ryno_court_packet_prepared",
    actorId: uid,
    title: "Ryno court packet prepared",
    description: `Ryno prepared court packet (${messages.length} messages)`,
    data: { packetId, role, messageCount: messages.length },
    createdAt: FieldValue.serverTimestamp(),
  });

  // Upload markdown to Storage for download / email attach workflows.
  let downloadPath: string | null = null;
  try {
    const bucket = admin.storage().bucket();
    downloadPath = `cases/${caseId}/courtPackets/${packetId}.md`;
    const file = bucket.file(downloadPath);
    await file.save(markdownReport, {
      contentType: "text/markdown; charset=utf-8",
      metadata: { metadata: { caseId, packetId, generatedBy: uid } },
    });
  } catch {
    downloadPath = null;
  }

  const { aiRequestId } = await getMgeOrchestrator().trackDataOnly({
    ctx: {
      requestingUserId: uid,
      requestingRole: role,
      familyId: caseId,
      featureType: "courtExportSupport",
      operationType: "rynoPrepareCourtPacket",
      retrievalRequired: true,
    },
    routingReason: "dataOnlyNoModel",
    retrievedSourceCount: messages.length,
    responseCharacterCount: markdownReport.length,
    ok: true,
  });

  return {
    ok: true,
    caseId,
    role,
    packetId,
    messageCount: messages.length,
    storagePath: downloadPath,
    packet,
    markdownReport,
    aiRequestId,
    nextSteps:
      role === "attorney"
        ? [
            "Review chronology for relevance and privilege.",
            "Export PDF from ParentLedger attorney tools using this packetId, or attach the markdown report.",
            "Ask Ryno follow-ups grounded in this packet before filing.",
          ]
        : [
            "Share this packet with your attorney before any court filing.",
            "Ask Ryno to highlight disputes, missed exchanges, or expense patterns.",
            "Use ParentLedger PDF export for a formatted court summary.",
          ],
  };
});

/**
 * Attorney hearing-prep synthesis — turns case records into a structured prep memo.
 * Saves hours of manual chronology review. Never provides legal advice.
 */
export const rynoPrepareHearingPrep = onCall(
  { region: "us-central1", secrets: [geminiApiKey] },
  async (request) => {
    const uid = requireAuthUid(request);
    const data = (request.data ?? {}) as Record<string, unknown>;
    const caseId = asCaseId(data["caseId"]);
    await assertCaseMember(caseId, uid);
    await enforceRynoRate(uid, "hearing_prep");

    const role = await resolveActorRole(uid, caseId);
    if (role !== "attorney") {
      throw new HttpsError(
        "permission-denied",
        "Hearing prep is available for counsel accounts on linked matters."
      );
    }

    const hearingFocus =
      data["hearingFocus"] != null
        ? clampString(data["hearingFocus"], 500, "hearingFocus")
        : "Upcoming hearing / court appearance";

    const localeRaw =
      typeof data["locale"] === "string"
        ? data["locale"].trim().replace(/_/g, "-")
        : typeof data["languageTag"] === "string"
          ? data["languageTag"].trim().replace(/_/g, "-")
          : "en";
    const localeLower = localeRaw.toLowerCase();
    let locale = "en";
    let languageName = "English";
    if (localeLower === "es-419" || localeLower === "es" || localeLower.startsWith("es-mx")) {
      locale = "es-419";
      languageName = "Spanish (Latin America)";
    } else if (localeLower === "es-es") {
      locale = "es-ES";
      languageName = "Spanish (Spain)";
    } else if (localeLower.startsWith("de")) {
      locale = "de-DE";
      languageName = "German";
    } else if (localeLower.startsWith("fr")) {
      locale = "fr-FR";
      languageName = "French";
    } else if (localeLower.startsWith("it")) {
      locale = "it-IT";
      languageName = "Italian";
    } else if (localeLower === "pt" || localeLower.startsWith("pt-")) {
      locale = "pt-BR";
      languageName = "Portuguese (Brazil)";
    }

    const db = admin.firestore();
    const [messages, nameMap, caseSnap] = await Promise.all([
      loadMessages(caseId, { limit: 120 }),
      loadCaseNameMap(caseId),
      db.collection("cases").doc(caseId).get(),
    ]);
    const caseData = (caseSnap.data() ?? {}) as Record<string, unknown>;

    const evSnap = await db.collection("case_events").where("caseId", "==", caseId).limit(150).get();
    const events = evSnap.docs
      .map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          type: String(m["type"] ?? ""),
          createdAt: isoFromFirestoreTime(m["createdAt"] ?? m["timestamp"]),
          createdMs: eventMillis(m["createdAt"] ?? m["timestamp"]),
          summary: String(m["summary"] ?? m["description"] ?? m["title"] ?? "").slice(0, 400),
        };
      })
      .sort((a, b) => a.createdMs - b.createdMs)
      .slice(-100);

    let expenses: Array<{ createdAt: string; category: string; amount: string; note: string }> =
      [];
    try {
      const expenseSnap = await db
        .collection("cases")
        .doc(caseId)
        .collection("expenses")
        .orderBy("createdAt", "desc")
        .limit(40)
        .get();
      expenses = expenseSnap.docs.map((d) => {
        const m = d.data() as Record<string, unknown>;
        return {
          createdAt: isoFromFirestoreTime(m["createdAt"]),
          category: String(m["category"] ?? ""),
          amount: String(m["amount"] ?? m["amountCents"] ?? ""),
          note: String(m["note"] ?? m["description"] ?? "").slice(0, 200),
        };
      });
    } catch {
      expenses = [];
    }

    const matterTitle =
      String(caseData["title"] ?? caseData["name"] ?? "").trim() || "Client matter";
    const recordPack = [
      `Matter: ${matterTitle}`,
      `Hearing focus: ${hearingFocus}`,
      "",
      "## Messages",
      ...messages.map(
        (m) =>
          `[${m.createdAt}] ${labelUid(nameMap, m.senderId)}${m.legalFlag ? ` (${m.legalFlag})` : ""} — ${m.text.replace(/\s+/g, " ")}`
      ),
      "",
      "## Events",
      ...events.map((e) => `[${e.createdAt}] ${e.type} — ${e.summary}`),
      "",
      "## Expenses",
      ...expenses.map(
        (e) => `[${e.createdAt}] ${e.category} amount=${e.amount} — ${e.note}`
      ),
    ]
      .join("\n")
      .slice(0, 90_000);

    const prompt = [
      "You are Ryno — elite counsel hearing prep inside ParentLedger.",
      "Write like a sharp litigation associate: natural, dense, usable in court prep.",
      "Never mention Gemini, Vertex, Google AI, Firebase, Firestore, UIDs, paths, or schema fields.",
      `LANGUAGE: Write the entire memo in ${languageName} (locale ${locale}). Section headings may stay in English for template consistency, but all body text must be in ${languageName}. Default is English if unset.`,
      `Translate records into human counsel ${languageName} (party names + dates + status).`,
      "HARD RULES:",
      "- Do NOT give legal advice, legal strategy, or predict court outcomes.",
      "- Do NOT invent facts, dates, or quotes not present in the records.",
      "- Do cite dates and party names when available.",
      "- Focus on saving attorney time: organize what is already documented.",
      "- Do NOT open with Hi/Hello + a name.",
      "",
      "Produce Markdown with exactly these sections:",
      "## Hearing snapshot",
      "## Chronology highlights (cite dates)",
      "## Issues reflected in the records",
      "## Suggested exhibit checklist",
      "## Gaps / items to verify",
      "## Ready-to-run ParentLedger next steps",
      "",
      "Under next steps, recommend Evidence Search, Court package, Hearing export, or Ask Ryno follow-ups.",
      "",
      `HEARING FOCUS: ${hearingFocus}`,
      "",
      "CASE RECORDS:",
      recordPack,
    ].join("\n");

    const orch = getMgeOrchestrator();
    const result = await orch.generate({
      ctx: {
        requestingUserId: uid,
        requestingRole: "attorney",
        familyId: caseId,
        featureType: "hearingPrep",
        operationType: "rynoPrepareHearingPrep",
        retrievalRequired: true,
        citationsRequired: true,
      },
      request: {
        prompt,
        model: GEMINI_MODEL_QUALITY_ID,
        temperature: 0.15,
        maxOutputTokens: 3200,
      },
      routingReason: "longContextRequired",
      citationCount: messages.length + events.length,
      validation: {
        familyScopeOk: true,
        noProhibitedLegalConclusion: true,
      },
    });

    const prepMarkdown = scrubChatbotGreeting(result.text);
    if (!prepMarkdown) {
      throw new HttpsError("internal", "Ryno could not build hearing prep from these records.");
    }

    const prepId = db.collection("cases").doc(caseId).collection("hearingPrep").doc().id;
    await db
      .collection("cases")
      .doc(caseId)
      .collection("hearingPrep")
      .doc(prepId)
      .set({
        prepId,
        caseId,
        hearingFocus,
        markdown: prepMarkdown,
        messageCount: messages.length,
        eventCount: events.length,
        expenseCount: expenses.length,
        aiRequestId: result.aiRequestId,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });

    await db.collection("case_events").add({
      caseId,
      type: "ryno_hearing_prep_prepared",
      actorId: uid,
      title: "Ryno hearing prep prepared",
      description: `Ryno prepared hearing prep (${messages.length} messages, ${events.length} events)`,
      data: { prepId, hearingFocus },
      createdAt: FieldValue.serverTimestamp(),
    });

    return {
      ok: true,
      caseId,
      prepId,
      hearingFocus,
      markdown: prepMarkdown,
      messageCount: messages.length,
      eventCount: events.length,
      expenseCount: expenses.length,
      aiRequestId: result.aiRequestId,
      disclaimer:
        "Documentation aid for counsel review only. Not legal advice. Verify all citations against source records before use.",
    };
  }
);
