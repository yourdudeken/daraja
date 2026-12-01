import type { B2CCommandID, B2CRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertMsisdnNumber,
  assertNonEmptyString,
  assertInteger,
  assertNumber,
  assertOnlyFields,
  assertOptionalEnum,
  assertOptionalString,
} from "./validate.js";

const COMMAND_IDS: readonly B2CCommandID[] = [
  "SalaryPayment",
  "BusinessPayment",
  "PromotionPayment",
] as const;
const INPUT_FIELDS = [
  "amount",
  "partyA",
  "partyB",
  "remarks",
  "originatorConversationID",
  "queueTimeOutURL",
  "resultURL",
  "commandID",
  "occasion",
] as const;

export const b2cTool: Tool = {
  name: "b2c_payment",
  description: "Send money from a business to a customer's M-Pesa wallet (B2C). CommandID options: SalaryPayment, BusinessPayment, PromotionPayment. Results delivered asynchronously via callback.",
  required: [
    "amount",
    "partyA",
    "partyB",
    "remarks",
    "originatorConversationID",
    "queueTimeOutURL",
    "resultURL",
  ],
  inputSchema: {
    amount: { type: "number", description: "Amount to send", minimum: 1 },
    originatorConversationID: { type: "string", description: "Merchant-generated unique B2C conversation ID; sent verbatim" },
    partyA: { type: "string", description: "Organization's shortcode (initiator)", pattern: "^\\d+$" },
    partyB: { type: "string", description: "Customer's phone number (format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
    remarks: { type: "string", description: "Transaction remarks" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    resultURL: { type: "string", description: "URL for result callback" },
    commandID: { type: "string", description: "Command ID", enum: COMMAND_IDS },
    occasion: { type: "string", description: "Optional occasion description" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: B2CRequest = {
      Amount: assertNumber(input.amount, "amount", { min: 1 }),
      PartyA: assertInteger(input.partyA, "partyA", { min: 1 }),
      PartyB: assertMsisdnNumber(input.partyB, "partyB"),
      Remarks: assertNonEmptyString(input.remarks, "remarks"),
      OriginatorConversationID: assertNonEmptyString(
        input.originatorConversationID,
        "originatorConversationID",
      ),
      QueueTimeOutURL: assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL"),
      ResultURL: assertHttpUrl(input.resultURL, "resultURL"),
      CommandID: assertOptionalEnum(input.commandID, "commandID", COMMAND_IDS, "BusinessPayment"),
    };
    const occasion = assertOptionalString(input.occasion, "occasion");
    if (occasion !== undefined) request.Occassion = occasion;
    return client.b2c.send(request);
  },
};
