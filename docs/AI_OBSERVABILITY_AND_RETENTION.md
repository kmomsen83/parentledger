# AI Observability & Retention

**Product brand (user-facing):** Ryno · Powered by MGE AI  
**Internal provider (temporary):** Gemini via Google Generative AI API (`gemini` provider adapter)  
**Architecture:** UI → RynoService → `MgeAiOrchestrator` → `AiProvider` → GeminiProvider  

Users never see provider names, model IDs, token counts, or raw provider errors.

---

## Collections

| Collection | Purpose | Client access |
|------------|---------|---------------|
| `aiRequests/{id}` | Per-request metadata (no prompts/responses by default) | Requester read-only |
| `aiRequests/{id}/events` | Stage timeline | Requester read-only |
| `aiFeedback/{id}` | Helpful / not helpful ratings | Requester read-only |
| `aiPricingConfigurations/{id}` | Token pricing (admin-managed) | CF / Admin SDK only |
| `aiMetricsDaily/{date_provider_feature}` | Aggregates for ops dashboard | CF / Admin SDK only |
| `aiExperiments/{id}` | Future A/B provider experiments | CF / Admin SDK only |
| `aiDiagnosticSessions/{id}` | Short-lived admin diagnostic mode | CF / Admin SDK only |

Private operational AI data is **never** stored in parent-readable family collections.

---

## What is logged (default)

- Request IDs, feature type, operation type  
- Provider + model (internal only)  
- Routing reason (controlled enum)  
- Latency, token counts, estimated cost (micros)  
- Status, safe error category/code  
- Citation / retrieval counts, validation flags  
- Role, familyId reference, platform, environment  

## What is NOT logged (default)

- Full prompts or model responses  
- Message bodies, receipts, legal documents  
- Child names, medical details, private attorney notes  
- Payment credentials, API keys, service-account data  

Diagnostic content capture requires an admin-started `aiDiagnosticSessions` record with reason + expiry, and is audited in `adminAuditLog`.

---

## Retention

| Data class | Default retention | Cleanup |
|------------|-------------------|---------|
| Operational `aiRequests` metadata | **90 days** | `cleanupAiObservability` (daily) |
| `aiRequests/.../events` | Same as parent request | Cascaded with request delete |
| Aggregated `aiMetricsDaily` | **24 months** (manual/ops review) | Not auto-deleted |
| `aiFeedback` | **24 months** | Manual / future job |
| Diagnostic sessions | **7 days** after expiry | `cleanupAiObservability` |
| `adminAuditLog` AI admin actions | Indefinite | **Never** auto-deleted by AI cleanup |
| Case ledger events (e.g. court packet) | Case retention policy | Separate from AI ops |

Estimates are always marked `costIsEstimate: true`.

---

## Admin surfaces

- **Admin console → AI Ops** tab (`adminGetAiOpsStats`)  
- Pricing: `adminUpsertAiPricing` / `adminListAiPricing` / `adminSeedAiPricing`  
- Diagnostic mode: `adminStartAiDiagnosticSession`  

Parents, co-parents, attorneys, and legal staff cannot access these tools.

---

## User feedback

Callable: `submitAiFeedback`  
Ratings: helpful · notHelpful · incorrect · missingInformation · couldNotFindSource · tooSlow · other  

Feedback joins to provider/model only through `aiRequestId` on the server.

---

## Safe user errors

All provider failures surface as:

> Ryno couldn’t complete that request right now. Please try again.

Stack traces go to Cloud Logging / Crashlytics only — never to Firestore request docs or client UIs.
