# Contract coverage index (M1–M8 build verification)

Status: **build verification index (M1–M8 executed offline)**. This document maps every
confirmed finding, functional requirement (`FR-##`), and acceptance criterion (`AC-##`)
to a named test home or documented gate, and records the executed M8 verification
results in §8. It is **not** the release gate itself: `C9.7` (the human release gate)
and the certificate hard-fail under `RG-08` remain open (see §9).

Status vocabulary:

- `verified offline` — the area's named regression home exists and executed green in the
  milestone suite (full suites: Python 731 passed / 5 skipped; TypeScript 555 passed /
  7 skipped; MCP 198 passed; see §8 and `docs/quality/build-log.md`). This is a
  milestone-suite-backed claim, not a promise of a uniquely-named 1:1 test per row.
- `verified offline (C#.#)` — closed by the named checklist item with a recorded
  command/result in the build log.
- `human gate` — evidence prepared but closure requires the human release gate (`C9.7`).

Authoritative inputs: `specs/09-acceptance-criteria.md` (AC definitions and FR→AC
matrix), `specs/03-functional-requirements.md`, `specs/08-constraints-and-assumptions.md`
(decisions `D-01…D-12`, `OQ-01…OQ-12`), `plans/05-testing-strategy.md`, and the executed
build log `docs/quality/build-log.md`.

## 1. Fixture file index and source-evidence rules

| Fixture file | Scope | Contract shape |
|---|---|---|
| `sdks/python/tests/fixtures/canonical_payloads.json` | Offline Python contract/parity fixtures | Valid JSON, string keys, top-level `source` map and `prohibited_inferences` list; each `fixtures.*` entry carries its own `sources` citations |
| `sdks/typescript/tests/fixtures/canonical-payloads.ts` | Offline TypeScript contract/parity fixtures | Typed exported constants in the style of `tests/fixtures/callbacks.ts`; local interfaces avoid cross-package imports/casts |
| `mcp/tests/fixtures/canonical-payloads.ts` | Offline MCP tool/schema fixtures | Same typed constants and citations as the TypeScript set, used to drive tool-schema cases without a live SDK import or `as never` |
| `sdks/python/tests/fixtures/redaction_cases.json` | Shared redaction parity fixture | One fixture consumed by Python `test_redaction.py`, TypeScript `redaction.test.ts`, and MCP `audit.test.ts` (`RG-13`) |

Evidence rules:

1. Every payload/constraint is cited as `docs/daraja/v3/docs/<file>:<line>` or a recorded
   decision ID in `specs/08-constraints-and-assumptions.md` plus the AC that makes it testable.
2. Official docs are source of truth only for what they explicitly state; internal doc
   contradictions are recorded and not resolved by inference.
3. Where official docs are silent, no method/header/field is invented (e.g. Bill Manager
   `method` is `null`; `BillManager.md:217` requires `appKey` but states no method).
4. Prohibited claims are listed in each fixture's `prohibited_inferences`.
5. `IOT_MANAGE` is Python/legacy parity only (`D-06`, `AC-22`).
6. IMSI V2 (`/imsi-lookup/v1/checkATI`, hashed-only) is marked repository-derived, not
   official (`AC-47`, `D-06`).
7. All values are synthetic: `SYNTHETIC_*` placeholders, non-routable `example.invalid`
   hosts, synthetic shortcodes, masked synthetic MSISDNs. No credential, production
   shortcode, customer MSISDN, or live host is encoded in tests/fixtures.

## 2. FR → test mapping

Milestones are from `plans/05-testing-strategy.md` via the AC-to-test map. Status is the
milestone-closure state; per-milestone commands/results are in `docs/quality/build-log.md`.

