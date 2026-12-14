"""Tests for middleware: webhook routing, signatures, invalid payloads, and health views."""

import hashlib
import hmac
import json

import pytest

from daraja.exceptions import ValidationError
from daraja.middleware import create_fastapi_router
from daraja.middleware.django import create_django_health_view, create_django_view
from daraja.middleware.flask import create_flask_blueprint
from daraja.models import classify_c2b_payload
from daraja.webhooks import WebhookManager

CHECK_HEADER = "x-internal-callback-check"
ALGORITHM = "hmac-sha256"
SECRET = "secret"


class RecordingManager(WebhookManager):
    def __init__(self):
        super().__init__(verify_signature=False)
        self.emitted = []

    def emit(self, event_type, payload, context=None):
        self.emitted.append((event_type, payload))

    def dispatch_verified_event(self, event_type, payload):
        self.emitted.append((event_type, payload))


def b2b_result_body():
    return {
        "Result": {
            "ResultType": "0",
            "ResultCode": "0",
            "ResultDesc": "The service request is processed successfully",
            "OriginatorConversationID": "626f6ddf-ab37-4650-b882-b1de92ec9aa4",
            "TransactionID": "QKA81LK5CY",
            "ResultParameters": {
                "ResultParameter": [
                    {"Key": "DebitAccountBalance", "Value": "100"},
                    {
                        "Key": "DebitPartyAffectedAccountBalance",
                        "Value": "Working Account|KES|346568.83",
                    },
                    {"Key": "TransCompletedTime", "Value": "20221110110717"},
                    {"Key": "ReceiverPartyPublicName", "Value": "000000- Biller Company"},
                    {"Key": "Currency", "Value": "KES"},
                ]
            },
        }
    }


def b2c_result_body():
    return {
        "Result": {
            "ResultType": 0,
            "ResultCode": 0,
            "ResultDesc": "The service request is processed successfully.",
            "TransactionID": "SG632NMUAB",
            "ResultParameters": {
                "ResultParameter": [
                    {"Key": "TransactionAmount", "Value": 10},
                    {"Key": "TransactionReceipt", "Value": "SG632NMUAB"},
                    {
                        "Key": "ReceiverPartyPublicName",
                        "Value": "254705912645 - NICHOLAS JOHN SONGOK",
                    },
                    {"Key": "TransactionCompletedDateTime", "Value": "06.07.2024 22:48:52"},
                    {"Key": "B2CUtilityAccountAvailableFunds", "Value": 8959269.6},
                    {"Key": "B2CWorkingAccountAvailableFunds", "Value": 1199371.0},
                ]
            },
        }
    }


def _sign(payload: dict, secret: str) -> str:
    raw = json.dumps(payload).encode()
    return hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()


def _stk_body():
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


def _balance_body():
    return {
        "Result": {
            "ResultType": "0",
            "ResultCode": "0",
            "ResultDesc": "ok",
            "OriginatorConversationID": "o1",
            "ConversationID": "c1",
            "TransactionID": "t1",
            "ResultParameters": {
                "ResultParameter": [
                    {"Key": "AccountBalance", "Value": "Working Account|KES|1.0|1.0|0.0|0.0"}
                ]
            },
        }
    }


def _status_body():
    return {
        "Result": {
            "ResultType": "0",
            "ResultCode": "0",
            "ResultDesc": "ok",
            "OriginatorConversationID": "o1",
            "ConversationID": "c1",
            "TransactionID": "t1",
            "ResultParameters": {
                "ResultParameter": [{"Key": "TransactionStatus", "Value": "Completed"}]
            },
        }
    }


def _reversal_body():
    return {
        "Result": {
            "ResultType": "0",
            "ResultCode": "0",
            "ResultDesc": "ok",
            "OriginatorConversationID": "o1",
            "ConversationID": "c1",
            "TransactionID": "t1",
            "ResultParameters": {
                "ResultParameter": [{"Key": "OriginalTransactionID", "Value": "t0"}]
            },
        }
    }


def _c2b_confirmation_body():
    return {
        "TransactionType": "Pay Bill",
        "TransID": "RKTQDMWYCK",
        "TransTime": "20191122063845",
        "TransAmount": "10.00",
        "BusinessShortCode": "600988",
        "BillRefNumber": "INV001",
        "OrgAccountBalance": "100.00",
        "MSISDN": "254708374149",
        "FirstName": "John",
        "LastName": "Doe",
    }


def _c2b_validation_body():
    # Both C2B callbacks carry a TransID; the blank OrgAccountBalance is the
    # validation-shape discriminator (FR-08, AC-12).
    return {
        "TransactionType": "Pay Bill",
        "TransID": "RKTQDMWYCK",
        "TransTime": "20191122063845",
        "TransAmount": "10.00",
        "BusinessShortCode": "600988",
        "BillRefNumber": "INV001",
        "OrgAccountBalance": "",
        "MSISDN": "254708374149",
        "FirstName": "John",
        "LastName": "Doe",
    }


def test_classify_c2b_payload_by_shape():
    assert classify_c2b_payload(_c2b_validation_body()) == "c2b:validation"
    assert classify_c2b_payload(_c2b_confirmation_body()) == "c2b:confirmation"


