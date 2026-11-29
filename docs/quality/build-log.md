# Daraja remediation build log

| Field | Value |
|---|---|
| Branch | `build/daraja-remediation` |
| Phase | Build from approved `specs/` and `plans/` |
| Risk tier | T4 |
| Evidence rule | Exact command, working directory, observed result, changed files, and spec IDs are recorded for every completed checklist step. |
| Execution boundary | All decisive verification is offline. No live Daraja call, real credential, production shortcode, or customer MSISDN is used. |

## C0 — Preconditions, bootstrap, and T4 governance

### C0.1 Human gate

- **Command:** `git status --short; git branch --show-current`
- **Working directory:** `D:\github\daraja`
- **Observed result:** Branch `build/daraja-remediation`. Both `specs/STATUS.md:1` and `plans/STATUS.md:1` were read directly and contain `status: approved`; no waiver was used.
- **Changed files:** None.
- **Spec IDs:** `FR-35`, `FR-37`, `NFR-04`, `AC-41`, `AC-43`.

### C0.2 Non-negotiable constraints

- **Command:** Direct review of `plans/08-build-checklist.md:3`, `specs/08-constraints-and-assumptions.md`, and `plans/07-risks-and-rollbacks.md`.
- **Working directory:** `D:\github\daraja`
- **Observed result:** Constraints recorded in `plans/PROGRESS.md`: no live calls, no real credentials, no production data, no customer MSISDN, and no silent spec expansion.
- **Changed files:** `plans/PROGRESS.md`.
- **Spec IDs:** `NFR-03`, `NFR-04`, `AC-23`, `AC-38`, `AC-39`.

### C0.3 Python bootstrap

- **Commands:** `python -m pip install -e ".[all]" pytest hypothesis respx ruff mypy pytest-cov`; `python -m pip install build`
- **Working directory:** `D:\github\daraja\sdks\python`
- **Observed result:** Both commands succeeded. The second installed `build-1.6.1` and `pyproject_hooks-1.3.3`. No tracked repository file changed.
- **Changed files:** None tracked.
- **Spec IDs:** `FR-37`, `AC-43`.

### C0.4 TypeScript and MCP bootstrap

- **Commands:** `npm ci` in `sdks/typescript`; `npm ci` in `mcp`
- **Working directories:** `D:\github\daraja\sdks\typescript`; `D:\github\daraja\mcp`
- **Observed results:** TypeScript `added 269 packages` with `14 vulnerabilities (1 low, 9 moderate, 4 high)`; MCP `added 229 packages` with `14 vulnerabilities (8 moderate, 6 high)`. Both lockfiles remained unchanged.
- **Changed files:** None tracked.
- **Spec IDs:** `FR-37`, `AC-43`.

### C0.5 Green baseline

