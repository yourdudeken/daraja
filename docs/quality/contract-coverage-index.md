# Contract coverage index (initial skeleton)

Status: **initial index only**. This document records where coverage is *planned*; it is not a completion claim, a test report, or a release gate. No test was added or run to produce this index. The HIGH findings listed below remain open.

Authoritative inputs: `specs/09-acceptance-criteria.md` (AC definitions and FR→AC matrix), `specs/08-constraints-and-assumptions.md` (decisions D-01…D-12, OQ-01…OQ-12), `plans/05-testing-strategy.md` (proposed test homes and milestones), and official docs under `docs/daraja/v3/docs/`.

## 1. Fixture file index and source-evidence rules

| Fixture file | Scope | Contract shape |
|---|---|---|
| `sdks/python/tests/fixtures/canonical_payloads.json` | Offline Python contract/parity fixtures | Valid JSON, string keys, top-level `source` map and `prohibited_inferences` list; each `fixtures.*` entry carries its own `sources` citations |
| `sdks/typescript/tests/fixtures/canonical-payloads.ts` | Offline TypeScript contract/parity fixtures | Typed exported constants (`export const …: <LocalType> = …`) in the style of `tests/fixtures/callbacks.ts`; local interfaces avoid cross-package imports/casts |
| `mcp/tests/fixtures/canonical-payloads.ts` | Offline MCP tool/schema fixtures | Same typed constants and citations as the TypeScript set, used to drive tool-schema cases without a live SDK import or `as never` |

Evidence rules applied to every entry:

1. Every payload/constraint is cited as `docs/daraja/v3/docs/<file>:<line>` or as a recorded decision ID/line in `specs/08-constraints-and-assumptions.md` (for example `D-05`, `D-06`, `D-12`, `OQ-03`) plus the AC that makes it testable.
2. Official docs are source of truth only for what they explicitly state. Internal doc contradictions are recorded (for example `RequestRefID` vs `RequestRefId`, Tax Remittance `Command ID` vs `CommandID`) and are not resolved by inference.
3. Where official docs are silent, no method/header/field is invented: Bill Manager `method` is `null` (`BillManager.md:217` requires `appKey` but states no method).
4. Prohibited claims are listed in each fixture's `prohibited_inferences`: universal callback signature header/algorithm/secret, canonical callback HMAC scheme, the undocumented idempotency request header, unstated HTTP methods, alias substitution, non-canonical IoT operations, official status for repository-derived IMSI V2, official label for the sixth balance part, and Tax Remittance canonical field set/production endpoint.
5. `IOT_MANAGE` is Python/legacy parity only (`D-06`, `AC-22`); it is never encoded as an official v3 IoT operation.
6. IMSI V2 (`/imsi-lookup/v1/checkATI`, hashed-only) is marked **repository-derived**, not official (`specs/08-constraints-and-assumptions.md:29`, `:96`, `AC-47`).
7. All values are synthetic: `SYNTHETIC_*` placeholders, non-routable `example.invalid` hosts, synthetic shortcodes, masked synthetic MSISDNs. No credential, production shortcode, customer MSISDN, or live host is encoded.

Status vocabulary used below:

- `planned` — a named deterministic test or gate is proposed in `plans/05-testing-strategy.md`; it does **not** mean the test exists or passes.
- `baseline-only` — reserved for coverage that exists in the repository baseline with no named planned regression in `plans/05-testing-strategy.md`. **No row is marked `baseline-only` in this skeleton**: every FR and AC maps to at least one proposed regression home or gate in `plans/05`. Existing test files are listed only as starting points, never as proof that an AC is met.

## 2. FR → planned-test mapping (all 42 IDs)

Milestones are taken from `plans/05-testing-strategy.md` via the AC-to-test map. FR→AC pairs are from `specs/09-acceptance-criteria.md` coverage matrix.

