import type { Tool } from "./index.js";

/**
 * Tax Remittance stays fail-closed under D-05: the official sandbox
 * documentation records constraints but conflicts on aliases and requiredness.
 * This adapter intentionally declares no request fields, validates no aliases,
 * and sends no SDK request. Production exposure is handled by tool policy.
 */
export const taxRemittanceTool: Tool = {
  name: "tax_remittance",
  description:
    "Tax remittance is unavailable in this build: canonical field aliases and requiredness are unresolved. No SDK call is sent.",
  required: [],
  inputSchema: {},
  handler: async () => {
    throw new Error(
      "tax_remittance is unavailable: canonical field aliases and requiredness are unresolved; no call was sent",
    );
  },
};