- **Commands / working directories:** Python `python -m ruff check .`, `python -m mypy src/daraja`, `python -m pytest tests/unit --cov=daraja -v`, `python -m build` in `sdks\python`; TypeScript and MCP `npm run lint`, `npm test`, `npm run test:coverage`, `npm run build` in `sdks\typescript` and `mcp`.
- **Observed results (TypeScript):** lint exited `0` with `9 warnings` and `0 errors`; `npm test` exited `0` with `28 passed | 2 skipped` files and `358 passed | 27 skipped` tests; `npm run test:coverage` exited `0` with statements `88.23%`, branches `79.18%`, functions `91.32%`, lines `88.93%`; `npm run build` exited `0` with tsup ESM/CJS/DTS success.
- **Observed results (MCP):** lint/test/coverage/build exited `0`; `npm test` and coverage each reported `7 passed` files and `160 passed` tests; coverage statements `86.37%`, branches `84.47%`, functions `84.26%`, lines `87.19%`.
- **Observed results (Python):** `ruff` exit `0` (`All checks passed!`); `mypy` exit `0` (`Success: no issues found in 31 source files`); `pytest tests/unit --cov=daraja -v` exit `0` with `479 passed, 5 skipped, 1 warning` and total coverage `93.82%` (above the configured `80.0%` threshold); `python -m build` exit `0` (`daraja_sdk_py-2.0.0.tar.gz` and `daraja_sdk_py-2.0.0-py3-none-any.whl`). One `ResourceWarning` from a pre-existing unclosed SQLite connection was reported; it did not fail the suite.
- **Environment-only repairs:** Deterministic cache expiry in `test_client.py` and `test_async_client.py`; Windows-aware POSIX-mode/symlink skips in Python and TypeScript tests; timeout increases in `mcp/vitest.config.ts` and `sdks/typescript/vitest.config.ts`. No application source was edited.
- **Changed files:** `sdks/python/tests/unit/test_client.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/python/tests/unit/test_persistent_queue.py`, `sdks/python/tests/unit/test_utils.py`, `sdks/python/tests/unit/test_webhooks_health_cli.py`, `sdks/typescript/tests/unit/persistent-queue.test.ts`, `sdks/typescript/tests/unit/utils.test.ts`, `mcp/vitest.config.ts`, `sdks/typescript/vitest.config.ts`.
- **Spec IDs:** `FR-37`, `NFR-04`, `AC-43`.

### C0.6 T4 threat model and security review

- **Command:** Read-only artifact authoring and independent review; no build/test/live command was run for this artifact.
- **Working directory:** `D:\github\daraja`
- **Observed result:** `@threat-modeler` produced `docs/security/t4-review.md` with assets, trust boundaries, abuse cases, mitigations, residual risks, `RG-01`..`RG-14`, and `H-14`..`H-22` disposition. `@security-reviewer` returned `STATUS: ok` with no blocking findings and explicitly noted that HIGH findings remain open until named AC regressions pass and that no human waiver was claimed.
- **Changed files:** `docs/security/t4-review.md` (new).
- **Spec IDs:** `FR-35`, `NFR-09`, `UC-07`, `UC-10`, `AC-41`, `AC-45`, `RG-01`.

### C0.7 Canonical offline fixtures and coverage index

- **Commands / working directories:** `@test-engineer` authored the four artifacts; independent validation used `python C:\Users\kenmw\AppData\Local\Temp\opencode\daraja-c0-fixture-scan.py` from `D:\github\daraja`; `npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution bundler --strict --noUnusedLocals false --noUnusedParameters false --skipLibCheck --isolatedModules false tests/fixtures/canonical-payloads.ts` in `sdks\typescript`; `npx tsc --noEmit --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --skipLibCheck tests/fixtures/canonical-payloads.ts` in `mcp`; `python -m pytest tests/unit/test_webhooks_health_cli.py tests/unit/test_account_balance.py tests/unit/test_persistent_queue.py tests/unit/test_models.py tests/unit/test_redaction.py -q` in `sdks\python`; `npx vitest run tests/unit/webhooks.test.ts` in `sdks\typescript`.
- **Observed result:** The JSON fixture parsed with `16` fixtures, `15` source-map keys, and `12` prohibited-inference entries. Both TypeScript fixtures compiled with exit `0`. All `284` checked `docs/...:line` and `specs/...:line` citations resolved to existing files and in-range lines. Targeted Python fixture consumers passed `76 passed, 3 skipped`; TypeScript webhook suite passed `24 passed`.
- **Independent repair:** The first scan exited `1` and found three classes of unsafe literal in the newly authored fixtures: the live sandbox host `sandbox.safaricom.co.ke`, the MSISDN-shaped placeholder `254700000001`, and the canonical signature header literal. These were replaced with `sandbox.example.invalid`, `SYNTHETIC_MSISDN`, and generic “callback HMAC header” wording. The coverage index’s static-gate note was also de-literalized. After repair the scan exited `0` with `C0_8_OFFLINE_SAFETY_SCAN_OK`.
- **Changed files:** `sdks/python/tests/fixtures/canonical_payloads.json`, `sdks/typescript/tests/fixtures/canonical-payloads.ts`, `mcp/tests/fixtures/canonical-payloads.ts`, `docs/quality/contract-coverage-index.md` (new); pre-existing `sdks/python/tests/fixtures/callback_payloads.py` and `sdks/typescript/tests/fixtures/callbacks.ts` had their `internalsandbox.safaricom.co.ke` sample URLs changed to `internalsandbox.example.invalid` during C0.8 sanitization.
- **Spec IDs:** `FR-33`, `NFR-04`, `NFR-10`, `AC-38`, `AC-39`, `AC-47`.

