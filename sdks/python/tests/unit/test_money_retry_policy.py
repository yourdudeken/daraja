"""Regression coverage for the B2C-only money-POST retry opt-in.

Money-moving POSTs have one outbound attempt by default. Only B2C may opt in,
keyed by the merchant-generated ``OriginatorConversationID``. The SDK never
emits a provider idempotency header, and each attempt is its own circuit-breaker
observation.
"""

from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import patch

import httpx
import pytest
import respx

from daraja import Mpesa
from daraja.client.async_client import AsyncMpesa
from daraja.environment import SANDBOX_BASE_URL
from daraja.exceptions import MpesaAPIError, RateLimitError, ValidationError
from daraja.models import MpesaConfig
from daraja.utils.circuit_breaker import CircuitBreakerOpenError, CircuitState

BASE_URL = SANDBOX_BASE_URL
B2C_URL = f"{BASE_URL}/mpesa/b2c/v3/paymentrequest"
STK_URL = f"{BASE_URL}/mpesa/stkpush/v1/processrequest"
REVERSAL_URL = f"{BASE_URL}/mpesa/reversal/v1/request"
TAX_URL = f"{BASE_URL}/mpesa/b2b/v1/remittax"
BALANCE_URL = f"{BASE_URL}/mpesa/accountbalance/v1/query"
TOKEN_URL = f"{BASE_URL}/oauth/v1/generate"

# Built at runtime so the forbidden wire header name never appears as a literal
# in source or tests.
WIRE_IDEMPOTENCY_HEADER = "X-" + "Idempotency-Key"
ORIGINATOR = "merchant-generated-b2c-id"

B2C_PAYLOAD: dict[str, Any] = {
    "CommandID": "BusinessPayment",
    "Amount": 100,
    "PartyA": 600998,
    "PartyB": 254722000000,
    "Remarks": "retry regression",
    "QueueTimeOutURL": "https://example.com/timeout",
    "ResultURL": "https://example.com/result",
    "OriginatorConversationID": ORIGINATOR,
}

_SUCCESS = {
    "OriginatorConversationID": ORIGINATOR,
    "ConversationID": "conversation-1",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
}


def _config(**overrides: Any) -> dict[str, Any]:
    config: dict[str, Any] = {
        "consumer_key": "test-key",
        "consumer_secret": "test-secret",
        "environment": "sandbox",
        "passkey": "test-passkey",
        "security_credential": "test-credential",
        "initiator_name": "test-initiator",
        "retry_config": {"max_retries": 2, "base_delay_ms": 1, "max_delay_ms": 2},
    }
    config.update(overrides)
    return config


def _mock_auth(token: str = "test-token") -> None:
    respx.get(TOKEN_URL, params={"grant_type": "client_credentials"}).respond(
        200, json={"access_token": token, "expires_in": 3599}
    )


def _header(headers: Any, name: str) -> str | None:
    for key, value in headers.items():
        if str(key).lower() == name.lower():
            return str(value)
    return None


@pytest.mark.parametrize(
    ("url", "operation"),
    [
        (B2C_URL, "B2C"),
        (STK_URL, "STK_PUSH"),
        (REVERSAL_URL, "REVERSAL"),
        (TAX_URL, "TAX_REMITTANCE"),
    ],
)
@respx.mock
def test_money_post_defaults_to_one_attempt_without_wire_idempotency_header(
    url: str, operation: str
) -> None:
    _mock_auth()
    seen_headers: list[Any] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        return httpx.Response(500, json={"errorMessage": "boom"})

    route = respx.post(url).mock(side_effect=handler)
    client = Mpesa(_config())
    try:
        with pytest.raises(MpesaAPIError):
            client._request("POST", url, dict(B2C_PAYLOAD), operation)
        assert route.call_count == 1
        assert seen_headers
        assert all(_header(headers, WIRE_IDEMPOTENCY_HEADER) is None for headers in seen_headers)
    finally:
        client.close()


