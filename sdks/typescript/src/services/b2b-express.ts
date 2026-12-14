import { MpesaApiClient } from "../client/client.js";
import { ValidationError } from "../errors/index.js";
import type { B2BExpressRequest, B2BExpressResponse } from "../types/index.js";

export class B2BExpressService {
  constructor(private readonly client: MpesaApiClient) {}

  async send(request: B2BExpressRequest): Promise<B2BExpressResponse> {
    return this.client.post<B2BExpressResponse>(
      this.client.getEndpoint("B2B_EXPRESS"),
      request,
    );
  }

  static parseCallback(payload: unknown): {
    success: boolean;
    resultCode: string;
    resultDescription: string;
    requestId: string;
    transactionId?: string;
    amount?: string;
    status?: string;
    resultType?: string;
    conversationID?: string;
    paymentReference?: string;
  } {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new ValidationError("B2B Express callback payload must be a JSON object");
    }
    const body = payload as Record<string, unknown>;
    const code = body.resultCode;
    if (typeof code !== "string" && typeof code !== "number" && typeof code !== "boolean") {
      throw new ValidationError(
        "B2B Express resultCode must be a scalar value",
      );
    }
    // Normalize string and numeric zero to success; every other scalar is a
    // failure. Non-scalar codes are rejected above (FR-15, AC-20).
    const normalized = typeof code === "number" && code === 0 ? "0" : String(code);
    return {
      success: normalized === "0",
      resultCode: normalized,
      resultDescription: body.resultDesc as string,
      requestId: body.requestId as string,
      transactionId: body.transactionId as string | undefined,
      amount: body.amount as string | undefined,
      status: body.status as string | undefined,
      resultType: body.resultType as string | undefined,
      conversationID: body.conversationID as string | undefined,
      paymentReference: body.paymentReference as string | undefined,
    };
  }
}
