import base64
import re
import secrets
import time
import uuid
from collections import OrderedDict
from collections.abc import Callable, Mapping
from typing import Any

from daraja.exceptions import ValidationError
from daraja.models import (
    AccountBalanceRequest,
    AccountBalanceResponse,
    AccountBalanceResult,
    AccountInfo,
    AgeOnNetworkRequest,
    AgeOnNetworkResponse,
    B2BExpressRequest,
    B2BExpressResponse,
    B2CAccountTopUpRequest,
    B2CAccountTopUpResponse,
    B2CHakikishaRequest,
    B2CHakikishaResponse,
    B2CRequest,
    B2CResponse,
    B2PochiRequest,
    B2PochiResponse,
    BillManagerBulkInvoiceRequest,
    BillManagerCancelBulkRequest,
    BillManagerCancelSingleRequest,
    BillManagerChangeOptInRequest,
    BillManagerOptInRequest,
    BillManagerOptInResponse,
    BillManagerReconciliationRequest,
    BillManagerResponse,
    BillManagerSingleInvoiceRequest,
    BusinessBuyGoodsRequest,
    BusinessGoodsResponse,
    BusinessPayBillRequest,
    C2BHakikishaRequest,
    C2BHakikishaResponse,
    C2BRegisterURLRequest,
    C2BResponse,
    C2BSimulateRequest,
    DynamicQRRequest,
    DynamicQRResponse,
    IMSIRequest,
    IMSIResponse,
    IMSIV2Request,
    IMSIV2Response,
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
    IoTSIMRequest,
    IoTSIMResponse,
    IoTSuspendUnsuspendRequest,
    LipaNaBongaCalculateRequest,
    LipaNaBongaCalculateResponse,
    LipaNaBongaRedeemRequest,
    LipaNaBongaRedeemResponse,
    MobileCenterFetchOffersRequest,
    MobileCenterFetchOffersResponse,
    MobileCenterPurchaseRequest,
    MobileCenterPurchaseResponse,
    MobileCenterStatusRequest,
    MobileCenterStatusResponse,
    MobileNumberValidationRequest,
    MobileNumberValidationResponse,
    MpesaConfig,
    MpesaResult,
    PullTransactionsQueryRequest,
    PullTransactionsQueryResponse,
    PullTransactionsRegisterRequest,
    PullTransactionsRegisterResponse,
    QueryOrgInfoRequest,
    QueryOrgInfoResponse,
    RatibaRequest,
    RatibaResponse,
    ResultDetail,
    ReversalRequest,
    ReversalResponse,
    STKPushRequest,
    STKPushResponse,
    STKQueryRequest,
    STKQueryResponse,
    SwapRequest,
    SwapResponse,
    TaxRemittanceRequest,
    TaxRemittanceResponse,
    TransactionStatusRequest,
    TransactionStatusResponse,
    _parse_decimal,
    parse_typed,
    to_wire_dict,
)
from daraja.utils import (
    is_phone_number_valid,
    resolve_stk_auth_values,
    validate_amount,
    validate_shortcode,
)

PostFn = Callable[..., dict[str, Any]]
GetFn = Callable[[str, dict[str, Any]], dict[str, Any]]


def bill_manager_headers(app_key: str | None) -> dict[str, str]:
    """Return the mandatory Bill Manager authentication header.

    Bill Manager authenticates with an ``appKey`` header on every request, not
    the OAuth bearer token. Fail before any network attempt when the key is not
    configured rather than sending an unauthenticated request (FR-05, AC-09).
    """
    if not app_key or not app_key.strip():
        raise ValidationError(
            "Bill Manager appKey is required; set bill_manager_app_key in the configuration"
        )
    return {"appKey": app_key}


def _validate_phone(phone: int | str, field_name: str = "PhoneNumber") -> None:
    if not is_phone_number_valid(phone):
        raise ValidationError(
            f"Invalid {field_name}: must be in 254XXXXXXXXX format, got {phone}"
        )


def _validate_amount(amount: int | float, field_name: str = "Amount") -> None:
    if not validate_amount(amount):
        raise ValidationError(f"Invalid {field_name}: must be > 0, got {amount}")


