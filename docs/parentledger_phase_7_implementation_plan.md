# Phase 7 Implementation Plan — Legal Practice Management Integration Hub

**Goal:** Provider-neutral connector framework for Clio (foundation), MyCase (scaffold), and Smokeball (scaffold), with matter mapping and approved-document sync jobs. OAuth tokens are backend-only.

**Deploy:** Not performed. Product export wiring into `functions/src/index.ts` / navigation is deferred (owned-path pass).

## Delivered slices

1. Provider descriptors + capabilities (Clio / MyCase / Smokeball)
2. Connector interfaces + disabled HTTP transport (no fake external calls)
3. Encrypted token vault abstraction (AES-256-GCM; fail-closed when KEK missing)
4. OAuth state HMAC validation + PKCE helpers
5. Connection / matter mapping / sync job services
6. Webhook signature + replay contracts
7. Secure callables (auth → App Check → flags → org membership → permissions → audit)
8. Flutter firm-admin integrations screen + service (clear not-configured states)
9. Selftest + optional Flutter model tests
10. Schema + completion docs

## Hard rules honored

- Tokens never client-readable or returned from callables
- Begin auth only when provider credentials + flags are configured
- Live API `liveApiEnabled: false` — no claimed live integrations
- Sync failures leave source documents downloadable
- Immutable external account / matter IDs; idempotent sync enqueue
- Flags remain OFF by default (`legalIntegrationHubEnabled`, provider flags)
- No edits to shared index / flags / rules / indexes / navigation / package files

## Owned paths

| Path | Role |
|------|------|
| `functions/src/legaltech/integrations/**` | Backend hub |
| `lib/services/attorney_legal_integrations_service.dart` | Flutter client |
| `lib/ui/attorney/attorney_legal_integrations_screen.dart` | Firm-admin UI |
| `test/attorney/attorney_legal_integrations_test.dart` | Model tests |
| `docs/parentledger_phase_7_*.md` | Plan / schema / report |

## Required secrets (Secret Manager / env)

| Secret | Purpose |
|--------|---------|
| `LEGAL_INTEGRATION_TOKEN_KEK` | AES key material for token vault |
| `LEGAL_INTEGRATION_TOKEN_KEK_VERSION` | Optional key version label |
| `LEGAL_INTEGRATION_OAUTH_STATE_SECRET` | HMAC secret for OAuth `state` |
| `CLIO_CLIENT_ID` / `CLIO_CLIENT_SECRET` / `CLIO_REDIRECT_URI` | Clio OAuth |
| `CLIO_WEBHOOK_SECRET` | Clio webhook HMAC |
| `MYCASE_CLIENT_ID` / `MYCASE_CLIENT_SECRET` / `MYCASE_REDIRECT_URI` | MyCase OAuth |
| `MYCASE_WEBHOOK_SECRET` | MyCase webhook HMAC |
| `SMOKEBALL_CLIENT_ID` / `SMOKEBALL_CLIENT_SECRET` / `SMOKEBALL_REDIRECT_URI` | Smokeball OAuth |
| `SMOKEBALL_WEBHOOK_SECRET` | Smokeball webhook HMAC |

## Rollout sequence (later PR)

1. Wire callables from `integrations/index.ts` into `functions/src/index.ts`
2. Add Firestore rules: deny client read/write on `connectionSecrets` and `oauthAuthSessions`; allow firm members to read public connection/mapping/job projections as needed
3. Add composite indexes for matterMappings / syncJobs query shapes
4. Navigate firm-admin UI to `AttorneyLegalIntegrationsScreen`
5. Enable `legalIntegrationHubEnabled` in staging only
6. Configure secrets per provider; enable `clioIntegrationEnabled` first
7. Implement live HTTP transport + OAuth callback exchange (still vault tokens server-side)
8. Enable MyCase / Smokeball after Clio soak

## Success criteria

- [x] Module compiles under functions TypeScript build
- [x] Selftest passes without outbound HTTP
- [x] Flutter service/screen compile; not-configured states explicit
- [x] Docs list secrets + rollout
- [x] No shared index/flags/rules/navigation edits
- [x] No deploy

## Rollback

Keep flags OFF. Leave module unused. Delete owned paths if needed. No data migration to reverse until connections are created in a live environment.
