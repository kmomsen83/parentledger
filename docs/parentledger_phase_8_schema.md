# Phase 8 Schema — Jurisdictional Rules & Parenting Activity

**Naming:** Spec `families/{familyId}` ≡ ParentLedger `cases/{caseId}`.

---

## Collections

| Path | Purpose | Client write |
|------|---------|--------------|
| `legalContent/{legalRuleId}` | Versioned jurisdictional library entry | **Denied** — callable / admin only |
| `legalContent/{legalRuleId}/versions/{versionId}` | Immutable metadata snapshots | Server only |
| `cases/{caseId}/custodyRules/{ruleId}` | Case-specific custody/order directives (refs) | Existing case authz; Phase 8 reads via CF |
| `cases/{caseId}/matterRules/{ruleId}` | Attorney-entered matter rules (refs) | Server / counsel CF |
| `cases/{caseId}/jurisdictionalApplicability/{recordId}` | Applied rule IDs + calculation version + conflicts | Server only |
| `cases/{caseId}/parentingActivityReports/{reportId}` | Derived report summary + activity **refs** | Server only |
| `cases/{caseId}/timeline/{activityId}` | Existing ParentLedger activity source | Unchanged; confirmation flags merged by CF |

---

## Legal content document fields

| Field | Notes |
|-------|-------|
| `jurisdiction` | e.g. `US-TX` |
| `authorityType` | `statute` \| `statewide_court_rule` \| `local_court_rule` \| `standing_order` \| `administrative_order` \| `custody_order_rule` \| `settlement_agreement` \| `mediator_agreement` \| `parenting_coordinator_directive` \| `attorney_matter_rule` |
| `citation`, `officialSource`, `title` | Library metadata |
| `conditions`, `exceptions`, `topicKeys` | Structured tags for retrieval / conflict detection |
| `effectiveFrom`, `effectiveTo` | Date-only ISO |
| `reviewStatus` | `draft` \| `pending_review` \| `approved` \| `rejected` \| `superseded` |
| `reviewerUid`, `lastCheckedAt` | Required path for `approved` |
| `supersedesIds`, `supersededByIds` | Supersession links |
| `contentVersion`, `schemaVersion` | `legal-content-v1` |
| `sourceRef` | `{ recordType, recordId, recordPath }` — never a payload copy |

---

## Applicability record fields

| Field | Notes |
|-------|-------|
| `candidateRuleIds`, `caseSpecificRuleIds` | Retrieval result |
| `applicableRuleIds` | Non-conflicted + attorney-confirmed |
| `pendingConfirmationRuleIds` | Conflicted, awaiting counsel |
| `conflicts[]` | `possible_inconsistency` labels; `requiresAttorneyConfirmation: true` |
| `controllingLawSelectedByLlm` | Always `false` |
| `calculationVersion` | `deadline-calc-v1` |
| `schemaVersion` | `jurisdictional-applicability-v1` |

---

## Parenting activity report fields

| Field | Notes |
|-------|-------|
| `summary.*` | Period, included/excluded sources, counts, completeness score, disclosure |
| `summary.disclosure` | Fixed mandatory string (see engine constant) |
| `summary.primaryCaregiverDetermined` | Always `false` |
| `summary.statusQuoDetermined` | Always `false` |
| `activityRefs[]` | Ids + evidence level + `sourceRef` only |
| `schemaVersion` | `recorded-parenting-activity-v1` |
| `calculationVersion` | `parenting-data-completeness-v1` |

### Evidence levels

`system_verified` · `user_confirmed` · `attorney_confirmed` · `AI_suggested` · `disputed` · `unattributed`

`AI_suggested` rows set `confirmationRequired` until confirmed.

---

## Indexes (deferred — shared `firestore.indexes.json` not edited)

Recommended when wiring rules:

- `legalContent`: `jurisdiction ASC` (+ optional `reviewStatus`)
- `cases/{caseId}/jurisdictionalApplicability`: `createdAt DESC`
- `cases/{caseId}/parentingActivityReports`: `createdAt DESC`

---

## Backward compatibility

No parent collections rewritten. Existing timeline / custody docs unchanged except optional confirmation flag merges on attorney confirm. Flags OFF → callables reject with `failed-precondition`.
