"""Offline STK Password/Timestamp fail-closed regressions for AC-07, AC-08, AC-23."""

from __future__ import annotations

import base64
import json
import logging
import re
from typing import Any

import pytest
import respx

from daraja.client import Mpesa
from daraja.client.async_client import AsyncMpesa
from daraja.environment import SANDBOX_BASE_URL
from daraja.exceptions import ValidationError
from daraja.models import MpesaConfig
from daraja.services import STKPushService

BASE_URL = SANDBOX_BASE_URL
PUSH_PATH = "/mpesa/stkpush/v1/processrequest"
QUERY_PATH = "/mpesa/stkpushquery/v1/query"
SHORTCODE = 174379
PASSKEY = "UNIQUE_PK_VALUE"
TIMESTAMP = "20260101093000"
TIMESTAMP_13 = TIMESTAMP[:13]
NON_DIGIT_TIMESTAMP = "2026010X093000"
UNICODE_DIGIT_TIMESTAMP = "١٢٣٤٥٦٧٨٩٠١٢٣٤"
EXPLICIT_MIDDLE = "SYNTHETIC_MIDDLE"
BAD_MIDDLE = "SHOULD_NOT_APPEAR_IN_ERROR"
CONSUMER_SECRET = "SENSITIVE_CONSUMER_SECRET"
ACCESS_TOKEN = "SENSITIVE_TOKEN"
PHONE = 254700000001
CHECKOUT_ID = "ws_CO_SYNTHETIC"

EXPLICIT_PASSWORD = base64.b64encode(
    f"{SHORTCODE}{EXPLICIT_MIDDLE}{TIMESTAMP}".encode()
).decode()
_PADDED_PASSWORD = base64.b64encode(f"{SHORTCODE}MID{TIMESTAMP}".encode()).decode()
UNPADDED_PASSWORD = _PADDED_PASSWORD.rstrip("=")
NON_CANONICAL_BASE64_PASSWORD = "MTc0Mzc5TUlEMjAyNjAxMDEwOTMwMDD="
INVALID_UTF8_PASSWORD = "MTc0Mzc5/zIwMjYwMTAxMDkzMDAw"
BAD_BASE64_PASSWORD = "not-base64!!!"
WRONG_SHORTCODE_PASSWORD = base64.b64encode(
    f"999999{EXPLICIT_MIDDLE}{TIMESTAMP}".encode()
).decode()
EMPTY_MIDDLE_PASSWORD = base64.b64encode(f"{SHORTCODE}{TIMESTAMP}".encode()).decode()
WRONG_SUFFIX_PASSWORD = base64.b64encode(
    f"{SHORTCODE}{EXPLICIT_MIDDLE}20260101093001".encode()
).decode()
PASSKEY_MISMATCH_PASSWORD = base64.b64encode(
    f"{SHORTCODE}{BAD_MIDDLE}{TIMESTAMP}".encode()
).decode()

_STK_RESPONSE = {
    "MerchantRequestID": "mri-synthetic",
    "CheckoutRequestID": "cri-synthetic",
    "ResponseCode": "0",
    "ResponseDescription": "Success",
    "CustomerMessage": "Success",
}
_STK_QUERY_RESPONSE = {
    "ResponseCode": "0",
    "ResponseDescription": "Success",
    "MerchantRequestID": "mri-synthetic",
    "CheckoutRequestID": "cri-synthetic",
    "ResultCode": "0",
    "ResultDesc": "Success",
}

FORBIDDEN_TOKENS = (
    PASSKEY,
    EXPLICIT_MIDDLE,
    BAD_MIDDLE,
    CONSUMER_SECRET,
    ACCESS_TOKEN,
    EXPLICIT_PASSWORD,
    BAD_BASE64_PASSWORD,
    NON_CANONICAL_BASE64_PASSWORD,
    INVALID_UTF8_PASSWORD,
    WRONG_SHORTCODE_PASSWORD,
    EMPTY_MIDDLE_PASSWORD,
    WRONG_SUFFIX_PASSWORD,
    PASSKEY_MISMATCH_PASSWORD,
    f"{SHORTCODE}{EXPLICIT_MIDDLE}{TIMESTAMP}",
    f"{SHORTCODE}{BAD_MIDDLE}{TIMESTAMP}",
)


