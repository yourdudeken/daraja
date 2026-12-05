import { describe, it, expect, vi } from "vitest";
import { createHmac } from "node:crypto";
import { createExpressMiddleware } from "../../src/middleware/express.js";
import { createFastifyPlugin } from "../../src/middleware/fastify.js";
import { WebhookManager } from "../../src/webhooks/index.js";
import { classifyC2BCallback } from "../../src/utils/index.js";
import { ValidationError } from "../../src/errors/index.js";
import type { WebhookEvent } from "../../src/webhooks/index.js";

const CHECK_HEADER = "x-internal-callback-check";
const POLICY = {
  secret: "synthetic-policy-secret",
  header: CHECK_HEADER,
  algorithm: "hmac-sha256",
};

interface FakeResponse {
  statusCode: number;
  body?: unknown;
  status: (code: number) => FakeResponse;
  json: (body: unknown) => void;
}

function captureResponse(): FakeResponse {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
    },
  };
  return res;
}

function b2bResultBody() {
  return {
    Result: {
      ResultType: "0",
      ResultCode: "0",
      ResultDesc: "The service request is processed successfully",
      OriginatorConversationID: "626f6ddf-ab37-4650-b882-b1de92ec9aa4",
      TransactionID: "QKA81LK5CY",
      ResultParameters: {
        ResultParameter: [
          { Key: "DebitAccountBalance", Value: "100" },
          { Key: "DebitPartyAffectedAccountBalance", Value: "Working Account|KES|346568.83" },
          { Key: "TransCompletedTime", Value: "20221110110717" },
          { Key: "ReceiverPartyPublicName", Value: "000000- Biller Company" },
          { Key: "Currency", Value: "KES" },
        ],
      },
    },
  };
}

function b2cResultBody() {
  return {
    Result: {
      ResultType: 0,
      ResultCode: 0,
      ResultDesc: "The service request is processed successfully.",
      TransactionID: "SG632NMUAB",
      ResultParameters: {
        ResultParameter: [
          { Key: "TransactionAmount", Value: 10 },
          { Key: "TransactionReceipt", Value: "SG632NMUAB" },
          { Key: "ReceiverPartyPublicName", Value: "254705912645 - NICHOLAS JOHN SONGOK" },
          { Key: "TransactionCompletedDateTime", Value: "06.07.2024 22:48:52" },
          { Key: "B2CUtilityAccountAvailableFunds", Value: 8959269.6 },
          { Key: "B2CWorkingAccountAvailableFunds", Value: 1199371.0 },
        ],
      },
    },
  };
}

function c2bBody(orgAccountBalance: string) {
  // Both validation and confirmation callbacks carry a `TransID`; the shape
  // difference is the (blank vs populated) OrgAccountBalance field.
  return {
    TransactionType: "CustomerPayBillOnline",
    TransID: "synthetic-trans-id",
    TransTime: "20240101000000",
    TransAmount: "100.00",
    BusinessShortCode: "600000",
    BillRefNumber: "synthetic-ref",
    InvoiceNumber: "",
    OrgAccountBalance: orgAccountBalance,
    ThirdPartyTransID: "",
    MSISDN: "254708374149",
    FirstName: "Synth",
    MiddleName: "",
    LastName: "Etic",
  };
}

function makeHandler() {
  const handleEvent = vi.fn(async (_event: WebhookEvent) => {});
  const webhookManager = {
    handleEvent,
    on: () => {},
    isVerificationEnabled: false,
    checkValueHeader: undefined,
    verifyWebhookRequest: () => {},
    dispatchVerifiedEvent: handleEvent,
  } as unknown as WebhookManager;
  return { handleEvent, webhookManager };
}

function signature(rawBody: string, secret = POLICY.secret): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

function verifiedManager(): WebhookManager {
  return new WebhookManager(POLICY);
}

interface FakeFastify {
  post: (path: string, handler: (req: any, reply: any) => Promise<unknown>) => void;
  get: (path: string, handler: (req: any, reply: any) => Promise<unknown>) => void;
  postHandler?: (req: any, reply: any) => Promise<unknown>;
}

