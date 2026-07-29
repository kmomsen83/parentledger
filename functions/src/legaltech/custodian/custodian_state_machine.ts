/**
 * Custodian certification package state machine (Phase 9). Pure logic —
 * no Firestore, no firebase-functions imports — so the selftest can prove
 * the never-auto-sign invariants without an emulator.
 *
 * Hard invariants enforced here:
 *  - `signed` is reachable only through `record_signature`, whose sole
 *    allowed actor kind is `signature_provider`. No provider is configured
 *    in this phase, so no package can become signed.
 *  - `revoked` and `superseded` are terminal.
 */

import { CustodianPackageStatus } from "./custodian_models";

export type CustodianActorKind =
  | "requesting_attorney"
  | "custodian_reviewer"
  | "custodian_signer"
  | "signature_provider";

export type CustodianTransitionAction =
  | "submit_for_review"
  | "request_corrections"
  | "resubmit"
  | "approve_for_signature"
  | "reject"
  | "record_signature"
  | "release"
  | "revoke"
  | "supersede";

export interface CustodianTransitionRule {
  action: CustodianTransitionAction;
  from: readonly CustodianPackageStatus[];
  to: CustodianPackageStatus;
  allowedActors: readonly CustodianActorKind[];
  /** A human-entered note is mandatory (corrections, rejection, revocation). */
  noteRequired: boolean;
}

const SUPERSEDABLE: readonly CustodianPackageStatus[] = [
  "draft_generated",
  "awaiting_custodian_review",
  "corrections_requested",
  "approved_for_signature",
  "rejected",
  "signed",
  "released",
];

export const CUSTODIAN_TRANSITIONS: readonly CustodianTransitionRule[] = [
  {
    action: "submit_for_review",
    from: ["draft_generated"],
    to: "awaiting_custodian_review",
    allowedActors: ["requesting_attorney"],
    noteRequired: false,
  },
  {
    action: "request_corrections",
    from: ["awaiting_custodian_review", "approved_for_signature"],
    to: "corrections_requested",
    allowedActors: ["custodian_reviewer", "custodian_signer"],
    noteRequired: true,
  },
  {
    action: "resubmit",
    from: ["corrections_requested"],
    to: "awaiting_custodian_review",
    allowedActors: ["requesting_attorney"],
    noteRequired: false,
  },
  {
    action: "approve_for_signature",
    from: ["awaiting_custodian_review"],
    to: "approved_for_signature",
    allowedActors: ["custodian_signer"],
    noteRequired: false,
  },
  {
    action: "reject",
    from: ["awaiting_custodian_review", "approved_for_signature"],
    to: "rejected",
    allowedActors: ["custodian_signer"],
    noteRequired: true,
  },
  {
    // Only an external e-signature provider integration may record a
    // signature. Never a human actor, never the system on its own.
    action: "record_signature",
    from: ["approved_for_signature"],
    to: "signed",
    allowedActors: ["signature_provider"],
    noteRequired: false,
  },
  {
    action: "release",
    from: ["signed"],
    to: "released",
    allowedActors: ["custodian_signer"],
    noteRequired: false,
  },
  {
    action: "revoke",
    from: ["signed", "released"],
    to: "revoked",
    allowedActors: ["custodian_signer"],
    noteRequired: true,
  },
  {
    action: "supersede",
    from: SUPERSEDABLE,
    to: "superseded",
    allowedActors: ["requesting_attorney", "custodian_signer"],
    noteRequired: false,
  },
];

export function getTransitionRule(
  action: CustodianTransitionAction
): CustodianTransitionRule | null {
  return CUSTODIAN_TRANSITIONS.find((t) => t.action === action) ?? null;
}

export type TransitionEvaluation =
  | { ok: true; next: CustodianPackageStatus; rule: CustodianTransitionRule }
  | { ok: false; reason: string };

/**
 * Pure evaluation: does `actorKind` performing `action` from `current`
 * yield a valid next status? Callers convert failures into safe errors.
 */
export function evaluateTransition(params: {
  current: CustodianPackageStatus;
  action: CustodianTransitionAction;
  actorKind: CustodianActorKind;
}): TransitionEvaluation {
  const rule = getTransitionRule(params.action);
  if (!rule) {
    return { ok: false, reason: "Unknown workflow action." };
  }
  if (!rule.from.includes(params.current)) {
    return {
      ok: false,
      reason: `This action is not available while the package is ${params.current.replace(/_/g, " ")}.`,
    };
  }
  if (!rule.allowedActors.includes(params.actorKind)) {
    return {
      ok: false,
      reason: "Your role is not authorized for this workflow action.",
    };
  }
  return { ok: true, next: rule.to, rule };
}

export function isTerminalStatus(status: CustodianPackageStatus): boolean {
  return status === "revoked" || status === "superseded";
}
