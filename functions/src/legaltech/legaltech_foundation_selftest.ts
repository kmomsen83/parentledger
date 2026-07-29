/**
 * Phase 0 foundation selftest — run via `npm run test:legaltech`.
 */

import {
  applySecurityPreamble,
  SECURITY_PREAMBLE_VERSION,
} from "./security_preamble";
import {
  hasAttorneyPermission,
  normalizePermissionKeys,
  DEFAULT_STAFF_PERMISSIONS,
} from "./attorney_org_models";
import { parseAndValidate, validateSimpleObjectSchema } from "./json_schema_validate";
import { getPromptEntry, PROMPT_REGISTRY } from "./prompt_registry";
import { LEGALTECH_FEATURE_FLAG_KEYS } from "./feature_flags_legaltech";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

function main(): void {
  assert(SECURITY_PREAMBLE_VERSION === "security-preamble-v1", "preamble version");
  const applied = applySecurityPreamble("X\n{{SECURITY_PREAMBLE}}\nY");
  assert(applied.includes("Do not provide legal advice"), "preamble applied");
  assert(!applied.includes("{{SECURITY_PREAMBLE}}"), "placeholder removed");

  assert(hasAttorneyPermission(["viewMessages"], "viewMessages"), "perm true");
  assert(!hasAttorneyPermission(["viewMessages"], "exportReports"), "perm false");
  assert(
    normalizePermissionKeys([], DEFAULT_STAFF_PERMISSIONS).includes("viewMessages"),
    "fallback perms"
  );

  const schema = {
    type: "object" as const,
    required: ["classification", "confidence"],
    properties: {
      classification: "string" as const,
      confidence: "number" as const,
    },
    enums: {
      classification: [
        "consistent_with_order",
        "possible_conflict",
        "insufficient_information",
      ] as const,
    },
  };

  const ok = validateSimpleObjectSchema(
    { classification: "possible_conflict", confidence: 0.4 },
    schema
  );
  assert(ok.status === "valid", "schema valid");

  const bad = parseAndValidate(`{"classification":"win_case","confidence":1}`, schema);
  assert(bad.status === "rejected", "enum rejected");
  assert(bad.errors.some((e) => e.startsWith("enum:")), "enum error");

  assert(PROMPT_REGISTRY.length >= 5, "prompt registry");
  assert(
    getPromptEntry("order_aware_message_review")?.promptVersion ===
      "order-aware-review-v1",
    "prompt lookup"
  );

  assert(LEGALTECH_FEATURE_FLAG_KEYS.includes("evidenceIntegrityEnabled"), "flags");

  console.log(
    JSON.stringify({
      ok: true,
      suite: "legaltech_foundation_selftest",
      preambleVersion: SECURITY_PREAMBLE_VERSION,
      promptCount: PROMPT_REGISTRY.length,
      flagCount: LEGALTECH_FEATURE_FLAG_KEYS.length,
    })
  );
}

main();