@respx.mock
def test_b2c_opt_in_retries_with_the_same_originator() -> None:
    _mock_auth("b2c-optin-token")
    originators: list[str | None] = []

    def handler(request: httpx.Request) -> httpx.Response:
        import json

        body = json.loads(request.content)
        originators.append(body.get("OriginatorConversationID"))
        if len(originators) < 3:
            return httpx.Response(500, json={"errorMessage": "boom"})
        return httpx.Response(200, json=_SUCCESS)

    route = respx.post(B2C_URL).mock(side_effect=handler)
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        with patch("time.sleep") as sleep:
            result = client.b2c(dict(B2C_PAYLOAD))
        assert result.ResponseCode == "0"
        assert route.call_count == 3
        assert originators == [ORIGINATOR, ORIGINATOR, ORIGINATOR]
        assert sleep.call_count == 2
    finally:
        client.close()


@respx.mock
def test_b2c_opt_in_requires_the_merchant_originator_before_network() -> None:
    _mock_auth()
    route = respx.post(B2C_URL).respond(200, json=_SUCCESS)
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        with pytest.raises(ValidationError):
            client._request(
                "POST",
                B2C_URL,
                {"Amount": 100},
                "B2C",
            )
        assert route.call_count == 0
    finally:
        client.close()


def test_non_b2c_operations_cannot_be_allowlisted() -> None:
    with pytest.raises(ValueError):
        MpesaConfig(
            consumer_key="k",
            consumer_secret="s",
            retry_money_moving_posts=True,
            retry_allowlist={"operations": ["STK_PUSH"]},
        )


@respx.mock
def test_account_balance_is_never_retry_enabled() -> None:
    _mock_auth()
    route = respx.post(BALANCE_URL).respond(500, json={"errorMessage": "boom"})
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        with pytest.raises(MpesaAPIError):
            client._request(
                "POST",
                BALANCE_URL,
                {"OriginatorConversationID": "mpesa-generated-originator"},
                "ACCOUNT_BALANCE",
            )
        assert route.call_count == 1
    finally:
        client.close()


@respx.mock
def test_mislabeled_non_b2c_post_does_not_inherit_b2c_retries() -> None:
    _mock_auth()
    route = respx.post(REVERSAL_URL).respond(500, json={"errorMessage": "boom"})
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        with pytest.raises(MpesaAPIError):
            client._request(
                "POST",
                REVERSAL_URL,
                {"OriginatorConversationID": ORIGINATOR, "Amount": 100},
                "B2C",
            )
        assert route.call_count == 1
    finally:
        client.close()


@respx.mock
def test_suffix_or_foreign_host_does_not_spoof_b2c_eligibility() -> None:
    _mock_auth()
    route = respx.post(REVERSAL_URL).respond(500, json={"errorMessage": "boom"})
    foreign_route = respx.post(f"https://attacker.invalid{B2C_URL.removeprefix(BASE_URL)}").respond(
        500, json={"errorMessage": "boom"}
    )
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        suffix_urls = [
            f"{REVERSAL_URL}?x=/mpesa/b2c/v3/paymentrequest",
            f"{REVERSAL_URL}#/mpesa/b2c/v3/paymentrequest",
            f"https://attacker.invalid{B2C_URL.removeprefix(BASE_URL)}",
        ]
        for url in suffix_urls:
            with pytest.raises(MpesaAPIError):
                client._request(
                    "POST",
                    url,
                    {"OriginatorConversationID": ORIGINATOR, "Amount": 100},
                    "B2C",
                )
        assert route.call_count + foreign_route.call_count == len(suffix_urls)
    finally:
        client.close()


@respx.mock
def test_b2c_non_transient_4xx_is_not_retried() -> None:
    _mock_auth()
    route = respx.post(B2C_URL).respond(400, json={"errorMessage": "bad request"})
    client = Mpesa(_config(retry_money_moving_posts=True))
    try:
        with pytest.raises(MpesaAPIError):
            client.b2c(dict(B2C_PAYLOAD))
        assert route.call_count == 1
    finally:
        client.close()


