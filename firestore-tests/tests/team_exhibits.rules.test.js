/**
 * Phase 3.1 — team-shared attorney exhibit workspace security rules.
 *
 * Verifies firm scoping, matter scoping, granular permissions, private-set
 * isolation, parent denial, cross-firm denial, and append-only enforcement.
 */
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  addDoc,
  serverTimestamp,
} = require("firebase/firestore");

const PROJECT_ID = "parentledger-team-exhibits-test";
const RULES_PATH = path.resolve(__dirname, "../../firestore.rules");

const CASE_A = "caseA";
const CASE_B = "caseB";
const ORG_1 = "org1";
const ORG_2 = "org2";
const SET_TEAM = "setTeam";
const SET_PRIVATE = "setPrivate";

const PARENT = "parentUser";
const ADMIN = "firmAdminUser"; // org1, firm_admin, caseA
const PARALEGAL = "paralegalUser"; // org1, paralegal, caseA
const REVIEWER = "reviewerUser"; // org1, readonly_reviewer, caseA
const WRONG_MATTER = "wrongMatterUser"; // org1 member, only caseB
const REVOKED = "revokedUser"; // org1, disabled membership
const EXPIRED = "expiredUser"; // org1 active, matter access revoked
const OTHER_FIRM = "otherFirmUser"; // org2, caseA linked
const NO_VIEW = "noViewUser"; // org1, permissions override without view

let env;

function setPath(orgId, caseId, setId) {
  return ["attorneyOrganizations", orgId, "matters", caseId, "exhibitSets", setId];
}

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, "utf8"),
      host: "127.0.0.1",
      port: 8080,
    },
  });
});

test.after(async () => {
  await env.cleanup();
});

test.beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    for (const caseId of [CASE_A, CASE_B]) {
      await setDoc(doc(db, "cases", caseId), {
        ownerId: PARENT,
        memberIds: [PARENT],
        createdAt: serverTimestamp(),
      });
    }

    await setDoc(doc(db, "users", PARENT), { role: "parent", caseId: CASE_A });

    const members = [
      [ADMIN, "firm_admin", "active", ORG_1, [CASE_A], null],
      [PARALEGAL, "paralegal", "active", ORG_1, [CASE_A], null],
      [REVIEWER, "readonly_reviewer", "active", ORG_1, [CASE_A], null],
      [WRONG_MATTER, "attorney", "active", ORG_1, [CASE_B], null],
      [REVOKED, "attorney", "disabled", ORG_1, [CASE_A], null],
      [EXPIRED, "attorney", "active", ORG_1, [CASE_A], "revoked"],
      [OTHER_FIRM, "firm_admin", "active", ORG_2, [CASE_A], null],
      [NO_VIEW, "attorney", "active", ORG_1, [CASE_A], null],
    ];

    for (const orgId of [ORG_1, ORG_2]) {
      await setDoc(doc(db, "attorneyOrganizations", orgId), {
        organizationId: orgId,
        displayName: orgId,
        status: "active",
      });
    }

    for (const [uid, role, status, orgId, caseIds, accessStatus] of members) {
      await setDoc(doc(db, "users", uid), {
        role: "attorney",
        organizationId: orgId,
      });
      await setDoc(doc(db, "attorneyOrganizations", orgId, "members", uid), {
        userId: uid,
        organizationId: orgId,
        role,
        status,
        // Explicit override with no view permission for NO_VIEW.
        teamPermissions: uid === NO_VIEW ? ["addTeamNotes"] : [],
      });
      for (const caseId of caseIds) {
        await setDoc(doc(db, "users", uid, "cases", caseId), {
          caseId,
          accessStatus: accessStatus ?? "active",
        });
      }
    }

    await setDoc(doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM)), {
      exhibitSetId: SET_TEAM,
      organizationId: ORG_1,
      caseId: CASE_A,
      title: "Team set",
      visibility: "team",
      status: "draft",
      lockState: "unlocked",
      ownerUserId: ADMIN,
      collaboratorUserIds: [ADMIN],
      version: 1,
    });
    await setDoc(doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM), "items", "item1"), {
      itemId: "item1",
      exhibitSetId: SET_TEAM,
      recordType: "message",
      recordId: "msg1",
      sortIndex: 0,
    });
    await setDoc(
      doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM), "redactions", "red1"),
      { redactionId: "red1", targetId: "msg1", mode: "textSpans" }
    );
    await setDoc(doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM), "versions", "v1"), {
      versionId: "v1",
      exhibitSetId: SET_TEAM,
      version: 1,
    });
    await setDoc(
      doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM), "activity", "a1"),
      { activityId: "a1", exhibitSetId: SET_TEAM, eventType: "team_exhibit_set_created" }
    );
    await setDoc(
      doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM), "idempotency", "k1"),
      { idempotencyKey: "k1", result: {} }
    );

    // Private set owned by ADMIN, not shared.
    await setDoc(doc(db, ...setPath(ORG_1, CASE_A, SET_PRIVATE)), {
      exhibitSetId: SET_PRIVATE,
      organizationId: ORG_1,
      caseId: CASE_A,
      title: "Private set",
      visibility: "private",
      status: "draft",
      lockState: "unlocked",
      ownerUserId: ADMIN,
      collaboratorUserIds: [ADMIN],
      version: 1,
    });
  });
});

