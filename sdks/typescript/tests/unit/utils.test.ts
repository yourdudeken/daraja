import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  existsSync,
  rmSync,
  readFileSync,
  statSync,
  linkSync,
  lstatSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateTimestamp,
  generatePassword,
  generateSecurityCredential,
  maskSensitiveData,
  isPhoneNumberValid,
  formatPhoneNumber,
  calculateBackoff,
} from "../../src/utils/index.js";
import {
  InMemorySharedTokenCache,
  RedisTokenCache,
  buildTokenCacheKey,
} from "../../src/utils/token-cache.js";
import { EncryptedTokenStore } from "../../src/utils/token-store.js";
import { createHealthCheck } from "../../src/utils/health.js";
import {
  NoopMetricsCollector,
  PrometheusMetricsCollector,
  createMpesaMetrics,
} from "../../src/utils/metrics.js";
import { executeBatch } from "../../src/utils/batch.js";
import { createAuditLogger, auditLog } from "../../src/utils/audit.js";
import {
  TokenBucketRateLimiter,
  NoopRateLimiter,
  EndpointRateLimiterRouter,
  normalizeEndpointKey,
} from "../../src/utils/rate-limiter.js";
import { StructuredLogger } from "../../src/utils/structured-logger.js";
import { getCertificate } from "../../src/utils/certificates.js";
import { CircuitBreaker } from "../../src/utils/circuit-breaker.js";
import { mapAxiosError } from "../../src/interceptors/retry.js";
import {
  APIConnectionError,
  AuthenticationError,
  MpesaAPIError,
  RateLimitError,
  TimeoutError,
  ValidationError,
} from "../../src/errors/index.js";
import {
  InMemoryIdempotencyStore,
  generateIdempotencyKey,
} from "../../src/utils/idempotency.js";
import {
  NoopTracer,
  NoopSpan,
  OpenTelemetryTracer,
  createTracer,
  withSpan,
  withSpanSync,
} from "../../src/utils/tracing.js";
import { MpesaApiClient } from "../../src/client/client.js";

// POSIX mode bits and unprivileged symlinks are not portable to Windows; CI
// still exercises these checks on Linux, where the contracts are meaningful.
const posixIt = it.skipIf(process.platform === "win32");

describe("Utils", () => {
  describe("generateTimestamp", () => {
    it("should generate a 14-digit timestamp", () => {
      const ts = generateTimestamp();
      expect(ts).toMatch(/^\d{14}$/);
    });
  });

  describe("generatePassword", () => {
    it("should base64 encode shortcode+passkey+timestamp", () => {
      const password = generatePassword(174379, "passkey123", "20210628092408");
      const decoded = Buffer.from(password, "base64").toString();
      expect(decoded).toBe("174379passkey12320210628092408");
    });
  });

  describe("maskSensitiveData", () => {
    it("should fully redact sensitive fields via the shared policy", () => {
      const data = {
        consumerKey: "abc12345",
        Password: "secretpassword",
        otherField: "visible",
      };
      const masked = maskSensitiveData(data);
      expect(masked.consumerKey).toBe("[REDACTED]");
      expect(masked.Password).toBe("[REDACTED]");
      expect(masked.otherField).toBe("visible");
    });
  });

  describe("isPhoneNumberValid", () => {
    it("should validate correct phone numbers", () => {
      expect(isPhoneNumberValid(254722000000)).toBe(true);
      expect(isPhoneNumberValid("254722111111")).toBe(true);
    });

    it("should reject invalid phone numbers", () => {
      expect(isPhoneNumberValid("0712345678")).toBe(false);
      expect(isPhoneNumberValid("123")).toBe(false);
    });
  });

  describe("formatPhoneNumber", () => {
    it("should format phone numbers correctly", () => {
      expect(formatPhoneNumber("0712345678")).toBe("254712345678");
      expect(formatPhoneNumber("254712345678")).toBe("254712345678");
      expect(formatPhoneNumber("712345678")).toBe("254712345678");
    });
  });

  describe("calculateBackoff", () => {
    it("should calculate exponential backoff", () => {
      const backoff = calculateBackoff(1, 1000, 30000);
      expect(backoff).toBeGreaterThanOrEqual(1000 * 2);
      expect(backoff).toBeLessThanOrEqual(30000);
    });
  });
});

