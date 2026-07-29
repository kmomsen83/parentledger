/**
 * Attorney → client one-way messaging security rules.
 */
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc, deleteDoc } = require("firebase/firestore");

const PROJECT_ID = "parentledger-attorney-messages-test";
const RULES_PATH = path.resolve(__dirname, "../../firestore.rules");

const ATTY = "attorneyUser";
const CLIENT = "clientUser";
const STRANGER = "strangerUser";
const CASE_A = "caseA";
const MSG_SENT = "msgSent";
const MSG_DRAFT = "msgDraft";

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
    await setDoc(doc(db, "users", ATTY), { role: "attorney", accountStatus: "active" });
    await setDoc(doc(db, "users", CLIENT), { role: "parent", caseId: CASE_A });
    await setDoc(doc(db, "users", STRANGER), { role: "parent" });
    await setDoc(doc(db, "cases", CASE_A), {
      ownerId: CLIENT,
      memberIds: [CLIENT, ATTY],
      parents: [CLIENT],
    });
    await setDoc(doc(db, "users", ATTY, "cases", CASE_A), {
      caseId: CASE_A,
      clientUserId: CLIENT,
      status: "active",
      accessStatus: "active",
      role: "attorney",
    });
    await setDoc(doc(db, "attorney_messages", MSG_SENT), {
      id: MSG_SENT,
      attorneyId: ATTY,
      clientId: CLIENT,
      caseId: CASE_A,
      subject: "Hello",
      body: "Body",
      status: "delivered",
      priority: "urgent",
      urgentActive: true,
      isArchived: false,
    });
    await setDoc(doc(db, "attorney_messages", MSG_DRAFT), {
      id: MSG_DRAFT,
      attorneyId: ATTY,
      clientId: CLIENT,
      caseId: CASE_A,
      subject: "Draft",
      body: "Secret",
      status: "draft",
      priority: "normal",
      urgentActive: false,
      isArchived: false,
    });
  });
});

test("attorney can read own sent message", async () => {
  const db = env.authenticatedContext(ATTY).firestore();
  await assertSucceeds(getDoc(doc(db, "attorney_messages", MSG_SENT)));
});

test("attorney can read own draft", async () => {
  const db = env.authenticatedContext(ATTY).firestore();
  await assertSucceeds(getDoc(doc(db, "attorney_messages", MSG_DRAFT)));
});

test("client can read delivered message", async () => {
  const db = env.authenticatedContext(CLIENT).firestore();
  await assertSucceeds(getDoc(doc(db, "attorney_messages", MSG_SENT)));
});

test("client cannot read draft", async () => {
  const db = env.authenticatedContext(CLIENT).firestore();
  await assertFails(getDoc(doc(db, "attorney_messages", MSG_DRAFT)));
});

test("stranger cannot read message", async () => {
  const db = env.authenticatedContext(STRANGER).firestore();
  await assertFails(getDoc(doc(db, "attorney_messages", MSG_SENT)));
});

test("client cannot update message (no reply / mark-read via client write)", async () => {
  const db = env.authenticatedContext(CLIENT).firestore();
  await assertFails(
    updateDoc(doc(db, "attorney_messages", MSG_SENT), {
      body: "I reply",
      status: "read",
    })
  );
});

test("client cannot delete message", async () => {
  const db = env.authenticatedContext(CLIENT).firestore();
  await assertFails(deleteDoc(doc(db, "attorney_messages", MSG_SENT)));
});

test("attorney cannot client-write create (CF only)", async () => {
  const db = env.authenticatedContext(ATTY).firestore();
  await assertFails(
    setDoc(doc(db, "attorney_messages", "newMsg"), {
      attorneyId: ATTY,
      clientId: CLIENT,
      caseId: CASE_A,
      status: "draft",
      subject: "x",
      body: "y",
    })
  );
});

test("unauthenticated denied", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "attorney_messages", MSG_SENT)));
});
