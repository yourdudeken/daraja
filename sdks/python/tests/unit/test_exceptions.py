"""Tests for daraja.exceptions helpers."""

import pytest

from daraja.exceptions import (
    APIConnectionError,
    AuthenticationError,
    CircuitBreakerOpenError,
    MpesaAPIError,
    MpesaError,
    RateLimitError,
    TimeoutError,
    ValidationError,
    error_category,
    is_mpesa_error,
)
from daraja.models import STKPushResponse, parse_typed


class TestCircuitBreakerOpenError:
    """AC-24: the breaker error is part of the public error hierarchy."""

    def test_subclasses_mpesa_error(self):
        err = CircuitBreakerOpenError("Circuit breaker is open")
        assert isinstance(err, MpesaError)
        assert is_mpesa_error(err) is True

    def test_generic_mpesa_handler_catches_it(self):
        caught = None
        try:
            raise CircuitBreakerOpenError("Circuit breaker is open")
        except MpesaError as err:
            caught = err
        assert isinstance(caught, CircuitBreakerOpenError)

    def test_importable_from_root_and_utils(self):
        import daraja
        from daraja.utils.circuit_breaker import CircuitBreakerOpenError as FromUtils

        assert daraja.CircuitBreakerOpenError is CircuitBreakerOpenError
        assert FromUtils is CircuitBreakerOpenError
        assert "CircuitBreakerOpenError" in daraja.__all__


class TestParseTyped:
    """FR-14, AC-18, AC-19: wire parsing errors are SDK taxonomy errors."""

    def test_valid_payload_returns_model(self):
        result = parse_typed(
            STKPushResponse,
            {
                "MerchantRequestID": "m",
                "CheckoutRequestID": "c",
                "ResponseCode": "0",
                "ResponseDescription": "ok",
                "CustomerMessage": "ok",
            },
        )
        assert result.ResponseCode == "0"

    def test_invalid_payload_is_wrapped_without_values(self):
        with pytest.raises(ValidationError, match="Invalid response payload") as exc_info:
            parse_typed(STKPushResponse, {"ResponseCode": "0", "secret": "customer-data"})
        err = exc_info.value
        assert err.raw_response is None
        assert "customer-data" not in str(err)
        assert err.cause is not None

    def test_non_object_payload_is_rejected(self):
        with pytest.raises(ValidationError, match="expected a JSON object"):
            parse_typed(STKPushResponse, ["not", "an", "object"])

    def test_request_id_is_preserved(self):
        with pytest.raises(ValidationError) as exc_info:
            parse_typed(STKPushResponse, {}, request_id="req-1")
        assert exc_info.value.request_id == "req-1"


class TestIsMpesaError:
    def test_none_returns_false(self):
        assert is_mpesa_error(None) is False

    def test_direct_mpesa_error(self):
        assert is_mpesa_error(MpesaError("boom")) is True
        assert is_mpesa_error(AuthenticationError("boom")) is True
        assert is_mpesa_error(RateLimitError("boom")) is True
        assert is_mpesa_error(TimeoutError("boom")) is True
        assert is_mpesa_error(APIConnectionError("boom")) is True

    def test_chained_cause(self):
        inner = MpesaError("inner")
        outer = RuntimeError("outer")
        outer.__cause__ = inner
        assert is_mpesa_error(outer) is True

    def test_deeply_chained_cause(self):
        inner = MpesaError("inner")
        middle = ValueError("middle")
        middle.__cause__ = inner
        outer = RuntimeError("outer")
        outer.__cause__ = middle
        assert is_mpesa_error(outer) is True

    def test_non_mpesa_error(self):
        assert is_mpesa_error(ValueError("nope")) is False
        assert is_mpesa_error("string") is False
        assert is_mpesa_error(42) is False

    def test_chained_non_mpesa_cause(self):
        outer = RuntimeError("outer")
        outer.__cause__ = ValueError("inner")
        assert is_mpesa_error(outer) is False

    def test_implicit_context_chain_is_followed(self):
        """Raising without ``from`` chains the handled error as ``__context__``."""
        try:
            try:
                raise MpesaError("inner")
            except MpesaError:
                raise RuntimeError("outer")
        except RuntimeError as outer:
            assert outer.__cause__ is None
            assert isinstance(outer.__context__, MpesaError)
            assert is_mpesa_error(outer) is True

    def test_context_chain_is_walked_through_several_links(self):
        try:
            try:
                try:
                    raise MpesaError("inner")
                except MpesaError:
                    raise ValueError("middle")
            except ValueError:
                raise RuntimeError("outer")
        except RuntimeError as outer:
            assert is_mpesa_error(outer) is True

    def test_a_chain_that_loops_back_terminates(self):
        first = RuntimeError("first")
        second = RuntimeError("second")
        first.__cause__ = second
        second.__cause__ = first
        assert is_mpesa_error(first) is False
        assert is_mpesa_error(second) is False

