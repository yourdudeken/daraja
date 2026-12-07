import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import type { CreateServerOptions } from "../src/server.js";
import { applyToolPolicy, type Tool } from "../src/tools/index.js";

vi.mock("daraja-sdk-ts", () => ({
  Mpesa: vi.fn().mockImplementation(() => ({})),
}));

const STK_ARGS = {
  businessShortCode: 174379,
  amount: 1000,
  partyA: "254712345678",
  partyB: "174379",
  phoneNumber: "254712345678",
  accountReference: "Test",
  transactionDesc: "Test",
  callbackURL: "https://example.com/callback",
};

async function connectClient(mockClient: never, options?: CreateServerOptions) {
  // Handler/audit behavior tests are sandbox-scoped; production confirmation
  // gating is exercised by the dedicated production tests below.
  const server = createServer(mockClient, { environment: "sandbox", ...options });
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { server, client };
}

describe("createServer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns a Server instance", () => {
    const mockClient = {} as never;
    const server = createServer(mockClient);
    expect(server).toBeDefined();
  });

  it("lists all tools with schema", async () => {
    const { client } = await connectClient({} as never, { environment: "sandbox" });

    const result = await client.listTools();
    expect(result.tools).toHaveLength(22);
    const stkPush = result.tools.find((t) => t.name === "stk_push")!;
    expect(stkPush.description).toBeDefined();
    expect(stkPush.inputSchema).toEqual(
      expect.objectContaining({ type: "object", required: expect.any(Array) })
    );
  });

  it("calls a tool handler and returns JSON content", async () => {
    const mockClient = {
      stkPush: {
        initiate: vi.fn().mockResolvedValue({ CheckoutRequestID: "ws_CO_123" }),
      },
    } as never;
    const { client } = await connectClient(mockClient);

    const result = await client.callTool({
      name: "stk_push",
      arguments: {
        businessShortCode: 174379,
        amount: 1000,
        partyA: "254712345678",
        partyB: "174379",
        phoneNumber: "254712345678",
        accountReference: "Test",
        transactionDesc: "Test",
        callbackURL: "https://example.com/callback",
      },
    });

    expect(result.isError).toBeFalsy();
    expect(result.content[0]).toEqual(expect.objectContaining({ type: "text" }));
    expect(JSON.parse(result.content[0].text)).toEqual({
      CheckoutRequestID: "ws_CO_123",
    });
  });

  it("returns an error for unknown tool and audits the failure", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = await connectClient({} as never);

    const result = await client.callTool({ name: "does_not_exist", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Unknown tool");

    const audited = errorSpy.mock.calls
      .map((call) => {
        try {
          return JSON.parse(String(call[0]));
        } catch {
          return null;
        }
      })
      .find((entry) => entry && entry.event === "tool.call");
    expect(audited).toMatchObject({
      tool: "does_not_exist",
      status: "error",
      mode: "normal",
    });
    expect(audited.durationMs).toBeGreaterThan(0);
    expect(audited.error).toContain("Unknown tool");
  });

  it("scrubs and bounds a caller-controlled unknown tool name in the audit", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = await connectClient({} as never);

    await client.callTool({ name: "token=abc123secret", arguments: {} });
    await client.callTool({ name: "254712345678", arguments: {} });
    await client.callTool({ name: "x".repeat(4096), arguments: {} });

    const tools = errorSpy.mock.calls
      .map((call) => {
        try {
          return JSON.parse(String(call[0]));
        } catch {
          return null;
        }
      })
      .filter((entry) => entry && entry.event === "tool.call")
      .map((entry) => entry.tool as string);

    expect(tools).toHaveLength(3);
    expect(tools[0]).not.toContain("abc123secret");
    expect(tools[0]).toContain("[REDACTED]");
    expect(tools[1]).not.toBe("254712345678");
    expect(tools[1]).toContain("*");
    expect(tools[2].length).toBeLessThanOrEqual(128);
  });

  it("returns an error when the handler throws", async () => {
    const mockClient = {
      stkPush: {
        initiate: vi.fn().mockRejectedValue(new Error("API failure")),
      },
    } as never;
    const { client } = await connectClient(mockClient);

    const result = await client.callTool({
      name: "stk_push",
      arguments: {
        businessShortCode: 174379,
        amount: 1000,
        partyA: "254712345678",
        partyB: "174379",
        phoneNumber: "254712345678",
        accountReference: "Test",
        transactionDesc: "Test",
        callbackURL: "https://example.com/callback",
      },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("API failure");
  });

  it("handles non-Error throws", async () => {
    const mockClient = {
      stkPush: {
        initiate: vi.fn().mockRejectedValue("string failure"),
      },
    } as never;
    const { client } = await connectClient(mockClient);

    const result = await client.callTool({
      name: "stk_push",
      arguments: {
        businessShortCode: 174379,
        amount: 1000,
        partyA: "254712345678",
        partyB: "174379",
        phoneNumber: "254712345678",
        accountReference: "Test",
        transactionDesc: "Test",
        callbackURL: "https://example.com/callback",
      },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("string failure");
  });

  it("exposes only read-only tools in read-only mode", async () => {
    const { client } = await connectClient({} as never, { policy: { readOnly: true } });

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).toContain("stk_query");
    expect(names).toContain("c2b_hakikisha");
    expect(names).not.toContain("stk_push");
    expect(names).not.toContain("b2c_payment");
    expect(names).not.toContain("reversal");

    const call = await client.callTool({ name: "b2c_payment", arguments: {} });
    expect(call.isError).toBe(true);
    expect(call.content[0].text).toContain("Unknown tool");
  });

  it("hides sandbox-only tools in production", async () => {
    const { client } = await connectClient({} as never, { environment: "production" });

    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    expect(names).not.toContain("c2b_simulate");
    expect(names).not.toContain("tax_remittance");
    expect(names).not.toContain("iot_sim");
    expect(names).toContain("stk_push");

    for (const name of ["c2b_simulate", "tax_remittance", "iot_sim"]) {
      const call = await client.callTool({ name, arguments: {} });
      expect(call.isError).toBe(true);
      expect(call.content[0].text).toContain("Unknown tool");
    }
  });

  it("does not re-enable sandbox-only tools in production via an allowlist", async () => {
    const { client } = await connectClient({} as never, {
      environment: "production",
      policy: {
        readOnly: false,
        allowedTools: ["stk_query", "c2b_simulate", "tax_remittance", "iot_sim"],
      },
    });

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toEqual(["stk_query"]);

    for (const name of ["c2b_simulate", "tax_remittance", "iot_sim"]) {
      const call = await client.callTool({ name, arguments: {} });
      expect(call.isError).toBe(true);
      expect(call.content[0].text).toContain("Unknown tool");
    }
  });

  it("excludes every IoT tool in production, even one not in the sandbox registry", () => {
    const syntheticTool = (name: string): Tool => ({
      name,
      description: "synthetic adapter",
      inputSchema: {},
      handler: async () => ({}),
    });

    const tools = [
      syntheticTool("stk_push"),
      syntheticTool("iot_future"),
      syntheticTool("IOT_LEGACY"),
      syntheticTool("daraja_iot_sim"),
      syntheticTool("TAX_REMITTANCE"),
      syntheticTool("taxRemittance"),
      syntheticTool("custom_tax_remittance"),
      syntheticTool("patriot"),
    ];
    const filtered = applyToolPolicy(tools, undefined, "production");
    const names = filtered.map((t) => t.name);

    expect(names).toEqual(["stk_push", "patriot"]);
  });

  it("surfaces input-validation failures as tool errors", async () => {
    const { client } = await connectClient({} as never);

    const result = await client.callTool({
      name: "stk_push",
      arguments: { businessShortCode: 174379, amount: -5, partyA: "254712345678", partyB: "174379", phoneNumber: "0712345678" },
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("amount must be >= 1");
  });

  it("restricts tools to the allowlist", async () => {
    const { client } = await connectClient({} as never, {
      policy: { readOnly: false, allowedTools: ["stk_query"] },
    });

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toEqual(["stk_query"]);

    const call = await client.callTool({ name: "stk_push", arguments: {} });
    expect(call.isError).toBe(true);
  });

  it("emits a redacted audit entry for every tool call", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const mockClient = {
      stkPush: {
        initiate: vi.fn().mockResolvedValue({ CheckoutRequestID: "ws_CO_123" }),
      },
    } as never;
    const { client } = await connectClient(mockClient);

    await client.callTool({
      name: "stk_push",
      arguments: {
        businessShortCode: 174379,
        amount: 1000,
        phoneNumber: "254712345678",
        partyA: "254712345678",
        partyB: "174379",
        accountReference: "Test",
        transactionDesc: "Test",
        callbackURL: "https://example.com/callback",
      },
    });

    const audited = errorSpy.mock.calls
      .map((call) => {
        try {
          return JSON.parse(String(call[0]));
        } catch {
          return null;
        }
      })
      .find((entry) => entry && entry.event === "tool.call");
    expect(audited).toBeTruthy();
    expect(audited.tool).toBe("stk_push");
    expect(audited.status).toBe("ok");
    expect(audited.durationMs).toBeGreaterThan(0);
    expect(audited.args.phoneNumber).toContain("*");
    expect(audited.args.phoneNumber).not.toBe("254712345678");

    errorSpy.mockRestore();
  });

  it("emits an audit entry with the error for failed tool calls", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const mockClient = {
      stkPush: {
        initiate: vi.fn().mockRejectedValue(new Error("API failure")),
      },
    } as never;
    const { client } = await connectClient(mockClient);

    await client.callTool({
      name: "stk_push",
      arguments: {
        businessShortCode: 174379,
        amount: 1000,
        partyA: "254712345678",
        partyB: "174379",
        phoneNumber: "254712345678",
        accountReference: "Test",
        transactionDesc: "Test",
        callbackURL: "https://example.com/callback",
      },
    });

    const audited = errorSpy.mock.calls
      .map((call) => {
        try {
          return JSON.parse(String(call[0]));
        } catch {
          return null;
        }
      })
      .find((entry) => entry && entry.event === "tool.call");
    expect(audited).toBeTruthy();
    expect(audited.status).toBe("error");
    expect(audited.error).toBe("API failure");

    errorSpy.mockRestore();
  });

  it("requires a matching confirmation token for production money tools", async () => {
    const initiate = vi.fn().mockResolvedValue({ CheckoutRequestID: "ws_CO_123" });
    const { client } = await connectClient({ stkPush: { initiate } } as never, {
      environment: "production",
      policy: { readOnly: false, confirmationToken: "operator-issued-token" },
    });

    const missing = await client.callTool({ name: "stk_push", arguments: STK_ARGS });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain("confirmationToken is required");
    expect(initiate).not.toHaveBeenCalled();

    const wrong = await client.callTool({
      name: "stk_push",
      arguments: { ...STK_ARGS, confirmationToken: "wrong-token" },
    });
    expect(wrong.isError).toBe(true);
    expect(initiate).not.toHaveBeenCalled();

    const approved = await client.callTool({
      name: "stk_push",
      arguments: { ...STK_ARGS, confirmationToken: "operator-issued-token" },
    });
    expect(approved.isError).toBeFalsy();
    expect(initiate).toHaveBeenCalledTimes(1);
    expect(initiate.mock.calls[0][0]).not.toHaveProperty("confirmationToken");
  });

  it("requires confirmation for production callback-registration tools", async () => {
    const registerURL = vi.fn().mockResolvedValue({ ResponseDescription: "Success" });
    const { client } = await connectClient({ c2b: { registerURL } } as never, {
      environment: "production",
      policy: { readOnly: false, confirmationToken: "operator-issued-token" },
    });

    const listed = await client.listTools();
    const tool = listed.tools.find((t) => t.name === "c2b_register_url");
    expect(tool?.inputSchema.required).toContain("confirmationToken");

    const args = {
      shortCode: "600984",
      validationURL: "https://example.com/validation",
      confirmationURL: "https://example.com/confirmation",
    };

    const missing = await client.callTool({ name: "c2b_register_url", arguments: args });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain("confirmationToken is required");
    expect(registerURL).not.toHaveBeenCalled();

    const approved = await client.callTool({
      name: "c2b_register_url",
      arguments: { ...args, confirmationToken: "operator-issued-token" },
    });
    expect(approved.isError).toBeFalsy();
    expect(registerURL).toHaveBeenCalledTimes(1);
    expect(registerURL.mock.calls[0][0]).not.toHaveProperty("confirmationToken");
  });

  it("does not invoke the SDK for production callback registration in dry-run", async () => {
    const registerURL = vi.fn().mockResolvedValue({});
    const { client } = await connectClient({ c2b: { registerURL } } as never, {
      environment: "production",
      policy: { readOnly: false, dryRun: true },
    });

    const result = await client.callTool({
      name: "c2b_register_url",
      arguments: {
        shortCode: "600984",
        validationURL: "https://example.com/validation",
        confirmationURL: "https://example.com/confirmation",
      },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      dryRun: true,
      tool: "c2b_register_url",
    });
    expect(registerURL).not.toHaveBeenCalled();
  });

  it("validates production money calls in dry-run without invoking the SDK", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const initiate = vi.fn().mockResolvedValue({});
    const { client } = await connectClient({ stkPush: { initiate } } as never, {
      environment: "production",
      policy: { readOnly: false, dryRun: true },
    });

    const result = await client.callTool({ name: "stk_push", arguments: STK_ARGS });
    expect(result.isError).toBeFalsy();
    const plan = JSON.parse(result.content[0].text);
    expect(plan).toMatchObject({ dryRun: true, tool: "stk_push" });
    expect(plan.arguments.phoneNumber).toContain("*");
    expect(initiate).not.toHaveBeenCalled();

    errorSpy.mockClear();
    const invalid = await client.callTool({
      name: "stk_push",
      arguments: { ...STK_ARGS, amount: -5 },
    });
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0].text).toContain("amount must be >= 1");
    expect(initiate).not.toHaveBeenCalled();

    const audited = errorSpy.mock.calls
      .map((call) => {
        try {
          return JSON.parse(String(call[0]));
        } catch {
          return null;
        }
      })
      .find((entry) => entry && entry.event === "tool.call");
    expect(audited).toMatchObject({
      tool: "stk_push",
      status: "error",
      mode: "dry-run",
      dryRun: true,
    });
  });

  it("advertises confirmationToken only for production money calls that need it", async () => {
    const confirmed = await connectClient({} as never, {
      environment: "production",
      policy: { readOnly: false, confirmationToken: "operator-issued-token" },
    });
    const listed = await confirmed.client.listTools();
    const stkPush = listed.tools.find((t) => t.name === "stk_push")!;
    expect(stkPush.inputSchema.required).toContain("confirmationToken");
    expect(stkPush.inputSchema.properties).toHaveProperty("confirmationToken");

    const dry = await connectClient({} as never, {
      environment: "production",
      policy: { readOnly: false, dryRun: true },
    });
    const dryListed = await dry.client.listTools();
    const dryStkPush = dryListed.tools.find((t) => t.name === "stk_push")!;
    expect(dryStkPush.inputSchema.required).not.toContain("confirmationToken");
  });
});