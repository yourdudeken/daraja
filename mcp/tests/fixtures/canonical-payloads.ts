/**
 * Initial canonical contract fixtures for MCP tool/schema tests (skeleton only;
 * no tests consume these yet). Types are local so no cross-package SDK import or
 * cast is introduced.
 *
 * Every entry cites official docs under docs/daraja/v3/docs/ or recorded
 * decisions in specs/08-constraints-and-assumptions.md / specs/09-acceptance-criteria.md.
 * All values are synthetic. No live call, credential, production shortcode, or
 * customer MSISDN is encoded. This mirrors sdks/python/tests/fixtures/canonical_payloads.json
 * and sdks/typescript/tests/fixtures/canonical-payloads.ts.
 */

type Citation = string;

interface SourcedFixture {
  readonly sources: readonly Citation[];
  readonly derivation: string;
}

interface RequestFixture<TBody> extends SourcedFixture {
  readonly method: "POST";
  readonly path: string;
  readonly sandboxHost: string;
  readonly body: TBody;
  readonly assertions?: readonly string[];
  readonly notes?: readonly string[];
}

interface B2CBody {
  readonly OriginatorConversationID: string;
  readonly InitiatorName: string;
  readonly SecurityCredential: string;
  readonly CommandID: string;
  readonly Amount: string;
  readonly PartyA: string;
  readonly PartyB: string;
  readonly Remarks: string;
  readonly QueueTimeOutURL: string;
  readonly ResultURL: string;
  readonly Occassion: string;
}

interface STKPushBody {
  readonly BusinessShortCode: number;
  readonly Password: string;
  readonly Timestamp: string;
  readonly TransactionType: string;
  readonly Amount: string;
  readonly PartyA: string;
  readonly PartyB: string;
  readonly PhoneNumber: string;
  readonly CallBackURL: string;
  readonly AccountReference: string;
  readonly TransactionDesc: string;
}

interface STKQueryBody {
  readonly BusinessShortCode: number;
  readonly Password: string;
  readonly Timestamp: string;
  readonly CheckoutRequestID: string;
}

interface TransactionStatusBody {
  readonly Initiator: string;
  readonly SecurityCredential: string;
  readonly CommandID: string;
  readonly TransactionID?: string;
  readonly OriginalConversationID?: string;
  readonly PartyA: string;
  readonly IdentifierType: string;
  readonly ResultURL: string;
  readonly QueueTimeOutURL: string;
  readonly Remarks: string;
  readonly Occasion: string;
}

interface BillManagerHeaderFixture extends SourcedFixture {
  readonly requiredHeader: { readonly name: string; readonly value: string };
  readonly onboardingResponseField: string;
  readonly accessToken: string;
  readonly appliesTo: string;
  /** Intentionally null: the official Bill Manager doc states no HTTP method. */
  readonly method: null;
  readonly notes: readonly string[];
}

interface AccountBalanceFixture extends SourcedFixture {
  readonly resultParameterKey: string;
  readonly resultParameterValue: string;
  readonly parsed: {
    readonly availableBalance: string;
    readonly unclearedFunds: string;
    readonly reservedFunds: string;
    readonly unmappedValue: string;
  };
  readonly labelPolicy: {
    readonly labeledFromOfficialSample: readonly string[];
    readonly sixthPartOfficialLabel: null;
    readonly sixthPartExposedAs: string;
    readonly completeCanonicalOrderClaimed: false;
  };
  readonly assertions: readonly string[];
  readonly notes: readonly string[];
}

interface PathsFixture extends SourcedFixture {
  readonly method: "POST";
  readonly calculatePoints: { readonly sandbox: string; readonly production: string };
  readonly redeemPoints: { readonly sandbox: string; readonly production: string };
  readonly notes: readonly string[];
}

interface C2BCallbackBody {
  readonly TransactionType: string;
  readonly TransID: string;
  readonly TransTime: string;
  readonly TransAmount: string;
  readonly BusinessShortCode: string;
  readonly BillRefNumber: string;
  readonly InvoiceNumber: string;
  readonly OrgAccountBalance: string;
  readonly ThirdPartyTransID: string;
  readonly MSISDN: string;
  readonly FirstName: string;
  readonly MiddleName: string;
  readonly LastName: string;
}

