import type { AccountBalanceRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertInteger,
  assertNonEmptyString,
  assertOnlyFields,
  assertOptionalInteger,
} from "./validate.js";

const INPUT_FIELDS = ["partyA", "identifierType", "resultURL", "queueTimeOutURL", "remarks"] as const;

export const accountBalanceTool: Tool = {
  name: "account_balance",
  description: "Query the M-Pesa account balance for an organization. Balance delivered asynchronously via callback.",
  required: ["partyA", "resultURL", "queueTimeOutURL"],
  inputSchema: {
    partyA: { type: "string", description: "Organization's shortcode", pattern: "^\\d+$" },
    identifierType: { type: "integer", description: "Identifier type (defaults to 4)", minimum: 1 },
    resultURL: { type: "string", description: "URL for result callback" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    remarks: { type: "string", description: "Transaction remarks" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: AccountBalanceRequest = {
      CommandID: "AccountBalance",
      PartyA: assertInteger(input.partyA, "partyA", { min: 1 }),
      IdentifierType: assertOptionalInteger(input.identifierType, "identifierType", { min: 1 }) ?? 4,
      Remarks: input.remarks === undefined
        ? "Account balance query"
        : assertNonEmptyString(input.remarks, "remarks"),
      QueueTimeOutURL: assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL"),
      ResultURL: assertHttpUrl(input.resultURL, "resultURL"),
    };
    return client.accountBalance.query(request);
  },
};
