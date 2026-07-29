/**
 * Phase 4 — Attorney Analytics + Decision Log security rules.
 *
 * Verifies that private attorney work product (decision logs, entries,
 * strategy notes, generated analytics reports) is:
 *   - readable only by the owning attorney account,
 *   - denied to a co-parent on the same matter,
 *   - denied to a different attorney with access to the same matter
 *     ("cross-firm" / non-owner counsel), and
 *   - never client-writable (callables only).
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
  addDoc,
  collection,
  serverTimestamp,
} = require("firebase/firestore");

const PROJECT_ID = "parentledger-attorney-analytics-test";
const RULES_PATH = path.resolve(__dirname, "../../firestore.rules");

const CASE_A = "caseA";

const PARENT = "parentUser";
const ATTORNEY_A = "attorneyA"; // owns the private work product below
const ATTORNEY_B = "attorneyB"; // different counsel, also linked to caseA

let env;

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

    await setDoc(doc(db, "cases", CASE_A), {
      ownerId: PARENT,
      memberIds: [PARENT],
      createdAt: serverTimestamp(),
    });
    await setDoc(doc(db, "users", PARENT), { role: "parent", caseId: CASE_A });

    for (const uid of [ATTORNEY_A, ATTORNEY_B]) {
      await setDoc(doc(db, "users", uid), { role: "attorney" });
      await setDoc(doc(db, "users", uid, "cases", CASE_A), {
        caseId: CASE_A,
        accessStatus: "active",
      });
    }

    await setDoc(
      doc(db, "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"),
      {
        decisionLogId: "log1",
        caseId: CASE_A,
        ownerUserId: ATTORNEY_A,
        title: "Custody decision",
        category: "custody",
        status: "open",
        entryCount: 1,
      }
    );
    await setDoc(
      doc(
        db,
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      ),
      {
        entryId: "entry1",
        decisionLogId: "log1",
        caseId: CASE_A,
        entryType: "initial",
        body: "Initial reasoning",
      }
    );
    await setDoc(
      doc(db, "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"),
      {
        strategyNoteId: "note1",
        caseId: CASE_A,
        ownerUserId: ATTORNEY_A,
        title: "Strategy note",
        body: "Private strategy body",
      }
    );
    await setDoc(
      doc(db, "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"),
      {
        reportId: "report1",
        caseId: CASE_A,
        ownerUserId: ATTORNEY_A,
        schemaVersion: "attorney-analytics-report-v1",
      }
    );
  });
});

function as(uid) {
  return env.authenticatedContext(uid).firestore();
}

// --- Owner access ------------------------------------------------------------

test("owning attorney reads their own decision log, entries, notes, and report", async () => {
  await assertSucceeds(
    getDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"))
  );
  await assertSucceeds(
    getDoc(
      doc(
        as(ATTORNEY_A),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      )
    )
  );
  await assertSucceeds(
    getDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"))
  );
  await assertSucceeds(
    getDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"))
  );
});

// --- Parent denial -------------------------------------------------------------

test("parent on the same matter cannot read attorney work product", async () => {
  await assertFails(
    getDoc(doc(as(PARENT), "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"))
  );
  await assertFails(
    getDoc(
      doc(
        as(PARENT),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      )
    )
  );
  await assertFails(
    getDoc(doc(as(PARENT), "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"))
  );
  await assertFails(
    getDoc(doc(as(PARENT), "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"))
  );
});

// --- Cross-attorney (different counsel, same matter) denial --------------------

test("a different attorney linked to the same matter cannot read attorney A's private work product", async () => {
  await assertFails(
    getDoc(doc(as(ATTORNEY_B), "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"))
  );
  await assertFails(
    getDoc(
      doc(
        as(ATTORNEY_B),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      )
    )
  );
  await assertFails(
    getDoc(doc(as(ATTORNEY_B), "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"))
  );
  await assertFails(
    getDoc(doc(as(ATTORNEY_B), "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"))
  );
});

// --- Unauthenticated denial ------------------------------------------------------

test("unauthenticated access is denied", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "users", ATTORNEY_A, "attorneyDecisionLogs", "log1")));
  await assertFails(getDoc(doc(db, "users", ATTORNEY_A, "attorneyStrategyNotes", "note1")));
  await assertFails(
    getDoc(doc(db, "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"))
  );
});

// --- Server-only writes ------------------------------------------------------------

test("clients cannot create, update, or delete decision logs", async () => {
  await assertFails(
    setDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyDecisionLogs", "hacked"), {
      caseId: CASE_A,
      title: "Forged",
    })
  );
  await assertFails(
    updateDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"), {
      title: "Tampered",
    })
  );
  await assertFails(
    deleteDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyDecisionLogs", "log1"))
  );
});

test("clients cannot write decision log entries (append-only via callables)", async () => {
  await assertFails(
    addDoc(
      collection(
        as(ATTORNEY_A),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries"
      ),
      { body: "forged entry" }
    )
  );
  await assertFails(
    updateDoc(
      doc(
        as(ATTORNEY_A),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      ),
      { body: "tampered" }
    )
  );
  await assertFails(
    deleteDoc(
      doc(
        as(ATTORNEY_A),
        "users",
        ATTORNEY_A,
        "attorneyDecisionLogs",
        "log1",
        "entries",
        "entry1"
      )
    )
  );
});

test("clients cannot write strategy notes or analytics reports", async () => {
  await assertFails(
    setDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyStrategyNotes", "hacked"), {
      caseId: CASE_A,
      title: "Forged",
    })
  );
  await assertFails(
    updateDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"), {
      title: "Tampered",
    })
  );
  await assertFails(
    deleteDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyStrategyNotes", "note1"))
  );
  await assertFails(
    setDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyAnalyticsReports", "hacked"), {
      caseId: CASE_A,
    })
  );
  await assertFails(
    deleteDoc(doc(as(ATTORNEY_A), "users", ATTORNEY_A, "attorneyAnalyticsReports", "report1"))
  );
});
