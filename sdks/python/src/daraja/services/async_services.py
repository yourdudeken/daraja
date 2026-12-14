"""Async mirrors of the documented synchronous services.

Every adapter delegates to the matching ``AsyncMpesa`` direct operation (or to
the client's async ``_post`` for multi-endpoint services) so the async accessor
and the direct method share exactly one validation and serialization path
(FR-10, AC-14). Requests accept the same typed model or plain ``dict`` as the
direct methods.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from daraja.models import (
    AccountBalanceResponse,
    AccountBalanceResult,
    AgeOnNetworkResponse,
    B2BExpressResponse,
    B2CAccountTopUpResponse,
    B2CHakikishaResponse,
    B2CResponse,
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
    BusinessGoodsResponse,
    C2BResponse,
    DynamicQRResponse,
    IMSIResponse,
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
    IoTSIMResponse,
    IoTSuspendUnsuspendRequest,
    LipaNaBongaCalculateResponse,
    LipaNaBongaRedeemResponse,
    MobileCenterFetchOffersResponse,
    MobileCenterPurchaseResponse,
    MobileCenterStatusResponse,
    MobileNumberValidationResponse,
    PullTransactionsQueryResponse,
    PullTransactionsRegisterResponse,
    QueryOrgInfoResponse,
    RatibaResponse,
    ReversalResponse,
    STKPushResponse,
    STKQueryResponse,
    SwapResponse,
    TaxRemittanceResponse,
    TransactionStatusResponse,
    parse_typed,
    to_wire_dict,
)
from daraja.services import AccountBalanceService, bill_manager_headers

if TYPE_CHECKING:
    from daraja.client.async_client import AsyncMpesa


class _AsyncService:
    """Base for async service adapters bound to one ``AsyncMpesa``."""

    def __init__(self, client: AsyncMpesa) -> None:
        self._client = client


class AsyncSTKPushService(_AsyncService):
    async def initiate(self, request: Any) -> STKPushResponse:
        return await self._client.stk_push(request)

    async def query(self, request: Any) -> STKQueryResponse:
        return await self._client.stk_query(request)


class AsyncC2BService(_AsyncService):
    async def register_url(self, request: Any) -> C2BResponse:
        return await self._client.c2b_register_url(request)

    async def simulate(self, request: Any) -> C2BResponse:
        return await self._client.c2b_simulate(request)


class AsyncB2CService(_AsyncService):
    async def send(self, request: Any) -> B2CResponse:
        return await self._client.b2c(request)


class AsyncB2BService(_AsyncService):
    async def top_up(self, request: Any) -> B2CAccountTopUpResponse:
        return await self._client.b2c_account_top_up(request)


class AsyncReversalService(_AsyncService):
    async def reverse(self, request: Any) -> ReversalResponse:
        return await self._client.reversal(request)


class AsyncTransactionStatusService(_AsyncService):
    async def query(self, request: Any) -> TransactionStatusResponse:
        return await self._client.transaction_status(request)


class AsyncAccountBalanceService(_AsyncService):
    async def query(self, request: Any) -> AccountBalanceResponse:
        return await self._client.account_balance(request)

    @staticmethod
    def parse_balance_string(value: str) -> AccountBalanceResult:
        return AccountBalanceService.parse_balance_string(value)

    @staticmethod
    def parse_callback(payload: dict[str, Any]) -> dict[str, Any]:
        return AccountBalanceService.parse_callback(payload)


class AsyncDynamicQRService(_AsyncService):
    async def generate(self, request: Any) -> DynamicQRResponse:
        return await self._client.dynamic_qr(request)


class AsyncBusinessGoodsService(_AsyncService):
    async def buy_goods(self, request: Any) -> BusinessGoodsResponse:
        return await self._client.business_buy_goods(request)

    async def pay_bill(self, request: Any) -> BusinessGoodsResponse:
        return await self._client.business_pay_bill(request)


class AsyncQueryOrgInfoService(_AsyncService):
    async def query(self, request: Any) -> QueryOrgInfoResponse:
        return await self._client.query_org_info(request)


class AsyncIMSIService(_AsyncService):
    async def query(self, request: Any) -> IMSIResponse:
        return await self._client.imsi_query(request)


class AsyncIMSIV2Service(_AsyncService):
    async def query(self, request: Any) -> IMSIV2Response:
        return await self._client.imsi_v2_query(request)


class AsyncIoTSIMService(_AsyncService):
    async def manage(self, request: Any) -> IoTSIMResponse:
        return await self._client.iot_manage(request)

    async def _post(
        self, endpoint_key: str, request: Any, model: type
    ) -> dict[str, Any]:
        if isinstance(request, dict):
            request = model(**request)
        return await self._client._post(endpoint_key, to_wire_dict(request))

    async def get_all_sims(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_ALLSIMS", request, IoTAllSIMsRequest)

    async def query_life_cycle_status(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_QUERY_LIFECYCLE", request, IoTQueryLifeCycleRequest)

    async def query_customer_info(self, request: Any) -> dict[str, Any]:
        return await self._post(
            "IOT_QUERY_CUSTOMER_INFO", request, IoTQueryCustomerInfoRequest
        )

    async def activate_sim(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_SIM_ACTIVATION", request, IoTSIMActivationRequest)

    async def get_activation_trends(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_ACTIVATION_TRENDS", request, IoTActivationTrendsRequest)

    async def rename_asset(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_RENAME_ASSET", request, IoTRenameAssetRequest)

    async def suspend_unsuspend(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_SUSPEND_UNSUSPEND", request, IoTSuspendUnsuspendRequest)

    async def search_messages(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_SEARCH_MESSAGES", request, IoTSearchMessagesRequest)

    async def filter_messages(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_FILTER_MESSAGES", request, IoTFilterMessagesRequest)

    async def delete_message_thread(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_DELETE_THREAD", request, IoTDeleteThreadRequest)

    async def get_all_messages(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_ALL_MESSAGES", request, IoTAllMessagesRequest)

    async def send_single_message(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_SEND_SINGLE_MESSAGE", request, IoTSendSingleMessageRequest)

    async def delete_message(self, request: Any) -> dict[str, Any]:
        return await self._post("IOT_DELETE_MESSAGE", request, IoTDeleteMessageRequest)


class AsyncB2PochiService(_AsyncService):
    async def send(self, request: Any) -> B2PochiResponse:
        return await self._client.b2pochi(request)


class AsyncLipaNaBongaService(_AsyncService):
    async def calculate(self, request: Any) -> LipaNaBongaCalculateResponse:
        return await self._client.lipa_na_bonga_calculate(request)

    async def redeem(self, request: Any) -> LipaNaBongaRedeemResponse:
        return await self._client.lipa_na_bonga_redeem(request)


class AsyncPullTransactionsService(_AsyncService):
    async def register(self, request: Any) -> PullTransactionsRegisterResponse:
        return await self._client.pull_transactions_register(request)

    async def query(self, request: Any) -> PullTransactionsQueryResponse:
        return await self._client.pull_transactions_query(request)


class AsyncSwapService(_AsyncService):
    async def query(self, request: Any) -> SwapResponse:
        return await self._client.swap(request)


class AsyncBillManagerService(_AsyncService):
    async def _post(self, endpoint_key: str, data: Any) -> dict[str, Any]:
        headers = bill_manager_headers(self._client._config.bill_manager_app_key)
        return await self._client._post(endpoint_key, data, headers=headers)

    async def opt_in(self, request: Any) -> BillManagerOptInResponse:
        if isinstance(request, dict):
            request = BillManagerOptInRequest(**request)
        result = await self._post("BILL_MANAGER_OPTIN", to_wire_dict(request))
        return parse_typed(BillManagerOptInResponse, result)

    async def send_single_invoice(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerSingleInvoiceRequest(**request)
        result = await self._post("BILL_MANAGER_SINGLE_INVOICE", to_wire_dict(request))
        return parse_typed(BillManagerResponse, result)

    async def send_bulk_invoice(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerBulkInvoiceRequest(**request)
        payload = [to_wire_dict(invoice) for invoice in request.invoices]
        result = await self._post("BILL_MANAGER_BULK_INVOICE", payload)
        return parse_typed(BillManagerResponse, result)

    async def reconciliation(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerReconciliationRequest(**request)
        result = await self._post("BILL_MANAGER_RECONCILIATION", to_wire_dict(request))
        return parse_typed(BillManagerResponse, result)

    async def cancel_single_invoice(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerCancelSingleRequest(**request)
        result = await self._post("BILL_MANAGER_CANCEL_SINGLE", to_wire_dict(request))
        return parse_typed(BillManagerResponse, result)

    async def cancel_bulk_invoices(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerCancelBulkRequest(**request)
        result = await self._post("BILL_MANAGER_CANCEL_BULK", request.externalReferences)
        return parse_typed(BillManagerResponse, result)

    async def change_opt_in(self, request: Any) -> BillManagerResponse:
        if isinstance(request, dict):
            request = BillManagerChangeOptInRequest(**request)
        result = await self._post("BILL_MANAGER_CHANGE_OPTIN", to_wire_dict(request))
        return parse_typed(BillManagerResponse, result)


class AsyncB2BExpressService(_AsyncService):
    async def send(self, request: Any) -> B2BExpressResponse:
        return await self._client.b2b_express(request)

    @staticmethod
    def parse_callback(payload: dict[str, Any]) -> dict[str, Any]:
        from daraja.services import B2BExpressService

        return B2BExpressService.parse_callback(payload)


class AsyncRatibaService(_AsyncService):
    async def create_standing_order(self, request: Any) -> RatibaResponse:
        return await self._client.ratiba(request)


class AsyncTaxRemittanceService(_AsyncService):
    async def remit(self, request: Any) -> TaxRemittanceResponse:
        return await self._client.tax_remittance(request)


class AsyncMobileCenterService(_AsyncService):
    async def fetch_offers(self, request: Any) -> MobileCenterFetchOffersResponse:
        return await self._client.mobile_center_fetch_offers(request)

    async def purchase(self, request: Any) -> MobileCenterPurchaseResponse:
        return await self._client.mobile_center_purchase(request)

    async def check_status(self, request: Any) -> MobileCenterStatusResponse:
        return await self._client.mobile_center_status(request)


class AsyncAgeOnNetworkService(_AsyncService):
    async def query(self, request: Any) -> AgeOnNetworkResponse:
        return await self._client.age_on_network(request)


class AsyncMobileNumberValidationService(_AsyncService):
    async def validate(self, request: Any) -> MobileNumberValidationResponse:
        return await self._client.mobile_number_validation(request)


class AsyncB2CHakikishaService(_AsyncService):
    async def validate(self, request: Any) -> B2CHakikishaResponse:
        return await self._client.b2c_hakikisha(request)
