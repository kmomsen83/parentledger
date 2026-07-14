import type { Role } from "@prisma/client";

export type Permission =
  | "manageUsers"
  | "inviteUsers"
  | "manageBilling"
  | "manageApiSettings"
  | "manageBrand"
  | "manageTemplates"
  | "viewAuditLogs"
  | "createProjects"
  | "editProjects"
  | "deleteProjects"
  | "uploadMedia"
  | "deleteMedia"
  | "generateScripts"
  | "generateVoiceovers"
  | "renderAds"
  | "exportVideos"
  | "viewProjects"
  | "downloadExports"
  | "manageSecurity";

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  OWNER: new Set([
    "manageUsers",
    "inviteUsers",
    "manageBilling",
    "manageApiSettings",
    "manageBrand",
    "manageTemplates",
    "viewAuditLogs",
    "createProjects",
    "editProjects",
    "deleteProjects",
    "uploadMedia",
    "deleteMedia",
    "generateScripts",
    "generateVoiceovers",
    "renderAds",
    "exportVideos",
    "viewProjects",
    "downloadExports",
    "manageSecurity",
  ]),
  ADMIN: new Set([
    "inviteUsers",
    "manageBrand",
    "manageTemplates",
    "createProjects",
    "editProjects",
    "deleteProjects",
    "uploadMedia",
    "deleteMedia",
    "generateScripts",
    "generateVoiceovers",
    "renderAds",
    "exportVideos",
    "viewProjects",
    "downloadExports",
  ]),
  EDITOR: new Set([
    "createProjects",
    "editProjects",
    "uploadMedia",
    "generateScripts",
    "generateVoiceovers",
    "renderAds",
    "exportVideos",
    "viewProjects",
    "downloadExports",
  ]),
  VIEWER: new Set(["viewProjects", "downloadExports"]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new Error(`Forbidden: missing permission ${permission}`);
  }
}

export function canInviteRole(actorRole: Role, targetRole: Role): boolean {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "EDITOR" || targetRole === "VIEWER";
  return false;
}

export function canModifyUser(actorRole: Role, targetRole: Role): boolean {
  if (targetRole === "OWNER") return false;
  if (actorRole === "OWNER") return true;
  if (actorRole === "ADMIN") return targetRole === "EDITOR" || targetRole === "VIEWER";
  return false;
}

export const INVITABLE_ROLES: Role[] = ["ADMIN", "EDITOR", "VIEWER"];
