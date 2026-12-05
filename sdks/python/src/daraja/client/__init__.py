from __future__ import annotations

import logging
import threading
import time
import uuid
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import TYPE_CHECKING, Any, cast
from urllib.parse import urlencode, urlsplit
from weakref import WeakValueDictionary

import httpx

from daraja.client.async_client import AsyncMpesa as AsyncMpesa
from daraja.environment import ENDPOINTS, get_base_url, get_full_url
from daraja.exceptions import (
    APIConnectionError,
    AuthenticationError,
    MpesaAPIError,
    RateLimitError,
    TimeoutError,
    ValidationError,
)
from daraja.models import (
    AccessTokenResponse,
    AccountBalanceRequest,
    AccountBalanceResponse,
    AgeOnNetworkRequest,
    AgeOnNetworkResponse,
    B2BExpressRequest,
    B2BExpressResponse,
    B2CAccountTopUpRequest,
    B2CAccountTopUpResponse,
    B2CHakikishaRequest,
    B2CHakikishaResponse,
    B2CRequest,
    B2CResponse,
    B2PochiRequest,
    B2PochiResponse,
    BillManagerResponse,
    BusinessBuyGoodsRequest,
    BusinessGoodsResponse,
    BusinessPayBillRequest,
    C2BRegisterURLRequest,
    C2BResponse,
    C2BSimulateRequest,
    DynamicQRRequest,
    DynamicQRResponse,
    IMSIRequest,
    IMSIResponse,
    IMSIV2Request,
    IMSIV2Response,
    IoTSIMRequest,
    IoTSIMResponse,
    LipaNaBongaCalculateRequest,
    LipaNaBongaCalculateResponse,
    LipaNaBongaRedeemRequest,
    LipaNaBongaRedeemResponse,
    MobileCenterFetchOffersRequest,
    MobileCenterFetchOffersResponse,
    MobileCenterPurchaseRequest,
    MobileCenterPurchaseResponse,
    MobileCenterStatusRequest,
    MobileCenterStatusResponse,
    MobileNumberValidationRequest,
    MobileNumberValidationResponse,
    MpesaConfig,
    PullTransactionsQueryRequest,
    PullTransactionsQueryResponse,
    PullTransactionsRegisterRequest,
    PullTransactionsRegisterResponse,
    QueryOrgInfoRequest,
    QueryOrgInfoResponse,
    RatibaRequest,
    RatibaResponse,
    ReversalRequest,
    ReversalResponse,
    STKPushRequest,
    STKPushResponse,
    STKQueryRequest,
    STKQueryResponse,
    SwapRequest,
    SwapResponse,
    TaxRemittanceRequest,
    TaxRemittanceResponse,
    TransactionStatusRequest,
    TransactionStatusResponse,
    _get_logger,
    parse_typed,
    to_wire_dict,
)
from daraja.services import bill_manager_headers, validate_b2c_request
from daraja.utils import (
    calculate_backoff,
    create_tracer,
    generate_security_credential,
    get_cert_path,
    resolve_stk_auth_values,
    scrub_secrets,
    with_span,
)
from daraja.utils.circuit_breaker import (
    CircuitBreaker,
)
from daraja.utils.circuit_breaker import (
    CircuitBreakerConfig as CircuitBreakerConfig,
)
from daraja.utils.circuit_breaker import (
    CircuitBreakerOpenError as CircuitBreakerOpenError,
)
from daraja.utils.idempotency import (
    READ_STYLE_OPERATIONS,
    IdempotencyStore,
    InMemoryIdempotencyStore,
    generate_idempotency_key,
)
from daraja.utils.rate_limiter import (
    EndpointRateLimiterRouter,
    NoopRateLimiter,
    RateLimiter,
    RateLimiterConfig,
    TokenBucketRateLimiter,
)
from daraja.utils.token_cache import (
    InMemorySharedTokenCache as InMemorySharedTokenCache,
)
from daraja.utils.token_cache import (
    RedisTokenCache,
    SharedTokenCache,
    build_token_cache_key,
    purge_shared_entry,
    read_shared_entry,
)
from daraja.utils.tracing import Tracer as Tracer
from daraja.webhooks import WebhookManager

if TYPE_CHECKING:
    from daraja.services import (
        AccountBalanceService,
        AgeOnNetworkService,
        B2BExpressService,
        B2BService,
        B2CHakikishaService,
        B2CService,
        B2PochiService,
        BillManagerService,
        BusinessGoodsService,
        C2BService,
        DynamicQRService,
        IMSIService,
        IMSIV2Service,
        IoTSIMService,
        LipaNaBongaService,
        MobileCenterService,
        MobileNumberValidationService,
        PullTransactionsService,
        QueryOrgInfoService,
        RatibaService,
        ReversalService,
        STKPushService,
        SwapService,
        TaxRemittanceService,
        TransactionStatusService,
    )

RETRYABLE_STATUS_CODES = {408, 429, 500, 502, 503, 504}

_LOGGER = logging.getLogger("mpesa")


def _generate_request_id() -> str:
    return f"mpesa-{uuid.uuid4().hex[:16]}"


