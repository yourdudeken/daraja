import base64
import os

import pytest

from daraja.exceptions import ValidationError
from daraja.utils import (
    calculate_backoff,
    format_phone_number,
    generate_password,
    generate_security_credential,
    generate_timestamp,
    get_cert_path,
    is_phone_number_valid,
    mask_sensitive_data,
)


def _write_valid_certificate(tmp_path):
    """Create a short-lived, currently-valid self-signed certificate for tests."""
    from datetime import UTC, datetime, timedelta

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test.local")])
    now = datetime.now(UTC)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=365))
        .sign(key, hashes.SHA256())
    )
    path = tmp_path / "valid.cer"
    path.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    return str(path)


class TestUtils:
    def test_generate_timestamp(self):
        ts = generate_timestamp()
        assert len(ts) == 14
        assert ts.isdigit()

    def test_generate_password(self):
        pwd = generate_password(174379, "passkey123", "20210628092408")
        decoded = base64.b64decode(pwd).decode()
        assert decoded == "174379passkey12320210628092408"

    def test_mask_sensitive_data(self):
        data = {
            "consumerKey": "abc12345",
            "Password": "secret",
            "otherField": "visible",
        }
        masked = mask_sensitive_data(data)
        # Shared redaction policy (C6.3): secret subtrees are fully removed,
        # not partially masked, and non-secret fields remain visible.
        assert masked["consumerKey"] == "[REDACTED]"
        assert masked["Password"] == "[REDACTED]"
        assert masked["otherField"] == "visible"

    def test_is_phone_number_valid(self):
        assert is_phone_number_valid(254722000000) is True
        assert is_phone_number_valid("0712345678") is False

    def test_format_phone_number(self):
        assert format_phone_number("0712345678") == "254712345678"
        assert format_phone_number("254712345678") == "254712345678"

    def test_calculate_backoff(self):
        delay = calculate_backoff(1, 1000, 30000)
        assert delay >= 2.0
        assert delay <= 30.0


class TestSecurityCredential:
    def test_get_cert_path_sandbox(self):
        path = get_cert_path("sandbox")
        assert path.endswith("SandboxCertificate.cer")
        assert os.path.isfile(path)

    def test_get_cert_path_production(self):
        path = get_cert_path("production")
        assert path.endswith("ProductionCertificate.cer")
        assert os.path.isfile(path)

    def test_get_cert_path_case_insensitive(self):
        assert get_cert_path("PRODUCTION").endswith("ProductionCertificate.cer")
        assert get_cert_path("Sandbox").endswith("SandboxCertificate.cer")

    def test_generate_security_credential_returns_string(self, tmp_path):
        cert_path = _write_valid_certificate(tmp_path)
        result = generate_security_credential("Safaricom123!!", cert_path)
        assert isinstance(result, str)
        assert len(result) > 0
        decoded = base64.b64decode(result)
        assert len(decoded) > 0

    def test_generate_security_credential_differs_for_diff_passwords(self, tmp_path):
        cert_path = _write_valid_certificate(tmp_path)
        r1 = generate_security_credential("pass1", cert_path)
        r2 = generate_security_credential("pass2", cert_path)
        assert r1 != r2

    def test_expired_vendored_certificates_fail_fast(self):
        # FR-23/AC-28: the bundled certificates are expired, so credential
        # generation must fail with an actionable message instead of emitting a
        # silently unusable SecurityCredential.
        for environment in ("sandbox", "production"):
            with pytest.raises(ValidationError) as excinfo:
                generate_security_credential("Safaricom123!!", get_cert_path(environment))
            message = str(excinfo.value)
            assert "expired" in message
            assert "docs/security/certificate-provenance.md" in message
