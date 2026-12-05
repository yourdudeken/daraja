"""Webhook authenticity fails closed in every ingress path.

- Verification is an internal SDK policy enabled by default.
- Secret, header, algorithm, raw body, and check value must be explicit.
- Missing or mismatched inputs reject before any handler runs.
- No canonical provider signature header is assumed.
"""

from __future__ import annotations

import hashlib
import hmac
import json

import pytest

from daraja.exceptions import ValidationError, WebhookVerificationError
from daraja.middleware import create_fastapi_router
from daraja.middleware.django import create_django_view
from daraja.middleware.flask import create_flask_blueprint
from daraja.webhooks import WebhookManager, WebhookVerificationContext

CHECK_HEADER = "x-internal-callback-check"
SECRET = "synthetic-policy-secret"
ALGORITHM = "hmac-sha256"


def _sign(raw: bytes, secret: str = SECRET) -> str:
    return hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()


def _stk_body() -> dict:
    return {
        "Body": {
            "stkCallback": {
                "MerchantRequestID": "m1",
                "CheckoutRequestID": "c1",
                "ResultCode": 0,
                "ResultDesc": "ok",
            }
        }
    }


def _manager(**overrides: object) -> WebhookManager:
    options: dict[str, object] = {
        "secret": SECRET,
        "header": CHECK_HEADER,
        "algorithm": ALGORITHM,
    }
    options.update(overrides)
    return WebhookManager(**options)  # type: ignore[arg-type]


def _context(raw: str, check_value: str | None = None) -> WebhookVerificationContext:
    return WebhookVerificationContext(
        raw_body=raw,
        check_value=check_value if check_value is not None else _sign(raw.encode()),
    )


class TestManagerFailClosed:
    def test_defaults_to_enabled_but_rejects_without_an_explicit_policy(self) -> None:
        manager = WebhookManager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))

        assert manager.verification_enabled is True
        assert manager.has_complete_policy is False
        with pytest.raises(WebhookVerificationError):
            manager.emit("stk:callback", _stk_body())
        assert handled == []

    def test_complete_policy_dispatches_only_for_a_valid_raw_body(self) -> None:
        manager = _manager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        raw = json.dumps(_stk_body())

        manager.emit("stk:callback", _stk_body(), _context(raw))
        assert len(handled) == 1

        with pytest.raises(WebhookVerificationError):
            manager.emit("stk:callback", _stk_body(), _context(raw, check_value="deadbeef"))
        assert len(handled) == 1

    def test_missing_explicit_policy_values_reject(self) -> None:
        partial_managers = [
            WebhookManager(header=CHECK_HEADER, algorithm=ALGORITHM),
            WebhookManager(secret=SECRET, algorithm=ALGORITHM),
            WebhookManager(secret=SECRET, header=CHECK_HEADER),
            WebhookManager(secret=SECRET, header=CHECK_HEADER, algorithm="unsupported"),
        ]
        raw = json.dumps(_stk_body())
        context = WebhookVerificationContext(raw_body=raw, check_value=_sign(raw.encode()))

        for manager in partial_managers:
            handled: list[object] = []
            manager.on("stk:callback", lambda _event, payload: handled.append(payload))
            with pytest.raises(WebhookVerificationError):
                manager.emit("stk:callback", _stk_body(), context)
            assert handled == []

    def test_verify_raw_body_requires_raw_body_and_check_value(self) -> None:
        manager = _manager()
        signature = _sign(b'{"a":1}')
        assert manager.verify_raw_body('{"a":1}', signature) is True  # type: ignore[arg-type]
        assert manager.verify_raw_body(None, signature) is False  # type: ignore[arg-type]
        assert manager.verify_raw_body("", signature) is False
        assert manager.verify_raw_body('{"a":1}', None) is False  # type: ignore[arg-type]
        assert manager.verify_raw_body('{"a":1}', "") is False

    def test_verify_signature_without_any_secret_returns_false(self) -> None:
        assert WebhookManager().verify_signature("payload", "sig") is False

    def test_non_ascii_check_value_fails_closed_instead_of_raising(self) -> None:
        manager = _manager()
        payload = '{"a":1}'
        assert manager.verify_signature(payload, "éé") is False
        assert manager.verify_signature(payload, "\xff\xfe") is False
        assert manager.verify_raw_body(payload, _sign(payload.encode())) is True

    def test_explicit_opt_out_allows_trusted_direct_dispatch(self) -> None:
        manager = WebhookManager(verify_signature=False)
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        manager.emit("stk:callback", _stk_body())
        assert len(handled) == 1


