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

const STK_INPUT = {
  businessShortCode: 174379,
  amount: 1000,
  partyA: "254712345678",
  partyB: "174379",
  phoneNumber: "254712345678",
  accountReference: "Test",
  transactionDesc: "Test",
  callbackURL: "https://example.com/callback",
};

const STK_REQUEST = {
  BusinessShortCode: 174379,
  Password: "",
  Timestamp: "",
  TransactionType: "CustomerBuyGoodsOnline",
  Amount: 1000,
  PartyA: 254712345678,
  PartyB: 174379,
  PhoneNumber: 254712345678,
  CallBackURL: "https://example.com/callback",
  AccountReference: "Test",
  TransactionDesc: "Test",
};

const B2C_INPUT = {
  amount: 100,
  partyA: "600984",
  partyB: "254712345678",
  remarks: "r",
  originatorConversationID: "merchant-originator-1",
  queueTimeOutURL: "https://example.com/t",
  resultURL: "https://example.com/r",
};

const B2C_REQUEST = {
  Amount: 100,
  PartyA: 600984,
  PartyB: 254712345678,
  Remarks: "r",
  OriginatorConversationID: "merchant-originator-1",
  QueueTimeOutURL: "https://example.com/t",
  ResultURL: "https://example.com/r",
  CommandID: "BusinessPayment",
};

const RATIBA_INPUT = {
  StandingOrderName: "Rent Payment",
  StartDate: "2026-01-01",
  EndDate: "2026-12-31",
  BusinessShortCode: "174379",
  TransactionType: "Standing Order Pay Bill Ext-Third Party",
  ReceiverPartyIdentifierType: "4",
  Amount: "5000",
  PartyA: "254712345678",
  CallBackURL: "https://example.com/ratiba",
  AccountReference: "RENT-101",
  TransactionDesc: "Monthly rent",
  Frequency: "Monthly",
};

const B2B_EXPRESS_INPUT = {
  primaryShortCode: "000001",
  receiverShortCode: "000002",
  amount: "100",
  paymentRef: "paymentRef",
  callbackUrl: "https://example.com/result",
  partnerName: "Vendor",
  RequestRefID: "unique-request-1",
};

