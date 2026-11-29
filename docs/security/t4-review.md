# T4 Threat Model and Security Review (C0.6)

| Field | Value |
|---|---|
| Artifact | `docs/security/t4-review.md` |
| Checklist step | `C0.6` (`FR-35`, `NFR-09`, `UC-07`, `UC-10`, `AC-41`, `AC-45`, `RG-01`) |
| Risk tier | T4-equivalent: financial transaction paths, auth/credential handling, changed trust boundaries, production-facing behavior |
| Phase | Pre-implementation review evidence; not a release approval |
| Author stance | Evidence-based review of approved artifacts and current repository paths; no application source, tests, specs, plans, or other files were edited |
| Execution boundary | No installs, builds, tests, or live Daraja calls were performed for this artifact |

## 1. Purpose, evidence rules, and limits

This document provides the threat-model and security-review evidence required before trust-boundary and financial-safeguard implementation. It must be read with the approved artifacts: `specs/00-overview.md`, `specs/03-functional-requirements.md`, `specs/04-non-functional-requirements.md`, `specs/07-architecture.md`, `specs/08-constraints-and-assumptions.md`, `specs/09-acceptance-criteria.md`, `plans/00-overview.md`, and `plans/04-file-and-module-map.md`.

**Evidence rules used**

- Official documentation precedence is limited to facts actually stated under `docs/daraja/v3/docs/`, as recorded in `specs/08-constraints-and-assumptions.md` section 8.2.
- No callback signature/HMAC scheme, canonical callback signature header, or undocumented idempotency request header support is claimed as a provider contract. The approved callback verification is an **internal SDK policy** under `D-01`; the official corpus documents source IP whitelisting and bearer tokens for requests, not callback payload authenticity (`specs/08-constraints-and-assumptions.md:46-47`, `67-68`).
- All `OQ-##` entries are resolved. `D-03`, `D-08`, and `D-09` are **not defined** as recorded decision IDs in the approved register; `OQ-03`, `OQ-08`, and `OQ-09` are official-documentation resolutions. This review does not invent decisions for those IDs.
- Source-confirmed findings are cited from `specs/03-functional-requirements.md` and `specs/08-constraints-and-assumptions.md`. Current boundary evidence is cited from repository paths under `sdks/python/src/daraja`, `sdks/typescript/src`, and `mcp/src`.
- This artifact states prohibitions without reproducing forbidden literals, including the universal callback header and idempotency header. Literal-string static gates therefore cover this file together with `sdks`, `mcp`, and the rest of `docs`; see section 9.

## 2. Executive severity disposition

| Severity | Source-confirmed disposition | Release effect |
|---|---|---|
| CRITICAL | **None.** `specs/00-overview.md:26-31` reserves CRITICAL for confirmed unauthorized/irreversible money movement or credential compromise and records no source-confirmed CRITICAL at audit time. | No CRITICAL waiver is needed. |
| HIGH | `H-14`, `H-15`, `H-16`, `H-17`, `H-18`, `H-19`, `H-20`, `H-21`, `H-22` are source-confirmed and mapped in `specs/03-functional-requirements.md:85-93`. Each remains **open until named AC regression is verified in this build**. | **Release blocked** until AC evidence is recorded. No human waiver is claimed by this subagent. |
| MEDIUM | Tracked: `H-13` CLI secret-input finding recalibrated to MEDIUM (`FR-22`, `AC-27`); `M-47` IMSI V2 capability gap (`FR-38`, `AC-47`). | Scheduled and reviewed; does not independently block unless it compounds a HIGH item. |
| LOW | Tracked: `L-20` canonical health schema (`FR-39`, `AC-46`, `AC-48`) and `L-21` canonical error/log diagnostic shape (`FR-40`, `AC-49`); root-export and generated-provenance gaps are tracked under `AC-50`/`AC-51`. | Scheduled and reviewed; migration/provenance evidence still required where named. |

**Release rule:** HIGH findings block production readiness. This document does not close them, does not record a human waiver, and does not set terminal lifecycle status. Closure requires the named `AC-##` regressions to pass in this build and the severity report to be updated with that evidence (`AC-45`, `RG-12`).

## 3. Assets