interface C2BCallbackFixture extends SourcedFixture {
  readonly classification: "c2b:validation" | "c2b:confirmation";
  readonly payload: C2BCallbackBody;
  readonly validationResponse?: {
    readonly accept: { readonly ResultCode: string; readonly ResultDesc: string };
    readonly reject: { readonly ResultCode: string; readonly ResultDesc: string };
  };
  readonly notes: readonly string[];
}

interface B2BExpressBody {
  readonly primaryShortCode: string;
  readonly receiverShortCode: string;
  readonly amount: string;
  readonly paymentRef: string;
  readonly callbackUrl: string;
  readonly partnerName: string;
  readonly RequestRefID: string;
}

interface HakikishaFixture extends SourcedFixture {
  readonly tokenRequest: {
    readonly authorizationHeader: string;
    readonly username: string;
    readonly password: string;
    readonly tokenEndpoint: string;
    readonly grantType: string;
  };
  readonly tokenResponse: { readonly access_token: string; readonly expires_in: number };
  readonly partnerCallbackAuthorization: string;
  readonly invalidCredentialsResponse: {
    readonly errorCode: string;
    readonly errorMessage: string;
  };
  readonly notes: readonly string[];
}

interface TaxFixture extends SourcedFixture {
  readonly sandbox: { readonly method: "POST"; readonly path: string; readonly host: string };
  readonly productionPath: null;
  readonly canonicalFieldSet: null;
  readonly documentedAliasConflicts: readonly {
    readonly requestSample: string;
    readonly parameterTable: string;
    readonly sources: readonly Citation[];
  }[];
  readonly recordedConstraintsNotEncodedAsPayload: readonly string[];
  readonly environmentGate: string;
}

interface IoTOperation {
  readonly name: string;
  readonly sandboxPath: string;
  readonly source: Citation;
}

interface IoTFixture extends SourcedFixture {
  readonly environment: "sandbox-only";
  readonly documentedApiMethod: "POST";
  readonly canonicalFieldContracts: false;
  readonly operations: readonly IoTOperation[];
  readonly productionGoLive: { readonly vpnGroup: string; readonly source: Citation };
  readonly notes: readonly string[];
}

interface IMSIV2Fixture extends SourcedFixture {
  readonly operationName: string;
  readonly request: { readonly method: "POST"; readonly path: string };
  readonly response: { readonly hashedImsi: string };
  readonly v1PathKeptSeparate: string;
  readonly assertions: readonly string[];
  readonly notes: readonly string[];
}

interface HealthPayload {
  readonly status: string;
  readonly tokenOk: boolean;
  readonly environment: string;
  readonly runtime: { readonly name: string; readonly version: string };
  readonly checkedAt: string;
  readonly error?: string;
}

interface HealthFixture extends SourcedFixture {
  readonly healthy: HealthPayload;
  readonly degraded: HealthPayload;
  readonly canonicalKeys: readonly string[];
  readonly legacyKeysRejected: readonly string[];
  readonly notes: readonly string[];
}

