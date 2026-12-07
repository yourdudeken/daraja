import { MpesaApiClient } from "../client/client.js";
import { asCallbackObject, assertResponseContract, resolveStkAuthValues, Validation } from "../utils/index.js";
import type {
  STKPushRequest,
  STKPushResponse,
  STKQueryRequest,
  STKQueryResponse,
  STKCallbackPayload,
  STKCallbackResult,
  TransactionType,
} from "../types/index.js";

const VALID_TRANSACTION_TYPES: readonly TransactionType[] = [
  "CustomerPayBillOnline",
  "CustomerBuyGoodsOnline",
] as const;

export class STKPushService {
  constructor(private readonly client: MpesaApiClient) {}

  async initiate(request: STKPushRequest): Promise<STKPushResponse> {
    Validation.positiveNumber(request.BusinessShortCode, "BusinessShortCode");
    Validation.oneOf(request.TransactionType, "TransactionType", VALID_TRANSACTION_TYPES);
    Validation.amount(request.Amount, "Amount");
    Validation.phoneNumber(request.PartyA, "PartyA");
    Validation.positiveNumber(request.PartyB, "PartyB");
    Validation.phoneNumber(request.PhoneNumber, "PhoneNumber");
    Validation.validUrl(request.CallBackURL, "CallBackURL");
    Validation.maxLength(request.AccountReference, "AccountReference", 12);
    Validation.maxLength(request.TransactionDesc, "TransactionDesc", 13);

    const auth = resolveStkAuthValues(
      request.BusinessShortCode,
      request.Password,
      request.Timestamp,
      this.client.getConfig().passkey,
    );

    const payload: STKPushRequest = {
      ...request,
      Password: auth.Password,
      Timestamp: auth.Timestamp,
    };

    return this.client.post<STKPushResponse>(
      this.client.getEndpoint("STK_PUSH"),
      payload,
    );
  }

  async query(request: STKQueryRequest): Promise<STKQueryResponse> {
    const auth = resolveStkAuthValues(
      request.BusinessShortCode,
      request.Password,
      request.Timestamp,
      this.client.getConfig().passkey,
    );

    const payload: STKQueryRequest = {
      ...request,
      Password: auth.Password,
      Timestamp: auth.Timestamp,
    };

    return this.client.post<STKQueryResponse>(
      this.client.getEndpoint("STK_QUERY"),
      payload,
    );
  }

  static parseCallback(payload: STKCallbackPayload): STKCallbackResult {
    const body = asCallbackObject(payload, "STK callback payload");
    const stkCallback = asCallbackObject(
      asCallbackObject(body.Body, "STK callback Body").stkCallback,
      "STK callback stkCallback",
    ) as unknown as STKCallbackPayload["Body"]["stkCallback"];
    assertResponseContract(
      stkCallback as unknown as Record<string, unknown>,
      "STK callback stkCallback",
      ["MerchantRequestID", "CheckoutRequestID", "ResultCode", "ResultDesc"],
    );
    const callback = stkCallback;
    const result: STKCallbackResult = {
      success: callback.ResultCode === 0,
      merchantRequestId: callback.MerchantRequestID,
      checkoutRequestId: callback.CheckoutRequestID,
      resultCode: callback.ResultCode,
      resultDescription: callback.ResultDesc,
    };

    if (callback.CallbackMetadata?.Item) {
      for (const item of callback.CallbackMetadata.Item) {
        switch (item.Name) {
          case "Amount":
            // Money is exposed as an exact decimal string — never a JS number.
            // An absent Value stays absent rather than becoming "undefined".
            if (item.Value !== undefined && item.Value !== null && item.Value !== "") {
              result.amount = String(item.Value);
            }
            break;
          case "MpesaReceiptNumber":
            result.receiptNumber = String(item.Value);
            break;
          case "TransactionDate":
            result.transactionDate = String(item.Value);
            break;
          case "PhoneNumber":
            result.phoneNumber = String(item.Value);
            break;
        }
      }
    }

    return result;
  }
}