| FR | AC(s) | Named regression home | Milestone | Status |
|---|---|---|---|---|
| FR-01 | AC-01, AC-02 | `webhook_fail_closed.test.ts`, `test_webhook_fail_closed.py` | M1 | verified offline (C1.1–C1.4) |
| FR-02 | AC-03 | `services.test.ts`, `test_b2c_originator_required.py` | M2 | verified offline (C2.1) |
| FR-03 | AC-04, AC-05, AC-06 | `retry-policy.test.ts`, `test_retry_backoff.py`, `test_idempotency.py` | M2 | verified offline (C2.2) |
| FR-04 | AC-07, AC-08 | `test_stk_fail_closed.py`, `stk-validation.test.ts` | M2 | verified offline (C2.3) |
| FR-05 | AC-09 | `test_bill_manager.py`, `services.test.ts` | M5 | verified offline (C5.2) |
| FR-06 | AC-10 | `test_account_balance.py`, `account-balance.test.ts` | M5 | verified offline (C5.3) |
| FR-07 | AC-11 | `test_lipa_na_bonga.py`, `lipa-na-bonga.test.ts` | M5 | verified offline (C5.4) |
| FR-08 | AC-12 | `middleware.test.ts`, `test_c2b.py` | M5 | verified offline (C5.4) |
| FR-09 | AC-13 | `test_async_client.py` | M6 | verified offline (C6.1) |
| FR-10 | AC-14 | `test_async_pipeline.py` | M6 | verified offline (C6.1) |
| FR-11 | AC-15 | `initiator-security-fail-fast.test.ts` | M2 | verified offline (C2.4) |
| FR-12 | AC-16 | `test_transaction_status_exactly_one.py`, `transaction-status.test.ts`, `mcp/tests/tools.test.ts` | M2 | verified offline (C2.5) |
| FR-13 | AC-17 | `services.test.ts`, `test_services.py` | M5, M6 | verified offline (C5.1) |
| FR-14 | AC-18, AC-19 | `test_exceptions.py`, `errors.test.ts` | M6 | verified offline (C6.2) |
| FR-15 | AC-20 | `b2b-express.test.ts`, `test_b2b_express.py` | M5 | verified offline (C5.4) |
| FR-16 | AC-21 | `services.test.ts`, `test_services.py` | M5, M6 | verified offline (C5.1) |
| FR-17 | AC-22 | `iot.test.ts`, Python reference docs | M3, M5 | verified offline (C3.6) |
| FR-18 | AC-23 | `redaction_cases.json`, `test_redaction.py`, `mcp/tests/audit.test.ts` | M6 | verified offline (C6.3) |
| FR-19 | AC-24 | `test_exceptions.py` | M6 | verified offline (C6.4) |
| FR-20 | AC-25 | `test_c2b_hakikisha.py` | M6 | verified offline (C6.5) |
| FR-21 | AC-26 | `c2b-hakikisha.test.ts`, `test_c2b_hakikisha.py` | M6 | verified offline (C6.5) |
| FR-22 | AC-27 | `cli.test.ts`, `secrets.test.ts`, `test_webhooks_health_cli.py` | M6 | verified offline (C6.6) |
| FR-23 | AC-28 | `scripts/check_certificates.py`, `certificates.test.ts` | M6 | implemented (C6.7); release **blocked** under `RG-08` |
| FR-24 | AC-29 | `test_async_pipeline.py` | M6 | verified offline (C6.1) |
| FR-25 | AC-30 | `utils.test.ts` | M6 | verified offline (C6.8) |
| FR-26 | AC-31 | `client-mock.test.ts`, `mock-server.test.ts` | M6 | verified offline (C6.8, C8.5) |
| FR-27 | AC-32 | `mcp/tests/tools.test.ts`, `as never` gate | M3 | verified offline (C3.3, C8.2) |
| FR-28 | AC-33 | `mcp/tests/tools.test.ts` | M3 | verified offline (C3.4) |
| FR-29 | AC-34 | `mcp/tests/tools.test.ts` | M3 | verified offline (C3.5) |
| FR-30 | AC-35 | `mcp/tests/tools.test.ts` | M3 | verified offline (C3.5) |
| FR-31 | AC-36 | `mcp/tests/{config,transport,server,audit}.test.ts` | M4 | verified offline (C4.1–C4.4) |
| FR-32 | AC-37 | `mcp/tests/tools.test.ts`, `index.test.ts` | M3 | verified offline (C3.6) |
| FR-33 | AC-38, AC-39 | Full offline contract suite + this index | M8 | verified offline (C8.1–C8.3) |
| FR-34 | AC-40, AC-46 | Documentation/migration review | M7, M8 | verified offline (C7.5, C8.4) |
| FR-35 | AC-41, AC-45 | `docs/security/t4-review.md`, severity report | M0, M9 | threat model done (C0.6); severity report `human gate` (C9.4) |
| FR-36 | AC-42 | Release packet | M9 | `human gate` (C9.2–C9.7) |
| FR-37 | AC-43 | Bootstrap verification | M0, M8 | verified offline (C0.3–C0.5, C8.1) |
| FR-38 | AC-47 | `test_client.py`, `services.test.ts`, `mcp/tests/tools.test.ts` | M5 | verified offline (C5.5) |
| FR-39 | AC-46, AC-48 | `test_health_check.py`, `test_webhooks_health_cli.py`, `utils.test.ts`, `mcp/tests/transport.test.ts` | M7 | verified offline (C7.1–C7.6) |
| FR-40 | AC-49 | `test_exceptions.py`, `errors.test.ts`, `mcp/tests/audit.test.ts` | M6, M7 | verified offline (C6.3, C7.3) |
| FR-41 | AC-50 | `test_root_exports.py`, `test_models.py` | M5 | verified offline (C5.6) |
| FR-42 | AC-51 | `package.json` (no `generate`), build/typecheck gate | M7 | verified offline (C7.4) |