export const source: Readonly<Record<string, readonly Citation[]>> = {
  b2c_request: [
    "docs/daraja/v3/docs/BusinessToCustomer.md:24-26",
    "docs/daraja/v3/docs/BusinessToCustomer.md:103-116",
    "docs/daraja/v3/docs/BusinessToCustomer.md:123",
    "docs/daraja/v3/docs/BusinessToCustomer.md:131",
    "docs/daraja/v3/docs/BusinessToCustomer.md:205",
    "specs/09-acceptance-criteria.md:AC-03",
  ],
  stk_push_request: [
    "docs/daraja/v3/docs/MpesaExpressSimulate.md:24-26",
    "docs/daraja/v3/docs/MpesaExpressSimulate.md:94-107",
    "docs/daraja/v3/docs/MpesaExpressSimulate.md:112-126",
    "specs/09-acceptance-criteria.md:AC-07",
  ],
  stk_query_request: [
    "docs/daraja/v3/docs/MpesaExpressQuery.md:24-26",
    "docs/daraja/v3/docs/MpesaExpressQuery.md:36-46",
    "docs/daraja/v3/docs/MpesaExpressQuery.md:53-56",
  ],
  transaction_status: [
    "docs/daraja/v3/docs/TransactionStatus.md:24-26",
    "docs/daraja/v3/docs/TransactionStatus.md:82-95",
    "docs/daraja/v3/docs/TransactionStatus.md:100-112",
    "specs/08-constraints-and-assumptions.md:85",
    "specs/09-acceptance-criteria.md:AC-16",
  ],
  bill_manager_appkey_header: [
    "docs/daraja/v3/docs/BillManager.md:33",
    "docs/daraja/v3/docs/BillManager.md:40",
    "docs/daraja/v3/docs/BillManager.md:76-95",
    "docs/daraja/v3/docs/BillManager.md:217",
    "specs/08-constraints-and-assumptions.md:OQ-03",
    "specs/09-acceptance-criteria.md:AC-09",
  ],
  account_balance_six_part: [
    "docs/daraja/v3/docs/AccountBalance.md:215-216",
    "docs/daraja/v3/docs/AccountBalance.md:243",
    "docs/daraja/v3/docs/AccountBalance.md:246-248",
    "specs/08-constraints-and-assumptions.md:D-12",
    "specs/09-acceptance-criteria.md:AC-10",
  ],
  lipa_na_bonga_v2_paths: [
    "docs/daraja/v3/docs/LipaNaBonga.md:24-26",
    "docs/daraja/v3/docs/LipaNaBonga.md:112-113",
    "docs/daraja/v3/docs/LipaNaBonga.md:174-175",
    "specs/08-constraints-and-assumptions.md:28",
    "specs/09-acceptance-criteria.md:AC-11",
  ],
  c2b_callback_shapes: [
    "docs/daraja/v3/docs/CustomerToBusiness.md:189-192",
    "docs/daraja/v3/docs/CustomerToBusiness.md:196-211",
    "docs/daraja/v3/docs/CustomerToBusiness.md:218-229",
    "docs/daraja/v3/docs/CustomerToBusiness.md:233-249",
    "specs/08-constraints-and-assumptions.md:33",
    "specs/09-acceptance-criteria.md:AC-12",
  ],
  b2b_express_request: [
    "docs/daraja/v3/docs/B2BExpressCheckout.md:24-26",
    "docs/daraja/v3/docs/B2BExpressCheckout.md:51-69",
    "docs/daraja/v3/docs/B2BExpressCheckout.md:71-82",
    "specs/08-constraints-and-assumptions.md:56",
    "specs/09-acceptance-criteria.md:AC-33",
  ],
  c2b_hakikisha_basic_auth: [
    "docs/daraja/v3/docs/C2BHakikisha.md:58",
    "docs/daraja/v3/docs/C2BHakikisha.md:98-105",
    "docs/daraja/v3/docs/Authorization.md:65",
    "specs/09-acceptance-criteria.md:AC-26",
  ],
  tax_remittance_sandbox_only: [
    "docs/daraja/v3/docs/TaxRemittance.md:24-26",
    "docs/daraja/v3/docs/TaxRemittance.md:42",
    "docs/daraja/v3/docs/TaxRemittance.md:54",
    "docs/daraja/v3/docs/TaxRemittance.md:69",
    "docs/daraja/v3/docs/TaxRemittance.md:73-80",
    "specs/08-constraints-and-assumptions.md:D-05",
    "specs/09-acceptance-criteria.md:AC-34",
  ],
  iot_sandbox_operations: [
    "docs/daraja/v3/docs/IotSimManagement.md:24-26",
    "docs/daraja/v3/docs/IotSimManagement.md:1131-1133",
    "docs/daraja/v3/docs/IotSimManagement.md:1140",
    "specs/08-constraints-and-assumptions.md:D-06",
    "specs/09-acceptance-criteria.md:AC-22",
    "specs/09-acceptance-criteria.md:AC-35",
  ],
  imsi_v2_repository_derived: [
    "specs/08-constraints-and-assumptions.md:29",
    "specs/08-constraints-and-assumptions.md:96",
    "specs/09-acceptance-criteria.md:AC-47",
    "plans/05-testing-strategy.md:74",
  ],
  health_schema_repository_derived: [
    "specs/08-constraints-and-assumptions.md:30",
    "specs/08-constraints-and-assumptions.md:97",
    "specs/09-acceptance-criteria.md:AC-46",
    "specs/09-acceptance-criteria.md:AC-48",
  ],
  callback_trust: [
    "docs/daraja/v3/docs/GettingStarted.md:62-81",
    "docs/daraja/v3/docs/GettingStarted.md:112",
    "docs/daraja/v3/docs/Authorization.md:65",
    "docs/daraja/v3/docs/C2BHakikisha.md:98-105",
    "specs/08-constraints-and-assumptions.md:D-01",
    "specs/08-constraints-and-assumptions.md:D-02",
  ],
};

