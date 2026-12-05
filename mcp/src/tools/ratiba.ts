import type { Mpesa, RatibaRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertNonEmptyString,
  assertNumericString,
  assertOnlyFields,
  assertOptionalString,
} from "./validate.js";

const INPUT_FIELDS = [
  "StandingOrderName",
  "StartDate",
  "EndDate",
  "BusinessShortCode",
  "TransactionType",
  "ReceiverPartyIdentifierType",
  "Amount",
  "PartyA",
  "CallBackURL",
  "AccountReference",
  "TransactionDesc",
  "Frequency",
  "CustomStoId",
] as const;

export const ratibaTool: Tool = {
  name: "ratiba",
  description:
    "Create a standing order (recurring payment schedule) via M-Pesa Ratiba. Inputs use the canonical SDK field names.",
  required: [
    "StandingOrderName",
    "StartDate",
    "EndDate",
    "BusinessShortCode",
    "TransactionType",
    "ReceiverPartyIdentifierType",
    "Amount",
    "PartyA",
    "CallBackURL",
    "AccountReference",
    "TransactionDesc",
    "Frequency",
  ],
  inputSchema: {
    StandingOrderName: { type: "string", description: "Name of the standing order" },
    StartDate: { type: "string", description: "Schedule start date" },
    EndDate: { type: "string", description: "Schedule end date" },
    BusinessShortCode: { type: "string", description: "Business shortcode", pattern: "^\\d+$" },
    TransactionType: { type: "string", description: "Standing-order transaction type" },
    ReceiverPartyIdentifierType: { type: "string", description: "Receiver identifier type" },
    Amount: { type: "string", description: "Amount per recurrence", pattern: "^\\d+$" },
    PartyA: { type: "string", description: "Payer's account" },
    CallBackURL: { type: "string", description: "Result notification URL" },
    AccountReference: { type: "string", description: "Account reference" },
    TransactionDesc: { type: "string", description: "Transaction description" },
    Frequency: { type: "string", description: "Recurrence frequency" },
    CustomStoId: { type: "string", description: "Optional custom standing-order ID" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: RatibaRequest = {
      StandingOrderName: assertNonEmptyString(input.StandingOrderName, "StandingOrderName"),
      StartDate: assertNonEmptyString(input.StartDate, "StartDate"),
      EndDate: assertNonEmptyString(input.EndDate, "EndDate"),
      BusinessShortCode: assertNumericString(input.BusinessShortCode, "BusinessShortCode", { min: 1 }),
      TransactionType: assertNonEmptyString(input.TransactionType, "TransactionType"),
      ReceiverPartyIdentifierType: assertNonEmptyString(
        input.ReceiverPartyIdentifierType,
        "ReceiverPartyIdentifierType",
      ),
      Amount: assertNumericString(input.Amount, "Amount", { min: 1 }),
      PartyA: assertNonEmptyString(input.PartyA, "PartyA"),
      CallBackURL: assertHttpUrl(input.CallBackURL, "CallBackURL"),
      AccountReference: assertNonEmptyString(input.AccountReference, "AccountReference"),
      TransactionDesc: assertNonEmptyString(input.TransactionDesc, "TransactionDesc"),
      Frequency: assertNonEmptyString(input.Frequency, "Frequency"),
    };
    const customStoId = assertOptionalString(input.CustomStoId, "CustomStoId");
    if (customStoId !== undefined) request.CustomStoId = customStoId;
    return client.ratiba.createStandingOrder(request);
  },
};
