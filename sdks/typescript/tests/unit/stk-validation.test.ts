import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nock from "nock";
import { MpesaApiClient } from "../../src/client/client.js";
import { SANDBOX_BASE_URL } from "../../src/environment.js";
import { ValidationError } from "../../src/errors/index.js";
import { STKPushService } from "../../src/services/stk-push.js";
import type {
  Logger,
  MpesaConfig,
  STKPushRequest,
  STKQueryRequest,
} from "../../src/types/index.js";

const BASE = SANDBOX_BASE_URL;
const PUSH_PATH = "/mpesa/stkpush/v1/processrequest";
const QUERY_PATH = "/mpesa/stkpushquery/v1/query";
const SHORTCODE = 174379;
const PASSKEY = "UNIQUE_PK_VALUE";
const TIMESTAMP = "20260101093000";
const TIMESTAMP_13 = TIMESTAMP.slice(0, 13);
const NON_DIGIT_TIMESTAMP = "2026010X093000";
const UNICODE_DIGIT_TIMESTAMP = "١٢٣٤٥٦٧٨٩٠١٢٣٤";
const EXPLICIT_MIDDLE = "SYNTHETIC_MIDDLE";
const BAD_MIDDLE = "SHOULD_NOT_APPEAR_IN_ERROR";
const CONSUMER_SECRET = "SENSITIVE_CONSUMER_SECRET";
const ACCESS_TOKEN = "SENSITIVE_TOKEN";
const PHONE = 254700000001;
const CHECKOUT_ID = "ws_CO_SYNTHETIC";
const NO_RETRY = { maxRetries: 0, baseDelayMs: 1, maxDelayMs: 5 };

const EXPLICIT_PASSWORD = Buffer.from(
  `${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP}`,
).toString("base64");
const UNPADDED_PASSWORD = Buffer.from(`${SHORTCODE}MID${TIMESTAMP}`)
  .toString("base64")
  .replace(/=+$/, "");
const NON_CANONICAL_BASE64_PASSWORD = "MTc0Mzc5TUlEMjAyNjAxMDEwOTMwMDD=";
const INVALID_UTF8_PASSWORD = "MTc0Mzc5/zIwMjYwMTAxMDkzMDAw";
const BAD_BASE64_PASSWORD = "not-base64!!!";
const WRONG_SHORTCODE_PASSWORD = Buffer.from(
  `999999${EXPLICIT_MIDDLE}${TIMESTAMP}`,
).toString("base64");
const EMPTY_MIDDLE_PASSWORD = Buffer.from(`${SHORTCODE}${TIMESTAMP}`).toString("base64");
const WRONG_SUFFIX_PASSWORD = Buffer.from(
  `${SHORTCODE}${EXPLICIT_MIDDLE}20260101093001`,
).toString("base64");
const PASSKEY_MISMATCH_PASSWORD = Buffer.from(
  `${SHORTCODE}${BAD_MIDDLE}${TIMESTAMP}`,
).toString("base64");

const STK_RESPONSE = {
  MerchantRequestID: "mri-synthetic",
  CheckoutRequestID: "cri-synthetic",
  ResponseCode: "0",
  ResponseDescription: "Success",
  CustomerMessage: "Success",
};
const QUERY_RESPONSE = {
  ResponseCode: "0",
  ResponseDescription: "Success",
  MerchantRequestID: "mri-synthetic",
  CheckoutRequestID: "cri-synthetic",
  ResultCode: "0",
  ResultDesc: "Success",
};

const FORBIDDEN_TOKENS = [
  PASSKEY,
  EXPLICIT_MIDDLE,
  BAD_MIDDLE,
  CONSUMER_SECRET,
  ACCESS_TOKEN,
  EXPLICIT_PASSWORD,
  BAD_BASE64_PASSWORD,
  NON_CANONICAL_BASE64_PASSWORD,
  INVALID_UTF8_PASSWORD,
  WRONG_SHORTCODE_PASSWORD,
  EMPTY_MIDDLE_PASSWORD,
  WRONG_SUFFIX_PASSWORD,
  PASSKEY_MISMATCH_PASSWORD,
  `${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP}`,
  `${SHORTCODE}${BAD_MIDDLE}${TIMESTAMP}`,
];

