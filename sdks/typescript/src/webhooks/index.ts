import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  STKCallbackPayload,
  STKCallbackResult,
  B2CCallbackPayload,
  C2BValidationRequest,
  C2BValidationResponse,
  MpesaResult,
} from "../types/index.js";
import { WebhookVerificationError } from "../errors/index.js";
import { scrubSecrets } from "../utils/redaction.js";
import { STKPushService } from "../services/stk-push.js";
import { B2CService } from "../services/b2c.js";
import { C2BService } from "../services/c2b.js";
import { B2BService } from "../services/b2b.js";
import { ReversalService } from "../services/reversal.js";
import { TransactionStatusService } from "../services/transaction-status.js";
import { AccountBalanceService } from "../services/account-balance.js";

export type WebhookEvent =
  | { type: "stk:callback"; payload: STKCallbackPayload }
  | { type: "b2c:result"; payload: B2CCallbackPayload }
  | { type: "b2b:result"; payload: MpesaResult }
  | { type: "reversal:result"; payload: MpesaResult }
  | { type: "transaction:status"; payload: MpesaResult }
  | { type: "account:balance"; payload: MpesaResult }
  | { type: "c2b:validation"; payload: C2BValidationRequest }
  | { type: "c2b:confirmation"; payload: Record<string, unknown> };

export type WebhookHandler = (event: WebhookEvent) => unknown | Promise<unknown>;

/**
 * Context supplied by a trusted entry point after capturing raw request bytes.
 * Overrides let middleware provide a policy that is explicit at that boundary;
 * the manager's own configured values are the default source.
 */
export interface WebhookVerificationContext {
  rawBody: string;
  checkValue: string;
  secret?: string;
  header?: string;
  algorithm?: string;
}

export interface WebhookManagerOptions {
  /** STK Push passkey (kept for backwards compatibility; not used for verification). */
  passkey?: string;
  /** Secret for the integrator's internal callback-authenticity policy. */
  secret?: string;
  /** Header name from which the check value is read. Never assumed by the SDK. */
  header?: string;
  /** Algorithm identifier for the internal policy. Never claimed as provider-native. */
  algorithm?: string;
  /** Enable callback authenticity verification. Enabled by default. */
  verifySignature?: boolean;
}

const SUPPORTED_ALGORITHMS = new Set(["hmac-sha256"]);

