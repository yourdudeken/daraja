# Python SDK Reference

Package: `daraja-sdk-py` (pip install daraja-sdk-py)
Module: `daraja`

## Imports

```python
from daraja import Mpesa, AsyncMpesa, MpesaConfig
from daraja import WebhookManager
from daraja.utils import generate_timestamp, generate_password, ...
from daraja.exceptions import MpesaError, AuthenticationError, ...
```

## Classes

### `Mpesa(config: MpesaConfig | dict)`

Synchronous M-Pesa client. Accepts a `MpesaConfig` instance or a plain dict.

### `AsyncMpesa(config: MpesaConfig | dict)`

Async mirror of `Mpesa`. All request methods are `async def`. Note: `get_access_token()` is only available on the sync `Mpesa` client — use the internal token manager or run the sync method in a thread pool with the async client.

---

## Top-Level Methods

Every method accepts either a typed Pydantic request model or a plain dict.

### Payments

| Method | Request | Response | Notes |
|--------|---------|----------|-------|
| `stk_push(req)` | `STKPushRequest` | `STKPushResponse` | Auto-generates and validates password/timestamp if passkey set; explicit values are validated and accepted without a passkey |
| `stk_query(req)` | `STKQueryRequest` | `STKQueryResponse` | Same password/timestamp validation and passkey generation |
| `c2b_register_url(req)` | `C2BRegisterURLRequest` | `C2BResponse` | |
| `c2b_simulate(req)` | `C2BSimulateRequest` | `C2BResponse` | |
| `b2c(req)` | `B2CRequest` | `B2CResponse` | Auto-fills SecurityCredential, InitiatorName from config |
| `reversal(req)` | `ReversalRequest` | `ReversalResponse` | Auto-fills SecurityCredential, Initiator from config |
| `transaction_status(req)` | `TransactionStatusRequest` | `TransactionStatusResponse` | Auto-fills SecurityCredential, Initiator |
| `account_balance(req)` | `AccountBalanceRequest` | `AccountBalanceResponse` | Auto-fills SecurityCredential, Initiator |
| `dynamic_qr(req)` | `DynamicQRRequest` | `DynamicQRResponse` | |
| `business_buy_goods(req)` | `BusinessBuyGoodsRequest` | `BusinessGoodsResponse` | B2B buy goods |
| `business_pay_bill(req)` | `BusinessPayBillRequest` | `BusinessGoodsResponse` | B2B pay bill |
| `b2pochi(req)` | `B2PochiRequest` | `B2PochiResponse` | Auto-fills SecurityCredential, InitiatorName |
| `b2b_express(req)` | `B2BExpressRequest` | `B2BExpressResponse` | USSD push |
| `b2c_account_top_up(req)` | `B2CAccountTopUpRequest` | `B2CAccountTopUpResponse` | CommandID=BusinessPayToBulk |
| `ratiba(req)` | `RatibaRequest` | `RatibaResponse` | Standing order |
| `tax_remittance(req)` | `TaxRemittanceRequest` | `TaxRemittanceResponse` | Auto-fills SecurityCredential, Initiator |

Note: Auto-fill of `SecurityCredential`/`Initiator` from config applies to the sync `Mpesa` client. In `AsyncMpesa` it is only applied to `business_buy_goods` and `business_pay_bill` — for the other methods pass the fields explicitly in the request.

### Lookups & Validation

| Method | Request | Response |
|--------|---------|----------|
| `query_org_info(req)` | `QueryOrgInfoRequest` | `QueryOrgInfoResponse` |
| `imsi_query(req)` | `IMSIRequest` | `IMSIResponse` |
| `iot_manage(req)` | `IoTSIMRequest` | `IoTSIMResponse` |
| `swap(req)` | `SwapRequest` | `SwapResponse` |
| `age_on_network(req)` | `AgeOnNetworkRequest` | `AgeOnNetworkResponse` |
| `mobile_number_validation(req)` | `MobileNumberValidationRequest` | `MobileNumberValidationResponse` |
| `b2c_hakikisha(req)` | `B2CHakikishaRequest` | `B2CHakikishaResponse` | Auto-fills `header.requestID` (UUID) + `header.timestamp` (Unix seconds); validates msisdn/shortcode |

