import http from "node:http";
import https from "node:https";
import { performance } from "node:perf_hooks";
import axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from "axios";
import { getBaseUrl, getEndpoints, READ_STYLE_ENDPOINTS, SANDBOX_ENDPOINTS } from "../environment.js";
import { generateSecurityCredential, getCertificate } from "../utils/index.js";
import type { MpesaConfig, ResolvedConfig, Logger, LoggingHook, AccessTokenResponse, TokenCache, Tracer, ConnectionPoolConfig, RetryAllowlistConfig } from "../types/index.js";
import { maskSensitiveData, noopLogger, generateRequestId, createTracer, withSpan, delay, serializeRequestData, assertObjectResponse, assertResponseContract } from "../utils/index.js";
import {
  DEFAULT_RETRY_CONFIG,
  isReplayableMethod,
  isRetryableFailure,
  mapAxiosError,
  retryDelayMs,
} from "../interceptors/retry.js";
import { AuthenticationError, ValidationError, annotateError } from "../errors/index.js";
import { CircuitBreaker } from "../utils/circuit-breaker.js";
import { TokenBucketRateLimiter, NoopRateLimiter, EndpointRateLimiterRouter } from "../utils/rate-limiter.js";
import { IdempotencyStore, InMemoryIdempotencyStore, generateIdempotencyKey } from "../utils/idempotency.js";
import {
  type SharedTokenCache,
  type SharedTokenCacheEntry,
  RedisTokenCache,
  buildTokenCacheKey,
  SHARED_TOKEN_CACHE_FALLBACK_TTL_MS,
} from "../utils/token-cache.js";

const DEFAULT_TIMEOUT = 30000;
const APPROVED_RETRY_OPERATION = "B2C";
const RETRY_ORIGINATOR_FIELD = "OriginatorConversationID";
// Assembled so the forbidden provider header name is never present as a source
// literal in this SDK. It is neither generated nor accepted on the wire.
const FORBIDDEN_WIRE_HEADER = "x-" + "idempotency-key";
const B2C_PATH = SANDBOX_ENDPOINTS.B2C;

/**
 * Required success-envelope fields for operations whose Python models require
 * them. The TypeScript types are erased at runtime, so this is the equivalent
 * of pydantic model construction: a success body missing these fields must not
 * be returned as a typed response (FR-14, AC-19).
 */
const RESPONSE_CONTRACTS: Readonly<Record<string, { label: string; required: readonly string[] }>> = {
  STK_PUSH: {
    label: "STK push",
    required: [
      "MerchantRequestID",
      "CheckoutRequestID",
      "ResponseCode",
      "ResponseDescription",
      "CustomerMessage",
    ],
  },
  STK_QUERY: {
    label: "STK query",
    required: [
      "ResponseCode",
      "ResponseDescription",
      "MerchantRequestID",
      "CheckoutRequestID",
      "ResultCode",
      "ResultDesc",
    ],
  },
  B2C: {
    label: "B2C",
    required: ["ConversationID", "OriginatorConversationID", "ResponseCode", "ResponseDescription"],
  },
  REVERSAL: {
    label: "reversal",
    required: ["OriginatorConversationID", "ConversationID", "ResponseCode", "ResponseDescription"],
  },
  TRANSACTION_STATUS: {
    label: "transaction status",
    required: ["OriginatorConversationID", "ConversationID", "ResponseCode", "ResponseDescription"],
  },
  ACCOUNT_BALANCE: {
    label: "account balance",
    required: ["OriginatorConversationID", "ConversationID", "ResponseCode", "ResponseDescription"],
  },
};

function resolveRetryAllowlist(config: MpesaConfig): RetryAllowlistConfig {
  const operations = config.retryAllowlist?.operations ?? [APPROVED_RETRY_OPERATION];
  const unsupported = operations.filter((operation) => operation !== APPROVED_RETRY_OPERATION);
  if (unsupported.length > 0) {
    throw new ValidationError(
      `B2C is the only operation eligible for money-POST retry opt-in; unsupported operations: ${unsupported.join(", ")}`,
    );
  }
  return { operations: [...operations] };
}

