/**
 * Ryno / MGE AI callables — model access only via MgeAiOrchestrator.
 * Underlying provider is Gemini (temporary); never expose provider names to clients.
 */
import { HttpsError, onCall } from "firebase-functions/v2/https";

import { geminiApiKey } from "./ai/gemini_secret";
import { getMgeOrchestrator, SchemaType } from "./ai/mge_orchestrator";
import { RYNO_USER_ERROR } from "./ai/types";
import { requireAuthUid } from "./callable_auth";

const geminiCallableOpts = { secrets: [geminiApiKey] };

const MAX_INPUT_CHARS = 100_000;

function clampText(input: unknown, label: string): string {
  const s = typeof input === "string" ? input : String(input ?? "");
  const t = s.trim();
  if (!t) {
    throw new HttpsError("invalid-argument", `${label} is required.`);
  }
  if (t.length > MAX_INPUT_CHARS) {
    throw new HttpsError(
      "invalid-argument",
      `${label} is too long (max ${MAX_INPUT_CHARS} characters).`
    );
  }
  return t;
}

/** Accepts a single string or an array of lines (Flutter sends `List<String>`). */
function normalizeMessagesField(input: unknown, label: string): string {
  if (Array.isArray(input)) {
    const lines = input
      .map((x) => (typeof x === "string" ? x : String(x ?? "")).trim())
      .filter((s) => s.length > 0);
    const joined = lines.join("\n");
    if (!joined) {
      throw new HttpsError(
        "invalid-argument",
        `${label} must contain at least one non-empty message line.`
      );
    }
    if (joined.length > MAX_INPUT_CHARS) {
      throw new HttpsError(
        "invalid-argument",
        `${label} is too long (max ${MAX_INPUT_CHARS} characters).`
      );
    }
    return joined;
  }
  return clampText(input, label);
}

function parseJsonObject<T>(text: string, context: string): T {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        // fall through
      }
    }
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }
}

function platformFromRequest(request: { data?: unknown }): string | null {
  const d = (request.data ?? {}) as Record<string, unknown>;
  const p = d["platform"] ?? d["clientPlatform"];
  return typeof p === "string" ? p.slice(0, 40) : null;
}

function appVersionFromRequest(request: { data?: unknown }): string | null {
  const d = (request.data ?? {}) as Record<string, unknown>;
  const v = d["appVersion"];
  return typeof v === "string" ? v.slice(0, 40) : null;
}

export const generateCourtSummary = onCall(geminiCallableOpts, async (request) => {
  const uid = requireAuthUid(request);
  const messages = normalizeMessagesField(request.data?.messages, "messages");

  const prompt =
    "You are Ryno inside ParentLedger. Summarize this co-parenting conversation for court. Be factual, neutral, chronological. No opinions.\n" +
    "Never mention other AI brands. Output at most 5 bullet points (each starting with '- '). No paragraphs beyond those bullets.\n\n" +
    "CONVERSATION:\n" +
    messages;

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "courtSummary",
      operationType: "generateCourtSummary",
      platform: platformFromRequest(request),
      appVersion: appVersionFromRequest(request),
    },
    request: {
      prompt,
      temperature: 0.2,
      maxOutputTokens: 768,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          summary: { type: SchemaType.STRING },
        },
        required: ["summary"],
      },
    },
    routingReason: "featureOptimized",
  });

  const parsed = parseJsonObject<{ summary?: string }>(result.text, "Court summary");
  const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
  if (!summary) {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }
  return { summary, aiRequestId: result.aiRequestId };
});

export const analyzeFairness = onCall(geminiCallableOpts, async (request) => {
  const uid = requireAuthUid(request);
  const proposal = clampText(request.data?.proposal, "proposal");

  const prompt =
    "You are Ryno inside ParentLedger. Analyze this custody or scheduling proposal for fairness.\n" +
    "Never mention other AI brands. Return JSON with:\n" +
    "- score: number from 0 (very unfair) to 100 (very fair)\n" +
    "- result: exactly one of: fair | unfair | balanced\n" +
    "- reasoning: exactly one concise sentence (no second sentence)\n\n" +
    "PROPOSAL:\n" +
    proposal;

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "fairnessAnalysis",
      operationType: "analyzeFairness",
      platform: platformFromRequest(request),
      appVersion: appVersionFromRequest(request),
    },
    request: {
      prompt,
      temperature: 0.15,
      maxOutputTokens: 512,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          score: { type: SchemaType.NUMBER },
          result: { type: SchemaType.STRING, enum: ["fair", "unfair", "balanced"] },
          reasoning: { type: SchemaType.STRING },
        },
        required: ["score", "result", "reasoning"],
      },
    },
    routingReason: "featureOptimized",
  });

  const parsed = parseJsonObject<{
    score?: unknown;
    result?: string;
    reasoning?: string;
  }>(result.text, "Fairness analysis");

  const scoreNum = typeof parsed.score === "number" ? parsed.score : Number(parsed.score);
  if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 100) {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  const resultRaw = (parsed.result ?? "").toString().trim().toLowerCase();
  if (resultRaw !== "fair" && resultRaw !== "unfair" && resultRaw !== "balanced") {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  const reasoning = typeof parsed.reasoning === "string" ? parsed.reasoning.trim() : "";
  if (!reasoning) {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  return {
    score: scoreNum,
    result: resultRaw,
    reasoning,
    aiRequestId: result.aiRequestId,
  };
});

/** Single-message tone / flag for legal logging (no client-side keyword rules). */
export const classifyCoParentMessage = onCall(geminiCallableOpts, async (request) => {
  const uid = requireAuthUid(request);
  const text = clampText(request.data?.text, "text");

  const prompt =
    "You are Ryno inside ParentLedger. Review a single co-parent message for a court-grade communication log.\n" +
    "Never mention other AI brands. Return JSON only:\n" +
    "- legalFlag: none | hostile | non-compliant\n" +
    "  (hostile = personal attacks, insults, threats; non-compliant = refusal to follow schedule/court/order language without personal attack; none = neither.)\n" +
    "- warnBeforeSend: true if the sender should pause before sending due to escalation risk.\n" +
    "- neutralRewrite: one short calm, factual alternative the sender could use instead; use empty string if warnBeforeSend is false.\n\n" +
    "MESSAGE:\n" +
    text;

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "messageClassification",
      operationType: "classifyCoParentMessage",
      platform: platformFromRequest(request),
      appVersion: appVersionFromRequest(request),
    },
    request: {
      prompt,
      // Fast model — pre-send coaching must stay snappy.
      model: "gemini-3.1-flash-lite",
      temperature: 0.1,
      maxOutputTokens: 256,
      responseMimeType: "application/json",
    },
    routingReason: "featureOptimized",
  });

  const parsed = parseJsonObject<{
    legalFlag?: string;
    warnBeforeSend?: unknown;
    neutralRewrite?: string;
  }>(result.text, "Message classification");

  const flagRaw = (parsed.legalFlag ?? "none").toString().trim().toLowerCase();
  if (flagRaw !== "none" && flagRaw !== "hostile" && flagRaw !== "non-compliant") {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  const warn =
    parsed.warnBeforeSend === true ||
    parsed.warnBeforeSend === "true" ||
    parsed.warnBeforeSend === 1;

  const neutral =
    typeof parsed.neutralRewrite === "string" ? parsed.neutralRewrite.trim() : "";

  const legalFlagOut = flagRaw === "none" ? null : flagRaw;

  return {
    legalFlag: legalFlagOut,
    warnBeforeSend: warn,
    neutralRewrite: neutral.length > 0 ? neutral : null,
    aiRequestId: result.aiRequestId,
  };
});