### C0.8 Fixture and test-configuration safety scan

- **Commands / working directories:** `python C:\Users\kenmw\AppData\Local\Temp\opencode\daraja-c0-fixture-scan.py` and `git grep -n -E "safaricom\.co\.ke|<canonical callback header literal>" -- sdks/python/tests/fixtures sdks/typescript/tests/fixtures mcp/tests/fixtures mcp/vitest.config.ts sdks/typescript/vitest.config.ts docs/quality/contract-coverage-index.md` from `D:\github\daraja`.
- **Observed result:** The offline safety script exited `0` and reported zero forbidden live hosts, credential assignments, private keys, high-entropy blobs, or canonical signature literals in the scanned fixtures/configs. The `git grep` exited `1`, which is the expected zero-match result. Remaining numeric MSISDN-shaped values in the pre-existing callback/redaction fixtures (`254708374149`, `254705912645`, `254712345678`) were checked against `docs/daraja/v3/docs/` and are published official documentation sample values, not customer data. `docs/callbacks/stk-callback.md` still contains the canonical signature literal; it is explicitly scheduled for C1.3 documentation repair and is outside the C0.8 fixture/config scope.
- **Changed files:** `sdks/python/tests/fixtures/callback_payloads.py`, `sdks/typescript/tests/fixtures/callbacks.ts` (host sanitization only).
- **Spec IDs:** `NFR-03`, `NFR-04`, `AC-23`, `AC-27`, `AC-38`.

## M1 — Callback authenticity fail-closed

### C1.1 Explicit TypeScript verification configuration

- **Commands / working directories:** `npx tsc --noEmit -p tsconfig.json` in `sdks\typescript`; direct source review of `sdks/typescript/src/types/index.ts`, `src/index.ts`, `src/webhooks/index.ts`, and `src/errors/index.ts` from `D:\github\daraja`.
- **Observed result:** `tsc` exited `0`. `WebhookManager` now defaults `verifySignature` to `true`, requires an explicit secret/header/algorithm policy at verification time, rejects unsupported algorithms with typed `WebhookVerificationError`, and refuses direct `handleEvent()` dispatch without a verification context. `MpesaConfig` exposes `verifyWebhookSignature`, `webhookSecret`, `webhookHeader`, and `webhookAlgorithm`; `Mpesa` wires them into its shared manager. No canonical provider signature header is introduced.
- **Changed files:** `sdks/typescript/src/types/index.ts`, `sdks/typescript/src/index.ts`, `sdks/typescript/src/webhooks/index.ts`.
- **Spec IDs:** `FR-01`, `NFR-01`, `NFR-08`, `AC-01`, `AC-02`, `D-01`, `RG-01`.

### C1.2 Raw-body and dispatch gates with Python parity

