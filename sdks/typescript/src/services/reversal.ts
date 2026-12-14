import { MpesaApiClient } from "../client/client.js";
import { asCallbackObject, assertResponseContract, resolveInitiatorSecurityValues, Validation } from "../utils/index.js";
import type { ReversalRequest, ReversalResponse, MpesaResult } from "../types/index.js";

export class ReversalService {
  constructor(private readonly client: MpesaApiClient) {}

  async reverse(request: ReversalRequest): Promise<ReversalResponse> {
    Validation.requiredString(request.TransactionID, "TransactionID");
    const config = this.client.getConfig();
    const credentials = resolveInitiatorSecurityValues(
      request.Initiator,
      request.SecurityCredential,
      config,
    );
    const payload: ReversalRequest = {
      ...request,
      SecurityCredential: credentials.securityCredential,
      Initiator: credentials.initiator,
      RecieverIdentifierType: request.RecieverIdentifierType ?? "11",
    };
    return this.client.post<ReversalResponse>(
      this.client.getEndpoint("REVERSAL"),
      payload,
    );
  }

  static parseCallback(payload: MpesaResult): {
    success: boolean;
    transactionId: string;
    resultCode: number;
    resultDescription: string;
    originalTransactionId?: string;
  } {
    const body = asCallbackObject(payload, "reversal callback payload");
    const result = asCallbackObject(
      body.Result,
      "reversal callback Result",
    ) as unknown as MpesaResult["Result"];
    assertResponseContract(
      result as unknown as Record<string, unknown>,
      "reversal callback Result",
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
      transactionId: result.TransactionID,
      resultCode: result.ResultCode,
      resultDescription: result.ResultDesc,
      originalTransactionId: details["OriginalTransactionID"] as string,
    };
  }
}