describe("tool registry", () => {
  it("returns all 22 tools", () => {
    expect(getAllTools()).toHaveLength(22);
  });

  it("no longer bundles the trimmed low-value tools", () => {
    const names = getAllTools().map((t) => t.name);
    expect(names).not.toContain("health_check");
    expect(names).not.toContain("generate_timestamp");
  });

  it("each tool has name, description, inputSchema, and handler", () => {
    for (const tool of getAllTools()) {
      expect(tool.name).toBeDefined();
      expect(tool.description).toBeDefined();
      expect(typeof tool.handler).toBe("function");
      expect(tool.inputSchema).toBeDefined();
    }
  });

  it("tool names are unique", () => {
    const names = getAllTools().map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("does not expose a token-minting or token-health tool", () => {
    const names = getAllTools().map((t) => t.name).join(" ");
    expect(names).not.toMatch(/token/i);
  });
});

describe("tool policy", () => {
  it("read-only mode filters down to the safe subset", () => {
    const names = applyToolPolicy(getAllTools(), { readOnly: true }).map((t) => t.name);
    expect(names).toContain("stk_query");
    expect(names).toContain("transaction_status");
    expect(names).toContain("c2b_hakikisha");
    for (const excluded of [
      "stk_push",
      "b2c_payment",
      "b2b_payment",
      "reversal",
      "c2b_register_url",
      "c2b_simulate",
      "b2b_express",
      "bill_manager",
      "ratiba",
      "tax_remittance",
      "iot_sim",
    ]) {
      expect(names).not.toContain(excluded);
    }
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
    expect(applyToolPolicy(getAllTools(), undefined)).toHaveLength(22);
  });

  it("hides sandbox-only tools in production, regardless of allowlist", () => {
    const names = applyToolPolicy(getAllTools(), undefined, "production").map((t) => t.name);
    for (const excluded of ["c2b_simulate", "tax_remittance", "iot_sim"]) {
      expect(names).not.toContain(excluded);
    }
    expect(names).toContain("stk_push");

    const allowlisted = applyToolPolicy(
      getAllTools(),
      { readOnly: false, allowedTools: ["c2b_simulate", "tax_remittance", "iot_sim", "stk_push"] },
      "production",
    ).map((t) => t.name);
    expect(allowlisted).toEqual(["stk_push"]);
  });

  it("keeps sandbox-only tools in the sandbox environment", () => {
    const names = applyToolPolicy(getAllTools(), undefined, "sandbox").map((t) => t.name);
    expect(names).toContain("c2b_simulate");
    expect(names).toContain("tax_remittance");
    expect(names).toContain("iot_sim");
  });

  it("treats any non-sandbox environment value as production", () => {
    for (const env of ["prod", "Production", "PRODUCTION", "live"]) {
      const names = applyToolPolicy(getAllTools(), undefined, env).map((t) => t.name);
      for (const excluded of ["c2b_simulate", "tax_remittance", "iot_sim"]) {
        expect(names).not.toContain(excluded);
      }
    }
  });
});

describe("stk_push tool", () => {
  it("forwards an exact typed STK request", async () => {
    const client = mockClient();
    const result = await findTool("stk_push").handler(STK_INPUT, client);

    expect(client.stkPush.initiate).toHaveBeenCalledWith(STK_REQUEST);
    expect(client.stkPush.initiate).toHaveBeenCalledTimes(1);
    expect(result).toEqual({});
  });

  it("accepts an explicit transaction type", async () => {
    const client = mockClient();
    await findTool("stk_push").handler(
      { ...STK_INPUT, transactionType: "CustomerPayBillOnline" },
      client,
    );
    expect(client.stkPush.initiate).toHaveBeenCalledWith({
      ...STK_REQUEST,
      TransactionType: "CustomerPayBillOnline",
    });
  });

  it("rejects wrong aliases and out-of-range or non-numeric amounts", async () => {
    const tool = findTool("stk_push");
    const client = mockClient();
    await expect(tool.handler({ ...STK_INPUT, BusinessShortCode: 174379 }, client))
      .rejects.toThrow("unknown field: BusinessShortCode");
    await expect(tool.handler({ ...STK_INPUT, amount: 250001 }, client))
      .rejects.toThrow("amount must be <= 250000");
    await expect(tool.handler({ ...STK_INPUT, amount: "lots" }, client))
      .rejects.toThrow("amount must be a number");
    expect(client.stkPush.initiate).not.toHaveBeenCalled();
  });

  it("requires the official callback URL", async () => {
    const { callbackURL: _callbackURL, ...input } = STK_INPUT;
    await expect(findTool("stk_push").handler(input, mockClient()))
      .rejects.toThrow("callbackURL is required");
  });
});

describe("stk_query tool", () => {
  it("forwards an exact typed query request", async () => {
    const client = mockClient();
    await findTool("stk_query").handler(
      { checkoutRequestID: "ws_CO_123", businessShortCode: 174379 },
      client,
    );
    expect(client.stkPush.query).toHaveBeenCalledWith({
      CheckoutRequestID: "ws_CO_123",
      BusinessShortCode: "174379",
      Password: "",
      Timestamp: "",
    });
  });
});

describe("c2b_register_url tool", () => {
  it("forwards an exact request with the default response type", async () => {
    const client = mockClient();
    await findTool("c2b_register_url").handler(
      {
        shortCode: "600984",
        validationURL: "https://example.com/v",
        confirmationURL: "https://example.com/c",
      },
      client,
    );
    expect(client.c2b.registerURL).toHaveBeenCalledWith({
      ShortCode: "600984",
      ValidationURL: "https://example.com/v",
      ConfirmationURL: "https://example.com/c",
      ResponseType: "Completed",
    });
  });

  it("passes an explicit response type", async () => {
    const client = mockClient();
    await findTool("c2b_register_url").handler(
      {
        shortCode: "600984",
        validationURL: "https://example.com/v",
        confirmationURL: "https://example.com/c",
        responseType: "Cancelled",
      },
      client,
    );
    expect(client.c2b.registerURL).toHaveBeenCalledWith({
      ShortCode: "600984",
      ValidationURL: "https://example.com/v",
      ConfirmationURL: "https://example.com/c",
      ResponseType: "Cancelled",
    });
  });
});

describe("c2b_simulate tool", () => {
  it("forwards the canonical numeric request with the default command", async () => {
    const client = mockClient();
    await findTool("c2b_simulate").handler(
      { shortCode: 600984, amount: 100, phoneNumber: "254712345678" },
      client,
    );
    expect(client.c2b.simulate).toHaveBeenCalledWith({
      ShortCode: 600984,
      Amount: 100,
      Msisdn: 254712345678,
      CommandID: "CustomerPayBillOnline",
    });
  });

  it("maps accountNumber to BillRefNumber without emitting an undefined field", async () => {
    const client = mockClient();
    await findTool("c2b_simulate").handler(
      {
        shortCode: 600984,
        amount: 100,
        phoneNumber: "254712345678",
        commandID: "CustomerBuyGoodsOnline",
        accountNumber: "ACC123",
      },
      client,
    );
    expect(client.c2b.simulate).toHaveBeenCalledWith({
      ShortCode: 600984,
      Amount: 100,
      Msisdn: 254712345678,
      CommandID: "CustomerBuyGoodsOnline",
      BillRefNumber: "ACC123",
    });
  });

  it("rejects the wrong M-Pesa command spelling", async () => {
    const client = mockClient();
    await expect(
      findTool("c2b_simulate").handler(
        { shortCode: 600984, amount: 100, phoneNumber: "254712345678", commandID: "CustomerPaybillOnline" },
        client,
      ),
    ).rejects.toThrow("commandID must be one of");
    expect(client.c2b.simulate).not.toHaveBeenCalled();
  });
});

describe("b2c_payment tool", () => {
  it("forwards an exact typed B2C request", async () => {
    const client = mockClient();
    await findTool("b2c_payment").handler(B2C_INPUT, client);
    expect(client.b2c.send).toHaveBeenCalledWith(B2C_REQUEST);
  });

  it("passes command id and occasion when provided", async () => {
    const client = mockClient();
    await findTool("b2c_payment").handler(
      { ...B2C_INPUT, commandID: "SalaryPayment", occasion: "Bonus" },
      client,
    );
    expect(client.b2c.send).toHaveBeenCalledWith({
      ...B2C_REQUEST,
      CommandID: "SalaryPayment",
      Occassion: "Bonus",
    });
  });

  it("requires the merchant-generated originator conversation id", async () => {
    const tool = findTool("b2c_payment");
    expect(tool.required).toContain("originatorConversationID");
    const client = mockClient();
    const { originatorConversationID: _id, ...withoutOriginator } = B2C_INPUT;
    await expect(tool.handler(withoutOriginator, client))
      .rejects.toThrow("originatorConversationID is required");
    await expect(tool.handler({ ...B2C_INPUT, originatorConversationID: "   " }, client))
      .rejects.toThrow("originatorConversationID is required");
    expect(client.b2c.send).not.toHaveBeenCalled();
  });

  it("rejects the wrong QueueTimeoutURL spelling and a non-Kenyan MSISDN", async () => {
    const client = mockClient();
    const { queueTimeOutURL: _queue, ...wrongQueue } = {
      ...B2C_INPUT,
      QueueTimeoutURL: "https://example.com/t",
    };
    await expect(findTool("b2c_payment").handler(wrongQueue, client))
      .rejects.toThrow("unknown field: QueueTimeoutURL");
    await expect(findTool("b2c_payment").handler(
      { ...B2C_INPUT, partyB: "0712345678" },
      client,
    )).rejects.toThrow("partyB must be a Kenyan phone number");
    expect(client.b2c.send).not.toHaveBeenCalled();
  });
});

describe("b2b_payment tool", () => {
  const input = {
    amount: 100,
    partyA: "600984",
    partyB: "600000",
    remarks: "r",
    queueTimeOutURL: "https://example.com/t",
    resultURL: "https://example.com/r",
  };

  it("forwards an exact BusinessPayBill request by default", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler(input, client);
    expect(client.businessGoods.payBill).toHaveBeenCalledWith({
      CommandID: "BusinessPayBill",
      Amount: 100,
      PartyA: 600984,
      PartyB: 600000,
      Remarks: "r",
      QueueTimeOutURL: "https://example.com/t",
      ResultURL: "https://example.com/r",
    });
    expect(client.businessGoods.buyGoods).not.toHaveBeenCalled();
  });

  it("passes account reference for pay bill", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler({ ...input, accountReference: "REF" }, client);
    expect(client.businessGoods.payBill).toHaveBeenCalledWith({
      CommandID: "BusinessPayBill",
      Amount: 100,
      PartyA: 600984,
      PartyB: 600000,
      Remarks: "r",
      QueueTimeOutURL: "https://example.com/t",
      ResultURL: "https://example.com/r",
      AccountReference: "REF",
    });
  });

  it("forwards an exact BusinessBuyGoods request", async () => {
    const client = mockClient();
    await findTool("b2b_payment").handler(
      { ...input, commandID: "BusinessBuyGoods" },
      client,
    );
    expect(client.businessGoods.buyGoods).toHaveBeenCalledWith({
      CommandID: "BusinessBuyGoods",
      Amount: 100,
      PartyA: 600984,
      PartyB: 600000,
      Remarks: "r",
      QueueTimeOutURL: "https://example.com/t",
      ResultURL: "https://example.com/r",
    });
    expect(client.businessGoods.payBill).not.toHaveBeenCalled();
  });
});