### Bill Manager

| Method | Request | Response |
|--------|---------|----------|
| `bill_manager(req)` | `dict` | `BillManagerResponse` |

### Lipa Na Bonga

| Method | Request | Response |
|--------|---------|----------|
| `lipa_na_bonga_calculate(req)` | `LipaNaBongaCalculateRequest` | `LipaNaBongaCalculateResponse` |
| `lipa_na_bonga_redeem(req)` | `LipaNaBongaRedeemRequest` | `LipaNaBongaRedeemResponse` |

### Pull Transactions

| Method | Request | Response |
|--------|---------|----------|
| `pull_transactions_register(req)` | `PullTransactionsRegisterRequest` | `PullTransactionsRegisterResponse` |
| `pull_transactions_query(req)` | `PullTransactionsQueryRequest` | `PullTransactionsQueryResponse` |

### Mobile Center

| Method | Request | Response |
|--------|---------|----------|
| `mobile_center_fetch_offers(req)` | `MobileCenterFetchOffersRequest` | `MobileCenterFetchOffersResponse` |
| `mobile_center_purchase(req)` | `MobileCenterPurchaseRequest` | `MobileCenterPurchaseResponse` |
| `mobile_center_status(req)` | `MobileCenterStatusRequest` | `MobileCenterStatusResponse` |

### Client Management

| Method | Signature | Notes |
|--------|-----------|-------|
| `get_access_token()` | `-> str` | Fetch and cache OAuth token |
| `rotate_credentials(ck, cs)` | `(consumer_key, consumer_secret) -> None` | Invalidate cached token |
| `close()` | `-> None` | Close underlying HTTP client |

`Mpesa` also works as a context manager (`with Mpesa(config) as mpesa:`).

---

## Service Properties

`Mpesa` exposes service class instances via `@property` for grouped operations:

```python
mpesa.stk_push_service          # STKPushService
mpesa.c2b_service               # C2BService
mpesa.b2c_service               # B2CService
mpesa.b2b_service               # B2BService
mpesa.reversal_service          # ReversalService
mpesa.transaction_status_service # TransactionStatusService
mpesa.account_balance_service   # AccountBalanceService
mpesa.dynamic_qr_service        # DynamicQRService
mpesa.business_goods_service    # BusinessGoodsService
mpesa.query_org_info_service    # QueryOrgInfoService
mpesa.imsi_service              # IMSIService
mpesa.imsi_v2_service           # IMSIV2Service
mpesa.iot_service               # IoTSIMService
mpesa.b2pochi_service           # B2PochiService
mpesa.lipa_na_bonga_service     # LipaNaBongaService
mpesa.pull_transactions_service # PullTransactionsService
mpesa.swap_service              # SwapService
mpesa.bill_manager_service      # BillManagerService
mpesa.b2b_express_service       # B2BExpressService
mpesa.ratiba_service            # RatibaService
mpesa.tax_remittance_service    # TaxRemittanceService
mpesa.mobile_center_service     # MobileCenterService
mpesa.age_on_network_service    # AgeOnNetworkService
mpesa.mobile_number_validation_service # MobileNumberValidationService
mpesa.b2c_hakikisha_service     # B2CHakikishaService
mpesa.b2c_account_top_up_service # (returns B2BService)
```

---

## Service Classes

Importable from `daraja.services` and exported from the `daraja` top-level:

```
STKPushService, C2BService, B2CService, B2BService, ReversalService,
TransactionStatusService, AccountBalanceService, DynamicQRService,
BusinessGoodsService, QueryOrgInfoService, IMSIService, IMSIV2Service,
IoTSIMService, B2PochiService, LipaNaBongaService, PullTransactionsService,
SwapService, BillManagerService, B2BExpressService, RatibaService,
TaxRemittanceService, MobileCenterService, AgeOnNetworkService,
MobileNumberValidationService, B2CHakikishaService
```

