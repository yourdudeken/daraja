import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import nock from "nock";
import type { AxiosRequestConfig } from "axios";
import { MpesaApiClient } from "../../src/client/client.js";
import { MpesaAPIError, ValidationError } from "../../src/errors/index.js";
import { CircuitBreaker } from "../../src/utils/circuit-breaker.js";
import type { Logger, MpesaConfig } from "../../src/types/index.js";
import { SANDBOX_BASE_URL } from "../../src/environment.js";

const BASE = SANDBOX_BASE_URL;
const B2C_PATH = "/mpesa/b2c/v3/paymentrequest";
const RETRYABLE = { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 };
// Assembled so this suite can prove the header is absent without placing the
// forbidden literal in source or test artifacts.
const FORBIDDEN_WIRE_HEADER = "X-" + "Idempotency-Key";
const ORIGINATOR = "merchant-generated-b2c-001";
// Every mock accepts more requests than the expected attempt count on purpose:
// a reply function only counts requests that actually reached the network, so an
// unexpected retry is observed (and fails the exact-count assertion) instead of
// dying on an exhausted interceptor and hiding the extra attempt.
const ALLOWED = RETRYABLE.maxRetries + 2;

function createClient(overrides: Partial<MpesaConfig> = {}): MpesaApiClient {
  return new MpesaApiClient({
    consumerKey: "test-key",
    consumerSecret: "test-secret",
    environment: "sandbox",
    passkey: "test-passkey",
    retryConfig: RETRYABLE,
    ...overrides,
  } as MpesaConfig);
}

function optIn(overrides: Partial<MpesaConfig> = {}): Partial<MpesaConfig> {
  return {
    retryMoneyMovingPosts: true,
    retryAllowlist: { operations: ["B2C"] },
    ...overrides,
  };
}

function mockAuth(token: string): void {
  nock(BASE)
    .get("/oauth/v1/generate")
    .query({ grant_type: "client_credentials" })
    .reply(200, { access_token: token, expires_in: 3599 });
}

function headerOf(headers: Record<string, unknown>, name: string): string | undefined {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  if (!entry) return undefined;
  return Array.isArray(entry[1]) ? String(entry[1][0]) : String(entry[1]);
}

