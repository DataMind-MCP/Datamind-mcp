/**
 * Prisma client wrapper (one instance per process).
 *
 * Prisma 7 talks to Postgres through a driver adapter, so the
 * `?connection_limit=15&pool_timeout=10` URL parameters from Prisma 5/6 are
 * ignored. The same limits are enforced on the pg.Pool given to the adapter:
 *   connection_limit=15 -> pool.max = 15
 *   pool_timeout=10     -> connectionTimeoutMillis = 10_000
 * Sharing that pool with the readiness probe means /health/ready checks the
 * exact connections Prisma uses.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import type pg from 'pg';
import { PrismaClient } from './generated/prisma/client.js';

export type { PrismaClient };

export const PRISMA_POOL_LIMITS = Object.freeze({ max: 15, connectionTimeoutMillis: 10_000 });

let instance: PrismaService | undefined;

export class PrismaService {
  readonly client: PrismaClient;
  private disconnected = false;

  private constructor(private readonly pool: pg.Pool) {
    this.client = new PrismaClient({ adapter: new PrismaPg(pool) });
  }

  /** Creates the singleton. A second call with a different pool is a wiring bug. */
  static create(pool: pg.Pool): PrismaService {
    if (instance && instance.pool !== pool) {
      throw new Error('PrismaService already created with a different pool');
    }
    instance ??= new PrismaService(pool);
    return instance;
  }

  /** Called from graceful shutdown. Safe to call more than once. */
  async disconnect(): Promise<void> {
    if (this.disconnected) return;
    this.disconnected = true;
    try {
      await this.client.$disconnect();
    } finally {
      if (instance === this) instance = undefined;
    }
  }
}