describe("reversal tool", () => {
  it("forwards an exact typed reversal request", async () => {
    const client = mockClient();
    await findTool("reversal").handler(
      {
        transactionID: "PDU91HIVIT",
        amount: 200,
        receiverParty: "603021",
        resultURL: "https://example.com/r",
        queueTimeOutURL: "https://example.com/t",
        remarks: "r",
      },
      client,
    );
    expect(client.reversal.reverse).toHaveBeenCalledWith({
      CommandID: "TransactionReversal",
      TransactionID: "PDU91HIVIT",
      Amount: 200,
      ReceiverParty: 603021,
      ResultURL: "https://example.com/r",
      QueueTimeOutURL: "https://example.com/t",
      Remarks: "r",
    });
  });
});

describe("transaction_status tool", () => {
  const urls = {
    partyA: "600984",
    resultURL: "https://example.com/r",
    queueTimeOutURL: "https://example.com/t",
  };

  it("requires a transaction id or original conversation id", async () => {
    const client = mockClient();
    await expect(findTool("transaction_status").handler(urls, client))
      .rejects.toThrow("transactionID or originalConversationID is required");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("rejects empty identifiers before the SDK call", async () => {
    const client = mockClient();
    await expect(findTool("transaction_status").handler(
      { ...urls, transactionID: "", originalConversationID: "   " },
      client,
    )).rejects.toThrow("transactionID or originalConversationID is required");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("rejects both identifiers before the SDK call", async () => {
    const client = mockClient();
    await expect(findTool("transaction_status").handler(
      { ...urls, transactionID: "TID1", originalConversationID: "OC1" },
      client,
    )).rejects.toThrow("Provide exactly one of transactionID or originalConversationID, not both");
    expect(client.transactionStatus.query).not.toHaveBeenCalled();
  });

  it("forwards an exact request with only the transaction id", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { ...urls, transactionID: "TID1", remarks: "custom" },
      client,
    );
    expect(client.transactionStatus.query).toHaveBeenCalledWith({
      CommandID: "TransactionStatusQuery",
      PartyA: 600984,
      IdentifierType: 4,
      ResultURL: urls.resultURL,
      QueueTimeOutURL: urls.queueTimeOutURL,
      Remarks: "custom",
      TransactionID: "TID1",
    });
  });

  it("forwards only the original conversation id and default remarks", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { ...urls, originalConversationID: "OC1" },
      client,
    );
    expect(client.transactionStatus.query).toHaveBeenCalledWith({
      CommandID: "TransactionStatusQuery",
      PartyA: 600984,
      IdentifierType: 4,
      ResultURL: urls.resultURL,
      QueueTimeOutURL: urls.queueTimeOutURL,
      Remarks: "Transaction status query",
      OriginalConversationID: "OC1",
    });
  });

  it("rejects a blank identifier and a wrong PartyA alias", async () => {
    const client = mockClient();
    await findTool("transaction_status").handler(
      { ...urls, transactionID: "  ", originalConversationID: "OC1" },
      client,
    );
    const payload = vi.mocked(client.transactionStatus.query).mock.calls[0][0];
    expect(payload).not.toHaveProperty("TransactionID");

    const { partyA: _partyA, ...wrongAlias } = { ...urls, transactionID: "TID1", shortCode: "600984" };
    await expect(findTool("transaction_status").handler(wrongAlias, mockClient()))
      .rejects.toThrow("unknown field: shortCode");
  });
});

