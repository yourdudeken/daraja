import decimal
import logging
from decimal import Decimal
from typing import Any, Literal, Protocol, TypeVar, runtime_checkable

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from pydantic import (
    ValidationError as PydanticValidationError,
)

from daraja.exceptions import ValidationError


@runtime_checkable
class Logger(Protocol):
    def debug(self, msg: str, *args: Any, **kwargs: Any) -> None: ...
    def info(self, msg: str, *args: Any, **kwargs: Any) -> None: ...
    def warning(self, msg: str, *args: Any, **kwargs: Any) -> None: ...
    def error(self, msg: str, *args: Any, **kwargs: Any) -> None: ...


def _get_logger(logger: Logger | None = None) -> Logger:
    if logger is not None:
        return logger
    return logging.getLogger("mpesa")


def _parse_decimal(value: Any) -> Decimal:
    """Parse an exact decimal for a money field.

    ``Decimal`` raises ``InvalidOperation`` (an ``ArithmeticError``) on
    non-numeric input, where the ``float`` parsing this replaced raised
    ``ValueError``. Re-raise as ``ValueError`` so callers that catch that
    keep working; the original error stays chained.
    """
    try:
        return Decimal(str(value))
    except decimal.InvalidOperation as exc:
        raise ValueError(f"not a valid decimal amount: {value!r}") from exc


RequestModel = TypeVar("RequestModel", bound=BaseModel)


def validate_request(
    model: type[RequestModel], request: RequestModel | dict[str, Any]
) -> RequestModel:
    """Validate a dict or caller-held model at one SDK boundary.

    Re-serializing a model instance before validation catches post-construction
    mutation, ``model_copy``, and ``model_construct`` bypasses. The same
    ``pydantic.ValidationError`` is raised for direct-client and service calls.
    """
    data = request.model_dump() if isinstance(request, BaseModel) else request
    return model.model_validate(data)


def to_wire_dict(request: BaseModel) -> dict[str, Any]:
    """Serialize with the single Python wire policy.

    Required fields and explicit zero/false values are preserved; absent
    optional fields are omitted rather than emitted as JSON ``null``.
    """
    return request.model_dump(exclude_none=True)


def _safe_validation_summary(exc: PydanticValidationError) -> str:
    """Summarize a pydantic error without echoing payload values.

    Only the failing field locations and pydantic error kinds are included, so
    a malformed callback body cannot leak customer data through an exception
    message or log line (FR-14, AC-18, AC-19).
    """
    parts: list[str] = []
    for error in exc.errors()[:5]:
        location = ".".join(str(item) for item in error.get("loc", ()))
        kind = str(error.get("type", "invalid"))
        parts.append(f"{location}: {kind}" if location else kind)
    return "; ".join(parts)


def parse_typed(
    model: type[RequestModel],
    data: Any,
    *,
    label: str = "response",
    request_id: str | None = None,
) -> RequestModel:
    """Validate a wire payload into ``model`` or raise an SDK taxonomy error.

    Raw pydantic ``ValidationError`` and ``TypeError`` from model construction
    must not escape the SDK boundary (FR-14, AC-18, AC-19). The message names
    the payload kind, model, and failing field locations only; it never includes
    payload values, and ``raw_response`` is deliberately left unset so an
    unredacted body is not attached to the error.
    """
    if not isinstance(data, dict):
        raise ValidationError(
            f"Invalid {label} payload for {model.__name__}: expected a JSON object.",
            request_id=request_id,
        )
    try:
        return model.model_validate(data)
    except PydanticValidationError as exc:
        summary = _safe_validation_summary(exc)
        message = f"Invalid {label} payload for {model.__name__}"
        message = f"{message}: {summary}" if summary else f"{message}."
        raise ValidationError(
            message,
            request_id=request_id,
            cause=exc,
        ) from exc


class RetryConfig(BaseModel):
    max_retries: int = 3
    base_delay_ms: int = 1000
    max_delay_ms: int = 30000


class ConnectionPoolConfig(BaseModel):
    max_connections: int = 50
    max_keepalive_connections: int = 10
    keepalive_expiry: float = 30.0


class RetryAllowlistConfig(BaseModel):
    """Explicit retry allowlist.

    The top-level `MpesaConfig.retry_money_moving_posts` flag gates the opt-in and
    defaults to disabled. `operations` is deliberately narrow: B2C is the only
    currently approved operation, and its retries are keyed by the
    merchant-generated `OriginatorConversationID` of each request.
    """

    operations: frozenset[str] = Field(default_factory=lambda: frozenset({"B2C"}))

    @field_validator("operations")
    @classmethod
    def _only_b2c(cls, value: frozenset[str]) -> frozenset[str]:
        unsupported = value - {"B2C"}
        if unsupported:
            raise ValueError(
                "B2C is the only operation eligible for money-POST retry opt-in; "
                f"unsupported operations: {sorted(unsupported)}"
            )
        return value