def _validate_shortcode(shortcode: int | str, field_name: str = "ShortCode") -> None:
    if not validate_shortcode(shortcode):
        raise ValidationError(
            f"Invalid {field_name}: must be 5-7 digits, got {shortcode}"
        )


def _require_string(value: str, field_name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"Invalid {field_name}: must be a non-empty string")
    return value


def validate_b2c_request(request: B2CRequest) -> None:
    """Shared B2C boundary validation for direct, service, and async callers.

    Kept as one function so ``client.b2c()``, ``AsyncMpesa.b2c()``, and
    ``B2CService.send()`` raise the same typed error for the same missing or
    malformed field before any HTTP attempt (FR-16, AC-21).
    """
    request.OriginatorConversationID = _require_string(
        request.OriginatorConversationID, "OriginatorConversationID"
    )
    request.QueueTimeOutURL = _require_string(request.QueueTimeOutURL, "QueueTimeOutURL")
    _validate_amount(request.Amount)
    _validate_phone(request.PartyB, "PartyB")


class STKPushService:
    def __init__(self, post: PostFn, config: MpesaConfig) -> None:
        self._post = post
        self._config = config

    def initiate(self, request: STKPushRequest | dict[str, Any]) -> STKPushResponse:
        if isinstance(request, dict):
            request = STKPushRequest(**request)
        _validate_shortcode(request.BusinessShortCode)
        _validate_amount(request.Amount)
        _validate_phone(request.PhoneNumber)
        password, timestamp = resolve_stk_auth_values(
            request.BusinessShortCode,
            request.Password,
            request.Timestamp,
            self._config.passkey,
        )
        request.Password = password
        request.Timestamp = timestamp
        result = self._post("STK_PUSH", to_wire_dict(request))
        return parse_typed(STKPushResponse, result)

    def query(self, request: STKQueryRequest | dict[str, Any]) -> STKQueryResponse:
        if isinstance(request, dict):
            request = STKQueryRequest(**request)
        password, timestamp = resolve_stk_auth_values(
            request.BusinessShortCode,
            request.Password,
            request.Timestamp,
            self._config.passkey,
        )
        request.Password = password
        request.Timestamp = timestamp
        result = self._post("STK_QUERY", to_wire_dict(request))
        return parse_typed(STKQueryResponse, result)


class C2BService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def register_url(self, request: C2BRegisterURLRequest | dict[str, Any]) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BRegisterURLRequest(**request)
        result = self._post("C2B_REGISTER_URL", to_wire_dict(request))
        return parse_typed(C2BResponse, result)

    def simulate(self, request: C2BSimulateRequest | dict[str, Any]) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BSimulateRequest(**request)
        _validate_shortcode(request.ShortCode)
        _validate_amount(request.Amount)
        _validate_phone(request.Msisdn)
        result = self._post("C2B_SIMULATE", to_wire_dict(request))
        return parse_typed(C2BResponse, result)


class B2CService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def send(self, request: B2CRequest | dict[str, Any]) -> B2CResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("InitiatorName", self._config.initiator_name)
            request = B2CRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.InitiatorName and self._config.initiator_name:
                    request.InitiatorName = self._config.initiator_name
        validate_b2c_request(request)
        result = self._post("B2C", to_wire_dict(request))
        return parse_typed(B2CResponse, result)


class B2BService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def top_up(self, request: B2CAccountTopUpRequest | dict[str, Any]) -> B2CAccountTopUpResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = B2CAccountTopUpRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        result = self._post("B2C_ACCOUNT_TOP_UP", to_wire_dict(request))
        return parse_typed(B2CAccountTopUpResponse, result)


class ReversalService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def reverse(self, request: ReversalRequest | dict[str, Any]) -> ReversalResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = ReversalRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        _validate_amount(request.Amount)
        result = self._post("REVERSAL", to_wire_dict(request))
        return parse_typed(ReversalResponse, result)


class TransactionStatusService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def query(
        self,
        request: TransactionStatusRequest | dict[str,
        Any]
    ) -> TransactionStatusResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            data = request
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
            data = to_wire_dict(request)
        # Rebuild from serialized data so post-construction mutation and
        # model_copy/model_construct cannot bypass exactly-one validation.
        request = TransactionStatusRequest(**data)
        result = self._post("TRANSACTION_STATUS", to_wire_dict(request))
        return parse_typed(TransactionStatusResponse, result)