async function runFastify(
  plugin: ReturnType<typeof createFastifyPlugin>,
  body: unknown,
  wm: WebhookManager,
): Promise<void> {
  const fastify: FakeFastify = {
    post: (_path, handler) => {
      fastify.postHandler = handler;
    },
    get: () => {},
  };
  await plugin(fastify);
  if (!fastify.postHandler) {
    throw new Error("no post handler registered");
  }
  const reply = { status: () => ({ send: () => {} }) };
  await fastify.postHandler({ body, headers: {} }, reply);
  void wm;
}

describe("middleware result routing", () => {
  for (const framework of ["express", "fastify"] as const) {
    describe(framework, () => {
      const run = async (body: unknown, wm: WebhookManager) => {
        if (framework === "express") {
          const mw = createExpressMiddleware({ webhookManager: wm });
          await mw(
            { method: "POST", path: "/mpesa/webhook", body, headers: {} },
            captureResponse(),
            () => {},
          );
        } else {
          await runFastify(createFastifyPlugin({ webhookManager: wm }), body, wm);
        }
      };

      it("routes BusinessPayBill result to b2b:result (DebitPartyAffectedAccountBalance)", async () => {
        const { handleEvent, webhookManager } = makeHandler();

        await run(b2bResultBody(), webhookManager);

        expect(handleEvent).toHaveBeenCalledTimes(1);
        const event = handleEvent.mock.calls[0][0] as WebhookEvent;
        expect(event.type).toBe("b2b:result");
      });

      it("keeps routing B2C result to b2c:result", async () => {
        const { handleEvent, webhookManager } = makeHandler();

        await run(b2cResultBody(), webhookManager);

        expect(handleEvent).toHaveBeenCalledTimes(1);
        const event = handleEvent.mock.calls[0][0] as WebhookEvent;
        expect(event.type).toBe("b2c:result");
      });

      it("routes a validation callback with a TransID to c2b:validation by shape", async () => {
        const { handleEvent, webhookManager } = makeHandler();

        await run(c2bBody(""), webhookManager);

        expect(handleEvent).toHaveBeenCalledTimes(1);
        const event = handleEvent.mock.calls[0][0] as WebhookEvent;
        expect(event.type).toBe("c2b:validation");
      });

      it("routes a confirmation callback to c2b:confirmation by shape", async () => {
        const { handleEvent, webhookManager } = makeHandler();

        await run(c2bBody("1000.00"), webhookManager);

        expect(handleEvent).toHaveBeenCalledTimes(1);
        const event = handleEvent.mock.calls[0][0] as WebhookEvent;
        expect(event.type).toBe("c2b:confirmation");
      });
    });
  }
});

describe("classifyC2BCallback", () => {
  it("does not use TransID presence as the discriminator", () => {
    expect(classifyC2BCallback(c2bBody(""))).toBe("c2b:validation");
    expect(classifyC2BCallback(c2bBody("1234.00"))).toBe("c2b:confirmation");
  });

  it("rejects an ambiguous payload with a typed validation error", () => {
    const { TransID: _transID, ...missingTransID } = c2bBody("0.00");
    expect(() => classifyC2BCallback(missingTransID)).toThrow(ValidationError);
    expect(() => classifyC2BCallback(["not-an-object"])).toThrow(ValidationError);
  });
});

