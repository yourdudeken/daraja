import type {
  BusinessBuyGoodsRequest,
  BusinessPayBillRequest,
  Mpesa,
} from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertHttpUrl,
  assertInteger,
  assertNonEmptyString,
  assertNumber,
  assertOnlyFields,
  assertOptionalEnum,
  assertOptionalString,
} from "./validate.js";

const COMMAND_IDS = ["BusinessPayBill", "BusinessBuyGoods"] as const;
const INPUT_FIELDS = [
  "amount",
  "partyA",
  "partyB",
  "remarks",
  "queueTimeOutURL",
  "resultURL",
  "commandID",
  "accountReference",
] as const;

export const b2bTool: Tool = {
  name: "b2b_payment",
  description: "Send money between businesses (B2B). Supports BusinessPayBill and BusinessBuyGoods. Results delivered asynchronously via callback.",
  required: ["amount", "partyA", "partyB", "remarks", "queueTimeOutURL", "resultURL"],
  inputSchema: {
    amount: { type: "number", description: "Transaction amount", minimum: 1 },
    partyA: { type: "string", description: "Sender's shortcode", pattern: "^\\d+$" },
    partyB: { type: "string", description: "Receiver's shortcode or till number", pattern: "^\\d+$" },
    remarks: { type: "string", description: "Transaction remarks" },
    queueTimeOutURL: { type: "string", description: "URL for timeout callback" },
    resultURL: { type: "string", description: "URL for result callback" },
    commandID: { type: "string", description: "Command ID", enum: COMMAND_IDS },
    accountReference: { type: "string", description: "Account reference for Pay Bill" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const commandID = assertOptionalEnum(input.commandID, "commandID", COMMAND_IDS, "BusinessPayBill");
    const amount = assertNumber(input.amount, "amount", { min: 1 });
    const partyA = assertInteger(input.partyA, "partyA", { min: 1 });
    const partyB = assertInteger(input.partyB, "partyB", { min: 1 });
    const remarks = assertNonEmptyString(input.remarks, "remarks");
    const queueTimeOutURL = assertHttpUrl(input.queueTimeOutURL, "queueTimeOutURL");
    const resultURL = assertHttpUrl(input.resultURL, "resultURL");

    if (commandID === "BusinessBuyGoods") {
      const request: BusinessBuyGoodsRequest = {
        CommandID: "BusinessBuyGoods",
        Amount: amount,
        PartyA: partyA,
        PartyB: partyB,
        Remarks: remarks,
        QueueTimeOutURL: queueTimeOutURL,
        ResultURL: resultURL,
      };
      return client.businessGoods.buyGoods(request);
    }

    const request: BusinessPayBillRequest = {
      CommandID: "BusinessPayBill",
      Amount: amount,
      PartyA: partyA,
      PartyB: partyB,
      Remarks: remarks,
      QueueTimeOutURL: queueTimeOutURL,
      ResultURL: resultURL,
    };
    const accountReference = assertOptionalString(input.accountReference, "accountReference");
    if (accountReference !== undefined) request.AccountReference = accountReference;
    return client.businessGoods.payBill(request);
  },
};