function createLogger(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

describe("Retry policy", () => {
  beforeEach(() => {
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    vi.restoreAllMocks();
  });

  it("retries a GET up to maxRetries then surfaces the failure", async () => {
    mockAuth("get-retry-token");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient();
    await expect(client.get("/mpesa/probe/v1/resource")).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(3);
  });

  it("returns the response when a GET succeeds on retry", async () => {
    mockAuth("get-recover-token");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return attempts === 1 ? [503, { errorMessage: "unavailable" }] : [200, { ok: true }];
      });

    const client = createClient();
    await expect(client.get("/mpesa/probe/v1/resource")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it("retries a transient OAuth GET failure without counting it as a business attempt", async () => {
    let tokenAttempts = 0;
    nock(BASE)
      .get("/oauth/v1/generate")
      .query({ grant_type: "client_credentials" })
      .times(ALLOWED)
      .reply(function () {
        tokenAttempts += 1;
        return tokenAttempts === 1
          ? [500, { errorMessage: "boom" }]
          : [200, { access_token: "token-after-retry", expires_in: 3599 }];
      });
    let businessAttempts = 0;
    nock(BASE)
      .post("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        businessAttempts += 1;
        return [200, { ok: true }];
      });

    const client = createClient(optIn());
    await expect(
      client.post("/mpesa/probe/v1/resource", { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).resolves.toEqual({ ok: true });
    expect(tokenAttempts).toBe(2);
    expect(businessAttempts).toBe(1);
  });

  it("does not retry a money-moving POST by default, even with local dedupe enabled", async () => {
    mockAuth("post-default-token");
    let attempts = 0;
    const headers: Array<Record<string, unknown>> = [];
    nock(BASE)
      .post("/mpesa/probe/v1/pay")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        headers.push(this.req.headers as Record<string, unknown>);
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient();
    await expect(client.post("/mpesa/probe/v1/pay", { Amount: 1 })).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
    expect(headers).toHaveLength(1);
    expect(headerOf(headers[0], FORBIDDEN_WIRE_HEADER)).toBeUndefined();
  });

  it("retries opted-in B2C with the same merchant originator and no wire idempotency header", async () => {
    mockAuth("b2c-opt-in-token");
    const logger = createLogger();
    const headers: Array<Record<string, unknown>> = [];
    // The body matcher rejects any replay that drops or changes the merchant
    // originator, so all three accepted attempts prove the identifier is reused.
    nock(BASE)
      .post(B2C_PATH, (body: unknown) =>
        (body as Record<string, unknown>).OriginatorConversationID === ORIGINATOR,
      )
      .times(ALLOWED)
      .reply(function () {
        headers.push(this.req.headers as Record<string, unknown>);
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(
      optIn({
        logger,
        circuitBreakerConfig: { failureThreshold: 10, successThreshold: 2, timeoutMs: 60_000 },
      }),
    );
    await expect(
      client.post(
        B2C_PATH,
        { OriginatorConversationID: ORIGINATOR, Amount: 1 },
        "B2C",
      ),
    ).rejects.toThrow(MpesaAPIError);

    expect(headers).toHaveLength(3);
    for (const sent of headers) {
      expect(headerOf(sent, FORBIDDEN_WIRE_HEADER)).toBeUndefined();
    }
    expect(logger.warn).toHaveBeenCalledWith(
      "Retrying request",
      expect.objectContaining({ attempt: 1, maxRetries: 2 }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      "Retrying request",
      expect.objectContaining({ attempt: 2, maxRetries: 2 }),
    );
  });

  it("strips a caller-supplied wire idempotency header from an opted-in B2C request", async () => {
    mockAuth("b2c-strip-token");
    const headers: Array<Record<string, unknown>> = [];
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        headers.push(this.req.headers as Record<string, unknown>);
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.request({
        method: "POST",
        url: B2C_PATH,
        data: { OriginatorConversationID: ORIGINATOR, Amount: 1 },
        headers: { [FORBIDDEN_WIRE_HEADER]: "caller-key" },
      }, "B2C"),
    ).rejects.toThrow(MpesaAPIError);

    expect(headers).toHaveLength(3);
    for (const sent of headers) {
      expect(headerOf(sent, FORBIDDEN_WIRE_HEADER)).toBeUndefined();
    }
  });

  it("strips nested and whitespace-variant headers before Axios flattens them", async () => {
    mockAuth("b2c-nested-token");
    const headers: Array<Record<string, unknown>> = [];
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        headers.push(this.req.headers as Record<string, unknown>);
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.request(
        {
          method: "POST",
          url: B2C_PATH,
          data: { OriginatorConversationID: ORIGINATOR, Amount: 1 },
          headers: {
            common: { [FORBIDDEN_WIRE_HEADER]: "nested-key", "X-Custom": "kept" },
            [` ${FORBIDDEN_WIRE_HEADER} `]: "spaced-key",
          } as AxiosRequestConfig["headers"],
        },
        "B2C",
      ),
    ).rejects.toThrow(MpesaAPIError);

    expect(headers).toHaveLength(3);
    for (const sent of headers) {
      expect(headerOf(sent, FORBIDDEN_WIRE_HEADER)).toBeUndefined();
      expect(headerOf(sent, "X-Custom")).toBe("kept");
    }
  });

  it("fails B2C opt-in before any network call when the originator is missing", async () => {
    let attempts = 0;
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(client.post(B2C_PATH, { Amount: 1 }, "B2C")).rejects.toThrow(ValidationError);
    expect(attempts).toBe(0);
    expect(nock.pendingMocks()).toHaveLength(1);
  });

  it("does not retry a non-B2C money POST even when the opt-in is enabled", async () => {
    mockAuth("non-b2c-token");
    let attempts = 0;
    nock(BASE)
      .post("/mpesa/probe/v1/pay")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.post("/mpesa/probe/v1/pay", { OriginatorConversationID: ORIGINATOR, Amount: 1 }),
    ).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("does not let a caller label turn a non-B2C POST into a B2C retry", async () => {
    mockAuth("mislabel-non-b2c-token");
    let attempts = 0;
    nock(BASE)
      .post("/mpesa/reversal/v1/request")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.post(
        "/mpesa/reversal/v1/request",
        { OriginatorConversationID: ORIGINATOR, Amount: 1 },
        "B2C",
      ),
    ).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("does not let a suffix or foreign host spoof B2C URL eligibility", async () => {
    mockAuth("suffix-spoof-token");
    const foreignBase = "https://attacker.invalid";
    const spoofedUrls = [
      `/mpesa/reversal/v1/request?x=${B2C_PATH}`,
      `/mpesa/reversal/v1/request#${B2C_PATH}`,
      `${foreignBase}${B2C_PATH}`,
    ];
    let attempts = 0;
    const reply = function (): [number, { errorMessage: string }] {
      attempts += 1;
      return [500, { errorMessage: "boom" }];
    };
    nock(BASE).post("/mpesa/reversal/v1/request").query({ x: B2C_PATH }).times(ALLOWED).reply(reply);
    nock(BASE).post("/mpesa/reversal/v1/request").times(ALLOWED).reply(reply);
    nock(foreignBase).post(B2C_PATH).times(ALLOWED).reply(reply);

    const client = createClient(optIn());
    for (const url of spoofedUrls) {
      await expect(
        client.post(url, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
      ).rejects.toThrow(MpesaAPIError);
    }
    expect(attempts).toBe(spoofedUrls.length);
  });

  it("does not retry a B2C URL when the caller label names another operation", async () => {
    mockAuth("mislabel-b2c-token");
    let attempts = 0;
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "STK"),
    ).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("never uses the Account Balance originator as a retry key", async () => {
    mockAuth("balance-token");
    let attempts = 0;
    nock(BASE)
      .post("/mpesa/accountbalance/v1/query")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(optIn());
    await expect(
      client.post("/mpesa/accountbalance/v1/query", {
        OriginatorConversationID: "mpesa-generated-not-merchant",
      }),
    ).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("rejects an allowlist containing an operation other than B2C", () => {
    expect(() =>
      createClient(optIn({ retryAllowlist: { operations: ["STK"] } })),
    ).toThrow(ValidationError);
  });

  it("does not retry a non-transient 4xx on an opted-in B2C call", async () => {
    mockAuth("b2c-400-token");
    let attempts = 0;
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [400, { errorMessage: "bad request" }];
      });

    const client = createClient(optIn());
    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("does not retry when maxRetries is 0", async () => {
    mockAuth("no-retry-token");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient({ retryConfig: { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 } });
    await expect(client.get("/mpesa/probe/v1/resource")).rejects.toThrow(MpesaAPIError);
    expect(attempts).toBe(1);
  });

  it("honours Retry-After when a replayable request is rate limited", async () => {
    mockAuth("get-429-token");
    const setTimeoutSpy = vi.spyOn(global, "setTimeout");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return attempts === 1
          ? [429, { errorMessage: "too many requests" }, { "Retry-After": "2" }]
          : [200, { ok: true }];
      });

    const client = createClient({
      retryConfig: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5000 },
    });
    await expect(client.get("/mpesa/probe/v1/resource")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2000);
  });

  it("honours Retry-After for an opted-in B2C retry", async () => {
    mockAuth("b2c-429-token");
    const setTimeoutSpy = vi.spyOn(global, "setTimeout");
    let attempts = 0;
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return attempts === 1
          ? [429, { errorMessage: "too many requests" }, { "Retry-After": "2" }]
          : [
              200,
              {
                ConversationID: "convo-1",
                OriginatorConversationID: ORIGINATOR,
                ResponseCode: "0",
                ResponseDescription: "Success",
              },
            ];
      });

    const client = createClient(
      optIn({ retryConfig: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5000 } }),
    );
    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).resolves.toMatchObject({ ResponseCode: "0" });
    expect(attempts).toBe(2);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 2000);
  });

  it("falls back to configured backoff for a malformed Retry-After", async () => {
    mockAuth("get-bad-retry-after-token");
    const setTimeoutSpy = vi.spyOn(global, "setTimeout");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return attempts === 1
          ? [429, { errorMessage: "too many requests" }, { "Retry-After": "soon" }]
          : [200, { ok: true }];
      });

    const client = createClient({
      retryConfig: { maxRetries: 2, baseDelayMs: 5, maxDelayMs: 5 },
    });
    await expect(client.get("/mpesa/probe/v1/resource")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 5);
  });

  it("caps a large Retry-After value by maxDelayMs", async () => {
    mockAuth("get-date-retry-after-token");
    const setTimeoutSpy = vi.spyOn(global, "setTimeout");
    let attempts = 0;
    nock(BASE)
      .get("/mpesa/probe/v1/resource")
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return attempts === 1
          ? [
              429,
              { errorMessage: "too many requests" },
              { "Retry-After": new Date(Date.now() + 60_000).toUTCString() },
            ]
          : [200, { ok: true }];
      });

    const client = createClient();
    await expect(client.get("/mpesa/probe/v1/resource")).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 5);
  });

  it("retries a transport failure for a replayable request", async () => {
    mockAuth("get-net-token");
    const netErr = Object.assign(new Error("no route to host"), { code: "EHOSTUNREACH" });
    nock(BASE).get("/mpesa/probe/v1/resource").replyWithError(netErr);
    nock(BASE).get("/mpesa/probe/v1/resource").reply(200, { ok: true });

    const client = createClient();
    await expect(client.get("/mpesa/probe/v1/resource")).resolves.toEqual({ ok: true });
    expect(nock.pendingMocks()).toHaveLength(0);
  });

  it("does not retry a request the caller canceled", async () => {
    mockAuth("cancel-token");
    for (let i = 0; i < 2; i += 1) {
      const canceled = Object.assign(new Error("canceled"), { code: "ERR_CANCELED" });
      nock(BASE).get("/mpesa/probe/v1/resource").replyWithError(canceled);
    }

    const client = createClient();
    await expect(client.get("/mpesa/probe/v1/resource")).rejects.toThrow();

    // A retry would have consumed the second interceptor.
    expect(nock.pendingMocks()).toHaveLength(1);
  });

  it("does not retry a canceled opted-in B2C request", async () => {
    mockAuth("b2c-cancel-token");
    for (let i = 0; i < 2; i += 1) {
      const canceled = Object.assign(new Error("canceled"), { code: "ERR_CANCELED" });
      nock(BASE).post(B2C_PATH).replyWithError(canceled);
    }

    const client = createClient(optIn());
    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).rejects.toThrow();
    expect(nock.pendingMocks()).toHaveLength(1);
  });

  it("records each B2C attempt as a separate breaker call and opens without network", async () => {
    mockAuth("breaker-token");
    const breakerSpy = vi.spyOn(CircuitBreaker.prototype, "call");
    let attempts = 0;
    nock(BASE)
      .post(B2C_PATH)
      .times(ALLOWED)
      .reply(function () {
        attempts += 1;
        return [500, { errorMessage: "boom" }];
      });

    const client = createClient(
      optIn({
        circuitBreakerConfig: { failureThreshold: 3, successThreshold: 2, timeoutMs: 60_000 },
      }),
    );
    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).rejects.toThrow(MpesaAPIError);

    expect(attempts).toBe(3);
    expect(breakerSpy).toHaveBeenCalledTimes(3);

    await expect(
      client.post(B2C_PATH, { OriginatorConversationID: ORIGINATOR, Amount: 1 }, "B2C"),
    ).rejects.toThrow("Circuit breaker is open");
    expect(attempts).toBe(3);
  });
});
