import type { AgeOnNetworkRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import { assertMsisdn, assertOnlyFields } from "./validate.js";

const INPUT_FIELDS = ["customerNumber"] as const;

export const ageOnNetworkTool: Tool = {
  name: "age_on_network",
  description: "Look up the SIM registration date (age on network) for a Safaricom phone number. Synchronous.",
  required: ["customerNumber"],
  inputSchema: {
    customerNumber: { type: "string", description: "Customer phone number (MSISDN, format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: AgeOnNetworkRequest = {
      customerNumber: assertMsisdn(input.customerNumber, "customerNumber"),
    };
    return client.ageOnNetwork.check(request);
  },
};
