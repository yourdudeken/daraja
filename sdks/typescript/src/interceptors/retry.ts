import type { AxiosError } from "axios";
import {
  APIConnectionError,
  AuthenticationError,
  MpesaAPIError,
  MpesaError,
  RateLimitError,
  TimeoutError,
  ValidationError,
} from "../errors/index.js";
import { calculateBackoff } from "../utils/index.js";
import type { RetryConfig } from "../types/index.js";

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30000,
};

export const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);
// Transport-level failures Node can report for a request that never produced a
// response. Deliberately an allow-list: an unlisted code is simply not retried,
// and `ERR_CANCELED` (a caller aborting) must never be retried.
const RETRYABLE_ERROR_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ERR_NETWORK",
]);

const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Safe-to-replay methods under the HTTP contract, independent of payload. */
export function isReplayableMethod(method: string | undefined): boolean {
  return IDEMPOTENT_METHODS.has((method ?? "").toUpperCase());
}

/**
 * Whether a mapped SDK error is a transient HTTP or transport outcome.
 *
 * Canceled requests, validation/authentication failures, and non-transient 4xx
 * responses are deliberately excluded. The response interceptor maps an Axios
 * failure into this taxonomy before the retry loop sees it, so the original
 * transport code is read from the typed cause when no HTTP status is present.
 */
export function isRetryableFailure(error: unknown): boolean {
  if (error instanceof AuthenticationError || error instanceof ValidationError) {
    return false;
  }
  if (!(error instanceof MpesaError)) return false;
  if (error.statusCode !== undefined) {
    return RETRYABLE_STATUS_CODES.has(error.statusCode);
  }
  const code = (error.cause as AxiosError | undefined)?.code;
  return typeof code === "string" ? RETRYABLE_ERROR_CODES.has(code) : false;
}

/** Backoff for a retryable failure; HTTP 429 uses Retry-After as client behavior. */
export function retryDelayMs(error: unknown, attempt: number, config: RetryConfig): number {
  if (error instanceof RateLimitError && error.retryAfter !== undefined) {
    return error.retryAfter * 1000;
  }
  return calculateBackoff(attempt, config.baseDelayMs, config.maxDelayMs);
}

export function mapAxiosError(error: AxiosError): Error {
  const status = error.response?.status;
  const data = error.response?.data as Record<string, unknown> | undefined;
  const requestId = (data?.requestId as string) ?? (error.config?.headers?.["X-Request-ID"] as string);

  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") {
    return new TimeoutError("Request to M-Pesa API timed out.", {
      statusCode: status,
      requestId,
      rawResponse: data,
      cause: error,
    });
  }

  if (
    error.code === "ECONNREFUSED" ||
    error.code === "ENOTFOUND" ||
    error.code === "ERR_NETWORK"
  ) {
    return new APIConnectionError("Failed to connect to M-Pesa API.", {
      statusCode: status,
      requestId,
      rawResponse: data,
      cause: error,
    });
  }

  if (status === 429) {
    const retryAfter = parseInt(
      error.response?.headers?.["retry-after"] as string ?? "60",
      10,
    );
    return new RateLimitError("M-Pesa API rate limit exceeded.", {
      statusCode: status,
      requestId,
      rawResponse: data,
      retryAfter,
      cause: error,
    });
  }

  if (status === 401) {
    return new AuthenticationError(
      "M-Pesa API authentication failed. Check your consumer key/secret.",
      { statusCode: status, requestId, rawResponse: data, cause: error },
    );
  }

  return new MpesaAPIError(
    (data?.errorMessage as string) ?? error.message,
    {
      statusCode: status,
      errorCode: data?.errorCode as string,
      requestId,
      rawResponse: data,
      cause: error,
    },
  );
}