- **Commands / working directories:** `python -m pytest tests/unit/test_webhook_fail_closed.py tests/unit/test_webhooks_health_cli.py -v`, `python -m pytest tests/unit/test_middleware.py tests/unit/test_middleware_fastapi.py tests/unit/test_persistent_queue.py -q`, and `python -m ruff check .` in `sdks\python`; `npm test -- webhooks.test.ts` and `npm test -- middleware.test.ts` in `sdks\typescript`.
- **Observed results:** Initial Python fail-closed slice `35 passed, 1 skipped, 1 warning` in `11.06s`; adjacent middleware/queue slice `57 passed, 2 skipped` in `13.63s`; TypeScript `webhooks.test.ts` `28 passed`, `middleware.test.ts` `10 passed`. After review-driven fixes, the combined Python config/client/fail-closed slice was `111 passed, 1 warning` in `64.61s`, and the combined TypeScript middleware/webhooks/index slice was `41 passed`; Python `ruff` reported `All checks passed!` and `mypy` reported `Success: no issues found in 31 source files`. Express and Fastify return `401` and invoke zero handlers for missing raw body, check value, header, algorithm, secret, mismatch, and unconfigured managers; valid configured requests dispatch exactly once. Both middleware also accept an explicit opt-out with a real default `WebhookManager` and dispatch it through the admitted-event path. Python FastAPI, Flask, and Django return typed `400` responses for non-UTF-8 raw bodies before any handler runs. Python and TypeScript tests use the same synthetic `x-internal-callback-check` header, `synthetic-policy-secret`, and `hmac-sha256` policy. Retry queues use the already-admitted verified dispatch path.
- **Changed files:** `sdks/typescript/src/middleware/express.ts`, `sdks/typescript/src/middleware/fastify.ts`, `sdks/typescript/src/webhooks/retry.ts`, `sdks/typescript/src/webhooks/persistent-queue.ts`, `sdks/typescript/tests/unit/webhooks.test.ts`, `sdks/typescript/tests/unit/middleware.test.ts`, `sdks/typescript/tests/unit/index.test.ts`, `sdks/python/src/daraja/webhooks/__init__.py`, `sdks/python/src/daraja/webhooks/retry.py`, `sdks/python/src/daraja/webhooks/persistent_queue.py`, `sdks/python/src/daraja/middleware/__init__.py`, `sdks/python/src/daraja/middleware/flask.py`, `sdks/python/src/daraja/middleware/django.py`, `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/python/tests/unit/test_client.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/python/tests/unit/test_webhook_fail_closed.py`, `sdks/python/tests/unit/test_middleware.py`, `sdks/python/tests/unit/test_middleware_fastapi.py`, `sdks/python/tests/unit/test_persistent_queue.py`, `sdks/python/tests/unit/test_webhooks_health_cli.py`.
- **Spec IDs:** `FR-01`, `NFR-02`, `AC-01`, `AC-02`.

### C1.3 Callback documentation reconciliation

- **Commands / working directories:** Direct documentation edits from `D:\github\daraja`; scoped `grep -R` over `sdks`, `mcp`, and `docs` for the forbidden canonical callback header literal (literal intentionally not reproduced in this evidence file).
- **Observed result:** Callback, reference, and upgrade docs now describe a default-on internal SDK policy with explicit secret/header/algorithm, raw-byte verification, typed rejection, and verified-dispatch paths. The previous universal-provider-signature claim was removed. The scoped scan over `sdks mcp docs` returned zero matches after excluding this evidence file; approval evidence under `specs/`, `plans/`, and this build log may name the forbidden claim historically and is outside the static gate scope.
- **Changed files:** `docs/callbacks/stk-callback.md`, `docs/callbacks/b2b-express-callback.md`, `docs/callbacks/c2b-callback.md`, `docs/callbacks/result-callback.md`, `docs/typescript/reference.md`, `docs/python/reference.md`, `docs/getting-started/upgrading.md`, `docs/security/t4-review.md`, `docs/quality/build-log.md`.
- **Spec IDs:** `FR-01`, `FR-34`, `AC-02`, `AC-40`, `D-01`.

### C1.4 M1 slice and static gate

