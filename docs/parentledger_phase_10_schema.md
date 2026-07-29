# Phase 10 Schema — Critical Safety Alerts

## Collections

| Path | Purpose | Client access |
|------|---------|---------------|
| `cases/{caseId}/criticalSafetyAlerts/{alertId}` | Counsel urgent-review queue | Read via callable only; writes server-only |
| `cases/{caseId}/criticalSafetyAlerts/{alertId}/reviewEvents/{eventId}` | Append-only disposition history | Read via callable only; writes server-only |
| `attorneyOrganizations/{orgId}/safetyPolicies/default` | Organization-configurable alert policy | Read/write via callable, `manageSafetyPolicies` |
| `attorneyOrganizations/{orgId}/safetyNotifications/{notificationId}` | Queued minimized external notices | Server-only |

`auditEvents` (existing) receives every Phase 10 action; no new audit collection was introduced.

## Alert document

```
alertId, caseId, organizationId
schemaVersion: "critical-safety-alert-v1"
engineVersion: "safety-trigger-engine-v1"

category            one of the 14 master-spec categories
severity            informational | elevated | high | critical
confidence          0.0–1.0
confidenceBand      low | medium | high
detectionMethod     deterministic | deterministic_plus_ai
triggerRuleIds      string[]     rule identifiers that fired
matchedSignalCount, matchedTermCount
signalSummary       template-generated, content-free

sourceRef           { recordType, recordId, recordPath, occurredAt, position: "source" }
contextRefs         up to 10 × { …, position: "before" | "after" }

dedupeFingerprint          order-independent hash of case + category + rules
suppressedOccurrenceCount  repeats folded into this alert

status              needs_review | in_review | closed
disposition, dispositionNote, dispositionByUserId, dispositionAt
urgentReview        true for critical and high
priorityRank        lower sorts first

legalThresholdDetermination  ALWAYS "not_performed"
aiClassification    { invoked, skipReason, provider, model, promptVersion, validationStatus, corroborated }
externalNotification  null | { notificationId, mode, dispatchedAt, recipientCount, previewRedacted: true }

firstDetectedAt, lastDetectedAt, createdAt, updatedAt
```

**No message text, attachment payload, participant name, or child information is ever written to this document.** Evidence is read live from the referenced records, so an alert can never drift from the record it points at.

## Categories (exactly the master-spec set)

`possible_abduction_or_concealment`, `possible_physical_threat`, `possible_child_safety_danger`, `possible_weapon_reference`, `possible_protection_order_contact`, `police_involvement`, `possible_intoxicated_exchange`, `possible_medical_emergency`, `possible_self_harm`, `possible_stalking`, `possible_abandonment`, `possible_imminent_relocation`, `emergency_exchange_failure`, `other_urgent_safety_concern`

## Severity policy

| Baseline | Categories |
|----------|-----------|
| critical | abduction/concealment, physical threat, child safety danger, self-harm, medical emergency |
| high | weapon reference, protection order contact, police involvement, intoxicated exchange, emergency exchange failure |
| elevated | stalking, abandonment, imminent relocation |
| informational | other urgent safety concern |

Low-confidence signals de-escalate one level; high-confidence signals with three or more corroborating rules escalate one level. Critical and high enter the urgent queue.

## Organization policy document

```
organizationId
enabledCategories           []  empty means every category
externalAlertMode           disabled | severity_only | category_and_severity
minimumExternalSeverity     default "critical"
externalRecipientUserIds    org member user ids only, max 25
aiClassificationEnabled     default false
dedupeWindowHours           1–72, default 6
schemaVersion: "critical-safety-policy-v1"
updatedByUserId, updatedAt
```

## External notification payload (minimized)

```
alertId
matterReference   opaque hash — never the raw caseId
severity
category          omitted entirely under severity_only
detectedAt
reviewPath        deep link; the portal re-authorizes before showing anything
preview           fixed template string
previewRedacted   true
legalThresholdDetermination: "not_performed"
```

A `FORBIDDEN_EXTERNAL_KEYS` guard rejects any payload carrying `caseId`, `childName`, `messageText`, `senderId`, `recordPath`, or similar before it is queued.

## Query shapes (no new composite indexes required)

- Queue read: `orderBy(lastDetectedAt desc).limit(300)`, then status/category/severity narrowing and priority sorting in memory
- Duplicate lookup: `where(dedupeFingerprint ==).limit(5)` — single-field equality
- Context refs: `where(createdAt <|> ts).orderBy(createdAt).limit(3)` — range and order on the same field

## Feature flags (both already present, both OFF)

- `criticalSafetyAlertsEnabled` — master gate for detection, queue, and policy
- `externalSafetyAlertsEnabled` — additional gate for outbound notices

## Permissions (already present)

- `viewCriticalSafetyAlerts` — queue, detail, disposition, counsel-initiated scan
- `manageSafetyPolicies` — organization policy read/write

## Backward compatibility

No changes to parent-facing collections, message documents, or existing counsel features. Every collection above is unused until the callables are wired into the shared functions entrypoint and the flags are enabled.
