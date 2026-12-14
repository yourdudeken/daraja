"""Tests for the async Mpesa client: wrapper methods, token manager, and lifecycle."""

import asyncio
import logging
import time

import httpx
import pytest
import respx
from pydantic import ValidationError as PydanticValidationError

import daraja.client.async_client as async_module
from daraja.client.async_client import AsyncMpesa
from daraja.environment import SANDBOX_BASE_URL
from daraja.models import (
    B2CRequest,
    B2PochiRequest,
    BusinessPayBillRequest,
    MpesaConfig,
    TaxRemittanceRequest,
)
from daraja.utils.token_cache import InMemorySharedTokenCache

_BIZ_RESPONSE = {
    "OriginatorConversationID": "oci-1",
    "ConversationID": "ci-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}


def make_config(**overrides) -> MpesaConfig:
    defaults = {
        "consumer_key": "test-key",
        "consumer_secret": "test-secret",
        "environment": "sandbox",
        "passkey": "test-passkey",
        "initiator_name": "test-initiator",
        "security_credential": "test-cred",
        "bill_manager_app_key": "test-bill-app-key",
    }
    defaults.update(overrides)
    return MpesaConfig(**defaults)


@pytest.mark.anyio
async def test_async_webhook_policy_is_wired_from_config():
    client = AsyncMpesa(
        make_config(
            verify_webhook_signature=True,
            webhook_secret="synthetic-policy-secret",
            webhook_header="x-internal-callback-check",
            webhook_algorithm="hmac-sha256",
        )
    )
    try:
        assert client.webhooks.verification_enabled is True
        assert client.webhooks.has_complete_policy is True
        assert client.webhooks.check_value_header == "x-internal-callback-check"
    finally:
        await client.close()


@pytest.mark.anyio
async def test_async_default_webhook_manager_is_fail_closed():
    client = AsyncMpesa(make_config())
    try:
        assert client.webhooks.verification_enabled is True
        assert client.webhooks.has_complete_policy is False
    finally:
        await client.close()


async def capture_post(client: AsyncMpesa, monkeypatch: pytest.MonkeyPatch, response=None):
    captured: dict = {}

    async def fake_post(endpoint_key, data, headers=None):
        captured["endpoint_key"] = endpoint_key
        captured["data"] = data
        captured["headers"] = headers
        return response or _BIZ_RESPONSE

    monkeypatch.setattr(client, "_post", fake_post)
    return captured


async def capture_get(client: AsyncMpesa, monkeypatch: pytest.MonkeyPatch, response=None):
    captured: dict = {}

    async def fake_get(endpoint_key, params):
        captured["endpoint_key"] = endpoint_key
        captured["params"] = params
        return response or _BIZ_RESPONSE

    monkeypatch.setattr(client, "_get", fake_get)
    return captured


@pytest.mark.anyio
async def test_async_business_pay_bill_injects_credentials_from_dict(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)

    req = {
        "CommandID": "BusinessPayBill",
        "Amount": 239,
        "PartyA": 123456,
        "PartyB": 572572,
        "Remarks": "OK",
        "QueueTimeOutURL": "http://example.com/timeout",
        "ResultURL": "http://example.com/result",
    }

    await client.business_pay_bill(req)

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["Initiator"] == "test-initiator"


@pytest.mark.anyio
async def test_async_business_pay_bill_injects_credentials_when_model_omits(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)

    req = BusinessPayBillRequest(
        CommandID="BusinessPayBill",
        SecurityCredential="",
        Initiator="",
        Amount=239,
        PartyA=123456,
        PartyB=572572,
        Remarks="OK",
        QueueTimeOutURL="http://example.com/timeout",
        ResultURL="http://example.com/result",
    )

    await client.business_pay_bill(req)

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["Initiator"] == "test-initiator"


@pytest.mark.anyio
async def test_async_business_buy_goods_injects_credentials(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)

    req = {
        "CommandID": "BusinessBuyGoods",
        "Amount": 239,
        "PartyA": 123456,
        "PartyB": 572572,
        "Remarks": "OK",
        "QueueTimeOutURL": "http://example.com/timeout",
        "ResultURL": "http://example.com/result",
    }

    await client.business_buy_goods(req)

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["Initiator"] == "test-initiator"


@pytest.mark.anyio
async def test_async_stk_push(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch, {
        "MerchantRequestID": "m1", "CheckoutRequestID": "c1",
        "ResponseCode": "0", "ResponseDescription": "ok", "CustomerMessage": "success",
    })
    result = await client.stk_push({
        "BusinessShortCode": 174379, "TransactionType": "CustomerPayBillOnline",
        "Amount": 1, "PartyA": 254708374149, "PartyB": 174379,
        "PhoneNumber": 254708374149, "CallBackURL": "https://e.com/cb",
        "AccountReference": "ref", "TransactionDesc": "desc",
    })
    assert result.ResponseCode == "0"
    assert captured["endpoint_key"] == "STK_PUSH"
    await client.close()


@pytest.mark.anyio
async def test_async_stk_query(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ResponseCode": "0", "ResponseDescription": "ok",
        "MerchantRequestID": "m1", "CheckoutRequestID": "c1",
        "ResultCode": "0", "ResultDesc": "success",
    })
    result = await client.stk_query({"BusinessShortCode": "174379", "CheckoutRequestID": "c1"})
    assert result.ResultCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_c2b_register_url(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.c2b_register_url({
        "ShortCode": "600984", "ResponseType": "Completed",
        "ConfirmationURL": "https://e.com/c", "ValidationURL": "https://e.com/v",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_c2b_simulate(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.c2b_simulate({
        "ShortCode": 600984, "CommandID": "CustomerPayBillOnline",
        "Amount": 1, "Msisdn": 254708374149,
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_b2c(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.b2c({
        "OriginatorConversationID": "600997_Test_32et3241ed8yu",
        "InitiatorName": "test-initiator", "SecurityCredential": "test-cred",
        "CommandID": "SalaryPayment", "Amount": 100,
        "PartyA": 600984, "PartyB": 254708374149,
        "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_rejects_missing_originator_before_post(monkeypatch):
    client = AsyncMpesa(make_config())
    calls: list[tuple[str, dict]] = []

    async def fail_if_called(endpoint_key, data):
        calls.append((endpoint_key, data))
        return _BIZ_RESPONSE

    monkeypatch.setattr(client, "_post", fail_if_called)
    with pytest.raises(PydanticValidationError):
        await client.b2c({
            "CommandID": "SalaryPayment", "Amount": 100,
            "PartyA": 600984, "PartyB": 254708374149,
            "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
    assert calls == []
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_rejects_blank_originator_before_post(monkeypatch):
    client = AsyncMpesa(make_config())
    calls: list[tuple[str, dict]] = []

    async def fail_if_called(endpoint_key, data):
        calls.append((endpoint_key, data))
        return _BIZ_RESPONSE

    monkeypatch.setattr(client, "_post", fail_if_called)
    with pytest.raises(PydanticValidationError):
        await client.b2c({
            "OriginatorConversationID": "   ",
            "CommandID": "SalaryPayment", "Amount": 100,
            "PartyA": 600984, "PartyB": 254708374149,
            "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
    assert calls == []
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_serializes_originator_once(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)
    await client.b2c({
        "OriginatorConversationID": " merchant-generated-id ",
        "CommandID": "SalaryPayment", "Amount": 100,
        "PartyA": 600984, "PartyB": 254708374149,
        "Remarks": "salary", "QueueTimeOutURL": " https://e.com/to ", "ResultURL": "https://e.com/r",
    })
    data = captured["data"]
    assert data["OriginatorConversationID"] == " merchant-generated-id "
    assert list(data.values()).count(" merchant-generated-id ") == 1
    assert data["QueueTimeOutURL"] == " https://e.com/to "
    assert "QueueTimeoutURL" not in data
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_injects_credentials_from_dict(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)
    await client.b2c({
        "OriginatorConversationID": "600997_Test_32et3241ed8yu",
        "CommandID": "SalaryPayment", "Amount": 100,
        "PartyA": 600984, "PartyB": 254708374149,
        "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert captured["data"]["InitiatorName"] == "test-initiator"
    assert captured["data"]["SecurityCredential"] == "test-cred"
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_injects_credentials_when_model_omits(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)
    request = B2CRequest(
        OriginatorConversationID="600997_Test_32et3241ed8yu",
        InitiatorName="", SecurityCredential="",
        CommandID="SalaryPayment", Amount=100,
        PartyA=600984, PartyB=254708374149,
        Remarks="salary", QueueTimeOutURL="https://e.com/to", ResultURL="https://e.com/r",
    )
    await client.b2c(request)
    assert captured["data"]["InitiatorName"] == "test-initiator"
    assert captured["data"]["SecurityCredential"] == "test-cred"
    await client.close()


@pytest.mark.anyio
async def test_async_reversal(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.reversal({
        "Initiator": "test-initiator", "SecurityCredential": "test-cred",
        "CommandID": "TransactionReversal", "TransactionID": "T1",
        "Amount": 100, "ReceiverParty": 254708374149,
        "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r", "Remarks": "rev",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_transaction_status(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.transaction_status({
        "Initiator": "test-initiator", "SecurityCredential": "test-cred",
        "CommandID": "TransactionStatusQuery", "TransactionID": "T1",
        "PartyA": 600984, "ResultURL": "https://e.com/r",
        "QueueTimeOutURL": "https://e.com/to", "Remarks": "status",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_account_balance(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.account_balance({
        "Initiator": "test-initiator", "SecurityCredential": "test-cred",
        "CommandID": "AccountBalance", "PartyA": 600984,
        "Remarks": "bal", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_dynamic_qr(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ResponseCode": "0", "RequestID": "r1",
        "ResponseDescription": "ok", "QRCode": "qr",
    })
    result = await client.dynamic_qr({
        "MerchantName": "T", "RefNo": "r", "Amount": 100, "TrxCode": "BG", "CPI": "600984",
    })
    assert result.QRCode == "qr"
    await client.close()


@pytest.mark.anyio
async def test_async_query_org_info(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ConversationID": "c1", "ResponseCode": "0", "ResponseMessage": "ok",
        "DetailedMessage": "ok", "OrganizationShortCode": "600984",
        "OrganizationName": "Org", "ChargeProfileID": "cp1",
    })
    result = await client.query_org_info({"IdentifierType": 4, "Identifier": 600984})
    assert result.OrganizationName == "Org"
    await client.close()


@pytest.mark.anyio
async def test_async_imsi_query(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "requestRefID": "r1", "responseCode": "0", "responseDesc": "ok",
        "imsi": "639002000000000", "lastSwapDate": "2024-01-01",
        "msisdnRegistrationDate": "2020-01-01", "customerNumber": "254708374149",
    })
    result = await client.imsi_query({"customerNumber": "254708374149"})
    assert result.imsi == "639002000000000"
    await client.close()


@pytest.mark.anyio
async def test_async_imsi_v2_query_uses_distinct_endpoint(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch, {
        "hashedImsi": "SYNTHETIC_HASHED_IMSI_VALUE",
    })
    result = await client.imsi_v2_query({"customerNumber": "254708374149"})
    assert result.hashedImsi == "SYNTHETIC_HASHED_IMSI_VALUE"
    assert captured["endpoint_key"] == "IMSI_V2"
    await client.close()


@pytest.mark.anyio
async def test_async_iot_manage(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ResponseCode": "0", "ResponseDescription": "ok",
        "ICCID": "iccid1", "Status": "ACTIVE",
    })
    result = await client.iot_manage({
        "InitiatorName": "init", "SecurityCredential": "cred",
        "CommandID": "ActivateIOTSIM", "ICCID": "iccid1",
    })
    assert result.Status == "ACTIVE"
    await client.close()


@pytest.mark.anyio
async def test_async_b2pochi(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.b2pochi({
        "OriginatorConversationID": "600997_Test_32et3241ed8yu",
        "InitiatorName": "test-initiator", "SecurityCredential": "test-cred",
        "CommandID": "BusinessPayToPochi", "Amount": 100,
        "PartyA": 600984, "PartyB": 254708374149,
        "Remarks": "p", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_lipa_na_bonga_calculate(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {"header": {"responseCode": 0}, "body": {}})
    result = await client.lipa_na_bonga_calculate({"points": "100"})
    assert result.header.responseCode == 0
    await client.close()


@pytest.mark.anyio
async def test_async_lipa_na_bonga_redeem(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {"header": {"responseCode": 0}, "body": {}})
    result = await client.lipa_na_bonga_redeem({
        "msisdn": "254708374149", "amount": 100, "bongaPoints": 1000,
        "conversionRate": 0.1, "shortCode": "600984", "accountNumber": "acc1",
    })
    assert result.header.responseCode == 0
    await client.close()


@pytest.mark.anyio
async def test_async_pull_transactions_register(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ResponseRefID": "r1", "ResponseStatus": "ok",
        "ShortCode": "600984", "ResponseDescription": "success",
    })
    result = await client.pull_transactions_register({
        "ShortCode": "600984", "NominatedNumber": "254708374149", "CallBackURL": "https://e.com/cb",
    })
    assert result.ResponseRefID == "r1"
    await client.close()


@pytest.mark.anyio
async def test_async_pull_transactions_query(monkeypatch):
    client = AsyncMpesa(make_config())
    captured: dict = {}

    async def fake_request(
        method, url, json_data=None, operation_name=None, headers=None
    ):
        captured["method"] = method
        captured["url"] = url
        captured["data"] = json_data
        return {"ResponseRefID": "r1", "ResponseCode": "0", "ResponseMessage": "ok", "Response": []}

    monkeypatch.setattr(client, "_request", fake_request)
    result = await client.pull_transactions_query({
        "ShortCode": "600984", "StartDate": "2024-01-01", "EndDate": "2024-01-02",
    })
    assert result.ResponseCode == "0"
    # The documented contract is POST for both pull-transactions endpoints.
    assert captured["method"] == "POST"
    assert captured["url"].endswith("/pulltransactions/v1/query")
    assert captured["data"]["ShortCode"] == "600984"
    await client.close()


@pytest.mark.anyio
async def test_async_swap(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "requestRefID": "r1", "responseCode": "0", "responseDesc": "ok",
        "lastSwapDate": "2024-01-01",
    })
    result = await client.swap({"customerNumber": "254708374149"})
    assert result.responseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_bill_manager(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {"resmsg": "ok", "rescode": "0"})
    result = await client.bill_manager({"shortcode": "600984"})
    assert result.rescode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_b2b_express(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {"code": "0", "status": "ok"})
    result = await client.b2b_express({
        "primaryShortCode": "600984", "receiverShortCode": "600000",
        "amount": "100", "paymentRef": "ref", "callbackUrl": "https://e.com/cb",
        "partnerName": "P", "RequestRefID": "r1",
    })
    assert result.code == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_b2c_account_top_up(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.b2c_account_top_up({
        "CommandID": "BusinessPayToBulk", "Amount": "100",
        "PartyA": "600984", "PartyB": "600000", "Remarks": "topup",
        "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_ratiba(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "ResponseHeader": {"responseRefID": "r1", "responseCode": "0"},
        "ResponseBody": {"responseCode": "0"},
    })
    result = await client.ratiba({
        "StandingOrderName": "Rent", "StartDate": "2024-01-01", "EndDate": "2024-12-31",
        "BusinessShortCode": "600984", "Amount": "100", "PartyA": "600984",
        "CallBackURL": "https://e.com/cb", "AccountReference": "acc1",
        "TransactionDesc": "rent", "Frequency": "MONTHLY",
    })
    assert result.ResponseHeader.responseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_tax_remittance(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch)
    result = await client.tax_remittance({
        "Amount": "100", "PartyA": "600984", "AccountReference": "acc1",
        "Remarks": "tax", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
    })
    assert result.ResponseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_mobile_center_fetch_offers(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_get(client, monkeypatch, {"id": "1", "desc": "offers", "status": "ok"})
    result = await client.mobile_center_fetch_offers({"msisdn": "254708374149"})
    assert result.id == "1"
    await client.close()


@pytest.mark.anyio
async def test_async_mobile_center_purchase(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {"header": {"responseCode": 0}})
    result = await client.mobile_center_purchase({
        "offeringId": "o1", "accountId": "a1", "price": "100",
        "resourceAmount": "10", "validity": "30", "msisdn": "254708374149", "transactionId": "t1",
    })
    assert result.header.responseCode == 0
    await client.close()


@pytest.mark.anyio
async def test_async_mobile_center_status(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_get(client, monkeypatch, {
        "responseId": "r1", "responseDesc": "ok",
        "responseStatus": "SUCCESS", "responseCreated": "2024-01-01",
    })
    result = await client.mobile_center_status({"id": "1", "serviceAccountId": "a1"})
    assert result.responseStatus == "SUCCESS"
    await client.close()


@pytest.mark.anyio
async def test_async_age_on_network(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "requestRefID": "r1", "responseCode": "0", "responseDesc": "ok",
        "msisdnRegistrationDate": "2020-01-01", "customerNumber": "254708374149",
    })
    result = await client.age_on_network({"customerNumber": "254708374149"})
    assert result.responseCode == "0"
    await client.close()


@pytest.mark.anyio
async def test_async_mobile_number_validation(monkeypatch):
    client = AsyncMpesa(make_config())
    await capture_post(client, monkeypatch, {
        "responseRefID": "r1", "responseCode": "0",
        "responseMessage": "ok", "status": "VALID",
    })
    result = await client.mobile_number_validation({
        "shortCode": "600984", "msisdn": "254708374149",
        "idType": "NATIONAL_ID", "idNumber": "12345678",
    })
    assert result.status == "VALID"
    await client.close()


@pytest.mark.anyio
async def test_async_rotate_credentials():
    client = AsyncMpesa(make_config())
    await client.rotate_credentials("new-key", "new-secret")
    assert client._config.consumer_key == "new-key"
    assert client._config.consumer_secret == "new-secret"
    await client.close()


@pytest.mark.anyio
async def test_async_context_manager():
    async with AsyncMpesa(make_config()) as client:
        assert client._client is not None
    assert client._client.is_closed


@pytest.mark.anyio
async def test_async_token_manager_shared_cache():
    cache = InMemorySharedTokenCache()
    cache.set("mpesa:token:sandbox:test-key", "cached-token", 300)
    client = AsyncMpesa(make_config(shared_token_cache=cache))
    try:
        token = await client._token_manager.get_token()
        assert token == "cached-token"
        await client._token_manager.invalidate()
        assert client._token_manager._token is None
    finally:
        await client.close()
        cache.dispose()


@pytest.mark.anyio
async def test_async_shared_cache_hit_respects_entry_expiry():
    """A hit carries its own remaining lifetime, not an assumed 5 minutes."""
    cache = InMemorySharedTokenCache()
    cache.set("mpesa:token:sandbox:test-key", "cached-token", 30)
    client = AsyncMpesa(make_config(shared_token_cache=cache))
    try:
        assert await client._token_manager.get_token() == "cached-token"
        # Expire both copies deterministically instead of racing a
        # sub-second TTL against client construction time.
        client._token_manager._expires_at = 0.0
        cache.set("mpesa:token:sandbox:test-key", "cached-token", -1)
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "fresh-token", "expires_in": 3599})
            assert await client._token_manager.get_token() == "fresh-token"
    finally:
        await client.close()
        cache.dispose()


@pytest.mark.anyio
async def test_async_shared_cache_key_includes_environment():
    """Entries written by another environment must not be reused."""
    cache = InMemorySharedTokenCache()
    cache.set("mpesa:token:production:test-key", "prod-token", 300)
    client = AsyncMpesa(make_config(environment="production", shared_token_cache=cache))
    try:
        assert await client._token_manager.get_token() == "prod-token"
        assert cache.get("mpesa:token:sandbox:test-key") is None
    finally:
        await client.close()
        cache.dispose()


@pytest.mark.anyio
async def test_async_invalidate_purges_shared_cache():
    cache = InMemorySharedTokenCache()
    cache.set("mpesa:token:sandbox:test-key", "cached-token", 300)
    client = AsyncMpesa(make_config(shared_token_cache=cache))
    try:
        assert await client._token_manager.get_token() == "cached-token"
        await client._token_manager.invalidate()
        # The discarded token must not come back out of the shared cache.
        assert cache.get("mpesa:token:sandbox:test-key") is None
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "fresh-token", "expires_in": 3599})
            assert await client._token_manager.get_token() == "fresh-token"
    finally:
        await client.close()
        cache.dispose()


@pytest.mark.anyio
async def test_async_concurrent_token_requests_coalesce_to_one_fetch():
    """N concurrent callers share a single OAuth round trip (single-flight)."""

    async def _slow_auth(request: httpx.Request) -> httpx.Response:
        # Hold the fetch open so the remaining callers arrive while it is in
        # flight; without single-flight each of them would call the endpoint.
        await asyncio.sleep(0.05)
        return httpx.Response(
            200, json={"access_token": "async-token", "expires_in": 3599}
        )

    with respx.mock:
        respx.get(
            f"{SANDBOX_BASE_URL}/oauth/v1/generate",
            params={"grant_type": "client_credentials"},
        ).mock(side_effect=_slow_auth)

        client = AsyncMpesa(make_config())
        try:
            tokens = await asyncio.gather(
                *(client._token_manager.get_token() for _ in range(8))
            )
        finally:
            await client.close()

        assert list(tokens) == ["async-token"] * 8
        assert respx.calls.call_count == 1


@pytest.mark.anyio
async def test_async_invalidate_discards_a_token_fetched_before_it():
    """A fetch superseded by invalidate() hands back its token but never caches it."""

    calls = {"count": 0}
    started = asyncio.Event()

    async def _slow_auth(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        attempt = calls["count"]
        started.set()
        await asyncio.sleep(0.05)
        return httpx.Response(
            200, json={"access_token": f"token-{attempt}", "expires_in": 3599}
        )

    with respx.mock:
        respx.get(
            f"{SANDBOX_BASE_URL}/oauth/v1/generate",
            params={"grant_type": "client_credentials"},
        ).mock(side_effect=_slow_auth)

        client = AsyncMpesa(make_config())
        try:
            task = asyncio.create_task(client._token_manager.get_token())
            # The fetch signals from inside the lock, so by the time we
            # invalidate it has already captured its generation.
            await started.wait()
            await client._token_manager.invalidate()

            # The in-flight caller still receives the token it fetched...
            assert await task == "token-1"
            assert client._token_manager._token is None
            # ...but it was not installed, so the next acquisition refetches.
            assert await client._token_manager.get_token() == "token-2"
        finally:
            await client.close()

        assert calls["count"] == 2


# --- C6.1 async credential derivation, money fields, accessors, cache policy ---


@pytest.mark.anyio
async def test_async_derives_security_credential_from_initiator_password(monkeypatch):
    """Async mirrors the sync derivation instead of leaving the credential empty."""
    calls: dict[str, str] = {}

    def fake_get_cert_path(environment: str) -> str:
        calls["environment"] = environment
        return "cert-path.cer"

    def fake_generate(password: str, cert_path: str) -> str:
        calls["password"] = password
        calls["cert_path"] = cert_path
        return "derived-credential"

    monkeypatch.setattr(async_module, "get_cert_path", fake_get_cert_path)
    monkeypatch.setattr(async_module, "generate_security_credential", fake_generate)

    client = AsyncMpesa(make_config(initiator_password="s3cret", security_credential=None))
    try:
        assert client._config.security_credential == "derived-credential"
        assert calls == {
            "environment": "sandbox",
            "password": "s3cret",
            "cert_path": "cert-path.cer",
        }
    finally:
        await client.close()


@pytest.mark.anyio
async def test_async_keeps_explicit_security_credential(monkeypatch):
    """An explicit credential is never re-derived from the password."""

    def fail(*_args: object, **_kwargs: object) -> str:
        raise AssertionError("derivation must be skipped when a credential is set")

    monkeypatch.setattr(async_module, "generate_security_credential", fail)

    client = AsyncMpesa(make_config(initiator_password="s3cret"))
    try:
        assert client._config.security_credential == "test-cred"
    finally:
        await client.close()


@pytest.mark.anyio
async def test_async_b2pochi_injects_configured_credentials(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)

    await client.b2pochi({
        "CommandID": "BusinessPayToPochi",
        "Amount": 100,
        "PartyA": 600984,
        "PartyB": 254708374149,
        "Remarks": "p",
        "QueueTimeOutURL": "https://e.com/to",
        "ResultURL": "https://e.com/r",
    })

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["InitiatorName"] == "test-initiator"
    await client.close()


@pytest.mark.anyio
async def test_async_b2pochi_fills_blank_typed_model(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)
    request = B2PochiRequest(
        InitiatorName="",
        SecurityCredential="",
        Amount=100,
        PartyA=600984,
        PartyB=254708374149,
        Remarks="p",
        QueueTimeOutURL="https://e.com/to",
        ResultURL="https://e.com/r",
    )

    await client.b2pochi(request)

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["InitiatorName"] == "test-initiator"
    await client.close()


@pytest.mark.anyio
async def test_async_tax_remittance_injects_configured_credentials(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)

    await client.tax_remittance({
        "Amount": "100",
        "PartyA": "600984",
        "AccountReference": "acc1",
        "Remarks": "tax",
        "QueueTimeOutURL": "https://e.com/to",
        "ResultURL": "https://e.com/r",
    })

    assert captured["data"]["SecurityCredential"] == "test-cred"
    assert captured["data"]["Initiator"] == "test-initiator"
    await client.close()


@pytest.mark.anyio
async def test_async_tax_remittance_preserves_explicit_typed_credentials(monkeypatch):
    client = AsyncMpesa(make_config())
    captured = await capture_post(client, monkeypatch)
    request = TaxRemittanceRequest(
        Initiator="caller-initiator",
        SecurityCredential="caller-cred",
        Amount="100",
        PartyA="600984",
        AccountReference="acc1",
        Remarks="tax",
        QueueTimeOutURL="https://e.com/to",
        ResultURL="https://e.com/r",
    )

    await client.tax_remittance(request)

    assert captured["data"]["SecurityCredential"] == "caller-cred"
    assert captured["data"]["Initiator"] == "caller-initiator"
    await client.close()


@pytest.mark.anyio
async def test_async_service_accessors_share_the_direct_path(monkeypatch):
    """Documented async accessors delegate to the direct async operations."""
    client = AsyncMpesa(make_config())
    sentinel = object()

    async def fake_b2c(request):
        return sentinel

    monkeypatch.setattr(client, "b2c", fake_b2c)
    try:
        assert await client.b2c_service.send({"Amount": 1}) is sentinel
    finally:
        await client.close()


class _ExplodingCache:
    """A shared cache whose every operation fails (e.g. Redis is unreachable)."""

    def get(self, key: str):
        raise RuntimeError("cache down")

    get_entry = get

    def set(self, key: str, token: str, ttl_sec: int) -> None:
        raise RuntimeError("cache down")

    def delete(self, key: str) -> None:
        raise RuntimeError("cache down")


@pytest.mark.anyio
async def test_async_shared_cache_read_failure_degrades_to_oauth():
    client = AsyncMpesa(make_config(shared_token_cache=_ExplodingCache()))
    try:
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "fresh-token", "expires_in": 3599})
            assert await client._token_manager.get_token() == "fresh-token"
    finally:
        await client.close()


@pytest.mark.anyio
async def test_async_shared_cache_timeout_degrades_to_oauth(monkeypatch):
    """A blocking cache read is bounded so the event loop is not held."""

    class _SlowCache:
        def get_entry(self, key: str):
            time.sleep(0.2)
            return "stale-token", time.time() + 300

        get = get_entry

        def set(self, key: str, token: str, ttl_sec: int) -> None:
            return None

        def delete(self, key: str) -> None:
            return None

    monkeypatch.setattr(async_module, "_ASYNC_CACHE_TIMEOUT_SEC", 0.01)
    client = AsyncMpesa(make_config(shared_token_cache=_SlowCache()))
    try:
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "fresh-token", "expires_in": 3599})
            assert await client._token_manager.get_token() == "fresh-token"
    finally:
        await client.close()


@pytest.mark.anyio
async def test_async_shared_cache_write_failure_does_not_fail_the_call():
    cache = InMemorySharedTokenCache()
    client = AsyncMpesa(make_config(shared_token_cache=cache))
    try:
        def explode(file_like, *args, **kwargs):
            raise RuntimeError("cache down")

        # Replace the write path with one that fails, without touching reads.
        cache.set = explode  # type: ignore[method-assign]
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "fresh-token", "expires_in": 3599})
            assert await client._token_manager.get_token() == "fresh-token"
    finally:
        await client.close()
        cache.dispose()


@pytest.mark.anyio
async def test_async_api_error_log_does_not_emit_raw_body(caplog):
    """Provider bodies stay out of async client logs (FR-18, NFR-03, AC-23)."""
    from daraja.exceptions import MpesaAPIError

    sentinel = "LEAK-SENTINEL-async-7b1"
    client = AsyncMpesa(make_config())
    try:
        with respx.mock:
            respx.get(
                f"{SANDBOX_BASE_URL}/oauth/v1/generate",
                params={"grant_type": "client_credentials"},
            ).respond(200, json={"access_token": "async-token", "expires_in": 3599})
            respx.post(
                f"{SANDBOX_BASE_URL}/mpesa/stkpush/v1/processrequest"
            ).respond(
                400,
                json={"errorCode": "400.002.02", "errorMessage": sentinel},
            )
            with caplog.at_level(logging.DEBUG, logger="mpesa"):
                with pytest.raises(MpesaAPIError):
                    await client._request(
                        "POST",
                        f"{SANDBOX_BASE_URL}/mpesa/stkpush/v1/processrequest",
                        {},
                    )
        assert sentinel not in caplog.text
        assert any(
            "API error response" in record.message for record in caplog.records
        )
    finally:
        await client.close()
