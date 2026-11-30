import type { Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import { assertHttpUrl, assertNonEmptyString } from "./validate.js";

export const transactionStatusTool: Tool = {
  name: "transaction_status",
  description:
    "Query the status of an M-Pesa transaction. Provide exactly one of transactionID or originalConversationID (not both). Results delivered asynchronously via callback.",
  required: ["resultURL", "queueTimeOutURL"],
  inputSchema: {
    transactionID: { type: "string", description: "The M-Pesa TransactionID" },
    originalConversationID: { type: "string", description: "The OriginalConversationID" },
    resultURL: { type: "string", description: "URL for result callback" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    remarks: { type: "string", description: "Transaction remarks" },
  },
  handler: async (input, client) => {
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
    // AC-16: never send empty strings for both identifiers. Only the single
    // supplied identifier is forwarded to the SDK.
    const identifier = hasTransactionID
      ? { TransactionID: rawTransactionID as string }
      : { OriginalConversationID: rawOriginalConversationID as string };
    return client.transactionStatus.query({
      ...identifier,
      ResultURL: assertHttpUrl(input.resultURL, "resultURL"),
      QueueTimeOutURL: assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL"),
      Remarks: (input.remarks as string) || "Transaction status query",
    } as never);
  },
};
