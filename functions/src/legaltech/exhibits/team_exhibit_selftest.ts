/**
 * Phase 3.1 selftest — team roles/permissions, concurrency, locking,
 * versioning helpers. Pure logic only (no Firestore, no network).
 *
 * Run: npm run test:team-exhibits
 */

import {
  assertExpectedVersion,
  assertLockAllowsEdit,
  assertNotArchived,
  changedFieldsBetween,
  computeEventHash,
  normalizeLockState,
  normalizeTeamStatus,
  normalizeVisibility,
} from "./team_exhibit_models";
import {
  effectiveTeamPermissions,
  hasTeamPermission,
  normalizeTeamRole,
  ROLE_DEFAULT_TEAM_PERMISSIONS,
  sanitizeTeamPermissions,
  TEAM_EXHIBIT_PERMISSIONS,
  TeamExhibitPermission,
} from "./team_roles";

let failures = 0;
let passes = 0;

function check(name: string, condition: boolean): void {
  if (condition) {
    passes += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}`);
  }
}

function expectThrows(name: string, fn: () => unknown, codeLike?: string): void {
  try {
    fn();
    failures += 1;
    console.error(`  FAIL ${name} (expected throw)`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (codeLike && !msg.includes(codeLike)) {
      failures += 1;
      console.error(`  FAIL ${name} (message "${msg}" missing "${codeLike}")`);
      return;
    }
    passes += 1;
    console.log(`  ok   ${name}`);
  }
}

console.log("Phase 3.1 team exhibit selftest");

// --- Roles & permissions ---------------------------------------------------
console.log("roles and permissions");

check(
  "firm_admin holds every permission",
  TEAM_EXHIBIT_PERMISSIONS.every((p) =>
    ROLE_DEFAULT_TEAM_PERMISSIONS.firm_admin.includes(p)
  )
);
check(
  "partner holds every exhibit permission",
  TEAM_EXHIBIT_PERMISSIONS.every((p) =>
    ROLE_DEFAULT_TEAM_PERMISSIONS.partner.includes(p)
  )
);
check(
  "attorney can create and export",
  ROLE_DEFAULT_TEAM_PERMISSIONS.attorney.includes("createTeamExhibitSets") &&
    ROLE_DEFAULT_TEAM_PERMISSIONS.attorney.includes("exportTeamExhibits")
);
check(
  "attorney cannot manage firm members by default",
  !ROLE_DEFAULT_TEAM_PERMISSIONS.attorney.includes("manageTeamMembers")
);
check(
  "paralegal can edit and redact but not export by default",
  ROLE_DEFAULT_TEAM_PERMISSIONS.paralegal.includes("editTeamExhibitSets") &&
    ROLE_DEFAULT_TEAM_PERMISSIONS.paralegal.includes("addTeamRedactions") &&
    !ROLE_DEFAULT_TEAM_PERMISSIONS.paralegal.includes("exportTeamExhibits")
);
check(
  "associate cannot create sets by default",
  !ROLE_DEFAULT_TEAM_PERMISSIONS.associate.includes("createTeamExhibitSets")
);
check(
  "readonly_reviewer is view + history only",
  ROLE_DEFAULT_TEAM_PERMISSIONS.readonly_reviewer.length === 2 &&
    ROLE_DEFAULT_TEAM_PERMISSIONS.readonly_reviewer.includes("viewTeamExhibitSets") &&
    ROLE_DEFAULT_TEAM_PERMISSIONS.readonly_reviewer.includes("viewTeamExhibitHistory")
);
check(
  "readonly_reviewer denied edits",
  !hasTeamPermission(
    ROLE_DEFAULT_TEAM_PERMISSIONS.readonly_reviewer,
    "editTeamExhibitSets"
  )
);
check(
  "unknown role degrades to readonly_reviewer",
  normalizeTeamRole("hacker") === "readonly_reviewer"
);
check("legacy staff role maps to paralegal", normalizeTeamRole("staff") === "paralegal");
check(
  "sanitizeTeamPermissions drops unknown keys",
  sanitizeTeamPermissions(["editTeamExhibitSets", "sudo", 42]).length === 1
);
check(
  "explicit overrides win over role defaults",
  effectiveTeamPermissions({
    role: "readonly_reviewer",
    overrides: ["exportTeamExhibits"],
  }).join() === "exportTeamExhibits"
);
check(
  "empty overrides fall back to role defaults",
  effectiveTeamPermissions({ role: "paralegal", overrides: [] }).length ===
    ROLE_DEFAULT_TEAM_PERMISSIONS.paralegal.length
);
check("empty grant denies", !hasTeamPermission([], "viewTeamExhibitSets"));

// --- Normalizers -----------------------------------------------------------
console.log("normalizers");

check("status defaults to draft", normalizeTeamStatus(undefined) === "draft");
check("status accepts archived", normalizeTeamStatus("archived") === "archived");
check("unknown status becomes draft", normalizeTeamStatus("pwned") === "draft");
check("lock defaults to unlocked", normalizeLockState(undefined) === "unlocked");
check("lock accepts export_locked", normalizeLockState("export_locked") === "export_locked");
check("unknown lock becomes unlocked", normalizeLockState("nope") === "unlocked");
check("visibility defaults to team", normalizeVisibility(undefined) === "team");
check("visibility honors private", normalizeVisibility("private") === "private");

// --- Optimistic concurrency -----------------------------------------------
console.log("optimistic concurrency");

const currentSet = {
  version: 7,
  lastEditedByUserId: "attorney_b",
  lastEditedAt: { toMillis: () => 1_700_000_000_000 },
};

check(
  "matching version accepted",
  assertExpectedVersion({ expectedVersion: 7, current: currentSet }) === 7
);
expectThrows(
  "stale version rejected with edit_conflict",
  () => assertExpectedVersion({ expectedVersion: 6, current: currentSet }),
  "edit_conflict"
);
expectThrows(
  "future version rejected",
  () => assertExpectedVersion({ expectedVersion: 9, current: currentSet }),
  "edit_conflict"
);
expectThrows(
  "missing version rejected",
  () => assertExpectedVersion({ expectedVersion: undefined, current: currentSet }),
  "expectedVersion"
);

try {
  assertExpectedVersion({ expectedVersion: 1, current: currentSet });
  failures += 1;
  console.error("  FAIL conflict details expected");
} catch (e) {
  const details = (e as { details?: Record<string, unknown> }).details ?? {};
  check("conflict reports current server version", details["currentVersion"] === 7);
  check("conflict reports last editor", details["lastEditedByUserId"] === "attorney_b");
  check(
    "conflict reports last edit time",
    details["lastEditedAtMillis"] === 1_700_000_000_000
  );
  check("conflict code is edit_conflict", details["code"] === "edit_conflict");
}

// Two users editing the same version: first wins, second is stale.
let serverVersion = 3;
const userAExpected = 3;
const userBExpected = 3;
serverVersion = assertExpectedVersion({
  expectedVersion: userAExpected,
  current: { version: serverVersion },
}) + 1;
expectThrows(
  "second concurrent editor rejected after first commit",
  () =>
    assertExpectedVersion({
      expectedVersion: userBExpected,
      current: { version: serverVersion },
    }),
  "edit_conflict"
);
check("first editor bumped version to 4", serverVersion === 4);

// --- Locking ---------------------------------------------------------------
console.log("locking");

const lockPerms: TeamExhibitPermission[] = ["editTeamExhibitSets", "lockTeamExhibitSets"];
const noLockPerms: TeamExhibitPermission[] = ["editTeamExhibitSets"];

check(
  "unlocked allows edit without override",
  assertLockAllowsEdit({ lockState: "unlocked", permissions: noLockPerms }).overrode ===
    false
);
expectThrows(
  "export lock blocks edit even for lock holders",
  () => assertLockAllowsEdit({ lockState: "export_locked", permissions: lockPerms }),
  "export-locked"
);
expectThrows(
  "soft lock warns before override",
  () => assertLockAllowsEdit({ lockState: "soft_locked", permissions: lockPerms }),
  "Confirm override"
);
expectThrows(
  "soft lock override denied without permission",
  () =>
    assertLockAllowsEdit({
      lockState: "soft_locked",
      permissions: noLockPerms,
      overrideRequested: true,
    }),
  "permission"
);
check(
  "soft lock override recorded for permitted user",
  assertLockAllowsEdit({
    lockState: "soft_locked",
    permissions: lockPerms,
    overrideRequested: true,
  }).overrode === true
);

// --- Archived guard --------------------------------------------------------
console.log("archive guard");
expectThrows(
  "archived set rejects edits",
  () => assertNotArchived({ status: "archived" }),
  "archived"
);
check("draft set passes archive guard", (() => {
  assertNotArchived({ status: "draft" });
  return true;
})());

// --- Diff + hashing --------------------------------------------------------
console.log("diff and hashing");

check(
  "changedFields detects title change",
  changedFieldsBetween({ title: "A" }, { title: "B" }).join() === "title"
);
check(
  "changedFields ignores timestamp churn",
  changedFieldsBetween(
    { title: "A", updatedAt: 1, lastEditedAt: 1 },
    { title: "A", updatedAt: 2, lastEditedAt: 2 }
  ).length === 0
);
check(
  "changedFields is sorted and deduped",
  changedFieldsBetween({ b: 1, a: 1 }, { b: 2, a: 2 }).join() === "a,b"
);
check(
  "event hash is deterministic and key-order independent",
  computeEventHash({ a: 1, b: 2 }) === computeEventHash({ b: 2, a: 1 })
);
check(
  "event hash changes with payload",
  computeEventHash({ a: 1 }) !== computeEventHash({ a: 2 })
);
check("event hash is sha256-prefixed", computeEventHash({ a: 1 }).startsWith("sha256:"));

console.log(`\n${passes} passed, ${failures} failed`);
if (failures > 0) {
  process.exitCode = 1;
}
