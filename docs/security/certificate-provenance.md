# Certificate provenance and expiry gate (FR-23, AC-28, D-10, RG-08)

The SDKs ship the Safaricom M-Pesa Daraja public certificates used to derive a
`SecurityCredential` (also called the initiator security credential). The
certificate encrypts the base64-encoded initiator password with **RSA and
PKCS #1.5 padding**, and the resulting ciphertext is base64-encoded for the
`SecurityCredential` field. The private key never leaves Safaricom and is never
downloaded.

The vendored files are recorded in
[`scripts/certificate-provenance.json`](../../scripts/certificate-provenance.json)
and enforced by
[`scripts/check_certificates.py`](../../scripts/check_certificates.py) in CI and
release readiness. The gate fails the build/release when a bundled certificate
is missing, modified, unparsable, or expired. There is **no runtime network
fetch**: provenance is the committed record, not a live download.

## Provenance

| Environment | Official source | Fetch date | SHA-256 (exact committed file) | Not before | Not after | Vendored paths |
|-------------|-----------------|------------|---------------------------------|------------|-----------|----------------|
| Sandbox | `https://developer.safaricom.co.ke/certificates/SandboxCertificate.cer` | 2026-12-05 | `9086F32587B3A4302CA824799557E5A6AFD7BE3B3637B4006B93DD7F920047A3` | 2014-11-12 | 2016-11-11 | `sdks/python/src/daraja/certificates/SandboxCertificate.cer`, `sdks/typescript/src/certificates/SandboxCertificate.cer` |
| Production | `https://developer.safaricom.co.ke/certificates/ProductionCertificate.cer` | 2026-12-05 | `5E611F510E567EDA0915A5FEEC7C9105B326871A1D7EF7D8C494AD7F0ECA35F8` | 2017-04-25 | 2018-03-21 | `sdks/python/src/daraja/certificates/ProductionCertificate.cer`, `sdks/typescript/src/certificates/ProductionCertificate.cer` |

The two SDK copies of each certificate are byte-identical. Subjects:

- Sandbox: `CN=apicrypt.safaricom.co.ke, OU=Technology, O=Nairobi, L=Nairobi, S=Nairobi, C=KE`
- Production: `CN=apigee.apicaller.safaricom.co.ke, OU=Technology, O=Safaricom Limited, L=Nairobi, S=Nairobi, C=KE`

> Digest note (2026-12-07): the SHA-256 column was recomputed from the exact
> committed blobs. The digest recorded at `C6.7` did not match the committed
> files, so the gate failed on an integrity mismatch and never reached the
> expiry check. With the corrected digest the gate now reports the intended
> `RG-08` blocker: both bundled certificates are expired.

## Current gate status: BLOCKED (expired certificates)

At review time (2026-12-05) the official source URLs served the **same expired
certificates** already vendored. Running the gate therefore fails:

```text
Certificate gate FAILED:
  - sandbox (.../SandboxCertificate.cer): certificate expired on 2016-11-11
  - production (.../ProductionCertificate.cer): certificate expired on 2018-03-21
```

This is the intended detection, not a false positive. Consequences:

- CI and release readiness **fail** until fresh, unexpired certificates are
  vendored (`C6.7` is blocked, not passed).
- Runtime credential generation fails fast with an actionable
  `ValidationError` naming the expiry date and this document, rather than
  emitting a silently unusable `SecurityCredential`.
- Release remains blocked by `RG-08` until the human release gate records the
  replacement source, fetch date, SHA-256, and a passing gate run in the release
  packet (`C9.2`).

## Remediation

1. Obtain the current certificates from the official Daraja portal links above.
2. Replace both SDK copies of each file (keep the two copies byte-identical).
3. Update `scripts/certificate-provenance.json` with the new SHA-256, fetch
   date, and validity dates.
4. Run `python scripts/check_certificates.py` until it passes.
5. Record the command output in the release packet (`docs/releases/…`) and the
   build log.

## Review cadence

The vendored certificates are reviewed **every release and at least annually**.
This is an internal review requirement. No Safaricom certificate-rotation
cadence is claimed, and the `AccountBalance` 90-day initiator-password rule is
**not** a certificate-rotation schedule. See `specs/08-constraints-and-assumptions.md`
(`D-10`, `OQ-10`) for the recorded decision.
