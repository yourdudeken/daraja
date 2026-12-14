import { describe, it, expect, beforeEach, afterEach } from "vitest";
import nock from "nock";
import { MpesaApiClient } from "../../src/client/client.js";
import { IMSIService } from "../../src/services/imsi.js";
import { IMSIV2Service } from "../../src/services/imsi-v2.js";
import type { MpesaConfig } from "../../src/types/index.js";
import { SANDBOX_BASE_URL } from "../../src/environment.js";

const BASE = SANDBOX_BASE_URL;

function createClient(): MpesaApiClient {
  return new MpesaApiClient({
    consumerKey: "test-key",
    consumerSecret: "test-secret",
    environment: "sandbox",
    passkey: "test-passkey",
  } as MpesaConfig);
}

function mockAuth(token = "imsi-token") {
  nock(BASE)
    .get("/oauth/v1/generate")
    .query({ grant_type: "client_credentials" })
    .matchHeader("Authorization", /^Basic /)
    .reply(200, { access_token: token, expires_in: 3599 });
}

describe("IMSI V2 is distinct from IMSI V1", () => {
  beforeEach(() => {
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it("V2 posts to /imsi-lookup/v1/checkATI and returns hashed IMSI only", async () => {
    mockAuth();
    nock(BASE)
      .post("/imsi-lookup/v1/checkATI", { customerNumber: "254708374149" })
      .reply(200, { hashedImsi: "SYNTHETIC_HASHED_IMSI_VALUE" });

    const response = await new IMSIV2Service(createClient()).query({
      customerNumber: "254708374149",
    });

    expect(response).toEqual({ hashedImsi: "SYNTHETIC_HASHED_IMSI_VALUE" });
    expect(response).not.toHaveProperty("imsi");
    expect(response).not.toHaveProperty("lastSwapDate");
    expect(response).not.toHaveProperty("msisdnRegistrationDate");
    expect(nock.isDone()).toBe(true);
  });

  it("V1 still posts to /imsi/v1/checkATI and keeps age/swap fields", async () => {
    mockAuth();
    nock(BASE)
      .post("/imsi/v1/checkATI", { customerNumber: "254708374149" })
      .reply(200, {
        requestRefID: "r1",
        responseCode: "0",
        responseDesc: "ok",
        imsi: "639002000000000",
        lastSwapDate: "2024-01-01",
        msisdnRegistrationDate: "2020-01-01",
        customerNumber: "254708374149",
      });

    const response = await new IMSIService(createClient()).query({
      customerNumber: "254708374149",
    });

    expect(response.imsi).toBe("639002000000000");
    expect(response.lastSwapDate).toBe("2024-01-01");
    expect(nock.isDone()).toBe(true);
  });
});