def test_classify_c2b_payload_rejects_ambiguous_shape():
    body = _c2b_confirmation_body()
    del body["TransID"]
    with pytest.raises(ValidationError, match="Ambiguous"):
        classify_c2b_payload(body)


def test_fastapi_routes_b2b_result():
    manager = RecordingManager()
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(create_fastapi_router(manager, verify_signature=False))
    client = TestClient(app)

    resp = client.post("/mpesa/webhook", json=b2b_result_body())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2b:result"


def test_fastapi_keeps_routing_b2c_result():
    manager = RecordingManager()
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(create_fastapi_router(manager, verify_signature=False))
    client = TestClient(app)

    resp = client.post("/mpesa/webhook", json=b2c_result_body())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2c:result"


def test_fastapi_routes_c2b_validation_with_transid():
    manager = RecordingManager()
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(create_fastapi_router(manager, verify_signature=False))
    client = TestClient(app)

    resp = client.post("/mpesa/webhook", json=_c2b_validation_body())
    assert resp.status_code == 200
    assert manager.emitted[0][0] == "c2b:validation"


def test_fastapi_rejects_ambiguous_c2b_payload():
    manager = RecordingManager()
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(create_fastapi_router(manager, verify_signature=False))
    client = TestClient(app)

    body = _c2b_confirmation_body()
    del body["TransID"]
    resp = client.post("/mpesa/webhook", json=body)
    assert resp.status_code == 400
    assert manager.emitted == []


def test_flask_routes_b2b_result():
    manager = RecordingManager()
    from flask import Flask

    app = Flask(__name__)
    app.register_blueprint(create_flask_blueprint(manager, verify_signature=False))

    with app.test_client() as client:
        resp = client.post("/mpesa/webhook", json=b2b_result_body())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2b:result"


def test_flask_keeps_routing_b2c_result():
    manager = RecordingManager()
    from flask import Flask

    app = Flask(__name__)
    app.register_blueprint(create_flask_blueprint(manager, verify_signature=False))

    with app.test_client() as client:
        resp = client.post("/mpesa/webhook", json=b2c_result_body())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2c:result"


def test_django_routes_b2b_result():
    from django.conf import settings as django_settings

    if not django_settings.configured:
        django_settings.configure()

    manager = RecordingManager()
    view = create_django_view(manager, verify_signature=False)

    class FakeRequest:
        method = "POST"
        body = json.dumps(b2b_result_body()).encode()

        def __init__(self):
            self.headers = {}

    resp = view(FakeRequest())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2b:result"


def test_django_keeps_routing_b2c_result():
    from django.conf import settings as django_settings

    if not django_settings.configured:
        django_settings.configure()

    manager = RecordingManager()
    view = create_django_view(manager, verify_signature=False)

    class FakeRequest:
        method = "POST"
        body = json.dumps(b2c_result_body()).encode()

        def __init__(self):
            self.headers = {}

    resp = view(FakeRequest())
    assert resp.status_code == 200
    assert manager.emitted, "expected an event to be emitted"
    assert manager.emitted[0][0] == "b2c:result"


