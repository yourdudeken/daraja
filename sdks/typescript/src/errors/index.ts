import { redact, scrubSecrets } from "../utils/redaction.js";

function isProductionMode(): boolean {
  return typeof process !== "undefined" && process.env?.NODE_ENV === "production";
}

export abstract class MpesaError extends Error {
  public readonly statusCode?: number;
  public readonly requestId?: string;
  public readonly rawResponse?: unknown;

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
  }

  toJSON(): Record<string, unknown> {
    const json: Record<string, unknown> = {
      name: this.name,
      message: scrubSecrets(this.message),
      statusCode: this.statusCode,
      requestId: this.requestId,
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