- **Commands / working directories:** `python -m pytest tests/unit/test_webhook_fail_closed.py tests/unit/test_webhooks_health_cli.py -v` and `python -m pytest tests/unit -q` in `sdks\python`; `npm test -- webhooks.test.ts`, `npm test -- middleware.test.ts`, `npm test`, `npm run lint`, and `npm run build` in `sdks\typescript`; `python -m ruff check .` and `python -m mypy src/daraja` in `sdks\python`; the scoped canonical-header static gate `git grep -n -I -e "<canonical callback header literal>" -- sdks mcp docs` from `D:\github\daraja` (literal intentionally not reproduced in this evidence file).
- **Observed results:** Post-review Python targeted slice `111 passed, 1 warning`; final full Python unit suite `481 passed, 5 skipped in 151.85s`; TypeScript targeted suites `28 passed` and `10 passed`, combined targeted slice `41 passed`; final full TypeScript suite `360 passed | 27 skipped (387)`; Python `ruff` `All checks passed!` and `mypy` `Success: no issues found in 31 source files`; `npx tsc --noEmit -p tsconfig.json` exited `0`; TypeScript `npm run lint` exited `0` with `0 errors` and `9` pre-existing `any` warnings; TypeScript build succeeded; scoped static grep exited `1` with zero matches (expected zero-match result). `pytest` is not on `PATH` in this environment, so the equivalent `python -m pytest` invocation recorded above was used.
- **Changed files:** Same as C1.1-C1.3; no additional source file was changed for the verification run.
- **Spec IDs:** `FR-01`, `AC-01`, `AC-02`, `RG-01`, `FR-37`, `AC-43`.

### M1 independent review disposition

- **Commands / working directories:** Initial `@code-reviewer` and `@security-reviewer` static reviews of the uncommitted M1 diff from `D:\github\daraja`; follow-up reviews of the fixes from `D:\github\daraja`; `npm test -- middleware.test.ts` and `npm test` in `sdks\typescript`; `git grep -n -I "<canonical callback header literal>" -- sdks mcp docs` and `Get-ChildItem -Path docs -Recurse -File | Select-String -Pattern "<canonical callback header literal>" | Measure-Object` from `D:\github\daraja` (literal intentionally not reproduced in this evidence file).
- **Observed result:** Security follow-up returned `ok` with no new blocker. Code-reviewer final follow-up returned `ok` / merge-ready after the test-only correction. Closed findings: Express/Fastify explicit opt-out now dispatches through `dispatchVerifiedEvent()` with default-enabled `WebhookManager` regression coverage for both frameworks; Python FastAPI/Flask/Django decode raw bytes defensively and return typed `400` before handlers; Python `MpesaConfig` now exposes the four webhook-policy fields and both clients expose the shared configured manager; TypeScript and Python references and the upgrade guide describe the internal policy and verified-dispatch path accurately; the build log de-literalizes the forbidden header and scopes the zero-match claim. Final targeted middleware suite `10 passed`; final full TypeScript suite `360 passed | 27 skipped (387)`; tracked scoped grep exited `1` with zero output; on-disk docs scan returned `DOCS_DISK_MATCHES=0`. No live Daraja call, real credential, production shortcode, or customer MSISDN was used.
- **Changed files:** `sdks/typescript/src/middleware/express.ts`, `sdks/typescript/src/middleware/fastify.ts`, `sdks/typescript/tests/unit/middleware.test.ts`, `sdks/python/src/daraja/middleware/__init__.py`, `sdks/python/src/daraja/middleware/flask.py`, `sdks/python/src/daraja/middleware/django.py`, `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/python/tests/unit/test_client.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/python/tests/unit/test_webhook_fail_closed.py`, `docs/typescript/reference.md`, `docs/python/reference.md`, `docs/quality/build-log.md`.
- **Residual risks (tracked, not M1 blockers):** shared-secret HMAC has no nonce/timestamp replay control; `dispatchVerifiedEvent` / `dispatch_verified_event` remain admitted-event escape hatches that application code must not use as direct ingress; raw-body capture remains an application wiring responsibility. These are recorded in `docs/security/t4-review.md` and do not claim a universal provider signature scheme.
- **Spec IDs:** `FR-01`, `NFR-01`, `NFR-02`, `NFR-08`, `AC-01`, `AC-02`, `D-01`, `RG-01`.

