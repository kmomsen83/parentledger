/**
 * Custodian Certification Workflow models (Phase 9).
 *
 * Draft "evidence authentication support packages" are populated
 * DETERMINISTICALLY from verified data (Phase 1 evidence manifests,
 * integrity checkpoints, verification results) and APPROVED template
 * clauses only. No generative AI runs in this phase; custodian identity
 * fields are always left blank for the human custodian.
 *
 * A package is never represented as executed: `signatureStatus` stays
 * `unsigned` and `executionLabel` stays "UNSIGNED DRAFT — NOT EXECUTED"
 * unless a configured e-signature provider records a signature (no
 * provider is configured in this phase).
 */

export const CUSTODIAN_PACKAGE_SCHEMA_VERSION =
  "custodian-certification-package-v1";
export const CUSTODIAN_REVIEW_EVENT_SCHEMA_VERSION =
  "custodian-review-event-v1";
export const CUSTODIAN_TEMPLATE_SCHEMA_VERSION =
  "custodian-certification-template-v1";
export const CUSTODIAN_INTEGRITY_APPENDIX_SCHEMA_VERSION =
  "custodian-integrity-appendix-v1";
export const CUSTODIAN_SYSTEM_PROCESS_SUMMARY_VERSION =
  "custodian-system-process-summary-v1";
export const CUSTODIAN_ACCOUNT_AUTH_SUMMARY_VERSION =
  "custodian-account-auth-summary-v1";

export const UNSIGNED_EXECUTION_LABEL = "UNSIGNED DRAFT — NOT EXECUTED";
export const SIGNED_EXECUTION_LABEL = "SIGNED — SEE SIGNATURE RECORD";

export const CUSTODIAN_PACKAGE_DISCLAIMER =
  "This package supports evidence authentication workflows (for example a " +
  "records-custodian declaration under an applicable business-records rule). " +
  "It is a support tool only: it does not guarantee admissibility, does not " +
  "self-authenticate any record, and has no evidentiary effect until the " +
  "custodian personally reviews, completes, approves, and signs it.";

// ---------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------

export type CustodianPackageStatus =
  | "draft_generated"
  | "awaiting_custodian_review"
  | "corrections_requested"
  | "approved_for_signature"
  | "rejected"
  | "signed"
  | "released"
  | "revoked"
  | "superseded";

export const CUSTODIAN_PACKAGE_STATUSES: readonly CustodianPackageStatus[] = [
  "draft_generated",
  "awaiting_custodian_review",
  "corrections_requested",
  "approved_for_signature",
  "rejected",
  "signed",
  "released",
  "revoked",
  "superseded",
];

export type CustodianSignatureStatus = "unsigned" | "signed";

export function signatureStatusForPackageStatus(
  status: CustodianPackageStatus
): CustodianSignatureStatus {
  return status === "signed" || status === "released" ? "signed" : "unsigned";
}

export function executionLabelForPackageStatus(
  status: CustodianPackageStatus
): string {
  return signatureStatusForPackageStatus(status) === "signed"
    ? SIGNED_EXECUTION_LABEL
    : UNSIGNED_EXECUTION_LABEL;
}

// ---------------------------------------------------------------------------
// Basic sanitizers
// ---------------------------------------------------------------------------

export function clampString(value: unknown, max: number): string {
  const s = String(value ?? "").trim();
  return s.length > max ? s.slice(0, max) : s;
}

export const MAX_NOTE_LENGTH = 2000;

export function sanitizeNote(value: unknown): string {
  return clampString(value, MAX_NOTE_LENGTH);
}

// ---------------------------------------------------------------------------
// Factual placeholder whitelist + template fill
// ---------------------------------------------------------------------------

/**
 * The ONLY keys the system may substitute into an approved declaration
 * template. Everything else (including custodian identity) stays blank
 * for the human custodian.
 */
export const FACTUAL_PLACEHOLDER_KEYS = [
  "caseId",
  "manifestId",
  "manifestEntryCount",
  "checkpointCount",
  "generatedAtIso",
  "canonicalizationVersion",
  "integrityChainStatus",
  "caseLedgerStatus",
  "systemName",
  "recordTypeSummary",
  "merkleRootSummary",
] as const;

export type FactualPlaceholderKey = (typeof FACTUAL_PLACEHOLDER_KEYS)[number];

export type FactualDraftFields = Partial<Record<FactualPlaceholderKey, string>>;

export interface TemplateFillResult {
  body: string;
  filledPlaceholders: string[];
  unfilledPlaceholders: string[];
}

const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

/**
 * Replaces whitelisted factual placeholders only. Unknown or missing
 * placeholders are left in the body verbatim and reported so the
 * custodian sees exactly what was not populated.
 */