| FR | AC(s) | Planned test / gate (plans/05) | Milestone | Status |
|---|---|---|---|---|
| FR-01 | AC-01, AC-02 | `webhooks.missing-config-fails-closed`, `webhooks.valid-and-mismatched-check` | M1 | planned |
| FR-02 | AC-03 | `b2c.originator-required` | M2 | planned |
| FR-03 | AC-04, AC-05, AC-06 | `retry.default-one-attempt`, `retry.b2c-optin-only`, `breaker.separate-attempts` | M2 | planned |
| FR-04 | AC-07, AC-08 | `stk.python-passkey-fail-closed`, `stk.typescript-explicit-values` | M2 | planned |
| FR-05 | AC-09 | `bill-manager.appkey-on-every-operation` | M5 | planned |
| FR-06 | AC-10 | `balance.six-part-parity` | M5 | planned |
| FR-07 | AC-11 | `lipa-na-bonga.exact-paths` | M5 | planned |
| FR-08 | AC-12 | `c2b.shape-classification` | M5 | planned |
| FR-09 | AC-13 | `async.credential-derivation-parity` | M6 | planned |
| FR-10 | AC-14 | `async.accessor-surface` | M6 | planned |
| FR-11 | AC-15 | `ts.initiator-security-fail-fast` | M2 | verified offline in C2.4 |
| FR-12 | AC-16 | `status.exactly-one-identifier` | M2 | verified offline in C2.5 |
| FR-13 | AC-17 | `serialization.shared-fixture` | M5, M6 | planned |
| FR-14 | AC-18, AC-19 | `errors.wrapped-parse-failures`, `errors.reject-invalid-success-payload` | M6 | planned |
| FR-15 | AC-20 | `b2b-express.result-code-normalization` | M5 | planned |
| FR-16 | AC-21 | `validation.direct-and-service-parity` | M5, M6 | planned |
| FR-17 | AC-22 | `IOT_MANAGE` parity-only doc/API-surface review gate | M3, M5 | planned |
| FR-18 | AC-23 | `redaction.shared-fixtures` | M6 | planned |
| FR-19 | AC-24 | `errors.circuit-breaker-root-export` | M6 | planned |
| FR-20 | AC-25 | `hakikisha.bounded-token-map` | M6 | planned |
| FR-21 | AC-26 | `hakikisha.strict-basic-decode` | M6 | planned |
| FR-22 | AC-27 | `cli.safe-secret-input` | M6 | planned |
| FR-23 | AC-28 | Certificate provenance/expiry gate plus expired-config case | M6 | planned |
| FR-24 | AC-29 | `async.cache-nonblocking` | M6 | planned |
| FR-25 | AC-30 | `redis.fail-fast-no-null-cast` | M6 | planned |
| FR-26 | AC-31 | `client.invalidate-on-401` | M6 | planned |
| FR-27 | AC-32 | MCP static grep and typed adapter tests | M3 | planned |
| FR-28 | AC-33 | `mcp.b2b-express-canonical-fields` | M3 | planned |
| FR-29 | AC-34 | `mcp.schema-driven-required-fields` | M3 | planned |
| FR-30 | AC-35 | `mcp.typed-operations` | M3 | planned |
| FR-31 | AC-36 | `mcp.production-policy` plus transport tests | M4 | planned |
| FR-32 | AC-37 | Tool inventory and no-token-value gate | M3 | planned |
| FR-33 | AC-38, AC-39 | Full offline contract suite; coverage index review | M8 | planned |
| FR-34 | AC-40, AC-46 | Documentation review gate; migration-note review | M7, M8 | planned |
| FR-35 | AC-41, AC-45 | Threat model/security review artifact review; severity-policy report | M0, M9 | planned |
| FR-36 | AC-42 | Release packet review | M9 | planned |
| FR-37 | AC-43 | Bootstrap verification on clean env without credentials | M0, M8 | planned |
| FR-38 | AC-47 | `imsi.v2-distinct-operation` | M5 | planned |
| FR-39 | AC-48, AC-46 | `health.canonical-schema`; migration-note review | M7, M8 | planned |
| FR-40 | AC-49 | `diagnostics.canonical-shape` | M6, M7 | planned |
| FR-41 | AC-50 | `exports.root-import-smoke` | M5 | planned |
| FR-42 | AC-51 | Generated-artifact provenance check, `npm run generate`, build/typecheck | M7 | planned |

