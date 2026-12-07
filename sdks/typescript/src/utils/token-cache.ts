/**
 * A cached token together with the instant it must no longer be used. Entries
 * are written with `ttlSec = tokenLifetime - SHARED_TOKEN_CACHE_FALLBACK_TTL_MS`,
 * so a live entry always has at least that margin left.
 */
export interface SharedTokenCacheEntry {
  token: string;
  /** Epoch milliseconds after which the entry must be treated as absent. */
  expiresAt: number;
}

/**
 * Lifetime assumed for a cache hit when the cache cannot report its own expiry
 * (it does not implement {@link SharedTokenCache.getEntry}). Because entries are
 * written with a 60 s margin ahead of the token, a live entry proves the token
 * is still good for at least this long.
 */
export const SHARED_TOKEN_CACHE_FALLBACK_TTL_MS = 60_000;

export interface SharedTokenCache {
  get(key: string): Promise<string | null>;
  /**
   * Optional richer read: like `get`, but also reports when the entry expires,
   * so a hit propagates the true remaining lifetime instead of an assumed one.
   */
  getEntry?(key: string): Promise<SharedTokenCacheEntry | null>;
  set(key: string, token: string, ttlSec: number): Promise<void>;
  del?(key: string): Promise<void>;
}

export class InMemorySharedTokenCache implements SharedTokenCache {
  private cache = new Map<string, { token: string; expiresAt: number }>();
  private cleanupTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);
  }

  async get(key: string): Promise<string | null> {
    return (await this.getEntry(key))?.token ?? null;
  }

  async getEntry(key: string): Promise<SharedTokenCacheEntry | null> {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return { token: entry.token, expiresAt: entry.expiresAt };
  }

  async set(key: string, token: string, ttlSec: number): Promise<void> {
    this.cache.set(key, { token, expiresAt: Date.now() + ttlSec * 1000 });
  }

  async del(key: string): Promise<void> {
    this.cache.delete(key);
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (now >= entry.expiresAt) this.cache.delete(key);
    }
  }

  dispose(): void {
    clearInterval(this.cleanupTimer);
    this.cache.clear();
  }
}

export interface RedisTokenCacheOptions {
  /**
   * Explicit opt-in to continue with the cache disabled when Redis cannot
   * initialize (FR-25, AC-30). Receives the init error so the caller can emit
   * a warning. Without this hook an initialized cache that cannot connect
   * fails fast on first use instead of silently degrading.
   */
  onInitError?: (error: Error) => void;
}

export class RedisTokenCache implements SharedTokenCache {
  private client: import("redis").RedisClientType | null = null;
  private readonly clientPromise: Promise<import("redis").RedisClientType | null>;
  private initError: Error | null = null;
  private readonly onInitError?: (error: Error) => void;

  constructor(url: string, options: RedisTokenCacheOptions = {}) {
    this.onInitError = options.onInitError;
    this.clientPromise = this.init(url);
  }

  private async init(url: string): Promise<import("redis").RedisClientType | null> {
    try {
      const { createClient } = await import("redis");
      const client = createClient({ url }) as import("redis").RedisClientType;
      await client.connect();
      this.client = client;
      return client;
    } catch (error) {
      this.initError =
        error instanceof Error ? error : new Error("Redis token cache initialization failed");
      // An explicit warning hook is the only way to opt out of fail-fast.
      this.onInitError?.(this.initError);
      return null;
    }
  }

  /**
   * Resolve the connected client. Fails fast when initialization failed and the
   * caller did not opt into cache-disabled continuation; otherwise returns null
   * so every operation degrades to a cache miss/no-op.
   */
  private async connected(): Promise<import("redis").RedisClientType | null> {
    if (this.client) return this.client;
    const client = await this.clientPromise;
    if (client) {
      this.client = client;
      return client;
    }
    if (!this.onInitError && this.initError) {
      throw this.initError;
    }
    return null;
  }

  async get(key: string): Promise<string | null> {
    const client = await this.connected();
    if (!client) return null;
    try {
      return await client.get(key);
    } catch {
      return null;
    }
  }

  async getEntry(key: string): Promise<SharedTokenCacheEntry | null> {
    const client = await this.connected();
    if (!client) return null;
    try {
      const token = await client.get(key);
      if (token === null) return null;
      const ttl = await client.ttl(key);
      // A non-positive TTL (-1 no expiry, -2 gone, 0 about to expire) says
      // nothing about how long a foreign writer's value stays usable, so do not
      // guess: report a miss and let the caller refetch.
      if (ttl <= 0) return null;
      return { token, expiresAt: Date.now() + ttl * 1000 };
    } catch {
      return null;
    }
  }

  async set(key: string, token: string, ttlSec: number): Promise<void> {
    const client = await this.connected();
    if (!client) return;
    try {
      await client.set(key, token, { EX: ttlSec });
    } catch { /* ignore */ }
  }

  async del(key: string): Promise<void> {
    const client = await this.connected();
    if (!client) return;
    try {
      await client.del(key);
    } catch { /* ignore */ }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      try { await this.client.quit(); } catch { /* ignore */ }
    }
  }
}

export function buildTokenCacheKey(consumerKey: string, environment?: string): string {
  const env = environment || process.env.MPESA_ENVIRONMENT || "sandbox";
  return `mpesa:token:${env}:${consumerKey}`;
}
