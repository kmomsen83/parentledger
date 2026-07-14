/**
 * Grant or revoke Firebase Auth admin custom claim.
 *
 * Usage (from functions/):
 *   node scripts/set-admin-claim.mjs <uid> [--revoke]
 *
 * Credentials: Application Default Credentials (Cloud Shell / gcloud) or
 * GOOGLE_APPLICATION_CREDENTIALS pointing at a service account JSON key.
 */
import { initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { readFileSync, existsSync } from "node:fs";

const uid = process.argv[2];
const revoke = process.argv.includes("--revoke");

if (!uid) {
  console.error("Usage: node scripts/set-admin-claim.mjs <uid> [--revoke]");
  process.exit(1);
}

const saPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (saPath && existsSync(saPath)) {
  const json = JSON.parse(readFileSync(saPath, "utf8"));
  initializeApp({ credential: cert(json) });
} else {
  initializeApp({ credential: applicationDefault(), projectId: "parentledger-prod" });
}

const auth = getAuth();
await auth.setCustomUserClaims(uid, revoke ? {} : { admin: true });
const user = await auth.getUser(uid);
console.log(
  revoke
    ? `Revoked admin claim for ${uid}`
    : `Granted admin claim to ${uid} (${user.phoneNumber || user.email || "no contact"})`
);
console.log("Custom claims:", user.customClaims);