## 3. AC → planned-test mapping (all 51 IDs)

Baseline starting points are existing files only; no AC is claimed satisfied by them.

| AC | FR | Planned deterministic test / gate (plans/05) | Milestone | Baseline starting point | Status |
|---|---|---|---|---|---|
| AC-01 | FR-01 | `webhooks.missing-config-fails-closed` (TS + Python; handler counter zero) | M1 | `webhooks.test.ts`, `test_webhook_fail_closed.py` | planned |
| AC-02 | FR-01 | `webhooks.valid-and-mismatched-check` parity case | M1 | `tests/fixtures/callbacks.ts` | planned |
| AC-03 | FR-02 | `b2c.originator-required` (sync, async, TS) | M2 | `test_b2c_originator_optional.py`, `services.test.ts` | planned |
| AC-04 | FR-03 | `retry.default-one-attempt` mock transient 500 | M2 | `test_retry_backoff.py`, `retry-policy.test.ts` | planned |
| AC-05 | FR-03 | `retry.b2c-optin-only` allowlist matrix | M2 | `test_idempotency.py`, `idempotency.test.ts` | planned |
| AC-06 | FR-03 | `breaker.separate-attempts` | M2 | `test_retry_backoff.py` | planned |
| AC-07 | FR-04 | `stk.python-passkey-fail-closed` and generated-value validation | M2 | `test_stk_fail_closed.py`, `test_idempotency.py`, `test_client.py`, `test_async_client.py`, `test_services.py`, `test_client_credentials.py` | verified offline in C2.3 |
| AC-08 | FR-04 | `stk.typescript-explicit-values`, generated-value validation, and CLI fail-closed JSON | M2 | `stk-validation.test.ts`, `stk-cli-validation.test.ts`, `services.test.ts`, `idempotency.test.ts`, `cli.test.ts`, `stk-push.test.ts` | verified offline in C2.3 |
| AC-09 | FR-05 | `bill-manager.appkey-on-every-operation` (no method claim) | M5 | `test_bill_manager.py`, `bill-manager` cases in `services.test.ts` | planned |
| AC-10 | FR-06 | `balance.six-part-parity` with malformed cases | M5 | `test_account_balance.py`, `account-balance.test.ts` | planned |
| AC-11 | FR-07 | `lipa-na-bonga.exact-paths` for both SDKs | M5 | `test_lipa_na_bonga.py`, `lipa-na-bonga.test.ts` | planned |
| AC-12 | FR-08 | `c2b.shape-classification` for Express and Fastify | M5 | `middleware.test.ts`, `c2b.test.ts`, `test_c2b.py` | planned |
| AC-13 | FR-09 | `async.credential-derivation-parity` for `b2pochi`/`tax_remittance` | M6 | `test_async_client.py` | planned |
| AC-14 | FR-10 | `async.accessor-surface` docs vs `AsyncMpesa` | M6 | `test_async_pipeline.py` | planned |
| AC-15 | FR-11 | `ts.initiator-security-fail-fast` four-operation matrix | M2 | `initiator-security-fail-fast.test.ts` | verified offline in C2.4 |
| AC-16 | FR-12 | `status.exactly-one-identifier` (Python, TS, MCP) | M2 | `test_transaction_status_exactly_one.py`, `transaction-status.test.ts`, `tools.test.ts` | verified offline in C2.5 |
| AC-17 | FR-13 | `serialization.shared-fixture` (absent, zero, false, null) | M5, M6 | `test_b2c_originator_optional.py`, `services.test.ts` | planned |
| AC-18 | FR-14 | `errors.wrapped-parse-failures` | M6 | `test_exceptions.py`, `errors.test.ts` | planned |
| AC-19 | FR-14 | `errors.reject-invalid-success-payload` | M6 | `test_exceptions.py`, `errors.test.ts` | planned |
| AC-20 | FR-15 | `b2b-express.result-code-normalization` | M5 | `b2b-express.test.ts`, `test_b2b_express.py` | planned |
| AC-21 | FR-16 | `validation.direct-and-service-parity` | M5, M6 | `services.test.ts`, `test_services.py` | planned |
| AC-22 | FR-17 | `IOT_MANAGE` parity-only doc/API-surface review gate | M3, M5 | `iot.test.ts`, Python reference docs | planned |
| AC-23 | FR-18 | `redaction.shared-fixtures` across SDKs and MCP audit | M6 | `redaction_cases.json`, `test_redaction.py`, `mcp/tests/audit.test.ts` | planned |
| AC-24 | FR-19 | `errors.circuit-breaker-root-export` | M6 | `test_exceptions.py` | planned |
| AC-25 | FR-20 | `hakikisha.bounded-token-map` | M6 | `test_c2b_hakikisha.py` | planned |
| AC-26 | FR-21 | `hakikisha.strict-basic-decode` | M6 | `c2b-hakikisha.test.ts`, `test_c2b_hakikisha.py` | planned |
| AC-27 | FR-22 | `cli.safe-secret-input` for both CLIs | M6 | `cli.test.ts`, `test_webhooks_health_cli.py` | planned |
| AC-28 | FR-23 | Certificate provenance/expiry check gate plus expired-config case | M6 | `certificates.test.ts` | planned |
| AC-29 | FR-24 | `async.cache-nonblocking` | M6 | `test_async_pipeline.py` | planned |
| AC-30 | FR-25 | `redis.fail-fast-no-null-cast` | M6 | `utils.test.ts` | planned |
| AC-31 | FR-26 | `client.invalidate-on-401` | M6 | `client-mock.test.ts` | planned |
| AC-32 | FR-27 | MCP static grep and typed adapter tests (SDK 2.0.0) | M3 | `mcp/tests/tools.test.ts` | planned |
| AC-33 | FR-28 | `mcp.b2b-express-canonical-fields` | M3 | `mcp/tests/tools.test.ts` | planned |
| AC-34 | FR-29 | `mcp.schema-driven-required-fields` incl. Tax Remittance sandbox | M3 | `mcp/tests/tools.test.ts` | planned |
| AC-35 | FR-30 | `mcp.typed-operations` (Bill Manager, Ratiba, IoT) | M3 | `mcp/tests/tools.test.ts` | planned |
| AC-36 | FR-31 | `mcp.production-policy` and transport tests | M4 | `mcp/tests/config.test.ts`, `mcp/tests/transport.test.ts`, `mcp/tests/server.test.ts` | planned |
| AC-37 | FR-32 | Tool inventory and no-token-value gate | M3 | `mcp/tests/index.test.ts` | planned |
| AC-38 | FR-33 | Full offline contract suite across corrected endpoints/tools | M8 | Mocked transports only | planned |
| AC-39 | FR-33 | Coverage index review: finding → FR → AC → test name | M8 | This document (initial skeleton) | planned |
| AC-40 | FR-34 | Documentation review gate against corrected behavior/decisions | M8 | Docs tree review | planned |
| AC-41 | FR-35 | Threat model and security review artifact review | M0 | `docs/security/` artifacts | planned |
| AC-42 | FR-36 | Release packet review | M9 | Release packet artifact | planned |
| AC-43 | FR-37 | Bootstrap verification on clean env without credentials | M0, M8 | Manifests and CI commands | planned |
| AC-44 | NFR-05 | Telemetry and audit sample review | M6, M8 | `mcp/tests/audit.test.ts`, local spans/metrics | planned |
| AC-45 | FR-35 | Severity-policy report | M0, M9 | Threat model and release report | planned |
| AC-46 | FR-34, FR-39 | Migration-note review (fields, retries, schemas, balance names, health rename) | M7, M8 | Migration notes artifact | planned |
| AC-47 | FR-38 | `imsi.v2-distinct-operation` | M5 | `test_client.py`, `services.test.ts`, `mcp/tests/tools.test.ts` | planned |
| AC-48 | FR-39 | `health.canonical-schema` (Python, TS, middleware, MCP) | M7 | `test_health_check.py`, `test_webhooks_health_cli.py`, `utils.test.ts`, `mcp/tests/server.test.ts` | planned |
| AC-49 | FR-40 | `diagnostics.canonical-shape` (Python, TS, MCP) | M6, M7 | `test_exceptions.py`, `errors.test.ts`, `mcp/tests/audit.test.ts` | planned |
| AC-50 | FR-41 | `exports.root-import-smoke` | M5 | `test_models.py`, `test_exceptions.py` | planned |
| AC-51 | FR-42 | Generated-artifact provenance check plus `npm run generate`, build/typecheck | M7 | `packaging.test.ts` | planned |

