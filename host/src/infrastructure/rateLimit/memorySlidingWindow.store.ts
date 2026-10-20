/**
 * Per-instance sliding-window-log limiter. Same algorithm as the Redis Lua
 * script; used as the fallback when Redis is unavailable and in tests.
 *
 * Memory is bounded: expired buckets are swept periodically and the number of
 * tracked keys is capped (oldest buckets are evicted first).
 */
import type { RateLimitDecision, RateLimitRule, RateLimitStore } from '../../application/ports/rateLimit.port.js';

export interface MemoryStoreOptions {
  readonly maxKeys?: number;
  readonly sweepIntervalMs?: number;
  readonly now?: () => number;
}

export class MemorySlidingWindowStore implements RateLimitStore {
  private readonly buckets = new Map<string, { hits: number[]; windowMs: number }>();
  private readonly maxKeys: number;
  private readonly now: () => number;
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(options: MemoryStoreOptions = {}) {
    this.maxKeys = options.maxKeys ?? 50_000;
    this.now = options.now ?? Date.now;
    this.sweepTimer = setInterval(() => this.sweep(), options.sweepIntervalMs ?? 60_000);
    this.sweepTimer.unref();
  }

  async consume(rule: RateLimitRule): Promise<RateLimitDecision> {
    const now = this.now();
    const bucket = this.buckets.get(rule.key) ?? { hits: [], windowMs: rule.windowMs };
    bucket.windowMs = rule.windowMs;

    const cutoff = now - rule.windowMs;
    let firstLive = 0;
    while (firstLive < bucket.hits.length && (bucket.hits[firstLive] ?? 0) <= cutoff) firstLive += 1;
    if (firstLive > 0) bucket.hits.splice(0, firstLive);

    // Re-insert to keep Map insertion order ≈ recency for eviction.
    this.buckets.delete(rule.key);
    this.buckets.set(rule.key, bucket);
    this.evictIfNeeded();

    const oldest = bucket.hits[0];
    if (bucket.hits.length < rule.limit) {
      bucket.hits.push(now);
      return {
        allowed: true,
        limit: rule.limit,
        remaining: rule.limit - bucket.hits.length,
        resetMs: (oldest ?? now) + rule.windowMs - now,
        degraded: true,
      };
    }
    return {
      allowed: false,
      limit: rule.limit,
      remaining: 0,
      resetMs: Math.max(0, (oldest ?? now) + rule.windowMs - now),
      degraded: true,
    };
  }

  size(): number {
    return this.buckets.size;
  }

  dispose(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }

  private evictIfNeeded(): void {
    while (this.buckets.size > this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) return;
      this.buckets.delete(oldestKey);
    }
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, bucket] of this.buckets) {
      const newest = bucket.hits[bucket.hits.length - 1];
      if (newest === undefined || newest <= now - bucket.windowMs) this.buckets.delete(key);
    }
  }
}