`C2BHakikishaHandler` (the receiver-side C2B Hakikisha handler) **is** exported from the `daraja` top-level, alongside `WebhookManager`.

### Service methods

Each service class wraps a group of operations. Instances are created internally; consumers usually access them via the `Mpesa` service properties named above.

If you construct a service yourself, note that `PullTransactionsService` now takes
only the POST callable (`query` is a POST), where it previously took a POST and a GET
callable.

| Service | Methods |
|---------|---------|
| `STKPushService` | `initiate(req)`, `query(req)` |
| `C2BService` | `register_url(req)`, `simulate(req)` |
| `B2CService` | `send(req)` |
| `B2BService` | `top_up(req)` |
| `ReversalService` | `reverse(req)` |
| `TransactionStatusService` | `query(req)` |
| `AccountBalanceService` | `query(req)`, `parse_balance_string()` (static), `parse_callback()` (static) |
| `DynamicQRService` | `generate(req)` |
| `BusinessGoodsService` | `buy_goods(req)`, `pay_bill(req)` |
| `QueryOrgInfoService` | `query(req)` |
| `IMSIService` | `query(req)` (V1 age/swap lookup at `/imsi/v1/checkATI`) |
| `IMSIV2Service` | `query(req)` (repository-derived hashed-only lookup at `/imsi-lookup/v1/checkATI`) |
| `IoTSIMService` | `manage(req)`, `get_all_sims()`, `query_life_cycle_status()`, `query_customer_info()`, `activate_sim()`, `get_activation_trends()`, `rename_asset()`, `suspend_unsuspend()`, `search_messages()`, `filter_messages()`, `delete_message_thread()`, `get_all_messages()`, `send_single_message()`, `delete_message()` |
| `B2PochiService` | `send(req)` |
| `LipaNaBongaService` | `calculate(req)`, `redeem(req)` |
| `PullTransactionsService` | `register(req)`, `query(req)` |
| `SwapService` | `query(req)` |
| `BillManagerService` | `opt_in(req)`, `send_single_invoice(req)`, `send_bulk_invoice(req)`, `reconciliation(req)`, `cancel_single_invoice(req)`, `cancel_bulk_invoices(req)`, `change_opt_in(req)` |
| `B2BExpressService` | `send(req)`, `parse_callback()` (static) |
| `RatibaService` | `create_standing_order(req)` |
| `TaxRemittanceService` | `remit(req)` |
| `MobileCenterService` | `fetch_offers(req)`, `purchase(req)`, `check_status(req)` |
| `AgeOnNetworkService` | `query(req)` |
| `MobileNumberValidationService` | `validate(req)` |
| `B2CHakikishaService` | `validate(req)` (auto-fills `header.requestID`/`header.timestamp` when empty; validates msisdn/shortcode) |

---

## `C2BHakikishaHandler`

Framework-agnostic receiver-side handler for the C2B Hakikisha API (Safaricom calls *your* endpoints). Importable from the `daraja` top-level. All methods return `(payload, status_code)` tuples; adapt them to your web framework.

```python
from daraja import C2BHakikishaHandler

handler = C2BHakikishaHandler(
    username="partner-user",
    password="partner-pass",
    resolve_account_name=lambda account_number, shortcode: (
        "Money Market Account" if account_number == "66925336" else None
    ),
    token_ttl=3599,  # optional, default 3599 seconds
)

token_payload, token_status = handler.token_endpoint(
    authorization_header, grant_type="client_credentials"
)
# -> ({"access_token": ..., "expires_in": 3599}, 200) | ({"error": ..., "errorMessage": ...}, 400|401)

payload, status = handler.validation_endpoint(authorization_header, request_body)
# -> ({"requestId": ..., "accountName": ..., ...}, 200) | ({"requestId": ..., "errorMessage": ...}, 400|401|422)

assert handler.is_token_valid(token)  # constant-time, expires with token_ttl

response = C2BHakikishaHandler.build_response(  # static
    request_id="...", account_name="...", account_number="...", shortcode="...", timestamp=None
)
```