describe("account_balance tool", () => {
  const input = {
    partyA: "600984",
    resultURL: "https://example.com/r",
    queueTimeOutURL: "https://example.com/t",
  };
  const request = {
    CommandID: "AccountBalance",
    PartyA: 600984,
    IdentifierType: 4,
    Remarks: "Account balance query",
    QueueTimeOutURL: input.queueTimeOutURL,
    ResultURL: input.resultURL,
  };

  it("forwards an exact typed account-balance request", async () => {
    const client = mockClient();
    await findTool("account_balance").handler(input, client);
    expect(client.accountBalance.query).toHaveBeenCalledWith(request);
  });

  it("rejects the ShortCode alias and a non-http callback URL", async () => {
    const client = mockClient();
    await expect(findTool("account_balance").handler(
      { shortCode: "600984", resultURL: input.resultURL, queueTimeOutURL: input.queueTimeOutURL },
      client,
    )).rejects.toThrow("unknown field: shortCode");
    await expect(findTool("account_balance").handler(
      { ...input, resultURL: "ftp://example.com/r" },
      client,
    )).rejects.toThrow("resultURL must be a valid http(s) URL");
    expect(client.accountBalance.query).not.toHaveBeenCalled();
  });
});

describe("dynamic_qr tool", () => {
  it("forwards an exact request with the default size", async () => {
    const client = mockClient();
    await findTool("dynamic_qr").handler(
      { merchantName: "Shop", refNo: "REF", amount: 100, trxCode: "PB", cpi: "600984" },
      client,
    );
    expect(client.dynamicQR.generate).toHaveBeenCalledWith({
      MerchantName: "Shop",
      RefNo: "REF",
      Amount: 100,
      TrxCode: "PB",
      CPI: "600984",
      Size: "300",
    });
  });

  it("rejects an unknown transaction code", async () => {
    const client = mockClient();
    await expect(findTool("dynamic_qr").handler(
      { merchantName: "Shop", refNo: "REF", amount: 100, trxCode: "ZZ", cpi: "600984" },
      client,
    )).rejects.toThrow("trxCode must be one of");
    expect(client.dynamicQR.generate).not.toHaveBeenCalled();
  });
});