export const prohibited_inferences: readonly string[] = [
  "No universal callback signature header, algorithm, or secret: D-01 makes authenticity an explicitly configured internal SDK policy; the official docs state IP whitelisting and bearer tokens only.",
  "No canonical callback HMAC header name is claimed as Daraja-native.",
  "No undocumented idempotency request header is emitted or treated as a dedupe guarantee; only B2C OriginatorConversationID is the approved opt-in identifier under D-02.",
  "No HTTP method is asserted where the official Bill Manager document states none; method:null is intentional there.",
  "No field alias from conflicting official docs is silently selected; RequestRefID/RequestRefId, Command ID/CommandID, and AccountReference/Account Reference conflicts are recorded, not resolved by inference.",
  "No non-canonical IoT operation is encoded; IOT_MANAGE is Python/legacy parity only and is never an official v3 operation under D-06.",
  "IMSI V2 (/imsi-lookup/v1/checkATI, hashed-only) is repository-derived, not an official v3 endpoint; it is not mixed with IMSI V1 age/swap fields.",
  "No official label is assigned to the sixth AccountBalance record part; it is exposed only as unmappedValue under D-12.",
  "Tax Remittance records only the documented sandbox path and constraints; no canonical field set, alias, requiredness, header, or production endpoint is encoded under D-05.",
  "No Mobile Center responseStatus-to-success mapping, serviceAccountId choice, or authoritative money decision is encoded under D-07.",
  "No official validation-versus-confirmation discriminator is claimed for C2B callbacks; the classification rule is an internal SDK policy under AC-12.",
  "No live Daraja host, real credential, production shortcode, or customer MSISDN is used; all values are synthetic placeholders.",
];

export const b2cRequest: RequestFixture<B2CBody> = {
  sources: source.b2c_request,
  derivation: "official-sample-with-synthetic-values",
  method: "POST",
  path: "/mpesa/b2c/v3/paymentrequest",
  sandboxHost: "sandbox.example.invalid",
  body: {
    OriginatorConversationID: "SYNTH-B2C-0001",
    InitiatorName: "synthetic_initiator",
    SecurityCredential: "SYNTHETIC_SECURITY_CREDENTIAL",
    CommandID: "BusinessPayment",
    Amount: "10",
    PartyA: "600000",
    PartyB: "SYNTHETIC_MSISDN",
    Remarks: "synthetic b2c fixture",
    QueueTimeOutURL: "https://example.invalid/b2c/timeout",
    ResultURL: "https://example.invalid/b2c/result",
    Occassion: "SYNTHETIC",
  },
  assertions: [
    "OriginatorConversationID appears exactly once with the supplied value; serializer must not null-exclude it.",
    "Request field is QueueTimeOutURL; QueueTimeoutURL appears only as a callback ReferenceItem.Key and is not a request alias.",
  ],
  notes: [
    "PartyA 600000 is a synthetic shortcode; PartyB SYNTHETIC_MSISDN is a synthetic non-routable placeholder, not a customer MSISDN.",
    "SecurityCredential is a placeholder, not an encrypted initiator password.",
  ],
};

export const stkPushRequest: RequestFixture<STKPushBody> = {
  sources: source.stk_push_request,
  derivation: "official-sample-with-synthetic-values",
  method: "POST",
  path: "/mpesa/stkpush/v1/processrequest",
  sandboxHost: "sandbox.example.invalid",
  body: {
    BusinessShortCode: 600000,
    Password: "NjAwMDAwU1lOVEhFVElDX1BBU1NLRVkyMDI2MDEwMTA5MzAwMA==",
    Timestamp: "20260101093000",
    TransactionType: "CustomerPayBillOnline",
    Amount: "1",
    PartyA: "SYNTHETIC_MSISDN",
    PartyB: "600000",
    PhoneNumber: "SYNTHETIC_MSISDN",
    CallBackURL: "https://example.invalid/stk/callback",
    AccountReference: "SYNTHREF",
    TransactionDesc: "synthetic",
  },
  notes: [
    "Password is base64 of synthetic shortcode + synthetic passkey SYNTHETIC_PASSKEY + synthetic timestamp; not a real credential.",
    "CallBackURL spelling follows the official request sample; TransactionDesc is the only optional field per the official note.",
  ],
};

