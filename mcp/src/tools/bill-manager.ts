import type {
  BillManagerBulkInvoiceRequest,
  BillManagerCancelBulkRequest,
  BillManagerCancelSingleRequest,
  BillManagerChangeOptInRequest,
  BillManagerInvoiceItem,
  BillManagerOptInRequest,
  BillManagerReconciliationRequest,
  BillManagerSingleInvoiceRequest,
  Mpesa,
} from "daraja-sdk-ts";
import type { Tool } from "./index.js";
import type { JsonSchemaProperty, JsonSchemaVariant } from "./validate.js";
import {
  assertEnum,
  assertNonEmptyString,
  assertNumericString,
  assertOnlyFields,
  assertOptionalString,
  assertRecord,
  assertRecordArray,
  assertStringArray,
} from "./validate.js";

const OPERATIONS = [
  "opt_in",
  "single_invoice",
  "bulk_invoice",
  "reconciliation",
  "cancel_single",
  "cancel_bulk",
  "change_opt_in",
] as const;
type Operation = (typeof OPERATIONS)[number];

const SINGLE_INVOICE_FIELDS = [
  "externalReference",
  "billedFullName",
  "billedPhoneNumber",
  "billedPeriod",
  "invoiceName",
  "dueDate",
  "accountReference",
  "amount",
  "invoiceItems",
] as const;

const OPT_IN_FIELDS = [
  "shortcode",
  "email",
  "officialContact",
  "sendReminders",
  "logo",
  "callbackurl",
] as const;

const RECONCILIATION_FIELDS = [
  "paymentDate",
  "paidAmount",
  "accountReference",
  "transactionId",
  "phoneNumber",
  "fullName",
  "invoiceName",
  "externalReference",
] as const;

const OPERATION_FIELDS: Record<Operation, readonly string[]> = {
  opt_in: OPT_IN_FIELDS,
  change_opt_in: OPT_IN_FIELDS,
  single_invoice: SINGLE_INVOICE_FIELDS,
  bulk_invoice: ["invoices"],
  reconciliation: RECONCILIATION_FIELDS,
  cancel_single: ["externalReference"],
  cancel_bulk: ["externalReferences"],
};

const INVOICE_ITEM_PROPERTIES: Record<string, JsonSchemaProperty> = {
  itemName: { type: "string", description: "Line item name" },
  amount: { type: "string", description: "Line item amount", pattern: "^\\d+$" },
};

const INVOICE_PROPERTIES: Record<string, JsonSchemaProperty> = {
  externalReference: { type: "string", description: "External reference" },
  billedFullName: { type: "string", description: "Billed customer full name" },
  billedPhoneNumber: { type: "string", description: "Billed customer phone number" },
  billedPeriod: { type: "string", description: "Billed period" },
  invoiceName: { type: "string", description: "Invoice name" },
  dueDate: { type: "string", description: "Invoice due date" },
  accountReference: { type: "string", description: "Account reference" },
  amount: { type: "string", description: "Amount", pattern: "^\\d+$" },
  invoiceItems: {
    type: "array",
    description: "Optional invoice line items",
    items: {
      type: "object",
      description: "Invoice line item",
      properties: INVOICE_ITEM_PROPERTIES,
      required: ["itemName", "amount"],
    },
  },
};

const FIELD_SCHEMAS: Record<string, JsonSchemaProperty> = {
  ...INVOICE_PROPERTIES,
  ...Object.fromEntries(OPT_IN_FIELDS.map((field) => [field, {
    type: "string",
    description: field === "callbackurl" ? "Callback URL" : `Opt-in ${field}`,
  }])),
  invoices: {
    type: "array",
    description: "Array of invoices for bulk_invoice",
    items: {
      type: "object",
      description: "Single invoice payload",
      properties: INVOICE_PROPERTIES,
      required: [
        "externalReference",
        "billedFullName",
        "billedPhoneNumber",
        "billedPeriod",
        "invoiceName",
        "dueDate",
        "accountReference",
        "amount",
      ],
    },
  },
  paymentDate: { type: "string", description: "Payment date" },
  paidAmount: { type: "string", description: "Paid amount", pattern: "^\\d+$" },
  transactionId: { type: "string", description: "Transaction ID" },
  phoneNumber: { type: "string", description: "Customer phone number" },
  fullName: { type: "string", description: "Customer full name" },
  externalReferences: {
    type: "array",
    description: "External references for cancel_bulk",
    items: { type: "string", description: "External reference" },
  },
};

const OPERATION_REQUIRED: Record<Operation, readonly string[]> = {
  opt_in: ["shortcode", "email", "officialContact", "sendReminders", "callbackurl"],
  change_opt_in: ["shortcode", "email", "officialContact", "sendReminders", "callbackurl"],
  single_invoice: [
    "externalReference",
    "billedFullName",
    "billedPhoneNumber",
    "billedPeriod",
    "invoiceName",
    "dueDate",
    "accountReference",
    "amount",
  ],
  bulk_invoice: ["invoices"],
  reconciliation: [
    "paymentDate",
    "paidAmount",
    "accountReference",
    "transactionId",
    "phoneNumber",
    "fullName",
    "invoiceName",
  ],
  cancel_single: ["externalReference"],
  cancel_bulk: ["externalReferences"],
};

function variant(operation: Operation): JsonSchemaVariant {
  const properties: Record<string, JsonSchemaProperty> = {
    operation: { type: "string", description: "Bill Manager operation", enum: [operation] },
  };
  for (const field of OPERATION_FIELDS[operation]) {
    properties[field] = FIELD_SCHEMAS[field];
  }
  return { properties, required: ["operation", ...OPERATION_REQUIRED[operation]] };
}

