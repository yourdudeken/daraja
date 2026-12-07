/**
 * SDK version — injected at build time from `package.json` (see `tsup.config.ts`
 * and `vitest.config.ts`). `package.json` is the single source of truth.
 */
export const VERSION: string = __SDK_VERSION__;

export const SANDBOX_BASE_URL = "https://sandbox.safaricom.co.ke" as const;
export const PRODUCTION_BASE_URL = "https://api.safaricom.co.ke" as const;

export const SANDBOX_ENDPOINTS = {
  AUTH: "/oauth/v1/generate",
  STK_PUSH: "/mpesa/stkpush/v1/processrequest",
  STK_QUERY: "/mpesa/stkpushquery/v1/query",
  C2B_REGISTER_URL: "/mpesa/c2b/v2/registerurl",
  C2B_SIMULATE: "/mpesa/c2b/v2/simulate",
  B2C: "/mpesa/b2c/v3/paymentrequest",
  B2B: "/mpesa/b2b/v1/paymentrequest",
  REVERSAL: "/mpesa/reversal/v1/request",
  TRANSACTION_STATUS: "/mpesa/transactionstatus/v1/query",
  ACCOUNT_BALANCE: "/mpesa/accountbalance/v1/query",
  DYNAMIC_QR: "/mpesa/qrcode/v1/generate",
  QUERY_ORG_INFO: "/sfcverify/v1/query/info",
  IMSI: "/imsi/v1/checkATI",
  IMSI_V2: "/imsi-lookup/v1/checkATI",
  IOT_ALL_SIMS: "/simportal/v1/allsims",
  IOT_QUERY_LIFECYCLE: "/simportal/v1/queryLifeCycleStatus",
  IOT_QUERY_CUSTOMER_INFO: "/simportal/v1/querycustomerinfo",
  IOT_SIM_ACTIVATION: "/simportal/v1/simactivation",
  IOT_ACTIVATION_TRENDS: "/simportal/v1/getactivationtrends",
  IOT_RENAME_ASSET: "/simportal/v1/renameasset",
  IOT_SUSPEND_UNSUSPEND: "/simportal/v1/suspend_unsuspend_sub",
  IOT_SEARCH_MESSAGES: "/simportal/v1/searchmessages",
  IOT_FILTER_MESSAGES: "/simportal/v1/filtermessages",
  IOT_DELETE_THREAD: "/simportal/v1/deleteMessageThread",
  IOT_ALL_MESSAGES: "/simportal/v1/getallmessages",
  IOT_SEND_SINGLE_MESSAGE: "/simportal/v1/sendsinglemessage",
  IOT_DELETE_MESSAGE: "/simportal/v1/deletemessage",
  B2POCHI: "/mpesa/b2pochi/v1/paymentrequest",
  LIPA_NA_BONGA_CALCULATE: "/lipa/na/bonga/v2/api/v2/calculator/amount",
  LIPA_NA_BONGA_REDEEM: "/lipa/na/bonga/v2/api/v1/merchant-redemptions/initiate",
  PULL_TRANSACTIONS_REGISTER: "/pulltransactions/v1/register",
  PULL_TRANSACTIONS_QUERY: "/pulltransactions/v1/query",
  SWAP: "/imsi/v2/checkATI",
  B2C_ACCOUNT_TOP_UP: "/mpesa/b2b/v1/paymentrequest",
  BILL_MANAGER_OPTIN: "/v1/billmanager-invoice/optin",
  BILL_MANAGER_SINGLE_INVOICE: "/v1/billmanager-invoice/single-invoicing",
  BILL_MANAGER_BULK_INVOICE: "/v1/billmanager-invoice/bulk-invoicing",
  BILL_MANAGER_RECONCILIATION: "/v1/billmanager-invoice/reconciliation",
  BILL_MANAGER_CANCEL_SINGLE: "/v1/billmanager-invoice/cancel-single-invoice",
  BILL_MANAGER_CANCEL_BULK: "/v1/billmanager-invoice/cancel-bulk-invoices",
  BILL_MANAGER_CHANGE_OPTIN: "/v1/billmanager-invoice/change-optin-details",
  B2B_EXPRESS: "/v1/ussdpush/get-msisdn",
  RATIBA: "/standingorder/v1/createStandingOrderExternal",
  TAX_REMITTANCE: "/mpesa/b2b/v1/remittax",
  MOBILE_CENTER_FETCH: "/v1/dynamic-offers/fetch",
  MOBILE_CENTER_PURCHASE: "/v1/dynamic-offers/facebook-bundle/purchase",
  MOBILE_CENTER_STATUS: "/v2/bundles/get/status",
  AGE_ON_NETWORK: "/registration/lookup/v1/checkATI",
  MOBILE_NUMBER_VALIDATION: "/v1/KYC-validation/validateID",
  B2C_HAKIKISHA: "/mpesa/b2c/hakikisha/v1/hakikisha",
} as const;

/**
 * Endpoint keys for operations that only read server state — queries, status
 * checks, balances, validations, calculations. A POST to one of these changes
 * nothing at Daraja, so its response must never be served from the idempotency
 * cache: a repeated query has to be able to observe new server state (a balance
 * moved, a status advanced). Mutation operations keep the cache.
 */
export const READ_STYLE_ENDPOINTS = [
  "ACCOUNT_BALANCE",
  "AGE_ON_NETWORK",
  "B2C_HAKIKISHA",
  "BILL_MANAGER_RECONCILIATION",
  "DYNAMIC_QR",
  "IMSI",
  "IMSI_V2",
  "IOT_ACTIVATION_TRENDS",
  "IOT_ALL_MESSAGES",
  "IOT_ALL_SIMS",
  "IOT_FILTER_MESSAGES",
  "IOT_QUERY_CUSTOMER_INFO",
  "IOT_QUERY_LIFECYCLE",
  "IOT_SEARCH_MESSAGES",
  "LIPA_NA_BONGA_CALCULATE",
  "MOBILE_CENTER_FETCH",
  "MOBILE_CENTER_STATUS",
  "MOBILE_NUMBER_VALIDATION",
  "PULL_TRANSACTIONS_QUERY",
  "QUERY_ORG_INFO",
  "STK_QUERY",
  "SWAP",
  "TRANSACTION_STATUS",
] as const satisfies readonly (keyof typeof SANDBOX_ENDPOINTS)[];

export type MpesaEnvironment = "sandbox" | "production";

export function getBaseUrl(environment: MpesaEnvironment): string {
  return environment === "sandbox" ? SANDBOX_BASE_URL : PRODUCTION_BASE_URL;
}

export function getEndpoints(
  environment: MpesaEnvironment,
): typeof SANDBOX_ENDPOINTS {
  const baseUrl = getBaseUrl(environment);
  const endpoints: Record<string, string> = {};
  for (const [key, path] of Object.entries(SANDBOX_ENDPOINTS)) {
    endpoints[key] = `${baseUrl}${path}`;
  }
  return endpoints as typeof SANDBOX_ENDPOINTS;
}
