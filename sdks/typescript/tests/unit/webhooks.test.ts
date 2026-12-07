import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  WebhookManager,
  createWebhookManager,
} from "../../src/webhooks/index.js";
import { WebhookVerificationError } from "../../src/errors/index.js";
import { WebhookRetryQueue } from "../../src/webhooks/retry.js";
import { PersistentWebhookRetryQueue } from "../../src/webhooks/persistent-queue.js";
import type { STKCallbackPayload, B2CCallbackPayload, MpesaResult } from "../../src/types/index.js";

const CHECK_HEADER = "x-internal-callback-check";
const POLICY = {
  secret: "synthetic-policy-secret",
  header: CHECK_HEADER,
  algorithm: "hmac-sha256",
};

function unverifiedManager(): WebhookManager {
  return new WebhookManager({ verifySignature: false });
}

function verifiedManager(): WebhookManager {
  return new WebhookManager(POLICY);
}

function checkContext(rawBody: string, checkValue?: string) {
  return {
    rawBody,
    checkValue:
      checkValue ?? createHmac("sha256", POLICY.secret).update(rawBody).digest("hex"),
    secret: POLICY.secret,
    header: CHECK_HEADER,
    algorithm: POLICY.algorithm,
  };
}

const stkCallbackPayload: STKCallbackPayload = {
  Body: {
    stkCallback: {
      MerchantRequestID: "29115-34620561-1",
      CheckoutRequestID: "ws_CO_191220191020363925",
      ResultCode: 0,
      ResultDesc: "The service request is processed successfully.",
      CallbackMetadata: {
        Item: [
          { Name: "Amount", Value: 1 },
          { Name: "MpesaReceiptNumber", Value: "NLJ7RT61SV" },
          { Name: "TransactionDate", Value: 20191219102015 },
          { Name: "PhoneNumber", Value: 254708374149 },
        ],
      },
    },
  },
};

const b2cCallbackPayload: B2CCallbackPayload = {
  Result: {
    ResultType: 0,
    ResultCode: 0,
    ResultDesc: "Success",
    OriginatorConversationID: "orig-1",
    ConversationID: "conv-1",
    TransactionID: "txn-1",
    ResultParameters: {
      ResultParameter: [{ Key: "TransactionAmount", Value: 100 }],
    },
  },
};

const mpesaResult: MpesaResult = {
  Result: {
    ResultType: 0,
    ResultCode: 0,
    ResultDesc: "Success",
    OriginatorConversationID: "orig-1",
    ConversationID: "conv-1",
    TransactionID: "txn-1",
    ResultParameters: {
      ResultParameter: [{ Key: "Amount", Value: 100 }],
    },
  },
};