# Plain decimal grammar shared with the TypeScript parser: optional leading
# minus, digits, optional fractional part. Exponent notation, surrounding
# whitespace, and a leading plus are rejected so both SDKs accept the same
# callback values (FR-06, AC-10).
_BALANCE_DECIMAL = re.compile(r"-?\d+(?:\.\d+)?")


class AccountBalanceService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def query(self, request: AccountBalanceRequest | dict[str, Any]) -> AccountBalanceResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = AccountBalanceRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        result = self._post("ACCOUNT_BALANCE", to_wire_dict(request))
        return parse_typed(AccountBalanceResponse, result)

    @staticmethod
    def parse_balance_string(balance_str: str) -> AccountBalanceResult:
        result = AccountBalanceResult()
        for index, account in enumerate(balance_str.split("&")):
            parts = account.split("|")
            # The documented record has exactly six fields:
            # name|currency|available|uncleared|reserved|unmapped. Anything
            # shorter would silently drop money fields, so reject it instead of
            # parsing a partial record (FR-06, AC-10, AC-46).
            if len(parts) != 6:
                raise ValidationError(
                    "Malformed account balance record "
                    f"{index}: expected 6 pipe-separated fields, got {len(parts)}"
                )
            amounts = parts[2:6]
            if any(_BALANCE_DECIMAL.fullmatch(value) is None for value in amounts):
                raise ValidationError(
                    f"Malformed account balance record {index}: non-decimal amount"
                )
            try:
                info = AccountInfo(
                    accountName=parts[0],
                    currency=parts[1],
                    availableBalance=_parse_decimal(amounts[0]),
                    unclearedFunds=_parse_decimal(amounts[1]),
                    reservedFunds=_parse_decimal(amounts[2]),
                    unmappedValue=_parse_decimal(amounts[3]),
                )
            except ValueError as exc:
                raise ValidationError(
                    f"Malformed account balance record {index}: non-decimal amount"
                ) from exc
            name = info.accountName.lower().replace(" ", "")
            if "working" in name:
                result.workingAccount = info
            elif "utility" in name:
                result.utilityAccount = info
            elif "charge" in name:
                result.chargesPaidAccount = info
            elif "settlement" in name:
                result.organizationSettlementAccount = info
            elif "float" in name:
                result.floatAccount = info
        return result

    @staticmethod
    def parse_callback(payload: dict[str, Any] | MpesaResult) -> dict[str, Any]:
        if isinstance(payload, MpesaResult):
            result = payload.Result
        else:
            raw_result = payload.get("Result") if isinstance(payload, dict) else None
            if not isinstance(raw_result, dict):
                raise ValidationError(
                    "Account balance callback payload must contain a Result object"
                )
            result = parse_typed(
                ResultDetail, raw_result, label="account balance callback"
            )
        details: dict[str, Any] = {}
        if result.ResultParameters:
            for param in result.ResultParameters.ResultParameter:
                if param.Key and isinstance(param.Value, (str, int, float)):
                    details[param.Key] = param.Value
        balance_str = details.get("AccountBalance")
        return {
            "success": result.ResultCode == 0,
            "resultCode": result.ResultCode,
            "resultDescription": result.ResultDesc,
            "balances": (
            AccountBalanceService.parse_balance_string(balance_str) if balance_str else None
        ),
        }


class DynamicQRService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def generate(self, request: DynamicQRRequest | dict[str, Any]) -> DynamicQRResponse:
        if isinstance(request, dict):
            request = DynamicQRRequest(**request)
        result = self._post("DYNAMIC_QR", to_wire_dict(request))
        return parse_typed(DynamicQRResponse, result)


class BusinessGoodsService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def buy_goods(self, request: BusinessBuyGoodsRequest | dict[str, Any]) -> BusinessGoodsResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = BusinessBuyGoodsRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        result = self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)

    def pay_bill(self, request: BusinessPayBillRequest | dict[str, Any]) -> BusinessGoodsResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = BusinessPayBillRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        result = self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)


class QueryOrgInfoService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def query(self, request: QueryOrgInfoRequest | dict[str, Any]) -> QueryOrgInfoResponse:
        if isinstance(request, dict):
            request = QueryOrgInfoRequest(**request)
        result = self._post("QUERY_ORG_INFO", to_wire_dict(request))
        return parse_typed(QueryOrgInfoResponse, result)


