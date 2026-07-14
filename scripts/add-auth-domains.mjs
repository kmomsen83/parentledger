/**
 * Add Firebase Auth authorized domains (required for web phone sign-in / reCAPTCHA).
 *
 * Usage:
 *   GOOGLE_APPLICATION_CREDENTIALS=path/to/sa.json node scripts/add-auth-domains.mjs parentledger.org www.parentledger.org
 */
import { readFileSync, existsSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";
import { initializeApp, cert, applicationDefault } from "firebase-admin/app";

const projectId = "parentledger-prod";
const extraDomains = process.argv.slice(2);
if (!extraDomains.length) {
  console.error("Usage: node scripts/add-auth-domains.mjs <domain> [domain2...]");
  process.exit(1);
}

const saPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (saPath && existsSync(saPath)) {
  const json = JSON.parse(readFileSync(saPath, "utf8"));
  initializeApp({ credential: cert(json) });
} else {
  initializeApp({ credential: applicationDefault(), projectId });
}

const auth = new GoogleAuth({
  scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  ...(saPath && existsSync(saPath)
    ? { credentials: JSON.parse(readFileSync(saPath, "utf8")) }
    : {}),
});
const client = await auth.getClient();
const token = (await client.getAccessToken()).token;

const getRes = await fetch(
  `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}/config`,
  { headers: { Authorization: `Bearer ${token}` } }
);
const current = await getRes.json();
if (!getRes.ok) {
  console.error("Failed to read config:", current);
  process.exit(1);
}

const domains = new Set(current.authorizedDomains ?? []);
for (const d of extraDomains) domains.add(d);

const patchRes = await fetch(
  `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}/config?updateMask=authorizedDomains`,
  {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ authorizedDomains: [...domains] }),
  }
);
const result = await patchRes.json();
if (!patchRes.ok) {
  console.error("Failed to update:", result);
  process.exit(1);
}
console.log("Authorized domains:", result.authorizedDomains);