class MpesaConfig(BaseModel):
    model_config = {"arbitrary_types_allowed": True}

    consumer_key: str
    consumer_secret: str
    environment: Literal["sandbox", "production"] = "sandbox"
    passkey: str | None = None
    initiator_name: str | None = None
    initiator_password: str | None = None
    security_credential: str | None = None
    bill_manager_app_key: str | None = None
    verify_webhook_signature: bool = True
    webhook_secret: str | None = None
    webhook_header: str | None = None
    webhook_algorithm: str | None = None
    timeout: int = 30
    max_retries: int | None = None
    retry_config: RetryConfig = RetryConfig()
    retry_money_moving_posts: bool = False
    retry_allowlist: RetryAllowlistConfig = RetryAllowlistConfig()
    circuit_breaker_config: dict[str, Any] | None = None
    rate_limiter_config: dict[str, Any] | None = None
    enable_idempotency: bool = True
    logger: Logger | None = None
    tracer: Any | None = None
    idempotency_store: Any | None = None
    connection_pool_config: ConnectionPoolConfig = ConnectionPoolConfig()
    shared_token_cache: Any | None = None
    redis_url: str | None = None

    def model_post_init(self, __context: Any) -> None:
        if self.max_retries is not None:
            self.retry_config.max_retries = self.max_retries


class AccessTokenResponse(BaseModel):
    access_token: str
    expires_in: int


class STKPushRequest(BaseModel):
    BusinessShortCode: int
    Password: str = ""
    Timestamp: str = ""
    TransactionType: Literal["CustomerPayBillOnline", "CustomerBuyGoodsOnline"]
    Amount: int = Field(ge=1, le=250000)
    PartyA: int
    PartyB: int
    PhoneNumber: int
    CallBackURL: str
    AccountReference: str = Field(max_length=12)
    TransactionDesc: str = Field(max_length=13)


class STKPushResponse(BaseModel):
    MerchantRequestID: str
    CheckoutRequestID: str
    ResponseCode: str
    ResponseDescription: str
    CustomerMessage: str


class STKQueryRequest(BaseModel):
    BusinessShortCode: str
    Password: str = ""
    Timestamp: str = ""
    CheckoutRequestID: str


class STKQueryResponse(BaseModel):
    ResponseCode: str
    ResponseDescription: str
    MerchantRequestID: str
    CheckoutRequestID: str
    ResultCode: str
    ResultDesc: str


class CallbackItem(BaseModel):
    Name: str
    Value: Any | None = None


class STKCallbackMetadata(BaseModel):
    Item: list[CallbackItem] = []


class STKCallbackDetail(BaseModel):
    MerchantRequestID: str
    CheckoutRequestID: str
    ResultCode: int
    ResultDesc: str
    CallbackMetadata: STKCallbackMetadata | None = None


class STKCallbackBody(BaseModel):
    stkCallback: STKCallbackDetail


class STKCallbackPayload(BaseModel):
    Body: STKCallbackBody


class C2BRegisterURLRequest(BaseModel):
    ShortCode: str
    ResponseType: Literal["Completed", "Cancelled"]
    ConfirmationURL: str
    ValidationURL: str


class C2BSimulateRequest(BaseModel):
    ShortCode: int
    CommandID: Literal["CustomerPayBillOnline", "CustomerBuyGoodsOnline"]
    Amount: int
    Msisdn: int
    BillRefNumber: str | None = None


class C2BResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    OriginatorConversationID: str = Field(
        validation_alias=AliasChoices("OriginatorConversationID", "OriginatorCoversationID")
    )
    ResponseCode: str
    ResponseDescription: str


class C2BValidationRequest(BaseModel):
    TransactionType: str
    TransID: str
    TransTime: str
    TransAmount: str
    BusinessShortCode: str
    BillRefNumber: str
    InvoiceNumber: str = ""
    OrgAccountBalance: str
    ThirdPartyTransID: str = ""
    MSISDN: str
    FirstName: str
    MiddleName: str = ""
    LastName: str = ""

    @field_validator("OrgAccountBalance")
    @classmethod
    def _blank_for_validation(cls, value: str) -> str:
        if value.strip():
            raise ValueError("OrgAccountBalance must be blank for validation callbacks")
        return value


