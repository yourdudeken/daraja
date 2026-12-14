import type { C2BCommandID, C2BSimulateRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertInteger,
  assertMsisdnNumber,
  assertNumber,
  assertOnlyFields,
  assertOptionalEnum,
  assertOptionalString,
} from "./validate.js";

const COMMAND_IDS: readonly C2BCommandID[] = ["CustomerPayBillOnline", "CustomerBuyGoodsOnline"] as const;
const INPUT_FIELDS = ["shortCode", "amount", "phoneNumber", "commandID", "accountNumber"] as const;

export const c2bSimulateTool: Tool = {
  name: "c2b_simulate",
  description: "Simulate a C2B (Customer to Business) payment in sandbox environment. Only available in sandbox mode.",
  required: ["shortCode", "amount", "phoneNumber"],
  inputSchema: {
    shortCode: { type: "integer", description: "Organization's shortcode or till number", minimum: 1 },
    amount: { type: "number", description: "Transaction amount", minimum: 1 },
    phoneNumber: { type: "string", description: "Customer phone number (format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
    commandID: { type: "string", description: "Command ID", enum: COMMAND_IDS },
    accountNumber: { type: "string", description: "Account number for Paybill" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: C2BSimulateRequest = {
      ShortCode: assertInteger(input.shortCode, "shortCode", { min: 1 }),
      Amount: assertNumber(input.amount, "amount", { min: 1 }),
      Msisdn: assertMsisdnNumber(input.phoneNumber, "phoneNumber"),
      CommandID: assertOptionalEnum(input.commandID, "commandID", COMMAND_IDS, "CustomerPayBillOnline"),
    };
    const billRefNumber = assertOptionalString(input.accountNumber, "accountNumber");
    if (billRefNumber !== undefined) request.BillRefNumber = billRefNumber;
    return client.c2b.simulate(request);
  },
};
