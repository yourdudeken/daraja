import type { Mpesa, SwapRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import { assertMsisdn, assertOnlyFields } from "./validate.js";

const INPUT_FIELDS = ["customerNumber"] as const;

export const swapTool: Tool = {
  name: "sim_swap_check",
  description: "Query the last SIM swap date for a Safaricom phone number. Synchronous.",
  required: ["customerNumber"],
  inputSchema: {
    customerNumber: { type: "string", description: "Customer phone number (MSISDN, format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: SwapRequest = {
      customerNumber: assertMsisdn(input.customerNumber, "customerNumber"),
    };
    return client.swap.query(request);
  },
};
