# ruff: noqa: E402
import base64
import binascii
import os
import random
import re
from datetime import UTC, datetime
from typing import Any

from daraja.exceptions import ValidationError


def generate_timestamp() -> str:
    return datetime.now().strftime("%Y%m%d%H%M%S")


def generate_password(shortcode: int | str, passkey: str, timestamp: str) -> str:
    to_encode = f"{shortcode}{passkey}{timestamp}"
    return base64.b64encode(to_encode.encode()).decode()


def resolve_stk_auth_values(
    shortcode: int | str,
    password: str | None,
    timestamp: str | None,
    passkey: str | None,
) -> tuple[str, str]:
    """Resolve and validate STK Password/Timestamp before any HTTP attempt.

    Empty values are the existing sentinel for generation. Explicit values are
    an approved alternative to a configured passkey; they must still be
    structurally consistent. When a passkey is available, exact derivation is
    enforced. Error messages never include secret material.
    """
    supplied_password = (password or "").strip()
    supplied_timestamp = (timestamp or "").strip()
    configured_passkey = (passkey or "").strip()

    if bool(supplied_password) != bool(supplied_timestamp):
        raise ValidationError("STK Password and Timestamp must be provided together")

    if not supplied_password and not supplied_timestamp:
        if not configured_passkey:
            raise ValidationError("STK passkey or explicit Password and Timestamp are required")
        generated_timestamp = generate_timestamp()
        supplied_password = generate_password(shortcode, configured_passkey, generated_timestamp)
        supplied_timestamp = generated_timestamp

    if not re.fullmatch(r"[0-9]{14}", supplied_timestamp):
        raise ValidationError("STK Timestamp must be 14 digits")

    try:
        decoded_bytes = base64.b64decode(supplied_password, validate=True)
        if base64.b64encode(decoded_bytes).decode() != supplied_password:
            raise binascii.Error
        decoded = decoded_bytes.decode("utf-8")
    except (binascii.Error, UnicodeDecodeError, ValueError):
        raise ValidationError("STK Password must be valid base64") from None

    prefix = str(shortcode)
    if not decoded.startswith(prefix) or not decoded.endswith(supplied_timestamp):
        raise ValidationError("STK Password is inconsistent with BusinessShortCode/Timestamp")
    middle = decoded[len(prefix) : len(decoded) - len(supplied_timestamp)]
    if not middle:
        raise ValidationError("STK Password is inconsistent with BusinessShortCode/Timestamp")
    if configured_passkey and decoded != f"{shortcode}{configured_passkey}{supplied_timestamp}":
        raise ValidationError("STK Password is inconsistent with the configured passkey")
    return supplied_password, supplied_timestamp


def generate_security_credential(password: str, cert_path: str) -> str:
    from cryptography import x509
    from cryptography.hazmat.primitives.asymmetric import padding, rsa

    with open(cert_path, "rb") as f:
        cert = x509.load_pem_x509_certificate(f.read())

    # An expired certificate cannot protect a security credential: fail fast
    # with an actionable message instead of emitting a silently unusable value
    # (FR-23, AC-28, NFR-08). The bundled certificate's expiry is also enforced
    # in CI/release by `scripts/check_certificates.py`.
    expiry = getattr(cert, "not_valid_after_utc", None)
    if expiry is None:  # cryptography < 42
        expiry = cert.not_valid_after.replace(tzinfo=UTC)
    if expiry <= datetime.now(UTC):
        name = os.path.basename(cert_path)
        raise ValidationError(
            f"M-Pesa certificate '{name}' expired on {expiry:%Y-%m-%d} and cannot generate "
            "a SecurityCredential. Replace the vendored certificate with the current official "
            "Daraja certificate (see docs/security/certificate-provenance.md) before "
            "configuring initiatorPassword/initiator_password."
        )

    pub_key = cert.public_key()
    if not isinstance(pub_key, rsa.RSAPublicKey):
        raise ValueError("Security credential requires an RSA certificate")

    b64_password = base64.b64encode(password.encode())
    encrypted = pub_key.encrypt(
        b64_password,
        padding.PKCS1v15(),
    )
    return base64.b64encode(encrypted).decode()


def mask_sensitive_data(data: dict[str, Any]) -> dict[str, Any]:
    """Apply the shared redaction policy (secret subtrees fully removed)."""
    # Imported lazily to avoid a package-init cycle: redaction is a leaf module.
    from daraja.utils.redaction import redact

    redacted = redact(data)
    return redacted if isinstance(redacted, dict) else {}


def is_phone_number_valid(phone: int | str) -> bool:
    import re

    return bool(re.match(r"^2547\d{8}$", str(phone)))


def format_phone_number(phone: int | str) -> str:
    s = str(phone).lstrip("0")
    if s.startswith("7"):
        s = f"254{s}"
    elif s.startswith("+"):
        s = s[1:]
    return s


def validate_shortcode(shortcode: int | str) -> bool:
    s = str(shortcode)
    return s.isdigit() and (5 <= len(s) <= 7)


def validate_amount(amount: int | float) -> bool:
    return isinstance(amount, (int, float)) and amount > 0


def calculate_backoff(attempt: int, base_delay_ms: int = 1000, max_delay_ms: int = 30000) -> float:
    exponential = float(base_delay_ms * (2**attempt))
    jitter = float(random.uniform(0, 100))
    total = exponential + jitter
    return min(total, float(max_delay_ms)) / 1000.0


from daraja.utils.batch import execute_batch, execute_batch_async
from daraja.utils.certificates import get_cert_path
from daraja.utils.idempotency import (
    IdempotencyStore,
    InMemoryIdempotencyStore,
    generate_idempotency_key,
)
from daraja.utils.metrics import MetricsCollector, NoopMetricsCollector, PrometheusMetricsCollector
from daraja.utils.redaction import redact, scrub_output, scrub_secrets
from daraja.utils.structured_logger import StructuredLogger
from daraja.utils.token_cache import (
    InMemorySharedTokenCache,
    RedisTokenCache,
    SharedTokenCache,
    build_token_cache_key,
)
from daraja.utils.tracing import (
    NoopTracer,
    OpenTelemetryTracer,
    Span,
    SpanContext,
    Tracer,
    create_tracer,
    with_span,
)

__all__ = [
    "generate_timestamp",
    "generate_password",
    "generate_security_credential",
    "get_cert_path",
    "mask_sensitive_data",
    "is_phone_number_valid",
    "format_phone_number",
    "validate_shortcode",
    "validate_amount",
    "calculate_backoff",
    "redact",
    "scrub_output",
    "scrub_secrets",
    "execute_batch",
    "execute_batch_async",
    "MetricsCollector",
    "NoopMetricsCollector",
    "PrometheusMetricsCollector",
    "Tracer",
    "NoopTracer",
    "Span",
    "SpanContext",
    "OpenTelemetryTracer",
    "create_tracer",
    "with_span",
    "IdempotencyStore",
    "InMemoryIdempotencyStore",
    "generate_idempotency_key",
    "SharedTokenCache",
    "InMemorySharedTokenCache",
    "RedisTokenCache",
    "build_token_cache_key",
    "StructuredLogger",
]
