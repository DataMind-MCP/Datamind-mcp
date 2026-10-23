/**
 * PostgreSQL pool. `pg.Pool` connects lazily, so the process boots even when
 * the database is down; readiness reports it until it recovers.
 *
 * This single pool backs both Prisma (via @prisma/adapter-pg) and the
 * readiness probe.
 */
import pg from 'pg';
import type { HealthIndicator } from '../../application/ports/health.port.js';
import type { Logger } from '../logging/logger.js';

export interface PostgresOptions {
  readonly url: string;
  readonly logger: Logger;
  readonly applicationName: string;
  /** connection_limit equivalent. */
  readonly max?: number;
  /** pool_timeout equivalent: how long to wait for a free connection. */
  readonly connectionTimeoutMillis?: number;
}

export function createPostgresPool({
  url,
  logger,
  applicationName,
  max = 15,
  connectionTimeoutMillis = 10_000,
}: PostgresOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: url,
    application_name: applicationName,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis,
    statement_timeout: 10_000,
    query_timeout: 10_000,
  });
  // An idle client error would otherwise crash the process.
  pool.on('error', (error: Error) =>
    logger.warn({ component: 'postgres', err: { message: error.message } }, 'idle postgres client error'),
  );
  return pool;
}

export function postgresHealthIndicator(pool: pg.Pool): HealthIndicator {
  return {
    name: 'postgres',
    critical: true,
    check: async () => {
      await pool.query('SELECT 1');
    },
  };
}

/** Idempotent: pool.end() throws if called twice. */
export async function closePostgres(pool: pg.Pool): Promise<void> {
  if (pool.ended || pool.ending) return;
  await pool.end();
}