| Method | Signature | Notes |
|--------|-----------|-------|
| `token_endpoint(authorization, grant_type=None)` | `-> (dict, int)` | Basic-auth token issuance; `401` on missing/invalid credentials, `400` on unsupported grant type |
| `validation_endpoint(authorization, body)` | `-> (dict, int)` | Bearer-auth account-name resolution; `200`/`400`/`401`/`422` |
| `is_token_valid(token)` | `-> bool` | Constant-time comparison (`secrets.compare_digest`); rejects expired tokens |
| `resolve_account_name(account_number, shortcode)` | `-> str \| None` | Override (subclass or constructor callback) to integrate an account registry |
| `build_response(...)` | `-> C2BHakikishaResponse` (static) | Constructs the success payload |

---

## `MpesaConfig`

Pydantic model. All fields:

| Field | Type | Default | Notes |
|-------|------|---------|-------|
| `consumer_key` | `str` | required | |
| `consumer_secret` | `str` | required | |
| `environment` | `"sandbox" \| "production"` | `"sandbox"` | |
| `passkey` | `str \| None` | `None` | Required for STK generation; callers may instead supply validated explicit `Password`/`Timestamp` |
| `initiator_name` | `str \| None` | `None` | |
| `initiator_password` | `str \| None` | `None` | Used to derive security_credential |
| `security_credential` | `str \| None` | `None` | Auto-generated from initiator_password if not set |
| `verify_webhook_signature` | `bool` | `True` | Internal callback-authenticity policy; only disable for trusted ingress |
| `webhook_secret` | `str \| None` | `None` | Explicit internal secret for raw-byte check values |
| `webhook_header` | `str \| None` | `None` | Explicit header carrying the check value |
| `webhook_algorithm` | `str \| None` | `None` | Explicit internal algorithm; currently `hmac-sha256` |
| `timeout` | `int` | `30` | Seconds |
| `max_retries` | `int \| None` | `None` | Overrides `retry_config.max_retries` when set |
| `retry_config` | `RetryConfig` | `RetryConfig()` | `max_retries=3`, `base_delay_ms=1000`, `max_delay_ms=30000` |
| `retry_money_moving_posts` | `bool` | `False` | Money-POST retry opt-in; B2C only |
| `retry_allowlist` | `RetryAllowlistConfig` | `RetryAllowlistConfig()` | `operations=frozenset({"B2C"})`; other values are rejected |
| `circuit_breaker_config` | `dict \| None` | `None` | |
| `rate_limiter_config` | `dict \| None` | `None` | |
| `enable_idempotency` | `bool` | `True` | |
| `logger` | `Logger \| None` | `None` | |
| `tracer` | `Tracer \| None` | `None` | |
| `idempotency_store` | `IdempotencyStore \| None` | `None` | |
| `connection_pool_config` | `ConnectionPoolConfig` | `ConnectionPoolConfig()` | `max_connections=50`, `max_keepalive_connections=10`, `keepalive_expiry=30.0` |
| `shared_token_cache` | `SharedTokenCache \| None` | `None` | |
| `redis_url` | `str \| None` | `None` | Alternative to shared_token_cache |

Supporting config models, importable from `daraja.models`:

```python
class RetryConfig(BaseModel):
    max_retries: int = 3
    base_delay_ms: int = 1000
    max_delay_ms: int = 30000

class RetryAllowlistConfig(BaseModel):
    operations: frozenset[str] = frozenset({"B2C"})

class ConnectionPoolConfig(BaseModel):
    max_connections: int = 50
    max_keepalive_connections: int = 10
    keepalive_expiry: float = 30.0
```

Money-moving `POST`s are attempted once by default. The opt-in above is valid
only when the caller supplies a non-empty merchant-generated
`OriginatorConversationID`; no undocumented idempotency header is emitted or
treated as a replay guarantee. Local dedupe remains available through
`idempotency_store`.

---

## Exceptions

From `daraja.exceptions`:

| Class | Base | Notes |
|-------|------|-------|
| `MpesaError` | `Exception` | Base. Has `message`, `status_code`, `request_id`, `raw_response`, `cause`, `to_dict()` |
| `AuthenticationError` | `MpesaError` | 401 responses |
| `ValidationError` | `MpesaError` | Invalid request fields |
| `TimeoutError` | `MpesaError` | Request timeout |
| `APIConnectionError` | `MpesaError` | Connection failures |
| `RateLimitError` | `MpesaError` | 429 responses. Has `retry_after` |
| `MpesaAPIError` | `MpesaError` | Non-success HTTP status. Has `error_code` |
| `WebhookVerificationError` | `MpesaError` | Webhook signature mismatch |

Function: `is_mpesa_error(err) -> bool` -- checks if an exception (or its cause chain) is a MpesaError.

---

## `WebhookManager`

From `daraja.webhooks`:

```python
from daraja.webhooks import WebhookManager, WebhookVerificationContext

manager = WebhookManager(
    logger=None,
    secret=SHARED_SECRET,
    header="x-internal-callback-check",
    algorithm="hmac-sha256",
)
manager.on("stk:callback", handler)   # handler(event_type, payload)
manager.off("stk:callback", handler)
manager.emit("stk:callback", payload, WebhookVerificationContext(raw_body, check_value))
manager.parse_stk_callback(body)      # -> dict
manager.parse_c2b_validation_response(accept=True)  # -> dict
manager.verify_authenticity(WebhookVerificationContext(raw_body, check_value))  # -> None or typed error
manager.verify_signature(payload, check_value, secret=None) # -> bool
manager.verify_raw_body(raw_body, check_value, secret=None) # -> bool
manager.has_secret                    # -> bool (secret configured, value never exposed)
manager.verification_enabled          # -> bool (default True)
manager.has_complete_policy           # -> bool
```

`Mpesa.webhooks` and `AsyncMpesa.webhooks` expose a shared `WebhookManager`
created from the `verify_webhook_signature`, `webhook_secret`, `webhook_header`,
and `webhook_algorithm` fields on `MpesaConfig`.

`WebhookManager` options accept `secret`, `header`, and `algorithm`, all of which
must be explicit. Verification is an internal SDK policy enabled by default;
missing policy values, raw body, or check value raise `WebhookVerificationError`
before any handler runs. Direct `emit()` calls therefore require a
`WebhookVerificationContext`; already-admitted events (for example, durable
retries) use `dispatch_verified_event()`. The low-level
`verify_signature(payload, check_value, secret=None)` and
`verify_raw_body(raw_body, check_value, secret=None)` helpers use the explicitly
supplied secret, falling back to the manager's own secret, and return `False`
rather than re-serializing a parsed body.

Also exports: `WebhookHandler` (type alias), `WebhookRetryQueue`, `DeliveryRecord`, `PersistentWebhookRetryQueue`, `PersistentDeliveryRecord`, `default_queue_path()` (the documented queue DB location — never the working directory).

---

## Middleware

From `daraja.middleware` (also `daraja.health`):

```python
from daraja.middleware import create_fastapi_router, create_flask_blueprint, create_django_view, create_django_health_view
from daraja.health import create_health_endpoint
```

| Function | Notes |
|----------|-------|
| `create_fastapi_router(webhook_manager, secret=None, mpesa_client=None, verify_signature=None, header=None, algorithm=None)` | FastAPI `APIRouter`. Exposes `POST /mpesa/webhook` and `GET /mpesa/health` when `mpesa_client` is provided. Requires `fastapi` extra. |
| `create_flask_blueprint(...)` | Flask blueprint with webhook + health routes; accepts `header` and `algorithm` |
| `create_django_view(...)` | Django webhook view callable; accepts `header` and `algorithm` |
| `create_django_health_view(...)` | Django health view callable |
| `create_health_endpoint(mpesa_client)` | Returns a health endpoint callable |

### Webhook authenticity verification

