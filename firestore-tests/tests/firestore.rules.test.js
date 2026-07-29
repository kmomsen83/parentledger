const test = require("node:test");
const assert = require("node:assert/strict");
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
  Timestamp,
} = require("firebase/firestore");

const PROJECT_ID = "parentledger-rules-test";
const RULES_PATH = path.resolve(__dirname, "../../firestore.rules");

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
});

async function seedCase({
  caseId,
  ownerId,
  memberIds,
  includeOwnerUser = true,
}) {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId), {
      ownerId,
      memberIds,
      createdAt: serverTimestamp(),
    });
    for (const uid of memberIds) {
      await setDoc(doc(db, "cases", caseId, "members", uid), {
        userId: uid,
        role: uid === ownerId ? "parent" : "attorney",
        createdAt: serverTimestamp(),
      });
    }
    if (includeOwnerUser) {
      await setDoc(doc(db, "users", ownerId), {
        role: "parent",
        parentType: "mom",
        caseId,
        accessLevel: "free",
        subscriptionTier: "free",
        isPremium: false,
      });
    }
  });
}

test("Unauthorized case access -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({ caseId, ownerId: "owner1", memberIds: ["owner1"] });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "attacker"), {
      role: "parent",
      parentType: "dad",
      caseId: "caseB",
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("attacker").firestore();
  await assertFails(getDoc(doc(db, "cases", caseId)));
});

test("Unauthorized membership write -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({ caseId, ownerId: "owner1", memberIds: ["owner1"] });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "attacker"), {
      role: "parent",
      parentType: "guardian",
      caseId: "caseX",
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("attacker").firestore();
  await assertFails(
    updateDoc(doc(db, "cases", caseId), {
      memberIds: ["owner1", "attacker"],
    })
  );
});

test("Valid invite accept (server-side membership result) -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "invitee1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "invitee1"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("invitee1").firestore();
  await assertSucceeds(getDoc(doc(db, "cases", caseId)));
  await assertSucceeds(getDoc(doc(db, "cases", caseId, "members", "invitee1")));
});

test("Non-member read -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({ caseId, ownerId: "owner1", memberIds: ["owner1"] });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "outsider"), {
      role: "parent",
      parentType: "mom",
      caseId: "otherCase",
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("outsider").firestore();
  await assertFails(getDoc(doc(db, "cases", caseId, "members", "owner1")));
});

// ---------------------------------------------------------------------------
// Regression tests for the 2026-06 audit (case docs, holiday proposals, auth
// bootstrap, attorney legal summaries, ledger-rollback paths).
// ---------------------------------------------------------------------------

test("AuthService.ensureUserExists bootstrap -> PASS", async () => {
  const db = env.authenticatedContext("newUser").firestore();
  await assertSucceeds(
    setDoc(
      doc(db, "users", "newUser"),
      {
        uid: "newUser",
        phone: "+15551234567",
        createdAt: serverTimestamp(),
        isPremium: false,
        onboardingStep: "account_type",
        coparentConnected: false,
        childrenCount: 0,
        role: "parent",
        caseId: null,
        lastLogin: serverTimestamp(),
      },
      { merge: true }
    )
  );
});

test("AuthService bootstrap with role:null -> FAIL (regression guard)", async () => {
  const db = env.authenticatedContext("badRole").firestore();
  await assertFails(
    setDoc(doc(db, "users", "badRole"), {
      uid: "badRole",
      isPremium: false,
      role: null,
      onboardingStep: "account_type",
    })
  );
});

test("Case document upload with role + storagePath -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  const docId = "doc1";
  await assertSucceeds(
    setDoc(doc(db, "cases", caseId, "documents", docId), {
      caseId,
      fileUrl: "https://example.com/file.pdf",
      fileName: "file.pdf",
      uploadedBy: "parent2",
      role: "coparent",
      title: "Court order",
      category: "court_order",
      immutable: true,
      createdAt: serverTimestamp(),
      storagePath: `cases/${caseId}/documents/${docId}/file.pdf`,
    })
  );
});

