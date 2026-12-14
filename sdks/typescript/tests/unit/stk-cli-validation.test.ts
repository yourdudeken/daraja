import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nock from "nock";
import {
  stkPushCommand,
  stkQueryCommand,
} from "../../src/cli/commands/stk-push.js";
import { MpesaApiClient } from "../../src/client/client.js";
import { MpesaAPIError } from "../../src/errors/index.js";

const SHORTCODE = "174379";
const PASSKEY = "UNIQUE_PK_VALUE";
const TIMESTAMP = "20260101093000";
const TIMESTAMP_13 = TIMESTAMP.slice(0, 13);
const EXPLICIT_MIDDLE = "SYNTHETIC_MIDDLE";
const BAD_MIDDLE = "SHOULD_NOT_APPEAR_IN_ERROR";
const CONSUMER_SECRET = "SENSITIVE_CONSUMER_SECRET";
const ACCESS_TOKEN = "SENSITIVE_TOKEN";
const PHONE = "254700000001";
const CHECKOUT_ID = "ws_CO_SYNTHETIC";
const PROVIDER_MARKER = "SENSITIVE_PROVIDER_MARKER";
const RAW_BODY_MARKER = "SENSITIVE_RAW_BODY";
const REQUEST_ID = "req-synthetic";

const EXPLICIT_PASSWORD = Buffer.from(
  `${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP}`,
).toString("base64");
const BAD_BASE64_PASSWORD = "not-base64!!!";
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
  PASSKEY_MISMATCH_PASSWORD,
  PROVIDER_MARKER,
  RAW_BODY_MARKER,
  `${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP}`,
  `${SHORTCODE}${BAD_MIDDLE}${TIMESTAMP}`,
];

type CliOperation = "stk-push" | "stk-query";

function baseArgs(operation: CliOperation): string[] {
  const args = [
    "node",
    "test",
    "--consumer-key",
    "offline-key",
    "--consumer-secret",
    CONSUMER_SECRET,
    "--shortcode",
    SHORTCODE,
  ];
  if (operation === "stk-push") {
    args.push("--phone", PHONE, "--amount", "100");
  } else {
    args.push("--checkout-id", CHECKOUT_ID);
  }
  return args;
}

function commandFor(operation: CliOperation) {
  return operation === "stk-push" ? stkPushCommand : stkQueryCommand;
}

function withOptionValue(args: string[], flag: string, value: string): string[] {
  const index = args.indexOf(flag);
  if (index < 0 || index + 1 >= args.length) {
    throw new Error(`missing value for ${flag}`);
  }
  const updated = [...args];
  updated[index + 1] = value;
  return updated;
}

async function parseCli(operation: CliOperation, args: string[]): Promise<void> {
  const command = commandFor(operation);
  // Commander keeps option values on the singleton command between parses.
  for (const option of command.options) {
    command.setOptionValueWithSource(option.attributeName(), option.defaultValue, "default");
  }
  await command.parseAsync(args);
}

function expectSafeCliError(
  errorSpy: ReturnType<typeof vi.spyOn>,
  fields: string[],
): void {
  const payload = JSON.parse(String(errorSpy.mock.lastCall?.[0])) as Record<string, unknown>;
  expect(payload.level).toBe("ERROR");
  expect(payload.errorType).toBe("ValidationError");
  const rendered = JSON.stringify(payload);
  for (const field of fields) {
    expect(rendered).toContain(field);
  }
  for (const token of FORBIDDEN_TOKENS) {
    expect(rendered).not.toContain(token);
  }
}