class TestToDictRedaction:
    """FR-18/AC-23/AC-49: serialized errors apply the shared redaction policy
    and emit the canonical camelCase diagnostic shape."""

    def test_raw_response_secrets_and_pii_are_redacted(self):
        err = APIConnectionError(
            "failed token=abc123",
            raw_response={
                "consumerSecret": "topsecret",
                "securityCredential": {"nested": "value"},
                "phoneNumber": "254712345678",
                "idNumber": "12345678",
                "amount": 100,
            },
        )
        data = err.to_dict()
        assert "topsecret" not in str(data)
        assert data["rawResponse"]["consumerSecret"] == "[REDACTED]"
        assert data["rawResponse"]["securityCredential"] == "[REDACTED]"
        assert data["rawResponse"]["phoneNumber"] == "2547******78"
        assert data["rawResponse"]["idNumber"] == "[REDACTED]"
        assert data["rawResponse"]["amount"] == 100
        assert "abc123" not in data["message"]

    def test_none_raw_response_stays_none(self):
        assert MpesaError("boom").to_dict()["rawResponse"] is None

    def test_canonical_diagnostic_shape(self):
        """AC-49: one allowlisted camelCase shape with typed cause and real duration."""
        inner = AuthenticationError("token=secret rejected")
        err = MpesaAPIError(
            "provider failed",
            status_code=400,
            error_code="400.002.02",
            request_id="req-1",
            operation="stk_push",
            environment="sandbox",
            duration_ms=12.5,
            cause=inner,
        )
        data = err.to_dict()
        assert set(data) == {
            "name",
            "category",
            "message",
            "statusCode",
            "errorCode",
            "requestId",
            "retryAfter",
            "operation",
            "environment",
            "durationMs",
            "cause",
            "rawResponse",
        }
        assert data["name"] == "MpesaAPIError"
        assert data["category"] == "provider"
        assert data["errorCode"] == "400.002.02"
        assert data["operation"] == "stk_push"
        assert data["environment"] == "sandbox"
        assert data["durationMs"] == 12.5
        assert data["cause"]["name"] == "AuthenticationError"
        assert data["cause"]["category"] == "authentication"
        assert "secret rejected" not in str(data["cause"])
        assert data["cause"]["message"] == "token=[REDACTED] rejected"

    def test_rate_limit_retry_after_is_present(self):
        data = RateLimitError("slow down", retry_after=30).to_dict()
        assert data["category"] == "rate-limit"
        assert data["retryAfter"] == 30

    def test_error_category_unwraps_nested_cause(self):
        inner = ValidationError("bad request")
        middle = RuntimeError("wrapped")
        middle.__cause__ = inner
        outer = RuntimeError("outer")
        outer.__cause__ = middle
        assert error_category(outer) == "validation"
        assert error_category(inner) == "validation"
        assert error_category(RuntimeError("plain")) is None