class C2BConfirmationRequest(BaseModel):
    TransactionType: str
    TransID: str
    TransTime: str
    TransAmount: str
    BusinessShortCode: str
    BillRefNumber: str
    InvoiceNumber: str = ""
    OrgAccountBalance: str
    ThirdPartyTransID: str = ""
    MSISDN: str
    FirstName: str
    MiddleName: str = ""
    LastName: str = ""

    @field_validator("OrgAccountBalance")
    @classmethod
    def _present_for_confirmation(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("OrgAccountBalance is required for confirmation callbacks")
        return value


class C2BValidationResponse(BaseModel):
    ResultCode: str
    ResultDesc: str


def classify_c2b_payload(payload: dict[str, Any]) -> Literal["c2b:validation", "c2b:confirmation"]:
    """Classify a C2B callback by typed shape, never by ``TransID`` presence."""
    if not isinstance(payload, dict):
        raise ValidationError("C2B callback payload must be a JSON object")
    try:
        C2BConfirmationRequest.model_validate(payload)
    except ValueError:
        pass
    else:
        return "c2b:confirmation"
    try:
        C2BValidationRequest.model_validate(payload)
    except ValueError as exc:
        raise ValidationError("Ambiguous C2B callback payload") from exc
    return "c2b:validation"


class B2CRequest(BaseModel):
    OriginatorConversationID: str = Field(min_length=1)
    InitiatorName: str
    SecurityCredential: str
    CommandID: Literal["SalaryPayment", "BusinessPayment", "PromotionPayment"]
    Amount: int
    PartyA: int
    PartyB: int
    Remarks: str = Field(min_length=2, max_length=100)
    QueueTimeOutURL: str = Field(min_length=1)
    ResultURL: str
    Occassion: str | None = Field(default=None, max_length=100)

    @field_validator("OriginatorConversationID", "QueueTimeOutURL")
    @classmethod
    def _non_empty_b2c_field(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must be a non-empty string")
        return value


class B2CResponse(BaseModel):
    ConversationID: str
    OriginatorConversationID: str
    ResponseCode: str
    ResponseDescription: str


class ReversalRequest(BaseModel):
    Initiator: str
    SecurityCredential: str
    CommandID: Literal["TransactionReversal"]
    TransactionID: str
    Amount: int
    ReceiverParty: int
    RecieverIdentifierType: str = "11"
    QueueTimeOutURL: str
    ResultURL: str
    Remarks: str = Field(max_length=100)


class ReversalResponse(BaseModel):
    OriginatorConversationID: str
    ConversationID: str
    ResponseCode: str
    ResponseDescription: str


class TransactionStatusRequest(BaseModel):
    # Keep string-rendered validation errors free of request input, which
    # carries SecurityCredential (NFR-03, AC-23). Structured errors()["input"]
    # is still deferred to FR-18/C6.3 redaction.
    model_config = ConfigDict(hide_input_in_errors=True)

    Initiator: str
    SecurityCredential: str
    CommandID: Literal["TransactionStatusQuery"]
    TransactionID: str | None = None
    OriginalConversationID: str | None = None
    PartyA: int
    IdentifierType: int = 4
    ResultURL: str
    QueueTimeOutURL: str
    Remarks: str = Field(max_length=100)
    Occasion: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def _require_exactly_one_identifier(self) -> "TransactionStatusRequest":
        has_transaction_id = bool(self.TransactionID and self.TransactionID.strip())
        has_original_conversation_id = bool(
            self.OriginalConversationID and self.OriginalConversationID.strip()
        )
        if not has_transaction_id and not has_original_conversation_id:
            raise ValueError(
                "Either TransactionID or OriginalConversationID is required"
            )
        if has_transaction_id and has_original_conversation_id:
            raise ValueError(
                "Provide exactly one of TransactionID or OriginalConversationID, not both"
            )
        if not has_transaction_id:
            self.TransactionID = None
        if not has_original_conversation_id:
            self.OriginalConversationID = None
        return self


class TransactionStatusResponse(BaseModel):
    OriginatorConversationID: str
    ConversationID: str
    ResponseCode: str
    ResponseDescription: str


class AccountBalanceRequest(BaseModel):
    Initiator: str
    SecurityCredential: str
    CommandID: Literal["AccountBalance"]
    PartyA: int
    IdentifierType: int = 4
    Remarks: str = Field(max_length=100)
    QueueTimeOutURL: str
    ResultURL: str


class AccountBalanceResponse(BaseModel):
    OriginatorConversationID: str
    ConversationID: str
    ResponseCode: str
    ResponseDescription: str


class AccountInfo(BaseModel):
    accountName: str
    currency: str
    availableBalance: Decimal
    unclearedFunds: Decimal
    reservedFunds: Decimal
    unmappedValue: Decimal


class AccountBalanceResult(BaseModel):
    workingAccount: AccountInfo | None = None
    utilityAccount: AccountInfo | None = None
    chargesPaidAccount: AccountInfo | None = None
    organizationSettlementAccount: AccountInfo | None = None
    floatAccount: AccountInfo | None = None


class DynamicQRRequest(BaseModel):
    MerchantName: str
    RefNo: str
    Amount: int
    TrxCode: Literal["BG", "WA", "PB", "SM", "SB"]
    CPI: str
    Size: str = "300"


class DynamicQRResponse(BaseModel):
    ResponseCode: str = ""
    RequestID: str = ""
    ResponseDescription: str = ""
    QRCode: str = ""


class ResultParameterItem(BaseModel):
    Key: str
    Value: Any


class CallbackResultParams(BaseModel):
    ResultParameter: list[ResultParameterItem] = []


class CallbackReferenceItem(BaseModel):
    Key: str
    Value: str | None = None


class CallbackReferenceData(BaseModel):
    ReferenceItem: CallbackReferenceItem | None = None


class ResultDetail(BaseModel):
    ResultType: int
    ResultCode: int
    ResultDesc: str
    OriginatorConversationID: str
    ConversationID: str
    TransactionID: str
    ResultParameters: CallbackResultParams | None = None
    ReferenceData: CallbackReferenceData | None = None


class MpesaResult(BaseModel):
    Result: ResultDetail


class BusinessBuyGoodsRequest(BaseModel):
    Initiator: str
    SecurityCredential: str
    CommandID: Literal["BusinessBuyGoods"] = "BusinessBuyGoods"
    SenderIdentifierType: str = "4"
    RecieverIdentifierType: str = "4"
    Amount: int
    PartyA: int
    PartyB: int
    Requester: int | None = None
    AccountReference: str | None = None
    Remarks: str
    QueueTimeOutURL: str
    ResultURL: str
    Occassion: str | None = None


class BusinessPayBillRequest(BaseModel):
    Initiator: str
    SecurityCredential: str
    CommandID: Literal["BusinessPayBill"] = "BusinessPayBill"
    SenderIdentifierType: str = "4"
    RecieverIdentifierType: str = "4"
    Amount: int
    PartyA: int
    PartyB: int
    Requester: int | None = None
    AccountReference: str | None = None
    Remarks: str
    QueueTimeOutURL: str
    ResultURL: str
    Occassion: str | None = None


class BusinessGoodsResponse(BaseModel):
    OriginatorConversationID: str
    ConversationID: str
    ResponseCode: str
    ResponseDescription: str


class QueryOrgInfoRequest(BaseModel):
    IdentifierType: int
    Identifier: int


class QueryOrgInfoResponse(BaseModel):
    ConversationID: str = ""
    ResponseCode: str = ""
    ResponseMessage: str = ""
    DetailedMessage: str = ""
    OrganizationShortCode: str = ""
    OrganizationName: str = ""
    ChargeProfileID: str = ""


class IMSIRequest(BaseModel):
    customerNumber: str = ""


class IMSIResponse(BaseModel):
    requestRefID: str = ""
    responseCode: str = ""
    responseDesc: str = ""
    imsi: str = ""
    lastSwapDate: str = ""
    msisdnRegistrationDate: str = ""
    customerNumber: str = ""


class IMSIV2Request(BaseModel):
    customerNumber: str = ""


class IMSIV2Response(BaseModel):
    """Repository-derived hashed-only V2 response; V1 age/swap fields are forbidden."""

    model_config = ConfigDict(extra="forbid")

    hashedImsi: str


class IoTSIMRequest(BaseModel):
    InitiatorName: str
    SecurityCredential: str
    CommandID: Literal[
        "ActivateIOTSIM",
        "DeactivateIOTSIM",
        "CheckStatus",
        "UpdateDataPlan",
        "ReportUsage",
        "SuspendSIM",
    ]
    ICCID: str
    IMEI: str | None = None
    DeviceName: str | None = None
    DeviceLocation: str | None = None
    DataPlan: str | None = None
    BillingCycle: str | None = None


class IoTSIMResponse(BaseModel):
    ResponseCode: str
    ResponseDescription: str
    ICCID: str
    Status: str
    ActivationDate: str | None = None
    DataPlan: str | None = None
    ExpiryDate: str | None = None


class IoTHeader(BaseModel):
    requestRefId: str = ""
    responseCode: int = 0
    responseMessage: str = ""
    customerMessage: str = ""
    timestamp: str = ""


class IoTAllSIMsRequest(BaseModel):
    vpnGroup: list[str]
    startAtInde: str = "0"
    pageSize: str = ""
    username: str = ""


class IoTSIMDesc(BaseModel):
    life_cycle_status: str = ""
    iccid: str = ""
    asset_name: str = ""
    activation_date: str = ""
    expiry_date: str = ""
    imei: str = ""
    product_status: str = ""
    imsi: str = ""
    msisdn: str = ""
    vpn_group: str = ""
    activation_agent: str = ""


class IoTAllSIMsResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTQueryLifeCycleRequest(BaseModel):
    msisdn: str = ""
    vpnGroup: str = ""
    username: str = ""


class IoTQueryLifeCycleResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTQueryCustomerInfoRequest(BaseModel):
    msisdn: str = ""
    vpnGroup: str = ""
    username: str = ""


class IoTQueryCustomerInfoResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTSIMActivationRequest(BaseModel):
    msisdn: str = ""
    vpnGroup: str = ""
    username: str = ""


class IoTSIMActivationResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTActivationTrendsRequest(BaseModel):
    vpnGroup: str = ""
    startDate: str = ""
    stopDate: str = ""
    username: str = ""


class IoTActivationTrendsResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTRenameAssetRequest(BaseModel):
    msisdn: str = ""
    vpnGroup: str = ""
    username: str = ""
    assetName: str = ""


class IoTRenameAssetResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTSuspendUnsuspendRequest(BaseModel):
    msisdn: str = ""
    username: str = ""
    vpnGroup: str = ""
    product: str = ""
    operation: str = ""


class IoTSuspendUnsuspendResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTSearchMessagesRequest(BaseModel):
    searchValue: str = ""


class IoTSearchMessagesResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTFilterMessagesRequest(BaseModel):
    startDate: str = ""
    endDate: str = ""
    status: str = ""


class IoTFilterMessagesResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTDeleteThreadRequest(BaseModel):
    msisdn: str = ""


class IoTDeleteThreadResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTAllMessagesRequest(BaseModel):
    vpnGroup: str = ""
    pageNo: int = 0
    pageSize: int = 10


class IoTAllMessagesResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTSendSingleMessageRequest(BaseModel):
    msisdn: str = ""
    message: str = ""
    vpnGroup: str = ""


class IoTSendSingleMessageResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class IoTDeleteMessageRequest(BaseModel):
    id: int = 0


class IoTDeleteMessageResponse(BaseModel):
    header: IoTHeader | None = None
    body: dict[str, Any] | None = None


class B2PochiRequest(BaseModel):
    OriginatorConversationID: str | None = None
    InitiatorName: str
    SecurityCredential: str
    CommandID: str = "BusinessPayToPochi"
    Amount: int
    PartyA: int
    PartyB: int
    Remarks: str
    QueueTimeOutURL: str
    ResultURL: str
    Occassion: str | None = None


class B2PochiResponse(BaseModel):
    OriginatorConversationID: str
    ConversationID: str
    ResponseCode: str
    ResponseDescription: str


class LipaNaBongaCalculateRequest(BaseModel):
    points: str


class LipaNaBongaHeader(BaseModel):
    requestRefId: str = ""
    responseCode: int = 0
    responseMessage: str = ""
    customerMessage: str = ""
    timestamp: str = ""


class LipaNaBongaCalculateResponse(BaseModel):
    header: LipaNaBongaHeader | None = None
    body: dict[str, Any] | None = None


class LipaNaBongaRedeemRequest(BaseModel):
    msisdn: str
    amount: int
    bongaPoints: int
    conversionRate: float
    shortCode: str
    accountNumber: str


class LipaNaBongaRedeemResponse(BaseModel):
    header: LipaNaBongaHeader | None = None
    body: Any | None = None


class PullTransactionsRegisterRequest(BaseModel):
    ShortCode: str
    RequestType: str = "Pull"
    NominatedNumber: str
    CallBackURL: str


class PullTransactionsRegisterResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    ResponseRefID: str
    ResponseStatus: str = Field(
        validation_alias=AliasChoices("ResponseStatus", "Response Status")
    )
    ShortCode: str
    ResponseDescription: str = Field(
        validation_alias=AliasChoices("ResponseDescription", "Response Description")
    )


class PullTransactionItem(BaseModel):
    transactionId: str
    trxDate: str
    msisdn: int
    sender: str
    transactiontype: str
    billreference: str
    amount: str
    organizationname: str


class PullTransactionsQueryRequest(BaseModel):
    ShortCode: str
    StartDate: str
    EndDate: str
    OffSetValue: str = "0"


class PullTransactionsQueryResponse(BaseModel):
    ResponseRefID: str = ""
    ResponseCode: str = ""
    ResponseMessage: str = ""
    Response: list[list[PullTransactionItem]] = []


class SwapRequest(BaseModel):
    customerNumber: str


class SwapResponse(BaseModel):
    requestRefID: str = ""
    responseCode: str = ""
    responseDesc: str = ""
    lastSwapDate: str = ""


class BillManagerOptInRequest(BaseModel):
    shortcode: str = ""
    email: str = ""
    officialContact: str = ""
    sendReminders: str = ""
    logo: str | None = None
    callbackurl: str = ""


class BillManagerOptInResponse(BaseModel):
    app_key: str | None = None
    resmsg: str = ""
    rescode: str = ""


class BillManagerInvoiceItem(BaseModel):
    itemName: str = ""
    amount: str = ""


class BillManagerSingleInvoiceRequest(BaseModel):
    externalReference: str = ""
    billedFullName: str = ""
    billedPhoneNumber: str = ""
    billedPeriod: str = ""
    invoiceName: str = ""
    dueDate: str = ""
    accountReference: str = ""
    amount: str = ""
    invoiceItems: list[BillManagerInvoiceItem] | None = None


class BillManagerBulkInvoiceRequest(BaseModel):
    invoices: list[BillManagerSingleInvoiceRequest]


class BillManagerReconciliationRequest(BaseModel):
    paymentDate: str = ""
    paidAmount: str = ""
    accountReference: str = ""
    transactionId: str = ""
    phoneNumber: str = ""
    fullName: str = ""
    invoiceName: str = ""
    externalReference: str | None = None


class BillManagerCancelSingleRequest(BaseModel):
    externalReference: str = ""


class BillManagerCancelBulkRequest(BaseModel):
    externalReferences: list[dict[str, str]]


class BillManagerChangeOptInRequest(BaseModel):
    shortcode: str = ""
    email: str = ""
    officialContact: str = ""
    sendReminders: str = ""
    logo: str | None = None
    callbackurl: str = ""


class BillManagerResponse(BaseModel):
    Status_Message: str | None = None
    resmsg: str = ""
    rescode: str = ""
    errors: list[str] | None = None


class B2CAccountTopUpRequest(BaseModel):
    Initiator: str = ""
    SecurityCredential: str = ""
    CommandID: str = "BusinessPayToBulk"
    SenderIdentifierType: str = "4"
    RecieverIdentifierType: str = "4"
    Amount: str = ""
    PartyA: str = ""
    PartyB: str = ""
    AccountReference: str = ""
    Requester: str | None = None
    Remarks: str = ""
    QueueTimeOutURL: str = ""
    ResultURL: str = ""


class B2CAccountTopUpResponse(BaseModel):
    OriginatorConversationID: str = ""
    ConversationID: str = ""
    ResponseCode: str = ""
    ResponseDescription: str = ""


class B2BExpressRequest(BaseModel):
    primaryShortCode: str
    receiverShortCode: str
    amount: str
    paymentRef: str
    callbackUrl: str
    partnerName: str
    RequestRefID: str


class B2BExpressResponse(BaseModel):
    code: str
    status: str


class RatibaRequest(BaseModel):
    StandingOrderName: str = ""
    StartDate: str = ""
    EndDate: str = ""
    BusinessShortCode: str = ""
    TransactionType: str = "Standing Order Pay Bill Ext-Third Party"
    ReceiverPartyIdentifierType: str = "4"
    Amount: str = ""
    PartyA: str = ""
    CallBackURL: str = ""
    AccountReference: str = ""
    TransactionDesc: str = ""
    Frequency: str = ""
    CustomStoId: str = ""


class RatibaResponseHeader(BaseModel):
    responseRefID: str = ""
    responseCode: str = ""
    responseDescription: str = ""
    ResultDesc: str = ""


class RatibaResponseBody(BaseModel):
    responseDescription: str = ""
    responseCode: str = ""


class RatibaResponse(BaseModel):
    ResponseHeader: RatibaResponseHeader | None = None
    ResponseBody: RatibaResponseBody | None = None


class RatibaCallbackResponse(BaseModel):
    responseHeader: dict[str, Any] | None = None
    responseBody: dict[str, Any] | None = None


class TaxRemittanceRequest(BaseModel):
    Initiator: str = ""
    SecurityCredential: str = ""
    CommandID: str = "PayTaxToKRA"
    SenderIdentifierType: str = "4"
    RecieverIdentifierType: str = "4"
    Amount: str = ""
    PartyA: str = ""
    PartyB: str = "572572"
    AccountReference: str = ""
    Remarks: str = ""
    QueueTimeOutURL: str = ""
    ResultURL: str = ""


class TaxRemittanceResponse(BaseModel):
    OriginatorConversationID: str = ""
    ConversationID: str = ""
    ResponseCode: str = ""
    ResponseDescription: str = ""


class MobileCenterChildOffer(BaseModel):
    offerName: str = ""
    offerValidity: int = 0
    resourceAccId: int = 0
    resourceValue: int = 0
    offerPrice: int = 0
    offerUssdName: str = ""
    parentOfferId: int = 0


class MobileCenterCharacteristicValue(BaseModel):
    offerName: str = ""
    uniqueOfferingId: str = ""
    offerValidity: int = 0
    resourceAccId: int = 0
    resourceValue: int = 0
    offerPrice: int = 0
    offerUssdName: str = ""
    offeringId: int = 0
    offerSource: str = ""
    locationId: int = 0
    subscribed: int = 0
    childOffers: list[MobileCenterChildOffer] = []


class MobileCenterRelatedSubscription(BaseModel):
    desc: str = ""
    name: str = ""


class MobileCenterLineItem(BaseModel):
    characteristicsValue: list[MobileCenterCharacteristicValue] = []


class MobileCenterFetchOffersRequest(BaseModel):
    msisdn: str


class MobileCenterFetchOffersResponse(BaseModel):
    id: str = ""
    desc: str = ""
    status: str = ""
    relatedSusbscription: list[MobileCenterRelatedSubscription] = []
    lineItem: MobileCenterLineItem | None = None


class MobileCenterPurchaseHeader(BaseModel):
    requestRefId: str = ""
    responseCode: int = 0
    responseMessage: str = ""
    customerMessage: str = ""
    timestamp: str = ""


class MobileCenterPurchaseRequest(BaseModel):
    offeringId: str
    accountId: str
    price: str
    resourceAmount: str
    validity: str
    msisdn: str
    transactionId: str
    paymentMode: str = "airtime"


class MobileCenterPurchaseResponse(BaseModel):
    header: MobileCenterPurchaseHeader | None = None


class MobileCenterStatusRequest(BaseModel):
    id: str
    serviceAccountId: str


class MobileCenterStatusResponse(BaseModel):
    responseId: str = ""
    responseDesc: str = ""
    responseStatus: str = ""
    responseCreated: str = ""


class AgeOnNetworkRequest(BaseModel):
    customerNumber: str


class AgeOnNetworkResponse(BaseModel):
    requestRefID: str = ""
    responseCode: str = ""
    responseDesc: str = ""
    msisdnRegistrationDate: str = ""
    customerNumber: str = ""


class MobileNumberValidationRequest(BaseModel):
    requestRefID: str = ""
    shortCode: str
    msisdn: str
    idType: str
    idNumber: str


class MobileNumberValidationResponse(BaseModel):
    responseRefID: str = ""
    responseCode: str = ""
    responseMessage: str = ""
    status: str = ""


class B2CHakikishaRequestHeader(BaseModel):
    requestID: str = ""
    timestamp: str = ""


class B2CHakikishaRequestBody(BaseModel):
    msisdn: str
    shortcode: str


class B2CHakikishaRequest(BaseModel):
    header: B2CHakikishaRequestHeader
    body: B2CHakikishaRequestBody


class B2CHakikishaResponseHeader(BaseModel):
    requestID: str = ""
    timestamp: str = ""
    status: str = ""
    message: str = ""


class B2CHakikishaCustomerName(BaseModel):
    firstName: str = ""
    middleName: str = ""
    lastName: str = ""


class B2CHakikishaResponse(BaseModel):
    header: B2CHakikishaResponseHeader | None = None
    body: B2CHakikishaCustomerName | None = None


class C2BHakikishaRequest(BaseModel):
    requestId: str
    timestamp: str
    accountNumber: str
    shortcode: str


class C2BHakikishaResponse(BaseModel):
    requestId: str
    timestamp: str | int
    accountName: str
    accountNumber: str
    shortcode: str


class C2BHakikishaErrorResponse(BaseModel):
    requestId: str
    errorMessage: str


class C2BHakikishaTokenResponse(BaseModel):
    access_token: str
    expires_in: int


__all__ = [
    "MpesaConfig",
    "AccessTokenResponse",
    "STKPushRequest",
    "STKPushResponse",
    "STKQueryRequest",
    "STKQueryResponse",
    "STKCallbackPayload",
    "STKCallbackDetail",
    "STKCallbackBody",
    "STKCallbackMetadata",
    "CallbackItem",
    "C2BRegisterURLRequest",
    "C2BSimulateRequest",
    "C2BResponse",
    "C2BValidationRequest",
    "C2BValidationResponse",
    "B2CRequest",
    "B2CResponse",
    "ReversalRequest",
    "ReversalResponse",
    "TransactionStatusRequest",
    "TransactionStatusResponse",
    "AccountBalanceRequest",
    "AccountBalanceResponse",
    "AccountInfo",
    "AccountBalanceResult",
    "DynamicQRRequest",
    "DynamicQRResponse",
    "MpesaResult",
    "ResultDetail",
    "CallbackResultParams",
    "CallbackReferenceItem",
    "CallbackReferenceData",
    "ResultParameterItem",
    "BusinessBuyGoodsRequest",
    "BusinessPayBillRequest",
    "BusinessGoodsResponse",
    "QueryOrgInfoRequest",
    "QueryOrgInfoResponse",
    "IMSIRequest",
    "IMSIResponse",
    "IMSIV2Request",
    "IMSIV2Response",
    "IoTSIMRequest",
    "IoTSIMResponse",
    "B2PochiRequest",
    "B2PochiResponse",
    "LipaNaBongaCalculateRequest",
    "LipaNaBongaCalculateResponse",
    "LipaNaBongaHeader",
    "LipaNaBongaRedeemRequest",
    "LipaNaBongaRedeemResponse",
    "PullTransactionsRegisterRequest",
    "PullTransactionsRegisterResponse",
    "PullTransactionItem",
    "PullTransactionsQueryRequest",
    "PullTransactionsQueryResponse",
    "SwapRequest",
    "SwapResponse",
    "B2BExpressRequest",
    "B2BExpressResponse",
    "B2CAccountTopUpRequest",
    "B2CAccountTopUpResponse",
    "BillManagerOptInRequest",
    "BillManagerOptInResponse",
    "BillManagerInvoiceItem",
    "BillManagerSingleInvoiceRequest",
    "BillManagerBulkInvoiceRequest",
    "BillManagerReconciliationRequest",
    "BillManagerCancelSingleRequest",
    "BillManagerCancelBulkRequest",
    "BillManagerChangeOptInRequest",
    "BillManagerResponse",
    "RatibaRequest",
    "RatibaResponseHeader",
    "RatibaResponseBody",
    "RatibaResponse",
    "RatibaCallbackResponse",
    "TaxRemittanceRequest",
    "TaxRemittanceResponse",
    "IoTHeader",
    "IoTAllSIMsRequest",
    "IoTSIMDesc",
    "IoTAllSIMsResponse",
    "IoTQueryLifeCycleRequest",
    "IoTQueryLifeCycleResponse",
    "IoTQueryCustomerInfoRequest",
    "IoTQueryCustomerInfoResponse",
    "IoTSIMActivationRequest",
    "IoTSIMActivationResponse",
    "IoTActivationTrendsRequest",
    "IoTActivationTrendsResponse",
    "IoTRenameAssetRequest",
    "IoTRenameAssetResponse",
    "IoTSuspendUnsuspendRequest",
    "IoTSuspendUnsuspendResponse",
    "IoTSearchMessagesRequest",
    "IoTSearchMessagesResponse",
    "IoTFilterMessagesRequest",
    "IoTFilterMessagesResponse",
    "IoTDeleteThreadRequest",
    "IoTDeleteThreadResponse",
    "IoTAllMessagesRequest",
    "IoTAllMessagesResponse",
    "IoTSendSingleMessageRequest",
    "IoTSendSingleMessageResponse",
    "IoTDeleteMessageRequest",
    "IoTDeleteMessageResponse",
    "MobileCenterChildOffer",
    "MobileCenterCharacteristicValue",
    "MobileCenterRelatedSubscription",
    "MobileCenterLineItem",
    "MobileCenterFetchOffersRequest",
    "MobileCenterFetchOffersResponse",
    "MobileCenterPurchaseHeader",
    "MobileCenterPurchaseRequest",
    "MobileCenterPurchaseResponse",
    "MobileCenterStatusRequest",
    "MobileCenterStatusResponse",
    "AgeOnNetworkRequest",
    "AgeOnNetworkResponse",
    "MobileNumberValidationRequest",
    "MobileNumberValidationResponse",
    "B2CHakikishaRequestHeader",
    "B2CHakikishaRequestBody",
    "B2CHakikishaRequest",
    "B2CHakikishaResponseHeader",
    "B2CHakikishaCustomerName",
    "B2CHakikishaResponse",
    "C2BHakikishaRequest",
    "C2BHakikishaResponse",
    "C2BHakikishaErrorResponse",
    "C2BHakikishaTokenResponse",
]
