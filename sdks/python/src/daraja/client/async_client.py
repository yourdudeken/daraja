import asyncio
import time
import uuid
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any, cast
from urllib.parse import urlencode, urlsplit
from weakref import WeakValueDictionary

import httpx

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
from daraja.services import (
    _validate_phone,
    _validate_shortcode,
    bill_manager_headers,
    validate_b2c_request,
)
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
    RedisTokenCache,
    SharedTokenCache,
    build_token_cache_key,
    purge_shared_entry,
    read_shared_entry,
)
from daraja.webhooks import WebhookManager

RETRYABLE_STATUS_CODES = {408, 429, 500, 502, 503, 504}

#: Upper bound (seconds) for one offloaded shared-cache operation. A blocking
#: cache must never hold the event loop past this; on timeout the manager
#: degrades to a normal OAuth fetch (FR-24, AC-29).
_ASYNC_CACHE_TIMEOUT_SEC = 2.0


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
    """Resolve the attempt budget for one logical async call."""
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


class _AsyncTokenManager:
    def __init__(self, client: httpx.AsyncClient, config: MpesaConfig) -> None:
        self._client = client
        self._config = config
        self._token: str | None = None
        self._expires_at: float = 0.0
        self._lock = asyncio.Lock()
        # Bumped by invalidate(); a fetch started under an older generation has
        # been superseded and must not install its token.
        self._generation = 0
        self._logger = _get_logger(config.logger)
        self._shared_cache: SharedTokenCache | None = None
        if config.shared_token_cache is not None:
            self._shared_cache = config.shared_token_cache
        elif config.redis_url:
            self._shared_cache = RedisTokenCache(config.redis_url)

    async def get_token(self) -> str:
        if self._token and time.time() < self._expires_at:
            return self._token

        async with self._lock:
            if self._token and time.time() < self._expires_at:
                return self._token

            generation = self._generation

            if self._shared_cache is not None:
                cache_key = build_token_cache_key(
                    self._config.consumer_key, self._config.environment
                )
                entry = await self._read_shared(cache_key)
                # A shared entry reports when it expires, so a nearly-spent token
                # is refetched instead of being served for another assumed 5 min.
                if entry is not None and time.time() < entry[1]:
                    cached, expires_at = entry
                    if generation != self._generation:
                        # invalidate() ran while the cache was being read.
                        return cached
                    self._token = cached
                    self._expires_at = expires_at
                    return cached

            self._logger.debug("Fetching new access token")

            url = get_full_url(self._config.environment, ENDPOINTS["AUTH"])
            response = await self._client.get(
                url,
                params={"grant_type": "client_credentials"},
                auth=(self._config.consumer_key, self._config.consumer_secret),
            )
            data = response.raise_for_status().json()
            token_data = AccessTokenResponse(**data)
            if generation != self._generation:
                # invalidate() ran while this fetch was in flight (e.g.
                # credential rotation): hand the caller what it fetched but do
                # not install it, so a token minted from the superseded
                # credentials is never cached.
                return token_data.access_token
            self._token = token_data.access_token
            self._expires_at = time.time() + token_data.expires_in - 60

            if self._shared_cache is not None:
                cache_key = build_token_cache_key(
                    self._config.consumer_key, self._config.environment
                )
                await self._write_shared(
                    cache_key, self._token, token_data.expires_in - 60
                )

            self._logger.debug("Access token acquired", extra={"expires_in": token_data.expires_in})
            return self._token

    async def _read_shared(self, cache_key: str) -> tuple[str, float] | None:
        """Read a shared entry off the event loop with a bounded timeout.

        Failure policy (FR-24, AC-29): any cache error or timeout is treated as a
        miss and degrades to a normal OAuth fetch with a warning. The warning
        carries only the exception type — never the token, credentials, or URL.
        """
        cache = self._shared_cache
        if cache is None:
            return None
        try:
            return await asyncio.wait_for(
                asyncio.to_thread(read_shared_entry, cache, cache_key),
                timeout=_ASYNC_CACHE_TIMEOUT_SEC,
            )
        except Exception as exc:  # noqa: BLE001 - cache failures must degrade
            self._logger.warning(
                "Shared token cache read failed; falling back to OAuth fetch",
                extra={"error_type": type(exc).__name__},
            )
            return None

    async def _write_shared(self, cache_key: str, token: str, ttl_sec: int) -> None:
        """Write a shared entry off the event loop with a bounded timeout."""
        cache = self._shared_cache
        if cache is None:
            return
        try:
            await asyncio.wait_for(
                asyncio.to_thread(cache.set, cache_key, token, ttl_sec),
                timeout=_ASYNC_CACHE_TIMEOUT_SEC,
            )
        except Exception as exc:  # noqa: BLE001 - cache failures must not fail a call
            self._logger.warning(
                "Shared token cache write failed; continuing without cache",
                extra={"error_type": type(exc).__name__},
            )

    async def invalidate(self) -> None:
        # The generation bump is what stops an in-flight fetch from installing a
        # superseded token; clearing the local copy is immediate.
        self._generation += 1
        self._token = None
        self._expires_at = 0.0
        # Drop the shared copy too: otherwise the next get_token() would read the
        # token this call just discarded straight back out of the cache. The
        # purge is offloaded and bounded so a slow cache cannot block the loop.
        if self._shared_cache is not None:
            cache_key = build_token_cache_key(
                self._config.consumer_key, self._config.environment
            )
            try:
                await asyncio.wait_for(
                    asyncio.to_thread(
                        purge_shared_entry, self._shared_cache, cache_key
                    ),
                    timeout=_ASYNC_CACHE_TIMEOUT_SEC,
                )
            except Exception:  # noqa: BLE001 - purge is best effort
                pass
        self._logger.warning("Access token invalidated")