| Asset ID | Asset | Protection need | Current evidence / entry points |
|---|---|---|---|
| `A-01` | Consumer credentials and secrets: consumer key/secret, passkey, initiator password, security credential, MCP auth tokens/API keys | Prevent disclosure via argv, logs, errors, tool responses, or audit events | Python CLI requires `--consumer-key`/`--consumer-secret`, `--passkey`, `--credential` (`sdks/python/src/daraja/cli.py:174-233`); TS CLI requires consumer key/secret (`sdks/typescript/src/cli/commands/token.ts:6-17`); MCP config reads `MPESA_*` and `MCP_*` credentials (`mcp/src/config.ts:93-157`) |
| `A-02` | Bearer tokens and token-cache entries | Prevent leakage, stale-token use, cross-credential reuse, cache poisoning, and loops on 401 | Python token cache path and Basic auth token fetch (`sdks/python/src/daraja/client/__init__.py:186-234`, `:214-219`); TS in-memory/Redis cache and bearer header (`sdks/typescript/src/client/client.ts:229-312`, `:369-377`; `sdks/typescript/src/utils/token-cache.ts:31-147`) |
| `A-03` | Callback raw bodies and configured check values | Preserve exact bytes for verification; prevent forged or unverified dispatch | TS middleware verifies the configured header/check value against the raw body and dispatches only after verified ingress or explicit opt-out (`sdks/typescript/src/middleware/express.ts`, `fastify.ts`); `handleEvent()` rejects direct dispatch without a verification context when policy is enabled (`sdks/typescript/src/webhooks/index.ts`); Python webhook verification defaults on (`sdks/python/src/daraja/webhooks/__init__.py`) |
| `A-04` | Money-request payloads and dedupe identifiers: B2C `OriginatorConversationID`, STK password/timestamp, B2B Express fields, Tax Remittance and IoT payloads, callback URLs | Prevent duplicate money movement, wrong-field submission, and speculative provider claims | B2C now requires and serializes `OriginatorConversationID` in Python sync/async, TS, and MCP (`sdks/python/src/daraja/models/__init__.py`, `sdks/typescript/src/services/b2c.ts`, `mcp/src/tools/b2c.ts`); STK and other named milestones remain in progress; MCP B2B Express uses B2C-style fields (`mcp/src/tools/b2b-express.ts:8-27`); MCP tax tool hardcodes `CommandID`/`PartyB` (`mcp/src/tools/tax-remittance.ts:8-25`); IoT forwards opaque `data as never` (`mcp/src/tools/iot-sim.ts:9-30`) |
| `A-05` | Certificates and certificate-derived security credentials | Prevent expired/invalid certs from breaking credential derivation or creating supply-chain doubt | Python cert path resolution (`sdks/python/src/daraja/utils/certificates.py:4-10`); derivation at client construction (`sdks/python/src/daraja/client/__init__.py:260-264`); approved sources and expiry gate in `FR-23`/`D-10` (`specs/03-functional-requirements.md:38`; `specs/08-constraints-and-assumptions.md:76`) |
| `A-06` | Audit, telemetry, health, and error diagnostics | Prevent secret/PII leakage and misleading operational signals | Python errors use `raw_response=response.text` (`sdks/python/src/daraja/client/__init__.py:463-479`); TS response hook emits `durationMs: 0` (`sdks/typescript/src/client/client.ts:191-197`); MCP audit redaction has a documented residual gap for bare unlabeled secrets (`mcp/src/audit.ts:1-23`, `:97-108`); divergent health keys are recorded in `specs/08-constraints-and-assumptions.md:30-31` |
| `A-07` | MCP tool schemas, tool inventory, transport policy, environment gating, and config | Prevent unauthorized or unsafe tool exposure and type-unsound payload forwarding | Tool registry and policy (`mcp/src/tools/index.ts:42-75`); tool adapters use `as never` 28 times (`mcp/src/tools/*.ts`); server defaults environment to production and calls handlers directly (`mcp/src/server.ts:19-79`); HTTP auth/session controls (`mcp/src/transport.ts:43-84`, `:189-205`, `:210-294`) |
| `A-08` | Generated API artifact provenance and SDK version identity | Prevent stale types and false compatibility claims | TS local version `2.0.0` (`sdks/typescript/package.json:1-5`) vs MCP pinned published `1.0.1` (`mcp/package.json:22-26`); generated artifact/script mismatch recorded in `specs/08-constraints-and-assumptions.md:37` |

## 4. Actors and privileged operations

| Actor | Trust assumption | Privileged operation(s) | Boundary crossed |
|---|---|---|---|
| Merchant application / SDK caller | Trusted for configuration ownership, untrusted for field completeness | Build requests, configure credentials, register webhook handlers | Application -> SDK validation boundary; SDK -> Daraja HTTP |
| Operator using CLI | Trusted operator, but environment may be hostile/shared | Acquire token, run health checks, supply secrets | CLI/secret input -> SDK config |
| Claimed Daraja callback sender / network peer | **Untrusted** for payload authenticity; IP allowlisting is source control only | POST callback bodies to webhook endpoints | Provider callback -> SDK webhook verification |
| MCP agent / tool caller | **Untrusted** for money-moving intent and field semantics | List tools, call money-moving/read-only tools, provide opaque `data` | MCP agent/tool input -> SDK client |
| MCP HTTP client | **Untrusted** unless authenticated and policy-filtered | Open sessions, call `/api/v1/mcp`, read public health | MCP HTTP transport -> operator/client |
| MCP operator | Trusted to configure environment and credentials, but can misconfigure | Set environment, auth, allowlists, proxy trust, tool policy | MCP config -> transport/server/tool registry |
| Cache / shared token-store operator | Untrusted for token integrity and expiry reporting | Read/write shared token cache entries | SDK token manager -> cache/token store |
| Release engineer / CI | Trusted to enforce release gates | Vendor certificates, run static/dynamic checks, record evidence | Vendored certificate trust material and release packet |

## 5. Trust boundaries