export const stkQueryRequest: RequestFixture<STKQueryBody> = {
  sources: source.stk_query_request,
  derivation: "official-sample-with-synthetic-values",
  method: "POST",
  path: "/mpesa/stkpushquery/v1/query",
  sandboxHost: "sandbox.example.invalid",
  body: {
    BusinessShortCode: 600000,
    Password: "NjAwMDAwU1lOVEhFVElDX1BBU1NLRVkyMDI2MDEwMTA5MzAwMA==",
    Timestamp: "20260101093000",
    CheckoutRequestID: "ws_CO_SYNTH0001",
  },
  notes: ["Shares the synthetic password derivation with stkPushRequest; no live checkout ID is encoded."],
};

export const transactionStatusByTransactionId: RequestFixture<TransactionStatusBody> = {
  sources: source.transaction_status,
  derivation: "official-fields-split-by-recorded-decision",
  method: "POST",
  path: "/mpesa/transactionstatus/v1/query",
  sandboxHost: "sandbox.example.invalid",
  body: {
    Initiator: "synthetic_initiator",
    SecurityCredential: "SYNTHETIC_SECURITY_CREDENTIAL",
    CommandID: "TransactionStatusQuery",
    TransactionID: "SYNTH000001",
    PartyA: "600000",
    IdentifierType: "4",
    ResultURL: "https://example.invalid/status/result",
    QueueTimeOutURL: "https://example.invalid/status/timeout",
    Remarks: "synthetic status query",
    Occasion: "SYNTHETIC",
  },
  assertions: [
    "Exactly one identifier field is present: TransactionID here; neither both identifiers nor empty strings.",
    "The official sample prints two identifiers together; this fixture deliberately splits them to satisfy AC-16.",
  ],
};

export const transactionStatusByOriginalConversationId: RequestFixture<TransactionStatusBody> = {
  sources: source.transaction_status,
  derivation: "official-fields-split-by-recorded-decision",
  method: "POST",
  path: "/mpesa/transactionstatus/v1/query",
  sandboxHost: "sandbox.example.invalid",
  body: {
    Initiator: "synthetic_initiator",
    SecurityCredential: "SYNTHETIC_SECURITY_CREDENTIAL",
    CommandID: "TransactionStatusQuery",
    OriginalConversationID: "SYNTH-STATUS-0001",
    PartyA: "600000",
    IdentifierType: "4",
    ResultURL: "https://example.invalid/status/result",
    QueueTimeOutURL: "https://example.invalid/status/timeout",
    Remarks: "synthetic status query",
    Occasion: "SYNTHETIC",
  },
  assertions: [
    "Exactly one identifier field is present: OriginalConversationID here; TransactionID is absent and no empty string is sent.",
    "OriginalConversationID naming is taken from the official request sample and table; it is not renamed to OriginatorConversationID in the request.",
  ],
};

export const billManagerAppKeyHeader: BillManagerHeaderFixture = {
  sources: source.bill_manager_appkey_header,
  derivation: "official-requirement-with-synthetic-values",
  requiredHeader: { name: "appKey", value: "SYNTHETIC_APP_KEY" },
  onboardingResponseField: "app_key",
  accessToken: "SYNTHETIC_DARAJA_ACCESS_TOKEN",
  appliesTo: "every Bill Manager service request",
  method: null,
  notes: [
    "method is null on purpose: the official document states endpoint URLs and the appKey header requirement but no HTTP method (OQ-03).",
    "appKey is onboarding-derived; tests must not substitute the consumer secret or a hardcoded value.",
  ],
};

