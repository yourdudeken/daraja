# ruff: noqa: E402
import hashlib
import hmac
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from daraja.exceptions import WebhookVerificationError
from daraja.models import (
    Logger,
    STKCallbackPayload,
    _get_logger,
    _parse_decimal,
    parse_typed,
)

WebhookHandler = Callable[[str, Any], None]

_SUPPORTED_ALGORITHMS = frozenset({"hmac-sha256"})


@dataclass(frozen=True)
class WebhookVerificationContext:
    """Raw request bytes and check value supplied by a trusted ingress point."""

    raw_body: str
    check_value: str
    secret: str | None = None
    header: str | None = None
    algorithm: str | None = None


def _non_empty(value: str | None) -> str | None:
    normalized = value.strip() if value else None
    return normalized or None


def _normalize_algorithm(algorithm: str | None) -> str | None:
    normalized = _non_empty(algorithm)
    return normalized.lower() if normalized else None


def _verification_error(message: str) -> WebhookVerificationError:
    return WebhookVerificationError(message)


class WebhookManager:
    def __init__(
        self,
        logger: Logger | None = None,
        secret: str | None = None,
        verify_signature: bool = True,
        *,
        header: str | None = None,
        algorithm: str | None = None,
    ) -> None:
        self._handlers: dict[str, list[WebhookHandler]] = {}
        # Verification is an internal SDK policy and stays on by default.
        # Missing policy values reject at dispatch rather than silently
        # turning verification off.
        self._secret = _non_empty(secret)
        self._header = _non_empty(header)
        self._algorithm = _normalize_algorithm(algorithm)
        self._verify_signature = verify_signature
        self._logger = _get_logger(logger)

    @property
    def verification_enabled(self) -> bool:
        """Whether callback authenticity verification is enabled."""
        return self._verify_signature

    @property
    def has_complete_policy(self) -> bool:
        """Whether the manager itself carries a complete, supported policy."""
        return bool(
            self._secret
            and self._header
            and self._algorithm
            and self._algorithm in _SUPPORTED_ALGORITHMS
        )

    @property
    def check_value_header(self) -> str | None:
        """Configured check-value header name. The secret is never exposed."""
        return self._header

    @property
    def configured_algorithm(self) -> str | None:
        """Configured internal algorithm identifier."""
        return self._algorithm

    @property
    def has_secret(self) -> bool:
        """Whether a verification secret is configured on this manager.

        The middleware consults this so a configured manager is never
        silently bypassed; the secret value itself is never exposed.
        """
        return self._secret is not None

    def _resolve_policy(
        self, context: WebhookVerificationContext | None
    ) -> tuple[str, str, str]:
        secret = _non_empty(context.secret if context else None) or self._secret
        header = _non_empty(context.header if context else None) or self._header
        algorithm = _normalize_algorithm(context.algorithm if context else None) or self._algorithm

        if not secret or not header or not algorithm:
            raise _verification_error(
                "Webhook authenticity verification requires an explicitly "
                "configured secret, header, and algorithm."
            )
        if algorithm not in _SUPPORTED_ALGORITHMS:
            raise _verification_error(f"Unsupported webhook authenticity algorithm: {algorithm}")
        return secret, header, algorithm

    def verify_authenticity(self, context: WebhookVerificationContext | None = None) -> None:
        """Verify raw request bytes against the effective internal policy.

        Missing policy values, missing inputs, and mismatches raise the typed
        ``WebhookVerificationError`` instead of dispatching.
        """
        secret, _, _ = self._resolve_policy(context)
        if not context or not context.raw_body:
            raise _verification_error(
                "Webhook authenticity verification requires the raw request body."
            )
        if not context.check_value:
            raise _verification_error("Webhook authenticity verification requires a check value.")
        if not self.verify_signature(context.raw_body, context.check_value, secret):
            raise _verification_error(
                "Webhook authenticity check value does not match the raw request body."
            )

    def on(self, event_type: str, handler: WebhookHandler) -> None:
        if event_type not in self._handlers:
            self._handlers[event_type] = []
        self._handlers[event_type].append(handler)
        self._logger.debug("Webhook handler registered", extra={"event": event_type})

    def off(self, event_type: str, handler: WebhookHandler) -> None:
        if event_type in self._handlers:
            self._handlers[event_type] = [h for h in self._handlers[event_type] if h != handler]

    def emit(
        self, event_type: str, payload: Any, context: WebhookVerificationContext | None = None
    ) -> None:
        """Verify, then dispatch. Direct unverified emission is rejected."""
        if self._verify_signature:
            self.verify_authenticity(context)
        self.dispatch_verified_event(event_type, payload)

    def dispatch_verified_event(self, event_type: str, payload: Any) -> None:
        """Dispatch an event already admitted by a verified ingress point."""
        handlers = self._handlers.get(event_type, [])
        if not handlers:
            self._logger.debug("No handlers registered for event", extra={"event": event_type})
            return
        errors = []
        for handler in handlers:
            try:
                handler(event_type, payload)
            except Exception as e:
                self._logger.error(
                    "Webhook handler error",
                    extra={"event": event_type, "error": str(e)},
                )
                errors.append(e)
        if errors:
            # Re-raise first error so retry/DLQ can act
            raise errors[0]

    def parse_stk_callback(self, body: dict[str, Any]) -> dict[str, Any]:
        payload = parse_typed(STKCallbackPayload, body, label="STK callback")
        callback = payload.Body.stkCallback
        result = {
            "success": callback.ResultCode == 0,
            "merchant_request_id": callback.MerchantRequestID,
            "checkout_request_id": callback.CheckoutRequestID,
            "result_code": callback.ResultCode,
            "result_description": callback.ResultDesc,
        }

        if callback.CallbackMetadata:
            for item in callback.CallbackMetadata.Item:
                if item.Name == "Amount":
                    result["amount"] = (
                        _parse_decimal(item.Value) if item.Value else None
                    )
                elif item.Name == "MpesaReceiptNumber":
                    result["receipt_number"] = str(item.Value) if item.Value else None
                elif item.Name == "TransactionDate":
                    result["transaction_date"] = str(item.Value) if item.Value else None
                elif item.Name == "PhoneNumber":
                    result["phone_number"] = str(item.Value) if item.Value else None

        return result

    def parse_c2b_validation_response(self, accept: bool = True) -> dict[str, Any]:
        if accept:
            return {"ResultCode": "0", "ResultDesc": "Accepted"}
        return {"ResultCode": "C2B00011", "ResultDesc": "Rejected"}

    def verify_signature(
        self, payload: str, signature: str | None = None, secret: str | None = None
    ) -> bool:
        effective = secret or self._secret
        if not effective or not signature:
            return False
        expected = hmac.new(
            effective.encode(), payload.encode(), hashlib.sha256
        ).hexdigest()
        # Fail closed on any malformed header: ``compare_digest`` raises
        # ``TypeError`` for non-ASCII input (e.g. a latin-1 decoded header),
        # which must be a 401 rather than a 500.
        try:
            return hmac.compare_digest(expected, signature)
        except TypeError:
            return False

    def verify_raw_body(
        self,
        raw_body: str | None,
        signature: str | None,
        secret: str | None = None,
    ) -> bool:
        """Verify a signature over the **raw** request bytes.

        Fails closed: if the raw body or signature is unavailable (or the
        secret is missing) the request is rejected rather than re-serialized.
        """
        if not raw_body or not signature:
            return False
        return self.verify_signature(raw_body, signature, secret)


from daraja.webhooks.persistent_queue import (
    PersistentDeliveryRecord,
    PersistentWebhookRetryQueue,
    default_queue_path,
)
from daraja.webhooks.retry import DeliveryRecord, WebhookRetryQueue

__all__ = [
    "WebhookManager",
    "WebhookHandler",
    "WebhookVerificationContext",
    "WebhookRetryQueue",
    "DeliveryRecord",
    "PersistentWebhookRetryQueue",
    "PersistentDeliveryRecord",
    "default_queue_path",
]
