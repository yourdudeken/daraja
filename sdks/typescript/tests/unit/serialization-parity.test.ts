import { describe, it, expect, vi, beforeEach } from "vitest";
import { MpesaApiClient } from "../../src/client/client.js";
import { serializeRequestData } from "../../src/utils/index.js";
import type { MpesaConfig } from "../../src/types/index.js";

const mockAxiosInstance = {
  interceptors: {
    request: { use: vi.fn() },
    response: { use: vi.fn() },
  },
  get: vi.fn(),
  post: vi.fn(),
  request: vi.fn(),
  defaults: { headers: {} },
  create: vi.fn(),
};

vi.mock("axios", () => ({
  default: {
    create: vi.fn(() => mockAxiosInstance),
  },
}));

function createTestClient() {
  const config: MpesaConfig = {
    consumerKey: "test-key",
    consumerSecret: "test-secret",
    environment: "sandbox",
    passkey: "test-passkey",
  };
  return new MpesaApiClient(config);
}

describe("serializeRequestData", () => {
  it("omits absent optional fields and never emits null", () => {
    expect(
      serializeRequestData({ required: "x", optional: undefined, nil: null }),
    ).toEqual({ required: "x" });
  });

  it("preserves explicit zero, false, and empty string", () => {
    expect(
      serializeRequestData({ zero: 0, flag: false, empty: "" }),
    ).toEqual({ zero: 0, flag: false, empty: "" });
  });

  it("recurses into nested objects and arrays", () => {
    expect(
      serializeRequestData({
        nested: { keep: 0, drop: undefined, nil: null },
        list: [{ keep: false, drop: undefined }, 0, false],
      }),
    ).toEqual({ nested: { keep: 0 }, list: [{ keep: false }, 0, false] });
  });
});

describe("client request serialization boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAxiosInstance.get.mockReset();
    mockAxiosInstance.request.mockReset();
    mockAxiosInstance.interceptors.request.use.mockReturnValue(undefined);
    mockAxiosInstance.interceptors.response.use.mockReturnValue(undefined);
  });

  it("strips undefined and null optional fields before the wire call", async () => {
    const client = createTestClient();

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: { access_token: "test-token", expires_in: 3600 },
    });
    mockAxiosInstance.request.mockResolvedValueOnce({ data: { ResponseCode: "0" } });

    await client.post("/mpesa/test/v1/request", {
      required: "x",
      optional: undefined,
      nil: null,
      zero: 0,
      flag: false,
      nested: { keep: 0, drop: undefined },
    });

    const sent = mockAxiosInstance.request.mock.calls[0][0];
    expect(sent.data).toEqual({
      required: "x",
      zero: 0,
      flag: false,
      nested: { keep: 0 },
    });
    expect(JSON.stringify(sent.data)).not.toContain("null");
  });
});