describe("InMemorySharedTokenCache", () => {
  let cache: InMemorySharedTokenCache;

  beforeEach(() => {
    cache = new InMemorySharedTokenCache();
  });

  afterEach(() => {
    cache.dispose();
  });

  it("returns null for missing key", async () => {
    expect(await cache.get("missing")).toBeNull();
  });

  it("stores and retrieves tokens", async () => {
    await cache.set("key-1", "token-1", 60);
    expect(await cache.get("key-1")).toBe("token-1");
  });

  it("expires tokens after TTL", async () => {
    await cache.set("key-1", "token-1", 0);
    expect(await cache.get("key-1")).toBeNull();
  });

  it("getEntry reports the remaining lifetime", async () => {
    await cache.set("key-1", "token-1", 60);
    const entry = await cache.getEntry("key-1");
    expect(entry?.token).toBe("token-1");
    const remainingMs = (entry?.expiresAt ?? 0) - Date.now();
    expect(remainingMs).toBeGreaterThan(55_000);
    expect(remainingMs).toBeLessThanOrEqual(60_000);
  });

  it("getEntry returns null for missing and expired keys", async () => {
    expect(await cache.getEntry("missing")).toBeNull();
    await cache.set("key-1", "token-1", 0);
    expect(await cache.getEntry("key-1")).toBeNull();
  });

  it("del removes an entry reported by getEntry", async () => {
    await cache.set("key-1", "token-1", 60);
    await cache.del("key-1");
    expect(await cache.getEntry("key-1")).toBeNull();
  });

  it("deletes tokens", async () => {
    await cache.set("key-1", "token-1", 60);
    await cache.del("key-1");
    expect(await cache.get("key-1")).toBeNull();
  });

  it("dispose clears the cache", async () => {
    await cache.set("key-1", "token-1", 60);
    cache.dispose();
    expect(await cache.get("key-1")).toBeNull();
  });
});

describe("RedisTokenCache", () => {
  it("buildTokenCacheKey scopes the key by environment", () => {
    expect(buildTokenCacheKey("consumer-key", "sandbox")).toBe(
      "mpesa:token:sandbox:consumer-key",
    );
    expect(buildTokenCacheKey("consumer-key", "production")).toBe(
      "mpesa:token:production:consumer-key",
    );
  });

  it("fails fast by default when redis cannot initialize", async () => {
    const cache = new RedisTokenCache("redis://localhost:1");
    await expect(cache.get("key")).rejects.toBeInstanceOf(Error);
    await expect(cache.set("key", "token", 60)).rejects.toBeInstanceOf(Error);
    await cache.disconnect();
  });

  it("continues cache-disabled only with an explicit init-error hook", async () => {
    const errors: Error[] = [];
    const cache = new RedisTokenCache("redis://localhost:1", {
      onInitError: (error) => errors.push(error),
    });

    expect(await cache.get("key")).toBeNull();
    expect(await cache.getEntry("key")).toBeNull();
    await cache.set("key", "token", 60);
    await cache.del("key");
    expect(errors.length).toBe(1);
    await cache.disconnect();
  });

  it("getEntry reports the entry's remaining lifetime from the Redis TTL", async () => {
    const cache = new RedisTokenCache("redis://localhost:1");
    // The `redis` peer dependency is not installed in tests, so hand the cache a
    // stand-in that answers GET/TTL and check the conversion (seconds → ms).
    let ttl = 90;
    const fake = {
      get: async (key: string) => `token:${key}`,
      ttl: async () => ttl,
    };
    (cache as unknown as { client: typeof fake }).client = fake;

    const entry = await cache.getEntry("k");
    expect(entry?.token).toBe("token:k");
    const remainingMs = (entry?.expiresAt ?? 0) - Date.now();
    expect(remainingMs).toBeGreaterThan(85_000);
    expect(remainingMs).toBeLessThanOrEqual(90_000);

    // A non-positive TTL (-1 no expiry, -2 gone) leaves the lifetime unknown, so
    // the caller must not be handed a guessed window: report a miss.
    ttl = -1;
    expect(await cache.getEntry("k")).toBeNull();
    ttl = -2;
    expect(await cache.getEntry("k")).toBeNull();
  });
});

