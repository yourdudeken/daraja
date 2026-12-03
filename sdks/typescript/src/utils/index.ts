import { publicEncrypt, X509Certificate, constants } from "node:crypto";
import type { Logger } from "../types/index.js";
import { ValidationError } from "../errors/index.js";
export { StructuredLogger } from "./structured-logger.js";
export type { StructuredLoggerConfig, LogLevel } from "./structured-logger.js";

export function generateTimestamp(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  const seconds = String(now.getSeconds()).padStart(2, "0");
  return `${year}${month}${day}${hours}${minutes}${seconds}`;
}

export function generatePassword(
  shortcode: number | string,
  passkey: string,
  timestamp: string,
): string {
  const toEncode = `${shortcode}${passkey}${timestamp}`;
  return Buffer.from(toEncode).toString("base64");
}

/**
 * Resolve STK Password/Timestamp before any HTTP attempt. Empty values remain
 * the generation sentinel; explicit values are allowed without a passkey but
 * must still be structurally consistent. Errors name fields only, never values.
 */
export function resolveStkAuthValues(
  shortcode: number | string,
  password: string | undefined,
  timestamp: string | undefined,
  passkey: string | undefined,
): { Password: string; Timestamp: string } {
  let suppliedPassword = (password ?? "").trim();
  let suppliedTimestamp = (timestamp ?? "").trim();
  const configuredPasskey = (passkey ?? "").trim();

  if (Boolean(suppliedPassword) !== Boolean(suppliedTimestamp)) {
    throw new ValidationError("STK Password and Timestamp must be provided together");
  }

  if (!suppliedPassword && !suppliedTimestamp) {
    if (!configuredPasskey) {
      throw new ValidationError("STK passkey or explicit Password and Timestamp are required");
    }
    const generatedTimestamp = generateTimestamp();
    suppliedPassword = generatePassword(shortcode, configuredPasskey, generatedTimestamp);
    suppliedTimestamp = generatedTimestamp;
  }

  if (!/^\d{14}$/.test(suppliedTimestamp)) {
    throw new ValidationError("STK Timestamp must be 14 digits");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(suppliedPassword)) {
    throw new ValidationError("STK Password must be valid base64");
  }
  const decodedBytes = Buffer.from(suppliedPassword, "base64");
  if (decodedBytes.toString("base64") !== suppliedPassword) {
    throw new ValidationError("STK Password must be valid base64");
  }
  const decoded = decodedBytes.toString("utf8");
  if (!Buffer.from(decoded, "utf8").equals(decodedBytes)) {
    throw new ValidationError("STK Password must be valid base64");
  }
  const prefix = String(shortcode);
  if (!decoded.startsWith(prefix) || !decoded.endsWith(suppliedTimestamp)) {
    throw new ValidationError("STK Password is inconsistent with BusinessShortCode/Timestamp");
  }
  const middle = decoded.slice(prefix.length, decoded.length - suppliedTimestamp.length);
  if (!middle) {
    throw new ValidationError("STK Password is inconsistent with BusinessShortCode/Timestamp");
  }
  if (configuredPasskey && decoded !== `${shortcode}${configuredPasskey}${suppliedTimestamp}`) {
    throw new ValidationError("STK Password is inconsistent with the configured passkey");
  }
  return { Password: suppliedPassword, Timestamp: suppliedTimestamp };
}

/**
 * Resolve initiator/security credential before any HTTP attempt. Request
 * values take precedence over configured values; empty strings fall back to
 * config, while whitespace-only values fail. Errors name fields only.
 */
export function resolveInitiatorSecurityValues(
  requestInitiator: string | undefined,
  requestSecurityCredential: string | undefined,
  config: { initiatorName?: string; securityCredential?: string },
  initiatorField = "Initiator",
): { initiator: string; securityCredential: string } {
  const initiator = Validation.requiredString(
    requestInitiator || config.initiatorName || "",
    initiatorField,
  );
  const securityCredential = Validation.requiredString(
    requestSecurityCredential || config.securityCredential || "",
    "SecurityCredential",
  );
  return { initiator, securityCredential };
}

export function generateSecurityCredential(
  password: string,
  certificate: string,
): string {
  const cert = new X509Certificate(certificate);
  const base64Password = Buffer.from(password).toString("base64");
  const encrypted = publicEncrypt(
    { key: cert.publicKey, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(base64Password)
  );
  return encrypted.toString("base64");
}

export function maskSensitiveData(data: Record<string, unknown>): Record<string, unknown> {
  const sensitiveKeys = [
    "consumerKey",
    "consumerSecret",
    "Password",
    "password",
    "passkey",
    "security_credential",
    "securityCredential",
    "SecurityCredential",
    "InitiatorPassword",
    "initiatorPassword",
    "access_token",
    "accessToken",
    "bearer",
    "authorization",
    "Authorization",
    "x-api-key",
  ];

  const maskValue = (value: unknown): unknown => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return maskSensitiveData(value as Record<string, unknown>);
    }
    if (Array.isArray(value)) {
      return value.map((v) => maskValue(v));
    }
    return value;
  };

  if (!data || typeof data !== "object") {
    return data as Record<string, unknown>;
  }
  const masked: Record<string, unknown> = { ...data };
  for (const key of sensitiveKeys) {
    if (key in masked) {
      const val = masked[key];
      if (typeof val === "string") {
        if (val.length > 4) {
          masked[key] = `${val.slice(0, 4)}****`;
        } else {
          masked[key] = "****";
        }
      } else {
        masked[key] = "[REDACTED]";
      }
    }
  }
  for (const k of Object.keys(masked)) {
    const lower = k.toLowerCase();
    if (lower.includes("token") || lower.includes("secret") || lower.includes("pass") || lower.includes("auth")) {
      const val = masked[k];
      if (typeof val === "string") {
        masked[k] = val.length > 4 ? `${val.slice(0, 4)}****` : "****";
      } else {
        masked[k] = "[REDACTED]";
      }
    } else if (masked[k] && typeof masked[k] === "object") {
      masked[k] = maskValue(masked[k]);
    }
  }
  return masked;
}

