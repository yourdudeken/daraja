"""Tests for daraja.exceptions helpers."""


from daraja.exceptions import (
    APIConnectionError,
    AuthenticationError,
    CircuitBreakerOpenError,
    MpesaError,
    RateLimitError,
    TimeoutError,
    is_mpesa_error,
)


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