test("Case document upload missing role -> FAIL (regression guard)", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertFails(
    setDoc(doc(db, "cases", caseId, "documents", "doc1"), {
      caseId,
      fileUrl: "https://example.com/file.pdf",
      fileName: "file.pdf",
      uploadedBy: "parent2",
      title: "Court order",
      category: "court_order",
      immutable: true,
      createdAt: serverTimestamp(),
      storagePath: `cases/${caseId}/documents/doc1/file.pdf`,
    })
  );
});

test("Case document supersede + soft-delete lifecycle -> PASS", async () => {
  const caseId = "caseA";
  const docId = "doc1";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "cases", caseId, "documents", docId), {
      caseId,
      fileUrl: "https://example.com/file.pdf",
      fileName: "file.pdf",
      uploadedBy: "parent2",
      role: "coparent",
      title: "Court order",
      category: "court_order",
      immutable: true,
      createdAt: serverTimestamp(),
      storagePath: `cases/${caseId}/documents/${docId}/file.pdf`,
      superseded: false,
      deleted: false,
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertSucceeds(
    updateDoc(doc(db, "cases", caseId, "documents", docId), {
      superseded: true,
      supersededAt: serverTimestamp(),
      supersededByDocId: "doc2",
    })
  );
  await assertSucceeds(
    updateDoc(doc(db, "cases", caseId, "documents", docId), {
      deleted: true,
      deletedAt: serverTimestamp(),
    })
  );
});

test("Case document update by non-uploader -> FAIL", async () => {
  const caseId = "caseA";
  const docId = "doc1";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "cases", caseId, "documents", docId), {
      caseId,
      fileUrl: "https://example.com/file.pdf",
      fileName: "file.pdf",
      uploadedBy: "owner1",
      role: "coparent",
      title: "Court order",
      category: "court_order",
      immutable: true,
      createdAt: serverTimestamp(),
      storagePath: `cases/${caseId}/documents/${docId}/file.pdf`,
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertFails(
    updateDoc(doc(db, "cases", caseId, "documents", docId), {
      deleted: true,
      deletedAt: serverTimestamp(),
    })
  );
});

test("Holiday proposal create with id -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "owner1"), {
      role: "parent",
      parentType: "mom",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  const proposalId = "hp1";
  await assertSucceeds(
    setDoc(doc(db, "cases", caseId, "holiday_proposals", proposalId), {
      id: proposalId,
      caseId,
      holidayId: "thanksgiving-2026",
      proposedBy: "owner1",
      targetParentId: "parent2",
      newParentId: "owner1",
      message: "Swap?",
      status: "pending",
      createdAt: serverTimestamp(),
    })
  );
});

test("Holiday proposal create missing id -> FAIL (regression guard)", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "owner1"), {
      role: "parent",
      parentType: "mom",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertFails(
    setDoc(doc(db, "cases", caseId, "holiday_proposals", "hp2"), {
      caseId,
      holidayId: "thanksgiving-2026",
      proposedBy: "owner1",
      targetParentId: "parent2",
      newParentId: "owner1",
      status: "pending",
    })
  );
});

test("Attorney brief: counsel linked to case can create legalSummary -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
    includeOwnerUser: true,
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "attorneyA"), {
      role: "attorney",
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "users", "attorneyA", "cases", caseId), {
      caseId,
      linkedAt: serverTimestamp(),
    });
  });
  const db = env.authenticatedContext("attorneyA").firestore();
  await assertSucceeds(
    setDoc(doc(db, "cases", caseId, "legalSummaries", "sum1"), {
      createdBy: "attorneyA",
      createdAt: serverTimestamp(),
      summaryKind: "attorney_brief",
      summaryText: "Sample brief",
    })
  );
});

test("Parent can create their own legalSummary -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(
    setDoc(doc(db, "cases", caseId, "legalSummaries", "sum2"), {
      createdBy: "owner1",
      createdAt: serverTimestamp(),
      summaryKind: "parent_summary",
      summaryText: "Sample parent summary",
    })
  );
});

test("Proposal creator can delete their pending proposal -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "proposals", "p1"), {
      caseId,
      createdBy: "owner1",
      childId: "child1",
      childName: "Test",
      kind: "schedule",
      title: "Sample",
      status: "pending",
      createdAt: serverTimestamp(),
      originalData: {},
      proposedData: {},
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(deleteDoc(doc(db, "proposals", "p1")));
});

