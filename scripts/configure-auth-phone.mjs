/**
 * Verify/fix Firebase Auth for web phone sign-in:
 * - authorized domains (parentledger.org)
 * - SMS region allowlist (US)
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json node scripts/configure-auth-phone.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { GoogleAuth } from "../functions/node_modules/google-auth-library/build/src/index.js";

const projectId = "parentledger-prod";
const REQUIRED_DOMAINS = [
  "parentledger.org",
  "www.parentledger.org",
  "parentledger-prod.web.app",
  "parentledger-prod.firebaseapp.com",
  "localhost",
];

const saPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
const auth = new GoogleAuth({
  scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  ...(saPath && existsSync(saPath)
    ? { credentials: JSON.parse(readFileSync(saPath, "utf8")) }
    : {}),
});
const client = await auth.getClient();
const token = (await client.getAccessToken()).token;

const base = `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}/config`;

const getRes = await fetch(base, {
  headers: { Authorization: `Bearer ${token}` },
});
const current = await getRes.json();
if (!getRes.ok) {
  console.error("Failed to read Identity Platform config:", current);
  process.exit(1);
}

console.log("Current authorized domains:", current.authorizedDomains ?? []);
console.log("Current SMS region config:", JSON.stringify(current.smsRegionConfig ?? null, null, 2));

const domains = new Set(current.authorizedDomains ?? []);
for (const d of REQUIRED_DOMAINS) domains.add(d);

const patchBody = {
  authorizedDomains: [...domains],
  smsRegionConfig: {
    allowlistOnly: {
      allowedRegions: ["US"],
    },
  },
  signIn: {
    email: {
      enabled: true,
      passwordRequired: true,
    },
  },
};

const patchRes = await fetch(`${base}?updateMask=authorizedDomains,smsRegionConfig,signIn.email`, {
  method: "PATCH",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(patchBody),
});
const result = await patchRes.json();
if (!patchRes.ok) {
  console.error("Failed to update config:", result);
  process.exit(1);
}

console.log("\nUpdated authorized domains:", result.authorizedDomains);
console.log("Updated SMS region config:", JSON.stringify(result.smsRegionConfig, null, 2));
console.log("\nWeb phone SMS to US numbers should now be allowed.");