function pushRequest(password = "", timestamp = ""): STKPushRequest {
  return {
    BusinessShortCode: SHORTCODE,
    Password: password,
    Timestamp: timestamp,
    TransactionType: "CustomerPayBillOnline",
    Amount: 100,
    PartyA: PHONE,
    PartyB: SHORTCODE,
    PhoneNumber: PHONE,
    CallBackURL: "https://example.invalid/callback",
    AccountReference: "REF123",
    TransactionDesc: "Payment",
  };
}

function queryRequest(password = "", timestamp = ""): STKQueryRequest {
  return {
    BusinessShortCode: String(SHORTCODE),
    Password: password,
    Timestamp: timestamp,
    CheckoutRequestID: CHECKOUT_ID,
  };
}

function expectSafeValidationError(
  error: unknown,
  fields: string[],
  logger: Logger,
  extraForbidden: string[] = [],
): void {
  expect(error).toBeInstanceOf(ValidationError);
  const validationError = error as ValidationError;
  expect(validationError.name).toBe("ValidationError");
  const loggerCalls = [
    logger.debug,
    logger.info,
    logger.warn,
    logger.error,
  ].flatMap((spy) => (vi.isMockFunction(spy) ? spy.mock.calls : []));
  const rendered = [
    validationError.message,
    JSON.stringify(validationError.toJSON()),
    JSON.stringify(loggerCalls),
  ].join("\n");
  for (const field of fields) {
    expect(rendered).toContain(field);
  }
  for (const token of [...FORBIDDEN_TOKENS, ...extraForbidden]) {
    expect(rendered).not.toContain(token);
  }
}

async function expectValidationFailure(
  call: Promise<unknown>,
  fields: string[],
  logger: Logger,
  extraForbidden: string[] = [],
): Promise<void> {
  const error = await call.catch((caught: unknown) => caught);
  expectSafeValidationError(error, fields, logger, extraForbidden);
}

