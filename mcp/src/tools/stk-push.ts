import type { Mpesa, STKPushRequest, TransactionType } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertEnum,
  assertHttpUrl,
  assertInteger,
  assertMsisdnNumber,
  assertNonEmptyString,
  assertNumber,
  assertOnlyFields,
} from "./validate.js";

const TRANSACTION_TYPES: readonly TransactionType[] = [
  "CustomerPayBillOnline",
  "CustomerBuyGoodsOnline",
] as const;

const INPUT_FIELDS = [
  "businessShortCode",
  "amount",
  "partyA",
  "partyB",
  "phoneNumber",
  "accountReference",
  "transactionDesc",
  "callbackURL",
  "transactionType",
] as const;

export const stkPushTool: Tool = {
  name: "stk_push",
  description: "Initiate an STK Push (Lipa Na M-Pesa Online) to send a USSD prompt to a customer's phone for payment. Amount range: 1-250000. Returns CheckoutRequestID for status queries.",
  required: [
    "businessShortCode",
    "amount",
    "partyA",
    "partyB",
    "phoneNumber",
    "accountReference",
    "transactionDesc",
    "callbackURL",
  ],
  inputSchema: {
    businessShortCode: { type: "integer", description: "Organization's shortcode (5-7 digits)", minimum: 1 },
    amount: { type: "number", description: "Transaction amount (1-250000)", minimum: 1, maximum: 250000 },
    partyA: { type: "string", description: "Phone number sending money (format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
    partyB: { type: "string", description: "Organization receiving funds (shortcode or till number)", pattern: "^\\d+$" },
    phoneNumber: { type: "string", description: "Customer phone number to receive STK prompt (format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
    accountReference: { type: "string", description: "Account reference (max 12 characters)" },
    transactionDesc: { type: "string", description: "Transaction description (max 13 characters)" },
    callbackURL: { type: "string", description: "Callback URL" },
    transactionType: { type: "string", description: "Transaction type", enum: TRANSACTION_TYPES },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    // Password and Timestamp are resolved by the SDK service from configured
    // credentials; they are not MCP input fields.
    const request: STKPushRequest = {
      BusinessShortCode: assertInteger(input.businessShortCode, "businessShortCode", { min: 1 }),
      Password: "",
      Timestamp: "",
      TransactionType: input.transactionType === undefined
        ? "CustomerBuyGoodsOnline"
        : assertEnum(input.transactionType, "transactionType", TRANSACTION_TYPES),
      Amount: assertNumber(input.amount, "amount", { min: 1, max: 250000 }),
      PartyA: assertMsisdnNumber(input.partyA, "partyA"),
      PartyB: assertInteger(input.partyB, "partyB", { min: 1 }),
      PhoneNumber: assertMsisdnNumber(input.phoneNumber, "phoneNumber"),
      CallBackURL: assertHttpUrl(input.callbackURL, "callbackURL"),
      AccountReference: assertNonEmptyString(input.accountReference, "accountReference"),
      TransactionDesc: assertNonEmptyString(input.transactionDesc, "transactionDesc"),
    };
    return client.stkPush.initiate(request);
  },
};