class _RetryableResponseError(Exception):
    """Internal signal for a transient HTTP outcome that may be replayed."""

    def __init__(
        self,
        status_code: int,
        response: httpx.Response,
        retry_after: int | None = None,
    ) -> None:
        super().__init__(f"Retryable response status {status_code}")
        self.status_code = status_code
        self.response = response
        self.retry_after = retry_after


_APPROVED_RETRY_OPERATION = "B2C"
_RETRY_ORIGINATOR_FIELD = "OriginatorConversationID"
_B2C_PATH = ENDPOINTS["B2C"]
_DEFAULT_RETRY_AFTER_SECONDS = 60


def _is_b2c_url(url: str, config: MpesaConfig) -> bool:
    """Match the approved B2C endpoint by parsed origin + path, never a suffix."""
    parsed = urlsplit(url)
    if parsed.path != _B2C_PATH:
        return False
    if not parsed.netloc:
        return True
    expected = urlsplit(get_base_url(config.environment))
    return parsed.scheme == expected.scheme and parsed.netloc == expected.netloc


def _parse_retry_after_seconds(value: str | None) -> int | None:
    """Parse a valid Retry-After value; None means absent/malformed."""
    raw = (value or "").strip()
    if not raw:
        return None
    try:
        seconds = int(raw)
    except ValueError:
        try:
            when = parsedate_to_datetime(raw)
            if when.tzinfo is None:
                when = when.replace(tzinfo=UTC)
            seconds = int((when - datetime.now(UTC)).total_seconds())
        except (TypeError, ValueError, OverflowError):
            return None
    return max(0, seconds)


def _effective_max_retries(
    config: MpesaConfig,
    method: str,
    url: str,
    operation_name: str | None,
    json_data: dict[str, Any] | list[Any] | None,
) -> int:
    """Resolve the attempt budget for one logical call.

    Only POST needs a safety gate. Read methods keep their configured retries;
    a money-moving POST has one attempt unless B2C is explicitly opted in and
    the caller-supplied merchant originator is present.
    """
    configured = max(0, config.retry_config.max_retries)
    if method.upper() != "POST":
        return configured
    if not config.retry_money_moving_posts:
        return 0
    # The operation label is supplied by the typed service layer; the endpoint
    # is the authority. A mislabeled non-B2C POST stays single-attempt.
    if not _is_b2c_url(url, config):
        return 0
    if operation_name not in config.retry_allowlist.operations:
        return 0
    if operation_name != _APPROVED_RETRY_OPERATION:
        return 0

    body = json_data if isinstance(json_data, dict) else None
    originator = body.get(_RETRY_ORIGINATOR_FIELD) if body is not None else None
    if not isinstance(originator, str) or not originator.strip():
        raise ValidationError(
            "B2C retry opt-in requires a merchant-generated "
            f"{_RETRY_ORIGINATOR_FIELD}."
        )
    return configured


class _TokenManager:
    def __init__(self, client: httpx.Client, config: MpesaConfig) -> None:
        self._client = client
        self._config = config
        self._token: str | None = None
        self._expires_at: float = 0.0
        # Reentrant: the lock is held across the logger call and the blocking
        # OAuth request, so a same-thread callback (a logging handler or a
        # custom shared cache that calls back into the SDK) would deadlock a
        # plain Lock. Re-entering is still wrong, but it fails soft (an extra
        # fetch) instead of hanging forever.
        self._lock = threading.RLock()
        self._logger = _get_logger(config.logger)
        self._shared_cache: SharedTokenCache | None = None
        if config.shared_token_cache is not None:
            self._shared_cache = config.shared_token_cache
        elif config.redis_url:
            self._shared_cache = RedisTokenCache(config.redis_url)

    def get_token(self) -> str:
        # Lock-free fast path: every write to _token/_expires_at happens under
        # the lock below.
        if self._token and time.time() < self._expires_at:
            return self._token

        # Single-flight: concurrent callers serialize here, the first performs
        # the fetch, and the rest re-check the cache inside the lock and reuse
        # it — N concurrent requests produce exactly one OAuth round trip. The
        # same lock guards all reads/writes of the token state.
        with self._lock:
            if self._token and time.time() < self._expires_at:
                return self._token

            if self._shared_cache is not None:
                cache_key = build_token_cache_key(
                    self._config.consumer_key, self._config.environment
                )
                entry = read_shared_entry(self._shared_cache, cache_key)
                # Only a hit that is still inside its own lifetime counts: the
                # shared entry reports when it expires, so a nearly-spent token
                # is refetched instead of being served for another assumed 5 min.
                if entry is not None and time.time() < entry[1]:
                    self._token, self._expires_at = entry
                    return self._token

            self._logger.debug("Fetching new access token")

            url = get_full_url(self._config.environment, ENDPOINTS["AUTH"])
            response = self._client.get(
                url,
                params={"grant_type": "client_credentials"},
                auth=(self._config.consumer_key, self._config.consumer_secret),
            )
            data = response.raise_for_status().json()
            token_data = AccessTokenResponse(**data)
            self._token = token_data.access_token
            self._expires_at = time.time() + token_data.expires_in - 60

            if self._shared_cache is not None:
                cache_key = build_token_cache_key(
                    self._config.consumer_key, self._config.environment
                )
                self._shared_cache.set(cache_key, self._token, token_data.expires_in - 60)

            self._logger.debug(
                "Access token acquired", extra={"expires_in": token_data.expires_in}
            )
            return self._token

    def invalidate(self) -> None:
        # Blocks until any in-flight fetch releases the lock; the fetch then
        # completes and this clears the result, so the caller's token is never
        # installed after invalidation. The shared copy is dropped under the same
        # lock, so a concurrent get_token() cannot read the discarded token back
        # out of the cache.
        with self._lock:
            self._token = None
            self._expires_at = 0.0
            if self._shared_cache is not None:
                purge_shared_entry(
                    self._shared_cache,
                    build_token_cache_key(
                        self._config.consumer_key, self._config.environment
                    ),
                )
        self._logger.warning("Access token invalidated")