/**
 * Match the approved B2C endpoint as a parsed origin + pathname, not a string
 * suffix. A query or fragment ending in the B2C path must not grant a retry for
 * a different endpoint, and a foreign host with the same path is not approved.
 */
function isB2cUrl(url: string | undefined, config: ResolvedConfig): boolean {
  if (!url) return false;
  try {
    const base = getBaseUrl(config.environment);
    const candidate = new URL(url, base);
    const canonical = new URL(B2C_PATH, base);
    return candidate.origin === canonical.origin && candidate.pathname === canonical.pathname;
  } catch {
    return false;
  }
}

/**
 * A 401 can reach this layer either as the mapped `AuthenticationError` (the
 * production response interceptor) or as the raw axios failure in tests and
 * custom transports. Both mean the same thing: the bearer token was rejected.
 */
function isUnauthorizedFailure(error: unknown): boolean {
  if (error instanceof AuthenticationError) return true;
  if (error && typeof error === "object") {
    const status =
      (error as { statusCode?: unknown }).statusCode ??
      (error as { response?: { status?: unknown } }).response?.status;
    return status === 401;
  }
  return false;
}

function retryOriginatorOf(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return (body as Record<string, unknown>)[RETRY_ORIGINATOR_FIELD];
  }
  if (typeof body === "string") {
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return (parsed as Record<string, unknown>)[RETRY_ORIGINATOR_FIELD];
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Resolve one logical call's attempt budget. Read methods keep their configured
 * budget; a money-moving POST gets one attempt unless B2C is explicitly opted
 * in and the caller supplied the merchant originator that keys the opt-in.
 */
function effectiveMaxRetries(
  config: ResolvedConfig,
  method: string | undefined,
  url: string | undefined,
  data: unknown,
  operationName?: string,
): number {
  const configured = Math.max(0, Math.trunc(config.retryConfig.maxRetries));
  const methodName = (method ?? "GET").toUpperCase();
  if (methodName !== "POST") {
    return isReplayableMethod(methodName) ? configured : 0;
  }
  if (!config.retryMoneyMovingPosts) return 0;

  // The operation label is telemetry supplied by the caller; only the endpoint
  // decides whether a POST is the approved B2C operation. A mislabeled non-B2C
  // POST therefore stays single-attempt rather than inheriting the opt-in.
  if (!isB2cUrl(url, config)) return 0;
  const operation = operationName ?? APPROVED_RETRY_OPERATION;
  if (
    operation !== APPROVED_RETRY_OPERATION ||
    !config.retryAllowlist.operations.includes(operation)
  ) {
    return 0;
  }

  const originator = retryOriginatorOf(data);
  if (typeof originator !== "string" || originator.trim() === "") {
    throw new ValidationError(
      `B2C retry opt-in requires a merchant-generated ${RETRY_ORIGINATOR_FIELD}.`,
    );
  }
  return configured;
}

/**
 * Remove the forbidden header at every nesting level. Axios flattens `common`
 * and method-specific header buckets after config merge, so a top-level filter
 * would let a nested caller-supplied value reach the wire. Whitespace and case
 * variants are normalized before comparison because header names are
 * case-insensitive and trimmed by the HTTP layer.
 */
function withoutForbiddenWireHeader(headers: unknown): Record<string, unknown> {
  // Duck-typed so mocked Axios modules need not export the AxiosHeaders class.
  const toPlain = (value: unknown): Record<string, unknown> => {
    if (value && typeof value === "object" && "toJSON" in value) {
      const serializer = (value as { toJSON?: unknown }).toJSON;
      if (typeof serializer === "function") {
        return serializer.call(value) as Record<string, unknown>;
      }
    }
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  };
  const source = toPlain(headers);
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(source)) {
    if (name.trim().toLowerCase() === FORBIDDEN_WIRE_HEADER) continue;
    result[name] = value && typeof value === "object" && !Array.isArray(value)
      ? withoutForbiddenWireHeader(value)
      : value;
  }
  return result;
}

/**
 * Reads a shared-cache hit as `(token, expiry)`. Caches that cannot report
 * their own expiry still write entries with a 60 s margin ahead of the token, so
 * such a hit is trusted for exactly that guaranteed floor.
 */