export const accountBalanceSixPart: AccountBalanceFixture = {
  sources: source.account_balance_six_part,
  derivation: "official-sample-shape-with-decision-recorded-labels",
  resultParameterKey: "AccountBalance",
  resultParameterValue: "Working Account|KES|1000|900|50|75",
  parsed: {
    availableBalance: "1000",
    unclearedFunds: "900",
    reservedFunds: "50",
    unmappedValue: "75",
  },
  labelPolicy: {
    labeledFromOfficialSample: ["availableBalance", "unclearedFunds", "reservedFunds"],
    sixthPartOfficialLabel: null,
    sixthPartExposedAs: "unmappedValue",
    completeCanonicalOrderClaimed: false,
  },
  assertions: [
    "Sixth part is never dropped, zero-defaulted, or renamed to currentBalance/unclearFunds.",
    "No financial logic reads unmappedValue; records with fewer or more than six parts are invalid.",
  ],
  notes: [
    "Values 1000/900/50/75 are the synthetic values from AC-10, not the official sample amounts.",
    "Official reference-table text at AccountBalance.md:243 is garbled and is not used to infer a full order.",
  ],
};

export const lipaNaBongaV2Paths: PathsFixture = {
  sources: source.lipa_na_bonga_v2_paths,
  derivation: "official-environment-urls",
  method: "POST",
  calculatePoints: {
    sandbox: "/lipa/na/bonga/v2/api/v2/calculator/amount",
    production: "/lipa/na/bonga/v2/api/v2/calculator/amount",
  },
  redeemPoints: {
    sandbox: "/lipa/na/bonga/v2/api/v1/merchant-redemptions/initiate",
    production: "/lipa/na/bonga/v2/api/v1/merchant-redemptions/initiate",
  },
  notes: [
    "Legacy repository paths /v1/lipa/na/bonga/calculate-points and /v1/lipa/na/bonga/redeem-paybill are not asserted here.",
    "No request body fields are invented; only the printed environment URLs and the documented POST are encoded.",
  ],
};

export const c2bValidationCallback: C2BCallbackFixture = {
  sources: source.c2b_callback_shapes,
  derivation: "official-shared-shape-plus-internal-classification",
  classification: "c2b:validation",
  payload: {
    TransactionType: "Pay Bill",
    TransID: "SYNTH-C2B-0001",
    TransTime: "20260101093000",
    TransAmount: "5.00",
    BusinessShortCode: "600000",
    BillRefNumber: "SYNTH-REF",
    InvoiceNumber: "",
    OrgAccountBalance: "",
    ThirdPartyTransID: "",
    MSISDN: "2547 **** 001",
    FirstName: "SYNTHETIC",
    MiddleName: "",
    LastName: "",
  },
  validationResponse: {
    accept: { ResultCode: "0", ResultDesc: "Accepted" },
    reject: { ResultCode: "C2B00011", ResultDesc: "Rejected" },
  },
  notes: [
    "The official doc says validation and confirmation results share the documented structure and that OrgAccountBalance is blank for validation; it does not define a discriminator field.",
    "Classification into c2b:validation is an internal SDK policy under AC-12, not an official field-level claim.",
    "MSISDN is masked and synthetic; no customer phone number is encoded.",
  ],
};

export const c2bConfirmationCallback: C2BCallbackFixture = {
  sources: source.c2b_callback_shapes,
  derivation: "official-shared-shape-plus-internal-classification",
  classification: "c2b:confirmation",
  payload: {
    TransactionType: "Pay Bill",
    TransID: "SYNTH-C2B-0002",
    TransTime: "20260101093500",
    TransAmount: "5.00",
    BusinessShortCode: "600000",
    BillRefNumber: "SYNTH-REF",
    InvoiceNumber: "",
    OrgAccountBalance: "25.00",
    ThirdPartyTransID: "",
    MSISDN: "2547 **** 002",
    FirstName: "SYNTHETIC",
    MiddleName: "",
    LastName: "",
  },
  notes: [
    "OrgAccountBalance is populated for confirmation per the official parameter definition; no official discriminator beyond shape is asserted.",
    "An ambiguous payload mixing validation and confirmation signals must be rejected under AC-12.",
  ],
};