Authenticity verification is an **internal SDK policy**, on by default and never
silently skipped. The only opt-out is `verify_signature=False`.

Middleware uses the `secret`, `header`, and `algorithm` arguments, falling back
to the `webhookManager`'s configured policy. The supported policy is
`hmac-sha256` over the exact raw request bytes with a check value read from the
configured header. Missing policy values, raw body, or check value, unsupported
algorithms, and mismatches return `401` before any handler runs.

> **Migration note:** previously these factories returned `401` for every
> webhook when no secret was configured — the app started but handled nothing.
> Verification now stays on and rejects each callback until a complete explicit
> policy is configured. Pass `verify_signature=False` only for a trusted path
> that has its own authenticity controls.

---

## CLI

The package installs a `daraja` console script (`daraja.cli:main`):

```bash
daraja <command> [options]
```

| Command | Description |
|---------|-------------|
| `token` | Generate OAuth access token |
| `health` | Check API connectivity (acquires a test token) |
| `stk-push` | Send STK Push payment |
| `stk-query` | Query STK Push status |
| `transaction-status` | Query transaction status |
| `account-balance` | Query account balance |

Common flags: `--env sandbox|production`, `--consumer-key`, `--consumer-secret`, plus command-specific options (`--shortcode`, `--passkey`, `--phone`, `--amount`, `--checkout-id`, `--callback`, `--reference`, `--description`, `--transaction-id`, `--initiator`, `--credential`, `--identifier-type`, `--timeout`, `--result`).

---

## Utilities

From `daraja.utils`:

| Function | Signature | Notes |
|----------|-----------|-------|
| `generate_timestamp()` | `-> str` | `YYYYMMDDHHmmss` format |
| `generate_password(shortcode, passkey, timestamp)` | `-> str` | Base64 encoded |
| `generate_security_credential(password, cert_path)` | `-> str` | RSA PKCS1v15 encrypted |
| `mask_sensitive_data(data)` | `-> dict` | Masks keys like consumerKey, Password |
| `is_phone_number_valid(phone)` | `-> bool` | Matches `2547XXXXXXXX` |
| `format_phone_number(phone)` | `-> str` | Normalizes to 254... format |
| `validate_shortcode(shortcode)` | `-> bool` | 5-7 digit string |
| `validate_amount(amount)` | `-> bool` | Positive int or float |
| `calculate_backoff(attempt, base_delay_ms=1000, max_delay_ms=30000)` | `-> float` | Exponential + jitter, returns seconds |
| `execute_batch(...)` | | Batch execution |
| `execute_batch_async(...)` | | Async batch execution |
| `get_cert_path(environment)` | | Returns path to bundled cert |
| `create_tracer(logger)` | | Creates tracer instance |
| `with_span(tracer, name, attrs)` | | Context manager for spans |

Also exports: `StructuredLogger`, `Tracer`, `NoopTracer`, `Span`, `SpanContext`, `OpenTelemetryTracer`, `MetricsCollector`, `NoopMetricsCollector`, `PrometheusMetricsCollector`, `IdempotencyStore`, `InMemoryIdempotencyStore`, `generate_idempotency_key`, `SharedTokenCache`, `InMemorySharedTokenCache`, `RedisTokenCache`, `build_token_cache_key`.

---

## Request/Response Models

Request/response models are Pydantic models. Most are exported from the `daraja` top-level:

