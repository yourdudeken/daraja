import { describe, it, expect, vi } from "vitest";
import { getAllTools, applyToolPolicy, type Tool } from "../src/tools/index.js";

vi.mock("daraja-sdk-ts", () => ({
  Mpesa: vi.fn().mockImplementation(() => ({})),
  C2BHakikishaHandler: {
    buildResponse: vi.fn().mockImplementation(
      (requestId: string, accountName: string, accountNumber: string, shortcode: string, timestamp?: string) => ({
        requestId,
        timestamp: timestamp ?? 1750000000,
        accountName,
        accountNumber,
        shortcode,
      }),
    ),
  },
}));

function findTool(name: string): Tool {
  const tool = getAllTools().find((t) => t.name === name);
  if (!tool) throw new Error(`tool not found: ${name}`);
  return tool;
}

function mockClient() {
  return {
    stkPush: { initiate: vi.fn().mockResolvedValue({}), query: vi.fn().mockResolvedValue({}) },
    c2b: { registerURL: vi.fn().mockResolvedValue({}), simulate: vi.fn().mockResolvedValue({}) },
    b2c: { send: vi.fn().mockResolvedValue({}) },
    businessGoods: { buyGoods: vi.fn().mockResolvedValue({}), payBill: vi.fn().mockResolvedValue({}) },
    reversal: { reverse: vi.fn().mockResolvedValue({}) },
    transactionStatus: { query: vi.fn().mockResolvedValue({}) },
    accountBalance: { query: vi.fn().mockResolvedValue({}) },
    dynamicQR: { generate: vi.fn().mockResolvedValue({}) },
    queryOrgInfo: { query: vi.fn().mockResolvedValue({}) },
    imsi: { query: vi.fn().mockResolvedValue({}) },
    swap: { query: vi.fn().mockResolvedValue({}) },
    ageOnNetwork: { check: vi.fn().mockResolvedValue({}) },
    iot: {
      getAllSIMs: vi.fn().mockResolvedValue({}),
      queryLifeCycleStatus: vi.fn().mockResolvedValue({}),
      queryCustomerInfo: vi.fn().mockResolvedValue({}),
      activateSIM: vi.fn().mockResolvedValue({}),
      getActivationTrends: vi.fn().mockResolvedValue({}),
      renameAsset: vi.fn().mockResolvedValue({}),
      suspendUnsuspend: vi.fn().mockResolvedValue({}),
      searchMessages: vi.fn().mockResolvedValue({}),
      filterMessages: vi.fn().mockResolvedValue({}),
      deleteMessageThread: vi.fn().mockResolvedValue({}),
      getAllMessages: vi.fn().mockResolvedValue({}),
      sendSingleMessage: vi.fn().mockResolvedValue({}),
      deleteMessage: vi.fn().mockResolvedValue({}),
    },
    mobileNumberValidation: { validate: vi.fn().mockResolvedValue({}) },
    b2bExpress: { send: vi.fn().mockResolvedValue({}) },
    billManager: {
      optIn: vi.fn().mockResolvedValue({}),
      sendSingleInvoice: vi.fn().mockResolvedValue({}),
      sendBulkInvoice: vi.fn().mockResolvedValue({}),
      reconciliation: vi.fn().mockResolvedValue({}),
      cancelSingleInvoice: vi.fn().mockResolvedValue({}),
      cancelBulkInvoices: vi.fn().mockResolvedValue({}),
      changeOptIn: vi.fn().mockResolvedValue({}),
    },
    ratiba: { createStandingOrder: vi.fn().mockResolvedValue({}) },
    taxRemittance: { remit: vi.fn().mockResolvedValue({}) },
    b2cHakikisha: { validate: vi.fn().mockResolvedValue({}) },
  } as never;
}