| ID | Boundary | Untrusted input or failure mode | Privileged operation at boundary | Current repository evidence | Required approved control (target) | AC / gate |
|---|---|---|---|---|---|---|
| `TB-01` | SDK -> Daraja HTTP | Config fallbacks, missing fields, token failures, 401/429, retryable statuses, certificate-derived credentials | Bearer-authenticated money/read requests and token minting | Basic token fetch (`client/__init__.py:214-219`), C2.2 per-attempt send path (`:473-531`), TS bearer/local-dedupe path (`client/client.ts:407-530`) | One validation/serialization path; required fields fail closed; money-POST retry disabled by default; no wire idempotency header; redacted headers/logs; token invalidation on 401; valid certificates | `AC-03`-`AC-06`, `AC-15`, `AC-28`, `AC-31`, `RG-02`, `RG-03`, `RG-08` |
| `TB-02` | Provider callback -> SDK webhook verification | Forged/malformed callback, missing raw body/check value, direct `handleEvent()` calls | Typed event dispatch to handlers | Python default verification disabled (`webhooks/__init__.py:12-29`); TS `handleEvent()` dispatch (`webhooks/index.ts:84-104`); Express hardcodes callback header (`middleware/express.ts:66-84`) | Internal SDK-policy verification enabled by default; explicit secret/header/algorithm; fail closed with zero handlers; no universal callback header claim; IP whitelisting not authenticity | `AC-01`, `AC-02`, `D-01`, `RG-01` |
| `TB-03` | CLI/secret input -> SDK config | Secrets in argv, token printing, help/error echo | Token acquisition and health/diagnostic commands | Python argv secrets and token output (`cli.py:49-53`, `:174-233`); TS required argv secret and token output (`cli/commands/token.ts:6-17`) | Env/stdin/secret-file input; opt-in token print; no secret in help, warnings, logs, or default output | `AC-27`, `FR-22`, `RG-13` |
| `TB-04` | MCP agent/tool input -> SDK client | Agent-supplied money fields, opaque `data`, version drift, wrong request shape | Tool listing and tool invocation through typed adapters to SDK client | `as never` in 28 adapter locations; B2B Express B2C-style fields; tax hardcoding; IoT opaque data; server directly calls handler (`server.ts:42-79`) | Typed workspace SDK `2.0.0` adapters; no `as never`; canonical per-tool schemas; production exclusions; confirmation/dry-run for money tools | `AC-32`-`AC-37`, `D-04`-`D-06`, `D-11`, `RG-04`-`RG-06`, `RG-09` |
| `TB-05` | MCP HTTP transport -> operator/client | Unauthenticated requests, brute force, session hijack, hostile proxy headers, origin/host spoofing | Session creation, tool calls, public health probe | Auth default/fail-fast (`config.ts:138-157`), constant-time token comparison and session binding (`transport.ts:43-84`, `:210-225`), rate limits/allowlists/proxy parsing (`:111-205`) | Auth required by default; fail-fast config; rate limits; bounded sessions with idle eviction; origin/host allowlists; safe proxy trust; no health-tool token exposure | `AC-36`, `AC-37`, `RG-05`, `RG-06`, `RG-09` |
| `TB-06` | SDK token manager -> cache/token store | Failed Redis init, silent `null` client, stale/foreign tokens, blocking async I/O | Shared token read/write/invalidate | `null as unknown as RedisClientType` and swallowed cache errors (`token-cache.ts:74-135`); Python shared-cache reads/writes in token path (`client/__init__.py:200-229`) | Fail-fast unless explicitly opted into degraded mode; bounded deterministic eviction; no token logging; async paths do not block event loop | `AC-29`, `AC-30`, `AC-31`, `NFR-07` |
| `TB-07` | Vendored certificate trust material -> credential derivation | Expired or unproven certificate; wrong source; runtime network fetch | Generate security credential with RSA/PKCS #1.5/base64 | `get_cert_path()` (`certificates.py:4-10`) and derivation (`client/__init__.py:260-264`); audit records expired bundled certs (`specs/08-constraints-and-assumptions.md:40`, `:52`) | Vendor current certs with source, fetch date, SHA-256; CI/release fails on expiry; runtime actionable error; internal every-release/annual review; no claimed provider rotation cadence | `AC-28`, `D-10`, `RG-08` |
| `TB-08` | SDK/MCP -> logs, telemetry, health, error diagnostics | Raw response bodies, bearer/basic credentials, MSISDN/PII, divergent keys, fake durations | Emit health/error/audit/telemetry signals | Python raw response in errors; TS `durationMs: 0`; health shape divergence recorded (`specs/08-constraints-and-assumptions.md:30-31`); MCP redaction residual gap (`audit.ts:21-23`) | Shared allowlist/redaction; canonical camelCase health and diagnostic shapes; real durations; no raw response bodies; masked MSISDN where retained | `AC-23`, `AC-44`, `AC-48`, `AC-49`, `RG-11`, `RG-13` |
| `TB-09` | Generated/capability provenance -> build/runtime types | Missing OpenAPI path, stale generated types, V1/V2 capability confusion | Build/typecheck and SDK operation exposure | `npm run generate` points to missing `../openapi/mpesa.yaml` (`sdks/typescript/package.json:86`); only IMSI V1 recorded in both SDKs (`specs/08-constraints-and-assumptions.md:29`) | Reconcile artifact/script with existing canonical source or remove both; distinct hashed-only IMSI V2 operation | `AC-47`, `AC-51`, `M-47`, `RG-14` |

### 5.1 Evidence versus assumptions

| Classification | Statement |
|---|---|
| Evidence | Official corpus records source IP whitelisting and request bearer tokens but no callback signature/HMAC or idempotency header (`specs/08-constraints-and-assumptions.md:46-47`). |
| Evidence | Current code paths show unverified dispatch entry points, permissive Basic/idempotency/cache/certificate/tool-cast behavior cited in sections 3-5. |
| Assumption | An attacker can reach a configured callback endpoint or MCP HTTP endpoint when an operator exposes it; this is a deployment assumption, not a provider claim. |
| Assumption | An MCP agent may be confused or malicious and can supply plausible but wrong money fields; this drives schema and confirmation gates. |
| Assumption | A shared cache may be unavailable or contain foreign/stale entries; this drives fail-fast and namespace/eviction controls. |
| Non-assumption | This review does **not** assert that a live provider accepted any payload, that callbacks are retried by Daraja, or that a canonical Safaricom callback signature exists. |

## 6. Abuse cases and ranking

### 6.1 Source-confirmed HIGH abuse cases (`H-14`-`H-22`)

Likelihood values are deployment assumptions; impact values follow the approved severity policy and recorded finding classification in `specs/00-overview.md:24-33` and `specs/03-functional-requirements.md:76-93`.