describe("EncryptedTokenStore", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "token-store-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /**
   * Write the v1 envelope this release has to migrate: key derived by
   * padding/truncating the password to 32 bytes, no version or salt field.
   */
  function writeLegacyFile(
    filePath: string,
    token: string,
    expiresAt: Date,
    password: string,
  ): void {
    const key = Buffer.from(password.padEnd(32, "x").slice(0, 32));
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    let encrypted = cipher.update(token, "utf8", "hex");
    encrypted += cipher.final("hex");
    writeFileSync(
      filePath,
      JSON.stringify({
        token: encrypted,
        expiresAt: expiresAt.toISOString(),
        iv: iv.toString("hex"),
        tag: cipher.getAuthTag().toString("hex"),
      }),
    );
  }

  it("saves and loads a token round-trip", () => {
    const filePath = join(dir, "token.json");
    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    const expiresAt = new Date(Date.now() + 3600_000);
    store.save("my-token", expiresAt);
    const loaded = store.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.token).toBe("my-token");
    expect(loaded!.expiresAt.toISOString()).toBe(expiresAt.toISOString());
  });

  it("returns null when file does not exist", () => {
    const store = new EncryptedTokenStore({
      filePath: join(dir, "missing.json"),
      encryptionKey: "secret-key",
    });
    expect(store.load()).toBeNull();
  });

  it("returns null on corrupted data", () => {
    const filePath = join(dir, "corrupt.json");
    writeFileSync(filePath, "not-json");
    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    expect(store.load()).toBeNull();
  });

  it("clear removes the persisted token file", () => {
    const filePath = join(dir, "token.json");
    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    store.save("my-token", new Date(Date.now() + 3600_000));
    store.clear();
    expect(existsSync(filePath)).toBe(false);
    expect(store.load()).toBeNull();
  });

  it("clear does not throw when file missing", () => {
    const store = new EncryptedTokenStore({
      filePath: join(dir, "missing.json"),
      encryptionKey: "secret-key",
    });
    expect(() => store.clear()).not.toThrow();
  });

  it("migrates a legacy file to v2 on read", () => {
    const filePath = join(dir, "token.json");
    const expiresAt = new Date(Date.now() + 3600_000);
    writeLegacyFile(filePath, "legacy-token", expiresAt, "secret-key");
    const original = readFileSync(filePath, "utf8");
    expect(JSON.parse(original).version).toBeUndefined();

    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    expect(store.load()).toStrictEqual({ token: "legacy-token", expiresAt });

    const rewritten = JSON.parse(readFileSync(filePath, "utf8"));
    expect(rewritten.version).toBe(2);
    expect(rewritten.salt).toBeDefined();
    // Still readable through the v2 path...
    expect(store.load()).toStrictEqual({ token: "legacy-token", expiresAt });
    // ...and no longer readable with the weak v1 derivation.
    const weakKey = Buffer.from("secret-key".padEnd(32, "x").slice(0, 32));
    const decipher = createDecipheriv("aes-256-gcm", weakKey, Buffer.from(rewritten.iv, "hex"));
    decipher.setAuthTag(Buffer.from(rewritten.tag, "hex"));
    expect(() => {
      decipher.update(rewritten.token, "hex", "utf8");
      decipher.final("utf8");
    }).toThrow();
  });

  posixIt("keeps a v1 backup when migrating", () => {
    const filePath = join(dir, "token.json");
    writeLegacyFile(filePath, "legacy-token", new Date(Date.now() + 3600_000), "secret-key");
    const original = readFileSync(filePath, "utf8");

    new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" }).load();

    const backupPath = `${filePath}.v1.bak`;
    expect(readFileSync(backupPath, "utf8")).toBe(original);
    expect(statSync(backupPath).mode & 0o777).toBe(0o600);
  });

  it("leaves a legacy file alone when the password is wrong", () => {
    const filePath = join(dir, "token.json");
    writeLegacyFile(filePath, "legacy-token", new Date(), "the-real-key");
    const original = readFileSync(filePath, "utf8");

    const store = new EncryptedTokenStore({ filePath, encryptionKey: "wrong-key" });
    expect(store.load()).toBeNull();
    // A failed read must not migrate (or damage) the file.
    expect(readFileSync(filePath, "utf8")).toBe(original);
    expect(existsSync(`${filePath}.v1.bak`)).toBe(false);
  });

  it("finishes the migration when a v1 backup already exists", () => {
    const filePath = join(dir, "token.json");
    writeLegacyFile(filePath, "legacy-token", new Date(Date.now() + 3600_000), "secret-key");
    const backupPath = `${filePath}.v1.bak`;
    writeFileSync(backupPath, "previous backup", { mode: 0o600 });

    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    expect(store.load()!.token).toBe("legacy-token");

    const rewritten = JSON.parse(readFileSync(filePath, "utf8"));
    // A backup that already existed must not stop the rewrite.
    expect(rewritten.version).toBe(2);
    expect(rewritten.salt).toBeTruthy();
    // ...and the existing backup is never replaced.
    expect(readFileSync(backupPath, "utf8")).toBe("previous backup");
  });

  posixIt("still migrates when the backup write fails with EEXIST", () => {
    const filePath = join(dir, "token.json");
    writeLegacyFile(filePath, "legacy-token", new Date(Date.now() + 3600_000), "secret-key");
    // A dangling symlink is invisible to existsSync but makes the exclusive
    // backup write fail with EEXIST — the same shape as a backup appearing
    // between the check and the write.
    const backupPath = `${filePath}.v1.bak`;
    symlinkSync(join(dir, "absent"), backupPath);

    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    expect(store.load()!.token).toBe("legacy-token");

    // The rewrite must not be skipped as a failed migration.
    const rewritten = JSON.parse(readFileSync(filePath, "utf8"));
    expect(rewritten.version).toBe(2);
    expect(rewritten.salt).toBeTruthy();
    // Whatever is already at the backup path is left untouched.
    expect(lstatSync(backupPath).isSymbolicLink()).toBe(true);
  });

  it("clear removes the v1 backup as well as the token file", () => {
    const filePath = join(dir, "token.json");
    const backupPath = `${filePath}.v1.bak`;
    writeLegacyFile(filePath, "legacy-token", new Date(Date.now() + 3600_000), "secret-key");
    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    expect(store.load()!.token).toBe("legacy-token");
    expect(existsSync(backupPath)).toBe(true);

    store.clear();

    // Deleting the token must delete every copy of it: the backup holds the same
    // token under the weaker v1 derivation.
    expect(existsSync(filePath)).toBe(false);
    expect(existsSync(backupPath)).toBe(false);
    expect(store.load()).toBeNull();
  });

  posixIt("replaces the token file instead of rewriting it in place", () => {
    const filePath = join(dir, "token.json");
    const store = new EncryptedTokenStore({ filePath, encryptionKey: "secret-key" });
    const expiresAt = new Date(Date.now() + 3600_000);
    store.save("first-token", expiresAt);
    const original = readFileSync(filePath, "utf8");

    // A hard link pins the first file's inode: rewriting it in place would change
    // what the link sees, while an atomic replace leaves the old file untouched.
    const linked = join(dir, "first-token.json");
    linkSync(filePath, linked);

    store.save("second-token", expiresAt);

    expect(readFileSync(linked, "utf8")).toBe(original);
    expect(store.load()).toStrictEqual({ token: "second-token", expiresAt });
    expect(statSync(filePath).mode & 0o777).toBe(0o600);
    // The temp file is renamed into place, so a crash leaves no debris behind.
    expect(readdirSync(dir).sort()).toStrictEqual(["first-token.json", "token.json"]);
  });
});

