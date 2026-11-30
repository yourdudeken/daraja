import { describe, expect, it, vi } from "vitest";
import { AccountBalanceService } from "../../src/services/account-balance.js";
import { B2CService } from "../../src/services/b2c.js";
import { ReversalService } from "../../src/services/reversal.js";
import { TransactionStatusService } from "../../src/services/transaction-status.js";
import { MpesaApiClient } from "../../src/client/client.js";
import { ValidationError } from "../../src/errors/index.js";
import type {
  AccountBalanceRequest,
  B2CRequest,
  ReversalRequest,
  TransactionStatusRequest,
} from "../../src/types/index.js";

type Operation = "b2c" | "reversal" | "transaction-status" | "account-balance";

interface OperationCase {
  operation: Operation;
  initiatorField: "InitiatorName" | "Initiator";
}

const OPERATIONS: OperationCase[] = [
  { operation: "b2c", initiatorField: "InitiatorName" },
  { operation: "reversal", initiatorField: "Initiator" },
  { operation: "transaction-status", initiatorField: "Initiator" },
  { operation: "account-balance", initiatorField: "Initiator" },
];

const CONFIG_INITIATOR = "config-initiator";
const CONFIG_CREDENTIAL = "CONFIG_CREDENTIAL";
const REQUEST_INITIATOR = "request-initiator";
const REQUEST_CREDENTIAL = "REQUEST_CREDENTIAL";

function baseRequest(operation: Operation): Record<string, unknown> {
  switch (operation) {
    case "b2c":
      return {
        OriginatorConversationID: "synthetic-originator",
        CommandID: "BusinessPayment",
        Amount: 100,
        PartyA: 600000,
        PartyB: 254700000001,
        Remarks: "synthetic",
        QueueTimeOutURL: "https://example.invalid/queue",
        ResultURL: "https://example.invalid/result",
      };
    case "reversal":
      return {
        CommandID: "TransactionReversal",
        TransactionID: "synthetic-transaction",
        Amount: 100,
        ReceiverParty: 600000,
        QueueTimeOutURL: "https://example.invalid/queue",
        ResultURL: "https://example.invalid/result",
        Remarks: "synthetic",
      };
    case "transaction-status":
      return {
        CommandID: "TransactionStatusQuery",
        TransactionID: "synthetic-transaction",
        PartyA: 600000,
        ResultURL: "https://example.invalid/result",
        QueueTimeOutURL: "https://example.invalid/queue",
        Remarks: "synthetic",
      };
    case "account-balance":
      return {
        CommandID: "AccountBalance",
        PartyA: 600000,
        Remarks: "synthetic",
        QueueTimeOutURL: "https://example.invalid/queue",
        ResultURL: "https://example.invalid/result",
      };
  }
}

function createClient(config: {
  initiatorName?: string;
  securityCredential?: string;
}): { client: MpesaApiClient; post: ReturnType<typeof vi.fn> } {
  const post = vi.fn().mockResolvedValue({ ResponseCode: "0" });
  const client = {
    post,
    getConfig: () => config,
    getEndpoint: () => "/endpoint",
  } as unknown as MpesaApiClient;
  return { client, post };
}

async function invoke(
  operation: Operation,
  client: MpesaApiClient,
  request: Record<string, unknown>,
): Promise<unknown> {
  switch (operation) {
    case "b2c":
      return new B2CService(client).send(request as unknown as B2CRequest);
    case "reversal":
      return new ReversalService(client).reverse(request as unknown as ReversalRequest);
    case "transaction-status":
      return new TransactionStatusService(client).query(
        request as unknown as TransactionStatusRequest,
      );
    case "account-balance":
      return new AccountBalanceService(client).query(
        request as unknown as AccountBalanceRequest,
      );
  }
}