| Finding | STRIDE | Abuse case | Boundary | Evidence | Likelihood (assumption) | Impact | Priority | Required mitigation | Named AC regression |
|---|---|---|---|---|---|---|---|---|---|
| `H-14` | Tampering / Spoofing | Forge or replay a callback body, bypass verification via direct `handleEvent()`, or rely on a false all-SDKs-verify claim | `TB-02` | M1 fail-closed policy in `sdks/typescript/src/webhooks/index.ts`, `sdks/typescript/src/middleware/{express,fastify}.ts`, `sdks/python/src/daraja/webhooks/__init__.py`, and `sdks/python/src/daraja/middleware`; `D-01` | Medium | High | P1 / release blocker | Internal callback policy only; explicit secret/header/algorithm; fail closed with zero handlers; no universal signature claim. Replay/nonce control remains a tracked residual risk. | `AC-01`, `AC-02` |
| `H-15` | Tampering / Elevation | Omit or drop merchant-generated `OriginatorConversationID` so duplicate B2C disbursement is not locally distinguishable | `TB-01` | M1/M2 controls in `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/services/__init__.py`, `sdks/typescript/src/services/b2c.ts`, and `mcp/src/tools/b2c.ts`; official dedupe evidence at `docs/daraja/v3/docs/BusinessToCustomer.md:123`, `:276` | Medium | High | P1 / release blocker | Required serialized originator; no auto-generation/drop; `QueueTimeOutURL` as request field only. M2 C2.1 implementation is complete; release blocker closes only after M8 evidence. | `AC-03` |
| `H-16` | Tampering | Retry a money-moving POST after an ambiguous timeout/5xx or emit a non-contractual idempotency header, causing duplicate submission or false safety | `TB-01` | C2.2 implementation in `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/typescript/src/client/client.ts`, and `sdks/typescript/src/interceptors/retry.ts`; evidence in `docs/quality/build-log.md`; `D-02` | Medium | High | P1 / release blocker | Money-POST retries disabled by default; B2C-only opt-in keyed by merchant-generated originator and parsed endpoint origin + pathname (query/fragment suffixes and foreign hosts rejected); no undocumented idempotency header; per-attempt breaker observation; malformed `Retry-After` uses configured backoff and server delays are capped. C2.2 offline evidence is recorded; release blocker remains open until M8 and human release gate. | `AC-04`, `AC-05`, `AC-06` |
| `H-17` | Tampering | Agent supplies B2B Express input that is forwarded as B2C-style fields, producing the wrong financial operation shape | `TB-04` | `mcp/src/tools/b2b-express.ts:8-27`; official sample fields in `specs/03-functional-requirements.md:54` | Medium | High | P1 / release blocker | Typed canonical fields only (`primaryShortCode`, `receiverShortCode`, `amount`, `paymentRef`, `callbackUrl`, `partnerName`, `RequestRefID`) | `AC-33` |
| `H-18` | Tampering / Repudiation | Mislabel or drop the sixth account-balance value and let downstream logic treat it as a known balance category | `TB-01`, `TB-08` | Recorded dropped `parts[5]` behavior (`specs/08-constraints-and-assumptions.md:27`); `D-12` | Medium | High | P1 / release blocker | Exactly six parts; expose `unmappedValue`; no financial logic reads it; strict malformed rejection | `AC-10` |
| `H-19` | Tampering | Send Lipa Na Bonga requests to stale/wrong paths, causing failed or misrouted redemption/calculation | `TB-01` | Recorded stale paths (`specs/08-constraints-and-assumptions.md:28`); official URLs in `specs/03-functional-requirements.md:15` | Medium | High | P1 / release blocker | Exact approved calculator/redeem paths in both SDK maps and docs; no speculative redeem fields | `AC-11` |
| `H-20` | Tampering / Elevation | Agent supplies missing/wrong MCP tool fields, wrong B2C spelling, or a production Tax Remittance payload derived from conflicting aliases | `TB-04`, `TB-05` | `as never` casts and tool schemas in `mcp/src/tools/*.ts`; tax hardcoding (`tax-remittance.ts:8-25`); `D-05`; `B1`-`B6` grouped finding in `specs/03-functional-requirements.md:94-99` | Medium | High | P1 / release blocker | Typed schemas from SDK requests; no casts; Tax Remittance sandbox-only; no new aliases/headers/requiredness/production endpoint | `AC-34` |
| `H-21` | Spoofing / Tampering | Python STK Push/Query generates a password without a configured passkey or accepts inconsistent password/timestamp values | `TB-01` | Conditional generation at `sdks/python/src/daraja/client/__init__.py:577-594`; fail-closed TS behavior in `specs/08-constraints-and-assumptions.md:26` | Medium | High | P1 / release blocker | Fail closed before HTTP; validate 14-digit timestamp and password derivation; TS equivalent rejection | `AC-07`, `AC-08` |
| `H-22` | Tampering | Omit the Bill Manager `appKey` header derived from onboarding `app_key`, causing rejected requests or wrong-header assumptions | `TB-01` | Official header requirement recorded in `specs/03-functional-requirements.md:13`; `OQ-03` official resolution at `specs/08-constraints-and-assumptions.md:69` | Medium | High | P1 / release blocker | `appKey` header on every Bill Manager service request; missing value fails before HTTP; no unstated HTTP method claim | `AC-09` |

Each row above remains **open until the named AC regression is verified in this build**. No row is waived here.

### 6.2 Decision-bound and non-HIGH abuse cases