describe("STK CLI fail-closed validation", () => {
  let logSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;
  let postSpy: ReturnType<typeof vi.spyOn>;
  let tokenSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nock.disableNetConnect();
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    postSpy = vi.spyOn(MpesaApiClient.prototype, "post");
    tokenSpy = vi.spyOn(MpesaApiClient.prototype, "getAccessToken");
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function expectNoHttp(): void {
    expect(postSpy).not.toHaveBeenCalled();
    expect(tokenSpy).not.toHaveBeenCalled();
  }

  it.each(["stk-push", "stk-query"] as const)(
    "%s fails closed without a passkey or explicit values",
    async (operation) => {
      await parseCli(operation, baseArgs(operation));

      expectSafeCliError(errorSpy, ["STK", "Password", "Timestamp"]);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expectNoHttp();
    },
  );

  const invalidNumericCases: Array<{
    id: string;
    operation: CliOperation;
    flag: string;
    value: string;
    field: string;
  }> = [
    {
      id: "shortcode_trailing_junk",
      operation: "stk-query",
      flag: "--shortcode",
      value: `${SHORTCODE}abc`,
      field: "BusinessShortCode",
    },
    {
      id: "amount_not_numeric",
      operation: "stk-push",
      flag: "--amount",
      value: "abc",
      field: "Amount",
    },
  ];

  it.each(invalidNumericCases)(
    "$id rejects malformed numeric options before HTTP",
    async ({ operation, flag, value, field }) => {
      const args = withOptionValue(baseArgs(operation), flag, value);

      await parseCli(operation, args);

      expectSafeCliError(errorSpy, [field]);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expectNoHttp();
    },
  );

  const invalidCases: Array<{
    id: string;
    passkey?: string;
    args: string[];
    fields: string[];
  }> = [
    {
      id: "password_not_base64",
      args: ["--password", BAD_BASE64_PASSWORD, "--timestamp", TIMESTAMP],
      fields: ["Password"],
    },
    {
      id: "timestamp_13_digits",
      args: [
        "--password",
        Buffer.from(`${SHORTCODE}${EXPLICIT_MIDDLE}${TIMESTAMP_13}`).toString("base64"),
        "--timestamp",
        TIMESTAMP_13,
      ],
      fields: ["Timestamp"],
    },
    {
      id: "password_only",
      args: ["--password", EXPLICIT_PASSWORD],
      fields: ["Password", "Timestamp"],
    },
    {
      id: "timestamp_only",
      args: ["--timestamp", TIMESTAMP],
      fields: ["Password", "Timestamp"],
    },
    {
      id: "configured_passkey_mismatch",
      passkey: PASSKEY,
      args: ["--password", PASSKEY_MISMATCH_PASSWORD, "--timestamp", TIMESTAMP],
      fields: ["Password"],
    },
  ];

  it.each(["stk-push", "stk-query"] as const)(
    "%s rejects invalid explicit values before token or STK HTTP",
    async (operation) => {
      for (const testCase of invalidCases) {
        errorSpy.mockClear();
        exitSpy.mockClear();
        postSpy.mockClear();
        tokenSpy.mockClear();
        const args = baseArgs(operation);
        if (testCase.passkey) {
          args.push("--passkey", testCase.passkey);
        }
        args.push(...testCase.args);

        await parseCli(operation, args);

        expectSafeCliError(errorSpy, testCase.fields);
        expect(exitSpy).toHaveBeenCalledWith(1);
        expectNoHttp();
      }
    },
  );

  it.each(["stk-push", "stk-query"] as const)(
    "%s validates the generated timestamp before token or STK HTTP",
    async (operation) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(500, 0, 1, 9, 30, 0));
      const args = [...baseArgs(operation), "--passkey", PASSKEY];

      await parseCli(operation, args);

      expectSafeCliError(errorSpy, ["Timestamp"]);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expectNoHttp();
    },
  );

  it.each(["stk-push", "stk-query"] as const)(
    "%s accepts valid explicit values without a passkey",
    async (operation) => {
      const expectedResponse = operation === "stk-push" ? STK_RESPONSE : QUERY_RESPONSE;
      postSpy.mockImplementation(async () => expectedResponse);
      const args = [
        ...baseArgs(operation),
        "--password",
        EXPLICIT_PASSWORD,
        "--timestamp",
        TIMESTAMP,
      ];

      await parseCli(operation, args);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(exitSpy).not.toHaveBeenCalledWith(1);
      expect(postSpy).toHaveBeenCalledTimes(1);
      const payload = postSpy.mock.calls[0][1] as Record<string, unknown>;
      expect(payload.Password).toBe(EXPLICIT_PASSWORD);
      expect(payload.Timestamp).toBe(TIMESTAMP);
      expect(logSpy).toHaveBeenCalledWith(JSON.stringify(expectedResponse, null, 2));
    },
  );

  it.each(["stk-push", "stk-query"] as const)(
    "%s generates a payload that decodes exactly from the configured passkey",
    async (operation) => {
      const expectedResponse = operation === "stk-push" ? STK_RESPONSE : QUERY_RESPONSE;
      postSpy.mockImplementation(async () => expectedResponse);
      const args = [...baseArgs(operation), "--passkey", PASSKEY];

      await parseCli(operation, args);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(postSpy).toHaveBeenCalledTimes(1);
      const payload = postSpy.mock.calls[0][1] as Record<string, unknown>;
      const timestamp = String(payload.Timestamp);
      expect(timestamp).toMatch(/^\d{14}$/);
      expect(payload.Password).toBe(
        Buffer.from(`${SHORTCODE}${PASSKEY}${timestamp}`).toString("base64"),
      );
    },
  );

  it.each(["stk-push", "stk-query"] as const)(
    "%s omits provider error-body text from CLI JSON errors",
    async (operation) => {
      postSpy.mockRejectedValue(
        new MpesaAPIError(PROVIDER_MARKER, {
          statusCode: 500,
          requestId: REQUEST_ID,
          rawResponse: { errorMessage: RAW_BODY_MARKER },
        }),
      );
      const args = [
        ...baseArgs(operation),
        "--password",
        EXPLICIT_PASSWORD,
        "--timestamp",
        TIMESTAMP,
      ];

      await parseCli(operation, args);

      const payload = JSON.parse(String(errorSpy.mock.lastCall?.[0])) as Record<string, unknown>;
      expect(payload.level).toBe("ERROR");
      expect(payload.errorType).toBe("MpesaAPIError");
      expect(payload.requestId).toBe(REQUEST_ID);
      expect(payload.error).toBe("Request failed");
      const rendered = JSON.stringify(payload);
      for (const token of FORBIDDEN_TOKENS) {
        expect(rendered).not.toContain(token);
      }
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(tokenSpy).not.toHaveBeenCalled();
    },
  );
});
