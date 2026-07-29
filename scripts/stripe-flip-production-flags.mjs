import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

initializeApp({ projectId: "parentledger-prod" });
const db = getFirestore();
await db.collection("appConfig").doc("featureFlags").set(
  {
    payments_sandbox_enabled: false,
    payments_production_enabled: true,
    updatedBy: "stripe-go-live",
    updatedAt: FieldValue.serverTimestamp(),
  },
  { merge: true }
);
const snap = await db.collection("appConfig").doc("featureFlags").get();
const d = snap.data() ?? {};
console.log(
  JSON.stringify(
    {
      payments_sandbox_enabled: d.payments_sandbox_enabled,
      payments_production_enabled: d.payments_production_enabled,
    },
    null,
    2
  )
);