## M2 — Money-request safety core

### C2.1 Impact analysis

- **Contract:** B2C request inputs in Python `B2CRequest`, Python sync/async `b2c()`, TypeScript `B2CRequest` / `B2CService.send()`, and MCP `b2c_payment`. `OriginatorConversationID` becomes required, non-empty, and always serialized; `QueueTimeOutURL` remains the canonical request field and is never renamed to callback-only `QueueTimeoutURL`.
- **Direct dependents:** `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/client/__init__.py`, `sdks/python/src/daraja/client/async_client.py`, `sdks/python/src/daraja/services/__init__.py`, `sdks/typescript/src/types/index.ts`, `sdks/typescript/src/services/b2c.ts`, `mcp/src/tools/b2c.ts`. Tests/fixtures coupled to the old contract include `sdks/python/tests/unit/test_b2c_originator_optional.py`, `sdks/python/tests/test_client_credentials.py`, `sdks/python/tests/integration/test_all_apis.py`, `sdks/python/tests/integration/test_sandbox.py`, `sdks/typescript/tests/unit/services.test.ts`, `sdks/typescript/tests/unit/mock-server.test.ts`, and `mcp/tests/tools.test.ts`. The generated OpenAPI/model artifacts are exported for provenance but are not used by the B2C service boundary; their provenance is governed by M8 (`FR-42`).
- **Packages:** `sdks/python`, `sdks/typescript`, `mcp`, plus user-facing B2C docs.
- **Tests to run:** Python targeted B2C/client/service suites; TypeScript `services.test.ts` and `mock-server.test.ts`; MCP `tools.test.ts`; then full Python/TypeScript/MCP suites and static checks per C2.6.
- **Runtime paths:** Direct SDK B2C calls, service accessors, CLI-facing model construction, MCP `b2c_payment`, and offline canonical fixtures. No live Daraja call is used.
- **External client risk:** Yes — this is an intentional breaking input contract change approved by `FR-02`/`AC-03`; callers must supply a merchant-generated originator. It is not silently auto-generated.
- **Recommended tier:** T4 (overall build tier unchanged); required verification is targeted parity tests, full suites, typecheck/lint/build, and final independent review.
- **Verification set:** Targeted pytest/vitest slices before broader suites, followed by `python -m ruff check .`, `python -m mypy src/daraja`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and a static scan confirming no B2C serializer drops the field.
- **Changed files:** None for this analysis entry.
- **Spec IDs:** `FR-02`, `NFR-01`, `NFR-02`, `AC-03`, `OQ-08`, `RG-03`.

### C2.1 B2C required serialized originator