class Mpesa:
    def __init__(self, config: MpesaConfig | dict[str, Any]) -> None:
        if isinstance(config, dict):
            config = MpesaConfig(**config)

        if not config.security_credential and config.initiator_password:
            cert_path = get_cert_path(config.environment)
            config.security_credential = generate_security_credential(
                config.initiator_password, cert_path
            )

        self._config = config
        self._logger = _get_logger(config.logger)
        self._webhooks = WebhookManager(
            secret=config.webhook_secret,
            header=config.webhook_header,
            algorithm=config.webhook_algorithm,
            verify_signature=config.verify_webhook_signature,
        )
        self._tracer = config.tracer if config.tracer is not None else create_tracer(self._logger)
        self._idempotency_store: IdempotencyStore | None = (
            config.idempotency_store
            if hasattr(config, "idempotency_store") and config.idempotency_store is not None
            else InMemoryIdempotencyStore()
            if config.enable_idempotency
            else None
        )
        self._idempotency_locks: WeakValueDictionary[str, threading.Lock] = WeakValueDictionary()
        self._idempotency_locks_guard = threading.Lock()

        cb_cfg = config.circuit_breaker_config or {}
        self._circuit_breaker = CircuitBreaker(
            failure_threshold=cb_cfg.get("failure_threshold", 5),
            success_threshold=cb_cfg.get("success_threshold", 2),
            timeout_ms=cb_cfg.get("timeout_ms", 30000),
        )

        rl_cfg = config.rate_limiter_config
        self._rate_limiter: RateLimiter
        if rl_cfg:
            if rl_cfg.get("endpoint_overrides"):
                rl_config_obj = RateLimiterConfig(
                    tokens_per_second=rl_cfg.get("tokens_per_second", 5),
                    burst_size=rl_cfg.get("burst_size", 10),
                    endpoint_overrides=rl_cfg["endpoint_overrides"],
                )
                self._rate_limiter = EndpointRateLimiterRouter(rl_config_obj)
            else:
                self._rate_limiter = TokenBucketRateLimiter(
                    tokens_per_second=rl_cfg.get("tokens_per_second", 5),
                    burst_size=rl_cfg.get("burst_size", 10),
                )
        else:
            self._rate_limiter = NoopRateLimiter()

        pool = config.connection_pool_config
        limits = httpx.Limits(
            max_connections=pool.max_connections,
            max_keepalive_connections=pool.max_keepalive_connections,
            keepalive_expiry=pool.keepalive_expiry,
        )
        self._client = httpx.Client(
            base_url=get_full_url(config.environment, ""),
            timeout=config.timeout,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Accept-Encoding": "gzip",
            },
            limits=limits,
            event_hooks={
                "request": [self._log_request],
                "response": [self._log_response],
            },
        )
        self._token_manager = _TokenManager(self._client, config)
        self._logger.info(
            "M-Pesa client initialized",
            extra={
                "environment": config.environment,
                "timeout": config.timeout,
                "max_retries": config.retry_config.max_retries,
            },
        )

    def _log_request(self, request: httpx.Request) -> None:
        self._logger.debug(
            "Outgoing request", extra={"method": request.method, "url": str(request.url)}
        )

    def _log_response(self, response: httpx.Response) -> None:
        self._logger.debug(
            "Response received", extra={"status": response.status_code, "url": str(response.url)}
        )

    def _request(
        self,
        method: str,
        url: str,
        json_data: dict[str, Any] | list[Any] | None = None,
        operation_name: str | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        request_id = _generate_request_id()

        idempotency_store = self._idempotency_store
        if (
            idempotency_store is None
            or method.upper() != "POST"
            # Read-style POSTs (queries, balances, status checks) are never
            # cached: the same query must be able to observe new server state
            # on the next call.
            or operation_name in READ_STYLE_OPERATIONS
        ):
            return self._send(
                method, url, json_data, operation_name, request_id, None, extra_headers
            )

        # The key ignores the fields generated for every call (Timestamp,
        # Password) — otherwise no two calls would ever share a key — and is
        # namespaced by credential, so a store shared between accounts cannot hand
        # one account another account's response.
        idempotency_key = generate_idempotency_key(
            method, url, json_data, namespace=self._config.consumer_key
        )
        cached = idempotency_store.get(idempotency_key)
        if cached is not None:
            self._logger.debug(
                "Idempotency cache hit", extra={"key": idempotency_key, "url": url}
            )
            return cached

        # One submission at a time per key: a concurrent identical call waits here
        # and is then served the stored response instead of being sent again.
        with self._idempotency_lock(idempotency_key):
            cached = idempotency_store.get(idempotency_key)
            if cached is not None:
                self._logger.debug(
                    "Idempotency dedup: serving the in-flight result",
                    extra={"key": idempotency_key, "url": url},
                )
                return cached
            return self._send(
                method,
                url,
                json_data,
                operation_name,
                request_id,
                idempotency_key,
                extra_headers,
            )

    def _idempotency_lock(self, key: str) -> threading.Lock:
        """The lock that serialises submissions sharing one idempotency key.

        The registry holds weak references, so it stays bounded: an entry is gone
        once no thread holds or waits on it, and a thread inside the critical
        section keeps its own lock alive for as long as it needs it.
        """
        with self._idempotency_locks_guard:
            lock = self._idempotency_locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._idempotency_locks[key] = lock
            return lock

    def _send(
        self,
        method: str,
        url: str,
        json_data: dict[str, Any] | list[Any] | None,
        operation_name: str | None,
        request_id: str,
        idempotency_key: str | None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        idempotency_store = self._idempotency_store
        max_retries = _effective_max_retries(
            self._config, method, url, operation_name, json_data
        )

        self._rate_limiter.acquire(url)

        attempt_duration_ms = 0.0

        def attempt_once() -> dict[str, Any]:
            nonlocal attempt_duration_ms
            token = self._token_manager.get_token()
            headers = {
                "Authorization": f"Bearer {token}",
                "X-Request-ID": request_id,
            }
            # Per-operation headers (e.g. Bill Manager `appKey`) are merged after
            # the transport headers so they cannot override auth/correlation.
            if extra_headers:
                headers.update(extra_headers)
            # `idempotency_key` is only a local de-duplication key. No header is
            # emitted: the provider contract has no such header.
            request_started = time.perf_counter()
            try:
                response = self._client.request(
                    method=method,
                    url=url,
                    json=json_data,
                    headers=headers,
                )
            finally:
                # Real measured elapsed time for the diagnostic shape
                # (spec 5.6): a failed attempt still reports its true duration.
                attempt_duration_ms = (time.perf_counter() - request_started) * 1000.0

            if response.status_code == 401:
                self._token_manager.invalidate()
                raise AuthenticationError(
                    "Authentication failed.",
                    status_code=401,
                    request_id=request_id,
                    raw_response=response.text,
                    operation=operation_name,
                    environment=self._config.environment,
                    duration_ms=attempt_duration_ms,
                )

            if response.status_code == 429:
                retry_after = _parse_retry_after_seconds(response.headers.get("Retry-After"))
                raise _RetryableResponseError(429, response, retry_after)

            if response.status_code in RETRYABLE_STATUS_CODES:
                raise _RetryableResponseError(response.status_code, response)

            try:
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                self._logger.error(
                    "API error response",
                    extra={
                        "status": exc.response.status_code,
                        "body": exc.response.text,
                        "request_id": request_id,
                    },
                )
                raise MpesaAPIError(
                    str(exc),
                    status_code=exc.response.status_code,
                    request_id=request_id,
                    raw_response=exc.response.text,
                    operation=operation_name,
                    environment=self._config.environment,
                    duration_ms=attempt_duration_ms,
                ) from exc

            try:
                parsed = response.json()
            except ValueError as exc:
                # The response body is intentionally not attached: a parse
                # failure must not echo raw bytes into the error (FR-14,
                # AC-18, AC-19).
                raise MpesaAPIError(
                    "Malformed JSON response from M-Pesa API.",
                    status_code=response.status_code,
                    request_id=request_id,
                    cause=exc,
                    operation=operation_name,
                    environment=self._config.environment,
                    duration_ms=attempt_duration_ms,
                ) from exc
            if not isinstance(parsed, dict):
                raise MpesaAPIError(
                    "Unexpected non-object JSON response from M-Pesa API.",
                    status_code=response.status_code,
                    request_id=request_id,
                    operation=operation_name,
                    environment=self._config.environment,
                    duration_ms=attempt_duration_ms,
                )
            json_result = cast(dict[str, Any], parsed)
            if idempotency_key and idempotency_store is not None:
                idempotency_store.set(idempotency_key, json_result, 86400_000)
            self._logger.debug(
                "Request successful",
                extra={
                    "method": method,
                    "url": url,
                    "status": response.status_code,
                    "request_id": request_id,
                },
            )
            return json_result

        span_name = f"mpesa.http.{method.lower()}"
        with with_span(
            self._tracer,
            span_name,
            {
                "http.method": method.upper(),
                "http.url": url,
                "mpesa.operation": operation_name or "",
                "rpc.system": "mpesa",
            },
        ) as span:
            for attempt in range(max_retries + 1):
                if attempt > 0:
                    self._logger.warning(
                        "Retrying request",
                        extra={
                            "attempt": attempt,
                            "max_retries": max_retries,
                            "url": url,
                            "request_id": request_id,
                        },
                    )
                    span.set_attribute("mpesa.retry_count", attempt)

                try:
                    # One circuit-breaker observation per outbound attempt. A
                    # retry loop must never be hidden inside a single call.
                    result = self._circuit_breaker.call(attempt_once)
                except _RetryableResponseError as exc:
                    if attempt >= max_retries:
                        if exc.status_code == 429:
                            raise RateLimitError(
                                "Rate limit exceeded.",
                                status_code=429,
                                retry_after=(
                                    exc.retry_after
                                    if exc.retry_after is not None
                                    else _DEFAULT_RETRY_AFTER_SECONDS
                                ),
                                request_id=request_id,
                                raw_response=exc.response.text,
                                operation=operation_name,
                                environment=self._config.environment,
                                duration_ms=attempt_duration_ms,
                            ) from exc
                        self._logger.error(
                            "API error response",
                            extra={
                                "status": exc.status_code,
                                "body": exc.response.text,
                                "request_id": request_id,
                            },
                        )
                        raise MpesaAPIError(
                            f"Request failed with status {exc.status_code}.",
                            status_code=exc.status_code,
                            request_id=request_id,
                            raw_response=exc.response.text,
                            operation=operation_name,
                            environment=self._config.environment,
                            duration_ms=attempt_duration_ms,
                        ) from exc

                    if exc.retry_after is None:
                        delay = calculate_backoff(
                            attempt,
                            self._config.retry_config.base_delay_ms,
                            self._config.retry_config.max_delay_ms,
                        )
                    elif exc.retry_after <= self._config.retry_config.max_delay_ms // 1000:
                        # Compare before float() so an oversized header cannot
                        # overflow before the configured cap is applied.
                        delay = float(exc.retry_after)
                    else:
                        delay = self._config.retry_config.max_delay_ms / 1000
                    self._logger.warning(
                        "Retryable status code, backing off",
                        extra={
                            "status": exc.status_code,
                            "delay": delay,
                            "attempt": attempt,
                            "request_id": request_id,
                        },
                    )
                    time.sleep(delay)
                    continue
                except httpx.TimeoutException as exc:
                    typed_error: Exception = TimeoutError(
                        "Request timed out.",
                        cause=exc,
                        request_id=request_id,
                        operation=operation_name,
                        environment=self._config.environment,
                        duration_ms=attempt_duration_ms,
                    )
                except httpx.ConnectError as exc:
                    typed_error = APIConnectionError(
                        "Connection failed.",
                        cause=exc,
                        request_id=request_id,
                        operation=operation_name,
                        environment=self._config.environment,
                        duration_ms=attempt_duration_ms,
                    )
                else:
                    if isinstance(result, dict):
                        rc = result.get("ResponseCode", "")
                        if rc:
                            span.set_attribute("mpesa.response_code", rc)
                    return result

                if attempt >= max_retries:
                    raise typed_error
                delay = calculate_backoff(
                    attempt,
                    self._config.retry_config.base_delay_ms,
                    self._config.retry_config.max_delay_ms,
                )
                self._logger.warning(
                    "Transport failure, backing off",
                    extra={
                        "delay": delay,
                        "attempt": attempt,
                        "request_id": request_id,
                    },
                )
                time.sleep(delay)

            raise MpesaAPIError(
                "Request failed after retries.",
                request_id=request_id,
                operation=operation_name,
                environment=self._config.environment,
                duration_ms=attempt_duration_ms,
            )

    def _post(
        self,
        endpoint_key: str,
        data: dict[str, Any] | list[Any],
        headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        url = get_full_url(self._config.environment, ENDPOINTS[endpoint_key])
        return self._request("POST", url, data, endpoint_key, headers)

    def _get(self, endpoint_key: str, params: dict[str, Any]) -> dict[str, Any]:
        url = get_full_url(self._config.environment, ENDPOINTS[endpoint_key])
        if params:
            url = f"{url}?{urlencode(params)}"
        return self._request("GET", url)

    def stk_push(self, request: STKPushRequest | dict[str, Any]) -> STKPushResponse:
        if isinstance(request, dict):
            request = STKPushRequest(**request)
        password, timestamp = resolve_stk_auth_values(
            request.BusinessShortCode,
            request.Password,
            request.Timestamp,
            self._config.passkey,
        )
        request.Password = password
        request.Timestamp = timestamp
        result = self._post("STK_PUSH", to_wire_dict(request))
        return parse_typed(STKPushResponse, result)

    def stk_query(self, request: STKQueryRequest | dict[str, Any]) -> STKQueryResponse:
        if isinstance(request, dict):
            request = STKQueryRequest(**request)
        password, timestamp = resolve_stk_auth_values(
            request.BusinessShortCode,
            request.Password,
            request.Timestamp,
            self._config.passkey,
        )
        request.Password = password
        request.Timestamp = timestamp
        result = self._post("STK_QUERY", to_wire_dict(request))
        return parse_typed(STKQueryResponse, result)

    def c2b_register_url(self, request: C2BRegisterURLRequest | dict[str, Any]) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BRegisterURLRequest(**request)
        result = self._post("C2B_REGISTER_URL", to_wire_dict(request))
        return parse_typed(C2BResponse, result)

    def c2b_simulate(self, request: C2BSimulateRequest | dict[str, Any]) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BSimulateRequest(**request)
        result = self._post("C2B_SIMULATE", to_wire_dict(request))
        return parse_typed(C2BResponse, result)

    def b2c(self, request: B2CRequest | dict[str, Any]) -> B2CResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("InitiatorName", self._config.initiator_name)
            request = B2CRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.InitiatorName and self._config.initiator_name:
                request.InitiatorName = self._config.initiator_name
        validate_b2c_request(request)
        result = self._post("B2C", to_wire_dict(request))
        return parse_typed(B2CResponse, result)

    def reversal(self, request: ReversalRequest | dict[str, Any]) -> ReversalResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = ReversalRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("REVERSAL", to_wire_dict(request))
        return parse_typed(ReversalResponse, result)

    def transaction_status(
        self, request: TransactionStatusRequest | dict[str, Any]
    ) -> TransactionStatusResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            data = request
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
            data = to_wire_dict(request)
        # A caller-held model can be mutated after construction, and
        # model_copy/model_construct bypass validators. Rebuild from the
        # serialized data so exactly-one is enforced at the call boundary.
        request = TransactionStatusRequest(**data)
        result = self._post("TRANSACTION_STATUS", to_wire_dict(request))
        return parse_typed(TransactionStatusResponse, result)

    def account_balance(
        self, request: AccountBalanceRequest | dict[str, Any]
    ) -> AccountBalanceResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = AccountBalanceRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("ACCOUNT_BALANCE", to_wire_dict(request))
        return parse_typed(AccountBalanceResponse, result)

    def dynamic_qr(self, request: DynamicQRRequest | dict[str, Any]) -> DynamicQRResponse:
        if isinstance(request, dict):
            request = DynamicQRRequest(**request)
        result = self._post("DYNAMIC_QR", to_wire_dict(request))
        return parse_typed(DynamicQRResponse, result)

    @property
    def webhooks(self) -> WebhookManager:
        """Shared callback manager configured from ``MpesaConfig``."""
        return self._webhooks

    @property
    def stk_push_service(self) -> STKPushService:

        from daraja.services import STKPushService

        return STKPushService(self._post, self._config)

    @property
    def c2b_service(self) -> C2BService:

        from daraja.services import C2BService

        return C2BService(self._post)

    @property
    def b2c_service(self) -> B2CService:

        from daraja.services import B2CService

        return B2CService(self._post, self._config)

    @property
    def b2b_service(self) -> B2BService:

        from daraja.services import B2BService

        return B2BService(self._post, self._config)

    @property
    def reversal_service(self) -> ReversalService:

        from daraja.services import ReversalService

        return ReversalService(self._post, self._config)

    @property
    def transaction_status_service(self) -> TransactionStatusService:

        from daraja.services import TransactionStatusService

        return TransactionStatusService(self._post, self._config)

    @property
    def account_balance_service(self) -> AccountBalanceService:

        from daraja.services import AccountBalanceService

        return AccountBalanceService(self._post, self._config)

    @property
    def dynamic_qr_service(self) -> DynamicQRService:

        from daraja.services import DynamicQRService

        return DynamicQRService(self._post)

    def business_buy_goods(
        self, request: BusinessBuyGoodsRequest | dict[str, Any]
    ) -> BusinessGoodsResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = BusinessBuyGoodsRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)

    def business_pay_bill(
        self, request: BusinessPayBillRequest | dict[str, Any]
    ) -> BusinessGoodsResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = BusinessPayBillRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)

    def query_org_info(
        self, request: QueryOrgInfoRequest | dict[str, Any]
    ) -> QueryOrgInfoResponse:
        if isinstance(request, dict):
            request = QueryOrgInfoRequest(**request)
        result = self._post("QUERY_ORG_INFO", to_wire_dict(request))
        return parse_typed(QueryOrgInfoResponse, result)

    def imsi_query(
        self, request: IMSIRequest | dict[str, Any]
    ) -> IMSIResponse:
        if isinstance(request, dict):
            request = IMSIRequest(**request)
        result = self._post("IMSI", to_wire_dict(request))
        return parse_typed(IMSIResponse, result)

    def imsi_v2_query(
        self, request: IMSIV2Request | dict[str, Any]
    ) -> IMSIV2Response:
        if isinstance(request, dict):
            request = IMSIV2Request(**request)
        result = self._post("IMSI_V2", to_wire_dict(request))
        return parse_typed(IMSIV2Response, result)

    def iot_manage(
        self, request: IoTSIMRequest | dict[str, Any]
    ) -> IoTSIMResponse:
        if isinstance(request, dict):
            request = IoTSIMRequest(**request)
        result = self._post("IOT_MANAGE", to_wire_dict(request))
        return parse_typed(IoTSIMResponse, result)

    @property
    def business_goods_service(self) -> BusinessGoodsService:

        from daraja.services import BusinessGoodsService

        return BusinessGoodsService(self._post, self._config)

    @property
    def query_org_info_service(self) -> QueryOrgInfoService:

        from daraja.services import QueryOrgInfoService

        return QueryOrgInfoService(self._post)

    @property
    def imsi_service(self) -> IMSIService:

        from daraja.services import IMSIService

        return IMSIService(self._post)

    @property
    def imsi_v2_service(self) -> IMSIV2Service:

        from daraja.services import IMSIV2Service

        return IMSIV2Service(self._post)

    @property
    def iot_service(self) -> IoTSIMService:

        from daraja.services import IoTSIMService

        return IoTSIMService(self._post)

    def b2pochi(self, request: B2PochiRequest | dict[str, Any]) -> B2PochiResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("InitiatorName", self._config.initiator_name)
            request = B2PochiRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.InitiatorName and self._config.initiator_name:
                request.InitiatorName = self._config.initiator_name
        result = self._post("B2POCHI", to_wire_dict(request))
        return parse_typed(B2PochiResponse, result)

    def lipa_na_bonga_calculate(
        self, request: LipaNaBongaCalculateRequest | dict[str, Any]
    ) -> LipaNaBongaCalculateResponse:
        if isinstance(request, dict):
            request = LipaNaBongaCalculateRequest(**request)
        result = self._post("LIPA_NA_BONGA_CALCULATE", to_wire_dict(request))
        return parse_typed(LipaNaBongaCalculateResponse, result)

    def lipa_na_bonga_redeem(
        self, request: LipaNaBongaRedeemRequest | dict[str, Any]
    ) -> LipaNaBongaRedeemResponse:
        if isinstance(request, dict):
            request = LipaNaBongaRedeemRequest(**request)
        result = self._post("LIPA_NA_BONGA_REDEEM", to_wire_dict(request))
        return parse_typed(LipaNaBongaRedeemResponse, result)

    def pull_transactions_register(
        self, request: PullTransactionsRegisterRequest | dict[str, Any]
    ) -> PullTransactionsRegisterResponse:
        if isinstance(request, dict):
            request = PullTransactionsRegisterRequest(**request)
        result = self._post("PULL_TRANSACTIONS_REGISTER", to_wire_dict(request))
        return parse_typed(PullTransactionsRegisterResponse, result)

    def pull_transactions_query(
        self, request: PullTransactionsQueryRequest | dict[str, Any]
    ) -> PullTransactionsQueryResponse:
        if isinstance(request, dict):
            request = PullTransactionsQueryRequest(**request)
        result = self._post("PULL_TRANSACTIONS_QUERY", to_wire_dict(request))
        return parse_typed(PullTransactionsQueryResponse, result)

    def swap(self, request: SwapRequest | dict[str, Any]) -> SwapResponse:
        if isinstance(request, dict):
            request = SwapRequest(**request)
        result = self._post("SWAP", to_wire_dict(request))
        return parse_typed(SwapResponse, result)

    def bill_manager(self, request: dict[str, Any]) -> BillManagerResponse:
        headers = bill_manager_headers(self._config.bill_manager_app_key)
        result = self._post("BILL_MANAGER", request, headers=headers)
        return parse_typed(BillManagerResponse, result)

    def b2b_express(self, request: B2BExpressRequest | dict[str, Any]) -> B2BExpressResponse:
        if isinstance(request, dict):
            request = B2BExpressRequest(**request)
        result = self._post("B2B_EXPRESS", to_wire_dict(request))
        return parse_typed(B2BExpressResponse, result)

    def b2c_account_top_up(
        self, request: B2CAccountTopUpRequest | dict[str, Any]
    ) -> B2CAccountTopUpResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = B2CAccountTopUpRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("B2C_ACCOUNT_TOP_UP", to_wire_dict(request))
        return parse_typed(B2CAccountTopUpResponse, result)

    def ratiba(self, request: RatibaRequest | dict[str, Any]) -> RatibaResponse:
        if isinstance(request, dict):
            request = RatibaRequest(**request)
        result = self._post("RATIBA", to_wire_dict(request))
        return parse_typed(RatibaResponse, result)

    def tax_remittance(
        self, request: TaxRemittanceRequest | dict[str, Any]
    ) -> TaxRemittanceResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = TaxRemittanceRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = self._post("TAX_REMITTANCE", to_wire_dict(request))
        return parse_typed(TaxRemittanceResponse, result)

    def mobile_center_fetch_offers(
        self, request: MobileCenterFetchOffersRequest | dict[str, Any]
    ) -> MobileCenterFetchOffersResponse:
        if isinstance(request, dict):
            request = MobileCenterFetchOffersRequest(**request)
        result = self._get("MOBILE_CENTER_FETCH_OFFERS", {"msisdn": request.msisdn})
        return parse_typed(MobileCenterFetchOffersResponse, result)

    def mobile_center_purchase(
        self, request: MobileCenterPurchaseRequest | dict[str, Any]
    ) -> MobileCenterPurchaseResponse:
        if isinstance(request, dict):
            request = MobileCenterPurchaseRequest(**request)
        result = self._post("MOBILE_CENTER_PURCHASE", to_wire_dict(request))
        return parse_typed(MobileCenterPurchaseResponse, result)

    def mobile_center_status(
        self, request: MobileCenterStatusRequest | dict[str, Any]
    ) -> MobileCenterStatusResponse:
        if isinstance(request, dict):
            request = MobileCenterStatusRequest(**request)
        result = self._get(
            "MOBILE_CENTER_STATUS",
            {"id": request.id, "serviceAccountId": request.serviceAccountId},
        )
        return parse_typed(MobileCenterStatusResponse, result)

    def age_on_network(self, request: AgeOnNetworkRequest | dict[str, Any]) -> AgeOnNetworkResponse:
        if isinstance(request, dict):
            request = AgeOnNetworkRequest(**request)
        result = self._post("AGE_ON_NETWORK", to_wire_dict(request))
        return parse_typed(AgeOnNetworkResponse, result)

    def mobile_number_validation(
        self, request: MobileNumberValidationRequest | dict[str, Any]
    ) -> MobileNumberValidationResponse:
        if isinstance(request, dict):
            request = MobileNumberValidationRequest(**request)
        result = self._post("MOBILE_NUMBER_VALIDATION", to_wire_dict(request))
        return parse_typed(MobileNumberValidationResponse, result)

    def b2c_hakikisha(
        self, request: B2CHakikishaRequest | dict[str, Any]
    ) -> B2CHakikishaResponse:
        return self.b2c_hakikisha_service.validate(request)

    @property
    def b2pochi_service(self) -> B2PochiService:

        from daraja.services import B2PochiService

        return B2PochiService(self._post, self._config)

    @property
    def lipa_na_bonga_service(self) -> LipaNaBongaService:
        from daraja.services import LipaNaBongaService

        return LipaNaBongaService(self._post)

    @property
    def pull_transactions_service(self) -> PullTransactionsService:
        from daraja.services import PullTransactionsService

        return PullTransactionsService(self._post)

    @property
    def swap_service(self) -> SwapService:
        from daraja.services import SwapService

        return SwapService(self._post)

    @property
    def bill_manager_service(self) -> BillManagerService:
        from daraja.services import BillManagerService

        return BillManagerService(self._post, self._config.bill_manager_app_key)

    @property
    def b2b_express_service(self) -> B2BExpressService:
        from daraja.services import B2BExpressService

        return B2BExpressService(self._post)

    @property
    def ratiba_service(self) -> RatibaService:
        from daraja.services import RatibaService

        return RatibaService(self._post)

    @property
    def tax_remittance_service(self) -> TaxRemittanceService:
        from daraja.services import TaxRemittanceService

        return TaxRemittanceService(self._post, self._config)

    @property
    def mobile_center_service(self) -> MobileCenterService:
        from daraja.services import MobileCenterService

        return MobileCenterService(self._post, self._get)

    @property
    def age_on_network_service(self) -> AgeOnNetworkService:
        from daraja.services import AgeOnNetworkService

        return AgeOnNetworkService(self._post)

    @property
    def mobile_number_validation_service(self) -> MobileNumberValidationService:
        from daraja.services import MobileNumberValidationService

        return MobileNumberValidationService(self._post)

    @property
    def b2c_hakikisha_service(self) -> B2CHakikishaService:
        from daraja.services import B2CHakikishaService

        return B2CHakikishaService(self._post)

    @property
    def b2c_account_top_up_service(self) -> B2BService:
        from daraja.services import B2BService

        return B2BService(self._post, self._config)

    def rotate_credentials(self, consumer_key: str, consumer_secret: str) -> None:
        self._config.consumer_key = consumer_key
        self._config.consumer_secret = consumer_secret
        self._token_manager.invalidate()
        self._logger.info("Credentials rotated")

    @property
    def environment(self) -> str:
        """Configured M-Pesa environment (``sandbox`` or ``production``)."""
        return self._config.environment

    def get_access_token(self) -> str:
        """Fetch (and cache) an OAuth access token from the API."""
        return self._token_manager.get_token()

    def check_token(self) -> bool:
        """Health probe: True if an access token can be obtained, else False.

        Never raises — used by health endpoints to report status.
        """
        try:
            self._token_manager.get_token()
            return True
        except Exception as exc:  # noqa: BLE001 - health probes must not raise
            # Log the exception type and a scrubbed message: the raw
            # message can embed credentials or request details.
            self._logger.warning(
                "Token check failed",
                extra={"error_type": type(exc).__name__, "error": scrub_secrets(str(exc))},
            )
            return False

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> Mpesa:
        return self

    def __exit__(self, *args: Any) -> None:
        self.close()
