/**
 * Team exhibit set shapes, validation, locking, and concurrency (Phase 3.1).
 */

import { HttpsError } from "firebase-functions/v2/https";

import { hashCanonicalPayload } from "../integrity/canonicalize";
import { TeamExhibitPermission } from "./team_roles";

export const TEAM_EXHIBIT_SET_SCHEMA_VERSION = "team-exhibit-set-v1";
export const TEAM_EXHIBIT_ITEM_SCHEMA_VERSION = "team-exhibit-item-v1";
export const TEAM_REDACTION_SCHEMA_VERSION = "team-redaction-v1";
export const TEAM_EXHIBIT_VERSION_SCHEMA_VERSION = "team-exhibit-version-v1";
export const TEAM_EXHIBIT_ACTIVITY_SCHEMA_VERSION = "team-exhibit-activity-v1";

export type TeamExhibitVisibility = "private" | "team";

export type TeamExhibitStatus =
  | "draft"
  | "locked"
  | "ready_for_export"
  | "exported"
  | "archived";

export type TeamExhibitLockState = "unlocked" | "soft_locked" | "export_locked";

export const TEAM_EXHIBIT_STATUSES: readonly TeamExhibitStatus[] = [
  "draft",
  "locked",
  "ready_for_export",
  "exported",
  "archived",
];

export const TEAM_EXHIBIT_LOCK_STATES: readonly TeamExhibitLockState[] = [
  "unlocked",
  "soft_locked",
  "export_locked",
];

export type TeamExhibitAuditEventType =
  | "team_exhibit_set_created"
  | "private_exhibit_shared"
  | "private_exhibit_cloned_to_team"
  | "private_exhibit_converted_to_team"
  | "team_exhibit_collaborator_added"
  | "team_exhibit_collaborator_removed"
  | "team_exhibit_permission_changed"
  | "team_exhibit_owner_transferred"
  | "team_exhibit_lead_assigned"
  | "team_exhibit_item_added"
  | "team_exhibit_item_removed"
  | "team_exhibit_items_reordered"
  | "team_exhibit_redaction_added"
  | "team_exhibit_redaction_removed"
  | "team_exhibit_note_added"
  | "team_exhibit_locked"
  | "team_exhibit_unlocked"
  | "team_exhibit_lock_overridden"
  | "team_exhibit_version_created"
  | "team_exhibit_version_restored"
  | "team_exhibit_archived"
  | "team_exhibit_restored"
  | "team_exhibit_export_generated"
  | "team_exhibit_access_denied"
  | "team_exhibit_edit_conflict";

export function normalizeTeamStatus(raw: unknown): TeamExhibitStatus {
  const s = String(raw ?? "draft").trim().toLowerCase();
  return (TEAM_EXHIBIT_STATUSES as readonly string[]).includes(s)
    ? (s as TeamExhibitStatus)
    : "draft";
}

export function normalizeLockState(raw: unknown): TeamExhibitLockState {
  const s = String(raw ?? "unlocked").trim().toLowerCase();
  return (TEAM_EXHIBIT_LOCK_STATES as readonly string[]).includes(s)
    ? (s as TeamExhibitLockState)
    : "unlocked";
}

export function normalizeVisibility(raw: unknown): TeamExhibitVisibility {
  return String(raw ?? "team").trim().toLowerCase() === "private"
    ? "private"
    : "team";
}

export interface EditConflictDetails {
  code: "edit_conflict";
  currentVersion: number;
  lastEditedByUserId: string | null;
  lastEditedAtMillis: number | null;
  changedFields: string[];
}

/**
 * Optimistic concurrency check. Throws `aborted` with structured details when
 * the caller's expected version is stale — never silently overwrites.
 */
export function assertExpectedVersion(params: {
  expectedVersion: unknown;
  current: Record<string, unknown>;
  changedFields?: string[];
}): number {
  const currentVersion = Number(params.current["version"] ?? 1);
  const expected = Number(params.expectedVersion);
  if (!Number.isFinite(expected)) {
    throw new HttpsError(
      "invalid-argument",
      "expectedVersion is required for this update."
    );
  }
  if (expected !== currentVersion) {
    const lastEditedAt = params.current["lastEditedAt"];
    const millis =
      lastEditedAt != null &&
      typeof (lastEditedAt as { toMillis?: () => number }).toMillis === "function"
        ? (lastEditedAt as { toMillis: () => number }).toMillis()
        : null;
    const details: EditConflictDetails = {
      code: "edit_conflict",
      currentVersion,
      lastEditedByUserId:
        params.current["lastEditedByUserId"] != null
          ? String(params.current["lastEditedByUserId"])
          : null,
      lastEditedAtMillis: millis,
      changedFields: params.changedFields ?? [],
    };
    throw new HttpsError("aborted", "edit_conflict", details);
  }
  return currentVersion;
}

/**
 * Lock enforcement. Export locks block edits outright; soft locks are
 * overridable by holders of `lockTeamExhibitSets` (override is recorded).
 */
export function assertLockAllowsEdit(params: {
  lockState: TeamExhibitLockState;
  permissions: readonly TeamExhibitPermission[];
  overrideRequested?: boolean;
}): { overrode: boolean } {
  if (params.lockState === "unlocked") return { overrode: false };

  if (params.lockState === "export_locked") {
    throw new HttpsError(
      "failed-precondition",
      "This exhibit set is export-locked. Unlock it before editing."
    );
  }

  // soft_locked
  const canOverride = params.permissions.includes("lockTeamExhibitSets");
  if (!params.overrideRequested) {
    throw new HttpsError(
      "failed-precondition",
      "This exhibit set is locked for review. Confirm override to continue."
    );
  }
  if (!canOverride) {
    throw new HttpsError(
      "permission-denied",
      "You do not have permission to override the review lock."
    );
  }
  return { overrode: true };
}

export function assertNotArchived(current: Record<string, unknown>): void {
  if (normalizeTeamStatus(current["status"]) === "archived") {
    throw new HttpsError(
      "failed-precondition",
      "This exhibit set is archived. Restore it before making changes."
    );
  }
}

/** Field-level diff summary used by conflict reporting and audit events. */
export function changedFieldsBetween(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: string[] = [];
  for (const k of keys) {
    if (k === "updatedAt" || k === "lastEditedAt") continue;
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) {
      out.push(k);
    }
  }
  return out.sort();
}

export function computeEventHash(payload: Record<string, unknown>): string {
  return hashCanonicalPayload(payload);
}

export function requireStrField(raw: unknown, field: string): string {
  const s = String(raw ?? "").trim();
  if (!s) throw new HttpsError("invalid-argument", `${field} is required.`);
  return s;
}

export function clampText(raw: unknown, max: number): string {
  const s = String(raw ?? "").trim();
  return s.length > max ? s.slice(0, max) : s;
}