## 3. AC → test mapping

| AC | FR | Named regression home / gate | Milestone | Status |
|---|---|---|---|---|
| AC-01 | FR-01 | `webhook_fail_closed.test.ts` (handler counter zero) | M1 | verified offline (C1.1) |
| AC-02 | FR-01 | `tests/fixtures/callbacks.ts` valid/mismatched parity | M1 | verified offline (C1.2) |
| AC-03 | FR-02 | `test_b2c_originator_required.py`, `services.test.ts` | M2 | verified offline (C2.1) |
| AC-04 | FR-03 | `retry-policy.test.ts`, `test_retry_backoff.py` | M2 | verified offline (C2.2) |
| AC-05 | FR-03 | `test_idempotency.py`, `idempotency.test.ts` | M2 | verified offline (C2.2) |
| AC-06 | FR-03 | `test_retry_backoff.py` (breaker attempts) | M2 | verified offline (C2.2) |
| AC-07 | FR-04 | `test_stk_fail_closed.py`, `test_idempotency.py`, `test_client.py` | M2 | verified offline (C2.3) |
| AC-08 | FR-04 | `stk-validation.test.ts`, `stk-cli-validation.test.ts`, `cli.test.ts` | M2 | verified offline (C2.3) |
| AC-09 | FR-05 | `test_bill_manager.py`, `services.test.ts` (no method claim) | M5 | verified offline (C5.2) |
| AC-10 | FR-06 | `test_account_balance.py`, `account-balance.test.ts` | M5 | verified offline (C5.3) |
| AC-11 | FR-07 | `test_lipa_na_bonga.py`, `lipa-na-bonga.test.ts` | M5 | verified offline (C5.4) |
| AC-12 | FR-08 | `middleware.test.ts`, `c2b.test.ts`, `test_c2b.py` | M5 | verified offline (C5.4) |
| AC-13 | FR-09 | `test_async_client.py` | M6 | verified offline (C6.1) |
| AC-14 | FR-10 | `test_async_pipeline.py` | M6 | verified offline (C6.1) |
| AC-15 | FR-11 | `initiator-security-fail-fast.test.ts` | M2 | verified offline (C2.4) |
| AC-16 | FR-12 | `test_transaction_status_exactly_one.py`, `transaction-status.test.ts`, `tools.test.ts` | M2 | verified offline (C2.5) |
| AC-17 | FR-13 | `services.test.ts`, `test_services.py` | M5, M6 | verified offline (C5.1) |
| AC-18 | FR-14 | `test_exceptions.py`, `errors.test.ts` | M6 | verified offline (C6.2) |
| AC-19 | FR-14 | `test_exceptions.py`, `errors.test.ts` | M6 | verified offline (C6.2) |
| AC-20 | FR-15 | `b2b-express.test.ts`, `test_b2b_express.py` | M5 | verified offline (C5.4) |
| AC-21 | FR-16 | `services.test.ts`, `test_services.py` | M5, M6 | verified offline (C5.1) |
| AC-22 | FR-17 | `iot.test.ts`, Python reference docs | M3, M5 | verified offline (C3.6) |
| AC-23 | FR-18 | `redaction_cases.json` across Python/TS/MCP | M6 | verified offline (C6.3) |
| AC-24 | FR-19 | `test_exceptions.py` | M6 | verified offline (C6.4) |
| AC-25 | FR-20 | `test_c2b_hakikisha.py` | M6 | verified offline (C6.5) |
| AC-26 | FR-21 | `c2b-hakikisha.test.ts`, `test_c2b_hakikisha.py` | M6 | verified offline (C6.5) |
| AC-27 | FR-22 | `cli.test.ts`, `secrets.test.ts`, `test_webhooks_health_cli.py` | M6 | verified offline (C6.6) |
| AC-28 | FR-23 | `check_certificates.py` gate + `certificates.test.ts` expired-config case | M6 | implemented (C6.7); release **blocked** under `RG-08` |
| AC-29 | FR-24 | `test_async_pipeline.py` | M6 | verified offline (C6.1) |
| AC-30 | FR-25 | `utils.test.ts` | M6 | verified offline (C6.8) |
| AC-31 | FR-26 | `client-mock.test.ts` + rewritten `mock-server.test.ts` | M6 | verified offline (C6.8, C8.5) |
| AC-32 | FR-27 | `tools.test.ts`, `as never` gate | M3 | verified offline (C3.3, C8.2) |
| AC-33 | FR-28 | `tools.test.ts` | M3 | verified offline (C3.4) |
| AC-34 | FR-29 | `tools.test.ts` (incl. Tax Remittance sandbox) | M3 | verified offline (C3.5) |
| AC-35 | FR-30 | `tools.test.ts` (Bill Manager, Ratiba, IoT) | M3 | verified offline (C3.5) |
| AC-36 | FR-31 | `config.test.ts`, `transport.test.ts`, `server.test.ts` | M4 | verified offline (C4.1–C4.4) |
| AC-37 | FR-32 | `tools.test.ts`, `index.test.ts` (no token tool) | M3 | verified offline (C3.6) |
| AC-38 | FR-33 | Full offline contract suite (mock transports only) | M8 | verified offline (C8.1) |
| AC-39 | FR-33 | This coverage index (finding → FR → AC → test) | M8 | verified offline (C8.3) |
| AC-40 | FR-34 | Docs tree review against corrected behavior | M8 | verified offline (C8.4) |
| AC-41 | FR-35 | `docs/security/t4-review.md` review artifact | M0 | verified offline (C0.6) |
| AC-42 | FR-36 | Release packet review | M9 | `human gate` (C9.2–C9.7) |
| AC-43 | FR-37 | Bootstrap on clean env without credentials | M0, M8 | verified offline (C0.3–C0.5) |
| AC-44 | NFR-05 | `mcp/tests/audit.test.ts`, span/metric samples | M6, M8 | verified offline (C4.3, C7.3) |
| AC-45 | FR-35 | Severity-policy report | M9 | `human gate` (C9.4) |
| AC-46 | FR-34, FR-39 | Migration notes (`upgrading.md`) | M7, M8 | verified offline (C7.5) |
| AC-47 | FR-38 | `test_client.py`, `services.test.ts`, `tools.test.ts` | M5 | verified offline (C5.5) |
| AC-48 | FR-39 | `test_health_check.py`, `utils.test.ts`, `mcp/tests/transport.test.ts` | M7 | verified offline (C7.1–C7.2) |
| AC-49 | FR-40 | `test_exceptions.py`, `errors.test.ts`, `mcp/tests/audit.test.ts` | M6, M7 | verified offline (C7.3) |
| AC-50 | FR-41 | `test_root_exports.py`, `test_models.py` | M5 | verified offline (C5.6) |
| AC-51 | FR-42 | `package.json` (no `generate`/missing path), build/typecheck | M7 | verified offline (C7.4) |