test("Proposal creator cannot delete a finalized proposal -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "proposals", "p2"), {
      caseId,
      createdBy: "owner1",
      childId: "child1",
      childName: "Test",
      kind: "schedule",
      title: "Sample",
      status: "finalized",
      createdAt: serverTimestamp(),
      originalData: {},
      proposedData: {},
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertFails(deleteDoc(doc(db, "proposals", "p2")));
});

test("Non-creator cannot delete pending proposal -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "proposals", "p3"), {
      caseId,
      createdBy: "owner1",
      childId: "child1",
      childName: "Test",
      kind: "schedule",
      title: "Sample",
      status: "pending",
      createdAt: serverTimestamp(),
      originalData: {},
      proposedData: {},
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertFails(deleteDoc(doc(db, "proposals", "p3")));
});

test("Exchange creator can delete their exchange row -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId, "exchanges", "ex1"), {
      caseId,
      createdBy: "owner1",
      childId: "child1",
      scheduledTime: Timestamp.fromDate(new Date()),
      type: "pickup",
      locationName: "School",
      address: "School",
      lat: 1.0,
      lng: 2.0,
      status: "scheduled",
      createdAt: serverTimestamp(),
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(
    deleteDoc(doc(db, "cases", caseId, "exchanges", "ex1"))
  );
});

test("Exchange non-creator cannot delete -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "cases", caseId, "exchanges", "ex2"), {
      caseId,
      createdBy: "owner1",
      childId: "child1",
      scheduledTime: Timestamp.fromDate(new Date()),
      type: "pickup",
      locationName: "School",
      address: "School",
      lat: 1.0,
      lng: 2.0,
      status: "scheduled",
      createdAt: serverTimestamp(),
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertFails(deleteDoc(doc(db, "cases", caseId, "exchanges", "ex2")));
});

test("Exchange check-in author can delete their row -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId, "exchange_checkins", "ck1"), {
      userId: "owner1",
      deviceTimestamp: Timestamp.fromDate(new Date()),
      verificationStatus: "verified",
      hash: "abc",
      createdAt: serverTimestamp(),
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(
    deleteDoc(doc(db, "cases", caseId, "exchange_checkins", "ck1"))
  );
});

test("legalSummary creator can delete their summary -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId, "legalSummaries", "ls1"), {
      createdBy: "owner1",
      createdAt: serverTimestamp(),
      summaryKind: "parent_summary",
      summaryText: "Test",
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(
    deleteDoc(doc(db, "cases", caseId, "legalSummaries", "ls1"))
  );
});

test("Finance expense timeline is client-immutable -> FAIL create", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId, "expenses", "e1"), {
      amount: 10,
      description: "Test",
      paid: false,
      status: "unpaid",
      createdBy: "owner1",
      createdAt: serverTimestamp(),
      schemaVersion: 1,
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertFails(
    setDoc(doc(db, "cases", caseId, "expenses", "e1", "timeline", "t1"), {
      eventType: "expense_draft_created",
      actorUserId: "owner1",
    })
  );
});

test("Finance expense documents readable by member -> PASS", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1", "parent2"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "parent2"), {
      role: "parent",
      parentType: "dad",
      caseId,
      accessLevel: "free",
      subscriptionTier: "free",
      isPremium: false,
    });
    await setDoc(doc(db, "cases", caseId, "expenses", "e1"), {
      amount: 10,
      description: "Test",
      paid: false,
      status: "unpaid",
      createdBy: "owner1",
      createdAt: serverTimestamp(),
      schemaVersion: 1,
    });
    await setDoc(doc(db, "cases", caseId, "expenses", "e1", "documents", "d1"), {
      kind: "receipt",
      storagePath: "cases/caseA/expenses/e1/documents/d1.pdf",
      contentType: "application/pdf",
      uploadedByUserId: "owner1",
      isOriginalEvidence: true,
    });
  });
  const db = env.authenticatedContext("parent2").firestore();
  await assertSucceeds(
    getDoc(doc(db, "cases", caseId, "expenses", "e1", "documents", "d1"))
  );
});

