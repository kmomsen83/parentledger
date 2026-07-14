/** Prints current Identity Platform sign-in config (email, phone, domains). */
import { GoogleAuth } from "../functions/node_modules/google-auth-library/build/src/index.js";

const projectId = "parentledger-prod";
const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
const client = await auth.getClient();
const token = (await client.getAccessToken()).token;

const res = await fetch(
  `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}/config`,
  { headers: { Authorization: `Bearer ${token}` } }
);
const cfg = await res.json();
if (!res.ok) {
  console.error("Failed:", cfg);
  process.exit(1);
}
console.log("signIn:", JSON.stringify(cfg.signIn ?? null, null, 2));
console.log("authorizedDomains:", cfg.authorizedDomains);
console.log("smsRegionConfig:", JSON.stringify(cfg.smsRegionConfig ?? null));
