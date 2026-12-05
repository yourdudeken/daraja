import { redact, scrubSecrets } from "../utils/redaction.js";

function isProductionMode(): boolean {
  return typeof process !== "undefined" && process.env?.NODE_ENV === "production";
}

// Coarse category shared with the Python SDK and MCP diagnostics
// (specs/05-data-model.md section 5.6, AC-49).
const CATEGORY_BY_NAME: Record<string, string> = {
  MpesaError: "mpesa",
  AuthenticationError: "authentication",
  ValidationError: "validation",
  TimeoutError: "timeout",
  APIConnectionError: "connection",
  RateLimitError: "rate-limit",
  MpesaAPIError: "provider",
  WebhookVerificationError: "webhook",
  CircuitBreakerOpenError: "circuit-breaker",
};

export function getErrorCategory(name: string): string {
  return CATEGORY_BY_NAME[name] ?? "mpesa";
}

export interface ErrorDiagnostics {
  operation?: string;
  environment?: string;
  durationMs?: number;
}

export interface SerializedCause {
  name: string;
  category?: string;
  message: string;
}

/** First SDK error in a `cause` chain, so parity helpers agree on category. */
export function unwrapMpesaError(error: unknown): MpesaError | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    if (current instanceof MpesaError) return current;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function unwrapErrorCategory(error: unknown): string | undefined {
  return unwrapMpesaError(error)?.category;
}

function serializeCause(cause: unknown): SerializedCause | undefined {
  if (cause === undefined || cause === null) return undefined;
  const typed = unwrapMpesaError(cause);
  const result: SerializedCause = {
    name: cause instanceof Error ? cause.name : typeof cause,
    message: scrubSecrets(cause instanceof Error ? cause.message : String(cause)),
  };
  if (typed !== undefined) result.category = typed.category;
  return result;
}

/**
 * Attach real, measured diagnostics to a mapped SDK error without overwriting
 * values a more specific layer already set (spec 5.6, AC-49).
 */
export function annotateError(error: unknown, diagnostics: ErrorDiagnostics): void {
  if (!(error instanceof MpesaError)) return;
  if (error.operation === undefined) error.operation = diagnostics.operation;
  if (error.environment === undefined) error.environment = diagnostics.environment;
  if (error.durationMs === undefined) error.durationMs = diagnostics.durationMs;
}

export abstract class MpesaError extends Error {
  public readonly statusCode?: number;
  public readonly requestId?: string;
  public readonly rawResponse?: unknown;
  public readonly category: string;
  /** Real measured elapsed time; set by the request layer, never hardcoded. */
  public durationMs?: number;
  public operation?: string;
  public environment?: string;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      requestId?: string;
      rawResponse?: unknown;
      cause?: Error;
    },
  ) {
    super(message, { cause: options?.cause });
    this.name = this.constructor.name;
    this.statusCode = options?.statusCode;
    this.requestId = options?.requestId;
    this.rawResponse = options?.rawResponse;
    this.category = getErrorCategory(this.name);
  }

  toJSON(): Record<string, unknown> {
    const self = this as { errorCode?: string; retryAfter?: number };
    const json: Record<string, unknown> = {
      name: this.name,
      category: this.category,
      message: scrubSecrets(this.message),
      statusCode: this.statusCode,
      errorCode: self.errorCode,
      requestId: this.requestId,
      retryAfter: self.retryAfter,
      operation: this.operation,
      environment: this.environment,
      durationMs: this.durationMs,
      cause: serializeCause(this.cause),
      // The raw provider body is untrusted and may echo credentials or PII;
      // apply the shared policy before it leaves the process (FR-18, AC-23).
      rawResponse: this.rawResponse === undefined ? undefined : redact(this.rawResponse),
    };
    // Stack traces are development diagnostics only. Production diagnostics
    // must not carry them (FR-40, AC-49).
    if (!isProductionMode() && this.stack !== undefined) {
      json.stack = scrubSecrets(this.stack);
    }
    return json;
  }
}

export class AuthenticationError extends MpesaError {
  constructor(
    message = "Authentication failed. Check your consumer key and secret.",
    options?: { statusCode?: number; requestId?: string; rawResponse?: unknown; cause?: Error },
  ) {
    super(message, options);
  }
}

export class ValidationError extends MpesaError {
  constructor(
    message = "Request validation failed.",
    options?: { statusCode?: number; requestId?: string; rawResponse?: unknown; cause?: Error },
  ) {
    super(message, options);
  }
}

export class TimeoutError extends MpesaError {
  constructor(
    message = "Request timed out.",
    options?: { statusCode?: number; requestId?: string; rawResponse?: unknown; cause?: Error },
  ) {
    super(message, options);
  }
}

export class APIConnectionError extends MpesaError {
  constructor(
    message = "Failed to connect to M-Pesa API.",
    options?: { statusCode?: number; requestId?: string; rawResponse?: unknown; cause?: Error },
  ) {
    super(message, options);
  }
}

export class RateLimitError extends MpesaError {
  public readonly retryAfter?: number;

  constructor(
    message = "Rate limit exceeded.",
    options?: {
      statusCode?: number;
      requestId?: string;
      rawResponse?: unknown;
      retryAfter?: number;
      cause?: Error;
    },
  ) {
    super(message, options);
    this.retryAfter = options?.retryAfter;
  }
}

export class MpesaAPIError extends MpesaError {
  public readonly errorCode?: string;

  constructor(
    message: string,
    options?: {
      statusCode?: number;
      errorCode?: string;
      requestId?: string;
      rawResponse?: unknown;
      cause?: Error;
    },
  ) {
    super(message, options);
    this.errorCode = options?.errorCode;
  }
}

export class WebhookVerificationError extends MpesaError {
  constructor(
    message = "Webhook signature verification failed.",
    options?: { statusCode?: number; requestId?: string; rawResponse?: unknown; cause?: Error },
  ) {
    super(message, options);
  }
}

export function isMpesaError(error: unknown): error is MpesaError {
  return error instanceof MpesaError;
}
