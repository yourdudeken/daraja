import type { Mpesa, QueryOrgInfoRequest } from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import { assertInteger, assertOnlyFields } from "./validate.js";

const INPUT_FIELDS = ["identifier", "identifierType"] as const;

export const queryOrgInfoTool: Tool = {
  name: "query_org_info",
  description: "Query organization information by short code. Returns org name, shortcode, and charge profile. Synchronous.",
  required: ["identifier", "identifierType"],
  inputSchema: {
    identifier: { type: "integer", description: "The M-Pesa identifier (short code, till number, etc.)", minimum: 1 },
    identifierType: { type: "integer", description: "Type of identifier: 4 for pay bill, 2 for buy goods till", minimum: 0 },
  },
  handler: async (input, client: Mpesa) => {
    assertOnlyFields(input, INPUT_FIELDS);
    const request: QueryOrgInfoRequest = {
      IdentifierType: assertInteger(input.identifierType, "identifierType", { min: 0 }),
      Identifier: assertInteger(input.identifier, "identifier", { min: 1 }),
    };
    return client.queryOrgInfo.query(request);
  },
};