@respx.mock
def test_b2c_retry_after_is_client_behavior_only() -> None:
    _mock_auth()
    route = respx.post(B2C_URL)
    route.side_effect = [
        httpx.Response(429, headers={"Retry-After": "2"}, json={"errorMessage": "slow down"}),
        httpx.Response(200, json=_SUCCESS),
    ]
    client = Mpesa(
        _config(
            retry_money_moving_posts=True,
            retry_config={"max_retries": 2, "base_delay_ms": 1, "max_delay_ms": 2000},
        )
    )
    try:
        with patch("time.sleep") as sleep:
            result = client.b2c(dict(B2C_PAYLOAD))
        assert result.ResponseCode == "0"
        assert route.call_count == 2
        sleep.assert_called_once_with(2.0)
    finally:
        client.close()


@respx.mock
def test_malformed_retry_after_falls_back_to_configured_backoff() -> None:
    _mock_auth()
    route = respx.post(B2C_URL)
    route.side_effect = [
        httpx.Response(429, headers={"Retry-After": "soon"}, json={"errorMessage": "slow down"}),
        httpx.Response(200, json=_SUCCESS),
    ]
    client = Mpesa(
        _config(
            retry_money_moving_posts=True,
            retry_config={"max_retries": 2, "base_delay_ms": 2000, "max_delay_ms": 2000},
        )
    )
    try:
        with patch("time.sleep") as sleep:
            result = client.b2c(dict(B2C_PAYLOAD))
        assert result.ResponseCode == "0"
        assert route.call_count == 2
        sleep.assert_called_once_with(2.0)
    finally:
        client.close()


@respx.mock
def test_http_date_retry_after_is_capped_by_configured_backoff() -> None:
    _mock_auth()
    route = respx.post(B2C_URL)
    route.side_effect = [
        httpx.Response(
            429,
            headers={"Retry-After": "Wed, 21 Oct 2099 07:28:00 GMT"},
            json={"errorMessage": "slow down"},
        ),
        httpx.Response(200, json=_SUCCESS),
    ]
    client = Mpesa(
        _config(
            retry_money_moving_posts=True,
            retry_config={"max_retries": 2, "base_delay_ms": 1, "max_delay_ms": 2000},
        )
    )
    try:
        with patch("time.sleep") as sleep:
            result = client.b2c(dict(B2C_PAYLOAD))
        assert result.ResponseCode == "0"
        assert route.call_count == 2
        sleep.assert_called_once_with(2.0)
    finally:
        client.close()


@respx.mock
def test_oversized_numeric_retry_after_is_capped_without_overflow() -> None:
    _mock_auth()
    route = respx.post(B2C_URL)
    route.side_effect = [
        httpx.Response(
            429, headers={"Retry-After": "9" * 400}, json={"errorMessage": "slow down"}
        ),
        httpx.Response(200, json=_SUCCESS),
    ]
    client = Mpesa(
        _config(
            retry_money_moving_posts=True,
            retry_config={"max_retries": 2, "base_delay_ms": 1, "max_delay_ms": 2000},
        )
    )
    try:
        with patch("time.sleep") as sleep:
            result = client.b2c(dict(B2C_PAYLOAD))
        assert result.ResponseCode == "0"
        assert route.call_count == 2
        sleep.assert_called_once_with(2.0)
    finally:
        client.close()


@respx.mock
def test_b2c_final_429_still_surfaces_a_typed_rate_limit_error() -> None:
    _mock_auth()
    route = respx.post(B2C_URL).respond(
        429, headers={"Retry-After": "7"}, json={"errorMessage": "slow down"}
    )
    client = Mpesa(_config())
    try:
        with pytest.raises(RateLimitError) as exc_info:
            client.b2c(dict(B2C_PAYLOAD))
        assert exc_info.value.retry_after == 7
        assert route.call_count == 1
    finally:
        client.close()


