/**
 * Phase 9 Custodian Certification selftest — pure model + state machine
 * logic (no Firestore). Run after build:
 *   node lib/legaltech/custodian/custodian_selftest.js
 */

import {
  BUILTIN_CUSTODIAN_TEMPLATES,
  CUSTODIAN_PACKAGE_STATUSES,
  executionLabelForPackageStatus,
  FACTUAL_PLACEHOLDER_KEYS,
  fillTemplatePlaceholders,
  getBuiltinTemplate,
  normalizeTemplateStatus,
  recordTypeSummaryText,
  sanitizeChecklistItems,
  signatureStatusForPackageStatus,
  SIGNED_EXECUTION_LABEL,
  summarizeRecordTypeCounts,
  UNSIGNED_EXECUTION_LABEL,
  CustodianPackageStatus,
} from "./custodian_models";
import {
  CUSTODIAN_TRANSITIONS,
  CustodianActorKind,
  evaluateTransition,
  getTransitionRule,
  isTerminalStatus,
} from "./custodian_state_machine";
import { resolveSignatureProvider } from "./signature_provider";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  // --- Statuses -------------------------------------------------------------
  assert(CUSTODIAN_PACKAGE_STATUSES.length === 9, "nine workflow statuses");
  for (const s of [
    "draft_generated",
    "awaiting_custodian_review",
    "corrections_requested",
    "approved_for_signature",
    "rejected",
    "signed",
    "released",
    "revoked",
    "superseded",
  ]) {
    assert(
      (CUSTODIAN_PACKAGE_STATUSES as readonly string[]).includes(s),
      `status ${s} present`
    );
  }

  // --- Never auto-sign invariants --------------------------------------------
  assert(resolveSignatureProvider() === null, "no signature provider configured");
  const signRule = getTransitionRule("record_signature");
  assert(signRule != null, "record_signature rule exists");
  assert(
    signRule!.allowedActors.length === 1 &&
      signRule!.allowedActors[0] === "signature_provider",
    "only signature_provider may record a signature"
  );
  for (const rule of CUSTODIAN_TRANSITIONS) {
    if (rule.to === "signed") {
      assert(
        rule.action === "record_signature",
        "signed reachable only via record_signature"
      );
    }
  }
  const humanActors: CustodianActorKind[] = [
    "requesting_attorney",
    "custodian_reviewer",
    "custodian_signer",
  ];
  for (const actor of humanActors) {
    for (const from of CUSTODIAN_PACKAGE_STATUSES) {
      const r = evaluateTransition({
        current: from,
        action: "record_signature",
        actorKind: actor,
      });
      assert(!r.ok, `human actor ${actor} cannot record a signature from ${from}`);
    }
  }

  // --- Transition table spot checks ------------------------------------------
  const ok = (
    current: CustodianPackageStatus,
    action: Parameters<typeof evaluateTransition>[0]["action"],
    actorKind: CustodianActorKind
  ) => evaluateTransition({ current, action, actorKind });

  assert(
    ok("draft_generated", "submit_for_review", "requesting_attorney").ok,
    "attorney submits draft"
  );
  assert(
    !ok("draft_generated", "submit_for_review", "custodian_reviewer").ok,
    "reviewer cannot submit"
  );
  assert(
    ok("awaiting_custodian_review", "request_corrections", "custodian_reviewer").ok,
    "reviewer requests corrections"
  );
  assert(
    ok("awaiting_custodian_review", "approve_for_signature", "custodian_signer").ok,
    "signer approves"
  );
  assert(
    !ok("awaiting_custodian_review", "approve_for_signature", "custodian_reviewer")
      .ok,
    "reviewer cannot approve"
  );
  assert(
    !ok("draft_generated", "approve_for_signature", "custodian_signer").ok,
    "cannot approve an unsubmitted draft"
  );
  assert(
    ok("corrections_requested", "resubmit", "requesting_attorney").ok,
    "attorney resubmits after corrections"
  );
  assert(ok("signed", "release", "custodian_signer").ok, "signer releases");
  assert(
    !ok("approved_for_signature", "release", "custodian_signer").ok,
    "cannot release before signature"
  );
  assert(ok("released", "revoke", "custodian_signer").ok, "signer revokes released");
  assert(
    ok("released", "supersede", "custodian_signer").ok,
    "released can be superseded"
  );
  assert(!ok("revoked", "supersede", "custodian_signer").ok, "revoked is terminal");
  assert(
    !ok("superseded", "submit_for_review", "requesting_attorney").ok,
    "superseded is terminal"
  );
  assert(isTerminalStatus("revoked") && isTerminalStatus("superseded"), "terminals");

  const noteRules = ["request_corrections", "reject", "revoke"] as const;
  for (const action of noteRules) {
    assert(getTransitionRule(action)!.noteRequired, `${action} requires a note`);
  }

  // --- Execution labels: never represent a draft as executed ------------------
  for (const s of CUSTODIAN_PACKAGE_STATUSES) {
    const label = executionLabelForPackageStatus(s);
    const sig = signatureStatusForPackageStatus(s);
    if (s === "signed" || s === "released") {
      assert(sig === "signed" && label === SIGNED_EXECUTION_LABEL, `${s} signed label`);
    } else {
      assert(
        sig === "unsigned" && label === UNSIGNED_EXECUTION_LABEL,
        `${s} labeled unsigned draft`
      );
    }
  }

  // --- Template placeholder fill: factual whitelist only ----------------------
  const fill = fillTemplatePlaceholders(
    "Matter {{caseId}} manifest {{manifestId}} name {{custodianName}} {{ caseId }}",
    { caseId: "case-1", manifestId: "man-1" }
  );
  assert(fill.body.includes("Matter case-1"), "caseId filled");
  assert(fill.body.includes("manifest man-1"), "manifestId filled");
  assert(fill.body.includes("{{custodianName}}"), "non-whitelisted key left intact");
  assert(fill.body.endsWith("case-1"), "whitespace-tolerant placeholder filled");
  assert(
    fill.unfilledPlaceholders.includes("custodianName"),
    "unfilled placeholder reported"
  );
  assert(
    !(FACTUAL_PLACEHOLDER_KEYS as readonly string[]).includes("custodianName"),
    "custodian identity never in factual whitelist"
  );

  // Missing factual fact stays unfilled (never fabricated).
  const partial = fillTemplatePlaceholders("chain {{integrityChainStatus}}", {});
  assert(
    partial.body === "chain {{integrityChainStatus}}" &&
      partial.unfilledPlaceholders.includes("integrityChainStatus"),
    "missing facts left blank"
  );

  // --- Built-in template ------------------------------------------------------
  const builtin = getBuiltinTemplate("builtin-records-declaration-v1");
  assert(builtin != null && builtin.status === "approved", "builtin approved");
  assert(builtin!.declarationBody.includes("[CUSTODIAN NAME]"), "identity blank");
  assert(
    builtin!.declarationBody.includes("NOT EXECUTED"),
    "builtin marked not executed"
  );
  assert(
    builtin!.declarationBody.toLowerCase().includes("admissibility"),
    "builtin disclaims admissibility guarantee"
  );
  const builtinFill = fillTemplatePlaceholders(builtin!.declarationBody, {
    caseId: "c1",
    manifestId: "m1",
    manifestEntryCount: "3",
    checkpointCount: "1",
    generatedAtIso: "2026-07-26T00:00:00.000Z",
    canonicalizationVersion: "canon-v1",
    integrityChainStatus: "valid",
    caseLedgerStatus: "valid",
    systemName: "ParentLedger",
    recordTypeSummary: "2 message, 1 expense",
    merkleRootSummary: "Checkpoint Merkle roots: sha256:x.",
  });
  assert(
    builtinFill.unfilledPlaceholders.length === 0,
    "builtin placeholders fully factual"
  );
  assert(BUILTIN_CUSTODIAN_TEMPLATES.length >= 1, "builtin library present");

  // --- Checklist + misc sanitizers --------------------------------------------
  const checklist = sanitizeChecklistItems([
    { itemId: "a", label: "Item A", required: true, completed: true },
    { itemId: "a", label: "dup", required: false },
    { itemId: "", label: "no id" },
    { junk: true },
  ]);
  assert(checklist.length === 1, "checklist dedup + validation");
  assert(checklist[0].completed === false, "checklist always starts unchecked");

  assert(normalizeTemplateStatus("Approved") === "approved", "template status norm");
  assert(normalizeTemplateStatus("junk") === "draft", "template status default");

  const counts = summarizeRecordTypeCounts([
    { recordType: "message" },
    { recordType: "message" },
    { recordType: "expense" },
    {},
  ]);
  assert(counts["message"] === 2 && counts["expense"] === 1, "record counts");
  assert(counts["unknown"] === 1, "unknown record type counted");
  assert(
    recordTypeSummaryText(counts) === "1 expense, 2 message, 1 unknown",
    "record summary text sorted"
  );
  assert(
    recordTypeSummaryText({}) === "no sealed record references",
    "empty record summary"
  );

  console.log(
    JSON.stringify({
      ok: true,
      suite: "custodian_selftest",
      statusCount: CUSTODIAN_PACKAGE_STATUSES.length,
      transitionCount: CUSTODIAN_TRANSITIONS.length,
      builtinTemplateCount: BUILTIN_CUSTODIAN_TEMPLATES.length,
      signatureProviderConfigured: resolveSignatureProvider() != null,
    })
  );
}

main();
