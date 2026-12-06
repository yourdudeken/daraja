"""Tests for the sync Mpesa client: request pipeline, error paths, token manager,
wrapper methods, service accessors, and lifecycle."""


import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
import respx

from daraja import Mpesa
from daraja.environment import SANDBOX_BASE_URL
from daraja.exceptions import (
    APIConnectionError,
    AuthenticationError,
    MpesaAPIError,
    RateLimitError,
    TimeoutError,
    ValidationError,
)
from daraja.utils.idempotency import InMemoryIdempotencyStore
from daraja.utils.token_cache import InMemorySharedTokenCache

BASE_URL = SANDBOX_BASE_URL

_BIZ_RESPONSE = {
    "OriginatorConversationID": "oci-1",
    "ConversationID": "ci-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}

_STK_RESPONSE = {
    "MerchantRequestID": "mri-1",
    "CheckoutRequestID": "cri-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
    "CustomerMessage": "Success",
}


def make_client(**overrides) -> Mpesa:
    config = {
        "consumer_key": "test-key",
        "consumer_secret": "test-secret",
        "environment": "sandbox",
        "passkey": "test-passkey",
        "initiator_name": "test-initiator",
        "security_credential": "test-cred",
        "bill_manager_app_key": "test-bill-app-key",
        "retry_config": {"max_retries": 1},
    }
    config.update(overrides)
    return Mpesa(config)


def test_webhook_policy_is_wired_from_config():
    client = make_client(
        verify_webhook_signature=True,
        webhook_secret="synthetic-policy-secret",
        webhook_header="x-internal-callback-check",
        webhook_algorithm="hmac-sha256",
    )
    try:
        assert client.webhooks.verification_enabled is True
        assert client.webhooks.has_complete_policy is True
        assert client.webhooks.check_value_header == "x-internal-callback-check"
    finally:
        client.close()


def test_default_webhook_manager_is_fail_closed():
    client = make_client()
    try:
        assert client.webhooks.verification_enabled is True
        assert client.webhooks.has_complete_policy is False
    finally:
        client.close()


def _mock_auth(router: respx.Router, token: str = "test-token") -> None:
    router.get(
        f"{BASE_URL}/oauth/v1/generate",
        params={"grant_type": "client_credentials"},
    ).respond(200, json={"access_token": token, "expires_in": 3599})


class TestTokenManager:
    def test_get_token_caches(self):
        client = make_client()
        with respx.mock:
            _mock_auth(respx)
            token1 = client.get_access_token()
            token2 = client.get_access_token()
        assert token1 == token2 == "test-token"
        client.close()

    def test_shared_cache_hit(self):
        cache = InMemorySharedTokenCache()
        cache.set("mpesa:token:sandbox:test-key", "cached-token", 300)
        client = make_client(shared_token_cache=cache)
        try:
            assert client.get_access_token() == "cached-token"
        finally:
            client.close()
            cache.dispose()

    def test_shared_cache_hit_respects_entry_expiry(self):
        """A hit carries its own remaining lifetime, not an assumed 5 minutes."""
        cache = InMemorySharedTokenCache()
        cache.set("mpesa:token:sandbox:test-key", "cached-token", 30)
        client = make_client(shared_token_cache=cache)
        try:
            assert client.get_access_token() == "cached-token"
            # Expire both copies deterministically instead of racing a
            # sub-second TTL against client construction time.
            client._token_manager._expires_at = 0.0
            cache.set("mpesa:token:sandbox:test-key", "cached-token", -1)
            with respx.mock:
                _mock_auth(respx)
                assert client.get_access_token() == "test-token"
        finally:
            client.close()
            cache.dispose()

    def test_expired_shared_cache_entry_is_not_served(self):
        class ExpiredEntryCache:
            def get(self, key):
                return "stale-token"

            def get_entry(self, key):
                return "stale-token", time.time() - 1

            def set(self, key, token, ttl_sec):
                pass

        client = make_client(shared_token_cache=ExpiredEntryCache())
        try:
            with respx.mock:
                _mock_auth(respx)
                assert client.get_access_token() == "test-token"
        finally:
            client.close()

    def test_shared_cache_without_get_entry_still_honored(self):
        """Caches implementing only get() are trusted for the guaranteed floor."""

        class GetSetOnlyCache:
            def __init__(self):
                self.token = "cached-token"

            def get(self, key):
                return self.token

            def set(self, key, token, ttl_sec):
                self.token = token

        client = make_client(shared_token_cache=GetSetOnlyCache())
        try:
            assert client.get_access_token() == "cached-token"
        finally:
            client.close()

    def test_invalidate_purges_shared_cache(self):
        cache = InMemorySharedTokenCache()
        cache.set("mpesa:token:sandbox:test-key", "cached-token", 300)
        client = make_client(shared_token_cache=cache)
        try:
            assert client.get_access_token() == "cached-token"
            client._token_manager.invalidate()
            # The discarded token must not come back out of the shared cache.
            assert cache.get("mpesa:token:sandbox:test-key") is None
            with respx.mock:
                _mock_auth(respx, "fresh-token")
                assert client.get_access_token() == "fresh-token"
        finally:
            client.close()
            cache.dispose()

    def test_invalidate(self):
        client = make_client()
        with respx.mock:
            _mock_auth(respx)
            client.get_access_token()
            client._token_manager.invalidate()
            assert client._token_manager._token is None
        client.close()

    @respx.mock
    def test_concurrent_token_requests_coalesce_to_one_fetch(self):
        """N concurrent callers share a single OAuth round trip (single-flight)."""

        def _slow_auth(request: httpx.Request) -> httpx.Response:
            # Hold the fetch open so the remaining callers arrive while it is
            # in flight; without single-flight each of them would call the
            # OAuth endpoint.
            time.sleep(0.05)
            return httpx.Response(
                200, json={"access_token": "thread-token", "expires_in": 3599}
            )

        def _fetch(_: int) -> str:
            return client.get_access_token()

        respx.get(
            f"{BASE_URL}/oauth/v1/generate",
            params={"grant_type": "client_credentials"},
        ).mock(side_effect=_slow_auth)

        client = make_client()
        try:
            with ThreadPoolExecutor(max_workers=8) as pool:
                tokens = list(pool.map(_fetch, range(8)))
        finally:
            client.close()

        assert tokens == ["thread-token"] * 8
        assert respx.calls.call_count == 1


class TestRequestPipeline:
    @respx.mock
    def test_successful_post(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(200, json=_STK_RESPONSE)
        client = make_client()
        try:
            result = client.stk_push({
                "BusinessShortCode": 174379,
                "TransactionType": "CustomerPayBillOnline",
                "Amount": 1,
                "PartyA": 254708374149,
                "PartyB": 174379,
                "PhoneNumber": 254708374149,
                "CallBackURL": "https://example.com/cb",
                "AccountReference": "ref",
                "TransactionDesc": "desc",
            })
            assert result.ResponseCode == "0"
        finally:
            client.close()

    @respx.mock
    def test_money_post_transient_status_is_not_retried_by_default(self):
        _mock_auth(respx)
        route = respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest")
        route.side_effect = [
            httpx.Response(500, json={"error": "boom"}),
            httpx.Response(200, json=_STK_RESPONSE),
        ]
        client = make_client()
        try:
            with pytest.raises(MpesaAPIError):
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
            assert route.call_count == 1
        finally:
            client.close()

    @respx.mock
    def test_401_raises_authentication_error(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(401, text="unauthorized")
        client = make_client()
        try:
            with pytest.raises(AuthenticationError):
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
        finally:
            client.close()

    @respx.mock
    def test_429_raises_rate_limit_error(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(
            429, headers={"Retry-After": "30"}, text="slow down"
        )
        client = make_client()
        try:
            with pytest.raises(RateLimitError) as exc_info:
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
            assert exc_info.value.retry_after == 30
        finally:
            client.close()

    @respx.mock
    def test_http_status_error_raises_mpesa_api_error(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(400, text="bad request")
        client = make_client()
        try:
            with pytest.raises(MpesaAPIError) as exc_info:
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
            assert exc_info.value.status_code == 400
        finally:
            client.close()

    @respx.mock
    def test_timeout_raises_timeout_error(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").mock(
            side_effect=httpx.ConnectTimeout("timed out")
        )
        client = make_client()
        try:
            with pytest.raises(TimeoutError):
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
        finally:
            client.close()

    @respx.mock
    def test_connect_error_raises_connection_error(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").mock(
            side_effect=httpx.ConnectError("connection refused")
        )
        client = make_client()
        try:
            with pytest.raises(APIConnectionError):
                client.stk_push({
                    "BusinessShortCode": 174379,
                    "TransactionType": "CustomerPayBillOnline",
                    "Amount": 1,
                    "PartyA": 254708374149,
                    "PartyB": 174379,
                    "PhoneNumber": 254708374149,
                    "CallBackURL": "https://example.com/cb",
                    "AccountReference": "ref",
                    "TransactionDesc": "desc",
                })
        finally:
            client.close()

    @respx.mock
    def test_idempotency_cache_hit(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(200, json=_STK_RESPONSE)
        store = InMemoryIdempotencyStore()
        client = make_client(enable_idempotency=True, idempotency_store=store)
        try:
            req = {
                "BusinessShortCode": 174379,
                "TransactionType": "CustomerPayBillOnline",
                "Amount": 1,
                "PartyA": 254708374149,
                "PartyB": 174379,
                "PhoneNumber": 254708374149,
                "CallBackURL": "https://example.com/cb",
                "AccountReference": "ref",
                "TransactionDesc": "desc",
            }
            client.stk_push(req)
            # Second call should hit the idempotency cache (no new HTTP request)
            client.stk_push(req)
            assert respx.calls.call_count == 2  # auth + one stk push
        finally:
            client.close()
            store.dispose()

    @respx.mock
    def test_circuit_breaker_opens_after_failures(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(500, text="boom")
        client = make_client(
            circuit_breaker_config={"failure_threshold": 2, "timeout_ms": 60000},
            retry_config={"max_retries": 0},
        )
        try:
            req = {
                "BusinessShortCode": 174379,
                "TransactionType": "CustomerPayBillOnline",
                "Amount": 1,
                "PartyA": 254708374149,
                "PartyB": 174379,
                "PhoneNumber": 254708374149,
                "CallBackURL": "https://example.com/cb",
                "AccountReference": "ref",
                "TransactionDesc": "desc",
            }
            with pytest.raises(MpesaAPIError):
                client.stk_push(req)
            with pytest.raises(MpesaAPIError):
                client.stk_push(req)
            # Circuit is now open; the request fails fast without an HTTP call
            from daraja.utils.circuit_breaker import CircuitBreakerOpenError

            with pytest.raises(CircuitBreakerOpenError):
                client.stk_push(req)
        finally:
            client.close()

    @respx.mock
    def test_circuit_breaker_ignores_client_errors(self):
        """A rejected request is the caller's problem, not an outage."""
        _mock_auth(respx)
        route = respx.post(f"{BASE_URL}/mpesa/stkpush/v1/processrequest").respond(
            400, text="bad request"
        )
        client = make_client(circuit_breaker_config={"failure_threshold": 2, "timeout_ms": 60000})
        try:
            req = {
                "BusinessShortCode": 174379,
                "TransactionType": "CustomerPayBillOnline",
                "Amount": 1,
                "PartyA": 254708374149,
                "PartyB": 174379,
                "PhoneNumber": 254708374149,
                "CallBackURL": "https://example.com/cb",
                "AccountReference": "ref",
                "TransactionDesc": "desc",
            }
            for _ in range(4):
                with pytest.raises(MpesaAPIError):
                    client.stk_push(req)

            # Every attempt still reached the API instead of failing fast.
            assert route.call_count == 4
        finally:
            client.close()

    @respx.mock
    def test_get_request_with_params(self):
        _mock_auth(respx)
        respx.get(f"{BASE_URL}/v1/dynamic-offers/fetch").respond(
            200, json={"id": "1", "status": "ok"}
        )
        client = make_client()
        try:
            result = client.mobile_center_fetch_offers({"msisdn": "254708374149"})
            assert result.id == "1"
        finally:
            client.close()


class TestWrapperMethods:
    @pytest.fixture
    def client(self):
        c = make_client()
        yield c
        c.close()

    def test_stk_query(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ResponseCode": "0", "ResponseDescription": "ok",
            "MerchantRequestID": "m1", "CheckoutRequestID": "c1",
            "ResultCode": "0", "ResultDesc": "success",
        })
        result = client.stk_query({"BusinessShortCode": "174379", "CheckoutRequestID": "c1"})
        assert result.ResultCode == "0"

    def test_c2b_register_url(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.c2b_register_url({
            "ShortCode": "600984", "ResponseType": "Completed",
            "ConfirmationURL": "https://e.com/c", "ValidationURL": "https://e.com/v",
        })
        assert result.ResponseCode == "0"

    def test_c2b_simulate(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.c2b_simulate({
            "ShortCode": 600984, "CommandID": "CustomerPayBillOnline",
            "Amount": 1, "Msisdn": 254708374149,
        })
        assert result.ResponseCode == "0"

    def test_b2c(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.b2c({
            "OriginatorConversationID": "600997_Test_32et3241ed8yu",
            "CommandID": "SalaryPayment", "Amount": 100,
            "PartyA": 600984, "PartyB": 254708374149,
            "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to",
            "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_reversal(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.reversal({
            "CommandID": "TransactionReversal", "TransactionID": "T1",
            "Amount": 100, "ReceiverParty": 254708374149,
            "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
            "Remarks": "rev",
        })
        assert result.ResponseCode == "0"

    def test_transaction_status(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.transaction_status({
            "CommandID": "TransactionStatusQuery", "TransactionID": "T1",
            "PartyA": 600984, "ResultURL": "https://e.com/r",
            "QueueTimeOutURL": "https://e.com/to", "Remarks": "status",
        })
        assert result.ResponseCode == "0"

    def test_account_balance(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.account_balance({
            "CommandID": "AccountBalance", "PartyA": 600984,
            "Remarks": "bal", "QueueTimeOutURL": "https://e.com/to",
            "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_dynamic_qr(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ResponseCode": "0", "RequestID": "r1",
            "ResponseDescription": "ok", "QRCode": "qr",
        })
        result = client.dynamic_qr({
            "MerchantName": "T", "RefNo": "r", "Amount": 100,
            "TrxCode": "BG", "CPI": "600984",
        })
        assert result.QRCode == "qr"

    def test_business_buy_goods(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.business_buy_goods({
            "Amount": 100, "PartyA": 600984, "PartyB": 600000,
            "Remarks": "g", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_business_pay_bill(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.business_pay_bill({
            "Amount": 100, "PartyA": 600984, "PartyB": 600000,
            "Remarks": "b", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_query_org_info(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ConversationID": "c1", "ResponseCode": "0", "ResponseMessage": "ok",
            "DetailedMessage": "ok", "OrganizationShortCode": "600984",
            "OrganizationName": "Org", "ChargeProfileID": "cp1",
        })
        result = client.query_org_info({"IdentifierType": 4, "Identifier": 600984})
        assert result.OrganizationName == "Org"

    def test_imsi_query(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "requestRefID": "r1", "responseCode": "0", "responseDesc": "ok",
            "imsi": "639002000000000", "lastSwapDate": "2024-01-01",
            "msisdnRegistrationDate": "2020-01-01", "customerNumber": "254708374149",
        })
        result = client.imsi_query({"customerNumber": "254708374149"})
        assert result.imsi == "639002000000000"

    def test_imsi_v2_query_uses_distinct_endpoint(self, client, monkeypatch):
        calls = []

        def fake_post(key, data):
            calls.append(key)
            return {"hashedImsi": "SYNTHETIC_HASHED_IMSI_VALUE"}

        monkeypatch.setattr(client, "_post", fake_post)
        result = client.imsi_v2_query({"customerNumber": "254708374149"})
        assert result.hashedImsi == "SYNTHETIC_HASHED_IMSI_VALUE"
        assert calls == ["IMSI_V2"]

    def test_iot_manage(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ResponseCode": "0", "ResponseDescription": "ok",
            "ICCID": "iccid1", "Status": "ACTIVE",
        })
        result = client.iot_manage({
            "InitiatorName": "init", "SecurityCredential": "cred",
            "CommandID": "ActivateIOTSIM", "ICCID": "iccid1",
        })
        assert result.Status == "ACTIVE"

    def test_b2pochi(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.b2pochi({
            "OriginatorConversationID": "600997_Test_32et3241ed8yu",
            "CommandID": "BusinessPayToPochi", "Amount": 100,
            "PartyA": 600984, "PartyB": 254708374149,
            "Remarks": "p", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_lipa_na_bonga_calculate(self, client, monkeypatch):
        monkeypatch.setattr(
            client, "_post", lambda k, d: {"header": {"responseCode": 0}, "body": {}}
        )
        result = client.lipa_na_bonga_calculate({"points": "100"})
        assert result.header.responseCode == 0

    def test_lipa_na_bonga_redeem(self, client, monkeypatch):
        monkeypatch.setattr(
            client, "_post", lambda k, d: {"header": {"responseCode": 0}, "body": {}}
        )
        result = client.lipa_na_bonga_redeem({
            "msisdn": "254708374149", "amount": 100, "bongaPoints": 1000,
            "conversionRate": 0.1, "shortCode": "600984", "accountNumber": "acc1",
        })
        assert result.header.responseCode == 0

    def test_pull_transactions_register(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ResponseRefID": "r1", "ResponseStatus": "ok",
            "ShortCode": "600984", "ResponseDescription": "success",
        })
        result = client.pull_transactions_register({
            "ShortCode": "600984", "NominatedNumber": "254708374149",
            "CallBackURL": "https://e.com/cb",
        })
        assert result.ResponseRefID == "r1"

    def test_pull_transactions_query(self, client, monkeypatch):
        captured = {}
        monkeypatch.setattr(client, "_post", lambda k, d: captured.update(
            {"endpoint": k, "data": d}
        ) or {
            "ResponseRefID": "r1", "ResponseCode": "0",
            "ResponseMessage": "ok", "Response": [],
        })
        result = client.pull_transactions_query({
            "ShortCode": "600984", "StartDate": "2024-01-01", "EndDate": "2024-01-02",
        })
        assert result.ResponseCode == "0"
        assert captured["endpoint"] == "PULL_TRANSACTIONS_QUERY"
        assert captured["data"]["ShortCode"] == "600984"

    def test_swap(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "requestRefID": "r1", "responseCode": "0",
            "responseDesc": "ok", "lastSwapDate": "2024-01-01",
        })
        result = client.swap({"customerNumber": "254708374149"})
        assert result.responseCode == "0"

    def test_bill_manager(self, client, monkeypatch):
        monkeypatch.setattr(
            client, "_post", lambda k, d, headers=None: {"resmsg": "ok", "rescode": "0"}
        )
        result = client.bill_manager({"shortcode": "600984"})
        assert result.rescode == "0"

    def test_b2b_express(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {"code": "0", "status": "ok"})
        result = client.b2b_express({
            "primaryShortCode": "600984", "receiverShortCode": "600000",
            "amount": "100", "paymentRef": "ref", "callbackUrl": "https://e.com/cb",
            "partnerName": "P", "RequestRefID": "r1",
        })
        assert result.code == "0"

    def test_b2c_account_top_up(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.b2c_account_top_up({
            "CommandID": "BusinessPayToBulk", "Amount": "100",
            "PartyA": "600984", "PartyB": "600000", "Remarks": "topup",
            "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_ratiba(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "ResponseHeader": {"responseRefID": "r1", "responseCode": "0"},
            "ResponseBody": {"responseCode": "0"},
        })
        result = client.ratiba({
            "StandingOrderName": "Rent", "StartDate": "2024-01-01",
            "EndDate": "2024-12-31", "BusinessShortCode": "600984",
            "Amount": "100", "PartyA": "600984", "CallBackURL": "https://e.com/cb",
            "AccountReference": "acc1", "TransactionDesc": "rent", "Frequency": "MONTHLY",
        })
        assert result.ResponseHeader.responseCode == "0"

    def test_tax_remittance(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: _BIZ_RESPONSE)
        result = client.tax_remittance({
            "Amount": "100", "PartyA": "600984", "AccountReference": "acc1",
            "Remarks": "tax", "QueueTimeOutURL": "https://e.com/to", "ResultURL": "https://e.com/r",
        })
        assert result.ResponseCode == "0"

    def test_mobile_center_purchase(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {"header": {"responseCode": 0}})
        result = client.mobile_center_purchase({
            "offeringId": "o1", "accountId": "a1", "price": "100",
            "resourceAmount": "10", "validity": "30", "msisdn": "254708374149",
            "transactionId": "t1",
        })
        assert result.header.responseCode == 0

    def test_mobile_center_status(self, client, monkeypatch):
        monkeypatch.setattr(client, "_get", lambda k, p: {
            "responseId": "r1", "responseDesc": "ok",
            "responseStatus": "SUCCESS", "responseCreated": "2024-01-01",
        })
        result = client.mobile_center_status({"id": "1", "serviceAccountId": "a1"})
        assert result.responseStatus == "SUCCESS"

    def test_age_on_network(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "requestRefID": "r1", "responseCode": "0", "responseDesc": "ok",
            "msisdnRegistrationDate": "2020-01-01", "customerNumber": "254708374149",
        })
        result = client.age_on_network({"customerNumber": "254708374149"})
        assert result.responseCode == "0"

    def test_mobile_number_validation(self, client, monkeypatch):
        monkeypatch.setattr(client, "_post", lambda k, d: {
            "responseRefID": "r1", "responseCode": "0",
            "responseMessage": "ok", "status": "VALID",
        })
        result = client.mobile_number_validation({
            "shortCode": "600984", "msisdn": "254708374149",
            "idType": "NATIONAL_ID", "idNumber": "12345678",
        })
        assert result.status == "VALID"


class TestServiceAccessors:
    def test_all_service_accessors(self):
        client = make_client()
        try:
            assert client.stk_push_service is not None
            assert client.c2b_service is not None
            assert client.b2c_service is not None
            assert client.b2b_service is not None
            assert client.reversal_service is not None
            assert client.transaction_status_service is not None
            assert client.account_balance_service is not None
            assert client.dynamic_qr_service is not None
            assert client.business_goods_service is not None
            assert client.query_org_info_service is not None
            assert client.imsi_service is not None
            assert client.iot_service is not None
            assert client.b2pochi_service is not None
            assert client.lipa_na_bonga_service is not None
            assert client.pull_transactions_service is not None
            assert client.swap_service is not None
            assert client.bill_manager_service is not None
            assert client.b2b_express_service is not None
            assert client.ratiba_service is not None
            assert client.tax_remittance_service is not None
            assert client.mobile_center_service is not None
            assert client.age_on_network_service is not None
            assert client.mobile_number_validation_service is not None
            assert client.b2c_account_top_up_service is not None
        finally:
            client.close()


class TestLifecycle:
    def test_rotate_credentials(self):
        client = make_client()
        try:
            client.rotate_credentials("new-key", "new-secret")
            assert client._config.consumer_key == "new-key"
            assert client._config.consumer_secret == "new-secret"
        finally:
            client.close()

    def test_context_manager(self):
        with make_client() as client:
            assert client._client is not None
        assert client._client.is_closed

    def test_close(self):
        client = make_client()
        client.close()
        assert client._client.is_closed

    def test_rate_limiter_config_endpoint_overrides(self):
        client = make_client(rate_limiter_config={
            "tokens_per_second": 1,
            "burst_size": 1,
            "endpoint_overrides": {"/mpesa/stkpush": {"tokens_per_second": 10, "burst_size": 10}},
        })
        try:
            from daraja.utils.rate_limiter import EndpointRateLimiterRouter

            assert isinstance(client._rate_limiter, EndpointRateLimiterRouter)
        finally:
            client.close()

    def test_rate_limiter_config_simple(self):
        client = make_client(rate_limiter_config={"tokens_per_second": 5, "burst_size": 10})
        try:
            from daraja.utils.rate_limiter import TokenBucketRateLimiter

            assert isinstance(client._rate_limiter, TokenBucketRateLimiter)
        finally:
            client.close()


class TestParseFailureTaxonomy:
    """FR-14, AC-18, AC-19: parse/model failures stay inside the SDK taxonomy."""

    @respx.mock
    def test_malformed_json_is_a_wrapped_api_error_without_body(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/b2c/v3/paymentrequest").respond(
            200, text="{not-json"
        )
        client = make_client()
        try:
            with pytest.raises(MpesaAPIError, match="Malformed JSON") as exc_info:
                client.b2c({
                    "OriginatorConversationID": "600997_Test_32et3241ed8yu",
                    "CommandID": "SalaryPayment", "Amount": 100,
                    "PartyA": 600984, "PartyB": 254708374149,
                    "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to",
                    "ResultURL": "https://e.com/r",
                })
        finally:
            client.close()
        err = exc_info.value
        assert err.request_id
        assert err.raw_response is None
        assert "{not-json" not in str(err)

    @respx.mock
    def test_non_object_json_is_rejected(self):
        _mock_auth(respx)
        respx.post(f"{BASE_URL}/mpesa/b2c/v3/paymentrequest").respond(
            200, json=["unexpected"]
        )
        client = make_client()
        try:
            with pytest.raises(MpesaAPIError, match="non-object"):
                client.b2c({
                    "OriginatorConversationID": "600997_Test_32et3241ed8yu",
                    "CommandID": "SalaryPayment", "Amount": 100,
                    "PartyA": 600984, "PartyB": 254708374149,
                    "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to",
                    "ResultURL": "https://e.com/r",
                })
        finally:
            client.close()

    @respx.mock
    def test_structurally_invalid_success_payload_is_rejected(self):
        _mock_auth(respx)
        # Structurally valid JSON, but missing every required B2C response field.
        respx.post(f"{BASE_URL}/mpesa/b2c/v3/paymentrequest").respond(
            200, json={"ResponseCode": "0"}
        )
        client = make_client()
        try:
            with pytest.raises(ValidationError, match="Invalid response payload") as exc_info:
                client.b2c({
                    "OriginatorConversationID": "600997_Test_32et3241ed8yu",
                    "CommandID": "SalaryPayment", "Amount": 100,
                    "PartyA": 600984, "PartyB": 254708374149,
                    "Remarks": "salary", "QueueTimeOutURL": "https://e.com/to",
                    "ResultURL": "https://e.com/r",
                })
        finally:
            client.close()
        err = exc_info.value
        assert err.raw_response is None
        assert err.request_id is None  # correlation is attached at the transport layer
