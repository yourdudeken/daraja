# Daraja remediation — release packet

Status: **prepared for the human release gate (`C9.7`)**. This packet assembles the M9
release-readiness evidence for the T4 remediation of the Python SDK (`sdks/python`), the
TypeScript SDK (`sdks/typescript`), and the MCP server (`mcp`). It does **not** publish,
deploy, or set lifecycle `approved`; an agent must not do that. **Release is currently
blocked by `RG-08`** (official source serves expired certificates) and remains so until
fresh, unexpired certificates are vendored and the hard-fail certificate gate passes.

Authoritative build evidence: `docs/quality/build-log.md`; coverage mapping:
`docs/quality/contract-coverage-index.md`; threat model: `docs/security/t4-review.md`;
certificate record: `docs/security/certificate-provenance.md`.

## 1. Versions (C9.1)

| Component | Package | Version | Rationale |
|---|---|---|---|
| Python SDK | `daraja-sdk-py` | **2.0.0** | Remediation includes breaking behavior (serialization/money-safety/health/diagnostics); major bump from 1.x |
| TypeScript SDK | `daraja-sdk-ts` | **2.0.0** | Same breaking remediation set; major bump |
| MCP server | `daraja-mcp` | **1.0.1** | Its own package version; consumes the workspace `daraja-sdk-ts` 2.0.0 via `file:../sdks/typescript` |

Version-decision notes:

- `FR-27` / `AC-32` / `D-04`: the MCP server depends on `daraja-sdk-ts` through
  `"daraja-sdk-ts": "file:../sdks/typescript"`, i.e. it targets the **workspace 2.0.0**
  adapter directly. No published `daraja-sdk-ts@1.0.1` transitional suite is retained, so
  the `D-04` human decision point (retaining a published 1.0.1) is **not triggered**.
- The `daraja-sdk-py` version is sourced from `pyproject.toml` and surfaced at runtime via
  `daraja._version`.

## 2. Changelog summary (behavior changes)

- Money safety: B2C `OriginatorConversationID` required and serialized; money-moving POST
  retries disabled by default; B2C originator is the only dedupe identifier; no
  `X-Idempotency-Key` is emitted (`FR-02`, `FR-03`).
- STK Push/Query fail closed without a passkey or valid explicit password/timestamp
  (`FR-04`).
- Wire-contract fixes: Bill Manager `appKey` header; six-part account balance with
  `unmappedValue`; corrected Lipa Na Bonga paths; C2B typed-shape classification; B2B
  Express result-code normalization; distinct hashed-only IMSI V2 (`FR-05`–`FR-08`,
  `FR-15`, `FR-38`).
- Error/diagnostic unification: one allowlisted camelCase diagnostic shape across Python,
  TypeScript, and MCP with real `durationMs`, typed redacted `cause`, and production
  no-stack (`FR-14`, `FR-18`, `FR-40`).
- Health: one camelCase schema (`status`, `tokenOk`, `environment`, `runtime`,
  `checkedAt`) across every surface; degraded token → HTTP 503 everywhere (`FR-39`).
- MCP: typed per-operation tool schemas (no `as never`), production exclusions for Tax
  Remittance and every IoT tool, fail-closed HTTP auth, rate limits/sessions, redacted
  audit with real durations; no token-minting or token-health tool (`FR-27`–`FR-32`).
- Certificate: vendored certificates with provenance + hard-fail expiry gate and an
  actionable runtime error (`FR-23`).
- Cleartext/secret hygiene: CLI secrets via env/stdin/file; opt-in token printing;
  bounded Hakikisha maps; strict Basic decode (`FR-20`–`FR-22`).
- TypeScript: Redis cache fails fast; 401 invalidates the cached token and retries once
  (`FR-25`, `FR-26`).
- Removed the stale `sdks/typescript/src/generated/openapi.ts` and the `npm run generate`
  script that pointed at a non-existent `../openapi/mpesa.yaml`; build/typecheck no longer
  reference a missing path (`FR-42`).

## 3. Compatibility matrix (breaking changes)