function as(uid) {
  return env.authenticatedContext(uid).firestore();
}

// --- Authorization ---------------------------------------------------------

test("same firm, same matter: firm_admin reads team set", async () => {
  await assertSucceeds(getDoc(doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM))));
});

test("same firm, same matter: paralegal reads team set", async () => {
  await assertSucceeds(
    getDoc(doc(as(PARALEGAL), ...setPath(ORG_1, CASE_A, SET_TEAM)))
  );
});

test("same firm, wrong matter is denied", async () => {
  await assertFails(
    getDoc(doc(as(WRONG_MATTER), ...setPath(ORG_1, CASE_A, SET_TEAM)))
  );
});

test("wrong firm is denied", async () => {
  await assertFails(
    getDoc(doc(as(OTHER_FIRM), ...setPath(ORG_1, CASE_A, SET_TEAM)))
  );
});

test("revoked firm member is denied immediately", async () => {
  await assertFails(getDoc(doc(as(REVOKED), ...setPath(ORG_1, CASE_A, SET_TEAM))));
});

test("expired matter access is denied", async () => {
  await assertFails(getDoc(doc(as(EXPIRED), ...setPath(ORG_1, CASE_A, SET_TEAM))));
});

test("member without viewTeamExhibitSets override is denied", async () => {
  await assertFails(getDoc(doc(as(NO_VIEW), ...setPath(ORG_1, CASE_A, SET_TEAM))));
});

test("parent cannot read team work product", async () => {
  await assertFails(getDoc(doc(as(PARENT), ...setPath(ORG_1, CASE_A, SET_TEAM))));
  await assertFails(
    getDoc(doc(as(PARENT), ...setPath(ORG_1, CASE_A, SET_TEAM), "items", "item1"))
  );
  await assertFails(
    getDoc(
      doc(as(PARENT), ...setPath(ORG_1, CASE_A, SET_TEAM), "redactions", "red1")
    )
  );
  await assertFails(
    getDoc(doc(as(PARENT), ...setPath(ORG_1, CASE_A, SET_TEAM), "versions", "v1"))
  );
  await assertFails(
    getDoc(doc(as(PARENT), ...setPath(ORG_1, CASE_A, SET_TEAM), "activity", "a1"))
  );
});

test("unauthenticated access is denied", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, ...setPath(ORG_1, CASE_A, SET_TEAM))));
});

// --- Private set isolation -------------------------------------------------

test("private set readable by owner only", async () => {
  await assertSucceeds(
    getDoc(doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_PRIVATE)))
  );
  await assertFails(
    getDoc(doc(as(PARALEGAL), ...setPath(ORG_1, CASE_A, SET_PRIVATE)))
  );
});

test("private set children hidden from other firm members", async () => {
  await assertFails(
    getDoc(
      doc(as(PARALEGAL), ...setPath(ORG_1, CASE_A, SET_PRIVATE), "items", "any")
    )
  );
});

// --- Child collections -----------------------------------------------------

test("items and redactions readable by authorized member", async () => {
  await assertSucceeds(
    getDoc(doc(as(PARALEGAL), ...setPath(ORG_1, CASE_A, SET_TEAM), "items", "item1"))
  );
  await assertSucceeds(
    getDoc(
      doc(as(PARALEGAL), ...setPath(ORG_1, CASE_A, SET_TEAM), "redactions", "red1")
    )
  );
});