class IMSIService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def query(self, request: IMSIRequest | dict[str, Any]) -> IMSIResponse:
        if isinstance(request, dict):
            request = IMSIRequest(**request)
        result = self._post("IMSI", to_wire_dict(request))
        return parse_typed(IMSIResponse, result)

class IMSIV2Service:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def query(self, request: IMSIV2Request | dict[str, Any]) -> IMSIV2Response:
        if isinstance(request, dict):
            request = IMSIV2Request(**request)
        result = self._post("IMSI_V2", to_wire_dict(request))
        return parse_typed(IMSIV2Response, result)


class IoTSIMService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def manage(self, request: IoTSIMRequest | dict[str, Any]) -> IoTSIMResponse:
        if isinstance(request, dict):
            request = IoTSIMRequest(**request)
        result = self._post("IOT_MANAGE", to_wire_dict(request))
        return parse_typed(IoTSIMResponse, result)

    def get_all_sims(self, request: IoTAllSIMsRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTAllSIMsRequest(**request)
        return self._post("IOT_ALLSIMS", to_wire_dict(request))

    def query_life_cycle_status(
        self,
        request: IoTQueryLifeCycleRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTQueryLifeCycleRequest(**request)
        return self._post("IOT_QUERY_LIFECYCLE", to_wire_dict(request))

    def query_customer_info(
        self,
        request: IoTQueryCustomerInfoRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTQueryCustomerInfoRequest(**request)
        return self._post("IOT_QUERY_CUSTOMER_INFO", to_wire_dict(request))

    def activate_sim(self, request: IoTSIMActivationRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTSIMActivationRequest(**request)
        return self._post("IOT_SIM_ACTIVATION", to_wire_dict(request))

    def get_activation_trends(
        self,
        request: IoTActivationTrendsRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTActivationTrendsRequest(**request)
        return self._post("IOT_ACTIVATION_TRENDS", to_wire_dict(request))

    def rename_asset(self, request: IoTRenameAssetRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTRenameAssetRequest(**request)
        return self._post("IOT_RENAME_ASSET", to_wire_dict(request))

    def suspend_unsuspend(
        self,
        request: IoTSuspendUnsuspendRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTSuspendUnsuspendRequest(**request)
        return self._post("IOT_SUSPEND_UNSUSPEND", to_wire_dict(request))

    def search_messages(self, request: IoTSearchMessagesRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTSearchMessagesRequest(**request)
        return self._post("IOT_SEARCH_MESSAGES", to_wire_dict(request))

    def filter_messages(self, request: IoTFilterMessagesRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTFilterMessagesRequest(**request)
        return self._post("IOT_FILTER_MESSAGES", to_wire_dict(request))

    def delete_message_thread(
        self,
        request: IoTDeleteThreadRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTDeleteThreadRequest(**request)
        return self._post("IOT_DELETE_THREAD", to_wire_dict(request))

    def get_all_messages(self, request: IoTAllMessagesRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTAllMessagesRequest(**request)
        return self._post("IOT_ALL_MESSAGES", to_wire_dict(request))

    def send_single_message(
        self,
        request: IoTSendSingleMessageRequest | dict[str,
        Any]
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTSendSingleMessageRequest(**request)
        return self._post("IOT_SEND_SINGLE_MESSAGE", to_wire_dict(request))

    def delete_message(self, request: IoTDeleteMessageRequest | dict[str, Any]) -> dict[str, Any]:
        if isinstance(request, dict):
            request = IoTDeleteMessageRequest(**request)
        return self._post("IOT_DELETE_MESSAGE", to_wire_dict(request))


class B2PochiService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def send(self, request: B2PochiRequest | dict[str, Any]) -> B2PochiResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("InitiatorName", self._config.initiator_name)
            request = B2PochiRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.InitiatorName and self._config.initiator_name:
                    request.InitiatorName = self._config.initiator_name
        _validate_amount(request.Amount)
        _validate_phone(request.PartyB, "PartyB")
        result = self._post("B2POCHI", to_wire_dict(request))
        return parse_typed(B2PochiResponse, result)


class LipaNaBongaService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def calculate(
        self, request: LipaNaBongaCalculateRequest | dict[str, Any]
    ) -> LipaNaBongaCalculateResponse:
        if isinstance(request, dict):
            request = LipaNaBongaCalculateRequest(**request)
        result = self._post("LIPA_NA_BONGA_CALCULATE", to_wire_dict(request))
        return parse_typed(LipaNaBongaCalculateResponse, result)

    def redeem(
        self,
        request: LipaNaBongaRedeemRequest | dict[str,
        Any]
    ) -> LipaNaBongaRedeemResponse:
        if isinstance(request, dict):
            request = LipaNaBongaRedeemRequest(**request)
        result = self._post("LIPA_NA_BONGA_REDEEM", to_wire_dict(request))
        return parse_typed(LipaNaBongaRedeemResponse, result)


class PullTransactionsService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def register(
        self, request: PullTransactionsRegisterRequest | dict[str, Any]
    ) -> PullTransactionsRegisterResponse:
        if isinstance(request, dict):
            request = PullTransactionsRegisterRequest(**request)
        result = self._post("PULL_TRANSACTIONS_REGISTER", to_wire_dict(request))
        return parse_typed(PullTransactionsRegisterResponse, result)

    def query(
        self,
        request: PullTransactionsQueryRequest | dict[str,
        Any]
    ) -> PullTransactionsQueryResponse:
        if isinstance(request, dict):
            request = PullTransactionsQueryRequest(**request)
        result = self._post("PULL_TRANSACTIONS_QUERY", to_wire_dict(request))
        return parse_typed(PullTransactionsQueryResponse, result)


class SwapService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def query(self, request: SwapRequest | dict[str, Any]) -> SwapResponse:
        if isinstance(request, dict):
            request = SwapRequest(**request)
        result = self._post("SWAP", to_wire_dict(request))
        return parse_typed(SwapResponse, result)


class BillManagerService:
    def __init__(self, post: PostFn, app_key: str | None = None) -> None:
        self._post = post
        self._app_key = app_key

    def _post_bill_manager(
        self, endpoint_key: str, data: dict[str, Any] | list[Any]
    ) -> dict[str, Any]:
        # Header is resolved first so a missing key fails before any network
        # attempt (FR-05, AC-09).
        headers = bill_manager_headers(self._app_key)
        return self._post(endpoint_key, data, headers=headers)

    def opt_in(self, request: BillManagerOptInRequest | dict[str, Any]) -> BillManagerOptInResponse:
        if isinstance(request, dict):
            request = BillManagerOptInRequest(**request)
        result = self._post_bill_manager("BILL_MANAGER_OPTIN", to_wire_dict(request))
        return parse_typed(BillManagerOptInResponse, result)

    def send_single_invoice(
        self, request: BillManagerSingleInvoiceRequest | dict[str, Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerSingleInvoiceRequest(**request)
        result = self._post_bill_manager(
            "BILL_MANAGER_SINGLE_INVOICE", to_wire_dict(request)
        )
        return parse_typed(BillManagerResponse, result)

    def send_bulk_invoice(
        self, request: BillManagerBulkInvoiceRequest | dict[str, Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerBulkInvoiceRequest(**request)
        payload = [to_wire_dict(invoice) for invoice in request.invoices]
        result = self._post_bill_manager("BILL_MANAGER_BULK_INVOICE", payload)
        return parse_typed(BillManagerResponse, result)

    def reconciliation(
        self, request: BillManagerReconciliationRequest | dict[str, Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerReconciliationRequest(**request)
        result = self._post_bill_manager(
            "BILL_MANAGER_RECONCILIATION", to_wire_dict(request)
        )
        return parse_typed(BillManagerResponse, result)

    def cancel_single_invoice(
        self, request: BillManagerCancelSingleRequest | dict[str, Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerCancelSingleRequest(**request)
        result = self._post_bill_manager(
            "BILL_MANAGER_CANCEL_SINGLE", to_wire_dict(request)
        )
        return parse_typed(BillManagerResponse, result)

    def cancel_bulk_invoices(
        self, request: BillManagerCancelBulkRequest | dict[str, Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerCancelBulkRequest(**request)
        result = self._post_bill_manager(
            "BILL_MANAGER_CANCEL_BULK", request.externalReferences
        )
        return parse_typed(BillManagerResponse, result)

    def change_opt_in(
        self,
        request: BillManagerChangeOptInRequest | dict[str,
        Any]
    ) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerChangeOptInRequest(**request)
        result = self._post_bill_manager(
            "BILL_MANAGER_CHANGE_OPTIN", to_wire_dict(request)
        )
        return parse_typed(BillManagerResponse, result)


class B2BExpressService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def send(self, request: B2BExpressRequest | dict[str, Any]) -> B2BExpressResponse:
        if isinstance(request, dict):
            request = B2BExpressRequest(**request)
        result = self._post("B2B_EXPRESS", to_wire_dict(request))
        return parse_typed(B2BExpressResponse, result)

    @staticmethod
    def parse_callback(payload: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise ValidationError("B2B Express callback payload must be a JSON object")
        code = payload.get("resultCode")
        if code is None or isinstance(code, (dict, list)):
            raise ValidationError(
                "B2B Express resultCode must be a scalar value"
            )
        # Normalize string and numeric zero to success; any other scalar is a
        # failure. Non-scalar codes are rejected above (FR-15, AC-20).
        if isinstance(code, (int, float)) and not isinstance(code, bool) and code == 0:
            normalized = "0"
        else:
            normalized = str(code)
        return {
            "success": normalized == "0",
            "resultCode": normalized,
            "resultDescription": payload.get("resultDesc"),
            "requestId": payload.get("requestId"),
            "transactionId": payload.get("transactionId"),
            "amount": payload.get("amount"),
            "status": payload.get("status"),
            "resultType": payload.get("resultType"),
            "conversationID": payload.get("conversationID"),
            "paymentReference": payload.get("paymentReference"),
        }


class RatibaService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def create_standing_order(self, request: RatibaRequest | dict[str, Any]) -> RatibaResponse:
        if isinstance(request, dict):
            request = RatibaRequest(**request)
        result = self._post("RATIBA", to_wire_dict(request))
        return parse_typed(RatibaResponse, result)


class TaxRemittanceService:
    def __init__(self, post: PostFn, config: MpesaConfig | None = None) -> None:
        self._post = post
        self._config = config

    def remit(self, request: TaxRemittanceRequest | dict[str, Any]) -> TaxRemittanceResponse:
        if isinstance(request, dict):
            if self._config:
                request.setdefault("SecurityCredential", self._config.security_credential)
                request.setdefault("Initiator", self._config.initiator_name)
            request = TaxRemittanceRequest(**request)
        else:
            if self._config:
                if not request.SecurityCredential and self._config.security_credential:
                    request.SecurityCredential = self._config.security_credential
                if not request.Initiator and self._config.initiator_name:
                    request.Initiator = self._config.initiator_name
        result = self._post("TAX_REMITTANCE", to_wire_dict(request))
        return parse_typed(TaxRemittanceResponse, result)


class MobileCenterService:
    def __init__(self, post: PostFn, get: GetFn) -> None:
        self._post = post
        self._get = get

    def fetch_offers(
        self, request: MobileCenterFetchOffersRequest | dict[str, Any]
    ) -> MobileCenterFetchOffersResponse:
        if isinstance(request, dict):
            request = MobileCenterFetchOffersRequest(**request)
        result = self._get(
            "MOBILE_CENTER_FETCH_OFFERS", {"msisdn": request.msisdn}
        )
        return parse_typed(MobileCenterFetchOffersResponse, result)

    def purchase(
        self, request: MobileCenterPurchaseRequest | dict[str, Any]
    ) -> MobileCenterPurchaseResponse:
        if isinstance(request, dict):
            request = MobileCenterPurchaseRequest(**request)
        result = self._post("MOBILE_CENTER_PURCHASE", to_wire_dict(request))
        return parse_typed(MobileCenterPurchaseResponse, result)

    def check_status(
        self, request: MobileCenterStatusRequest | dict[str, Any]
    ) -> MobileCenterStatusResponse:
        if isinstance(request, dict):
            request = MobileCenterStatusRequest(**request)
        result = self._get(
            "MOBILE_CENTER_STATUS",
            {"id": request.id, "serviceAccountId": request.serviceAccountId},
        )
        return parse_typed(MobileCenterStatusResponse, result)


class AgeOnNetworkService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def query(self, request: AgeOnNetworkRequest | dict[str, Any]) -> AgeOnNetworkResponse:
        if isinstance(request, dict):
            request = AgeOnNetworkRequest(**request)
        result = self._post("AGE_ON_NETWORK", to_wire_dict(request))
        return parse_typed(AgeOnNetworkResponse, result)


class MobileNumberValidationService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def validate(
        self, request: MobileNumberValidationRequest | dict[str, Any]
    ) -> MobileNumberValidationResponse:
        if isinstance(request, dict):
            request = MobileNumberValidationRequest(**request)
        result = self._post("MOBILE_NUMBER_VALIDATION", to_wire_dict(request))
        return parse_typed(MobileNumberValidationResponse, result)


class B2CHakikishaService:
    def __init__(self, post: PostFn) -> None:
        self._post = post

    def validate(
        self, request: B2CHakikishaRequest | dict[str, Any]
    ) -> B2CHakikishaResponse:
        if isinstance(request, dict):
            request = B2CHakikishaRequest(**request)
        if not request.header.requestID:
            request.header.requestID = str(uuid.uuid4())
        if not request.header.timestamp:
            request.header.timestamp = str(int(time.time()))
        _validate_phone(request.body.msisdn, "msisdn")
        _validate_shortcode(request.body.shortcode, "shortcode")
        result = self._post("B2C_HAKIKISHA", to_wire_dict(request))
        return parse_typed(B2CHakikishaResponse, result)


class C2BHakikishaHandler:
    """Framework-agnostic receiver-side handler for the C2B Hakikisha API.

    Safaricom generates an access token using Basic Authentication against the
    partner's token endpoint, then calls the partner's validation endpoint with
    a Bearer token and ``{requestId, timestamp, accountNumber, shortcode}`` to
    resolve the registered account name before a C2B payment completes.

    This class implements that receiver contract without depending on any web
    framework: ``token_endpoint`` and ``validation_endpoint`` return
    ``(payload, status_code)`` tuples that callers can adapt to their own
    routing layer. Subclass or pass a callback to ``resolve_account_name`` to
    look up account names from the partner's registry.
    """

    def __init__(
        self,
        username: str,
        password: str,
        resolve_account_name: Callable[[str, str], str | None] | None = None,
        token_ttl: int = 3599,
        *,
        clients: Mapping[str, str] | None = None,
        max_tokens: int = 1024,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if max_tokens < 1:
            raise ValueError("max_tokens must be at least 1")
        self._clients: dict[str, str] = dict(clients or {})
        if username:
            self._clients[username] = password
        self._resolve_account_name = resolve_account_name
        self._token_ttl = token_ttl
        self._max_tokens = max_tokens
        self._clock = clock or time.time
        # Bounded map keyed by client identity. `OrderedDict` insertion order is
        # the eviction order, so eviction is deterministic (oldest first).
        self._tokens: OrderedDict[str, tuple[str, float]] = OrderedDict()

    # -- token endpoint ---------------------------------------------------

    def _purge_expired(self, now: float) -> None:
        expired = [
            identity
            for identity, (_, expires_at) in self._tokens.items()
            if now >= expires_at
        ]
        for identity in expired:
            del self._tokens[identity]

    def _issue_token(self, identity: str) -> str:
        now = self._clock()
        self._purge_expired(now)
        token = secrets.token_urlsafe(32)
        self._tokens[identity] = (token, now + self._token_ttl)
        # Re-issuing refreshes the identity's position so only genuinely old
        # entries are evicted when the configured bound is exceeded.
        self._tokens.move_to_end(identity)
        while len(self._tokens) > self._max_tokens:
            self._tokens.popitem(last=False)
        return token

    def token_endpoint(
        self, authorization: str | None, grant_type: str | None = None
    ) -> tuple[dict[str, Any], int]:
        if grant_type and grant_type != "client_credentials":
            return (
                {"error": "unsupported_grant_type", "errorMessage": "Unsupported grant type."},
                400,
            )
        if authorization is None or not authorization.startswith("Basic "):
            return (
                {
                    "error": "unauthorized",
                    "errorMessage": (
                        "Missing or malformed Authorization header. "
                        "Expected Basic authentication."
                    ),
                },
                401,
            )
        try:
            decoded = base64.b64decode(authorization[len("Basic "):], validate=True).decode("utf-8")
            if ":" not in decoded:
                raise ValueError("Malformed Basic credentials: missing ':' separator.")
            username, _, password = decoded.partition(":")
        except Exception:
            return (
                {"error": "unauthorized", "errorMessage": "Invalid Basic credentials."},
                401,
            )
        expected_password = self._clients.get(username)
        if expected_password is None or not secrets.compare_digest(
            password, expected_password
        ):
            return (
                {"error": "unauthorized", "errorMessage": "Invalid credentials."},
                401,
            )
        return (
            {"access_token": self._issue_token(username), "expires_in": self._token_ttl},
            200,
        )

    def is_token_valid(self, token: str, client: str | None = None) -> bool:
        if not token:
            return False
        now = self._clock()
        self._purge_expired(now)
        valid = False
        # Compare against every live entry without early exit so the comparison
        # cost does not depend on which (if any) entry matches.
        for identity, (issued, expires_at) in list(self._tokens.items()):
            if client is not None and identity != client:
                continue
            matched = secrets.compare_digest(issued, token)
            valid = valid or (matched and now < expires_at)
        return valid

    # -- validation endpoint ----------------------------------------------

    def resolve_account_name(self, account_number: str, shortcode: str) -> str | None:
        """Resolve the account name for an account number.

        Override this method in a subclass or pass a callable to the
        constructor. Returning ``None`` makes ``validation_endpoint`` answer
        ``400 Invalid account number``.
        """
        if self._resolve_account_name is not None:
            return self._resolve_account_name(account_number, shortcode)
        return None

    def validation_endpoint(
        self, authorization: str | None, payload: dict[str, Any]
    ) -> tuple[dict[str, Any], int]:
        if not isinstance(payload, dict):
            return (
                {
                    "requestId": "",
                    "errorMessage": "Missing or malformed required fields in the request.",
                },
                422,
            )
        if authorization is None or not authorization.startswith("Bearer "):
            return (
                {
                    "requestId": str(payload.get("requestId", "")),
                    "errorMessage": "Missing or invalid access token.",
                },
                401,
            )
        if not self.is_token_valid(authorization[len("Bearer "):]):
            return (
                {
                    "requestId": str(payload.get("requestId", "")),
                    "errorMessage": "Invalid access token.",
                },
                401,
            )
        try:
            request = C2BHakikishaRequest(**payload)
        except Exception:
            return (
                {
                    "requestId": str(payload.get("requestId", "")),
                    "errorMessage": "Missing or malformed required fields in the request.",
                },
                422,
            )
        account_name = self.resolve_account_name(request.accountNumber, request.shortcode)
        if not account_name:
            return (
                {
                    "requestId": request.requestId,
                    "errorMessage": "Invalid account number",
                },
                400,
            )
        return (
            {
                "requestId": request.requestId,
                "timestamp": request.timestamp,
                "accountName": account_name,
                "accountNumber": request.accountNumber,
                "shortcode": request.shortcode,
            },
            200,
        )

    @staticmethod
    def build_response(
        request_id: str,
        account_name: str,
        account_number: str,
        shortcode: str,
        timestamp: str | int | None = None,
    ) -> C2BHakikishaResponse:
        if timestamp is None:
            timestamp = int(time.time())
        return C2BHakikishaResponse(
            requestId=request_id,
            timestamp=timestamp,
            accountName=account_name,
            accountNumber=account_number,
            shortcode=shortcode,
        )


__all__ = [
    "STKPushService",
    "C2BService",
    "B2CService",
    "B2BService",
    "ReversalService",
    "TransactionStatusService",
    "AccountBalanceService",
    "DynamicQRService",
    "BusinessGoodsService",
    "QueryOrgInfoService",
    "IMSIService",
    "IMSIV2Service",
    "IoTSIMService",
    "B2PochiService",
    "LipaNaBongaService",
    "PullTransactionsService",
    "SwapService",
    "BillManagerService",
    "B2BExpressService",
    "RatibaService",
    "TaxRemittanceService",
    "MobileCenterService",
    "AgeOnNetworkService",
    "MobileNumberValidationService",
    "B2CHakikishaService",
    "C2BHakikishaHandler",
]