describe("query_org_info tool", () => {
  it("forwards an exact typed request", async () => {
    const client = mockClient();
    await findTool("query_org_info").handler({ identifier: 666677, identifierType: 4 }, client);
    expect(client.queryOrgInfo.query).toHaveBeenCalledWith({
      IdentifierType: 4,
      Identifier: 666677,
    });
  });
});

describe("validate_phone tool", () => {
  const input = {
    shortCode: "12345",
    phoneNumber: "254712345678",
    idType: "01",
    idNumber: "454353453",
  };
  const request = {
    shortCode: "12345",
    msisdn: "254712345678",
    idType: "01",
    idNumber: "454353453",
  };

  it("forwards an exact typed request", async () => {
    const client = mockClient();
    await findTool("validate_phone").handler(input, client);
    expect(client.mobileNumberValidation.validate).toHaveBeenCalledWith(request);
  });

  it("adds requestRefID only when supplied", async () => {
    const client = mockClient();
    await findTool("validate_phone").handler(
      { ...input, requestRefID: "REF-1" },
      client,
    );
    expect(client.mobileNumberValidation.validate).toHaveBeenCalledWith({
      ...request,
      requestRefID: "REF-1",
    });
  });
});

describe("imsi_lookup, sim_swap_check, and age_on_network tools", () => {
  it("forward exact typed customerNumber requests", async () => {
    const client = mockClient();
    await findTool("imsi_lookup").handler({ customerNumber: "254712345678" }, client);
    await findTool("sim_swap_check").handler({ customerNumber: "254712345678" }, client);
    await findTool("age_on_network").handler({ customerNumber: "254712345678" }, client);
    expect(client.imsi.query).toHaveBeenCalledWith({ customerNumber: "254712345678" });
    expect(client.swap.query).toHaveBeenCalledWith({ customerNumber: "254712345678" });
    expect(client.ageOnNetwork.check).toHaveBeenCalledWith({ customerNumber: "254712345678" });
  });
});

