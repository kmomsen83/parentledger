# Security Gap Analysis — Attorney Website / LegalTech

**Scope:** Counsel portal, AI callables used by counsel, access grants, audit.  
**Date:** 2026-07-25

---

## 1. Trust boundaries

| Boundary | Current control | Gap |
|----------|-----------------|-----|
| Flutter ↔ Gemini | Callables only (default) | Optional `USE_RYNO` client HTTP must remain disabled |
| Attorney ↔ case data | `users/.../cases` + rules `isAttorneyLinkedToCase` | Dual membership paths |
| Attorney ↔ parent | METHOD A consent / METHOD B invite | Email delivery incomplete for METHOD A |
| Firm ↔ firm | N/A | No org isolation yet |
| AI output ↔ evidence | Soft disclosures | No structural classification layer in UI |
| Secrets | Secret Manager for Gemini/Stripe | RC webhook bearer fallback in code |

---

## 2. Critical gaps (priority)

### P0 — before enabling new counsel AI modules
1. **Shared SECURITY preamble** not applied uniformly (Phase 0 adds module; Phase 1+ wires callables).  
2. **App Check** not `enforceAppCheck` on counsel AI callables.  
3. **Case membership** missing on some `gemini_ai` callables that accept free-text payloads.  
4. **Hardcoded RC webhook bearer fallback** (project-wide).  
5. **No org tenancy** — staff/co-counsel model is case-scoped only.

### P1 — before Case Intelligence Center
6. Export cooldown client-only.  
7. Attorney notes plaintext.  
8. Incomplete schema validation on `smartAssistant` / some finance AI paths.  
9. AI generations not written to `auditEvents`.  
10. Verification status soft-gated for matter linking.

### P2 — enterprise B2B
11. MFA / SSO for firms.  
12. Ethical walls / conflict checks.  
13. Encrypted work product.  
14. OAuth token vault for practice-management connectors.  
15. Custodian signature non-repudiation.

---

## 3. Spec non-negotiables → engineering controls

| Spec rule | Enforcement plan |
|-----------|------------------|
| No legal advice / outcome prediction | SECURITY preamble + output schema enums + UI copy |
| LLM must not calculate money/deadlines | Deterministic engines only; AI explains precomputed metrics |
| LLM must not verify crypto integrity | Integrity services in backend only |
| Never rewrite original evidence | Separate AI collections; rules deny client AI writes on evidence |
| Revoked access immediate | CF revoke + rules on `users/.../cases` absence |
| No cross-family leakage | `assertCaseMember` / org checks on every callable |

---

## 4. Phase 0 security additions (non-activating)

| Module | Security value |
|--------|----------------|
| `security_preamble.ts` | Single versioned untrusted-data contract |
| `json_schema_validate.ts` | Reject malformed AI JSON before persistence |
| `attorney_authz.ts` | Centralize counsel + case + permission checks |
| `audit_event.ts` | Consistent append-only audit shape |
| `feature_flags_legaltech.ts` | Kill switches default OFF |
| `attorney_org_models.ts` | Typed permissions; least privilege by design |

These do **not** change production until imported and flags enabled.

---

## 5. Recommended security work immediately after Phase 0

1. Wire preamble into new counsel AI callables only (flagged).  
2. Add `enforceAppCheck: true` on new LegalTech callables (and gradually on Ryno counsel bridge).  
3. Require case membership on all counsel AI entry points.  
4. Remove RC webhook hardcoded fallback.  
5. Expand `firestore-tests` for `attorneyAccess` + team invites.  
6. Server-side audit on counsel export download.

---

## 6. Privacy / consent (counsel)

- Active client authorization remains required (`attorneyAccess` / invitation accept).  
- Critical-safety monitoring (Phase 10) needs explicit purpose limitation + org policy.  
- External sync (Phase 7) must send only approved documents; tokens never client-readable.  
- Push previews must not include raw minor information (existing counsel notification hygiene).

---

## 7. Residual risk acceptance (Phase 0)

Phase 0 intentionally does **not** close P0 runtime gaps in live callables. Residual risk equals today’s production counsel portal until Phase 1+ wiring.