describe("STK auth fail-closed validation", () => {
  let logger: Logger;
  let authCount: number;
  let pushCount: number;
  let queryCount: number;

  beforeEach(() => {
    nock.disableNetConnect();
    authCount = 0;
    pushCount = 0;
    queryCount = 0;
    logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    nock(BASE)
      .get("/oauth/v1/generate")
      .query({ grant_type: "client_credentials" })
      .times(20)
      .reply(() => {
        authCount += 1;
        return [200, { access_token: ACCESS_TOKEN, expires_in: 3599 }];
      });
    nock(BASE)
      .post(PUSH_PATH)
      .times(20)
      .reply(() => {
        pushCount += 1;
        return [200, STK_RESPONSE];
      });
    nock(BASE)
      .post(QUERY_PATH)
      .times(20)
      .reply(() => {
        queryCount += 1;
        return [200, QUERY_RESPONSE];
      });
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createService(passkey?: string): {
    service: STKPushService;
    post: ReturnType<typeof vi.spyOn>;
    token: ReturnType<typeof vi.spyOn>;
  } {
    const client = new MpesaApiClient({
      consumerKey: "offline-key",
      consumerSecret: CONSUMER_SECRET,
      environment: "sandbox",
      passkey,
      logger,
      retryConfig: NO_RETRY,
    } as MpesaConfig);
    return {
      service: new STKPushService(client),
      post: vi.spyOn(client, "post"),
      token: vi.spyOn(client, "getAccessToken"),
    };
  }

  function expectNoHttp(post: ReturnType<typeof vi.spyOn>, token: ReturnType<typeof vi.spyOn>) {
    expect(post).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
    expect(authCount).toBe(0);
    expect(pushCount).toBe(0);
    expect(queryCount).toBe(0);
  }

  function invoke(
    operation: "initiate" | "query",
    service: STKPushService,
    request: STKPushRequest | STKQueryRequest,
  ): Promise<unknown> {
    return operation === "initiate"
      ? service.initiate(request as STKPushRequest)
      : service.query(request as STKQueryRequest);
  }

  it.each(["initiate", "query"] as const)(
    "%s fails closed without a passkey or explicit values",
    async (operation) => {
      const { service, post, token } = createService("");
      const request = operation === "initiate" ? pushRequest() : queryRequest();

      await expectValidationFailure(
        invoke(operation, service, request),
        ["STK", "Password", "Timestamp"],
        logger,
      );

      expectNoHttp(post, token);
    },
  );

  const invalidCases: Array<{
    id: string;
    passkey?: string;
    password: string;
    timestamp: string;
    fields: string[];
  }> = [
    {
      id: "timestamp_13_digits",
      password: Buffer.from(`${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP_13}`).toString("base64"),
      timestamp: TIMESTAMP_13,
      fields: ["Timestamp"],
    },
    {
      id: "timestamp_non_digit",
      password: EXPLICIT_PASSWORD,
      timestamp: NON_DIGIT_TIMESTAMP,
      fields: ["Timestamp"],
    },
    {
      id: "timestamp_unicode_digits",
      password: EXPLICIT_PASSWORD,
      timestamp: UNICODE_DIGIT_TIMESTAMP,
      fields: ["Timestamp"],
    },
    {
      id: "password_not_base64",
      password: BAD_BASE64_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["Password"],
    },
    {
      id: "password_missing_padding",
      password: UNPADDED_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["Password"],
    },
    {
      id: "password_non_canonical_base64",
      password: NON_CANONICAL_BASE64_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["Password"],
    },
    {
      id: "password_invalid_utf8",
      password: INVALID_UTF8_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["Password"],
    },
    {
      id: "password_wrong_shortcode",
      password: WRONG_SHORTCODE_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["BusinessShortCode", "Timestamp"],
    },
    {
      id: "password_empty_middle_segment",
      password: EMPTY_MIDDLE_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["BusinessShortCode", "Timestamp"],
    },
    {
      id: "password_wrong_timestamp_suffix",
      password: WRONG_SUFFIX_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["BusinessShortCode", "Timestamp"],
    },
    {
      id: "password_middle_mismatch_with_configured_passkey",
      passkey: PASSKEY,
      password: PASSKEY_MISMATCH_PASSWORD,
      timestamp: TIMESTAMP,
      fields: ["Password", "passkey"],
    },
  ];

  it.each(["initiate", "query"] as const)(
    "%s rejects invalid explicit values before token or STK HTTP",
    async (operation) => {
      for (const testCase of invalidCases) {
        const { service, post, token } = createService(testCase.passkey);
        const request =
          operation === "initiate"
            ? pushRequest(testCase.password, testCase.timestamp)
            : queryRequest(testCase.password, testCase.timestamp);
        await expectValidationFailure(invoke(operation, service, request), testCase.fields, logger, [
          BAD_MIDDLE,
        ]);

        expectNoHttp(post, token);
        vi.restoreAllMocks();
      }
    },
  );

  it("validates the generated timestamp before token or STK HTTP", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(500, 0, 1, 9, 30, 0));
    const { service, post, token } = createService(PASSKEY);

    await expectValidationFailure(service.initiate(pushRequest()), ["Timestamp"], logger);

    expectNoHttp(post, token);
  });

  it.each(["initiate", "query"] as const)(
    "%s accepts valid explicit values without a passkey",
    async (operation) => {
      const { service, post } = createService("");
      const request =
        operation === "initiate"
          ? pushRequest(EXPLICIT_PASSWORD, TIMESTAMP)
          : queryRequest(EXPLICIT_PASSWORD, TIMESTAMP);
      const result = (await invoke(operation, service, request)) as { ResponseCode: string };

      expect(result.ResponseCode).toBe("0");
      expect(authCount).toBe(1);
      expect(post).toHaveBeenCalledTimes(1);
      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload.Password).toBe(EXPLICIT_PASSWORD);
      expect(payload.Timestamp).toBe(TIMESTAMP);
      if (operation === "initiate") {
        expect(pushCount).toBe(1);
        expect(queryCount).toBe(0);
      } else {
        expect(queryCount).toBe(1);
        expect(pushCount).toBe(0);
      }
    },
  );

  it.each(["initiate", "query"] as const)(
    "%s generates values that decode exactly from the configured passkey",
    async (operation) => {
      const { service, post } = createService(PASSKEY);
      const request = operation === "initiate" ? pushRequest() : queryRequest();
      const result = (await invoke(operation, service, request)) as { ResponseCode: string };

      expect(result.ResponseCode).toBe("0");
      expect(authCount).toBe(1);
      expect(post).toHaveBeenCalledTimes(1);
      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      const timestamp = String(payload.Timestamp);
      expect(timestamp).toMatch(/^\d{14}$/);
      expect(payload.Password).toBe(
        Buffer.from(`${SHORTCODE}${PASSKEY}${timestamp}`).toString("base64"),
      );
    },
  );
});