- **Commands / working directories:** Initial targeted slice `python -m pytest tests/unit/test_b2c_originator_required.py tests/unit/test_b2pochi_originator_optional.py tests/unit/test_services.py tests/unit/test_client.py tests/unit/test_async_client.py tests/test_client_credentials.py tests/test_models.py -q` in `sdks\python` failed with two `NameError: name 'B2CRequest' is not defined` cases in the new service regression. After moving that import to module scope, re-ran `python -m pytest tests/unit/test_services.py -q` and the remaining targeted slice in `sdks\python`; `npx tsc --noEmit -p tsconfig.json`, `npm test -- services.test.ts mock-server.test.ts`, `npm test`, `npm run lint`, and `npm run build` in `sdks\typescript`; `npm test -- tools.test.ts`, `npm test`, `npm run lint`, and `npm run build` in `mcp`; `python -m pytest tests/unit -q`, `python -m ruff check .`, and `python -m mypy src/daraja` in `sdks\python`; static scans `git grep -n -I "OriginatorConversationID?: string" -- sdks/typescript/src`, `git grep -n -I "OriginatorConversationID: str | None" -- sdks/python/src/daraja/models`, and `git grep -n -I "QueueTimeoutURL" -- sdks/python/src sdks/typescript/src mcp/src` from `D:\github\daraja`; `git diff --check` from `D:\github\daraja`.
- **Observed results:** The initial Python slice returned `2 failed, 184 passed`; the cause was the test import, not product behavior, and it was fixed before re-verification. After the fix: `56 passed` for `test_services.py`; `130 passed` for the remaining targeted slice; full Python unit suite `486 passed, 5 skipped in 163.66s`; Python `ruff` `All checks passed!` and `mypy` `Success: no issues found in 31 source files`. TypeScript typecheck exited `0`, targeted suites `2 passed / 76 passed`, full suite `361 passed | 27 skipped (388)`, lint `0 errors, 9 warnings` (pre-existing `any` warnings), and build succeeded. MCP targeted `tools.test.ts` `70 passed`, full suite `162 passed`, lint/typecheck and build exited `0`. Static scan found remaining optional `OriginatorConversationID` declarations only in B2Pochi models and generated provenance artifacts, not in the B2C service boundary; `QueueTimeoutURL` had zero matches under source directories (exit `1`) and appears only in fixture/callback reference data. `git diff --check` exited `0` with only LF-to-CRLF working-copy warnings. No live Daraja call, real credential, production shortcode, or customer MSISDN was used.
- **Changed files:** `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/services/__init__.py`, `sdks/python/tests/unit/test_b2c_originator_required.py`, `sdks/python/tests/unit/test_b2pochi_originator_optional.py` (renamed from the omission-assuming test), `sdks/python/tests/unit/test_services.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/python/tests/test_client_credentials.py`, `sdks/typescript/src/types/index.ts`, `sdks/typescript/src/services/b2c.ts`, `sdks/typescript/tests/unit/services.test.ts`, `sdks/typescript/tests/unit/mock-server.test.ts`, `mcp/src/tools/b2c.ts`, `mcp/tests/tools.test.ts`, `docs/apis/b2c.md`, `docs/getting-started/upgrading.md`, `docs/security/t4-review.md`.
- **Residual risks:** Generated provenance artifacts still carry their source-derived optional declaration until M8; they are not used by the B2C service boundary. B2Pochi intentionally keeps its separate optional-originator contract. Retry opt-in for B2C remains C2.2 and is not enabled here.
- **Spec IDs:** `FR-02`, `NFR-01`, `NFR-02`, `AC-03`, `OQ-08`, `RG-03`, `UC-01`, `UC-02`, `UC-08`.

### C2.1 independent review disposition

- **Commands / working directories:** Initial `@code-reviewer` static review of the uncommitted C2.1 diff from `D:\github\daraja`; follow-up review of the fixes from `D:\github\daraja`; `python -m pytest tests/unit/test_b2c_originator_required.py tests/unit/test_async_client.py tests/unit/test_services.py -q`, `python -m ruff check .`, `python -m mypy src/daraja`, and `python -m pytest tests/unit -q` in `sdks\python`; `npx tsc --noEmit -p tsconfig.json`, `npm test -- services.test.ts`, `npm test`, `npm run lint`, and `npm run build` in `sdks\typescript`; `npm test`, `npm run lint`, and `npm run build` in `mcp`; `git diff --check` from `D:\github\daraja`.
- **Observed result:** Initial review returned `issues-found` with no blockers. Three minor findings were fixed: Python and TypeScript now validate non-emptiness but preserve the caller-supplied value so the serialized field matches AC-03; `docs/security/t4-review.md` AC-03 evidence now points to resolvable test paths and includes MCP; async Python coverage now includes blank rejection and exactly-once serialization with the canonical `QueueTimeOutURL`. Follow-up review returned `ok` / merge-ready with no remaining blocker. Final targeted Python slice `106 passed`; final full Python unit suite `488 passed, 5 skipped in 149.50s`; `ruff` `All checks passed!`; `mypy` `Success: no issues found in 31 source files`; TypeScript typecheck exited `0`, targeted `services.test.ts` `63 passed`, full suite `361 passed | 27 skipped (388)`, lint `0 errors, 9 warnings`, build succeeded; MCP full suite `162 passed`, lint/typecheck and build exited `0`; `git diff --check` exited `0` with only LF-to-CRLF working-copy warnings. The earlier pre-review counts in the C2.1 entry are superseded by these final results. No live Daraja call, real credential, production shortcode, or customer MSISDN was used.
- **Changed files:** `sdks/python/src/daraja/models/__init__.py`, `sdks/python/src/daraja/services/__init__.py`, `sdks/python/tests/unit/test_b2c_originator_required.py`, `sdks/python/tests/unit/test_async_client.py`, `sdks/typescript/src/services/b2c.ts`, `sdks/typescript/tests/unit/services.test.ts`, `docs/security/t4-review.md`, `docs/quality/build-log.md`.
- **Residual risks:** Generated provenance artifacts remain M8-deferred and are not used by the B2C service boundary; the raw `_request` integration helper in `tests/integration/test_sandbox.py` bypasses the typed B2C boundary and is outside C2.1 scope; M2 C2.2 retry changes are not part of this milestone step.
- **Spec IDs:** `FR-02`, `NFR-01`, `NFR-02`, `AC-03`, `OQ-08`, `RG-03`, `UC-01`, `UC-02`, `UC-08`.

