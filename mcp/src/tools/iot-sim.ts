import type {
  IoTActivationTrendsRequest,
  IoTAllMessagesRequest,
  IoTAllSIMsRequest,
  IoTDeleteMessageRequest,
  IoTDeleteThreadRequest,
  IoTFilterMessagesRequest,
  IoTQueryCustomerInfoRequest,
  IoTQueryLifeCycleRequest,
  IoTRenameAssetRequest,
  IoTSearchMessagesRequest,
  IoTSendSingleMessageRequest,
  IoTSIMActivationRequest,
  IoTSuspendUnsuspendRequest,
  Mpesa,
} from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import type { JsonSchemaProperty, JsonSchemaVariant } from "./validate.js";
import {
  assertEnum,
  assertInteger,
  assertMsisdn,
  assertNonEmptyString,
  assertOnlyFields,
  assertStringArray,
} from "./validate.js";

const OPERATIONS = [
  "all_sims",
  "lifecycle",
  "customer_info",
  "activate",
  "trends",
  "rename",
  "suspend",
  "search",
  "filter",
  "delete_thread",
  "all_messages",
  "send",
  "delete_message",
] as const;

type Operation = (typeof OPERATIONS)[number];

const OPERATION_FIELDS: Record<Operation, readonly string[]> = {
  all_sims: ["vpnGroup", "startAtInde", "pageSize", "username"],
  lifecycle: ["msisdn", "vpnGroup", "username"],
  customer_info: ["msisdn", "vpnGroup", "username"],
  activate: ["msisdn", "vpnGroup", "username"],
  trends: ["vpnGroup", "startDate", "stopDate", "username"],
  rename: ["msisdn", "vpnGroup", "username", "assetName"],
  suspend: ["msisdn", "username", "vpnGroup", "product", "operation"],
  search: ["searchValue"],
  filter: ["startDate", "endDate", "status"],
  delete_thread: ["msisdn"],
  all_messages: ["vpnGroup", "pageNo", "pageSize", "username"],
  send: ["msisdn", "message", "vpnGroup"],
  delete_message: ["id"],
};

const VARIANT_OVERRIDES: Partial<Record<Operation, Record<string, JsonSchemaProperty>>> = {
  all_sims: {
    vpnGroup: {
      type: "array",
      description: "VPN group names",
      items: { type: "string", description: "VPN group" },
    },
  },
  all_messages: {
    pageSize: { type: "integer", description: "Page size", minimum: 1 },
  },
};

const FIELD_SCHEMAS: Record<string, JsonSchemaProperty> = {
  vpnGroup: {
    description: "VPN group (string; array only for all_sims)",
    oneOf: [
      { type: "string", description: "VPN group" },
      { type: "array", description: "VPN group names", items: { type: "string", description: "VPN group" } },
    ],
  },
  startAtInde: { type: "string", description: "Start index (SDK field spelling)" },
  pageSize: {
    description: "Page size (string for all_sims, integer for all_messages)",
    oneOf: [
      { type: "string", description: "Page size" },
      { type: "integer", description: "Page size", minimum: 1 },
    ],
  },
  username: { type: "string", description: "SIM Portal username" },
  msisdn: { type: "string", description: "Kenyan MSISDN in the form 254XXXXXXXXX", pattern: "^254\\d{9}$" },
  startDate: { type: "string", description: "Start date" },
  stopDate: { type: "string", description: "Stop date" },
  assetName: { type: "string", description: "New asset name" },
  product: { type: "string", description: "Product name" },
  operation: { type: "string", description: "Provider suspend/unsuspend operation value" },
  searchValue: { type: "string", description: "Message search value" },
  endDate: { type: "string", description: "End date" },
  status: { type: "string", description: "Message status filter" },
  pageNo: { type: "integer", description: "Page number", minimum: 0 },
  message: { type: "string", description: "SMS message body" },
  id: { type: "integer", description: "Message ID", minimum: 1 },
};

function variant(operation: Operation): JsonSchemaVariant {
  const properties: Record<string, JsonSchemaProperty> = {
    action: { type: "string", description: "IoT operation", enum: [operation] },
  };
  for (const field of OPERATION_FIELDS[operation]) {
    properties[field] = VARIANT_OVERRIDES[operation]?.[field] ?? FIELD_SCHEMAS[field];
  }
  return { properties, required: ["action", ...OPERATION_FIELDS[operation]] };
}