describe("tool registry", () => {
  it("returns all 22 tools", () => {
    const tools = getAllTools();
    expect(tools).toHaveLength(22);
  });

  it("no longer bundles the trimmed low-value tools", () => {
    const names = getAllTools().map((t) => t.name);
    expect(names).not.toContain("health_check");
    expect(names).not.toContain("generate_timestamp");
  });

  it("each tool has name, description, inputSchema, and handler", () => {
    const tools = getAllTools();
    for (const tool of tools) {
      expect(tool.name).toBeDefined();
      expect(tool.description).toBeDefined();
      expect(typeof tool.handler).toBe("function");
      expect(tool.inputSchema).toBeDefined();
    }
  });

  it("tool names are unique", () => {
    const tools = getAllTools();
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("tool policy", () => {
  it("read-only mode filters down to the safe subset", () => {
    const tools = applyToolPolicy(getAllTools(), { readOnly: true });
    const names = tools.map((t) => t.name);
    expect(names).toContain("stk_query");
    expect(names).toContain("transaction_status");
    expect(names).toContain("c2b_hakikisha");
    // Money-moving / side-effect tools must never appear in read-only mode.
    expect(names).not.toContain("stk_push");
    expect(names).not.toContain("b2c_payment");
    expect(names).not.toContain("b2b_payment");
    expect(names).not.toContain("reversal");
    expect(names).not.toContain("c2b_register_url");
    expect(names).not.toContain("c2b_simulate");
    expect(names).not.toContain("b2b_express");
    expect(names).not.toContain("bill_manager");
    expect(names).not.toContain("ratiba");
    expect(names).not.toContain("tax_remittance");
    expect(names).not.toContain("iot_sim");
  });

  it("allowlist intersects with read-only mode", () => {
    const tools = applyToolPolicy(getAllTools(), {
      readOnly: true,
      allowedTools: ["stk_query", "b2c_payment"],
    });
    expect(tools.map((t) => t.name)).toEqual(["stk_query"]);
  });

  it("allowlist alone restricts to the listed tools", () => {
    const tools = applyToolPolicy(getAllTools(), {
      readOnly: false,
      allowedTools: ["query_org_info"],
    });
    expect(tools.map((t) => t.name)).toEqual(["query_org_info"]);
  });

  it("returns tools untouched when no policy is given", () => {
    const tools = applyToolPolicy(getAllTools(), undefined);
    expect(tools).toHaveLength(22);
  });

  it("hides sandbox-only tools in production, regardless of allowlist", () => {
    const names = applyToolPolicy(getAllTools(), undefined, "production").map((t) => t.name);
    expect(names).not.toContain("c2b_simulate");
    expect(names).toContain("stk_push");

    const allowlisted = applyToolPolicy(
      getAllTools(),
      { readOnly: false, allowedTools: ["c2b_simulate", "stk_push"] },
      "production",
    ).map((t) => t.name);
    expect(allowlisted).toEqual(["stk_push"]);
  });

  it("keeps sandbox-only tools in the sandbox environment", () => {
    const names = applyToolPolicy(getAllTools(), undefined, "sandbox").map((t) => t.name);
    expect(names).toContain("c2b_simulate");
  });

  it("treats any non-sandbox environment value as production", () => {
    for (const env of ["prod", "Production", "PRODUCTION", "live"]) {
      const names = applyToolPolicy(getAllTools(), undefined, env).map((t) => t.name);
      expect(names).not.toContain("c2b_simulate");
    }
  });
});

describe("stk_push tool", () => {
  it("calls client.stkPush.initiate with correct request", async () => {
    const mockInitiate = vi.fn().mockResolvedValue({ CheckoutRequestID: "ws_CO_123" });
    const mockClient = {
      stkPush: { initiate: mockInitiate },
    } as never;

    const result = await findTool("stk_push").handler(
      {
        businessShortCode: 174379,
        amount: 1000,
        partyA: "254712345678",
        partyB: "174379",
        phoneNumber: "254712345678",
        accountReference: "Test",
        transactionDesc: "Test",
      },
      mockClient
    );

    expect(mockInitiate).toHaveBeenCalledWith(
      expect.objectContaining({
        BusinessShortCode: 174379,
        Amount: 1000,
        PartyA: "254712345678",
      })
    );
    expect(result).toEqual({ CheckoutRequestID: "ws_CO_123" });
  });
});

describe("stk_query tool", () => {
  it("calls client.stkPush.query", async () => {
    const mockQuery = vi.fn().mockResolvedValue({ ResponseCode: "0" });
    const mockClient = { stkPush: { query: mockQuery } } as never;

    await findTool("stk_query").handler(
      { checkoutRequestID: "ws_CO_123", businessShortCode: 174379 },
      mockClient
    );

    expect(mockQuery).toHaveBeenCalledWith(
      expect.objectContaining({ CheckoutRequestID: "ws_CO_123" })
    );
  });
});

describe("c2b_register_url tool", () => {
  it("calls client.c2b.registerURL with default response type", async () => {
    const client = mockClient();
    await findTool("c2b_register_url").handler(
      { shortCode: "600984", validationURL: "https://example.com/v", confirmationURL: "https://example.com/c" },
      client
    );
    expect(client.c2b.registerURL).toHaveBeenCalledWith(
      expect.objectContaining({ ShortCode: "600984", ResponseType: "Completed" })
    );
  });

  it("passes explicit response type", async () => {
    const client = mockClient();
    await findTool("c2b_register_url").handler(
      { shortCode: "600984", validationURL: "https://example.com/v", confirmationURL: "https://example.com/c", responseType: "Cancelled" },
      client
    );
    expect(client.c2b.registerURL).toHaveBeenCalledWith(
      expect.objectContaining({ ResponseType: "Cancelled" })
    );
  });
});

describe("c2b_simulate tool", () => {
  it("calls client.c2b.simulate with default command id", async () => {
    const client = mockClient();
    await findTool("c2b_simulate").handler(
      { shortCode: "600984", amount: 100, phoneNumber: "254712345678" },
      client
    );
    expect(client.c2b.simulate).toHaveBeenCalledWith(
      expect.objectContaining({ ShortCode: "600984", Amount: 100, CommandID: "CustomerPaybillOnline" })
    );
  });

  it("passes account number when provided", async () => {
    const client = mockClient();
    await findTool("c2b_simulate").handler(
      { shortCode: "600984", amount: 100, phoneNumber: "254712345678", commandID: "CustomerBuyGoodsOnline", accountNumber: "ACC123" },
      client
    );
    expect(client.c2b.simulate).toHaveBeenCalledWith(
      expect.objectContaining({ CommandID: "CustomerBuyGoodsOnline", AccountNumber: "ACC123" })
    );
  });
});

describe("b2c_payment tool", () => {
  it("calls client.b2c.send with default command id", async () => {
    const client = mockClient();
    await findTool("b2c_payment").handler(
      { amount: 100, partyA: "600984", partyB: "254712345678", remarks: "r", originatorConversationID: "merchant-originator-1", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
      client
    );
    expect(client.b2c.send).toHaveBeenCalledWith(
      expect.objectContaining({ Amount: 100, CommandID: "BusinessPayment" })
    );
  });

  it("passes command id and occasion when provided", async () => {
    const client = mockClient();
    await findTool("b2c_payment").handler(
      { amount: 100, partyA: "600984", partyB: "254712345678", remarks: "r", originatorConversationID: "merchant-originator-1", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r", commandID: "SalaryPayment", occasion: "Bonus" },
      client
    );
    expect(client.b2c.send).toHaveBeenCalledWith(
      expect.objectContaining({ CommandID: "SalaryPayment", Occassion: "Bonus" })
    );
  });

  it("requires the merchant-generated originator conversation id", async () => {
    const tool = findTool("b2c_payment");
    expect(tool.required).toContain("originatorConversationID");
    const client = mockClient();
    await expect(
      tool.handler(
        { amount: 100, partyA: "600984", partyB: "254712345678", remarks: "r", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
        client
      )
    ).rejects.toThrow("originatorConversationID is required");
    await expect(
      tool.handler(
        { amount: 100, partyA: "600984", partyB: "254712345678", remarks: "r", originatorConversationID: "   ", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
        client
      )
    ).rejects.toThrow("originatorConversationID is required");
    expect(client.b2c.send).not.toHaveBeenCalled();
  });

  it("forwards the originator and canonical queue timeout field", async () => {
    const client = mockClient();
    await findTool("b2c_payment").handler(
      { amount: 100, partyA: "600984", partyB: "254712345678", remarks: "r", originatorConversationID: "merchant-originator-2", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
      client
    );
    expect(client.b2c.send).toHaveBeenCalledWith(
      expect.objectContaining({
        OriginatorConversationID: "merchant-originator-2",
        QueueTimeOutURL: "https://example.com/t",
      })
    );
  });
});

describe("b2b_payment tool", () => {
  it("calls payBill by default", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler(
      { amount: 100, partyA: "600984", partyB: "600000", remarks: "r", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
      client
    );
    expect(client.businessGoods.payBill).toHaveBeenCalledWith(
      expect.objectContaining({ CommandID: "BusinessPayBill" })
    );
    expect(client.businessGoods.buyGoods).not.toHaveBeenCalled();
  });

  it("passes account reference for pay bill", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler(
      { amount: 100, partyA: "600984", partyB: "600000", remarks: "r", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r", accountReference: "REF" },
      client
    );
    expect(client.businessGoods.payBill).toHaveBeenCalledWith(
      expect.objectContaining({ AccountReference: "REF" })
    );
  });

  it("calls buyGoods for BusinessBuyGoods", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler(
      { amount: 100, partyA: "600984", partyB: "600000", remarks: "r", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r", commandID: "BusinessBuyGoods" },
      client
    );
    expect(client.businessGoods.buyGoods).toHaveBeenCalledWith(
      expect.objectContaining({ CommandID: "BusinessBuyGoods" })
    );
  });
});

describe("reversal tool", () => {
  it("calls client.reversal.reverse", async () => {
    const client = mockClient();
    await findTool("reversal").handler(
      { transactionID: "PDU91HIVIT", amount: 200, receiverParty: "603021", resultURL: "https://example.com/r", queueTimeOutURL: "https://example.com/t", remarks: "r" },
      client
    );
    expect(client.reversal.reverse).toHaveBeenCalledWith(
      expect.objectContaining({ TransactionID: "PDU91HIVIT", Amount: 200, ReceiverParty: "603021" })
    );
  });
});

describe("transaction_status tool", () => {
  const urls = {
    resultURL: "https://example.com/r",
    queueTimeOutURL: "https://example.com/t",
  };

  it("requires a transaction id or original conversation id", async () => {
    const client = mockClient();
    await expect(
      findTool("transaction_status").handler(urls, client)
    ).rejects.toThrow("transactionID or originalConversationID is required");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("rejects empty identifiers before the SDK call", async () => {
    const client = mockClient();
    await expect(
      findTool("transaction_status").handler(
        { transactionID: "", originalConversationID: "   ", ...urls },
        client
      )
    ).rejects.toThrow("transactionID or originalConversationID is required");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("rejects both identifiers before the SDK call", async () => {
    const client = mockClient();
    await expect(
      findTool("transaction_status").handler(
        { transactionID: "TID1", originalConversationID: "OC1", ...urls },
        client
      )
    ).rejects.toThrow("Provide exactly one of transactionID or originalConversationID, not both");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("passes only the transaction id and remarks", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { transactionID: "TID1", ...urls, remarks: "custom" },
      client
    );
    expect(client.transactionStatus.query).toHaveBeenCalledWith({
      TransactionID: "TID1",
      ResultURL: urls.resultURL,
      QueueTimeOutURL: urls.queueTimeOutURL,
      Remarks: "custom",
    });
  });

  it("passes only the original conversation id", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { originalConversationID: "OC1", ...urls },
      client
    );
    const payload = vi.mocked(client.transactionStatus.query).mock.calls[0][0];
    expect(payload).toMatchObject({ OriginalConversationID: "OC1" });
    expect(payload).not.toHaveProperty("TransactionID");
  });

  it("drops a blank identifier rather than sending an empty string", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { transactionID: "  ", originalConversationID: "OC1", ...urls },
      client
    );
    const payload = vi.mocked(client.transactionStatus.query).mock.calls[0][0];
    expect(payload).toMatchObject({ OriginalConversationID: "OC1" });
    expect(payload).not.toHaveProperty("TransactionID");
  });
});

describe("account_balance tool", () => {
  it("calls client.accountBalance.query", async () => {
    const client = mockClient();
    await findTool("account_balance").handler(
      { shortCode: "600984", resultURL: "https://example.com/r", queueTimeOutURL: "https://example.com/t" },
      client
    );
    expect(client.accountBalance.query).toHaveBeenCalledWith(
      expect.objectContaining({ ShortCode: "600984" })
    );
  });
});

describe("dynamic_qr tool", () => {
  it("calls client.dynamicQR.generate with default size", async () => {
    const client = mockClient();
    await findTool("dynamic_qr").handler(
      { merchantName: "Shop", refNo: "REF", amount: 100, trxCode: "PB", cpi: "600984" },
      client
    );
    expect(client.dynamicQR.generate).toHaveBeenCalledWith(
      expect.objectContaining({ MerchantName: "Shop", TrxCode: "PB", Size: "300" })
    );
  });

  it("passes explicit size", async () => {
    const client = mockClient();
    await findTool("dynamic_qr").handler(
      { merchantName: "Shop", refNo: "REF", amount: 100, trxCode: "BG", cpi: "600984", size: "500" },
      client
    );
    expect(client.dynamicQR.generate).toHaveBeenCalledWith(
      expect.objectContaining({ TrxCode: "BG", Size: "500" })
    );
  });
});

describe("query_org_info tool", () => {
  it("calls client.queryOrgInfo.query with identifier fields", async () => {
    const client = mockClient();
    await findTool("query_org_info").handler({ identifier: 666677, identifierType: 4 }, client);
    expect(client.queryOrgInfo.query).toHaveBeenCalledWith(
      expect.objectContaining({ Identifier: 666677, IdentifierType: 4 })
    );
  });
});

describe("validate_phone tool", () => {
  it("calls client.mobileNumberValidation.validate with KYC fields", async () => {
    const client = mockClient();
    await findTool("validate_phone").handler({ shortCode: "12345", phoneNumber: "254712345678", idType: "01", idNumber: "454353453" }, client);
    expect(client.mobileNumberValidation.validate).toHaveBeenCalledWith(
      expect.objectContaining({ shortCode: "12345", msisdn: "254712345678", idType: "01", idNumber: "454353453" })
    );
  });
});

describe("imsi_lookup tool", () => {
  it("calls client.imsi.query", async () => {
    const client = mockClient();
    await findTool("imsi_lookup").handler({ customerNumber: "254712345678" }, client);
    expect(client.imsi.query).toHaveBeenCalledWith(
      expect.objectContaining({ customerNumber: "254712345678" })
    );
  });
});

describe("sim_swap_check tool", () => {
  it("calls client.swap.query", async () => {
    const client = mockClient();
    await findTool("sim_swap_check").handler({ customerNumber: "254712345678" }, client);
    expect(client.swap.query).toHaveBeenCalledWith(
      expect.objectContaining({ customerNumber: "254712345678" })
    );
  });
});

describe("age_on_network tool", () => {
  it("calls client.ageOnNetwork.check", async () => {
    const client = mockClient();
    await findTool("age_on_network").handler({ customerNumber: "254712345678" }, client);
    expect(client.ageOnNetwork.check).toHaveBeenCalledWith(
      expect.objectContaining({ customerNumber: "254712345678" })
    );
  });
});

describe("iot_sim tool", () => {
  const operations = [
    ["all_sims", "getAllSIMs"],
    ["lifecycle", "queryLifeCycleStatus"],
    ["customer_info", "queryCustomerInfo"],
    ["activate", "activateSIM"],
    ["trends", "getActivationTrends"],
    ["rename", "renameAsset"],
    ["suspend", "suspendUnsuspend"],
    ["search", "searchMessages"],
    ["filter", "filterMessages"],
    ["delete_thread", "deleteMessageThread"],
    ["all_messages", "getAllMessages"],
    ["send", "sendSingleMessage"],
    ["delete_message", "deleteMessage"],
  ] as const;

  for (const [operation, method] of operations) {
    it(`routes ${operation} to iot.${method}`, async () => {
      const client = mockClient();
      const data = { vpnGroup: ["g1"] };
      await findTool("iot_sim").handler({ operation, data }, client);
      expect(client.iot[method]).toHaveBeenCalledWith(data);
    });
  }

  it("throws for unknown operation", async () => {
    const client = mockClient();
    await expect(
      findTool("iot_sim").handler({ operation: "bogus", data: {} }, client)
    ).rejects.toThrow("Unknown IoT operation: bogus");
  });
});

describe("b2b_express tool", () => {
  it("calls client.b2bExpress.send", async () => {
    const client = mockClient();
    await findTool("b2b_express").handler(
      { amount: 100, partyA: "600984", partyB: "174379", remarks: "r", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r", paymentReference: "REF" },
      client
    );
    expect(client.b2bExpress.send).toHaveBeenCalledWith(
      expect.objectContaining({ Amount: 100, PaymentReference: "REF" })
    );
  });
});

describe("bill_manager tool", () => {
  const operations = [
    ["opt_in", "optIn"],
    ["single_invoice", "sendSingleInvoice"],
    ["bulk_invoice", "sendBulkInvoice"],
    ["reconciliation", "reconciliation"],
    ["cancel_single", "cancelSingleInvoice"],
    ["cancel_bulk", "cancelBulkInvoices"],
    ["change_opt_in", "changeOptIn"],
  ] as const;

  for (const [operation, method] of operations) {
    it(`routes ${operation} to billManager.${method}`, async () => {
      const client = mockClient();
      const data = { shortCode: "600984" };
      await findTool("bill_manager").handler({ operation, data }, client);
      expect(client.billManager[method]).toHaveBeenCalledWith(data);
    });
  }

  it("throws for unknown operation", async () => {
    const client = mockClient();
    await expect(
      findTool("bill_manager").handler({ operation: "bogus", data: {} }, client)
    ).rejects.toThrow("Unknown bill manager operation: bogus");
  });
});

describe("ratiba tool", () => {
  it("calls client.ratiba.createStandingOrder", async () => {
    const client = mockClient();
    const data = { standingOrderName: "Rent" };
    await findTool("ratiba").handler({ data }, client);
    expect(client.ratiba.createStandingOrder).toHaveBeenCalledWith(data);
  });
});

describe("tax_remittance tool", () => {
  it("calls client.taxRemittance.remit with KRA defaults", async () => {
    const client = mockClient();
    await findTool("tax_remittance").handler(
      { amount: 100, partyA: "600984", remarks: "r", resultURL: "https://example.com/r", queueTimeOutURL: "https://example.com/t" },
      client
    );
    expect(client.taxRemittance.remit).toHaveBeenCalledWith(
      expect.objectContaining({ Amount: 100, CommandID: "PayTaxToKRA", PartyB: "572572" })
    );
  });
});

describe("b2c_hakikisha tool", () => {
  it("calls client.b2cHakikisha.validate with header/body shape", async () => {
    const client = mockClient();
    await findTool("b2c_hakikisha").handler(
      { msisdn: "254712345678", shortcode: "123456" },
      client
    );
    expect(client.b2cHakikisha.validate).toHaveBeenCalledWith(
      expect.objectContaining({
        header: {},
        body: { msisdn: "254712345678", shortcode: "123456" },
      })
    );
  });
});

describe("c2b_hakikisha tool", () => {
  it("builds a C2B Hakikisha validation response via buildResponse", async () => {
    const result = await findTool("c2b_hakikisha").handler(
      {
        requestId: "dcd1c2ab-7a26-4170-939d-9dc2e879b0e5",
        accountName: "Money Market Account",
        accountNumber: "66925336",
        shortcode: "415010",
      },
      {} as never
    );
    expect(result).toEqual({
      requestId: "dcd1c2ab-7a26-4170-939d-9dc2e879b0e5",
      timestamp: 1750000000,
      accountName: "Money Market Account",
      accountNumber: "66925336",
      shortcode: "415010",
    });
  });
});

describe("input validation", () => {
  it("rejects an out-of-range stk_push amount", async () => {
    await expect(
      findTool("stk_push").handler(
        { businessShortCode: 174379, amount: 250001, partyA: "254712345678", partyB: "174379", phoneNumber: "254712345678" },
        mockClient()
      )
    ).rejects.toThrow("amount must be <= 250000");
  });

  it("rejects a non-numeric stk_push amount", async () => {
    await expect(
      findTool("stk_push").handler(
        { businessShortCode: 174379, amount: "lots", partyA: "254712345678", partyB: "174379", phoneNumber: "254712345678" },
        mockClient()
      )
    ).rejects.toThrow("amount must be a number");
  });

  it("rejects a non-Kenyan MSISDN", async () => {
    await expect(
      findTool("b2c_payment").handler(
        { amount: 10, partyA: "600984", partyB: "0712345678", remarks: "r", originatorConversationID: "merchant-originator-1", queueTimeOutURL: "https://example.com/t", resultURL: "https://example.com/r" },
        mockClient()
      )
    ).rejects.toThrow("partyB must be a Kenyan phone number");
  });

  it("rejects a non-http callback URL", async () => {
    await expect(
      findTool("account_balance").handler(
        { shortCode: "600984", resultURL: "ftp://example.com/r", queueTimeOutURL: "https://example.com/t" },
        mockClient()
      )
    ).rejects.toThrow("resultURL must be a valid http(s) URL");
  });

  it("rejects an unknown dynamic_qr transaction code", async () => {
    await expect(
      findTool("dynamic_qr").handler(
        { merchantName: "Shop", refNo: "REF", amount: 100, trxCode: "ZZ", cpi: "600984" },
        mockClient()
      )
    ).rejects.toThrow("trxCode must be one of");
  });

  it("requires a JSON object payload for ratiba", async () => {
    await expect(
      findTool("ratiba").handler({ data: "not-an-object" }, mockClient())
    ).rejects.toThrow("data must be an object");
  });

  it("requires the operation for bill_manager", async () => {
    await expect(
      findTool("bill_manager").handler({ operation: "  ", data: {} }, mockClient())
    ).rejects.toThrow("operation is required");
  });

  it("coerces a well-formed numeric string amount", async () => {
    const mockInitiate = vi.fn().mockResolvedValue({});
    await findTool("stk_push").handler(
      { businessShortCode: 174379, amount: "100", partyA: "254712345678", partyB: "174379", phoneNumber: "254712345678" },
      { stkPush: { initiate: mockInitiate } } as never
    );
    expect(mockInitiate).toHaveBeenCalledWith(expect.objectContaining({ Amount: 100 }));
  });
});