class TestMiddlewareFailClosed:
    def test_default_construction_rejects_requests_without_a_policy(self) -> None:
        from flask import Flask

        manager = WebhookManager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))

        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager))

        with app.test_client() as client:
            resp = client.post(
                "/mpesa/webhook",
                data=json.dumps(_stk_body()),
                content_type="application/json",
                headers={CHECK_HEADER: "deadbeef"},
            )
        assert resp.status_code == 401
        assert handled == []

    def test_non_utf8_body_is_rejected_as_bad_request(self) -> None:
        from flask import Flask

        manager = _manager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager))

        utf16_body = json.dumps(_stk_body()).encode("utf-16")
        with app.test_client() as client:
            resp = client.post(
                "/mpesa/webhook",
                data=utf16_body,
                content_type="application/json; charset=utf-16",
                headers={CHECK_HEADER: _sign(utf16_body)},
            )
        assert resp.status_code == 400
        assert handled == []

    def test_explicit_opt_out_allows_construction_without_secret(self) -> None:
        from flask import Flask

        app = Flask(__name__)
        app.register_blueprint(
            create_flask_blueprint(WebhookManager(), verify_signature=False)
        )

        with app.test_client() as client:
            resp = client.post("/mpesa/webhook", json=_stk_body())
        assert resp.status_code == 200

    def test_flask_valid_raw_body_passes_and_tampered_body_is_rejected(self) -> None:
        from flask import Flask

        manager = _manager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager))

        raw = json.dumps(_stk_body()).encode()
        tampered = json.dumps({"Body": {"stkCallback": {"ResultCode": 1}}}).encode()
        with app.test_client() as client:
            valid = client.post(
                "/mpesa/webhook",
                data=raw,
                content_type="application/json",
                headers={CHECK_HEADER: _sign(raw)},
            )
            invalid = client.post(
                "/mpesa/webhook",
                data=tampered,
                content_type="application/json",
                headers={CHECK_HEADER: _sign(raw)},
            )
        assert valid.status_code == 200
        assert invalid.status_code == 401
        assert len(handled) == 1

    def test_fastify_router_rejects_when_no_policy_is_configured(self) -> None:
        pytest.importorskip("fastapi")
        from fastapi import FastAPI
        from fastapi.testclient import TestClient

        manager = WebhookManager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        app = FastAPI()
        app.include_router(create_fastapi_router(manager))

        raw = json.dumps(_stk_body()).encode()
        with TestClient(app) as client:
            resp = client.post(
                "/mpesa/webhook",
                content=raw,
                headers={"content-type": "application/json", CHECK_HEADER: _sign(raw)},
            )
        assert resp.status_code == 401
        assert handled == []

    def test_django_view_rejects_when_no_policy_is_configured(self) -> None:
        pytest.importorskip("django")
        from django.conf import settings

        if not settings.configured:
            settings.configure(USE_TZ=True)
        from django.test import RequestFactory

        manager = WebhookManager()
        handled: list[object] = []
        manager.on("stk:callback", lambda _event, payload: handled.append(payload))
        view = create_django_view(manager)
        raw = json.dumps(_stk_body()).encode()

        request = RequestFactory().post(
            "/mpesa/webhook",
            data=raw,
            content_type="application/json",
            **{CHECK_HEADER: _sign(raw)},
        )
        response = view(request)
        assert response.status_code == 401
        assert handled == []


class TestStkCallbackParsing:
    """FR-14, AC-18: malformed callback bodies stay inside the SDK taxonomy."""

    def test_malformed_stk_callback_is_a_validation_error(self) -> None:
        manager = WebhookManager()
        with pytest.raises(ValidationError, match="STK callback") as exc_info:
            manager.parse_stk_callback({"Body": {"stkCallback": {"secret": "customer-data"}}})
        err = exc_info.value
        assert err.raw_response is None
        assert "customer-data" not in str(err)