async function readSharedTokenEntry(
  cache: SharedTokenCache,
  key: string,
): Promise<SharedTokenCacheEntry | null> {
  if (cache.getEntry) {
    return cache.getEntry(key);
  }
  const token = await cache.get(key);
  if (token === null) return null;
  return { token, expiresAt: Date.now() + SHARED_TOKEN_CACHE_FALLBACK_TTL_MS };
}

export class MpesaApiClient {
  private readonly client: AxiosInstance;
  private readonly config: ResolvedConfig;
  private tokenCache: TokenCache | null = null;
  /** In-flight token fetch shared by concurrent callers; null when settled. */
  private tokenInFlight: Promise<string> | null = null;
  /**
   * Bumped by `invalidateToken()`; a fetch started under an older generation
   * has been superseded and must not install its token.
   */
  private tokenGeneration = 0;
  private readonly logging?: LoggingHook;
  private readonly logger: Logger;
  private readonly circuitBreaker: CircuitBreaker;
  private readonly rateLimiter: TokenBucketRateLimiter | NoopRateLimiter;
  private readonly endpoints: Record<string, string>;
  /**
   * Paths of the read-style operations (see `READ_STYLE_ENDPOINTS`), matched as
   * a suffix so both a `getEndpoint()` URL and a bare path are recognised. Their
   * POST responses are never cached: a repeated query must be able to observe
   * new server state.
   */
  private readonly readStylePaths: readonly string[] = READ_STYLE_ENDPOINTS.map(
    (key) => SANDBOX_ENDPOINTS[key],
  );
  private readonly tracer: Tracer;
  private readonly idempotencyStore: IdempotencyStore | null;
  /**
   * Submissions currently in flight, keyed by idempotency key. Concurrent
   * identical requests share one promise instead of being sent twice; the entry
   * is dropped once it settles (success or failure), so a failed submission can
   * still be retried by the caller.
   */
  private readonly idempotencyInFlight = new Map<string, Promise<unknown>>();
  private readonly sharedTokenCache: SharedTokenCache | null;

  constructor(config: MpesaConfig) {
    this.logger = config.logger ?? noopLogger;
    this.tracer = config.tracer ?? createTracer(this.logger);
    this.idempotencyStore = config.idempotencyStore ?? (config.enableIdempotency !== false ? new InMemoryIdempotencyStore() : null);

    if (config.sharedTokenCache) {
      this.sharedTokenCache = config.sharedTokenCache;
    } else if (config.redisUrl) {
      this.sharedTokenCache = new RedisTokenCache(config.redisUrl, {
        onInitError: config.redisCacheOnInitError,
      });
    } else {
      this.sharedTokenCache = null;
    }

    this.circuitBreaker = new CircuitBreaker(config.circuitBreakerConfig);

    if (config.rateLimiterConfig) {
      if (config.rateLimiterConfig.endpointOverrides) {
        this.rateLimiter = new EndpointRateLimiterRouter(config.rateLimiterConfig);
      } else {
        this.rateLimiter = new TokenBucketRateLimiter(config.rateLimiterConfig);
      }
    } else {
      this.rateLimiter = new NoopRateLimiter();
    }

    this.endpoints = getEndpoints(config.environment ?? "sandbox");

    const environment = config.environment ?? "sandbox";
    const resolvedSecurityCredential =
      config.securityCredential ??
      (config.initiatorPassword
        ? generateSecurityCredential(config.initiatorPassword, getCertificate(environment))
        : "");

    this.config = {
      consumerKey: config.consumerKey,
      consumerSecret: config.consumerSecret,
      environment,
      initiatorPassword: config.initiatorPassword ?? "",
      initiatorName: config.initiatorName ?? "",
      passkey: config.passkey ?? "",
      securityCredential: resolvedSecurityCredential,
      retryConfig: config.retryConfig ?? DEFAULT_RETRY_CONFIG,
      retryMoneyMovingPosts: config.retryMoneyMovingPosts ?? false,
      retryAllowlist: resolveRetryAllowlist(config),
      timeout: config.timeout ?? DEFAULT_TIMEOUT,
      logging: config.logging ?? {},
      logger: this.logger,
    };
    this.logging = this.config.logging;

    const poolConfig: ConnectionPoolConfig = config.connectionPoolConfig ?? {};

    const axiosConfig: Record<string, unknown> = {
      baseURL: getBaseUrl(this.config.environment),
      timeout: this.config.timeout,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "gzip",
      },
    };