describe("createHealthCheck", () => {
  it("returns canonical healthy payload when token acquisition succeeds", async () => {
    const client = {
      getAccessToken: vi.fn().mockResolvedValue("token"),
      getConfig: () => ({ environment: "sandbox" }),
    } as unknown as MpesaApiClient;
    const result = await createHealthCheck(client);
    expect(result.status).toBe("healthy");
    expect(result.tokenOk).toBe(true);
    expect(result.environment).toBe("sandbox");
    expect(result.runtime).toEqual({ name: "node", version: expect.any(String) });
    expect(typeof result.checkedAt).toBe("string");
    expect(Object.keys(result).sort()).toEqual([
      "checkedAt",
      "environment",
      "runtime",
      "status",
      "tokenOk",
    ]);
  });

  it("returns degraded when token acquisition fails", async () => {
    const client = {
      getAccessToken: vi.fn().mockRejectedValue(new Error("auth failed")),
      getConfig: () => ({ environment: "production" }),
    } as unknown as MpesaApiClient;
    const result = await createHealthCheck(client);
    expect(result.status).toBe("degraded");
    expect(result.tokenOk).toBe(false);
    expect(result.environment).toBe("production");
  });
});

describe("MetricsCollectors", () => {
  it("NoopMetricsCollector does nothing without throwing", () => {
    const collector = new NoopMetricsCollector();
    expect(() => {
      collector.incrementCounter("x");
      collector.observeHistogram("x", 1);
      collector.setGauge("x", 1);
    }).not.toThrow();
  });

  it("PrometheusMetricsCollector increments counters", () => {
    const collector = new PrometheusMetricsCollector({ prefix: "test_" });
    collector.incrementCounter("requests_total", { operation: "stk", environment: "sandbox", status_code: "200" });
    collector.incrementCounter("requests_success_total", { operation: "stk", environment: "sandbox" });
    collector.incrementCounter("requests_failed_total", { operation: "stk", environment: "sandbox", error_code: "500" });
    collector.observeHistogram("request_duration_seconds", 0.5, { operation: "stk", environment: "sandbox" });
    collector.setGauge("circuit_breaker_state", 1, { service: "stk" });
    expect(collector.getContentType()).toContain("text/plain");
  });

  it("PrometheusMetricsCollector ignores unknown metric names", () => {
    const collector = new PrometheusMetricsCollector();
    expect(() => collector.incrementCounter("unknown_metric")).not.toThrow();
  });

  it("createMpesaMetrics wires the collector", () => {
    const collector = new NoopMetricsCollector();
    const metrics = createMpesaMetrics(collector);
    expect(metrics.requestsTotal).toBe(collector);
    expect(metrics.requestDuration).toBe(collector);
    expect(metrics.errorsTotal).toBe(collector);
    expect(metrics.tokenRefreshes).toBe(collector);
    expect(metrics.circuitBreakerState).toBe(collector);
  });

  it("createMpesaMetrics defaults to NoopMetricsCollector", () => {
    const metrics = createMpesaMetrics();
    expect(metrics.requestsTotal).toBeInstanceOf(NoopMetricsCollector);
  });
});

