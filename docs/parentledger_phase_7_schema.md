# Phase 7 Schema — Legal Practice Management Integration Hub

**Naming:** Spec `familyId` ≡ ParentLedger `caseId`.

## Collections (additive)

| Path | Purpose | Client |
|------|---------|--------|
| `attorneyOrganizations/{orgId}/connections/{connectionId}` | Public connection projection (status, scopes, immutable `externalAccountId`) | Read firm members (rules TBD); **write server only** |
| `attorneyOrganizations/{orgId}/connectionSecrets/{connectionId}` | Encrypted OAuth token vault blobs | **Deny all client access** |
| `attorneyOrganizations/{orgId}/oauthAuthSessions/{connectionId}` | Pending OAuth state + encrypted PKCE verifier | **Deny all client access** |
| `attorneyOrganizations/{orgId}/matterMappings/{mappingId}` | Case ↔ external matter binding | Read firm members (rules TBD); **write server only** |
| `attorneyOrganizations/{orgId}/syncJobs/{jobId}` | Approved-document sync queue | Read firm members (rules TBD); **write server only** |

## Connection document (public)

```
connectionId, organizationId, provider, status,
externalAccountId (immutable once set), displayName, scopes[],
connectedAt, revokedAt, lastSyncAt, createdByUid, errorCode,
schemaVersion: 1
```

**Never store:** `accessToken`, `refreshToken`, `codeVerifier`, client secrets.

## Matter mapping

```
mappingId = sha256(connectionId|caseId).slice(0,40)  // deterministic
organizationId, connectionId, caseId, provider,
externalMatterId (immutable once set), externalMatterDisplayName,
status: active | unlinked, createdByUid, schemaVersion: 1
```

Duplicate prevention:

- One active mapping per `(connectionId, caseId)` via deterministic id
- One active mapping per `(connectionId, externalMatterId)` via query check

## Sync job

```
jobId, organizationId, connectionId, caseId, mappingId, provider,
status: queued | running | retrying | succeeded | failed | cancelled,
documentRefs[{ sourceType, sourceId, downloadUrl?, storagePath?, contentHash?, title? }],
attemptCount, maxAttempts, idempotencyKey, lastErrorSafe,
sourcesRemainDownloadable: true, schemaVersion: 1
```

On failure / retry exhaustion, `documentRefs` are retained so counsel can still download originals from ParentLedger.

## Feature flags (existing keys; default OFF)

| Flag | Role |
|------|------|
| `legalIntegrationHubEnabled` | Master hub gate |
| `clioIntegrationEnabled` | Clio provider |
| `myCaseIntegrationEnabled` | MyCase provider |
| `smokeballIntegrationEnabled` | Smokeball provider |

## Permissions

| Key | Used for |
|-----|----------|
| Org role `firm_admin` / `partner` | List providers, connections, begin/revoke OAuth, list jobs |
| `connectLegalPlatforms` | Upsert matter mappings (plus active matter access) |
| `syncExternalDocuments` | Enqueue approved document sync (plus active matter access) |

## Indexes (defer to shared indexes PR)

- `matterMappings`: `connectionId ASC, externalMatterId ASC, status ASC`
- `syncJobs`: `idempotencyKey ASC`
- `syncJobs`: `caseId ASC` / `connectionId ASC` / `status ASC` as needed

## Backward compatibility

No changes to parent evidence collections. Sync jobs reference approved documents; they do not copy or delete source payloads.
