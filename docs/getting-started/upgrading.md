# Upgrading

## Upgrading to 2.0

Version 2.0 changes the type two SDKs use for money, makes a few silent
behaviours explicit, and fixes subsystems that did not do what they documented.
**The wire format is unchanged** — every request field, response field and
endpoint path is the same as in 1.0, so an upgrade needs no server-side change.
The one serialization difference is that absent or blank optional request values
(including a non-selected Transaction Status identifier and an omitted
`Occasion` in Python) are omitted instead of being sent as `null` or `""`; see
the changes below.

### Changes that need a code change

| Change | Was | Now | Affects |
| ------ | --- | --- | ------- |
| Money values | `float` (Python) / `number` (TypeScript) | `Decimal` / `string` | code that does arithmetic or comparisons on a parsed amount |
| `PullTransactionsService(...)` (Python) | `(post, get)` | `(post)` | code that constructs the service itself |
| `client.getEndpoint("NOPE")` (TypeScript) | returned `""` and sent the request to the base URL | throws `ValidationError` listing the known keys | code that relied on the empty string |
| B2C `OriginatorConversationID` | optional and auto-generated when omitted | required merchant-generated field; missing or blank fails before HTTP and the supplied value is serialized verbatim | all B2C callers, including MCP `b2c_payment` |
| STK `Password`/`Timestamp` | could be absent when no passkey was configured | fail before HTTP unless a passkey is configured or both explicit values are supplied; generated and explicit values are validated | STK Push/Query callers and TypeScript CLI users |
| Transaction Status identifiers | either identifier optional; both accepted; MCP sent empty strings | exactly one of `TransactionID` or `OriginalConversationID` required; neither, both, or blank-only fails before HTTP and only the chosen identifier is serialized | Python/TypeScript Transaction Status callers and MCP `transaction_status` |
| Account-balance record | first five fields parsed; sixth dropped; earlier guidance used inferred `currentBalance`/`unclearFunds` names; short records could parse partially | sixth field exposed as opaque `unmappedValue`; documented `availableBalance`/`unclearedFunds`/`reservedFunds`; non-six-part or non-decimal records raise a typed validation error | code reading account-balance fields, tolerating short records, or using the inferred names |
| Health payload keys | `token_ok` / `python_version` / `nodeVersion` / `timestamp` sentinel keys | one camelCase schema on every surface (`status`, `tokenOk`, `environment`, `runtime: { name, version }`, `checkedAt`, optional redacted `error`); a degraded token returns HTTP 503 on all surfaces | anything that parses health JSON or switches on the old keys |
| Error `to_dict()` / `toJSON()` shape | `name`, `message`, `statusCode`, `requestId`, `rawResponse`, and (TS) `stack` | canonical diagnostic set adds `category`, `errorCode`, `retryAfter`, `operation`, `environment`, real `durationMs`, and a typed redacted `cause`; `stack` is development-only | log shippers, error dashboards, or serializers that pin the old fields |

The money change covers the STK callback `amount`, `AccountInfo` balances,
transaction-status amounts, and the callbacks they are parsed into — see
[Money](../money.md#upgrading-from-an-earlier-release) for the exact fields and
the arithmetic/JSON notes. Amounts on the way **in** are still JSON numbers, so
requests are unaffected.

### Behaviour changes to know about

- **Read-style POSTs are never cached.** Queries, status checks, balances,
  validations and calculations were answered from the 24-hour local dedupe store
  like any other POST, so a repeated query could return a stale answer. They now
  always reach the API. Mutating operations keep the local cache — see
  [Idempotency keys](configuration.md#idempotency-keys).
- **Money-moving POSTs are attempted once by default.** Earlier SDKs could replay
  a POST using an undocumented idempotency header; that header is never emitted
  or treated as a replay guarantee now. Optional retries are available only for
  B2C via `retry_money_moving_posts` / `retryMoneyMovingPosts` with a
  merchant-generated `OriginatorConversationID`. All other POST operations stay
  single-attempt, so callers must opt in explicitly for the narrow B2C case.
  The flag is top-level; a nested flag inside `retryAllowlist` was never honored
  and has been removed.
- **STK Push/Query fail closed before HTTP.** A passkey or both explicit
  `Password`/`Timestamp` values are required. Empty values are a generation
  sentinel only with a passkey; generated and explicit values must have a
  14-digit timestamp and a base64 password decoding to the shortcode, a non-empty
  middle segment, and the timestamp. Errors are typed and field-only. The
  TypeScript CLI accepts `--password`/`--timestamp` instead of `--passkey`.
- **Callback authenticity is a default-on internal SDK policy.** Secret,
  check-value header, algorithm, raw body, and check value must all be explicit;
  a missing or mismatched input rejects the webhook with zero handlers. Direct
  `handleEvent`/`emit` calls without a verification context now reject while
  verification is enabled. Pass `verifySignature: false` (TypeScript) or
  `verify_signature=False` (Python) only for a trusted path with its own
  authenticity controls — see the webhook sections of the
  [TypeScript](../typescript/reference.md) and [Python](../python/reference.md)
  references.
- **The webhook queue file moved** from the working directory to a per-user
  application-data directory. A file left behind by an earlier release is not
  picked up automatically: point `db_path` / `dbPath` at it to deliver what is
  still queued — see
  [Webhook queue persistence](configuration.md#webhook-queue-persistence--retention).
- **The encrypted token store migrates in place** when it is first read: the
  token is re-encrypted with the current key derivation and the previous envelope
  is kept as `<file>.v1.bak`. The migration is one-way, so keep the backup until
  the upgrade is confirmed — see
  [Token store encryption](configuration.md#token-store-encryption).
- **`is_mpesa_error()` (Python) walks the whole chain.** It now also reports
  `True` for an application error raised while handling an SDK error, which was
  previously invisible to it.

### Fixes you may notice

- The TypeScript persistent queue retries a failed webhook at its backoff
  deadline instead of waiting for unrelated traffic to restart the worker, and a
  storage error no longer leaves the worker permanently stopped.
- A mapped TypeScript error now carries the request ID the SDK sent when the
  failure body does not include one.
- Replayable requests honour `retry_config` (attempt count, delays) with jitter,
  the circuit breaker counts only failures that mean the endpoint is unhealthy —
  auth and validation errors no longer open it — and each retry attempt is a
  separate breaker observation. Money-moving POSTs are the explicit exception
  described above.
- Webhook and audit-log redaction covers nested payloads, and the Python token
  cache and both queues no longer leak a token or a queued payload file with
  permissive file modes.
- The TypeScript SDK no longer ships a stale generated `src/generated/openapi.ts`
  or the `npm run generate` script that pointed at a non-existent
  `../openapi/mpesa.yaml`. Both were internal build artifacts (never exported
  from the package entry point); build and typecheck no longer reference a
  missing OpenAPI path. Consumers importing from the package are unaffected.

The full, commit-level detail is in the generated release notes for the version
you install.

### Installing

```bash
pip install -U daraja-sdk-py      # Python
npm install daraja-sdk-ts@latest  # TypeScript
```

The MCP server is versioned and released separately, and adopts an SDK version
deliberately by bumping the version it pins; see [Releasing](../releasing.md).