## 4. HIGH findings → named AC regressions

Source: `plans/05-testing-strategy.md` "Named regression coverage for every bug-fix area".
All rows are now **closed by an executed green suite**; per-milestone commands/results are
in `docs/quality/build-log.md`.

| HIGH finding | Area | Named AC regression(s) | Milestone | Status |
|---|---|---|---|---|
| H-14 | Webhook defaults and dispatch | AC-01, AC-02 (`webhook_fail_closed.*`, `test_webhook_fail_closed.py`) | M1 | closed (C1.1–C1.4) |
| H-15 | B2C originator | AC-03 (`test_b2c_originator_required.py`, `services.test.ts`) | M2 | closed (C2.1) |
| H-16 | Retry and dedupe | AC-04, AC-05, AC-06 (`retry-policy.test.ts`, `test_retry_backoff.py`, `test_idempotency.py`) | M2 | closed (C2.2) |
| H-17 | MCP B2B Express shape | AC-33 (`mcp/tests/tools.test.ts`) | M3 | closed (C3.4) |
| H-18 | Balance mapping | AC-10 (`test_account_balance.py`, `account-balance.test.ts`) | M5 | closed (C5.3) |
| H-19 | Lipa Na Bonga paths | AC-11 (`test_lipa_na_bonga.py`, `lipa-na-bonga.test.ts`) | M5 | closed (C5.4) |
| H-20 (+B1–B6) | MCP tool schemas | AC-34, AC-35 (`mcp/tests/tools.test.ts`) | M3 | closed (C3.5) |
| H-21 | STK fail-closed | AC-07, AC-08 (`test_stk_fail_closed.py`, `stk-validation.test.ts`) | M2 | closed (C2.3) |
| H-22 | Bill Manager `appKey` | AC-09, AC-35 (`test_bill_manager.py`, `mcp/tests/tools.test.ts`) | M5, M3 | closed (C5.2, C3.5) |