describe("executeBatch", () => {
  it("executes POST and GET requests in chunks", async () => {
    const post = vi.fn().mockResolvedValue({ ok: true });
    const get = vi.fn().mockResolvedValue({ ok: true });
    const client = { post, get } as unknown as MpesaApiClient;
    const results = await executeBatch(client, [
      { method: "POST", url: "/a", data: { x: 1 } },
      { method: "GET", url: "/b" },
      { method: "POST", url: "/c", data: { y: 2 } },
    ], 2);
    expect(results).toHaveLength(3);
    expect(post).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("AuditLogger", () => {
  it("createAuditLogger wraps a logger and adds audit method", () => {
    const info = vi.fn();
    const logger = { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() };
    const audit = createAuditLogger(logger);
    audit.audit("payment.created", { amount: 100 });
    expect(info).toHaveBeenCalledWith(
      "[AUDIT] payment.created",
      expect.objectContaining({ audit: true, audit_event: "payment.created" }),
    );
  });

  it("auditLog logs an audit event", () => {
    const info = vi.fn();
    const logger = { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() };
    auditLog(logger, "payment.created", { amount: 100 });
    expect(info).toHaveBeenCalledWith(
      "[AUDIT] payment.created",
      expect.objectContaining({ audit: true }),
    );
  });
});

describe("RateLimiters", () => {
  it("TokenBucketRateLimiter allows burst then blocks", () => {
    const limiter = new TokenBucketRateLimiter({ tokensPerSecond: 1, burstSize: 2 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it("TokenBucketRateLimiter refills over time", async () => {
    // tokensPerSecond: 10 (a token refills every 100ms) so the two immediate
    // tryAcquire calls are deterministic regardless of machine load — with
    // tokensPerSecond: 1000 the bucket refills after ~1ms, which races with
    // the second assertion on loaded CI runners.
    const limiter = new TokenBucketRateLimiter({ tokensPerSecond: 10, burstSize: 1 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
    await new Promise((r) => setTimeout(r, 1100));
    expect(limiter.tryAcquire()).toBe(true);
  });

  it("TokenBucketRateLimiter acquire waits for tokens", async () => {
    const limiter = new TokenBucketRateLimiter({ tokensPerSecond: 10, burstSize: 1 });
    limiter.tryAcquire();
    const start = Date.now();
    await limiter.acquire();
    expect(Date.now() - start).toBeGreaterThanOrEqual(90);
  });

  it("NoopRateLimiter always allows", async () => {
    const limiter = new NoopRateLimiter();
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.available()).toBe(Infinity);
    await expect(limiter.acquire()).resolves.toBeUndefined();
  });

  it("EndpointRateLimiterRouter routes by endpoint prefix", () => {
    const router = new EndpointRateLimiterRouter({
      tokensPerSecond: 1,
      burstSize: 1,
      endpointOverrides: {
        "/mpesa/stkpush": { tokensPerSecond: 10, burstSize: 10 },
      },
    });
    expect(router.tryAcquire("/mpesa/stkpush/v1/processrequest")).toBe(true);
    expect(router.tryAcquire("/mpesa/stkpush/v1/processrequest")).toBe(true);
    expect(router.tryAcquire("/other")).toBe(true);
    expect(router.tryAcquire("/other")).toBe(false);
  });

  it("EndpointRateLimiterRouter matches full URLs to path overrides", () => {
    const router = new EndpointRateLimiterRouter({
      tokensPerSecond: 1,
      burstSize: 1,
      endpointOverrides: {
        "/mpesa/stkpush": { tokensPerSecond: 10, burstSize: 10 },
      },
    });
    // The override matches regardless of the environment host in the URL.
    expect(
      router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(true);
    expect(
      router.tryAcquire("https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(true);
    // Unmatched endpoints still fall through to the (small) default bucket.
    expect(router.tryAcquire("https://api.safaricom.co.ke/other")).toBe(true);
    expect(router.tryAcquire("https://api.safaricom.co.ke/other")).toBe(false);
  });

  it("normalizeEndpointKey normalizes URLs", () => {
    expect(normalizeEndpointKey("https://api.safaricom.co.ke/mpesa/")).toBe(
      "api.safaricom.co.ke/mpesa",
    );
  });

  it("EndpointRateLimiterRouter scopes host-qualified overrides to their origin", () => {
    const router = new EndpointRateLimiterRouter({
      tokensPerSecond: 1,
      burstSize: 1,
      endpointOverrides: {
        "api.safaricom.co.ke/mpesa/stkpush": { tokensPerSecond: 10, burstSize: 10 },
      },
    });
    // Same origin: the override's larger bucket applies.
    expect(
      router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(true);
    expect(
      router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(true);
    // Same path on a different origin: falls through to the default bucket.
    expect(
      router.tryAcquire("https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(true);
    expect(
      router.tryAcquire("https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest"),
    ).toBe(false);
  });

  it("EndpointRateLimiterRouter matches on segment boundaries, not raw prefixes", () => {
    const router = new EndpointRateLimiterRouter({
      tokensPerSecond: 1,
      burstSize: 1,
      endpointOverrides: {
        "/mpesa/stkpush": { tokensPerSecond: 10, burstSize: 10 },
      },
    });
    // The sibling STK Push Query endpoint must not inherit the STK Push override.
    expect(router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query")).toBe(
      true,
    );
    expect(router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query")).toBe(
      false,
    );
    // The STK Push path itself still uses the override's larger bucket.
    expect(router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest")).toBe(
      true,
    );
    expect(router.tryAcquire("https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest")).toBe(
      true,
    );
  });

  it("EndpointRateLimiterRouter prefers the most specific override", () => {
    const router = new EndpointRateLimiterRouter({
      tokensPerSecond: 1,
      burstSize: 1,
      endpointOverrides: {
        "/mpesa": { tokensPerSecond: 10, burstSize: 10 },
        "/mpesa/stkpush": { tokensPerSecond: 10, burstSize: 2 },
      },
    });
    // "/mpesa/stkpush" (burst 2) wins over the broader "/mpesa" (burst 10),
    // independent of declaration order.
    expect(router.tryAcquire("/mpesa/stkpush/v1/processrequest")).toBe(true);
    expect(router.tryAcquire("/mpesa/stkpush/v1/processrequest")).toBe(true);
    expect(router.tryAcquire("/mpesa/stkpush/v1/processrequest")).toBe(false);
  });
});

describe("StructuredLogger", () => {
  it("logs at or above min level", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = new StructuredLogger({ minLevel: "INFO" });
    logger.info("hello");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("hello"));
    spy.mockRestore();
  });

  it("filters below min level", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = new StructuredLogger({ minLevel: "WARN" });
    logger.info("should-not-log");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("logs errors to console.error", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logger = new StructuredLogger();
    logger.error("boom");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("boom"));
    spy.mockRestore();
  });

  it("logs warnings to console.warn", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const logger = new StructuredLogger();
    logger.warn("careful");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("careful"));
    spy.mockRestore();
  });

  it("logs debug to console.debug", () => {
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const logger = new StructuredLogger({ minLevel: "DEBUG" });
    logger.debug("verbose");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("verbose"));
    spy.mockRestore();
  });

  it("child creates a namespaced logger", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = new StructuredLogger({ service: "parent" });
    const child = logger.child("child");
    child.info("msg");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("parent.child"));
    spy.mockRestore();
  });

  it("child respects parent's minimum level", () => {
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = new StructuredLogger({ minLevel: "INFO" });
    const child = logger.child("child");
    child.debug("debug message");
    child.info("info message");
    expect(debugSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("info message"));
    debugSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("prettyPrint formats with indentation", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = new StructuredLogger({ prettyPrint: true });
    logger.info("pretty");
    expect(spy).toHaveBeenCalledWith(expect.stringContaining("\n"));
    spy.mockRestore();
  });
});

describe("getCertificate", () => {
  it("returns sandbox certificate", () => {
    const cert = getCertificate("sandbox");
    expect(cert).toContain("BEGIN CERTIFICATE");
  });

  it("returns production certificate", () => {
    const cert = getCertificate("production");
    expect(cert).toContain("BEGIN CERTIFICATE");
  });
});

describe("generateSecurityCredential", () => {
  it("fails fast on the expired vendored certificates (FR-23/AC-28)", () => {
    // The bundled certificates are expired; generating a credential must throw
    // with an actionable message instead of emitting an unusable value.
    for (const environment of ["sandbox", "production"] as const) {
      expect(() =>
        generateSecurityCredential("Safaricom123!!", getCertificate(environment)),
      ).toThrow(ValidationError);
      expect(() =>
        generateSecurityCredential("Safaricom123!!", getCertificate(environment)),
      ).toThrow(/expired/);
      expect(() =>
        generateSecurityCredential("Safaricom123!!", getCertificate(environment)),
      ).toThrow(/docs\/security\/certificate-provenance\.md/);
    }
  });
});

describe("CircuitBreaker", () => {
  it("calls the function when closed", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, successThreshold: 1, timeoutMs: 1000 });
    const result = await breaker.call(async () => "ok");
    expect(result).toBe("ok");
    expect(breaker.getState()).toBe("closed");
  });

  it("opens after failure threshold", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, successThreshold: 1, timeoutMs: 1000 });
    await expect(breaker.call(async () => { throw new Error("fail"); })).rejects.toThrow("fail");
    await expect(breaker.call(async () => { throw new Error("fail"); })).rejects.toThrow("fail");
    expect(breaker.getState()).toBe("open");
    await expect(breaker.call(async () => "ok")).rejects.toThrow("Circuit breaker is open");
  });

  it("transitions to half-open after timeout", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 1, timeoutMs: 10 });
    await expect(breaker.call(async () => { throw new Error("fail"); })).rejects.toThrow();
    expect(breaker.getState()).toBe("open");
    await new Promise((r) => setTimeout(r, 20));
    expect(breaker.getState()).toBe("half-open");
  });

  it("resets to closed after success in half-open", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 1, timeoutMs: 10 });
    await expect(breaker.call(async () => { throw new Error("fail"); })).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    await breaker.call(async () => "ok");
    expect(breaker.getState()).toBe("closed");
  });

  it("does not count repeated 4xx validation errors", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, successThreshold: 1, timeoutMs: 1000 });
    const fail = async () => {
      throw new ValidationError("Invalid account number", { statusCode: 400 });
    };

    for (let i = 0; i < 5; i++) {
      await expect(breaker.call(fail)).rejects.toThrow("Invalid account number");
    }

    // Legitimate user errors must not take the whole client down.
    expect(breaker.getState()).toBe("closed");
    await expect(breaker.call(async () => "ok")).resolves.toBe("ok");
  });

  it("does not count repeated authentication errors", async () => {
    for (const error of [
      new AuthenticationError("Bad credentials", { statusCode: 401 }),
      new MpesaAPIError("Forbidden", { statusCode: 403 }),
    ]) {
      const breaker = new CircuitBreaker({ failureThreshold: 2, successThreshold: 1, timeoutMs: 1000 });

      for (let i = 0; i < 3; i++) {
        await expect(breaker.call(async () => { throw error; })).rejects.toThrow();
      }

      expect(breaker.getState()).toBe("closed");
    }
  });

  it("opens on repeated 5xx errors", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, successThreshold: 1, timeoutMs: 1000 });
    const fail = async () => {
      throw new MpesaAPIError("Upstream failure", { statusCode: 503 });
    };

    await expect(breaker.call(fail)).rejects.toThrow("Upstream failure");
    await expect(breaker.call(fail)).rejects.toThrow("Upstream failure");

    expect(breaker.getState()).toBe("open");
  });

  it("counts rate limits and network/timeout failures", async () => {
    for (const error of [
      new RateLimitError("Too many requests", { statusCode: 429 }),
      new APIConnectionError("socket hang up"),
      new TimeoutError("timed out"),
    ]) {
      const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 1, timeoutMs: 1000 });
      await expect(breaker.call(async () => { throw error; })).rejects.toThrow();
      expect(breaker.getState()).toBe("open");
    }
  });

  it("counts an M-Pesa error with no HTTP status", async () => {
    // No status means no response was ever received, e.g. a dropped socket.
    const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 1, timeoutMs: 1000 });
    await expect(
      breaker.call(async () => { throw new MpesaAPIError("never got a response"); }),
    ).rejects.toThrow("never got a response");
    expect(breaker.getState()).toBe("open");
  });

  it("counts transport failures the mapping reports without a status", async () => {
    for (const code of ["ECONNRESET", "EHOSTUNREACH", "EAI_AGAIN"]) {
      const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 1, timeoutMs: 1000 });
      const transport = Object.assign(new Error("socket hang up"), {
        isAxiosError: true,
        code,
        config: { headers: {} },
        toJSON: () => ({}),
      });

      await expect(
        breaker.call(async () => { throw mapAxiosError(transport as never); }),
      ).rejects.toThrow();
      expect(breaker.getState()).toBe("open");
    }
  });

  it("reopens a half-open breaker and requires a fresh run of successes", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, successThreshold: 2, timeoutMs: 50 });

    await expect(
      breaker.call(async () => { throw new MpesaAPIError("down", { statusCode: 500 }); }),
    ).rejects.toThrow("down");
    expect(breaker.getState()).toBe("open");

    // Probe the half-open window: one success is not enough to close.
    await new Promise((r) => setTimeout(r, 60));
    await breaker.call(async () => "probe-1");
    expect(breaker.getState()).toBe("half-open");

    // A failure reopens it, and the earlier probe success must not be remembered.
    await expect(
      breaker.call(async () => { throw new MpesaAPIError("still down", { statusCode: 500 }); }),
    ).rejects.toThrow("still down");
    expect(breaker.getState()).toBe("open");

    await new Promise((r) => setTimeout(r, 60));
    await breaker.call(async () => "probe-2");
    expect(breaker.getState()).toBe("half-open");
    await breaker.call(async () => "probe-3");
    expect(breaker.getState()).toBe("closed");
  });
});