describe("b2b_express tool", () => {
  it("sends exactly the seven official canonical fields", async () => {
    const client = mockClient();
    await findTool("b2b_express").handler(B2B_EXPRESS_INPUT, client);
    expect(client.b2bExpress.send).toHaveBeenCalledTimes(1);
    expect(client.b2bExpress.send).toHaveBeenCalledWith(B2B_EXPRESS_INPUT);
    const payload = vi.mocked(client.b2bExpress.send).mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(Object.keys(B2B_EXPRESS_INPUT).sort());
    for (const alias of [
      "partyA",
      "partyB",
      "remarks",
      "queueTimeOutURL",
      "resultURL",
      "paymentReference",
    ]) {
      expect(payload).not.toHaveProperty(alias);
    }
  });

  it("rejects B2C-style aliases before the SDK call", async () => {
    const client = mockClient();
    await expect(findTool("b2b_express").handler(
      {
        amount: 100,
        partyA: "600984",
        partyB: "174379",
        remarks: "r",
        queueTimeOutURL: "https://example.com/t",
        resultURL: "https://example.com/r",
        paymentReference: "REF",
      },
      client,
    )).rejects.toThrow("unknown field: partyA");
    expect(client.b2bExpress.send).not.toHaveBeenCalled();
  });

  it("requires RequestRefID and numeric-string shortcodes", async () => {
    const client = mockClient();
    const { RequestRefID: _ref, ...withoutRef } = B2B_EXPRESS_INPUT;
    await expect(findTool("b2b_express").handler(withoutRef, client))
      .rejects.toThrow("RequestRefID is required");
    await expect(findTool("b2b_express").handler(
      { ...B2B_EXPRESS_INPUT, primaryShortCode: "ABC" },
      client,
    )).rejects.toThrow("primaryShortCode must be a numeric string");
    expect(client.b2bExpress.send).not.toHaveBeenCalled();
  });
});

describe("bill_manager tool", () => {
  it("exposes one schema variant per operation", () => {
    const tool = findTool("bill_manager");
    expect(tool.inputSchemaVariants).toHaveLength(7);
    for (const variant of tool.inputSchemaVariants ?? []) {
      const operation = variant.properties.operation.enum?.[0];
      expect(operation).toBeDefined();
      expect(variant.required).toContain("operation");
    }
  });

  it("forwards an exact opt_in request", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      {
        operation: "opt_in",
        shortcode: "600984",
        email: "ops@example.com",
        officialContact: "Jane Doe",
        sendReminders: "true",
        callbackurl: "https://example.com/bill",
      },
      client,
    );
    expect(client.billManager.optIn).toHaveBeenCalledWith({
      shortcode: "600984",
      email: "ops@example.com",
      officialContact: "Jane Doe",
      sendReminders: "true",
      callbackurl: "https://example.com/bill",
    });
  });

  it("forwards an exact change_opt_in request with optional logo", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      {
        operation: "change_opt_in",
        shortcode: "600984",
        email: "ops@example.com",
        officialContact: "Jane Doe",
        sendReminders: "false",
        callbackurl: "https://example.com/bill",
        logo: "https://example.com/logo.png",
      },
      client,
    );
    expect(client.billManager.changeOptIn).toHaveBeenCalledWith({
      shortcode: "600984",
      email: "ops@example.com",
      officialContact: "Jane Doe",
      sendReminders: "false",
      callbackurl: "https://example.com/bill",
      logo: "https://example.com/logo.png",
    });
  });

  const invoice = {
    externalReference: "INV-1",
    billedFullName: "John Doe",
    billedPhoneNumber: "254712345678",
    billedPeriod: "2026-01",
    invoiceName: "Rent",
    dueDate: "2026-01-31",
    accountReference: "ACC-1",
    amount: "5000",
  };

  it("forwards an exact single_invoice request with line items", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      {
        operation: "single_invoice",
        ...invoice,
        invoiceItems: [{ itemName: "Rent", amount: "5000" }],
      },
      client,
    );
    expect(client.billManager.sendSingleInvoice).toHaveBeenCalledWith({
      ...invoice,
      invoiceItems: [{ itemName: "Rent", amount: "5000" }],
    });
  });

  it("forwards an exact bulk_invoice request", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      { operation: "bulk_invoice", invoices: [invoice] },
      client,
    );
    expect(client.billManager.sendBulkInvoice).toHaveBeenCalledWith([invoice]);
  });

  it("forwards an exact reconciliation request", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      {
        operation: "reconciliation",
        paymentDate: "2026-01-31",
        paidAmount: "5000",
        accountReference: "ACC-1",
        transactionId: "TXN-1",
        phoneNumber: "254712345678",
        fullName: "John Doe",
        invoiceName: "Rent",
      },
      client,
    );
    expect(client.billManager.reconciliation).toHaveBeenCalledWith({
      paymentDate: "2026-01-31",
      paidAmount: "5000",
      accountReference: "ACC-1",
      transactionId: "TXN-1",
      phoneNumber: "254712345678",
      fullName: "John Doe",
      invoiceName: "Rent",
    });
  });

  it("forwards exact cancel_single and cancel_bulk requests", async () => {
    const client = mockClient();
    await findTool("bill_manager").handler(
      { operation: "cancel_single", externalReference: "INV-1" },
      client,
    );
    await findTool("bill_manager").handler(
      { operation: "cancel_bulk", externalReferences: ["INV-1", "INV-2"] },
      client,
    );
    expect(client.billManager.cancelSingleInvoice).toHaveBeenCalledWith({ externalReference: "INV-1" });
    expect(client.billManager.cancelBulkInvoices).toHaveBeenCalledWith([
      { externalReference: "INV-1" },
      { externalReference: "INV-2" },
    ]);
  });

  it("rejects unknown operations and operation-specific aliases", async () => {
    const client = mockClient();
    await expect(findTool("bill_manager").handler({ operation: "bogus" }, client))
      .rejects.toThrow("operation must be one of");
    await expect(findTool("bill_manager").handler(
      { operation: "opt_in", data: { shortcode: "600984" } },
      client,
    )).rejects.toThrow("unknown field: data");
    await expect(findTool("bill_manager").handler(
      { operation: "single_invoice", externalReference: "INV-1", externalReferences: ["INV-2"] },
      client,
    )).rejects.toThrow("unknown field: externalReferences");
    expect(client.billManager.optIn).not.toHaveBeenCalled();
    expect(client.billManager.sendSingleInvoice).not.toHaveBeenCalled();
  });
});