## 5. Offline enforcement statement (AC-38 / AC-39)

- `AC-38`: the M8 suite is offline with canonical fixtures asserting method, path,
  headers, payload, and response parsing, with **zero live Daraja calls and zero
  credentials** (HTTP mocked with `respx`, `nock`, injected SDK clients, or a local
  in-process MCP harness). See §8.
- `AC-39`: every confirmed finding has a named regression test or documented gate and this
  index maps finding → `FR-##` → `AC-##` → test home (§2–§4).
- No agent sandbox call, live host, real credential, or production data was used.

## 6. Executed M8 evidence summary

- Python `pytest tests/unit --cov=daraja` → 731 passed, 5 skipped; coverage 90.71% (≥80%).
- TypeScript `npm test` → 555 passed, 7 skipped (34 files + 1 skipped); coverage 91.2% stmts / 92.15% lines.
- MCP `npm test` → 198 passed (7 files); coverage 89.65% stmts / 90.23% lines.
- Static gates (§9 of the checklist): all `PASS (0)` except the documented `[tool.mypy]`
  `python_version` tooling setting (not a runtime health key; scoped source/test grep is 0).
- Live-host literals removed from every test tree (`PASS (0)`).

## 7. Known gaps and residual risks

- Cross-SDK diagnostic nullability drift: TypeScript omits `rawResponse` when undefined
  while Python emits `null`; stack is development-only in TypeScript and absent in Python.
  AC-49's production no-stack and allowlisted-field requirements are met; byte-identical
  cross-SDK serialization is not claimed. Recorded for the severity report (`C9.4`).
- Flask/Django sync health views report `tokenOk=false`/503 for an async client probe
  (truthful status code, but the async-probe signal is degraded by misconfiguration).
  Recorded as a low-severity residual risk (`C9.4`).
- Release remains **blocked** by `RG-08` until fresh, unexpired certificates are vendored
  (`C6.7`); the hard-fail gate correctly fails today.

## 8. Open release gate

`C9.7` (human release gate) is **not** set by an agent. `RG-08` certificate validation
currently FAILS by design (official source serves expired certificates); release evidence
and the `RG-01`–`RG-14` gate table are prepared in the release packet for the human
decision. No gate is relabeled as done.