export function isPhoneNumberValid(phone: number | string): boolean {
  const str = String(phone);
  return /^2547\d{8}$/.test(str);
}

export function serializeRequestData(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => serializeRequestData(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      // Omit absent optional fields: never emit an explicit JSON null for them.
      if (item === undefined || item === null) continue;
      out[key] = serializeRequestData(item);
    }
    return out;
  }
  return value;
}

export function formatPhoneNumber(
  phone: number | string,
): string {
  let str = String(phone).replace(/^0+/, "");
  if (str.startsWith("7")) {
    str = `254${str}`;
  } else if (str.startsWith("+254")) {
    str = str.slice(1);
  }
  return str;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function generateRequestId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 10);
  return `mpesa-${timestamp}-${random}`;
}

export function calculateBackoff(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
): number {
  const exponential = baseDelayMs * 2 ** attempt;
  const jitter = Math.random() * 100;
  return Math.min(exponential + jitter, maxDelayMs);
}

export const noopLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

export function createConsoleLogger(name = "mpesa-sdk"): Logger {
  return {
    debug: (msg, meta) => console.debug(`[${name}] DEBUG: ${msg}`, meta ?? ""),
    info: (msg, meta) => console.info(`[${name}] INFO: ${msg}`, meta ?? ""),
    warn: (msg, meta) => console.warn(`[${name}] WARN: ${msg}`, meta ?? ""),
    error: (msg, meta) => console.error(`[${name}] ERROR: ${msg}`, meta ?? ""),
  };
}

export class Validation {
  static requiredString(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new ValidationError(`${field} is required and must be a non-empty string`);
    }
    return value.trim();
  }

  static requiredNumber(value: unknown, field: string): number {
    if (typeof value !== "number" || isNaN(value)) {
      throw new ValidationError(`${field} is required and must be a valid number`);
    }
    return value;
  }

  static positiveNumber(value: unknown, field: string): number {
    const num = Validation.requiredNumber(value, field);
    if (num <= 0) {
      throw new ValidationError(`${field} must be a positive number`);
    }
    return num;
  }

  static optionalString(value: unknown): string | undefined {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
    return undefined;
  }

  static validUrl(value: unknown, field: string): string {
    const str = Validation.requiredString(value, field);
    try {
      new URL(str);
    } catch {
      throw new ValidationError(`${field} must be a valid URL`);
    }
    return str;
  }

  static phoneNumber(value: unknown, field: string): number {
    const num = Validation.requiredNumber(value, field);
    if (!/^2547\d{8}$/.test(String(num))) {
      throw new ValidationError(`${field} must be a valid Safaricom phone number (2547XXXXXXXX)`);
    }
    return num;
  }

  static maxLength(value: unknown, field: string, max: number): string {
    const str = Validation.requiredString(value, field);
    if (str.length > max) {
      throw new ValidationError(`${field} exceeds maximum length of ${max}`);
    }
    return str;
  }

  static oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
    if (!allowed.includes(value as T)) {
      throw new ValidationError(`${field} must be one of: ${allowed.join(", ")}`);
    }
    return value as T;
  }

  static amount(value: unknown, field: string, min = 1, max = 250000): number {
    const num = Validation.positiveNumber(value, field);
    if (num < min || num > max) {
      throw new ValidationError(`${field} must be between ${min} and ${max}`);
    }
    return num;
  }
}

const C2B_CALLBACK_FIELDS = [
  "TransactionType",
  "TransID",
  "TransTime",
  "TransAmount",
  "BusinessShortCode",
  "BillRefNumber",
  "OrgAccountBalance",
  "MSISDN",
  "FirstName",
  "LastName",
] as const;

/**
 * Classify a C2B callback by its typed payload shape, never by `TransID`
 * presence: validation and confirmation callbacks both carry a `TransID`.
 * The distinguishing field is `OrgAccountBalance` — blank on validation,
 * populated on confirmation (FR-08, AC-12).
 */
export function classifyC2BCallback(
  payload: unknown,
): "c2b:validation" | "c2b:confirmation" {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("C2B callback payload must be a JSON object");
  }
  const body = payload as Record<string, unknown>;
  for (const field of C2B_CALLBACK_FIELDS) {
    if (typeof body[field] !== "string") {
      throw new ValidationError(
        `Ambiguous C2B callback payload: missing or non-string ${field}`,
      );
    }
  }
  const orgBalance = body.OrgAccountBalance as string;
  return orgBalance.trim().length > 0 ? "c2b:confirmation" : "c2b:validation";
}

export { getCertificate } from "./certificates.js";
export type { MetricsCollector, MpesaMetrics } from "./metrics.js";
export {
  NoopMetricsCollector,
  PrometheusMetricsCollector,
  createMpesaMetrics,
} from "./metrics.js";
export type { Tracer, TelemetrySpan } from "../types/index.js";
export {
  NoopTracer,
  NoopSpan,
  OpenTelemetryTracer,
  createTracer,
  withSpan,
  withSpanSync,
} from "./tracing.js";
export type { IdempotencyKeyOptions, IdempotencyStore } from "./idempotency.js";
export {
  InMemoryIdempotencyStore,
  generateIdempotencyKey,
} from "./idempotency.js";
export type { SharedTokenCache, SharedTokenCacheEntry } from "./token-cache.js";
export {
  InMemorySharedTokenCache,
  RedisTokenCache,
  buildTokenCacheKey,
} from "./token-cache.js";
