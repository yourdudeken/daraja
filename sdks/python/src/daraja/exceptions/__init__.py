from typing import Any


# Coarse category shared with the TypeScript SDK and MCP diagnostics
# (specs/05-data-model.md section 5.6, AC-49).
_ERROR_CATEGORY_BY_NAME: dict[str, str] = {
    "MpesaError": "mpesa",
    "AuthenticationError": "authentication",
    "ValidationError": "validation",
    "TimeoutError": "timeout",
    "APIConnectionError": "connection",
    "RateLimitError": "rate-limit",
    "MpesaAPIError": "provider",
    "WebhookVerificationError": "webhook",
    "CircuitBreakerOpenError": "circuit-breaker",
}


def _category_for_name(name: str) -> str:
    return _ERROR_CATEGORY_BY_NAME.get(name, "mpesa")


class MpesaError(Exception):
    def __init__(
        self,
        message: str = "An M-Pesa API error occurred",
        *,
        status_code: int | None = None,
        request_id: str | None = None,
        raw_response: Any | None = None,
        cause: Exception | None = None,
        category: str | None = None,
        operation: str | None = None,
        environment: str | None = None,
        duration_ms: float | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.request_id = request_id
        self.raw_response = raw_response
        self.cause = cause
        self.category = category or _category_for_name(type(self).__name__)
        self.operation = operation
        self.environment = environment
        self.duration_ms = duration_ms

    def to_dict(self) -> dict[str, Any]:
        # Import lazily: `daraja.utils` imports this module, so a top-level
        # import here would create a cycle during package initialisation.
        from daraja.utils.redaction import redact

        # One canonical camelCase diagnostic shape across Python, TypeScript,
        # and MCP (specs/05-data-model.md 5.6, AC-49). Only allowlisted fields
        # leave the process; provider bodies are redacted (FR-18, AC-23).
        return {
            "name": self.__class__.__name__,
            "category": self.category,
            "message": redact(self.message),
            "statusCode": self.status_code,
            "errorCode": getattr(self, "error_code", None),
            "requestId": self.request_id,
            "retryAfter": getattr(self, "retry_after", None),
            "operation": self.operation,
            "environment": self.environment,
            "durationMs": self.duration_ms,
            "cause": _serialize_cause(self.cause),
            "rawResponse": redact(self.raw_response) if self.raw_response is not None else None,
        }


def _unwrap_mpesa_error(err: Any) -> "MpesaError | None":
    """First M-Pesa error in ``err``'s ``__cause__``/``__context__`` chain."""
    seen: set[int] = set()
    current: Any = err
    while current is not None and id(current) not in seen:
        if isinstance(current, MpesaError):
            return current
        seen.add(id(current))
        current = getattr(current, "__cause__", None) or getattr(
            current, "__context__", None
        )
    return None


def _serialize_cause(cause: Exception | None) -> dict[str, Any] | None:
    """Typed, redacted underlying cause; nested causes yield the same category."""
    if cause is None:
        return None
    from daraja.utils.redaction import redact

    typed = cause if isinstance(cause, MpesaError) else _unwrap_mpesa_error(cause)
    result: dict[str, Any] = {
        "name": type(cause).__name__,
        "message": redact(str(cause)),
    }
    if typed is not None:
        result["category"] = typed.category
    return result


def error_category(err: Any) -> str | None:
    """Category of ``err`` or of the first M-Pesa error in its cause chain."""
    typed = _unwrap_mpesa_error(err)
    return typed.category if typed is not None else None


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
    "error_category",
]