| Finding / decision | STRIDE | Abuse case | Boundary | Evidence / assumption | Likelihood | Impact | Required mitigation | AC / gate |
|---|---|---|---|---|---|---|---|---|
| `H-13` (MEDIUM) | Information disclosure | Secret revealed through CLI argv, help, logs, or default token output | `TB-03` | Python/TS CLI paths in section 3; recalibrated MEDIUM in `specs/03-functional-requirements.md:37` | Medium | Medium | Env/stdin/secret files; opt-in token print; no echo | `AC-27`, `RG-13` |
| `M-47` (tracked MEDIUM family) | Elevation / Repudiation | Confuse IMSI V1 with portal-extracted V2 and expose age/swap data where only hashed IMSI is expected | `TB-09` | Only V1 recorded in both SDKs (`specs/08-constraints-and-assumptions.md:29`) | Medium | Medium | Distinct V2 operation `/imsi-lookup/v1/checkATI`; hashed-only model; no V1 alias | `AC-47`, `FR-38` |
| `L-20` (LOW) | Spoofing / Repudiation | Health/diagnostic spoofing: divergent `token_ok`/`python_version`/`nodeVersion` shapes let one surface appear healthy while another is degraded | `TB-08` | Recorded divergence (`specs/08-constraints-and-assumptions.md:30`); current middleware shape (`sdks/typescript/src/middleware/express.ts:47-54`) | Medium | Medium operator impact | One camelCase health schema and one degraded-token HTTP status rule; migration note | `AC-46`, `AC-48`, `RG-11` |
| `L-21` (LOW) | Information disclosure / Repudiation | Error/log diagnostics leak secrets/PII or report inconsistent causes and fake durations | `TB-08` | Recorded diagnostic divergence (`specs/08-constraints-and-assumptions.md:31`); `durationMs: 0` (`client/client.ts:194`); residual redaction gap (`mcp/src/audit.ts:21-23`) | Medium | Medium, higher if compounded with secret exposure | Canonical typed diagnostic shape, real durations, redacted causes, no raw bodies | `AC-49`, `AC-44`, `RG-13` |
| `D-01` | Spoofing | Callback dispatch without configured authenticity inputs or acceptance of a universal signature header | `TB-02` | Decision register `specs/08-constraints-and-assumptions.md:67` | Medium | High | Explicit internal policy; fail closed; zero handlers on any missing/mismatched input | `AC-01`, `AC-02`, `RG-01` |
| `D-02` | Tampering | Any non-B2C retry or idempotency-header reliance treated as dedupe | `TB-01` | Decision register `:68`; C2.2 tests and build log | Medium | High | Default one attempt; B2C-only opt-in bound to the parsed endpoint origin + path; no wire idempotency header; Account Balance originator not reused. C2.2 implemented and offline-verified; residual non-B2C evidence remains tracked. | `AC-04`-`AC-06`, `RG-02` |
| `D-03` | N/A | No decision-based abuse case is asserted: `D-03` is not defined in the approved register | N/A | `specs/08-constraints-and-assumptions.md:63-78` | N/A | N/A | Do not invent a decision; official `OQ-03` is handled under `H-22` | `AC-09`, `RG-03` |
| `D-04` | Tampering | MCP adapter version drift (`1.0.1` runtime vs local `2.0.0`) or `as never` hides invalid tool payloads | `TB-04` | `mcp/package.json:24`, `sdks/typescript/package.json:4`, 28 `as never` matches | Medium | High if compounded with money tools | Workspace `2.0.0` primary; no casts; 1.0.1 only with recorded human release decision | `AC-32`, `RG-04` |
| `D-05` | Elevation / Tampering | Production Tax Remittance tool uses conflicting aliases and a guessed canonical field set | `TB-04`, `TB-05` | `mcp/src/tools/tax-remittance.ts:8-25`; official partial-doc conflicts at `specs/08-constraints-and-assumptions.md:53,71` | Medium | High | Sandbox-only; absent from production list; no new fields/aliases/headers/requiredness/endpoint | `AC-34`, `AC-36`, `RG-05` |
| `D-06` | Elevation | Production IoT tool or `IOT_MANAGE` official-v3 claim exposes non-provisioned operations and speculative fields | `TB-04`, `TB-05` | `mcp/src/tools/iot-sim.ts:5-30`; official go-live limit at `specs/08-constraints-and-assumptions.md:54,72` | Medium | High | IoT sandbox-only; typed canonical SDK requests only; `IOT_MANAGE` parity-only | `AC-22`, `AC-35`, `AC-36`, `RG-06` |
| `D-07` | Repudiation | Mobile Center status mapped to success/failure and used as money-decision authority despite conflicting docs | `TB-08` | `specs/08-constraints-and-assumptions.md:55,73` | Medium | Medium | Raw diagnostics only; no `responseStatus: "1000"` mapping; canonical evidence before automation | `AC-40`, `RG-07` |
| `D-08` | N/A | No decision-based abuse case is asserted: `D-08` is not defined in the approved register | N/A | `specs/08-constraints-and-assumptions.md:63-78` | N/A | N/A | Official `OQ-08` request spelling is handled under `H-15`/`AC-03` | `AC-03`, `RG-03` |
| `D-09` | N/A | No decision-based abuse case is asserted: `D-09` is not defined in the approved register | N/A | `specs/08-constraints-and-assumptions.md:63-78` | N/A | N/A | Official `OQ-09` `POST` method and offline contract fixtures only; query URL remains repository-derived | `AC-38`, `RG-03` |
| `D-10` | Spoofing / DoS | Expired vendored certificate breaks security-credential derivation or is silently replaced without provenance | `TB-07` | `certificates.py:4-10`; `client/__init__.py:260-264`; expired-cert audit record (`specs/08-constraints-and-assumptions.md:40,76`) | Medium | High | Source, fetch date, SHA-256, expiry hard-fail; internal every-release/annual review; no runtime fetch | `AC-28`, `RG-08` |
| `D-11` | Information disclosure / Spoofing | Token-health tool mints or returns a bearer token, or gives false confidence without auth/read-only gating | `TB-05` | Decision register `:77`; no token tool currently required | Low | Medium | No token-health tool in this program; no mint/return token; future tool needs new gate | `AC-37`, `RG-09` |
| `D-12` | Tampering | Sixth balance value dropped, zero-defaulted, renamed to `currentBalance`/`unclearFunds`, or consumed by financial logic | `TB-01`, `TB-08` | Decision register `:78`; `H-18` evidence above | Medium | High | Expose `unmappedValue`; migration note; prove no financial logic reads it | `AC-10`, `AC-46`, `RG-10` |

## 7. Approved mitigations (no scope expansion)

