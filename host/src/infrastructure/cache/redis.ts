/**
 * Resilient Redis client.
 *
 * - Fails fast: the offline queue is disabled and commands time out after 1s,
 *   so a Redis outage never stalls request handling. Callers fall back instead.
 * - Reconnects forever with capped exponential backoff + jitter.
 * - Reconnects on READONLY errors (managed Redis primary failover).
 */
import { Redis, type RedisOptions } from 'ioredis';
import type { HealthIndicator } from '../../application/ports/health.port.js';
import type { Logger } from '../logging/logger.js';

export interface RedisClientOptions {
  readonly url: string;
  readonly logger: Logger;
  readonly connectionName: string;
}

export function createRedisClient({ url, logger, connectionName }: RedisClientOptions): Redis {
  const log = logger.child({ component: 'redis' });

  const options: RedisOptions = {
    lazyConnect: true,
    connectionName,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    commandTimeout: 1_000,
    enableReadyCheck: true,
    retryStrategy: (attempt: number) => {
      const base = Math.min(5_000, 100 * 2 ** Math.min(attempt, 6));
      return base / 2 + Math.floor(Math.random() * (base / 2));
    },
    reconnectOnError: (error: Error) => (error.message.startsWith('READONLY') ? 2 : false),
  };

  const client = new Redis(url, options);

  client.on('ready', () => log.info('redis ready'));
  client.on('reconnecting', (delayMs: number) => log.warn({ delayMs }, 'redis reconnecting'));
  client.on('end', () => log.warn('redis connection closed'));
  // Without an 'error' listener ioredis would emit unhandled errors and crash the process.
  client.on('error', (error: Error) => log.warn({ err: { message: error.message } }, 'redis error'));

  return client;
}

/** Connect in the background; the app starts (degraded) even if Redis is down. */
export function connectRedisInBackground(client: Redis, logger: Logger): void {
  client.connect().catch((error: unknown) => {
    logger.warn(
      { component: 'redis', err: { message: error instanceof Error ? error.message : String(error) } },
      'initial redis connection failed; rate limiting runs in per-instance fallback mode until it recovers',
    );
  });
}

export const isRedisReady = (client: Redis): boolean => client.status === 'ready';

export async function closeRedis(client: Redis): Promise<void> {
  if (client.status === 'end') return;
  try {
    await Promise.race([
      client.quit(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('quit timeout')), 2_000).unref()),
    ]);
  } catch {
    client.disconnect();
  }
}

export function redisHealthIndicator(client: Redis, critical: boolean): HealthIndicator {
  return {
    name: 'redis',
    critical,
    check: async () => {
      if (!isRedisReady(client)) throw new Error(`status=${client.status}`);
      const reply = await client.ping();
      if (reply !== 'PONG') throw new Error('unexpected PING reply');
    },
  };
}
