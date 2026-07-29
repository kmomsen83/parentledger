# Phase 10 Completion Report — Critical Safety Alerts

**Status:** Complete (foundation). **Not deployed. No flags enabled.**  
**Master gate:** `criticalSafetyAlertsEnabled` (default **OFF**).  
**External notices:** `externalSafetyAlertsEnabled` (default **OFF**).

## Summary

Phase 10 delivers a counsel-only critical safety alerts queue: deterministic signal evaluation, content-free alert documents (refs + summaries only), human disposition workflow, organization policy, and a minimized external-notification path that stays inert while the external flag is off. Shared wiring (functions index, Firestore rules/indexes, portal nav, Flutter flag enums, npm selftest script) is registered; production behavior remains inert until flags are explicitly enabled.

## Hard guarantees

- **No legal-threshold determination.** Alerts always record `legalThresholdDetermination: "not_performed"`.
- **No message / child PII in alert docs.** Source evidence is referenced by path/id; text is never copied into the alert document.
- **External notices minimized.** Payload rejects forbidden keys (`caseId`, `messageText`, child names, etc.); mode requires `externalSafetyAlertsEnabled`.
- **Parents denied** client reads of `criticalSafetyAlerts` (counsel / active matter link only; writes server-only).
- **AI classification optional and off by default** in org policy (`aiClassificationEnabled: false`).

## Delivered surfaces

### Backend — `functions/src/legaltech/safety/`
Callables (exported from `functions/src/index.ts`):
- `listCriticalSafetyAlerts`, `getCriticalSafetyAlert`, `setCriticalSafetyAlertDisposition`
- `evaluateCaseSafetySignals`
- `getSafetyAlertPolicy`, `updateSafetyAlertPolicy`

### Flutter
- `lib/services/attorney_safety_alert_service.dart`
- `lib/ui/attorney/attorney_safety_alerts_screen.dart` (flag-gated; portal nav behind Cases selection)
- Client flag: `externalSafetyAlertsEnabled` mirrored (default OFF)

### Shared wiring
- Firestore rules: case alerts + org `safetyPolicies` / `safetyNotifications`
- Indexes: `criticalSafetyAlerts` status + updatedAt
- Docs: `docs/parentledger_phase_10_schema.md`, this report

## Data model

| Path | Notes |
|------|--------|
| `cases/{caseId}/criticalSafetyAlerts/{alertId}` | Counsel queue (`critical-safety-alert-v1`) |
| `…/reviewEvents/{eventId}` | Append-only disposition history |
| `attorneyOrganizations/{orgId}/safetyPolicies/default` | Org policy |
| `attorneyOrganizations/{orgId}/safetyNotifications/{notificationId}` | Server-only minimized notices |

## Checks (post-wiring)

| Check | Expected |
| --- | --- |
| `npm --prefix functions run build` | pass |
| `npm --prefix functions run test:safety` | pass |
| Flags remain OFF | yes |
| Deploy | **not performed** |

## Known limitations / follow-ups

- External notification dispatch remains gated and should not be enabled without recipient + policy review.
- Queue UX requires a selected matter in the web portal.
- Cross-case firm-wide urgent queue (collection-group) is out of scope for this foundation pass.

Stop here. Do not enable flags or deploy without explicit approval.
