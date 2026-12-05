"""Tests for daraja.exceptions helpers."""

import pytest

from daraja.exceptions import (
    APIConnectionError,
    AuthenticationError,
    CircuitBreakerOpenError,
    MpesaError,
    RateLimitError,
    TimeoutError,
    ValidationError,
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
    """FR-18/AC-23: serialized errors apply the shared redaction policy."""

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
        assert data["raw_response"]["consumerSecret"] == "[REDACTED]"
        assert data["raw_response"]["securityCredential"] == "[REDACTED]"
        assert data["raw_response"]["phoneNumber"] == "2547******78"
        assert data["raw_response"]["idNumber"] == "[REDACTED]"
        assert data["raw_response"]["amount"] == 100
        assert "abc123" not in data["message"]

    def test_none_raw_response_stays_none(self):
        assert MpesaError("boom").to_dict()["raw_response"] is None