| Area | Before | After | Affects |
|---|---|---|---|
| Money values | `float` / `number` | `Decimal` / `string` | arithmetic/comparison on parsed amounts |
| B2C originator | optional/auto-generated | required merchant-generated | all B2C callers incl. MCP `b2c_payment` |
| Money POST retries | retried | one attempt by default; B2C opt-in only | callers depending on automatic retry |
| `getEndpoint("NOPE")` (TS) | returned `""` | throws `ValidationError` | code relying on empty string |
| Health payload | `token_ok`/`python_version`/`nodeVersion`/`timestamp` | `status`,`tokenOk`,`environment`,`runtime`, `checkedAt` + 503 rule | anything parsing health JSON |
| `to_dict()`/`toJSON()` | minimal fields | canonical allowlisted set + redacted cause + real `durationMs` | log shippers / dashboards pinning old fields |
| Account balance | 5 parsed + inferred names | 6 fields, `unmappedValue`, typed rejection | balance readers |
| TypeScript generated OpenAPI | shipped `src/generated/openapi.ts` + `npm run generate` | removed (internal, never exported) | none for package consumers |
| MCP tool schemas | opaque `data` / `as never` | typed per-operation schemas | MCP clients using loose inputs |

Full field-level migration notes: `docs/getting-started/upgrading.md`.

## 4. M8 exact commands and results (offline, mock-only)

Run from the directories noted; all decisive checks are offline.

### Python (`sdks\python`)
- `python -m ruff check .` → **All checks passed!**
- `python -m mypy src/daraja` → **Success: no issues found in 32 source files**
  (re-run 2026-12-07; an earlier M8 session was blocked by a host Application
  Control policy, which is no longer the case in this environment). CI should
  still re-run it in an unrestricted environment before publish.
- `python -m pytest tests/unit --cov=daraja --cov-report=term-missing -q` → **731 passed,
  5 skipped**; coverage **90.71%** (required 80.0% met).
- `python -m build` → **Successfully built** `daraja_sdk_py-2.0.0.tar.gz` and
  `daraja_sdk_py-2.0.0-py3-none-any.whl`.

### TypeScript (`sdks\typescript`)
- `npm run lint` → **0 errors**, 9 pre-existing `no-explicit-any` warnings (middleware).
- `npm run typecheck` (`tsc --noEmit`) → clean.
- `npm test` / `npm run test:coverage` → **555 passed, 7 skipped** (34 files passed + 1
  packaging test skipped on Windows). Coverage: statements **91.2%**, branches **83.55%**,
  functions **93.67%**, lines **92.15%**.
- `npm run build` (`tsup`) → **build success** (CJS + DTS).

### MCP (`mcp`)
- `npm run lint` (`tsc --noEmit`) → clean.
- `npm test` / `npm run test:coverage` → **198 passed** (7 files). Coverage: statements
  **89.65%**, branches **84.73%**, functions **87.78%**, lines **90.23%**.
- `npm run build` (`tsc`) → clean.

### Static gates (checklist §9)
- `as never` in `mcp/src/tools` → **PASS (0)**.
- `X-Idempotency-Key` in `sdks mcp docs` → **PASS (0)**.
- `x-mpesa-signature` in `sdks mcp docs` → **PASS (0)**.
- `token_ok|python_version|nodeVersion` in `sdks mcp` → 1 match: `sdks/python/pyproject.toml:106
  python_version = "3.11"`, the **`[tool.mypy]` tooling setting** (not a health runtime key).
  Scoped to source+tests → **PASS (0)**. Documented non-runtime exception.
- `openapi/mpesa.yaml` in `sdks/typescript` → **PASS (0)**.
- live host (`sandbox|api.safaricom.co.ke`) in `sdks/*/tests mcp/tests` → **PASS (0)**.

## 5. Certificate evidence (RG-08) — BLOCKED by design

From `scripts/certificate-provenance.json` (fetched 2026-12-05):

| Environment | Source | SHA-256 | Not before | Not after | Gate |
|---|---|---|---|---|---|
| sandbox | `https://developer.safaricom.co.ke/certificates/SandboxCertificate.cer` | `9086F325…0FF0B78` | 2014-11-12 | **2016-11-11 (expired)** | FAIL |
| production | `https://developer.safaricom.co.ke/certificates/ProductionCertificate.cer` | `5E611F51…0CA35F8` | 2017-04-25 | **2018-03-21 (expired)** | FAIL |

`scripts/check_certificates.py` exits non-zero with `Certificate gate FAILED`; the gate is
wired as a hard-fail CI job and a `certificate-gate` dependency of every publish job.
Runtime credential generation raises an actionable `ValidationError` naming the expiry.
**Release is blocked under `RG-08` until fresh unexpired certificates are vendored and the
gate passes.**

## 6. Generated-artifact evidence (RG-14)

- `sdks/typescript/src/generated/openapi.ts` (928 lines) and `src/generated/.gitkeep`
  removed from the working tree; `"generate"` script removed from
  `sdks/typescript/package.json` (1-line diff).
- `openapi/mpesa.yaml` does not exist in the repository and `openapi-typescript` is not a
  dependency, so no canonical source exists to reconcile against → AC-51 option (b) chosen.