test("Finance expense documents client create -> FAIL", async () => {
  const caseId = "caseA";
  await seedCase({
    caseId,
    ownerId: "owner1",
    memberIds: ["owner1"],
  });
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "cases", caseId, "expenses", "e1"), {
      amount: 10,
      description: "Test",
      paid: false,
      status: "unpaid",
      createdBy: "owner1",
      createdAt: serverTimestamp(),
      schemaVersion: 1,
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertFails(
    setDoc(doc(db, "cases", caseId, "expenses", "e1", "documents", "d2"), {
      kind: "receipt",
      storagePath: "x",
      contentType: "application/pdf",
      uploadedByUserId: "owner1",
    })
  );
});

test("appConfig featureFlags readable when signed in -> PASS", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "appConfig", "featureFlags"), {
      financial_expenses_enabled: false,
    });
  });
  const db = env.authenticatedContext("owner1").firestore();
  await assertSucceeds(getDoc(doc(db, "appConfig", "featureFlags")));
});

test("appConfig featureFlags client write -> FAIL", async () => {
  const db = env.authenticatedContext("owner1").firestore();
  await assertFails(
    setDoc(doc(db, "appConfig", "featureFlags"), {
      financial_expenses_enabled: true,
    })
  );
});

test("attorneyClientInvitations client create -> FAIL", async () => {
  const db = env.authenticatedContext("attorney1").firestore();
  await assertFails(
    setDoc(doc(db, "attorneyClientInvitations", "inv1"), {
      attorneyUserId: "attorney1",
      intendedClientEmail: "parent@example.com",
      accessStatus: "pendingClientApproval",
    })
  );
});

test("attorneyClientInvitations attorney read own -> PASS", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "attorneyClientInvitations", "inv1"), {
      attorneyUserId: "attorney1",
      intendedClientEmail: "parent@example.com",
      accessStatus: "pendingClientApproval",
      clientUserId: null,
    });
  });
  const db = env.authenticatedContext("attorney1").firestore();
  await assertSucceeds(getDoc(doc(db, "attorneyClientInvitations", "inv1")));
});

test("attorneyClientInvitations other attorney read -> FAIL", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "attorneyClientInvitations", "inv1"), {
      attorneyUserId: "attorney1",
      intendedClientEmail: "parent@example.com",
      accessStatus: "pendingClientApproval",
    });
  });
  const db = env.authenticatedContext("attorney2").firestore();
  await assertFails(getDoc(doc(db, "attorneyClientInvitations", "inv1")));
});

test("attorneyClientInvitations parent email match read -> PASS", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "attorneyClientInvitations", "inv1"), {
      attorneyUserId: "attorney1",
      intendedClientEmail: "parent@example.com",
      accessStatus: "pendingClientApproval",
    });
  });
  const db = env
    .authenticatedContext("parent1", { email: "parent@example.com" })
    .firestore();
  await assertSucceeds(getDoc(doc(db, "attorneyClientInvitations", "inv1")));
});

test("attorneyAccess client write -> FAIL", async () => {
  const db = env.authenticatedContext("attorney1").firestore();
  await assertFails(
    setDoc(doc(db, "attorneyAccess", "attorney1_caseA"), {
      attorneyUserId: "attorney1",
      clientUserId: "parent1",
      familyId: "caseA",
      accessStatus: "active",
    })
  );
});

test("attorneyAccess attorney read own -> PASS", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "attorneyAccess", "attorney1_caseA"), {
      attorneyUserId: "attorney1",
      clientUserId: "parent1",
      familyId: "caseA",
      accessStatus: "active",
      legalStaffUserIds: [],
    });
  });
  const db = env.authenticatedContext("attorney1").firestore();
  await assertSucceeds(getDoc(doc(db, "attorneyAccess", "attorney1_caseA")));
});

test("auditEvents client write -> FAIL", async () => {
  const db = env.authenticatedContext("attorney1").firestore();
  await assertFails(
    setDoc(doc(db, "auditEvents", "e1"), {
      event: "attorney_login",
      actorUserId: "attorney1",
    })
  );
});

test("attorney cannot self-set verificationStatus approved -> FAIL", async () => {
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "attorney1"), {
      role: "attorney",
      accountType: "attorney",
      accessLevel: "attorney",
      subscriptionTier: "attorney_pro",
      isPremium: false,
      verificationStatus: "pending",
    });
  });
  const db = env.authenticatedContext("attorney1").firestore();
  await assertFails(
    updateDoc(doc(db, "users", "attorney1"), {
      verificationStatus: "approved",
    })
  );
});