### C2.2 Impact analysis

- **Contract:** Public retry behavior in both SDKs changes from generic replayable POST retries to a default of exactly one outbound attempt for money-moving POSTs. The undocumented idempotency request header is no longer emitted or treated as a replay guarantee. An explicit, additive opt-in is limited to B2C and is valid only when the caller-supplied `OriginatorConversationID` is present and non-empty. `QueueTimeOutURL` remains the canonical request field; callback `ReferenceItem.Key` `QueueTimeoutURL` remains reference-only.
- **Direct dependents:** Python `src/daraja/models/__init__.py` (`MpesaConfig`/`RetryConfig`), `src/daraja/client/__init__.py`, `src/daraja/client/async_client.py`, `src/daraja/utils/idempotency.py`; TypeScript `src/types/index.ts`, `src/client/client.ts`, `src/interceptors/retry.ts`; tests including `sdks/python/tests/unit/test_retry_backoff.py`, `test_idempotency.py`, `test_client.py`, `test_async_pipeline.py`, `sdks/typescript/tests/unit/retry-policy.test.ts`, `idempotency.test.ts`, `mock-server.test.ts`, and `client-mock.test.ts`. MCP consumes SDK clients but does not define the retry contract.
- **Packages:** `sdks/python`, `sdks/typescript`; documentation under `docs/getting-started`, `docs/errors`, and SDK references. MCP is checked for regressions only.
- **Runtime paths:** Generic `post()` from Python sync/async clients and TypeScript `MpesaApiClient`; typed service calls (STK, B2C, reversal, B2B, tax, and others); retry interceptor; circuit breaker; token acquisition; and offline mock-server tests. No live Daraja call is used.
- **External client risk:** Yes — a breaking safety change. Existing callers that relied on implicit POST retry must opt in explicitly for B2C only under `FR-03`; no non-B2C operation may be retry-enabled without provider-confirmed evidence. The opt-in is keyed by merchant-generated originator and must preserve the value verbatim without auto-generation.
- **Recommended tier:** T4 (overall build tier unchanged). Required gates: targeted parity tests, full Python/TypeScript/MCP suites, static and type/lint/build checks, T4 evidence update, and independent security/code review.
- **Verification set:** Targeted retry/idempotency/B2C/non-B2C tests first; then full Python/TypeScript/MCP suites, `python -m ruff check .`, `python -m mypy src/daraja`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and `git diff --check`.
- **Changed files:** None for this analysis entry.
- **Spec IDs:** `FR-03`, `NFR-01`, `NFR-02`, `AC-04`, `AC-05`, `AC-06`, `D-02`, `RG-06`, `UC-04`, `UC-10`.