class AsyncMpesa:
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
        self._idempotency_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()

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
        self._client = httpx.AsyncClient(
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
        self._token_manager = _AsyncTokenManager(self._client, config)
        self._logger.info(
            "Async M-Pesa client initialized",
            extra={
                "environment": config.environment,
                "timeout": config.timeout,
                "max_retries": config.retry_config.max_retries,
            },
        )

    async def _log_request(self, request: httpx.Request) -> None:
        self._logger.debug(
            "Outgoing request", extra={"method": request.method, "url": str(request.url)}
        )

    async def _log_response(self, response: httpx.Response) -> None:
        self._logger.debug(
            "Response received", extra={"status": response.status_code, "url": str(response.url)}
        )

    async def _request(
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
            return await self._send(
                method, url, json_data, operation_name, request_id, None, extra_headers
            )

        # The key ignores the fields generated for every call (Timestamp,
        # Password) — otherwise no two calls would ever share a key — and is
        # namespaced by credential so a store shared between accounts cannot hand
        # one account another's response.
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
        # The registry needs no lock of its own — it is only touched from the
        # event loop, between awaits.
        async with self._idempotency_lock(idempotency_key):
            cached = idempotency_store.get(idempotency_key)
            if cached is not None:
                self._logger.debug(
                    "Idempotency dedup: serving the in-flight result",
                    extra={"key": idempotency_key, "url": url},
                )
                return cached
            return await self._send(
                method,
                url,
                json_data,
                operation_name,
                request_id,
                idempotency_key,
                extra_headers,
            )

    def _idempotency_lock(self, key: str) -> asyncio.Lock:
        """The lock that serialises submissions sharing one idempotency key.

        The registry holds weak references, so it stays bounded: an entry is gone
        once no task holds or waits on it, and a task inside the critical section
        keeps its own lock alive for as long as it needs it.
        """
        lock = self._idempotency_locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._idempotency_locks[key] = lock
        return lock

    async def _send(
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

        while not self._rate_limiter.try_acquire(url):
            await asyncio.sleep(0.01)

        attempt_duration_ms = 0.0

        async def attempt_once() -> dict[str, Any]:
            nonlocal attempt_duration_ms
            token = await self._token_manager.get_token()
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
                response = await self._client.request(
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
                await self._token_manager.invalidate()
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
                    # One circuit-breaker observation per outbound attempt.
                    result = await self._circuit_breaker.acall(attempt_once)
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
                    await asyncio.sleep(delay)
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
                await asyncio.sleep(delay)

            raise MpesaAPIError(
                "Request failed after retries.",
                request_id=request_id,
                operation=operation_name,
                environment=self._config.environment,
                duration_ms=attempt_duration_ms,
            )

    async def _post(
        self,
        endpoint_key: str,
        data: dict[str, Any] | list[Any],
        headers: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        url = get_full_url(self._config.environment, ENDPOINTS[endpoint_key])
        return await self._request("POST", url, data, endpoint_key, headers)

    async def _get(self, endpoint_key: str, params: dict[str, Any]) -> dict[str, Any]:
        url = get_full_url(self._config.environment, ENDPOINTS[endpoint_key])
        if params:
            url = f"{url}?{urlencode(params)}"
        return await self._request("GET", url)

    @property
    def webhooks(self) -> WebhookManager:
        """Shared callback manager configured from ``MpesaConfig``."""
        return self._webhooks

    @property
    def stk_push_service(self) -> Any:
        from daraja.services.async_services import AsyncSTKPushService

        return AsyncSTKPushService(self)

    @property
    def c2b_service(self) -> Any:
        from daraja.services.async_services import AsyncC2BService

        return AsyncC2BService(self)

    @property
    def b2c_service(self) -> Any:
        from daraja.services.async_services import AsyncB2CService

        return AsyncB2CService(self)

    @property
    def b2b_service(self) -> Any:
        from daraja.services.async_services import AsyncB2BService

        return AsyncB2BService(self)

    @property
    def reversal_service(self) -> Any:
        from daraja.services.async_services import AsyncReversalService

        return AsyncReversalService(self)

    @property
    def transaction_status_service(self) -> Any:
        from daraja.services.async_services import AsyncTransactionStatusService

        return AsyncTransactionStatusService(self)

    @property
    def account_balance_service(self) -> Any:
        from daraja.services.async_services import AsyncAccountBalanceService

        return AsyncAccountBalanceService(self)

    @property
    def dynamic_qr_service(self) -> Any:
        from daraja.services.async_services import AsyncDynamicQRService

        return AsyncDynamicQRService(self)

    @property
    def business_goods_service(self) -> Any:
        from daraja.services.async_services import AsyncBusinessGoodsService

        return AsyncBusinessGoodsService(self)

    @property
    def query_org_info_service(self) -> Any:
        from daraja.services.async_services import AsyncQueryOrgInfoService

        return AsyncQueryOrgInfoService(self)

    @property
    def imsi_service(self) -> Any:
        from daraja.services.async_services import AsyncIMSIService

        return AsyncIMSIService(self)

    @property
    def imsi_v2_service(self) -> Any:
        from daraja.services.async_services import AsyncIMSIV2Service

        return AsyncIMSIV2Service(self)

    @property
    def iot_service(self) -> Any:
        from daraja.services.async_services import AsyncIoTSIMService

        return AsyncIoTSIMService(self)

    @property
    def b2pochi_service(self) -> Any:
        from daraja.services.async_services import AsyncB2PochiService

        return AsyncB2PochiService(self)

    @property
    def lipa_na_bonga_service(self) -> Any:
        from daraja.services.async_services import AsyncLipaNaBongaService

        return AsyncLipaNaBongaService(self)

    @property
    def pull_transactions_service(self) -> Any:
        from daraja.services.async_services import AsyncPullTransactionsService

        return AsyncPullTransactionsService(self)

    @property
    def swap_service(self) -> Any:
        from daraja.services.async_services import AsyncSwapService

        return AsyncSwapService(self)

    @property
    def bill_manager_service(self) -> Any:
        from daraja.services.async_services import AsyncBillManagerService

        return AsyncBillManagerService(self)

    @property
    def b2b_express_service(self) -> Any:
        from daraja.services.async_services import AsyncB2BExpressService

        return AsyncB2BExpressService(self)

    @property
    def ratiba_service(self) -> Any:
        from daraja.services.async_services import AsyncRatibaService

        return AsyncRatibaService(self)

    @property
    def tax_remittance_service(self) -> Any:
        from daraja.services.async_services import AsyncTaxRemittanceService

        return AsyncTaxRemittanceService(self)

    @property
    def mobile_center_service(self) -> Any:
        from daraja.services.async_services import AsyncMobileCenterService

        return AsyncMobileCenterService(self)

    @property
    def age_on_network_service(self) -> Any:
        from daraja.services.async_services import AsyncAgeOnNetworkService

        return AsyncAgeOnNetworkService(self)

    @property
    def mobile_number_validation_service(self) -> Any:
        from daraja.services.async_services import AsyncMobileNumberValidationService

        return AsyncMobileNumberValidationService(self)

    @property
    def b2c_hakikisha_service(self) -> Any:
        from daraja.services.async_services import AsyncB2CHakikishaService

        return AsyncB2CHakikishaService(self)

    @property
    def b2c_account_top_up_service(self) -> Any:
        from daraja.services.async_services import AsyncB2BService

        return AsyncB2BService(self)

    async def stk_push(self, request: STKPushRequest | dict[str, Any]) -> STKPushResponse:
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
        result = await self._post("STK_PUSH", to_wire_dict(request))
        return parse_typed(STKPushResponse, result)

    async def stk_query(self, request: STKQueryRequest | dict[str, Any]) -> STKQueryResponse:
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
        result = await self._post("STK_QUERY", to_wire_dict(request))
        return parse_typed(STKQueryResponse, result)

    async def c2b_register_url(
        self, request: C2BRegisterURLRequest | dict[str, Any]
    ) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BRegisterURLRequest(**request)
        result = await self._post("C2B_REGISTER_URL", to_wire_dict(request))
        return parse_typed(C2BResponse, result)

    async def c2b_simulate(self, request: C2BSimulateRequest | dict[str, Any]) -> C2BResponse:
        if isinstance(request, dict):
            request = C2BSimulateRequest(**request)
        result = await self._post("C2B_SIMULATE", to_wire_dict(request))
        return parse_typed(C2BResponse, result)

    async def b2c(self, request: B2CRequest | dict[str, Any]) -> B2CResponse:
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
        result = await self._post("B2C", to_wire_dict(request))
        return parse_typed(B2CResponse, result)

    async def reversal(self, request: ReversalRequest | dict[str, Any]) -> ReversalResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("Initiator", self._config.initiator_name)
            request = ReversalRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.Initiator and self._config.initiator_name:
                request.Initiator = self._config.initiator_name
        result = await self._post("REVERSAL", to_wire_dict(request))
        return parse_typed(ReversalResponse, result)

    async def transaction_status(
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
        # Rebuild from serialized data: mutated models, model_copy and
        # model_construct can bypass construction-time validation.
        request = TransactionStatusRequest(**data)
        result = await self._post(
            "TRANSACTION_STATUS", to_wire_dict(request)
        )
        return parse_typed(TransactionStatusResponse, result)

    async def account_balance(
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
        result = await self._post("ACCOUNT_BALANCE", to_wire_dict(request))
        return parse_typed(AccountBalanceResponse, result)

    async def dynamic_qr(self, request: DynamicQRRequest | dict[str, Any]) -> DynamicQRResponse:
        if isinstance(request, dict):
            request = DynamicQRRequest(**request)
        result = await self._post("DYNAMIC_QR", to_wire_dict(request))
        return parse_typed(DynamicQRResponse, result)

    async def business_buy_goods(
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
        result = await self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)

    async def business_pay_bill(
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
        result = await self._post("B2B", to_wire_dict(request))
        return parse_typed(BusinessGoodsResponse, result)

    async def query_org_info(
        self, request: QueryOrgInfoRequest | dict[str, Any]
    ) -> QueryOrgInfoResponse:
        if isinstance(request, dict):
            request = QueryOrgInfoRequest(**request)
        result = await self._post("QUERY_ORG_INFO", to_wire_dict(request))
        return parse_typed(QueryOrgInfoResponse, result)

    async def imsi_query(self, request: IMSIRequest | dict[str, Any]) -> IMSIResponse:
        if isinstance(request, dict):
            request = IMSIRequest(**request)
        result = await self._post("IMSI", to_wire_dict(request))
        return parse_typed(IMSIResponse, result)

    async def imsi_v2_query(
        self, request: IMSIV2Request | dict[str, Any]
    ) -> IMSIV2Response:
        if isinstance(request, dict):
            request = IMSIV2Request(**request)
        result = await self._post("IMSI_V2", to_wire_dict(request))
        return parse_typed(IMSIV2Response, result)

    async def iot_manage(self, request: IoTSIMRequest | dict[str, Any]) -> IoTSIMResponse:
        if isinstance(request, dict):
            request = IoTSIMRequest(**request)
        result = await self._post("IOT_MANAGE", to_wire_dict(request))
        return parse_typed(IoTSIMResponse, result)

    async def b2pochi(self, request: B2PochiRequest | dict[str, Any]) -> B2PochiResponse:
        if isinstance(request, dict):
            request.setdefault("SecurityCredential", self._config.security_credential)
            request.setdefault("InitiatorName", self._config.initiator_name)
            request = B2PochiRequest(**request)
        else:
            if not request.SecurityCredential and self._config.security_credential:
                request.SecurityCredential = self._config.security_credential
            if not request.InitiatorName and self._config.initiator_name:
                request.InitiatorName = self._config.initiator_name
        result = await self._post("B2POCHI", to_wire_dict(request))
        return parse_typed(B2PochiResponse, result)

    async def lipa_na_bonga_calculate(
        self, request: LipaNaBongaCalculateRequest | dict[str, Any]
    ) -> LipaNaBongaCalculateResponse:
        if isinstance(request, dict):
            request = LipaNaBongaCalculateRequest(**request)
        result = await self._post("LIPA_NA_BONGA_CALCULATE", to_wire_dict(request))
        return parse_typed(LipaNaBongaCalculateResponse, result)

    async def lipa_na_bonga_redeem(
        self, request: LipaNaBongaRedeemRequest | dict[str, Any]
    ) -> LipaNaBongaRedeemResponse:
        if isinstance(request, dict):
            request = LipaNaBongaRedeemRequest(**request)
        result = await self._post("LIPA_NA_BONGA_REDEEM", to_wire_dict(request))
        return parse_typed(LipaNaBongaRedeemResponse, result)

    async def pull_transactions_register(
        self, request: PullTransactionsRegisterRequest | dict[str, Any]
    ) -> PullTransactionsRegisterResponse:
        if isinstance(request, dict):
            request = PullTransactionsRegisterRequest(**request)
        result = await self._post("PULL_TRANSACTIONS_REGISTER", to_wire_dict(request))
        return parse_typed(PullTransactionsRegisterResponse, result)

    async def pull_transactions_query(
        self, request: PullTransactionsQueryRequest | dict[str, Any]
    ) -> PullTransactionsQueryResponse:
        if isinstance(request, dict):
            request = PullTransactionsQueryRequest(**request)
        result = await self._post("PULL_TRANSACTIONS_QUERY", to_wire_dict(request))
        return parse_typed(PullTransactionsQueryResponse, result)

    async def swap(self, request: SwapRequest | dict[str, Any]) -> SwapResponse:
        if isinstance(request, dict):
            request = SwapRequest(**request)
        result = await self._post("SWAP", to_wire_dict(request))
        return parse_typed(SwapResponse, result)

    async def bill_manager(self, request: dict[str, Any]) -> BillManagerResponse:
        headers = bill_manager_headers(self._config.bill_manager_app_key)
        result = await self._post("BILL_MANAGER", request, headers=headers)
        return parse_typed(BillManagerResponse, result)

    async def b2b_express(self, request: B2BExpressRequest | dict[str, Any]) -> B2BExpressResponse:
        if isinstance(request, dict):
            request = B2BExpressRequest(**request)
        result = await self._post("B2B_EXPRESS", to_wire_dict(request))
        return parse_typed(B2BExpressResponse, result)

    async def ratiba(self, request: RatibaRequest | dict[str, Any]) -> RatibaResponse:
        if isinstance(request, dict):
            request = RatibaRequest(**request)
        result = await self._post("RATIBA", to_wire_dict(request))
        return parse_typed(RatibaResponse, result)

    async def tax_remittance(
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
        result = await self._post("TAX_REMITTANCE", to_wire_dict(request))
        return parse_typed(TaxRemittanceResponse, result)

    async def b2c_account_top_up(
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
        result = await self._post("B2C_ACCOUNT_TOP_UP", to_wire_dict(request))
        return parse_typed(B2CAccountTopUpResponse, result)

    async def mobile_center_fetch_offers(
        self, request: MobileCenterFetchOffersRequest | dict[str, Any]
    ) -> MobileCenterFetchOffersResponse:
        if isinstance(request, dict):
            request = MobileCenterFetchOffersRequest(**request)
        result = await self._get("MOBILE_CENTER_FETCH_OFFERS", {"msisdn": request.msisdn})
        return parse_typed(MobileCenterFetchOffersResponse, result)

    async def mobile_center_purchase(
        self, request: MobileCenterPurchaseRequest | dict[str, Any]
    ) -> MobileCenterPurchaseResponse:
        if isinstance(request, dict):
            request = MobileCenterPurchaseRequest(**request)
        result = await self._post("MOBILE_CENTER_PURCHASE", to_wire_dict(request))
        return parse_typed(MobileCenterPurchaseResponse, result)

    async def mobile_center_status(
        self, request: MobileCenterStatusRequest | dict[str, Any]
    ) -> MobileCenterStatusResponse:
        if isinstance(request, dict):
            request = MobileCenterStatusRequest(**request)
        result = await self._get(
            "MOBILE_CENTER_STATUS",
            {"id": request.id, "serviceAccountId": request.serviceAccountId},
        )
        return parse_typed(MobileCenterStatusResponse, result)

    async def age_on_network(
        self, request: AgeOnNetworkRequest | dict[str, Any]
    ) -> AgeOnNetworkResponse:
        if isinstance(request, dict):
            request = AgeOnNetworkRequest(**request)
        result = await self._post("AGE_ON_NETWORK", to_wire_dict(request))
        return parse_typed(AgeOnNetworkResponse, result)

    async def mobile_number_validation(
        self, request: MobileNumberValidationRequest | dict[str, Any]
    ) -> MobileNumberValidationResponse:
        if isinstance(request, dict):
            request = MobileNumberValidationRequest(**request)
        result = await self._post("MOBILE_NUMBER_VALIDATION", to_wire_dict(request))
        return parse_typed(MobileNumberValidationResponse, result)

    async def b2c_hakikisha(
        self, request: B2CHakikishaRequest | dict[str, Any]
    ) -> B2CHakikishaResponse:
        if isinstance(request, dict):
            request = B2CHakikishaRequest(**request)
        if not request.header.requestID:
            request.header.requestID = str(uuid.uuid4())
        if not request.header.timestamp:
            request.header.timestamp = str(int(time.time()))
        _validate_phone(request.body.msisdn, "msisdn")
        _validate_shortcode(request.body.shortcode, "shortcode")
        result = await self._post("B2C_HAKIKISHA", to_wire_dict(request))
        return parse_typed(B2CHakikishaResponse, result)

    async def rotate_credentials(self, consumer_key: str, consumer_secret: str) -> None:
        self._config.consumer_key = consumer_key
        self._config.consumer_secret = consumer_secret
        await self._token_manager.invalidate()
        self._logger.info("Credentials rotated")

    @property
    def environment(self) -> str:
        """Configured M-Pesa environment (``sandbox`` or ``production``)."""
        return self._config.environment

    async def get_access_token(self) -> str:
        """Fetch (and cache) an OAuth access token from the API."""
        return await self._token_manager.get_token()

    async def check_token(self) -> bool:
        """Health probe: True if an access token can be obtained, else False.

        Never raises — used by health endpoints to report status.
        """
        try:
            await self._token_manager.get_token()
            return True
        except Exception as exc:  # noqa: BLE001 - health probes must not raise
            # Log the exception type and a scrubbed message: the raw
            # message can embed credentials or request details.
            self._logger.warning(
                "Token check failed",
                extra={"error_type": type(exc).__name__, "error": scrub_secrets(str(exc))},
            )
            return False

    async def close(self) -> None:
        await self._client.aclose()

    async def __aenter__(self) -> "AsyncMpesa":
        return self

    async def __aexit__(self, *args: Any) -> None:
        await self.close()