| Control area | Approved behavior | Explicitly forbidden alternative | Acceptance evidence |
|---|---|---|---|
| Callback authenticity | Verification enabled by default as an **internal SDK policy**; `MpesaConfig` requires explicit secret, header, and algorithm; missing raw body, check value, header, algorithm, secret, or mismatch rejects before any handler and runs zero handlers (`FR-01`, `D-01`) | Universal canonical callback signature header claim; treating IP whitelisting as payload authenticity; claiming a canonical Safaricom signature scheme; dispatching on direct `handleEvent()` without verification context | `AC-01`, `AC-02`, `RG-01` |
| Money retries and dedupe | Money-moving POST retries disabled by default; B2C merchant-generated `OriginatorConversationID` is the only opt-in dedupe identifier; `Retry-After` is client HTTP behavior only; canceled/non-transient 4xx not retried; each attempt is a separate breaker call (`FR-03`, `D-02`) | Any undocumented idempotency header emission or guarantee; retrying Account Balance with its M-PESA-generated originator; enabling other operations without provider-confirmed evidence | `AC-04`, `AC-05`, `AC-06`, `RG-02` |
| B2C fields | Required serialized `OriginatorConversationID`; request field is `QueueTimeOutURL`; callback `ReferenceItem.Key` `QueueTimeoutURL` is reference data only (`FR-02`, `OQ-08`) | Silent auto-generation, null exclusion, or request rename | `AC-03`, `RG-03` |
| STK auth values | Python and TypeScript fail closed when passkey/explicit password+timestamp are unavailable or invalid; generated timestamp is 14 digits and password base64-decodes to `BusinessShortCode + Passkey + Timestamp` (`FR-04`) | Generating without passkey, accepting empty/malformed values, logging secret material | `AC-07`, `AC-08`, `RG-13` |
| Bill Manager | Header `appKey` sourced from onboarding `app_key` on every service request; missing value fails before HTTP (`FR-05`, `OQ-03`) | Guessed HTTP methods or unstated required fields | `AC-09`, `RG-03` |
| Balance parsing | Exactly six parts; names `availableBalance`, `unclearedFunds`, `reservedFunds`, `unmappedValue`; malformed/non-decimal rejected; no financial logic reads `unmappedValue` (`FR-06`, `D-12`) | Dropping/zero-defaulting part 6; renaming to `currentBalance`/`unclearFunds`; claiming a complete canonical order | `AC-10`, `AC-46`, `RG-10` |
| MCP contracts and version | Workspace TypeScript SDK `2.0.0` primary; typed adapters and schemas; no `as never`; canonical B2B Express fields; partial-doc tools remain typed but not expanded (`FR-27`-`FR-30`, `D-04`-`D-06`) | Published `1.0.1` as primary without human release decision; opaque `data as never`; B2C-style B2B Express payloads; speculative Tax/IoT fields | `AC-32`-`AC-35`, `RG-04`-`RG-06` |
| MCP production safeguards | Auth required by default with fail-fast config; rate limits; bounded sessions; origin/host allowlists; safe proxy trust; read-only/tool allowlists; money tools require confirmation/dry-run; redacted audit (`FR-31`) | Disabling auth as a mitigation; exposing Tax Remittance or IoT in production; returning secrets in tool responses | `AC-36`, `RG-05`, `RG-06` |
| Token-health omission | No token-minting or token-health tool in this program (`FR-32`, `D-11`) | Adding a token-value or health tool without a new spec gate | `AC-37`, `RG-09` |
| Secret/PII hygiene | Env/stdin/secret-file CLI input; opt-in token print; allowlist/denylist redaction shared across errors, logs, telemetry, audit; raw bodies redacted or allowlisted (`FR-18`, `FR-22`, `NFR-03`) | Log-then-scrub; raw response bodies in errors; argv secrets; default token output | `AC-23`, `AC-27`, `RG-13` |
| Cache/token handling | Required cache fails fast by default or explicit warning policy; bounded deterministic eviction; async paths offload/timeout; 401 invalidates centrally and retries once when safe (`FR-24`-`FR-26`) | `null as unknown as RedisClientType`; silent cache-disabled continuation; token logging; infinite 401 loops | `AC-29`, `AC-30`, `AC-31` |
| Certificates | Current certs vendored with source, fetch date, SHA-256; CI/release fails on expiry; runtime actionable error; internal every-release/annual review; no runtime network fetch (`FR-23`, `D-10`) | Claiming Safaricom rotation cadence; treating `AccountBalance.md:581` password rule as cert rotation; runtime download | `AC-28`, `RG-08` |
| Health and diagnostics | One camelCase health schema (`status`, `tokenOk`, `environment`, `runtime`, `checkedAt`, optional redacted `error`) and one canonical error/log diagnostic shape with real durations (`FR-39`, `FR-40`) | Legacy keys in canonical outputs; `durationMs: 0`; raw bodies/stack traces in production diagnostics | `AC-44`, `AC-46`, `AC-48`, `AC-49`, `RG-11`, `RG-13` |
| Capability/provenance | Distinct hashed-only IMSI V2; generated artifact reconciled with existing canonical source or removed with script (`FR-38`, `FR-42`) | V1 alias for V2; build resolving missing `../openapi/mpesa.yaml` | `AC-47`, `AC-51`, `RG-14` |

## 8. Residual risks and release gates

All gates below are named in `plans/00-overview.md:181-194`. Status reflects build progress to date: C0, M1, and M2 C2.1-C2.2 implementation/verification evidence is recorded in `docs/quality/build-log.md`; later milestones remain pending.

