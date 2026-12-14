import type { Mpesa, TransactionStatusRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertInteger,
  assertNonEmptyString,
  assertOnlyFields,
  assertOptionalInteger,
  assertOptionalString,
} from "./validate.js";

const INPUT_FIELDS = [
  "transactionID",
  "originalConversationID",
  "partyA",
  "identifierType",
  "resultURL",
  "queueTimeOutURL",
  "remarks",
  "occasion",
] as const;

export const transactionStatusTool: Tool = {
  name: "transaction_status",
  description:
    "Query the status of an M-Pesa transaction. Provide exactly one of transactionID or originalConversationID (not both). Results delivered asynchronously via callback.",
  required: ["partyA", "resultURL", "queueTimeOutURL"],
  inputSchema: {
    transactionID: { type: "string", description: "The M-Pesa TransactionID" },
    originalConversationID: { type: "string", description: "The OriginalConversationID" },
    partyA: { type: "string", description: "Organization shortcode whose transaction is queried", pattern: "^\\d+$" },
    identifierType: { type: "integer", description: "Identifier type (defaults to 4)", minimum: 1 },
    resultURL: { type: "string", description: "URL for result callback" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    remarks: { type: "string", description: "Transaction remarks" },
    occasion: { type: "string", description: "Optional occasion" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const rawTransactionID = input.transactionID;
    const rawOriginalConversationID = input.originalConversationID;
    const hasTransactionID =
      typeof rawTransactionID === "string" && rawTransactionID.trim().length > 0;
    const hasOriginalConversationID =
      typeof rawOriginalConversationID === "string" &&
      rawOriginalConversationID.trim().length > 0;
    if (!hasTransactionID && !hasOriginalConversationID) {
      throw new Error("transactionID or originalConversationID is required");
    }
    if (hasTransactionID && hasOriginalConversationID) {
      throw new Error(
        "Provide exactly one of transactionID or originalConversationID, not both",
      );
    }

    const request: TransactionStatusRequest = {
      CommandID: "TransactionStatusQuery",
      PartyA: assertInteger(input.partyA, "partyA", { min: 1 }),
      IdentifierType: assertOptionalInteger(input.identifierType, "identifierType", { min: 1 }) ?? 4,
      ResultURL: assertHttpUrl(input.resultURL, "resultURL"),
      QueueTimeOutURL: assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL"),
      Remarks: input.remarks === undefined
        ? "Transaction status query"
        : assertNonEmptyString(input.remarks, "remarks"),
    };
    const occasion = assertOptionalString(input.occasion, "occasion");
    if (occasion !== undefined) request.Occasion = occasion;
    if (hasTransactionID) {
      request.TransactionID = assertNonEmptyString(rawTransactionID, "transactionID");
    } else {
      request.OriginalConversationID = assertNonEmptyString(
        rawOriginalConversationID,
        "originalConversationID",
      );
    }
    return client.transactionStatus.query(request);
  },
};