`STKPushRequest`, `STKPushResponse`, `STKQueryRequest`, `STKQueryResponse`, `STKCallbackPayload`, `C2BRegisterURLRequest`, `C2BSimulateRequest`, `C2BResponse`, `B2CRequest`, `B2CResponse`, `ReversalRequest`, `ReversalResponse`, `TransactionStatusRequest`, `TransactionStatusResponse`, `AccountBalanceRequest`, `AccountBalanceResponse`, `AccountInfo`, `AccountBalanceResult`, `DynamicQRRequest`, `DynamicQRResponse`, `MpesaResult`, `BusinessBuyGoodsRequest`, `BusinessPayBillRequest`, `BusinessGoodsResponse`, `QueryOrgInfoRequest`, `QueryOrgInfoResponse`, `IMSIRequest`, `IMSIResponse`, `IMSIV2Request`, `IMSIV2Response`, `IoTSIMRequest`, `IoTSIMResponse`, `B2PochiRequest`, `B2PochiResponse`, `LipaNaBongaCalculateRequest`, `LipaNaBongaCalculateResponse`, `LipaNaBongaRedeemRequest`, `LipaNaBongaRedeemResponse`, `PullTransactionsRegisterRequest`, `PullTransactionsRegisterResponse`, `PullTransactionsQueryRequest`, `PullTransactionsQueryResponse`, `SwapRequest`, `SwapResponse`, `B2BExpressRequest`, `B2BExpressResponse`, `B2CAccountTopUpRequest`, `B2CAccountTopUpResponse`, `BillManagerResponse`, `BillManagerOptInRequest`, `BillManagerOptInResponse`, `BillManagerInvoiceItem`, `BillManagerSingleInvoiceRequest`, `BillManagerBulkInvoiceRequest`, `BillManagerReconciliationRequest`, `BillManagerCancelSingleRequest`, `BillManagerCancelBulkRequest`, `BillManagerChangeOptInRequest`, `RatibaRequest`, `RatibaResponse`, `RatibaResponseHeader`, `RatibaResponseBody`, `RatibaCallbackResponse`, `TaxRemittanceRequest`, `TaxRemittanceResponse`, `AccessTokenResponse`, `IoTHeader`, `IoTAllSIMsRequest`, `IoTSIMDesc`, `IoTAllSIMsResponse`, `IoTQueryLifeCycleRequest`, `IoTQueryLifeCycleResponse`, `IoTQueryCustomerInfoRequest`, `IoTQueryCustomerInfoResponse`, `IoTSIMActivationRequest`, `IoTSIMActivationResponse`, `IoTActivationTrendsRequest`, `IoTActivationTrendsResponse`, `IoTRenameAssetRequest`, `IoTRenameAssetResponse`, `IoTSuspendUnsuspendRequest`, `IoTSuspendUnsuspendResponse`, `IoTSearchMessagesRequest`, `IoTSearchMessagesResponse`, `IoTFilterMessagesRequest`, `IoTFilterMessagesResponse`, `IoTDeleteThreadRequest`, `IoTDeleteThreadResponse`, `IoTAllMessagesRequest`, `IoTAllMessagesResponse`, `IoTSendSingleMessageRequest`, `IoTSendSingleMessageResponse`, `IoTDeleteMessageRequest`, `IoTDeleteMessageResponse`.

Mobile Center, Age on Network, Mobile Number Validation, and B2CHakikisha models are importable from both `daraja.models` and the `daraja` top-level:

`MobileCenterFetchOffersRequest`, `MobileCenterFetchOffersResponse`, `MobileCenterPurchaseRequest`, `MobileCenterPurchaseResponse`, `MobileCenterStatusRequest`, `MobileCenterStatusResponse`, `MobileCenterChildOffer`, `MobileCenterCharacteristicValue`, `MobileCenterRelatedSubscription`, `MobileCenterLineItem`, `MobileCenterPurchaseHeader`, `AgeOnNetworkRequest`, `AgeOnNetworkResponse`, `MobileNumberValidationRequest`, `MobileNumberValidationResponse`, `B2CHakikishaRequestHeader`, `B2CHakikishaRequestBody`, `B2CHakikishaRequest`, `B2CHakikishaResponseHeader`, `B2CHakikishaCustomerName`, `B2CHakikishaResponse`.

Additional callback/result models importable from `daraja.models`: `STKCallbackDetail`, `STKCallbackBody`, `STKCallbackMetadata`, `CallbackItem`, `C2BValidationRequest`, `C2BValidationResponse`, `ResultDetail`, `ResultParameterItem`, `CallbackResultParams`, `CallbackReferenceItem`, `CallbackReferenceData`, `PullTransactionItem`, `LipaNaBongaHeader`.
