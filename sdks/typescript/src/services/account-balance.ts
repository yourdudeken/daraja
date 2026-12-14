import { MpesaApiClient } from "../client/client.js";
import { ValidationError } from "../errors/index.js";
import { asCallbackObject, assertResponseContract, resolveInitiatorSecurityValues, Validation } from "../utils/index.js";
import type {
  AccountBalanceRequest,
  AccountBalanceResponse,
  MpesaResult,
} from "../types/index.js";

export interface AccountBalanceResult {
  workingAccount?: AccountInfo;
  utilityAccount?: AccountInfo;
  chargesPaidAccount?: AccountInfo;
  organizationSettlementAccount?: AccountInfo;
  floatAccount?: AccountInfo;
}

export interface AccountInfo {
  accountName: string;
  currency: string;
  /** Exact decimal string — never a JS number (see docs on money handling). */
  availableBalance: string;
  unclearedFunds: string;
  reservedFunds: string;
  /**
   * Sixth documented field, preserved verbatim rather than discarded. It is
   * **not** used by any financial calculation; treat it as opaque metadata
   * (FR-06, AC-46).
   */
  unmappedValue: string;
}

const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

export class AccountBalanceService {
  constructor(private readonly client: MpesaApiClient) {}

  async query(request: AccountBalanceRequest): Promise<AccountBalanceResponse> {
    Validation.requiredNumber(request.PartyA, "PartyA");
    const config = this.client.getConfig();
    const credentials = resolveInitiatorSecurityValues(
      request.Initiator,
      request.SecurityCredential,
      config,
    );
    const payload: AccountBalanceRequest = {
      ...request,
      SecurityCredential: credentials.securityCredential,
      Initiator: credentials.initiator,
      IdentifierType: request.IdentifierType ?? 4,
    };
    return this.client.post<AccountBalanceResponse>(
      this.client.getEndpoint("ACCOUNT_BALANCE"),
      payload,
    );
  }

  static parseCallback(payload: MpesaResult): {
    success: boolean;
    resultCode: number;
    resultDescription: string;
    balances?: AccountBalanceResult;
  } {
    const body = asCallbackObject(payload, "account balance callback payload");
    const result = asCallbackObject(
      body.Result,
      "account balance callback Result",
    ) as unknown as MpesaResult["Result"];
    assertResponseContract(
      result as unknown as Record<string, unknown>,
      "account balance callback Result",
      ["ResultType", "ResultCode", "ResultDesc", "OriginatorConversationID", "ConversationID", "TransactionID"],
    );
    const details: Record<string, string | number> = {};

    if (result.ResultParameters?.ResultParameter) {
      for (const param of result.ResultParameters.ResultParameter) {
        details[param.Key] = param.Value;
      }
    }

    const balanceStr = details["AccountBalance"] as string | undefined;
    let balances: AccountBalanceResult | undefined;

    if (balanceStr) {
      balances = AccountBalanceService.parseBalanceString(balanceStr);
    }

    return {
      success: result.ResultCode === 0,
      resultCode: result.ResultCode,
      resultDescription: result.ResultDesc,
      balances,
    };
  }

  static parseBalanceString(balanceStr: string): AccountBalanceResult {
    const accounts = balanceStr.split("&");
    const result: AccountBalanceResult = {};

    accounts.forEach((account, index) => {
      const parts = account.split("|");
      // Exactly six documented fields: name|currency|available|uncleared|
      // reserved|unmapped. A short record would silently drop money fields, so
      // reject it instead of parsing a partial record (FR-06, AC-10, AC-46).
      if (parts.length !== 6) {
        throw new ValidationError(
          `Malformed account balance record ${index}: expected 6 pipe-separated fields, got ${parts.length}`,
        );
      }

      const [accountName, currency, availableBalance, unclearedFunds, reservedFunds, unmappedValue] =
        parts as [string, string, string, string, string, string];

      const amounts: Record<string, string> = {
        availableBalance,
        unclearedFunds,
        reservedFunds,
        unmappedValue,
      };
      for (const [field, value] of Object.entries(amounts)) {
        if (!DECIMAL_PATTERN.test(value)) {
          throw new ValidationError(
            `Malformed account balance record ${index}: non-decimal ${field}`,
          );
        }
      }

      const info: AccountInfo = {
        accountName,
        currency,
        availableBalance,
        unclearedFunds,
        reservedFunds,
        unmappedValue,
      };

      const name = info.accountName.toLowerCase().replace(/\s+/g, "");
      if (name.includes("working")) {
        result.workingAccount = info;
      } else if (name.includes("utility")) {
        result.utilityAccount = info;
      } else if (name.includes("charge")) {
        result.chargesPaidAccount = info;
      } else if (name.includes("settlement")) {
        result.organizationSettlementAccount = info;
      } else if (name.includes("float")) {
        result.floatAccount = info;
      }
    });

    return result;
  }
}