| Gate | Residual risk / required evidence | Status in this step | Owner / evidence target |
|---|---|---|---|
| `RG-01` | Threat model and security review artifact with assets, trust boundaries, abuse cases, mitigations, residual risks, and resolved or human-waived HIGH findings. Canonical Safaricom callback scheme request is a tracked risk, not an open question. | Artifact authored here; independent `@security-reviewer` sign-off and HIGH `AC` evidence still required. No waiver claimed. | `docs/security/t4-review.md`; `AC-41`, `AC-45`, release packet |
| `RG-02` | Residual evidence for dedupe identifiers outside B2C is tracked; no other retry enabled without provider-confirmed evidence | C2.2 offline mock evidence recorded in `docs/quality/build-log.md`, including mislabeled, query-suffix, fragment-suffix, and foreign-host rejection; residual provider evidence for other operations remains tracked and release-gated | `AC-04`-`AC-06`; retry/idempotency suites; build log |
| `RG-03` | Official-fact locks for `appKey`, `QueueTimeOutURL`, Pull Transactions `POST`; no unstated methods, aliases, or query URLs claimed | Pending contract evidence | `AC-03`, `AC-09`, `AC-38` |
| `RG-04` | Workspace SDK `2.0.0` alignment; no `as never`; published `1.0.1` only with recorded human release decision | Pending decision/type evidence | `AC-32`, `mcp/package.json`, `mcp/src/tools/` |
| `RG-05` | Tax Remittance sandbox-only, absent from production, no new fields/aliases/headers/requiredness/production endpoint | Pending tool-policy evidence | `AC-34`, `AC-36` |
| `RG-06` | IoT sandbox-only, typed schemas limited to canonical SDK requests, `IOT_MANAGE` not an official-v3 claim | Pending tool-policy/schema evidence | `AC-22`, `AC-35`, `AC-36` |
| `RG-07` | Mobile Center status documented as raw diagnostics only; no success mapping or money-decision authority | Pending docs review | `AC-40`, `AC-46` |
| `RG-08` | Certificate source, fetch date, SHA-256, expiry hard-fail evidence, internal review cadence | Pending release evidence | `AC-28`, CI/release packet |
| `RG-09` | Tool inventory proves no token-minting or token-health tool and no token values in outputs | Pending inventory/test evidence | `AC-37`, `mcp/src/tools/index.ts` |
| `RG-10` | Balance migration note and proof no financial logic reads `unmappedValue`; no wrong-value alias | Pending migration/static evidence | `AC-10`, `AC-46` |
| `RG-11` | Health-schema migration and parity across Python, TypeScript, middleware, and MCP | Pending parity evidence | `AC-46`, `AC-48` |
| `RG-12` | Version decision, changelog, compatibility matrix, rollout, rollback, exact commands/results, zero unreviewed HIGH findings | **Blocked** until HIGH AC evidence is recorded | `AC-42`, `AC-45`, release packet |
| `RG-13` | Shared redaction fixtures prove no secret/unnecessary PII in errors, logs, audit, telemetry, CLI output | Pending redaction evidence | `AC-23`, `AC-49` |
| `RG-14` | Generated artifact has existing canonical source and working command, or artifact/script removed; build never resolves missing path | Pending provenance/build evidence | `AC-51` |

## 9. Security acceptance criteria and verification commands for the implementer

**These commands are for the implementer and were not run by this subagent.** They must remain offline: no credentials, no live Daraja hosts, and no installs beyond the approved bootstrap step (`FR-37`, `AC-43`).

| AC | Testable condition to record | Repository evidence / test home |
|---|---|---|
| `AC-01`, `AC-02` | Missing/mismatched internal callback inputs reject with zero handlers; valid configured check dispatches correct typed event; no canonical signature claim | `sdks/python/src/daraja/webhooks/__init__.py`, `sdks/typescript/src/webhooks/index.ts`, `sdks/typescript/src/middleware/express.ts`, `tests/unit/test_webhook_fail_closed.py`, `tests/unit/webhooks.test.ts` |
| `AC-03` | Required B2C originator serialized in sync/async/TS/MCP with the supplied value; `QueueTimeOutURL` request spelling preserved | `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/services/__init__.py`, `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/python/tests/unit/test_b2c_originator_required.py`, `sdks/python/tests/unit/test_b2pochi_originator_optional.py`, `sdks/python/tests/unit/test_services.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/typescript/src/services/b2c.ts`, `sdks/typescript/tests/unit/services.test.ts`, `mcp/src/tools/b2c.ts`, `mcp/tests/tools.test.ts` |
| `AC-04`-`AC-06` | One outbound attempt by default; B2C-only opt-in bound to parsed endpoint origin + path; no wire idempotency header; per-attempt breaker observations; bounded `Retry-After` | `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/typescript/src/types/index.ts`, `sdks/typescript/src/client/client.ts`, `sdks/typescript/src/interceptors/retry.ts`, `sdks/python/tests/unit/test_money_retry_policy.py`, `sdks/python/tests/unit/test_retry_backoff.py`, `sdks/python/tests/unit/test_idempotency.py`, `sdks/typescript/tests/unit/retry-policy.test.ts`, `sdks/typescript/tests/unit/idempotency.test.ts`, `sdks/typescript/tests/unit/mock-server.test.ts`, `docs/quality/build-log.md` |
| `AC-07`, `AC-08` | STK password/timestamp fail closed and validate consistently | `sdks/python/src/daraja/client/__init__.py`, `sdks/typescript/src/services/stk-push.ts`, `tests/unit/services.test.ts` |
| `AC-09` | `appKey` header asserted on every Bill Manager request without claiming unstated methods | `sdks/typescript/src/services/bill-manager.ts`, `tests/unit/test_bill_manager.py` |
| `AC-10` | Six-part balance mapping with `unmappedValue`; malformed records rejected | `services/__init__.py`, `services/account-balance.ts`, `tests/unit/test_account_balance.py`, `tests/unit/account-balance.test.ts` |
| `AC-11`, `AC-38` | Correct Lipa Na Bonga paths and Pull Transactions `POST` in offline mocks | `environment.py`, `environment.ts`, canonical fixture suites |
| `AC-23`, `AC-44`, `AC-49` | Redaction, real durations, canonical diagnostic shape | `utils/redaction.py`, `mcp/src/audit.ts`, `tests/unit/test_redaction.py`, `tests/unit/errors.test.ts`, `mcp/tests/audit.test.ts` |
| `AC-27` | CLI secrets from env/stdin/files; default output omits bearer tokens | `sdks/python/src/daraja/cli.py`, `sdks/typescript/src/cli/commands/token.ts`, `tests/unit/test_webhooks_health_cli.py`, `tests/unit/cli.test.ts` |
| `AC-28` | Certificate provenance and expiry hard-fail | `utils/certificates.py`, `src/certificates/`, `scripts/copy-certificates.ts`, `tests/unit/certificates.test.ts`, `.github/workflows/ci.yml` |
| `AC-29`-`AC-31` | Async cache non-blocking, Redis fail-fast, 401 invalidation once | `client/async_client.py`, `utils/token_cache.py`, `utils/token-store`, `utils/token-cache.ts`, `client/client.ts`, `tests/unit/test_async_pipeline.py`, `tests/unit/client/client.test.ts` |
| `AC-32`-`AC-37` | Typed MCP tools, no casts, sandbox exclusions, auth by default, no token-health tool | `mcp/src/tools/`, `mcp/src/config.ts`, `mcp/src/transport.ts`, `mcp/src/server.ts`, `mcp/tests/` |
| `AC-41`, `AC-45` | This artifact exists; severity report blocks release until HIGH AC evidence is recorded; no human waiver claimed | This file; `specs/00-overview.md:24-33`; `plans/08-build-checklist.md` `C9.3`-`C9.5` |
| `AC-46`, `AC-48` | Health schema migration and parity; no legacy runtime keys | `src/daraja/health.py`, middleware files, `src/utils/health.ts`, `mcp/src/server.ts`, `tests/unit/test_health_check.py`, `tests/unit/health.test.ts` |
| `AC-47`, `AC-51` | IMSI V2 hashed-only path; generated artifact provenance or removal | `environment.py`, `environment.ts`, `src/generated/openapi.ts`, `package.json`, `tests/unit/packaging.test.ts` |

