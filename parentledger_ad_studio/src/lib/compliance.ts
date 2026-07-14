export type ComplianceFinding = {
  severity: "BLOCKING" | "WARNING" | "SUGGESTION";
  code: string;
  message: string;
};

const BLOCKING_PATTERNS: Array<{ code: string; pattern: RegExp; message: string }> = [
  {
    code: "GUARANTEED_OUTCOME",
    pattern: /\b(guarantee[sd]?|ensures? you (win|prevail)|judge will (always|automatically))\b/i,
    message: "Do not claim guaranteed court outcomes.",
  },
  {
    code: "LEGAL_ADVICE",
    pattern: /\b(legal advice|replaces (an )?attorney|acts as your lawyer)\b/i,
    message: "Do not claim ParentLedger provides legal advice or replaces an attorney.",
  },
  {
    code: "COURT_ENDORSEMENT",
    pattern: /\b(court[- ]approved|endorsed by (the )?court|judges recommend)\b/i,
    message: "Do not claim court endorsement unless verified.",
  },
  {
    code: "FAKE_STATS",
    pattern: /\b(\d{2,3}%|\d+ out of \d+ parents)\b/i,
    message: "Avoid unverified statistics.",
  },
  {
    code: "GUARANTEED_REIMBURSEMENT",
    pattern: /\bguarantees? reimbursement\b/i,
    message: "Do not guarantee reimbursement.",
  },
];

const WARNING_PATTERNS: Array<{ code: string; pattern: RegExp; message: string }> = [
  {
    code: "AGGRESSIVE_ACCUSATION",
    pattern: /\b(evil|narcissist|monster|always lies|deadbeat)\b/i,
    message: "Avoid inflammatory accusations about either parent.",
  },
  {
    code: "PII_PHONE",
    pattern: /\b(\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/,
    message: "Possible phone number detected.",
  },
  {
    code: "PII_EMAIL",
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    message: "Possible email address detected.",
  },
  {
    code: "PII_ADDRESS",
    pattern: /\b\d{1,5}\s+\w+\s+(street|st|avenue|ave|road|rd|drive|dr|lane|ln)\b/i,
    message: "Possible street address detected.",
  },
  {
    code: "CASE_NUMBER",
    pattern: /\b(case\s*#?\s*\d{4,}|\bCV-\d+)\b/i,
    message: "Possible case number detected.",
  },
  {
    code: "CHILD_NAME_HINT",
    pattern: /\b(my (son|daughter) \w{2,}|school named)\b/i,
    message: "Avoid identifying children or schools.",
  },
];

const FEATURE_CLAIM_MAP: Record<string, RegExp> = {
  messaging: /\b(message|messaging|chat)\b/i,
  custody_calendar: /\b(custody calendar|shared calendar|schedule)\b/i,
  expenses: /\b(expense|expenses|shared cost)\b/i,
  receipt_uploads: /\breceipt\b/i,
  documents: /\b(document storage|documents)\b/i,
  exchange_check_in: /\b(exchange check[- ]?in|pickup|drop[- ]?off)\b/i,
  legal_narrative: /\b(legal narrative|timeline)\b/i,
  court_export: /\b(court export|court[- ]friendly export)\b/i,
  attorney_dashboard: /\b(attorney dashboard|attorney access)\b/i,
  proposals: /\b(schedule proposal|proposals?)\b/i,
};

export function checkMarketingClaims(input: {
  text: string;
  enabledFeatures: string[];
  durationSeconds: number;
  estimatedSpokenSeconds: number;
  hasDisclaimer: boolean;
  hasCta: boolean;
  onScreenTextMaxChars?: number;
}): ComplianceFinding[] {
  const findings: ComplianceFinding[] = [];
  const text = input.text;

  for (const rule of BLOCKING_PATTERNS) {
    if (rule.pattern.test(text)) {
      findings.push({ severity: "BLOCKING", code: rule.code, message: rule.message });
    }
  }
  for (const rule of WARNING_PATTERNS) {
    if (rule.pattern.test(text)) {
      findings.push({ severity: "WARNING", code: rule.code, message: rule.message });
    }
  }

  for (const [feature, pattern] of Object.entries(FEATURE_CLAIM_MAP)) {
    if (pattern.test(text) && !input.enabledFeatures.includes(feature)) {
      findings.push({
        severity: "BLOCKING",
        code: "DISABLED_FEATURE",
        message: `Mentions "${feature}" but that feature is disabled in Brand Settings.`,
      });
    }
  }

  if (input.estimatedSpokenSeconds > input.durationSeconds + 0.75) {
    findings.push({
      severity: "BLOCKING",
      code: "VOICEOVER_TOO_LONG",
      message: `Voiceover (~${input.estimatedSpokenSeconds}s) exceeds selected duration (${input.durationSeconds}s).`,
    });
  }

  if (!input.hasCta) {
    findings.push({
      severity: "BLOCKING",
      code: "MISSING_CTA",
      message: "Add a clear call to action before rendering.",
    });
  }

  if (/court|attorney|legal|export/i.test(text) && !input.hasDisclaimer) {
    findings.push({
      severity: "BLOCKING",
      code: "MISSING_DISCLAIMER",
      message: "Include the legal-organization disclaimer when discussing legal/court topics.",
    });
  }

  if ((input.onScreenTextMaxChars ?? 0) > 70) {
    findings.push({
      severity: "WARNING",
      code: "EXCESSIVE_ONSCREEN_TEXT",
      message: "On-screen text may exceed safe mobile display limits.",
    });
  }

  if (/\b(game.?changer|are you tired of)\b/i.test(text)) {
    findings.push({
      severity: "SUGGESTION",
      code: "GENERIC_MARKETING",
      message: "Consider a more specific, conversational hook.",
    });
  }

  return findings;
}

export function hasBlockingIssues(findings: ComplianceFinding[]): boolean {
  return findings.some((f) => f.severity === "BLOCKING");
}
