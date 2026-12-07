import type { Mpesa, ReversalRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertInteger,
  assertNonEmptyString,
  assertNumber,
  assertOnlyFields,
} from "./validate.js";

const INPUT_FIELDS = [
  "transactionID",
  "amount",
  "receiverParty",
  "resultURL",
  "queueTimeOutURL",
  "remarks",
] as const;

export const reversalTool: Tool = {
  name: "reversal",
  description: "Reverse a completed M-Pesa transaction. Only completed transactions can be reversed. Results delivered asynchronously via callback.",
  required: ["transactionID", "amount", "receiverParty", "resultURL", "queueTimeOutURL", "remarks"],
  inputSchema: {
    transactionID: { type: "string", description: "The M-Pesa TransactionID to reverse" },
    amount: { type: "number", description: "Amount to reverse", minimum: 1 },
    receiverParty: { type: "string", description: "Receiver party (shortcode)", pattern: "^\\d+$" },
    resultURL: { type: "string", description: "URL for result callback" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    remarks: { type: "string", description: "Transaction remarks" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: ReversalRequest = {
      CommandID: "TransactionReversal",
      TransactionID: assertNonEmptyString(input.transactionID, "transactionID"),
      Amount: assertNumber(input.amount, "amount", { min: 1 }),
      ReceiverParty: assertInteger(input.receiverParty, "receiverParty", { min: 1 }),
      ResultURL: assertHttpUrl(input.resultURL, "resultURL"),
      QueueTimeOutURL: assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL"),
      Remarks: assertNonEmptyString(input.remarks, "remarks"),
    };
    return client.reversal.reverse(request);
  },
};