export const b2bExpressRequest: RequestFixture<B2BExpressBody> & {
  readonly documentedAliasConflict: {
    readonly requestSample: string;
    readonly parameterTable: string;
    readonly resolution: string;
  };
} = {
  sources: source.b2b_express_request,
  derivation: "official-request-sample-with-synthetic-values",
  method: "POST",
  path: "/v1/ussdpush/get-msisdn",
  sandboxHost: "sandbox.example.invalid",
  body: {
    primaryShortCode: "600001",
    receiverShortCode: "600002",
    amount: "100",
    paymentRef: "SYNTH-PAYREF",
    callbackUrl: "https://example.invalid/b2b/result",
    partnerName: "SyntheticVendor",
    RequestRefID: "SYNTH-REQ-0001",
  },
  documentedAliasConflict: {
    requestSample: "RequestRefID",
    parameterTable: "RequestRefId",
    resolution: "request sample spelling encoded per AC-33; table alias recorded, not silently substituted",
  },
  notes: ["No B2C-style alias keys are present in this payload."],
};

export const c2bHakikishaBasicAuth: HakikishaFixture = {
  sources: source.c2b_hakikisha_basic_auth,
  derivation: "official-prerequisite-with-synthetic-credentials",
  tokenRequest: {
    authorizationHeader: "Basic c3ludGhldGljX3VzZXI6c3ludGhldGljX3Bhc3N3b3Jk",
    username: "synthetic_user",
    password: "synthetic_password",
    tokenEndpoint: "https://example.invalid/auth/v1/generate?grant_type=client_credentials",
    grantType: "client_credentials",
  },
  tokenResponse: { access_token: "SYNTHETIC_ACCESS_TOKEN", expires_in: 3600 },
  partnerCallbackAuthorization: "Bearer SYNTHETIC_ACCESS_TOKEN",
  invalidCredentialsResponse: {
    errorCode: "SYNTHETIC_401",
    errorMessage: "synthetic invalid credentials",
  },
  notes: [
    "Basic authentication is documented for the partner token-generation endpoint; the Bearer token is accepted by the partner C2B Hakikisha endpoint.",
    "This is not a callback signature scheme and does not authorize any canonical callback HMAC header claim.",
  ],
};

export const taxRemittanceSandboxOnly: TaxFixture = {
  sources: source.tax_remittance_sandbox_only,
  derivation: "official-sandbox-path-plus-decision-recorded-exclusions",
  sandbox: { method: "POST", path: "/mpesa/b2b/v1/remittax", host: "sandbox.example.invalid" },
  productionPath: null,
  canonicalFieldSet: null,
  documentedAliasConflicts: [
    {
      requestSample: "Command ID",
      parameterTable: "CommandID",
      sources: ["docs/daraja/v3/docs/TaxRemittance.md:42", "docs/daraja/v3/docs/TaxRemittance.md:69"],
    },
    {
      requestSample: "AccountReference",
      parameterTable: "Account Reference",
      sources: ["docs/daraja/v3/docs/TaxRemittance.md:54", "docs/daraja/v3/docs/TaxRemittance.md:77"],
    },
  ],
  recordedConstraintsNotEncodedAsPayload: [
    "SenderIdentifierType and RecieverIdentifierType are documented as 4 only.",
    "PartyB allowed value, callback URL rules, remarks, and identifier constraints are documented but not converted into a canonical field set.",
  ],
  environmentGate: "sandbox-only; excluded from production MCP tool list under D-05",
};