export const iotSimTool: Tool = {
  name: "iot_sim",
  description:
    "Manage IoT SIM cards via the Safaricom SIM Portal sandbox. Select an action and supply that operation's canonical SDK fields at the top level. Partial-documentation fields are not inferred.",
  required: ["action"],
  inputSchema: {
    action: { type: "string", description: "IoT operation", enum: OPERATIONS },
    ...FIELD_SCHEMAS,
  },
  inputSchemaVariants: OPERATIONS.map(variant),
  handler: async (input, client: Mpesa) => {
    const action = assertEnum(input.action, "action", OPERATIONS);
    assertOnlyFields(input, ["action", ...OPERATION_FIELDS[action]]);

    switch (action) {
      case "all_sims": {
        const request: IoTAllSIMsRequest = {
          vpnGroup: assertStringArray(input.vpnGroup, "vpnGroup"),
          startAtInde: assertNonEmptyString(input.startAtInde, "startAtInde"),
          pageSize: assertNonEmptyString(input.pageSize, "pageSize"),
          username: assertNonEmptyString(input.username, "username"),
        };
        return client.iot.getAllSIMs(request);
      }
      case "lifecycle": {
        const request: IoTQueryLifeCycleRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          username: assertNonEmptyString(input.username, "username"),
        };
        return client.iot.queryLifeCycleStatus(request);
      }
      case "customer_info": {
        const request: IoTQueryCustomerInfoRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          username: assertNonEmptyString(input.username, "username"),
        };
        return client.iot.queryCustomerInfo(request);
      }
      case "activate": {
        const request: IoTSIMActivationRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          username: assertNonEmptyString(input.username, "username"),
        };
        return client.iot.activateSIM(request);
      }
      case "trends": {
        const request: IoTActivationTrendsRequest = {
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          startDate: assertNonEmptyString(input.startDate, "startDate"),
          stopDate: assertNonEmptyString(input.stopDate, "stopDate"),
          username: assertNonEmptyString(input.username, "username"),
        };
        return client.iot.getActivationTrends(request);
      }
      case "rename": {
        const request: IoTRenameAssetRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          username: assertNonEmptyString(input.username, "username"),
          assetName: assertNonEmptyString(input.assetName, "assetName"),
        };
        return client.iot.renameAsset(request);
      }
      case "suspend": {
        const request: IoTSuspendUnsuspendRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          username: assertNonEmptyString(input.username, "username"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          product: assertNonEmptyString(input.product, "product"),
          operation: assertNonEmptyString(input.operation, "operation"),
        };
        return client.iot.suspendUnsuspend(request);
      }
      case "search": {
        const request: IoTSearchMessagesRequest = {
          searchValue: assertNonEmptyString(input.searchValue, "searchValue"),
        };
        return client.iot.searchMessages(request);
      }
      case "filter": {
        const request: IoTFilterMessagesRequest = {
          startDate: assertNonEmptyString(input.startDate, "startDate"),
          endDate: assertNonEmptyString(input.endDate, "endDate"),
          status: assertNonEmptyString(input.status, "status"),
        };
        return client.iot.filterMessages(request);
      }
      case "delete_thread": {
        const request: IoTDeleteThreadRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
        };
        return client.iot.deleteMessageThread(request);
      }
      case "all_messages": {
        const request: IoTAllMessagesRequest = {
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
          pageNo: assertInteger(input.pageNo, "pageNo", { min: 0 }),
          pageSize: assertInteger(input.pageSize, "pageSize", { min: 1 }),
        };
        return client.iot.getAllMessages(request);
      }
      case "send": {
        const request: IoTSendSingleMessageRequest = {
          msisdn: assertMsisdn(input.msisdn, "msisdn"),
          message: assertNonEmptyString(input.message, "message"),
          vpnGroup: assertNonEmptyString(input.vpnGroup, "vpnGroup"),
        };
        return client.iot.sendSingleMessage(request);
      }
      case "delete_message": {
        const request: IoTDeleteMessageRequest = {
          id: assertInteger(input.id, "id", { min: 1 }),
        };
        return client.iot.deleteMessage(request);
      }
    }
  },
};