def _config(passkey: str | None, **overrides: Any) -> dict[str, Any]:
    config: dict[str, Any] = {
        "consumer_key": "offline-key",
        "consumer_secret": CONSUMER_SECRET,
        "environment": "sandbox",
        "passkey": passkey,
        "retry_config": {"max_retries": 0},
    }
    config.update(overrides)
    return config


def _push_request(password: str = "", timestamp: str = "") -> dict[str, Any]:
    return {
        "BusinessShortCode": SHORTCODE,
        "TransactionType": "CustomerPayBillOnline",
        "Amount": 100,
        "PartyA": PHONE,
        "PartyB": SHORTCODE,
        "PhoneNumber": PHONE,
        "CallBackURL": "https://example.invalid/callback",
        "AccountReference": "REF123",
        "TransactionDesc": "Payment",
        "Password": password,
        "Timestamp": timestamp,
    }


def _query_request(password: str = "", timestamp: str = "") -> dict[str, Any]:
    return {
        "BusinessShortCode": str(SHORTCODE),
        "CheckoutRequestID": CHECKOUT_ID,
        "Password": password,
        "Timestamp": timestamp,
    }


def _mock_routes(router: respx.Router) -> tuple[Any, Any, Any]:
    auth = router.get(
        f"{BASE_URL}/oauth/v1/generate",
        params={"grant_type": "client_credentials"},
    ).respond(200, json={"access_token": ACCESS_TOKEN, "expires_in": 3599})
    push = router.post(f"{BASE_URL}{PUSH_PATH}").respond(200, json=_STK_RESPONSE)
    query = router.post(f"{BASE_URL}{QUERY_PATH}").respond(200, json=_STK_QUERY_RESPONSE)
    return auth, push, query


def _assert_no_http(router: respx.Router, routes: tuple[Any, Any, Any]) -> None:
    assert router.calls.call_count == 0
    assert all(route.call_count == 0 for route in routes)


def _assert_safe_error(
    error: BaseException,
    expected_fields: tuple[str, ...],
    logs: str = "",
    extra_forbidden: tuple[str, ...] = (),
) -> None:
    assert isinstance(error, ValidationError)
    assert type(error).__name__ == "ValidationError"
    rendered = "\n".join(
        [
            str(error),
            error.message,
            repr(error.to_dict()),
            logs,
        ]
    )
    for field in expected_fields:
        assert field in rendered
    for token in (*FORBIDDEN_TOKENS, *extra_forbidden):
        assert token not in rendered


