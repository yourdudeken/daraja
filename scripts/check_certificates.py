#!/usr/bin/env python3
"""Certificate provenance and expiry gate for the vendored M-Pesa certificates.

Verifies every vendored sandbox/production certificate against
``scripts/certificate-provenance.json``:

* every listed file exists and its SHA-256 matches the recorded digest, and
* the certificate has not expired (``notAfter`` is in the future).

Exits non-zero with an actionable remediation message when any certificate is
missing, tampered with, or expired. This is a release blocker (FR-23, AC-28,
D-10, RG-08) and is wired into ``.github/workflows/ci.yml`` and
``.github/workflows/release.yml``.

No network access is performed: provenance is the committed record, not a live
fetch.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

try:
    from cryptography import x509
except ImportError:  # pragma: no cover - CI installs the SDK extras
    print(
        "certificate gate: the 'cryptography' package is required to parse certificates",
        file=sys.stderr,
    )
    raise SystemExit(2) from None

DEFAULT_MANIFEST = Path(__file__).resolve().parent / "certificate-provenance.json"
DEFAULT_ROOT = Path(__file__).resolve().parent.parent

REMEDIATION = (
    "Replace the vendored certificate with the current official Daraja certificate "
    "from the source URL, update scripts/certificate-provenance.json (fetch date, "
    "SHA-256, validity), and re-run this gate. Until then the release is blocked."
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def _not_after(cert_path: Path) -> datetime:
    cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
    expiry = getattr(cert, "not_valid_after_utc", None)
    if expiry is None:  # cryptography < 42
        expiry = cert.not_valid_after.replace(tzinfo=timezone.utc)
    return expiry


def check(manifest: Path, root: Path, now: datetime | None = None) -> list[str]:
    """Return a list of human-readable failures (empty means the gate passes)."""
    now = now or datetime.now(timezone.utc)
    data = json.loads(manifest.read_text(encoding="utf-8"))
    failures: list[str] = []

    for entry in data["certificates"]:
        environment = entry["environment"]
        expected = entry["sha256"].upper()
        for relative in entry["files"]:
            path = root / relative
            label = f"{environment} ({relative})"
            if not path.is_file():
                failures.append(f"{label}: file is missing")
                continue

            actual = _sha256(path)
            if actual != expected:
                failures.append(
                    f"{label}: SHA-256 mismatch (expected {expected}, found {actual})"
                )
                continue

            try:
                expiry = _not_after(path)
            except Exception as exc:  # noqa: BLE001 - report any parse failure
                failures.append(f"{label}: could not parse certificate ({exc})")
                continue

            if expiry <= now:
                failures.append(
                    f"{label}: certificate expired on {expiry:%Y-%m-%d} "
                    f"(now {now:%Y-%m-%d})"
                )
            else:
                print(
                    f"OK  {label}: valid until {expiry:%Y-%m-%d} "
                    f"sha256={expected}"
                )

    return failures


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--root", type=Path, default=DEFAULT_ROOT)
    args = parser.parse_args(argv)

    failures = check(args.manifest, args.root)
    if failures:
        print("\nCertificate gate FAILED:", file=sys.stderr)
        for failure in failures:
            print(f"  - {failure}", file=sys.stderr)
        print(f"\n{REMEDIATION}", file=sys.stderr)
        return 1

    print("\nCertificate gate passed: all vendored certificates are current and unmodified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
