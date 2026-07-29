/**
 * Pure, deterministic record comparison for deposition preparation.
 *
 * Input values are used transiently. Findings persist references, relation,
 * and numeric deltas only; they never copy source record payloads.
 */

import {
  ComparisonFinding,
  ComparisonInput,
  DEPOSITION_COMPARISON_VERSION,
} from "./deposition_models";

const DAY_MS = 86_400_000;

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value.trim().replace(/[$,\s]/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function dateOnlyMs(value: unknown): number | null {
  const text = String(value ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  return d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
    ? ms
    : null;
}

function timestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) return null;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function existence(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  const text = String(value ?? "").trim().toLowerCase();
  if (["true", "exists", "present", "1"].includes(text)) return true;
  if (["false", "missing", "absent", "0"].includes(text)) return false;
  return null;
}

function defaultExplanations(kind: ComparisonInput["kind"]): string[] {
  switch (kind) {
    case "date":
      return [
        "The records may use different event dates, entry dates, or service dates.",
        "A later correction or delayed entry may account for the difference.",
      ];
    case "timestamp":
      return [
        "Time-zone conversion, clock settings, or system processing time may account for the difference.",
        "The records may describe related but distinct events.",
      ];
    case "amount":
      return [
        "Fees, tax, credits, partial payments, or rounding may account for the difference.",
        "The records may represent different stages or components of the transaction.",
      ];
    case "record_existence":
      return [
        "Retention, synchronization, access scope, or record-creation timing may account for the difference.",
        "The referenced systems may define or group records differently.",
      ];
  }
}

export function compareRecordPair(input: ComparisonInput): ComparisonFinding {
  let relation: ComparisonFinding["relation"] = "insufficient_data";
  let difference: number | null = null;
  let differenceUnit: ComparisonFinding["differenceUnit"] = null;

  if (input.kind === "date") {
    const left = dateOnlyMs(input.leftValue);
    const right = dateOnlyMs(input.rightValue);
    if (left != null && right != null) {
      difference = Math.abs(left - right) / DAY_MS;
      differenceUnit = "days";
      relation = difference <= (input.tolerance ?? 0)
        ? "consistent"
        : "potential_inconsistency";
    }
  } else if (input.kind === "timestamp") {
    const left = timestampMs(input.leftValue);
    const right = timestampMs(input.rightValue);
    if (left != null && right != null) {
      difference = Math.abs(left - right);
      differenceUnit = "milliseconds";
      relation = difference <= (input.tolerance ?? 0)
        ? "consistent"
        : "potential_inconsistency";
    }
  } else if (input.kind === "amount") {
    const left = finiteNumber(input.leftValue);
    const right = finiteNumber(input.rightValue);
    if (left != null && right != null) {
      difference = Math.round(Math.abs(left - right) * 100) / 100;
      differenceUnit = "currency_units";
      relation = difference <= (input.tolerance ?? 0.01)
        ? "consistent"
        : "potential_inconsistency";
    }
  } else {
    const left = existence(input.leftValue);
    const right = existence(input.rightValue);
    if (left != null && right != null) {
      difference = left === right ? 0 : 1;
      relation = left === right ? "consistent" : "potential_inconsistency";
    }
  }

  const neutralSummary =
    relation === "consistent"
      ? `The referenced ${input.kind.replace("_", " ")} values are consistent within the selected tolerance.`
      : relation === "potential_inconsistency"
        ? `The referenced ${input.kind.replace("_", " ")} values differ and may warrant clarification.`
        : `The referenced ${input.kind.replace("_", " ")} values could not be compared deterministically.`;

  return {
    comparisonId: input.comparisonId ?? "comparison",
    kind: input.kind,
    relation,
    neutralSummary,
    difference,
    differenceUnit,
    contradictoryEvidence: relation === "potential_inconsistency"
      ? [input.left, input.right]
      : [],
    rehabilitatingEvidence: input.rehabilitatingEvidence ?? [],
    possibleExplanations: input.possibleExplanations?.length
      ? input.possibleExplanations
      : relation === "potential_inconsistency"
        ? defaultExplanations(input.kind)
        : [],
    requiresAttorneyReview: true,
    calculationVersion: DEPOSITION_COMPARISON_VERSION,
  };
}

export function runDeterministicComparisons(inputs: ComparisonInput[]): ComparisonFinding[] {
  return inputs.map(compareRecordPair);
}