describe("webhook authenticity fail-closed middleware", () => {
  const expressRequest = (rawBody?: string, checkValue?: string) => ({
    method: "POST",
    path: "/mpesa/webhook",
    headers: checkValue ? { [CHECK_HEADER]: checkValue } : {},
    body: b2cResultBody(),
    rawBody,
  });

  async function runExpress(
    wm: WebhookManager,
    req: ReturnType<typeof expressRequest>,
    options: Record<string, unknown> = {},
  ) {
    const mw = createExpressMiddleware({ webhookManager: wm, ...options });
    const res = captureResponse();
    await mw(req, res, () => {});
    return res.statusCode;
  }

  async function runFastifyRequest(
    wm: WebhookManager,
    req: { body: unknown; headers: Record<string, string>; rawBody?: string },
    options: Record<string, unknown> = {},
  ) {
    const plugin = createFastifyPlugin({ webhookManager: wm, ...options });
    const routes: Record<string, (req: any, reply: any) => Promise<unknown>> = {};
    await plugin({
      post: (path, handler) => {
        routes[path] = handler;
      },
      get: () => {},
    });
    const reply = {
      code: 0,
      status(code: number) {
        reply.code = code;
        return reply;
      },
      send() {},
    };
    await routes["/mpesa/webhook"]!(req, reply);
    return reply.code;
  }

  it("rejects a callback from a manager with no explicit policy and runs zero handlers", async () => {
    const wm = new WebhookManager();
    const dispatch = vi.spyOn(wm, "dispatchVerifiedEvent").mockResolvedValue(undefined);
    const rawBody = JSON.stringify(b2cResultBody());

    expect(await runExpress(wm, expressRequest(rawBody, signature(rawBody)))).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("rejects missing raw body, check value, algorithm, header, secret, and mismatch", async () => {
    const cases: Array<{
      name: string;
      wm: WebhookManager;
      req: ReturnType<typeof expressRequest>;
    }> = [];
    const rawBody = JSON.stringify(b2cResultBody());
    const checkValue = signature(rawBody);
    cases.push(
      { name: "raw body", wm: verifiedManager(), req: expressRequest(undefined, checkValue) },
      { name: "check value", wm: verifiedManager(), req: expressRequest(rawBody) },
      {
        name: "secret",
        wm: new WebhookManager({ header: CHECK_HEADER, algorithm: POLICY.algorithm }),
        req: expressRequest(rawBody, checkValue),
      },
      {
        name: "header",
        wm: new WebhookManager({ secret: POLICY.secret, algorithm: POLICY.algorithm }),
        req: expressRequest(rawBody, checkValue),
      },
      {
        name: "algorithm",
        wm: new WebhookManager({ secret: POLICY.secret, header: CHECK_HEADER }),
        req: expressRequest(rawBody, checkValue),
      },
      {
        name: "mismatch",
        wm: verifiedManager(),
        req: expressRequest(rawBody, "deadbeef"),
      },
    );

    for (const { wm, req } of cases) {
      const dispatch = vi.spyOn(wm, "dispatchVerifiedEvent").mockResolvedValue(undefined);
      expect(await runExpress(wm, req)).toBe(401);
      expect(dispatch).not.toHaveBeenCalled();
    }
  });

  it("dispatches exactly once for a valid raw body/check value in Express and Fastify", async () => {
    const body = b2cResultBody();
    const rawBody = JSON.stringify(body);
    const checkValue = signature(rawBody);

    const expressManager = verifiedManager();
    const expressDispatch = vi
      .spyOn(expressManager, "dispatchVerifiedEvent")
      .mockResolvedValue(undefined);
    expect(await runExpress(expressManager, expressRequest(rawBody, checkValue))).toBe(200);
    expect(expressDispatch).toHaveBeenCalledTimes(1);
    expect(expressDispatch.mock.calls[0][0].type).toBe("b2c:result");

    const fastifyManager = verifiedManager();
    const fastifyDispatch = vi
      .spyOn(fastifyManager, "dispatchVerifiedEvent")
      .mockResolvedValue(undefined);
    expect(
      await runFastifyRequest(fastifyManager, {
        body,
        rawBody,
        headers: { [CHECK_HEADER]: checkValue },
      }),
    ).toBe(200);
    expect(fastifyDispatch).toHaveBeenCalledTimes(1);
  });

  it("rejects missing policy and verification inputs in Fastify with zero handlers", async () => {
    const body = b2cResultBody();
    const rawBody = JSON.stringify(body);
    const checkValue = signature(rawBody);

    const unconfigured = new WebhookManager();
    const unconfiguredDispatch = vi
      .spyOn(unconfigured, "dispatchVerifiedEvent")
      .mockResolvedValue(undefined);
    expect(
      await runFastifyRequest(unconfigured, {
        body,
        rawBody,
        headers: { [CHECK_HEADER]: checkValue },
      }),
    ).toBe(401);
    expect(unconfiguredDispatch).not.toHaveBeenCalled();

    for (const request of [
      { body, headers: { [CHECK_HEADER]: checkValue } },
      { body, rawBody, headers: {} },
    ]) {
      const manager = verifiedManager();
      const dispatch = vi.spyOn(manager, "dispatchVerifiedEvent").mockResolvedValue(undefined);
      expect(await runFastifyRequest(manager, request)).toBe(401);
      expect(dispatch).not.toHaveBeenCalled();
    }
  });

  it("rejects a tampered raw body even when the parsed body matches the check value", async () => {
    const wm = verifiedManager();
    const dispatch = vi.spyOn(wm, "dispatchVerifiedEvent").mockResolvedValue(undefined);
    const checkValue = signature(JSON.stringify(b2cResultBody()));

    expect(await runExpress(wm, expressRequest("tampered", checkValue))).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("supports an explicit verification opt-out with a real default manager", async () => {
    const expressManager = new WebhookManager();
    expect(expressManager.isVerificationEnabled).toBe(true);
    const expressDispatch = vi
      .spyOn(expressManager, "dispatchVerifiedEvent")
      .mockResolvedValue(undefined);
    expect(
      await runExpress(expressManager, expressRequest(undefined), { verifySignature: false }),
    ).toBe(200);
    expect(expressDispatch).toHaveBeenCalledTimes(1);

    const fastifyManager = new WebhookManager();
    expect(fastifyManager.isVerificationEnabled).toBe(true);
    const fastifyDispatch = vi
      .spyOn(fastifyManager, "dispatchVerifiedEvent")
      .mockResolvedValue(undefined);
    expect(
      await runFastifyRequest(
        fastifyManager,
        { body: b2cResultBody(), headers: {} },
        { verifySignature: false },
      ),
    ).toBe(200);
    expect(fastifyDispatch).toHaveBeenCalledTimes(1);
  });
});

describe("canonical health across Express and Fastify", () => {
  type HealthResult = { status: number; body: Record<string, any> };

  async function runExpressHealth(tokenOk: boolean): Promise<HealthResult> {
    const client = {
      getAccessToken: tokenOk
        ? vi.fn().mockResolvedValue("token")
        : vi.fn().mockRejectedValue(new Error("no token")),
      getConfig: () => ({ environment: "sandbox" }),
    };
    const mw = createExpressMiddleware({
      webhookManager: new WebhookManager(),
      mpesaClient: client as never,
    });
    const res = captureResponse();
    await mw({ method: "GET", path: "/mpesa/health", headers: {} }, res, () => {});
    return { status: res.statusCode, body: res.body as Record<string, any> };
  }

  async function runFastifyHealth(tokenOk: boolean): Promise<HealthResult> {
    const client = {
      getAccessToken: tokenOk
        ? vi.fn().mockResolvedValue("token")
        : vi.fn().mockRejectedValue(new Error("no token")),
      getConfig: () => ({ environment: "sandbox" }),
    };
    const plugin = createFastifyPlugin({
      webhookManager: new WebhookManager(),
      mpesaClient: client as never,
    });
    let healthHandler: ((req: unknown, reply: unknown) => Promise<unknown>) | undefined;
    await plugin({
      post: () => {},
      get: (_path: string, handler: typeof healthHandler) => {
        healthHandler = handler;
      },
    });
    const reply = {
      code: 0,
      body: undefined as unknown,
      status(code: number) {
        reply.code = code;
        return reply;
      },
      send(body: unknown) {
        reply.body = body;
        return reply;
      },
    };
    await healthHandler!({}, reply);
    return { status: reply.code, body: reply.body as Record<string, any> };
  }

  const assertCanonical = (result: HealthResult, status: "healthy" | "degraded") => {
    expect(result.body.status).toBe(status);
    expect(result.body.tokenOk).toBe(status === "healthy");
    expect(result.body.environment).toBe("sandbox");
    expect(result.body.runtime).toEqual({ name: "node", version: expect.any(String) });
    expect(typeof result.body.checkedAt).toBe("string");
    expect(Object.keys(result.body).sort()).toEqual([
      "checkedAt",
      "environment",
      "runtime",
      "status",
      "tokenOk",
    ]);
  };

  it("returns healthy 200 on both surfaces", async () => {
    const express = await runExpressHealth(true);
    expect(express.status).toBe(200);
    assertCanonical(express, "healthy");

    const fastify = await runFastifyHealth(true);
    expect(fastify.status).toBe(200);
    assertCanonical(fastify, "healthy");
  });

  it("returns degraded 503 with the same rule on both surfaces", async () => {
    const express = await runExpressHealth(false);
    expect(express.status).toBe(503);
    assertCanonical(express, "degraded");

    const fastify = await runFastifyHealth(false);
    expect(fastify.status).toBe(503);
    assertCanonical(fastify, "degraded");
  });
});