describe("ratiba tool", () => {
  it("forwards an exact typed standing-order request", async () => {
    const client = mockClient();
    await findTool("ratiba").handler(RATIBA_INPUT, client);
    expect(client.ratiba.createStandingOrder).toHaveBeenCalledWith(RATIBA_INPUT);
  });

  it("adds CustomStoId only when supplied", async () => {
    const client = mockClient();
    await findTool("ratiba").handler(
      { ...RATIBA_INPUT, CustomStoId: "CUSTOM-1" },
      client,
    );
    expect(client.ratiba.createStandingOrder).toHaveBeenCalledWith({
      ...RATIBA_INPUT,
      CustomStoId: "CUSTOM-1",
    });
  });

  it("rejects opaque data and wrong field aliases before the SDK call", async () => {
    const client = mockClient();
    await expect(findTool("ratiba").handler({ data: RATIBA_INPUT }, client))
      .rejects.toThrow("unknown field: data");
    await expect(findTool("ratiba").handler(
      { ...RATIBA_INPUT, standingOrderName: "Rent" },
      client,
    )).rejects.toThrow("unknown field: standingOrderName");
    expect(client.ratiba.createStandingOrder).not.toHaveBeenCalled();
  });

  it("requires canonical fields before the SDK call", async () => {
    const client = mockClient();
    const { Frequency: _frequency, ...withoutFrequency } = RATIBA_INPUT;
    await expect(findTool("ratiba").handler(withoutFrequency, client))
      .rejects.toThrow("Frequency is required");
    expect(client.ratiba.createStandingOrder).not.toHaveBeenCalled();
  });
});

describe("tax_remittance tool", () => {
  it("declares no canonical input fields and sends no SDK call", async () => {
    const tool = findTool("tax_remittance");
    const client = mockClient();
    expect(tool.inputSchema).toEqual({});
    expect(tool.required).toEqual([]);
    await expect(tool.handler({ amount: 100, partyA: "600984" }, client))
      .rejects.toThrow("tax_remittance is unavailable");
    expect(client.taxRemittance.remit).not.toHaveBeenCalled();
  });
});

