import { MpesaApiClient } from "../client/client.js";
import { ValidationError } from "../errors/index.js";
import { asCallbackObject, assertResponseContract, resolveInitiatorSecurityValues } from "../utils/index.js";
import type {
  TransactionStatusRequest,
  TransactionStatusResponse,
  MpesaResult,
} from "../types/index.js";

export class TransactionStatusService {
  constructor(private readonly client: MpesaApiClient) {}

  async query(request: TransactionStatusRequest): Promise<TransactionStatusResponse> {
    const hasTransactionId =
      typeof request.TransactionID === "string" &&
      request.TransactionID.trim().length > 0;
    const hasOriginalConversationId =
      typeof request.OriginalConversationID === "string" &&
      request.OriginalConversationID.trim().length > 0;
    if (!hasTransactionId && !hasOriginalConversationId) {
      throw new ValidationError(
        "Either TransactionID or OriginalConversationID is required",
      );
    }
    if (hasTransactionId && hasOriginalConversationId) {
      throw new ValidationError(
        "Provide exactly one of TransactionID or OriginalConversationID, not both",
      );
    }
    const config = this.client.getConfig();
    const credentials = resolveInitiatorSecurityValues(
      request.Initiator,
      request.SecurityCredential,
      config,
    );
    const payload: TransactionStatusRequest = {
      ...request,
      SecurityCredential: credentials.securityCredential,
      Initiator: credentials.initiator,
    };
    // AC-16: exactly one identifier reaches the wire; a blank or absent
    // identifier is omitted rather than serialized as an empty string.
    if (!hasTransactionId) {
      delete payload.TransactionID;
    }
    if (!hasOriginalConversationId) {
      delete payload.OriginalConversationID;
    }
    return this.client.post<TransactionStatusResponse>(
      this.client.getEndpoint("TRANSACTION_STATUS"),
      payload,
    );
  }

  static parseCallback(payload: MpesaResult): {
    success: boolean;
    resultCode: number;
    resultDescription: string;
    transactionStatus?: string;
    amount?: string;
    receiptNumber?: string;
  } {
    const body = asCallbackObject(payload, "transaction status callback payload");
    const result = asCallbackObject(
      body.Result,
      "transaction status callback Result",
    ) as unknown as MpesaResult["Result"];
    assertResponseContract(
      result as unknown as Record<string, unknown>,
      "transaction status callback Result",
      ["ResultType", "ResultCode", "ResultDesc", "OriginatorConversationID", "ConversationID", "TransactionID"],
    );
    const details: Record<string, string | number> = {};

    if (result.ResultParameters?.ResultParameter) {
      for (const param of result.ResultParameters.ResultParameter) {
        details[param.Key] = param.Value;
      }
    }

    return {
      success: result.ResultCode === 0,
      resultCode: result.ResultCode,
      resultDescription: result.ResultDesc,
      transactionStatus: details["TransactionStatus"] as string,
      // Money is exposed as an exact decimal string, never a JS number; an
      // absent value stays undefined instead of becoming "undefined".
      amount:
        details["Amount"] === undefined || details["Amount"] === null
          ? undefined
          : String(details["Amount"]),
      receiptNumber: details["ReceiptNo"] as string,
    };
  }
}