## 4. HIGH findings → named AC regressions

Source: `plans/05-testing-strategy.md` "Named regression coverage for every bug-fix area". All rows are planned; none is evidence of closure.

| HIGH finding | Area | Named AC regression(s) | Milestone | Status |
|---|---|---|---|---|
| H-14 | Webhook defaults and dispatch | AC-01 `webhooks.missing-config-fails-closed`; AC-02 `webhooks.valid-and-mismatched-check` | M1 | open / planned |
| H-15 | B2C originator | AC-03 `b2c.originator-required` | M2 | open / planned |
| H-16 | Retry and dedupe | AC-04 `retry.default-one-attempt`; AC-05 `retry.b2c-optin-only`; AC-06 `breaker.separate-attempts` | M2 | open / planned |
| H-17 | MCP B2B Express shape | AC-33 `mcp.b2b-express-canonical-fields` | M3 | open / planned |
| H-18 | Balance mapping | AC-10 `balance.six-part-parity` | M5 | open / planned |
| H-19 | Lipa Na Bonga paths | AC-11 `lipa-na-bonga.exact-paths` | M5 | open / planned |
| H-20 (plus B1–B6) | MCP tool schemas | AC-34 `mcp.schema-driven-required-fields` | M3 | open / planned |
| H-21 | STK fail-closed | AC-07 `stk.python-passkey-fail-closed`; AC-08 `stk.typescript-explicit-values` | M2 | open / planned |
| H-22 | Bill Manager `appKey` | AC-09 `bill-manager.appkey-on-every-operation`; AC-35 `mcp.typed-operations` | M5, M3 | open / planned |