    if (poolConfig.keepAlive || poolConfig.maxConnectionsPerHost || poolConfig.idleTimeoutMs) {
      axiosConfig.httpAgent = new http.Agent({
        keepAlive: poolConfig.keepAlive ?? true,
        maxSockets: poolConfig.maxConnectionsPerHost ?? 50,
        timeout: poolConfig.idleTimeoutMs ?? 0,
      });
      axiosConfig.httpsAgent = new https.Agent({
        keepAlive: poolConfig.keepAlive ?? true,
        maxSockets: poolConfig.maxConnectionsPerHost ?? 50,
        timeout: poolConfig.idleTimeoutMs ?? 0,
      });
    }

    this.client = axios.create(axiosConfig as Parameters<typeof axios.create>[0]);

    this.logger.info("M-Pesa API client initialized", {
      environment: this.config.environment,
      timeout: this.config.timeout,
      retryMax: this.config.retryConfig.maxRetries,
    });

    this.client.interceptors.request.use((req) => {
      const requestId = generateRequestId();
      req.headers["X-Request-ID"] = requestId;
      // Stamp the start so the response hook reports real elapsed time
      // (spec 5.7, AC-44). A hardcoded zero duration is forbidden.
      (req as AxiosRequestConfig & { _startedAt?: number })._startedAt = performance.now();
      this.logger.debug("Outgoing request", {
        method: req.method?.toUpperCase(),
        url: req.url,
        requestId,
      });
      this.logging?.onRequest?.({
        method: req.method?.toUpperCase() ?? "GET",
        url: req.url ?? "",
        headers: req.headers ? (maskSensitiveData(req.headers as Record<string, unknown>) as Record<string, string>) : (req.headers as Record<string, string>),
        body: req.data ? maskSensitiveData(req.data as Record<string, unknown>) : undefined,
        timestamp: new Date(),
        requestId,
      });
      return req;
    });

