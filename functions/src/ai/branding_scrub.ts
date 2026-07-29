/**
 * Strip provider branding from user-facing AI text.
 * Users must only see Ryno / MGE AI product branding.
 */

const PROVIDER_LEAK_PATTERNS: RegExp[] = [
  /\bGemini\b/gi,
  /\bVertex\s*AI\b/gi,
  /\bGoogle\s*AI\b/gi,
  /\bGoogle\s*Generative\s*AI\b/gi,
  /\bOpenAI\b/gi,
  /\bChatGPT\b/gi,
  /\bGPT-[0-9]\b/gi,
  /\bClaude\b/gi,
  /\bAnthropic\b/gi,
  /\bgemini-[0-9.]+\b/gi,
  /\bpaLM\b/gi,
];

/** Internal infra / schema terms that must never reach counsel or parents. */
const INFRA_LEAK_REPLACEMENTS: Array<{ re: RegExp; to: string }> = [
  { re: /\bCloud\s*Firestore\b/gi, to: "case records" },
  { re: /\bFirestore\b/gi, to: "case records" },
  { re: /\bFirebase\b/gi, to: "ParentLedger" },
  { re: /\bdocument\s*IDs?\b/gi, to: "record references" },
  { re: /\bUID[s]?\b/g, to: "account" },
  { re: /\bcases\/[A-Za-z0-9_\-/]+/g, to: "the case file" },
  { re: /\busers\/[A-Za-z0-9_\-/]+/g, to: "a user profile" },
  { re: /\bFieldValue\b/g, to: "a system timestamp" },
];

export function scrubProviderBranding(text: string): {
  text: string;
  leaked: boolean;
} {
  let out = text;
  let leaked = false;
  for (const re of PROVIDER_LEAK_PATTERNS) {
    if (re.test(out)) {
      leaked = true;
      out = out.replace(re, "Ryno");
    }
    // Reset lastIndex for global regexes
    re.lastIndex = 0;
  }
  for (const { re, to } of INFRA_LEAK_REPLACEMENTS) {
    if (re.test(out)) {
      leaked = true;
      out = out.replace(re, to);
    }
    re.lastIndex = 0;
  }
  return { text: out, leaked };
}

/**
 * Strip stiff chatbot openers like "Hi Alex," / "Hello Counsel," so replies
 * sound like a human colleague mid-conversation.
 */
export function scrubChatbotGreeting(text: string): string {
  let out = text.trim();
  out = out.replace(
    /^(hi|hello|hey|good\s+(morning|afternoon|evening))\s+[^,\n.!?]{1,48}[,—–-]\s*/i,
    ""
  );
  out = out.replace(/^(hi|hello|hey)\s+[^!\n]{1,48}!\s*/i, "");
  out = out.replace(/^(hi|hello|hey)[,!]?\s+/i, "");
  return out.trim() || text.trim();
}

export function classifyProviderError(err: unknown): {
  category:
    | "configurationFailure"
    | "providerRateLimit"
    | "providerTimeout"
    | "providerSafetyBlock"
    | "providerUnavailable"
    | "networkFailure"
    | "malformedResponse"
    | "unknown";
  safeErrorCode: string;
} {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (msg.includes("api key") || msg.includes("not configured") || msg.includes("permission")) {
    return { category: "configurationFailure", safeErrorCode: "ai_config" };
  }
  if (msg.includes("429") || msg.includes("rate") || msg.includes("quota")) {
    return { category: "providerRateLimit", safeErrorCode: "ai_rate_limit" };
  }
  if (msg.includes("timeout") || msg.includes("deadline") || msg.includes("timed out")) {
    return { category: "providerTimeout", safeErrorCode: "ai_timeout" };
  }
  if (msg.includes("safety") || msg.includes("blocked") || msg.includes("harm")) {
    return { category: "providerSafetyBlock", safeErrorCode: "ai_safety" };
  }
  if (msg.includes("parse") || msg.includes("json") || msg.includes("malformed")) {
    return { category: "malformedResponse", safeErrorCode: "ai_malformed" };
  }
  if (msg.includes("network") || msg.includes("econn") || msg.includes("fetch failed")) {
    return { category: "networkFailure", safeErrorCode: "ai_network" };
  }
  if (msg.includes("unavailable") || msg.includes("503") || msg.includes("500")) {
    return { category: "providerUnavailable", safeErrorCode: "ai_unavailable" };
  }
  return { category: "unknown", safeErrorCode: "ai_unknown" };
}