describe("Idempotency", () => {
  it("InMemoryIdempotencyStore stores and retrieves", async () => {
    const store = new InMemoryIdempotencyStore();
    await store.set("key-1", { data: 1 }, 60_000);
    expect(await store.get("key-1")).toEqual({ data: 1 });
    store.dispose();
  });

  it("InMemoryIdempotencyStore returns null for missing", async () => {
    const store = new InMemoryIdempotencyStore();
    expect(await store.get("missing")).toBeNull();
    store.dispose();
  });

  it("InMemoryIdempotencyStore expires entries", async () => {
    const store = new InMemoryIdempotencyStore();
    await store.set("key-1", { data: 1 }, -1);
    expect(await store.get("key-1")).toBeNull();
    store.dispose();
  });

  it("generateIdempotencyKey is deterministic", () => {
    const key1 = generateIdempotencyKey("POST", "/mpesa/stkpush", { amount: 100 });
    const key2 = generateIdempotencyKey("POST", "/mpesa/stkpush", { amount: 100 });
    expect(key1).toBe(key2);
    expect(key1).toMatch(/^mpesa-idem-/);
  });

  it("generateIdempotencyKey differs for different bodies", () => {
    const key1 = generateIdempotencyKey("POST", "/mpesa/stkpush", { amount: 100 });
    const key2 = generateIdempotencyKey("POST", "/mpesa/stkpush", { amount: 200 });
    expect(key1).not.toBe(key2);
  });
});