- `git grep -n openapi/mpesa.yaml -- sdks/typescript` → **PASS (0)**. Build/typecheck do not
  resolve a missing path. The generated module was never exported from the package entry.

## 7. MCP tool inventory (RG-05, RG-06, RG-09)

Registered tools (`mcp/src/tools/index.ts` `getAllTools()`, 22):

`stk_push`, `stk_query`, `c2b_register_url`, `c2b_simulate`, `b2c_payment`, `b2b_payment`,
`reversal`, `transaction_status`, `account_balance`, `dynamic_qr`, `query_org_info`,
`validate_phone`, `imsi_lookup`, `sim_swap_check`, `age_on_network`, `iot_sim`,
`b2b_express`, `bill_manager`, `ratiba`, `tax_remittance`, `b2c_hakikisha`, `c2b_hakikisha`.

- **No token-minting or token-health tool** (the `/health` endpoint is a public HTTP probe,
  not an MCP tool) (`FR-32`, `AC-37`, `D-11`, `RG-09`).
- Sandbox-only (`SANDBOX_ONLY_TOOLS`): `c2b_simulate`, `tax_remittance`, `iot_sim`.
- Production-excluded by structure (`isProductionExcluded`): `tax_remittance` and every IoT
  tool (normalized `taxremittance` match + token-boundary `iot` match), independent of any
  allowlist (`FR-31`, `AC-36`, `D-05`, `D-06`, `RG-05`, `RG-06`).
- `IOT_MANAGE` remains Python/legacy parity only; no official v3 IoT operation is claimed
  (`FR-17`, `D-06`).

## 8. Release gate evidence table (RG-01 … RG-14) — C9.3

Every gate is satisfied, or blocked/waived as explicitly noted. No gate is rewritten as an
open question.

| Gate | Status | Evidence |
|---|---|---|
| `RG-01` Threat model / security review | SATISFIED (artifact) | `docs/security/t4-review.md`; `@threat-modeler`/`@security-reviewer` review recorded (C0.6); severity report §9 |
| `RG-02` Retry/dedupe | SATISFIED | one HTTP attempt by default; B2C-only opt-in; no idempotency header (`test_retry_backoff.py`, `retry-policy.test.ts`, `test_idempotency.py`; gate §4 `X-Idempotency-Key` → 0) |
| `RG-03` Official-fact locks | SATISFIED | `appKey` header, `QueueTimeOutURL`, Pull Transactions `POST`; no unstated method/alias (`test_bill_manager.py`, `services.test.ts`, `test_b2b_express.py`) |
| `RG-04` MCP SDK 2.0.0 / no `as never` | SATISFIED | `"daraja-sdk-ts": "file:../sdks/typescript"` (2.0.0); `as never` gate → 0; no published 1.0.1 retained |
| `RG-05` Tax Remittance sandbox-only | SATISFIED | `isProductionExcluded` + `tools.test.ts` sandbox-only filter; no production endpoint/fields claimed |
| `RG-06` IoT sandbox-only | SATISFIED | structural IoT exclusion; typed schemas limited to canonical SDK requests; `IOT_MANAGE` parity-only |
| `RG-07` Mobile Center raw-diagnostics only | SATISFIED | docs + `mobile_center` parsing tests; no success mapping / money-decision authority |
| `RG-08` Certificates | **BLOCKED** | official source serves expired certs; hard-fail gate fails as designed (§5); release blocked pending fresh certs |
| `RG-09` No token tool / no token values | SATISFIED | inventory §7; `tools.test.ts` asserts no `health_check`/token tool; redaction fixtures |
| `RG-10` Balance `unmappedValue` | SATISFIED | six-part parse + migration note; no financial logic reads `unmappedValue` (`account-balance.test.ts`, `test_account_balance.py`) |
| `RG-11` Health migration + parity | SATISFIED | canonical camelCase schema on all surfaces; `upgrading.md` note; `test_health_check.py`, `utils.test.ts`, `mcp/tests/transport.test.ts` |
| `RG-12` Release readiness | SATISFIED (packet) / **blocked by RG-08** | this packet; version matrix §1; changelog §2; rollout §10; rollback §11; M8 results §4 |
| `RG-13` Redaction no secret/PII | SATISFIED | shared `redaction_cases.json` consumed by Python/TS/MCP; error/log/audit tests green |
| `RG-14` Generated artifact | SATISFIED | artifact + script removed; missing-path gate → 0; build/typecheck clean (§6) |

## 9. Severity policy and residual risks (C9.4)

Decisions `D-01`, `D-02`, `D-04`, `D-05`, `D-06`, `D-07`, `D-10`, `D-11`, `D-12`:
no **unreviewed HIGH** finding remains. Residual risks, all **named and accepted** or
**blocking**:

- **BLOCKING — `RG-08` certificates expired** (D-10): cannot be waivable by an agent; a
  human must obtain fresh unexpired certificates or explicitly accept the block.
- **Accepted (low) — cross-SDK diagnostic nullability drift**: TypeScript omits
  `rawResponse` when undefined while Python emits `null`; stack is development-only in TS
  and absent in Python. AC-49's production no-stack + allowlisted-field requirements are
  met; byte-identical serialization is not claimed. Source: `@observability-engineer` M7.
- **Accepted (low) — Flask/Django sync health views** report `tokenOk=false`/503 for an
  async client probe (truthful status code; async-probe signal degraded by
  misconfiguration). Source: `@observability-engineer` M7.
- **Accepted (low) — MCP `/health` default `environment: "sandbox"`** when the option is
  omitted by a direct `createHttpTransport` caller; `index.ts` passes the configured
  environment. Source: `@observability-engineer` M7.
- **Noted for human gate — CLI argv secrets (C6.6)**: `FR-22`/`AC-27` forbid *requiring*
  argv secrets; the argv flags are kept as an optional fallback, which is stricter-compliant
  than the checklist's "only env/stdin/file" phrasing. Human to confirm acceptance.
- **Resolved at DoD re-check — `mypy`**: re-run successfully on 2026-12-07
  (`Success: no issues found in 32 source files`); CI still re-runs it before
  publish.

## 10. Rollout steps

1. Vendor fresh, unexpired sandbox and production certificates; regenerate
   `scripts/certificate-provenance.json` (source, fetch date, SHA-256, validity); confirm
   `python scripts/check_certificates.py` passes. (`RG-08` must pass first.)
2. Re-run the full M8 slice (§4) in unrestricted CI, including `mypy src/daraja`.
3. Publish `daraja-sdk-py@2.0.0` and `daraja-sdk-ts@2.0.0`; publish `daraja-mcp@1.0.1`
   built against the workspace SDK 2.0.0.
4. Deploy MCP with auth configured (fail-closed) and the production tool policy; verify the
   public `/api/v1/health` returns the canonical schema and 503 on a degraded token.
5. Announce via `docs/getting-started/upgrading.md` (breaking changes + migration).

## 11. Rollback steps

1. Un-publish/re-tag is **not** the primary rollback; retain the prior working versions and
   repoint consumers to them (PyPI/npm/Docker tags) without deleting artifacts.
2. If a certificate or SDK regression is found post-deploy, revert to the previous pinned
   SDK version in MCP (`daraja-sdk-ts` pin) and redeploy MCP; the MCP package version can be
   held while the SDK pin moves.
3. Use `git revert` of the remediation commits on `build/daraja-remediation` — never hard
   reset, destructive clean, or force push (`C12.4`, `FR-35`, `FR-36`).
4. Restore any previous certificate set only with recorded provenance; never re-introduce an
   expired certificate silently.

## 12. Human waiver / decision identifiers (C9.7)

| ID | Decision | Owner |
|---|---|---|
| `WAIVER-RG08` | Accept the `RG-08` release block until fresh certificates are vendored (not waivable by agent) | human |
| `WAIVER-C6.6-ARGV` | Accept keeping argv secrets as an optional fallback (FR-22/AC-27 compliant) | human |
| `DECISION-D04` | MCP uses workspace `daraja-sdk-ts@2.0.0`; no published 1.0.1 transitional suite | human (record) |
| `CI-MYPY` | `mypy src/daraja` re-run clean on 2026-12-07; CI re-runs before publish | human/CI |
| `CI-DOCKER` | Build the `mcp` image once (context `.`) and record it before publish; no CI build job and no local daemon in the build session | human/CI |

## 13. Final Definition-of-Done statement (C9.6)

- Intent: implementation matches the cited `FR-##`/`AC-##` for M1–M8 (see build log).
- Evidence: every claim cites repository paths or executed commands (§4).
- Minimal diff / conventions: complete `git diff` reviewed (C8.6); independent `@code-reviewer`
  and `@security-reviewer` ran over the full diff (C9.5) with 0 HIGH/blocker — findings fixed or
  rejected with evidence (see build log C8.6/C9.5).
- Verification: suites, coverage, static gates, and secret scan executed and reported above;
  `mypy` re-ran clean on 2026-12-07; certificate provisioning is the one open release item and the
  Docker image build is unverified (no daemon / no CI job) — both carried to the human gate.
- Honesty: **release is BLOCKED by `RG-08`**; no blocked gate is relabeled as done. The
  agent stops here and hands this packet to the human release gate.