export function fillTemplatePlaceholders(
  templateBody: string,
  facts: FactualDraftFields
): TemplateFillResult {
  const filled = new Set<string>();
  const unfilled = new Set<string>();
  const body = templateBody.replace(PLACEHOLDER_PATTERN, (token, rawKey) => {
    const key = String(rawKey);
    const isFactual = (FACTUAL_PLACEHOLDER_KEYS as readonly string[]).includes(
      key
    );
    const value = isFactual ? facts[key as FactualPlaceholderKey] : undefined;
    if (isFactual && value !== undefined && value !== "") {
      filled.add(key);
      return value;
    }
    unfilled.add(key);
    return token;
  });
  return {
    body,
    filledPlaceholders: [...filled].sort(),
    unfilledPlaceholders: [...unfilled].sort(),
  };
}

// ---------------------------------------------------------------------------
// Notice checklist
// ---------------------------------------------------------------------------

export interface NoticeChecklistItem {
  itemId: string;
  label: string;
  required: boolean;
  completed: boolean;
}

const MAX_CHECKLIST_ITEMS = 30;

export function sanitizeChecklistItems(raw: unknown): NoticeChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NoticeChecklistItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_CHECKLIST_ITEMS) break;
    if (item == null || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const itemId = clampString(r["itemId"], 60);
    const label = clampString(r["label"], 300);
    if (!itemId || !label || seen.has(itemId)) continue;
    seen.add(itemId);
    out.push({
      itemId,
      label,
      required: r["required"] === true,
      // Checklist state always starts unchecked on a fresh draft.
      completed: false,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export type CustodianTemplateStatus = "draft" | "approved" | "retired";

export const CUSTODIAN_TEMPLATE_STATUSES: readonly CustodianTemplateStatus[] = [
  "draft",
  "approved",
  "retired",
];

export function normalizeTemplateStatus(raw: unknown): CustodianTemplateStatus {
  const s = String(raw ?? "").trim().toLowerCase();
  return (CUSTODIAN_TEMPLATE_STATUSES as readonly string[]).includes(s)
    ? (s as CustodianTemplateStatus)
    : "draft";
}

export interface CustodianTemplateShape {
  templateId: string;
  title: string;
  declarationBody: string;
  noticeChecklistItems: Array<{
    itemId: string;
    label: string;
    required: boolean;
  }>;
  status: CustodianTemplateStatus;
  version: number;
  builtIn: boolean;
}

export const BUILTIN_TEMPLATE_ID = "builtin-records-declaration-v1";

/**
 * Built-in approved default template. Clause text is fixed in code and
 * versioned; only factual placeholders from the whitelist appear, plus
 * square-bracket blanks the custodian must complete personally.
 */
export const BUILTIN_CUSTODIAN_TEMPLATES: readonly CustodianTemplateShape[] = [
  {
    templateId: BUILTIN_TEMPLATE_ID,
    title: "Records custodian declaration (default)",
    declarationBody: [
      "DECLARATION OF RECORDS CUSTODIAN (DRAFT — NOT EXECUTED)",
      "",
      "I, [CUSTODIAN NAME], [CUSTODIAN TITLE], declare as follows:",
      "",
      "1. I serve as a records custodian for records maintained by {{systemName}}.",
      "2. This declaration concerns the evidence authentication support package for matter {{caseId}}, generated on {{generatedAtIso}}.",
      "3. The package references evidence manifest {{manifestId}} containing {{manifestEntryCount}} sealed record references ({{recordTypeSummary}}).",
      "4. Integrity verification at generation time reported: integrity chain {{integrityChainStatus}}; case event ledger {{caseLedgerStatus}}. Canonicalization version: {{canonicalizationVersion}}. Checkpoints referenced: {{checkpointCount}}. {{merkleRootSummary}}",
      "5. The referenced records were created and retained through the ordinary operation of {{systemName}}, as described in the attached system process summary and account authentication summary.",
      "",
      "[REMAINING STATEMENTS TO BE COMPLETED AND VERIFIED BY THE CUSTODIAN BEFORE SIGNATURE]",
      "",
      "THIS DRAFT IS NOT EXECUTED. It has no evidentiary effect until the custodian personally reviews it, requests any corrections, approves it, and signs it. Nothing in this draft guarantees admissibility or self-authentication of any record.",
    ].join("\n"),
    noticeChecklistItems: [
      {
        itemId: "confirm-manifest",
        label:
          "Custodian confirmed the evidence manifest reference and entry counts",
        required: true,
      },
      {
        itemId: "confirm-verification",
        label:
          "Custodian reviewed the verification results and integrity appendix",
        required: true,
      },
      {
        itemId: "confirm-process",
        label: "Custodian reviewed the system process summary for accuracy",
        required: true,
      },
      {
        itemId: "confirm-identity",
        label:
          "Custodian name and title completed in the declaration by the custodian",
        required: true,
      },
      {
        itemId: "notice-service",
        label:
          "Written notice to adverse parties planned under the applicable rule (e.g., FRE 902(11) or state equivalent)",
        required: true,
      },
      {
        itemId: "records-availability",
        label: "Records made available for inspection by adverse parties",
        required: false,
      },
    ],
    status: "approved",
    version: 1,
    builtIn: true,
  },
];

export function getBuiltinTemplate(
  templateId: string
): CustodianTemplateShape | null {
  return (
    BUILTIN_CUSTODIAN_TEMPLATES.find((t) => t.templateId === templateId) ?? null
  );
}

// ---------------------------------------------------------------------------
// Integrity appendix / summaries (deterministic, factual)
// ---------------------------------------------------------------------------

export interface AppendixSection {
  heading: string;
  body: string;
}

export function summarizeRecordTypeCounts(
  entries: ReadonlyArray<Record<string, unknown>>
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of entries) {
    const type = clampString(entry["recordType"], 60) || "unknown";
    counts[type] = (counts[type] ?? 0) + 1;
  }
  return counts;
}

export function recordTypeSummaryText(counts: Record<string, number>): string {
  const parts = Object.keys(counts)
    .sort()
    .map((k) => `${counts[k]} ${k}`);
  return parts.length ? parts.join(", ") : "no sealed record references";
}

export function buildIntegrityAppendix(params: {
  caseId: string;
  manifestId: string;
  entryCount: number;
  recordTypeCounts: Record<string, number>;
  canonicalizationVersion: string;
  integrityChainValid: boolean | null;
  caseLedgerValid: boolean | null;
  checkpointRefs: ReadonlyArray<Record<string, unknown>>;
  generatedAtIso: string;
}): Record<string, unknown> {
  const chainStatus =
    params.integrityChainValid == null
      ? "not evaluated"
      : params.integrityChainValid
        ? "valid"
        : "INVALID";
  const ledgerStatus =
    params.caseLedgerValid == null
      ? "not evaluated"
      : params.caseLedgerValid
        ? "valid"
        : "INVALID";

  const sections: AppendixSection[] = [
    {
      heading: "What this appendix is",
      body:
        "A human-readable summary of the machine integrity data referenced by " +
        "this package. It describes hashes and verification results computed " +
        "over existing case records; it does not reproduce record content.",
    },
    {
      heading: "Evidence manifest",
      body:
        `Manifest ${params.manifestId} for matter ${params.caseId} lists ` +
        `${params.entryCount} sealed record references ` +
        `(${recordTypeSummaryText(params.recordTypeCounts)}). Each reference ` +
        "carries the record path and a SHA-256 canonical payload hash " +
        `(canonicalization ${params.canonicalizationVersion}).`,
    },
    {
      heading: "Verification results",
      body:
        `At generation time (${params.generatedAtIso}) the integrity event ` +
        `chain was ${chainStatus} and the case event ledger was ` +
        `${ledgerStatus}. Verification is recomputed on every resubmission.`,
    },
    {
      heading: "Signed checkpoints",
      body: params.checkpointRefs.length
        ? params.checkpointRefs
            .map((c) => {
              const id = clampString(c["checkpointId"], 80);
              const first = Number(c["firstSequenceNumber"] ?? 0);
              const last = Number(c["lastSequenceNumber"] ?? 0);
              const root = clampString(c["merkleRoot"], 120);
              const status = clampString(c["verificationStatus"], 20);
              return (
                `Checkpoint ${id} seals integrity sequence ${first}–${last} ` +
                `with Merkle root ${root} (stored verification status: ${status}).`
              );
            })
            .join(" ")
        : "No signed checkpoints were attached to this package.",
    },
  ];

  return {
    schemaVersion: CUSTODIAN_INTEGRITY_APPENDIX_SCHEMA_VERSION,
    sections,
    recordTypeCounts: params.recordTypeCounts,
  };
}

export function buildSystemProcessSummary(): Record<string, unknown> {
  return {
    version: CUSTODIAN_SYSTEM_PROCESS_SUMMARY_VERSION,
    title: "System process summary",
    paragraphs: [
      "Records referenced by this package were created by account holders " +
        "through the ParentLedger application and stored with " +
        "server-assigned timestamps in the ordinary course of the system's " +
        "operation.",
      "An integrity layer computes SHA-256 hashes over canonical " +
        "representations of existing records and appends them to an " +
        "append-only, hash-chained integrity event log. Signed checkpoints " +
        "seal ranges of that log with an HMAC signature and a Merkle root. " +
        "Evidence manifests reference records by path and hash only; record " +
        "content is not duplicated into the integrity layer.",
      "Generating, reviewing, or approving this package does not modify any " +
        "source record.",
    ],
  };
}

export function buildAccountAuthSummary(params: {
  participantCount: number | null;
}): Record<string, unknown> {
  const countText =
    params.participantCount == null
      ? "The number of case participants could not be determined at generation time."
      : `The case record lists ${params.participantCount} participant account(s).`;
  return {
    version: CUSTODIAN_ACCOUNT_AUTH_SUMMARY_VERSION,
    authenticationSystem: "Firebase Authentication",
    participantCount: params.participantCount,
    paragraphs: [
      "Application access requires an individually authenticated account " +
        "managed by Firebase Authentication. Server-side authorization " +
        "checks case membership and role-based permissions on every " +
        "privileged operation.",
      countText,
    ],
  };
}
