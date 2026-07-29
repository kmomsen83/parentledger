/**
 * Lightweight JSON-shape validation for AI structured outputs.
 * Not a full JSON Schema draft implementation — intentional for Phase 0.
 * Rejects non-objects and missing required keys; optional enum checks.
 */

export type SchemaValidationStatus = "valid" | "rejected";

export interface SimpleObjectSchema {
  type: "object";
  required?: string[];
  /** Property name → allowed primitive typeof, or "any". */
  properties?: Record<string, "string" | "number" | "boolean" | "object" | "array" | "any">;
  enums?: Record<string, readonly string[]>;
}

export interface SchemaValidationResult<T = Record<string, unknown>> {
  status: SchemaValidationStatus;
  data?: T;
  errors: string[];
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "");
    const parsed = JSON.parse(cleaned) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function validateSimpleObjectSchema(
  value: unknown,
  schema: SimpleObjectSchema
): SchemaValidationResult {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { status: "rejected", errors: ["expected_object"] };
  }
  const obj = value as Record<string, unknown>;
  for (const key of schema.required ?? []) {
    if (!(key in obj) || obj[key] === undefined) {
      errors.push(`missing:${key}`);
    }
  }
  if (schema.properties) {
    for (const [key, expected] of Object.entries(schema.properties)) {
      if (!(key in obj) || obj[key] === undefined || obj[key] === null) continue;
      if (expected === "any") continue;
      const actual = Array.isArray(obj[key]) ? "array" : typeof obj[key];
      if (actual !== expected) {
        errors.push(`type:${key}:expected_${expected}:got_${actual}`);
      }
    }
  }
  if (schema.enums) {
    for (const [key, allowed] of Object.entries(schema.enums)) {
      if (!(key in obj) || obj[key] === undefined || obj[key] === null) continue;
      const v = String(obj[key]);
      if (!allowed.includes(v)) {
        errors.push(`enum:${key}:invalid`);
      }
    }
  }
  if (errors.length) {
    return { status: "rejected", errors };
  }
  return { status: "valid", data: obj, errors: [] };
}

export function parseAndValidate(
  raw: string,
  schema: SimpleObjectSchema
): SchemaValidationResult {
  const obj = parseJsonObject(raw);
  if (!obj) {
    return { status: "rejected", errors: ["invalid_json"] };
  }
  return validateSimpleObjectSchema(obj, schema);
}