describe("WebhookManager", () => {
  it("on registers a handler", async () => {
    const manager = unverifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    await manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("off removes a handler", async () => {
    const manager = unverifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    manager.off("stk:callback", handler);
    await manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload });
    expect(handler).not.toHaveBeenCalled();
  });

  it("handleEvent logs and rethrows handler errors", async () => {
    const manager = unverifiedManager();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    manager.on("stk:callback", () => Promise.reject(new Error("handler failed")));
    await expect(
      manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload }),
    ).rejects.toThrow("handler failed");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("handleEvent with no handlers does nothing", async () => {
    const manager = unverifiedManager();
    await expect(
      manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload }),
    ).resolves.toBeUndefined();
  });

  it("parseSTKCallback parses STK payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseSTKCallback(stkCallbackPayload);
    expect(result.success).toBe(true);
    expect(result.merchantRequestId).toBe("29115-34620561-1");
  });

  it("parseB2CCallback parses B2C payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseB2CCallback(b2cCallbackPayload);
    expect(result.success).toBe(true);
    expect(result.transactionId).toBe("txn-1");
  });

  it("parseB2BCallback parses B2B payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseB2BCallback(mpesaResult);
    expect(result.success).toBe(true);
  });

  it("parseReversalCallback parses reversal payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseReversalCallback(mpesaResult);
    expect(result.success).toBe(true);
  });

  it("parseTransactionStatusCallback parses transaction status payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseTransactionStatusCallback(mpesaResult);
    expect(result.success).toBe(true);
  });

  it("parseAccountBalanceCallback parses account balance payloads", () => {
    const manager = unverifiedManager();
    const result = manager.parseAccountBalanceCallback(mpesaResult);
    expect(result.success).toBe(true);
  });

  it("createC2BValidationResponse returns accept response", () => {
    const manager = unverifiedManager();
    const response = manager.createC2BValidationResponse(true);
    expect(response.ResultCode).toBe("0");
  });

  it("createC2BValidationResponse returns reject response", () => {
    const manager = unverifiedManager();
    const response = manager.createC2BValidationResponse(false);
    expect(response.ResultCode).not.toBe("0");
  });

  it("verifySignature verifies valid HMAC signatures", () => {
    const manager = unverifiedManager();
    const secret = "test-secret";
    const payload = JSON.stringify({ hello: "world" });
    const { createHmac } = require("node:crypto");
    const signature = createHmac("sha256", secret).update(payload).digest("hex");
    expect(manager.verifySignature(payload, signature, secret)).toBe(true);
  });

  it("verifySignature rejects invalid signatures", () => {
    const manager = unverifiedManager();
    expect(manager.verifySignature("payload", "invalid-signature", "secret")).toBe(false);
  });

  it("createWebhookManager creates a manager", () => {
    expect(createWebhookManager({ passkey: "pk" })).toBeInstanceOf(WebhookManager);
  });

  it("defaults verification on and fails closed without an explicit policy", async () => {
    const manager = new WebhookManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);

    expect(manager.isVerificationEnabled).toBe(true);
    expect(manager.hasCompletePolicy).toBe(false);
    await expect(
      manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
    expect(handler).not.toHaveBeenCalled();
  });

  it("requires every explicit policy value", async () => {
    const partialManagers = [
      new WebhookManager({ header: POLICY.header, algorithm: POLICY.algorithm }),
      new WebhookManager({ secret: POLICY.secret, algorithm: POLICY.algorithm }),
      new WebhookManager({ secret: POLICY.secret, header: POLICY.header }),
      new WebhookManager({ ...POLICY, algorithm: "unsupported-algorithm" }),
    ];

    for (const manager of partialManagers) {
      const handler = vi.fn();
      manager.on("stk:callback", handler);
      await expect(
        manager.handleEvent(
          { type: "stk:callback", payload: stkCallbackPayload },
          {
            rawBody: "{}",
            checkValue: createHmac("sha256", POLICY.secret).update("{}").digest("hex"),
          },
        ),
      ).rejects.toBeInstanceOf(WebhookVerificationError);
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("dispatches a correctly typed event for a valid raw body/check value", async () => {
    const manager = verifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    const rawBody = JSON.stringify(stkCallbackPayload);

    await manager.handleEvent(
      { type: "stk:callback", payload: stkCallbackPayload },
      checkContext(rawBody),
    );

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0][0].type).toBe("stk:callback");
  });

  it("rejects every missing or mismatched verification input with zero handlers", async () => {
    const manager = verifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    const event = { type: "stk:callback", payload: stkCallbackPayload } as const;
    const rawBody = JSON.stringify(stkCallbackPayload);
    const valid = checkContext(rawBody);

    const invalidContexts = [
      { ...valid, rawBody: "" },
      { ...valid, checkValue: "" },
      { ...valid, algorithm: "unsupported-algorithm" },
      { ...valid, checkValue: "deadbeef" },
      undefined,
    ];

    for (const context of invalidContexts) {
      await expect(manager.handleEvent(event, context)).rejects.toBeInstanceOf(
        WebhookVerificationError,
      );
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("allows an explicit opt-out for trusted direct dispatch", async () => {
    const manager = unverifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    await manager.handleEvent({ type: "stk:callback", payload: stkCallbackPayload });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("enables verification by default and only disables it explicitly", () => {
    expect(new WebhookManager().isVerificationEnabled).toBe(true);
    expect(createWebhookManager({}).isVerificationEnabled).toBe(true);
    expect(new WebhookManager({ verifySignature: false }).isVerificationEnabled).toBe(false);
  });

  it("verifyRawBody fails closed when the raw body is unavailable", () => {
    const manager = new WebhookManager({ secret: "s", verifySignature: true });
    const signature = createHmac("sha256", "s").update(JSON.stringify({ a: 1 })).digest("hex");
    expect(manager.verifyRawBody(JSON.stringify({ a: 1 }), signature)).toBe(true);
    // Never fall back to re-serialization when raw bytes are missing.
    expect(manager.verifyRawBody(undefined, signature)).toBe(false);
    expect(manager.verifyRawBody("", signature)).toBe(false);
    expect(manager.verifyRawBody(JSON.stringify({ a: 1 }), undefined)).toBe(false);
    expect(manager.verifyRawBody(JSON.stringify({ a: 1 }), "")).toBe(false);
  });

  it("verifyRawBody rejects tampered content and missing secrets", () => {
    const manager = new WebhookManager({ secret: "s", verifySignature: true });
    const signature = createHmac("sha256", "s").update("original").digest("hex");
    expect(manager.verifyRawBody("tampered", signature)).toBe(false);
    expect(new WebhookManager().verifyRawBody("original", signature, "")).toBe(false);
  });
});

describe("WebhookRetryQueue", () => {
  it("enqueues and delivers events", async () => {
    const manager = unverifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    const queue = new WebhookRetryQueue(manager);
    queue.enqueue("stk:callback", stkCallbackPayload);
    await new Promise((r) => setTimeout(r, 50));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("moves failed deliveries to DLQ after max retries", async () => {
    const manager = unverifiedManager();
    manager.on("stk:callback", () => { throw new Error("always fails"); });
    const queue = new WebhookRetryQueue(manager, undefined, 1);
    queue.enqueue("stk:callback", stkCallbackPayload);
    await new Promise((r) => setTimeout(r, 50));
    expect(queue.getDeadLetterQueue()).toHaveLength(1);
  });
});

describe("PersistentWebhookRetryQueue", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "webhook-queue-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("initializes the database and enqueues events", async () => {
    const manager = unverifiedManager();
    const handler = vi.fn();
    manager.on("stk:callback", handler);
    const queue = new PersistentWebhookRetryQueue(manager, {
      dbPath: join(dir, "queue.db"),
      maxRetries: 1,
    });
    await queue.init();
    queue.enqueue("stk:callback", stkCallbackPayload);
    await new Promise((r) => setTimeout(r, 100));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(queue.getQueueSize()).toBe(0);
    queue.close();
  });

  it("moves failed deliveries to DLQ", async () => {
    const manager = unverifiedManager();
    manager.on("stk:callback", () => { throw new Error("always fails"); });
    const queue = new PersistentWebhookRetryQueue(manager, {
      dbPath: join(dir, "queue.db"),
      maxRetries: 1,
    });
    await queue.init();
    queue.enqueue("stk:callback", stkCallbackPayload);
    await new Promise((r) => setTimeout(r, 100));
    expect(queue.getDeadLetterQueue()).toHaveLength(1);
    queue.close();
  });

  it("re-enqueues failed deliveries below max retries", async () => {
    const manager = unverifiedManager();
    manager.on("stk:callback", () => { throw new Error("always fails"); });
    const queue = new PersistentWebhookRetryQueue(manager, {
      dbPath: join(dir, "queue.db"),
      maxRetries: 3,
    });
    await queue.init();
    queue.enqueue("stk:callback", stkCallbackPayload);
    await new Promise((r) => setTimeout(r, 100));
    expect(queue.getQueueSize()).toBeGreaterThan(0);
    queue.close();
  });
});