describe("mapAxiosError", () => {
  it("reports the request ID the SDK sent when the response body carries none", () => {
    // A transport failure has no response body, so the only request ID left is
    // the header the client stamped on the outgoing request.
    const transport = Object.assign(new Error("connection refused"), {
      isAxiosError: true,
      code: "ECONNREFUSED",
      config: { headers: { "X-Request-ID": "mpesa-abc" } },
      toJSON: () => ({}),
    });

    const mapped = mapAxiosError(transport as never);

    expect(mapped).toBeInstanceOf(APIConnectionError);
    expect((mapped as APIConnectionError).requestId).toBe("mpesa-abc");
  });

  it("prefers the request ID in the response body over the header", () => {
    const rejected = Object.assign(new Error("bad request"), {
      isAxiosError: true,
      code: "ERR_BAD_REQUEST",
      config: { headers: { "X-Request-ID": "mpesa-abc" } },
      response: { status: 400, data: { requestId: "body-id" } },
      toJSON: () => ({}),
    });

    const mapped = mapAxiosError(rejected as never);

    expect((mapped as MpesaAPIError).requestId).toBe("body-id");
  });
});

describe("Tracing", () => {
  it("NoopTracer returns NoopSpan", () => {
    const tracer = new NoopTracer();
    const span = tracer.startSpan("test");
    expect(span).toBeInstanceOf(NoopSpan);
    expect(() => {
      span.end();
      span.setAttribute("k", "v");
      span.addEvent("e");
      span.recordException(new Error("x"));
      span.setStatus("error", "msg");
    }).not.toThrow();
  });

  it("OpenTelemetryTracer starts spans", () => {
    const tracer = new OpenTelemetryTracer("test", "1.0.0");
    const span = tracer.startSpan("op");
    expect(span).toBeDefined();
    span.end();
  });

  it("createTracer returns an OpenTelemetryTracer", () => {
    expect(createTracer()).toBeInstanceOf(OpenTelemetryTracer);
  });

  it("withSpan returns the result", async () => {
    const tracer = new NoopTracer();
    expect(await withSpan(tracer, "op", async () => 42)).toBe(42);
  });

  it("withSpan rethrows errors", async () => {
    const tracer = new NoopTracer();
    await expect(
      withSpan(tracer, "op", async () => { throw new Error("boom"); }),
    ).rejects.toThrow("boom");
  });

  it("withSpanSync returns the result", async () => {
    const tracer = new NoopTracer();
    expect(await withSpanSync(tracer, "op", () => 42)).toBe(42);
  });

  it("withSpanSync rethrows errors", async () => {
    const tracer = new NoopTracer();
    await expect(
      withSpanSync(tracer, "op", () => { throw new Error("boom"); }),
    ).rejects.toThrow("boom");
  });
});