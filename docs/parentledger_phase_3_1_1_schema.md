# Phase 3.1.1 Schema — Firm Administration Hardening

## Collections changed

### `attorneyOrganizations/{organizationId}`

| Field | Type | Notes |
|-------|------|-------|
| displayName | string | Required for rename |
| logoUrl | string\|null | HTTPS URL; binary upload deferred |
| address | string\|null | |
| phone | string\|null | |
| website | string\|null | |
| timeZone | string\|null | IANA preferred |
| defaultLanguage | string\|null | ISO-ish code (`en`, `es`, …) |
| status | string | `active` |
| createdByUserId | string | |
| schemaVersion | number | 1 |
| createdAt / updatedAt | timestamp | |

### `attorneyOrganizations/{organizationId}/members/{userId}`

Additive optional fields (merge-safe):

| Field | Type |
|-------|------|
| title | string\|null |
| practiceArea | string\|null |
| officeLocation | string\|null |
| phone | string\|null |
| photoUrl | string\|null |
| joinedAt | timestamp\|null |
| lastLoginAt | timestamp\|null |
| lastActivityAt | timestamp\|null |

Existing: `role`, `status`, `teamPermissions`, `displayName`, `email`.

## Indexes

- `auditEvents`: `organizationId ASC, createdAt DESC`

## Rules

Unchanged least-privilege model from Phase 3.1: client reads for active members; client writes denied; mutations via Admin SDK callables only.

## Backward compatibility

Older clients ignoring new profile/member fields continue to work. No destructive migration.