test("history requires viewTeamExhibitHistory", async () => {
  await assertSucceeds(
    getDoc(doc(as(REVIEWER), ...setPath(ORG_1, CASE_A, SET_TEAM), "versions", "v1"))
  );
  await assertSucceeds(
    getDoc(doc(as(REVIEWER), ...setPath(ORG_1, CASE_A, SET_TEAM), "activity", "a1"))
  );
});

test("idempotency cache is never client-readable", async () => {
  await assertFails(
    getDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "idempotency", "k1")
    )
  );
});

// --- Append-only / server-only writes -------------------------------------

test("clients cannot create or mutate team exhibit sets", async () => {
  await assertFails(
    setDoc(doc(as(ADMIN), ...setPath(ORG_1, CASE_A, "hacked")), {
      title: "nope",
      visibility: "team",
    })
  );
  await assertFails(
    updateDoc(doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM)), {
      title: "tampered",
    })
  );
  await assertFails(
    deleteDoc(doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM)))
  );
});

test("clients cannot write items or redaction overlays", async () => {
  await assertFails(
    setDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "items", "hacked"),
      { recordType: "message", recordId: "msg9" }
    )
  );
  await assertFails(
    setDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "redactions", "hacked"),
      { targetId: "msg1", mode: "fullRecord" }
    )
  );
});

test("clients cannot write version history", async () => {
  await assertFails(
    addDoc(
      collection(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "versions"),
      { version: 99 }
    )
  );
  await assertFails(
    updateDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "versions", "v1"),
      { version: 99 }
    )
  );
  await assertFails(
    deleteDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "versions", "v1")
    )
  );
});

test("clients cannot write activity or audit history", async () => {
  await assertFails(
    addDoc(
      collection(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "activity"),
      { eventType: "forged" }
    )
  );
  await assertFails(
    deleteDoc(
      doc(as(ADMIN), ...setPath(ORG_1, CASE_A, SET_TEAM), "activity", "a1")
    )
  );
  await assertFails(
    addDoc(collection(as(ADMIN), "auditEvents"), { eventType: "forged" })
  );
});

// --- Organization docs -----------------------------------------------------

test("organization doc readable by active member only", async () => {
  await assertSucceeds(getDoc(doc(as(ADMIN), "attorneyOrganizations", ORG_1)));
  await assertFails(getDoc(doc(as(OTHER_FIRM), "attorneyOrganizations", ORG_1)));
  await assertFails(getDoc(doc(as(PARENT), "attorneyOrganizations", ORG_1)));
});

test("membership rows are readable by self and firm, never client-written", async () => {
  await assertSucceeds(
    getDoc(doc(as(REVOKED), "attorneyOrganizations", ORG_1, "members", REVOKED))
  );
  await assertSucceeds(
    getDoc(doc(as(ADMIN), "attorneyOrganizations", ORG_1, "members", PARALEGAL))
  );
  await assertFails(
    getDoc(doc(as(OTHER_FIRM), "attorneyOrganizations", ORG_1, "members", ADMIN))
  );
  await assertFails(
    setDoc(doc(as(ADMIN), "attorneyOrganizations", ORG_1, "members", "intruder"), {
      role: "firm_admin",
      status: "active",
    })
  );
  await assertFails(
    updateDoc(doc(as(PARALEGAL), "attorneyOrganizations", ORG_1, "members", PARALEGAL), {
      role: "firm_admin",
    })
  );
});

// --- Legacy private paths remain intact -----------------------------------

test("legacy private exhibit sets remain owner-readable and server-written", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "users", ADMIN, "attorneyExhibitSets", "legacy1"),
      { caseId: CASE_A, title: "Legacy", createdAt: serverTimestamp() }
    );
  });
  await assertSucceeds(
    getDoc(doc(as(ADMIN), "users", ADMIN, "attorneyExhibitSets", "legacy1"))
  );
  await assertFails(
    getDoc(doc(as(PARALEGAL), "users", ADMIN, "attorneyExhibitSets", "legacy1"))
  );
  await assertFails(
    updateDoc(doc(as(ADMIN), "users", ADMIN, "attorneyExhibitSets", "legacy1"), {
      title: "tampered",
    })
  );
});
