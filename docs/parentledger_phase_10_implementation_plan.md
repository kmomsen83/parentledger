# Phase 10 Implementation Plan — Critical Safety Alerts

**Goal:** Surface urgent safety signals from existing case records to authorized professionals, fast enough to matter and narrow enough to stay lawful, without ever blocking a parent's message or making a legal determination.

## Delivered slices

1. Async-event-ready detection pipeline (`handleSafetyRelevantEvent`) that a future Firestore trigger or Pub/Sub consumer can call with no service change
2. Consent + purpose-limitation policy checks on every read and write
3. Deterministic trigger engine (22 rules across all 14 spec categories), pure and reproducible
4. Provider-ready structured AI classification boundary — inert until a provider and org policy both allow it
5. Surrounding-context references (preceding / source / following records, references only)
6. Duplicate suppression via order-independent fingerprints inside a policy-configurable window
7. Severity + confidence policy with urgent-queue prioritization
8. Attorney urgent-review queue callables and Flutter screen
9. Organization-configurable external alerts, minimized payloads, disabled by default
10. Attorney disposition workflow with append-only review history
11. Full audit coverage on every pipeline and portal action
12. Selftest (108 assertions) + Flutter model tests (14 assertions)

## Hard rules honored

- **Never blocks message delivery.** `handleSafetyRelevantEvent` is total: it catches every failure and reports it in the return value rather than throwing. Nothing in the send path depends on detection succeeding.
- **Never determines a legal threshold.** `legalThresholdDetermination` is a frozen constant written as `not_performed` on every alert and echoed by every response.
- **Never recommends an ex parte filing** or any other legal action. The classifier prompt forbids it, the disposition vocabulary excludes it, and the selftest asserts both.
- **References, not copies.** Alerts store record type/id/path/time only. Message bodies, attachments, participant names, and child information are never written into an alert.
- **External notices are minimized.** No minor information, no raw evidence, no raw `caseId` — only an opaque matter handle, severity, an optional category, and a review deep link. A `FORBIDDEN_EXTERNAL_KEYS` guard runs before anything is queued.
- **Consent + purpose required.** Revoked client consent denies access on the very next request.
- **Flags OFF by default.** `criticalSafetyAlertsEnabled` gates everything; `externalSafetyAlertsEnabled` separately gates outbound notices.
- **No shared-module edits.** All backend code lives under `functions/src/legaltech/safety/`; feature flags, permission keys, prompt registry entry, and the Firestore collection name already existed from earlier phases.

## Architecture

```
source event (message / timeline / check-in)
  → evaluateTriggers            deterministic, pure, reproducible
  → org policy category filter
  → classifySafetySignals       optional; intersects with deterministic only
  → resolveSeverity / blendConfidence
  → dedupeFingerprint + window  suppress or create
  → alert document              references + template summary
  → optional external notice    minimized payload, policy + flag gated
  → writeLegaltechAuditEvent
```

The trigger engine, severity policy, dedupe fingerprinting, payload minimization, consent checks, and the AI boundary are all pure functions, which is what makes the 108-assertion selftest possible without an emulator.

## Files

**Backend** (`functions/src/legaltech/safety/`)

| File | Role |
|------|------|
| `safety_models.ts` | Categories, severity/confidence policy, dedupe fingerprints, external payload minimization |
| `safety_triggers.ts` | Deterministic rule table + evaluation (pure) |
| `safety_ai_boundary.ts` | Structured classification boundary, always degradable |
| `safety_policy.ts` | Consent, purpose limitation, org policy CRUD |
| `safety_service.ts` | Pipeline, queue, disposition, external dispatch, audit |
| `safety_callables.ts` | Six flag-gated callables |
| `safety_selftest.ts` | 108 pure-logic assertions |
| `index.ts` | Module exports (not wired into the shared functions entrypoint) |

**Flutter**

- `lib/services/attorney_safety_alert_service.dart`
- `lib/ui/attorney/attorney_safety_alerts_screen.dart`
- `test/attorney/attorney_safety_alert_test.dart`

## Not in this pass

- Wiring the callables into `functions/src/index.ts` (shared file, owner-restricted)
- Registering a live Firestore trigger (the pipeline is ready for one)
- Firestore rules / index additions (shared files)
- Navigation entry for the screen (shared file)
- Any deploy or flag enablement

## Status

Completed — see `docs/parentledger_phase_10_completion_report.md`.
