import type { Mpesa, STKQueryRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertNonEmptyString,
  assertNumericString,
  assertOnlyFields,
} from "./validate.js";

const INPUT_FIELDS = ["checkoutRequestID", "businessShortCode"] as const;

export const stkQueryTool: Tool = {
  name: "stk_query",
  description: "Query the result of a previously initiated STK Push using the CheckoutRequestID. ResultCode 0 indicates success.",
  required: ["checkoutRequestID", "businessShortCode"],
  inputSchema: {
    checkoutRequestID: { type: "string", description: "The CheckoutRequestID returned from stk_push" },
    businessShortCode: { type: "integer", description: "Organization's shortcode (5-7 digits)", minimum: 1 },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: STKQueryRequest = {
      CheckoutRequestID: assertNonEmptyString(input.checkoutRequestID, "checkoutRequestID"),
      BusinessShortCode: assertNumericString(input.businessShortCode, "businessShortCode", { min: 1 }),
      // Resolved by the SDK service from the configured passkey.
      Password: "",
      Timestamp: "",
    };
    return client.stkPush.query(request);
  },
};