describe.each(OPERATIONS)(
  "$operation initiator/security credential",
  ({ operation, initiatorField }) => {
    it("fails before HTTP when both are absent", async () => {
      const { client, post } = createClient({});

      await expect(invoke(operation, client, baseRequest(operation))).rejects.toThrow(
        ValidationError,
      );
      expect(post).not.toHaveBeenCalled();
    });

    it("resolves both from config when the request omits them", async () => {
      const { client, post } = createClient({
        initiatorName: CONFIG_INITIATOR,
        securityCredential: CONFIG_CREDENTIAL,
      });

      await invoke(operation, client, baseRequest(operation));

      expect(post).toHaveBeenCalledTimes(1);
      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload[initiatorField]).toBe(CONFIG_INITIATOR);
      expect(payload.SecurityCredential).toBe(CONFIG_CREDENTIAL);
    });

    it("falls back to config for explicit empty request values", async () => {
      const { client, post } = createClient({
        initiatorName: CONFIG_INITIATOR,
        securityCredential: CONFIG_CREDENTIAL,
      });
      const request = {
        ...baseRequest(operation),
        [initiatorField]: "",
        SecurityCredential: "",
      };

      await invoke(operation, client, request);

      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload[initiatorField]).toBe(CONFIG_INITIATOR);
      expect(payload.SecurityCredential).toBe(CONFIG_CREDENTIAL);
    });

    it("uses request values when both are supplied", async () => {
      const { client, post } = createClient({
        initiatorName: CONFIG_INITIATOR,
        securityCredential: CONFIG_CREDENTIAL,
      });
      const request = {
        ...baseRequest(operation),
        [initiatorField]: REQUEST_INITIATOR,
        SecurityCredential: REQUEST_CREDENTIAL,
      };

      await invoke(operation, client, request);

      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload[initiatorField]).toBe(REQUEST_INITIATOR);
      expect(payload.SecurityCredential).toBe(REQUEST_CREDENTIAL);
    });

    it("resolves a request initiator with a config credential", async () => {
      const { client, post } = createClient({ securityCredential: CONFIG_CREDENTIAL });
      const request = {
        ...baseRequest(operation),
        [initiatorField]: REQUEST_INITIATOR,
      };

      await invoke(operation, client, request);

      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload[initiatorField]).toBe(REQUEST_INITIATOR);
      expect(payload.SecurityCredential).toBe(CONFIG_CREDENTIAL);
    });

    it("resolves a config initiator with a request credential", async () => {
      const { client, post } = createClient({ initiatorName: CONFIG_INITIATOR });
      const request = {
        ...baseRequest(operation),
        SecurityCredential: REQUEST_CREDENTIAL,
      };

      await invoke(operation, client, request);

      const payload = post.mock.calls[0][1] as Record<string, unknown>;
      expect(payload[initiatorField]).toBe(CONFIG_INITIATOR);
      expect(payload.SecurityCredential).toBe(REQUEST_CREDENTIAL);
    });

    it("rejects a whitespace-only initiator without HTTP", async () => {
      const { client, post } = createClient({
        initiatorName: CONFIG_INITIATOR,
        securityCredential: CONFIG_CREDENTIAL,
      });
      const request = { ...baseRequest(operation), [initiatorField]: "   " };

      await expect(invoke(operation, client, request)).rejects.toThrow(ValidationError);
      expect(post).not.toHaveBeenCalled();
    });

    it("rejects a whitespace-only security credential without HTTP", async () => {
      const { client, post } = createClient({
        initiatorName: CONFIG_INITIATOR,
        securityCredential: CONFIG_CREDENTIAL,
      });
      const request = { ...baseRequest(operation), SecurityCredential: "   " };

      await expect(invoke(operation, client, request)).rejects.toThrow(ValidationError);
      expect(post).not.toHaveBeenCalled();
    });

    it("names only the missing field in the error", async () => {
      const { client, post } = createClient({ securityCredential: CONFIG_CREDENTIAL });
      let error: unknown;
      try {
        await invoke(operation, client, baseRequest(operation));
      } catch (err) {
        error = err;
      }

      expect(error).toBeInstanceOf(ValidationError);
      const rendered = JSON.stringify(
        error instanceof ValidationError ? error.toJSON() : String(error),
      );
      expect(rendered).toContain(initiatorField);
      expect(rendered).not.toContain(CONFIG_CREDENTIAL);
      expect(rendered).not.toContain(CONFIG_INITIATOR);
      expect(post).not.toHaveBeenCalled();
    });

    it("names SecurityCredential in the error without values", async () => {
      const { client, post } = createClient({ initiatorName: CONFIG_INITIATOR });
      const request = {
        ...baseRequest(operation),
        [initiatorField]: REQUEST_INITIATOR,
      };
      let error: unknown;
      try {
        await invoke(operation, client, request);
      } catch (err) {
        error = err;
      }

      expect(error).toBeInstanceOf(ValidationError);
      const rendered = JSON.stringify(
        error instanceof ValidationError ? error.toJSON() : String(error),
      );
      expect(rendered).toContain("SecurityCredential");
      expect(rendered).not.toContain(CONFIG_INITIATOR);
      expect(rendered).not.toContain(REQUEST_INITIATOR);
      expect(post).not.toHaveBeenCalled();
    });
  },
);