class TestDjangoMiddleware:
    def _configure_django(self):
        from django.conf import settings as django_settings

        if not django_settings.configured:
            django_settings.configure()

    def test_stk_callback_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_stk_body()).encode()

            def __init__(self):
                self.headers = {}

        resp = view(FakeRequest())
        assert resp.status_code == 200
        assert manager.emitted[0][0] == "stk:callback"

    def test_account_balance_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_balance_body()).encode()

            def __init__(self):
                self.headers = {}

        view(FakeRequest())
        assert manager.emitted[0][0] == "account:balance"

    def test_transaction_status_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_status_body()).encode()

            def __init__(self):
                self.headers = {}

        view(FakeRequest())
        assert manager.emitted[0][0] == "transaction:status"

    def test_reversal_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_reversal_body()).encode()

            def __init__(self):
                self.headers = {}

        view(FakeRequest())
        assert manager.emitted[0][0] == "reversal:result"

    def test_c2b_confirmation_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_c2b_confirmation_body()).encode()

            def __init__(self):
                self.headers = {}

        view(FakeRequest())
        assert manager.emitted[0][0] == "c2b:confirmation"

    def test_c2b_validation_routing(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_c2b_validation_body()).encode()

            def __init__(self):
                self.headers = {}

        view(FakeRequest())
        assert manager.emitted[0][0] == "c2b:validation"

    def test_invalid_json_returns_400(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = b"not-json"

            def __init__(self):
                self.headers = {}

        resp = view(FakeRequest())
        assert resp.status_code == 400

    def test_unknown_event_returns_400(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, verify_signature=False)

        class FakeRequest:
            method = "POST"
            body = json.dumps({"unrelated": True}).encode()

            def __init__(self):
                self.headers = {}

        resp = view(FakeRequest())
        assert resp.status_code == 400

    def test_missing_signature_returns_401(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, secret=SECRET, header=CHECK_HEADER, algorithm=ALGORITHM)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_stk_body()).encode()

            def __init__(self):
                self.headers = {}

        resp = view(FakeRequest())
        assert resp.status_code == 401

    def test_invalid_signature_returns_401(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, secret=SECRET, header=CHECK_HEADER, algorithm=ALGORITHM)

        class FakeRequest:
            method = "POST"
            body = json.dumps(_stk_body()).encode()

            def __init__(self):
                self.headers = {CHECK_HEADER: "wrong"}

        resp = view(FakeRequest())
        assert resp.status_code == 401

    def test_valid_signature_passes(self):
        self._configure_django()
        manager = RecordingManager()
        view = create_django_view(manager, secret=SECRET, header=CHECK_HEADER, algorithm=ALGORITHM)
        payload = _stk_body()
        signature = _sign(payload, "secret")

        class FakeRequest:
            method = "POST"
            body = json.dumps(payload).encode()

            def __init__(self):
                self.headers = {CHECK_HEADER: signature}

        resp = view(FakeRequest())
        assert resp.status_code == 200
        assert manager.emitted[0][0] == "stk:callback"

    def test_health_view_healthy(self):
        self._configure_django()

        class FakeClient:
            environment = "sandbox"

            def check_token(self):
                return True

        view = create_django_health_view(FakeClient())  # type: ignore[arg-type]

        class FakeRequest:
            pass

        resp = view(FakeRequest())
        assert resp.status_code == 200
        body = json.loads(resp.content)
        assert body["status"] == "healthy"
        assert body["tokenOk"] is True
        assert body["environment"] == "sandbox"
        assert body["runtime"]["name"] == "python"
        assert "checkedAt" in body
        assert set(body) == {"status", "tokenOk", "environment", "runtime", "checkedAt"}

    def test_health_view_degraded(self):
        self._configure_django()

        class FakeClient:
            environment = "sandbox"

            def check_token(self):
                return False

        view = create_django_health_view(FakeClient())  # type: ignore[arg-type]

        class FakeRequest:
            pass

        resp = view(FakeRequest())
        assert resp.status_code == 503
        assert json.loads(resp.content)["status"] == "degraded"


class TestFlaskMiddleware:
    def test_stk_callback_routing(self):
        from flask import Flask

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager, verify_signature=False))

        with app.test_client() as client:
            resp = client.post("/mpesa/webhook", json=_stk_body())
        assert resp.status_code == 200
        assert manager.emitted[0][0] == "stk:callback"

    def test_invalid_json_returns_400(self):
        from flask import Flask

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager, verify_signature=False))

        with app.test_client() as client:
            resp = client.post("/mpesa/webhook", data="not-json", content_type="application/json")
        assert resp.status_code == 400

    def test_unknown_event_returns_400(self):
        from flask import Flask

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(create_flask_blueprint(manager, verify_signature=False))

        with app.test_client() as client:
            resp = client.post("/mpesa/webhook", json={"unrelated": True})
        assert resp.status_code == 400

    def test_missing_signature_returns_401(self):
        from flask import Flask

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(
            create_flask_blueprint(
                manager, secret=SECRET, header=CHECK_HEADER, algorithm=ALGORITHM
            )
        )

        with app.test_client() as client:
            resp = client.post("/mpesa/webhook", json=_stk_body())
        assert resp.status_code == 401

    def test_valid_signature_passes(self):
        from flask import Flask

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(
            create_flask_blueprint(
                manager, secret=SECRET, header=CHECK_HEADER, algorithm=ALGORITHM
            )
        )
        body = _stk_body()
        signature = _sign(body, "secret")

        with app.test_client() as client:
            resp = client.post(
                "/mpesa/webhook",
                data=json.dumps(body),
                content_type="application/json",
                headers={CHECK_HEADER: signature},
            )
        assert resp.status_code == 200
        assert manager.emitted[0][0] == "stk:callback"

    def test_health_route_healthy(self):
        from flask import Flask

        class FakeClient:
            environment = "sandbox"

            def check_token(self):
                return True

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(
            create_flask_blueprint(manager, mpesa_client=FakeClient(), verify_signature=False)  # type: ignore[arg-type]
        )

        with app.test_client() as client:
            resp = client.get("/mpesa/health")
        assert resp.status_code == 200
        body = resp.get_json()
        assert body["status"] == "healthy"
        assert body["tokenOk"] is True
        assert body["environment"] == "sandbox"
        assert body["runtime"]["name"] == "python"
        assert "checkedAt" in body
        assert set(body) == {"status", "tokenOk", "environment", "runtime", "checkedAt"}

    def test_health_route_degraded(self):
        from flask import Flask

        class FakeClient:
            environment = "sandbox"

            def check_token(self):
                return False

        manager = RecordingManager()
        app = Flask(__name__)
        app.register_blueprint(
            create_flask_blueprint(manager, mpesa_client=FakeClient(), verify_signature=False)  # type: ignore[arg-type]
        )

        with app.test_client() as client:
            resp = client.get("/mpesa/health")
        assert resp.status_code == 503
        assert resp.get_json()["status"] == "degraded"
