from typing import Any


class MpesaError(Exception):
    def __init__(
        self,
        message: str = "An M-Pesa API error occurred",
        *,
        status_code: int | None = None,
        request_id: str | None = None,
        raw_response: Any | None = None,
        cause: Exception | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.request_id = request_id
        self.raw_response = raw_response
        self.cause = cause

    def to_dict(self) -> dict[str, Any]:
        # Import lazily: `daraja.utils` imports this module, so a top-level
        # import here would create a cycle during package initialisation.
        from daraja.utils.redaction import redact

        return {
            "name": self.__class__.__name__,
            "message": redact(self.message),
            "status_code": self.status_code,
            "request_id": self.request_id,
            # Provider bodies are untrusted and may echo credentials or PII;
            # the shared policy runs before the dict leaves the process
            # (FR-18, AC-23).
            "raw_response": redact(self.raw_response) if self.raw_response is not None else None,
        }


class AuthenticationError(MpesaError):
    def __init__(
        self,
        message: str = "Authentication failed. Check your consumer key and secret.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


class ValidationError(MpesaError):
    def __init__(
        self,
        message: str = "Request validation failed.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


class TimeoutError(MpesaError):
    def __init__(
        self,
        message: str = "Request timed out.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


class APIConnectionError(MpesaError):
    def __init__(
        self,
        message: str = "Failed to connect to M-Pesa API.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


class RateLimitError(MpesaError):
    def __init__(
        self,
        message: str = "Rate limit exceeded.",
        *,
        retry_after: int | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)
        self.retry_after = retry_after


class MpesaAPIError(MpesaError):
    def __init__(
        self,
        message: str,
        *,
        error_code: str | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)
        self.error_code = error_code


class WebhookVerificationError(MpesaError):
    def __init__(
        self,
        message: str = "Webhook signature verification failed.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


class CircuitBreakerOpenError(MpesaError):
    """Raised when the circuit breaker is open and fails fast.

    Subclasses :class:`MpesaError` so callers can catch every SDK failure with a
    single ``except MpesaError`` handler (FR-19, AC-24).
    """

    def __init__(
        self,
        message: str = "Circuit breaker is open.",
        **kwargs: Any,
    ) -> None:
        super().__init__(message, **kwargs)


def is_mpesa_error(err: Any) -> bool:
    """Whether ``err`` is, or wraps, an M-Pesa SDK error.

    Both links Python uses are followed: ``__cause__`` (an explicit
    ``raise ... from ...``) and ``__context__`` (the error being handled when a
    new one was raised — how application code that catches an SDK error and
    raises its own wraps it). A chain that doubles back on itself stops at the
    repeated error instead of looping.
    """
    seen: set[int] = set()
    current: Any = err
    while current is not None and id(current) not in seen:
        if isinstance(current, MpesaError):
            return True
        seen.add(id(current))
        current = getattr(current, "__cause__", None) or getattr(
            current, "__context__", None
        )
    return False


__all__ = [
    "MpesaError",
    "AuthenticationError",
    "ValidationError",
    "TimeoutError",
    "APIConnectionError",
    "RateLimitError",
    "MpesaAPIError",
    "WebhookVerificationError",
    "CircuitBreakerOpenError",
    "is_mpesa_error",
]
