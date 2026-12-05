import { describe, it, expect, vi } from "vitest";
import { AccountBalanceService } from "../../src/services/account-balance.js";
import { MpesaApiClient } from "../../src/client/client.js";
import { ValidationError } from "../../src/errors/index.js";
import type {
  AccountBalanceRequest,
  AccountBalanceResponse,
} from "../../src/types/index.js";
import { accountBalanceSixPart } from "../fixtures/canonical-payloads.js";

function createFakeClient(): MpesaApiClient {
  const post = vi.fn().mockResolvedValue({
    OriginatorConversationID: "16917-22577599-3",
    ConversationID: "AG_20200206_00005e091a8ec6b9eac5",
    ResponseCode: "0",
    ResponseDescription: "Accept the service request successfully.",
  } satisfies AccountBalanceResponse);
  const client = {
    post,
    getConfig: () => ({
      securityCredential: "test-cred",
      initiatorName: "test-init",
    }),
    getEndpoint: (name: string) =>
      name === "ACCOUNT_BALANCE" ? "/mpesa/accountbalance/v1/query" : "",
  } as unknown as MpesaApiClient;
  return client;
}

function baseRequest(overrides: Partial<AccountBalanceRequest> = {}): AccountBalanceRequest {
  return {
    CommandID: "AccountBalance",
    PartyA: 603021,
    Remarks: "OK",
    QueueTimeOutURL: "https://mydomain.com/query/queue/",
    ResultURL: "https://mydomain.com/query/result/",
    ...overrides,
  };
}

describe("AccountBalanceService", () => {
  describe("query", () => {
    it("should default IdentifierType to 4 when omitted", async () => {
      const client = createFakeClient();
      const service = new AccountBalanceService(client);

      await service.query(baseRequest());

      const sentPayload = client.post.mock.calls[0][1];
      expect(sentPayload).toMatchObject({ IdentifierType: 4 });
    });

    it("should preserve an explicit IdentifierType", async () => {
      const client = createFakeClient();
      const service = new AccountBalanceService(client);

      await service.query(baseRequest({ IdentifierType: 2 }));

      const sentPayload = client.post.mock.calls[0][1];
      expect(sentPayload).toMatchObject({ IdentifierType: 2 });
    });

    it("should require PartyA", async () => {
      const client = createFakeClient();
      const service = new AccountBalanceService(client);

      await expect(
        service.query(baseRequest({ PartyA: undefined as unknown as number })),
      ).rejects.toThrow(ValidationError);
    });

    it("should send the request to the ACCOUNT_BALANCE endpoint", async () => {
      const client = createFakeClient();
      const service = new AccountBalanceService(client);

      await service.query(baseRequest());

      expect(client.post).toHaveBeenCalledWith(
        "/mpesa/accountbalance/v1/query",
        expect.objectContaining({ CommandID: "AccountBalance" }),
      );
    });
  });

  describe("parseBalanceString", () => {
    it("exposes the sixth field as unmappedValue", () => {
      const result = AccountBalanceService.parseBalanceString(
        "Working Account|KES|100.10|20.20|0.00|7.77",
      );

      expect(result.workingAccount).toMatchObject({
        accountName: "Working Account",
        currency: "KES",
        availableBalance: "100.10",
        unclearedFunds: "20.20",
        reservedFunds: "0.00",
        unmappedValue: "7.77",
      });
    });

    it("parses a full documented multi-account string", () => {
      const result = AccountBalanceService.parseBalanceString(
        "Working Account|KES|700000.00|700000.00|0.00|0.00" +
          "&Float Account|KES|0.00|0.00|0.00|0.00" +
          "&Utility Account|KES|228037.00|228037.00|0.00|0.00" +
          "&Charges Paid Account|KES|-1540.00|-1540.00|0.00|0.00" +
          "&Organization Settlement Account|KES|0.00|0.00|0.00|0.00",
      );

      expect(result.workingAccount?.availableBalance).toBe("700000.00");
      expect(result.floatAccount).toBeDefined();
      expect(result.utilityAccount?.currency).toBe("KES");
      expect(result.chargesPaidAccount?.availableBalance).toBe("-1540.00");
      expect(result.organizationSettlementAccount).toBeDefined();
    });

    it("rejects a record with too few fields", () => {
      expect(() =>
        AccountBalanceService.parseBalanceString("Working Account|KES|100.10|20.20|0.00"),
      ).toThrow(/expected 6/);
    });

    it("rejects a record with too many fields", () => {
      expect(() =>
        AccountBalanceService.parseBalanceString(
          "Working Account|KES|100.10|20.20|0.00|7.77|extra",
        ),
      ).toThrow(/expected 6/);
    });

    it("rejects a non-decimal amount", () => {
      expect(() =>
        AccountBalanceService.parseBalanceString(
          "Working Account|KES|not-a-number|20.20|0.00|7.77",
        ),
      ).toThrow(/non-decimal/);
    });

    it("rejects a non-decimal sixth field", () => {
      expect(() =>
        AccountBalanceService.parseBalanceString(
          "Working Account|KES|100.10|20.20|0.00|not-a-number",
        ),
      ).toThrow(/non-decimal/);
    });

    it.each(["1E3", " 1.00 ", "+1.00", "NaN", "Infinity"])(
      "rejects the non-canonical decimal spelling %p",
      (value) => {
        // Both SDKs accept only plain decimal strings; exponent notation,
        // surrounding whitespace, and a leading plus are not canonical.
        expect(() =>
          AccountBalanceService.parseBalanceString(
            `Working Account|KES|100.10|20.20|0.00|${value}`,
          ),
        ).toThrow(/non-decimal/);
      },
    );

    it("parses the canonical AC-10 six-part fixture", () => {
      const result = AccountBalanceService.parseBalanceString(
        accountBalanceSixPart.resultParameterValue,
      );

      expect(result.workingAccount).toMatchObject(accountBalanceSixPart.parsed);
    });

    it("rejects a malformed string", () => {
      expect(() => AccountBalanceService.parseBalanceString("not-a-balance")).toThrow(
        ValidationError,
      );
    });
  });

  describe("parseCallback", () => {
    it("rejects a payload without a Result object", () => {
      expect(() => AccountBalanceService.parseCallback({} as never)).toThrow(
        ValidationError,
      );
    });

    it("does not echo callback values in the validation message", () => {
      const error = (() => {
        try {
          AccountBalanceService.parseCallback({
            Result: { ResultCode: 0, ResultDesc: "ok", secret: "customer-data" },
          } as never);
          return undefined;
        } catch (err) {
          return err;
        }
      })();

      expect(error).toBeInstanceOf(ValidationError);
      expect((error as Error).message).not.toContain("customer-data");
    });
  });
});