/**
 * Team exhibit roles + granular permissions (Phase 3.1).
 * Enforced server-side; UI gating is never the security boundary.
 */

export type TeamExhibitRole =
  | "firm_admin"
  | "partner"
  | "attorney"
  | "associate"
  | "paralegal"
  | "readonly_reviewer";

export const TEAM_EXHIBIT_ROLES: readonly TeamExhibitRole[] = [
  "firm_admin",
  "partner",
  "attorney",
  "associate",
  "paralegal",
  "readonly_reviewer",
];

export type TeamExhibitPermission =
  | "viewTeamExhibitSets"
  | "createTeamExhibitSets"
  | "editTeamExhibitSets"
  | "reorderTeamExhibitItems"
  | "addTeamRedactions"
  | "removeTeamRedactions"
  | "addTeamNotes"
  | "manageTeamMembers"
  | "exportTeamExhibits"
  | "archiveTeamExhibitSets"
  | "restoreTeamExhibitSets"
  | "viewTeamExhibitHistory"
  | "lockTeamExhibitSets"
  | "unlockTeamExhibitSets";

export const TEAM_EXHIBIT_PERMISSIONS: readonly TeamExhibitPermission[] = [
  "viewTeamExhibitSets",
  "createTeamExhibitSets",
  "editTeamExhibitSets",
  "reorderTeamExhibitItems",
  "addTeamRedactions",
  "removeTeamRedactions",
  "addTeamNotes",
  "manageTeamMembers",
  "exportTeamExhibits",
  "archiveTeamExhibitSets",
  "restoreTeamExhibitSets",
  "viewTeamExhibitHistory",
  "lockTeamExhibitSets",
  "unlockTeamExhibitSets",
];

const ALL: readonly TeamExhibitPermission[] = TEAM_EXHIBIT_PERMISSIONS;

/**
 * Role defaults. `partner` receives every exhibit permission (organization
 * billing / unrelated admin functions are not part of this permission set).
 * associate / paralegal get export only when explicitly granted per member.
 */
export const ROLE_DEFAULT_TEAM_PERMISSIONS: Readonly<
  Record<TeamExhibitRole, readonly TeamExhibitPermission[]>
> = {
  firm_admin: ALL,
  partner: ALL,
  attorney: [
    "viewTeamExhibitSets",
    "createTeamExhibitSets",
    "editTeamExhibitSets",
    "reorderTeamExhibitItems",
    "addTeamRedactions",
    "removeTeamRedactions",
    "addTeamNotes",
    "exportTeamExhibits",
    "viewTeamExhibitHistory",
    "archiveTeamExhibitSets",
    "restoreTeamExhibitSets",
    "lockTeamExhibitSets",
    "unlockTeamExhibitSets",
  ],
  associate: [
    "viewTeamExhibitSets",
    "editTeamExhibitSets",
    "reorderTeamExhibitItems",
    "addTeamRedactions",
    "removeTeamRedactions",
    "addTeamNotes",
    "viewTeamExhibitHistory",
  ],
  paralegal: [
    "viewTeamExhibitSets",
    "editTeamExhibitSets",
    "reorderTeamExhibitItems",
    "addTeamRedactions",
    "removeTeamRedactions",
    "addTeamNotes",
    "viewTeamExhibitHistory",
  ],
  readonly_reviewer: ["viewTeamExhibitSets", "viewTeamExhibitHistory"],
};

export function normalizeTeamRole(raw: unknown): TeamExhibitRole {
  const s = String(raw ?? "").trim().toLowerCase();
  if ((TEAM_EXHIBIT_ROLES as readonly string[]).includes(s)) {
    return s as TeamExhibitRole;
  }
  // Legacy AttorneyOrgRole values map to the nearest team role.
  if (s === "staff") return "paralegal";
  if (s === "custodian_reviewer" || s === "legal_content_admin") {
    return "readonly_reviewer";
  }
  return "readonly_reviewer";
}

export function sanitizeTeamPermissions(raw: unknown): TeamExhibitPermission[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamExhibitPermission[] = [];
  for (const item of raw) {
    const k = String(item ?? "").trim();
    if (
      (TEAM_EXHIBIT_PERMISSIONS as readonly string[]).includes(k) &&
      !out.includes(k as TeamExhibitPermission)
    ) {
      out.push(k as TeamExhibitPermission);
    }
  }
  return out;
}

/**
 * Effective permissions = explicit member overrides when present,
 * otherwise the role defaults.
 */
export function effectiveTeamPermissions(params: {
  role: TeamExhibitRole;
  overrides?: unknown;
}): TeamExhibitPermission[] {
  const overrides = sanitizeTeamPermissions(params.overrides);
  if (overrides.length > 0) return overrides;
  return [...ROLE_DEFAULT_TEAM_PERMISSIONS[params.role]];
}

export function hasTeamPermission(
  granted: readonly string[] | null | undefined,
  key: TeamExhibitPermission
): boolean {
  if (!granted || granted.length === 0) return false;
  return granted.includes(key);
}
