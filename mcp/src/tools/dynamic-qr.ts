import type { DynamicQRRequest, Mpesa, TrxCode } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertEnum,
  assertNonEmptyString,
  assertNumber,
  assertOnlyFields,
  assertOptionalString,
} from "./validate.js";

const TRX_CODES: readonly TrxCode[] = ["BG", "WA", "PB", "SM", "SB"] as const;
const INPUT_FIELDS = ["merchantName", "refNo", "amount", "trxCode", "cpi", "size"] as const;

export const dynamicQRTool: Tool = {
  name: "dynamic_qr",
  description: "Generate a dynamic QR code for M-Pesa payments. Returns a base64-encoded PNG. TrxCode: BG (Buy Goods), WA (Withdraw Cash), PB (Pay Bill), SM (Send Money), SB (Send to Business).",
  required: ["merchantName", "refNo", "amount", "trxCode", "cpi"],
  inputSchema: {
    merchantName: { type: "string", description: "Merchant/business name" },
    refNo: { type: "string", description: "Reference number" },
    amount: { type: "number", description: "Transaction amount", minimum: 1 },
    trxCode: { type: "string", description: "Transaction code", enum: TRX_CODES },
    cpi: { type: "string", description: "Till number or shortcode" },
    size: { type: "string", description: "QR code size (default: 300)" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: DynamicQRRequest = {
      MerchantName: assertNonEmptyString(input.merchantName, "merchantName"),
      RefNo: assertNonEmptyString(input.refNo, "refNo"),
      Amount: assertNumber(input.amount, "amount", { min: 1 }),
      TrxCode: assertEnum(input.trxCode, "trxCode", TRX_CODES),
      CPI: assertNonEmptyString(input.cpi, "cpi"),
      Size: assertOptionalString(input.size, "size") ?? "300",
    };
    return client.dynamicQR.generate(request);
  },
};
