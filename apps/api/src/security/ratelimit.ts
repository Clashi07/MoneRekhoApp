import { Redis } from "ioredis";

export type RateResult = { allowed: boolean; remaining: number; retryAfterSec: number };

export interface RateLimiter {
  /** Fixed-window counter: at most `limit` hits per `windowSec` for `key`. */
  hit(key: string, limit: number, windowSec: number): Promise<RateResult>;
  /** Read-only: has `key` already used up `limit` hits in the current window? Does not count. */
  peek(key: string, limit: number): Promise<boolean>;
  close(): Promise<void>;
}

/** Single-process limiter (dev/tests, or one instance). Use Redis when running more than one process. */
export class MemoryRateLimiter implements RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  async hit(key: string, limit: number, windowSec: number): Promise<RateResult> {
    const now = Date.now();
    let w = this.windows.get(key);
    if (!w || w.resetAt <= now) {
      w = { count: 0, resetAt: now + windowSec * 1000 };
      this.windows.set(key, w);
      if (this.windows.size > 50_000) for (const [k, v] of this.windows) if (v.resetAt <= now) this.windows.delete(k);
    }
    w.count++;
    return {
      allowed: w.count <= limit,
      remaining: Math.max(0, limit - w.count),
      retryAfterSec: Math.max(1, Math.ceil((w.resetAt - now) / 1000)),
    };
  }
  async peek(key: string, limit: number) {
    const w = this.windows.get(key);
    return !!w && w.resetAt > Date.now() && w.count >= limit;
  }
  async close() {}
}

export class RedisRateLimiter implements RateLimiter {
  constructor(private redis: Redis) {}

  async hit(key: string, limit: number, windowSec: number): Promise<RateResult> {
    const k = `rl:${key}`;
    const count = await this.redis.incr(k);
    if (count === 1) await this.redis.expire(k, windowSec);
    const ttl = await this.redis.ttl(k);
    if (ttl < 0) await this.redis.expire(k, windowSec); // never leave a key without expiry
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), retryAfterSec: Math.max(1, ttl) };
  }
  async peek(key: string, limit: number) {
    return Number((await this.redis.get(`rl:${key}`)) ?? 0) >= limit;
  }
  async close() {
    this.redis.disconnect();
  }
}

export function createRateLimiter(redisUrl?: string): RateLimiter {
  return redisUrl ? new RedisRateLimiter(new Redis(redisUrl, { maxRetriesPerRequest: 2 })) : new MemoryRateLimiter();
}