function normalizeNonEmpty(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

function normalizeAlgorithm(algorithm: string | undefined): string | undefined {
  return normalizeNonEmpty(algorithm)?.toLowerCase();
}

function verificationError(message: string): WebhookVerificationError {
  return new WebhookVerificationError(message, { statusCode: 401 });
}

export class WebhookManager {
  private handlers = new Map<string, WebhookHandler[]>();
  private readonly secret?: string;
  private readonly header?: string;
  private readonly algorithm?: string;
  private readonly verificationEnabled: boolean;

  constructor(options?: WebhookManagerOptions) {
    this.secret = normalizeNonEmpty(options?.secret);
    this.header = normalizeNonEmpty(options?.header);
    this.algorithm = normalizeAlgorithm(options?.algorithm);
    this.verificationEnabled = options?.verifySignature ?? true;
  }

  /** Whether callback authenticity verification is enabled for this manager. */
  get isVerificationEnabled(): boolean {
    return this.verificationEnabled;
  }

  /** Whether the manager itself carries a complete, supported policy. */
  get hasCompletePolicy(): boolean {
    return Boolean(
      this.secret && this.header && this.algorithm && SUPPORTED_ALGORITHMS.has(this.algorithm),
    );
  }

  /** Configured check-value header name. The secret is never exposed. */
  get checkValueHeader(): string | undefined {
    return this.header;
  }

  /** Configured internal algorithm identifier. */
  get configuredAlgorithm(): string | undefined {
    return this.algorithm;
  }

  /**
   * Whether a verification secret is configured on this manager. The middleware
   * consults this so a configured manager is never silently bypassed.
   */
  get hasSecret(): boolean {
    return this.secret !== undefined;
  }

  private resolvePolicy(context?: WebhookVerificationContext): {
    secret: string;
    header: string;
    algorithm: string;
  } {
    const secret = normalizeNonEmpty(context?.secret) ?? this.secret;
    const header = normalizeNonEmpty(context?.header) ?? this.header;
    const algorithm = normalizeAlgorithm(context?.algorithm) ?? this.algorithm;

    if (!secret || !header || !algorithm) {
      throw verificationError(
        "Webhook authenticity verification requires an explicitly configured secret, header, and algorithm.",
      );
    }
    if (!SUPPORTED_ALGORITHMS.has(algorithm)) {
      throw verificationError(`Unsupported webhook authenticity algorithm: ${algorithm}`);
    }
    return { secret, header, algorithm };
  }

  /**
   * Verify a raw request/check-value pair against the effective internal policy.
   * Missing policy values, missing inputs, and mismatches all throw a typed error.
   */
  verifyWebhookRequest(context?: WebhookVerificationContext): void {
    const { secret } = this.resolvePolicy(context);
    if (!context?.rawBody) {
      throw verificationError("Webhook authenticity verification requires the raw request body.");
    }
    if (!context.checkValue) {
      throw verificationError("Webhook authenticity verification requires a check value.");
    }
    if (!this.verifySignature(context.rawBody, context.checkValue, secret)) {
      throw verificationError("Webhook authenticity check value does not match the raw request body.");
    }
  }

  on(event: WebhookEvent["type"], handler: WebhookHandler): void {
    const existing = this.handlers.get(event) ?? [];
    existing.push(handler);
    this.handlers.set(event, existing);
  }

  off(event: WebhookEvent["type"], handler: WebhookHandler): void {
    const existing = this.handlers.get(event) ?? [];
    this.handlers.set(
      event,
      existing.filter((h) => h !== handler),
    );
  }

  /**
   * Dispatch a callback only after its raw body and check value pass the
   * effective authenticity policy. Direct calls without a verification context
   * are rejected while verification is enabled.
   */
  async handleEvent(
    event: WebhookEvent,
    context?: WebhookVerificationContext,
  ): Promise<void> {
    if (this.verificationEnabled) {
      this.verifyWebhookRequest(context);
    }
    await this.dispatch(event);
  }

  /**
   * Dispatch an event already admitted by a verified entry point (for example,
   * a durable retry queue). This is not a public callback ingress path.
   */
  async dispatchVerifiedEvent(event: WebhookEvent): Promise<void> {
    await this.dispatch(event);
  }

  private async dispatch(event: WebhookEvent): Promise<void> {
    const handlers = this.handlers.get(event.type) ?? [];
    const results = await Promise.allSettled(
      handlers.map((handler) => handler(event)),
    );

    const errors: unknown[] = [];
    for (const result of results) {
      if (result.status === "rejected") {
        const err = result.reason;
        const msg = scrubSecrets(err instanceof Error ? err.message : String(err));
        // Log via console in a structured way without leaking sensitive data
        console.error(JSON.stringify({ level: "ERROR", service: "mpesa-sdk", message: "Webhook handler error", error: msg }));
        errors.push(result.reason);
      }
    }
    if (errors.length > 0) {
      const first = errors[0];
      throw first instanceof Error ? first : new Error(String(first));
    }
  }

  parseSTKCallback(body: unknown): STKCallbackResult {
    return STKPushService.parseCallback(body as STKCallbackPayload);
  }

  parseB2CCallback(body: unknown) {
    return B2CService.parseCallback(body as B2CCallbackPayload);
  }

  parseB2BCallback(body: unknown) {
    return B2BService.parseCallback(body as MpesaResult);
  }

  parseReversalCallback(body: unknown) {
    return ReversalService.parseCallback(body as MpesaResult);
  }

  parseTransactionStatusCallback(body: unknown) {
    return TransactionStatusService.parseCallback(body as MpesaResult);
  }

  parseAccountBalanceCallback(body: unknown) {
    return AccountBalanceService.parseCallback(body as MpesaResult);
  }

  createC2BValidationResponse(accept: boolean): C2BValidationResponse {
    return C2BService.validateTransaction(
      {} as C2BValidationRequest,
      accept,
    );
  }

  verifySignature(payload: string, signature: string, secret: string): boolean {
    const expected = createHmac("sha256", secret)
      .update(payload)
      .digest("hex");
    try {
      return timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    } catch {
      return false;
    }
  }

  /**
   * Verify a signature over the **raw** request bytes.
   *
   * Fails closed: if the raw body (or signature/secret) is unavailable we reject
   * rather than re-serializing the parsed body, which would not reproduce the
   * provider's signature.
   */
  verifyRawBody(
    rawBody: string | undefined | null,
    signature: string | undefined | null,
    secret?: string,
  ): boolean {
    const effectiveSecret = secret ?? this.secret;
    if (!rawBody || !signature || !effectiveSecret) return false;
    return this.verifySignature(rawBody, signature, effectiveSecret);
  }
}

export function createWebhookManager(options?: WebhookManagerOptions): WebhookManager {
  return new WebhookManager(options);
}

export { WebhookRetryQueue } from "./retry.js";
export {
  PersistentWebhookRetryQueue,
  defaultQueuePath,
  SCHEMA_VERSION,
  applySchemaMigrations,
  readSchemaVersion,
} from "./persistent-queue.js";
export type { PersistentWebhookQueueOptions } from "./persistent-queue.js";