function buildOptIn(input: Record<string, unknown>): BillManagerOptInRequest {
  return {
    shortcode: assertNonEmptyString(input.shortcode, "shortcode"),
    email: assertNonEmptyString(input.email, "email"),
    officialContact: assertNonEmptyString(input.officialContact, "officialContact"),
    sendReminders: assertNonEmptyString(input.sendReminders, "sendReminders"),
    callbackurl: assertNonEmptyString(input.callbackurl, "callbackurl"),
  };
}

function buildOptInWithOptionalLogo(input: Record<string, unknown>): BillManagerOptInRequest {
  const request = buildOptIn(input);
  const logo = assertOptionalString(input.logo, "logo");
  if (logo !== undefined) request.logo = logo;
  return request;
}

function buildInvoiceItems(value: unknown, name: string): BillManagerInvoiceItem[] | undefined {
  if (value === undefined) return undefined;
  return assertRecordArray(value, name).map((item) => {
    assertOnlyFields(item, ["itemName", "amount"]);
    return {
      itemName: assertNonEmptyString(item.itemName, `${name}.itemName`),
      amount: assertNumericString(item.amount, `${name}.amount`, { min: 1 }),
    };
  });
}

function buildSingleInvoice(
  value: unknown,
  name: string,
  allowItems: boolean,
): BillManagerSingleInvoiceRequest {
  const record = assertRecord(value, name);
  assertOnlyFields(record, allowItems ? SINGLE_INVOICE_FIELDS : SINGLE_INVOICE_FIELDS.filter((field) => field !== "invoiceItems"));
  const request: BillManagerSingleInvoiceRequest = {
    externalReference: assertNonEmptyString(record.externalReference, `${name}.externalReference`),
    billedFullName: assertNonEmptyString(record.billedFullName, `${name}.billedFullName`),
    billedPhoneNumber: assertNonEmptyString(record.billedPhoneNumber, `${name}.billedPhoneNumber`),
    billedPeriod: assertNonEmptyString(record.billedPeriod, `${name}.billedPeriod`),
    invoiceName: assertNonEmptyString(record.invoiceName, `${name}.invoiceName`),
    dueDate: assertNonEmptyString(record.dueDate, `${name}.dueDate`),
    accountReference: assertNonEmptyString(record.accountReference, `${name}.accountReference`),
    amount: assertNumericString(record.amount, `${name}.amount`, { min: 1 }),
  };
  const invoiceItems = buildInvoiceItems(record.invoiceItems, `${name}.invoiceItems`);
  if (allowItems && invoiceItems !== undefined) request.invoiceItems = invoiceItems;
  return request;
}

function buildReconciliation(
  input: Record<string, unknown>,
): BillManagerReconciliationRequest {
  const request: BillManagerReconciliationRequest = {
    paymentDate: assertNonEmptyString(input.paymentDate, "paymentDate"),
    paidAmount: assertNumericString(input.paidAmount, "paidAmount", { min: 1 }),
    accountReference: assertNonEmptyString(input.accountReference, "accountReference"),
    transactionId: assertNonEmptyString(input.transactionId, "transactionId"),
    phoneNumber: assertNonEmptyString(input.phoneNumber, "phoneNumber"),
    fullName: assertNonEmptyString(input.fullName, "fullName"),
    invoiceName: assertNonEmptyString(input.invoiceName, "invoiceName"),
  };
  const externalReference = assertOptionalString(input.externalReference, "externalReference");
  if (externalReference !== undefined) request.externalReference = externalReference;
  return request;
}

export const billManagerTool: Tool = {
  name: "bill_manager",
  description:
    "Manage bills via M-Pesa Bill Manager. Select an operation and supply that operation's typed fields at the top level.",
  required: ["operation"],
  inputSchema: {
    operation: { type: "string", description: "Bill Manager operation", enum: OPERATIONS },
    ...FIELD_SCHEMAS,
  },
  inputSchemaVariants: OPERATIONS.map(variant),
  handler: async (input, client: Mpesa) => {
    const operation = assertEnum(input.operation, "operation", OPERATIONS);
    assertOnlyFields(input, ["operation", ...OPERATION_FIELDS[operation]]);

    switch (operation) {
      case "opt_in": {
        const request: BillManagerOptInRequest = buildOptInWithOptionalLogo(input);
        return client.billManager.optIn(request);
      }
      case "change_opt_in": {
        const request: BillManagerChangeOptInRequest = buildOptInWithOptionalLogo(input);
        return client.billManager.changeOptIn(request);
      }
      case "single_invoice": {
        const { operation: _operation, ...invoiceInput } = input;
        const request: BillManagerSingleInvoiceRequest = buildSingleInvoice(invoiceInput, "invoice", true);
        return client.billManager.sendSingleInvoice(request);
      }
      case "bulk_invoice": {
        const records = assertRecordArray(input.invoices, "invoices");
        const request: BillManagerBulkInvoiceRequest = records.map((record, index) =>
          buildSingleInvoice(record, `invoices[${index}]`, false),
        );
        return client.billManager.sendBulkInvoice(request);
      }
      case "reconciliation": {
        const request: BillManagerReconciliationRequest = buildReconciliation(input);
        return client.billManager.reconciliation(request);
      }
      case "cancel_single": {
        const request: BillManagerCancelSingleRequest = {
          externalReference: assertNonEmptyString(input.externalReference, "externalReference"),
        };
        return client.billManager.cancelSingleInvoice(request);
      }
      case "cancel_bulk": {
        const request: BillManagerCancelBulkRequest = assertStringArray(
          input.externalReferences,
          "externalReferences",
        ).map((externalReference) => ({ externalReference }));
        return client.billManager.cancelBulkInvoices(request);
      }
    }
  },
};