type ViolationRow = { type: string; description: string };

export const detectViolations = onCall(geminiCallableOpts, async (request) => {
  const uid = requireAuthUid(request);
  const messages = normalizeMessagesField(request.data?.messages, "messages");

  const prompt =
    "Analyze the conversation and identify:\n" +
    "- missed obligations\n" +
    "- lateness\n" +
    "- aggression\n" +
    "- non-compliance\n\n" +
    "Return JSON object with key violations: array of { type, description }.\n" +
    "Use concise type labels. If none found, return an empty violations array.\n\n" +
    "CONVERSATION:\n" +
    messages;

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "violationDetection",
      operationType: "detectViolations",
      platform: platformFromRequest(request),
      appVersion: appVersionFromRequest(request),
    },
    request: {
      prompt,
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          violations: {
            type: SchemaType.ARRAY,
            items: {
              type: SchemaType.OBJECT,
              properties: {
                type: { type: SchemaType.STRING },
                description: { type: SchemaType.STRING },
              },
              required: ["type", "description"],
            },
          },
        },
        required: ["violations"],
      },
    },
    routingReason: "featureOptimized",
  });

  const parsed = parseJsonObject<{ violations?: unknown }>(result.text, "Violation detection");
  const rawList = parsed.violations;
  if (!Array.isArray(rawList)) {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }

  const violations: ViolationRow[] = [];
  for (const row of rawList) {
    if (!row || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const type = typeof o.type === "string" ? o.type.trim() : "";
    const description = typeof o.description === "string" ? o.description.trim() : "";
    if (type && description) {
      violations.push({ type, description });
    }
  }

  return { violations, aiRequestId: result.aiRequestId };
});

export const detectCompliance = onCall(geminiCallableOpts, async (request) => {
  const uid = requireAuthUid(request);
  const messages = normalizeMessagesField(request.data?.messages, "messages");

  const prompt =
    "You are Ryno inside ParentLedger. Review this co-parenting message thread for compliance and communication risk.\n" +
    "Never mention other AI brands. Return JSON:\n" +
    "- riskLevel: low | medium | high (overall risk)\n" +
    "- issues: at most 3 short human-readable issue strings (empty array if none; never more than 3)\n\n" +
    "CONVERSATION:\n" +
    messages;

  const orch = getMgeOrchestrator();
  const result = await orch.generate({
    ctx: {
      requestingUserId: uid,
      requestingRole: "parent",
      featureType: "complianceScan",
      operationType: "detectCompliance",
      platform: platformFromRequest(request),
      appVersion: appVersionFromRequest(request),
    },
    request: {
      prompt,
      temperature: 0.12,
      maxOutputTokens: 768,
      responseMimeType: "application/json",
      responseSchema: {
        type: SchemaType.OBJECT,
        properties: {
          riskLevel: { type: SchemaType.STRING, enum: ["low", "medium", "high"] },
          issues: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.STRING },
          },
        },
        required: ["riskLevel", "issues"],
      },
    },
    routingReason: "featureOptimized",
  });

  const parsed = parseJsonObject<{ riskLevel?: string; issues?: unknown }>(
    result.text,
    "Compliance detection"
  );
  const risk = (parsed.riskLevel ?? "").toString().trim().toLowerCase();
  if (risk !== "low" && risk !== "medium" && risk !== "high") {
    throw new HttpsError("internal", RYNO_USER_ERROR);
  }
  const rawIssues = parsed.issues;
  const issues: string[] = [];
  if (Array.isArray(rawIssues)) {
    for (const row of rawIssues) {
      const s = typeof row === "string" ? row.trim() : String(row ?? "").trim();
      if (s) issues.push(s);
    }
  }

  return { riskLevel: risk, issues, aiRequestId: result.aiRequestId };
});
