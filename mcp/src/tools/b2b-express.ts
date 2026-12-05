import type { B2BExpressRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertNonEmptyString,
  assertNumericString,
  assertOnlyFields,
} from "./validate.js";

// These are the exact SDK/official-document field names. Legacy B2C-style
// aliases (partyA, partyB, paymentReference, ...) are intentionally rejected.
const INPUT_FIELDS = [
  "primaryShortCode",
  "receiverShortCode",
  "amount",
  "paymentRef",
  "callbackUrl",
  "partnerName",
  "RequestRefID",
] as const;

export const b2bExpressTool: Tool = {
  name: "b2b_express",
  description: "Send a B2B Express USSD push to resolve a customer's MSISDN. Synchronous acknowledgement, actual result delivered via callback.",
  required: [...INPUT_FIELDS],
  inputSchema: {
    primaryShortCode: { type: "string", description: "Primary/business shortcode", pattern: "^\\d+$" },
    receiverShortCode: { type: "string", description: "Receiver shortcode", pattern: "^\\d+$" },
    amount: { type: "string", description: "Transaction amount", pattern: "^\\d+$" },
    paymentRef: { type: "string", description: "Payment reference" },
    callbackUrl: { type: "string", description: "URL for result callback" },
    partnerName: { type: "string", description: "Partner name" },
    RequestRefID: { type: "string", description: "Unique request reference ID" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: B2BExpressRequest = {
      primaryShortCode: assertNumericString(input.primaryShortCode, "primaryShortCode", { min: 1 }),
      receiverShortCode: assertNumericString(input.receiverShortCode, "receiverShortCode", { min: 1 }),
      amount: assertNumericString(input.amount, "amount", { min: 1 }),
      paymentRef: assertNonEmptyString(input.paymentRef, "paymentRef"),
      callbackUrl: assertHttpUrl(input.callbackUrl, "callbackUrl"),
      partnerName: assertNonEmptyString(input.partnerName, "partnerName"),
      RequestRefID: assertNonEmptyString(input.RequestRefID, "RequestRefID"),
    };
    return client.b2bExpress.send(request);
  },
};
