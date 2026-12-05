import { describe, it, expect } from "vitest";
import {
  MpesaError,
  AuthenticationError,
  ValidationError,
  TimeoutError,
  APIConnectionError,
  RateLimitError,
  MpesaAPIError,
  WebhookVerificationError,
  isMpesaError,
} from "../../src/errors/index.js";

describe("Errors", () => {
  it("should create AuthenticationError", () => {
    const err = new AuthenticationError("Auth failed", {
      statusCode: 401,
      requestId: "req-123",
      rawResponse: { error: "unauthorized" },
    });
    expect(err).toBeInstanceOf(MpesaError);
    expect(err.message).toBe("Auth failed");
    expect(err.statusCode).toBe(401);
    expect(err.requestId).toBe("req-123");
    expect(isMpesaError(err)).toBe(true);
  });

  it("should create RateLimitError with retryAfter", () => {
    const err = new RateLimitError("Too many requests", {
      statusCode: 429,
      retryAfter: 60,
    });
    expect(err.retryAfter).toBe(60);
    expect(err.statusCode).toBe(429);
  });

  it("should create MpesaAPIError with errorCode", () => {
    const err = new MpesaAPIError("Bad request", {
      errorCode: "400.002.02",
      rawResponse: { errorCode: "400.002.02" },
    });
    expect(err.errorCode).toBe("400.002.02");
  });

  it("should create ValidationError for invalid inputs", () => {
    const err = new ValidationError("Invalid phone number");
    expect(err.name).toBe("ValidationError");
  });

  it("should create TimeoutError", () => {
    const err = new TimeoutError("Request timed out", {
      statusCode: 408,
    });
    expect(err.name).toBe("TimeoutError");
  });

  it("should create APIConnectionError", () => {
    const err = new APIConnectionError("Connection refused", {
      cause: new Error("ECONNREFUSED"),
    });
    expect(err.cause).toBeDefined();
  });

  it("should create WebhookVerificationError", () => {
    const err = new WebhookVerificationError();
    expect(err.message).toContain("signature");
  });

  it("should serialize to JSON", () => {
    const err = new AuthenticationError("fail", {
      statusCode: 401,
      requestId: "abc",
    });
    const json = err.toJSON();
    expect(json.name).toBe("AuthenticationError");
    expect(json.message).toBe("fail");
    expect(json.statusCode).toBe(401);
  });

  it("should support isMpesaError type guard", () => {
    expect(isMpesaError(new ValidationError())).toBe(true);
    expect(isMpesaError(new Error())).toBe(false);
    expect(isMpesaError(null)).toBe(false);
    expect(isMpesaError("string")).toBe(false);
  });
});

describe("toJSON redaction", () => {
  it("redacts raw response secrets and PII", () => {
    const err = new MpesaAPIError("failed", {
      rawResponse: {
        consumerSecret: "topsecret",
        securityCredential: { nested: "value" },
        phoneNumber: "254712345678",
        idNumber: "12345678",
        amount: 100,
      },
    });
    const json = err.toJSON() as { rawResponse: Record<string, unknown> };
    expect(JSON.stringify(json)).not.toContain("topsecret");
    expect(json.rawResponse.consumerSecret).toBe("[REDACTED]");
    expect(json.rawResponse.securityCredential).toBe("[REDACTED]");
    expect(json.rawResponse.phoneNumber).toBe("2547******78");
    expect(json.rawResponse.idNumber).toBe("[REDACTED]");
    expect(json.rawResponse.amount).toBe(100);
  });

  it("scrubs inline secrets from the message", () => {
    const err = new ValidationError("failed token=abc123");
    expect(String(err.toJSON().message)).not.toContain("abc123");
  });

  it("omits the stack in production mode", () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const json = new ValidationError("boom").toJSON();
      expect(json).not.toHaveProperty("stack");
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