class RecordingPost:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def __call__(self, operation: str, body: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((operation, body))
        return dict(_STK_RESPONSE if operation == "STK_PUSH" else _STK_QUERY_RESPONSE)


def _service(passkey: str | None) -> tuple[STKPushService, RecordingPost]:
    post = RecordingPost()
    return STKPushService(post, MpesaConfig(**_config(passkey))), post


@pytest.mark.parametrize(
    ("operation", "passkey", "password", "timestamp"),
    [
        pytest.param("push", None, "", "", id="push_no_passkey"),
        pytest.param("push", "   ", "", "", id="push_blank_passkey"),
        pytest.param("push", PASSKEY, EXPLICIT_PASSWORD, "", id="push_password_only"),
        pytest.param("push", PASSKEY, "", TIMESTAMP, id="push_timestamp_only"),
        pytest.param("query", None, "", "", id="query_no_passkey"),
        pytest.param("query", "   ", "", "", id="query_blank_passkey"),
        pytest.param("query", PASSKEY, EXPLICIT_PASSWORD, "", id="query_password_only"),
        pytest.param("query", PASSKEY, "", TIMESTAMP, id="query_timestamp_only"),
    ],
)
def test_sync_client_fails_closed_before_http(
    operation: str,
    passkey: str | None,
    password: str,
    timestamp: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="mpesa")
    with respx.mock(assert_all_called=False) as router:
        routes = _mock_routes(router)
        client = Mpesa(_config(passkey))
        try:
            request = _push_request(password, timestamp) if operation == "push" else _query_request(
                password, timestamp
            )
            call = client.stk_push if operation == "push" else client.stk_query
            with pytest.raises(ValidationError) as exc_info:
                call(request)
        finally:
            client.close()

    _assert_no_http(router, routes)
    _assert_safe_error(exc_info.value, ("STK", "Password", "Timestamp"), caplog.text)


@pytest.mark.anyio
@pytest.mark.parametrize("operation", ["push", "query"])
async def test_async_client_fails_closed_before_http(
    operation: str, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="mpesa")
    with respx.mock(assert_all_called=False) as router:
        routes = _mock_routes(router)
        client = AsyncMpesa(_config(None))
        try:
            call = client.stk_push if operation == "push" else client.stk_query
            request = _push_request() if operation == "push" else _query_request()
            with pytest.raises(ValidationError) as exc_info:
                await call(request)
        finally:
            await client.close()

    _assert_no_http(router, routes)
    _assert_safe_error(exc_info.value, ("STK", "Password", "Timestamp"), caplog.text)


@pytest.mark.parametrize("operation", ["initiate", "query"])
def test_service_fails_closed_before_post(
    operation: str, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG, logger="mpesa")
    service, post = _service(None)
    request = _push_request() if operation == "initiate" else _query_request()
    call = service.initiate if operation == "initiate" else service.query

    with pytest.raises(ValidationError) as exc_info:
        call(request)

    assert post.calls == []
    _assert_safe_error(exc_info.value, ("STK", "Password", "Timestamp"), caplog.text)


@pytest.mark.parametrize(
    ("passkey", "password", "timestamp", "fields"),
    [
        pytest.param(
            None,
            base64.b64encode(f"{SHORTCODE}{EXPLICIT_MIDDLE}{TIMESTAMP_13}".encode()).decode(),
            TIMESTAMP_13,
            ("Timestamp",),
            id="timestamp_13_digits",
        ),
        pytest.param(
            None,
            EXPLICIT_PASSWORD,
            NON_DIGIT_TIMESTAMP,
            ("Timestamp",),
            id="timestamp_non_digit",
        ),
        pytest.param(
            None,
            EXPLICIT_PASSWORD,
            UNICODE_DIGIT_TIMESTAMP,
            ("Timestamp",),
            id="timestamp_unicode_digits",
        ),
        pytest.param(
            None, BAD_BASE64_PASSWORD, TIMESTAMP, ("Password",), id="password_not_base64"
        ),
        pytest.param(
            None, UNPADDED_PASSWORD, TIMESTAMP, ("Password",), id="password_missing_padding"
        ),
        pytest.param(
            None,
            NON_CANONICAL_BASE64_PASSWORD,
            TIMESTAMP,
            ("Password",),
            id="password_non_canonical_base64",
        ),
        pytest.param(
            None, INVALID_UTF8_PASSWORD, TIMESTAMP, ("Password",), id="password_invalid_utf8"
        ),
        pytest.param(
            None,
            WRONG_SHORTCODE_PASSWORD,
            TIMESTAMP,
            ("BusinessShortCode", "Timestamp"),
            id="password_wrong_shortcode",
        ),
        pytest.param(
            None,
            EMPTY_MIDDLE_PASSWORD,
            TIMESTAMP,
            ("BusinessShortCode", "Timestamp"),
            id="password_empty_middle_segment",
        ),
        pytest.param(
            None,
            WRONG_SUFFIX_PASSWORD,
            TIMESTAMP,
            ("BusinessShortCode", "Timestamp"),
            id="password_wrong_timestamp_suffix",
        ),
        pytest.param(
            PASSKEY,
            PASSKEY_MISMATCH_PASSWORD,
            TIMESTAMP,
            ("Password", "passkey"),
            id="password_middle_mismatch_with_configured_passkey",
        ),
    ],
)
def test_explicit_values_are_validated_before_http(
    passkey: str | None,
    password: str,
    timestamp: str,
    fields: tuple[str, ...],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="mpesa")
    with respx.mock(assert_all_called=False) as router:
        routes = _mock_routes(router)
        client = Mpesa(_config(passkey))
        try:
            with pytest.raises(ValidationError) as exc_info:
                client.stk_push(_push_request(password, timestamp))
        finally:
            client.close()

    _assert_no_http(router, routes)
    _assert_safe_error(exc_info.value, fields, caplog.text)


def _apply_generation_case(monkeypatch: pytest.MonkeyPatch, case: str) -> None:
    if case == "timestamp_13_digits":
        monkeypatch.setattr("daraja.utils.generate_timestamp", lambda: TIMESTAMP_13)
        return

    monkeypatch.setattr("daraja.utils.generate_timestamp", lambda: TIMESTAMP)
    if case == "password_not_base64":
        monkeypatch.setattr("daraja.utils.generate_password", lambda *_: BAD_BASE64_PASSWORD)
    else:
        monkeypatch.setattr(
            "daraja.utils.generate_password",
            lambda shortcode, _passkey, timestamp: base64.b64encode(
                f"{shortcode}{BAD_MIDDLE}{timestamp}".encode()
            ).decode(),
        )


@pytest.mark.parametrize(
    "case",
    ["timestamp_13_digits", "password_not_base64", "password_wrong_passkey_derivation"],
)
@pytest.mark.parametrize("entrypoint", ["sync", "async", "service"])
@pytest.mark.anyio
async def test_generated_values_are_validated_before_http(
    case: str,
    entrypoint: str,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="mpesa")
    _apply_generation_case(monkeypatch, case)
    fields = ("Timestamp",) if case == "timestamp_13_digits" else ("Password",)
    extra_forbidden = (BAD_MIDDLE, BAD_BASE64_PASSWORD)

    if entrypoint == "service":
        service, post = _service(PASSKEY)
        with pytest.raises(ValidationError) as exc_info:
            service.initiate(_push_request())
        assert post.calls == []
        _assert_safe_error(exc_info.value, fields, caplog.text, extra_forbidden)
        return

    with respx.mock(assert_all_called=False) as router:
        routes = _mock_routes(router)
        if entrypoint == "sync":
            client = Mpesa(_config(PASSKEY))
            try:
                with pytest.raises(ValidationError) as exc_info:
                    client.stk_push(_push_request())
            finally:
                client.close()
        else:
            client = AsyncMpesa(_config(PASSKEY))
            try:
                with pytest.raises(ValidationError) as exc_info:
                    await client.stk_push(_push_request())
            finally:
                await client.close()

    _assert_no_http(router, routes)
    _assert_safe_error(exc_info.value, fields, caplog.text, extra_forbidden)


@pytest.mark.parametrize("operation", ["push", "query"])
def test_valid_explicit_values_without_passkey_are_sent_once(operation: str) -> None:
    with respx.mock(assert_all_called=False) as router:
        auth, push, query = _mock_routes(router)
        client = Mpesa(_config(None))
        try:
            call = client.stk_push if operation == "push" else client.stk_query
            request = (
                _push_request(EXPLICIT_PASSWORD, TIMESTAMP)
                if operation == "push"
                else _query_request(EXPLICIT_PASSWORD, TIMESTAMP)
            )
            result = call(request)
            assert result.ResponseCode == "0"
        finally:
            client.close()

    route = push if operation == "push" else query
    assert auth.call_count == 1
    assert route.call_count == 1
    body = json.loads(route.calls.last.request.content)
    assert body["Password"] == EXPLICIT_PASSWORD
    assert body["Timestamp"] == TIMESTAMP


@pytest.mark.parametrize("operation", ["push", "query"])
def test_valid_generated_values_with_passkey_decode_exactly(operation: str) -> None:
    with respx.mock(assert_all_called=False) as router:
        auth, push, query = _mock_routes(router)
        client = Mpesa(_config(PASSKEY))
        try:
            call = client.stk_push if operation == "push" else client.stk_query
            request = _push_request() if operation == "push" else _query_request()
            result = call(request)
            assert result.ResponseCode == "0"
        finally:
            client.close()

    route = push if operation == "push" else query
    assert auth.call_count == 1
    assert route.call_count == 1
    body = json.loads(route.calls.last.request.content)
    assert re.fullmatch(r"\d{14}", body["Timestamp"])
    decoded = base64.b64decode(body["Password"], validate=True).decode()
    assert decoded == f"{SHORTCODE}{PASSKEY}{body['Timestamp']}"
