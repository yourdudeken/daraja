import type { C2BRegisterURLRequest, Mpesa, ResponseType } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import {
  assertEnum,
  assertHttpUrl,
  assertNonEmptyString,
  assertOnlyFields,
} from "./validate.js";

const RESPONSE_TYPES: readonly ResponseType[] = ["Completed", "Cancelled"] as const;
const INPUT_FIELDS = ["shortCode", "validationURL", "confirmationURL", "responseType"] as const;

export const c2bRegisterTool: Tool = {
  name: "c2b_register_url",
  description: "Register callback URLs for C2B (Customer to Business) transactions. Sets up validation and confirmation URLs for incoming customer payments.",
  required: ["shortCode", "validationURL", "confirmationURL"],
  inputSchema: {
    shortCode: { type: "string", description: "Organization's shortcode or till number", pattern: "^\\d+$" },
    validationURL: { type: "string", description: "URL to receive validation requests (must be HTTPS)" },
    confirmationURL: { type: "string", description: "URL to receive confirmation requests (must be HTTPS)" },
    responseType: { type: "string", description: "Response type", enum: RESPONSE_TYPES },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: C2BRegisterURLRequest = {
      ShortCode: assertNonEmptyString(input.shortCode, "shortCode"),
      ValidationURL: assertHttpUrl(input.validationURL, "validationURL"),
      ConfirmationURL: assertHttpUrl(input.confirmationURL, "confirmationURL"),
      ResponseType: input.responseType === undefined
        ? "Completed"
        : assertEnum(input.responseType, "responseType", RESPONSE_TYPES),
    };
    return client.c2b.registerURL(request);
  },
};