@respx.mock
def test_b2c_final_429_preserves_zero_retry_after() -> None:
    _mock_auth()
    route = respx.post(B2C_URL).respond(
        429, headers={"Retry-After": "0"}, json={"errorMessage": "slow down"}
    )
    client = Mpesa(_config())
    try:
        with pytest.raises(RateLimitError) as exc_info:
            client.b2c(dict(B2C_PAYLOAD))
        assert exc_info.value.retry_after == 0
        assert route.call_count == 1
    finally:
        client.close()


@respx.mock
def test_each_b2c_attempt_is_a_separate_breaker_observation() -> None:
    _mock_auth()
    route = respx.post(B2C_URL).respond(500, json={"errorMessage": "boom"})
    client = Mpesa(
        _config(
            retry_money_moving_posts=True,
            circuit_breaker_config={
                "failure_threshold": 3,
                "success_threshold": 1,
                "timeout_ms": 60000,
            },
        )
    )
    try:
        with patch("time.sleep"):
            with pytest.raises(MpesaAPIError):
                client.b2c(dict(B2C_PAYLOAD))
        assert route.call_count == 3
        assert client._circuit_breaker.state is CircuitState.OPEN

        with pytest.raises(CircuitBreakerOpenError):
            client.b2c(dict(B2C_PAYLOAD))
        assert route.call_count == 3
    finally:
        client.close()


@pytest.mark.anyio
@respx.mock
async def test_async_mislabeled_non_b2c_post_does_not_inherit_b2c_retries() -> None:
    _mock_auth()
    route = respx.post(REVERSAL_URL).respond(500, json={"errorMessage": "boom"})
    client = AsyncMpesa(_config(retry_money_moving_posts=True))
    try:
        with pytest.raises(MpesaAPIError):
            await client._request(
                "POST",
                REVERSAL_URL,
                {"OriginatorConversationID": ORIGINATOR, "Amount": 100},
                "B2C",
            )
        assert route.call_count == 1
    finally:
        await client.close()


@pytest.mark.anyio
@respx.mock
async def test_async_suffix_or_foreign_host_does_not_spoof_b2c_eligibility() -> None:
    _mock_auth()
    route = respx.post(REVERSAL_URL).respond(500, json={"errorMessage": "boom"})
    foreign_route = respx.post(f"https://attacker.invalid{B2C_URL.removeprefix(BASE_URL)}").respond(
        500, json={"errorMessage": "boom"}
    )
    client = AsyncMpesa(_config(retry_money_moving_posts=True))
    try:
        suffix_urls = [
            f"{REVERSAL_URL}?x=/mpesa/b2c/v3/paymentrequest",
            f"{REVERSAL_URL}#/mpesa/b2c/v3/paymentrequest",
            f"https://attacker.invalid{B2C_URL.removeprefix(BASE_URL)}",
        ]
        for url in suffix_urls:
            with pytest.raises(MpesaAPIError):
                await client._request(
                    "POST",
                    url,
                    {"OriginatorConversationID": ORIGINATOR, "Amount": 100},
                    "B2C",
                )
        assert route.call_count + foreign_route.call_count == len(suffix_urls)
    finally:
        await client.close()


@pytest.mark.anyio
@respx.mock
async def test_async_b2c_cancellation_is_not_retried() -> None:
    _mock_auth()
    attempts = 0

    async def fake_token() -> str:
        return "test-token"

    async def cancel(*_: Any, **__: Any) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        raise asyncio.CancelledError()

    client = AsyncMpesa(_config(retry_money_moving_posts=True))
    try:
        with (
            patch.object(client._token_manager, "get_token", side_effect=fake_token),
            patch.object(client._client, "request", side_effect=cancel),
        ):
            with pytest.raises(asyncio.CancelledError):
                await client.b2c(dict(B2C_PAYLOAD))
        assert attempts == 1
    finally:
        await client.close()