## 5. Offline enforcement statement (AC-38 / AC-39)

- `AC-38` requires an offline contract suite with canonical fixtures asserting method, path, headers, payload, and response parsing, with **zero live Daraja calls and zero credentials**. The fixtures in section 1 are inputs for that suite only; they are not the suite and do not satisfy AC-38.
- `AC-39` requires every confirmed finding to have a named regression test or documented gate and a coverage index mapping finding → `FR-##` → `AC-##` → test name. Sections 2–4 provide the planned mapping only; the named regressions are still to be implemented and executed.
- `plans/05-testing-strategy.md` hard prohibitions apply to all future work: no live calls, no real credentials/production data, no agent sandbox calls, no canonical claims from silent docs. HTTP is mocked with `respx`, `nock`, injected SDK clients, or a local in-process MCP harness.
- This subagent performed no installs, builds, tests, or live Daraja calls.

## 6. Open-state note (no release gate closed)

Every HIGH finding H-14 through H-22 remains **open**. This skeleton closes no release gate, authorizes no implementation, and provides no evidence that any planned test exists or passes. Per `specs/08-constraints-and-assumptions.md` severity policy, HIGH items are release blockers; closure requires implemented regressions, executed offline verification, and the named human/T4 gates.

## 7. Known gaps in this index

- No test names beyond the proposed homes in `plans/05-testing-strategy.md`; no file/line references to implemented tests because none were added here.
- No pass/fail evidence, no coverage metrics, no CI results.
- Offline static checks from `plans/05-testing-strategy.md` (the undocumented idempotency request header, canonical callback HMAC header names, `as never`, legacy health keys, `../openapi/mpesa.yaml`, live hosts) are planned but not executed by this subagent.
- Fixture parity across Python/TypeScript/MCP is structurally mirrored but has not been consumed by a cross-language test.
- Release artifacts named in `plans/05-testing-strategy.md` (`docs/security/t4-review.md`, migration notes, release packet) are outside this skeleton.