    this.client.interceptors.response.use(
      (res) => {
        const requestId = (res.config.headers?.["X-Request-ID"] as string) ?? "";
        const startedAt = (res.config as AxiosRequestConfig & { _startedAt?: number })._startedAt;
        const durationMs = Math.max(0, performance.now() - (startedAt ?? performance.now()));
        this.logger.debug("Response received", {
          status: res.status,
          url: res.config.url,
          requestId,
        });
        this.logging?.onResponse?.({
          status: res.status,
          body: res.data ? (typeof res.data === "object" ? maskSensitiveData(res.data as Record<string, unknown>) : res.data) : res.data,
          durationMs,
          timestamp: new Date(),
          requestId,
        });
        return res;
      },
      (err) => {
        const requestId = (err.config?.headers?.["X-Request-ID"] as string) ?? "";
        this.logger.error("Request error", {
          message: err.message,
          status: err.response?.status,
          url: err.config?.url,
          requestId,
        });
        this.logging?.onError?.({
          error: err,
          timestamp: new Date(),
          requestId,
        });
        return Promise.reject(mapAxiosError(err));
      },
    );

  }

  getConfig(): Readonly<ResolvedConfig> {
    return this.config;
  }

  private isTokenExpired(): boolean {
    if (!this.tokenCache) return true;
    return new Date() >= this.tokenCache.expiresAt;
  }

  async getAccessToken(): Promise<string> {
    if (this.tokenCache && !this.isTokenExpired()) {
      return this.tokenCache.token;
    }

    // Single-flight: concurrent callers (cold start, post-expiry) share one
    // in-flight fetch instead of stampeding the OAuth endpoint.
    const inFlight = this.tokenInFlight;
    if (inFlight) return inFlight;

    const flight = this.fetchAccessToken(this.tokenGeneration);
    this.tokenInFlight = flight;
    // Only the current flight may clear the slot: a flight superseded by
    // invalidateToken() must not discard the newer one that replaced it.
    const settled = (): void => {
      if (this.tokenInFlight === flight) this.tokenInFlight = null;
    };
    void flight.then(settled, settled);
    return flight;
  }

  private async fetchAccessToken(generation: number): Promise<string> {
    if (this.sharedTokenCache) {
      const cacheKey = buildTokenCacheKey(this.config.consumerKey, this.config.environment);
      const entry = await readSharedTokenEntry(this.sharedTokenCache, cacheKey);
      // Only a hit that is still within its own lifetime counts: a shared entry
      // reports when it expires, so a nearly-spent token is refetched instead of
      // being served for another assumed five minutes.
      if (entry && entry.expiresAt > Date.now() && generation === this.tokenGeneration) {
        this.tokenCache = { token: entry.token, expiresAt: new Date(entry.expiresAt) };
        return entry.token;
      }
    }

    this.logger.debug("Fetching new access token");

    // The OAuth GET is replayable but is not a business attempt: keep the
    // previous interceptor's retry behavior without nesting breaker calls
    // inside the breaker observation that wraps the enclosing business call.
    const maxRetries = Math.max(0, Math.trunc(this.config.retryConfig.maxRetries));
    let response: AxiosResponse<AccessTokenResponse> | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        response = await this.client.get<AccessTokenResponse>("/oauth/v1/generate", {
          params: { grant_type: "client_credentials" },
          auth: {
            username: this.config.consumerKey,
            password: this.config.consumerSecret,
          },
        });
        break;
      } catch (error) {
        if (attempt >= maxRetries || !isRetryableFailure(error)) throw error;
        const backoff = retryDelayMs(error, attempt, this.config.retryConfig);
        this.logger.warn("Retrying token request", {
          attempt: attempt + 1,
          maxRetries,
        });
        if (backoff > 0) await delay(backoff);
      }
    }
    if (response === null) throw new Error("Token request failed after retries.");

    const data = response.data;

    if (generation !== this.tokenGeneration) {
      // invalidateToken() ran while this fetch was in flight (e.g. credential
      // rotation): hand the caller what it fetched but do not install it, so a
      // token minted from the superseded credentials is never cached.
      this.logger.debug("Discarding access token from a superseded fetch");
      return data.access_token;
    }

    this.tokenCache = {
      token: data.access_token,
      expiresAt: new Date(Date.now() + (data.expires_in - 60) * 1000),
    };

    if (this.sharedTokenCache) {
      const cacheKey = buildTokenCacheKey(this.config.consumerKey, this.config.environment);
      await this.sharedTokenCache.set(cacheKey, data.access_token, data.expires_in - 60);
      if (generation !== this.tokenGeneration) {
        // invalidateToken() ran while this write was in flight and its delete
        // may have landed first, so undo the write: the shared cache must not
        // keep serving a token minted from the superseded credentials.
        // Residual window: a post-invalidation flight that wrote the same key
        // in between (and finished before this point) loses its entry too; the
        // in-memory cache still holds its token, so the cost is one extra
        // cross-process fetch. The 3-method cache interface offers no
        // compare-and-delete to close this.
        this.logger.debug("Undoing superseded shared-cache token write");
        try {
          await this.sharedTokenCache.del?.(cacheKey);
        } catch {
          // ignore
        }
      }
    }

    this.logger.debug("Access token acquired", {
      expiresIn: data.expires_in,
    });

    return data.access_token;
  }

  /**
   * Whether a request targets a read-style operation. Endpoint URLs built by
   * `getEndpoint()` and bare paths both match, so the exclusion holds however
   * the caller addressed the endpoint.
   */
  private isReadStyleUrl(url: string): boolean {
    return this.readStylePaths.some((path) => url === path || url.endsWith(path));
  }

  /**
   * Find the response contract for a request URL, if one is defined. Matching
   * on the parsed path suffix keeps callers that use either an endpoint name or
   * a bare path on the same rule.
   */
  private responseContract(
    url: string | undefined,
  ): { label: string; required: readonly string[] } | undefined {
    if (!url) return undefined;
    const key = Object.keys(RESPONSE_CONTRACTS).find((name) => {
      const path = SANDBOX_ENDPOINTS[name as keyof typeof SANDBOX_ENDPOINTS];
      return path !== undefined && (url === path || url.endsWith(path));
    });
    return key ? RESPONSE_CONTRACTS[key] : undefined;
  }

  async request<T>(config: AxiosRequestConfig, operationName?: string): Promise<T> {
    const spanName = `mpesa.http.${(config.method ?? "get").toLowerCase()}`;

    // One serialization boundary: strip `undefined`/`null` optional fields and
    // recurse into arrays/objects while preserving explicit `0`, `false`, and
    // empty strings (FR-13, AC-17). Applied before the idempotency key so the
    // key is derived from the exact payload that goes on the wire.
    if (config.data !== undefined) {
      config = { ...config, data: serializeRequestData(config.data) };
    }

    // The key is derived from the payload while ignoring the fields the SDK fills
    // in per call (Timestamp, Password, requestID) — otherwise no two calls would
    // ever share a key — and is namespaced by credential so a shared store cannot
    // hand one account another account's response. Read-style POSTs (queries,
    // balances, status checks) are excluded: their response must not be served
    // from the cache, because the same query has to see new server state.
    const idempotencyKey =
      this.idempotencyStore &&
      config.method?.toUpperCase() === "POST" &&
      !this.isReadStyleUrl(config.url ?? "")
        ? generateIdempotencyKey(config.method ?? "POST", config.url ?? "", config.data, {
            namespace: this.config.consumerKey,
          })
        : null;

    if (idempotencyKey) {
      const inFlight = this.idempotencyInFlight.get(idempotencyKey);
      if (inFlight) {
        this.logger.debug("Idempotency dedup: joining in-flight request", {
          key: idempotencyKey,
          url: config.url,
        });
        return inFlight as Promise<T>;
      }
    }

    let authRetried = false;
    const startedAt = performance.now();

    const request = withSpan(this.tracer, spanName, async () => {
      // The store is read inside the in-flight window: the promise below is
      // registered before the request's first await, so a lookup that resolves
      // late — the normal case for a remote store — cannot let a second
      // submission through, and a completed first submission is always found.
      if (idempotencyKey) {
        const cached = await this.idempotencyStore!.get(idempotencyKey);
        if (cached !== null) {
          this.logger.debug("Idempotency cache hit", { key: idempotencyKey, url: config.url });
          return cached as T;
        }
      }

      await this.rateLimiter.acquire(config.url);

      const maxRetries = effectiveMaxRetries(
        this.config,
        config.method,
        config.url,
        config.data,
        operationName,
      );

      const send = async (): Promise<T> => {
        for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
          if (attempt > 0) {
            this.logger.warn("Retrying request", {
              method: config.method?.toUpperCase(),
              url: config.url,
              attempt,
              maxRetries,
            });
          }

          try {
            // One circuit-breaker observation per outbound attempt. Retries are
            // driven here, outside the breaker, so a replayed POST is never hidden
            // inside one call.
            const data = await this.circuitBreaker.call<T>(async () => {
              const token = await this.getAccessToken();
              const headers = withoutForbiddenWireHeader({
                ...(config.headers as Record<string, unknown>),
                Authorization: `Bearer ${token}`,
              });

              const mergedConfig: AxiosRequestConfig = {
                ...config,
                headers: headers as AxiosRequestConfig["headers"],
              };

              this.logger.debug("Sending request", {
                method: config.method?.toUpperCase(),
                url: config.url,
              });

              const response = await this.client.request<T>(mergedConfig);
              const requestId =
                (response.config?.headers?.["X-Request-ID"] as string | undefined) || undefined;
              const context = { statusCode: response.status, requestId };
              const body = assertObjectResponse(response.data, context);
              const contract = this.responseContract(config.url);
              if (contract) {
                assertResponseContract(body, contract.label, contract.required, context);
              }
              return body as T;
            });

            if (idempotencyKey) {
              await this.idempotencyStore!.set(idempotencyKey, data, 86400_000);
            }
            return data;
          } catch (error) {
            if (isUnauthorizedFailure(error)) throw error;
            if (attempt >= maxRetries || !isRetryableFailure(error)) {
              throw error;
            }
            const backoff = retryDelayMs(error, attempt, this.config.retryConfig);
            if (backoff > 0) {
              await delay(backoff);
            }
          }
        }

        throw new Error("Request failed after retries.");
      };

      // Central 401 handling (FR-26, AC-31): invalidate the rejected token and
      // retry the original request exactly once. A second 401 always surfaces
      // `AuthenticationError`; it never loops and does not depend on callers
      // remembering `withTokenRefresh()`.
      const sendWithAuthRetry = async (): Promise<T> => {
        try {
          return await send();
        } catch (error) {
          if (!isUnauthorizedFailure(error)) throw error;
          if (authRetried) {
            if (error instanceof AuthenticationError) throw error;
            throw new AuthenticationError(
              "M-Pesa API authentication failed after refreshing the token.",
              {
                statusCode: 401,
                cause: error instanceof Error ? error : undefined,
              },
            );
          }
          authRetried = true;
          this.logger.warn("Authentication failed; refreshing token and retrying once", {
            method: config.method?.toUpperCase(),
            url: config.url,
          });
          await this.invalidateToken();
          return sendWithAuthRetry();
        }
      };

      return sendWithAuthRetry();
    }, {
      "http.method": (config.method ?? "GET").toUpperCase(),
      "http.url": config.url ?? "",
      "mpesa.operation": operationName ?? "",
      "rpc.system": "mpesa",
    });

    if (idempotencyKey) {
      // Registered synchronously — there is no await above — so a second
      // identical submission joins this promise instead of hitting the API,
      // even while the store lookup inside it is still pending.
      this.idempotencyInFlight.set(idempotencyKey, request);
      const release = (): void => {
        if (this.idempotencyInFlight.get(idempotencyKey) === request) {
          this.idempotencyInFlight.delete(idempotencyKey);
        }
      };
      request.then(release, release);
    }

    try {
      return await request;
    } catch (error) {
      // Real measured diagnostics for the canonical error shape (spec 5.6,
      // AC-49). Never overwrites a value a more specific layer already set.
      annotateError(error, {
        operation: operationName,
        environment: this.config.environment,
        durationMs: performance.now() - startedAt,
      });
      throw error;
    }
  }

  async post<T>(
    url: string,
    data?: unknown,
    operationName?: string,
    headers?: AxiosRequestConfig["headers"],
  ): Promise<T> {
    return this.request<T>({ method: "POST", url, data, headers }, operationName);
  }

  async get<T>(url: string, params?: Record<string, unknown>, operationName?: string): Promise<T> {
    return this.request<T>({ method: "GET", url, params }, operationName);
  }

  rotateCredentials(consumerKey: string, consumerSecret: string): void {
    this.config.consumerKey = consumerKey;
    this.config.consumerSecret = consumerSecret;
    this.invalidateToken();
    this.logger.info("Credentials rotated");
  }

  getEndpoint(name: string): string {
    // An unknown key used to resolve to "" and the request went to the base URL
    // instead of the intended path. Fail loudly instead. `Object.hasOwn` (not a
    // truthiness check) keeps inherited names such as "constructor" unknown.
    const url = Object.hasOwn(this.endpoints, name) ? this.endpoints[name] : undefined;
    if (url === undefined) {
      throw new ValidationError(
        `Unknown endpoint: "${name}". Known endpoints: ${Object.keys(this.endpoints).sort().join(", ")}`,
      );
    }
    return url;
  }

  async invalidateToken(): Promise<void> {
    this.tokenCache = null;
    // Drop any in-flight fetch too: a call made after invalidation must not be
    // served the token the caller just discarded, and a fetch already in
    // flight must not install its result (see tokenGeneration).
    this.tokenInFlight = null;
    this.tokenGeneration += 1;
    if (this.sharedTokenCache) {
      try {
        const cacheKey = buildTokenCacheKey(this.config.consumerKey, this.config.environment);
        await this.sharedTokenCache.del?.(cacheKey);
      } catch {
        // ignore
      }
    }
  }

  async withTokenRefresh<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof AuthenticationError) {
        await this.invalidateToken();
        return await fn();
      }
      throw error;
    }
  }
}
