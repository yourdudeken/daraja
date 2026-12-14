import { MpesaAPIError, ValidationError } from "../errors/index.js";

export interface ResponseContext {
  statusCode?: number;
  requestId?: string;
}

/**
 * A JSON object as returned by the M-Pesa API. Arrays, primitives, and `null`
 * are not valid M-Pesa success envelopes.
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reject a transport body that is not a JSON object before it reaches a typed
 * caller (FR-14, AC-18). The body is intentionally not attached to the error.
 */
export function assertObjectResponse(
  data: unknown,
  context: ResponseContext = {},
): Record<string, unknown> {
  if (typeof data === "string") {
    throw new MpesaAPIError("Malformed JSON response from M-Pesa API.", context);
  }
  if (!isPlainObject(data)) {
    throw new MpesaAPIError("Unexpected non-object JSON response from M-Pesa API.", context);
  }
  return data;
}

/**
 * Reject a structurally useful JSON object that still lacks fields the SDK
 * contract requires (FR-14, AC-19). Only field names are reported; payload
 * values are never echoed.
 */
export function assertResponseContract(
  data: Record<string, unknown>,
  label: string,
  required: readonly string[],
  context: ResponseContext = {},
): void {
  const missing = required.filter((field) => {
    const value = data[field];
    return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
  });
  if (missing.length > 0) {
    throw new ValidationError(
      `${label} response is missing required fields: ${missing.join(", ")}`,
      context,
    );
  }
}

/**
 * Callback bodies arrive as `unknown` from frameworks. Validate that they are
 * JSON objects before reading fields, so a malformed body surfaces as a typed
 * validation error instead of a raw `TypeError` (FR-14, AC-18).
 */
export function asCallbackObject(value: unknown, label: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ValidationError(`${label} must be a JSON object`);
  }
  return value;
}
