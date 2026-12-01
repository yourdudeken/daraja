import type { IMSIRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import { assertMsisdn, assertOnlyFields } from "./validate.js";

const INPUT_FIELDS = ["customerNumber"] as const;

export const imsiTool: Tool = {
  name: "imsi_lookup",
  description: "Look up the IMSI, SIM registration date, and last swap date for a Safaricom phone number. Synchronous.",
  required: ["customerNumber"],
  inputSchema: {
    customerNumber: { type: "string", description: "Customer phone number (MSISDN, format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: IMSIRequest = {
      customerNumber: assertMsisdn(input.customerNumber, "customerNumber"),
    };
    return client.imsi.query(request);
  },
};
