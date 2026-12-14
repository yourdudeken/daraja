/**
 * Minimal input validators for MCP tool handlers.
 *
 * Tools previously cast their inputs (`input.amount as number`) which let
 * missing/invalid values flow into the SDK. These helpers fail fast with a
 * clear, field-only message; the MCP server already converts thrown errors
 * into `isError` tool results.
 */

/** JSON Schema fragment used for a single MCP tool property. */
export interface JsonSchemaProperty {
  type?: "string" | "number" | "integer" | "boolean" | "array" | "object";
  description: string;
  oneOf?: readonly JsonSchemaProperty[];
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  pattern?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
}

/** One operation-specific branch of a discriminated tool schema. */
export interface JsonSchemaVariant {
  properties: Record<string, JsonSchemaProperty>;
  required: readonly string[];
}

/** Reject field aliases and unknown fields before any SDK call. */
export function assertOnlyFields(
  input: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const allowedFields = new Set(allowed);
  const unknown = Object.keys(input).find((key) => !allowedFields.has(key));
  if (unknown !== undefined) {
    throw new Error(`unknown field: ${unknown}`);
  }
}

export function assertNumber(
  value: unknown,
  name: string,
  opts: { min?: number; max?: number } = {},
): number {
  let numeric: number;
  if (typeof value === "number") {
    numeric = value;
  } else if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    // MCP clients — notably LLMs — frequently send numbers as strings. Coerce a
    // well-formed numeric string rather than rejecting an otherwise valid call.
    numeric = Number(value.trim());
  } else {
    throw new Error(`${name} must be a number`);
  }
  if (!Number.isFinite(numeric)) {
    throw new Error(`${name} must be a number`);
  }
  if (opts.min !== undefined && numeric < opts.min) {
    throw new Error(`${name} must be >= ${opts.min}`);
  }
  if (opts.max !== undefined && numeric > opts.max) {
    throw new Error(`${name} must be <= ${opts.max}`);
  }
  return numeric;
}

export function assertInteger(
  value: unknown,
  name: string,
  opts: { min?: number; max?: number } = {},
): number {
  const numeric = assertNumber(value, name, opts);
  if (!Number.isSafeInteger(numeric)) {
    throw new Error(`${name} must be an integer`);
  }
  return numeric;
}

/** Shortcode/identifier that the SDK types as a numeric string. */
export function assertNumericString(
  value: unknown,
  name: string,
  opts: { min?: number; max?: number } = {},
): string {
  let text: string;
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    text = String(value);
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    text = value.trim();
  } else {
    throw new Error(`${name} must be a numeric string`);
  }
  const numeric = Number(text);
  if (opts.min !== undefined && numeric < opts.min) {
    throw new Error(`${name} must be >= ${opts.min}`);
  }
  if (opts.max !== undefined && numeric > opts.max) {
    throw new Error(`${name} must be <= ${opts.max}`);
  }
  return text;
}

export function assertNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} is required`);
  }
  return value;
}

export function assertOptionalString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a string`);
  }
  return value;
}

export function assertOptionalNumber(
  value: unknown,
  name: string,
  opts: { min?: number; max?: number } = {},
): number | undefined {
  if (value === undefined) return undefined;
  return assertNumber(value, name, opts);
}

export function assertOptionalInteger(
  value: unknown,
  name: string,
  opts: { min?: number; max?: number } = {},
): number | undefined {
  if (value === undefined) return undefined;
  return assertInteger(value, name, opts);
}

/** Kenyan MSISDN in the form 254XXXXXXXXX (e.g. 254712345678). */
export function assertMsisdn(value: unknown, name: string): string {
  const msisdn = assertNonEmptyString(value, name);
  if (!/^254\d{9}$/.test(msisdn)) {
    throw new Error(`${name} must be a Kenyan phone number in the form 254XXXXXXXXX`);
  }
  return msisdn;
}

/** MSISDN coerced to the numeric type required by SDK request objects. */
export function assertMsisdnNumber(value: unknown, name: string): number {
  return Number(assertMsisdn(value, name));
}

export function assertHttpUrl(value: unknown, name: string): string {
  const url = assertNonEmptyString(value, name);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${name} must be a valid http(s) URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${name} must be a valid http(s) URL`);
  }
  return url;
}

export function assertEnum<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

export function assertOptionalEnum<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  if (value === undefined) return fallback;
  return assertEnum(value, name, allowed);
}

/** A non-null, non-array object. */
export function assertRecord(value: unknown, name: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function assertRecordArray(
  value: unknown,
  name: string,
): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be an array`);
  }
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`${name} must be an array of objects`);
    }
  }
  return value as Array<Record<string, unknown>>;
}

export function assertStringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item === "")) {
    throw new Error(`${name} must be an array of strings`);
  }
  return value as string[];
}