export const iotSandboxOperations: IoTFixture = {
  sources: source.iot_sandbox_operations,
  derivation: "official-operation-names-only",
  environment: "sandbox-only",
  documentedApiMethod: "POST",
  canonicalFieldContracts: false,
  operations: [
    { name: "Get All Sims", sandboxPath: "/simportal/v1/allsims", source: "docs/daraja/v3/docs/IotSimManagement.md:105-107" },
    { name: "Query Life Cycle Status", sandboxPath: "/simportal/v1/queryLifeCycleStatus", source: "docs/daraja/v3/docs/IotSimManagement.md:188-190" },
    { name: "Query Customer Info", sandboxPath: "/simportal/v1/querycustomerinfo", source: "docs/daraja/v3/docs/IotSimManagement.md:250-252" },
    { name: "SIM Activation", sandboxPath: "/simportal/v1/simactivation", source: "docs/daraja/v3/docs/IotSimManagement.md:316-318" },
    { name: "Get Activation Trends", sandboxPath: "/simportal/v1/getactivationtrends", source: "docs/daraja/v3/docs/IotSimManagement.md:378-380" },
    { name: "Rename Asset", sandboxPath: "/simportal/v1/renameasset", source: "docs/daraja/v3/docs/IotSimManagement.md:453-455" },
    { name: "Suspend Or Unsuspend Subscriber", sandboxPath: "/simportal/v1/suspend_unsuspend_sub", source: "docs/daraja/v3/docs/IotSimManagement.md:516-518" },
    { name: "Search Messages", sandboxPath: "/simportal/v1/searchmessages?pageNo=1&pageSize=50", source: "docs/daraja/v3/docs/IotSimManagement.md:582-584" },
    { name: "Filter Messages", sandboxPath: "/simportal/v1/filtermessages?pageNo=1&pageSize=10", source: "docs/daraja/v3/docs/IotSimManagement.md:699-701" },
    { name: "Delete Message Thread", sandboxPath: "/simportal/v1/deleteMessageThread", source: "docs/daraja/v3/docs/IotSimManagement.md:819-821" },
    { name: "Get All Messages", sandboxPath: "/simportal/v1/getallmessages?pageNo=1&pageSize=10", source: "docs/daraja/v3/docs/IotSimManagement.md:872-874" },
    { name: "Send Single Message", sandboxPath: "/simportal/v1/sendsinglemessage", source: "docs/daraja/v3/docs/IotSimManagement.md:977-979" },
    { name: "Delete Message", sandboxPath: "/simportal/v1/deletemessage", source: "docs/daraja/v3/docs/IotSimManagement.md:1054-1056" },
  ],
  productionGoLive: {
    vpnGroup: "not provisioned on Daraja",
    source: "docs/daraja/v3/docs/IotSimManagement.md:1140",
  },
  notes: [
    "Operation names and sandbox paths only; no request body, field mapping, requiredness, or per-operation method is inferred from partial docs.",
    "IOT_MANAGE is absent by decision D-06; it is Python/legacy parity nomenclature, not an official v3 operation.",
    "The Postman collection is login-gated and is not used as evidence (IotSimManagement.md:1131-1133).",
  ],
};

export const imsiV2RepositoryDerived: IMSIV2Fixture = {
  sources: source.imsi_v2_repository_derived,
  derivation: "repository-derived-not-official",
  operationName: "imsiV2",
  request: { method: "POST", path: "/imsi-lookup/v1/checkATI" },
  response: { hashedImsi: "SYNTHETIC_HASHED_IMSI_VALUE" },
  v1PathKeptSeparate: "/imsi/v1/checkATI",
  assertions: [
    "V2 mock must see exactly /imsi-lookup/v1/checkATI and never /imsi/v1/checkATI.",
    "V2 response model contains hashed IMSI only: no age, swap, or registration-date fields.",
  ],
  notes: [
    "Repository-derived from the portal-extracted V2 contract recorded in specs/08; official IMSI.md prints only a {imsi_path_suffix} placeholder and describes the V1 age/swap response.",
    "The response field name hashedImsi is a repository-derived model name under AC-47, not an official v3 field name.",
  ],
};

export const healthSchemaRepositoryDerived: HealthFixture = {
  sources: source.health_schema_repository_derived,
  derivation: "repository-derived-recorded-fr39-ac48-decision",
  healthy: {
    status: "synthetic-ok",
    tokenOk: true,
    environment: "sandbox",
    runtime: { name: "synthetic-runtime", version: "0.0.0-synthetic" },
    checkedAt: "2026-01-01T09:30:00Z",
  },
  degraded: {
    status: "synthetic-degraded",
    tokenOk: false,
    environment: "sandbox",
    runtime: { name: "synthetic-runtime", version: "0.0.0-synthetic" },
    checkedAt: "2026-01-01T09:31:00Z",
    error: "SYNTHETIC_REDACTED_ERROR",
  },
  canonicalKeys: ["status", "tokenOk", "environment", "runtime.name", "runtime.version", "checkedAt", "error"],
  legacyKeysRejected: ["token_ok", "python_version", "nodeVersion"],
  notes: [
    "Only the key set is contractual under AC-48; values above are synthetic placeholders, not official provider values.",
    "error is optional and must be redacted when present.",
  ],
};
