import type { MobileNumberValidationRequest, Mpesa } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertMsisdn,
  assertNonEmptyString,
  assertOnlyFields,
  assertOptionalString,
} from "./validate.js";

const INPUT_FIELDS = ["requestRefID", "shortCode", "phoneNumber", "idType", "idNumber"] as const;

export const validatePhoneTool: Tool = {
  name: "validate_phone",
  description: "Validate a Kenyan mobile phone number against government ID (KYC). Returns status true/false. Synchronous.",
  required: ["shortCode", "phoneNumber", "idType", "idNumber"],
  inputSchema: {
    requestRefID: { type: "string", description: "Unique reference ID for this request" },
    shortCode: { type: "string", description: "Business short code", pattern: "^\\d+$" },
    phoneNumber: { type: "string", description: "Customer phone number to validate (format: 254XXXXXXXXX)", pattern: "^254\\d{9}$" },
    idType: { type: "string", description: "ID type: 01 National ID, 02 Military ID, 05 Passport" },
    idNumber: { type: "string", description: "The government ID number to validate against" },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: MobileNumberValidationRequest = {
      shortCode: assertNonEmptyString(input.shortCode, "shortCode"),
      msisdn: assertMsisdn(input.phoneNumber, "phoneNumber"),
      idType: assertNonEmptyString(input.idType, "idType"),
      idNumber: assertNonEmptyString(input.idNumber, "idNumber"),
    };
    const requestRefID = assertOptionalString(input.requestRefID, "requestRefID");
    if (requestRefID !== undefined) request.requestRefID = requestRefID;
    return client.mobileNumberValidation.validate(request);
  },
};