describe("iot_sim tool", () => {
  it("exposes one schema variant per canonical operation", () => {
    const tool = findTool("iot_sim");
    expect(tool.inputSchemaVariants).toHaveLength(13);
    for (const variant of tool.inputSchemaVariants ?? []) {
      expect(variant.properties.action.enum?.[0]).toBeDefined();
      expect(variant.required).toContain("action");
    }
  });

  const cases = [
    {
      action: "all_sims",
      method: "getAllSIMs",
      fields: { vpnGroup: ["g1"], startAtInde: "0", pageSize: "10", username: "portal-user" },
    },
    {
      action: "lifecycle",
      method: "queryLifeCycleStatus",
      fields: { msisdn: "254712345678", vpnGroup: "g1", username: "portal-user" },
    },
    {
      action: "customer_info",
      method: "queryCustomerInfo",
      fields: { msisdn: "254712345678", vpnGroup: "g1", username: "portal-user" },
    },
    {
      action: "activate",
      method: "activateSIM",
      fields: { msisdn: "254712345678", vpnGroup: "g1", username: "portal-user" },
    },
    {
      action: "trends",
      method: "getActivationTrends",
      fields: { vpnGroup: "g1", startDate: "2026-01-01", stopDate: "2026-01-31", username: "portal-user" },
    },
    {
      action: "rename",
      method: "renameAsset",
      fields: { msisdn: "254712345678", vpnGroup: "g1", username: "portal-user", assetName: "asset-1" },
    },
    {
      action: "suspend",
      method: "suspendUnsuspend",
      fields: {
        msisdn: "254712345678",
        username: "portal-user",
        vpnGroup: "g1",
        product: "product-1",
        operation: "suspend",
      },
    },
    {
      action: "search",
      method: "searchMessages",
      fields: { searchValue: "query" },
    },
    {
      action: "filter",
      method: "filterMessages",
      fields: { startDate: "2026-01-01", endDate: "2026-01-31", status: "DELIVERED" },
    },
    {
      action: "delete_thread",
      method: "deleteMessageThread",
      fields: { msisdn: "254712345678" },
    },
    {
      action: "all_messages",
      method: "getAllMessages",
      fields: { vpnGroup: "g1", pageNo: 0, pageSize: 10 },
    },
    {
      action: "send",
      method: "sendSingleMessage",
      fields: { msisdn: "254712345678", message: "hello", vpnGroup: "g1" },
    },
    {
      action: "delete_message",
      method: "deleteMessage",
      fields: { id: 42 },
    },
  ] as const;

  for (const testCase of cases) {
    it(`forwards ${testCase.action} to iot.${testCase.method}`, async () => {
      const client = mockClient();
      await findTool("iot_sim").handler(
        { action: testCase.action, ...testCase.fields },
        client,
      );
      expect(client.iot[testCase.method]).toHaveBeenCalledTimes(1);
      expect(client.iot[testCase.method]).toHaveBeenCalledWith(testCase.fields);
    });
  }

  it("rejects unknown actions, opaque data, and wrong operation-specific types", async () => {
    const client = mockClient();
    await expect(findTool("iot_sim").handler({ action: "bogus" }, client))
      .rejects.toThrow("action must be one of");
    await expect(findTool("iot_sim").handler({ action: "search", data: {} }, client))
      .rejects.toThrow("unknown field: data");
    await expect(findTool("iot_sim").handler(
      { action: "all_messages", vpnGroup: "g1", pageNo: 0, pageSize: "many" },
      client,
    )).rejects.toThrow("pageSize must be a number");
    expect(client.iot.searchMessages).not.toHaveBeenCalled();
    expect(client.iot.getAllMessages).not.toHaveBeenCalled();
  });

  it("requires operation-specific fields before the SDK call", async () => {
    const client = mockClient();
    await expect(findTool("iot_sim").handler(
      { action: "lifecycle", msisdn: "254712345678", vpnGroup: "g1" },
      client,
    )).rejects.toThrow("username is required");
    expect(client.iot.queryLifeCycleStatus).not.toHaveBeenCalled();
  });
});

describe("b2c_hakikisha tool", () => {
  it("forwards an exact header/body request", async () => {
    const client = mockClient();
    await findTool("b2c_hakikisha").handler(
      { msisdn: "254712345678", shortcode: "123456" },
      client,
    );
    expect(client.b2cHakikisha.validate).toHaveBeenCalledWith({
      header: {},
      body: { msisdn: "254712345678", shortcode: "123456" },
    });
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
      {} as never,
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

describe("typed adapter verification", () => {
  it("coerces a well-formed numeric string amount without widening field names", async () => {
    const client = mockClient();
    await findTool("stk_push").handler(
      { ...STK_INPUT, amount: "100" },
      client,
    );
    expect(client.stkPush.initiate).toHaveBeenCalledWith({ ...STK_REQUEST, Amount: 100 });
  });

  it("never forwards unknown fields to the SDK", async () => {
    const client = mockClient();
    await expect(findTool("stk_push").handler(
      { ...STK_INPUT, unexpected: "value" },
      client,
    )).rejects.toThrow("unknown field: unexpected");
    expect(client.stkPush.initiate).not.toHaveBeenCalled();
  });
});
