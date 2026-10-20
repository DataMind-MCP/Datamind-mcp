/**
 * Distributed sliding-window-log rate limiter backed by a Redis sorted set.
 *
 * The whole check-and-increment runs inside one Lua script, so it is atomic
 * across every Node instance (no read-modify-write race), and it uses the
 * Redis server clock (TIME) so instances with skewed clocks agree.
 */
import { randomUUID } from 'node:crypto';
import type { Redis, Result } from 'ioredis';
import type { RateLimitDecision, RateLimitRule, RateLimitStore } from '../../application/ports/rateLimit.port.js';

/*
 * KEYS[1] = bucket key
 * ARGV[1] = window size in ms, ARGV[2] = limit, ARGV[3] = unique member suffix
 * Returns { allowed (1|0), remaining, resetMs }
 */
export const SLIDING_WINDOW_LUA = `
local key    = KEYS[1]
local window = tonumber(ARGV[1])
local limit  = tonumber(ARGV[2])
local t      = redis.call('TIME')
local now    = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count < limit then
  redis.call('ZADD', key, now, now .. '-' .. ARGV[3])
  redis.call('PEXPIRE', key, window)
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return { 1, limit - count - 1, tonumber(oldest[2]) + window - now }
end

local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local reset = window
if oldest[2] then reset = tonumber(oldest[2]) + window - now end
return { 0, 0, reset }
`;

declare module 'ioredis' {
  interface RedisCommander<Context> {
    dmSlidingWindow(
      key: string,
      windowMs: number,
      limit: number,
      member: string,
    ): Result<[number, number, number], Context>;
  }
}

export class RedisSlidingWindowStore implements RateLimitStore {
  constructor(
    private readonly client: Redis,
    private readonly keyPrefix = 'dm:rl:',
  ) {
    // defineCommand caches the script and uses EVALSHA (falls back to EVAL on NOSCRIPT).
    client.defineCommand('dmSlidingWindow', { numberOfKeys: 1, lua: SLIDING_WINDOW_LUA });
  }

  async consume(rule: RateLimitRule): Promise<RateLimitDecision> {
    const [allowed, remaining, resetMs] = await this.client.dmSlidingWindow(
      this.keyPrefix + rule.key,
      rule.windowMs,
      rule.limit,
      randomUUID(),
    );
    return {
      allowed: allowed === 1,
      limit: rule.limit,
      remaining: Math.max(0, remaining),
      resetMs: Math.max(0, resetMs),
      degraded: false,
    };
  }
}