Static gates (run after implementation; expected zero runtime/behavior matches):

```sh
git grep -n "as never" -- mcp/src/tools
$forbiddenHeader = "X-" + "Idempotency-Key"; git grep -n -I -e $forbiddenHeader -- sdks mcp docs
git grep -n -I -e "<canonical callback header literal>" -- sdks mcp docs ":(exclude)docs/security/t4-review.md"
git grep -n "token_ok\\|python_version\\|nodeVersion" -- sdks mcp
git grep -n "openapi/mpesa.yaml" -- sdks/typescript
```

Targeted suites (run after dependency bootstrap; no live calls):

```sh
cd sdks/python && hatch run test tests/unit/test_webhook_fail_closed.py tests/unit/test_b2c_originator_optional.py tests/unit/test_retry_backoff.py tests/unit/test_idempotency.py tests/unit/test_redaction.py tests/unit/test_c2b_hakikisha.py tests/unit/test_health_check.py
cd sdks/typescript && npm test -- --run tests/unit/webhooks.test.ts tests/unit/retry-policy.test.ts tests/unit/idempotency.test.ts tests/unit/services.test.ts tests/unit/errors.test.ts tests/unit/certificates.test.ts tests/unit/cli.test.ts
cd mcp && npm test -- --run tests/tools.test.ts tests/transport.test.ts tests/server.test.ts tests/config.test.ts tests/audit.test.ts tests/version.test.ts
```

Broader checks after targeted gates pass: Python `hatch run test`, TypeScript `npm run lint`, `npm test`, `npm run build`, and MCP `npm run lint`, `npm test`, `npm run build`, using the exact commands recorded in `plans/08-build-checklist.md` and `plans/06-verification-and-dod.md`.

## 10. Evidence index

| Topic | Approved / repository pointer | What it supports |
|---|---|---|
| Severity policy and T4 classification | `specs/00-overview.md:24-33` | No CRITICAL; HIGH blocks release; T4 evidence required |
| NFR security gates | `specs/04-non-functional-requirements.md:9`, `:15` | Secret/PII protection and review gates |
| Finding-to-AC mapping | `specs/03-functional-requirements.md:80-104`; `specs/09-acceptance-criteria.md:7-79` | H-14 through H-22, M-47, L-20/L-21 and named ACs |
| Decisions and residual risks | `specs/08-constraints-and-assumptions.md:63-78`, `:102-107` | D-01, D-02, D-04-D-07, D-10-D-12; OQ resolutions; no D-03/D-08/D-09 decisions |
| Trust boundaries | `specs/07-architecture.md:44-55`, `:65-77` | Required controls for SDK, webhook, MCP, logs, capability boundaries |
| Target artifact path | `plans/04-file-and-module-map.md:18` | `docs/security/t4-review.md` proposed for `FR-35`, `NFR-09`, `AC-41`, `AC-45`, `RG-01` |
| Release gates | `plans/00-overview.md:175-194` | RG-01 through RG-14 names and evidence requirements |
| Webhook boundary | `sdks/python/src/daraja/webhooks/__init__.py:12-135`; `sdks/typescript/src/webhooks/index.ts:30-163`; `sdks/typescript/src/middleware/express.ts:14-133` | Current verification/dispatch and raw-body evidence |
| HTTP/retry/token boundary | `sdks/python/src/daraja/client/__init__.py:186-234`, `:344-489`; `sdks/typescript/src/client/client.ts:164-214`, `:330-394`; `sdks/typescript/src/utils/token-cache.ts:74-147` | Bearer/basic credentials, retry/idempotency, telemetry, cache behavior |
| MCP boundary | `mcp/src/config.ts:93-194`; `mcp/src/transport.ts:43-294`; `mcp/src/server.ts:19-79`; `mcp/src/tools/index.ts:42-103`; `mcp/src/tools/*.ts`; `mcp/src/audit.ts:1-109` | Auth defaults, tool policy, casts, redaction, sandbox gaps |
| Certificate trust material | `sdks/python/src/daraja/utils/certificates.py:4-10`; `sdks/python/src/daraja/client/__init__.py:260-264`; `sdks/python/src/daraja/certificates/`; `sdks/typescript/src/certificates/` | Cert path/derivation and vendored material locations |

## 11. Recommendation and release statement

Proceed with the approved build plan only under T4 discipline: preserve fail-closed defaults, record AC evidence for every HIGH finding, and require independent `@security-reviewer`/final diff review before any trust-boundary change is considered release-ready. This artifact satisfies the artifact-presence portion of `AC-41`/`RG-01` but does **not** satisfy the HIGH-resolution portion of `AC-41` or the severity closeout in `AC-45`.

**Final severity statement:** no source-confirmed CRITICAL exists; `H-14`-`H-22` are HIGH release blockers and remain open until the named AC regression is verified in this build; MEDIUM/LOW items are tracked above; no human waiver is claimed by this subagent.
